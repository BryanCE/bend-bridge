// How array methods, items by position, `Math.min` and `Math.max`, joined strings and `Int` arithmetic read into the host IR,
// in functions and in laws, and which forms of them are refused.
import { describe, expect, test } from "bun:test";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 60_000 };

const METHODS: Fixture = {
  file: "methods",
  imports: 'import type { Int, Nat, U32 } from "@bend-bridge/ts";\nimport type { LineItem, Role, Team } from "./types.ts";\n',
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
const orUndefined = (inner: unknown) => ({ k: "maybe", inner, style: "undefined" });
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
export function free_line(lines: LineItem[]): LineItem | undefined { return lines.find((line) => line.priceCents === 0); }
export function free_at(lines: LineItem[]): Int { return lines.findIndex((line) => line.priceCents === 0); }
export function has_above(ns: Nat[], least: Nat): boolean { return ns.findIndex((n) => { return n > least; }) !== -1; }
export function number_at(ns: Nat[], wanted: Nat): Int { return ns.indexOf(wanted); }
export function text_at(names: string[]): Int { return names.indexOf("ada"); }
export function owner_at(roles: Role[]): Int { return roles.indexOf("owner"); }
export function nat_among(is: Int[], wanted: Nat): Int { return is.indexOf(wanted); }
export function all_rows(rows: Nat[][]): Nat[] { return rows.flat(); }
export function all_rows_by_1(rows: readonly (readonly Nat[])[]): Nat[] { return rows.flat(1); }
export function all_deep(blocks: Nat[][][]): Nat[] { return blocks.flat().flat(); }
export function all_roles(teams: Team[]): Role[] { return teams.flatMap((team) => team.roles); }
export function all_roles_by_map(teams: Team[]): Role[] { return teams.map((team) => team.roles).flat(); }
export function doubled(ns: Nat[]): Nat[] { return ns.flatMap((n) => { return [n, n]; }); }
export function kept(ns: Nat[]): Nat[] { return ns.flatMap((n) => (n > 1 ? [n] : [])); }
export function row_count(rows: Nat[][]): Nat { const all = rows.flatMap((row) => row); return all.length; }
export function flat_if_there(rows: Nat[][] | undefined): Nat[] | undefined { return rows?.flat(); }
export function flipped(ns: readonly Nat[]): Nat[] { return ns.toReversed(); }
export function flipped_skus(lines: LineItem[]): string { return lines.toReversed().map((line) => line.sku).join(" "); }
export function first_above(ns: Nat[], least: Nat): Nat { return ns.find((n) => { return n > least; }) ?? 0; }
export function free_sku(lines: LineItem[]): string | undefined { return lines.find((line) => line.priceCents === 0)?.sku; }
export function found(lines: LineItem[]): Nat { const line = lines.find((line) => line.qty > 0); if (line === undefined) return 0; return line.qty; }
export function most(ns: Nat[]): Nat { return ns.reduce((acc, n) => Math.max(acc, n), 0); }
export function most_sold(lines: LineItem[], least: Nat): Nat { return lines.reduce((acc, line) => { return Math.max(acc, line.qty); }, least); }
export function last_int(is: Int[]): Int { return is.reduce((acc, i) => i, 0); }
export function int_of_nats(ns: Nat[]): Int { return ns.reduce((acc, n) => n, -1); }
export function all_skus(lines: LineItem[]): string { return lines.reduce((acc, line) => acc + line.sku, ""); }
export function turned(ns: Nat[]): Nat[] { return ns.reduce<Nat[]>((acc, n) => [n, ...acc], []); }
export function last_of(ns: Nat[]): Nat | undefined { return ns.reduce<Nat | undefined>((acc, n) => n, undefined); }
export function shadows_acc(acc: Nat, n: Nat, ns: Nat[]): boolean { return ns.reduce((acc, n) => Math.min(acc, n), acc) > n; }
export function some_at(ns: Nat[]): boolean { return ns.some((n, i) => n > i); }
export function every_at(ns: Nat[]): boolean { return ns.every((n, i) => { return n > i; }); }
export function filter_at(ns: Nat[], i: Nat): Nat[] { return ns.filter((n, i) => n > i); }
export function find_at(ns: Nat[]): Nat | undefined { return ns.find((n, i) => n > i); }
export function find_index_at(ns: Nat[]): Int { return ns.findIndex((n, i) => n > i); }
export function map_at(ns: Nat[]): Nat[] { return ns.map((_, i) => i); }
export function flat_map_at(rows: Nat[][]): Nat[] { return rows.flatMap((row, i) => [i, ...row]); }
export function reduce_at(ns: Nat[]): Nat { return ns.reduce((acc, n, i) => Math.max(acc, i), 0); }
export function item_at(ns: Nat[], i: Nat): Nat | undefined { return ns[i]; }
export function item_by_method(ns: readonly Nat[], i: Nat): Nat | undefined { return ns.at(i + 1); }
export function or_zero(ns: Nat[]): Nat { return ns[0] ?? 0; }
export function first_sku(lines: LineItem[]): string | undefined { return lines[0]?.sku; }
export function of_field(team: Team): Role | undefined { return team.roles[0]; }
export function held(lines: LineItem[]): Nat { const first = lines[0]; if (first === undefined) return 0; return first.qty; }
export function tested(ns: Nat[], i: Nat): Nat { return ns[i] === undefined ? 0 : ns[i] + 1; }
export function tested_first(lines: LineItem[]): Nat { return lines[0] !== undefined ? lines[0].qty : 0; }
export function last(ns: Nat[]): Nat | undefined { return ns[ns.length - 1]; }
export function last_by_method(ns: Nat[]): Nat | undefined { return ns.at(-1); }
export function last_written_out(ns: Nat[]): Nat | undefined { return ns.length >= 1 ? ns.at(ns.length - 1) : undefined; }
export function third_last(team: Team): Role | undefined { return team.roles[(team.roles).length - 3]; }
export function third_last_by_method(team: Team): Role | undefined { return team.roles.at(-3); }
export function third_last_written_out(team: Team): Role | undefined { return team.roles.length >= 3 ? team.roles.at(team.roles.length - 3) : undefined; }
export function last_or_zero(ns: Nat[]): Nat { return ns[ns.length - 1] ?? 0; }
export function last_guarded(ns: Nat[], n: Nat): Nat | undefined { if (ns.length >= n) return ns[ns.length - n]; return undefined; }
export function after(ns: Nat[], i: Nat): Nat[] { return ns.slice(i); }
export function between(ns: Nat[], i: Nat): Nat[] { if (i < 1) return []; return ns.slice(1, i); }
export function rest_count(lines: LineItem[]): Nat { return lines.slice(1).length; }
export function in_part(ns: Nat[], i: Nat): Nat | undefined { return ns.slice(1)[i]; }
export function two(ns: Nat[]): Nat | undefined { const [a, b] = ns; return b; }
export function others(lines: LineItem[]): LineItem[] { const [first, ...rest] = lines; return rest; }
export function given([a]: Nat[]): Nat | undefined { return a; }
export function lower(a: Nat, b: Nat): Nat { return Math.min(a, b); }
export function capped(a: Nat): Nat { return Math.max(1, Math.min(a, 100)); }
export function full(first: string, last: string): string { return \`\${first} \${last}\`; }
export function greeting(name: string): string { return \`Hi \${name}!\`; }
export function wrapped(name: string): string { return \`\${name}\`; }
export function joined(first: string, last: string): string { let all = first + " " + last; all += "!"; return all; }
export function starts(name: string, part: string): boolean { return name.startsWith(part); }
export function ends(first: string, last: string): boolean { return (first + last).endsWith("!"); }
export function holds(name: string, names: string[]): boolean { return name.includes("a") && names.includes("a"); }
export function nick_starts(nick: string | undefined, part: string): boolean | undefined { return nick?.startsWith(part); }
export function listed(names: string[], between: string): string { return names.join(between); }
export function commas(names: readonly string[]): string { return names.join(); }
export function skus_listed(lines: LineItem[]): string { return lines.map((line) => line.sku).join(" "); }
export function nicks(names: string[] | undefined): string | undefined { return names?.join("-"); }
export function empty(s: string): boolean { return s === ""; }
export function empty_is_0(s: string): boolean { return s.length === 0; }
export function empty_below_1(s: string): boolean { return s.length < 1; }
export function empty_0_is(s: string): boolean { return 0 === s.length; }
export function filled(s: string): boolean { return s !== ""; }
export function filled_not_0(s: string): boolean { return s.length !== 0; }
export function filled_above_0(s: string): boolean { return s.length > 0; }
export function filled_from_1(s: string): boolean { return s.length >= 1; }
export function filled_0_below(s: string): boolean { return 0 < s.length; }
export function filled_sku(line: LineItem): boolean { return (line.sku.length) > 0; }
export function none_left(lines: LineItem[]): boolean { return lines.length === 0; }
export function change(a: Int, b: Int): Int { return a - b; }
export function sums(a: Int, b: Int): Int { return -(a + b); }
export function product(a: Int, b: Int): Int { if (a < 100 && a > -100 && b < 100 && b > -100) return a * b; return -1; }
export function less(a: Int, b: Int): boolean { return a < b; }
export function overdrawn(balance: Int): boolean { const floor = -50; return balance <= floor || balance === LOWEST; }
export function moved(a: Int): Int { let at = a; at++; at -= 2; return at; }
const LOWEST = -500;
`,
  `import { eq, implies, law, type Int, type Nat } from "@bend-bridge/ts";
import { above, after, all_rows, change, empty, full, last, listed, lower, most } from "./methods.ts";
export const counts = law((ns: Nat[]) => eq(ns.length, above(ns, 0).length));
export const bounded = law((ns: Nat[], most: Nat) => implies(ns.every((n) => n > most), () => eq(ns.map((n) => n + 1), ns.map((n) => n + 1))));
export const lowest = law((a: Nat, b: Nat) => eq(Math.min(a, b), lower(a, b)));
export const joins = law((a: string, b: string) => eq(a + " " + b, full(a, b)));
export const same_listed = law((names: string[]) => eq(names.join(","), listed(names, ",")));
export const starts_with_first = law((a: string, b: string) => eq((a + b).startsWith(a), true));
export const empty_has_no_length = law((s: string) => implies(s.length === 0, () => eq(s.length < 1, empty(s))));
export const signed = law((a: Int) => eq(-a, change(0, a)));
export const same_item = law((ns: Nat[], i: Nat) => eq(ns[i], ns.at(i)));
export const same_last = law((ns: Nat[]) => eq(ns[ns.length - 1], last(ns)));
export const same_part = law((ns: Nat[], i: Nat) => eq(ns.slice(i), after(ns, i)));
export const same_most = law((ns: Nat[]) => eq(ns.reduce((acc, n) => Math.max(acc, n), 0), most(ns)));
export const same_found = law((ns: Nat[]) => eq(ns.find((n) => n > 1), ns.find((n) => n > 1)));
export const same_rows = law((rows: Nat[][]) => eq(rows.flatMap((row) => row), all_rows(rows)));
export const same_positions = law((ns: Nat[]) => eq(ns.map((n, i) => i), ns.map((n, i) => i)));
export const same_place = law((ns: Nat[], n: Nat) => eq(ns.indexOf(n), ns.findIndex((x) => x === n)));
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

test("a callback's parameter after the item is the item's position", () => {
  const above = (index: string) => op("nat.gt", v("n"), v(index));
  const at = (how: string, index: string, body: unknown, item = "n") => ({ ...over(how, v("ns"), item, NAT, body), index });
  expect(returned("some_at")).toEqual(at("some", "i", above("i")));
  expect(returned("every_at")).toEqual(at("every", "i", above("i")));
  expect(returned("filter_at")).toEqual(at("filter", "i2", above("i2")));
  expect(returned("find_at")).toEqual(at("find", "i", above("i")));
  expect(returned("find_index_at")).toEqual(at("findIndex", "i", above("i")));
  expect(returned("map_at")).toEqual({ ...at("map", "i", v("i"), "_"), to: NAT });
  expect(returned("reduce_at")).toEqual({ ...at("fold", "i", op("nat.max", v("acc"), v("i"))), acc: "acc", init: nat(0), to: NAT });
  expect(returned("flat_map_at")).toMatchObject({ v: "flat", list: { v: "over", how: "map", item: "row", index: "i" } });
  expect(lawOf("same_positions")).toMatchObject({ lhs: { how: "map", item: "n", index: "i", body: v("i") }, k: { k: "array", item: NAT } });
});

describe("an array literal where its place expects no type", () => {
  const PARAMS = "a: Nat, b: Nat, i: Int, name: string, ns: Nat[], lines: LineItem[]";
  const readAll = (name: string, bodies: readonly (readonly [ret: string, code: string, ...unknown[]])[]) =>
    read(METHODS, name, bodies.map(([type, code], at) => `export function f${at}(${PARAMS}): ${type} { ${code} }\n`).join(""));
  const list = (k: unknown, ...items: unknown[]) => ({ v: "list", k, items });
  const join = (k: unknown, ...parts: unknown[]) => ({ v: "join", k, parts });
  const ret = (value: unknown) => ({ s: "return", value });
  const AB = list(NAT, v("a"), v("b"));

  test("has the type TypeScript gives it, and a copy that of the array it copies", async () => {
    const skuOf = over("map", v("lines"), "line", LINE, field("line", "sku"));
    const forms: readonly (readonly [ret: string, code: string, body: unknown])[] = [
      ["string", 'return [name, ...lines.map((line) => line.sku)].join(",");', [ret(op("string.join", join(STRING, list(STRING, v("name")), { ...skuOf, to: STRING }), text(",")))]],
      ["Nat", "return [a, b].length;", [ret(count(AB, NAT))]],
      ["boolean", 'return ["ada", name].includes(name);', [ret(over("some", list(STRING, text("ada"), v("name")), "string", STRING, op("string.eq", v("string"), v("name"))))]],
      ["Nat[]", "return [a, b].map((n) => n);", [ret({ ...over("map", AB, "n", NAT, v("n")), to: NAT })]],
      ["Nat[]", "return [a, b].filter((n) => n > 1);", [ret(over("filter", AB, "n", NAT, op("nat.gt", v("n"), nat(1))))]],
      ["boolean", "return [a, b].some((n) => n > 1);", [ret(over("some", AB, "n", NAT, op("nat.gt", v("n"), nat(1))))]],
      ["boolean", "return [a, b].every((n) => n > 1);", [ret(over("every", AB, "n", NAT, op("nat.gt", v("n"), nat(1))))]],
      ["boolean", "for (const n of [a, b]) { if (n > 1) return true; } return false;", [{ s: "each", item: "n", k: NAT, list: AB, body: [{ s: "if", cond: op("nat.gt", v("n"), nat(1)), body: [ret({ v: "lit", k: { k: "bool" }, value: true })], otherwise: [] }] }, ret({ v: "lit", k: { k: "bool" }, value: false })]],
      ["Nat", "return [a, ...ns, b].length;", [ret(count(join(NAT, list(NAT, v("a")), v("ns"), list(NAT, v("b"))), NAT))]],
      ["Nat", "return [{ sku: name, priceCents: a, qty: b }].length;", [ret(count(list(LINE, { v: "make", type: LINE, fields: { sku: v("name"), priceCents: v("a"), qty: v("b") } }), LINE))]],
      ["Nat", "return [...ns].length;", [ret(count(join(NAT, v("ns")), NAT))]],
      // TypeScript gives `n + 1` the type `number`, so only the array it copies says that this is one of Nats.
      ["Nat", "return [...ns.map((n) => n + 1)].length;", [ret(count(join(NAT, { ...over("map", v("ns"), "n", NAT, op("nat.add", v("n"), nat(1))), to: NAT }), NAT))]],
    ];
    const { fns: read, problems: refused } = await readAll("methods-literals", forms);
    expect(refused).toEqual([]);
    for (const [at, [, code, body]] of forms.entries()) expect([code, plain(read.find((f) => f.name === `f${at}`)?.body)]).toEqual([code, body]);
  }, T);

  test("is refused where TypeScript gives it a type that isn't read", async () => {
    const UNTYPED = ["this array literal isn't where an array type is expected", "give it an array type, e.g. a typed local: `const events: PaymentEvent[] = [...]`"] as const;
    const cases: readonly (readonly [ret: string, code: string, problem: string, fix: string])[] = [
      ["Nat", "return [].length;", ...UNTYPED],
      ["Nat", "return [a, name].length;", ...UNTYPED],
      ["Nat", "return [a, i].length;", ...UNTYPED],
    ];
    const { problems: refused } = await readAll("methods-literals-refused", cases);
    expect(refused.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, , problem, fix]) => [problem, fix]));
  }, T);

  test("refuses a union's value among items that are one of its cases", async () => {
    const PAID: Fixture = { file: "paid", imports: 'import type { Nat } from "@bend-bridge/ts";\nimport type { Cash, Paid } from "./types.ts";\n', types: '\nexport interface Cash { type: "cash"; cents: Nat }\nexport interface Card { type: "card"; last4: string }\nexport type Paid = Cash | Card;\n' };
    const WIDER = ["`paid` is a Paid, and it is put in a Cash[]", "give the array the type of its items, e.g. a typed local: `const held: Paid[] = [...]`"];
    const refused = await read(PAID, "methods-literals-narrowed", `
export function untyped(paid: Paid): Nat { if (paid.type === "cash") return [paid].length; return 0; }
export function typed(paid: Paid): Nat { if (paid.type === "cash") { const held: Cash[] = [paid]; return held.length; } return 0; }
export function whole(paid: Paid): Nat { if (paid.type === "cash") { const held: Paid[] = [paid]; return held.length; } return 0; }
`);
    expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual([WIDER, WIDER]);
    expect(refused.fns.map((f) => f.name)).toContain("whole");
  }, T);
});

describe("a pattern as a callback's item", () => {
  const ENTRIES: Fixture = {
    ...METHODS,
    imports: METHODS.imports.replace("LineItem, Role", "Entry, LineItem, Pair, Role, State"),
    types: `${METHODS.types}export type State = { kind: "on"; since: Nat } | { kind: "off" };
export interface Entry { allowed: boolean; rank: Nat; line: LineItem; bill?: { cents: Nat }; note?: string; bonus?: Nat; state?: State; ns: Nat[] }
export type Pair = [Nat, string];
`,
  };
  const PARAMS = "log: Entry[], lines: LineItem[], rows: Nat[][], pairs: Pair[], other: State, least: Nat";
  /** The value each of `codes` returns, read in one build. */
  const valuesOf = async (name: string, codes: readonly (readonly [ret: string, code: string])[]) => {
    const { fns, problems } = await read(ENTRIES, name, codes.map(([ret, code], i) => `export function f${i}(${PARAMS}): ${ret} { ${code} }\n`).join(""));
    expect(problems).toEqual([]);
    return codes.map((_, i) => plain(fns.find((f) => f.name === `f${i}`)?.body));
  };

  test("each name reads as its part of the item, which has a name of its own", async () => {
    const ENTRY = { k: "ref", name: "Entry" };
    const bonus = { v: "when", of: field("entry", "bonus"), name: "nat", some: v("nat"), none: nat(0) };
    const [filtered, summed, sorted] = await valuesOf("methods-pattern-ir", [
      ["Entry[]", "return log.filter(({ allowed }) => !allowed);"],
      ["Nat", "return log.reduce((most, { bonus = 0 }, i) => Math.max(most, Math.max(bonus, i)), 0);"],
      ["LineItem[]", "return lines.toSorted(({ qty: a }, { qty: b }) => b - a);"],
    ]);
    expect(filtered).toEqual([{ s: "return", value: over("filter", v("log"), "entry", ENTRY, op("bool.not", field("entry", "allowed"))) }]);
    expect(summed).toEqual([{ s: "return", value: { ...over("fold", v("log"), "entry", ENTRY, op("nat.max", v("most"), op("nat.max", bonus, v("i")))), index: "i", acc: "most", init: nat(0), to: NAT } }]);
    expect(sorted).toEqual([{ s: "return", value: { v: "sort", list: v("lines"), first: "lineItem", second: "lineItem2", k: LINE, body: op("nat.ge", field("lineItem", "qty"), field("lineItem2", "qty")) } }]);
  }, T);

  test("is read as the callback that names the item and reads its parts, in every method that takes one", async () => {
    const pairs: readonly (readonly [ret: string, pattern: string, written: string])[] = [
      ["LineItem[]", "return log.map(({ line }) => line);", "return log.map((entry) => entry.line);"],
      ["boolean", "return lines.some(({ qty: sold }) => { return sold > least; });", "return lines.some((lineItem) => lineItem.qty > least);"],
      ["boolean", "return log.every(({ line: { qty }, rank }, i) => qty > rank && rank > i);", "return log.every((entry, i) => entry.line.qty > entry.rank && entry.rank > i);"],
      ["Entry | undefined", 'return log.find(({ note }) => note !== undefined && note.length > 1);', 'return log.find((entry) => entry.note !== undefined && entry.note.length > 1);'],
      ["Int", 'return log.findIndex(({ note = "none", line: { sku } }) => note === sku);', 'return log.findIndex((entry) => (entry.note ?? "none") === entry.line.sku);'],
      ["Nat[]", "return log.flatMap(({ ns }) => ns.filter((n) => n > 1));", "return log.flatMap((entry) => entry.ns.filter((n) => n > 1));"],
      ["string", 'return lines.reduce((all, { sku }) => all + sku, "");', 'return lines.reduce((all, lineItem) => all + lineItem.sku, "");'],
      ["Entry[]", "return log.filter(({ rank, bonus = rank }) => bonus > 1);", "return log.filter((entry) => (entry.bonus ?? entry.rank) > 1);"],
      ["Entry[]", "return log.filter(({ bill: { cents } = { cents: 5 } }) => cents > 1);", "return log.filter((entry) => (entry.bill ?? { cents: 5 }).cents > 1);"],
      ["Nat[][]", "return rows.filter(([first, ...rest]) => first !== undefined && first > rest.length);", "return rows.filter((row) => row[0] !== undefined && row[0] > row.slice(1).length);"],
      ["Nat[]", "return pairs.map(([n]) => n);", "return pairs.map((pair) => pair[0]);"],
      ["boolean", "return rows.some(([first = 0]) => first > 1);", "return rows.some((row) => (row[0] ?? 0) > 1);"],
      ["Entry[]", "return [...log].sort(({ line: { qty }, rank }, { line: { qty: other2 }, rank: r }) => qty - other2 || r - rank);", "return [...log].sort((x, y) => x.line.qty - y.line.qty || y.rank - x.rank);"],
      ["Entry[]", "return log.toSorted(({ rank, bonus: a = rank }, { rank: r, bonus: b = r }) => a - b);", "return log.toSorted((x, y) => (x.bonus ?? x.rank) - (y.bonus ?? y.rank));"],
      ["Entry[]", "return log.toSorted(({ ns: a }, { ns: b }) => a.filter((n) => n > 1).length - b.filter((n) => n > 1).length);", "return log.toSorted((x, y) => x.ns.filter((n) => n > 1).length - y.ns.filter((n) => n > 1).length);"],
    ];
    // The item's own name is all that differs, so each is told by the order it is first seen in.
    const numbered = (body: unknown): string => {
      const seen = new Map<string, string>();
      return JSON.stringify(body, (key, held: unknown) => {
        if (typeof held !== "string" || !["name", "item", "first", "second"].includes(key)) return held;
        if (!seen.has(held)) seen.set(held, `#${seen.size}`);
        return seen.get(held);
      });
    };
    const patterns = await valuesOf("methods-patterns", pairs.map(([ret, code]) => [ret, code]));
    const written = await valuesOf("methods-patterns-written", pairs.map(([ret, , code]) => [ret, code]));
    for (const [i, [, code]] of pairs.entries()) expect([code, numbered(patterns[i])]).toEqual([code, numbered(written[i])]);
  }, T);

  test("a test of a name's tag tells its case, one with a default included", async () => {
    const [body] = await valuesOf("methods-pattern-told", [["boolean", 'return log.some(({ state = other }) => state.kind === "on" && state.since > least);']]);
    const state = { v: "when", of: field("entry", "state"), name: "state", some: v("state"), none: v("other") };
    expect(body).toMatchObject([{ s: "return", value: { how: "some", body: { v: "cases", on: state, arms: [{ tags: ["on"], value: { v: "op", op: "nat.gt" } }], otherwise: { v: "lit", value: false } } } }]);
  }, T);

  test("a law takes the same form", async () => {
    const { laws, problems } = await read(ENTRIES, "methods-pattern-law", "export function sold(lines: LineItem[]): LineItem[] { return lines.filter(({ qty }) => qty > 0); }\n", 'import { eq, implies, law } from "@bend-bridge/ts";\nimport { sold } from "./methods.ts";\nimport type { LineItem } from "./types.ts";\nexport const all = law((lines: LineItem[]) => implies(lines.every(({ qty }) => qty > 0), () => eq(sold(lines), lines)));\n');
    expect(problems).toEqual([]);
    expect(plain(laws.find((l) => l.name === "all"))).toMatchObject({ given: [over("every", v("lines"), "lineItem", LINE, op("nat.gt", field("lineItem", "qty"), nat(0)))] });
  }, T);

  test("one that isn't the item's, and one that takes what a pattern can't, are refused", async () => {
    const WRITE = "write the callback as (x) => <expression>";
    const NAME_IT = "name the value and read its fields";
    const COMPARE = "write the comparator as `(a, b) => a.n - b.n`, with `||` before what settles a tie";
    const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
      ["return log.some((entry, { length }) => entry.allowed);", "a callback parameter that isn't a plain name isn't translated yet", WRITE],
      ["return log.reduce(({ rank }, entry) => entry, first).allowed;", "a pattern in place of `reduce`'s running value isn't translated yet", "name the running value, and read its parts from that"],
      ["return log.some(({ allowed, ...others }) => allowed);", "a rest pattern (`...others`) isn't translated yet", NAME_IT],
      ["return states.some(({ kind }) => true);", "a pattern takes apart a State here, and only a record can be", NAME_IT],
      ["const out = log.toSorted(({ rank: a }, { line: { qty: b } }) => a - b); return true;", "`a - b` isn't a number of one item less the same number of the other", COMPARE],
      ["const out = log.toSorted(({ rank: a, bonus: b = a }, { bonus: c = a }) => b - c); return true;", "`b - c` isn't a number of one item less the same number of the other", COMPARE],
    ];
    const refused = await read(ENTRIES, "methods-pattern-refused", cases.map(([code], i) => `export function f${i}(log: Entry[], states: State[], first: Entry): boolean { ${code} }\n`).join(""));
    expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  }, T);
});

