// How values that may be absent read into the host IR, in functions and in laws: `undefined` and `null`, tests for them,
// `??` and optional fields, and which uses of an optional value are refused.
import { describe, expect, test } from "bun:test";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 60_000 };

const OPTIONAL: Fixture = {
  file: "optional",
  imports: 'import type { Nat } from "@bend-bridge/ts";\nimport type { Coupon, Receipt } from "./types.ts";\n',
  types: `
export interface Coupon { percent: Nat; label?: string }
export interface Receipt { totalCents: Nat; note?: string; memo: string | null }
`,
};

const NAT = { k: "num", bend: "Nat" };
const STRING = { k: "string" };
const COUPON = { k: "ref", name: "Coupon" };
const maybe = (inner: unknown, style = "undefined") => ({ k: "maybe", inner, style });
const v = (name: string) => ({ v: "var", name });
const nat = (value: number) => ({ v: "lit", k: NAT, value });
const text = (value: string) => ({ v: "lit", k: STRING, value });
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const field = (of: string, name: string) => ({ v: "field", of: v(of), field: name });
const none = (inner: unknown, style?: string) => ({ v: "none", k: maybe(inner, style) });
const some = (value: unknown, inner: unknown, style?: string) => ({ v: "some", value, k: maybe(inner, style) });
const is = (of: unknown, type: unknown, tag: string) => ({ v: "is", of, type, tags: [tag] });
const call = (name: string, ...args: unknown[]) => ({ v: "call", fn: `src/optional.ts#${name}`, args });
const ret = (value: unknown) => ({ s: "return", value });
const branch = (on: string, tag: string, body: unknown[], otherwise: unknown[] = []) => ({ s: "branch", on, arms: [{ tags: [tag], body }], otherwise });
const big = { v: "make", type: COUPON, fields: { percent: nat(10), label: some(text("big"), STRING) } };

const { fns, laws, problems } = await read(
  OPTIONAL,
  "optional-read",
  `
export function after(coupon: Coupon | undefined, total: Nat): Nat { if (coupon === undefined) return total; return coupon.percent; }
export function inside(coupon: Coupon | null): Nat { if (null !== coupon) { return coupon.percent; } return 0; }
export function otherwise(coupon: Coupon | undefined): Nat { if (coupon == null) { return 0; } else { const { percent } = coupon; return percent; } }
export function held(receipt: Receipt): string { const note = receipt.note; if (note === undefined) return "none"; return note; }
export function found(total: Nat): Coupon | undefined { if (total > 100) return { percent: 10, label: "big" }; return undefined; }
export function discounted(discount: Nat | undefined): Nat { return discount ?? 0; }
export function either(first: Nat | undefined, second: Nat | undefined): Nat | undefined { return first ?? second; }
export function left_out(total: Nat): Receipt { return { totalCents: total, memo: null }; }
export function passed(total: Nat): Nat { return discounted(total); }
export function tested(receipt: Receipt): boolean { return receipt.note !== undefined && receipt.memo === null; }
export function loose(note: string | null | undefined): boolean { return note != null; }
export function call_tested(total: Nat): boolean { return found(total) === undefined; }
export function filled(start: Nat | undefined): Nat | undefined { let best = start; if (best === undefined) { best = 1; } return best; }
export function picked(on: boolean, total: Nat): Nat | undefined { return on ? total : undefined; }
export function mapped(ns: Nat[]): (Nat | undefined)[] { return ns.map((n) => n); }
`,
  `import { eq, implies, law, type Nat } from "@bend-bridge/ts";
import { discounted, found } from "./optional.ts";
export const nothing = law((total: Nat) => implies(total <= 100, () => eq(found(total), undefined)));
export const something = law((total: Nat) => eq(found(total), { percent: 10, label: "big" }));
export const absent_is_zero = law((total: Nat) => eq(discounted(undefined), 0));
export const present = law((discount: Nat | undefined) => implies(discount === undefined, () => eq(discounted(discount), 0)));
`,
);
const body = (name: string): unknown => plain(fns.find((f) => f.name === name)?.body);
const lawOf = (name: string): unknown => plain(laws.find((l) => l.name === name));

test("nothing is refused", () => {
  expect(problems).toEqual([]);
});

describe("a test for absence", () => {
  test("as the whole `if`, it is a branch, and the variable is its inner value where it is present", () => {
    const percent = field("coupon", "percent");
    expect(body("after")).toEqual([branch("coupon", "none", [ret(v("total"))]), ret(percent)]);
    expect(body("inside")).toEqual([branch("coupon", "some", [ret(percent)]), ret(nat(0))]);
    expect(body("otherwise")).toEqual([branch("coupon", "none", [ret(nat(0))], [{ s: "let", name: "percent", k: NAT, value: percent }, ret(v("percent"))])]);
  });

  test("a const holds a field to test", () => {
    expect(body("held")).toEqual([{ s: "let", name: "note", k: maybe(STRING), value: field("receipt", "note") }, branch("note", "none", [ret(text("none"))]), ret(v("note"))]);
  });

  test("anywhere else it is an `is`, on a variable, a field or a call", () => {
    expect(body("tested")).toEqual([ret(op("bool.and", is(field("receipt", "note"), maybe(STRING), "some"), is(field("receipt", "memo"), maybe(STRING, "null"), "none")))]);
    expect(body("loose")).toEqual([ret(is(v("note"), maybe(STRING, "nullish"), "some"))]);
    expect(body("call_tested")).toEqual([ret(is(call("found", v("total")), maybe(COUPON), "none"))]);
  });

  test("a variable set in the absent side is optional after the `if`", () => {
    expect(body("filled")).toEqual([
      { s: "let", name: "best", k: maybe(NAT), value: v("start") },
      branch("best", "none", [{ s: "set", name: "best", value: some(nat(1), NAT) }]),
      ret(v("best")),
    ]);
  });
});

