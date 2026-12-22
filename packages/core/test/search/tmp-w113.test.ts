import { test } from "bun:test";
import type { K, Value } from "../../src/index.ts";
import { ACCOUNT, at, field, lawWithDefs, lit, NAT, search, T, v } from "./fixtures.ts";
const maybe: K = { k: "maybe", inner: ACCOUNT, style: "undefined" };
const zero = lit(NAT, 0);
const when = (of: Value, name: string, some: Value, none: Value): Value => ({ v: "when", of, name, some, none, at });
const direct = when(v("cut"), "c", field("c", "seats"), zero);
const nested = when(when(v("cut"), "c", { v: "some", value: field("c", "seats"), k: { k: "maybe", inner: NAT, style: "undefined" }, at }, { v: "none", k: { k: "maybe", inner: NAT, style: "undefined" }, at }), "x", v("x"), zero);
test("tmp113", () => {
  const { l, module } = lawWithDefs("cut", { cut: maybe }, nested, direct, [], NAT);
  console.log(module.slice(-1500));
  const r = search([l], 20, module);
  console.log(JSON.stringify(r.found.map((f) => [f.body, f.how, f.law.name]), null, 1), r.attempts);
  for (const x of r.open) console.log(x.output);
}, T);
import { COUPON, BOOL, op, make } from "./fixtures.ts";
const some = (value: Value, inner: K): Value => ({ v: "some", value, k: { k: "maybe", inner, style: "undefined" }, at });
const none = (inner: K): Value => ({ v: "none", k: { k: "maybe", inner, style: "undefined" }, at });
const isFlat = (x: string): Value => ({ v: "is", of: v(x), type: COUPON, tags: ["flat"], at } as unknown as Value);
const cases: [string, Record<string, K>, Value, Value, K][] = [
  ["union", { cu: { k: "maybe", inner: COUPON, style: "undefined" } }, when(when(v("cu"), "c", some(isFlat("c"), BOOL), none(BOOL)), "x", v("x"), lit(BOOL, false)), when(v("cu"), "c", isFlat("c"), lit(BOOL, false)), BOOL],
  ["bool", { fl: { k: "maybe", inner: BOOL, style: "undefined" } }, when(v("fl"), "c", { v: "pick", cond: v("c"), yes: lit(NAT, 1), no: lit(NAT, 1), at }, lit(NAT, 1)), lit(NAT, 1), NAT],
  ["plain", { mm: { k: "maybe", inner: NAT, style: "undefined" } }, when(v("mm"), "c", v("c"), zero), when(v("mm"), "c", op("nat.add", lit(NAT, 0), v("c")), zero), NAT],
];
test.each(cases)("tmp %s", (name, params, l0, r0, k) => {
  const { l, module } = lawWithDefs("t_" + name, params, l0, r0, [], k);
  console.log(module.slice(module.indexOf("# law.")));
  const r = search([l], 20, module);
  console.log(JSON.stringify(r.found.map((f) => [f.body, f.how, f.law.name]), null, 1), r.attempts);
  for (const x of r.open) console.log(x.output);
}, T);
void make;
