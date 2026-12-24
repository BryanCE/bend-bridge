// Forms on objects and maps: `Object.hasOwn`, `in`, `Object.assign`, `structuredClone`, and a `Map` that a local holds and changes.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BuildReport } from "../src/generator/report.ts";
import { buildBeside, projectOf } from "./helpers.ts";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 600_000 };

const OBJECTS: Fixture = {
  file: "objects",
  imports: 'import type { Nat } from "@bend-bridge/ts";\nimport type { Line, Named, Pack, Shape, Stock } from "./types.ts";\n',
  types: `
export type Stock = Record<string, Nat>;
export interface Line { sku: string; qty: Nat }
export interface Pack { line: Line; note: string }
export type Shape = { kind: "circle"; radius: Nat; name: string } | { kind: "ring"; radius: Nat; hole: Nat; name: string } | { kind: "square"; side: Nat; name: string };
export type Named = { kind: "person"; nick?: string } | { kind: "place" };
`,
};
const PARAMS = "stock: Stock, limits: Map<string, Nat>, line: Line, other: Line, pack: Pack, shape: Shape, named: Named, sku: string, names: string[], n: Nat, on: boolean";

const NAT = { k: "num", bend: "Nat" };
const STRING = { k: "string" };
const LIMITS = { k: "map", value: NAT, style: "map" };
const ref = (name: string) => ({ k: "ref", name });
const v = (name: string) => ({ v: "var", name });
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const nat = (value: number) => ({ v: "lit", k: NAT, value });
const field = (of: unknown, name: string) => ({ v: "field", of, field: name });
const lookup = (map: unknown, key: unknown) => ({ v: "lookup", map, key });
const has = (map: unknown, key: unknown) => ({ v: "is", of: lookup(map, key), type: { k: "maybe", inner: NAT, style: "undefined" }, tags: ["some"] });
const ret = (value: unknown) => ({ s: "return", value });
const line = (fields: Record<string, unknown>) => ({ v: "make", type: ref("Line"), fields });

type Case = readonly [type: string, code: string];

/** Functions `f0`, `f1` and so on, one for each of `cases`, as a build reads them. */
const readEach = (name: string, cases: readonly Case[]) =>
  read(OBJECTS, name, cases.map(([type, code], i) => `export function f${i}(${PARAMS}): ${type} { ${code} }\n`).join(""));

/** Each case's body in the host IR, with every one of them read and nothing refused. */
const bodiesOf = async (name: string, cases: readonly Case[]): Promise<readonly unknown[]> => {
  const { fns, problems } = await readEach(name, cases);
  expect(problems).toEqual([]);
  return cases.map((_, i) => plain(fns.find((f) => f.name === `f${i}`)?.body));
};

/** Each case, by its code, reads as the body beside it. */
const readAs = async (name: string, cases: readonly (readonly [...Case, body: unknown])[]): Promise<void> => {
  const bodies = await bodiesOf(name, cases.map(([type, code]) => [type, code]));
  for (const [i, [, code, body]] of cases.entries()) expect([code, bodies[i]]).toMatchObject([code, body]);
};

/** Each case is refused, for the reason and with the fix beside it. */
const refusedAs = async (name: string, cases: readonly (readonly [...Case, problem: string, fix: string])[]): Promise<void> => {
  const { problems } = await readEach(name, cases.map(([type, code]) => [type, code]));
  expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, , problem, fix]) => [problem, fix]));
};

describe("Object.hasOwn", () => {
  test("asks whether a record has a key, and the value there is present after it", async () => {
    const present = has(v("stock"), v("sku"));
    const opened = { v: "when", of: lookup(v("stock"), v("sku")), name: "nat", some: v("nat"), none: nat(0) };
    await readAs("objects-has-own", [
      ["boolean", "return Object.hasOwn(stock, sku);", [ret(present)]],
      ["boolean", 'return !Object.hasOwn(stock, "apple");', [ret(op("bool.not", has(v("stock"), { v: "lit", k: STRING, value: "apple" })))]],
      ["Nat", "if (Object.hasOwn(stock, sku)) return 1; return 0;", [{ s: "if", cond: present, yes: [ret(nat(1))], no: [] }, ret(nat(0))]],
      ["Nat", "return Object.hasOwn(stock, sku) ? stock[sku]! : 0;", [ret(opened)]],
      ["Nat", "return Object.hasOwn(stock, sku) ? stock[sku] ?? 7 : 0;", [ret(opened)]],
    ]);
  }, T);

  // `sku` may be "constructor", which every object answers to.
  test("is asked for where a record is read by any string without it", async () => {
    const cases: readonly Case[] = [
      ["boolean", "return sku in stock;"],
      ["boolean", "return stock[sku] !== undefined;"],
      ["Nat", "return stock[sku] ?? 0;"],
    ];
    const { problems } = await readEach("objects-has-own-refused", cases);
    expect(problems.length).toBe(cases.length);
    for (const { fix } of problems) expect(fix).toContain("Object.hasOwn(stock, sku)");
  }, T);
});

