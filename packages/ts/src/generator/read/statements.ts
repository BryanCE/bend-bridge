/**
 * Statements to host statements, and a function's whole body with the names its parameters bind.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { BindingElement, BindingName, Expression, ExpressionStatement, ForOfStatement, Identifier, IfStatement, Node, Statement, SwitchStatement, VariableDeclaration, VariableStatement } from "typescript/ast";
import { isArrayBindingPattern, isBinaryExpression, isBlock, isBreakStatement, isCaseClause, isDefaultClause, isElementAccessExpression, isExpressionStatement, isForOfStatement, isIdentifier, isIfStatement, isPropertyAccessExpression, isReturnStatement, isStringLiteral, isSwitchStatement, isVariableDeclarationList, isVariableStatement } from "typescript/ast/is";
import type { HostFn, K, Stmt, Value } from "@bend-bridge/core";
import { isOnArray, itemsOf, noMethod } from "./arrays.ts";
import { textOf } from "./constants.ts";
import { bind, type Context, declOf, emptyScope, fieldsOfCase, type Found, heldKind, hold, kindName, type Local, nameFor, nameIn, type Operand, presentKind, refuseForm, type Refusal, type Scope, type Signature } from "./context.ts";
import { ARITHMETIC, calculating, COMPOUND, noArithmetic, tagReadBy, tagTest } from "./operators.ts";
import { lifted, presenceTest, refuseOptional } from "./optional.ts";
import { signatureOf } from "./select.ts";
import { bare, declaredBy, docOf, isConst, methodIn, stepIn } from "./syntax.ts";
import { refusalOf, unknownName } from "./values.ts";

const LEAVE_LOOP = "return from the function, or move the loop into its own function";

/** The refusal of each statement that isn't translated. A new form adds a row. */
const REFUSED: ReadonlyMap<SyntaxKind, Refusal> = new Map([
  [SyntaxKind.ExpressionStatement, { what: "a statement with no result (a call or `void`)", fix: "Bend is pure: compute a value, and return it or assign it to a `let` local" }],
  [SyntaxKind.ForStatement, { what: "a `for` loop", fix: "loop over an array with `for (const x of xs)`" }],
  [SyntaxKind.ForInStatement, { what: "a `for...in` loop", fix: "iterate a Map or Record outside the proven function" }],
  [SyntaxKind.WhileStatement, { what: "a `while` loop", fix: "recurse on a value that shrinks each step" }],
  [SyntaxKind.DoStatement, { what: "a `do...while` loop", fix: "recurse on a value that shrinks each step" }],
  [SyntaxKind.BreakStatement, { what: "`break`", fix: LEAVE_LOOP }],
  [SyntaxKind.ContinueStatement, { what: "`continue`", fix: LEAVE_LOOP }],
  [SyntaxKind.ThrowStatement, { what: "`throw`", fix: "return a union case for the error instead (e.g. `{ status: \"failed\" }`)" }],
  [SyntaxKind.TryStatement, { what: "`try`", fix: "keep error handling in TypeScript, outside the proven function" }],
]);

/** How to write a pattern bend-ts refuses. */
const NAME_THE_VALUE = "name the value and read its fields";

/** What is wrong with a `break` that isn't its case's last statement, and the fix. */
const EARLY_BREAK = ["a `break` before the end of a case isn't translated", "end the case with its `break` or `return`"] as const;

/** The name one element of an object pattern binds, and the field it takes; or what the element is called, when it does more than that. */
const takenBy = ({ name, propertyName, dotDotDotToken, initializer }: BindingElement): { readonly name: Identifier; readonly field: string } | string => {
  if (dotDotDotToken) return "a rest pattern (`...others`)";
  if (initializer) return "a default in a pattern (`qty = 0`)";
  if (!name || !isIdentifier(name)) return "a nested pattern";
  const key = propertyName ?? name;
  return (isIdentifier(key) || isStringLiteral(key)) ? { name, field: key.text } : "a computed name in a pattern";
};

/** Whether a `break` at `n` ends a switch's case, and not a loop. */
const leavesSwitch = ({ parent }: Node): boolean => isCaseClause(parent) || isDefaultClause(parent) || ((isBlock(parent) || isIfStatement(parent)) && leavesSwitch(parent));

