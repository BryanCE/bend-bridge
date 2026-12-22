// How property chains, `?:` and tag tests read into the host IR as values, in functions and in laws,
// and which of them are refused.
import { describe, expect, test } from "bun:test";
import type { Stmt } from "@bend-bridge/core";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 60_000 };

const VALUES: Fixture = {
  file: "values",
  imports: 'import type { Nat, U32 } from "@bend-bridge/ts";\nimport type { Action, Cart, Grant, PaymentState, Shipment, Size, Total } from "./types.ts";\n',
  types: `
export type Size = "large" | "small";
export type Action = "read" | "write" | "delete";
export interface Buyer { name: string; size: Size }
export interface Cart { customer: Buyer; state: Shipment }
export interface Total { totalCents: Nat }
export type Shipment = { status: "packed" } | { status: "shipped"; days: Nat } | { status: "cancelled" };
export type Grant = { kind: "permanent" } | { kind: "temporary"; expiresAt: Nat } | { kind: "trial"; expiresAt: Nat };
`,
};

const NAT = { k: "num", bend: "Nat" };
const BOOL = { k: "bool" };
const ref = (name: string) => ({ k: "ref", name });
const v = (name: string) => ({ v: "var", name });
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const nat = (value: number) => ({ v: "lit", k: NAT, value });
const bool = (value: boolean) => ({ v: "lit", k: BOOL, value });
const field = (of: unknown, name: string) => ({ v: "field", of, field: name });
const size = (tag: string) => ({ v: "make", type: ref("Size"), tag, fields: {} });
const pick = (cond: unknown, yes: unknown, no: unknown) => ({ v: "pick", cond, yes, no });
const is = (of: unknown, type: string, ...tags: string[]) => ({ v: "is", of, type: ref(type), tags });
const call = (name: string, ...args: unknown[]) => ({ v: "call", fn: `src/values.ts#${name}`, args });
const ret = (value: unknown) => ({ s: "return", value });

const FUNCTIONS = `
export function buyer(cart: Cart): string { return cart.customer.name; }
export function next(total: Total, more: Nat): Total { return more > 1 ? total : { totalCents: more }; }
export function after(total: Total, more: Nat): Nat { return next(total, more).totalCents; }
export function tier(total: Nat, limit: Nat): Size { const big = total > limit; return big ? "large" : "small"; }
export function charge(express: boolean, total: Nat): boolean { const fee = express ? 500 : 0; return total > fee; }
export function literal_first(on: boolean, a: U32): U32 { const x = on ? 1 : a; return x; }
export function allowed(action: Action): boolean { return action !== "delete"; }
export function closed(state: Shipment): boolean { return state.status === "shipped" || state.status === "cancelled"; }
export function large(total: Nat, limit: Nat): boolean { if (tier(total, limit) === "large") return true; return false; }
export function reversed(action: Action, cart: Cart): boolean { return "read" === action || "small" === cart.customer.size || "packed" === cart.state.status; }
export function branched(state: Shipment): boolean { if (state.status === "shipped" || state.status === "cancelled") return true; return false; }
export function mixed(state: Shipment, on: boolean): boolean { if (state.status === "shipped" && on) return true; return false; }
export function shared(grant: Grant, now: Nat): boolean {
  if (grant.kind === "permanent") return true;
  if (grant.kind === "trial" && now > 9) return false;
  return grant.expiresAt > now;
}
export function branch_after(grant: Grant, now: Nat): Nat {
  if (grant.kind === "temporary" && now > 9) return 0;
  else if (grant.kind === "permanent") return 1;
  return grant.expiresAt;
}
`;

const { fns, laws, problems } = await read(
  VALUES,
  "values-read",
  FUNCTIONS,
  `import { eq, implies, law, type Nat } from "@bend-bridge/ts";
import type { Shipment, Total } from "./types.ts";
import { allowed, closed, next, tier } from "./values.ts";
export const chain = law((t: Total, a: Nat) => eq(next(t, a).totalCents, a));
export const picks = law((a: Nat, b: Nat) => eq(tier(a, b), a > b ? "large" : "small"));
export const picks_first = law((a: Nat, b: Nat) => eq(a > b ? "large" : "small", tier(a, b)));
export const picks_sum = law((a: Nat, b: Nat, on: boolean) => eq(on ? a + b : 0, b));
export const tests = law((s: Shipment) => implies(s.status !== "packed", () => eq(closed(s), s.status === "shipped")));
`,
);

