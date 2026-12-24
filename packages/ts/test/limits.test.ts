// A build of functions whose results can pass what JavaScript holds exactly: each law is proven, and the report prints what it needs to stay exact.
import { expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BuildReport } from "../src/generator/report.ts";
import { agreedOrPastBend, build, workCopy } from "./helpers.ts";

const CART = `import type { Nat } from "@bend-bridge/ts";

export interface Line { price: Nat; qty: Nat }

export function lineTotal(line: Line): Nat {
  return line.price * line.qty;
}

export function subtotal(lines: Line[]): Nat {
  let total = 0;
  for (const line of lines) total += lineTotal(line);
  return total;
}

export function sample(price: Nat, qty: Nat): Nat {
  if (price > 1000 || qty > 1000) return 0;
  return price * qty;
}
`;
const LAWS = `import { eq, law, type Nat } from "@bend-bridge/ts";
import { lineTotal, sample, subtotal, type Line } from "./cart.ts";

export const either_way = law((a: Nat, b: Nat) => eq(lineTotal({ price: a, qty: b }), lineTotal({ price: b, qty: a })));
export const one_line = law((line: Line) => eq(subtotal([line]), lineTotal(line)));
export const free_sample = law((price: Nat) => eq(sample(price, 0), 0));
`;

test("a product and a running total are proven, and each law says which results have to stay exact", () => {
  const dir = workCopy("cart", "access");
  const src = (name: string) => join(dir, "src", name);
  for (const name of ["access.ts", "access.laws.ts", "orders.ts", "orders.laws.ts"]) rmSync(src(name));
  writeFileSync(join(dir, "bend-ts.json"), '{ "prove": ["src/cart.ts"] }\n');
  writeFileSync(src("cart.ts"), CART);
  writeFileSync(src("cart.laws.ts"), LAWS);
  const b = build(dir);
  expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
  expect(b.code).toBe(0);

  const { laws, functions } = JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as BuildReport;
  const product = { what: "line.price * line.qty", at: "src/cart.ts:6" };
  expect(laws.map((l) => [l.name, l.limits])).toEqual([
    ["either_way", [product]],
    ["one_line", [product, { what: "total + lineTotal(line)", at: "src/cart.ts:11" }]],
    // Its own guard keeps the product in range, so the law holds for every input.
    ["free_sample", []],
  ]);
  expect(b.out).toContain("      for every input where JavaScript holds this exactly, up to 2^53 - 1 (9007199254740991) on either side of 0:\n        line.price * line.qty (src/cart.ts:6)\n");
  const eitherWay = laws.find((l) => l.name === "either_way")?.sampled;
  expect(eitherWay?.beyondExact).toBeGreaterThan(0);
  expect(eitherWay?.applied).toBe((eitherWay?.cases ?? 0) - (eitherWay?.beyondExact ?? 0));
  // Every input that stays exact agrees with the reading, and with the translation where compiled Bend holds it too.
  for (const { compared } of functions) expect([compared.reading, agreedOrPastBend(compared)]).toEqual([compared.cases - compared.beyondExact, compared.cases - compared.beyondExact]);
}, 600_000);
