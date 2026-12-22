// How property chains, `?:` and tag tests read into the host IR as values, in functions and in laws,
// and which of them are refused.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { K, Stmt } from "@bend-bridge/core";
import { build, edit, workCopy } from "./helpers.ts";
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

test("a constant table and a constant list read as the literals they are set to", async () => {
  const constants = `
const FREE = 1;
const SEATS = { free: FREE, pro: 5, "team": 25 } as const;
const LIMITS = { free: 0, pro: 10, team: 20 } satisfies Record<Plan, Nat>;
const PRICES: Record<Plan, Nat> = { free: 0, pro: 900, team: 2900 };
const NEXT: Readonly<Record<Plan, Plan>> = { free: "pro", pro: "team", team: "team" };
const TERMS = { free: { days: 7, note: "trial" }, pro: { days: 30, note: "month" }, team: { days: 365, note: "year" } } as const satisfies Record<Plan, Terms>;
const DEFAULTS: Terms = { days: 14, note: "none" };
const PAID: readonly Plan[] = ["pro", "team"];
const STEPS = [1, FREE, 3] as const;
const OFFERS: readonly Offer[] = [{ plan: "free", cents: 0 }, { plan: "pro", cents: 900 }];
`;
  const functions = (written: boolean): string => {
    const as = (constant: string, literal: string): string => (written ? literal : constant);
    const by = (table: string, key: string, free: string, pro: string, team: string): string => as(`${table}[${key}]`, `(${key} === "free" ? ${free} : ${key} === "pro" ? ${pro} : ${team})`);
    // An array literal needs a place that gives it a type, so the written-out form holds it in a local where the constant has none.
    return `
export function seats(plan: Plan): Nat { return ${by("SEATS", "plan", "1", "5", "25")}; }
export function small_seats(plan: Plan, small: U32): boolean { return ${by("SEATS", "plan", "1", "5", "25")} < small; }
export function maybe_seats(plan: Plan): Nat | undefined { return ${by("SEATS", "plan", "1", "5", "25")}; }
export function limit(plan: Plan): Nat { return ${by("LIMITS", "plan", "0", "10", "20")}; }
export function over(plan: Plan, total: Nat): boolean { return total > ${by("PRICES", "plan", "0", "900", "2900")}; }
export function account_seats(account: Account): Nat { return ${by("SEATS", "account.plan", "1", "5", "25")}; }
export function held(plan: Plan): Nat { const price = ${by("PRICES", "plan", "0", "900", "2900")}; return price; }
export function next(plan: Plan): Plan { return ${by("NEXT", "plan", '"pro"', '"team"', '"team"')}; }
export function terms(plan: Plan): Terms { return ${by("TERMS", "plan", '{ days: 7, note: "trial" }', '{ days: 30, note: "month" }', '{ days: 365, note: "year" }')}; }
export function kinds(state: State): Nat { return ${by("SEATS", "state.kind", "1", "5", "25")}; }
export function pro_seats(): Nat { return ${as("SEATS.pro", "5")}; }
export function team_seats(small: U32): boolean { return ${as('SEATS["team"]', "25")} > small; }
export function pro_days(): Nat { return ${as("TERMS.pro.days", "30")}; }
export function days(): Nat { return ${as("DEFAULTS.days", "14")}; }
export function defaults(): Terms { return ${as("DEFAULTS", '{ days: 14, note: "none" }')}; }
export function is_next(plan: Plan): boolean { return plan === ${as("NEXT.free", '"pro"')}; }
export function extended(by: Nat = ${as("LIMITS.pro", "10")}): Nat { return by; }
export function paid(): readonly Plan[] { return ${as("PAID", '["pro", "team"]')}; }
export function steps(): readonly Nat[] { return ${as("STEPS", "[1, 1, 3]")}; }
export function offers(): readonly Offer[] { return ${as("OFFERS", '[{ plan: "free", cents: 0 }, { plan: "pro", cents: 900 }]')}; }
`;
  };
  const claim = (written: boolean): string => `import { eq, law } from "@bend-bridge/ts";
import type { Plan } from "./types.ts";
import { PRICES, seats } from "./values.ts";
export const priced = law((plan: Plan) => eq(seats(plan), ${written ? '(plan === "free" ? 0 : plan === "pro" ? 900 : 2900)' : "PRICES[plan]"}));
`;
  const TABLES: Fixture = {
    file: "values",
    imports: `import type { Nat, U32 } from "@bend-bridge/ts";\nimport type { Account, Offer, Plan, State, Terms } from "./types.ts";\n${constants.replace("const PRICES", "export const PRICES")}`,
    types: `
export type Plan = "free" | "pro" | "team";
export interface Account { plan: Plan }
export interface Terms { days: Nat; note: string }
export interface Offer { plan: Plan; cents: Nat }
export type State = { kind: "free" } | { kind: "pro"; since: Nat } | { kind: "team"; size: Nat };
`,
  };
  const [named, written] = [await read(TABLES, "values-constants", functions(false), claim(false)), await read(TABLES, "values-constants-written", functions(true), claim(true))];
  expect([named.problems, written.problems]).toEqual([[], []]);
  expect(named.fns.length).toBe(21);
  expect(plain(named.fns)).toEqual(plain(written.fns));
  const claims = ({ laws }: typeof named): unknown => plain(laws.filter((l) => l.name === "priced").map(({ given, lhs, rhs, k }) => ({ given, lhs, rhs, k })));
  expect(claims(named)).toEqual(claims(written));

  const plan = (tag: string) => is(v("plan"), "Plan", tag);
  const body = ({ fns }: typeof named, name: string): unknown => plain(fns.find((f) => f.name === name)?.body);
  expect(body(named, "seats")).toEqual([ret(pick(plan("free"), nat(1), pick(plan("pro"), nat(5), nat(25))))]);

  // The arrays are used where no place gives a literal its type, so what each reads as is written out here.
  const used = await read(
    TABLES,
    "values-constants-lists",
    `export function is_paid(plan: Plan): boolean { return PAID.includes(plan); }
export function has_pro(): boolean { return PAID.includes("pro"); }
export function count(): Nat { return PAID.length; }
export function cheap(): boolean { return OFFERS.some((offer) => offer.cents < 5); }
export function looped(plan: Plan): boolean { for (const offer of OFFERS) if (offer.cents > 5) return true; return false; }
`,
  );
  expect(used.problems).toEqual([]);
  const PLAN = ref("Plan");
  const make = (tag: string) => ({ v: "make", type: PLAN, tag, fields: {} });
  const paid = { v: "list", k: PLAN, items: [make("pro"), make("team")] };
  const offer = (tag: string, cents: number) => ({ v: "make", type: ref("Offer"), fields: { plan: make(tag), cents: nat(cents) } });
  const offers = { v: "list", k: ref("Offer"), items: [offer("free", 0), offer("pro", 900)] };
  expect(body(used, "is_paid")).toEqual([ret(is(v("plan"), "Plan", "pro", "team"))]);
  expect(body(used, "has_pro")).toEqual([ret({ v: "over", how: "some", list: paid, item: "plan", k: PLAN, body: is(v("plan"), "Plan", "pro") })]);
  expect(body(used, "count")).toEqual([ret({ v: "over", how: "count", list: paid, k: PLAN })]);
  expect(body(used, "cheap")).toEqual([ret({ v: "over", how: "some", list: offers, item: "offer", k: ref("Offer"), body: op("nat.lt", field(v("offer"), "cents"), nat(5)) })]);
  expect(body(used, "looped")).toMatchObject([{ s: "each", item: "offer", k: ref("Offer"), list: offers }, ret(bool(false))]);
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
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["const x = on ? now : small; return on;", "one side of this `?:` is a Nat, and the other is a U32", "give both sides the same type"],
    ["return (now ? on : on);", "`now` is used as a condition, and it is a Nat, not a boolean", "write the comparison, e.g. `amount !== 0`"],
    ["return grant !== old;", "!== compares two values of the union type Grant", EACH],
    ["return grant === old;", "=== compares two values of the union type Grant", EACH],
    ["return size === name;", "=== compares two values of the union type Size", EACH],
    ["const kind = grant.kind; return on;", "`grant.kind` is a union's tag, and it is read here as a value", 'compare it against a literal, e.g. `grant.kind === "permanent"`'],
  ];
  const params = "on: boolean, now: Nat, small: U32, size: Size, grant: Grant, old: Grant, name: string, picked?: Size";
  const { problems, fns } = await read(VALUES, "values-refused", cases.map(([code], i) => `export function f${i}(${params}): boolean { ${code} }\n`).join(""));
  expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  expect(fns.map((f) => f.name)).toEqual(["step"]);
}, T);

