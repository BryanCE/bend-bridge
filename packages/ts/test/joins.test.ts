// How arrays joined with spreads and `concat`, `break` and `continue`, and a Nat where an Int is expected read into the host IR, in functions
// and in laws, and which forms of them are refused. Then, through the built CLI, a build that needs Int with no Int in its types,
// and one whose absent values are spelled either way.
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BuildReport } from "../src/generator/report.ts";
import { agreedOrPastBend, build, workCopy } from "./helpers.ts";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 600_000 };

const JOINS: Fixture = {
  file: "joins",
  imports: 'import type { Int, Nat, U32 } from "@bend-bridge/ts";\nimport type { Entry, PaymentEvent } from "./types.ts";\n',
  types: "\nexport interface Entry { change: Int; note?: string }\n",
};

const NAT = { k: "num", bend: "Nat" };
const INT = { k: "num", bend: "Int" };
const BOOL = { k: "bool" };
const EVENT = { k: "ref", name: "PaymentEvent" };
const v = (name: string) => ({ v: "var", name });
const nat = (value: number) => ({ v: "lit", k: NAT, value });
const int = (value: number) => ({ v: "lit", k: INT, value });
const bool = (value: boolean) => ({ v: "lit", k: BOOL, value });
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const asInt = (of: unknown) => op("int.from_nat", of);
const list = (...items: unknown[]) => ({ v: "list", k: NAT, items });
const joined = (...parts: unknown[]) => ({ v: "join", k: NAT, parts });
const call = (name: string, ...args: unknown[]) => ({ v: "call", fn: `src/joins.ts#${name}`, args });
const ret = (value: unknown) => ({ s: "return", value });
const when = (cond: unknown, ...yes: unknown[]) => ({ s: "if", cond, yes, no: [] });

const { fns, laws, problems } = await read(
  JOINS,
  "joins-read",
  `
export function put_first(first: Nat, rest: Nat[]): Nat[] { return [first, ...rest]; }
export function put_last(items: readonly Nat[], extra: Nat): Nat[] { return [...items, extra]; }
export function both(a: Nat[], b: Nat[]): Nat[] { return [...a, ...b]; }
export function runs(a: Nat[], b: Nat[]): Nat[] { return [1, 2, ...a, 3, ...b, 4, 5]; }
export function copied(a: Nat[]): Nat[] { return [...a]; }
export function raised(ns: Nat[]): Int[] { return [...ns.map((n) => n), -1]; }
export function kept(ns: Nat[], on: boolean): Nat[] { return [...ns, ...(on ? [1] : [])]; }
export function added_to(a: Nat[], b: readonly Nat[]): Nat[] { return a.concat(b); }
export function all_of(a: Nat[], b: Nat[], n: Nat): Nat[] { return a.concat(b, [n, 1], []); }
export function in_turn(a: Nat[], b: Nat[]): Nat[] { return a.concat(b).concat(a); }
export function alone(a: Nat[]): Nat[] { return a.concat(); }
export function added_if(a: Nat[], on: boolean): Nat[] { return a.concat(on ? [1] : []); }
export function until_zero(ns: Nat[]): Nat { let last: Nat = 0; for (const n of ns) { if (n === 0) break; last = n; } return last; }
export function over_ten(ns: Nat[]): boolean { for (const n of ns) { if (n < 10) { continue; } return true; } return false; }
export function pay_only(events: PaymentEvent[]): boolean { for (const e of events) { switch (e.type) { case "pay": continue; default: break; } return false; } return true; }
export function present_after(ns: (Nat | undefined)[]): boolean { for (const n of ns) { if (n === undefined) continue; if (n > 10) return true; } return false; }
export function floor(): Int { return -50; }
export function zero(): Int { return 0; }
export function shifted(a: Int): Int { return a; }
export function passed(n: Nat): Int { return shifted(n); }
export function passed_sum(n: Nat): Int { return shifted(n + 1); }
export function returned(n: Nat): Int { return n; }
export function negated(n: Nat): Int { return -n; }
export function held(n: Nat): boolean { const at: Int = n; return at < -1; }
export function summed(a: Int, n: Nat): Int { return n - a; }
export function added(a: Int, n: Nat): Int { let at = a; at += n; return at; }
export function compared(a: Int, n: Nat): boolean { return n > a; }
export function chosen(on: boolean, a: Int, n: Nat): Int { return on ? n : a; }
export function fallen_back(a: Int | undefined, n: Nat): Int { return a ?? n; }
export function maybe_int(n: Nat): Int | undefined { return n; }
export function entry(n: Nat): Entry { return { change: n }; }
export function holds(ns: Nat[], a: Int): boolean { return ns.includes(a); }
`,
  `import { eq, implies, law, type Int, type Nat } from "@bend-bridge/ts";
import { added_to, both, put_first, shifted } from "./joins.ts";
export const nothing_before = law((a: Nat, b: Nat[]) => eq(put_first(a, b), [a, ...both([], b)]));
export const either_way = law((a: Nat[], b: Nat[]) => eq(added_to(a, b), a.concat(b)));
export const same = law((n: Nat) => eq(shifted(n), n));
export const signed = law((a: Int, n: Nat) => implies(a < n, () => eq(-3, shifted(a))));
`,
);
const body = (name: string): unknown => plain(fns.find((f) => f.name === name)?.body);
const lawOf = (name: string): unknown => plain(laws.find((l) => l.name === name));

