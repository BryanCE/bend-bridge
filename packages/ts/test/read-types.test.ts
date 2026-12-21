// The type reader on its own: what it records about each TS shape.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { usesInt } from "@bend-bridge/core";
import { readTypes } from "../src/generator/read-types.ts";

const r = await readTypes(join(import.meta.dir, "fixtures", "shapes", "src", "types.ts"), new Set());

test("one map builder per value type, with every host shape it is used with", () => {
  expect(r.problems).toEqual([]);
  expect(r.maps).toEqual([{ helper: "bendts.map_from0", value: { k: "num", bend: "Nat" }, styles: ["record", "map"] }]);
});

test("`x?: T | null` is nullish; null, undefined and `?:` keep their own style", () => {
  const absent = r.decls.find((d) => d.name === "Absent");
  expect(absent?.kind === "record" ? absent.fields.map((f) => [f.ts, f.type.k === "maybe" ? f.type.style : f.type.k]) : []).toEqual([
    ["a", "nullish"], ["b", "null"], ["c", "undefined"], ["d", "undefined"],
  ]);
});

test("Int used only through exported aliases still ships int.bend", () => {
  expect(r.decls.flatMap((d) => (d.kind === "record" ? d.fields : [])).some((f) => JSON.stringify(f.type).includes("Int"))).toBe(false);
  expect(r.inline).toContainEqual({ k: "num", bend: "Int" });
  expect(r.inline).toContainEqual({ k: "array", item: { k: "num", bend: "Int" } });
  expect(usesInt(r)).toBe(true);
});

test("readonly arrays and optional keys are recorded (#16, #3)", () => {
  const basket = r.decls.find((d) => d.name === "Basket");
  expect(basket?.kind === "record" ? basket.fields[0]!.type : undefined).toEqual({ k: "array", item: { k: "string" }, readonly: true });
  const absent = r.decls.find((d) => d.name === "Absent");
  expect(absent?.kind === "record" ? absent.fields.map((f) => [f.ts, f.optional ?? false]) : []).toEqual([["a", true], ["b", false], ["c", true], ["d", false]]);
});

test("cycles through arrays, plain number aliases and $ names are refused; colliding constructors get fresh names (#8, #24, #11, #15)", async () => {
  const bad = await readTypes(join(import.meta.dir, "fixtures", "shapes", "src", "bad.ts"), new Set());
  expect(bad.problems.map((p) => [p.where, p.problem])).toEqual([
    ["$Bad", "names starting with $ are reserved for the code bend-ts generates"],
    ["Nest[]", "this type contains itself only through arrays, maps or null, so it has no Bend type"],
    ["Amount", "plain `number` doesn't say which Bend number it is"],
  ]);
  const shipping = bad.decls.find((d) => d.name === "Shipping");
  expect(shipping?.kind === "enum" ? shipping.values.map((v) => v.ctor) : []).toEqual(["InStock", "ShippingInStock", "ShippingInStock2"]);
  expect(bad.decls.some((d) => d.name === "Ok")).toBe(true);
}, 30_000);

test("strictNullChecks off is one clear problem (#17)", async () => {
  const loose = await readTypes(join(import.meta.dir, "fixtures", "loose", "src", "types.ts"), new Set());
  expect(loose.problems).toEqual([{ where: "tsconfig", problem: "strictNullChecks is off, so TypeScript erases null and undefined from your types and bend-ts can't tell which fields may be absent", fix: 'set "strict": true (or "strictNullChecks": true) in the tsconfig that contains your types' }]);
}, 30_000);

test("each export is read by its declaration (R4 #12-#18, #25)", async () => {
  const r4 = await readTypes(join(import.meta.dir, "fixtures", "shapes", "src", "r4.ts"), new Set());
  expect(r4.problems.map((p) => [p.where, p.problem])).toEqual([
    ["Invoice", "class Invoice instances can't cross yet"],
    ["default", "a default export has no name for its Bend type"],
    ["Label", "type Label isn't supported"],
    ["Row.label", "type Label isn't supported"],
  ]);
  expect(r4.decls.some((d) => d.name === "Account")).toBe(true);
  expect(r4.decls.some((d) => d.name === "Wallet")).toBe(true);
  expect(r4.decls.some((d) => d.name === "Payer")).toBe(false);
  expect(r4.aliases).toEqual([{ name: "Payer", of: "Wallet" }]);
  const entry = r4.decls.find((d) => d.name === "Entry");
  expect(entry?.kind === "record" ? entry.fields.find((f) => f.ts === "when")?.type.k : undefined).toBe("ref");
  expect(r4.decls.some((d) => d.name === "Date")).toBe(true);
  const row = r4.decls.find((d) => d.name === "Row");
  expect(row?.kind === "record" ? row.fields.find((f) => f.ts === "label")?.type.k : undefined).not.toBe("num");
  expect(r4.problems.some((p) => p.problem.includes("only through arrays"))).toBe(false);
  expect(r4.decls.some((d) => d.name === "TreeNode")).toBe(true);
  const action = r4.decls.find((d) => d.name === "Action");
  expect(action?.kind === "union" ? action.tagKey : undefined).toBe("");
  expect(action?.kind === "union" ? action.cases.map((c) => c.tag) : []).toEqual(["pay", "refund"]);
}, 30_000);
