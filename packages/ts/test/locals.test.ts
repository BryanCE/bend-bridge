// How a function's locals, conditions and comparisons, and a law's conditions, read into the host IR,
// and which of them are refused because Bend can't keep what JavaScript means by them.
import { describe, expect, test } from "bun:test";
import type { Stmt } from "@bend-bridge/core";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 600_000 };

const LOCALS: Fixture = {
  file: "locals",
  imports: 'import type { Int, Nat, U32 } from "@bend-bridge/ts";\nimport type { Flags, Level, Order, PaymentState, Size, User } from "./types.ts";\n',
  types: '\nexport type Size = "large" | "small";\nexport interface Flags { on: boolean; count: Nat }\nexport interface Address { city: string; zip: Nat }\nexport interface User { name: string; age: Nat; nick?: string; address: Address }\nexport enum Level { Free = "free", Pro = "pro" }\n',
};

const NAT = { k: "num", bend: "Nat" };
const U32 = { k: "num", bend: "U32" };
const BOOL = { k: "bool" };
const v = (name: string) => ({ v: "var", name });
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const nat = (value: number) => ({ v: "lit", k: NAT, value });
const field = (of: string, name: string) => ({ v: "field", of: v(of), field: name });
const size = (tag: string) => ({ s: "return", value: { v: "make", type: { k: "ref", name: "Size" }, tag, fields: {} } });

