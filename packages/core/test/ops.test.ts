// Every row of OPS: its `js` and its Bend def give the same answers, on the inputs a frontend may let
// through. Bend's side runs compiled, as the app runs it (run uncompiled, a Nat comparison counts down
// one step per unit).
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { bendLibrary, INT_ALIAS, shippedPath, TRANSLATION_ALIASES } from "../src/bend-libraries.ts";
import { nodeBend } from "../src/bend.ts";
import { stringInBend } from "../src/bend-term.ts";
import type { K } from "../src/ir.ts";
import { OPS, type OpName } from "../src/ops.ts";

const INT_BEND_PATH = shippedPath(bendLibrary("int"));
const NAT_BEND_PATH = shippedPath(bendLibrary("lemmas"));
const STRING_BEND_PATH = shippedPath(bendLibrary("strings"));

const T = { timeout: 600_000 };
const MAX = 2 ** 48 - 1;
/** Bend reads no Nat literal above 2^32-1, so the largest Nat is computed: (2^24-1) * 2^24 + (2^24-1). */
const MAX_IN_BEND = "Nat.add(Nat.mul(16777215n, 16777216n), 16777215n)";
/** The Nat in the Int `-MAX`, which is one less than `MAX`. */
const MIN_IN_BEND = "Nat.add(Nat.mul(16777215n, 16777216n), 16777214n)";

/** One host value an op is tried on, and how Bend source writes it. */
type Sample = { readonly host: unknown; readonly bend: string };

const boolInBend = (x: unknown): string => (x === true ? "True{}" : "False{}");

/** A whole number as an Int, its constructor under `prefix`: `IntPos{n}` is n, `IntNeg{n}` is -(n + 1). */
const intUnder = (prefix: string) => (x: unknown): string => {
  const n = Number(x);
  return n < 0 ? `${prefix}.IntNeg{${-n - 1}n}` : `${prefix}.IntPos{${n}n}`;
};
const intInBend = intUnder(INT_ALIAS);
/** A compiled program prints a constructor under its file's name, not under the import's alias. */
const intPrinted = intUnder("int");

const samples = (k: K): readonly Sample[] => {
  switch (k.k === "num" ? k.bend : k.k) {
    case "bool": return [false, true].map((host) => ({ host, bend: boolInBend(host) }));
    // Empty, longer than another, in the middle of another, past ASCII, and past 16 bits (one character, two UTF-16 units).
    case "string": return ["", "a", "b", "ab", "aabb", "é", "aéb", "😀", "😁", "a😀b"].map((host) => ({ host, bend: JSON.stringify(host) }));
    // The last number of one digit, the first of two, and one of many zeros: a number as text writes them all.
    case "U32": return [0, 1, 2, 9, 10, 1_000_000, 2 ** 32 - 1].map((host) => ({ host, bend: String(host) }));
    case "Nat": return [...[0, 1, 2, 9, 10, 1_000_000].map((host) => ({ host, bend: `${host}n` })), { host: MAX, bend: MAX_IN_BEND }];
    case "Int": return [
      { host: -MAX, bend: `${INT_ALIAS}.IntNeg{${MIN_IN_BEND}}` },
      ...[-10, -2, -1, 0, 1, 2, 9, 10, 1_000_000].map((host) => ({ host, bend: intInBend(host) })),
      { host: MAX, bend: `${INT_ALIAS}.IntPos{${MAX_IN_BEND}}` },
    ];
    // No item, one, three, an empty one among others, and one past 16 bits.
    case "array": return [[], ["a"], ["a", "bb", "c"], ["a", "", "b"], ["", ""], ["😀", "é"]].map((host) => ({ host, bend: JSON.stringify(host) }));
    case "F32": case "date": case "map": case "maybe": case "ref":
      throw new Error(`no op takes ${JSON.stringify(k)} yet: add samples for it`);
  }
};

type Agrees = (a: number, b: number) => boolean;