/** Why a statement of `st`'s kind is refused. */
const refusalFor = (st: Statement): Refusal => REFUSED.get(st.kind) ?? { what: "this statement", fix: "use const, let, assignment, return, if, for...of, and switch on a tag" };

/** Statements that bind names, and the scope after them. */
type Bound = { readonly stmts: readonly Stmt[]; readonly scope: Scope };

/** Statements as they are read, the scope after them, and whether some path runs past their end. */
type Run = Bound & { readonly goesOn: boolean };

/** One `let` for each name an object pattern takes a field of record `of` by. */
const takenApart = async (cx: Context, pattern: Exclude<BindingName, Identifier>, of: Operand, by: Local["by"], scope: Scope): Promise<Bound | undefined> => {
  if (isArrayBindingPattern(pattern)) return cx.refuse(pattern, "an array pattern isn't translated yet", "bind one name at a time");
  if (declOf(cx, of.k)?.kind !== "record") return cx.refuse(pattern, `a pattern takes apart a ${kindName(of.k)} here, and only a record can be`, NAME_THE_VALUE);
  const fields = fieldsOfCase(cx, of.k, undefined);
  const out: Stmt[] = [];
  let here = scope;
  for (const element of pattern.elements) {
    const taken = takenBy(element);
    if (typeof taken === "string") return cx.refuse(element, `${taken} isn't translated yet`, NAME_THE_VALUE);
    const { name, field } = taken;
    const k = fields.get(field);
    if (!k) return cx.refuse(element, `${kindName(of.k)} has no field ${field}`, "take a field the type declares");
    const symbol = await cx.checker.getSymbolAtLocation(name);
    if (!symbol) return undefined;
    const at = cx.where(element);
    const bound = bind(here, symbol, name.text, { k, by });
    out.push({ s: "let", name: bound.name, k, value: { v: "field", of: of.value, field, at }, at });
    here = bound.scope;
  }
  return { stmts: out, scope: here };
};

/** A value that arrives under one name, as a parameter or a loop's item: that name, and what a pattern written in its place binds. */
const received = async (cx: Context, to: BindingName, k: K, by: Local["by"], scope: Scope): Promise<(Bound & { readonly name: string }) | undefined> => {
  if (isIdentifier(to)) {
    const symbol = await cx.checker.getSymbolAtLocation(to);
    return symbol && { ...bind(scope, symbol, to.text, { k, by }), stmts: [] };
  }
  const held = hold(scope, nameFor(k), { k, by });
  const taken = await takenApart(cx, to, { value: { v: "var", name: held.name, at: cx.where(to) }, k }, by, held.scope);
  return taken && { ...taken, name: held.name };
};

/** What declaration `d` binds to `of`: its name, or each name of its pattern. */
const boundTo = async (cx: Context, d: VariableDeclaration, of: Operand, by: Local["by"], scope: Scope): Promise<Bound | undefined> => {
  if (!isIdentifier(d.name)) return takenApart(cx, d.name, of, by, scope);
  const symbol = await cx.checker.getSymbolAtLocation(d.name);
  if (!symbol) return undefined;
  const bound = bind(scope, symbol, d.name.text, { k: of.k, by });
  return { stmts: [{ s: "let", name: bound.name, k: of.k, value: of.value, at: cx.where(d) }], scope: bound.scope };
};

/** A `const` or `let` statement's bindings, and the scope after them. */
const lets = async (cx: Context, st: VariableStatement, scope: Scope): Promise<Bound | undefined> => {
  const by = declaredBy(st.declarationList);
  if (!by) return cx.refuse(st, "a `var` or `using` local isn't translated yet", "declare it with const, or with let when it is assigned again");
  const out: Stmt[] = [];
  let here = scope;
  for (const d of st.declarationList.declarations) {
    const written = d.name.getText();
    if (!d.initializer) return cx.refuse(d, `\`${written}\` has no value`, "give the local its value where it is declared");
    const declared = d.type ? await cx.kindAt(d.name, `${by} ${written}`) : undefined;
    if (d.type && !declared) return undefined;
    const v = await cx.read.value(cx, d.initializer, declared, here);
    const k = declared ?? (v && (await cx.read.kindOf(cx, v, d.initializer, here)));
    if (!v || !k) return undefined;
    const bound = await boundTo(cx, d, { value: v, k }, by, here);
    if (!bound) return undefined;
    out.push(...bound.stmts);
    here = bound.scope;
  }
  return { stmts: out, scope: here };
};

