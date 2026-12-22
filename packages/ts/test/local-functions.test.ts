// How a function that a local holds, and one passed to an array's method by its name, read into the host IR, which uses of them are refused, and a build of both.
import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runHost } from "@bend-bridge/core";
import type { BuildReport } from "../src/generator/report.ts";
import { build, importGenerated, WORK, workCopy } from "./helpers.ts";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 600_000 };

const LOCAL: Fixture = {
  file: "local",
  imports: 'import type { Nat } from "@bend-bridge/ts";\nimport type { Item } from "./types.ts";\n',
  types: "export interface Item { name: string; qty: Nat }\n",
};

const TOP = `const isBig = (n: Nat): boolean => n > 10;
const plus = (a: Nat, b: Nat): Nat => Math.min(a + b, 1000);
const always = (): boolean => true;
const sold = ({ qty }: Item): boolean => qty > 0;
const parse = (n: Nat, base: Nat): Nat => Math.max(n, base);
const sum = (acc: Nat, x: Nat, i: Nat): Nat => Math.max(acc, i);
const size = (n: Nat): Nat => n;
const same = <T>(x: T): T => x;
const byN = (a: Nat, b: Nat): number => a - b;
const takes = (f: (n: Nat) => Nat): Nat => 1;
const lead = (n: Nat): Item => ({ name: "lead", qty: n });
`;

type Case = readonly [ret: string, code: string];

const readAll = (name: string, cases: readonly Case[]) =>
  read(LOCAL, name, `${TOP}${cases.map(([ret, code], i) => `export function f${i}(xs: Nat[], items: Item[], a: Nat, b: Nat, limit: Nat, on: boolean): ${ret} { ${code} }\n`).join("")}`);

const CAP = "const cap = (k: Nat): Nat => Math.min(k, limit);";
const OVER = "const over = (k: Nat) => k > limit;";