describe("flat and flatMap", () => {
  const flat = (list: unknown) => ({ v: "flat", list });
  const NATS = { k: "array", item: NAT };
  const ROLES = { k: "array", item: ROLE };

  test("flat is the items of each array in order, one level deep", () => {
    for (const name of ["all_rows", "all_rows_by_1"]) expect(returned(name)).toEqual(flat(v("rows")));
    expect(returned("all_deep")).toEqual(flat(flat(v("blocks"))));
    expect(returned("flat_if_there")).toEqual({ v: "when", of: v("rows"), name: "nat[][]", some: { v: "some", value: flat(v("nat[][]")), k: orUndefined(NATS) }, none: { v: "none", k: orUndefined(NATS) } });
  });

  test("flatMap is flat of the map its callback makes, and gives an array literal in the callback its type", () => {
    expect(returned("all_roles")).toEqual(flat({ ...over("map", v("teams"), "team", { k: "ref", name: "Team" }, field("team", "roles")), to: ROLES }));
    expect(returned("all_roles")).toEqual(returned("all_roles_by_map"));
    const list = (...items: unknown[]) => ({ v: "list", k: NAT, items });
    expect(returned("doubled")).toEqual(flat({ ...over("map", v("ns"), "n", NAT, list(v("n"), v("n"))), to: NATS }));
    expect(returned("kept")).toEqual(flat({ ...over("map", v("ns"), "n", NAT, { v: "pick", cond: op("nat.gt", v("n"), nat(1)), yes: list(v("n")), no: list() }), to: NATS }));
    expect(returned("row_count")).toEqual(count(v("all"), NAT));
    expect(lawOf("same_rows")).toMatchObject({ lhs: flat({ ...over("map", v("rows"), "row", NATS, v("row")), to: NATS }), k: NATS });
  });
});

