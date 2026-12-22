/**
 * What gives a local a new value, or stands for the one it has yet to be given (`let x: T;`): `x = value`, `x.f = value`, `x += value`, `x++` and their like, and `xs.push(value)`, `xs.unshift(value)`, `xs.reverse()` and `xs.sort(by)` on a local's own array, and `seen.add(value)` on a local `Set`. Any other target is refused, with why.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { BinaryExpression, CallExpression, Expression, Identifier, Node, PropertyAccessExpression, Statement, VariableDeclaration } from "typescript/ast";
import { isArrayLiteralExpression, isArrowFunction, isBinaryExpression, isBlock, isBreakStatement, isCallExpression, isContinueStatement, isDefaultClause, isElementAccessExpression, isExpressionStatement, isIdentifier, isIfStatement, isPropertyAccessExpression, isReturnStatement, isSwitchStatement, isVariableDeclaration } from "typescript/ast/is";
import { innerOf, tagName } from "@bend-bridge/core";
import type { Field, K, Stmt, Value, Where } from "@bend-bridge/core";
import { itemsOf } from "./arrays.ts";
import { type Advice, type Context, declOf, hold, kindName, nameFor, nameIn, NAT, type Operand, type Run, type Scope, symbolRead } from "./context.ts";
import { arrayChanged, arrayReordered, type Change, fieldSet, refused, type Reordering, seenElsewhere } from "./fresh.ts";
import type { Items } from "./items.ts";
import { withField, withItems } from "./literals.ts";
import { ARITHMETIC, calculating, COMPOUND, negatedIf, noArithmetic, orElse } from "./operators.ts";
import { belowNat, forPlace, isOpenable, lifted, type Openable, refuseOptional, whereKnown } from "./optional.ts";
import { setAfterAdd, type SetLocal } from "./sets.ts";
import { ordered } from "./sorting.ts";
import { bare, fieldPathIn, mentions, methodIn, stepIn } from "./syntax.ts";
import { unknownName } from "./values.ts";

/** Why `target`, which is no field, can't be assigned to: only a `let` local can. */
const unassignable = async (cx: Context, target: Expression, scope: Scope): Promise<undefined> => {
  const text = target.getText();
  if (isElementAccessExpression(target)) return cx.refuse(target, `\`${text}\` is an item of an array or object, and it is assigned here`, "build a new array with the changed item");
  if (!isIdentifier(target)) return cx.refuse(target, "destructuring isn't translated yet", "assign one local at a time");
  const name = await nameIn(cx, target, scope);
  const local = name === undefined ? undefined : scope.locals.get(name);
  if (local?.by === "index") return cx.refuse(target, `the loop's own update is the only place \`${text}\` changes`, "copy it into a let local first");
  return local ? cx.refuse(target, `\`${text}\` is a ${local.by}, and it is assigned here`, "copy it into a let local first") : unknownName(cx, target);
};

/** An assignment: what it assigns to, the expression its value comes from, and that value, for a target declared as a `k`. */
type Assignment = { readonly to: Expression; readonly from: Expression; readonly valueFor: (k: K) => Promise<Value | undefined> };

/** What the step `e` gives `target`: 1 more or 1 less than it has. */
const stepped = async (cx: Context, e: Expression, { target, by }: { readonly target: Expression; readonly by: "+" | "-" }, scope: Scope): Promise<Value | undefined> => {
  const now = await cx.read.operand(cx, target, undefined, scope);
  if (!now) return undefined;
  const { value, k } = now;
  if (k.k === "maybe") return refuseOptional(cx, target, k, scope);
  const op = calculating(k, by === "+" ? "add" : "sub");
  if (!op) return cx.refuse(e, ...noArithmetic(`${by}${by}`, k));
  const at = cx.where(e);
  return { v: "op", op, args: [value, { v: "lit", k, value: 1, at }], at };
};

/** The assignment of what `from` writes to `to`. */
const plainly = (cx: Context, to: Expression, from: Expression, scope: Scope): Assignment => ({ to, from, valueFor: async (k) => forPlace(cx, from, await cx.read.operand(cx, from, k, scope), k, scope)?.value });

