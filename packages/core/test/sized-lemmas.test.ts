// The Sized library: Bend proves every law in sized.bend, every law the proof search rewrites with is there, and its operations
// give what the machine's own 32-bit arithmetic does.
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { bendLibrary, BEND_LIBRARIES, lemmasOf, neededLibraries, shippedPath, TRANSLATION_ALIASES, type TypeSet } from "../src/index.ts";
import { bend } from "./real-bend.ts";

const SIZED_BEND_PATH = shippedPath(bendLibrary("sized"));
const ALIAS = TRANSLATION_ALIASES.sized;

/** Each lemma's name after `Sized.lemma.`, with what it states. */
const LEMMAS: Readonly<Record<string, string>> = {
  wrap_in_range: "Sized.in_range(s, Sized.wrap(s, x)) == True{} : Bool",
  wrap_exact: "Sized.wrap(s, x) == x : I.Int",
  wrap_wrap: "Sized.wrap(s, Sized.wrap(s, x)) == Sized.wrap(s, x) : I.Int",
  wrap_add_left: "Sized.wrap(s, I.Int.add(Sized.wrap(s, x), y)) == Sized.wrap(s, I.Int.add(x, y)) : I.Int",
  wrap_add_right: "Sized.wrap(s, I.Int.add(x, Sized.wrap(s, y))) == Sized.wrap(s, I.Int.add(x, y)) : I.Int",
  wrap_mul_left: "Sized.wrap(s, I.Int.mul(Sized.wrap(s, x), y)) == Sized.wrap(s, I.Int.mul(x, y)) : I.Int",
  wrap_mul_right: "Sized.wrap(s, I.Int.mul(x, Sized.wrap(s, y))) == Sized.wrap(s, I.Int.mul(x, y)) : I.Int",
  wrap_neg: "Sized.wrap(s, I.Int.neg(Sized.wrap(s, x))) == Sized.wrap(s, I.Int.neg(x)) : I.Int",
  wrap_sub_right: "Sized.wrap(s, I.Int.sub(x, Sized.wrap(s, y))) == Sized.wrap(s, I.Int.sub(x, y)) : I.Int",
  add_comm: "Sized.add(s, x, y) == Sized.add(s, y, x) : I.Int",
  add_assoc: "Sized.add(s, Sized.add(s, x, y), z) == Sized.add(s, x, Sized.add(s, y, z)) : I.Int",
  add_zero: "Sized.add(s, x, I.IntPos{0n}) == Sized.wrap(s, x) : I.Int",
  add_sub: "Sized.sub(s, Sized.add(s, x, y), y) == Sized.wrap(s, x) : I.Int",
  sub_add: "Sized.add(s, Sized.sub(s, x, y), y) == Sized.wrap(s, x) : I.Int",
  sub_self: "Sized.sub(s, x, x) == I.IntPos{0n} : I.Int",
  mul_is_wrap: "Sized.mul(s, x, y) == Sized.wrap(s, I.Int.mul(x, y)) : I.Int",
  mul_comm: "Sized.mul(s, x, y) == Sized.mul(s, y, x) : I.Int",
  mul_assoc: "Sized.mul(s, Sized.mul(s, x, y), z) == Sized.mul(s, x, Sized.mul(s, y, z)) : I.Int",
  add_exact: "Sized.add(s, x, y) == I.Int.add(x, y) : I.Int",
  sub_exact: "Sized.sub(s, x, y) == I.Int.sub(x, y) : I.Int",
  div_exact: "Sized.div(s, x, y) == I.Int.div_trunc(x, y) : I.Int",
  mul_exact: "Sized.mul(s, x, y) == I.Int.mul(x, y) : I.Int",
  neg_exact: "Sized.neg(s, x) == I.Int.neg(x) : I.Int",
  add_sub_exact: "Sized.sub(s, Sized.add(s, x, y), y) == x : I.Int",
  max_in_range: "Sized.in_range(s, Sized.max(s)) == True{} : Bool",
  min_in_range: "Sized.in_range(s, Sized.min(s)) == True{} : Bool",
  max_add_one: "Sized.add(s, Sized.max(s), I.IntPos{1n}) == Sized.min(s) : I.Int",
  fits_less: "Sized.fits(s, a) == True{} : Bool",
  fits_sum: "Sized.fits(s, Nat.add(a, b)) == True{} : Bool",
  sum_in_range: "Sized.in_range(s, I.Int.add(x, y)) == True{} : Bool",
  rem_in_range: "Sized.in_range(s, I.Int.rem(x, y)) == True{} : Bool",
  div_in_range: "Sized.in_range(s, I.Int.div_trunc(x, y)) == True{} : Bool",
  div_min: "Sized.div(s, Sized.min(s), I.IntNeg{0n}) == Sized.min(s) : I.Int",
  wider_in_range: "Sized.in_range(to, x) == True{} : Bool",
  max_is: "x == Sized.max(s) : I.Int",
};

/** Each fact the terms of a sum or a product are sorted and multiplied out with, by its name after `Sized.fact.`, with what it states. */
const FACTS: Readonly<Record<string, string>> = {
  add_left_comm: "Sized.add(s, x, Sized.add(s, y, z)) == Sized.add(s, y, Sized.add(s, x, z)) : I.Int",
  mul_left_comm: "Sized.mul(s, x, Sized.mul(s, y, z)) == Sized.mul(s, y, Sized.mul(s, x, z)) : I.Int",
  mul_add: "Sized.mul(s, x, Sized.add(s, y, z)) == Sized.add(s, Sized.mul(s, x, y), Sized.mul(s, x, z)) : I.Int",
};

