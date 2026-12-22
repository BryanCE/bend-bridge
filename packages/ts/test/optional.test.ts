// How values that may be absent read into the host IR, in functions and in laws: `undefined` and `null`, tests for them,
// `??`, `?.`, optional fields and a default in a pattern, and which uses of an optional value are refused.
import { describe, expect, test } from "bun:test";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 600_000 };

const OPTIONAL: Fixture = {
  file: "optional",
  imports: 'import type { Int, Nat } from "@bend-bridge/ts";\nimport type { Basket, Coupon, Filled, Grant, Loose, PaymentEvent, Receipt } from "./types.ts";\n',
  types: `
export interface Coupon { percent: Nat; label?: string }
export interface Receipt { totalCents: Nat; note?: string; memo: string | null }
export interface Basket { coupon?: Coupon; receipt: Receipt; memo: string | null; codes?: Nat[] }
export interface Loose { either?: string | null }
export interface Filled { all: Nat[] }
export type Grant = { kind: "none" } | { kind: "flat"; amount: Nat } | { kind: "rate"; percent: Nat; cap: Nat };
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
const path = (of: unknown, name: string) => ({ v: "field", of, field: name });
const field = (of: string, name: string) => path(v(of), name);
const none = (inner: unknown, style?: string) => ({ v: "none", k: maybe(inner, style) });
const some = (value: unknown, inner: unknown, style?: string) => ({ v: "some", value, k: maybe(inner, style) });
const is = (of: unknown, type: unknown, tag: string) => ({ v: "is", of, type, tags: [tag] });
const when = (of: unknown, name: string, present: unknown, absent: unknown) => ({ v: "when", of, name, some: present, none: absent });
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
export function tested(receipt: Receipt): boolean { return receipt.memo === null && receipt.note !== undefined; }
export function loose(note: string | null | undefined): boolean { return note != null; }
export function call_tested(total: Nat): boolean { return found(total) === undefined; }
export function filled(start: Nat | undefined): Nat | undefined { let best = start; if (best === undefined) { best = 1; } return best; }
export function picked(on: boolean, total: Nat): Nat | undefined { return on ? total : undefined; }
export function told(value?: string | Nat): string { if (value === undefined) return "none"; if (typeof value === "string") return value; return \`#\${value}\`; }
export function told_inside(value?: string | Nat): string { if (value !== undefined && typeof value === "string") return value; return "other"; }
export function told_as_value(value: string | Nat | boolean | undefined): boolean { if (value === undefined) return false; if (typeof value === "string") return value === "yes"; return typeof value === "number" ? value > 0 : value; }
export function told_by_switch(value?: string | Nat): string { if (value === undefined) return "none"; switch (typeof value) { case "string": return value; default: return \`#\${value}\`; } }
export function told_again(value: string | Nat | undefined, n: Nat): Nat { let x = value; if (x === undefined) return 0; if (typeof x === "string") { x = n; } if (x === undefined) return 1; if (typeof x === "string") return 2; return x; }
export function granted(grant?: Grant): Nat { if (grant === undefined) return 0; if (grant.kind === "none") return 1; if (grant.kind === "flat") return grant.amount; return grant.cap; }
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
    expect(body("tested")).toEqual([ret(op("bool.and", is(field("receipt", "memo"), maybe(STRING, "null"), "none"), is(field("receipt", "note"), maybe(STRING), "some")))]);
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

describe("a variable that is tested for `undefined`, and then for what it is", () => {
  const shown = op("string.concat", text("#"), op("nat.show", v("value")));
  const absent = branch("value", "none", [ret(text("none"))]);

  test("one of several plain values is the one left after each test", () => {
    expect(body("told")).toEqual([absent, branch("value", "string", [ret(v("value"))]), ret(shown)]);
    expect(body("told_by_switch")).toEqual([absent, branch("value", "string", [ret(v("value"))], [ret(shown)])]);
    expect(body("told_inside")).toEqual([branch("value", "some", [branch("value", "string", [ret(v("value"))])]), ret(text("other"))]);
  });

  test("the last test can be in a value", () => {
    expect(body("told_as_value")).toMatchObject([
      branch("value", "none", [ret({ v: "lit", value: false })]),
      branch("value", "string", [ret(op("string.eq", v("value"), text("yes")))]),
      ret({ v: "cases", on: v("value"), arms: [{ tags: ["number"], value: { v: "op", op: "nat.gt" } }], otherwise: { v: "var" } }),
    ]);
  });

  test("a new value for it is tested from the start", () => {
    const read = body("told_again");
    expect(read).toMatchObject([{ s: "let", name: "x" }, { s: "branch", on: "x" }, branch("x", "string", [{ s: "set", name: "x", value: { v: "some", value: { v: "wrap", is: "number", value: v("n") } } }] as unknown[]), branch("x", "none", [ret(nat(1))]), branch("x", "string", [ret(nat(2))]), ret(v("x"))]);
  });

  test("a union has the fields of the case left", () => {
    expect(body("granted")).toEqual([branch("grant", "none", [ret(nat(0))]), branch("grant", "none", [ret(nat(1))]), branch("grant", "flat", [ret(field("grant", "amount"))]), ret(field("grant", "cap"))]);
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

describe("a test for absence in a `?:`", () => {
  const signature = "(coupon: Coupon | undefined, basket: Basket, memo: string | null, both: string | null | undefined, total: Nat)";
  const opened = when(v("coupon"), "coupon2", field("coupon2", "percent"), nat(0));
  const cases: readonly (readonly [name: string, ret: string, code: string, value: unknown])[] = [
    ["equal", "Nat", "coupon === undefined ? 0 : coupon.percent", opened],
    ["unequal", "Nat", "undefined !== coupon ? coupon.percent : 0", opened],
    ["in brackets", "Nat", "((coupon) === undefined) ? 0 : (coupon).percent", opened],
    ["loose", "string", 'both == null ? "none" : both', when(v("both"), "string", v("string"), text("none"))],
    ["loose unequal", "string", 'both != null ? both : "none"', when(v("both"), "string", v("string"), text("none"))],
    ["null", "string", 'memo === null ? "none" : memo', when(v("memo"), "string", v("string"), text("none"))],
    ["a field", "string", 'basket.memo !== null ? basket.memo : "none"', when(field("basket", "memo"), "string", v("string"), text("none"))],
    ["a longer path", "string", 'basket.receipt.note === undefined ? "none" : basket.receipt.note', when(path(field("basket", "receipt"), "note"), "string", v("string"), text("none"))],
    ["a field read through", "Nat", "basket.coupon === undefined ? 0 : basket.coupon.percent", when(field("basket", "coupon"), "coupon2", field("coupon2", "percent"), nat(0))],
    ["another field stays as it is", "string | null", "basket.coupon === undefined ? null : basket.memo", when(field("basket", "coupon"), "coupon2", field("basket", "memo"), none(STRING, "null"))],
    ["a call", "Nat", "found(total) === undefined ? 0 : 1", when(call("found", v("total")), "coupon2", nat(1), nat(0))],
    ["one inside another", "string", 'basket.coupon === undefined ? "none" : basket.coupon.label === undefined ? "plain" : basket.coupon.label',
      when(field("basket", "coupon"), "coupon2", when(field("coupon2", "label"), "string", v("string"), text("plain")), text("none"))],
    ["an optional side", "string | undefined", "coupon === undefined ? undefined : coupon.label", when(v("coupon"), "coupon2", field("coupon2", "label"), none(STRING))],
  ];
  const functions = cases.map(([, ret, code], i) => `export function f${i}${signature}: ${ret} { return ${code}; }\n`).join("");
  const reading = read(OPTIONAL, "optional-conditional", `${functions}export function found(total: Nat): Coupon | undefined { return undefined; }\n`);

  test("nothing is refused", async () => expect((await reading).problems).toEqual([]), T);
  test.each(cases.map(([name, , , value], i) => [name, i, value] as const))("%s: it opens the value it tests", async (_, i, value) => {
    expect(plain((await reading).fns.find((f) => f.name === `f${i}`)?.body)).toEqual([ret(value)]);
  }, T);
});

describe("a test for absence on the left of `&&` or `||`", () => {
  const signature = "(on: boolean, have: Nat | undefined, want: Nat | undefined, memo: string | null, both: string | null | undefined, basket: Basket, event: PaymentEvent | undefined)";
  // Each with the form it stands for written out.
  const cases: readonly (readonly [code: string, written: string])[] = [
    ["return have !== undefined && have > 0;", "return have !== undefined ? have > 0 : false;"],
    ["return have === undefined || have > 0;", "return have === undefined ? true : have > 0;"],
    ["return (undefined !== have) && (have > 0);", "return have !== undefined ? have > 0 : false;"],
    ['return memo !== null && memo === "a";', 'return memo !== null ? memo === "a" : false;'],
    ['return memo === null || memo === "a";', 'return memo === null ? true : memo === "a";'],
    ['return both != null && both === "a";', 'return both != null ? both === "a" : false;'],
    ['return both == null || both === "a";', 'return both == null ? true : both === "a";'],
    ["return basket.coupon !== undefined && basket.coupon.percent > 0;", "return basket.coupon !== undefined ? basket.coupon.percent > 0 : false;"],
    ["return have !== undefined && on;", "return have !== undefined ? on : false;"],
    ["return have !== undefined && want !== undefined && have < want;", "return have !== undefined ? want !== undefined ? have < want : false : false;"],
    ["return have === undefined || want === undefined || have < want;", "return have === undefined ? true : want === undefined ? true : have < want;"],
    ["return have !== undefined && (want === undefined || have < want);", "return have !== undefined ? (want === undefined ? true : have < want) : false;"],
    ["return on && have !== undefined && have > 0;", "return on && (have !== undefined ? have > 0 : false);"],
    ["return !(have === undefined || have > 0);", "return !(have === undefined ? true : have > 0);"],
    ["if (have !== undefined && have > 1) { return have > 2; } return on;", "if (have !== undefined) { if (have > 1) { return have > 2; } } return on;"],
    ["if (have !== undefined && have > 1) return on; return have === undefined;", "if (have !== undefined) { if (have > 1) return on; } return have === undefined;"],
    ["if (have !== undefined && want !== undefined) return have < want; return on;", "if (have !== undefined) { if (want !== undefined) return have < want; } return on;"],
    ["if (have !== undefined && want !== undefined && on) return have < want; return on;", "if (have !== undefined) { if (want !== undefined) { if (on) return have < want; } } return on;"],
    ["if (have !== undefined && on) { return have > 2; } else { return on; }", "if (have !== undefined) { if (on) { return have > 2; } else { return on; } } else { return on; }"],
    ["if (have !== undefined && on) { return on; } else { return have === undefined; }", "if (have !== undefined ? on : false) { return on; } else { return have === undefined; }"],
    ['return event !== undefined && event.type === "pay" && event.amountCents > 0;', 'return event !== undefined ? event.type === "pay" ? event.amountCents > 0 : false : false;'],
    ['if (event !== undefined && event.type === "pay" && on) return event.amountCents > 0; return on;', 'if (event !== undefined) { if (event.type === "pay") { if (on) return event.amountCents > 0; } } return on;'],
    ["if (have === undefined || have > 1) { const same = on; } return on;", "if (have === undefined ? true : have > 1) { const same = on; } return on;"],
  ];
  const functions = cases.flatMap(([code, written], i) => [`export function f${i}${signature}: boolean { ${code} }\n`, `export function w${i}${signature}: boolean { ${written} }\n`]).join("");
  const reading = read(OPTIONAL, "optional-connective", functions);
  const bodyOf = async (name: string): Promise<unknown> => plain((await reading).fns.find((f) => f.name === name)?.body);

  test("nothing is refused", async () => expect((await reading).problems).toEqual([]), T);
  test.each(cases.map(([code], i) => [code, i] as const))("`%s` opens the value it tests", async (_, i) => {
    expect(await bodyOf(`f${i}`)).toBeDefined();
    expect(await bodyOf(`f${i}`)).toEqual(await bodyOf(`w${i}`));
  }, T);
  test("the right side is in the present arm, and the absent one has the answer", async () => {
    expect(await bodyOf("f0")).toEqual([ret(when(v("have"), "nat", op("nat.gt", v("nat"), nat(0)), { v: "lit", k: { k: "bool" }, value: false }))]);
    expect(await bodyOf("f14")).toEqual([branch("have", "some", [{ s: "if", cond: op("nat.gt", v("have"), nat(1)), yes: [ret(op("nat.gt", v("have"), nat(2)))], no: [] }]), ret(v("on"))]);
  }, T);
});

describe("an early return on `a || b`, or on `!(a && b)`", () => {
  const PARAMS = "on: boolean, have: Nat | undefined, want: Nat | undefined, memo: string | null, coupon: Coupon | undefined, queue: Queue, ns: Nat[], value?: string | Nat";
  const QUEUES: Fixture = { ...OPTIONAL, imports: OPTIONAL.imports.replace("Receipt }", "Queue, Receipt }"), types: `${OPTIONAL.types}export interface Queue { waiting: Nat[]; running: Nat[]; limit: Nat }\n` };
  const readAll = (name: string, ret: string, codes: readonly string[]) =>
    read(QUEUES, name, `${codes.map((code, i) => `export function f${i}(${PARAMS}): ${ret} { ${code} }\n`).join("")}export function hasRoom(queue: Queue): boolean { return queue.running.length < queue.limit; }\n`);
  /** Each first form reads as the second does. */
  const agree = async (name: string, ret: string, pairs: readonly (readonly [code: string, written: string])[]): Promise<void> => {
    const { fns, problems } = await readAll(name, ret, pairs.flat());
    expect(problems).toEqual([]);
    const bodyOf = (i: number): unknown => plain(fns.find((f) => f.name === `f${i}`)?.body);
    for (const [i, [code]] of pairs.entries()) {
      expect(bodyOf(2 * i)).toBeDefined();
      expect([code, bodyOf(2 * i)]).toEqual([code, bodyOf(2 * i + 1)]);
    }
  };

  test("is an `if` for each part, so what each tests is known after it", async () => {
    const rest = "return { ...queue, waiting: rest, running: [...queue.running, next] };";
    await agree("optional-early-queue", "Queue", [
      [`const [next, ...rest] = queue.waiting; if (next === undefined || !hasRoom(queue)) return queue; ${rest}`, `const [next, ...rest] = queue.waiting; if (next === undefined) return queue; if (!hasRoom(queue)) return queue; ${rest}`],
      [`const [next, ...rest] = queue.waiting; if (!hasRoom(queue) || next === undefined) { return queue; } ${rest}`, `const [next, ...rest] = queue.waiting; if (!hasRoom(queue)) return queue; if (next === undefined) return queue; ${rest}`],
    ]);
    await agree("optional-early-parts", "Nat", [
      ["if (have === undefined || have > 1) return 0; return have;", "if (have === undefined) return 0; if (have > 1) return 0; return have;"],
      ["if (have === undefined || want === undefined || on) return 0; return have + want;", "if (have === undefined) return 0; if (want === undefined) return 0; if (on) return 0; return have + want;"],
      ['if (memo == null || (have == null || memo === "a")) return 0; return have + memo.length;', 'if (memo == null) return 0; if (have == null) return 0; if (memo === "a") return 0; return have + memo.length;'],
      ['if (value === undefined || typeof value === "string") return 0; return value;', 'if (value === undefined) return 0; if (typeof value === "string") return 0; return value;'],
      ["for (const n of ns) { if (have === undefined || n > 1) continue; return have; } return 0;", "for (const n of ns) { if (have === undefined) continue; if (n > 1) continue; return have; } return 0;"],
      ["for (const n of ns) { if (have === undefined || n > 1) break; return have; } return 0;", "for (const n of ns) { if (have === undefined) break; if (n > 1) break; return have; } return 0;"],
    ]);
  }, T);

  test("reads its body once for each part, and a local of the body has one name in all of them", async () => {
    const { fns, problems } = await readAll("optional-early-local", "Nat", ["if (coupon === undefined || on) { const zero = 0; return zero; } return coupon.percent;"]);
    expect(problems).toEqual([]);
    const left = [{ s: "let", name: "zero", k: NAT, value: nat(0) }, ret(v("zero"))];
    expect(plain(fns.find((f) => f.name === "f0")?.body)).toEqual([branch("coupon", "none", left), { s: "if", cond: v("on"), yes: left, no: [] }, ret(field("coupon", "percent"))]);
  }, T);

  test("on `!(a && b)`, knows both after it", async () => {
    await agree("optional-early-not", "Nat", [
      ["if (!(have !== undefined && on)) return 0; return have;", "if (have === undefined) return 0; if (!on) return 0; return have;"],
      ["if (!(on && have !== undefined && have > 1)) return 0; return have;", "if (!on) return 0; if (have === undefined) return 0; if (!(have > 1)) return 0; return have;"],
      ["if (on || !(have !== undefined && !(want === undefined))) return 0; return have + want;", "if (on) return 0; if (have === undefined) return 0; if (want === undefined) return 0; return have + want;"],
    ]);
  }, T);

  test("stays one `if` where its body asks again whether the variable is absent", async () => {
    const { fns, problems } = await readAll("optional-early-asked", "Nat", ["if (have === undefined || on) return have ?? 0; return 1;", "if (have === undefined || on) { return have === undefined ? 0 : have; } return 1;", "if (coupon === undefined || on) { const percent = coupon?.percent; return 0; } return 1;"]);
    expect(problems).toEqual([]);
    for (const i of [0, 1, 2]) expect(plain(fns.find((f) => f.name === `f${i}`)?.body)).toMatchObject([{ s: "if", no: [] }, ret(nat(1))]);
  }, T);

  test("says nothing where its body goes on, or an `else` does", async () => {
    const refusal = ["`have` may be undefined here", "test it in its own if first, e.g. `if (have === undefined) return ...`, and use it after that"];
    const codes = ["let n = 0; if (have === undefined || on) { n = 1; } return have;", "let n = 0; if (have === undefined || on) { if (on) return 0; } return have;", "let n = 0; if (have === undefined || on) return 0; else { n = 1; } return have;"];
    const { problems } = await readAll("optional-early-refused", "Nat", codes);
    expect(problems.map((p) => [p.problem, p.fix])).toEqual(codes.map(() => refusal));
  }, T);
});

describe("an optional value compared with one that is never absent", () => {
  const COMPARED: Fixture = { ...OPTIONAL, imports: OPTIONAL.imports.replace("Receipt }", "Receipt, Role }"), types: `${OPTIONAL.types}export type Role = "owner" | "editor";\n` };
  const PARAMS = "role: Role | undefined, own: Role, have: Nat | undefined, want: Nat, flag: boolean | undefined, on: boolean, gap: Int, memo: string | null, both: string | null | undefined, name: string, ns: Nat[], receipt: Receipt";
  const HELPER = "export function roleOf(name: string): Role | undefined { return undefined; }\n";
  const ROLE = { k: "ref", name: "Role" };
  const bool = (value: boolean) => ({ v: "lit", k: { k: "bool" }, value });
  const present = (of: unknown, inner: string, same: unknown) => when(of, inner, same, bool(false));
  const owner = is(v("role2"), ROLE, "owner");
  /** The text of the tag that `on` is, which goes by `inner` in each case. */
  const written = (on: string, inner: string) => ({ v: "cases", on: v(on), name: inner, type: ROLE, arms: [{ tags: ["editor"], value: text("editor") }], otherwise: text("owner") });
  const cases: readonly (readonly [code: string, value: unknown])[] = [
    ['role === "owner"', present(v("role"), "role2", owner)],
    ['"owner" === role', present(v("role"), "role2", owner)],
    ['role !== "owner"', op("bool.not", present(v("role"), "role2", owner))],
    ['roleOf(name) === "editor"', present(call("roleOf", v("name")), "role2", is(v("role2"), ROLE, "editor"))],
    ["role === own", present(v("role"), "role2", op("string.eq", written("role2", "role3"), written("own", "role4")))],
    ["own === role", present(v("role"), "role2", op("string.eq", written("own", "role3"), written("role2", "role4")))],
    ["have === 1", present(v("have"), "nat", op("nat.eq", v("nat"), nat(1)))],
    ["want === have", present(v("have"), "nat", op("nat.eq", v("want"), v("nat")))],
    ["want !== have", op("bool.not", present(v("have"), "nat", op("nat.eq", v("want"), v("nat"))))],
    ["gap === have", present(v("have"), "nat", op("int.eq", v("gap"), op("int.from_nat", v("nat"))))],
    ['memo === "a"', present(v("memo"), "string", op("string.eq", v("string"), text("a")))],
    ["name === both", present(v("both"), "string", op("string.eq", v("name"), v("string")))],
    ["receipt.note !== name", op("bool.not", present(field("receipt", "note"), "string", op("string.eq", v("string"), v("name"))))],
    ["ns[0] === want", present({ v: "at", list: v("ns"), index: nat(0) }, "nat", op("nat.eq", v("nat"), v("want")))],
    ["flag === true", present(v("flag"), "boolean", v("boolean"))],
    ["true === flag", present(v("flag"), "boolean", v("boolean"))],
    ["flag === false", present(v("flag"), "boolean", op("bool.not", v("boolean")))],
    ["flag !== true", op("bool.not", present(v("flag"), "boolean", v("boolean")))],
    ["on === flag", present(v("flag"), "boolean", op("bool.or", op("bool.and", v("on"), v("boolean")), op("bool.and", op("bool.not", v("on")), op("bool.not", v("boolean")))))],
    ["have === (have ?? 0)", present(v("have"), "nat", op("nat.eq", v("nat"), when(v("have"), "nat2", v("nat2"), nat(0))))],
  ];

  test("is false where it is absent, and else compares the value", async () => {
    const { fns, problems } = await read(COMPARED, "optional-compared", `${HELPER}${cases.map(([code], i) => `export function f${i}(${PARAMS}): boolean { return ${code}; }\n`).join("")}`);
    expect(problems).toEqual([]);
    for (const [i, [code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, [ret(value)]]);
  }, T);

  test("reads the same as an `if`, in a law, and as the condition of `implies`", async () => {
    const { fns, laws, problems } = await read(
      COMPARED,
      "optional-compared-law",
      `${HELPER}export function can(name: string): boolean { if (roleOf(name) === "owner") return true; return false; }\n`,
      'import { eq, implies, law } from "@bend-bridge/ts";\nimport { can, roleOf } from "./optional.ts";\nexport const owners = law((name: string) => implies(roleOf(name) === "owner", () => eq(can(name), true)));\nexport const same = law((name: string) => eq(can(name), roleOf(name) === "owner"));\n',
    );
    expect(problems).toEqual([]);
    const test = present(call("roleOf", v("name")), "role", is(v("role"), ROLE, "owner"));
    expect(plain(fns.find((f) => f.name === "can")?.body)).toEqual([{ s: "if", cond: test, yes: [ret(bool(true))], no: [] }, ret(bool(false))]);
    expect(plain(laws.find((l) => l.name === "owners"))).toMatchObject({ given: [test] });
    expect(plain(laws.find((l) => l.name === "same"))).toMatchObject({ rhs: test });
  }, T);

  test("two that may both be absent, an order, and a record or a list are refused", async () => {
    const EACH = "test each for undefined first";
    const absent = (name: string) => [`\`${name}\` may be undefined here`, `test it in its own if first, e.g. \`if (${name} === undefined) return ...\`, and use it after that`] as const;
    const refusals: readonly (readonly [code: string, problem: string, fix: string])[] = [
      ["have === other", "`have === other` compares two values that may both be absent", EACH],
      ["role !== second", "`role !== second` compares two values that may both be absent", EACH],
      ["flag === other_flag", "`flag === other_flag` compares two values that may both be absent", EACH],
      ["have < 1", ...absent("have")],
      ["1 < have", ...absent("have")],
      ["coupon === plainCoupon", ...absent("coupon")],
      ["plainCoupon === coupon", ...absent("coupon")],
      ["list === ns", ...absent("list")],
    ];
    const params = "flag: boolean | undefined, other_flag: boolean | undefined, role: Role | undefined, second: Role | undefined, have: Nat | undefined, other: Nat | undefined, coupon: Coupon | undefined, plainCoupon: Coupon, list: Nat[] | undefined, ns: Nat[]";
    const refused = await read(COMPARED, "optional-compared-refused", refusals.map(([code], i) => `export function f${i}(${params}): boolean { return ${code}; }\n`).join(""));
    expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(refusals.map(([, problem, fix]) => [problem, fix]));
  }, T);
});

