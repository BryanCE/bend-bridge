// How the methods that search an array, and those that count from its end, read into the host IR, by every type of item and from either end, and which forms of them are refused.
import { describe, expect, test } from "bun:test";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 600_000 };

const SEARCH: Fixture = {
  file: "search",
  imports: 'import type { Int, Nat, U32 } from "@bend-bridge/ts";\nimport type { LineItem, Role } from "./types.ts";\n',
  types: '\nexport type Role = "owner" | "editor" | "viewer";\n',
};

const PARAMS = "flags: boolean[], on: boolean, ns: Nat[], is: Int[], us: U32[], names: string[], roles: Role[], role: Role, lines: LineItem[], gaps: (string | undefined)[], name: string, note: string | undefined, a: Nat, small: U32";

const functions = (cases: readonly (readonly [ret: string, code: string, ...expected: unknown[]])[]): string =>
  cases.map(([ret, code], i) => `export function f${i}(${PARAMS}): ${ret} { return ${code}; }\n`).join("");

const NAT = { k: "num", bend: "Nat" };
const INT = { k: "num", bend: "Int" };
const U32 = { k: "num", bend: "U32" };
const BOOL = { k: "bool" };
const STRING = { k: "string" };
const ROLE = { k: "ref", name: "Role" };
const v = (name: string) => ({ v: "var", name });
const lit = (k: unknown, value: unknown) => ({ v: "lit", k, value });
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const over = (how: string, list: unknown, item: string, k: unknown, body: unknown) => ({ v: "over", how, list, item, k, body });
const reverse = (list: unknown) => ({ v: "reverse", list });
const isOwner = { v: "is", of: v("role2"), type: ROLE, tags: ["owner"] };

/** The position from the start of `list` that `found`, one in its items last first, is. */
const fromStart = (list: unknown, k: unknown, found: unknown) => ({
  v: "bind",
  name: "place",
  k: INT,
  value: found,
  body: {
    v: "pick",
    cond: op("int.eq", v("place"), lit(INT, -1)),
    yes: lit(INT, -1),
    no: op("int.sub", op("int.sub", op("int.from_nat", { v: "over", how: "count", list, k }), lit(INT, 1)), v("place")),
  },
});

