/**
 * Loops to host statements: `for...of` over an array or a local `Set`, `forEach` over an array, and `for` and `while` with a count.
 *
 * @module
 */
import type { ArrowFunction, BindingName, CallExpression, Expression, ForOfStatement, ForStatement, Identifier, Node, PropertyAccessExpression, Statement, VariableDeclaration, WhileStatement } from "typescript/ast";
import { isArrowFunction, isBlock, isExpressionStatement, isIdentifier, isNumericLiteral, isPostfixUnaryExpression, isPrefixUnaryExpression, isVariableDeclaration, isVariableDeclarationList } from "typescript/ast/is";
import { readsOf } from "@bend-bridge/core";
import type { OpName, Stmt, Value } from "@bend-bridge/core";
import { countOf, isOnArray, itemsOf, onlyArgument } from "./arrays.ts";
import { changedBy } from "./assignments.ts";
import { ROUND, roundIn, withIndex } from "./callbacks.ts";
import { constantIn } from "./constants.ts";
import { bind, type Context, hold, kindName, type Local, nameFor, nameIn, NAT, refuseForm, type Run, type Scope, symbolRead } from "./context.ts";
import { belowNat, leftAfter, natIn } from "./optional.ts";
import { received } from "./patterns.ts";
import { setNamed } from "./sets.ts";
import { bare, countingIn, countingWhileIn, entryIn, fieldPathIn, isConst, literalIn, methodIn, negativeIn, stepIn } from "./syntax.ts";

/** How to write a `for` or `while` loop bend-ts refuses. */
const COUNT_UP = "write `for (let i = 0; i < n; i++)`, or loop over an array with for...of";

/** The expression that `n` runs for what it does: a statement that is one, or an arrow whose whole body is one. */
const ranBy = (n: Node): Expression | undefined => (isExpressionStatement(n) ? n.expression : isArrowFunction(n) && !isBlock(n.body) ? n.body : undefined);

