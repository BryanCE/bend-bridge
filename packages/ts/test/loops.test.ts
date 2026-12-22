// How `let`, assignment, `for...of`, counted loops and array literals read into the host IR, in functions and in laws,
// and which forms of them are refused because Bend can't keep what JavaScript means by them.
import { describe, expect, test } from "bun:test";
import type { Stmt } from "@bend-bridge/core";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 60_000 };

const LOOPS: Fixture = {
  file: "loops",
  imports: 'import type { Nat, U32 } from "@bend-bridge/ts";\nimport { step } from "./payments.ts";\nimport type { Order, PaymentEvent, PaymentState } from "./types.ts";\n',
};

const NAT = { k: "num", bend: "Nat" };
const EVENT = { k: "ref", name: "PaymentEvent" };
const STATE = { k: "ref", name: "PaymentState" };
const v = (name: string) => ({ v: "var", name });
const nat = (value: number) => ({ v: "lit", k: NAT, value });
const bool = (value: boolean) => ({ v: "lit", k: { k: "bool" }, value });
const make = (type: unknown, tag: string, fields: Record<string, unknown> = {}) => ({ v: "make", type, tag, fields });
const call = (fn: string, ...args: unknown[]) => ({ v: "call", fn, args });
const events = (...items: unknown[]) => ({ v: "list", k: EVENT, items });

const { fns, laws, problems } = await read(
  LOOPS,
  "loops-read",
  `
export function replay(events: PaymentEvent[], start: PaymentState): PaymentState {
  let state = start;
  for (const e of events) state = step(state, e);
  return state;
}
export function refunded(events: readonly PaymentEvent[]): boolean {
  for (const e of events) {
    if (e.type === "refund") return true;
  }
  return false;
}
export function largest(amounts: Nat[]): Nat {
  let most: Nat = 0;
  for (const amount of amounts) {
    if (amount > most) { most = amount; }
  }
  return most;
}
export function pays(amount: Nat): PaymentEvent[] {
  return [{ type: "pay", amountCents: amount }, { type: "refund" }];
}
export function none(): PaymentEvent[] {
  const empty: PaymentEvent[] = [];
  return empty;
}
export function pairs(rows: Nat[][], n: Nat): boolean {
  for (const row of rows) for (const n of row) if (n > 1) return true;
  return n > 2;
}
export function in_order(order: Order): boolean {
  for (const item of order.items) if (item.qty === 0) return false;
  return true;
}
export function below(n: Nat): Nat { let last: Nat = 0; for (let i = 0; i < n; i++) { last = i; } return last; }
export function between(a: Nat, b: Nat): Nat { let last: Nat = 0; for (let i: Nat = a; i < b; i += 1) last = i; return last; }
export function through(n: Nat): Nat { let last: Nat = 0; for (let i = 1; (i <= n); ++i) { last = i; } return last; }
export function each_index(ns: Nat[]): Nat { let last: Nat = 0; for (let i = 0; i < ns.length; i++) { last = i; } return last; }
export function until_ten(n: Nat): Nat { let last: Nat = 0; for (let i = 0; i < n; i++) { if (i === 5) continue; if (i > 10) break; last = i; } return last; }
export function grid(i: Nat, n: Nat): Nat { let last = i; for (let i = 0; i < n; i++) for (let j = i; j < n; j++) last = j; return last; }
export function copied(n: Nat): Nat { let left = n; const rounds = left; for (let i = left; i < rounds; i++) { left = i; } return left; }
`,
  `import { eq, law, type Nat } from "@bend-bridge/ts";
import { pays, none, replay } from "./loops.ts";
import type { PaymentEvent, PaymentState } from "./types.ts";
export const failed_is_final = law((events: PaymentEvent[]) => eq(replay(events, { status: "failed" }), { status: "failed" }));
export const nothing_happens = law((start: PaymentState) => eq(replay([], start), start));
export const two_events = law((a: Nat) => eq(pays(a), [{ type: "pay", amountCents: a }, { type: "refund" }]));
export const empty_first = law((a: Nat) => eq([], none()));
`,
);
const body = (name: string): readonly Stmt[] => fns.find((f) => f.name === name)?.body ?? [];

