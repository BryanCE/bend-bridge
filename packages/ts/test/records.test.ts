// The keys and values of a Record: read where their order can't show, and refused everywhere else.
import { describe, expect, test } from "bun:test";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 600_000 };

const RECORDS: Fixture = {
  file: "records",
  imports: 'import type { Nat } from "@bend-bridge/ts";\nimport type { Prices, Shop, Stock } from "./types.ts";\n',
  types: `
export type Stock = Record<string, Nat>;
export interface Prices { apple: Nat; pear: Nat }
export interface Shop { stock: Stock; spare?: Stock }
`,
};
const PARAMS = "stock: Stock, shop: Shop, limits: Map<string, Nat>, prices: Prices, sku: string";

const NAT = { k: "num", bend: "Nat" };
const STRING = { k: "string" };
const v = (name: string) => ({ v: "var", name });
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const nat = (value: number) => ({ v: "lit", k: NAT, value });
const keys = (map: unknown = v("stock")) => ({ v: "listing", of: "keys", map, k: STRING });
const values = (map: unknown = v("stock")) => ({ v: "listing", of: "values", map, k: NAT });
const over = (how: string, list: unknown, item: string, k: unknown, body: unknown) => ({ v: "over", how, list, item, k, body });

/** Functions `f0`, `f1` and so on that each return one of `codes`, as a build reads them. */
const readEach = (name: string, type: string, codes: readonly string[]) =>
  read(RECORDS, name, codes.map((code, i) => `export function f${i}(${PARAMS}): ${type} { ${code} }\n`).join(""));

describe("the keys and values of a Record", () => {
  test("are a listing where only how many there are, or what a test says of them, is read", async () => {
    const cases: readonly (readonly [code: string, value: unknown])[] = [
      ["Object.values(stock).some((n) => n > 2)", over("some", values(), "n", NAT, op("nat.gt", v("n"), nat(2)))],
      ["Object.values(stock).every((n) => n > 2)", over("every", values(), "n", NAT, op("nat.gt", v("n"), nat(2)))],
      ["Object.keys(stock).some((key) => key === sku)", over("some", keys(), "key", STRING, op("string.eq", v("key"), v("sku")))],
      ["Object.keys(stock).length > 2", op("nat.gt", { v: "over", how: "count", list: keys(), k: STRING }, nat(2))],
      ["(Object.values(shop.stock)).length > 2", op("nat.gt", { v: "over", how: "count", list: values({ v: "field", of: v("shop"), field: "stock" }), k: NAT }, nat(2))],
    ];
    const { fns, problems } = await readEach("records-read", "boolean", [...cases.map(([code]) => `return ${code};`), "return Object.keys(stock).includes(sku);", "return Object.values(stock).includes(2);"]);
    expect(problems).toEqual([]);
    const returned = (i: number): unknown => plain(fns.find((f) => f.name === `f${i}`)?.body);
    for (const [i, [code, value]] of cases.entries()) expect([code, returned(i)]).toEqual([code, [{ s: "return", value }]]);
    expect(returned(cases.length)).toMatchObject([{ value: { v: "over", how: "some", list: keys(), k: STRING, body: { v: "op", op: "string.eq" } } }]);
    expect(returned(cases.length + 1)).toMatchObject([{ value: { v: "over", how: "some", list: values(), k: NAT, body: { v: "op", op: "nat.eq" } } }]);
  }, T);

  test("are spelled as JavaScript does in the guard a subtraction needs", async () => {
    const { problems } = await readEach("records-guard", "Nat", ["return Object.keys(stock).length - 1;"]);
    expect(problems.map((p) => p.fix)).toEqual(["test the length first: Object.keys(stock).length >= 1"]);
  }, T);

  test("are refused where their order shows, as are entries and what is no Record, each with its fix", async () => {
    const order = (of: string) => ["the order of a record's keys is not translated", `use it only through .length, .some, .every or .includes, or pass the ${of} in as an array`] as const;
    const NO_PAIR = ["`Object.entries` gives pairs of a key and a value, and bend-ts has no type for a pair your types don't declare", "use `Object.keys` or `Object.values` through .length, .some, .every or .includes, or pass the entries in as an array of records"] as const;
    const notRecord = (text: string, kind: string, of: string) => [`\`${text}\` is a ${kind}, and \`Object.${of}\` is translated only of a Record<string, T>`, "hold the values in a Record, or read the fields by name"] as const;
    const cases: readonly (readonly [code: string, why: readonly [problem: string, fix: string]])[] = [
      ["const held = Object.keys(stock); return held.length > 1;", order("keys")],
      ["for (const n of Object.values(stock)) { if (n > 1) return true; } return false;", order("values")],
      ["return Object.values(stock).map((n) => n + 1).length > 1;", order("values")],
      ['return Object.keys(stock).join(",") === sku;', order("keys")],
      ["return Object.keys(stock)[0] === sku;", order("keys")],
      ["return Object.keys(stock).indexOf(sku) === 0;", order("keys")],
      ["return [...Object.keys(stock)].length > 1;", order("keys")],
      ["return Object.values(stock).some((n, i) => n > i);", order("values")],
      ["return Object.entries(stock).length > 1;", NO_PAIR],
      ["return Object.entries(stock).some(([key, n]) => key === sku && n > 1);", NO_PAIR],
      ["return Object.keys(limits).length > 1;", notRecord("limits", "map", "keys")],
      ["return Object.values(prices).length > 1;", notRecord("prices", "Prices", "values")],
    ];
    const { problems } = await readEach("records-refused", "boolean", cases.map(([code]) => code));
    expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, why]) => [...why]));
  }, T);
});