describe("what is read", () => {
  const body = (name: string): unknown => plain(fns.find((f) => f.name === name)?.body);
  const lawOf = (name: string) => {
    const found = laws.find((l) => l.name === name);
    return plain(found && { given: found.given, lhs: found.lhs, rhs: found.rhs, k: found.k });
  };

  test("nothing is refused", () => {
    expect(problems).toEqual([]);
  });

  test("a property chain is a field of a field, and a field of a call", () => {
    expect(body("buyer")).toEqual([ret(field(field(v("cart"), "customer"), "name"))]);
    expect(body("after")).toEqual([ret(field(call("next", v("total"), v("more")), "totalCents"))]);
  });

  test("`?:` is a pick, whose literals take the type of its place or of the other side", () => {
    expect(body("tier")).toEqual([{ s: "let", name: "big", k: BOOL, value: op("nat.gt", v("total"), v("limit")) }, ret(pick(v("big"), size("large"), size("small")))]);
    expect(body("charge")).toEqual([{ s: "let", name: "fee", k: NAT, value: pick(v("express"), nat(500), nat(0)) }, ret(op("nat.gt", v("total"), v("fee")))]);
    const U32 = { k: "num", bend: "U32" };
    expect(body("literal_first")).toEqual([{ s: "let", name: "x", k: U32, value: pick(v("on"), { v: "lit", k: U32, value: 1 }, v("a")) }, ret(v("x"))]);
  });

  test("a tag test is an `is`, negated for !==, with the tag on either side", () => {
    expect(body("allowed")).toEqual([ret(op("bool.not", is(v("action"), "Action", "delete")))]);
    expect(body("closed")).toEqual([ret(op("bool.or", is(v("state"), "Shipment", "shipped"), is(v("state"), "Shipment", "cancelled")))]);
    expect(body("large")).toEqual([{ s: "if", cond: is(call("tier", v("total"), v("limit")), "Size", "large"), yes: [ret(bool(true))], no: [] }, ret(bool(false))]);
    const cart = (name: string) => field(v("cart"), name);
    expect(body("reversed")).toEqual([
      ret(op("bool.or", op("bool.or", is(v("action"), "Action", "read"), is(field(cart("customer"), "size"), "Size", "small")), is(cart("state"), "Shipment", "packed"))),
    ]);
  });

  test("an `if` of only one variable's tag tests is a branch, and any other is an `if`", () => {
    const yes = [ret(bool(true))];
    expect(body("branched")).toEqual([{ s: "branch", on: "state", arms: [{ tags: ["shipped", "cancelled"], body: yes }], otherwise: [] }, ret(bool(false))]);
    expect(body("mixed")).toEqual([{ s: "if", cond: op("bool.and", is(v("state"), "Shipment", "shipped"), v("on")), yes, no: [] }, ret(bool(false))]);
  });

  test("a field that branches make readable is read beside a tag test on the same variable", () => {
    const last = (name: string) => plain(fns.find((f) => f.name === name)?.body.at(-1) satisfies Stmt | undefined);
    expect(last("shared")).toEqual(ret(op("nat.gt", field(v("grant"), "expiresAt"), v("now"))));
    expect(last("branch_after")).toEqual(ret(field(v("grant"), "expiresAt")));
  });

  test("a law takes each of them", () => {
    const [a, b] = [v("a"), v("b")];
    const picked = pick(op("nat.gt", a, b), size("large"), size("small"));
    expect(lawOf("chain")).toEqual({ given: [], lhs: field(call("next", v("t"), a), "totalCents"), rhs: a, k: NAT });
    expect(lawOf("picks")).toEqual({ given: [], lhs: call("tier", a, b), rhs: picked, k: ref("Size") });
    expect(lawOf("picks_first")).toEqual({ given: [], lhs: picked, rhs: call("tier", a, b), k: ref("Size") });
    expect(lawOf("picks_sum")).toEqual({ given: [], lhs: pick(v("on"), op("nat.add", a, b), nat(0)), rhs: b, k: NAT });
    expect(lawOf("tests")).toEqual({ given: [op("bool.not", is(v("s"), "Shipment", "packed"))], lhs: call("closed", v("s")), rhs: is(v("s"), "Shipment", "shipped"), k: BOOL });
  });
});

