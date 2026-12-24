// The Nat lemma library: Bend proves every law in nat.bend, and every law the proof search rewrites with is there.
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { nodeBend } from "../src/host.ts";

const NAT_BEND_PATH = fileURLToPath(new URL("../bend/nat.bend", import.meta.url));

/** Each law's name after `Nat.lemma.`, with what it states. */
const LAWS: Readonly<Record<string, string>> = {
  eq_self: "Nat.is_eq(a, a) == True{} : Bool",
  ne_self: "Nat.is_ne(a, a) == False{} : Bool",
  lt_self: "Nat.is_lt(a, a) == False{} : Bool",
  gt_self: "Nat.is_gt(a, a) == False{} : Bool",
  le_self: "Nat.is_le(a, a) == True{} : Bool",
  ge_self: "Nat.is_ge(a, a) == True{} : Bool",
  lt_zero: "Nat.is_lt(a, 0n) == False{} : Bool",
  ge_zero: "Nat.is_ge(a, 0n) == True{} : Bool",
  zero_le: "Nat.is_le(0n, a) == True{} : Bool",
  zero_gt: "Nat.is_gt(0n, a) == False{} : Bool",
  gt_flip: "Nat.is_gt(a, b) == Nat.is_lt(b, a) : Bool",
  ge_flip: "Nat.is_ge(a, b) == Nat.is_le(b, a) : Bool",
  ge_not_lt: "Nat.is_ge(a, b) == Bool.not(Nat.is_lt(a, b)) : Bool",
  le_not_gt: "Nat.is_le(a, b) == Bool.not(Nat.is_gt(a, b)) : Bool",
  ne_not_eq: "Nat.is_ne(a, b) == Bool.not(Nat.is_eq(a, b)) : Bool",
  add_zero: "Nat.add(a, 0n) == a : Nat",
  zero_add: "Nat.add(0n, a) == a : Nat",
  add_comm: "Nat.add(a, b) == Nat.add(b, a) : Nat",
  add_assoc: "Nat.add(Nat.add(a, b), c) == Nat.add(a, Nat.add(b, c)) : Nat",
  sub_self: "Nat.sub(a, a) == 0n : Nat",
  sub_zero: "Nat.sub(a, 0n) == a : Nat",
  zero_sub: "Nat.sub(0n, a) == 0n : Nat",
  add_sub: "Nat.sub(Nat.add(b, a), b) == a : Nat",
  sub_add_cancel: "Nat.sub(Nat.add(a, b), b) == a : Nat",
  zero_mul: "Nat.mul(0n, a) == 0n : Nat",
  mul_zero: "Nat.mul(a, 0n) == 0n : Nat",
  one_mul: "Nat.mul(1n, a) == a : Nat",
  mul_one: "Nat.mul(a, 1n) == a : Nat",
  mul_succ: "Nat.mul(a, 1n+b) == Nat.add(a, Nat.mul(a, b)) : Nat",
  mul_comm: "Nat.mul(a, b) == Nat.mul(b, a) : Nat",
  mul_assoc: "Nat.mul(Nat.mul(a, b), c) == Nat.mul(a, Nat.mul(b, c)) : Nat",
  min_self: "Nat.min(a, a) == a : Nat",
  max_self: "Nat.max(a, a) == a : Nat",
  min_succ: "Nat.min(a, 1n+a) == a : Nat",
  succ_min: "Nat.min(1n+a, a) == a : Nat",
  max_succ: "Nat.max(a, 1n+a) == 1n+a : Nat",
  succ_max: "Nat.max(1n+a, a) == 1n+a : Nat",
  min_comm: "Nat.min(a, b) == Nat.min(b, a) : Nat",
  max_comm: "Nat.max(a, b) == Nat.max(b, a) : Nat",
  min_assoc: "Nat.min(Nat.min(a, b), c) == Nat.min(a, Nat.min(b, c)) : Nat",
  min_again: "Nat.min(Nat.min(a, b), b) == Nat.min(a, b) : Nat",
  max_assoc: "Nat.max(Nat.max(a, b), c) == Nat.max(a, Nat.max(b, c)) : Nat",
  max_again: "Nat.max(Nat.max(a, b), b) == Nat.max(a, b) : Nat",
  min_zero: "Nat.min(a, 0n) == 0n : Nat",
  zero_min: "Nat.min(0n, a) == 0n : Nat",
  max_zero: "Nat.max(a, 0n) == a : Nat",
  zero_max: "Nat.max(0n, a) == a : Nat",
  le_add_right: "Nat.is_le(a, Nat.add(a, b)) == True{} : Bool",
  le_add_left: "Nat.is_le(a, Nat.add(b, a)) == True{} : Bool",
  gt_add_right: "Nat.is_gt(a, Nat.add(a, b)) == False{} : Bool",
  lt_add_succ: "Nat.is_lt(a, Nat.add(a, 1n+b)) == True{} : Bool",
  sub_le: "Nat.is_le(Nat.sub(a, b), a) == True{} : Bool",
  sub_gt: "Nat.is_gt(Nat.sub(a, b), a) == False{} : Bool",
  ge_sub: "Nat.is_ge(a, Nat.sub(a, b)) == True{} : Bool",
  min_le_left: "Nat.is_le(Nat.min(a, b), a) == True{} : Bool",
  min_le_right: "Nat.is_le(Nat.min(a, b), b) == True{} : Bool",
  le_max_left: "Nat.is_le(a, Nat.max(a, b)) == True{} : Bool",
  le_max_right: "Nat.is_le(b, Nat.max(a, b)) == True{} : Bool",
  divmod_mod_le: "Nat.is_le(Nat.mod.go(Nat.divmod.go(n, m, d, r)), Nat.add(m, r)) == True{} : Bool",
  divmod_sum: "Nat.add(Nat.mul(Nat.div.go(Nat.divmod.go(n, m, d, r)), 1n+Nat.add(m, r)), Nat.mod.go(Nat.divmod.go(n, m, d, r))) == Nat.add(Nat.mul(d, 1n+Nat.add(m, r)), Nat.add(n, r)) : Nat",
  divmod_div_full: "Nat.div.go(Nat.divmod.go(1n+m, m, d, r)) == 1n+d : Nat",
  divmod_mod_full: "Nat.mod.go(Nat.divmod.go(1n+m, m, d, r)) == 0n : Nat",
  divmod_div_one: "Nat.div.go(Nat.divmod.go(n, 0n, d, 0n)) == Nat.add(n, d) : Nat",
  divmod_mod_one: "Nat.mod.go(Nat.divmod.go(n, 0n, d, 0n)) == 0n : Nat",
  mod_zero_left: "Nat.mod(0n, b) == 0n : Nat",
  div_zero_left: "Nat.div(0n, b) == 0n : Nat",
  div_one: "Nat.div(a, 1n) == a : Nat",
  mod_one: "Nat.mod(a, 1n) == 0n : Nat",
  mod_self: "Nat.mod(a, a) == 0n : Nat",
  divmod_mod_lt: "Nat.is_lt(Nat.mod.go(Nat.divmod.go(n, m, d, 0n)), 1n+m) == True{} : Bool",
  mod_le: "Nat.is_le(Nat.mod(a, b), a) == True{} : Bool",
  div_le: "Nat.is_le(Nat.div(a, b), a) == True{} : Bool",
  not_not: "Bool.not(Bool.not(b)) == b : Bool",
};

