/**
 * Statements to host statements: the dispatcher, assignments and calls on a line of their own, branches and returns, and a function's whole body with the names its parameters bind. Declarations are in bindings.ts, loops in loops.ts, and what an assignment sets in assignments.ts.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { ArrowFunction, BindingName, CallExpression, Expression, IfStatement, Node, PropertyAccessExpression, ReturnStatement, Statement, SwitchStatement } from "typescript/ast";
import { isBinaryExpression, isBlock, isBreakStatement, isCallExpression, isCaseClause, isContinueStatement, isDefaultClause, isExpressionStatement, isForOfStatement, isForStatement, isIdentifier, isIfStatement, isPrefixUnaryExpression, isPropertyAccessExpression, isReturnStatement, isSwitchStatement, isVariableStatement, isWhileStatement } from "typescript/ast/is";
import { tagsOf } from "@bend-bridge/core";
import type { HostFn, K, Stmt, Value } from "@bend-bridge/core";
import { affixesAfter, whereTold } from "./affixes.ts";
import { isOnArray, noMethod } from "./arrays.ts";
import { addToSet, assignmentIn, rearrange, rearrangementIn, setBy } from "./assignments.ts";
import { lets } from "./bindings.ts";
import { caseNamed, sidesOf } from "./constants.ts";
import { caseWhenTrue, type Context, declOf, eitherIn, emptyScope, type Found, heldKind, nameIn, readWithin, type Refusal, refuseForm, type Run, type Scope, type Signature } from "./context.ts";
import { countedOf, eachOf, forEachOf, whileOf } from "./loops.ts";
import { mapMethodRefusal } from "./maps.ts";
import { readUntold } from "./narrowing.ts";
import { allOf, negatedIf, settled } from "./operators.ts";
import { asksWhetherAbsent, leftAfter, presenceTest, whereKnown } from "./optional.ts";
import { received } from "./patterns.ts";
import { askedPlain, plainNamed } from "./plains.ts";
import { signatureOf } from "./select.ts";
import { setMethodRefusal, setNamed } from "./sets.ts";
import { type Alternative, alternativesIn, bare, docOf, joinedBy, leftAt, mentions, methodIn, typeofIn } from "./syntax.ts";
import { refusalOf } from "./values.ts";

/** The refusal of each statement that isn't translated. A new form adds a row. */
const REFUSED: ReadonlyMap<SyntaxKind, Refusal> = new Map([
  [SyntaxKind.ExpressionStatement, { what: "a statement with no result (a call or `void`)", fix: "Bend is pure: compute a value, and return it or assign it to a `let` local" }],
  [SyntaxKind.ForInStatement, { what: "a `for...in` loop", fix: "iterate a Map or Record outside the proven function" }],
  [SyntaxKind.DoStatement, { what: "a `do...while` loop", fix: "write a for loop with a count, or for...of" }],
  // A labelled `break` or `continue` is always inside one of these.
  [SyntaxKind.LabeledStatement, { what: "a labelled loop, `break` or `continue`", fix: "return from the function, or move the inner loop into its own function" }],
  [SyntaxKind.ThrowStatement, { what: "`throw`", fix: "return a union case for the error instead (e.g. `{ status: \"failed\" }`)" }],
  [SyntaxKind.TryStatement, { what: "`try`", fix: "keep error handling in TypeScript, outside the proven function" }],
]);

/** What is wrong with a `break` that isn't its case's last statement, and the fix. */
const EARLY_BREAK = ["a `break` before the end of a case isn't translated", "end the case with its `break` or `return`"] as const;

/** Whether a `break` at `n` ends a switch's case, and not a loop. */
const leavesSwitch = ({ parent }: Node): boolean => isCaseClause(parent) || isDefaultClause(parent) || ((isBlock(parent) || isIfStatement(parent)) && leavesSwitch(parent));

/** Why a statement of this `kind` is refused. */
const refusalFor = (kind: SyntaxKind): Refusal => REFUSED.get(kind) ?? { what: "this statement", fix: "use const, let, assignment, return, if, for, for...of, and switch on a tag" };

/** What the body of a `forEach` callback does: its statements, or the one expression it is. */
const roundOf = (cx: Context, body: ArrowFunction["body"], ret: K, scope: Scope): Promise<Run | undefined> => (isBlock(body) ? stmts(cx, [body], ret, scope) : inOrder(cx, [body], (e, here) => ranFor(cx, e, ret, here), scope));