const frontend = await read(
  LOCALS,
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
export function u32s(a: U32, b: U32): boolean {
  return a === b || a !== b || a < b || a <= b || a > b || 1 >= b;
}
export function texts(name: string, other: string): boolean {
  return name === other || name !== other || "usd" === name;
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

  test("a comparison of U32 values is a U32 op, and a literal takes the type of the other side", () => {
    const tests = ["eq", "ne", "lt", "le", "gt"].map((by) => op(`u32.${by}`, v("a"), v("b")));
    const last = op("u32.ge", { v: "lit", k: U32, value: 1 }, v("b"));
    expect(plain(body("u32s"))).toEqual([{ s: "return", value: [...tests, last].reduce((l, r) => op("bool.or", l, r)) }]);
  });

  test("a comparison of strings is string.eq, negated for !==", () => {
    const same = op("string.eq", v("name"), v("other"));
    const usd = op("string.eq", { v: "lit", k: { k: "string" }, value: "usd" }, v("name"));
    expect(plain(body("texts"))).toEqual([{ s: "return", value: op("bool.or", op("bool.or", same, op("bool.not", same)), usd) }]);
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

test("a law's conditions are read from the outside in, and one that isn't a boolean is refused", async () => {
  const { laws, problems } = await read(
    LOCALS,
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
  expect(problems).toEqual([
    { where: "src/locals.laws.ts:8", problem: "`a` is used as a condition, and it is a Nat, not a boolean", fix: "write the comparison, e.g. `amount !== 0`" },
    { where: "src/locals.laws.ts:9", problem: "law no_eq doesn't return eq(lhs, rhs)", fix: "end the law with `eq(lhs, rhs)` or `throws(() => f(x))`, on its own or inside `implies(when, () => ...)`" },
  ]);
}, T);

test("every form Bend can't keep is refused, with its fix", async () => {
  const NOT_COMPARED = "compare Nat, U32, Int or string values, or branch on a tag";
  const only = "isn't translated yet (only Nat, U32, Int and string are, and boolean with === and !==)";
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["var x = 1; return a > x;", "a `var` or `using` local isn't translated yet", "declare it with const, or with let when it is assigned again"],
    ["let x; x = 1; return a > x;", "`x` has no value and no type", "write its type, e.g. `let x: Nat;`, or give it its value where it is declared"],
    ["return a == b;", "this operator (`==`) isn't translated yet", "use === or !=="],
    ["return a != b;", "this operator (`!=`) isn't translated yet", "use === or !=="],
    ["return on < off;", `< on boolean ${only}`, NOT_COMPARED],
    ["return small > a;", "> compares a U32 with a Nat", "compare two values of the same type"],
    ["if (a) return true; return false;", "`a` is used as a condition, and it is a Nat, not a boolean", "write the comparison, e.g. `amount !== 0`"],
    ["return !name;", "`name` is used as a condition, and it is a string, not a boolean", "write the comparison, e.g. `amount !== 0`"],
    ["const early = late; const late = a; return early > b;", "`late` isn't a parameter or a local of this function", "use only the function's parameters, the locals declared before this line, and top-level constants set to a literal"],
  ];
  const params = "a: Nat, b: Nat, small: U32, name: string, on: boolean, off: boolean, flags: Flags, state: PaymentState";
  const { problems, fns } = await read(LOCALS, "locals-refused", cases.map(([code], i) => `export function f${i}(${params}): boolean { ${code} }\n`).join(""));
  expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  expect(fns.map((f) => f.name)).toEqual(["step"]);
}, T);

describe("an object with no declared type that spreads one value first", () => {
  const PARAMS = "user: User, maybe: User | undefined, state: PaymentState, order: Order, age: Nat, limit: Nat, on: boolean";
  const readAll = (name: string, codes: readonly string[]) => read(LOCALS, name, `${codes.map((code, i) => `export function f${i}(${PARAMS}): Nat { ${code} }\n`).join("")}export function kept(user: User): User { return user; }\n`);

  test("is read as the same object with the type of that value", async () => {
    // Each is the literal, with the type its local is given in the form it stands for, and what comes before and after it.
    const cases: readonly (readonly [literal: string, type: string, before: string, after: string])[] = [
      ["{ ...user, age: user.age < limit ? user.age + 1 : user.age }", "User", "", "return next.age;"],
      ["{ ...user, age: user.age + 1, nick: undefined }", "User", "", "return next.age;"],
      ['{ ...user, nick: "a", age: 1 }', "User", "", "return next.age;"],
      ["{ ...kept(user), age: age * 2 }", "User", "", "return next.age;"],
      ["{ ...(maybe ?? user), age: age + 1 }", "User", "", "return next.age;"],
      ["{ ...maybe, age: age + 1 }", "User", "if (maybe === undefined) return 0;", "return next.age;"],
      ["{ ...state, amountCents: state.amountCents + 1 }", "PaymentState", 'if (state.status !== "paid") return 0;', "return next.amountCents;"],
    ];
    const codes = cases.flatMap(([literal, type, before, after]) => [`${before} const next = ${literal}; ${after}`, `${before} const next: ${type} = ${literal}; ${after}`]);
    const { fns, problems } = await readAll("locals-spread", codes);
    expect(problems).toEqual([]);
    const bodyOf = (i: number): unknown => plain(fns.find((f) => f.name === `f${i}`)?.body);
    for (const [i, [literal]] of cases.entries()) expect([literal, bodyOf(2 * i)]).toEqual([literal, bodyOf(2 * i + 1)]);
    expect(bodyOf(0)).toMatchObject([{ s: "let", name: "next", k: { k: "ref", name: "User" }, value: { v: "make", fields: { name: field("user", "name"), age: { v: "pick" } } } }, { s: "return", value: field("next", "age") }]);
  }, T);

  test("gives its local that type, so the next spread of it has one too", async () => {
    const { fns, problems } = await readAll("locals-spread-again", ["const next = { ...user, age: age + 1 }; const last = { ...next, age: next.age + 1 }; return last.age;"]);
    expect(problems).toEqual([]);
    const next = { s: "let", k: { k: "ref", name: "User" } };
    expect(plain(fns.find((f) => f.name === "f0")?.body)).toMatchObject([{ ...next, name: "next" }, { ...next, name: "last" }, { s: "return" }]);
  }, T);

  test("is refused where the spread doesn't say its type", async () => {
    const codes = [
      "const next = { ...user, ...user, age: age + 1 }; return age;",
      "const next = { ...user, age: age + 1, height: age }; return age;",
      "const next = { ...maybe, age: age + 1 }; return age;",
      "const next = { ...state, amountCents: age + 1 }; return age;",
      'if (state.status !== "paid") return 0; const next = { ...state, amountCents: age + 1, refunded: on }; return age;',
      "const next = { age: age + 1 }; return age;",
    ];
    // This one has the structure of a User, whatever its first field is.
    const late = "const next = { age: age + 1, ...user }; return age;";
    const { problems } = await readAll("locals-spread-refused", [...codes, late]);
    const refusal = ["this object's type isn't one of your declared types", "give it a declared type (a return type, a parameter type, or a typed variable)"];
    expect(problems.map((p) => [p.problem, p.fix])).toEqual([...codes.map(() => refusal), ["a spread after a field isn't translated yet", "put the one spread first"]]);
  }, T);
});

describe("a field set on a local's own object", () => {
  const PARAMS = "user: User, other: User, users: User[], name: string, age: Nat, below: Int, small: U32, on: boolean, stock: Record<string, Nat>";
  const functions = (bodies: readonly string[]): string => bodies.map((code, i) => `export function f${i}(${PARAMS}): User { ${code} }\n`).join("");

  test("is read as the spread form is", async () => {
    const OWN = "{ ...user, address: { ...user.address } }";
    const pairs: readonly (readonly [set: string, spread: string])[] = [
      ["const next = { ...user }; next.name = name; return next;", "let next = { ...user }; next = { ...next, name }; return next;"],
      ["let next = { ...user }; next.age = 1; (next).age = age; return next;", "let next = { ...user }; next = { ...next, age: 1 }; next = { ...next, age: age }; return next;"],
      ["const next: User = { name, age, address: { city: name, zip: age } }; next.age += 2; return next;", "let next: User = { name, age, address: { city: name, zip: age } }; next = { ...next, age: next.age + 2 }; return next;"],
      ["const next = { ...user }; next.age++; if (next.age >= 1) --next.age; return next;", "let next = { ...user }; next = { ...next, age: next.age + 1 }; if (next.age >= 1) next = { ...next, age: next.age - 1 }; return next;"],
      ["const next = { ...user }; next.nick = name; next.nick = undefined; return next;", "let next = { ...user }; next = { ...next, nick: name }; next = { ...next, nick: undefined }; return next;"],
      ["const next = { ...user }; const before = next.age; next.age = before; return next;", "let next = { ...user }; const before = next.age; next = { ...next, age: before }; return next;"],
      ["const next = { ...user }; const held = next.address; next.age = held.zip; return next;", "let next = { ...user }; const held = next.address; next = { ...next, age: held.zip }; return next;"],
      ["const next = { ...user }; if (on) next.name = name; else { next.age = age; } return next;", "let next = { ...user }; if (on) next = { ...next, name }; else { next = { ...next, age }; } return next;"],
      ["const next = { ...user }; if (on) return next; next.name = name; return next;", "let next = { ...user }; if (on) return next; next = { ...next, name }; return next;"],
      ["const next = { ...user }; for (const u of users) { next.age = u.age; if (on) return next; } return next;", "let next = { ...user }; for (const u of users) { next = { ...next, age: u.age }; if (on) return next; } return next;"],
      ["for (const u of users) { const next = { ...u }; next.name = name; return next; } return user;", "for (const u of users) { let next = { ...u }; next = { ...next, name }; return next; } return user;"],
      ["const next = { ...user }; if (on) { const next = 1; const same = next; } next.name = name; return next;", "let next = { ...user }; if (on) { const next = 1; const same = next; } next = { ...next, name }; return next;"],
      [`const next = ${OWN}; next.address.city = name; next.address.zip += 1; return next;`, `let next = ${OWN}; next = { ...next, address: { ...next.address, city: name } }; next = { ...next, address: { ...next.address, zip: next.address.zip + 1 } }; return next;`],
    ];
    const bodiesOf = async (name: string, side: 0 | 1) => {
      const { fns, problems } = await read(LOCALS, name, functions(pairs.map((pair) => pair[side])));
      expect(problems).toEqual([]);
      return pairs.map((_, i) => plain(fns.find((f) => f.name === `f${i}`)?.body));
    };
    const set = await bodiesOf("fields-set", 0);
    expect(set).toEqual(await bodiesOf("fields-spread", 1));
    expect(set[0]).toMatchObject([{ s: "let", name: "next" }, { s: "set", name: "next", value: { v: "make", fields: { name: v("name"), age: field("next", "age") } } }, { s: "return" }]);
  }, T);

  test("is refused where something else holds the object, with why", async () => {
    const CALLER = "the caller would see the change";
    const shared = (text: string) => `\`${text}\` isn't a copy, so whatever else holds the object would see the change`;
    const whole = (text: string, where = "above") => `\`${text}\` is already used as a whole value ${where}`;
    const COPY = "copy it first: const next = { ...user }";
    const NAME = "build a new object: { ...next, name }";
    const CITY = "build a new object: { ...next.address, city: ... }";
    const OWN = "const next = { ...user, address: { ...user.address } };";
    const cases: readonly (readonly [code: string, target: string, why: string, fix: string])[] = [
      ["user.name = name; return user;", "user.name", CALLER, "build a new object: { ...user, name }"],
      ["user.address.zip++; return user;", "user.address.zip", CALLER, "build a new object: { ...user.address, zip: ... }"],
      ["const next = user; next.name = name; return next;", "next.name", shared("next"), COPY],
      ["const next = copied(user); next.name = name; return next;", "next.name", shared("next"), "copy it first: const next = { ...copied(user) }"],
      ["for (const u of users) u.name = name; return user;", "u.name", shared("u"), "copy it first: const next = { ...u }"],
      ["const { address } = user; address.zip = age; return user;", "address.zip", shared("address"), "copy it first: const next = { ...address }"],
      ["const next = { ...user }; const held = next; next.name = name; return held;", "next.name", whole("next"), NAME],
      ["const next = { ...user }; const all: User[] = [next]; next.name = name; return next;", "next.name", whole("next"), NAME],
      ["const next = { ...user }; const all = users.map((u) => { return next; }); next.name = name; return next;", "next.name", whole("next"), NAME],
      ["let next = { ...user }; next = other; next.name = name; return next;", "next.name", whole("next"), NAME],
      ["const next = { ...user }; next.address = copied(next).address; return next;", "next.address", whole("next", "in the value it is given"), "build a new object: { ...next, address: ... }"],
      ["const next = { ...user }; let held = user; for (const u of users) { next.name = name; held = next; } return held;", "next.name", whole("next", "in the loop around this"), NAME],
      // A spread copies the fields, and the address in both is the one object.
      ["const next = { ...user }; next.address.city = name; return next;", "next.address.city", shared("next.address"), "copy it where `next` is declared: address: { ...user.address }"],
      ["const next = { ...user, address: other.address }; next.address.city = name; return next;", "next.address.city", shared("next.address"), "copy it where `next` is declared: address: { ...other.address }"],
      [`${OWN} const held = next.address; next.address.city = name; return next;`, "next.address.city", whole("next.address"), CITY],
      [`${OWN} next.address = other.address; next.address.city = name; return next;`, "next.address.city", whole("next.address"), CITY],
    ];
    const others: readonly (readonly [code: string, problem: string, fix: string])[] = [
      ["const next = { ...user }; next.age = small; return next;", "`next.age` is a Nat, and it is assigned a U32", "assign it a Nat"],
      ["const next = { ...user }; next.age = below; return next;", "`below` is an Int where a Nat is expected, and an Int can be negative", "test that it is 0 or more and build the Nat in TypeScript, outside the proven function"],
      ["const next: Record<string, Nat> = { ...stock }; next.apple = age; return user;", "`next.apple` is assigned here, and `next` is a map, not one of your declared types", "build a new value: { ...next, apple: ... }"],
      ["const next = { ...user }; for (let i = 0; i < next.age; i++) { next.age = i; } return next;", "the loop's bound reads `next`, and the loop assigns to it", "copy the bound into a const before the loop"],
      ["const next = { ...user }; const y = (next.age = 1); return next;", "an assignment used as a value isn't translated yet", "put the assignment on a line of its own, and use the local after it"],
    ];
    const { fns, problems } = await read(LOCALS, "fields-refused", `export function copied(user: User): User { return { ...user }; }\n${functions([...cases, ...others].map(([code]) => code))}`);
    expect(problems.map((p) => [p.problem, p.fix])).toEqual([...cases.map(([, target, why, fix]) => [`\`${target}\` is assigned here, and ${why}`, fix]), ...others.map(([, problem, fix]) => [problem, fix])]);
    expect(fns.map((f) => f.name)).toEqual(["copied", "step"]);
  }, T);
});

describe("a local Set", () => {
  const PARAMS = "names: string[], ns: Nat[], sizes: Size[], name: string, n: Nat, m: U32, i: Int, on: boolean, size: Size, level: Level";
  const STRING = { k: "string" };
  const INT = { k: "num", bend: "Int" };
  const SIZE = { k: "ref", name: "Size" };
  const LEVEL = { k: "ref", name: "Level" };
  const listOf = (k: unknown, ...items: unknown[]) => ({ v: "list", k, items });
  const held = (k: unknown, item: string, same: unknown, list = "seen") => ({ v: "over", how: "some", list: v(list), item, k, body: same });
  const joined = (k: unknown, added: unknown, list = "seen") => ({ v: "join", k, parts: [v(list), listOf(k, added)] });
  const added = (k: unknown, item: string, same: unknown, value: unknown, list = "seen") => ({ v: "pick", cond: held(k, item, same, list), yes: v(list), no: joined(k, value, list) });
  const started = (k: unknown, value: unknown = listOf(k)) => ({ s: "let", name: "seen", k: { k: "array", item: k }, value });
  const set = (value: unknown) => ({ s: "set", name: "seen", value });
  const tag = (of: unknown, type: unknown, name: string) => ({ v: "is", of, type, tags: [name] });
  /** The text of the tag of `on`, one of `first` and `last` of `type`, which goes by `name` in each case. */
  const written = (type: unknown, on: string, name: string, [first, last]: readonly [string, string]) => ({
    v: "cases", on: v(on), name, type, arms: [{ tags: [first], value: { v: "lit", k: STRING, value: first } }], otherwise: { v: "lit", k: STRING, value: last },
  });

  const bodiesOf = async (name: string, ret: string, codes: readonly string[]): Promise<readonly (readonly unknown[])[]> => {
    const { fns, problems } = await read(LOCALS, name, codes.map((code, at) => `export function f${at}(${PARAMS}): ${ret} { ${code} }\n`).join(""));
    expect(problems).toEqual([]);
    return codes.map((_, at) => (fns.find((f) => f.name === `f${at}`)?.body ?? []).map(plain));
  };

  test("is a list, and has looks for an item in it, whatever the type of the items", async () => {
    const isName = op("string.eq", v("string"), v("name"));
    const cases: readonly (readonly [type: string, of: string, k: unknown, held: unknown])[] = [
      ["string", "name", STRING, held(STRING, "string", isName)],
      ["Nat", "n", NAT, held(NAT, "nat", op("nat.eq", v("nat"), v("n")))],
      ["U32", "m", U32, held(U32, "u32", op("u32.eq", v("u32"), v("m")))],
      ["Int", "i", INT, held(INT, "int", op("int.eq", v("int"), v("i")))],
      ["Int", "n", INT, held(INT, "int", op("int.eq", v("int"), op("int.from_nat", v("n"))))],
      ["boolean", "on", BOOL, held(BOOL, "boolean", op("bool.or", op("bool.and", v("boolean"), v("on")), op("bool.and", op("bool.not", v("boolean")), op("bool.not", v("on")))))],
      ["Size", "size", SIZE, held(SIZE, "size2", op("string.eq", written(SIZE, "size2", "size3", ["large", "small"]), written(SIZE, "size", "size4", ["large", "small"])))],
      ["Size", '"small"', SIZE, held(SIZE, "size2", tag(v("size2"), SIZE, "small"))],
      ["Level", "level", LEVEL, held(LEVEL, "level2", op("string.eq", written(LEVEL, "level2", "level3", ["free", "pro"]), written(LEVEL, "level", "level4", ["free", "pro"])))],
    ];
    const bodies = await bodiesOf("set-has", "boolean", cases.map(([type, of]) => `const seen = new Set<${type}>(); return seen.has(${of});`));
    expect(bodies).toEqual(cases.map(([, , k, value]) => [started(k), { s: "return", value }]));
  }, T);

  test("add gives the local the list with the item last, where it lacks the item", async () => {
    const same = (item: string) => op("string.eq", v(item), v("name"));
    const once = set(added(STRING, "string", same("string"), v("name")));
    const [plainAdd, typed, inLoop] = await bodiesOf("set-add", "Nat", [
      "const seen = new Set<string>(); seen.add(name); return seen.size;",
      "let seen: Set<string> = new Set(); if (on) seen.add(name); return seen.size;",
      "const seen = new Set<Nat>(); for (const x of ns) { if (seen.has(x)) return x; seen.add(x); } return 0;",
    ]);
    const size = { s: "return", value: { v: "over", how: "count", list: v("seen"), k: STRING } };
    expect(plainAdd).toEqual([started(STRING), once, size]);
    expect(typed).toEqual([started(STRING), { s: "if", cond: v("on"), yes: [once], no: [] }, size]);
    expect(inLoop).toEqual([
      started(NAT),
      {
        s: "each", item: "x", k: NAT, list: v("ns"),
        body: [
          { s: "if", cond: held(NAT, "nat", op("nat.eq", v("nat"), v("x"))), yes: [{ s: "return", value: v("x") }], no: [] },
          set(added(NAT, "nat2", op("nat.eq", v("nat2"), v("x")), v("x"))),
        ],
      },
      { s: "return", value: nat(0) },
    ]);
  }, T);

  test("one started from an array drops each repeat after the first", async () => {
    const body = added(STRING, "string2", op("string.eq", v("string2"), v("string")), v("string"), "kept");
    const distinct = (list: unknown) => started(STRING, { v: "over", how: "fold", list, item: "string", k: STRING, acc: "kept", init: listOf(STRING), to: { k: "array", item: STRING }, body });
    const size = { s: "return", value: { v: "over", how: "count", list: v("seen"), k: STRING } };
    const text = (value: string) => ({ v: "lit", k: STRING, value });
    expect(await bodiesOf("set-from", "Nat", ["const seen = new Set(names); return seen.size;", 'const seen = new Set<string>(["a", name]); return seen.size;'])).toEqual([
      [distinct(v("names")), size],
      [distinct(listOf(STRING, text("a"), v("name"))), size],
    ]);
  }, T);

  test("its items are read as an array, and a loop goes over them", async () => {
    const items = { v: "join", k: STRING, parts: [v("seen")] };
    expect(await bodiesOf("set-items", "string[]", ["const seen = new Set<string>(); return [...seen];", "const seen = new Set<string>(); return Array.from(seen);", "const seen = new Set<string>(); return [name, ...seen];"])).toEqual([
      [started(STRING), { s: "return", value: items }],
      [started(STRING), { s: "return", value: v("seen") }],
      [started(STRING), { s: "return", value: { ...items, parts: [listOf(STRING, v("name")), v("seen")] } }],
    ]);
    const [over] = await bodiesOf("set-loop", "string", ["const seen = new Set<string>(); let last = name; for (const x of seen) last = x; return last;"]);
    expect(over?.[2]).toEqual({ s: "each", item: "x", k: STRING, list: v("seen"), body: [{ s: "set", name: "last", value: v("x") }] });
  }, T);

  test("forEach over an array and a loop over a copy can add to it", async () => {
    const [each, copy] = await bodiesOf("set-rounds", "Nat", [
      "const seen = new Set<string>(); names.forEach((x) => seen.add(x)); return seen.size;",
      "const seen = new Set<string>(); for (const x of [...seen]) seen.add(x); return seen.size;",
    ]);
    const add = set(added(STRING, "string", op("string.eq", v("string"), v("x")), v("x")));
    expect(each?.[1]).toEqual({ s: "each", item: "x", k: STRING, list: v("names"), body: [add] });
    expect(copy?.[1]).toEqual({ s: "each", item: "x", k: STRING, list: { v: "join", k: STRING, parts: [v("seen")] }, body: [add] });
  }, T);
});
