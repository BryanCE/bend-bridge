// How array methods, `Math.min` and `Math.max`, joined strings and `Int` arithmetic read into the host IR,
// in functions and in laws, and which forms of them are refused.
import { describe, expect, test } from "bun:test";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 60_000 };

const METHODS: Fixture = {
  file: "methods",
  imports: 'import type { Int, Nat, U32 } from "@bend-bridge/ts";\nimport type { LineItem, Role } from "./types.ts";\n',
  types: '\nexport type Role = "owner" | "editor" | "viewer";\nexport interface Team { roles: Role[] }\n',
};

const NAT = { k: "num", bend: "Nat" };
const INT = { k: "num", bend: "Int" };
const STRING = { k: "string" };
const LINE = { k: "ref", name: "LineItem" };
const ROLE = { k: "ref", name: "Role" };
const v = (name: string) => ({ v: "var", name });
const field = (of: string, name: string) => ({ v: "field", of: v(of), field: name });
const nat = (value: number) => ({ v: "lit", k: NAT, value });
const int = (value: number) => ({ v: "lit", k: INT, value });
const text = (value: string) => ({ v: "lit", k: STRING, value });
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const over = (how: string, list: unknown, item: string, k: unknown, body: unknown) => ({ v: "over", how, list, item, k, body });
const count = (list: unknown, k: unknown) => ({ v: "over", how: "count", list, k });

const { fns, laws, problems } = await read(
  METHODS,
  "methods-read",
  `
export function has_free(lines: LineItem[]): boolean { return lines.some((line) => line.priceCents === 0); }
export function all_sold(lines: readonly LineItem[]): boolean { return lines.every((line) => { return line.qty > 0; }); }
export function above(ns: Nat[], least: Nat): Nat[] { return ns.filter((n) => n > least); }
export function skus(lines: LineItem[]): string[] { return lines.map((line) => line.sku); }
export function restocked(lines: LineItem[]): LineItem[] { return lines.map((line) => ({ ...line, qty: 0 })); }
export function how_many(lines: LineItem[]): Nat { return lines.length; }
export function sold(lines: LineItem[]): Nat { const kept = lines.filter((line) => line.qty > 0); return kept.length; }
export function has_number(ns: Nat[], wanted: Nat): boolean { return ns.includes(wanted); }
export function has_text(names: string[]): boolean { return names.includes("ada"); }
export function has_owner(roles: Role[]): boolean { return roles.includes("owner"); }
export function shadows(n: Nat, rows: Nat[][]): boolean { return rows.some((n) => n.every((n) => n > 1)) && n > 2; }
export function shadows_local(ns: Nat[]): boolean { const most: Nat = 9; if (ns.some((most) => most > 1)) return true; return most > 2; }
export function reads_local(ns: Nat[]): boolean { let least: Nat = 1; least = 2; return ns.some((n) => n < least); }
export function lower(a: Nat, b: Nat): Nat { return Math.min(a, b); }
export function capped(a: Nat): Nat { return Math.max(1, Math.min(a, 100)); }
export function full(first: string, last: string): string { return \`\${first} \${last}\`; }
export function greeting(name: string): string { return \`Hi \${name}!\`; }
export function wrapped(name: string): string { return \`\${name}\`; }
export function joined(first: string, last: string): string { let all = first + " " + last; all += "!"; return all; }
export function change(a: Int, b: Int): Int { return a - b; }
export function sums(a: Int, b: Int): Int { return -(a + b); }
export function product(a: Int, b: Int): Int { if (a < 100 && a > -100 && b < 100 && b > -100) return a * b; return -1; }
export function less(a: Int, b: Int): boolean { return a < b; }
export function overdrawn(balance: Int): boolean { const floor = -50; return balance <= floor || balance === LOWEST; }
export function moved(a: Int): Int { let at = a; at++; at -= 2; return at; }
const LOWEST = -500;
`,
  `import { eq, implies, law, type Int, type Nat } from "@bend-bridge/ts";
import { above, change, full, lower } from "./methods.ts";
export const counts = law((ns: Nat[]) => eq(ns.length, above(ns, 0).length));
export const bounded = law((ns: Nat[], most: Nat) => implies(ns.every((n) => n > most), () => eq(ns.map((n) => n + 1), ns.map((n) => n + 1))));
export const lowest = law((a: Nat, b: Nat) => eq(Math.min(a, b), lower(a, b)));
export const joins = law((a: string, b: string) => eq(a + " " + b, full(a, b)));
export const signed = law((a: Int) => eq(-a, change(0, a)));
export const below = law((a: Int) => implies(a === -1, () => eq(-1, a)));
`,
);
const returned = (name: string): unknown => {
  const last = fns.find((f) => f.name === name)?.body.at(-1);
  return last?.s === "return" ? plain(last.value) : undefined;
};
const lawOf = (name: string): unknown => plain(laws.find((l) => l.name === name));