test("nothing is refused", () => {
  expect(problems).toEqual([]);
});

describe("a spread in an array literal", () => {
  test("joins the array with the items around it, each run of them as one list", () => {
    expect(body("put_first")).toEqual([ret(joined(list(v("first")), v("rest")))]);
    expect(body("put_last")).toEqual([ret(joined(v("items"), list(v("extra"))))]);
    expect(body("both")).toEqual([ret(joined(v("a"), v("b")))]);
    expect(body("runs")).toEqual([ret(joined(list(nat(1), nat(2)), v("a"), list(nat(3)), v("b"), list(nat(4), nat(5))))]);
    expect(body("copied")).toEqual([ret(joined(v("a")))]);
  });

  test("takes the type of the array around it", () => {
    const items = { v: "over", how: "map", list: v("ns"), item: "n", k: NAT, to: INT, body: asInt(v("n")) };
    expect(body("raised")).toEqual([ret({ v: "join", k: INT, parts: [items, { v: "list", k: INT, items: [int(-1)] }] })]);
    expect(body("kept")).toEqual([ret(joined(v("ns"), { v: "pick", cond: v("on"), yes: list(nat(1)), no: list() }))]);
  });
});

test("concat joins the array with each array it is given", () => {
  expect(body("added_to")).toEqual([ret(joined(v("a"), v("b")))]);
  expect(body("all_of")).toEqual([ret(joined(v("a"), v("b"), list(v("n"), nat(1)), list()))]);
  expect(body("in_turn")).toEqual([ret(joined(joined(v("a"), v("b")), v("a")))]);
  expect(body("alone")).toEqual([ret(joined(v("a")))]);
  expect(body("added_if")).toEqual([ret(joined(v("a"), { v: "pick", cond: v("on"), yes: list(nat(1)), no: list() }))]);
});

describe("leaving a round of a loop", () => {
  const each = (k: unknown, item: string, over: string, ...inner: unknown[]) => ({ s: "each", item, k, list: v(over), body: inner });

  test("break and continue", () => {
    expect(body("until_zero")).toEqual([
      { s: "let", name: "last", k: NAT, value: nat(0) },
      each(NAT, "n", "ns", when(op("nat.eq", v("n"), nat(0)), { s: "break" }), { s: "set", name: "last", value: v("n") }),
      ret(v("last")),
    ]);
    expect(body("over_ten")).toEqual([each(NAT, "n", "ns", when(op("nat.lt", v("n"), nat(10)), { s: "continue" }), ret(bool(true))), ret(bool(false))]);
  });

  test("in a switch, `continue` is the loop's and `break` ends the case", () => {
    const branch = { s: "branch", on: "e", arms: [{ tags: ["pay"], body: [{ s: "continue" }] }], otherwise: [] };
    expect(body("pay_only")).toEqual([each(EVENT, "e", "events", branch, ret(bool(false))), ret(bool(true))]);
  });

  test("an item is present after a `continue` where it is absent", () => {
    const absent = { s: "branch", on: "n", arms: [{ tags: ["none"], body: [{ s: "continue" }] }], otherwise: [] };
    expect(body("present_after")).toEqual([each({ k: "maybe", inner: NAT, style: "undefined" }, "n", "ns", absent, when(op("nat.gt", v("n"), nat(10)), ret(bool(true)))), ret(bool(false))]);
  });
});

