// Functions that throw: what is read, what is refused, and a real build that proves laws about them.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BuildReport } from "../src/generator/report.ts";
import { agreedOrPastBend, buildBeside, projectOf } from "./helpers.ts";
import { plain, read, type Fixture } from "./read.ts";

const T = 60_000;
const PAY = `import type { Nat } from "@bend-bridge/ts";

export type Pay = { kind: "cash"; cents: Nat } | { kind: "card"; cents: Nat; last4: string };

export function down(n: Nat, stop: Nat): Nat {
  if (n === stop) throw new Error("stop");
  if (n === 0) return 0;
  return 1 + down(n - 1, stop);
}

export function need(cents: Nat | null): Nat {
  if (cents === null) throw new Error("missing");
  return cents;
}

export function both(a: Nat | null, b: Nat | null): Nat {
  return need(a) + need(b);
}

export function total(pays: Pay[]): Nat {
  let sum = 0;
  for (const pay of pays) {
    if (pay.kind === "card" && pay.last4 === "") throw new Error("bad card");
    sum += need(pay.cents);
  }
  return sum;
}

export function either(a: Nat | null, zero: boolean): Nat {
  return zero ? 0 : need(a);
}

export function guarded(a: Nat | null): Nat {
  if (need(a) > 5) return 1;
  let x = 0;
  if (a === 3) x = need(a);
  else x = 7;
  return x;
}

export function apart(a: Nat | null, b: Nat | null): Nat {
  if (need(a) >= need(b)) return need(a) - need(b);
  throw new RangeError("b is more");
}
`;
const LAWS = `import { eq, law, throws, type Nat } from "@bend-bridge/ts";
import { apart, both, down, either, guarded, need, total, type Pay } from "./a.ts";

export const down_at_stop = law((n: Nat) => throws(() => down(n, n)));
export const down_zero = law((n: Nat) => eq(down(0, n + 1), 0));
export const need_some = law((n: Nat) => eq(need(n), n));
export const both_swap = law((a: Nat | null, b: Nat | null) => eq(both(a, b), both(b, a)));
export const both_missing = law((b: Nat | null) => throws(() => both(null, b)));
export const total_one = law((cents: Nat) => eq(total([{ kind: "cash", cents }]), cents));
export const bad_card = law((cents: Nat, rest: Pay[]) => throws(() => total([{ kind: "card", cents, last4: "" }, ...rest])));
export const either_zero = law((a: Nat | null) => eq(either(a, true), 0));
export const either_need = law((a: Nat | null) => eq(either(a, false), need(a)));
export const guarded_three = law((n: Nat) => eq(guarded(3), 3));
export const apart_none = law((a: Nat) => eq(apart(a, a), 0));
`;

test("laws about functions that throw are proven, and each function agrees with its translation on when it throws", async () => {
  const dir = projectOf("throws", "a", PAY, LAWS);
  const b = await buildBeside(dir);
  expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
  expect(b.code).toBe(0);

  const { laws, functions } = JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as BuildReport;
  expect(laws).toHaveLength(11);
  // The inputs left over are past the numbers JavaScript, or compiled Bend, holds.
  for (const { compared } of functions) expect([compared.reading + compared.beyondExact, agreedOrPastBend(compared) + compared.beyondExact]).toEqual([compared.cases, compared.cases]);
  // A result is spelled as the call that gave it, and not by the outcome that holds it.
  expect(laws.find((l) => l.name === "total_one")?.limits).toEqual([{ what: "sum + need(pay.cents)", at: "src/a.ts:24" }]);
  expect(b.out).toContain("    throws where it returned a computed value\n");
}, 600_000);

test("the key a table is read at is computed once, and throws where it did, however few keys it can be", async () => {
  const imports = 'import type { Nat } from "@bend-bridge/ts";\nimport type { One, Two } from "./types.ts";\nconst ONE = { a: 1 } as const;\nconst TWO = { a: 1, b: 2 } as const;\n';
  const { fns, problems, throwing } = await read(
    { file: "keys", imports, types: '\nexport type One = "a";\nexport type Two = "a" | "b";\n' },
    "throws-keys",
    `export function one(n: Nat): One { if (n === 0) throw new Error("zero"); return "a"; }
export function two(n: Nat): Two { if (n === 0) throw new Error("zero"); return n > 5 ? "b" : "a"; }
export function at_one(n: Nat): Nat { return ONE[one(n)]; }
export function at_two(n: Nat): Nat { return TWO[two(n)]; }
`,
  );
  expect(problems).toEqual([]);
  expect([...throwing].sort()).toEqual(["at_one", "at_two", "one", "two"].map((name) => `src/keys.ts#${name}`));
  const calls = (name: string, called: string): number => JSON.stringify(plain(fns.find((f) => f.name === name)?.body)).split(`"fn":"src/keys.ts#${called}"`).length - 1;
  expect([calls("at_one", "one"), calls("at_two", "two")]).toEqual([1, 1]);
}, T);

describe("is refused, with what to write", () => {
  const FIXTURE: Fixture = { file: "need", imports: 'import type { Nat } from "@bend-bridge/ts";\n' };
  const NEED = 'export function need(cents: Nat | null): Nat { if (cents === null) throw new Error("missing"); return cents; }\n';
  const said = async (name: string, functions: string, laws = ""): Promise<unknown> => (await read(FIXTURE, name, NEED + functions, laws)).problems.map((p) => [p.problem, p.fix]);
  const SOMETIMES = ["need can throw, and it is called here only on some paths, or once for each item", "call it in a statement of its own, e.g. `const x = need(...)` inside an `if` or a `for...of`"];

  test("a call that can throw where it may not run, or runs for each item", async () => {
    expect(await said("throws-sometimes", "export function f(xs: (Nat | null)[]): Nat[] { return xs.map((x) => need(x)); }\nexport function g(a: Nat | null, b: boolean): boolean { return b && need(a) > 3; }\n")).toEqual([SOMETIMES, SOMETIMES]);
  }, T);

  test("a throw in a `forEach` callback, and `try`", async () => {
    expect(await said("throws-callback", 'export function f(xs: Nat[]): Nat { let n = 0; xs.forEach((x) => { if (x === 0) throw new Error("zero"); n = n + 1; }); return n; }\nexport function g(a: Nat | null): Nat { try { return need(a); } catch { return 0; } }\n')).toEqual([
      ["a `throw` in a `forEach` callback isn't translated yet", "write the loop as `for (const x of xs)`, and throw there"],
      ["`try` isn't translated yet", "keep error handling in TypeScript, outside the proven function"],
    ]);
  }, T);

  test("a law whose condition can throw, and one that says so of a call that can't", async () => {
    const laws = 'import { eq, implies, law, throws, type Nat } from "@bend-bridge/ts";\nimport { need, safe } from "./need.ts";\nexport const cond = law((n: Nat | null) => implies(need(n) > 2, () => eq(safe(1), 1)));\nexport const no = law((n: Nat) => throws(() => safe(n)));\n';
    expect(await said("throws-laws", "export function safe(a: Nat): Nat { return a; }\n", laws)).toEqual([
      ["the condition of law cond calls need, which can throw", "state the condition without it"],
      ["law no says that something throws, and nothing it calls can", "say what it returns: `eq(f(x), ...)`"],
    ]);
  }, T);
});