/** The pairs on which each arithmetic row agrees with Bend; off them, ranges.ts refuses the input. */
const AGREES: ReadonlyMap<string, Agrees> = new Map<OpName, Agrees>([
  ["nat.add", () => true],
  ["nat.sub", (a, b) => a >= b],
  ["nat.mul", () => true],
  ["nat.div", (_, b) => b !== 0],
  ["nat.div_ceil", (_, b) => b !== 0],
  ["nat.mod", (_, b) => b !== 0],
  ["int.add", () => true],
  ["int.sub", () => true],
  ["int.mul", () => true],
  ["int.div_trunc", (_, b) => b !== 0],
  ["int.div_floor", (_, b) => b !== 0],
  ["int.rem", (_, b) => b !== 0],
]);

/** Arithmetic is tried on small numbers: the product of two large Nats is past what compiled Bend holds. */
const SMALL_NATS: readonly Sample[] = [0, 1, 2, 7, 1000].map((host) => ({ host, bend: `${host}n` }));
const SMALL_INTS: readonly Sample[] = [-1000, -7, -1, 0, 1, 2, 1000].map((host) => ({ host, bend: intInBend(host) }));

const isInt = (k: K): boolean => k.k === "num" && k.bend === "Int";

/** The argument lists a row is tried on. */
const inputsOf = (name: string, args: readonly K[]): readonly (readonly Sample[])[] => {
  const agrees = AGREES.get(name);
  const small = args.some(isInt) ? SMALL_INTS : SMALL_NATS;
  if (agrees) return small.flatMap((a) => small.filter((b) => agrees(Number(a.host), Number(b.host))).map((b) => [a, b]));
  return args.reduce<readonly (readonly Sample[])[]>((rows, k) => rows.flatMap((row) => samples(k).map((x) => [...row, x])), [[]])
    // A frontend refuses to split by "".
    .filter((row) => name !== "string.split" || row[1]?.host !== "")
    // Nor does one replace every "".
    .filter((row) => name !== "string.replace_all" || row[1]?.host !== "")
    // The largest Nat makes a string no engine holds.
    .filter((row) => name !== "string.repeat" || Number(row[1]?.host) <= 10);
};

/** A result type as a compiled program's list: its Bend element type, and how one element prints. */
const listOf = (ret: K): { readonly type: string; readonly print: (x: unknown) => string } =>
  ret.k === "bool" ? { type: "Bool", print: boolInBend }
  : ret.k === "string" ? { type: "String", print: (x) => JSON.stringify(x) }
  : ret.k === "array" ? { type: `List<&2, ${listOf(ret.item).type}>`, print: (x) => `[${(Array.isArray(x) ? x : []).map(listOf(ret.item).print).join(", ")}]` }
  : isInt(ret) ? { type: `${INT_ALIAS}.Int`, print: intPrinted }
  : { type: "Nat", print: (x) => `${String(x)}n` };

test("the Int rows give JavaScript's answers, below zero and at zero too", () => {
  const answers = (op: OpName, ...inputs: readonly (readonly number[])[]): readonly unknown[] => inputs.map((row) => OPS[op].js(...row));
  expect(answers("int.add", [2, 3], [2, -5], [-1, 1])).toEqual([5, -3, 0]);
  expect(answers("int.sub", [2, 5], [-2, -5], [-3, -3])).toEqual([-3, 3, 0]);
  expect(answers("int.mul", [-2, 3], [-2, -3], [0, 7])).toEqual([-6, 6, 0]);
  // Each combination of signs, with something left over and with nothing.
  const divided = [[7, 2], [-7, 2], [7, -2], [-7, -2], [6, 2], [-6, 2], [6, -2], [-6, -2]] as const;
  expect(answers("int.div_trunc", ...divided)).toEqual([3, -3, -3, 3, 3, -3, -3, 3]);
  expect(answers("int.div_floor", ...divided)).toEqual([3, -4, -4, 3, 3, -3, -3, 3]);
  expect(answers("int.rem", ...divided)).toEqual([1, -1, 1, -1, 0, -0, 0, -0]);
  expect(answers("int.neg", [5], [-5])).toEqual([-5, 5]);
  expect(answers("int.abs", [5], [0], [-5])).toEqual([5, 0, 5]);
  expect(answers("int.from_nat", [0], [5])).toEqual([0, 5]);
  // JavaScript's other zero: the same number to every comparison, the same text, and Bend's one zero.
  expect(answers("int.neg", [0])).toEqual([-0]);
  expect([...answers("int.div_trunc", [-1, 2], [0, -2]), ...answers("int.div_floor", [0, -2])]).toEqual([-0, -0, -0]);
  expect(answers("int.show", [5], [0], [-0], [-5])).toEqual(["5", "0", "0", "-5"]);
  const pairs = [[0, -0], [-1, 0], [0, -1], [-2, -1]] as const;
  expect(answers("int.eq", ...pairs)).toEqual([true, false, false, false]);
  expect(answers("int.ne", ...pairs)).toEqual([false, true, true, true]);
  expect(answers("int.lt", ...pairs)).toEqual([false, true, false, true]);
  expect(answers("int.le", ...pairs)).toEqual([true, true, false, true]);
  expect(answers("int.gt", ...pairs)).toEqual([false, false, true, false]);
  expect(answers("int.ge", ...pairs)).toEqual([true, false, true, false]);
});