/** An Int as compiled Bend has it: `IntPos{n}` is n, `IntNeg{n}` is -(n + 1). */
type Int = { readonly $: "IntPos" | "IntNeg"; readonly n: number };
const toInt = (n: number): Int => (n < 0 ? { $: "IntNeg", n: -n - 1 } : { $: "IntPos", n });
const fromInt = ({ $, n }: Int): number => ($ === "IntPos" ? n : -n - 1);

/** Each operation on two numbers, as JavaScript computes it before the answer is cut to 32 bits. */
const OPERATIONS: Readonly<Record<string, (a: number, b: number) => number>> = {
  add: (a, b) => a + b,
  sub: (a, b) => a - b,
  mul: Math.imul,
  div: (a, b) => (b === 0 ? 0 : Math.trunc(a / b)),
  and: (a, b) => a & b,
  or: (a, b) => a | b,
  xor: (a, b) => a ^ b,
};

/** Both 32-bit sizes: how JavaScript cuts a number to one, and values at and near its ends. */
const SIZES = [
  { size: "Int32", cut: (n: number) => n | 0, values: [-(2 ** 31), -(2 ** 31) + 1, -65_537, -7, -1, 0, 1, 2, 7, 65_535, 65_536, 1_000_003, 2 ** 31 - 2, 2 ** 31 - 1] },
  { size: "Uint32", cut: (n: number) => n >>> 0, values: [0, 1, 2, 7, 65_535, 65_536, 1_000_003, 2 ** 31 - 1, 2 ** 31, 2 ** 32 - 2, 2 ** 32 - 1] },
] as const;

const NO_TYPES: TypeSet = { decls: [], problems: [], renames: [], maps: [], inline: [], aliases: [] };

describe("sized.bend", () => {
  const source = readFileSync(SIZED_BEND_PATH, "utf8");
  const stated = (law: string): string | undefined =>
    source.split("\n\n").map((block) => block.slice(block.search(/^law /m))).find((block) => block.startsWith(`law ${law}:\n`))?.split("\n").at(-1)?.trim();

  test.each(Object.entries(LEMMAS))("states Sized.lemma.%s", (name, statement) => {
    expect(stated(`Sized.lemma.${name}`)).toBe(`{${statement}}`);
  });

  test.each(Object.entries(FACTS))("states Sized.fact.%s", (name, statement) => {
    expect(stated(`Sized.fact.${name}`)).toBe(`{${statement}}`);
  });

  test("lemmasOf lists every lemma, and none of the steps of their proofs", () => {
    expect(lemmasOf(source, ALIAS).map((lemma) => lemma.name)).toEqual(Object.keys(LEMMAS).map((name) => `${ALIAS}.Sized.lemma.${name}`));
  });

  // A definition may hold a size's name, or its largest value as text: Bend counts a large Nat out.
  test("has no Nat above 65535", () => {
    const code = source.split("\n").filter((line) => !line.startsWith("#")).join("\n");
    expect([...code.matchAll(/\b(\d+)n\b/g)].map(([, n]) => Number(n)).filter((n) => n > 65_535)).toEqual([]);
  });

  test("goes with a build that uses it, and brings the libraries it imports", () => {
    const shipped = (used: readonly string[]) => neededLibraries(NO_TYPES, (alias) => used.includes(alias)).map(({ library }) => library.as);
    expect(shipped([])).toEqual(["lemmas", "strings", "lists"]);
    expect(shipped([ALIAS])).toEqual(["lemmas", "strings", "lists", "int", "sized"]);
  });

  test("a library's row names what its file imports", () => {
    for (const library of BEND_LIBRARIES) {
      const files = [...readFileSync(shippedPath(library), "utf8").matchAll(/^import \.\/(\S+) as /gm)].flatMap(([, file]) => file ?? []);
      expect((library.imports ?? []).map((as) => bendLibrary(as).file)).toEqual(files);
    }
  });

  test("gives what 32-bit arithmetic gives", async () => {
    const folder = mkdtempSync(join(tmpdir(), "sized-"));
    try {
      for (const library of [bendLibrary("sized"), bendLibrary("int"), bendLibrary("lemmas")]) copyFileSync(shippedPath(library), join(folder, library.file));
      const defs = SIZES.flatMap(({ size }) => Object.keys(OPERATIONS).map((op) => `def ${op}_${size}(x: I.Int, y: I.Int) -> I.Int:\n  W.Sized.${op}(W.${size}{}, x, y)\n`));
      writeFileSync(join(folder, "run.bend"), ["import Base", "import ./sized.bend as W", "import ./int.bend as I", "", ...defs].join("\n"));
      const { ok, out } = await bend.run(["run.bend", "-o", "run.mjs"], folder);
      expect(out).toBe("");
      expect(ok).toBe(true);
      const { default: compiled } = (await import(join(folder, "run.mjs"))) as { default: Readonly<Record<string, (x: Int, y: Int) => Int>> };
      for (const { size, cut, values } of SIZES) {
        for (const [op, inHost] of Object.entries(OPERATIONS)) {
          const pairs = values.flatMap((a) => values.map((b) => [a, b] as const));
          const answers = pairs.map(([a, b]) => [op, a, b, fromInt(compiled[`${op}_${size}`]!(toInt(a), toInt(b)))]);
          expect(answers).toEqual(pairs.map(([a, b]) => [op, a, b, cut(inHost(a, b))]));
        }
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, { timeout: 600_000 });

  test.each(["--check-only", "--verdict"])("every law is proven under %s", async (flag) => {
    const { ok, out } = await bend.run([basename(SIZED_BEND_PATH), flag], dirname(SIZED_BEND_PATH));
    expect(out.split("\n", 1)[0]).toBe("ALL PROOFS CHECK");
    expect(ok).toBe(true);
  }, { timeout: 600_000 });
});