/** Why `target` can't be assigned to: only a `let` local can. */
const unassignable = async (cx: Context, target: Expression, scope: Scope): Promise<undefined> => {
  const text = target.getText();
  if (isPropertyAccessExpression(target)) return cx.refuse(target, `\`${text}\` is a field, and it is assigned here`, "build a new object with the changed field");
  if (isElementAccessExpression(target)) return cx.refuse(target, `\`${text}\` is an item of an array or object, and it is assigned here`, "build a new array with the changed item");
  if (!isIdentifier(target)) return cx.refuse(target, "destructuring isn't translated yet", "assign one local at a time");
  const name = await nameIn(cx, target, scope);
  const local = name === undefined ? undefined : scope.locals.get(name);
  return local ? cx.refuse(target, `\`${text}\` is a ${local.by}, and it is assigned here`, "copy it into a let local first") : unknownName(cx, target);
};

/** An assignment: what it assigns to, the expression its value comes from, and that value, given the local it assigns to and that local's declared type. */
type Assignment = { readonly to: Expression; readonly from: Expression; readonly valueFor: (name: string, k: K) => Promise<Value | undefined> };

/** What the step `e` gives `target`, local `name`, whose type here is `k`: 1 more or 1 less. */
const stepped = (cx: Context, e: Expression, { target, by }: { readonly target: Expression; readonly by: "+" | "-" }, name: string, k: K, scope: Scope): Value | undefined => {
  if (k.k === "maybe") return refuseOptional(cx, target, k, scope);
  const op = k.k === "num" ? calculating(k, by === "+" ? "add" : "sub") : undefined;
  if (!op) return cx.refuse(e, ...noArithmetic(`${by}${by}`, k));
  const at = cx.where(e);
  return { v: "op", op, args: [{ v: "var", name, at }, { v: "lit", k, value: 1, at }], at };
};

/** The assignment `e` makes: `x = value`, `x += value` and its like, or `x++` and its like. Undefined when it makes none. */
const assignmentIn = (cx: Context, e: Expression, scope: Scope): Assignment | undefined => {
  const step = stepIn(e);
  if (step) return { to: step.target, from: e, valueFor: (name, k) => Promise.resolve(stepped(cx, e, step, name, heldKind(scope, name) ?? k, scope)) };
  if (!isBinaryExpression(e)) return undefined;
  if (e.operatorToken.kind === SyntaxKind.EqualsToken) return { to: e.left, from: e.right, valueFor: (_, k) => cx.read.value(cx, e.right, k, scope) };
  const compound = COMPOUND.get(e.operatorToken.kind);
  return compound === undefined ? undefined : { to: e.left, from: e, valueFor: (_, k) => cx.read.calculated(cx, e, ARITHMETIC.get(compound), k, scope) };
};

/** `scope` where none of the variables in `sets` is known to be present. */
const withoutPresent = (scope: Scope, sets: ReadonlySet<string>): Scope => ({ ...scope, present: new Set([...scope.present].filter((name) => !sets.has(name))) });

/** `scope` where any path through `st` may have run: a variable that `st` gives a new value isn't known to be present. */
const unset = async (cx: Context, st: Statement, scope: Scope): Promise<Scope> => {
  if (!scope.present.size) return scope;
  const targets: Identifier[] = [];
  const visit = (n: Node): void => {
    const assignment = isExpressionStatement(n) ? assignmentIn(cx, bare(n.expression), scope) : undefined;
    const target = assignment && bare(assignment.to);
    if (target && isIdentifier(target)) targets.push(target);
    n.forEachChild(visit);
  };
  visit(st);
  const sets = new Set<string>();
  for (const target of targets) {
    const name = await nameIn(cx, target, scope);
    if (name !== undefined) sets.add(name);
  }
  return withoutPresent(scope, sets);
};