describe("the ops table agrees with Bend", () => {
  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });

  /** What the compiled program printing `[calls]` as a `List<type>` prints. */
  const printed = async (type: string, calls: readonly string[]): Promise<string> => {
    const dir = mkdtempSync(join(tmpdir(), "bend-bridge-op-"));
    copyFileSync(INT_BEND_PATH, join(dir, "int.bend"));
    copyFileSync(NAT_BEND_PATH, join(dir, "nat.bend"));
    copyFileSync(STRING_BEND_PATH, join(dir, "string.bend"));
    writeFileSync(join(dir, "op.bend"), ["import Base", `import ./int.bend as ${INT_ALIAS}`, `import ./nat.bend as ${TRANSLATION_ALIASES.lemmas}`, `import ./string.bend as ${TRANSLATION_ALIASES.strings}`, "", `def main() -> List<${type}>:`, `  [${calls.join(", ")}]`, ""].join("\n"));
    const built = await bend.run(["op.bend", "-o", "op.js"], dir);
    expect(built.ok ? "" : built.out).toBe("");
    return spawnSync(process.execPath, ["op.js"], { cwd: dir, encoding: "utf8" }).stdout.trim();
  };

  for (const [name, op] of Object.entries(OPS)) {
    test(name, async () => {
      const inputs = inputsOf(name, op.args);
      const list = listOf(op.ret);
      const calls = inputs.map((row) => `${op.bend}(${row.map((x) => x.bend).join(", ")})`);
      expect(await printed(list.type, calls)).toBe(`[${inputs.map((row) => list.print(op.js(...row.map((x) => x.host)))).join(", ")}]`);
    }, T);
  }

  test("a division rounded up, at each side of a whole result and at the largest Nat", async () => {
    const { bend: def, js } = OPS["nat.div_ceil"];
    const written = (n: number): string => (n === MAX ? MAX_IN_BEND : `${n}n`);
    const pairs = [[0, 1], [1, 1], [7, 2], [8, 2], [9, 2], [MAX, 2], [MAX, MAX]] as const;
    expect(pairs.map(([a, b]) => js(a, b))).toEqual([0, 1, 4, 4, 5, 2 ** 47, 1]);
    expect(await printed("Nat", pairs.map(([a, b]) => `${def}(${written(a)}, ${written(b)})`))).toBe(`[${pairs.map(([a, b]) => `${String(js(a, b))}n`).join(", ")}]`);
  }, T);

  test("an Int divided three ways: each combination of signs, exact and not, and at the largest", async () => {
    const pairs = [7, 6, 5, 1, 0].flatMap((a) => [1, 2, 3, 8].flatMap((b) => [[a, b], [-a, b], [a, -b], [-a, -b]] as const));
    const ends = [[MAX, 2], [-MAX, 2], [MAX, -2], [-MAX, -2], [MAX, MAX], [-MAX, MAX], [MAX, -MAX], [1, -MAX], [-1, MAX]] as const;
    const written = (n: number): string => (n === MAX ? `${INT_ALIAS}.IntPos{${MAX_IN_BEND}}` : n === -MAX ? `${INT_ALIAS}.IntNeg{${MIN_IN_BEND}}` : intInBend(n));
    for (const name of ["int.div_trunc", "int.div_floor", "int.rem"] as const) {
      const { bend: def, js } = OPS[name];
      const rows = [...pairs, ...ends];
      expect(await printed(`${INT_ALIAS}.Int`, rows.map(([a, b]) => `${def}(${written(a)}, ${written(b)})`))).toBe(`[${rows.map(([a, b]) => intPrinted(js(a, b))).join(", ")}]`);
    }
  }, T);

  test("a string trimmed, of each white space and of none", async () => {
    for (const name of ["string.trim", "string.trim_start", "string.trim_end"] as const) {
      const { bend: def, js } = OPS[name];
      const texts = ["  a b \t\n", "\u00A0x\u3000", "", "   "];
      expect(await printed("String", texts.map((s) => `${def}(${JSON.stringify(s)})`))).toBe(`[${texts.map((s) => JSON.stringify(js(s))).join(", ")}]`);
      // Each white space, the characters beside it, and two that other lists of white space have (U+0085, U+180E), around an `x`: how much is left.
      const white = [0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0, 0x1680, ...Array.from({ length: 11 }, (_, i) => 0x2000 + i), 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff];
      const tried = [...new Set([...white.flatMap((c) => [c - 1, c, c + 1]), 0x85, 0x180e])];
      const around = (c: number): string => String.fromCodePoint(c, 0x78, c);
      const left = await printed("Nat", tried.map((c) => `String.length(${def}(SCon{Chr{${c}}, SCon{Chr{120}, SCon{Chr{${c}}, SNil{}}}}))`));
      expect(left).toBe(`[${tried.map((c) => `${String(js(around(c))).length}n`).join(", ")}]`);
      expect(tried.filter((c) => String(js(around(c))).length < 3)).toEqual(tried.filter((c) => white.includes(c)));
    }
  }, T);

  test("a string without another at one end, where that is there, and the string itself where it isn't", async () => {
    // Each string, what is dropped from it, and what is left: a match, no match, nothing to drop, the whole string, one longer than it, one there twice, and one past U+FFFF.
    const dropped = {
      "string.drop_start": [["#tag", "#", "tag"], ["tag#", "#", "tag#"], ["tag", "", "tag"], ["", "", ""], ["#", "#", ""], ["#", "##", "#"], ["##a", "#", "#a"], ["a😀b", "a😀", "b"], ["😀a", "😁", "😀a"]],
      "string.drop_end": [["a.ts", ".ts", "a"], [".tsa", ".ts", ".tsa"], ["a", "", "a"], ["", "", ""], [".ts", ".ts", ""], ["s", ".ts", "s"], ["a!!", "!", "a!"], ["a😀b", "😀b", "a"], ["a😀", "😁", "a😀"]],
    } as const;
    for (const name of ["string.drop_start", "string.drop_end"] as const) {
      const { bend: def, js } = OPS[name];
      const rows = dropped[name];
      expect(rows.map(([s, affix]) => js(s, affix))).toEqual(rows.map(([, , left]) => left));
      expect(await printed("String", rows.map(([s, affix]) => `${def}(${JSON.stringify(s)}, ${JSON.stringify(affix)})`))).toBe(`[${rows.map(([, , left]) => JSON.stringify(left)).join(", ")}]`);
    }
  }, T);

  test("a string written so many times over", async () => {
    const { bend: def, js } = OPS["string.repeat"];
    const rows = [["ab", 0, ""], ["ab", 1, "ab"], ["ab", 3, "ababab"], ["", 3, ""], ["a😀", 0, ""], ["a😀", 1, "a😀"], ["a😀", 3, "a😀a😀a😀"]] as const;
    expect(rows.map(([s, n]) => js(s, n))).toEqual(rows.map(([, , all]) => all));
    expect(await printed("String", rows.map(([s, n]) => `${def}(${JSON.stringify(s)}, ${n}n)`))).toBe(`[${rows.map(([, , all]) => JSON.stringify(all)).join(", ")}]`);
  }, T);

  test("a string split at every separator, left to right, with no two overlapping", async () => {
    const { bend: def, js } = OPS["string.split"];
    const parts = [["a,b", ",", ["a", "b"]], ["", ",", [""]], ["a,", ",", ["a", ""]], ["aXXXb", "XX", ["a", "Xb"]], [",,", ",", ["", "", ""]], ["XXXX", "XX", ["", "", ""]], ["ab", "abc", ["ab"]], ["a😀b", "😀", ["a", "b"]]] as const;
    expect(parts.map(([s, by]) => js(s, by))).toEqual(parts.map(([, , split]) => [...split]));
    expect(await printed("List<&2, String>", parts.map(([s, by]) => `${def}(${JSON.stringify(s)}, ${JSON.stringify(by)})`)))
      .toBe(`[${parts.map(([, , split]) => `[${split.map((x) => JSON.stringify(x)).join(", ")}]`).join(", ")}]`);
  }, T);

  test("a string with one text in place of another: the first, or each from the left with no two overlapping", async () => {
    // Each string, what is replaced and by what, with the first replaced and with all of them: one there twice, none, overlapping ones, one at each end, the whole string, an empty string, `$` as it is, and one past U+FFFF.
    const replaced = [
      ["a-b-c", "-", "_", "a_b-c", "a_b_c"], ["abc", "-", "_", "abc", "abc"], ["aaa", "aa", "b", "ba", "ba"], ["ababa", "aba", "x", "xba", "xba"], ["-a-", "-", "", "a-", "a"],
      ["ab", "ab", "", "", ""], ["ab", "abc", "x", "ab", "ab"], ["", "a", "b", "", ""], ["aa", "a", "aa", "aaa", "aaaa"], ["a.b", ".", "$&$$", "a$&$$b", "a$&$$b"], ["😀a😀", "😀", "😁", "😁a😀", "😁a😁"], ["😀", "😁", "a", "😀", "😀"],
    ] as const;
    for (const [name, at] of [["string.replace_first", 3], ["string.replace_all", 4]] as const) {
      const { bend: def, js } = OPS[name];
      expect(replaced.map(([s, from, to]) => js(s, from, to))).toEqual(replaced.map((row) => row[at]));
      expect(await printed("String", replaced.map(([s, from, to]) => `${def}(${[s, from, to].map((x) => JSON.stringify(x)).join(", ")})`))).toBe(`[${replaced.map((row) => JSON.stringify(row[at])).join(", ")}]`);
    }
    // JavaScript finds an empty text at the start, and beside each UTF-16 unit, so inside a character too.
    expect(OPS["string.replace_first"].js("ab", "", "-")).toBe("-ab");
    expect([OPS["string.replace_all"].js("ab", "", "-"), OPS["string.replace_all"].js("😀", "", "-")]).toEqual(["-a-b-", "-\ud83d-\ude00-"]);
    expect(await printed("String", [`${OPS["string.replace_all"].bend}("ab", "", "-")`])).toBe('["ab"]');
  }, T);

  test("a string is before another by UTF-16 units, where one past U+FFFF is before those from U+E000 to U+FFFF", async () => {
    const { bend: def, js } = OPS["string.lt"];
    const least = ["", "A", "a", "a\uD7FF", "aa", "ab", "b", "\uD7FF", "\u{10000}", "\u{10000}a", "😀", "😁", "\u{10FFFF}", "\uE000", "\uE000a", "\uFFFD", "\uFFFF"];
    // They are in JavaScript's order, which isn't that of their characters.
    expect(least.toSorted()).toEqual(["", "A", "a", "aa", "ab", "a\uD7FF", ...least.slice(6)]);
    expect("\u{10000}".codePointAt(0)).toBeGreaterThan("\uE000".codePointAt(0) ?? 0);
    expect([js("\u{10000}", "\uE000"), js("\uFFFF", "😀"), js("a", "a")]).toEqual([true, false, false]);
    const pairs = least.flatMap((a) => least.map((b) => [a, b] as const));
    expect(await printed("Bool", pairs.map(([a, b]) => `${def}(${JSON.stringify(a)}, ${JSON.stringify(b)})`))).toBe(`[${pairs.map(([a, b]) => boolInBend(js(a, b))).join(", ")}]`);
  }, T);

  test("a string's characters, one past U+FFFF as one", async () => {
    const { bend: def, js } = OPS["string.chars"];
    const chars = [["", []], ["a", ["a"]], ["abb", ["a", "b", "b"]], ["a😀é", ["a", "😀", "é"]], ["\uFFFF\u{10000}", ["\uFFFF", "\u{10000}"]]] as const;
    expect(chars.map(([s]) => js(s))).toEqual(chars.map(([, each]) => [...each]));
    expect(await printed("List<&2, String>", chars.map(([s]) => `${def}(${JSON.stringify(s)})`))).toBe(`[${chars.map(([, each]) => `[${each.map((x) => JSON.stringify(x)).join(", ")}]`).join(", ")}]`);
  }, T);

  test("a string's length counts a character past U+FFFF as two, and any other as one", async () => {
    const { bend: def, js } = OPS["string.length"];
    const texts = ["", "a", "héllo", "😀", "a😀b", "\uFFFF", "\u{10000}", "\u{10FFFF}", "a".repeat(300), "é😀".repeat(150)];
    expect(texts.map((s) => js(s))).toEqual([0, 1, 5, 2, 4, 1, 2, 2, 300, 450]);
    expect(await printed("Nat", texts.map((s) => `${def}(${JSON.stringify(s)})`))).toBe(`[${texts.map((s) => `${String(js(s))}n`).join(", ")}]`);
  }, T);

  test("a literal with any character is the string JavaScript has", async () => {
    const literal = (s: string): string => {
      const written = stringInBend(s);
      if ("lone" in written) throw new Error(`${JSON.stringify(s)} is no Bend string`);
      return written.literal;
    };
    const each = ["\n", "\t", '"', "\\", "\u00e9", "\u{1F600}"];
    const all = `a${each.join("b")}c`;
    const texts = [...each, all, "\\n"];
    const pairs = texts.flatMap((a) => texts.map((b) => [a, b] as const));
    const { "string.length": length, "string.concat": concat, "string.eq": eq, "string.split": split } = OPS;
    const list = async (ret: K, op: (typeof OPS)[OpName], rows: readonly (readonly string[])[]): Promise<void> => {
      const { type, print } = listOf(ret);
      expect(await printed(type, rows.map((row) => `${op.bend}(${row.map(literal).join(", ")})`))).toBe(`[${rows.map((row) => print(op.js(...row))).join(", ")}]`);
    };
    await list(length.ret, length, texts.map((s) => [s]));
    await list(concat.ret, concat, pairs);
    await list(eq.ret, eq, pairs);
    await list(split.ret, split, pairs);
  }, T);

  test("off those pairs, JavaScript and Bend give different answers", async () => {
    expect(await printed("Nat", ["Nat.sub(1n, 2n)", "Nat.div(7n, 0n)", "Nat.mod(7n, 0n)"])).toBe("[0n, 0n, 7n]");
    expect(OPS["nat.sub"].js(1, 2)).toBe(-1);
    expect(OPS["nat.div"].js(7, 0)).toBe(Infinity);
    expect(OPS["nat.mod"].js(7, 0)).toBeNaN();
    const by0 = (["int.div_trunc", "int.div_floor", "int.rem"] as const).map((name) => ({ name, call: `${OPS[name].bend}(${intInBend(-7)}, ${intInBend(0)})` }));
    expect(await printed(`${INT_ALIAS}.Int`, by0.map(({ call }) => call))).toBe(`[${[0, -1, -7].map(intPrinted).join(", ")}]`);
    expect(by0.map(({ name }) => OPS[name].js(-7, 0))).toEqual([-Infinity, -Infinity, NaN]);
  }, T);
});
