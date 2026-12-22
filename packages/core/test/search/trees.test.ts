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

test("a law that also needs `||` reordered stays open: the law on both sides leaves the two sides' answers swapped", () => {
  const l = law("mirror_keeps_labels", { tree: TREE, label: STRING }, of(hasLabel, of(mirror, tree), label), of(hasLabel, tree, label), [], BOOL);
  const { found, refuted, open } = search([l], LIMIT);
  expect(found).toEqual([]);
  expect(refuted).toEqual([]);
  expect(open.map((o) => o.law)).toEqual([l]);
}, T);