/** A statement that is an expression: only an assignment to a `let` local has a meaning in Bend. */
const setOf = async (cx: Context, st: ExpressionStatement, scope: Scope): Promise<Run | undefined> => {
  const e = bare(st.expression);
  const assignment = assignmentIn(cx, e, scope);
  if (!assignment) {
    const method = methodIn(e);
    const why = method && noMethod(method.name.text);
    return why && (await isOnArray(cx, method)) ? cx.refuse(st, ...why) : refuseForm(cx, st, refusalOf(e) ?? refusalFor(st));
  }
  const target = bare(assignment.to);
  const name = isIdentifier(target) ? await nameIn(cx, target, scope) : undefined;
  const local = name === undefined ? undefined : scope.locals.get(name);
  if (name === undefined || local?.by !== "let") return unassignable(cx, target, scope);
  const v = await assignment.valueFor(name, local.k);
  const k = v && (await cx.read.kindOf(cx, v, assignment.from, scope));
  if (!k) return undefined;
  // TypeScript takes any number for a `let` whose type came from a literal: `let n = 0` is a Nat here.
  if (k.k === "num" && kindName(k) !== kindName(presentKind(local.k))) return cx.refuse(e, `\`${target.getText()}\` is a ${kindName(local.k)}, and it is assigned a ${kindName(k)}`, `declare it with its type, e.g. \`let ${target.getText()}: ${kindName(k)} = ...\``);
  scope.tested.delete(name);
  const { value } = lifted({ value: v, k }, local.k);
  return { stmts: [{ s: "set", name, value, at: cx.where(st) }], scope: withoutPresent(scope, new Set([name])), goesOn: true };
};

/** `for (const x of xs) body`, over an array. */
const eachOf = async (cx: Context, st: ForOfStatement, ret: K, scope: Scope): Promise<Run | undefined> => {
  const head = st.initializer;
  if (st.awaitModifier) return cx.refuse(st, "a `for await` loop isn't translated yet", "await the items in TypeScript, and pass them in as an array");
  const d = isVariableDeclarationList(head) && isConst(head) ? head.declarations[0] : undefined;
  if (!d) return cx.refuse(head, "a `for...of` loop is translated only when it declares its item with const", "write `for (const x of xs)`");
  const items = await itemsOf(cx, st.expression, scope);
  if (!items) return undefined;
  const { list, item: k } = items;
  // A round starts with what the one before it set.
  const after = await unset(cx, st, scope);
  const item = await received(cx, d.name, k, "const", after);
  const body = item && (await stmts(cx, [st.statement], ret, item.scope));
  return body && { stmts: [{ s: "each", item: item.name, k, list, body: [...item.stmts, ...body.stmts], at: cx.where(st) }], scope: after, goesOn: true };
};

/** Both sides of `st`, each read in its own scope. */
const sidesOfIf = async (cx: Context, st: IfStatement, ret: K, inYes: Scope, inNo: Scope): Promise<{ readonly yes: Run; readonly no: Run } | undefined> => {
  const yes = await stmts(cx, [st.thenStatement], ret, inYes);
  const no = st.elseStatement ? await stmts(cx, [st.elseStatement], ret, inNo) : { stmts: [], scope: inNo, goesOn: true };
  return yes && no && { yes, no };
};

/** The tags a value of type `k` can have. */
const tagsOfKind = (cx: Context, k: K | undefined): readonly string[] => {
  const d = declOf(cx, k);
  return d?.kind === "union" ? d.cases.map((c) => c.tag) : d?.kind === "enum" ? d.values.map((x) => x.value) : [];
};

/** What runs for some of a variable's tags. */
type Arm = { readonly tags: readonly string[]; readonly run: Run };

