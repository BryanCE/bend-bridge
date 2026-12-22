// Every row of OPS: its `js` and its Bend def give the same answers, on the inputs a frontend may let
// through. Bend's side runs compiled, as the app runs it (run uncompiled, a Nat comparison counts down
// one step per unit).
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { nodeBend } from "../src/bend.ts";
import { INT_ALIAS } from "../src/emit-bend.ts";
import type { K } from "../src/ir.ts";
import { OPS, type OpName } from "../src/ops.ts";
import { INT_BEND_PATH } from "../src/steps.ts";

const T = { timeout: 120_000 };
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
  ["nat.mod", (_, b) => b !== 0],
  ["int.add", () => true],
  ["int.sub", () => true],
  ["int.mul", () => true],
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
  return args.reduce<readonly (readonly Sample[])[]>((rows, k) => rows.flatMap((row) => samples(k).map((x) => [...row, x])), [[]]);
};

/** A result type as a compiled program's list: its Bend element type, and how one element prints. */
const listOf = (ret: K): { readonly type: string; readonly print: (x: unknown) => string } =>
  ret.k === "bool" ? { type: "Bool", print: boolInBend }
  : ret.k === "string" ? { type: "String", print: (x) => JSON.stringify(x) }
  : isInt(ret) ? { type: `${INT_ALIAS}.Int`, print: intPrinted }
  : { type: "Nat", print: (x) => `${String(x)}n` };

test("the Int rows give JavaScript's answers, below zero and at zero too", () => {
  const answers = (op: OpName, ...inputs: readonly (readonly number[])[]): readonly unknown[] => inputs.map((row) => OPS[op].js(...row));
  expect(answers("int.add", [2, 3], [2, -5], [-1, 1])).toEqual([5, -3, 0]);
  expect(answers("int.sub", [2, 5], [-2, -5], [-3, -3])).toEqual([-3, 3, 0]);
  expect(answers("int.mul", [-2, 3], [-2, -3], [0, 7])).toEqual([-6, 6, 0]);
  expect(answers("int.neg", [5], [-5])).toEqual([-5, 5]);
  expect(answers("int.abs", [5], [0], [-5])).toEqual([5, 0, 5]);
  expect(answers("int.from_nat", [0], [5])).toEqual([0, 5]);
  // JavaScript's other zero: the same number to every comparison, the same text, and Bend's one zero.
  expect(answers("int.neg", [0])).toEqual([-0]);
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
  const printed = (type: string, calls: readonly string[]): string => {
    const dir = mkdtempSync(join(tmpdir(), "bend-bridge-op-"));
    copyFileSync(INT_BEND_PATH, join(dir, "int.bend"));
    writeFileSync(join(dir, "op.bend"), ["import Base", `import ./int.bend as ${INT_ALIAS}`, "", `def main() -> List<${type}>:`, `  [${calls.join(", ")}]`, ""].join("\n"));
    const built = bend(["op.bend", "-o", "op.js"], dir);
    expect(built.ok ? "" : built.out).toBe("");
    return spawnSync(process.execPath, ["op.js"], { cwd: dir, encoding: "utf8" }).stdout.trim();
  };

  for (const [name, op] of Object.entries(OPS)) {
    test(name, () => {
      const inputs = inputsOf(name, op.args);
      const list = listOf(op.ret);
      const calls = inputs.map((row) => `${op.bend}(${row.map((x) => x.bend).join(", ")})`);
      expect(printed(list.type, calls)).toBe(`[${inputs.map((row) => list.print(op.js(...row.map((x) => x.host)))).join(", ")}]`);
    }, T);
  }

  test("off those pairs, JavaScript and Bend give different answers", () => {
    expect(printed("Nat", ["Nat.sub(1n, 2n)", "Nat.div(7n, 0n)", "Nat.mod(7n, 0n)"])).toBe("[0n, 0n, 7n]");
    expect(OPS["nat.sub"].js(1, 2)).toBe(-1);
    expect(OPS["nat.div"].js(7, 0)).toBe(Infinity);
    expect(OPS["nat.mod"].js(7, 0)).toBeNaN();
  }, T);
});