describe("`?.`", () => {
  const signature = "(coupon: Coupon | undefined, basket: Basket | undefined, held: Coupon | null, codes: Nat[] | undefined, total: Nat, sought: Int)";
  const percent = when(v("coupon"), "coupon2", some(field("coupon2", "percent"), NAT), none(NAT));
  const count = (list: unknown) => ({ v: "over", how: "count", list, k: NAT });
  const over = (how: string, list: unknown, item: string, test: unknown) => ({ v: "over", how, list, item, k: NAT, body: test });
  const inner = v("nat[]");
  const BOOL = { k: "bool" };
  const NATS = { k: "array", item: NAT };
  // Each with the conditional it stands for, where the app can write that one.
  const cases: readonly (readonly [ret: string, code: string, value: unknown, written?: string])[] = [
    ["Nat | undefined", "coupon?.percent", percent, "coupon === undefined ? undefined : coupon.percent"],
    ["Nat | undefined", "held?.percent", when(v("held"), "coupon2", some(field("coupon2", "percent"), NAT), none(NAT)), "held === null ? undefined : held.percent"],
    ["string | undefined", "coupon?.label", when(v("coupon"), "coupon2", field("coupon2", "label"), none(STRING)), "coupon === undefined ? undefined : coupon.label"],
    ["string | null | undefined", "basket?.memo", when(v("basket"), "basket2", field("basket2", "memo"), none(STRING, "nullish"))],
    ["Nat | undefined", "basket?.receipt.totalCents", when(v("basket"), "basket2", some(path(field("basket2", "receipt"), "totalCents"), NAT), none(NAT)), "basket === undefined ? undefined : basket.receipt.totalCents"],
    ["Nat | undefined", "basket?.coupon?.percent", when(v("basket"), "basket2", when(field("basket2", "coupon"), "coupon2", some(field("coupon2", "percent"), NAT), none(NAT)), none(NAT)),
      "basket === undefined ? undefined : basket.coupon === undefined ? undefined : basket.coupon.percent"],
    ["Nat", "coupon?.percent ?? 0", when(percent, "nat", v("nat"), nat(0)), "(coupon === undefined ? undefined : coupon.percent) ?? 0"],
    ["boolean", "coupon?.label === undefined", is(when(v("coupon"), "coupon2", field("coupon2", "label"), none(STRING)), maybe(STRING), "none"), "(coupon === undefined ? undefined : coupon.label) === undefined"],
    ["Nat | undefined", "found(total)?.percent", when(call("found", v("total")), "coupon2", some(field("coupon2", "percent"), NAT), none(NAT))],
    ["Nat | undefined", "codes?.length", when(v("codes"), "nat[]", some(count(inner), NAT), none(NAT)), "codes === undefined ? undefined : codes.length"],
    ["Nat | undefined", "basket?.codes?.length", when(v("basket"), "basket2", when(field("basket2", "codes"), "nat[]", some(count(inner), NAT), none(NAT)), none(NAT))],
    ["boolean | undefined", "codes?.includes(total)", when(v("codes"), "nat[]", some(over("some", inner, "nat", op("nat.eq", v("nat"), v("total"))), BOOL), none(BOOL)), "codes === undefined ? undefined : codes.includes(total)"],
    ["boolean | undefined", "codes?.some((n) => n > codes.length)", when(v("codes"), "nat[]", some(over("some", inner, "n", op("nat.gt", v("n"), count(inner))), BOOL), none(BOOL)), "codes === undefined ? undefined : codes.some((n) => n > codes.length)"],
    ["Nat[] | undefined", "codes?.map((n) => n)", when(v("codes"), "nat[]", some({ ...over("map", inner, "n", v("n")), to: NAT }, NATS), none(NATS)), "codes === undefined ? undefined : codes.map((n) => n)"],
    ["Nat | undefined", "codes?.filter((n) => n > 1).length", when(v("codes"), "nat[]", some(count(over("filter", inner, "n", op("nat.gt", v("n"), nat(1)))), NAT), none(NAT)), "codes === undefined ? undefined : codes.filter((n) => n > 1).length"],
    ["Int | undefined", "coupon?.percent", when(v("coupon"), "coupon2", some(op("int.from_nat", field("coupon2", "percent")), { k: "num", bend: "Int" }), none({ k: "num", bend: "Int" }))],
  ];
  const functions = cases.flatMap(([ret, code, , written], i) => [`export function f${i}${signature}: ${ret} { return ${code}; }\n`, ...(written ? [`export function w${i}${signature}: ${ret} { return ${written}; }\n`] : [])]).join("");
  const local = `export function local${signature}: Nat { const percent = coupon?.percent; if (percent === undefined) return 0; return percent; }\n`;
  const reading = read(OPTIONAL, "optional-chain", `${functions}${local}export function found(total: Nat): Coupon | undefined { return undefined; }\n`);
  const bodyOf = async (name: string): Promise<unknown> => plain((await reading).fns.find((f) => f.name === name)?.body);

  test("nothing is refused", async () => expect((await reading).problems).toEqual([]), T);
  test.each(cases.map(([, code, value, written], i) => [code, i, value, written] as const))("`%s` reads the rest where the value before it is present", async (_, i, value, written) => {
    expect(await bodyOf(`f${i}`)).toEqual([ret(value)]);
    if (written) expect(await bodyOf(`f${i}`)).toEqual(await bodyOf(`w${i}`));
  }, T);
  test("a const holds it, with its optional type", async () => {
    expect(await bodyOf("local")).toEqual([{ s: "let", name: "percent", k: maybe(NAT), value: percent }, branch("percent", "none", [ret(nat(0))]), ret(v("percent"))]);
  }, T);
});

