// Every row of OPS: its `js` and its Base def give the same answers, on the inputs a frontend may let
// through. Bend's side runs compiled, as the app runs it (run uncompiled, a Nat comparison counts down
// one step per unit).
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { nodeBend } from "../src/bend.ts";
import type { K } from "../src/ir.ts";
import { OPS, type OpName } from "../src/ops.ts";

const T = { timeout: 120_000 };
const MAX = 2 ** 48 - 1;
/** Bend reads no Nat literal above 2^32-1, so the largest Nat is computed: (2^24-1) * 2^24 + (2^24-1). */
const MAX_IN_BEND = "Nat.add(Nat.mul(16777215n, 16777216n), 16777215n)";

/** One host value an op is tried on, and how Bend source writes it. */
type Sample = { readonly host: unknown; readonly bend: string };

const boolInBend = (x: unknown): string => (x === true ? "True{}" : "False{}");

const samples = (k: K): readonly Sample[] => {
  switch (k.k === "num" ? k.bend : k.k) {
    case "bool": return [false, true].map((host) => ({ host, bend: boolInBend(host) }));
    case "string": return ["", "a", "b", "ab", "é"].map((host) => ({ host, bend: JSON.stringify(host) }));
    case "U32": return [0, 1, 2, 2 ** 32 - 1].map((host) => ({ host, bend: String(host) }));
    case "Nat": return [...[0, 1, 2].map((host) => ({ host, bend: `${host}n` })), { host: MAX, bend: MAX_IN_BEND }];
    case "F32": case "Int": case "array": case "date": case "map": case "maybe": case "ref":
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
]);

/** Arithmetic is tried on small numbers: the product of two large Nats is past what compiled Bend holds. */
const SMALL: readonly Sample[] = [0, 1, 2, 7, 1000].map((host) => ({ host, bend: `${host}n` }));

/** The argument lists a row is tried on. */
const inputsOf = (name: string, args: readonly K[]): readonly (readonly Sample[])[] => {
  const agrees = AGREES.get(name);
  if (agrees) return SMALL.flatMap((a) => SMALL.filter((b) => agrees(Number(a.host), Number(b.host))).map((b) => [a, b]));
  return args.reduce<readonly (readonly Sample[])[]>((rows, k) => rows.flatMap((row) => samples(k).map((x) => [...row, x])), [[]]);
};

/** A result type as a compiled program's list: its Bend element type, and how one element prints. */
const listOf = (ret: K): { readonly type: string; readonly print: (x: unknown) => string } =>
  ret.k === "bool" ? { type: "Bool", print: boolInBend } : { type: "Nat", print: (x) => `${String(x)}n` };

describe("the ops table agrees with Bend's Base", () => {
  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });

  /** What the compiled program printing `[calls]` as a `List<type>` prints. */
  const printed = (type: string, calls: readonly string[]): string => {
    const dir = mkdtempSync(join(tmpdir(), "bend-bridge-op-"));
    writeFileSync(join(dir, "op.bend"), ["import Base", "", `def main() -> List<${type}>:`, `  [${calls.join(", ")}]`, ""].join("\n"));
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