test("an enum's member reads as the string literal it is", async () => {
  const functions = (free: string, pro: string): string => `
const START = ${free};
const TOP: Level = ${pro};
export function is_pro(user: User): boolean { return user.level === ${pro}; }
export function not_pro(user: User): boolean { return ${pro} !== user.level; }
export function branched(level: Level): Nat { if (level === ${free} || level === ${pro}) return 1; return 0; }
export function switched(level: Level): Nat { switch (level) { case ${free}: return 0; case ${pro}: return 1; } }
export function chosen(on: boolean): Level { return on ? ${pro} : ${free}; }
export function start(): Level { return START; }
export function top(level: Level): boolean { return level === TOP; }
export function upgraded(user: User): User { return { ...user, level: ${pro} }; }
export function all(): Level[] { return [${free}, ${pro}]; }
export function some(levels: Level[]): boolean { return levels.includes(${pro}); }
export function past(user: User): Level { return user.was ?? ${free}; }
export function passed(on: boolean): Nat { return switched(${pro}); }
export function texted(name: string): string { const label: string = ${pro}; return name + label; }
export function seats(plan: Plan): Nat { if (plan.kind === ${free}) return 1; return plan.seats; }
export function planned(on: boolean): Plan { return on ? { kind: ${free} } : { kind: ${pro}, seats: 2 }; }
`;
  const laws = (free: string, pro: string): string => `import { eq, implies, law } from "@bend-bridge/ts";
import { Level, type User } from "./types.ts";
import { chosen, upgraded } from "./values.ts";
export const picks = law((on: boolean) => eq(chosen(on), on ? ${pro} : ${free}));
export const upgrades = law((u: User) => implies(u.level !== ${pro}, () => eq(${pro}, upgraded(u).level)));
`;
  const readWith = (name: string, level: string, free: string, pro: string) =>
    read(
      {
        file: "values",
        imports: 'import type { Nat } from "@bend-bridge/ts";\nimport { Level, type Plan, type User } from "./types.ts";\n',
        types: `\nexport ${level}\nexport interface User { level: Level; was?: Level }\nexport type Plan = { kind: ${level.startsWith("enum") ? "Level.Free" : free} } | { kind: ${level.startsWith("enum") ? "Level.Pro" : pro}; seats: Nat };\n`,
      },
      name,
      functions(free, pro),
      laws(free, pro),
    );
  const members = await readWith("values-enum", 'enum Level { Free = "free", Pro = "pro" }', "Level.Free", "Level.Pro");
  const literals = await readWith("values-enum-literals", 'type Level = "free" | "pro";', '"free"', '"pro"');
  expect([members.problems, literals.problems]).toEqual([[], []]);
  expect(members.fns.length).toBe(16);
  expect(plain(members.fns)).toEqual(plain(literals.fns));
  const claims = ({ laws }: typeof members): unknown => plain(laws.map(({ name, params, given, lhs, rhs, k }) => ({ name, params, given, lhs, rhs, k })));
  expect(["picks", "upgrades"].filter((name) => !members.laws.some((l) => l.name === name))).toEqual([]);
  expect(claims(members)).toEqual(claims(literals));
  // With nothing to say its type, a member has its enum's, where a plain literal is a string.
  const local = await read(
    { file: "values", imports: 'import { Level } from "./types.ts";\n', types: '\nexport enum Level { Free = "free", Pro = "pro" }\n' },
    "values-enum-local",
    "export function held(): Level { const level = Level.Pro; return level; }\n",
  );
  expect(local.problems).toEqual([]);
  const LEVEL = ref("Level");
  expect(plain(local.fns.find((f) => f.name === "held")?.body)).toEqual([{ s: "let", name: "level", k: LEVEL, value: { v: "make", type: LEVEL, tag: "pro", fields: {} } }, ret(v("level"))]);
}, T);

