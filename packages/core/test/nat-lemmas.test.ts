// The Nat lemma library: Bend proves every law in nat.bend, and every law the proof search rewrites with is there.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { nodeBend } from "../src/index.ts";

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
  min_comm: "Nat.min(a, b) == Nat.min(b, a) : Nat",
  max_comm: "Nat.max(a, b) == Nat.max(b, a) : Nat",
  min_assoc: "Nat.min(Nat.min(a, b), c) == Nat.min(a, Nat.min(b, c)) : Nat",
  max_assoc: "Nat.max(Nat.max(a, b), c) == Nat.max(a, Nat.max(b, c)) : Nat",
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
  not_not: "Bool.not(Bool.not(b)) == b : Bool",
};

/** Each lemma that needs facts, by its name after `Nat.lemma.`, with the facts it takes, in order, and what it states. */
const FROM_FACTS: Readonly<Record<string, readonly string[]>> = {
  le_succ: ["Nat.is_le(a, b)", "Nat.is_le(a, 1n+b)"],
  lt_succ: ["Nat.is_lt(a, b)", "Nat.is_lt(a, 1n+b)"],
  le_of_lt: ["Nat.is_lt(a, b)", "Nat.is_le(a, b)"],
  le_of_eq: ["Nat.is_eq(a, b)", "Nat.is_le(a, b)"],
  le_trans: ["Nat.is_le(a, b)", "Nat.is_le(b, c)", "Nat.is_le(a, c)"],
  lt_of_lt_of_le: ["Nat.is_lt(a, b)", "Nat.is_le(b, c)", "Nat.is_lt(a, c)"],
  lt_of_le_of_lt: ["Nat.is_le(a, b)", "Nat.is_lt(b, c)", "Nat.is_lt(a, c)"],
};

/** Each fact the search names itself, by its name after `Nat.fact.`, with what it states: those that sort the terms of a sum, a product, a minimum or a maximum, and those that say a comparison another way. */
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
};

describe("nat.bend", () => {
  const source = readFileSync(NAT_BEND_PATH, "utf8");

  test("starts with the line that marks it as bend-bridge's own", () => {
    expect(source.split("\n", 1)[0]).toBe("# bend-bridge Nat: lemmas about Base's Nat, each proven.");
  });

  const stated = (law: string): string | undefined =>
    source.split("\n\n").find((block) => block.startsWith(`law ${law}:\n`))?.split("\n").at(-1)?.trim();

  test.each(Object.entries(LAWS))("states Nat.lemma.%s", (name, statement) => {
    expect(stated(`Nat.lemma.${name}`)).toBe(`{${statement}}`);
  });

  test.each(Object.entries(FROM_FACTS))("states Nat.lemma.%s, from proofs it takes after its numbers", (name, statements) => {
    const lines = source.split("\n\n").find((block) => block.includes(`law Nat.lemma.${name}:\n`))?.split("\n").map((line) => line.trim()) ?? [];
    const proofs = lines.filter((line) => /^for h\d?: /.test(line));
    expect([...proofs.map((line) => line.replace(/^for h\d?: /, "")), lines.at(-1)]).toEqual(statements.map((x) => `{${x} == True{} : Bool}`));
    expect(lines.slice(-1 - proofs.length, -1)).toEqual(proofs);
  });

  test.each(Object.entries(FACTS))("states Nat.fact.%s", (name, statement) => {
    expect(stated(`Nat.fact.${name}`)).toBe(`{${statement}}`);
  });

  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
  test.each(["--check-only", "--verdict"])("every law is proven under %s", (flag) => {
    const { ok, out } = bend([basename(NAT_BEND_PATH), flag], dirname(NAT_BEND_PATH));
    expect(out.split("\n", 1)[0]).toBe("ALL PROOFS CHECK");
    expect(ok).toBe(true);
  }, { timeout: 120_000 });
});