/** Each lemma that needs facts, by its name after `Nat.lemma.`: the `facts` it takes to be true, in order, and what it `states`. */
const FROM_FACTS: Readonly<Record<string, { readonly facts: readonly string[]; readonly states: string }>> = {
  le_succ: { facts: ["Nat.is_le(a, b)"], states: "Nat.is_le(a, 1n+b) == True{} : Bool" },
  lt_succ: { facts: ["Nat.is_lt(a, b)"], states: "Nat.is_lt(a, 1n+b) == True{} : Bool" },
  le_of_lt: { facts: ["Nat.is_lt(a, b)"], states: "Nat.is_le(a, b) == True{} : Bool" },
  le_of_eq: { facts: ["Nat.is_eq(a, b)"], states: "Nat.is_le(a, b) == True{} : Bool" },
  le_trans: { facts: ["Nat.is_le(a, b)", "Nat.is_le(b, c)"], states: "Nat.is_le(a, c) == True{} : Bool" },
  lt_of_lt_of_le: { facts: ["Nat.is_lt(a, b)", "Nat.is_le(b, c)"], states: "Nat.is_lt(a, c) == True{} : Bool" },
  lt_of_le_of_lt: { facts: ["Nat.is_le(a, b)", "Nat.is_lt(b, c)"], states: "Nat.is_lt(a, c) == True{} : Bool" },
  le_of_lt_of_le: { facts: ["Nat.is_lt(a, b)", "Nat.is_le(b, c)"], states: "Nat.is_le(a, c) == True{} : Bool" },
  min_sub_lt: { facts: ["Nat.is_lt(0n, b)"], states: "Nat.is_lt(Nat.min(a, Nat.sub(b, 1n+c)), b) == True{} : Bool" },
  div_self: { facts: ["Nat.is_lt(0n, a)"], states: "Nat.div(a, a) == 1n : Nat" },
  div_ceil_self: { facts: ["Nat.is_lt(0n, a)"], states: "Nat.div_ceil(a, a) == 1n : Nat" },
  mod_lt: { facts: ["Nat.is_lt(0n, b)"], states: "Nat.is_lt(Nat.mod(a, b), b) == True{} : Bool" },
  div_mod: { facts: ["Nat.is_lt(0n, b)"], states: "Nat.add(Nat.mul(Nat.div(a, b), b), Nat.mod(a, b)) == a : Nat" },
};

