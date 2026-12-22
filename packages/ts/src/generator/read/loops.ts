/**
 * Loops to host statements: `for...of` over an array or a local `Set`, `forEach` over an array, and `for` and `while` with a count.
 *
 * @module
 */
import type { ArrowFunction, BindingName, CallExpression, Expression, ForOfStatement, ForStatement, Identifier, Node, PropertyAccessExpression, Statement, VariableDeclaration, WhileStatement } from "typescript/ast";
import { isArrowFunction, isBlock, isExpressionStatement, isIdentifier, isVariableDeclaration, isVariableDeclarationList } from "typescript/ast/is";
import { readsOf } from "@bend-bridge/core";
import type { Stmt, Value } from "@bend-bridge/core";
import { countOf, isOnArray, itemsOf, onlyArgument } from "./arrays.ts";
import { changedBy } from "./assignments.ts";
import { ROUND, roundIn, withIndex } from "./callbacks.ts";
import { bind, type Context, hold, kindName, type Local, nameFor, nameIn, NAT, refuseForm, type Run, type Scope, symbolRead } from "./context.ts";
import { belowNat, leftAfter, natIn } from "./optional.ts";
import { received } from "./patterns.ts";
import { setNamed } from "./sets.ts";
import { bare, countingIn, countingWhileIn, entryIn, fieldPathIn, isConst, methodIn } from "./syntax.ts";

/** How to write a `for` or `while` loop bend-ts refuses. */
const COUNT_UP = "write `for (let i = 0; i < n; i++)`, or loop over an array with for...of";

/** The expression that `n` runs for what it does: a statement that is one, or an arrow whose whole body is one. */
const ranBy = (n: Node): Expression | undefined => (isExpressionStatement(n) ? n.expression : isArrowFunction(n) && !isBlock(n.body) ? n.body : undefined);

/** Each variable of `scope` that `runs`, the parts of a loop that run in each round, assign to, set a field of or change in place, by its name in the IR, with a place that does. */
const assignedIn = async (cx: Context, runs: readonly Node[], scope: Scope): Promise<ReadonlyMap<string, Identifier>> => {
  const targets: Identifier[] = [];
  const visit = (n: Node): void => {
    const ran = ranBy(n);
    const changed = ran && changedBy(cx, bare(ran), scope);
    const target = changed && fieldPathIn(changed).root;
    if (target && isIdentifier(target)) targets.push(target);
    n.forEachChild(visit);
  };
  runs.forEach(visit);
  const assigned = new Map<string, Identifier>();
  for (const target of targets) {
    const name = await nameIn(cx, target, scope);
    if (name !== undefined) assigned.set(name, target);
  }
  return assigned;
};

/** `scope` as each round of a loop finds it: a round starts with what the one before it set, which is known here only from the names the loop has `assigned`. */
const inRound = (cx: Context, assigned: ReadonlyMap<string, Identifier>, scope: Scope): Scope => {
  const kept: Scope = { ...scope, affixes: scope.affixes.filter(({ of }) => !assigned.has(of)) };
  if (!scope.left.size) return kept;
  const sets = [...assigned].map(([name, target]): Stmt => { const at = cx.where(target); return { s: "set", name, value: { v: "var", name, at }, at }; });
  return { ...kept, left: leftAfter(cx, sets, scope) };
};

/** Reads a loop's body in the scope each round of it has. */
type BodyReader = (inside: Scope) => Promise<Run | undefined>;

/** A loop over an array or a local `Set`, which `loop` writes: what it goes `over`, what it names each `item` or takes it apart as, what it names the item's position, and the part of it that it `runs` for each. It may name only one of the two. */
type Rounds = { readonly loop: Node; readonly over: Expression; readonly item: BindingName | undefined; readonly index: Identifier | undefined; readonly by: Local["by"]; readonly runs: Node };

/** The loop over an array or a local `Set` that `loop` writes, as a host statement. */
const eachRound = async (cx: Context, { loop, over, item: to, index, by, runs }: Rounds, scope: Scope, readBody: BodyReader): Promise<Run | undefined> => {
  const items = (await setNamed(cx, over, scope)) ?? (await itemsOf(cx, over, scope));
  if (!items) return undefined;
  const { list, item: k } = items;
  const inside = inRound(cx, await assignedIn(cx, [runs], scope), scope);
  const item = to ? await received(cx, to, k, by, inside) : { ...hold(inside, nameFor(k), { k, by }), stmts: [] };
  const bound = item && (await withIndex(cx, item, k, index, by));
  const body = bound && (await readBody(bound.scope));
  return body && { stmts: [{ s: "each", ...bound.names, list, body: [...item.stmts, ...body.stmts], at: cx.where(loop) }], scope };
};