describe("in", () => {
  test("tells the cases of a union that have a field from those that don't", async () => {
    const round = { v: "is", of: v("shape"), type: ref("Shape"), tags: ["circle", "ring"] };
    await readAs("objects-in-union", [
      ["boolean", 'return "radius" in shape;', [ret(round)]],
      ["boolean", 'return "hole" in shape;', [ret({ ...round, tags: ["ring"] })]],
      ["Nat", 'return "radius" in shape ? shape.radius : shape.side;', [ret({
        v: "cases", on: v("shape"), name: "shape2", type: ref("Shape"), arms: [{ tags: ["circle", "ring"], value: field(v("shape2"), "radius") }], otherwise: field(v("shape2"), "side"),
      })]],
      ["Nat", 'if ("radius" in shape) return shape.radius; return shape.side;', [
        { s: "branch", on: "shape", arms: [{ tags: ["circle", "ring"], body: [ret(field(v("shape"), "radius"))] }], otherwise: [] },
        ret(field(v("shape"), "side")),
      ]],
      ["Nat", 'if (!("side" in shape)) return shape.radius; return shape.side;', [
        { s: "branch", on: "shape", arms: [{ tags: ["square"], body: [] }], otherwise: [ret(field(v("shape"), "radius"))] },
        ret(field(v("shape"), "side")),
      ]],
      ["Nat", 'if ("hole" in shape && shape.hole > n) return shape.hole; return 0;', [{ s: "branch", on: "shape", arms: [{ tags: ["ring"] }] }, ret(nat(0))]],
    ]);
  }, T);

  test("is refused on anything else, and the fix says which two it takes", async () => {
    const cases: readonly Case[] = [
      ["boolean", 'return "nick" in named;'],
      ["boolean", 'return "kind" in shape;'],
      ["boolean", 'return "name" in shape;'],
      ["boolean", "return sku in shape;"],
      ["boolean", 'return "qty" in line;'],
      ["boolean", "return sku in limits;"],
      ["boolean", "return 0 in names;"],
      ["boolean", 'if ("nick" in named) return true; return false;'],
    ];
    const FIX = 'use it for a key of a `Record<string, T>`, as in `"apple" in stock`, or for a field that some cases of a union have and the others don\'t, as in `"radius" in shape`';
    await refusedAs("objects-in-refused", cases.map(([type, code]) => [type, code, "this use of `in` isn't translated yet", FIX]));
  }, T);
});

describe("Object.assign", () => {
  const zeroed = line({ sku: field(v("line"), "sku"), qty: nat(0) });
  test("into a new object is the literal that spreads what it is given", async () => {
    await readAs("objects-assign", [
      ["Line", "return Object.assign({}, line, { qty: 0 });", [ret(zeroed)]],
      ["Line", "return { ...line, qty: 0 };", [ret(zeroed)]],
      ["Line", "return Object.assign({}, line, { qty: 5 }, { qty: 0 });", [ret(zeroed)]],
      ["Line", "return Object.assign({}, { ...line }, ({ qty: 0 }));", [ret(zeroed)]],
      ["Line", "return Object.assign({}, { sku, qty: n });", [ret(line({ sku: v("sku"), qty: v("n") }))]],
      ["Line", "return Object.assign({}, line);", [ret(line({ sku: field(v("line"), "sku"), qty: field(v("line"), "qty") }))]],
      ["Nat", "const next = Object.assign({}, line, { qty: 0 }); return next.qty;", [{ s: "let", name: "next", k: ref("Line"), value: zeroed }, ret(field(v("next"), "qty"))]],
    ]);
  }, T);

  test("is refused where it changes an object, joins two that are held, or makes a Record", async () => {
    const into = (text: string) => [`\`Object.assign\` changes \`${text}\` in place`, "start from a new object, `Object.assign({}, a, { field: value })`, or write the spread: `{ ...a, field: value }`"] as const;
    await refusedAs("objects-assign-refused", [
      ["Line", "return Object.assign(line, { qty: 0 });", ...into("line")],
      ["Line", "return Object.assign({ qty: 0 }, line);", ...into("{ qty: 0 }")],
      ["Line", "return Object.assign({}, line, other);", "a spread after another spread isn't translated yet", "put the one spread first"],
      ["Line", "return Object.assign({}, { qty: 0 }, line);", "a spread after a field isn't translated yet", "put the one spread first"],
      ["Stock", "return Object.assign({}, stock, { [sku]: 1 });", "`Object.assign` drops the key `__proto__` of a Record, where a spread keeps it", "write the spread: `{ ...stock, [key]: value }`"],
    ]);
  }, T);
});