/** The assignment `e` makes: `x = value`, `x += value` and its like, or `x++` and its like. Undefined when it makes none. */
export const assignmentIn = (cx: Context, e: Expression, scope: Scope): Assignment | undefined => {
  const step = stepIn(e);
  if (step) return { to: step.target, from: e, valueFor: () => stepped(cx, e, step, scope) };
  if (!isBinaryExpression(e)) return undefined;
  if (e.operatorToken.kind === SyntaxKind.EqualsToken) return plainly(cx, e.left, e.right, scope);
  const compound = COMPOUND.get(e.operatorToken.kind);
  return compound === undefined ? undefined : { to: e.left, from: e, valueFor: (k) => cx.read.calculated(cx, e, ARITHMETIC.get(compound), k, scope) };
};

/** How an array method changes an array in place: the change that the call `whole` makes to `array`, and the array that `items` are after it. */
type Rearranging = {
  readonly change: (whole: Expression, array: Expression) => Change;
  readonly after: (cx: Context, items: Items, whole: CallExpression, scope: Scope) => Promise<Value | undefined>;
};

/** `method`, which adds items at one `end` of an array. `anew` writes the array with an item `x` added instead. */
const adding = (method: string, end: "first" | "last", anew: (array: string) => string): Rearranging => ({
  change: (whole, array) => arrayChanged(whole, method, array, anew(array.getText())),
  after: (cx, items, whole, scope) => withItems(cx, items, [...whole.arguments], end, cx.where(whole), scope),
});

/** The method `how`, which puts an array's items in another order. */
const reordering = (how: Reordering["how"], after: Rearranging["after"]): Rearranging => ({ change: (whole, array) => arrayReordered(whole, how, array), after });

/** Each array method that is translated as a change in place, by its name. */
const REARRANGES: ReadonlyMap<string, Rearranging> = new Map([
  ["push", adding("push", "last", (array) => `[...${array}, x]`)],
  ["unshift", adding("unshift", "first", (array) => `[x, ...${array}]`)],
  ["reverse", reordering("reverse", (cx, { list }, whole) => Promise.resolve({ v: "reverse", list, at: cx.where(whole) }))],
  ["sort", reordering("sort", (cx, items, whole, scope) => ordered(cx, whole, items, scope))],
]);

/** A change to an array in place: the call that makes it, the array, and how its method changes it. */
type Rearrangement = { readonly whole: CallExpression; readonly array: Expression; readonly how: Rearranging };

/** The change that the call `e` makes to an array in place; undefined when it is no call of a method that is translated as one. */
export const rearrangementIn = (e: Expression): Rearrangement | undefined => {
  const access = methodIn(e);
  const how = access && REARRANGES.get(access.name.text);
  return how && isCallExpression(e) ? { whole: e, array: bare(access.expression), how } : undefined;
};

/** What the call `e` of `add` adds to; undefined for any other expression. */
const addedTo = (e: Expression): Expression | undefined => {
  const method = methodIn(e);
  return method?.name.text === "add" ? bare(method.expression) : undefined;
};

/** An assignment that a condition decides: by whether its target is absent, false or true. */
type Conditional = BinaryExpression & { readonly left: Expression; readonly right: Expression };

/** The operators of those, each with how a message writes the `if` it means. */
const CONDITIONAL: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.QuestionQuestionEqualsToken, SyntaxKind.BarBarEqualsToken, SyntaxKind.AmpersandAmpersandEqualsToken]);

/** The assignment `x ??= v`, `x ||= v` or `x &&= v` that `e` is; undefined for any other expression. */
export const conditionalIn = (e: Expression): Conditional | undefined => (isBinaryExpression(e) && CONDITIONAL.has(e.operatorToken.kind) ? e : undefined);

/** One name of `[a, b] = [x, y]`, and what it is given. */
type Pair = { readonly to: Identifier; readonly from: Expression };

