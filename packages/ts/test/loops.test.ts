// How `let`, assignment, `for...of`, counted loops and array literals read into the host IR, in functions and in laws,
// and which forms of them are refused because Bend can't keep what JavaScript means by them.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { runHost, type Stmt } from "@bend-bridge/core";
import { importGenerated, WORK } from "./helpers.ts";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 60_000 };

const LOOPS: Fixture = {
  file: "loops",
  imports: 'import type { Nat, U32 } from "@bend-bridge/ts";\nimport { step } from "./payments.ts";\nimport type { LineItem, Order, PaymentEvent, PaymentState } from "./types.ts";\n',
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

describe("a loop that counts down, or by a longer step", () => {
  const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
  const LENGTH = { v: "over", how: "count", list: v("ns"), k: NAT };
  /** The count of rounds up to `to`, each with `i` as its first local and then set as `last`. */
  const rounds = (to: unknown, i: unknown) => ({ s: "count", index: "j", from: nat(0), to, body: [{ s: "let", name: "i", k: NAT, value: i }, { s: "set", name: "last", value: v("i") }] });

  test("is a count of its rounds, each of which has the index first", async () => {
    const left = op("nat.sub", v("a"), v("j"));
    const next = op("nat.add", v("j"), nat(1));
    const cases: readonly (readonly [head: string, loop: unknown])[] = [
      ["let i = a; i > 0; i--", rounds(v("a"), left)],
      ["let i = a; (i > 0); --i", rounds(v("a"), left)],
      ["let i: Nat = a; i > 0; i -= 1", rounds(v("a"), left)],
      ["let i = a; i > ns.length; i--", rounds(op("nat.sub", v("a"), LENGTH), left)],
      ["let i = a; i >= 1; i--", rounds(v("a"), left)],
      ["let i = a; i >= 3; i--", rounds(op("nat.sub", v("a"), nat(2)), left)],
      ["let i = a; i >= 0; i--", rounds(op("nat.add", v("a"), nat(1)), op("nat.sub", op("nat.add", v("a"), nat(1)), next))],
      ["let i = a; i >= ns.length; i--", rounds(op("nat.sub", op("nat.add", v("a"), nat(1)), LENGTH), op("nat.sub", op("nat.add", v("a"), nat(1)), next))],
      // With no item there is no round, so the `- 1` needs no guard.
      ["let i = ns.length - 1; i >= 0; i--", rounds(LENGTH, op("nat.sub", LENGTH, next))],
      ["let i = ns.length - 1; i > 0; i--", rounds(op("nat.sub", LENGTH, nat(1)), op("nat.sub", op("nat.sub", LENGTH, nat(1)), v("j")))],
    ];
    const found = await read(LOOPS, "loops-down", listing(cases.map(([head]) => `let last: Nat = 0; for (${head}) last = i; return [last];`)));
    expect(found.problems).toEqual([]);
    for (const [i, [head, loop]] of cases.entries()) expect([head, plain(found.fns.find((f) => f.name === `f${i}`)?.body[1])]).toEqual([head, loop]);
  }, T);

  test("a longer step counts a round for each step it takes to get to the bound", async () => {
    const by = (amount: unknown, step: number) => op("nat.div_ceil", amount, nat(step));
    const gone = (step: number) => op("nat.mul", v("j"), nat(step));
    const cases: readonly (readonly [head: string, loop: unknown])[] = [
      ["let i = 0; i < ns.length; i += 2", rounds(by(LENGTH, 2), gone(2))],
      ["let i = 0; i < ns.length; i = i + 2", rounds(by(LENGTH, 2), gone(2))],
      ["let i = 0; i < a; i += SIZE", rounds(by(v("a"), 5), gone(5))],
      ["let i = a; i < ns.length; i += 3", rounds(by(op("nat.sub", LENGTH, v("a")), 3), op("nat.add", v("a"), gone(3)))],
      ["let i = a; i <= ns.length; i += 3", rounds(by(op("nat.sub", op("nat.add", LENGTH, nat(1)), v("a")), 3), op("nat.add", v("a"), gone(3)))],
      ["let i = a; i > 0; i -= 2", rounds(by(v("a"), 2), op("nat.sub", v("a"), gone(2)))],
      ["let i = a; i > ns.length; i = i - 2", rounds(by(op("nat.sub", v("a"), LENGTH), 2), op("nat.sub", v("a"), gone(2)))],
      ["let i = ns.length - 1; i >= 0; i -= 2", rounds(by(LENGTH, 2), op("nat.sub", LENGTH, op("nat.add", gone(2), nat(1))))],
    ];
    const found = await read(LOOPS, "loops-step", `const SIZE = 5;\n${listing(cases.map(([head]) => `let last: Nat = 0; for (${head}) last = i; return [last];`))}`);
    expect(found.problems).toEqual([]);
    for (const [i, [head, loop]] of cases.entries()) expect([head, plain(found.fns.find((f) => f.name === `f${i}`)?.body[1])]).toEqual([head, loop]);
  }, T);

  test("computes what JavaScript does, with `break` and `continue`, and with no item", async () => {
    const codes = [
      "const out: Nat[] = []; for (let i = 0; i < ns.length; i += 2) out.push(ns[i] ?? 0); return out;",
      "const out: Nat[] = []; for (let i = ns.length - 1; i >= 0; i -= 2) out.push(ns[i] ?? 0); return out;",
      "const out: Nat[] = []; for (let i = a; i <= 9; i += 4) out.push(i); return out;",
      "const out: Nat[] = []; for (let i = a; i > ns.length; i -= 3) out.push(i); return out;",
      "const out: Nat[] = []; for (let i = a; i >= ns.length; i -= 3) out.push(i); return out;",
      "const out: Nat[] = []; for (let i = ns.length - 1; i >= 0; i--) out.push(ns[i] ?? 0); return out;",
      "const out: Nat[] = []; for (let i = a; i > 1; i--) { if (i === 4) continue; if (i === 2) break; out.push(i); } return out;",
      "const out: Nat[] = []; for (let i = a; i >= ns.length; i--) out.push(i); return out;",
      "const out: Nat[] = []; let i: Nat = a; while (i > ns.length) { out.push(i); i--; } return [...out, i];",
      "const out: Nat[] = []; let i: Nat = a; while (i >= 2) { out.push(i); i -= 1; } return [...out, i];",
    ];
    const found = await read(LOOPS, "loops-down-run", listing(codes));
    expect(found.problems).toEqual([]);
    const fnsById = new Map(found.fns.map((f) => [f.id, f]));
    const originals = await importGenerated<Record<string, (...args: readonly unknown[]) => unknown>>(join(WORK, "loops-down-run", "src", "loops.ts"));
    for (const [i, code] of codes.entries())
      for (const ns of [[], [7, 8, 9], [7, 8, 9, 10]])
        for (const a of [0, 1, 3, 6]) {
          const args = [ns, [], [], [], undefined, a, false];
          expect([code, args, runHost(fnsById, new Map(), `src/loops.ts#f${i}`, args)]).toEqual([code, args, { kind: "value", value: originals[`f${i}`]?.(...args) }]);
        }
  }, T);
});

describe("the position of an item in a loop", () => {
  const last = (value: unknown) => ({ s: "set", name: "last", value });
  /** The loops of functions with these bodies, each after a `let last`. */
  const loopsIn = async (name: string, codes: readonly string[]): Promise<readonly unknown[]> => {
    const found = await read(LOOPS, name, listing(codes.map((code) => `let last: Nat = 0; ${code} return [last];`)));
    expect(found.problems).toEqual([]);
    return codes.map((_, i) => plain(found.fns.find((f) => f.name === `f${i}`)?.body[1]));
  };

  test("entries and a forEach callback's second parameter are the index of the loop, and only what is named is read", async () => {
    const ORDER_ITEM = { k: "ref", name: "LineItem" };
    const taken = { s: "let", name: "qty", k: NAT, value: { v: "field", of: v("lineItem"), field: "qty" } };
    const of = (index: string | undefined, item: string, body: unknown) => ({ s: "each", item, ...(index !== undefined && { index }), k: NAT, list: v("ns"), body: [body] });
    const sum = { v: "op", op: "nat.max", args: [v("i"), v("n")] };
    expect(
      await loopsIn("loops-entries", [
        "for (const [i, n] of ns.entries()) last = Math.max(i, n);",
        "for (const [i, n] of (ns.entries())) { last = Math.max(i, n); }",
        "for (const [, n] of ns.entries()) last = n;",
        "for (const [i] of ns.entries()) last = i;",
        "for (const [a, on] of ns.entries()) last = a;",
        "for (const [i, { qty }] of lines.entries()) last = i;",
        "ns.forEach((n, i) => { last = Math.max(i, n); });",
        "ns.forEach((_, i) => { last = i; });",
        "lines.forEach(({ qty }, i) => { last = i; });",
      ]),
    ).toEqual([
      of("i", "n", last(sum)),
      of("i", "n", last(sum)),
      of(undefined, "n", last(v("n"))),
      of("i", "nat", last(v("i"))),
      of("a2", "on2", last(v("a2"))),
      { s: "each", item: "lineItem", index: "i", k: ORDER_ITEM, list: v("lines"), body: [taken, last(v("i"))] },
      of("i", "n", last(sum)),
      of("i", "_", last(v("i"))),
      { s: "each", item: "lineItem", index: "i", k: ORDER_ITEM, list: v("lines"), body: [taken, last(v("i"))] },
    ]);
  }, T);

  test("keys is the counted loop from 0 to the array's length", () =>
    readsAlike("keys", [
      ["let last: Nat = 0; for (const i of ns.keys()) last = i; return [last];", "let last: Nat = 0; for (let i = 0; i < ns.length; i++) last = i; return [last];"],
      ["for (const a of ns.keys()) { if (a > 1) break; } return ns;", "for (let a = 0; a < ns.length; a++) { if (a > 1) break; } return ns;"],
    ]), T);

  test("entries and keys anywhere else, and a loop that changes the array they go over, are refused", async () => {
    const ENTRIES = ["`entries` on an array isn't translated yet", "write `for (const [i, x] of xs.entries())`"] as const;
    const KEYS = ["`keys` on an array isn't translated yet", "write `for (const i of xs.keys())`"] as const;
    const around = (method: string) => [`\`${method}\` changes \`out\` here, and the loop around it goes over \`out\``, "loop over a copy: [...out]"] as const;
    const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
      ["for (const entry of ns.entries()) {} return ns;", ...ENTRIES],
      ["for (const [i = 0, n] of ns.entries()) {} return ns;", ...ENTRIES],
      ["for (const [...both] of ns.entries()) {} return ns;", ...ENTRIES],
      ["const all = [...ns.entries()]; return ns;", ...ENTRIES],
      ["ns.entries(); return ns;", ...ENTRIES],
      ["const all = [...ns.keys()]; return ns;", ...KEYS],
      ["for (const [i, n] of ns.entries()) { i = 1; } return ns;", "`i` is a const, and it is assigned here", "copy it into a let local first"],
      ["for (const i of ns.keys()) { i = 1; } return ns;", "`i` is a const, and it is assigned here", "copy it into a let local first"],
      ["const out: Nat[] = []; for (const [i, n] of out.entries()) out.push(n); return out;", ...around("push")],
      ["const out: Nat[] = []; for (const i of out.keys()) out.unshift(i); return out;", ...around("unshift")],
    ];
    const refused = await read(LOOPS, "entries-refused", listing(cases.map(([code]) => code)));
    expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
    expect(refused.fns.map((f) => f.name)).toEqual(["step"]);
  }, T);
});