describe("where an Int is expected", () => {
  test("a literal is an Int, negative or not", () => {
    expect(body("floor")).toEqual([ret(int(-50))]);
    expect(body("zero")).toEqual([ret(int(0))]);
  });

  test("a Nat is the Int of the same value: as an argument, a result, a typed const and a field", () => {
    expect(body("passed")).toEqual([ret(call("shifted", asInt(v("n"))))]);
    expect(body("passed_sum")).toEqual([ret(call("shifted", asInt(op("nat.add", v("n"), nat(1)))))]);
    expect(body("returned")).toEqual([ret(asInt(v("n")))]);
    expect(body("negated")).toEqual([ret(op("int.neg", asInt(v("n"))))]);
    expect(body("held")).toEqual([{ s: "let", name: "at", k: INT, value: asInt(v("n")) }, ret(op("int.lt", v("at"), int(-1)))]);
    expect(body("maybe_int")).toEqual([ret({ v: "some", value: asInt(v("n")), k: { k: "maybe", inner: INT, style: "undefined" } })]);
    expect(body("entry")).toMatchObject([ret({ v: "make", fields: { change: asInt(v("n")) } })]);
  });

  test("a Nat beside an Int, on either side", () => {
    expect(body("summed")).toEqual([ret(op("int.sub", asInt(v("n")), v("a")))]);
    expect(body("added")).toEqual([{ s: "let", name: "at", k: INT, value: v("a") }, { s: "set", name: "at", value: op("int.add", v("at"), asInt(v("n"))) }, ret(v("at"))]);
    expect(body("compared")).toEqual([ret(op("int.gt", asInt(v("n")), v("a")))]);
    expect(body("chosen")).toEqual([ret({ v: "pick", cond: v("on"), yes: asInt(v("n")), no: v("a") })]);
    expect(body("fallen_back")).toEqual([ret({ v: "when", of: v("a"), name: "int", some: v("int"), none: asInt(v("n")) })]);
    expect(body("holds")).toEqual([ret({ v: "over", how: "some", list: v("ns"), item: "nat", k: NAT, body: op("int.eq", asInt(v("nat")), v("a")) })]);
  });
});

test("a law takes the same forms", () => {
  expect(lawOf("nothing_before")).toMatchObject({ rhs: joined(list(v("a")), call("both", list(), v("b"))), k: { k: "array", item: NAT } });
  expect(lawOf("either_way")).toMatchObject({ rhs: joined(v("a"), v("b")), k: { k: "array", item: NAT } });
  expect(lawOf("same")).toMatchObject({ lhs: call("shifted", asInt(v("n"))), rhs: asInt(v("n")), k: INT });
  expect(lawOf("signed")).toMatchObject({ given: [op("int.lt", v("a"), asInt(v("n")))], lhs: int(-3), rhs: call("shifted", v("a")), k: INT });
});