test("structuredClone is the value it is given", async () => {
  await readAs("objects-clone", [
    ["Line", "return structuredClone(line);", [ret(v("line"))]],
    ["string", "return structuredClone(pack).line.sku;", [ret(field(field(v("pack"), "line"), "sku"))]],
    ["string[]", "return structuredClone(names);", [ret(v("names"))]],
    ["Line", "return structuredClone({ sku, qty: 1 });", [ret(line({ sku: v("sku"), qty: nat(1) }))]],
  ]);
  await refusedAs("objects-clone-refused", [["Nat", "const seen = new Set(names); return structuredClone(seen).size;", "a Set crosses out of the function here", "read its items as an array: `[...seen]`"]]);
}, T);

describe("a Map in a local", () => {
  const start = (name = "seen") => ({ s: "let", name, k: LIMITS, value: { v: "entries", entries: [], k: LIMITS } });
  const put = (key: unknown, value: unknown) => ({ s: "set", name: "seen", value: { v: "entries", base: v("seen"), entries: [{ key, value }], k: LIMITS } });
  const read = ret({ v: "when", of: lookup(v("seen"), v("sku")), some: v("nat"), none: nat(0) });

  test("starts empty with its type on either side, and each set gives the local the Map after it", async () => {
    const body = [start(), put(v("sku"), v("n")), read];
    await readAs("objects-map", [
      ["Nat", "const seen = new Map<string, Nat>(); seen.set(sku, n); return seen.get(sku) ?? 0;", body],
      ["Nat", "const seen: Map<string, Nat> = new Map(); seen.set(sku, n); return seen.get(sku) ?? 0;", body],
      ["Nat", "let seen = new Map<string, Nat>(); seen.set(sku, n); return seen.get(sku) ?? 0;", body],
      ["Map<string, Nat>", "const seen = new Map<string, Nat>(); seen.set(sku, n); return seen;", [start(), put(v("sku"), v("n")), ret(v("seen"))]],
    ]);
  }, T);

  test("has, size, and set in a loop or a callback", async () => {
    const once = { s: "if", cond: op("bool.not", has(v("seen"), v("x"))), yes: [put(v("x"), nat(1))], no: [] };
    await readAs("objects-map-reads", [
      ["Nat", "const seen = new Map<string, Nat>(); for (const x of names) { if (!seen.has(x)) seen.set(x, 1); } return seen.get(sku) ?? 0;", [start(), { s: "each", item: "x", body: [once] }, read]],
      ["Nat", "const seen = new Map<string, Nat>(); names.forEach((x) => seen.set(x, n)); return seen.get(sku) ?? 0;", [start(), { s: "each", item: "x", body: [put(v("x"), v("n"))] }, read]],
      ["Nat", "const seen = new Map<string, Nat>(); return seen.size;", [start(), ret({ v: "over", how: "count", list: { v: "listing", of: "keys", map: v("seen"), k: STRING }, k: STRING })]],
      ["Nat", "return limits.has(sku) ? limits.get(sku) ?? 7 : 0;", [ret({ v: "when", of: lookup(v("limits"), v("sku")), name: "nat", some: v("nat"), none: nat(0) })]],
      ["boolean", "return limits.has(sku);", [ret(has(v("limits"), v("sku")))]],
    ]);
  }, T);

  test("is refused where something else holds it, and in every form that shows its order, each with its fix", async () => {
    const RECORD = "hold the values in a Record, and build a new one: `{ ...stock, [key]: value }`";
    const OUTSIDE = "work on the Map in TypeScript, outside the proven function, and pass the result in";
    await refusedAs("objects-map-refused", [
      ["boolean", "limits.set(sku, 1); return on;", "`set` changes `limits` here, and the caller would see the change", RECORD],
      ["boolean", "const held = limits; held.set(sku, 1); return on;", "`set` changes `held` here, and `held` isn't a copy, so whatever else holds the Map would see the change", RECORD],
      ["boolean", "const seen = new Map<string, Nat>(); const all = [seen]; seen.set(sku, 1); return on;", "`set` changes `seen` here, and `seen` is already used as a whole value above", RECORD],
      ["boolean", "const seen = new Map<string, Nat>(); const more = seen.set(sku, 1); return on;", "`set` used as a value isn't translated yet", "put each `set` on a line of its own, and use the Map after it"],
      ["boolean", "const seen = new Map(); return on;", "nothing says what this `new Map()` holds", "write its types: `new Map<string, Nat>()`"],
      ["boolean", 'const seen = new Map<string, Nat>([["a", 1]]); return on;', "`new Map` with entries isn't translated yet", "start an empty one, and put each entry in on a line of its own: `stock.set(key, value)`"],
      ["boolean", "const seen = new Map<string, Nat>(); seen.clear(); return on;", "`clear`, which changes a Map in place, isn't translated yet", "use a new one: `new Map()`"],
      ["boolean", "const seen = new Map<string, Nat>(); seen.forEach((x) => {}); return on;", "`forEach` on a Map isn't translated yet", OUTSIDE],
      ["boolean", "const seen = new Map<string, Nat>(); return [...seen.keys()].length > 1;", "`keys` on a Map isn't translated yet", OUTSIDE],
      ["boolean", "const seen = new Map<string, Nat>(); for (const x of seen) { if (on) return on; } return on;", "`seen` is a map, and only an array can be looped over", "loop over an array, or build one in TypeScript and pass it in"],
      ["boolean", "const seen = new Map<Nat, Nat>(); return on;", "Map keys must be string (Bend maps are keyed by String), got Nat", "key the map by a string, e.g. String(id)"],
    ]);
  }, T);
});