describe("what is read", () => {
  test("nothing is refused", () => {
    expect(problems).toEqual([]);
  });

  test("a let, a loop that sets it, and a return", () => {
    expect(plain(body("replay"))).toEqual([
      { s: "let", name: "state", k: STATE, value: v("start") },
      { s: "each", item: "e", k: EVENT, list: v("events"), body: [{ s: "set", name: "state", value: call("src/payments.ts#step", v("state"), v("e")) }] },
      { s: "return", value: v("state") },
    ]);
  });

  test("a return inside a loop's body, under a test of the item's tag", () => {
    expect(plain(body("refunded"))).toEqual([
      { s: "each", item: "e", k: EVENT, list: v("events"), body: [{ s: "branch", on: "e", arms: [{ tags: ["refund"], body: [{ s: "return", value: bool(true) }] }], otherwise: [] }] },
      { s: "return", value: bool(false) },
    ]);
  });

  test("an if inside a loop's body that sets a local", () => {
    const larger = { v: "op", op: "nat.gt", args: [v("amount"), v("most")] };
    expect(plain(body("largest"))).toEqual([
      { s: "let", name: "most", k: NAT, value: nat(0) },
      { s: "each", item: "amount", k: NAT, list: v("amounts"), body: [{ s: "if", cond: larger, yes: [{ s: "set", name: "most", value: v("amount") }], no: [] }] },
      { s: "return", value: v("most") },
    ]);
  });

  test("an array literal is a list of the item type its place expects", () => {
    expect(plain(body("pays"))).toEqual([{ s: "return", value: events(make(EVENT, "pay", { amountCents: v("amount") }), make(EVENT, "refund")) }]);
    expect(plain(body("none"))).toEqual([{ s: "let", name: "empty", k: { k: "array", item: EVENT }, value: events() }, { s: "return", value: v("empty") }]);
  });

  test("a loop in a loop, whose item shadows a parameter", () => {
    const over = (name: string, limit: number) => ({ v: "op", op: "nat.gt", args: [v(name), nat(limit)] });
    const inner = { s: "each", item: "n2", k: NAT, list: v("row"), body: [{ s: "if", cond: over("n2", 1), yes: [{ s: "return", value: bool(true) }], no: [] }] };
    expect(plain(body("pairs"))).toEqual([{ s: "each", item: "row", k: { k: "array", item: NAT }, list: v("rows"), body: [inner] }, { s: "return", value: over("n", 2) }]);
  });

  test("a loop over a field that is an array", () => {
    expect(body("in_order")[0]).toMatchObject({ s: "each", item: "item", k: { k: "ref", name: "LineItem" }, list: { v: "field", of: { v: "var", name: "order" }, field: "items" } });
  });
});

describe("a counted loop", () => {
  const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
  const setLast = (name: string) => ({ s: "set", name: "last", value: v(name) });
  const count = (index: string, from: unknown, to: unknown, ...inside: unknown[]) => ({ s: "count", index, from, to, body: inside });
  const loopIn = (name: string) => plain(body(name).find((s) => s.s === "count"));

  test("each way to write the update reads the same, from any start", () => {
    expect(loopIn("below")).toEqual(count("i", nat(0), v("n"), setLast("i")));
    expect(loopIn("between")).toEqual(count("i", v("a"), v("b"), setLast("i")));
  });

  test("`<=` goes up to one more than the bound", () => {
    expect(loopIn("through")).toEqual(count("i", nat(1), op("nat.add", v("n"), nat(1)), setLast("i")));
  });

  test("a bound that is an array's length", () => {
    expect(loopIn("each_index")).toEqual(count("i", nat(0), { v: "over", how: "count", list: v("ns"), k: NAT }, setLast("i")));
  });

  test("break and continue", () => {
    const when = (cond: unknown, s: string) => ({ s: "if", cond, yes: [{ s }], no: [] });
    expect(loopIn("until_ten")).toEqual(count("i", nat(0), v("n"), when(op("nat.eq", v("i"), nat(5)), "continue"), when(op("nat.gt", v("i"), nat(10)), "break"), setLast("i")));
  });

  test("a loop in a loop, whose index shadows a parameter", () => {
    expect(loopIn("grid")).toEqual(count("i2", nat(0), v("n"), count("j", v("i2"), v("n"), setLast("j"))));
  });

  test("a loop may assign to the local it starts from, and to one its bound was copied from", () => {
    expect(loopIn("copied")).toEqual(count("i", v("left"), v("rounds"), { s: "set", name: "left", value: v("i") }));
  });
});

