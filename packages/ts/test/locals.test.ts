// How a function's locals, conditions and comparisons, and a law's conditions, read into the host IR,
// and which of them are refused because Bend can't keep what JavaScript means by them.
import { describe, expect, test } from "bun:test";
import { appendFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { bendBaseNames, declsByName, type Stmt } from "@bend-bridge/core";
import { readFunctions, type Frontend } from "../src/generator/read-functions.ts";
import { readTypes } from "../src/generator/read-types.ts";
import { withProject } from "../src/generator/ts-project.ts";
import { BEND, workCopy } from "./helpers.ts";

const T = { timeout: 60_000 };

/** The example with these functions as its src/locals.ts, and these laws beside it, read as a build reads it. */
const read = (name: string, functions: string, laws = ""): Promise<Frontend> => {
  const dir = workCopy(name);
  const types = join(dir, "src", "types.ts");
  appendFileSync(types, '\nexport type Size = "large" | "small";\nexport interface Flags { on: boolean; count: Nat }\n');
  const imports = 'import type { Nat, U32 } from "@bend-bridge/ts";\nimport type { Flags, Order, PaymentState, Size } from "./types.ts";\n';
  writeFileSync(join(dir, "src", "locals.ts"), imports + functions.replace(/^export /gm, "/** @bend-ts */\nexport "));
  if (laws) writeFileSync(join(dir, "src", "locals.laws.ts"), laws);
  return withProject(types, undefined, async (project) => {
    const reading = await readTypes(project, types, bendBaseNames(BEND, dir));
    return readFunctions(project, reading.kOf, declsByName(reading.types), "@bend-bridge/ts", (f) => relative(dir, f).replace(/\\/g, "/"), []);
  });
};

/** Host IR as plain data, without where each part is. */
const plain = (x: unknown): unknown => {
  if (x instanceof Map) return plain(Object.fromEntries(x));
  if (Array.isArray(x)) return x.map(plain);
  return x && typeof x === "object" ? Object.fromEntries(Object.entries(x).filter(([key]) => key !== "at").map(([key, inner]) => [key, plain(inner)])) : x;
};

const NAT = { k: "num", bend: "Nat" };
const BOOL = { k: "bool" };
const v = (name: string) => ({ v: "var", name });
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const nat = (value: number) => ({ v: "lit", k: NAT, value });
const field = (of: string, name: string) => ({ v: "field", of, field: name });
const size = (tag: string) => ({ s: "return", value: { v: "make", type: { k: "ref", name: "Size" }, tag, fields: {} } });

const frontend = await read(
  "locals-read",
  `
export function tier(amount: Nat, limit: Nat): Size {
  const over = amount > limit;
  if (over) return "large";
  return "small";
}
export function nested(a: Nat, b: Nat): Size {
  if (a < b && !(a === 0)) return "large";
  else return "small";
}
export function every(a: Nat, b: Nat): boolean {
  return a <= b || a >= b || a !== b;
}
export function paid(state: PaymentState): Size {
  if (state.status === "paid") return "large";
  return "small";
}
export function fields(state: PaymentState, flags: Flags): PaymentState {
  if (state.status !== "paid") return state;
  const amountCents = state.amountCents;
  if (flags.on) return { status: "paid", amountCents };
  return { status: "refunded", amountCents: flags.count };
}
export function shadowed(x: Nat): Nat {
  if (x > 1) {
    const x = 7;
    if (x > 2) return x;
  }
  return x;
}
export function typed(order: Order): PaymentState {
  const currency = order.currency, start: PaymentState = { status: "pending" };
  if (currency === "usd") return start;
  return { status: "failed" };
}
export const arrow = (a: Nat): boolean => a === 0;
export function short(on: boolean, count: Nat): Flags {
  return { on, count };
}
export function long(on: boolean, count: Nat): Flags {
  return { on: on, count: count };
}
`,
);
const body = (name: string): readonly Stmt[] => frontend.fns.find((f) => f.name === name)?.body ?? [];

describe("what is read", () => {
  test("nothing is refused", () => {
    expect(frontend.problems).toEqual([]);
  });

  test("a const is a let, and an if on it tests the local", () => {
    expect(plain(body("tier"))).toEqual([
      { s: "let", name: "over", k: BOOL, value: op("nat.gt", v("amount"), v("limit")) },
      { s: "if", cond: v("over"), yes: [size("large")], no: [] },
      size("small"),
    ]);
  });

  test("comparisons and logic nest, and both sides of an if are read", () => {
    expect(plain(body("nested"))).toEqual([
      { s: "if", cond: op("bool.and", op("nat.lt", v("a"), v("b")), op("bool.not", op("nat.eq", v("a"), nat(0)))), yes: [size("large")], no: [size("small")] },
    ]);
    expect(plain(body("every"))).toEqual([
      { s: "return", value: op("bool.or", op("bool.or", op("nat.le", v("a"), v("b")), op("nat.ge", v("a"), v("b"))), op("nat.ne", v("a"), v("b"))) },
    ]);
  });

  test("a test of a union's tag is still a branch", () => {
    expect(plain(body("paid"))).toEqual([{ s: "branch", on: "state", arms: [{ tags: ["paid"], body: [size("large")] }], otherwise: [] }, size("small")]);
  });

  test("a const holds a field, and a boolean field is a condition", () => {
    const state = (tag: string, amountCents: unknown) => ({ s: "return", value: { v: "make", type: { k: "ref", name: "PaymentState" }, tag, fields: { amountCents } } });
    expect(plain(body("fields"))).toEqual([
      { s: "branch", on: "state", arms: [{ tags: ["paid"], body: [] }], otherwise: [{ s: "return", value: v("state") }] },
      { s: "let", name: "amountCents", k: NAT, value: field("state", "amountCents") },
      { s: "if", cond: field("flags", "on"), yes: [state("paid", v("amountCents"))], no: [] },
      state("refunded", field("flags", "count")),
    ]);
  });

  test("a const that shadows a name gets its own, so the outer one is still read after the block", () => {
    expect(plain(body("shadowed"))).toEqual([
      {
        s: "if",
        cond: op("nat.gt", v("x"), nat(1)),
        yes: [{ s: "let", name: "x2", k: NAT, value: nat(7) }, { s: "if", cond: op("nat.gt", v("x2"), nat(2)), yes: [{ s: "return", value: v("x2") }], no: [] }],
        no: [],
      },
      { s: "return", value: v("x") },
    ]);
  });

  test("each const of a list is a let, typed by its annotation or its value, and a local's tag branches", () => {
    const [currency, start, branch] = body("typed");
    expect(plain([currency, start])).toEqual([
      { s: "let", name: "currency", k: { k: "ref", name: "OrderCurrency" }, value: field("order", "currency") },
      { s: "let", name: "start", k: { k: "ref", name: "PaymentState" }, value: { v: "make", type: { k: "ref", name: "PaymentState" }, tag: "pending", fields: {} } },
    ]);
    expect(branch).toMatchObject({ s: "branch", on: "currency" });
  });

  test("a shorthand field reads the same as one written out", () => {
    expect(plain(body("short"))).toEqual([{ s: "return", value: { v: "make", type: { k: "ref", name: "Flags" }, fields: { on: v("on"), count: v("count") } } }]);
    expect(plain(body("short"))).toEqual(plain(body("long")));
  });

  test("an arrow's expression body is one return", () => {
    expect(plain(body("arrow"))).toEqual([{ s: "return", value: op("nat.eq", v("a"), nat(0)) }]);
  });
});

test("a law's conditions are read from the outside in, and the law is a problem until they can be proven", async () => {
  const { laws, problems } = await read(
    "locals-implies",
    "export function over(a: Nat, b: Nat): boolean { return a > b; }\n",
    `import { eq, implies, law, type Nat } from "@bend-bridge/ts";
import { over } from "./locals.ts";
export const plain_law = law((a: Nat) => eq(over(a, a), false));
export const one = law((a: Nat, b: Nat) => implies(a > b, () => eq(over(a, b), true)));
export const two = law((a: Nat, b: Nat, on: boolean) => {
  return implies(on, () => implies(over(a, b), () => { return eq(over(b, a), false); }));
});
export const not_a_condition = law((a: Nat) => implies(!!a, () => eq(over(a, a), false)));
export const no_eq = law((a: Nat) => implies(a > 0, () => plain_law.holds(a)));
`,
  );
  const over = (...args: unknown[]) => ({ v: "call", fn: "src/locals.ts#over", args });
  const givenOf = (name: string) => plain(laws.find((l) => l.name === name)?.given);
  expect(givenOf("plain_law")).toEqual([]);
  expect(givenOf("one")).toEqual([op("nat.gt", v("a"), v("b"))]);
  expect(givenOf("two")).toEqual([v("on"), over(v("a"), v("b"))]);
  expect(plain(laws.find((l) => l.name === "two")?.lhs)).toEqual(over(v("b"), v("a")));
  const unproven = (line: number, name: string) => ({
    where: `src/locals.laws.ts:${line}`,
    problem: `law ${name} has a condition (implies), which bend-ts can test but not prove yet`,
    fix: "it is still tested on generated inputs; proving it comes next",
  });
  expect(problems).toEqual([
    unproven(4, "one"),
    unproven(5, "two"),
    { where: "src/locals.laws.ts:8", problem: "`a` is used as a condition, and it is a Nat, not a boolean", fix: "write the comparison, e.g. `amount !== 0`" },
    { where: "src/locals.laws.ts:9", problem: "law no_eq doesn't return eq(lhs, rhs)", fix: "end the law with `eq(lhs, rhs)`, on its own or inside `implies(when, () => ...)`" },
  ]);
}, T);

test("every form Bend can't keep is refused, with its fix", async () => {
  const NOT_NAT = "compare Nat values, or branch on a tag";
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["let x = 1; return a > x;", "a reassignable local (`let` or `var`) isn't translated yet", "declare it with const: bend-ts translates locals that are bound once"],
    ["var x = 1; return a > x;", "a reassignable local (`let` or `var`) isn't translated yet", "declare it with const: bend-ts translates locals that are bound once"],
    ["const { count } = flags; return a > count;", "destructuring isn't translated yet", "bind one name per const"],
    ["return a == b;", "this operator (`==`) isn't translated yet", "use === or !=="],
    ["return a != b;", "this operator (`!=`) isn't translated yet", "use === or !=="],
    ["return name < other;", "< on string isn't translated yet (only Nat is)", NOT_NAT],
    ["return small > 1;", "> on U32 isn't translated yet (only Nat is)", NOT_NAT],
    ["return flags.on === true;", "=== on boolean isn't translated yet (only Nat is)", NOT_NAT],
    ["if (a) return true; return false;", "`a` is used as a condition, and it is a Nat, not a boolean", "write the comparison, e.g. `amount !== 0`"],
    ["return !name;", "`name` is used as a condition, and it is a string, not a boolean", "write the comparison, e.g. `amount !== 0`"],
    ['return state.status === "paid" && a > b;', "`state.status` is a union's tag, and it is read here as a value", "test the tag in an `if` or `switch` of its own, and put the rest inside it"],
    ["const early = late; const late = a; return early > b;", "`late` isn't a parameter or a const of this function", "use only the function's parameters and the consts declared before this line (module constants aren't translated yet)"],
  ];
  const params = "a: Nat, b: Nat, small: U32, name: string, other: string, flags: Flags, state: PaymentState";
  const { problems, fns } = await read("locals-refused", cases.map(([code], i) => `export function f${i}(${params}): boolean { ${code} }\n`).join(""));
  expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  expect(fns.map((f) => f.name)).toEqual(["step"]);
}, T);
