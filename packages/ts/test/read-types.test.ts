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