describe("a `!` on what a test says is there", () => {
  const PARAMS = "xs: Nat[], ys: Nat[], basket: Filled, gaps: (Nat | undefined)[], m: Nat | undefined, on: boolean";
  const readAll = (name: string, codes: readonly string[]) => read(OPTIONAL, name, codes.map((code, i) => `export function f${i}(${PARAMS}): Nat { ${code} }\n`).join(""));
  /** Reads each form, with nothing refused, as the body beside it. */
  const agree = async (name: string, forms: readonly (readonly [code: string, body: unknown])[]): Promise<void> => {
    const { fns: made, problems: refused } = await readAll(name, forms.map(([code]) => code));
    expect(refused).toEqual([]);
    for (const [i, [code, expected]] of forms.entries()) expect([code, plain(made.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, expected]);
  };
  const count = (list: unknown) => ({ v: "over", how: "count", list, k: NAT });
  const itemAt = (list: unknown, index: unknown) => ({ v: "at", list, index });
  const first = (list: unknown) => itemAt(list, nat(0));
  const last = (list: unknown) => ({ v: "pick", cond: op("nat.ge", count(list), nat(1)), yes: itemAt(list, op("nat.sub", count(list), nat(1))), no: none(NAT) });
  const XS = v("xs");
  const held = (list: unknown = XS) => ({ s: "let", name: "nat", k: maybe(NAT), value: first(list) });
  /** The last item, read where the variable `nat` has the first. */
  const lastBeside = (name: string) => when(last(XS), name, v(name), v("nat"));

  test("a test of the length in a value is whether the first item is present", async () => {
    const chosen = [ret(when(first(XS), "nat", v("nat"), nat(0)))];
    const compared = (absent: boolean) => [ret(when(first(XS), "nat", op("nat.gt", v("nat"), nat(2)), { v: "lit", k: { k: "bool" }, value: absent }))];
    await agree("optional-filled", [
      ["return xs.length > 0 ? xs[0]! : 0;", chosen],
      ["return xs.length >= 1 ? xs.at(0)! : 0;", chosen],
      ["return xs.length !== 0 ? xs[0]! : 0;", chosen],
      ["return 0 < xs.length ? xs[0]! : 0;", chosen],
      ["return xs.length === 0 ? 0 : xs[0]!;", chosen],
      ["return xs.length < 1 ? 0 : xs[0]!;", chosen],
      ["return xs.length > 0 ? xs[xs.length - 1]! : 0;", [ret(when(first(XS), "nat", lastBeside("nat2"), nat(0)))]],
      ["return xs.length > 0 ? xs.at(-1)! : 0;", [ret(when(first(XS), "nat", lastBeside("nat2"), nat(0)))]],
    ]);
    const { fns: made, problems: refused } = await read(OPTIONAL, "optional-filled-joined", "export function and(xs: Nat[]): boolean { return xs.length > 0 && xs[0]! > 2; }\nexport function or(xs: Nat[]): boolean { return xs.length === 0 || xs[0]! > 2; }\n");
    expect(refused).toEqual([]);
    expect(["and", "or"].map((name) => plain(made.find((f) => f.name === name)?.body))).toEqual([compared(false), compared(true)]);
  }, T);

  test("the test of an `if` is a branch on a variable that holds the first item", async () => {
    const early = [held(), branch("nat", "none", [ret(nat(0))]), ret(v("nat"))];
    await agree("optional-filled-if", [
      ["if (xs.length > 0) return xs[0]!; return 0;", [held(), branch("nat", "some", [ret(v("nat"))]), ret(nat(0))]],
      ["if (xs.length === 0) return 0; return xs[0]!;", early],
      ["if (xs.length < 1) return 0; return xs.at(0)!;", early],
      ["if (xs.length === 0) return 0; return xs[0]! + xs[xs.length - 1]!;", [held(), branch("nat", "none", [ret(nat(0))]), ret(op("nat.add", v("nat"), lastBeside("nat2")))]],
      ["if (xs.length > 0 && xs[0]! > 2) return xs[0]!; return 0;", [held(), branch("nat", "some", [{ s: "if", cond: op("nat.gt", v("nat"), nat(2)), yes: [ret(v("nat"))], no: [] }]), ret(nat(0))]],
      ["if (on || xs.length === 0) return 0; return xs[0]!;", [{ s: "if", cond: v("on"), yes: [ret(nat(0))], no: [] }, ...early]],
      ["if (basket.all.length === 0) return 0; return basket.all[0]!;", [held(field("basket", "all")), ...early.slice(1)]],
    ]);
  }, T);

  test("on a value that is known to be present, it is the value", async () => {
    await agree("optional-present", [
      ["if (m === undefined) return 0; return m!;", [branch("m", "none", [ret(nat(0))]), ret(v("m"))]],
      ["return m !== undefined ? m! : 0;", [ret(when(v("m"), "nat", v("nat"), nat(0)))]],
    ]);
  }, T);

  test("with no `!` after it, a test of the length counts, and an item is read as one that may be absent", async () => {
    await agree("optional-counted", [
      ["return xs.length > 0 ? (xs[0] ?? 7) : 0;", [ret({ v: "pick", cond: op("nat.gt", count(XS), nat(0)), yes: when(first(XS), "nat", v("nat"), nat(7)), no: nat(0) })]],
    ]);
  }, T);

  test("is refused where nothing says so, or where the array was set again after the test", async () => {
    const UNKNOWN = ["a non-null assertion (`!`) isn't translated yet", "test xs.length > 0 (or the value against undefined) first"];
    const codes = [
      "return xs[0]!;",
      "return m!;",
      "return xs.length > 0 ? ys[0]! : 0;",
      "return xs.length > 0 ? xs[1]! : 0;",
      "return xs.length > 0 ? 0 : xs[0]!;",
      "if (xs.length > 0) { return 1; } return xs[0]!;",
      "let zs = xs; if (zs.length === 0) return 0; zs = ys; return zs[0]!;",
      "const zs = [...xs]; if (zs.length === 0) return 0; zs.reverse(); return zs[0]!;",
      "const zs = [...xs]; if (zs.length === 0) return 0; for (const y of ys) { zs.unshift(y); } return zs[0]!;",
      "let zs = xs; if (zs.length === 0) return 0; for (const y of ys) { if (y > zs[0]!) return 1; zs = ys; } return 0;",
    ];
    expect((await readAll("optional-asserted-refused", codes)).problems.map((p) => [p.problem, p.fix])).toEqual(codes.map(() => UNKNOWN));
    const { problems: gapped } = await readAll("optional-asserted-gaps", ["return gaps.length > 0 ? gaps[0]! : 0;"]);
    expect(gapped.map((p) => p.problem)).toEqual(["`gaps[0]` reads an item that may itself be absent, so an absent item and a position past the end look the same"]);
  }, T);
});

describe("a default in a pattern", () => {
  const PARAMS = "on: boolean, r: Receipt, rs: Receipt[], basket: Basket, loose: Loose, ns: Nat[], pair: [Nat, string | undefined]";
  const functions = (bodies: readonly string[]): string => bodies.map((code, i) => `export function f${i}(${PARAMS}): boolean { ${code} }\n`).join("");

  test("is read as `??` on the field or the item is, whatever holds the pattern", async () => {
    const pairs: readonly (readonly [pattern: string, written: string])[] = [
      ['const { note = "none" } = r; return note === "a";', 'const note = r.note ?? "none"; return note === "a";'],
      ['let { note: all = "none", totalCents } = r; all += "!"; return all === "a" && totalCents > 1;', 'let all = r.note ?? "none"; let totalCents = r.totalCents; all += "!"; return all === "a" && totalCents > 1;'],
      ['const { receipt: { totalCents, note = "x" } } = basket; return note === "a" && totalCents > 1;', 'const totalCents = basket.receipt.totalCents; const note = basket.receipt.note ?? "x"; return note === "a" && totalCents > 1;'],
      ["const { receipt: { totalCents }, codes = [totalCents] } = basket; return codes.length > 1;", "const totalCents = basket.receipt.totalCents; const codes = basket.codes ?? [totalCents]; return codes.length > 1;"],
      ["const { coupon: { percent } = { percent: 5 } } = basket; return percent > 1;", "const percent = (basket.coupon ?? { percent: 5 }).percent; return percent > 1;"],
      ["const { note = undefined } = r; return note === undefined;", "const note = r.note ?? undefined; return note === undefined;"],
      ["const [first = 0, second = first] = ns; return first > second;", "const first = ns[0] ?? 0; const second = ns[1] ?? first; return first > second;"],
      ['const [n, label = "x"] = pair; return label === "a" && n > 1;', 'const n = pair[0]; const label = pair[1] ?? "x"; return label === "a" && n > 1;'],
      ['for (const { note = "x" } of rs) if (note === "a") return true; return on;', 'for (const receipt of rs) { const note = receipt.note ?? "x"; if (note === "a") return true; } return on;'],
    ];
    const bodiesOf = async (name: string, side: 0 | 1) => {
      const { fns, problems } = await read(OPTIONAL, name, functions(pairs.map((pair) => pair[side])));
      expect(problems).toEqual([]);
      return pairs.map((_, i) => plain(fns.find((f) => f.name === `f${i}`)?.body));
    };
    const [patterns, written] = await Promise.all([bodiesOf("optional-defaults", 0), bodiesOf("optional-defaults-written", 1)]);
    expect(patterns).toEqual(written);
    expect(patterns[0]).toEqual([{ s: "let", name: "note", k: STRING, value: when(field("r", "note"), "string", v("string"), text("none")) }, ret(op("string.eq", v("note"), text("a")))]);
  }, T);

  test("gives a pattern inside it what to take apart, where the item or the field may be absent", async () => {
    const pairs: readonly (readonly [pattern: string, written: string])[] = [
      ["const [{ totalCents } = r] = rs; return totalCents > 1;", "const totalCents = (rs[0] ?? r).totalCents; return totalCents > 1;"],
      ["const [{ note = 'x' } = r, second] = rs; return note === 'a' && second !== undefined;", "const note = (rs[0] ?? r).note ?? 'x'; const second = rs[1]; return note === 'a' && second !== undefined;"],
      ["const { codes: [first] = ns } = basket; return first === 1;", "const first = (basket.codes ?? ns)[0]; return first === 1;"],
      ["const { codes: [first = 0] = [] } = basket; return first > 1;", "const first = (basket.codes ?? [])[0] ?? 0; return first > 1;"],
    ];
    const bodiesOf = async (name: string, side: 0 | 1) => {
      const { fns, problems } = await read(OPTIONAL, name, functions(pairs.map((pair) => pair[side])));
      expect(problems).toEqual([]);
      return pairs.map((_, i) => plain(fns.find((f) => f.name === `f${i}`)?.body));
    };
    expect(await bodiesOf("optional-nested-defaults", 0)).toEqual(await bodiesOf("optional-nested-defaults-written", 1));
  }, T);

  test("is needed by a pattern that takes apart what may be absent", async () => {
    const mayBeAbsent = (pattern: string, k: string) => [`\`${pattern}\` takes apart a ${k}, which may be absent`, "name the value, test whether it is absent, and then read its parts"] as const;
    const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
      ["const [{ totalCents }] = rs; return on;", ...mayBeAbsent("{ totalCents }", "Receipt | undefined")],
      ["const { codes: [first] } = basket; return on;", ...mayBeAbsent("[first]", "Nat[] | undefined")],
      ["const { coupon: { percent } } = basket; return on;", ...mayBeAbsent("{ percent }", "Coupon | undefined")],
    ];
    const { problems } = await read(OPTIONAL, "optional-nested-refused", functions(cases.map(([code]) => code)));
    expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  }, T);

  test("is read the same in a parameter", async () => {
    const { fns, problems } = await read(OPTIONAL, "optional-default-parameter", 'export function pattern({ note = "x" }: Receipt): string { return note; }\nexport function written(receipt: Receipt): string { const note = receipt.note ?? "x"; return note; }\n');
    expect(problems).toEqual([]);
    const [pattern, written] = ["pattern", "written"].map((name) => fns.find((f) => f.name === name));
    expect(plain([pattern?.params, pattern?.body])).toEqual(plain([written?.params, written?.body]));
  }, T);

  test("never runs where the type has no undefined, so the field is read as it is", async () => {
    const { fns, problems } = await read(OPTIONAL, "optional-default-unused", functions(["const { totalCents = 5 } = r; return totalCents > 1;"]));
    expect(problems).toEqual([]);
    expect(plain(fns.find((f) => f.name === "f0")?.body[0])).toEqual({ s: "let", name: "totalCents", k: NAT, value: field("r", "totalCents") });
  }, T);

  test("is refused where the value can be null, and where the default itself is", async () => {
    const LEAVES_NULL = ["a default in a pattern leaves null as it is", "write const x = v.field ?? d"] as const;
    const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
      ['const { memo = "x" } = r; return on;', ...LEAVES_NULL],
      ['const { either = "x" } = loose; return on;', ...LEAVES_NULL],
      ['const { receipt: { memo = "x" } } = basket; return on;', ...LEAVES_NULL],
      ['const { note = "a".toUpperCase() } = r; return on;', "toUpperCase follows Unicode and locale rules Bend has no copy of", "compute it outside the proven function and pass the result in"],
      ["const { note = 1 } = r; return on;", "one side of this `=` is a string, and the other is a Nat", "give both sides the same type"],
    ];
    const { problems } = await read(OPTIONAL, "optional-defaults-refused", functions(cases.map(([code]) => code)));
    expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  }, T);
});