describe("reverse", () => {
  const reverse = (list: unknown) => ({ v: "reverse", list });

  test("toReversed is the items last first", () => {
    expect(returned("flipped")).toEqual(reverse(v("ns")));
    expect(returned("flipped_skus")).toEqual(op("string.join", { ...over("map", reverse(v("lines")), "line", LINE, field("line", "sku")), to: STRING }, text(" ")));
  });

  const PARAMS = "ns: Nat[], rows: Nat[][], team: { ns: Nat[] }, a: Nat, on: boolean";
  const functions = (bodies: readonly string[]): string => `const ALL: Nat[] = [1, 2];\n${bodies.map((code, i) => `export function f${i}(${PARAMS}): Nat[] { ${code} }\n`).join("")}`;
  const OWN = "const out: Nat[] = [a, ...ns];";
  const LET = "let out: Nat[] = [a, ...ns];";

  test("reverse on an array nothing else holds is read as toReversed is", async () => {
    const pairs: readonly (readonly [reversed: string, written: string])[] = [
      ["return [...ns].reverse();", "return ns.toReversed();"],
      ["const turned = [...ns].reverse(); return turned;", "const turned = ns.toReversed(); return turned;"],
      ["return ([...ns]).reverse().map((n) => n + 1);", "return ns.toReversed().map((n) => n + 1);"],
      ["return ns.filter((n) => n > a).reverse();", "return ns.filter((n) => n > a).toReversed();"],
      ["return rows.flat().reverse();", "return rows.flat().toReversed();"],
      ["return rows.flatMap((row) => row).reverse();", "return rows.flatMap((row) => row).toReversed();"],
      ["return ns.slice(1).reverse().reverse();", "return ns.slice(1).toReversed().toReversed();"],
      [`${OWN} out.reverse(); return out;`, `${LET} out = out.toReversed(); return out;`],
      [`${OWN} if (on) out.reverse(); out.push(1); return out;`, `${LET} if (on) out = out.toReversed(); out = [...out, 1]; return out;`],
      ["const out: Nat[] = []; for (const n of ns) { out.push(n); out.reverse(); } return out;", "let out: Nat[] = []; for (const n of ns) { out = [...out, n]; out = out.toReversed(); } return out;"],
      [`${OWN} return out.reverse();`, `${OWN} return out.toReversed();`],
      [`${OWN} const turned = out.reverse(); return turned;`, `${OWN} const turned = out.toReversed(); return turned;`],
      [`${OWN} if (on) return out.reverse(); return out;`, `${OWN} if (on) return out.toReversed(); return out;`],
      [`${OWN} return on ? out.reverse() : out;`, `${OWN} return on ? out.toReversed() : out;`],
      [`${OWN} return on ? out : out.reverse();`, `${OWN} return on ? out : out.toReversed();`],
      [`${OWN} for (const n of ns) { if (n > a) return out.reverse(); } return out;`, `${OWN} for (const n of ns) { if (n > a) return out.toReversed(); } return out;`],
      [`${OWN} return [out.length, ...out.reverse()];`, `${OWN} return [out.length, ...out.toReversed()];`],
    ];
    const bodiesOf = async (name: string, side: 0 | 1) => {
      const { fns, problems } = await read(METHODS, name, functions(pairs.map((pair) => pair[side])));
      expect(problems).toEqual([]);
      return pairs.map((_, i) => plain(fns.find((f) => f.name === `f${i}`)?.body));
    };
    const [turned, written] = await Promise.all([bodiesOf("methods-reversed", 0), bodiesOf("methods-to-reversed", 1)]);
    expect(turned).toEqual(written);
    expect(turned[0]).toEqual([{ s: "return", value: reverse(v("ns")) }]);
  }, T);

  test("reverse is refused where something else holds the array, or it is read again after its result is used", async () => {
    const copy = (array: string) => `copy it first: [...${array}].reverse()`;
    const seen = (array: string) => ["reverse changes the array in place, and the caller would see it", copy(array)];
    const again = (array: string) => [`\`reverse\` changes \`${array}\` here, and \`${array}\` is read again after it`, copy(array)];
    const cases: readonly (readonly [code: string, advice: readonly string[]])[] = [
      ["return ns.reverse();", seen("ns")],
      ["ns.reverse(); return ns;", seen("ns")],
      ["return team.ns.reverse();", seen("team.ns")],
      ["team.ns.reverse(); return ns;", seen("team.ns")],
      ["return ALL.reverse();", seen("ALL")],
      ["const out = ns; return out.reverse();", seen("out")],
      ["const out = ns; out.reverse(); return out;", seen("out")],
      ["for (const row of rows) { row.reverse(); } return ns;", seen("row")],
      ["const turned = rows.map((row) => row.reverse()); return ns;", seen("row")],
      ["return (on ? ns : [a]).reverse();", seen("on ? ns : [a]")],
      [`${OWN} const held = out; return out.reverse();`, seen("out")],
      [`${OWN} const all: Nat[][] = [out, out.reverse()]; return ns;`, seen("out")],
      [`${OWN} const turned = out.reverse(); return out;`, again("out")],
      [`${OWN} const turned = out.reverse(); out.push(1); return turned;`, again("out")],
      [`${OWN} return [...out.reverse(), ...out];`, again("out")],
      [`${OWN} let last = ns; for (const n of ns) { last = out.reverse(); } return last;`, again("out")],
      [`${OWN} const turned = rows.map((row) => out.reverse()); return ns;`, again("out")],
    ];
    const refused = await read(METHODS, "methods-reverse-refused", functions(cases.map(([code]) => code)));
    expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, advice]) => [...advice]));
  }, T);
});

