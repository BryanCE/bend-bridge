// Host functions written as JSON and read back: nothing about them changes on the way.
import { describe, expect, test } from "bun:test";
import { declsByName } from "../src/emit-bend.ts";
import type { HostFn, Stmt, Value } from "../src/host-ir.ts";
import { hostFromJson, hostToJson } from "../src/host-json.ts";
import type { K } from "../src/ir.ts";
import { runHost } from "../src/run-host.ts";

const NAT: K = { k: "num", bend: "Nat" };
const BOOL: K = { k: "bool" };
const STATE: K = { k: "ref", name: "State" };
const STOCK: K = { k: "map", value: NAT, style: "record", helper: "map_of_nat" };
const at = "orders.ts:1";
const n: Value = { v: "var", name: "n", at };
const lit = (k: K, value: string | number | boolean): Value => ({ v: "lit", k, value, at });

const values: readonly Value[] = [
  n,
  { v: "field", of: { v: "var", name: "state", at }, field: "cents", at },
  { v: "pick", cond: lit(BOOL, true), yes: n, no: lit(NAT, 0), at },
  { v: "is", of: { v: "var", name: "state", at }, type: STATE, tags: ["open", "$map"], at },
  { v: "when", of: { v: "field", of: { v: "var", name: "state", at }, field: "tip", at }, name: "nat", some: { v: "var", name: "nat", at }, none: lit(NAT, 0), at },
  { v: "bind", name: "twice", k: NAT, value: { v: "op", op: "nat.add", args: [n, n], at }, body: { v: "op", op: "nat.mul", args: [{ v: "var", name: "twice", at }, { v: "var", name: "twice", at }], at }, at },
  { v: "cases", on: { v: "var", name: "state", at }, name: "it", type: STATE, arms: [{ tags: ["paid", "$map"], value: { v: "field", of: { v: "var", name: "it", at }, field: "cents", at } }], otherwise: lit(NAT, 0), at },
  { v: "make", type: STATE, tag: "paid", fields: new Map([["cents", n], ["__proto__", lit(NAT, 1)], ["$map", lit(NAT, 2)]]), at },
  { v: "make", type: STATE, tag: "open", fields: new Map(), at },
  { v: "make", type: { k: "ref", name: "Line" }, tag: undefined, fields: new Map([["inner", { v: "make", type: STATE, tag: undefined, fields: new Map([["cents", n]]), at }]]), at },
  { v: "wrap", type: "Label", is: "number", value: n, at },
  { v: "call", fn: "orders.ts#total", args: [n, n], at },
  { v: "op", op: "nat.add", args: [n, lit(NAT, 2 ** 53 - 1)], at },
  { v: "op", op: "int.abs", args: [lit({ k: "num", bend: "Int" }, -1)], at },
  { v: "list", k: { k: "array", item: NAT, readonly: true }, items: [n], at },
  { v: "list", k: NAT, items: [], at },
  { v: "tuple", items: [n, { v: "make", type: STATE, tag: undefined, fields: new Map([["cents", n]]), at }], k: { k: "ref", name: "Pair" }, at },
  { v: "item", of: { v: "var", name: "pair", at }, index: 1, at },
  { v: "join", k: NAT, parts: [{ v: "list", k: NAT, items: [n], at }, { v: "var", name: "ns", at }], at },
  { v: "over", how: "some", list: { v: "var", name: "ns", at }, item: "x", k: NAT, body: lit(BOOL, true), at },
  { v: "over", how: "some", list: { v: "var", name: "ns", at }, item: "x", index: "i", k: NAT, body: lit(BOOL, true), at },
  { v: "over", how: "map", list: { v: "var", name: "ns", at }, item: "x", k: NAT, to: BOOL, body: lit(BOOL, true), at },
  { v: "over", how: "find", list: { v: "var", name: "ns", at }, item: "x", k: NAT, body: lit(BOOL, true), at },
  { v: "over", how: "findIndex", list: { v: "var", name: "ns", at }, item: "x", k: NAT, body: lit(BOOL, true), at },
  { v: "over", how: "fold", list: { v: "var", name: "ns", at }, item: "x", k: NAT, acc: "sum", init: lit(NAT, 0), to: NAT, body: { v: "var", name: "sum", at }, at },
  { v: "over", how: "count", list: { v: "var", name: "ns", at }, k: NAT, at },
  { v: "sort", list: { v: "var", name: "ns", at }, first: "a", second: "b", k: NAT, body: { v: "op", op: "nat.le", args: [{ v: "var", name: "a", at }, { v: "var", name: "b", at }], at }, at },
  { v: "series", count: n, to: NAT, body: lit(NAT, 0), at },
  { v: "series", count: n, index: "i", to: NAT, body: { v: "var", name: "i", at }, at },
  { v: "reverse", list: { v: "var", name: "ns", at }, at },
  { v: "flat", list: { v: "list", k: { k: "array", item: NAT }, items: [{ v: "var", name: "ns", at }], at }, at },
  { v: "at", list: { v: "var", name: "ns", at }, index: n, at },
  { v: "slice", list: { v: "var", name: "ns", at }, from: n, at },
  { v: "slice", list: { v: "var", name: "ns", at }, from: lit(NAT, 0), to: n, at },
  { v: "lookup", map: { v: "var", name: "stock", at }, key: lit({ k: "string" }, "$map"), at },
  { v: "entries", k: STOCK, entries: [], at },
  { v: "entries", k: STOCK, base: { v: "var", name: "stock", at }, entries: [{ key: lit({ k: "string" }, "__proto__"), value: n }, { key: lit({ k: "string" }, "a"), value: lit(NAT, 1) }], at },
  lit({ k: "string" }, "a \"quote\"\n\u2028 é 😀"),
  lit(BOOL, false),
];