test("every use Bend can't keep is refused, with its fix", async () => {
  const FIRST = "test xs.length > 0 (or the value against undefined) first";
  const NAMED = "call a named function declared at the top level of one of your files";
  const IN_CONST = "hold it in a const, test that in its own if first, e.g. `if (x === undefined) return ...`, and use the const after it";
  const asCondition = (name: string, absent: string) => `\`${name}\` may be ${absent}, and it is used as a condition, where JavaScript also takes 0, "" and false as absent`;
  const ownIf = (name: string) => `test it in its own if first, e.g. \`if (${name} === undefined) return ...\`, and use it after that`;
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["if (x) return true; return on;", asCondition("x", "undefined"), "compare with undefined: `x !== undefined`"],
    ["return !memo;", asCondition("memo", "null"), "compare with null: `memo !== null`"],
    ["const z = x || y; return on;", asCondition("x", "undefined"), "write `??`"],
    ["const p = y?.percent; return on;", "`y` is a Nat, which is never absent", "write `.` in place of `?.`"],
    ["const p = f?.(); return on;", "an optional call (`f?.()`) isn't translated yet", NAMED],
    ["const p = c?.percent?.(); return on;", "an optional call (`f?.()`) isn't translated yet", NAMED],
    ["const p = maybes?.[0]; return on;", "optional indexing (`x?.[i]`) isn't translated yet", "test the array for undefined first, then loop over it with for...of"],
    ["const p = c?.round(); return on;", "`c?.round` isn't a function bend-ts translates", `${NAMED}, or compute the value outside the proven function and pass it in`],
    ["const p = (r2?.memo).length; return on;", "`r2?.memo` may be null or undefined here", "hold it in a const, test that in its own if first, e.g. `if (x == null) return ...`, and use the const after it"],
    ["const p = c?.percent + 1; return on;", "`c?.percent` may be undefined here", IN_CONST],
    ["const p = c?.label.length; return on;", "`c?.label` may be undefined here", IN_CONST],
    ['const p = event?.type === "cancel"; return on;', "`event?.type` is a union's tag, and it is read here as a value", "test what it is read from for undefined first, then compare the tag against a literal"],
    ["const p = maybes?.reduce((a, b) => a); return on;", "reduce without a start value throws on an empty array", "pass the start value as the second argument"],
    ["const p = y === undefined ? 0 : y; return on;", "`y` is a Nat, which is never undefined", "remove the test"],
    ["const p = both === undefined ? on : on; return on;", "`both` can be null or undefined, and this tests only for undefined", "write `both == null`"],
    ["const p = x === undefined ? x + 1 : 0; return on;", "`x` may be undefined here", ownIf("x")],
    ["const p = r.note === undefined ? memo.length : 0; return on;", "`memo` may be null here", "test it in its own if first, e.g. `if (memo === null) return ...`, and use it after that"],
    ["const p = c!.percent; return on;", "a non-null assertion (`!`) isn't translated yet", FIRST],
    ["return x > 1 && x !== undefined;", "`x` may be undefined here", ownIf("x")],
    ["return x > 1 || x === undefined;", "`x` may be undefined here", ownIf("x")],
    ["return x === undefined && x > 1;", "`x` may be undefined here", ownIf("x")],
    ["return x !== undefined || x > 1;", "`x` may be undefined here", ownIf("x")],
    ["if (x > 1 && x !== undefined) return true; return on;", "`x` may be undefined here", ownIf("x")],
    ["if (x !== undefined && on) { return x > 1; } else { return x === undefined; }", "`x` may be undefined here", ownIf("x")],
    ["if (r.note !== undefined && on) { const note: string = r.note; } return on;", "`r.note` may be undefined here", IN_CONST],
    ["let left = x; if (left === undefined) return on; for (const n of ns) { if (left > n) return true; left = x; } return on;", "`left` may be undefined here", ownIf("left")],
    ["if (r.note !== undefined) { const note: string = r.note; } return on;", "`r.note` may be undefined here", IN_CONST],
    ["return both === undefined;", "`both` can be null or undefined, and this tests only for undefined", "write `both == null`"],
    ["return y === undefined;", "`y` is a Nat, which is never undefined", "remove the test"],
    ["const z = y ?? 1; return on;", "`y` is a Nat, which is never absent", "remove the `??` and what follows it"],
    ["const z = undefined; return on;", "`undefined` is written where nothing says what type it is absent from", "give it a type, e.g. a typed local: `const note: string | undefined = undefined`"],
  ];
  const params = "on: boolean, x: Nat | undefined, y: Nat, c: Coupon | undefined, r: Receipt, memo: string | null, both: string | null | undefined, ns: Nat[], maybes: Nat[] | undefined, r2: Receipt | undefined, event: PaymentEvent | undefined";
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