describe("sort", () => {
  const PARAMS = "ns: Nat[], is: Int[], us: U32[], lines: LineItem[], rows: Nat[][], names: string[], team: { ns: Nat[] }, a: Nat, on: boolean";
  const functions = (result: string, bodies: readonly string[]): string => `const ALL: Nat[] = [2, 1];\n${bodies.map((code, i) => `export function f${i}(${PARAMS}): ${result} { ${code} }\n`).join("")}`;
  const sort = (list: unknown, k: unknown, body: unknown, [first, second] = ["x", "y"]) => ({ v: "sort", list, first, second, k, body });
  const byQty = (name: string, x = "x", y = "y") => op(name, field(x, "qty"), field(y, "qty"));
  const byPrice = (name: string) => op(name, field("x", "priceCents"), field("y", "priceCents"));
  const BY = "(x, y) => x.qty - y.qty";

  test("a comparator is the rule that says one item goes no later than another, by each number type and either way round", async () => {
    const cases: readonly (readonly [code: string, value: unknown])[] = [
      ["ns.toSorted((x, y) => x - y)", sort(v("ns"), NAT, op("nat.le", v("x"), v("y")))],
      ["ns.toSorted((x, y) => y - x)", sort(v("ns"), NAT, op("nat.ge", v("x"), v("y")))],
      ["is.toSorted((x, y) => { return (x) - y; })", sort(v("is"), INT, op("int.le", v("x"), v("y")))],
      ["us.toSorted((x, y) => y - x)", sort(v("us"), { k: "num", bend: "U32" }, op("u32.ge", v("x"), v("y")))],
      [`lines.toSorted(${BY})`, sort(v("lines"), LINE, byQty("nat.le"))],
      ["lines.toSorted((x, y) => Math.max(x.qty, a) - Math.max(y.qty, a))", sort(v("lines"), LINE, op("nat.le", op("nat.max", field("x", "qty"), v("a")), op("nat.max", field("y", "qty"), v("a"))))],
      ["rows.toSorted((x, y) => x.length - y.length)", sort(v("rows"), { k: "array", item: NAT }, op("nat.le", count(v("x"), NAT), count(v("y"), NAT)))],
      ["ns.toSorted((a, on) => a - on)", sort(v("ns"), NAT, op("nat.le", v("a2"), v("on2")), ["a2", "on2"])],
      ["lines.toSorted((qty, y) => qty.qty - y.qty)", sort(v("lines"), LINE, byQty("nat.le", "qty"), ["qty", "y"])],
    ];
    const { fns, problems } = await read(METHODS, "methods-sorted", cases.map(([code], i) => `export function f${i}(${PARAMS}): boolean { const out = ${code}; return on; }\n`).join(""));
    expect(problems).toEqual([]);
    for (const [i, [code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body[0])]).toMatchObject([code, { s: "let", value }]);
  }, T);

  test("a key after || settles a tie in the one before it", async () => {
    const tied = (first: string, rest: unknown) => op("bool.or", byQty(first), op("bool.and", byQty("nat.eq"), rest));
    const cases: readonly (readonly [code: string, body: unknown])[] = [
      ["x.qty - y.qty || x.priceCents - y.priceCents", tied("nat.lt", byPrice("nat.le"))],
      ["(y.qty - x.qty) || (x.priceCents - y.priceCents)", tied("nat.gt", byPrice("nat.le"))],
      ["x.qty - y.qty || y.priceCents - x.priceCents || x.qty - y.qty", tied("nat.lt", op("bool.or", byPrice("nat.gt"), op("bool.and", byPrice("nat.eq"), byQty("nat.le"))))],
    ];
    const { fns, problems } = await read(METHODS, "methods-sort-ties", functions("LineItem[]", cases.map(([code]) => `return lines.toSorted((x, y) => ${code});`)));
    expect(problems).toEqual([]);
    expect(cases.map((_, i) => plain(fns.find((f) => f.name === `f${i}`)?.body))).toEqual(cases.map(([, body]) => [{ s: "return", value: sort(v("lines"), LINE, body) }]));
  }, T);

  test("sort on an array nothing else holds is read as toSorted is", async () => {
    const UP = "(x, y) => x - y";
    const OWN = "const out: Nat[] = [a, ...ns];";
    const pairs: readonly (readonly [sorted: string, written: string])[] = [
      [`return [...ns].sort(${UP});`, `return ns.toSorted(${UP});`],
      [`return ns.slice().sort(${UP});`, `return ns.toSorted(${UP});`],
      [`return ns.filter((n) => n > a).sort(${UP});`, `return ns.filter((n) => n > a).toSorted(${UP});`],
      [`return ns.slice(1).sort(${UP}).reverse();`, `return ns.slice(1).toSorted(${UP}).toReversed();`],
      [`${OWN} out.sort(${UP}); return out;`, `let out: Nat[] = [a, ...ns]; out = out.toSorted(${UP}); return out;`],
      [`${OWN} return out.sort(${UP});`, `${OWN} return out.toSorted(${UP});`],
      [`${OWN} return on ? out.sort(${UP}) : out;`, `${OWN} return on ? out.toSorted(${UP}) : out;`],
    ];
    const bodiesOf = async (name: string, side: 0 | 1) => {
      const { fns, problems } = await read(METHODS, name, functions("Nat[]", pairs.map((pair) => pair[side])));
      expect(problems).toEqual([]);
      return pairs.map((_, i) => plain(fns.find((f) => f.name === `f${i}`)?.body));
    };
    const [sorted, written] = await Promise.all([bodiesOf("methods-sort-fresh", 0), bodiesOf("methods-to-sorted", 1)]);
    expect(sorted).toEqual(written);
    expect(sorted[0]).toEqual([{ s: "return", value: sort(v("ns"), NAT, op("nat.le", v("x"), v("y"))) }]);
  }, T);

  test("slice with no position is all the items", async () => {
    const { fns, problems } = await read(METHODS, "methods-slice-all", "export function all(ns: Nat[]): Nat[] { return ns.slice(); }\n");
    expect(problems).toEqual([]);
    expect(plain(fns.find((f) => f.name === "all")?.body)).toEqual([{ s: "return", value: v("ns") }]);
  }, T);

  test("a law takes the same form", async () => {
    const { laws, problems } = await read(METHODS, "methods-sort-law", `export function in_order(lines: LineItem[]): LineItem[] { return [...lines].sort(${BY}); }\n`, `import { eq, law } from "@bend-bridge/ts";\nimport { in_order } from "./methods.ts";\nimport type { LineItem } from "./types.ts";\nexport const same = law((lines: LineItem[]) => eq(in_order(lines), lines.toSorted(${BY})));\n`);
    expect(problems).toEqual([]);
    expect(plain(laws.find((l) => l.name === "same"))).toMatchObject({ rhs: sort(v("lines"), LINE, byQty("nat.le")), k: { k: "array", item: LINE } });
  }, T);

  test("any other comparator, and a sort that something else would see, are refused", async () => {
    const COMPARE = "write the comparator as `(a, b) => a.n - b.n`, with `||` before what settles a tie";
    const OWN = "const out: Nat[] = [a, ...ns];";
    const seen = (array: string) => ["sort changes the array in place, and the caller would see it", `copy it first: [...${array}].sort(...)`] as const;
    const textOrder = (name: string) => [`\`${name}\` with no comparator orders by text, where 10 goes before 9`, "say how two items compare, e.g. `(a, b) => a - b`"] as const;
    const noKey = (code: string) => [`\`${code}\` isn't a number of one item less the same number of the other`, COMPARE] as const;
    const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
      ["return ns.toSorted();", ...textOrder("toSorted")],
      ["return [...ns].sort();", ...textOrder("sort")],
      ["return ns.toSorted(byText);", "a function passed by name (`byText`) isn't translated yet", COMPARE],
      ["return ns.toSorted((x) => x);", "a comparator that doesn't take both items isn't translated yet", COMPARE],
      ["return ns.toSorted((x, y) => { const by = x - y; return by; });", "a callback with more than a `return` in its body isn't translated yet", COMPARE],
      ["return ns.toSorted((x, y) => (x < y ? -1 : 1));", ...noKey("x < y ? -1 : 1")],
      ["return ns.toSorted((x, y) => 1);", ...noKey("1")],
      ["return ns.toSorted((x, y) => x - x);", ...noKey("x - x")],
      ["return ns.toSorted((x, y) => 2 - 1);", ...noKey("2 - 1")],
      ["return ns.toSorted((x, y) => x - (y + 1));", ...noKey("x - (y + 1)")],
      ["return ns.toSorted((x, y) => Math.max(x, y) - Math.max(y, x));", ...noKey("Math.max(x, y) - Math.max(y, x)")],
      ["const sold = lines.toSorted((x, y) => x.qty - y.priceCents); return ns;", ...noKey("x.qty - y.priceCents")],
      ["const sold = lines.toSorted((x, y) => x.qty - y.qty || 1); return ns;", ...noKey("1")],
      ["const sorted = names.toSorted((x, y) => x.localeCompare(y)); return ns;", "localeCompare follows Unicode and locale rules Bend has no copy of", "compute it outside the proven function and pass the result in"],
      ["return ns.sort((x, y) => x - y);", ...seen("ns")],
      ["ns.sort((x, y) => x - y); return ns;", ...seen("ns")],
      ["return team.ns.sort((x, y) => x - y);", ...seen("team.ns")],
      ["return ALL.sort((x, y) => x - y);", ...seen("ALL")],
      [`${OWN} const held = out; return out.sort((x, y) => x - y);`, ...seen("out")],
      [`${OWN} const sorted = out.sort((x, y) => x - y); return out;`, "`sort` changes `out` here, and `out` is read again after it", "copy it first: [...out].sort(...)"],
    ];
    const refused = await read(METHODS, "methods-sort-refused", `const byText = (a: Nat, b: Nat): number => 0;\n${functions("Nat[]", cases.map(([code]) => code))}`);
    expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  }, T);

  test("a refusal quotes code that spans lines on one line", async () => {
    const refused = await read(METHODS, "methods-one-line", "export function late(ns: Nat[]): Nat[] {\n  return ns.toSorted((x, y) =>\n    x < y\n      ? -1\n      : 1,\n  );\n}\n");
    expect(refused.problems.map((p) => p.problem)).toEqual(["`x < y ? -1 : 1` isn't a number of one item less the same number of the other"]);
  }, T);
});