describe("laws", () => {
  const lawOf = (name: string) => {
    const found = laws.find((l) => l.name === name);
    return plain(found && { params: found.params, lhs: found.lhs, rhs: found.rhs, k: found.k });
  };
  const replay = (...args: unknown[]) => call("src/loops.ts#replay", ...args);

  test("a law over an array", () => {
    expect(lawOf("failed_is_final")).toEqual({ params: [{ name: "events", k: { k: "array", item: EVENT } }], lhs: replay(v("events"), make(STATE, "failed")), rhs: make(STATE, "failed"), k: STATE });
  });

  test("a law that passes an empty array", () => {
    expect(lawOf("nothing_happens")).toEqual({ params: [{ name: "start", k: STATE }], lhs: replay(events(), v("start")), rhs: v("start"), k: STATE });
  });

  test("a law whose side is an array literal, on the right or the left", () => {
    expect(lawOf("two_events")).toMatchObject({ rhs: events(make(EVENT, "pay", { amountCents: v("a") }), make(EVENT, "refund")), k: { k: "array", item: EVENT } });
    expect(lawOf("empty_first")).toMatchObject({ lhs: events(), k: { k: "array", item: EVENT } });
  });
});

test("every form Bend can't keep is refused, with its fix", async () => {
  const COPY = "copy it into a let local first";
  const END_CASE = "end the case with its `break` or `return`";
  const CONST_HEAD = ["a `for...of` loop is translated only when it declares its item with const", "write `for (const x of xs)`"] as const;
  const COUNT_UP = "write `for (let i = 0; i < n; i++)`, or loop over an array with for...of";
  const COUNT_INSTEAD = "write a for loop with a count, or for...of";
  const COPY_BOUND = "copy the bound into a const before the loop";
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["a = 1;", "`a` is a parameter, and it is assigned here", COPY],
    ["const x = a; x = 1;", "`x` is a const, and it is assigned here", COPY],
    ["for (const e of events) e = other;", "`e` is a const, and it is assigned here", COPY],
    ["order.expedited = true;", "`order.expedited` is assigned here, and the caller would see the change", "build a new object: { ...order, expedited: ... }"],
    ["events[0] = other;", "`events[0]` is an item of an array or object, and it is assigned here", "build a new array with the changed item"],
    ["let x = a; [x] = [1];", "destructuring isn't translated yet", "assign one local at a time"],
    ["let x = 0; x = small;", "`x` is a Nat, and it is assigned a U32", "declare it with its type, e.g. `let x: U32 = ...`"],
    ["let x = a; const y = (x = 1);", "an assignment used as a value isn't translated yet", "put the assignment on a line of its own, and use the local after it"],
    ["let x = a; const y = (x += 1);", "an assignment used as a value isn't translated yet", "put the assignment on a line of its own, and use the local after it"],
    ["let x = a; const y = x++;", "`++` isn't translated yet", "write `x += 1` on a line of its own"],
    ["let on = true; on &&= false;", "this operator (`&&=`) isn't translated yet", "write an `if` with a plain assignment inside it"],
    ["step(state, other);", "a statement with no result (a call or `void`) isn't translated yet", "Bend is pure: compute a value, and return it or assign it to a `let` local"],
    ["for (;;) {}", "a `for` loop with no start isn't translated yet", COUNT_UP],
    ["let i = 0; for (i = 0; i < a; i++) {}", "a `for` loop that doesn't declare its index with let isn't translated yet", COUNT_UP],
    ["for (let i = 0; ; i++) {}", "a `for` loop with no condition isn't translated yet", COUNT_UP],
    ["for (let i = 0; i < a; ) {}", "a `for` loop with no update isn't translated yet", COUNT_UP],
    ["for (let i = 0; i < a; i += 2) {}", "a `for` loop with a step other than one isn't translated yet", COUNT_UP],
    ["for (let i = a; i > 0; i--) {}", "a `for` loop that counts down isn't translated yet", COUNT_UP],
    ["for (let i = 0, n = a; i < n; i++) {}", "a `for` loop with more than one variable isn't translated yet", COUNT_UP],
    ["for (let i = 0; i !== a; i++) {}", "a `for` loop with a condition other than `i < n` or `i <= n` isn't translated yet", COUNT_UP],
    ["for (let i = 0; a > i; i++) {}", "a `for` loop with a condition other than `i < n` or `i <= n` isn't translated yet", COUNT_UP],
    ["for (let i = 0; i < a - i; i++) {}", "a `for` loop whose bound reads `i` isn't translated yet", COUNT_UP],
    ["for (let i = 0; i < small; i++) {}", "`small` is a U32, and a loop counts only with Nat values", "count with a Nat"],
    ["for (let i: U32 = 0; i < a; i++) {}", "`i` is a U32, and a loop counts only with Nat values", "count with a Nat"],
    ["let n = a; for (let i = 0; i < n; i++) { n = 3; }", "the loop's bound reads `n`, and the loop assigns to it", COPY_BOUND],
    ["let es = events; for (let i = 0; i < es.length; i++) { for (const e of events) { es = [e]; } }", "the loop's bound reads `es`, and the loop assigns to it", COPY_BOUND],
    ["for (let i = 0; i < a; i++) { i = 3; }", "the loop's own update is the only place `i` changes", COPY],
    ["for (let i = 0; i < a; i++) { i++; }", "the loop's own update is the only place `i` changes", COPY],
    ["for (let i = 0; i < events.length; i++) { if (events[i] === other) return true; }", "`events[i]` may be undefined here", "hold it in a const, test that in its own if first, e.g. `if (x === undefined) return ...`, and use the const after it"],
    ["while (a > 1) {}", "a `while` loop isn't translated yet", COUNT_INSTEAD],
    ["do {} while (a > 1);", "a `do...while` loop isn't translated yet", COUNT_INSTEAD],
    ["for (let e of events) {}", ...CONST_HEAD],
    ["let e = other; for (e of events) {}", ...CONST_HEAD],
    ["for (const { type } of events) {}", "a pattern takes apart a PaymentEvent here, and only a record can be", "name the value and read its fields"],
    ["for (const c of order.id) {}", "`order.id` is a string, and only an array can be looped over", "loop over an array, or build one in TypeScript and pass it in"],
    ["for (const e of events) { switch (e.type) { case \"pay\": { break; } } }", "a `break` before the end of a case isn't translated", END_CASE],
    ["const xs = [a];", "this array literal isn't where an array type is expected", "give it an array type, e.g. a typed local: `const events: PaymentEvent[] = [...]`"],
  ];
  const params = "a: Nat, small: U32, order: Order, events: PaymentEvent[], other: PaymentEvent, state: PaymentState";
  const refused = await read(LOOPS, "loops-refused", cases.map(([code], i) => `export function f${i}(${params}): boolean { ${code} return true; }\n`).join(""));
  expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  expect(refused.fns.map((f) => f.name)).toEqual(["step"]);
}, T);