/** What the call of an array's `method`, which `e` writes on a line of its own, does: it changes a local's own array in place or loops over the array, or is refused. */
const ranOnArray = async (cx: Context, e: CallExpression, method: PropertyAccessExpression, ret: K, scope: Scope): Promise<Run | undefined> => {
  const rearrangement = rearrangementIn(e);
  if (rearrangement) return rearrange(cx, rearrangement, scope);
  if (method.name.text === "forEach") return forEachOf(cx, e, method, scope, (body, inside) => roundOf(cx, body, ret, inside));
  const why = noMethod(method.name.text);
  return why ? cx.refuse(e, ...why) : refuseForm(cx, e, refusalFor(SyntaxKind.ExpressionStatement));
};

/** An expression run for what it does, as a statement or as the whole body of a `forEach` callback: an assignment, or a call that changes a local's own array or `Set`, or loops over an array. */
const ranFor = async (cx: Context, written: Expression, ret: K, scope: Scope): Promise<Run | undefined> => {
  const e = bare(written);
  const assignment = assignmentIn(cx, e, scope);
  if (assignment) return setBy(cx, e, assignment, scope);
  const method = methodIn(e);
  if (method && isCallExpression(e) && (await isOnArray(cx, method))) return ranOnArray(cx, e, method, ret, scope);
  const set = method?.name.text === "add" ? await setNamed(cx, method.expression, scope) : undefined;
  if (method && set && isCallExpression(e)) return addToSet(cx, e, method.expression, set, scope);
  return refuseForm(cx, e, (method && ((await mapMethodRefusal(cx, method)) ?? (await setMethodRefusal(cx, method)))) ?? refusalOf(e) ?? refusalFor(SyntaxKind.ExpressionStatement));
};

/** The variable whose tag `read` reads: `x.tag` of a union, `x` itself when it is a set of string literals, or `typeof x` when it is one of several plain values. */
const tagReadBy = async (cx: Context, read: Expression, scope: Scope): Promise<string | undefined> => {
  const asked = typeofIn(read);
  if (asked) {
    const name = isIdentifier(asked) ? await nameIn(cx, asked, scope) : undefined;
    return name !== undefined && eitherIn(cx, heldKind(scope, name)) ? name : undefined;
  }
  const subject = isPropertyAccessExpression(read) && !read.questionDotToken ? read.expression : read;
  const on = isIdentifier(subject) ? await nameIn(cx, subject, scope) : undefined;
  const d = on === undefined ? undefined : declOf(cx, heldKind(scope, on));
  const readsTag = isPropertyAccessExpression(read) ? d?.kind === "union" && d.tagKey === read.name.text : d?.kind === "enum";
  return readsTag ? on : undefined;
};

/** What a condition tests of a variable's tag: the variable, the tags, and whether it is true `when` the tag is one of them. */
type TagTest = { readonly on: string; readonly tags: readonly string[]; readonly when: boolean };

/** The one test that `tests` make, joined by `token` (`||` or `&&`); undefined when they aren't all of one variable's tag, or make no one test. */
const tagTests = async (cx: Context, tests: readonly Expression[], token: SyntaxKind, scope: Scope): Promise<TagTest | undefined> => {
  const read: TagTest[] = [];
  for (const test of tests) {
    const one = await tagTest(cx, test, scope);
    if (!one) return undefined;
    read.push(one);
  }
  const [first, ...rest] = read;
  if (!first || !rest.length) return first;
  // a || b on one variable is true for both sets; a && b of two "not" tests is false for both.
  const join = token === SyntaxKind.BarBarToken;
  return read.every(({ on, when }) => on === first.on && when === join) ? { on: first.on, tags: read.flatMap(({ tags }) => tags), when: join } : undefined;
};

/** The test a boolean tag read as a condition is, such as `x.ok`; undefined for any other expression. */
const tagHeld = async (cx: Context, e: Expression, scope: Scope): Promise<TagTest | undefined> => {
  const on = isPropertyAccessExpression(e) ? await tagReadBy(cx, e, scope) : undefined;
  const tag = isPropertyAccessExpression(e) && on !== undefined ? caseWhenTrue(cx, heldKind(scope, on), e.name.text) : undefined;
  return on !== undefined && tag !== undefined ? { on, tags: [tag], when: true } : undefined;
};