/** Each variable of `scope` that `runs`, the parts of a loop that run in each round, assign to, set a field of or change in place, by its name in the IR, with a place that does. */
const assignedIn = async (cx: Context, runs: readonly Node[], scope: Scope): Promise<ReadonlyMap<string, Identifier>> => {
  const targets: Identifier[] = [];
  const visit = (n: Node): void => {
    const ran = ranBy(n);
    // A step such as `n++` changes its target wherever it is written: `const id = n++`.
    const step = isPostfixUnaryExpression(n) || isPrefixUnaryExpression(n) ? stepIn(n) : undefined;
    for (const changed of [...(ran ? changedBy(cx, bare(ran), scope) : []), ...(step ? [step.target] : [])]) {
      const { root } = fieldPathIn(changed);
      if (isIdentifier(root)) targets.push(root);
    }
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
  const kept: Scope = { ...scope, affixes: scope.affixes.filter(({ of }) => !assigned.has(of)), firsts: scope.firsts.filter(({ of }) => !assigned.has(of)) };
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

/** A counted loop, which `loop` writes: its index, as `inside` has it, the value that starts at, the one it stops before, what each round does `first`, and the variables its rounds have `assigned`. */
type Count = { readonly loop: Node; readonly index: string; readonly inside: Scope; readonly from: Value; readonly to: Value; readonly first?: Stmt; readonly assigned: ReadonlyMap<string, Identifier> };

/** The counted loop as a host statement. */
const countRounds = async (cx: Context, { loop, index, inside, from, to, first, assigned }: Count, scope: Scope, readBody: BodyReader): Promise<Run | undefined> => {
  const body = await readBody(inRound(cx, assigned, inside));
  return body && { stmts: [{ s: "count", index, from, to, body: first ? [first, ...body.stmts] : body.stmts, at: cx.where(loop) }], scope };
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
const stopOf = (last: Value, through: boolean): Value => (through ? oneMore(last) : last);

const natOp = (op: OpName, args: readonly Value[], at: Value["at"]): Value => ({ v: "op", op, args, at });

const natLit = (value: number, at: Value["at"]): Value => ({ v: "lit", k: NAT, value, at });

/** The number `v` writes out; undefined for any other value. */
const writtenNat = (v: Value): number | undefined => (v.v === "lit" && typeof v.value === "number" ? v.value : undefined);

/** One more than `v`: the `n` of `n - 1`, which is that even where JavaScript has -1 for `n - 1`. */
const oneMore = (v: Value): Value => {
  const [of, taken] = v.v === "op" && v.op === "nat.sub" ? v.args : [];
  return of && taken && writtenNat(taken) === 1 ? of : natOp("nat.add", [v, natLit(1, v.at)], v.at);
};

/** `of - taken`, or `of` itself where that takes nothing. */
const less = (of: Value, taken: Value, at: Value["at"]): Value => (writtenNat(taken) === 0 ? of : natOp("nat.sub", [of, taken], at));

/** A loop as one over a count of its rounds from 0: what that stops before, and the loop's own index in the round `counted`. */
type ByRounds = { readonly to: Value; readonly indexAt: (counted: Value) => Value };

/** How many steps of size `step` it takes to get past `amount`. */
const stepsIn = (amount: Value, step: number): Value => (step === 1 ? amount : natOp("nat.div_ceil", [amount, natLit(step, amount.at)], amount.at));

/** How far `counted` steps of size `step` go. */
const gone = (counted: Value, step: number): Value => (step === 1 ? counted : natOp("nat.mul", [counted, natLit(step, counted.at)], counted.at));

/** The loop up from `start` to the bound `last`, which it goes `through` or stops before, by rounds. The difference stops at 0, where JavaScript runs no round. */
const countup = (start: Value, last: Value, through: boolean, step: number): ByRounds => ({
  to: stepsIn(less(stopOf(last, through), start, last.at), step),
  indexAt: (counted) => (writtenNat(start) === 0 ? gone(counted, step) : natOp("nat.add", [start, gone(counted, step)], start.at)),
});

/** A loop that counts down, by rounds, and what its index is after it where its step is one: undefined where that is -1. */
type Countdown = ByRounds & { readonly after: Value | undefined };

/**
 * The countdown from `start` to the bound `last`, which it goes `through` or stops before. `start - last` stops at 0, where JavaScript runs no round.
 * Through its bound a loop counts from one more, so its index is one less than what is left of `start + 1`: that is right for a start of -1 too, which runs no round.
 */
const countdown = (start: Value, last: Value, through: boolean, step: number): Countdown => {
  const { at } = last;
  const bound = writtenNat(last);
  // `i >= 3` is `i > 2`.
  if (through && bound !== undefined && bound > 0) return countdown(start, natLit(bound - 1, at), false, step);
  const top = through ? oneMore(start) : start;
  const taken = (counted: Value): Value => (through ? natOp("nat.add", [gone(counted, step), natLit(1, at)], start.at) : gone(counted, step));
  const stopped = through ? natOp("nat.sub", [last, natLit(1, at)], at) : last;
  return {
    to: stepsIn(less(top, last, at), step),
    indexAt: (counted) => natOp("nat.sub", [top, taken(counted)], start.at),
    after: bound !== 0 ? natOp("nat.min", [start, stopped], at) : through ? undefined : last,
  };
};

/** The loop whose index is `index`, as `inside` has it, over a count of its rounds from 0, each of which binds the index first. */
const overRounds = (cx: Context, loop: Node, index: string, { to, indexAt }: ByRounds, inside: Scope): Omit<Count, "assigned"> => {
  const at = cx.where(loop);
  const counter = hold(inside, "j", { k: NAT, by: "index" });
  const first: Stmt = { s: "let", name: index, k: NAT, value: indexAt({ v: "var", name: counter.name, at }), at };
  return { loop, index: counter.name, inside: counter.scope, from: natLit(0, at), to, first };
};

/** How to write a step that bend-ts refuses. */
const LITERAL_STEP = "write the step as a literal, or loop over the rounds with a step of one";

/** The size of a `for` loop's step, which `size` writes out or names by a constant: one where nothing writes it. Undefined where it is refused, as each that can leave the loop to run for ever is. */
const stepSize = async (cx: Context, size: Expression | undefined): Promise<number | undefined> => {
  if (!size) return 1;
  const literal = literalIn((await constantIn(cx, size))?.literal ?? size);
  const step = literal && (isNumericLiteral(literal) ? Number(literal.text) : negativeIn(literal));
  if (step === undefined) return cx.refuse(size, "a step that is not a literal can be 0, and the loop then never ends", LITERAL_STEP);
  if (step <= 0) return cx.refuse(size, "a step of 0 or less never gets to the bound, and the loop then never ends", LITERAL_STEP);
  return Number.isSafeInteger(step) ? step : cx.refuse(size, `a step of \`${size.getText()}\` is no whole number, and a loop counts only with Nat values`, "count with a Nat");
};

/** Whether the index of a counted loop is a Nat, as its declaration says or, with no type written, as the loop counts. */
const countsNats = async (cx: Context, index: Identifier): Promise<boolean> => {
  if (!isVariableDeclaration(index.parent) || !index.parent.type) return true;
  const k = await cx.kindAt(index, `let ${index.text}`);
  if (!k || kindName(k) === kindName(NAT)) return k !== undefined;
  cx.refuse(index, `\`${index.text}\` is a ${kindName(k)}, and a loop counts only with Nat values`, "count with a Nat");
  return false;
};

/** `for (let i = from; i < bound; i++) body`, or `for (let i = from; i > bound; i--) body`. JavaScript reads the bound again before every round and Bend computes it once, so nothing it reads may change in the loop. Nor may what a countdown, or a loop with a longer step, starts from: each round takes its index from that. */
export const countedOf = async (cx: Context, st: ForStatement, scope: Scope, readBody: BodyReader): Promise<Run | undefined> => {
  const head = countingIn(st);
  if (typeof head === "string") return refuseForm(cx, st, { what: head, fix: COUNT_UP });
  const { index, by, bound, through } = head;
  if (!(await countsNats(cx, index))) return undefined;
  const step = await stepSize(cx, head.size);
  if (step === undefined) return undefined;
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
  if (by === "+" && step === 1) return countRounds(cx, { loop: st, index: name, inside, from, to: stopOf(last, through), assigned }, scope, readBody);
  const moved = readsOf(from).flatMap((read) => assigned.get(read) ?? [])[0];
  if (moved) return cx.refuse(head.from, `the loop's start reads \`${moved.text}\`, and the loop assigns to it`, "copy the start into a const before the loop");
  const rounds = by === "+" ? countup(from, last, through, step) : countdown(from, last, through, step);
  return countRounds(cx, { ...overRounds(cx, st, name, rounds, inside), assigned }, scope, readBody);
};

/** Refuse `st`, a `while` that nothing says ends. */
const uncounted = (cx: Context, st: WhileStatement): undefined => cx.refuse(st, "this `while` has no counter that goes up or down by one to a fixed bound", COUNT_UP);

/**
 * `while (i < bound) { ...; i++; }` or `while (i > bound) { ...; i--; }`, on a `let` local: the counted loop from what `i` is, whose index each round reads
 * for `i`. `i` is set after it, to what stopped the loop: the bound, or what `i` was where that is past it already. Each round's body is what comes before the step.
 */
export const whileOf = async (cx: Context, st: WhileStatement, scope: Scope, readBody: (rounds: readonly Statement[], inside: Scope) => Promise<Run | undefined>): Promise<Run | undefined> => {
  const counting = countingWhileIn(st);
  if (!counting) return uncounted(cx, st);
  const { index, stepped, by, bound, through, rounds } = counting;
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
  const at = cx.where(stepped);
  const down = by === "-" ? countdown(from, last, through, 1) : undefined;
  const to = stopOf(last, through);
  const after = down ? down.after : natOp("nat.max", [from, to], at);
  if (!after) return cx.refuse(st, `\`${index.text}\` is -1 after this \`while\`, and a Nat can't be`, `write \`for (let ${index.text} = n; ${index.text} >= 0; ${index.text}--)\`, whose index ends with the loop`);
  const count: Omit<Count, "assigned"> = down ? overRounds(cx, st, name, down, inside) : { loop: st, index: name, inside, from, to };
  const run = await countRounds(cx, { ...count, assigned }, scope, (each) => readBody(rounds, each));
  return run && { ...run, stmts: [...run.stmts, { s: "set", name: counter, value: { ...after, at }, at }] };
};