/** Each fact the search names itself, by its name after `Nat.fact.`, with what it states: those that sort the terms of a sum, a product, a minimum or a maximum, those that say a comparison another way, and those that give an op on a large literal the form the kernel computes cheaply. */
const FACTS: Readonly<Record<string, string>> = {
  gt_not_le: "Nat.is_gt(a, b) == Bool.not(Nat.is_le(a, b)) : Bool",
  lt_not_le: "Nat.is_lt(a, b) == Bool.not(Nat.is_le(b, a)) : Bool",
  le_not_lt: "Nat.is_le(a, b) == Bool.not(Nat.is_lt(b, a)) : Bool",
  false_of_not: "b == False{} : Bool",
  true_of_not: "b == True{} : Bool",
  add_left_comm: "Nat.add(a, Nat.add(b, c)) == Nat.add(b, Nat.add(a, c)) : Nat",
  mul_left_comm: "Nat.mul(a, Nat.mul(b, c)) == Nat.mul(b, Nat.mul(a, c)) : Nat",
  min_left_comm: "Nat.min(a, Nat.min(b, c)) == Nat.min(b, Nat.min(a, c)) : Nat",
  max_left_comm: "Nat.max(a, Nat.max(b, c)) == Nat.max(b, Nat.max(a, c)) : Nat",
  sub_cheap: "Nat.sub(a, b) == Nat.cheap.sub(a, b) : Nat",
  div_cheap: "Nat.div(a, b) == Nat.cheap.div(a, b) : Nat",
  mod_cheap: "Nat.mod(a, b) == Nat.cheap.mod(a, b) : Nat",
  show_cheap: "Nat.show(n) == Nat.cheap.show(n) : String",
};

describe("nat.bend", () => {
  const source = readFileSync(NAT_BEND_PATH, "utf8");

  test("starts with the line that marks it as bend-bridge's own", () => {
    expect(source.split("\n", 1)[0]).toBe("# bend-bridge Nat: lemmas about Base's Nat, each proven.");
  });

  const linesOf = (law: string): readonly string[] =>
    source.split("\n\n").find((block) => block.includes(`law ${law}:\n`))?.split("\n").map((line) => line.trim()) ?? [];

  test.each(Object.entries(LAWS))("states Nat.lemma.%s", (name, statement) => {
    expect(linesOf(`Nat.lemma.${name}`).at(-1)).toBe(`{${statement}}`);
  });

  test.each(Object.entries(FROM_FACTS))("states Nat.lemma.%s, from proofs it takes after its numbers", (name, { facts, states }) => {
    const lines = linesOf(`Nat.lemma.${name}`);
    const proofs = lines.filter((line) => /^for h\d?: /.test(line));
    expect(proofs.map((line) => line.replace(/^for h\d?: /, ""))).toEqual(facts.map((fact) => `{${fact} == True{} : Bool}`));
    expect(lines.at(-1)).toBe(`{${states}}`);
    expect(lines.slice(-1 - proofs.length, -1)).toEqual(proofs);
  });

  test.each(Object.entries(FACTS))("states Nat.fact.%s", (name, statement) => {
    expect(linesOf(`Nat.fact.${name}`).at(-1)).toBe(`{${statement}}`);
  });

  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
  test.each(["--check-only", "--verdict"])("every law is proven under %s", async (flag) => {
    const { ok, out } = await bend.run([basename(NAT_BEND_PATH), flag], dirname(NAT_BEND_PATH));
    expect(out.split("\n", 1)[0]).toBe("ALL PROOFS CHECK");
    expect(ok).toBe(true);
  }, { timeout: 600_000 });

  // Computed as they stand, each of these takes --verdict's kernel more steps than it has.
  test.each([
    ["sub", "54321n, 54314n", "7n", "Nat"],
    ["div", "54321n, 7n", "7760n", "Nat"],
    ["mod", "54321n, 7n", "1n", "Nat"],
    ["show", "54321n", '"54321"', "String"],
  ])("Nat.%s(%s) is proven to be %s under --verdict, by its cheap form", async (op, args, value, type) => {
    const dir = mkdtempSync(join(tmpdir(), "bend-bridge-cheap-"));
    copyFileSync(NAT_BEND_PATH, join(dir, "nat.bend"));
    writeFileSync(join(dir, "large.bend"), [
      "import Base",
      "import ./nat.bend as N",
      "",
      "law large:",
      `  {Nat.${op}(${args}) == ${value} : ${type}}`,
      "",
      "def large():",
      `  %Equal.sym(${type}, Nat.${op}(${args}), N.Nat.cheap.${op}(${args}), N.Nat.fact.${op}_cheap(${args})) : {_ == ${value} : ${type}}`,
      "  {==}",
      "",
    ].join("\n"));
    const { ok, out } = await bend.run(["large.bend", "--verdict"], dir);
    expect(out).toBe("ALL PROOFS CHECK");
    expect(ok).toBe(true);
  }, { timeout: 600_000 });
});