/** The test `x.tag === "a"` (or `!==`, or a boolean tag on its own, or `!`, `||` or `&&` of those on one variable) is; undefined for any other condition. */
const tagTest = async (cx: Context, condition: Expression, scope: Scope): Promise<TagTest | undefined> => {
  const e = bare(condition);
  if (isPrefixUnaryExpression(e) && e.operator === SyntaxKind.ExclamationToken) {
    const test = await tagTest(cx, e.operand, scope);
    return test && { ...test, when: !test.when };
  }
  if (!isBinaryExpression(e)) return tagHeld(cx, e, scope);
  const op = e.operatorToken.kind;
  if (op === SyntaxKind.BarBarToken || op === SyntaxKind.AmpersandAmpersandToken) return tagTests(cx, joinedBy(e, op), op, scope);
  if (op !== SyntaxKind.EqualsEqualsEqualsToken && op !== SyntaxKind.ExclamationEqualsEqualsToken) return undefined;
  const { typed, other } = await sidesOf(cx, e.left, e.right);
  const tag = await caseNamed(cx, other);
  const on = tag === undefined ? undefined : await tagReadBy(cx, bare(typed), scope);
  // A `typeof` compared with what it never is has no arm. It is refused where it is read as a value.
  if (on && tag !== undefined && typeofIn(typed) && !tagsOf(heldKind(scope, on), cx.decls).includes(tag)) return undefined;
  return on && tag !== undefined ? { on, tags: [tag], when: op === SyntaxKind.EqualsEqualsEqualsToken } : undefined;
};

/** The `else` of `st`; nothing runs when it has none. */
const elseOf = async (cx: Context, st: IfStatement, ret: K, scope: Scope): Promise<Run | undefined> => (st.elseStatement ? stmts(cx, [st.elseStatement], ret, scope) : { stmts: [], scope });

/** Both sides of `st`, each read in its own scope. */
const sidesOfIf = async (cx: Context, st: IfStatement, ret: K, inYes: Scope, inNo: Scope): Promise<{ readonly yes: Run; readonly no: Run } | undefined> => {
  const yes = await stmts(cx, [st.thenStatement], ret, inYes);
  const no = await elseOf(cx, st, ret, inNo);
  return yes && no && { yes, no };
};

/** What runs for some of a variable's tags. */
type Arm = { readonly tags: readonly string[]; readonly run: Run };

/** The branch `st` is on the tag of variable `on`. */
const branchOn = (cx: Context, st: Statement, on: string, arms: readonly Arm[], otherwise: Run, scope: Scope): Run => ({
  stmts: [{ s: "branch", on, arms: arms.map(({ tags, run }) => ({ tags, body: run.stmts })), otherwise: otherwise.stmts, at: cx.where(st) }],
  scope,
});

/** `scope` where `test` is true, and where it is false. */
const toldApart = (cx: Context, { on, tags, when }: TagTest, scope: Scope): { readonly yes: Scope; readonly no: Scope } => {
  const [listed, others] = [whereKnown(cx, { on, tags }, scope), whereKnown(cx, { on, tags, not: true }, scope)];
  return when ? { yes: listed, no: others } : { yes: others, no: listed };
};

/** `if (test)`, on the tag of a variable: a branch on that. */
const testedIf = async (cx: Context, st: IfStatement, test: TagTest, ret: K, scope: Scope): Promise<Run | undefined> => {
  scope.tested.delete(test.on);
  const within = toldApart(cx, test, scope);
  const sides = await sidesOfIf(cx, st, ret, within.yes, within.no);
  return sides && branchOn(cx, st, test.on, [{ tags: test.tags, run: test.when ? sides.yes : sides.no }], test.when ? sides.no : sides.yes, scope);
};

/** One condition or more, which all have to hold. */
type Tests = readonly [Expression, ...Expression[]];

/** `if (test && rest)`, on the tag of a variable: `if (rest)` on the side where `test` is true, and the `else` on the other, each read in the scope it has there. */
const openedIf = async (cx: Context, st: IfStatement, test: TagTest, rest: Tests, ret: K, scope: Scope): Promise<Run | undefined> => {
  const { on, tags, when } = test;
  const within = toldApart(cx, test, scope);
  const yes = await ifAll(cx, st, rest, ret, within.yes);
  const no = yes && (await elseOf(cx, st, ret, within.no));
  return no && branchOn(cx, st, on, [{ tags, run: when ? yes : no }], when ? no : yes, scope);
};