/** Each name that `e` gives an item of an array literal, where it is `[a, b] = [x, y]` with as many items on both sides; undefined for any other expression. */
export const pairsIn = (e: Expression): readonly Pair[] | undefined => {
  if (!isBinaryExpression(e) || e.operatorToken.kind !== SyntaxKind.EqualsToken) return undefined;
  const [names, items] = [bare(e.left), bare(e.right)];
  if (!isArrayLiteralExpression(names) || !isArrayLiteralExpression(items) || names.elements.length !== items.elements.length) return undefined;
  const pairs = names.elements.flatMap((to, i): Pair[] => {
    const from = items.elements[i];
    return isIdentifier(to) && from ? [{ to, from }] : [];
  });
  return pairs.length === names.elements.length ? pairs : undefined;
};

/** What `e` gives a new value, by an assignment, by changing an array in place or by adding to a `Set`; none when it does none of those. */
export const changedBy = (cx: Context, e: Expression, scope: Scope): readonly Expression[] => {
  const pairs = pairsIn(e);
  if (pairs) return pairs.map(({ to }) => to);
  const changed = conditionalIn(e)?.left ?? assignmentIn(cx, e, scope)?.to ?? rearrangementIn(e)?.array ?? addedTo(e);
  return changed ? [changed] : [];
};

/** What `assignment`, which `e` makes, gives a target of type `held`. TypeScript takes any number for any other, so `misfit` says why one of another type `k` is refused. */
const given = async (cx: Context, e: Expression, assignment: Assignment, held: K, misfit: (k: K) => Advice | Promise<Advice>, scope: Scope): Promise<Value | undefined> => {
  const v = await assignment.valueFor(held);
  const k = v && (await cx.read.kindOf(cx, v, assignment.from, scope));
  if (!k) return undefined;
  const read = lifted(cx, { value: v, k }, held);
  const inner = innerOf(read.k);
  return inner.k !== "num" || kindName(inner) === kindName(innerOf(held)) ? read.value : cx.refuse(e, ...(await misfit(read.k)));
};

/** Why `target`, a `let` local of type `held`, can't be given a number of type `k`. With no type written, its first value gave it one: `let n = 0` is a Nat here. */
const localMisfit = async (cx: Context, target: Identifier, held: K, k: K): Promise<Advice> => {
  const declared = await (await symbolRead(cx, target))?.declarations[0]?.resolve();
  const below = declared && isVariableDeclaration(declared) && declared.type ? belowNat(target.text, k, held) : undefined;
  return below ?? [`\`${target.text}\` is a ${kindName(held)}, and it is assigned a ${kindName(k)}`, `declare it with its type, e.g. \`let ${target.text}: ${kindName(k)} = ...\``];
};

/** The run of `e`, which gives variable `name` a new value: a tag tested before it says nothing of that. */
const setTo = (cx: Context, e: Expression, name: string, value: Value, scope: Scope): Run => {
  scope.tested.delete(name);
  return { stmts: [{ s: "set", name, value, at: cx.where(e) }], scope };
};

/** What `e` does, a `seen.add(x)` on a line of its own. Nothing but its local holds the `Set`, so the local is given the items it has after that, `const` or not. */
export const addToSet = async (cx: Context, e: CallExpression, on: Expression, set: SetLocal, scope: Scope): Promise<Run | undefined> => {
  const value = await setAfterAdd(cx, e, on, set, scope);
  return value && setTo(cx, e, set.name, value, scope);
};

/** What a call does that changes an array in place. Nothing but its local holds the array, so the local is given the array it is after that, `const` or not. */
export const rearrange = async (cx: Context, { whole: e, array, how }: Rearrangement, scope: Scope): Promise<Run | undefined> => {
  const { root } = fieldPathIn(array);
  const name = isIdentifier(root) ? await nameIn(cx, root, scope) : undefined;
  if (isIdentifier(root) && name === undefined) return unknownName(cx, root);
  const local = name === undefined ? undefined : scope.locals.get(name);
  const change = how.change(e, array);
  if (!isIdentifier(array) && local?.by !== "parameter") return cx.refuse(e, ...refused(change, "only an array that a local holds can be changed", change.caller));
  const why = await seenElsewhere(cx, change, array, [], local?.by);
  if (why) return cx.refuse(e, ...why);
  const items = await itemsOf(cx, array, scope);
  const value = items && (await how.after(cx, items, e, scope));
  return local && name !== undefined && value ? setTo(cx, e, name, lifted(cx, { value, k: { k: "array", item: items.item } }, local.k).value, scope) : undefined;
};