/** Functions f0, f1... over the same parameters, one for each body. */
const listing = (bodies: readonly string[]): string => bodies.map((code, i) => `export function f${i}(ns: Nat[], rows: Nat[][], events: PaymentEvent[], lines: LineItem[], maybe: Nat[] | undefined, a: Nat, on: boolean): Nat[] { ${code} }\n`).join("");

/** Checks that both sides of each pair read, and to the same host IR. */
const readsAlike = async (name: string, pairs: readonly (readonly [written: string, meant: string])[]): Promise<void> => {
  const bodiesOf = async (side: 0 | 1) => {
    const found = await read(LOOPS, `${name}-${side}`, listing(pairs.map((pair) => pair[side])));
    expect(found.problems).toEqual([]);
    return pairs.map((_, i) => plain(found.fns.find((f) => f.name === `f${i}`)?.body));
  };
  expect(await bodiesOf(0)).toEqual(await bodiesOf(1));
};

describe("a while loop that counts", () => {
  const LAST = "let last: Nat = 0;";
  const after = (code: string, to: string) => `${LAST} let i: Nat = a; ${code} i = Math.max(i, ${to}); return [last, i];`;

  test("reads as the for loop from what its counter is, and leaves the counter at what stopped it", () =>
    readsAlike("while", [
      [`${LAST} let i: Nat = a; while (i < ns.length) { last = i; i++; } return [last, i];`, after("for (let i2 = i; i2 < ns.length; i2++) { last = i2; }", "ns.length")],
      [`${LAST} let i: Nat = a; while ((i <= ns.length)) { last = i; ++i; } return [last, i];`, after("for (let i2 = i; i2 <= ns.length; i2++) { last = i2; }", "ns.length + 1")],
      [`${LAST} let i: Nat = a; while (i < 9) { last = i; i += 1; } return [last, i];`, after("for (let i2 = i; i2 < 9; i2 = i2 + 1) { last = i2; }", "9")],
      [`${LAST} let i: Nat = a; while (i < 9) i = i + 1; return [last, i];`, after("for (let i2 = i; i2 < 9; i2++) {}", "9")],
      // A \`break\` or \`continue\` of a loop or a switch inside the body leaves the step to run.
      [`${LAST} let i: Nat = 0; while (i < 9) { for (const n of ns) { if (n > i) break; if (on) continue; last = n; } i++; } return [last];`, `${LAST} let i: Nat = 0; for (let i2 = i; i2 < 9; i2++) { for (const n of ns) { if (n > i2) break; if (on) continue; last = n; } } i = Math.max(i, 9); return [last];`],
      [`${LAST} let i: Nat = 0; while (i < 9) { for (const e of events) { switch (e.type) { case "pay": last = i; break; default: last = 1; } } i++; } return [last];`, `${LAST} let i: Nat = 0; for (let i2 = i; i2 < 9; i2++) { for (const e of events) { switch (e.type) { case "pay": last = i2; break; default: last = 1; } } } i = Math.max(i, 9); return [last];`],
      ["let i: Nat = 0; while (i < 9) { if (i > a) return [i]; i++; } return ns;", "let i: Nat = 0; for (let i2 = i; i2 < 9; i2++) { if (i2 > a) return [i2]; } i = Math.max(i, 9); return ns;"],
      ["const out: Nat[] = []; let i: Nat = 0; while (i < 9) { let j: Nat = i; while (j < 9) { out.push(j); j++; } i++; } return out;", "let out: Nat[] = []; let i: Nat = 0; for (let i2 = i; i2 < 9; i2++) { let j: Nat = i2; for (let j2 = j; j2 < 9; j2++) { out = [...out, j2]; } j = Math.max(j, 9); } i = Math.max(i, 9); return out;"],
    ]), T);

  test("down, it is the for loop that counts down, and the counter is left at what stopped it", () =>
    readsAlike("while-down", [
      [`${LAST} let i: Nat = a; while (i > 0) { last = i; i--; } return [last, i];`, `${LAST} let i: Nat = a; for (let i2 = i; i2 > 0; i2--) { last = i2; } i = 0; return [last, i];`],
      [`${LAST} let i: Nat = a; while (i > ns.length) { last = i; i -= 1; } return [last, i];`, `${LAST} let i: Nat = a; for (let i2 = i; i2 > ns.length; i2--) { last = i2; } i = Math.min(i, ns.length); return [last, i];`],
      [`${LAST} let i: Nat = a; while (i >= 3) { last = i; --i; } return [last, i];`, `${LAST} let i: Nat = a; for (let i2 = i; i2 >= 3; i2--) { last = i2; } i = Math.min(i, 2); return [last, i];`],
    ]), T);

  test("a round runs again after the one before it, as in any loop", async () => {
    const whole = "`push` changes `out` here, and `out` is already used as a whole value in the loop around this";
    const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
      ["const all: Nat[][] = []; const out: Nat[] = []; let i: Nat = 0; while (i < 9) { out.push(i); all.push(out); i++; } return ns;", whole, "build a new array: [...out, x]"],
      ["ns.forEach((n) => { let i: Nat = 0; while (i < 9) { if (on) return; i++; } }); return ns;", "a `return` from a loop inside a `forEach` callback isn't translated yet", "move the inner loop into its own function"],
      ["let i: Nat = 0; while (i < a - 1) { i++; } return [i];", "a - 1 can go below zero, where JavaScript gives a negative number and Bend stops at 0", "guard it: if (a >= 1) { ... }"],
    ];
    const refused = await read(LOOPS, "while-again", listing(cases.map(([code]) => code)));
    expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  }, T);
});