describe("a function that a local holds", () => {
  test("reads as its body where it is called, and as the arrow where a method takes it", async () => {
    const pairs: readonly (readonly [ret: string, written: string, meant: string])[] = [
      ["Nat", `${CAP} return cap(a) + cap(b);`, "return Math.min(a, limit) + Math.min(b, limit);"],
      ["Nat", `${CAP} return cap(cap(a));`, "return Math.min(Math.min(a, limit), limit);"],
      ["Nat[]", `${CAP} return xs.map((x) => cap(x + 1));`, "return xs.map((x) => Math.min(x + 1, limit));"],
      ["Nat[]", `${CAP} return xs.map(cap);`, "return xs.map((k) => Math.min(k, limit));"],
      ["Nat[]", `${OVER} return xs.filter(over);`, "return xs.filter((k) => k > limit);"],
      ["boolean", `${OVER} return xs.some(over) && xs.every(over);`, "return xs.some((k) => k > limit) && xs.every((k) => k > limit);"],
      ["Nat", `${OVER} return xs.find(over) ?? 0;`, "return xs.find((k) => k > limit) ?? 0;"],
      ["boolean", "const over = (k: Nat) => { return k > limit; }; return over(a);", "return a > limit;"],
      ["Nat[]", "const past = (k: Nat, i: Nat) => k > i; return xs.filter(past);", "return xs.filter((k, i) => k > i);"],
      ["Nat", "const most = (acc: Nat, k: Nat) => Math.max(acc, k); return xs.reduce(most, 0);", "return xs.reduce((acc, k) => Math.max(acc, k), 0);"],
      ["Nat[]", "const down = (x: Nat, y: Nat) => y - x; return xs.toSorted(down);", "return xs.toSorted((x, y) => y - x);"],
      ["Item[]", "const by = (x: Item, y: Item) => x.qty - y.qty; return [...items].sort(by);", "return [...items].sort((x, y) => x.qty - y.qty);"],
      ["Nat", "const left = ({ qty }: Item): Nat => qty; let n: Nat = 0; for (const item of items) n = left(item); return n;", "let n: Nat = 0; for (const item of items) n = item.qty; return n;"],
      ["Nat", `${CAP} const both = (k: Nat): Nat => Math.max(cap(k), cap(b)); return both(a);`, "return Math.max(Math.min(a, limit), Math.min(b, limit));"],
      // The guard is around the call, so it is around what the body does.
      ["Nat", "const less = (k: Nat): Nat => a - k; return a >= b ? less(b) : 0;", "return a >= b ? a - b : 0;"],
    ];
    const bodiesOf = async (side: 1 | 2) => {
      const { fns, problems } = await readAll(`local-held-${side}`, pairs.map((pair) => [pair[0], pair[side]]));
      expect(problems).toEqual([]);
      return pairs.map(([, code], i) => [code, plain(fns.find((f) => f.name === `f${i}`)?.body)]);
    };
    expect(await bodiesOf(1)).toEqual(await bodiesOf(2));
  }, T);

  test("computes an argument once where its body reads that more than once, and leaves any other in its place", async () => {
    const v = (name: string) => ({ v: "var", name });
    const NAT = { k: "num", bend: "Nat" };
    const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
    const sum = op("nat.add", v("a"), v("b"));
    const ITEM = { k: "ref", name: "Item" };
    const first = { v: "call", fn: "src/local.ts#lead", args: [v("a")] };
    const qty = (of: string) => ({ v: "field", of: v(of), field: "qty" });
    const cases: readonly (readonly [...Case, value: unknown])[] = [
      ["Nat", "const twice = (k: Nat): Nat => k + k; return twice(a + b);", { v: "bind", name: "k", k: NAT, value: sum, body: op("nat.add", v("k"), v("k")) }],
      ["Nat", "const twice = (k: Nat): Nat => k + k; return twice(a);", op("nat.add", v("a"), v("a"))],
      ["Nat", "const next = (k: Nat): Nat => k + 1; return next(a + b);", op("nat.add", sum, { v: "lit", k: NAT, value: 1 })],
      ["Nat", "const both = ({ qty }: Item): Nat => qty + qty; return both(lead(a));", { v: "bind", name: "item", k: ITEM, value: first, body: op("nat.add", qty("item"), qty("item")) }],
      ["Nat", "const all = (k: Nat, m: Nat): Nat => k + k + m; return all(a + b, a + b);", { v: "bind", name: "k", k: NAT, value: sum, body: op("nat.add", op("nat.add", v("k"), v("k")), sum) }],
    ];
    const { fns, problems } = await readAll("local-once", cases.map(([ret, code]) => [ret, code]));
    expect(problems).toEqual([]);
    for (const [i, [, code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, [{ s: "return", value }]]);
  }, T);

  test("computes what JavaScript does where a call is inside another, whose variables keep names of their own", async () => {
    const cases: readonly Case[] = [
      ["Nat", "const above = (k: Nat): Nat => (xs.some((y) => y > k) ? 1 : 0); return above(above(a));"],
      ["Nat", `${CAP} ${OVER} return xs.filter(over).map(cap).reduce(plus, cap(b));`],
    ];
    const { fns, problems } = await readAll("local-nested", cases);
    expect(problems).toEqual([]);
    const byId = new Map(fns.map((f) => [f.id, f]));
    const originals = await importGenerated<Record<string, (...args: readonly unknown[]) => unknown>>(join(WORK, "local-nested", "src", "local.ts"));
    for (const [i, [, code]] of cases.entries())
      for (const xs of [[], [1], [3, 12, 40]])
        for (const [a, b, limit] of [[0, 0, 0], [5, 2, 6], [50, 50, 10]]) {
          const args = [xs, [], a, b, limit, true];
          expect([code, args, runHost(byId, new Map(), `src/local.ts#f${i}`, args)]).toEqual([code, args, { kind: "value", value: originals[`f${i}`]?.(...args) }]);
        }
  }, T);

  test("is refused where it is used as a value, calls itself, or reads what is set after it", async () => {
    const VALUE = "a function value isn't translated yet";
    const ONLY = "here, and it can only be called, or passed to a method of an array: use what a call of it gives";
    const AT_TOP = "write it as a function at the top level of one of your files";
    const cases: readonly (readonly [...Case, problem: string, fix: string])[] = [
      ["Nat", `${CAP} return cap;`, VALUE, `\`cap\` is returned ${ONLY}`],
      ["Nat", `${CAP} const again = cap; return a;`, VALUE, `\`cap\` is given a second name ${ONLY}`],
      ["Nat", `${CAP} const held = { cap }; return a;`, VALUE, `\`cap\` is put in an object or an array ${ONLY}`],
      ["Nat", `${CAP} const held = [cap]; return a;`, VALUE, `\`cap\` is put in an object or an array ${ONLY}`],
      ["Nat", `${CAP} return takes(cap);`, VALUE, `\`cap\` is passed to \`takes\` ${ONLY}`],
      ["Nat", "return takes((k) => k);", VALUE, `the function is passed to \`takes\` ${ONLY}`],
      ["Nat", "const down = (k: Nat): Nat => (k > 0 ? down(k - 1) : 0); return down(a);", VALUE, `\`down\` calls itself: ${AT_TOP}`],
      ["Nat", "let f = (k: Nat): Nat => k; f = (k) => 0; return f(a);", VALUE, "`f` can be given another function: declare it with const"],
      ["Nat", "let m: Nat = 1; const least = (k: Nat): Nat => Math.min(k, m); m = 5; return least(a);", "a local function that reads `m`, which is set after `least` is declared, isn't translated yet", "pass `m` to `least` as a parameter"],
      ["Nat", "let m: Nat = 1; const least = (k: Nat): Nat => Math.min(k, m); for (const x of xs) { m = least(x); } return m;", "a local function that reads `m`, which is set after `least` is declared, isn't translated yet", "pass `m` to `least` as a parameter"],
      ["Nat", "const f = (k: Nat, by: Nat = 1): Nat => k; return f(a);", "a local function parameter that is optional, or takes the rest of them, isn't translated yet", AT_TOP],
      ["Nat", "const f = async (k: Nat) => k; const held = f(a); return a;", "an async local function isn't translated yet", AT_TOP],
      ["Nat", "const f = (k: Nat): Nat => { const by = k; return by; }; return f(a);", "a local function with more than a `return` in its body isn't translated yet", AT_TOP],
      ["Nat[]", "const f = (k: Nat) => {}; xs.forEach(f); return xs;", "a function passed by name (`f`) isn't translated yet", "write a for...of loop"],
      ["Nat", "const less = (k: Nat): Nat => a - k; return less(b);", "a - b can go below zero, where JavaScript gives a negative number and Bend stops at 0", "guard it: if (a >= b) { ... }"],
    ];
    const { problems } = await readAll("local-refused", cases.map(([ret, code]) => [ret, code]));
    expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, , problem, fix]) => [problem, fix]));
  }, T);
});