test("nothing is refused", () => {
  expect(problems).toEqual([]);
});

describe("array methods", () => {
  test("some and every: whether the callback holds, from an expression or a single return", () => {
    expect(returned("has_free")).toEqual(over("some", v("lines"), "line", LINE, op("nat.eq", field("line", "priceCents"), nat(0))));
    expect(returned("all_sold")).toEqual(over("every", v("lines"), "line", LINE, op("nat.gt", field("line", "qty"), nat(0))));
  });

  test("filter, with a callback that reads a parameter", () => {
    expect(returned("above")).toEqual(over("filter", v("ns"), "n", NAT, op("nat.gt", v("n"), v("least"))));
  });

  test("map: the callback's own type, and an object literal of the type its place expects", () => {
    expect(returned("skus")).toEqual({ ...over("map", v("lines"), "line", LINE, field("line", "sku")), to: STRING });
    const line = { v: "make", type: LINE, fields: { sku: field("line", "sku"), priceCents: field("line", "priceCents"), qty: nat(0) } };
    expect(returned("restocked")).toMatchObject({ ...over("map", v("lines"), "line", LINE, line), to: LINE });
  });

  test("length counts the items of any array", () => {
    expect(returned("how_many")).toEqual(count(v("lines"), LINE));
    expect(returned("sold")).toEqual(count(v("kept"), LINE));
  });

  test("includes compares each item with the value: a number, a string, or a tag", () => {
    expect(returned("has_number")).toEqual(over("some", v("ns"), "nat", NAT, op("nat.eq", v("nat"), v("wanted"))));
    expect(returned("has_text")).toEqual(over("some", v("names"), "string", STRING, op("string.eq", v("string"), text("ada"))));
    expect(returned("has_owner")).toEqual(over("some", v("roles"), "role", ROLE, { v: "is", of: v("role"), type: ROLE, tags: ["owner"] }));
  });

  test("an item that shadows a parameter, a local or another item gets a name of its own", () => {
    const inner = over("every", v("n2"), "n3", NAT, op("nat.gt", v("n3"), nat(1)));
    expect(returned("shadows")).toEqual(op("bool.and", over("some", v("rows"), "n2", { k: "array", item: NAT }, inner), op("nat.gt", v("n"), nat(2))));
    expect(returned("shadows_local")).toEqual(op("nat.gt", v("most"), nat(2)));
    expect(plain(fns.find((f) => f.name === "shadows_local")?.body[1])).toMatchObject({ s: "if", cond: over("some", v("ns"), "most2", NAT, op("nat.gt", v("most2"), nat(1))) });
  });

  test("a callback reads a local", () => {
    expect(returned("reads_local")).toEqual(over("some", v("ns"), "n", NAT, op("nat.lt", v("n"), v("least"))));
  });
});

