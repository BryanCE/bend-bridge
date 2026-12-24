// Laws about a type that refers to itself: the proof matches on the tree, and uses the law on both sides of a node.
import { expect, test } from "bun:test";
import { BOOL, CART, gate, hasLabel, holds, law, lit, make, mirror, of, PROVEN, RULE, search, STRING, T, TREE, v } from "./fixtures.ts";

/** As many attempts as the build gives a law. */
const LIMIT = 40;
const [tree, label] = [v("tree"), v("label")];
const mirroredTwice = of(mirror, of(mirror, tree));

test.concurrent.each([
  { name: "mirroring a tree twice gives it back", l: law("mirror_twice", { tree: TREE }, mirroredTwice, tree, [], TREE) },
  { name: "the same law with its sides swapped", l: law("is_mirrored_twice", { tree: TREE }, tree, mirroredTwice, [], TREE) },
])("$name: found by induction on the tree, with the law used on both sides of a node", async ({ l }) => {
  const { found, open, attempts } = await search([l], LIMIT);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => f.how)).toEqual([{ method: "induction", on: ["tree"], uses: [] }]);
  const body = found[0]!.body.join("\n");
  for (const side of ["tree_left", "tree_right"]) expect(body).toContain(`L.${l.name}(${side})`);
  // `{==}`, the goals of a split, the law on each side of a node, and the whole proof.
  expect(attempts).toBe(5);
  expect(await gate([l], found)).toBe(PROVEN);
}, T);

test.concurrent("a law that also needs `||` reordered is found: the law on both sides leaves the two sides' answers swapped, and a helper law swaps them", async () => {
  const l = law("mirror_keeps_labels", { tree: TREE, label: STRING }, of(hasLabel, of(mirror, tree), label), of(hasLabel, tree, label), [], BOOL);
  const { found, open } = await search([l], LIMIT);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([["mirror_keeps_labels.helper1", "mirror_keeps_labels"], ["mirror_keeps_labels", undefined]]);
  expect(found[0]!.law.params.every((p) => p.type === "Bool")).toBe(true);
  expect(found[1]!.how).toEqual({ method: "induction", on: ["tree"], uses: ["L.mirror_keeps_labels.helper1"] });
  expect(await gate([l], found)).toBe(PROVEN);
}, T);

const [rule, cart] = [v("rule"), v("cart")];
const not = (inner: typeof rule) => make(RULE, "not", { rule: inner });

test.concurrent.each([
  { name: "a rule with no rules in it holds", l: law("no_rules_hold", { cart: CART }, of(holds, make(RULE, "all", { rules: { v: "list", k: RULE, items: [], at: "rules.ts" } }), cart), lit(BOOL, true), [], BOOL) },
  { name: "a rule negated twice holds where the rule does", l: law("negated_twice", { rule: RULE, cart: CART }, of(holds, not(not(rule)), cart), of(holds, rule, cart), [], BOOL) },
])("a function that calls itself on a list of children: $name", async ({ l }) => {
  const { found, open } = await search([l], LIMIT);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(await gate([l], found)).toBe(PROVEN);
}, T);
