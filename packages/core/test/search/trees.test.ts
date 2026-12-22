// Laws about a type that refers to itself: the proof matches on the tree, and uses the law on both sides of a node.
import { expect, test } from "bun:test";
import { BOOL, gate, hasLabel, law, mirror, of, PROVEN, search, STRING, T, TREE, v } from "./fixtures.ts";

/** As many attempts as the build gives a law. */
const LIMIT = 40;
const [tree, label] = [v("tree"), v("label")];
const mirroredTwice = of(mirror, of(mirror, tree));

test.each([
  { name: "mirroring a tree twice gives it back", l: law("mirror_twice", { tree: TREE }, mirroredTwice, tree, [], TREE) },
  { name: "the same law with its sides swapped", l: law("is_mirrored_twice", { tree: TREE }, tree, mirroredTwice, [], TREE) },
])("$name: found by induction on the tree, with the law used on both sides of a node", ({ l }) => {
  const { found, open, attempts } = search([l], LIMIT);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => f.how)).toEqual([{ method: "induction", on: ["tree"], uses: [] }]);
  const body = found[0]!.body.join("\n");
  for (const side of ["tree_left", "tree_right"]) expect(body).toContain(`L.${l.name}(${side})`);
  expect(attempts).toBe(4);
  expect(gate([l], found)).toBe(PROVEN);
}, T);

test("a law that also needs `||` reordered is found: the law on both sides leaves the two sides' answers swapped, and a helper law swaps them", () => {
  const l = law("mirror_keeps_labels", { tree: TREE, label: STRING }, of(hasLabel, of(mirror, tree), label), of(hasLabel, tree, label), [], BOOL);
  const { found, open } = search([l], LIMIT);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([["mirror_keeps_labels.helper1", "mirror_keeps_labels"], ["mirror_keeps_labels", undefined]]);
  expect(found[0]!.law.params.every((p) => p.type === "Bool")).toBe(true);
  expect(found[1]!.how).toEqual({ method: "induction", on: ["tree"], uses: ["L.mirror_keeps_labels.helper1"] });
  expect(gate([l], found)).toBe(PROVEN);
}, T);