describe("a top-level function passed by its name", () => {
  const v = (name: string) => ({ v: "var", name });
  const NAT = { k: "num", bend: "Nat" };
  const call = (fn: string, ...args: string[]) => ({ v: "call", fn: `src/local.ts#${fn}`, args: args.map(v) });

  test("reads as a callback that calls it, with as many of what the method gives as it declares", async () => {
    const ITEM = { k: "ref", name: "Item" };
    const over = (how: string, list: string, item: string, k: unknown, body: unknown) => ({ v: "over", how, list: v(list), item, k, body });
    const cases: readonly (readonly [...Case, value: unknown])[] = [
      ["Nat[]", "return xs.filter(isBig);", over("filter", "xs", "n", NAT, call("isBig", "n"))],
      ["Nat[]", "return xs.map(size);", { ...over("map", "xs", "n", NAT, call("size", "n")), to: NAT }],
      ["boolean", "return xs.some(always);", over("some", "xs", "item", NAT, call("always"))],
      ["Item[]", "return items.filter(sold);", over("filter", "items", "item", ITEM, call("sold", "item"))],
      ["Nat", "return xs.reduce(plus, b);", { ...over("fold", "xs", "b2", NAT, call("plus", "a2", "b2")), acc: "a2", init: v("b"), to: NAT }],
    ];
    const { fns, problems } = await readAll("local-named", cases.map(([ret, code]) => [ret, code]));
    expect(problems).toEqual([]);
    for (const [i, [, code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, [{ s: "return", value }]]);
  }, T);

  test("is refused where it would take the index, or can't be the callback", async () => {
    const cases: readonly (readonly [...Case, problem: string, fix: string])[] = [
      ["Nat[]", "return xs.map(parse);", "map passes the index as a second argument, and `parse` would take it", "write (x) => parse(x)"],
      ["Nat", "return xs.reduce(sum, 0);", "reduce passes the index as a third argument, and `sum` would take it", "write (acc, x) => sum(acc, x)"],
      ["Nat[]", "return xs.toSorted(byN);", "a function passed by name (`byN`) isn't translated yet", "hold the comparator in a local, or write it in place: `(a, b) => a.n - b.n`"],
      ["Nat[]", "return xs.filter(size);", "`size` is used as a condition, and it is a Nat, not a boolean", "write the comparison, e.g. `amount !== 0`"],
      ["Nat[]", "return xs.map(same);", "a generic function passed by name (`same`) isn't translated yet", "write (x) => same(x)"],
      ["boolean", "return xs.some(Boolean);", "a function passed by name (`Boolean`) isn't translated yet", "write the callback as (x) => <expression>"],
    ];
    const { problems } = await readAll("local-named-refused", cases.map(([ret, code]) => [ret, code]));
    expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, , problem, fix]) => [problem, fix]));
  }, T);
});