test("two booleans are compared by what both are, and one beside a literal is itself or its opposite", async () => {
  const not = (x: unknown) => op("bool.not", x);
  const same = (a: unknown, b: unknown) => op("bool.or", op("bool.and", a, b), op("bool.and", not(a), not(b)));
  const [on, off, above] = [v("on"), v("off"), op("nat.gt", v("n"), nat(1))];
  const cases: readonly (readonly [code: string, value: unknown])[] = [
    ["on === off", same(on, off)],
    ["on !== off", not(same(on, off))],
    ["on === (n > 1)", same(on, above)],
    ["(n > 1) !== on", not(same(above, on))],
    ["on === true", on],
    ["on === false", not(on)],
    ["on !== true", not(on)],
    ["on !== false", on],
    ["true === on", on],
    ["false !== on", on],
    ["on === OFF", not(on)],
    ["ons.some((x) => x === off)", { v: "over", how: "some", list: v("ons"), item: "x", k: BOOL, body: same(v("x"), off) }],
  ];
  const { problems, fns } = await read(VALUES, "values-booleans", `const OFF = false;\n${cases.map(([code], i) => `export function f${i}(on: boolean, off: boolean, n: Nat, ons: boolean[]): boolean { return ${code}; }\n`).join("")}`);
  expect(problems).toEqual([]);
  for (const [i, [code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, [ret(value)]]);
}, T);

test("a `Set` tells two booleans apart as `===` does", async () => {
  const { problems, fns } = await read(VALUES, "values-boolean-set", "export function in_set(ons: boolean[], on: boolean): boolean { const seen = new Set(ons); return seen.has(on); }\nexport function in_list(seen: boolean[], on: boolean): boolean { return seen.some((x) => x === on); }\n");
  expect(problems).toEqual([]);
  const bodyOf = (name: string): unknown => plain(fns.find((f) => f.name === name)?.body.at(-1));
  expect(bodyOf("in_set")).toMatchObject({ value: { how: "some", body: op("bool.or", {}, {}) } });
  expect(bodyOf("in_list")).toMatchObject({ value: { how: "some", body: op("bool.or", {}, {}) } });
}, T);

test("two tags of one set are compared as text", async () => {
  const TAGS: Fixture = {
    file: "values",
    imports: 'import type { Cart, Grant, Kind, Level, Size } from "./types.ts";\n',
    types: `${VALUES.types ?? ""}export type Kind = "permanent" | "temporary" | "trial";\nexport enum Level { Free = "free", Pro = "pro" }\n`,
  };
  const text = (value: string) => ({ v: "lit", k: { k: "string" }, value });
  /** The text of the tag of `on`, a value of `type` that goes by `name` in each case. */
  const written = (type: string, tags: readonly string[]) => (on: unknown, name: string) => ({
    v: "cases", on, name, type: ref(type), arms: tags.slice(0, -1).map((tag) => ({ tags: [tag], value: text(tag) })), otherwise: text(tags.at(-1) ?? ""),
  });
  const KINDS = ["permanent", "temporary", "trial"];
  const [sized, granted, kinds, levels] = [written("Size", ["large", "small"]), written("Grant", KINDS), written("Kind", KINDS), written("Level", ["free", "pro"])];
  const same = (a: unknown, b: unknown) => op("string.eq", a, b);
  const not = (x: unknown) => op("bool.not", x);
  const bought = (cart: string) => field(field(v(cart), "customer"), "size");
  const sizes = same(sized(v("size"), "size2"), sized(v("other"), "size3"));
  const grants = same(granted(v("grant"), "grant2"), granted(v("old"), "grant3"));
  const sought = { list: v("sizes"), item: "size2", k: ref("Size"), body: same(sized(v("size2"), "size3"), sized(v("size"), "size4")) };
  const cases: readonly (readonly [code: string, value: unknown])[] = [
    ["return size === other;", sizes],
    ["return size !== other;", not(sizes)],
    ["return cart.customer.size === (size);", same(sized(bought("cart"), "size2"), sized(v("size"), "size3"))],
    ["return grant.kind === old.kind;", grants],
    ["return grant.kind !== old.kind;", not(grants)],
    ["return grant.kind === kind;", same(granted(v("grant"), "grant2"), kinds(v("kind"), "kind2"))],
    ["return level === least;", same(levels(v("level"), "level2"), levels(v("least"), "level3"))],
    ['return size === "large";', is(v("size"), "Size", "large")],
    ['return "trial" !== grant.kind;', not(is(v("grant"), "Grant", "trial"))],
    ["return carts.some((x) => x.customer.size === size);", { v: "over", how: "some", list: v("carts"), item: "x", k: ref("Cart"), body: same(sized(bought("x"), "size2"), sized(v("size"), "size3")) }],
    ["return sizes.includes(size);", { v: "over", how: "some", ...sought }],
    ["return sizes.indexOf(size) === 0;", op("int.eq", { v: "over", how: "findIndex", ...sought }, { v: "lit", k: { k: "num", bend: "Int" }, value: 0 })],
  ];
  const params = "size: Size, other: Size, sizes: Size[], cart: Cart, carts: Cart[], grant: Grant, old: Grant, kind: Kind, level: Level, least: Level";
  const { problems, fns } = await read(TAGS, "values-two-tags", cases.map(([code], i) => `export function f${i}(${params}): boolean { ${code} }\n`).join(""));
  expect(problems).toEqual([]);
  for (const [i, [code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, [ret(value)]]);
}, T);

const MAPS: Fixture = {
  file: "values",
  imports: 'import type { Int, Nat } from "@bend-bridge/ts";\nimport type { Shop, Size, Stock } from "./types.ts";\n',
  types: `
export type Size = "large" | "small";
export type Stock = Record<string, Nat>;
export interface Shop { stock: Stock; limits: Map<string, Nat>; spare?: Map<string, Nat> }
`,
};

describe("a map from strings", () => {
  test("is read by key as a lookup, and written as its entries", async () => {
    const { fns, laws, problems } = await read(
      MAPS,
      "values-maps",
      `
export function held(stock: Stock, sku: string): Nat { return stock[sku] ?? 0; }
export function apples(shop: Shop): Nat | undefined { return shop.stock["apple"]; }
export function chosen(stock: Stock, sku: string): Nat { return stock[sku] !== undefined ? stock[sku] : 1; }
export function limit(shop: Shop, sku: string): Nat | undefined { return shop.limits.get(sku); }
export function spare(shop: Shop, sku: string): Nat | undefined { return shop.spare?.get(sku); }
export function none(): Stock { return {}; }
export function no_limits(): Map<string, Nat> { return new Map(); }
export function typed(): Map<string, Nat> { const limits: Map<string, Nat> = new Map<string, Nat>(); return limits; }
export function some(sku: string, pear: Nat): Stock { return { apple: 1, "red plum": 2, pear, [sku]: 3, ["fig"]: 4 }; }
export function put(stock: Stock, sku: string, n: Nat): Stock { return { ...stock, [sku]: n }; }
export function restocked(shop: Shop, sku: string): Shop { return { ...shop, stock: { ...shop.stock, [sku]: 9 } }; }
`,
      `import { eq, law, type Nat } from "@bend-bridge/ts";
import type { Stock } from "./types.ts";
import { put } from "./values.ts";
export const puts = law((stock: Stock, sku: string, n: Nat) => eq(put(stock, sku, n)[sku], n));
export const same = law((stock: Stock, sku: string, n: Nat) => eq(put(stock, sku, n), { ...stock, [sku]: n }));
`,
    );
    expect(problems).toEqual([]);
    const fn = (name: string) => fns.find((f) => f.name === name);
    const body = (name: string): unknown => plain(fn(name)?.body);
    const text = (value: string) => ({ v: "lit", k: { k: "string" }, value });
    const lookup = (map: unknown, key: unknown) => ({ v: "lookup", map, key });
    const STOCK = plain(fn("none")?.ret);
    const LIMITS = plain(fn("no_limits")?.ret);
    expect([STOCK, LIMITS]).toMatchObject([{ k: "map", value: NAT, style: "record" }, { k: "map", value: NAT, style: "map" }]);
    const entries = (k: unknown, set: readonly (readonly [key: unknown, value: unknown])[], base?: unknown) => ({ v: "entries", entries: set.map(([key, value]) => ({ key, value })), ...(base !== undefined && { base }), k });
    const when = (of: unknown, some: unknown, none: unknown) => ({ v: "when", of, name: "nat", some, none });
    const [stock, shop, sku] = [v("stock"), v("shop"), v("sku")];

    expect(body("held")).toEqual([ret(when(lookup(stock, sku), v("nat"), nat(0)))]);
    expect(body("apples")).toEqual([ret(lookup(field(shop, "stock"), text("apple")))]);
    expect(body("chosen")).toEqual([ret(when(lookup(stock, sku), v("nat"), nat(1)))]);
    expect(body("limit")).toEqual([ret(lookup(field(shop, "limits"), sku))]);
    expect(body("spare")).toMatchObject([ret({ v: "when", of: field(shop, "spare"), name: "map", some: lookup(v("map"), sku), none: { v: "none" } })]);
    expect(body("none")).toEqual([ret(entries(STOCK, []))]);
    expect(body("no_limits")).toEqual([ret(entries(LIMITS, []))]);
    expect(body("typed")).toEqual([{ s: "let", name: "limits", k: LIMITS, value: entries(LIMITS, []) }, ret(v("limits"))]);
    expect(body("some")).toEqual([ret(entries(STOCK, [[text("apple"), nat(1)], [text("red plum"), nat(2)], [text("pear"), v("pear")], [sku, nat(3)], [text("fig"), nat(4)]]))]);
    expect(body("put")).toEqual([ret(entries(STOCK, [[sku, v("n")]], stock))]);
    expect(body("restocked")).toMatchObject([ret({ v: "make", fields: { stock: entries(STOCK, [[sku, nat(9)]], field(shop, "stock")) } })]);

    const lawOf = (name: string): unknown => { const found = laws.find((l) => l.name === name); return plain(found && [found.lhs, found.rhs]); };
    const put = call("put", stock, sku, v("n"));
    expect(lawOf("puts")).toMatchObject([lookup(put, sku), { v: "some", value: v("n") }]);
    expect(lawOf("same")).toEqual([put, entries(STOCK, [[sku, v("n")]], stock)]);
  }, T);

  test("takes one of a set of string literals, or of a string enum, as a key: the text of the one it is", async () => {
    const text = (value: string) => ({ v: "lit", k: { k: "string" }, value });
    const key = (on: string, type: string, name: string, [first, last]: readonly [string, string]) => ({ v: "cases", on: v(on), name, type: { k: "ref", name: type }, arms: [{ tags: [first], value: text(first) }], otherwise: text(last) });
    const size = key("size", "Size", "size2", ["large", "small"]);
    const level = key("level", "Level", "level2", ["free", "pro"]);
    const cases: readonly (readonly [code: string, value: unknown])[] = [
      ["stock[size]", { v: "lookup", map: v("stock"), key: size }],
      ["limits.get(size)", { v: "lookup", map: v("limits"), key: size }],
      ["stock[level]", { v: "lookup", map: v("stock"), key: level }],
      ["stock[Level.Pro]", { v: "lookup", map: v("stock"), key: text("pro") }],
      ["keep({ ...stock, [size]: 1 })", { v: "call", args: [{ v: "entries", base: v("stock"), entries: [{ key: size, value: nat(1) }] }] }],
      ["keep({ [level]: 1 })", { v: "call", args: [{ v: "entries", entries: [{ key: level, value: nat(1) }] }] }],
    ];
    const declared = 'enum Level { Free = "free", Pro = "pro" }\nexport function keep(stock: Stock): Stock { return stock; }\n';
    const { fns, problems } = await read(MAPS, "values-maps-tags", `  export ${declared}${cases.map(([code], i) => `export function f${i}(size: Size, level: Level, stock: Stock, limits: Map<string, Nat>): boolean { const out = ${code}; return true; }\n`).join("")}`);
    expect(problems).toEqual([]);
    for (const [i, [code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body[0])]).toMatchObject([code, { s: "let", value }]);
  }, T);

  test("every other form of one is refused, with its fix", async () => {
    const OUTSIDE = "work on the Map in TypeScript, outside the proven function, and pass the result in";
    const inAnyOrder = (what: string): string => `use it only through .length, .some, .every or .includes, or pass the ${what} in as an array`;
    const AS_KEY = "use a string as the key";
    const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
      ["return sku in stock;", "this operator (`in`) isn't translated yet", "read the value and test it, e.g. `stock[key] !== undefined`"],
      ["return limits.has(sku);", "`has` on a Map isn't translated yet", "read the value and test it, e.g. `stock.get(key) !== undefined`"],
      ["delete stock[sku]; return on;", "`delete`, which changes an object in place, isn't translated yet", "build the object without the key in TypeScript, and pass it in"],
      ["const keys = Object.keys(stock); return on;", "the order of a record's keys is not translated", inAnyOrder("keys")],
      ["const values = Object.values(stock); return on;", "the order of a record's keys is not translated", inAnyOrder("values")],
      ["for (const [k, n] of Object.entries(stock)) { if (n > 1) return on; } return on;", "`Object.entries` gives pairs of a key and a value, and bend-ts has no type for a pair your types don't declare", "use `Object.keys` or `Object.values` through .length, .some, .every or .includes, or pass the entries in as an array of records"],
      ["limits.set(sku, 1); return on;", "`set`, which changes a Map in place, isn't translated yet", "hold the values in a Record, and build a new one: `{ ...stock, [key]: value }`"],
      ["const more = limits.set(sku, 1); return on;", "`set`, which changes a Map in place, isn't translated yet", "hold the values in a Record, and build a new one: `{ ...stock, [key]: value }`"],
      ["return limits.delete(sku);", "`delete`, which changes a Map in place, isn't translated yet", OUTSIDE],
      ["limits.clear(); return on;", "`clear`, which changes a Map in place, isn't translated yet", "use a new one: `new Map()`"],
      ["const keys = limits.keys(); return on;", "`keys` on a Map isn't translated yet", OUTSIDE],
      ['const next: Map<string, Nat> = new Map([["a", 1]]); return on;', "`new Map` with entries isn't translated yet", "build the Map in TypeScript and pass it in, or hold the values in a Record: `{ [key]: value }`"],
      ["const next = new Map<string, Nat>(); return on;", "this `new Map()` isn't where a Map type is expected", "give it a type, e.g. a typed local: `const stock: Map<string, Nat> = new Map()`"],
      ["const n = stock[1]; return on;", "`1` is a Nat, and a map's key is a string", AS_KEY],
      ["const next: Stock = { [1]: 1 }; return on;", "`1` is a Nat, and a map's key is a string", AS_KEY],
      ["const n = maybes[sku]; return on;", "`maybes[sku]` reads a value that may itself be absent, so an absent value and a missing key look the same", "put the optional value in a record, and make a map of those"],
      ["const next: Stock = { apple: 1, ...stock }; return on;", "a spread after a field isn't translated yet", "put the one spread first"],
      ["const next: Stock = { ...stock, ...stock }; return on;", "a spread after another spread isn't translated yet", "put the one spread first"],
      ["const next: Record<string, Int> = { ...stock }; return on;", "`stock` holds Nat values, and it is spread into a Record of Int values", "give both the same type of value"],
      ["const next: Stock = { __proto__: 1 }; return on;", "`__proto__: value` sets the object's prototype in JavaScript, and adds no key", 'write it as `["__proto__"]: value`'],
      ["const next: Stock = { 1: 2 }; return on;", "only `key: value` and `[key]: value` entries and one spread are translated in a map", "write each entry as `[key]: value`"],
    ];
    const params = "on: boolean, sku: string, size: Size, stock: Stock, limits: Map<string, Nat>, maybes: Record<string, Nat | null>";
    const { problems } = await read(MAPS, "values-maps-refused", cases.map(([code], i) => `export function f${i}(${params}): boolean { ${code} }\n`).join(""));
    expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  }, T);

  test("a build ships map.bend when a function or a law reads one by key", () => {
    const dir = workCopy("values-maps-build", "access");
    edit(join(dir, "bend-ts.json"), '"prove": [', '"prove": ["src/stock.ts", ');
    writeFileSync(join(dir, "src", "stock.ts"), 'import type { Nat } from "@bend-bridge/ts";\nexport function put(stock: Record<string, Nat>, sku: string, n: Nat): Record<string, Nat> { return { ...stock, [sku]: n }; }\n');
    writeFileSync(join(dir, "src", "stock.laws.ts"), 'import { eq, law, type Nat } from "@bend-bridge/ts";\nimport { put } from "./stock.ts";\nexport const puts = law((stock: Record<string, Nat>, sku: string, n: Nat) => eq(put(stock, sku, n)[sku], n));\n');
    const b = build(dir);
    expect(b.out).toContain("maps by key -> bend-ts/map.bend");
    expect(b.code).toBe(0);
    expect(existsSync(join(dir, "bend-ts", "map.bend"))).toBe(true);
    expect(readFileSync(join(dir, "bend-ts", "proofs-ts.bend"), "utf8")).toContain("M.Map.lemma.lookup_set");
  }, 240_000);
});

describe("the body of a generic function", () => {
  test("is read with each type parameter as the type it stands for", async () => {
    const { fns, problems } = await read(
      {
        file: "values",
        imports: 'import type { Nat } from "@bend-bridge/ts";\nimport type { Named, Pair, Size } from "./types.ts";\n',
        types: '\nexport type Size = "large" | "small";\nexport interface Named { id: string; size: Size }\nexport type Pair = [string, Nat];\nexport interface Held { item: string; count: Nat }\n',
      },
      "values-generic",
      `
const copied = <T,>(items: T[]): T[] => { const out: T[] = []; for (const item of items) out.push(item); return out; };
const either = <T,>(a: T | undefined, b: T): T => { const held: T | undefined = a; if (held !== undefined) return held; return b; };
const paired = <A, B>(a: A, b: B): [A, B] => { const made: [A, B] = [a, b]; return made; };
const counted = <T,>(item: T, count: Nat): Nat => { const held: { item: T; count: Nat } = { item, count }; return held.count; };
const kept = <T,>(key: string, item: T): Record<string, T> => { const all: Record<string, T> = { [key]: item }; return all; };
const idOf = <T extends { id: string }>(x: T): string => { const id: T["id"] = x.id; return id; };
const isIn = <T extends string>(text: T, part: string): boolean => text.includes(part);
const sizeOf = <T extends readonly string[]>(items: T): Nat => items.filter((s) => s !== "").length;
export function copies(names: string[], sizes: Size[]): boolean { return copied(names).length > copied(sizes).length; }
export function some(name: string | undefined): string { return either(name, "x"); }
export function pair(name: string, n: Nat): Pair { return paired(name, n); }
export function count(name: string, n: Nat): Nat { return counted(name, n); }
export function keep(name: string, n: Nat): Record<string, Nat> { return kept(name, n); }
export function id(x: Named): string { return idOf(x); }
export function within(text: string): boolean { return isIn(text, "a"); }
export function size(names: string[]): Nat { return sizeOf(names); }
`,
    );
    expect(problems).toEqual([]);
    const STRING: K = { k: "string" };
    const letsOf = (name: string): unknown => fns.find((f) => f.name === name)?.body.flatMap((s) => (s.s === "let" ? [s.k] : []));
    expect(letsOf("copied<string>")).toEqual([{ k: "array", item: STRING }]);
    expect(letsOf("copied<Size>")).toEqual([{ k: "array", item: ref("Size") }]);
    expect(letsOf("either<string>")).toEqual([{ k: "maybe", inner: STRING, style: "undefined" }]);
    expect(letsOf("paired<string, Nat>")).toEqual([ref("Pair")]);
    expect(letsOf("counted<string>")).toEqual([ref("Held")]);
    expect(letsOf("kept<Nat>")).toMatchObject([{ k: "map", value: NAT, style: "record" }]);
    expect(letsOf("idOf<Named>")).toEqual([STRING]);
    expect(plain(fns.find((f) => f.name === "isIn<string>")?.body)).toEqual([ret(op("string.includes", v("text"), v("part")))]);
    expect(fns.find((f) => f.name === "sizeOf<string[]>")?.params.map((p) => p.k)).toEqual([{ k: "array", item: STRING }]);
  }, T);

  test("a problem in it is reported once, however many types it is used with", async () => {
    const { problems } = await read(VALUES, "values-generic-problem", 'const shown = <T,>(item: T): T => { throw item; };\nexport function both(a: string, n: Nat): boolean { return shown(a) === "x" || shown(n) > 1; }\n');
    expect(problems.map((p) => p.problem)).toEqual(["`throw` isn't translated yet"]);
  }, T);
});