/** What `e` does, which sets the field `target` by `assignment`. Nothing but its local holds the object, so the local is given a new one with the field in it, `const` or not. */
const setField = async (cx: Context, e: Expression, target: PropertyAccessExpression, assignment: Assignment, scope: Scope): Promise<Run | undefined> => {
  const { root, fields } = fieldPathIn(target);
  const name = isIdentifier(root) ? await nameIn(cx, root, scope) : undefined;
  if (isIdentifier(root) && name === undefined) return unknownName(cx, root);
  const local = name === undefined ? undefined : scope.locals.get(name);
  const { from } = assignment;
  const why = await seenElsewhere(cx, fieldSet(e, target, from), root, fields.slice(0, -1), local?.by);
  if (why) return cx.refuse(target, ...why);
  const misfit = (held: K, k: K): Advice => belowNat(from.getText(), k, held) ?? [`\`${target.getText()}\` is a ${kindName(held)}, and it is assigned a ${kindName(k)}`, `assign it a ${kindName(held)}`];
  /** What a place of type `want` holds once the rest of the path is set in it: the value itself, when there is none. */
  const within = (want: K, [access, ...deeper]: readonly PropertyAccessExpression[]): Promise<Value | undefined> =>
    access ? withField(cx, access, from, want, (k) => within(k, deeper), scope) : given(cx, e, assignment, want, (k) => misfit(want, k), scope);
  const value = local && (await within(local.k, fields));
  return name !== undefined && value ? setTo(cx, e, name, value, scope) : undefined;
};

/** What `e` does, which makes `assignment`: it sets a `let` local or a field of a local's own object, or is refused. */
export const setBy = async (cx: Context, e: Expression, assignment: Assignment, scope: Scope): Promise<Run | undefined> => {
  const target = bare(assignment.to);
  if (isPropertyAccessExpression(target)) return setField(cx, e, target, assignment, scope);
  if (!isIdentifier(target)) return unassignable(cx, target, scope);
  const name = await nameIn(cx, target, scope);
  const local = name === undefined ? undefined : scope.locals.get(name);
  if (name === undefined || local?.by !== "let") return unassignable(cx, target, scope);
  const value = await given(cx, e, assignment, local.k, (k) => localMisfit(cx, target, local.k, k), scope);
  return value && setTo(cx, e, name, value, scope);
};

/** What each of `x ||= v` and `x &&= v` is refused for where `x`, of type `k`, is no boolean. */
const byTruthiness = (e: Conditional, k: K): Advice => {
  const [text, token] = [bare(e.left).getText(), e.operatorToken.getText()];
  return [
    `\`${text}\` is a ${kindName(k)}, and \`${token}\` goes by truthiness, where JavaScript also takes 0, "" and absent as false`,
    k.k === "maybe" && token === "||=" ? `write \`${text} ??= ...\` where only an absent value is replaced` : "write an `if` with the comparison, and a plain assignment inside it",
  ];
};

/** Whether `e` is a statement of the block that declares the variable `target`, so that everything that reads the variable after `e` runs after it. */
const inOwnBlock = async (cx: Context, e: Expression, target: Identifier): Promise<boolean> => {
  const declared = await (await symbolRead(cx, target))?.declarations[0]?.resolve();
  const { parent: line } = e;
  return declared !== undefined && isVariableDeclaration(declared) && isExpressionStatement(line) && line.parent === declared.parent.parent.parent;
};

/** `x ??= v`, where `x`, which `read` reads, is never absent after it: a local with no absent value, `x ?? v`, that `x` names from there on; "absent" where `v` may be absent too. */
const filled = async (cx: Context, e: Conditional, target: Identifier, read: Openable, scope: Scope): Promise<Run | "absent" | undefined> => {
  const symbol = await symbolRead(cx, target);
  const value = symbol && (await orElse(cx, e, "??=", read, e.right, scope));
  const k = value && (await cx.read.kindOf(cx, value, e, scope));
  if (!symbol || !k) return undefined;
  if (k.k === "maybe") return "absent";
  const held = hold(scope, target.text, { k, by: "let" });
  return { stmts: [{ s: "let", name: held.name, k, value, at: cx.where(e) }], scope: { ...held.scope, names: new Map(held.scope.names).set(symbol.id, held.name) } };
};