test("a call that leaves an argument out reads as the call that writes it out", async () => {
  const functions = (written: boolean): string => {
    const arg = (text: string): string => (written ? text : "");
    return `
const EXTRA = 3;
const NO_NOTE = "none";
export function seats(size: Size, extra: Nat = 0): Nat { return size === "large" ? extra + 1 : extra; }
export function sized(on: boolean, size: Size = "small", extra: Nat = EXTRA, note: string = NO_NOTE): Nat { return on ? seats(size, extra) : 0; }
export function shifted(by: Int = -1): Int { return by; }
export function limited(limit: Nat | null = null): Nat { return limit ?? 1; }
export function capped(cap: Nat | undefined = 5): Nat { return cap; }
export function noted(total: Nat, off?: Nat): Nat { return off === undefined ? total : off; }
export function calls(size: Size, given: Nat): Nat[] {
  return [seats(size${arg(", 0")}), seats(size, given), sized(true${arg(', "small", 3, "none"')}), sized(true, size, given, "x"), limited(${arg("null")}), limited(given), capped(${arg("5")}), capped(given), noted(given${arg(", undefined")}), noted(given, 2)];
}
export function shifts(): Int[] { return [shifted(${arg("-1")}), shifted(2)]; }
`;
  };
  const claim = (written: boolean): string => {
    const seats = `seats(s${written ? ", 0" : ""})`;
    return `import { eq, implies, law, type Nat } from "@bend-bridge/ts";
import type { Size } from "./types.ts";
import { noted, seats } from "./values.ts";
export const left_out = law((s: Size, a: Nat) => implies(${seats} > a, () => eq(noted(a${written ? ", undefined" : ""}), ${seats})));
`;
  };
  const readWith = (name: string, written: boolean) =>
    read({ ...VALUES, imports: 'import type { Int, Nat } from "@bend-bridge/ts";\nimport type { Size } from "./types.ts";\n' }, name, functions(written), claim(written));
  const [short, long] = [await readWith("values-left-out", false), await readWith("values-written-out", true)];
  expect([short.problems, long.problems]).toEqual([[], []]);
  expect(short.fns.map((f) => f.name)).toEqual(["step", "seats", "sized", "shifted", "limited", "capped", "noted", "calls", "shifts"]);
  expect(plain(short.fns)).toEqual(plain(long.fns));
  const claims = ({ laws }: typeof short): unknown => plain(laws.filter((l) => l.name === "left_out").map(({ given, lhs, rhs }) => ({ given, lhs, rhs })));
  const none = { v: "none", k: { k: "maybe", inner: NAT, style: "undefined" } };
  const seats = call("seats", v("s"), nat(0));
  expect(claims(short)).toEqual([{ given: [op("nat.gt", seats, v("a"))], lhs: call("noted", v("a"), none), rhs: seats }]);
  expect(claims(long)).toEqual(claims(short));
  const kinds = (name: string): unknown => short.fns.find((f) => f.name === name)?.params.map((p) => p.k);
  expect(kinds("seats")).toEqual([ref("Size"), NAT]);
  expect(kinds("capped")).toEqual([NAT]);
  expect(kinds("noted")).toEqual([NAT, { k: "maybe", inner: NAT, style: "undefined" }]);
}, T);

test("`undefined` where a parameter has a default is refused, in a function and in a law", async () => {
  const { problems } = await read(
    VALUES,
    "values-undefined-default",
    `export function seats(size: Size, extra: Nat = 0): Nat { return extra; }
export function limited(limit: Nat | null = null): Nat { return limit ?? 1; }
export function f0(size: Size): Nat { return seats(size, undefined); }
export function f1(off?: Nat): Nat { return seats("small", off); }
export function f2(off?: Nat): Nat { return limited(off); }
`,
    'import { eq, law } from "@bend-bridge/ts";\nimport type { Size } from "./types.ts";\nimport { seats } from "./values.ts";\nexport const passes = law((s: Size) => eq(seats(s, undefined), 0));\n',
  );
  const passed = ["`undefined` is passed for extra, and JavaScript takes its default there", "leave the argument out, or pass a value"];
  const maybe = ["`off` may be undefined here", "test it in its own if first, e.g. `if (off === undefined) return ...`, and use it after that"];
  expect(problems.map((p) => [p.problem, p.fix])).toEqual([passed, maybe, maybe, passed]);
}, T);

test("every form Bend can't keep is refused, with its fix", async () => {
  const EACH = "compare each against a literal";
  const LOOSE = ["`grant.expiresAt` is read where grant's case isn't known", "test the tag in its own if first, and put the rest inside it"] as const;
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["const x = on ? now : small; return on;", "one side of this `?:` is a Nat, and the other is a U32", "give both sides the same type"],
    ["return (now ? on : on);", "`now` is used as a condition, and it is a Nat, not a boolean", "write the comparison, e.g. `amount !== 0`"],
    ["return size === other;", "=== compares two values of the union type Size", EACH],
    ["return grant !== old;", "!== compares two values of the union type Grant", EACH],
    ["return grant.kind === old.kind;", "=== compares two values of the union type Grant", EACH],
    ["const kind = grant.kind; return on;", "`grant.kind` is a union's tag, and it is read here as a value", 'compare it against a literal, e.g. `grant.kind === "permanent"`'],
    ['if (grant.kind === "temporary" && now < grant.expiresAt) return true; return false;', ...LOOSE],
    ['if (grant.kind === "temporary" && on) return grant.expiresAt > now; return false;', ...LOOSE],
    ['if (grant.kind !== "temporary" || on) return false; return grant.expiresAt > now;', ...LOOSE],
    ['const left = grant.kind === "temporary" ? grant.expiresAt : 0; return on;', ...LOOSE],
  ];
  const params = "on: boolean, now: Nat, small: U32, size: Size, other: Size, grant: Grant, old: Grant";
  const { problems, fns } = await read(VALUES, "values-refused", cases.map(([code], i) => `export function f${i}(${params}): boolean { ${code} }\n`).join(""));
  expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  expect(fns.map((f) => f.name)).toEqual(["step"]);
}, T);