/** `st` as an `if` on the value `cond`, or the one side it runs where that is settled. */
const ifOn = async (cx: Context, st: IfStatement, cond: Value, ret: K, inside: Scope, scope: Scope): Promise<Run | undefined> => {
  const answered = settled(cond);
  if (answered !== undefined) return answered ? stmts(cx, [st.thenStatement], ret, inside) : elseOf(cx, st, ret, inside);
  const sides = await sidesOfIf(cx, st, ret, whereTold(inside, cond, true), whereTold(inside, cond, false));
  return sides && { stmts: [{ s: "if", cond, yes: sides.yes.stmts, no: sides.no.stmts, at: cx.where(st) }], scope };
};

/** `st` as an `if` on the value of `tests` ({@link ifOn}). */
const plainIf = async (cx: Context, st: IfStatement, tests: Tests, ret: K, inside: Scope, scope: Scope): Promise<Run | undefined> => {
  const cond = await allOf(cx, tests, inside);
  return cond && ifOn(cx, st, cond, ret, inside, scope);
};

/** `if (test && rest)`, on the tag of a variable of type `k`, with `tests` for its whole condition: a plain `if`, unless `rest` or the body reads a field that only some of the variable's cases have, or uses a variable that is one of several plain values. */
const tagIf = async (cx: Context, st: IfStatement, test: TagTest, k: K, tests: Tests, rest: Tests, ret: K, scope: Scope): Promise<Run | undefined> => {
  const of: Value = { v: "var", name: test.on, at: cx.where(st) };
  const { needed, made } = await readUntold(scope, { of, k, cases: undefined }, (inside) => plainIf(cx, st, tests, ret, inside, scope));
  if (!needed) return made;
  scope.tested.delete(test.on);
  return openedIf(cx, st, test, rest, ret, scope);
};

/** `st`, with `tests` as its condition. */
const ifAll = async (cx: Context, st: IfStatement, tests: Tests, ret: K, scope: Scope): Promise<Run | undefined> => {
  const [first, second, ...more] = tests;
  const presence = await presenceTest(cx, first, scope);
  if (presence && !second) return testedIf(cx, st, { on: presence.on, tags: [presence.tag], when: true }, ret, scope);
  // An `else` runs on both sides of the branch, so one that reads the variable would read two types.
  if (presence?.tag === "some" && second && !(st.elseStatement && mentions(st.elseStatement, presence.written)))
    return openedIf(cx, st, { on: presence.on, tags: ["some"], when: true }, [second, ...more], ret, scope);
  const test = await tagTests(cx, tests, SyntaxKind.AmpersandAmpersandToken, scope);
  if (test) return testedIf(cx, st, test, ret, scope);
  const left = await tagTest(cx, first, scope);
  const k = left && heldKind(scope, left.on);
  return left && k && second ? tagIf(cx, st, left, k, tests, [second, ...more], ret, scope) : plainIf(cx, st, tests, ret, scope, scope);
};

/** Whether `st` always ends its function's run, its round or its loop, so nothing after it runs. */
const isLast = (st: Statement | undefined): boolean => {
  if (!st) return false;
  if (isBlock(st)) return isLast(st.statements.at(-1));
  return isReturnStatement(st) || isContinueStatement(st) || isBreakStatement(st) || (isIfStatement(st) && isLast(st.thenStatement) && isLast(st.elseStatement));
};

/** `st`, with the one `alternative` as its condition. */
const ifAlternative = async (cx: Context, st: IfStatement, { e, holds }: Alternative, ret: K, scope: Scope): Promise<Run | undefined> => {
  if (holds) return ifAll(cx, st, joinedBy(e, SyntaxKind.AmpersandAmpersandToken), ret, scope);
  const presence = await presenceTest(cx, e, scope);
  if (presence) return testedIf(cx, st, { on: presence.on, tags: [presence.tag === "none" ? "some" : "none"], when: true }, ret, scope);
  const test = await tagTest(cx, e, scope);
  if (test) return testedIf(cx, st, { ...test, when: !test.when }, ret, scope);
  const read = await cx.read.condition(cx, e, scope);
  return read && ifOn(cx, st, negatedIf(true, read, cx.where(e)), ret, scope, scope);
};