/** Each of `cases` reads as its value. */
const readsAs = async (name: string, cases: readonly (readonly [ret: string, code: string, value: unknown])[]): Promise<void> => {
  const { fns, problems } = await read(SEARCH, name, functions(cases));
  expect(problems).toEqual([]);
  for (const [i, [, code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, [{ s: "return", value }]]);
};

describe("includes and indexOf", () => {
  test("compare each item as === does, whatever its type", async () => {
    const present = { v: "when", of: v("string"), name: "string2", some: op("string.eq", v("string2"), v("name")), none: lit(BOOL, false) };
    const same = op("bool.or", op("bool.and", v("boolean"), v("on")), op("bool.and", op("bool.not", v("boolean")), op("bool.not", v("on"))));
    await readsAs("search-types", [
      ["boolean", "flags.includes(true)", over("some", v("flags"), "boolean", BOOL, v("boolean"))],
      ["boolean", "flags.includes(false)", over("some", v("flags"), "boolean", BOOL, op("bool.not", v("boolean")))],
      ["boolean", "flags.includes(on)", over("some", v("flags"), "boolean", BOOL, same)],
      ["Int", "flags.indexOf(true)", over("findIndex", v("flags"), "boolean", BOOL, v("boolean"))],
      ["boolean", "ns.includes(a)", over("some", v("ns"), "nat", NAT, op("nat.eq", v("nat"), v("a")))],
      ["Int", "us.indexOf(small)", over("findIndex", v("us"), "u32", U32, op("u32.eq", v("u32"), v("small")))],
      ["boolean", "is.includes(a)", over("some", v("is"), "int", INT, op("int.eq", v("int"), op("int.from_nat", v("a"))))],
      ["Int", 'names.indexOf("ada")', over("findIndex", v("names"), "string", STRING, op("string.eq", v("string"), lit(STRING, "ada")))],
      ["boolean", 'roles.includes("owner")', over("some", v("roles"), "role2", ROLE, isOwner)],
      ["boolean", "gaps.includes(name)", over("some", v("gaps"), "string", { k: "maybe", inner: STRING, style: "undefined" }, present)],
    ]);
  }, T);
});

describe("a search from the end", () => {
  test("findLast is find over the items last first", async () => {
    const above = over("find", reverse(v("ns")), "x", NAT, op("nat.gt", v("x"), lit(NAT, 10)));
    await readsAs("search-find-last", [
      ["Nat | undefined", "ns.findLast((x) => x > 10)", above],
      ["Nat | undefined", "[...ns].findLast((x) => { return x > 10; })", above],
      ["Nat", "ns.findLast((x) => x > 10) ?? 0", { v: "when", of: above, name: "nat", some: v("nat"), none: lit(NAT, 0) }],
    ]);
  }, T);

  test("findLastIndex and lastIndexOf give a position from the start, and -1 where nothing is found", async () => {
    const equal = over("findIndex", reverse(v("ns")), "nat", NAT, op("nat.eq", v("nat"), v("a")));
    const big = over("filter", v("ns"), "n", NAT, op("nat.gt", v("n"), lit(NAT, 1)));
    await readsAs("search-last-position", [
      ["Int", "ns.findLastIndex((x) => x > a)", fromStart(v("ns"), NAT, over("findIndex", reverse(v("ns")), "x", NAT, op("nat.gt", v("x"), v("a"))))],
      ["Int", "ns.lastIndexOf(a)", fromStart(v("ns"), NAT, equal)],
      ["Int", "[...ns].lastIndexOf(a)", fromStart(v("ns"), NAT, equal)],
      ["Int", "flags.lastIndexOf(true)", fromStart(v("flags"), BOOL, over("findIndex", reverse(v("flags")), "boolean", BOOL, v("boolean")))],
      ["Int", 'roles.lastIndexOf("owner")', fromStart(v("roles"), ROLE, over("findIndex", reverse(v("roles")), "role2", ROLE, isOwner))],
      ["Int", "ns.filter((n) => n > 1).lastIndexOf(a)", { v: "bind", name: "nat[]", k: { k: "array", item: NAT }, value: big, body: fromStart(v("nat[]"), NAT, over("findIndex", reverse(v("nat[]")), "nat", NAT, op("nat.eq", v("nat"), v("a")))) }],
    ]);
  }, T);
});

test("a search by position, by an index from the end, or for what === doesn't compare is refused", async () => {
  const INDEX = ["the index here counts from the start, and this reads the list from the end", "use findIndex on a reversed copy, or a loop"] as const;
  const WRITE = "write the callback as (x) => <expression>";
  const one = (method: string) => [`\`${method}\` is translated only with one argument, and it is given 2`, `write \`xs.${method}(x)\``] as const;
  const noLines = (method: string) => [`\`${method}\` on LineItem isn't translated yet (only Nat, U32, Int and string are, and boolean with === and !==)`, "compare Nat, U32, Int or string values, or branch on a tag"] as const;
  const cases: readonly (readonly [ret: string, code: string, problem: string, fix: string])[] = [
    ["Nat | undefined", "ns.findLast((x, i) => x > i)", ...INDEX],
    ["Int", "ns.findLastIndex((x, i) => x > i)", ...INDEX],
    ["Int", "ns.findLastIndex((x, i, all) => x > i)", "a callback that takes the array itself isn't translated yet", "read the array by its own name"],
    ["Int", "ns.findLastIndex((x) => x > 1, on)", "`findLastIndex` is translated only with one argument, and it is given 2", WRITE],
    ["Int", "ns.indexOf(a, 2)", ...one("indexOf")],
    ["Int", "ns.lastIndexOf(a, 2)", ...one("lastIndexOf")],
    ["boolean", "ns.includes(a, 2)", ...one("includes")],
    ["Int", "lines.lastIndexOf(lines[0] ?? { sku: name, priceCents: a, qty: a })", ...noLines("lastIndexOf")],
    ["Int", "ns.lastIndexOf(small)", "`lastIndexOf` compares a Nat with a U32", "compare two values of the same type"],
    ["boolean", "gaps.includes(note)", "`gaps.includes(note)` compares two values that may both be absent", "look for a value that is never absent, or test the items with `some` or `findIndex`"],
  ];
  const refused = await read(SEARCH, "search-refused", functions(cases));
  expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, , problem, fix]) => [problem, fix]));
}, T);

