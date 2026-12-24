// Mistakes found by running bend-ts on small functions made to go wrong: a value that is computed and not read, two types that TypeScript takes for each other, and a name Bend can't read.
import { describe, expect, test } from "bun:test";
import { printDef } from "@bend-bridge/core";
import { lowered, plain, read, type Fixture } from "./read.ts";

const T = { timeout: 600_000 };

const NUMBERS: Fixture = {
  file: "numbers",
  imports: `import type { Int, Nat, U32 } from "@bend-bridge/ts";
import type { Both, Loose, Mode, Pair, Three } from "./types.ts";
function boom(n: Nat): Nat { if (n === 777) throw new Error("x"); return n; }
function truth(n: Nat): boolean { if (n === 777) throw new Error("x"); return n > 2; }
function both(n: Nat): Both { if (n === 777) throw new Error("x"); return { a: n, b: 1 }; }
function many(n: Nat): Nat[] { if (n === 777) throw new Error("x"); return [n]; }
`,
  types: `
export type Mode = "a" | "b";
export type Three = "a" | "b" | "c";
export type Both = { a: Nat; b: Nat };
export type Pair = { b: Nat; a: Nat };
export type Loose = { a: Nat; b?: Nat };
`,
};

/** The names of `functions`, in order. */
const namesOf = (functions: string): readonly string[] => [...functions.matchAll(/^export function (\w+)/gm)].flatMap(([, name]) => name ?? []);

/** What reading `functions` says of each: the statements of those it reads, the problem and fix of the others, and which can throw. */
const readEach = async (name: string, functions: string) => {
  const { fns, problems, throwing } = await read(NUMBERS, name, functions);
  const lines = (NUMBERS.imports + functions.replace(/^export /gm, "/** @bend-ts */\nexport ")).split("\n");
  const refused = problems.map(({ where, problem, fix }) => ({ name: namesOf(lines[Number(/:(\d+)/.exec(where)?.[1]) - 1] ?? "")[0], problem, fix }));
  return { refused, body: (of: string) => fns.find((f) => f.name === of)?.body ?? [], throws: (of: string) => throwing.has(`src/numbers.ts#${of}`) };
};