/**
 * The alternatives of `st`'s condition, where all are false after `st` and one of them tests a variable. Undefined where the whole condition is one test of a variable,
 * and where the body asks again whether a tested variable is absent: read once for each alternative, the body would ask that where it is already known.
 */
const falseAfter = async (cx: Context, st: IfStatement, scope: Scope): Promise<readonly Alternative[] | undefined> => {
  const alternatives = alternativesIn(st.expression);
  if (st.elseStatement || alternatives.length < 2 || !isLast(st.thenStatement) || (await tagTest(cx, st.expression, scope))) return undefined;
  let says = false;
  for (const { e } of alternatives) {
    const presence = await presenceTest(cx, e, scope);
    if (presence && (await asksWhetherAbsent(cx, st.thenStatement, presence.written))) return undefined;
    says ||= presence !== undefined || (await tagTest(cx, e, scope)) !== undefined;
  }
  return says ? alternatives : undefined;
};

/** The `if` statement `st`. `if (a || b) return x;` is read as `if (a) return x; if (b) return x;` where what `a` or `b` tests is then known after it. */
const ifOf = async (cx: Context, st: IfStatement, ret: K, scope: Scope): Promise<Run | undefined> => {
  const alternatives = await falseAfter(cx, st, scope);
  return alternatives ? inOrder(cx, alternatives, (alternative, here) => ifAlternative(cx, st, alternative, ret, here), scope) : ifAll(cx, st, joinedBy(st.expression, SyntaxKind.AmpersandAmpersandToken), ret, scope);
};

/** A switch on a tag. A clause falls through into the next until one ends with `break` (dropped) or returns, as in JavaScript. */
const switchOf = async (cx: Context, st: SwitchStatement, ret: K, scope: Scope): Promise<Run | undefined> => {
  const subj = st.expression;
  const on = await tagReadBy(cx, subj, scope);
  const asked = typeofIn(subj);
  if (!on && asked) return (await askedPlain(cx, asked, scope)) && cx.refuse(subj, `\`${subj.getText()}\` is switched on, and only the \`typeof\` of a variable can be`, "hold the value in a const first, and switch on the `typeof` of that");
  if (!on) return cx.refuse(subj, "only a switch on a union's tag (or on a set of string literals) is translated", "switch on the tag field, e.g. `switch (state.status)`");
  scope.tested.delete(on);
  const clauses = st.caseBlock.clauses;
  const bodyFrom = (i: number): Statement[] => {
    const body: Statement[] = [];
    for (const c of clauses.slice(i)) {
      const last = c.statements.at(-1);
      if (last && isBreakStatement(last)) return [...body, ...c.statements.slice(0, -1)];
      body.push(...c.statements);
      if (isLast(last)) return body;
    }
    return body;
  };
  const k = heldKind(scope, on);
  const labels = new Map<Node, string>();
  for (const c of clauses) {
    if (!isCaseClause(c)) continue;
    const tag = asked && k ? await plainNamed(cx, asked, k, c.expression) : await caseNamed(cx, c.expression);
    if (tag === undefined) return asked ? undefined : cx.refuse(c.expression, "a case label must be a string or boolean literal","write the tag, e.g. `case \"paid\":`");
    labels.set(c, tag);
  }
  const arms: Arm[] = [];
  let otherwise: Run = { stmts: [], scope };
  for (const [i, c] of clauses.entries()) {
    const label = labels.get(c);
    if (c.statements.some((s, j) => isBreakStatement(s) && j < c.statements.length - 1)) return cx.refuse(c, ...EARLY_BREAK);
    const run = await stmts(cx, bodyFrom(i), ret, whereKnown(cx, label === undefined ? { on, tags: [...labels.values()], not: true } : { on, tags: [label] }, scope));
    if (!run) return undefined;
    if (label === undefined) otherwise = run;
    else arms.push({ tags: [label], run });
  }
  return branchOn(cx, st, on, arms, otherwise, scope);
};

/** A `return` of `e`, written at `at`: a statement of its own, or an arrow's whole body. */
const returned = async (cx: Context, e: Expression, at: Node, ret: K, scope: Scope): Promise<Run | undefined> => {
  const v = await cx.read.value(cx, e, ret, scope);
  return v && { stmts: [{ s: "return", value: v, at: cx.where(at) }], scope };
};

