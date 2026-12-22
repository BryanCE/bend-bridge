// How `repeat`, `padStart` and `padEnd` read into the host IR, and which forms of them are refused.
import { expect, test } from "bun:test";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 600_000 };

const FILL: Fixture = { file: "fill", imports: 'import type { Int, Nat } from "@bend-bridge/ts";\n' };
const functions = (codes: readonly string[]): string => codes.map((code, i) => `export function f${i}(s: string, n: Nat, i: Int): string { ${code} }\n`).join("");

const NAT = { k: "num", bend: "Nat" };
const v = (name: string) => ({ v: "var", name });
const nat = (value: number) => ({ v: "lit", k: NAT, value });
const text = (value: string) => ({ v: "lit", k: { k: "string" }, value });
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });

test("repeat is the string so many times over, and a pad as many of one character as the string is short", async () => {
  /** `fill`, for each unit that `of` is short of `size`. */
  const pad = (fill: string, size: unknown, of: unknown) => {
    const has = op("string.length", of);
    return op("string.repeat", text(fill), { v: "pick", cond: op("nat.ge", size, has), yes: op("nat.sub", size, has), no: nat(0) });
  };
  const digits = op("nat.show", v("n"));
  const cases: readonly (readonly [code: string, value: unknown])[] = [
    ['return "#".repeat(3);', op("string.repeat", text("#"), nat(3))],
    ['return s.padStart(4, "0");', op("string.concat", pad("0", nat(4), v("s")), v("s"))],
    ['return s.padEnd(4, "0");', op("string.concat", v("s"), pad("0", nat(4), v("s")))],
    ["return s.padStart(4);", op("string.concat", pad(" ", nat(4), v("s")), v("s"))],
    ['return String(n).padStart(4, "0");', op("string.concat", pad("0", nat(4), digits), digits)],
  ];
  const { fns, problems } = await read(FILL, "fill-read", functions([...cases.map(([code]) => code), 'if (n <= 1000) return "#".repeat(n); return s;', 'if (n <= 1000) return s.padEnd(n, "-"); return s;']));
  expect(problems).toEqual([]);
  for (const [i, [code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, [{ s: "return", value }]]);
}, T);

test("a count with no bound, a string of no known length, and a pad of more than one unit are refused", async () => {
  const LONG = ["this can make a string longer than JavaScript holds (2^29 - 24 characters)", "bound the count first, e.g. if (n <= 1000) { ... }"] as const;
  const ONE = ["padding with more than one character cuts the last copy by UTF-16 position", "pad with one character"] as const;
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ['return s.padStart(4, "ab");', ...ONE],
    ['return s.padStart(4, "😀");', ...ONE],
    ['return s.padEnd(4, "");', ...ONE],
    ["return s.padEnd(4, s);", ...ONE],
    ['return "#".repeat(i);', "`i` is a Int, and `repeat` counts by a Nat", "pass a whole number that is not negative"],
    ['return "#".repeat(n);', ...LONG],
    ["return s.repeat(2);", ...LONG],
    ['return s.padStart(n, "0");', ...LONG],
  ];
  const refused = await read(FILL, "fill-refused", functions(cases.map(([code]) => code)));
  expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
}, T);