describe("items added to a local's own array", () => {
  test("push and unshift read as the spread form does", () =>
    readsAlike("push", [
      ["const out: Nat[] = []; out.push(a); return out;", "let out: Nat[] = []; out = [...out, a]; return out;"],
      ["const out: Nat[] = [a]; out.push(1, a); return out;", "let out: Nat[] = [a]; out = [...out, 1, a]; return out;"],
      ["const out: Nat[] = []; out.unshift(a); out.unshift(1, 2); return out;", "let out: Nat[] = []; out = [a, ...out]; out = [1, 2, ...out]; return out;"],
      ["const out: Nat[] = []; out.push(...ns, a); return out;", "let out: Nat[] = []; out = [...out, ...ns, a]; return out;"],
      // A copy has the type of the array it copies.
      ["const out = [...ns]; out.push(a); return out;", "let out: Nat[] = [...ns]; out = [...out, a]; return out;"],
      ["const out: Nat[] = []; for (const n of ns) { if (n > a) out.push(n); } return out;", "let out: Nat[] = []; for (const n of ns) { if (n > a) out = [...out, n]; } return out;"],
      ["const out: Nat[] = []; for (const n of ns) { if (on) return out; out.push(n); } return out;", "let out: Nat[] = []; for (const n of ns) { if (on) return out; out = [...out, n]; } return out;"],
      ["const out: PaymentEvent[] = []; out.push({ type: \"pay\", amountCents: a }); return [out.length];", "let out: PaymentEvent[] = []; out = [...out, { type: \"pay\", amountCents: a }]; return [out.length];"],
      ["const all: Nat[][] = []; for (const n of ns) { const row: Nat[] = []; row.push(n); all.push(row); } return ns;", "let all: Nat[][] = []; for (const n of ns) { let row: Nat[] = []; row = [...row, n]; all = [...all, row]; } return ns;"],
    ]), T);

  test("reading the array's items or its length keeps it the local's own", () =>
    readsAlike("push-after-reads", [
      ["const out: Nat[] = [a]; out.push(out.length); out.push(out[0] ?? 0); return out;", "let out: Nat[] = [a]; out = [...out, out.length]; out = [...out, out[0] ?? 0]; return out;"],
      ["const out: Nat[] = [a]; const copy = [...out]; out.push(...copy, ...out); return out;", "let out: Nat[] = [a]; const copy = [...out]; out = [...out, ...copy, ...out]; return out;"],
      ["const out: Nat[] = [a]; let last: Nat = 0; for (const n of out) last = n; out.push(last); return out;", "let out: Nat[] = [a]; let last: Nat = 0; for (const n of out) last = n; out = [...out, last]; return out;"],
      ["const out: Nat[] = [a]; const big = out.filter((n) => n > 1); out.push(big.length); return out;", "let out: Nat[] = [a]; const big = out.filter((n) => n > 1); out = [...out, big.length]; return out;"],
    ]), T);

  test("is refused where something else holds the array, or the result is used", async () => {
    const CALLER = "the caller would see the change";
    const shared = (text: string) => `\`${text}\` isn't a copy, so whatever else holds the array would see the change`;
    const whole = (text: string, where = "above") => `\`${text}\` is already used as a whole value ${where}`;
    const changes = (array: string, why: string, method = "push") => `\`${method}\` changes \`${array}\` here, and ${why}`;
    const inPlace = (method: string) => `\`${method}\`, which changes an array in place, isn't translated yet`;
    const ANEW = "build a new array: [...out, x]";
    const OWN = "const out: Nat[] = [];";
    const FIRST = "read the last item with `xs.at(-1)`";
    const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
      ["ns.push(a); return ns;", changes("ns", CALLER), "copy it first: const out = [...ns]"],
      ["ns.unshift(a); return ns;", changes("ns", CALLER, "unshift"), "copy it first: const out = [...ns]"],
      ["const out = ns; out.push(a); return out;", changes("out", shared("out")), "copy it first: const out = [...ns]"],
      ["const out = ns.slice(1); out.push(a); return out;", changes("out", shared("out")), "copy it first: const out = [...ns.slice(1)]"],
      ["for (const row of rows) row.push(a); return ns;", changes("row", shared("row")), "copy it first: const out = [...row]"],
      ["rows.forEach((row) => row.push(a)); return ns;", changes("row", CALLER), "copy it first: const out = [...row]"],
      ["rows[0]?.push(a); return ns;", changes("rows[0]", "only an array that a local holds can be changed"),"copy it first: const out = [...rows[0]]"],
      [`${OWN} const held = out; out.push(a); return held;`, changes("out", whole("out")), ANEW],
      [`${OWN} const all: Nat[][] = [out]; out.unshift(a); return out;`, changes("out", whole("out"), "unshift"), "build a new array: [x, ...out]"],
      ["let out: Nat[] = []; out = ns; out.push(a); return out;", changes("out", whole("out")), ANEW],
      ["const all: Nat[][] = []; const out: Nat[] = []; for (const n of ns) { out.push(n); all.push(out); } return ns;", changes("out", whole("out", "in the loop around this")), ANEW],
      ["const all: Nat[][] = []; const out: Nat[] = []; ns.forEach((n) => { out.push(n); all.push(out); }); return ns;", changes("out", whole("out", "in the loop around this")), ANEW],
      [`${OWN} for (const n of out) out.push(n); return out;`, changes("out", "the loop around it goes over `out`"), "loop over a copy: [...out]"],
      [`${OWN} out.forEach((n) => out.unshift(n)); return out;`, changes("out", "the loop around it goes over `out`", "unshift"), "loop over a copy: [...out]"],
      [`${OWN} for (let i = 0; i < out.length; i++) out.push(i); return out;`, "the loop's bound reads `out`, and the loop assigns to it", "copy the bound into a const before the loop"],
      [`${OWN} const size = out.push(a); return out;`, "`push` used as a value isn't translated yet", "put the `push` on a line of its own, and read the array's `length` after it"],
      [`${OWN} const size = out.unshift(a); return out;`, "`unshift` used as a value isn't translated yet", "put the `unshift` on a line of its own, and read the array's `length` after it"],
      [`${OWN} out.pop(); return out;`, inPlace("pop"), FIRST],
      ["const last = ns.pop(); return ns;", inPlace("pop"), FIRST],
      [`${OWN} out.shift(); return out;`, inPlace("shift"), "take the array apart: `const [first, ...rest] = xs`"],
      [`${OWN} out.splice(0, 1); return out;`, inPlace("splice"), "build a new array from its parts, e.g. `[...xs.slice(0, i), ...xs.slice(i + 1)]`"],
      [`${OWN} out.sort(); return out;`, "`sort` with no comparator orders by text, where 10 goes before 9", "say how two items compare, e.g. `(a, b) => a - b`"],
    ];
    const refused = await read(LOOPS, "push-refused", listing(cases.map(([code]) => code)));
    expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
    expect(refused.fns.map((f) => f.name)).toEqual(["step"]);
  }, T);
});