describe("a value where an optional one is expected", () => {
  test("`undefined` is absent, and a plain value is present", () => {
    expect(body("found")).toEqual([{ s: "if", cond: op("nat.gt", v("total"), nat(100)), yes: [ret(some(big, COUPON))], no: [] }, ret(none(COUPON))]);
    expect(body("passed")).toEqual([ret(call("discounted", some(v("total"), NAT)))]);
    expect(body("picked")).toEqual([ret({ v: "pick", cond: v("on"), yes: some(v("total"), NAT), no: none(NAT) })]);
    expect(body("mapped")).toEqual([ret({ v: "over", how: "map", list: v("ns"), item: "n", k: NAT, to: maybe(NAT), body: some(v("n"), NAT) })]);
  });

  test("an optional field that an object literal leaves out is absent", () => {
    expect(body("left_out")).toEqual([ret({ v: "make", type: { k: "ref", name: "Receipt" }, fields: { totalCents: v("total"), memo: none(STRING, "null"), note: none(STRING) } })]);
  });

  test("`??` falls back to a plain value, or to another optional one", () => {
    expect(body("discounted")).toEqual([ret({ v: "when", of: v("discount"), name: "nat", some: v("nat"), none: nat(0) })]);
    expect(body("either")).toEqual([ret({ v: "when", of: v("first"), name: "nat", some: some(v("nat"), NAT), none: v("second") })]);
  });
});

test("a law compares an optional result with `undefined` or a plain value, and takes a test as a condition", () => {
  expect(lawOf("nothing")).toMatchObject({ lhs: call("found", v("total")), rhs: none(COUPON), k: maybe(COUPON) });
  expect(lawOf("something")).toMatchObject({ rhs: some(big, COUPON), k: maybe(COUPON) });
  expect(lawOf("absent_is_zero")).toMatchObject({ lhs: call("discounted", none(NAT)), rhs: nat(0), k: NAT });
  expect(lawOf("present")).toMatchObject({ given: [is(v("discount"), maybe(NAT), "none")], lhs: call("discounted", v("discount")) });
});

test("every use Bend can't keep is refused, with its fix", async () => {
  const FIRST = "test for undefined first, then read the field";
  const asCondition = (name: string, absent: string) => `\`${name}\` may be ${absent}, and it is used as a condition, where JavaScript also takes 0, "" and false as absent`;
  const ownIf = (name: string) => `test it in its own if first, e.g. \`if (${name} === undefined) return ...\`, and use it after that`;
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["if (x) return true; return on;", asCondition("x", "undefined"), "compare with undefined: `x !== undefined`"],
    ["return !memo;", asCondition("memo", "null"), "compare with null: `memo !== null`"],
    ["const z = x || y; return on;", asCondition("x", "undefined"), "write `??`"],
    ["const p = c?.percent; return on;", "`?.` isn't translated yet", FIRST],
    ["const p = c!.percent; return on;", "a non-null assertion (`!`) isn't translated yet", FIRST],
    ["if (x !== undefined && x > 1) return true; return on;", "`x` may be undefined here", ownIf("x")],
    ["let left = x; if (left === undefined) return on; for (const n of ns) { if (left > n) return true; left = x; } return on;", "`left` may be undefined here", ownIf("left")],
    ["if (r.note !== undefined) { const note: string = r.note; } return on;", "`r.note` may be undefined here", "hold it in a const, test that in its own if first, e.g. `if (x === undefined) return ...`, and use the const after it"],
    ["return both === undefined;", "`both` can be null or undefined, and this tests only for undefined", "write `both == null`"],
    ["return y === undefined;", "`y` is a Nat, which is never undefined", "remove the test"],
    ["const z = y ?? 1; return on;", "`y` is a Nat, which is never absent", "remove the `??` and what follows it"],
    ["const z = undefined; return on;", "`undefined` is written where nothing says what type it is absent from", "give it a type, e.g. a typed local: `const note: string | undefined = undefined`"],
  ];
  const params = "on: boolean, x: Nat | undefined, y: Nat, c: Coupon | undefined, r: Receipt, memo: string | null, both: string | null | undefined, ns: Nat[]";
  const refused = await read(OPTIONAL, "optional-refused", cases.map(([code], i) => `export function f${i}(${params}): boolean { ${code} }\n`).join(""));
  expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  expect(refused.fns.map((f) => f.name)).toEqual(["step"]);
}, T);

test("a law that compares `undefined` with `null` is refused: `eq` tells them apart", async () => {
  const { problems: found } = await read(
    OPTIONAL,
    "optional-law",
    "export function none(total: Nat): Coupon | undefined { return undefined; }\n",
    'import { eq, law, type Nat } from "@bend-bridge/ts";\nimport { none } from "./optional.ts";\nexport const never = law((total: Nat) => eq(none(total), null));\n',
  );
  expect(found).toEqual([{ where: "src/optional.laws.ts:3", problem: "eq compares a Coupon | undefined with a Coupon | null, and undefined never equals null", fix: "spell the absent value the same way on both sides" }]);
}, T);