const ret: Stmt = { s: "return", value: n, at };
const stmts: readonly Stmt[] = [
  ...values.map((value): Stmt => ({ s: "return", value, at })),
  { s: "let", name: "sum", k: NAT, value: n, at },
  { s: "set", name: "sum", value: n, at },
  { s: "each", item: "line", k: NAT, list: { v: "list", k: NAT, items: [n], at }, body: [ret, { s: "continue", at }, { s: "break", at }], at },
  { s: "each", item: "line", index: "i", k: NAT, list: { v: "var", name: "ns", at }, body: [ret], at },
  { s: "count", index: "i", from: lit(NAT, 0), to: n, body: [ret, { s: "continue", at }, { s: "break", at }], at },
  { s: "if", cond: lit(BOOL, true), yes: [ret], no: [], at },
  { s: "branch", on: "state", arms: [{ tags: ["open", "paid"], body: [ret] }], otherwise: [ret], at },
];

const fn = (body: readonly Stmt[]): HostFn => ({ id: "orders.ts#f", name: "f", doc: ["What f does."], params: [{ name: "state", k: STATE }, { name: "n", k: NAT }], ret: NAT, body, at });

describe("host functions as JSON", () => {
  test("every kind of value and statement comes back equal, an undefined tag included", () => {
    for (const s of stmts) expect(hostFromJson(hostToJson([fn([s])]))).toStrictEqual([fn([s])]);
    expect(hostFromJson(hostToJson([]))).toStrictEqual([]);
  });

  test("a function read back runs as the one that was written", () => {
    const pay = fn([{ s: "return", value: { v: "make", type: STATE, tag: "paid", fields: new Map([["cents", n]]), at }, at }]);
    const decls = declsByName({
      decls: [{ kind: "union", name: "State", bendName: "State", tsExpr: "App.State", tagKey: "status", cases: [{ tag: "open", ctor: "Open", fields: [] }, { tag: "paid", ctor: "Paid", fields: [{ ts: "cents", bend: "cents", type: NAT }] }] }],
      problems: [], renames: [], maps: [], inline: [], aliases: [],
    });
    const back = new Map(hostFromJson(hostToJson([pay])).map((f) => [f.id, f]));
    expect(runHost(back, decls, pay.id, [{ status: "open" }, 7])).toEqual({ kind: "value", value: { status: "paid", cents: 7 } });
  });

  test("text that isn't host functions is refused", () => {
    for (const text of ["{}", "[1]", '[{"id":"f"}]']) expect(() => hostFromJson(text)).toThrow("this text isn't host functions written by hostToJson");
  });
});