describe("trim and split", () => {
  test("trim, trimStart, trimEnd and split by a string literal", async () => {
    const COMMA = text(",");
    const cases: readonly (readonly [code: string, value: unknown])[] = [
      ["s.trim()", op("string.trim", v("s"))],
      ["s.trimStart()", op("string.trim_start", v("s"))],
      ["(s + s).trimEnd()", op("string.trim_end", op("string.concat", v("s"), v("s")))],
      ['s.split(",")', op("string.split", v("s"), COMMA)],
      ['s.trim().split(", ").length', count(op("string.split", op("string.trim", v("s")), text(", ")), STRING)],
      ['s.split(",").map((part) => part.trim())', { ...over("map", op("string.split", v("s"), COMMA), "part", STRING, op("string.trim", v("part"))), to: STRING }],
      ['s.split(",").reverse()', { v: "reverse", list: op("string.split", v("s"), COMMA) }],
      ["nick?.trim()", { v: "when", of: v("nick"), name: "string", some: { v: "some", value: op("string.trim", v("string")), k: orUndefined(STRING) }, none: { v: "none", k: orUndefined(STRING) } }],
    ];
    const { fns, problems } = await read(METHODS, "methods-trim", cases.map(([code], i) => `export function f${i}(s: string, nick: string | undefined): boolean { const out = ${code}; return true; }\n`).join(""));
    expect(problems).toEqual([]);
    for (const [i, [code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body[0])]).toMatchObject([code, { s: "let", value }]);
  }, T);

  test("any other separator, and methods that follow Unicode's tables or the locale, are refused", async () => {
    const OUTSIDE = "compute it outside the proven function and pass the result in";
    const notLiteral = ["`split` by a separator that isn't a string literal isn't translated yet", 'write the separator out, e.g. `s.split(",")`'] as const;
    const byLocale = (name: string) => [`${name} follows Unicode and locale rules Bend has no copy of`, OUTSIDE] as const;
    const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
      ['s.split("")', '`split("")` splits a string into UTF-16 units in JavaScript, and Bend counts characters', OUTSIDE],
      ["s.split()", "`split` is given no separator, so it splits nothing", 'write the separator, e.g. `s.split(",")`, or `[s]` for the whole string'],
      ["s.split(by)", ...notLiteral],
      ["s.split(/,/)", ...notLiteral],
      ['s.split(",", 2)', "`split` with a limit isn't translated yet", 'take the first parts after it, e.g. `s.split(",").slice(0, 2)`'],
      ["role.trim()", "`role` is a Role, and `trim` takes only strings", "take a string in its place"],
      ["s.toUpperCase()", ...byLocale("toUpperCase")],
      ["s.toLowerCase()", ...byLocale("toLowerCase")],
      ["s.localeCompare(by)", ...byLocale("localeCompare")],
    ];
    const refused = await read(METHODS, "methods-split-refused", cases.map(([code], i) => `export function f${i}(s: string, by: string, role: Role): boolean { const out = ${code}; return true; }\n`).join(""));
    expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  }, T);
});

/** The fix for a `slice` or `substring` of a string that nothing says cuts whole characters. */
const TEST_FIRST = 'test s.startsWith("...") first and slice by that length, or compute it outside';