/** The branch `st` is on the tag of variable `on`. It goes on where the side some tag takes does. */
const branchOn = async (cx: Context, st: Statement, on: string, arms: readonly Arm[], otherwise: Run, scope: Scope): Promise<Run> => {
  const taken = tagsOfKind(cx, heldKind(scope, on)).map((tag) => arms.find((a) => a.tags.includes(tag))?.run ?? otherwise);
  const branch: Stmt = { s: "branch", on, arms: arms.map(({ tags, run }) => ({ tags, body: run.stmts })), otherwise: otherwise.stmts, at: cx.where(st) };
  return { stmts: [branch], scope: await unset(cx, st, scope), goesOn: taken.some((run) => run.goesOn) };
};

/**
 * `if (x === undefined)` and its like, on an optional variable `on`; `tag` is what the test is true of. The variable is its inner
 * value in the present side, and stays so after the `if` when only that side goes on.
 */
const presenceIf = async (cx: Context, st: IfStatement, on: string, tag: "none" | "some", ret: K, scope: Scope): Promise<Run | undefined> => {
  const present: Scope = { ...scope, present: new Set(scope.present).add(on) };
  const sides = await (tag === "some" ? sidesOfIf(cx, st, ret, present, scope) : sidesOfIf(cx, st, ret, scope, present));
  if (!sides) return undefined;
  const { yes, no } = sides;
  const [some, none] = tag === "some" ? [yes, no] : [no, yes];
  const branch: Stmt = { s: "branch", on, arms: [{ tags: [tag], body: yes.stmts }], otherwise: no.stmts, at: cx.where(st) };
  return { stmts: [branch], scope: some.goesOn && !none.goesOn ? some.scope : await unset(cx, st, scope), goesOn: some.goesOn || none.goesOn };
};

const ifOf = async (cx: Context, st: IfStatement, ret: K, scope: Scope): Promise<Run | undefined> => {
  const presence = await presenceTest(cx, st.expression, scope);
  if (presence) return presenceIf(cx, st, presence.on, presence.tag, ret, scope);
  const test = await tagTest(cx, st.expression, scope);
  if (test) scope.tested.delete(test.on);
  const cond = test ? undefined : await cx.read.condition(cx, st.expression, scope);
  if (!test && !cond) return undefined;
  const sides = await sidesOfIf(cx, st, ret, scope, scope);
  if (!sides) return undefined;
  const { yes, no } = sides;
  if (test) return branchOn(cx, st, test.on, [{ tags: test.tags, run: test.when ? yes : no }], test.when ? no : yes, scope);
  return cond && { stmts: [{ s: "if", cond, yes: yes.stmts, no: no.stmts, at: cx.where(st) }], scope: await unset(cx, st, scope), goesOn: yes.goesOn || no.goesOn };
};

/** A switch on a tag. A clause falls through into the next until one ends with `break` (dropped) or returns, as in JavaScript. */
const switchOf = async (cx: Context, st: SwitchStatement, ret: K, scope: Scope): Promise<Run | undefined> => {
  const subj = st.expression;
  const on = await tagReadBy(cx, subj, scope);
  if (!on) return cx.refuse(subj, "only a switch on a union's tag (or on a set of string literals) is translated", "switch on the tag field, e.g. `switch (state.status)`");
  scope.tested.delete(on);
  const clauses = st.caseBlock.clauses;
  const bodyFrom = (i: number): Statement[] => {
    const body: Statement[] = [];
    for (const c of clauses.slice(i)) {
      const last = c.statements.at(-1);
      if (last && isBreakStatement(last)) return [...body, ...c.statements.slice(0, -1)];
      body.push(...c.statements);
    }
    return body;
  };
  const arms: Arm[] = [];
  let otherwise: Run = { stmts: [], scope, goesOn: true };
  for (const [i, c] of clauses.entries()) {
    if (c.statements.some((s, j) => isBreakStatement(s) && j < c.statements.length - 1)) return cx.refuse(c, ...EARLY_BREAK);
    const run = await stmts(cx, bodyFrom(i), ret, scope);
    if (!run) return undefined;
    if (!isCaseClause(c)) { otherwise = run; continue; }
    const tag = await textOf(cx, c.expression);
    if (tag === undefined) return cx.refuse(c.expression, "a case label must be a string literal", "write the tag, e.g. `case \"paid\":`");
    arms.push({ tags: [tag], run });
  }
  return branchOn(cx, st, on, arms, otherwise, scope);
};