/** What the `return` statement `st` does: it gives the function's result, or, in the callback of a `forEach`, goes on to the next item. */
const returnOf = async (cx: Context, st: ReturnStatement, ret: K, scope: Scope): Promise<Run | undefined> => {
  const left = leftAt(st);
  if (left === "function") return st.expression ? returned(cx, st.expression, st, ret, scope) : cx.refuse(st, "a `return` without a value", "return a value of the function's type");
  if (st.expression) return refuseForm(cx, st, { what: "a `return` with a value in a `forEach` callback", fix: "write `return;`: `forEach` drops the value" });
  if (left === "loop in a round") return refuseForm(cx, st, { what: "a `return` from a loop inside a `forEach` callback", fix: "move the inner loop into its own function" });
  return { stmts: [{ s: "continue", at: cx.where(st) }], scope };
};

const stmtOf = async (cx: Context, st: Statement, ret: K, scope: Scope): Promise<Run | undefined> => {
  if (isBlock(st)) return stmts(cx, st.statements, ret, scope);
  if (isReturnStatement(st)) return returnOf(cx, st, ret, scope);
  if (isVariableStatement(st)) return lets(cx, st, scope);
  if (isIfStatement(st)) return ifOf(cx, st, ret, scope);
  if (isSwitchStatement(st)) return switchOf(cx, st, ret, scope);
  if (isForOfStatement(st)) return eachOf(cx, st, scope, (inside) => stmts(cx, [st.statement], ret, inside));
  if (isForStatement(st)) return countedOf(cx, st, scope, (inside) => stmts(cx, [st.statement], ret, inside));
  if (isWhileStatement(st)) return whileOf(cx, st, scope, (rounds, inside) => stmts(cx, rounds, ret, inside));
  if (isExpressionStatement(st)) return ranFor(cx, st.expression, ret, scope);
  if (isBreakStatement(st) && leavesSwitch(st)) return cx.refuse(st, ...EARLY_BREAK);
  if (isBreakStatement(st) || isContinueStatement(st)) return { stmts: [{ s: isBreakStatement(st) ? "break" : "continue", at: cx.where(st) }], scope };
  return refuseForm(cx, st, refusalFor(st.kind));
};

/** What `list` does in order, each part read by `readOne` in the scope the one before it leaves. */
const inOrder = async <T>(cx: Context, list: readonly T[], readOne: (part: T, here: Scope) => Promise<Run | undefined>, scope: Scope): Promise<Run | undefined> => {
  const out: Stmt[] = [];
  // A tag tested in this list isn't known after it.
  const tested = new Map(scope.tested);
  let here: Scope = { ...scope, tested };
  for (const part of list) {
    const run = await readOne(part, here);
    if (!run) return undefined;
    out.push(...run.stmts);
    here = { ...run.scope, left: leftAfter(cx, run.stmts, here, run.scope), affixes: affixesAfter(run.stmts, here) };
  }
  // A variable this list branches on, or sets, may have fewer cases after it than where its tag was tested.
  for (const [name, cases] of scope.tested) if (tested.get(name) !== cases) scope.tested.delete(name);
  return { stmts: out, scope };
};

/** Statements in order. */
const stmts = (cx: Context, list: readonly Statement[], ret: K, scope: Scope): Promise<Run | undefined> => inOrder(cx, list, (st, here) => stmtOf(cx, st, ret, here), scope);

/** A function's parameters, by their names in the IR, and what the patterns among them bind before its body runs. */
type Opening = Run & { readonly params: HostFn["params"] };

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
export const readFunction = (outside: Context, f: Found): Promise<HostFn | undefined> => readWithin(outside, f, async (cx) => {
  const { written: { fn, st }, target: { id, name } } = f;
  const signature = await signatureOf(cx, f);
  const opening = signature && (await openingOf(cx, signature));
  if (!opening) return undefined;
  const { ret } = signature;
  const { params, scope } = opening;
  const body = !fn.body ? cx.refuse(st, `${name} has no body`, "give it a body") : isBlock(fn.body) ? await stmts(cx, fn.body.statements, ret, scope) : await returned(cx, fn.body, fn.body, ret, scope);
  return body && { id, name, doc: docOf(st), params, ret, body: [...opening.stmts, ...body.stmts], at: cx.where(st) };
});
