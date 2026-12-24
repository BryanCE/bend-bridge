// The Int library: Bend proves every law in int.bend, and every law the proof search rewrites with is there.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname } from "node:path";
import { bendLibrary, INT_ALIAS, lemmasOf, shippedPath } from "../src/index.ts";
import { nodeBend } from "../src/host.ts";

const INT_BEND_PATH = shippedPath(bendLibrary("int"));

/** Each lemma's name after `Int.lemma.`, with what it states. */
const LEMMAS: Readonly<Record<string, string>> = {
  lt_self: "Int.is_lt(x, x) == False{} : Bool",
  le_self: "Int.is_le(x, x) == True{} : Bool",
  eq_self: "Int.is_eq(x, x) == True{} : Bool",
  gt_self: "Int.is_gt(x, x) == False{} : Bool",
  ge_self: "Int.is_ge(x, x) == True{} : Bool",
  ne_self: "Int.is_ne(x, x) == False{} : Bool",
  add_zero_right: "Int.add(x, IntPos{0n}) == x : Int",
  add_zero_left: "Int.add(IntPos{0n}, x) == x : Int",
  add_comm: "Int.add(x, y) == Int.add(y, x) : Int",
  add_assoc: "Int.add(Int.add(x, y), z) == Int.add(x, Int.add(y, z)) : Int",
  sub_self: "Int.sub(x, x) == IntPos{0n} : Int",
  sub_zero: "Int.sub(x, IntPos{0n}) == x : Int",
  mul_zero_right: "Int.mul(x, IntPos{0n}) == IntPos{0n} : Int",
  mul_one_right: "Int.mul(x, IntPos{1n}) == x : Int",
  neg_neg: "Int.neg(Int.neg(x)) == x : Int",
  abs_zero: "Int.abs(IntPos{0n}) == IntPos{0n} : Int",
  abs_neg: "Int.abs(Int.neg(x)) == Int.abs(x) : Int",
};

/** Each fact the search sorts the terms of a sum or a product with, by its name after `Int.fact.`, with what it states. */
const FACTS: Readonly<Record<string, string>> = {
  add_left_comm: "Int.add(x, Int.add(y, z)) == Int.add(y, Int.add(x, z)) : Int",
};

describe("int.bend", () => {
  const source = readFileSync(INT_BEND_PATH, "utf8");
  const stated = (law: string): string | undefined =>
    source.split("\n\n").find((block) => block.startsWith(`law ${law}:\n`))?.split("\n").at(-1)?.trim();

  test.each(Object.entries(LEMMAS))("states Int.lemma.%s", (name, statement) => {
    expect(stated(`Int.lemma.${name}`)).toBe(`{${statement}}`);
  });

  test.each(Object.entries(FACTS))("states Int.fact.%s", (name, statement) => {
    expect(stated(`Int.fact.${name}`)).toBe(`{${statement}}`);
  });

  test("0 and -1 are different numbers", () => {
    expect(source).toContain("law Int.zero_is_not_minus_one:\n  {Int.is_eq(IntPos{0n}, IntNeg{0n}) == False{} : Bool}\n");
  });

  test("lemmasOf lists every lemma", () => {
    const listed = lemmasOf(source, INT_ALIAS).map((lemma) => lemma.name).filter((name) => name.startsWith(`${INT_ALIAS}.Int.lemma.`));
    expect(listed.toSorted()).toEqual(Object.keys(LEMMAS).map((name) => `${INT_ALIAS}.Int.lemma.${name}`).toSorted());
  });

  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
  test.each(["--check-only", "--verdict"])("every law is proven under %s", async (flag) => {
    const { ok, out } = await bend.run([basename(INT_BEND_PATH), flag], dirname(INT_BEND_PATH));
    expect(out.split("\n", 1)[0]).toBe("ALL PROOFS CHECK");
    expect(ok).toBe(true);
  }, { timeout: 600_000 });
});