/** A `return` of `e`, written at `at`: a statement of its own, or an arrow's whole body. */
const returned = async (cx: Context, e: Expression, at: Node, ret: K, scope: Scope): Promise<Run | undefined> => {
  const v = await cx.read.value(cx, e, ret, scope);
  return v && { stmts: [{ s: "return", value: v, at: cx.where(at) }], scope, goesOn: false };
};

const stmtOf = async (cx: Context, st: Statement, ret: K, scope: Scope): Promise<Run | undefined> => {
  if (isBlock(st)) return stmts(cx, st.statements, ret, scope);
  if (isReturnStatement(st)) return st.expression ? returned(cx, st.expression, st, ret, scope) : cx.refuse(st, "a `return` without a value", "return a value of the function's type");
  if (isVariableStatement(st)) {
    const bound = await lets(cx, st, scope);
    return bound && { ...bound, goesOn: true };
  }
  if (isIfStatement(st)) return ifOf(cx, st, ret, scope);
  if (isSwitchStatement(st)) return switchOf(cx, st, ret, scope);
  if (isForOfStatement(st)) return eachOf(cx, st, ret, scope);
  if (isExpressionStatement(st)) return setOf(cx, st, scope);
  if (isBreakStatement(st) && leavesSwitch(st)) return cx.refuse(st, ...EARLY_BREAK);
  return refuseForm(cx, st, refusalFor(st));
};

/** Statements in order, each in the scope the one before it leaves. Of the scope inside, only which variables are present is known after them. */
const stmts = async (cx: Context, list: readonly Statement[], ret: K, scope: Scope): Promise<Run | undefined> => {
  const out: Stmt[] = [];
  // A tag tested in this list isn't known after it.
  const tested = new Map(scope.tested);
  let here: Scope = { ...scope, tested };
  let goesOn = true;
  for (const st of list) {
    const run = await stmtOf(cx, st, ret, here);
    if (!run) return undefined;
    out.push(...run.stmts);
    here = run.scope;
    goesOn &&= run.goesOn;
  }
  // A variable this list branches on, or sets, may have fewer cases after it than where its tag was tested.
  for (const [name, cases] of scope.tested) if (tested.get(name) !== cases) scope.tested.delete(name);
  return { stmts: out, scope: { ...scope, present: here.present }, goesOn };
};

/** A function's parameters, by their names in the IR, and what the patterns among them bind before its body runs. */
type Opening = Bound & { readonly params: HostFn["params"] };

const openingOf = async (cx: Context, { params }: Signature): Promise<Opening | undefined> => {
  const names = new Map<BindingName, string>();
  const out: Stmt[] = [];
  let scope = emptyScope(undefined);
  // The names the app wrote come first, so none of them has to change for a pattern's.
  for (const { name: to, k } of [...params.filter((p) => isIdentifier(p.name)), ...params.filter((p) => !isIdentifier(p.name))]) {
    const param = await received(cx, to, k, "parameter", scope);
    if (!param) return undefined;
    names.set(to, param.name);
    out.push(...param.stmts);
    scope = param.scope;
  }
  return { params: params.flatMap(({ name: to, k }) => { const name = names.get(to); return name === undefined ? [] : [{ name, k }]; }), stmts: out, scope };
};

/** The function `f`, its signature and then its body. Reading a body finds the helpers it calls. */
export const readFunction = async (cx: Context, f: Found): Promise<HostFn | undefined> => {
  const { written: { fn, st }, target: { id, name } } = f;
  const signature = await signatureOf(cx, f);
  const opening = signature && (await openingOf(cx, signature));
  if (!opening) return undefined;
  const { ret } = signature;
  const { params, scope } = opening;
  const body = !fn.body ? cx.refuse(st, `${name} has no body`, "give it a body") : isBlock(fn.body) ? await stmts(cx, fn.body.statements, ret, scope) : await returned(cx, fn.body, fn.body, ret, scope);
  return body && { id, name, doc: docOf(st), params, ret, body: [...opening.stmts, ...body.stmts], at: cx.where(st) };
};