test("Math.min and Math.max, one inside the other", () => {
  expect(returned("lower")).toEqual(op("nat.min", v("a"), v("b")));
  expect(returned("capped")).toEqual(op("nat.max", nat(1), op("nat.min", v("a"), nat(100))));
});

test("strings are joined from left to right, by a template or by +", () => {
  const concat = (a: unknown, b: unknown) => op("string.concat", a, b);
  const both = concat(concat(v("first"), text(" ")), v("last"));
  expect(returned("full")).toEqual(both);
  expect(returned("greeting")).toEqual(concat(concat(text("Hi "), v("name")), text("!")));
  expect(returned("wrapped")).toEqual(v("name"));
  expect(plain(fns.find((f) => f.name === "joined")?.body)).toEqual([{ s: "let", name: "all", k: STRING, value: both }, { s: "set", name: "all", value: concat(v("all"), text("!")) }, { s: "return", value: v("all") }]);
});

test("Int arithmetic, comparisons and negative literals", () => {
  expect(returned("change")).toEqual(op("int.sub", v("a"), v("b")));
  expect(returned("sums")).toEqual(op("int.neg", op("int.add", v("a"), v("b"))));
  expect(returned("product")).toEqual(int(-1));
  expect(returned("less")).toEqual(op("int.lt", v("a"), v("b")));
  expect(returned("overdrawn")).toEqual(op("bool.or", op("int.le", v("balance"), v("floor")), op("int.eq", v("balance"), int(-500))));
  expect(plain(fns.find((f) => f.name === "moved")?.body)).toEqual([
    { s: "let", name: "at", k: INT, value: v("a") },
    { s: "set", name: "at", value: op("int.add", v("at"), int(1)) },
    { s: "set", name: "at", value: op("int.sub", v("at"), int(2)) },
    { s: "return", value: v("at") },
  ]);
});

test("a law's sides and conditions take the same forms, and the law has their type", () => {
  const LIST = { k: "array", item: NAT };
  const up = (item: string) => ({ ...over("map", v("ns"), item, NAT, op("nat.add", v(item), nat(1))), to: NAT });
  expect(lawOf("counts")).toMatchObject({ lhs: count(v("ns"), NAT), k: NAT });
  expect(lawOf("bounded")).toMatchObject({ given: [over("every", v("ns"), "n", NAT, op("nat.gt", v("n"), v("most")))], lhs: up("n2"), rhs: up("n3"), k: LIST });
  expect(lawOf("lowest")).toMatchObject({ lhs: op("nat.min", v("a"), v("b")), k: NAT });
  expect(lawOf("joins")).toMatchObject({ lhs: op("string.concat", op("string.concat", v("a"), text(" ")), v("b")), k: STRING });
  expect(lawOf("signed")).toMatchObject({ lhs: op("int.neg", v("a")), k: INT });
  expect(lawOf("below")).toMatchObject({ given: [op("int.eq", v("a"), int(-1))], lhs: int(-1), rhs: v("a"), k: INT });
});