describe("a known start or end cut off a string", () => {
  const HASH = text("#");
  const unhashed = op("string.drop_start", v("s"), HASH);
  const uncut = op("string.drop_end", v("s"), text(".ts"));
  const starts = (of = "s") => op("string.starts_with", v(of), HASH);
  const ends = op("string.ends_with", v("s"), text(".ts"));
  const not = (of: unknown) => op("bool.not", of);
  const pick = (cond: unknown, yes: unknown, no: unknown) => ({ v: "pick", cond, yes, no });
  const gives = (value: unknown) => ({ s: "return", value });
  const only = (cond: unknown, yes: readonly unknown[], no: readonly unknown[] = []) => ({ s: "if", cond, yes, no });
  const CONSTANTS = 'const HASH = "#";\nconst ONE = 1;\n';
  const functions = (codes: readonly string[]) => CONSTANTS + codes.map((code, i) => `export function f${i}(s: string, other: string, on: boolean, names: string[], nick: string | undefined): string { ${code} }\n`).join("");

  test("slice and substring by the length of what the string was tested for", async () => {
    const early = [only(not(starts()), [gives(v("s"))]), gives(unhashed)];
    const cases: readonly (readonly [code: string, body: readonly unknown[]])[] = [
      ['return s.startsWith("#") ? s.slice(1) : s;', [gives(pick(starts(), unhashed, v("s")))]],
      ['return !s.startsWith("#") ? s : s.substring(1);', [gives(pick(not(starts()), v("s"), unhashed))]],
      ['return s.startsWith("#") ? (s).slice("#".length) : s;', [gives(pick(starts(), unhashed, v("s")))]],
      ["return s.startsWith(HASH) ? s.slice(HASH.length) : s;", [gives(pick(starts(), unhashed, v("s")))]],
      ["return s.startsWith(HASH) ? s.slice(ONE) : s;", [gives(pick(starts(), unhashed, v("s")))]],
      ['if (s.startsWith("#")) return s.slice(1); return s;', [only(starts(), [gives(unhashed)]), gives(v("s"))]],
      ['if (s.startsWith("#") && on) return s.slice(1); return s;', [only(op("bool.and", starts(), v("on")), [gives(unhashed)]), gives(v("s"))]],
      ['if (!s.startsWith("#")) return s; else return s.slice(1);', [only(not(starts()), [gives(v("s"))], [gives(unhashed)])]],
      ['if (!s.startsWith("#")) return s; return s.slice(1);', early],
      ['if (!s.startsWith("#")) { return s; } return s.substring(1);', early],
      ['if (on || !s.startsWith("#")) return s; return s.slice(1);', [only(op("bool.or", v("on"), not(starts())), [gives(v("s"))]), gives(unhashed)]],
      ['return s.startsWith("#") && s.slice(1) === other ? other : s;', [gives(pick(op("bool.and", starts(), op("string.eq", unhashed, v("other"))), v("other"), v("s")))]],
      ['return !s.startsWith("#") || s.slice(1) === other ? other : s;', [gives(pick(op("bool.or", not(starts()), op("string.eq", unhashed, v("other"))), v("other"), v("s")))]],
      // One character past U+FFFF is two units.
      ['return s.startsWith("😀") ? s.slice(2) : s;', [gives(pick(op("string.starts_with", v("s"), text("😀")), op("string.drop_start", v("s"), text("😀")), v("s")))]],
      ...["s.slice(0, -3)", "s.slice(0, s.length - 3)", "s.substring(0, s.length - 3)", 's.slice(0, -".ts".length)', 's.slice(0, s.length - ".ts".length)'].map((cut) => [`return s.endsWith(".ts") ? ${cut} : s;`, [gives(pick(ends, uncut, v("s")))]] as const),
      ['if (!s.endsWith(".ts")) return s; return s.slice(0, -3);', [only(not(ends), [gives(v("s"))]), gives(uncut)]],
      // The local of the function the section is about.
      ['const trimmed = s.trim(); return trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;', [
        { s: "let", name: "trimmed", k: STRING, value: op("string.trim", v("s")) },
        gives(pick(starts("trimmed"), op("string.drop_start", v("trimmed"), HASH), v("trimmed"))),
      ]],
      // The new value is read before it is set.
      ['let t = s; if (t.startsWith("#")) t = t.slice(1); return t;', [
        { s: "let", name: "t", k: STRING, value: v("s") },
        only(starts("t"), [{ s: "set", name: "t", value: op("string.drop_start", v("t"), HASH) }]),
        gives(v("t")),
      ]],
      // Another local set in between, and a loop, leave what is known of a parameter.
      ['let t = s; if (!s.startsWith("#")) return s; for (const name of names) { t = name; } return s.slice(1);', [
        { s: "let", name: "t", k: STRING, value: v("s") },
        only(not(starts()), [gives(v("s"))]),
        { s: "each", item: "name", k: STRING, list: v("names"), body: [{ s: "set", name: "t", value: v("name") }] },
        gives(unhashed),
      ]],
    ];
    const { fns, problems } = await read(METHODS, "methods-affixes", functions(cases.map(([code]) => code)));
    expect(problems).toEqual([]);
    for (const [i, [code, body]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, [...body]]);
  }, T);

  test("a slice of any other length, or where nothing says what the string starts or ends with, is refused", async () => {
    const cases: readonly (readonly [code: string, form: string])[] = [
      ["return s.slice(1);", "s.slice(1)"],
      ['return s.startsWith("#") ? s.slice(2) : s;', "s.slice(2)"],
      ['return s.startsWith("😀") ? s.slice(1) : s;', "s.slice(1)"],
      ['return s.startsWith("#") ? s : s.slice(1);', "s.slice(1)"],
      ['return s.startsWith("#") ? other.slice(1) : s;', "other.slice(1)"],
      ["return s.startsWith(other) ? s.slice(1) : s;", "s.slice(1)"],
      ['return s.startsWith("#") || on ? s.slice(1) : s;', "s.slice(1)"],
      ['return s.startsWith("#") ? s.slice(0, -1) : s;', "s.slice(0, -1)"],
      ['return s.startsWith("#") ? s.slice(1, 2) : s;', "s.slice(1, 2)"],
      ['return s.endsWith("#") ? s.slice(1) : s;', "s.slice(1)"],
      ['return s.endsWith("#") ? s.slice(0, other.length - 1) : s;', "s.slice(0, other.length - 1)"],
      // `substring` takes -1 as 0, and `slice(0, -0)` is empty.
      ['return s.endsWith("#") ? s.substring(0, -1) : s;', "s.substring(0, -1)"],
      ['return s.endsWith("") ? s.slice(0, -0) : s;', "s.slice(0, -0)"],
      // Half of a character is all that is known to be there.
      ['return s.startsWith("\\ud83d") ? s.slice(1) : s;', "s.slice(1)"],
      ['if (s.startsWith("#")) { const held = on; } return s.slice(1);', "s.slice(1)"],
      ['let t = s; if (!t.startsWith("#")) return t; t = other; return t.slice(1);', "t.slice(1)"],
      ['let t = s; if (t.startsWith("#")) { t = other; return t.slice(1); } return t;', "t.slice(1)"],
      ['let t = s; if (!t.startsWith("#")) return t; if (on) t = other; return t.slice(1);', "t.slice(1)"],
      // A round starts with what the one before it set, and the loop can have set it after.
      ['let t = s; let out = s; if (!t.startsWith("#")) return t; for (const name of names) { out = t.slice(1); t = name; } return out;', "t.slice(1)"],
      ['let t = s; if (!t.startsWith("#")) return t; for (const name of names) { t = name; } return t.slice(1);', "t.slice(1)"],
    ];
    const refused = await read(METHODS, "methods-affixes-refused", functions(cases.map(([code]) => code)));
    expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, form]) => [`\`${form}\` reads a string by UTF-16 position, and Bend has characters`, TEST_FIRST]));
  }, T);
});

describe("find and reduce", () => {
  const fold = (list: unknown, k: unknown, init: unknown, to: unknown, body: unknown, [acc, item]: readonly [string, string]) => ({ v: "over", how: "fold", list, item, k, acc, init, to, body });

  test("find: the first item the callback holds for, as an optional value", () => {
    const free = over("find", v("lines"), "line", LINE, op("nat.eq", field("line", "priceCents"), nat(0)));
    expect(returned("free_line")).toEqual(free);
    expect(returned("first_above")).toEqual({ v: "when", of: over("find", v("ns"), "n", NAT, op("nat.gt", v("n"), v("least"))), name: "nat", some: v("nat"), none: nat(0) });
    expect(returned("free_sku")).toEqual({ v: "when", of: free, name: "lineItem", some: { v: "some", value: field("lineItem", "sku"), k: orUndefined(STRING) }, none: { v: "none", k: orUndefined(STRING) } });
  });

  test("findIndex and indexOf: the position of the first item that passes, as an Int", () => {
    expect(returned("free_at")).toEqual(over("findIndex", v("lines"), "line", LINE, op("nat.eq", field("line", "priceCents"), nat(0))));
    expect(returned("has_above")).toEqual(op("int.ne", over("findIndex", v("ns"), "n", NAT, op("nat.gt", v("n"), v("least"))), int(-1)));
    expect(returned("number_at")).toEqual(over("findIndex", v("ns"), "nat", NAT, op("nat.eq", v("nat"), v("wanted"))));
    expect(returned("text_at")).toEqual(over("findIndex", v("names"), "string", STRING, op("string.eq", v("string"), text("ada"))));
    expect(returned("owner_at")).toEqual(over("findIndex", v("roles"), "role", ROLE, { v: "is", of: v("role"), type: ROLE, tags: ["owner"] }));
    expect(returned("nat_among")).toEqual(over("findIndex", v("is"), "int", INT, op("int.eq", v("int"), op("int.from_nat", v("wanted")))));
    expect(lawOf("same_place")).toMatchObject({ lhs: over("findIndex", v("ns"), "nat", NAT, op("nat.eq", v("nat"), v("n"))), k: INT });
  });

  test("a const holds what find gives, and a test opens it", () => {
    expect(plain(fns.find((f) => f.name === "found")?.body)).toEqual([
      { s: "let", name: "line2", k: orUndefined(LINE), value: over("find", v("lines"), "line", LINE, op("nat.gt", field("line", "qty"), nat(0))) },
      { s: "branch", on: "line2", arms: [{ tags: ["none"], body: [{ s: "return", value: nat(0) }] }], otherwise: [] },
      { s: "return", value: field("line2", "qty") },
    ]);
  });

  test("reduce: a fold of the start value's type, from an expression or a single return", () => {
    expect(returned("most")).toEqual(fold(v("ns"), NAT, nat(0), NAT, op("nat.max", v("acc"), v("n")), ["acc", "n"]));
    expect(returned("most_sold")).toEqual(fold(v("lines"), LINE, v("least"), NAT, op("nat.max", v("acc"), field("line", "qty")), ["acc", "line"]));
    expect(returned("all_skus")).toEqual(fold(v("lines"), LINE, text(""), STRING, op("string.concat", v("acc"), field("line", "sku")), ["acc", "line"]));
  });

  test("the start value takes the type its place expects, and the callback gives that type", () => {
    expect(returned("last_int")).toEqual(fold(v("is"), INT, int(0), INT, v("i"), ["acc", "i"]));
    expect(returned("int_of_nats")).toEqual(fold(v("ns"), NAT, int(-1), INT, op("int.from_nat", v("n")), ["acc", "n"]));
    const joined = { v: "join", k: NAT, parts: [{ v: "list", k: NAT, items: [v("n")] }, v("acc")] };
    expect(returned("turned")).toEqual(fold(v("ns"), NAT, { v: "list", k: NAT, items: [] }, { k: "array", item: NAT }, joined, ["acc", "n"]));
    const some = { v: "some", value: v("n"), k: orUndefined(NAT) };
    expect(returned("last_of")).toEqual(fold(v("ns"), NAT, { v: "none", k: orUndefined(NAT) }, orUndefined(NAT), some, ["acc", "n"]));
  });

  test("a running value and an item that shadow parameters get names of their own, and the start value reads the parameter", () => {
    expect(returned("shadows_acc")).toEqual(op("nat.gt", fold(v("ns"), NAT, v("acc"), NAT, op("nat.min", v("acc2"), v("n2")), ["acc2", "n2"]), v("n")));
  });

  test("a law takes the same forms", () => {
    expect(lawOf("same_most")).toMatchObject({ lhs: fold(v("ns"), NAT, nat(0), NAT, op("nat.max", v("acc"), v("n")), ["acc", "n"]), k: NAT });
    expect(lawOf("same_found")).toMatchObject({ lhs: over("find", v("ns"), "n", NAT, op("nat.gt", v("n"), nat(1))), k: orUndefined(NAT) });
  });
});