describe("slice by a position from the end", () => {
  const count = { v: "over", how: "count", list: v("ns"), k: NAT };
  /** `ns.length - back`, or 0 where `ns` is shorter. */
  const back = (places: number) => ({ v: "pick", cond: op("nat.ge", count, lit(NAT, places)), yes: op("nat.sub", count, lit(NAT, places)), no: lit(NAT, 0) });
  const slice = (from: unknown, to?: unknown) => ({ v: "slice", list: v("ns"), from, ...(to === undefined ? {} : { to }) });

  test("a negative literal is that many places back from the length, and the start of an array that is shorter", async () => {
    await readsAs("search-slice-back", [
      ["Nat[]", "ns.slice(0, -1)", slice(lit(NAT, 0), back(1))],
      ["Nat[]", "ns.slice(-2)", slice(back(2))],
      ["Nat[]", "ns.slice(1, -1)", slice(lit(NAT, 1), back(1))],
      ["Nat[]", "ns.slice(-3, -1)", slice(back(3), back(1))],
    ]);
  }, T);

  test("an array that nothing holds is named inside the expression, and computed once", async () => {
    const some = { v: "over", how: "filter", list: v("ns"), item: "n", k: NAT, body: op("nat.gt", v("n"), lit(NAT, 1)) };
    const NATS = { k: "array", item: NAT };
    const held = { v: "over", how: "count", list: v("nat[]"), k: NAT };
    const once = (value: unknown, body: unknown) => ({ v: "bind", name: "nat[]", k: NATS, value, body });
    const fromEnd = (places: number, none: unknown) => ({ v: "pick", cond: op("nat.ge", held, lit(NAT, places)), yes: op("nat.sub", held, lit(NAT, places)), no: none });
    await readsAs("search-slice-once", [
      ["Nat[]", "ns.filter((n) => n > 1).slice(0, -1)", once(some, { v: "slice", list: v("nat[]"), from: lit(NAT, 0), to: fromEnd(1, lit(NAT, 0)) })],
      ["Nat | undefined", "ns.filter((n) => n > 1).at(-2)", once(some, { ...fromEnd(2, { v: "none", k: { k: "maybe", inner: NAT, style: "undefined" } }), yes: { v: "at", list: v("nat[]"), index: op("nat.sub", held, lit(NAT, 2)) } })],
      ["Nat[]", "ns.filter((n) => n > 1).slice(1)", { v: "slice", list: some, from: lit(NAT, 1) }],
    ]);
  }, T);

  test("one that isn't a literal is refused, and so is one of a string", async () => {
    const written = (places: string) => [`\`-${places}\` counts back from the end by a number that isn't written out`, `write a literal, e.g. \`xs.slice(0, -1)\`, or a guarded subtraction: \`xs.length >= ${places} ? xs.length - ${places} : 0\``] as const;
    const cases: readonly (readonly [ret: string, code: string, problem: string, fix: string])[] = [
      ["Nat[]", "ns.slice(0, -a)", ...written("a")],
      ["Nat[]", "ns.slice(-ns.length)", ...written("ns.length")],
      ["string", "name.slice(0, -1)", "`name.slice(0, -1)` reads a string by UTF-16 position, and Bend has characters", 'test s.startsWith("...") first and slice by that length, or compute it outside'],
    ];
    const refused = await read(SEARCH, "search-slice-refused", functions(cases));
    expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, , problem, fix]) => [problem, fix]));
  }, T);
});