test("a build proves laws about functions that use both, and about a value named inside an expression, and they agree with the original", () => {
  const dir = workCopy("local-build", "access");
  const src = (name: string) => join(dir, "src", name);
  for (const name of ["access.ts", "access.laws.ts", "orders.ts", "orders.laws.ts"]) rmSync(src(name));
  writeFileSync(join(dir, "bend-ts.json"), '{ "prove": ["src/local.ts"] }\n');
  writeFileSync(
    src("local.ts"),
    `import type { Nat } from "@bend-bridge/ts";

const isBig = (n: Nat): boolean => n > 10;

export function capped(a: Nat, b: Nat, limit: Nat): Nat {
  ${CAP}
  return cap(a) + cap(b);
}

export function above(xs: Nat[], limit: Nat): Nat[] {
  ${OVER}
  return xs.filter(over);
}

export function big(xs: Nat[]): Nat[] {
  return xs.filter(isBig);
}

export function all_but_last(xs: Nat[]): Nat[] {
  return big(xs).slice(0, -1);
}

export function squared(a: Nat, b: Nat): Nat {
  if (a > 1000 || b > 1000) return 0;
  return (a + b) ** 2;
}

export function doubled(xs: Nat[]): Nat {
  const twice = (k: Nat): Nat => (k > 1000 ? 0 : k + k);
  return twice(big(xs).length);
}
`,
  );
  writeFileSync(
    src("local.laws.ts"),
    `import { eq, law, type Nat } from "@bend-bridge/ts";
import { above, all_but_last, big, capped, doubled, squared } from "./local.ts";

export const nothing_is_capped_to_nothing = law((limit: Nat) => eq(capped(0, 0, limit), 0));
export const none_above = law((limit: Nat) => eq(above([], limit), []));
export const only_the_big = law((xs: Nat[]) => eq(big([11, ...xs]), [11, ...big(xs)]));
export const nothing_before_the_last = law(() => eq(all_but_last([11]), []));
export const square_of_a_sum = law(() => eq(squared(2, 3), 25));
export const two_for_each_big = law(() => eq(doubled([11, 5, 12]), 4));
`,
  );
  const b = build(dir);
  expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
  expect(b.code).toBe(0);
  const { functions } = JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as BuildReport;
  expect(functions.map((f) => f.name).sort()).toEqual(["above", "all_but_last", "big", "capped", "doubled", "squared"]);
  // A sum past compiled Bend's whole numbers is compared with the reading only.
  for (const { compared } of functions) expect([compared.reading, compared.agreed + compared.beyondBend]).toEqual([compared.cases, compared.cases]);
}, 600_000);