describe("items by position", () => {
  const LINES = { k: "array", item: LINE };
  const NATS = { k: "array", item: NAT };
  const itemAt = (list: unknown, index: unknown) => ({ v: "at", list, index });
  const part = (list: unknown, from: unknown, to?: unknown) => ({ v: "slice", list, from, ...(to !== undefined && { to }) });
  const bound = (name: string, k: unknown, value: unknown) => ({ s: "let", name, k, value });
  const bodyOf = (name: string): unknown => plain(fns.find((f) => f.name === name)?.body);

  test("xs[i] and xs.at(i) are the item there, as an optional value", () => {
    expect(returned("item_at")).toEqual(itemAt(v("ns"), v("i")));
    expect(returned("item_by_method")).toEqual(itemAt(v("ns"), op("nat.add", v("i"), nat(1))));
    expect(returned("or_zero")).toEqual({ v: "when", of: itemAt(v("ns"), nat(0)), name: "nat", some: v("nat"), none: nat(0) });
    expect(returned("first_sku")).toEqual({ v: "when", of: itemAt(v("lines"), nat(0)), name: "lineItem", some: { v: "some", value: field("lineItem", "sku"), k: orUndefined(STRING) }, none: { v: "none", k: orUndefined(STRING) } });
    expect(returned("of_field")).toEqual(itemAt(field("team", "roles"), nat(0)));
  });

  test("a const holds an item, and a test opens it", () => {
    expect(bodyOf("held")).toEqual([
      bound("first", orUndefined(LINE), itemAt(v("lines"), nat(0))),
      { s: "branch", on: "first", arms: [{ tags: ["none"], body: [{ s: "return", value: nat(0) }] }], otherwise: [] },
      { s: "return", value: field("first", "qty") },
    ]);
  });

  test("a `?:` opens the item it tests, by a literal or a variable", () => {
    expect(returned("tested")).toEqual({ v: "when", of: itemAt(v("ns"), v("i")), name: "nat", some: op("nat.add", v("nat"), nat(1)), none: nat(0) });
    expect(returned("tested_first")).toEqual({ v: "when", of: itemAt(v("lines"), nat(0)), name: "lineItem", some: field("lineItem", "qty"), none: nat(0) });
  });

  test("a position counted back from the end is the item there when the array reaches that far, as the `?:` that says so reads", () => {
    const back = (list: unknown, k: unknown, places: number) => ({
      v: "pick",
      cond: op("nat.ge", count(list, k), nat(places)),
      yes: itemAt(list, op("nat.sub", count(list, k), nat(places))),
      no: { v: "none", k: orUndefined(k) },
    });
    expect(returned("last_written_out")).toEqual(back(v("ns"), NAT, 1));
    expect(returned("third_last_written_out")).toEqual(back(field("team", "roles"), ROLE, 3));
    for (const name of ["last", "last_by_method"]) expect(returned(name)).toEqual(returned("last_written_out"));
    for (const name of ["third_last", "third_last_by_method"]) expect(returned(name)).toEqual(returned("third_last_written_out"));
    expect(returned("last_or_zero")).toEqual({ v: "when", of: back(v("ns"), NAT, 1), name: "nat", some: v("nat"), none: nat(0) });
    expect(lawOf("same_last")).toMatchObject({ lhs: back(v("ns"), NAT, 1), k: orUndefined(NAT) });
  });

  test("a position counted back by anything but a literal is the plain subtraction, under its own guard", () => {
    expect(bodyOf("last_guarded")).toEqual([
      { s: "if", cond: op("nat.ge", count(v("ns"), NAT), v("n")), yes: [{ s: "return", value: itemAt(v("ns"), op("nat.sub", count(v("ns"), NAT), v("n"))) }], no: [] },
      { s: "return", value: { v: "none", k: orUndefined(NAT) } },
    ]);
  });

  test("slice from a position, to the end or to another", () => {
    expect(returned("after")).toEqual(part(v("ns"), v("i")));
    expect(returned("between")).toEqual(part(v("ns"), nat(1), v("i")));
    expect(returned("rest_count")).toEqual(count(part(v("lines"), nat(1)), LINE));
    expect(returned("in_part")).toEqual(itemAt(part(v("ns"), nat(1)), v("i")));
  });

  test("an array pattern takes the item at each position, and the rest", () => {
    expect(bodyOf("two")).toEqual([bound("a", orUndefined(NAT), itemAt(v("ns"), nat(0))), bound("b", orUndefined(NAT), itemAt(v("ns"), nat(1))), { s: "return", value: v("b") }]);
    expect(bodyOf("others")).toEqual([bound("first", orUndefined(LINE), itemAt(v("lines"), nat(0))), bound("rest", LINES, part(v("lines"), nat(1))), { s: "return", value: v("rest") }]);
    expect(bodyOf("given")).toEqual([bound("a", orUndefined(NAT), itemAt(v("nat[]"), nat(0))), { s: "return", value: v("a") }]);
  });

  test("a law takes the same forms", () => {
    expect(lawOf("same_item")).toMatchObject({ lhs: itemAt(v("ns"), v("i")), rhs: itemAt(v("ns"), v("i")), k: orUndefined(NAT) });
    expect(lawOf("same_part")).toMatchObject({ lhs: part(v("ns"), v("i")), k: NATS });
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

test("join puts the separator between the strings of an array, and a comma where there is none", () => {
  const joined = (list: unknown, between: unknown) => op("string.join", list, between);
  expect(returned("listed")).toEqual(joined(v("names"), v("between")));
  expect(returned("commas")).toEqual(joined(v("names"), text(",")));
  expect(returned("skus_listed")).toEqual(joined({ ...over("map", v("lines"), "line", LINE, field("line", "sku")), to: STRING }, text(" ")));
  expect(returned("nicks")).toEqual({ v: "when", of: v("names"), name: "string[]", some: { v: "some", value: joined(v("string[]"), text("-")), k: orUndefined(STRING) }, none: { v: "none", k: orUndefined(STRING) } });
  expect(lawOf("same_listed")).toMatchObject({ lhs: joined(v("names"), text(",")), k: STRING });
});

test("startsWith, endsWith and includes on a string, and includes on an array as before", () => {
  const BOOL = { k: "bool" };
  expect(returned("starts")).toEqual(op("string.starts_with", v("name"), v("part")));
  expect(returned("ends")).toEqual(op("string.ends_with", op("string.concat", v("first"), v("last")), text("!")));
  expect(returned("holds")).toEqual(op("bool.and", op("string.includes", v("name"), text("a")), over("some", v("names"), "string", STRING, op("string.eq", v("string"), text("a")))));
  expect(returned("nick_starts")).toEqual({ v: "when", of: v("nick"), name: "string", some: { v: "some", value: op("string.starts_with", v("string"), v("part")), k: orUndefined(BOOL) }, none: { v: "none", k: orUndefined(BOOL) } });
  expect(lawOf("starts_with_first")).toMatchObject({ lhs: op("string.starts_with", op("string.concat", v("a"), v("b")), v("a")), k: BOOL });
});

test("a string's length against 0 or 1 is the comparison with the empty string, and an array's is a count", () => {
  const isEmpty = (of: unknown) => op("string.eq", of, text(""));
  expect(returned("empty")).toEqual(isEmpty(v("s")));
  expect(returned("filled")).toEqual(op("bool.not", isEmpty(v("s"))));
  for (const name of ["empty_is_0", "empty_below_1", "empty_0_is"]) expect(returned(name)).toEqual(returned("empty"));
  for (const name of ["filled_not_0", "filled_above_0", "filled_from_1", "filled_0_below"]) expect(returned(name)).toEqual(returned("filled"));
  expect(returned("filled_sku")).toEqual(op("bool.not", isEmpty(field("line", "sku"))));
  expect(returned("none_left")).toEqual(op("nat.eq", count(v("lines"), LINE), nat(0)));
  expect(lawOf("empty_has_no_length")).toMatchObject({ given: [isEmpty(v("s"))], lhs: isEmpty(v("s")), k: { k: "bool" } });
});

test("a string's length is its count of UTF-16 units, a Nat, anywhere but in a test for the empty string", async () => {
  const size = op("string.length", v("s"));
  const cases: readonly (readonly [code: string, value: unknown])[] = [
    ["s.length", size],
    ["s.length > 1", op("nat.gt", size, nat(1))],
    ["s.length === 2", op("nat.eq", size, nat(2))],
    ["3 <= s.trim().length", op("nat.le", nat(3), op("string.length", op("string.trim", v("s"))))],
    ["Math.max(s.length, 1) + 1", op("nat.add", op("nat.max", size, nat(1)), nat(1))],
    ["s.length < signed", op("int.lt", op("int.from_nat", size), v("signed"))],
    ["`${s.length}`", op("nat.show", size)],
    ["nick?.length", { v: "when", of: v("nick"), name: "string", some: { v: "some", value: op("string.length", v("string")), k: orUndefined(NAT) }, none: { v: "none", k: orUndefined(NAT) } }],
    ["names.toSorted((x, y) => x.length - y.length)", { v: "sort", list: v("names"), first: "x", second: "y", k: STRING, body: op("nat.le", op("string.length", v("x")), op("string.length", v("y"))) }],
    ["s.length === 0", op("string.eq", v("s"), text(""))],
  ];
  const { fns, problems } = await read(METHODS, "methods-length", cases.map(([code], i) => `export function f${i}(s: string, signed: Int, nick: string | undefined, names: string[]): boolean { const out = ${code}; return true; }\n`).join(""));
  expect(problems).toEqual([]);
  for (const [i, [code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body[0])]).toMatchObject([code, { s: "let", value }]);
}, T);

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
  const WRITE_REDUCER = "write the callback as (acc, x) => <expression>";
  const OUTSIDE = "compute it outside the proven function and pass the result in";
  const CONVERT = "convert it outside the proven function";
  const LOOP = "write a for...of loop";
  const SAME = "compare two values of the same type";
  const WHOLE = "compare the whole string, without a position";
  const EACH_LITERAL = "compare it against each literal, with ===";
  const POSITIONS = "pass whole-number positions that are not negative";
  const INDEX_ARRAY = "index an array, or compute it outside the proven function and pass the result in";
  const IN_CONST = "hold it in a const, test that in its own if first, e.g. `if (x === undefined) return ...`, and use the const after it";
  const OF_STRINGS = ["join on an array that isn't of strings isn't translated yet", "map each item to a string first"] as const;
  const DEEPER = ["`flat` with a depth other than 1 isn't translated yet", "flatten one level at a time, e.g. `xs.flat().flat()`"] as const;
  const TAKES_ARRAY = ["a callback that takes the array itself isn't translated yet", "read the array by its own name"] as const;
  const nested = (form: string) => `write ${form}(a, b) on two Nat values, one inside another for more`;
  const asText = (value: string, k: string) => `\`${value}\` is a ${k} used as text, and only a string, Nat, U32 or Int can be`;
  const byUnits = (form: string, fix = OUTSIDE) => [`\`${form}\` reads a string by UTF-16 position, and Bend has characters`, fix] as const;
  const lengthOfTag = ["`role` is a Role, and `length` takes only strings", "take a string in its place"] as const;
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["return ns.some((n, i, all) => n > i);", ...TAKES_ARRAY],
    ["return ns.some((n, i = 1) => n > i);", "a callback parameter that is optional, or takes the rest of them, isn't translated yet", WRITE],
    ["return ns.some((n) => { const twice = n + n; return twice > 2; });", "a callback with more than a `return` in its body isn't translated yet", WRITE],
    ["return ns.some(positive);", "a function passed by name (`positive`) isn't translated yet", WRITE],
    ["return ns.some(function (n) { return n > 1; });", "a callback that isn't an arrow function isn't translated yet", WRITE],
    ["return ns.some(async (n) => n > 1);", "an async callback isn't translated yet", WRITE],
    ["return ns.some(() => on);", "a callback that doesn't take the item isn't translated yet", WRITE],
    ["return ns.some((n) => n);", "`n` is used as a condition, and it is a Nat, not a boolean", "write the comparison, e.g. `amount !== 0`"],
    ["return ns.reduce((acc, n) => Math.max(acc, n)) > 1;", "reduce without a start value throws on an empty array", "pass the start value as the second argument"],
    ["return ns.reduce((acc, n, i, all) => all.length, 0) > 1;", ...TAKES_ARRAY],
    ["return ns.reduce((acc) => acc, 0) > 1;", "a callback that doesn't take the running value and the item isn't translated yet", WRITE_REDUCER],
    ["return ns.reduce((acc, n) => { const next = Math.max(acc, n); return next; }, 0) > 1;", "a callback with more than a `return` in its body isn't translated yet", WRITE_REDUCER],
    ["return ns.reduce(larger, 0) > 1;", "a function passed by name (`larger`) isn't translated yet", WRITE_REDUCER],
    ["return ns.reduce((acc, n) => Math.max(acc, n), 0, 1) > 1;", "`reduce` is translated only with a callback and a start value, and it is given 3 argument(s)", "write `xs.reduce((acc, x) => <expression>, start)`"],
    ["return ns.reduce((acc, n) => small, 0) > 1;", "`reduce` starts from a Nat, and its callback gives a U32", "hold the start value in a const with its type, e.g. `const start: U32 = ...`"],
    ["return ns.reduce((acc, n) => ns[0], 0) > 1;", "`ns[0]` may be undefined here", IN_CONST],
    ["const one = ns.find((n, i, all) => i > 1); return on;", ...TAKES_ARRAY],
    ["return ns.find((n) => n > 1) > 2;", "`ns.find((n) => n > 1)` may be undefined here", IN_CONST],
    ["return ns.findIndex((n, i, all) => i > 1) === 0;", ...TAKES_ARRAY],
    ["return ns.findIndex((n) => n > 1, on) === 0;", "`findIndex` is translated only with one argument, and it is given 2", WRITE],
    ["return ns.indexOf(1, 2) === 0;", "`indexOf` is translated only with one argument, and it is given 2", "write `xs.indexOf(x)`"],
    ["return lines.indexOf(lines[0] ?? { sku: name, priceCents: a, qty: b }) === 0;", "`indexOf` on LineItem isn't translated yet (only Nat, U32 and Int are, and string and boolean with === and !==)", "compare Nat, U32 or Int values, or branch on a tag"],
    ["return ns.indexOf(small) === 0;", "`indexOf` compares a Nat with a U32", SAME],
    ["const at: Nat = ns.indexOf(1); return on;", "`ns.indexOf(1)` is an Int where a Nat is expected, and an Int can be negative", "test that it is 0 or more and build the Nat in TypeScript, outside the proven function"],
    ["const last = ns.reduceRight((acc, n) => n, 0); return on;", "`reduceRight` on an array isn't translated yet", OUTSIDE],
    ["const all = rows.flat(2); return on;", ...DEEPER],
    ["const all = rows.flat(0); return on;", ...DEEPER],
    ["const all = rows.flat(a); return on;", ...DEEPER],
    ["const all = ns.flat(); return on;", "`flat` on a Nat[] isn't translated yet", "call it on an array of arrays"],
    ["const all = ns.flatMap((n) => n); return on;", "a `flatMap` callback that gives a Nat isn't translated yet", "give an array from it, e.g. `(x) => [x]`, or use `map`"],
    ["const all = rows.flatMap((row, i, all) => row); return on;", ...TAKES_ARRAY],
    ["const all = rows.flatMap((row) => row, on); return on;", "`flatMap` is translated only with one argument, and it is given 2", WRITE],
    ["ns.forEach((n) => n, on); return on;", "`forEach` is translated only with one argument, and it is given 2", LOOP],
    ["ns.forEach((n) => n); return on;", "a statement with no result (a call or `void`) isn't translated yet", "Bend is pure: compute a value, and return it or assign it to a `let` local"],
    ["ns.push(1); return on;", "`push` changes `ns` here, and the caller would see the change", "copy it first: const out = [...ns]"],
    ["return ns[0] > 1;", "`ns[0]` may be undefined here", IN_CONST],
    ["if (ns[0] === undefined) return on; return ns[0] > 1;", "`ns[0]` may be undefined here", IN_CONST],
    ["const one = ns[-1]; return on;", "`-1` is a negative position", POSITIONS],
    ["const one = ns.filter((n) => n > 1).at(-1); return on;", "`at` counts back from the end only of an array that a variable or a field holds", "hold the array in a const first, and write `xs.at(-1)` on that"],
    ["const one = ns[i]; return on;", "`i` is a Int, and a position in an array is a Nat", POSITIONS],
    ["const some = ns.slice(a, small); return on;", "`small` is a U32, and a position in an array is a Nat", POSITIONS],
    ["const one = gaps[0]; return on;", "`gaps[0]` reads an item that may itself be absent, so an absent item and a position past the end look the same", "put the optional value in a record, and make a list of those"],
    ...["name[0]", "name[a]", "role[0]", "name.at(0)", "name.charAt(a)", "name.charCodeAt(0)", "name.codePointAt(0)", "name.substr(1, 2)"].map((form) => [`const part = ${form}; return on;`, ...byUnits(form)] as const),
    ...["name.substring(1)", "name.slice(1)", "name.slice()"].map((form) => [`const part = ${form}; return on;`, ...byUnits(form, TEST_FIRST)] as const),
    ['const one = team["roles"]; return on;', 'indexing a Team (`team["roles"]`) isn\'t translated yet', INDEX_ARRAY],
    ["const [, second] = ns; return on;", "a hole in an array pattern (`[, b]`) isn't translated yet", "read the item by its position, e.g. `const b = xs[1]`"],
    ["const [[first]] = rows; return on;", "`[first]` takes apart a Nat[] | undefined, which may be absent", "name the value, test whether it is absent, and then read its parts"],
    ["const label = ns.join(); return on;", ...OF_STRINGS],
    ['const label = roles.join(","); return on;', ...OF_STRINGS],
    ["const label = names.join(role); return on;", "`role` is a Role, and `join` takes only strings", "write the separator as a string literal, or take a string"],
    ["return ns.includes(1, 2);", "`includes` is translated only with one argument, and it is given 2", "write `xs.includes(x)`"],
    ["return Math.min(a, b, 1) > 0;", "Math.min is translated only as Math.min(a, b), and it is given 3 argument(s)", nested("Math.min")],
    ["return Math.max(a) > 0;", "Math.max is translated only as Math.max(a, b), and it is given 1 argument(s)", nested("Math.max")],
    ["return Math.max(i, 0) > 0;", "Math.max on Int isn't translated yet (only Math.max(a, b) on two Nat values is)", nested("Math.max")],
    ["const label = `${name}: ${on}`; return on;", asText("on", "boolean"), CONVERT],
    ["const label = name + on; return on;", asText("on", "boolean"), CONVERT],
    ["const label = role + name; return on;", asText("role", "Role"), CONVERT],
    ['return name.startsWith("a", 1);', "`startsWith` with a position isn't translated yet", WHOLE],
    ['return name.endsWith("a", 1);', "`endsWith` with a position isn't translated yet", WHOLE],
    ['return name.includes("a", 1);', "`includes` with a position isn't translated yet", WHOLE],
    ['return role.startsWith("o");', "`role` is a Role, and `startsWith` takes only strings", EACH_LITERAL],
    ["return name.includes(role);", "`role` is a Role, and `includes` takes only strings", EACH_LITERAL],
    ["return role.length === 0;", ...lengthOfTag],
    ["return role.length > 1;", ...lengthOfTag],
    ["return i < small;", "< mixes Int and U32", "keep the two apart: bend-ts has no conversion yet"],
    ["return ns.includes(small);", "`includes` compares a Nat with a U32", SAME],
  ];
  const params = "a: Nat, b: Nat, i: Int, small: U32, name: string, on: boolean, ns: Nat[], lines: LineItem[], role: Role, roles: Role[], gaps: (Nat | undefined)[], rows: Nat[][], names: string[], team: Team";
  const refused = await read(METHODS, "methods-refused", `const positive = (n: Nat): boolean => n > 0;\nconst larger = (a: Nat, b: Nat): Nat => Math.max(a, b);\n${cases.map(([code], at) => `export function f${at}(${params}): boolean { ${code} }\n`).join("")}`);
  expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  expect(refused.fns.map((f) => f.name)).toEqual(["step"]);
}, T);

test("any other position whose subtraction can go below zero is refused, with the test that guards it", async () => {
  const belowZero = (difference: string) => `${difference} can go below zero, where JavaScript gives a negative number and Bend stops at 0`;
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["return ns[i - 1];", belowZero("i - 1"), "guard it: if (i >= 1) { ... }"],
    ["return ns[ns.length - i];", belowZero("ns.length - i"), "test the length first: ns.length >= i"],
    ["return ns[others.length - 1];", belowZero("others.length - 1"), "test the length first: others.length >= 1"],
    ["return ns.at(ns.length - 1);", belowZero("ns.length - 1"), "test the length first: ns.length >= 1"],
  ];
  const refused = await read(METHODS, "methods-below-zero", cases.map(([code], at) => `export function f${at}(ns: Nat[], others: Nat[], i: Nat): Nat | undefined { ${code} }\n`).join(""));
  expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
}, T);

test("a law that says an Int equals a U32 is refused", async () => {
  const refused = await read(METHODS, "methods-mixed-law", "export function same(a: Int): Int { return a; }\n", 'import { eq, law, type Int, type U32 } from "@bend-bridge/ts";\nimport { same } from "./methods.ts";\nexport const mixed = law((a: Int, b: U32) => eq(same(a), b));\n');
  expect(refused.problems).toEqual([{ where: "src/methods.laws.ts:3", problem: "eq mixes Int and U32", fix: "keep the two apart: bend-ts has no conversion yet" }]);
}, T);