/** A counted loop, which `loop` writes: its index, as `inside` has it, the value that starts at, the one it stops before, and the variables its rounds have `assigned`. */
type Count = { readonly loop: Node; readonly index: string; readonly inside: Scope; readonly from: Value; readonly to: Value; readonly assigned: ReadonlyMap<string, Identifier> };

/** The counted loop as a host statement. */
const countRounds = async (cx: Context, { loop, index, inside, from, to, assigned }: Count, scope: Scope, readBody: BodyReader): Promise<Run | undefined> => {
  const body = await readBody(inRound(cx, assigned, inside));
  return body && { stmts: [{ s: "count", index, from, to, body: body.stmts, at: cx.where(loop) }], scope };
};

/** The array whose positions `e` lists, and the method that lists them: `xs.entries()`, with the items, or `xs.keys()`. Undefined for any other expression. */
const positionsIn = async (cx: Context, e: Expression): Promise<{ readonly of: Expression; readonly by: "entries" | "keys" } | undefined> => {
  const method = methodIn(bare(e));
  const by = method?.name.text;
  return method && (by === "entries" || by === "keys") && (await isOnArray(cx, method)) ? { of: method.expression, by } : undefined;
};

/** `for (const i of xs.keys()) body`: the counted loop from 0 to how many items the array `over` has. */
const eachKey = async (cx: Context, st: ForOfStatement, index: Identifier, over: Expression, scope: Scope, readBody: BodyReader): Promise<Run | undefined> => {
  const items = await itemsOf(cx, over, scope);
  const symbol = items && (await cx.checker.getSymbolAtLocation(index));
  if (!symbol) return undefined;
  const { name, scope: inside } = bind(scope, symbol, index.text, { k: NAT, by: "const" });
  const from: Value = { v: "lit", k: NAT, value: 0, at: cx.where(over) };
  return countRounds(cx, { loop: st, index: name, inside, from, to: countOf(cx, over, items), assigned: await assignedIn(cx, [st.statement], scope) }, scope, readBody);
};

/** The loop `st`, which declares its item as `d`. */
const eachDeclared = async (cx: Context, st: ForOfStatement, { name: to }: VariableDeclaration, scope: Scope, readBody: BodyReader): Promise<Run | undefined> => {
  const positions = await positionsIn(cx, st.expression);
  if (positions?.by === "keys" && isIdentifier(to)) return eachKey(cx, st, to, positions.of, scope, readBody);
  const entry = positions?.by === "entries" ? entryIn(to) : undefined;
  const { over, item, index } = positions && entry ? { over: positions.of, ...entry } : { over: st.expression, item: to, index: undefined };
  return eachRound(cx, { loop: st, over, item, index, by: "const", runs: st.statement }, scope, readBody);
};

/** `for (const x of xs) body`, over an array, its entries or its keys. */
export const eachOf = async (cx: Context, st: ForOfStatement, scope: Scope, readBody: BodyReader): Promise<Run | undefined> => {
  const head = st.initializer;
  if (st.awaitModifier) return cx.refuse(st, "a `for await` loop isn't translated yet", "await the items in TypeScript, and pass them in as an array");
  const d = isVariableDeclarationList(head) && isConst(head) ? head.declarations[0] : undefined;
  if (!d) return cx.refuse(head, "a `for...of` loop is translated only when it declares its item with const", "write `for (const x of xs)`");
  return eachDeclared(cx, st, d, scope, readBody);
};

/** `xs.forEach((x) => body)` or `xs.forEach((x, i) => body)`, which `e` writes on a line of its own: the `for...of` loop over `xs` with that body. */
export const forEachOf = async (cx: Context, e: CallExpression, method: PropertyAccessExpression, scope: Scope, readBody: (body: ArrowFunction["body"], inside: Scope) => Promise<Run | undefined>): Promise<Run | undefined> => {
  const callback = onlyArgument(cx, e, ROUND.fix);
  if (!callback) return undefined;
  const round = roundIn(callback);
  if ("what" in round) return refuseForm(cx, callback, round);
  const { item, index, body } = round;
  return eachRound(cx, { loop: e, over: method.expression, item, index, by: "parameter", runs: callback }, scope, (inside) => readBody(body, inside));
};

/** `e` read as a Nat, the only number a loop counts with. */
const natCounted = (cx: Context, e: Expression, scope: Scope): Promise<Value | undefined> =>
  natIn(cx, e, scope, (text, k) => belowNat(text, k, NAT) ?? [`\`${text}\` is a ${kindName(k)}, and a loop counts only with Nat values`, "count with a Nat"]);

