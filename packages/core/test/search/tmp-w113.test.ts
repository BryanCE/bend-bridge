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