/** What `e` does, an assignment that a condition decides: the `if` it means, `if (x === undefined || x === null) x = v` for `x ??= v`, or what {@link filled} makes of that. */
export const setWhere = async (cx: Context, e: Conditional, scope: Scope): Promise<Run | undefined> => {
  const target = bare(e.left);
  const read = await cx.read.operand(cx, target, undefined, scope);
  if (!read) return undefined;
  const at = cx.where(e);
  const set = (inside: Scope): Promise<Run | undefined> => setBy(cx, e, plainly(cx, e.left, e.right, inside), inside);
  const where = async (cond: Value): Promise<Run | undefined> => {
    const run = await set(scope);
    return run && { stmts: [{ s: "if", cond, yes: run.stmts, no: [], at }], scope };
  };
  if (e.operatorToken.kind !== SyntaxKind.QuestionQuestionEqualsToken) {
    return read.k.k === "bool" ? where(negatedIf(e.operatorToken.kind === SyntaxKind.BarBarEqualsToken, read.value, at)) : cx.refuse(e, ...byTruthiness(e, read.k));
  }
  if (!isOpenable(read)) return cx.refuse(e, `\`${target.getText()}\` is a ${kindName(read.k)} here, which is never absent`, "remove the assignment");
  const on = isIdentifier(target) ? await nameIn(cx, target, scope) : undefined;
  if (!isIdentifier(target) || on === undefined) return where({ v: "is", of: read.value, type: read.k, tags: ["none"], at });
  if (scope.locals.get(on)?.by !== "let") return unassignable(cx, target, scope);
  const plain = (await inOwnBlock(cx, e, target)) ? await filled(cx, e, target, read, scope) : "absent";
  if (plain !== "absent") return plain;
  // A branch on the variable says that it is present after this.
  scope.tested.delete(on);
  const run = await set(whereKnown(cx, { on, tags: ["none"] }, scope));
  return run && { stmts: [{ s: "branch", on, arms: [{ tags: ["none"], body: run.stmts }], otherwise: [], at }], scope };
};

/** What `[a, b] = [x, y]` does: every item is read before any name is given its own. */
export const setTogether = async (cx: Context, pairs: readonly Pair[], scope: Scope): Promise<Run | undefined> => {
  const out: Stmt[] = [];
  const given: { readonly pair: Pair; readonly held: Operand }[] = [];
  let here = scope;
  for (const pair of pairs) {
    const name = await nameIn(cx, pair.to, here);
    const local = name === undefined ? undefined : here.locals.get(name);
    if (local?.by !== "let") return unassignable(cx, pair.to, here);
    const read = await cx.read.operand(cx, pair.from, local.k, here);
    if (!read) return undefined;
    const at = cx.where(pair.from);
    const held = hold(here, nameFor(innerOf(read.k)), { k: read.k, by: "const" });
    out.push({ s: "let", name: held.name, k: read.k, value: read.value, at });
    given.push({ pair, held: { value: { v: "var", name: held.name, at }, k: read.k } });
    here = held.scope;
  }
  for (const { pair: { to, from }, held } of given) {
    const inside = here;
    const run = await setBy(cx, to, { to, from, valueFor: (k) => Promise.resolve(forPlace(cx, from, held, k, inside)?.value) }, inside);
    if (!run) return undefined;
    out.push(...run.stmts);
    here = run.scope;
  }
  return { stmts: out, scope: here };
};

// --- a step whose value is used --------------------------------------------------

/** The steps, `x++` and its like, that are all of `e` or a whole argument of the call it is, at any depth of calls: each of those is computed once wherever `e` is. */
export const stepsIn = (e: Expression): readonly Expression[] => {
  const written = bare(e);
  if (stepIn(written)) return [written];
  return isCallExpression(written) && !written.questionDotToken && !(isPropertyAccessExpression(written.expression) && written.expression.questionDotToken) ? written.arguments.flatMap(stepsIn) : [];
};