/** The value a counted loop stops before, where its bound is `last`: one more than that when it goes `through` it. */
const stopOf = (cx: Context, bound: Expression, last: Value, through: boolean): Value => {
  const at = cx.where(bound);
  return through ? { v: "op", op: "nat.add", args: [last, { v: "lit", k: NAT, value: 1, at }], at } : last;
};

/** Whether the index of a counted loop is a Nat, as its declaration says or, with no type written, as the loop counts. */
const countsNats = async (cx: Context, index: Identifier): Promise<boolean> => {
  if (!isVariableDeclaration(index.parent) || !index.parent.type) return true;
  const k = await cx.kindAt(index, `let ${index.text}`);
  if (!k || kindName(k) === kindName(NAT)) return k !== undefined;
  cx.refuse(index, `\`${index.text}\` is a ${kindName(k)}, and a loop counts only with Nat values`, "count with a Nat");
  return false;
};

/** `for (let i = from; i < bound; i++) body`. JavaScript reads the bound again before every round and Bend computes it once, so nothing it reads may change in the loop. */
export const countedOf = async (cx: Context, st: ForStatement, scope: Scope, readBody: BodyReader): Promise<Run | undefined> => {
  const head = countingIn(st);
  if (typeof head === "string") return refuseForm(cx, st, { what: head, fix: COUNT_UP });
  const { index, bound, through } = head;
  if (!(await countsNats(cx, index))) return undefined;
  const from = await natCounted(cx, head.from, scope);
  const declared = from && (await cx.checker.getSymbolAtLocation(index));
  if (!declared) return undefined;
  const { name, scope: inside } = bind(scope, declared, index.text, { k: NAT, by: "index" });
  const last = await natCounted(cx, bound, inside);
  if (!last) return undefined;
  const reads = readsOf(last);
  if (reads.includes(name)) return refuseForm(cx, st, { what: `a \`for\` loop whose bound reads \`${index.text}\``, fix: COUNT_UP });
  const assigned = await assignedIn(cx, [st.statement], scope);
  const changed = reads.flatMap((read) => assigned.get(read) ?? [])[0];
  if (changed) return cx.refuse(bound, `the loop's bound reads \`${changed.text}\`, and the loop assigns to it`, "copy the bound into a const before the loop");
  return countRounds(cx, { loop: st, index: name, inside, from, to: stopOf(cx, bound, last, through), assigned }, scope, readBody);
};

/** Refuse `st`, a `while` that nothing says ends. */
const uncounted = (cx: Context, st: WhileStatement): undefined => cx.refuse(st, "this `while` has no counter that goes up by one to a fixed bound", COUNT_UP);

/**
 * `while (i < bound) { ...; i++; }`, on a `let` local: the counted loop from what `i` is, whose index each round reads for `i`. `i` is set after it, to
 * what stopped the loop: the bound, or what `i` was where that is more. Each round's body is what comes before the step.
 */
export const whileOf = async (cx: Context, st: WhileStatement, scope: Scope, readBody: (rounds: readonly Statement[], inside: Scope) => Promise<Run | undefined>): Promise<Run | undefined> => {
  const counting = countingWhileIn(st);
  if (!counting) return uncounted(cx, st);
  const { index, stepped, bound, through, rounds } = counting;
  const symbol = await symbolRead(cx, index);
  const counter = symbol && scope.names.get(symbol.id);
  // The body can declare a variable of the counter's name, and step that.
  if (!symbol || counter === undefined || scope.locals.get(counter)?.by !== "let" || (await symbolRead(cx, stepped))?.id !== symbol.id) return uncounted(cx, st);
  const assigned = await assignedIn(cx, rounds, scope);
  const from = await natCounted(cx, index, scope);
  const last = from && (await natCounted(cx, bound, scope));
  if (!last) return undefined;
  if (assigned.has(counter) || readsOf(last).some((read) => read === counter || assigned.has(read))) return uncounted(cx, st);
  const { name, scope: held } = hold(scope, index.text, { k: NAT, by: "index" });
  const inside: Scope = { ...held, names: new Map(held.names).set(symbol.id, name) };
  const to = stopOf(cx, bound, last, through);
  const run = await countRounds(cx, { loop: st, index: name, inside, from, to, assigned }, scope, (each) => readBody(rounds, each));
  const at = cx.where(stepped);
  return run && { ...run, stmts: [...run.stmts, { s: "set", name: counter, value: { v: "op", op: "nat.max", args: [from, to], at }, at }] };
};