test("every form Bend can't keep is refused, with its fix", async () => {
  const LABEL = ["a labelled loop, `break` or `continue` isn't translated yet", "return from the function, or move the inner loop into its own function"] as const;
  const BUILD = "test that it is 0 or more and build the Nat in TypeScript, outside the proven function";
  const SINGLE = ["concat with a single item isn't translated yet", "wrap it: a.concat([x])"] as const;
  const negative = (text: string) => [`\`${text}\` is an Int where a Nat is expected, and an Int can be negative`, BUILD] as const;
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["outer: for (const n of ns) { for (const m of ns) { if (m > n) break outer; } } return a;", ...LABEL],
    ["outer: for (const n of ns) { for (const m of ns) { if (m > n) continue outer; } } return a;", ...LABEL],
    ["return i;", ...negative("i")],
    ["return i + 1;", ...negative("i + 1")],
    ["return same(i);", ...negative("i")],
    ["const held: Nat = i; return held;", ...negative("i")],
    ["let held: Nat = a; held = i; return held;", ...negative("held")],
    ["let total = 0; total += i; return a;", "`total` is a Nat, and it is assigned a Int", "declare it with its type, e.g. `let total: Int = ...`"],
    ["return m ?? i;", "one side of this `??` is a Nat, and the other is a Int", "give both sides the same type"],
    ["const on = i > small; return a;", "> mixes Int and U32", "keep the two apart: bend-ts has no conversion yet"],
    ["const all: Nat[] = [...a]; return a;", "`a` is a Nat, and only an array or a string can be spread into an array", "spread an array, or build one in TypeScript and pass it in"],
    ["const all: Int[] = [...ns, i]; return a;", "`ns` is a Nat[], and it is spread into a Int[]", "make each item a Int first, e.g. `...ns.map((x) => x)`"],
    ["const all = ns.concat(a); return a;", ...SINGLE],
    ["const all = ns.concat(ns, 1); return a;", ...SINGLE],
    ["const all = entries.concat({ change: i }); return a;", ...SINGLE],
    ["const all = ns.concat(more); return a;", "`more` may be undefined here", "test it in its own if first, e.g. `if (more === undefined) return ...`, and use it after that"],
    ["const all = is.concat(ns); return a;", "`ns` is a Nat[], and it is joined to a Int[]", "make each item a Int first, e.g. `ns.map((x) => x)`"],
    ["const all = [1]; return a;", "this array literal isn't where an array type is expected", "give it an array type, e.g. a typed local: `const events: PaymentEvent[] = [...]`"],
  ];
  const params = "a: Nat, i: Int, m: Nat | undefined, small: U32, name: string, ns: Nat[], is: Int[], more: Nat[] | undefined, entries: Entry[]";
  const refused = await read(JOINS, "joins-refused", `const same = (n: Nat): Nat => n;\n${cases.map(([code], at) => `export function f${at}(${params}): Nat { ${code} }\n`).join("")}`);
  expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
}, T);

/** The access example, whose types have no Int, with these functions and laws beside its own, built by the CLI. */
const built = (name: string, functions: string, laws: string): { readonly out: string; readonly code: number; readonly report: () => BuildReport } => {
  const dir = workCopy(name, "access");
  writeFileSync(join(dir, "src", "added.ts"), `import type { Nat } from "@bend-bridge/ts";\n${functions}`);
  writeFileSync(join(dir, "src", "added.laws.ts"), `import { eq, law, type Nat } from "@bend-bridge/ts";\n${laws}`);
  return { ...build(dir), report: () => JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as BuildReport };
};

test("a function that computes with an Int builds when no type says Int", () => {
  const b = built(
    "joins-int",
    "/** @bend-ts */\nexport function above_floor(n: Nat): boolean { const floor = -50; return floor < n; }\n",
    'import { above_floor } from "./added.ts";\nexport const always_above = law((n: Nat) => eq(above_floor(n), true));\n',
  );
  expect(b.out).toContain("ALL PROOFS CHECK");
  expect(b.code).toBe(0);
}, T);

test("a function that returns undefined builds where null is allowed too: the two are one absent value", () => {
  const b = built(
    "joins-nullish",
    `export interface Quota { limit?: Nat | null | undefined }
/** @bend-ts */
export function limit(n: Nat): Nat | null | undefined { if (n > 100) return undefined; return n; }
/** @bend-ts */
export function quota(n: Nat): Quota { return { limit: limit(n) }; }
/** @bend-ts */
export function none(n: Nat): (Nat | null | undefined)[] { return [undefined, null, n]; }
`,
    `import { limit, none, quota } from "./added.ts";
export const none_past_100 = law((n: Nat) => eq(limit(n) == null, n > 100));
export const quota_is_the_limit = law((n: Nat) => eq(quota(n).limit == null, limit(n) == null));
export const three = law((n: Nat) => eq(none(n).length, 3));
`,
  );
  expect(b.out).toContain("ALL PROOFS CHECK");
  expect(b.code).toBe(0);
  for (const { name, compared } of b.report().functions.filter((f) => f.at.startsWith("src/added.ts:"))) expect({ name, agreed: agreedOrPastBend(compared) }).toEqual({ name, agreed: compared.cases });
}, T);