describe("forEach", () => {
  test("reads as the for...of loop with its body, where a return goes on to the next item", () =>
    readsAlike("for-each", [
      ["let last: Nat = 0; ns.forEach((n) => { last = n; }); return [last];", "let last: Nat = 0; for (const n of ns) { last = n; } return [last];"],
      ["const out: Nat[] = []; ns.forEach((n) => out.push(n)); return out;", "let out: Nat[] = []; for (const n of ns) out = [...out, n]; return out;"],
      ["const out: Nat[] = []; ns.forEach((n) => { if (n > a) return; out.push(n); }); return out;", "let out: Nat[] = []; for (const n of ns) { if (n > a) continue; out = [...out, n]; } return out;"],
      ["const out: Nat[] = []; rows.forEach((row) => { row.forEach((n) => { if (on) return; out.push(n); }); }); return out;", "let out: Nat[] = []; for (const row of rows) { for (const n of row) { if (on) continue; out = [...out, n]; } } return out;"],
      ["const out: Nat[] = []; [...rows].forEach(([first]) => { if (first !== undefined) out.push(first); }); return out;", "let out: Nat[] = []; for (const [first] of [...rows]) { if (first !== undefined) out = [...out, first]; } return out;"],
      ["const out: Nat[] = []; events.forEach((e) => { switch (e.type) { case \"pay\": out.push(e.amountCents); break; default: return; } }); return out;", "let out: Nat[] = []; for (const e of events) { switch (e.type) { case \"pay\": out = [...out, e.amountCents]; break; default: continue; } } return out;"],
    ]), T);

  test("any other callback, and its result, are refused", async () => {
    const LOOP = "write a for...of loop";
    const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
      ["ns.forEach((n, i, all) => {}); return ns;", "a callback that takes the array itself isn't translated yet", "read the array by its own name"],
      ["ns.forEach((n, i = 1) => {}); return ns;", "a callback parameter that is optional, or takes the rest of them, isn't translated yet", LOOP],
      ["ns.forEach((n, ...more) => {}); return ns;", "a callback parameter that is optional, or takes the rest of them, isn't translated yet", LOOP],
      ["ns.forEach((n, {}) => {}); return ns;", "a callback parameter that isn't a plain name isn't translated yet", LOOP],
      ["ns.forEach((n, i) => { i = 1; }); return ns;", "`i` is a parameter, and it is assigned here", "copy it into a let local first"],
      ["ns.forEach(() => {}); return ns;", "a callback that doesn't take the item isn't translated yet", LOOP],
      ["ns.forEach((n = 1) => {}); return ns;", "a callback parameter that is optional, or takes the rest of them, isn't translated yet", LOOP],
      ["ns.forEach(function (n) {}); return ns;", "a callback that isn't an arrow function isn't translated yet", LOOP],
      ["ns.forEach(async (n) => {}); return ns;", "an async callback isn't translated yet", LOOP],
      ["ns.forEach((n) => {}, on); return ns;", "`forEach` is translated only with one argument, and it is given 2", LOOP],
      ["const none = ns.forEach((n) => {}); return ns;", "`forEach` used as a value isn't translated yet", "put the `forEach` on a line of its own: it gives no result"],
      ["maybe?.forEach((n) => {}); return ns;", "`maybe` may be undefined here", "test it in its own if first, e.g. `if (maybe === undefined) return ...`, and use it after that"],
      ["ns.forEach((n) => { return n; }); return ns;", "a `return` with a value in a `forEach` callback isn't translated yet", "write `return;`: `forEach` drops the value"],
      ["rows.forEach((row) => { for (const n of row) { if (n > a) return; } }); return ns;", "a `return` from a loop inside a `forEach` callback isn't translated yet", "move the inner loop into its own function"],
      ["ns.forEach((n) => { n = 1; }); return ns;", "`n` is a parameter, and it is assigned here", "copy it into a let local first"],
    ];
    const refused = await read(LOOPS, "for-each-refused", listing(cases.map(([code]) => code)));
    expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
    expect(refused.fns.map((f) => f.name)).toEqual(["step"]);
  }, T);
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
  const UNCOUNTED = ["this `while` has no counter that goes up or down by one to a fixed bound", COUNT_UP] as const;
  const COPY_BOUND = "copy the bound into a const before the loop";
  const LITERAL_STEP = "write the step as a literal, or loop over the rounds with a step of one";
  const OPEN_STEP = ["a step that is not a literal can be 0, and the loop then never ends", LITERAL_STEP] as const;
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["a = 1;", "`a` is a parameter, and it is assigned here", COPY],
    ["const x = a; x = 1;", "`x` is a const, and it is assigned here", COPY],
    ["for (const e of events) e = other;", "`e` is a const, and it is assigned here", COPY],
    ["order.expedited = true;", "`order.expedited` is assigned here, and the caller would see the change", "build a new object: { ...order, expedited: ... }"],
    ["events[0] = other;", "`events[0]` is an item of an array or object, and it is assigned here", "build a new array with the changed item"],
    ["let x = a; [x] = [1, 2];", "destructuring isn't translated yet", "assign one local at a time"],
    ["let x = 0; x = small;", "`x` is a Nat, and it is assigned a U32", "declare it with its type, e.g. `let x: U32 = ...`"],
    ["let x = a; const y = (x = 1);", "an assignment used as a value isn't translated yet", "put the assignment on a line of its own, and use the local after it"],
    ["let x = a; const y = (x += 1);", "an assignment used as a value isn't translated yet", "put the assignment on a line of its own, and use the local after it"],
    ["let x = a; const y = x++ + 1;", "`++` isn't translated yet", "write `x += 1` on a line of its own"],
    ["let x = a; x &&= 1;", "`x` is a Nat, and `&&=` goes by truthiness, where JavaScript also takes 0, \"\" and absent as false", "write an `if` with the comparison, and a plain assignment inside it"],
    ["let n = a; for (let i = 0; i < n; i++) { const id = n++; }", "the loop's bound reads `n`, and the loop assigns to it", COPY_BOUND],
    ["let n = a; let m = a; for (let i = 0; i < n; i++) { [n, m] = [m, n]; }", "the loop's bound reads `n`, and the loop assigns to it", COPY_BOUND],
    ["step(state, other);", "a statement with no result (a call or `void`) isn't translated yet", "Bend is pure: compute a value, and return it or assign it to a `let` local"],
    ["for (;;) {}", "a `for` loop with no start isn't translated yet", COUNT_UP],
    ["let i = 0; for (i = 0; i < a; i++) {}", "a `for` loop that doesn't declare its index with let isn't translated yet", COUNT_UP],
    ["for (let i = 0; ; i++) {}", "a `for` loop with no condition isn't translated yet", COUNT_UP],
    ["for (let i = 0; i < a; ) {}", "a `for` loop with no update isn't translated yet", COUNT_UP],
    ["for (let i = 1; i < a; i *= 2) {}", "a `for` loop with an update that doesn't add to its index or take from it isn't translated yet", COUNT_UP],
    ["for (let i = 0; i < 9; i += a) {}", ...OPEN_STEP],
    ["const by = 2; for (let i = 9; i > 0; i -= by) {}", ...OPEN_STEP],
    ["for (let i = 1; i < a; i += i) {}", ...OPEN_STEP],
    ["for (let i = 0; i < a; i += 0) {}", "a step of 0 or less never gets to the bound, and the loop then never ends", LITERAL_STEP],
    ["for (let i = a; i > 0; i -= -2) {}", "a step of 0 or less never gets to the bound, and the loop then never ends", LITERAL_STEP],
    ["for (let i = 0; i < a; i += 1.5) {}", "a step of `1.5` is no whole number, and a loop counts only with Nat values", "count with a Nat"],
    ["let n = a; for (let i = n; i < 9; i += 2) { n = 3; }", "the loop's start reads `n`, and the loop assigns to it", "copy the start into a const before the loop"],
    ["for (let i = a; i < 9; i--) {}", "a `for` loop that counts down with a condition other than `i > n` or `i >= n` isn't translated yet", COUNT_UP],
    ["for (let i = a; i !== 0; i--) {}", "a `for` loop that counts down with a condition other than `i > n` or `i >= n` isn't translated yet", COUNT_UP],
    ["for (let i = 0; i > a; i++) {}", "a `for` loop with a condition other than `i < n` or `i <= n` isn't translated yet", COUNT_UP],
    ["for (let i = a; i > a - i; i--) {}", "a `for` loop whose bound reads `i` isn't translated yet", COUNT_UP],
    ["for (let i = a; i > 0; i--) { i = 3; }", "the loop's own update is the only place `i` changes", COPY],
    ["let n = a; for (let i = 9; i > n; i--) { n = 3; }", "the loop's bound reads `n`, and the loop assigns to it", COPY_BOUND],
    ["let n = a; for (let i = n; i > 0; i--) { n = 3; }", "the loop's start reads `n`, and the loop assigns to it", "copy the start into a const before the loop"],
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
    ["while (a > 1) {}", ...UNCOUNTED],
    ["let i = 0; while (i < a) { if (i > 3) continue; i++; }", ...UNCOUNTED],
    ["let i = 0; while (i < a) { switch (other.type) { case \"pay\": continue; default: } i++; }", ...UNCOUNTED],
    ["let i = 0; while (i < a) { if (i > 3) break; i++; }", ...UNCOUNTED],
    ["let i = 0; while (i < a) { i += 2; }", ...UNCOUNTED],
    ["let i = a; while (i < 9) { i--; }", ...UNCOUNTED],
    ["let i = a; while (i > 0) { if (i > 3) break; i--; }", ...UNCOUNTED],
    ["let i = a; while (i > 0) { i++; }", ...UNCOUNTED],
    ["let i = a; while (i >= 0) { i--; }", "`i` is -1 after this `while`, and a Nat can't be", "write `for (let i = n; i >= 0; i--)`, whose index ends with the loop"],
    ["let i = 0; while (i < a) { i++; i++; }", ...UNCOUNTED],
    ["let i = 0; let j = 0; while (i < a) { i++; j++; }", ...UNCOUNTED],
    ["let i = 0; while (i < a) { if (small > 1) i++; }", ...UNCOUNTED],
    ["let i = 0; while (i < a) { let i = 0; i++; }", ...UNCOUNTED],
    ["let i = 0; let n = a; while (i < n) { n = 3; i++; }", ...UNCOUNTED],
    ["let i = 0; const out: Nat[] = []; while (i < out.length) { out.push(1); i++; }", ...UNCOUNTED],
    ["let i = 0; while (i < a - i) { i++; }", ...UNCOUNTED],
    ["let i = 0; while (i < a && small > 1) { i++; }", ...UNCOUNTED],
    ["let i = 0; while (order.expedited) { i++; }", ...UNCOUNTED],
    ["while (a < 9) { a++; }", ...UNCOUNTED],
    ["let i: U32 = 0; while (i < a) { i++; }", "`i` is a U32, and a loop counts only with Nat values", "count with a Nat"],
    ["do {} while (a > 1);", "a `do...while` loop isn't translated yet", COUNT_INSTEAD],
    ["for (let e of events) {}", ...CONST_HEAD],
    ["let e = other; for (e of events) {}", ...CONST_HEAD],
    ["for (const { type } of events) {}", "a pattern takes apart a PaymentEvent here, and only a record can be", "name the value and read its fields"],
    ["for (const c of order.id) {}", "`order.id` is a string, and only an array can be looped over", "loop over an array, or build one in TypeScript and pass it in"],
    ["for (const e of events) { switch (e.type) { case \"pay\": { break; } } }", "a `break` before the end of a case isn't translated", END_CASE],
    ["const xs = [1];", "this array literal isn't where an array type is expected", "give it an array type, e.g. a typed local: `const events: PaymentEvent[] = [...]`"],
  ];
  const params = "a: Nat, small: U32, order: Order, events: PaymentEvent[], other: PaymentEvent, state: PaymentState";
  const refused = await read(LOOPS, "loops-refused", cases.map(([code], i) => `export function f${i}(${params}): boolean { ${code} return true; }\n`).join(""));
  expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  expect(refused.fns.map((f) => f.name)).toEqual(["step"]);
}, T);