test("every form Bend can't keep is refused, with its fix", async () => {
  const WRITE = "write the callback as (x) => <expression>";
  const OUTSIDE = "compute it outside the proven function and pass the result in";
  const CONVERT = "convert it outside the proven function";
  const APART = "keep the two apart: bend-ts has no conversion yet";
  const LOOP = "write a for...of loop";
  const SAME = "compare two values of the same type";
  const nested = (form: string) => `write ${form}(a, b) on two Nat values, one inside another for more`;
  const units = (value: string) => `\`${value}\` isn't translated: JavaScript counts a string's UTF-16 units, and Bend counts its characters`;
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["return ns.some((n, i) => n > i);", "a callback with an index parameter isn't translated yet", WRITE],
    ["return ns.some((n) => { const twice = n + n; return twice > 2; });", "a callback with more than a `return` in its body isn't translated yet", WRITE],
    ["return ns.some(positive);", "a function passed by name (`positive`) isn't translated yet", WRITE],
    ["return ns.some(function (n) { return n > 1; });", "a callback that isn't an arrow function isn't translated yet", WRITE],
    ["return ns.some(async (n) => n > 1);", "an async callback isn't translated yet", WRITE],
    ["return ns.some(() => on);", "a callback that doesn't take the item isn't translated yet", WRITE],
    ["return lines.some(({ qty }) => qty > 1);", "a callback parameter that isn't a plain name isn't translated yet", WRITE],
    ["return ns.some((n) => n);", "`n` is used as a condition, and it is a Nat, not a boolean", "write the comparison, e.g. `amount !== 0`"],
    ["return ns.reduce((sum, n) => sum + n, 0) > 1;", "`reduce` on an array isn't translated yet", LOOP],
    ["const one = ns.find((n) => n > 1); return on;", "`find` on an array isn't translated yet", LOOP],
    ["const sorted = ns.sort(); return on;", "`sort` on an array isn't translated yet", OUTSIDE],
    ["ns.push(1); return on;", "`push` on an array isn't translated yet", OUTSIDE],
    ["return ns[0] === 1;", "indexing (`x[i]`) isn't translated yet", "read a named field, or loop over the array with `for (const x of xs)`"],
    ["return ns.includes(1, 2);", "`includes` is translated only with one argument, and it is given 2", "write `xs.includes(x)`"],
    ["return roles.includes(role);", "`includes` compares two values of the union type Role", "compare each against a literal"],
    ["return Math.min(a, b, 1) > 0;", "Math.min is translated only as Math.min(a, b), and it is given 3 argument(s)", nested("Math.min")],
    ["return Math.max(a) > 0;", "Math.max is translated only as Math.max(a, b), and it is given 1 argument(s)", nested("Math.max")],
    ["return Math.max(i, 0) > 0;", "Math.max on Int isn't translated yet (only Math.max(a, b) on two Nat values is)", nested("Math.max")],
    ["const label = `${name}: ${a}`; return on;", "`a` is a Nat in a template string, and only a string can be joined", CONVERT],
    ["const label = name + 1; return on;", "+ joins a string and a Nat, and only two strings can be joined", CONVERT],
    ["const label = a + name; return on;", "+ joins a Nat and a string, and only two strings can be joined", CONVERT],
    ["return name.length > 1;", units("name.length"), OUTSIDE],
    ["return role.length > 1;", units("role.length"), OUTSIDE],
    ["return i + a > 0;", "+ mixes Int and Nat", APART],
    ["return a - i > 0;", "- mixes Nat and Int", APART],
    ["return i < a;", "< mixes Int and Nat", APART],
    ["return ns.includes(i);", "`includes` mixes Nat and Int", APART],
    ["return ns.includes(small);", "`includes` compares a Nat with a U32", SAME],
  ];
  const params = "a: Nat, b: Nat, i: Int, small: U32, name: string, on: boolean, ns: Nat[], lines: LineItem[], role: Role, roles: Role[]";
  const refused = await read(METHODS, "methods-refused", `const positive = (n: Nat): boolean => n > 0;\n${cases.map(([code], at) => `export function f${at}(${params}): boolean { ${code} }\n`).join("")}`);
  expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  expect(refused.fns.map((f) => f.name)).toEqual(["step"]);
}, T);

test("a law that says an Int equals a Nat is refused", async () => {
  const refused = await read(METHODS, "methods-mixed-law", "export function same(a: Int): Int { return a; }\n", 'import { eq, law, type Int, type Nat } from "@bend-bridge/ts";\nimport { same } from "./methods.ts";\nexport const mixed = law((a: Int, b: Nat) => eq(same(a), b + 0));\n');
  expect(refused.problems).toEqual([{ where: "src/methods.laws.ts:3", problem: "eq mixes Int and Nat", fix: "keep the two apart: bend-ts has no conversion yet" }]);
}, T);