test("a build proves a law about each form, and each agrees with the original", async () => {
  const source = `import type { Nat } from "@bend-bridge/ts";

export type Shape = { kind: "circle"; radius: Nat } | { kind: "square"; side: Nat };
export interface Line { sku: string; qty: Nat }

export function stocked(stock: Record<string, Nat>, sku: string): boolean {
  return Object.hasOwn(stock, sku);
}

export function extent(shape: Shape): Nat {
  if ("radius" in shape) return shape.radius;
  return shape.side;
}

export function emptied(line: Line): Line {
  return Object.assign({}, line, { qty: 0 });
}

export function copied(line: Line): Line {
  return structuredClone(line);
}

export function tallied(xs: string[], key: string): Nat {
  const seen = new Map<string, Nat>();
  for (const x of xs) {
    if (!seen.has(x)) seen.set(x, 1);
  }
  return seen.get(key) ?? 0;
}

export function distinct(xs: string[]): Nat {
  const seen: Map<string, boolean> = new Map();
  for (const x of xs) seen.set(x, true);
  return seen.size;
}
`;
  const laws = `import { eq, law, type Nat } from "@bend-bridge/ts";
import { copied, distinct, emptied, extent, type Line, stocked, tallied } from "./objects.ts";

export const has_what_it_holds = law(() => eq(stocked({ pen: 1 }, "pen"), true));
export const lacks_what_it_does_not = law(() => eq(stocked({ pen: 1 }, "ink"), false));
export const circle_by_radius = law((radius: Nat) => eq(extent({ kind: "circle", radius }), radius));
export const square_by_side = law((side: Nat) => eq(extent({ kind: "square", side }), side));
export const emptied_has_none = law((line: Line) => eq(emptied(line), { sku: line.sku, qty: 0 }));
export const a_copy_is_the_same = law((line: Line) => eq(copied(line), line));
export const none_seen = law((key: string) => eq(tallied([], key), 0));
export const seen_once = law(() => eq(tallied(["a", "b", "a"], "a"), 1));
export const two_distinct = law(() => eq(distinct(["a", "b", "a"]), 2));
`;
  const dir = projectOf("objects-build", "objects", source, laws);
  const b = await buildBeside(dir);
  expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
  expect(b.code).toBe(0);
  const { functions } = JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as BuildReport;
  expect(functions.map((f) => f.name).sort()).toEqual(["copied", "distinct", "emptied", "extent", "stocked", "tallied"]);
  for (const { compared } of functions) expect([compared.reading, compared.agreed]).toEqual([compared.cases, compared.cases]);
}, 600_000);