/** The steps whose value `e`, an expression run for what it does, uses: in the right side of a plain assignment, or in an argument. */
export const stepsRun = (e: Expression): readonly Expression[] => {
  const written = bare(e);
  if (isBinaryExpression(written)) return written.operatorToken.kind === SyntaxKind.EqualsToken ? stepsIn(written.right) : [];
  return isCallExpression(written) ? stepsIn(written) : [];
};

/** How often `n` has the name `name` in it. */
const timesNamed = (n: Node, name: string): number => {
  let times = isIdentifier(n) && n.text === name ? 1 : 0;
  n.forEachChild((part) => void (times += timesNamed(part, name)));
  return times;
};

/**
 * What `read` reads of `whole`, where each of `steps` in it is a statement of its own: `++x` before it, and `x++` after it, where nothing `leaves` the function first. Each step then reads as its target.
 * A step whose variable `whole` names anywhere else stays in its place, and is refused there: JavaScript reads the two in turn.
 */
export const withSteps = async (cx: Context, whole: Node, steps: readonly Expression[], scope: Scope, read: (cx: Context, scope: Scope) => Promise<Run | undefined>, leaves = false): Promise<Run | undefined> => {
  const targets = new Map(steps.flatMap((e): [Expression, Expression][] => {
    const target = stepIn(e)?.target;
    const root = target && fieldPathIn(target).root;
    return target && root && isIdentifier(root) && timesNamed(whole, root.text) === 1 ? [[e, target]] : [];
  }));
  if (!targets.size) return read(cx, scope);
  const out: Stmt[] = [];
  let here = scope;
  const step = async (isPostfix: boolean): Promise<boolean> => {
    for (const e of targets.keys()) {
      if ((e.kind === SyntaxKind.PostfixUnaryExpression) !== isPostfix) continue;
      const assignment = assignmentIn(cx, e, here);
      const run = assignment && (await setBy(cx, e, assignment, here));
      if (!run) return false;
      out.push(...run.stmts);
      here = run.scope;
    }
    return true;
  };
  if (!(await step(false))) return undefined;
  const readAs = (e: Expression): Expression => targets.get(bare(e)) ?? e;
  const { read: readers } = cx;
  const stepped: Context = {
    ...cx,
    read: {
      ...readers,
      value: (inside, e, want, at) => readers.value(inside, readAs(e), want, at),
      operand: (inside, e, want, at) => readers.operand(inside, readAs(e), want, at),
      kindOf: (inside, v, e, at) => readers.kindOf(inside, v, readAs(e), at),
    },
  };
  const run = await read(stepped, here);
  if (!run) return undefined;
  out.push(...run.stmts);
  here = run.scope;
  return leaves || (await step(true)) ? { stmts: out, scope: here } : undefined;
};

// --- a local with no value yet -----------------------------------------------------

/**
 * A value of type `k` to stand where a local has none yet: 0, "", `false`, an empty list or map, an absent optional, and a record, tuple or case of those. Nothing reads it, as TypeScript
 * takes no read of the local before it is given a value. Undefined for a type with none: one that holds itself in every case, and an F32, which has no literal. `within` has the types this one is inside of.
 */