describe("a call that can throw", () => {
  test("is kept where nothing reads what it gives", async () => {
    const functions = `
export function power(n: Nat): Nat { return boom(n) ** 0; }
export function math_power(n: Nat): Nat { return Math.pow(boom(n), 0); }
export function unread(n: Nat): Nat { const one = (x: Nat): Nat => 1; return one(boom(n)); }
export function unread_second(n: Nat): Nat { const first = (x: Nat, y: Nat): Nat => x; return first(1, boom(n)); }
export function unread_inside(n: Nat): Nat { const one = (x: Nat): Nat => 1; const again = (x: Nat): Nat => one(x); return again(boom(n)); }
export function unread_pattern(n: Nat): Nat { const one = ({ a }: Both): Nat => 1; return one(both(n)); }
export function every_field_written(n: Nat): Both { return { ...both(n), a: 1, b: 1 }; }
export function every_field_assigned(n: Nat): Both { return Object.assign({}, both(n), { a: 1, b: 1 }); }
export function empty_object_pattern(n: Nat): Nat { const {} = both(n); return 1; }
export function empty_array_pattern(n: Nat): Nat { const [] = many(n); return 1; }
`;
    const { refused, throws } = await readEach("found-dropped", functions);
    expect(refused).toEqual([]);
    expect(namesOf(functions).filter((name) => !throws(name))).toEqual([]);
  }, T);

  test("runs before what reads its value on some paths only", async () => {
    const functions = `
export function chosen(n: Nat, p: boolean): Nat { const k = (x: Nat): Nat => (p ? x : 0); return k(boom(n)); }
export function after_and(n: Nat, p: boolean): boolean { const k = (x: boolean): boolean => p && x; return k(truth(n)); }
export function after_or(n: Nat, p: boolean): boolean { const k = (x: boolean): boolean => p || x; return k(truth(n)); }
export function fallback(n: Nat, m: Nat | undefined): Nat { const k = (x: Nat): Nat => m ?? x; return k(boom(n)); }
export function each_item(n: Nat, xs: Nat[]): boolean { const k = (x: Nat): boolean => xs.some((y) => y > x); return k(boom(n)); }
`;
    const { refused, body, throws } = await readEach("found-postponed", functions);
    expect(refused).toEqual([]);
    for (const name of namesOf(functions)) {
      expect([name, throws(name)]).toEqual([name, true]);
      expect([name, plain(body(name)[0])]).toMatchObject([name, { s: "let", value: { v: "call" } }]);
    }
  }, T);

  test("runs once where a pattern or a spread reads its value more than once", async () => {
    const functions = `
export function apart(n: Nat): Nat { const { a, b } = both(n); return a + b; }
export function copied(n: Nat): Both { return { ...both(n) }; }
`;
    const { refused, body } = await readEach("found-repeated", functions);
    expect(refused).toEqual([]);
    for (const name of namesOf(functions)) expect([name, JSON.stringify(plain(body(name))).match(/#both"/g)?.length]).toEqual([name, 1]);
  }, T);

  test("runs once and in order, before an array or a set is looked through, so also where that is empty", async () => {
    const cases: readonly (readonly [calls: readonly string[], code: string])[] = [
      [["boom"], "export function included(xs: Nat[], n: Nat): boolean { return xs.includes(boom(n)); }"],
      [["boom"], "export function first_place(xs: Nat[], n: Nat): Int { return xs.indexOf(boom(n)); }"],
      [["boom"], "export function last_place(xs: Nat[], n: Nat): Int { return xs.lastIndexOf(boom(n)); }"],
      [["boom"], "export function in_set(xs: Nat[], n: Nat): boolean { const seen = new Set<Nat>(xs); return seen.has(boom(n)); }"],
      [["boom"], "export function into_set(xs: Nat[], n: Nat): Nat { const seen = new Set<Nat>(xs); seen.add(boom(n)); return seen.size; }"],
      [["many", "boom"], "export function included_after(n: Nat, m: Nat): boolean { return many(n).includes(boom(m)); }"],
      [["many", "boom"], "export function first_place_after(n: Nat, m: Nat): Int { return many(n).indexOf(boom(m)); }"],
      [["many", "boom"], "export function last_place_after(n: Nat, m: Nat): Int { return many(n).lastIndexOf(boom(m)); }"],
      [["boom", "truth"], "export function two_arguments(n: Nat, m: Nat, p: boolean): boolean { const k = (x: Nat, y: boolean): boolean => (p ? x > 1 : y); return k(boom(n), truth(m)); }"],
    ];
    const functions = cases.map(([, code]) => `${code}\n`).join("");
    const { refused, body } = await readEach("found-sought", functions);
    expect(refused).toEqual([]);
    for (const [i, name] of namesOf(functions).entries()) {
      // Each call is a statement of its own, and nothing else calls.
      const held = body(name).flatMap((s) => (s.s === "let" && s.value.v === "call" ? [s.value.fn] : []));
      expect([name, held]).toEqual([name, (cases[i]?.[0] ?? []).map((fn) => `src/numbers.ts#${fn}`)]);
      expect([name, JSON.stringify(plain(body(name))).match(/"v":"call"/g)?.length]).toEqual([name, held.length]);
    }
  }, T);

  test("runs in that order in a law too", async () => {
    const { problems, laws } = await read(
      NUMBERS,
      "found-sought-law",
      `export function spread_of(n: Nat): Nat[] { return many(n); }
export function risky(n: Nat): Nat { return boom(n); }
export function included(n: Nat, m: Nat): boolean { return many(n).includes(boom(m)); }
`,
      `import { eq, law, type Nat } from "@bend-bridge/ts";
import { included, risky, spread_of } from "./numbers.ts";
export const as_written = law((n: Nat, m: Nat) => eq(spread_of(n).includes(risky(m)), included(n, m)));
`,
    );
    expect(problems).toEqual([]);
    expect(laws.filter(({ name }) => name === "as_written").map(({ lhs }) => plain(lhs))).toMatchObject([{ v: "cases", on: { v: "call", fn: "src/numbers.ts#spread_of" }, otherwise: { v: "bind", body: { v: "cases", on: { v: "call", fn: "src/numbers.ts#risky" } } } }]);
  }, T);

  test("is read in a choice that a local function makes, whose argument is computed first", async () => {
    const { refused, body } = await readEach("found-chosen-call", "export function f(n: Nat, p: boolean): Nat { const k = (x: Nat): Nat => (p ? boom(x) : 0); return k(n + 1); }\n");
    expect(refused).toEqual([]);
    expect(body("f").map((s) => s.s)).toEqual(["let", "if"]);
  }, T);

  test("is refused as a default in the pattern of a local function's parameter, which has no place to run it", async () => {
    const functions = "export function f(n: Nat, r: Loose): Nat { const k = ({ a, b = boom(n) }: Loose): Nat => a; return k(r); }\n";
    const { refused } = await readEach("found-default", functions);
    expect(refused).toEqual([{ name: "f", problem: "a default that is computed (`boom(n)`) in the pattern of a function read in place isn't translated yet", fix: "name the parameter, and write `x.field ?? d` where the field is used" }]);
  }, T);
});

test("a fallback of a type the value can't be is refused, without a crash", async () => {
  const { refused } = await readEach("found-fallback", "export function f(a: string | Nat | undefined): string | Nat | boolean { return a ?? true; }\n");
  expect(refused.map(({ name }) => name)).toEqual(["f"]);
}, T);

test("a string beside one of a set of literals is one of that set only where the set has it", async () => {
  const { refused, body } = await readEach("found-literals", `
export function has_it(m: Mode, p: boolean): boolean { const x = p ? m : "b"; return x === "a"; }
export function lacks_it(m: Mode, p: boolean): boolean { const x = p ? m : "c"; return x === "a"; }
`);
  expect(plain(body("has_it")[0])).toMatchObject({ s: "let", value: { v: "pick", no: { v: "make", tag: "b" } } });
  expect(refused).toEqual([{ name: "lacks_it", problem: "one side of this `?:` is a Mode, and the other is a string", fix: "give both sides the same type" }]);
}, T);

test("a value of another Bend type than its place is refused, not left for Bend to reject", async () => {
  const APART = "keep the two apart: bend-ts has no conversion yet";
  const cases: readonly (readonly [signature: string, code: string, given: string, k: string, want: string, fix: string])[] = [
    ["(m: Mode): string", "return m;", "m", "Mode", "string", "return the string for each of its literals, from a `switch` on it"],
    ["(m: Mode): Three", "return m;", "m", "Mode", "Three", "return the Three for each of its literals, from a `switch` on it"],
    ["(ms: Mode[]): string[]", "return ms;", "ms", "Mode[]", "string[]", "make each item `x` a string first, with `map`: return the string for each of its literals, from a `switch` on it"],
    ["(ns: Nat[]): (Nat | undefined)[]", "return ns;", "ns", "Nat[]", "(Nat | undefined)[]", "make each item a Nat | undefined first, e.g. `ns.map((x) => x)`"],
    ["(s: string): U32", "return s.length;", "s.length", "Nat", "U32", APART],
    ["(n: Nat): U32", "return n + 1;", "n + 1", "Nat", "U32", APART],
    ["(n: U32): Nat", "return Math.floor(n);", "Math.floor(n)", "U32", "Nat", APART],
    ["(n: Nat): U32", "const x: U32 = n + 1; return x;", "n + 1", "Nat", "U32", APART],
    ["(x: Both): Pair", "return x;", "x", "Both", "Pair", "write a new one from its fields: `{ ...x }`"],
  ];
  const { refused } = await readEach("found-places", cases.map(([signature, code], i) => `export function f${i}${signature} { ${code} }\n`).join(""));
  expect(refused).toEqual(cases.map(([, , given, k, want, fix], i) => ({ name: `f${i}`, problem: `\`${given}\` is a ${k} where a ${want} is expected`, fix })));
}, T);

test("a record is one of another type with the same fields by its fields", async () => {
  const { refused } = await readEach("found-records", "export function f(x: Both): Pair { return { ...x }; }\n");
  expect(refused).toEqual([]);
}, T);

test("a law can't compare two values that may be null or undefined", async () => {
  const { problems } = await read(
    NUMBERS,
    "found-nullish",
    "export function f(n: Nat): string | null | undefined { return n === 777 ? undefined : null; }\n",
    `import { eq, law, type Nat } from "@bend-bridge/ts";
import { f } from "./numbers.ts";
export const same_everywhere = law((n: Nat) => eq(f(n), f(0)));
`,
  );
  expect(problems.map(({ where }) => where)).toEqual(["src/numbers.laws.ts:3"]);
}, T);

test("a parameter named _ gets a name Bend can read", async () => {
  const { fns } = await read(NUMBERS, "found-underscore", "export function f(_: Nat): Nat { return _; }\n");
  const { defs } = await lowered("found-underscore", fns.filter((fn) => fn.name === "f"));
  expect(defs.flatMap(printDef).join("\n")).not.toMatch(/\b_\b/);
}, T);