const placeholderOf = (cx: Context, k: K, at: Where, within: ReadonlySet<string> = new Set()): Value | undefined => {
  switch (k.k) {
    case "bool": return { v: "lit", k, value: false, at };
    case "string": return { v: "lit", k, value: "", at };
    case "num": return k.bend === "F32" ? undefined : { v: "lit", k, value: 0, at };
    // A date is a Nat in Bend.
    case "date": return { v: "lit", k: NAT, value: 0, at };
    case "array": return { v: "list", k: k.item, items: [], at };
    case "map": return { v: "entries", k, entries: [], at };
    case "maybe": return { v: "none", k, at };
    case "ref": break;
  }
  const decl = declOf(cx, k);
  if (!decl || within.has(decl.name)) return undefined;
  const inside = new Set([...within, decl.name]);
  const make = (tag: string | undefined, fields: readonly Field[]): Value | undefined => {
    const values = fields.flatMap(({ ts, type }): [string, Value][] => {
      const value = placeholderOf(cx, type, at, inside);
      return value ? [[ts, value]] : [];
    });
    return values.length === fields.length ? { v: "make", type: k, tag, fields: new Map(values), at } : undefined;
  };
  switch (decl.kind) {
    case "enum": return make(decl.values[0]?.value, []);
    case "record": return make(undefined, decl.fields);
    case "union": return decl.cases.map((c) => make(tagName(c), c.fields)).find(Boolean);
    case "tuple": {
      const items = decl.items.flatMap((item) => placeholderOf(cx, item, at, inside) ?? []);
      return items.length === decl.items.length ? { v: "tuple", items, k, at } : undefined;
    }
    case "either": return decl.cases.flatMap((c): Value[] => {
      const value = placeholderOf(cx, c.type, at, inside);
      return value ? [{ v: "wrap", type: decl.name, is: c.is, value, at }] : [];
    })[0];
  }
};

/** Whether `st` gives the variable `name` a value on every path that goes on after it. */
const assigns = (st: Statement, name: string): boolean => {
  if (isBlock(st)) return st.statements.some((s) => assigns(s, name));
  if (isReturnStatement(st) || isContinueStatement(st) || isBreakStatement(st)) return true;
  if (isIfStatement(st)) return st.elseStatement !== undefined && assigns(st.thenStatement, name) && assigns(st.elseStatement, name);
  if (isSwitchStatement(st)) {
    const { clauses } = st.caseBlock;
    return clauses.some(isDefaultClause) && clauses.every((c, i) => (c.statements.length ? c.statements.find((s) => !isBreakStatement(s) && assigns(s, name)) !== undefined : i < clauses.length - 1));
  }
  if (!isExpressionStatement(st)) return false;
  const e = bare(st.expression);
  const targets = pairsIn(e)?.map(({ to }) => to) ?? (isBinaryExpression(e) && e.operatorToken.kind === SyntaxKind.EqualsToken ? [bare(e.left)] : []);
  return targets.some((to) => isIdentifier(to) && to.text === name);
};

/** The first callback after `d`, in the block that declares it, that names its variable before every path has given that a value. TypeScript doesn't check a read in one. */
const readTooSoon = (d: VariableDeclaration, name: string): Node | undefined => {
  const naming = (n: Node): Node | undefined => (isArrowFunction(n) ? (mentions(n, name) ? n : undefined) : n.forEachChild(naming));
  const block = d.parent.parent.parent;
  const after: Statement[] = [];
  block.forEachChild((part) => { if (part.pos >= d.parent.parent.end) after.push(part as Statement); });
  for (const st of after) {
    const found = naming(st);
    if (found) return found;
    if (assigns(st, name)) return undefined;
  }
  return undefined;
};

/** What stands for the value of the local that `d` declares with none: `undefined` where its type takes that, as in JavaScript, and else a {@link placeholderOf} its type. */
export const unassigned = async (cx: Context, d: VariableDeclaration): Promise<Operand | undefined> => {
  const name = d.name.getText();
  if (d.exclamationToken) return cx.refuse(d, `\`${name}!\` tells TypeScript not to check that \`${name}\` has a value where it is read`, "remove the `!`, and give the local a value on every path that reads it");
  if (!d.type) return cx.refuse(d, `\`${name}\` has no value and no type`, `write its type, e.g. \`let ${name}: Nat;\`, or give it its value where it is declared`);
  const k = await cx.kindAt(d.name, `let ${name}`);
  if (!k) return undefined;
  const value = placeholderOf(cx, k, cx.where(d));
  if (!value) return cx.refuse(d, `\`${name}\` has no value, and nothing can stand for a ${kindName(k)} until it has one`, "give the local its value where it is declared");
  const isUndefined = k.k === "maybe" && k.style !== "null";
  const early = isUndefined ? undefined : readTooSoon(d, name);
  return early ? cx.refuse(early, `this callback names \`${name}\`, which may have no value yet: TypeScript doesn't check that in a callback`, `copy it into a const after it is assigned, and use that in the callback: \`const held = ${name};\``) : { value, k };
};
