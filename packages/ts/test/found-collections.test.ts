// Mistakes found by comparing small functions with their translation: a value known to be present that a lifted def loses, a change whose value
// is used beside a local function that reads what changes, a callback that reads a local with no value yet, and a record read at a key every object inherits.
import { describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { declsByName, runHost } from "@bend-bridge/core";
import { build, importGenerated, WORK, workCopy } from "./helpers.ts";
import { read, typesOf, type Fixture } from "./read.ts";

const T = { timeout: 600_000 };

describe("an optional value known to be present is still bound in a def of its own", () => {
  const cases: readonly (readonly [what: string, name: string, code: string, law: string])[] = [
    ["after a loop inside a loop", "after", "export function after(xs: Nat[]): Nat { let c = 0; for (const a of xs) { const u = xs.find((w) => w > a); if (u !== undefined) { for (const y of xs) c = y; } if (u === 2) c = 5; } return c; }", "eq(after([]), 0)"],
    ["in a callback", "inside", "export function inside(xs: Nat[]): boolean { const u = xs[0]; let c = 0; if (u === undefined) { c = 1; } else { for (const y of xs) c = y; } return xs.some((w) => w === (u ?? c)); }", "eq(inside([]), false)"],
  ];
  for (const [what, name, code, law] of cases) {
    test(what, () => {
      const dir = workCopy(`found-${name}`, "access");
      for (const file of ["access.ts", "access.laws.ts", "orders.ts", "orders.laws.ts"]) rmSync(join(dir, "src", file));
      writeFileSync(join(dir, "bend-ts.json"), '{ "prove": ["src/found.ts"] }\n');
      writeFileSync(join(dir, "src", "found.ts"), `import type { Nat } from "@bend-bridge/ts";\n${code}\n`);
      writeFileSync(join(dir, "src", "found.laws.ts"), `import { eq, law } from "@bend-bridge/ts";\nimport { ${name} } from "./found.ts";\nexport const on_none = law(() => ${law});\n`);
      const b = build(dir);
      expect(b.out).not.toContain("expected : a defined name");
      expect(b.code).toBe(0);
    }, T);
  }
});

const FOUND: Fixture = {
  file: "found",
  imports: 'import type { Nat } from "@bend-bridge/ts";\nimport type { Bag, Spot } from "./types.ts";\n',
  types: "\nexport type Spot = { a: Nat; b: Nat };\nexport type Bag = { items: Nat[] };\n",
};

type Call = readonly [fn: string, ...args: unknown[]];

/** Check that the reading of each function gives what the original gives, on each call. One that is refused gives nothing to check, unless `isRead` says that none may be. */
const agrees = async (name: string, functions: string, calls: readonly Call[], isRead: boolean): Promise<void> => {
  const { fns, problems } = await read(FOUND, name, functions);
  if (isRead) expect(problems).toEqual([]);
  const decls = declsByName(await typesOf(join(WORK, name, "src", "types.ts"), new Set()));
  const originals = await importGenerated<Record<string, (...args: unknown[]) => unknown>>(join(WORK, name, "src", "found.ts"));
  const byId = new Map(fns.map((f) => [f.id, f]));
  for (const [fn, ...args] of calls) {
    const id = `src/found.ts#${fn}`;
    if (!byId.has(id)) continue;
    const run = runHost(byId, decls, id, structuredClone(args));
    if (isRead || run.kind === "value") expect([fn, args, run]).toEqual([fn, args, { kind: "value", value: originals[fn]?.(...structuredClone(args)) }]);
  }
};

const PAIR = "function pair(x: Nat, y: Nat): string { return `${x}:${y}`; }\n";

/** Functions named `f0`, `f1` and so on, each with a copy `a` of the array it is given, a copy `c` of the object, and local functions that read them. */
const besideLocals = (codes: readonly (readonly [ret: string, code: string])[]): string =>
  PAIR + codes.map(([ret, code], i) => `export function f${i}(xs: Nat[], p: Spot, bag: Bag | undefined): ${ret} { const a = [...xs]; const o: Nat[] = []; const c = { ...p }; if (c.a < 1 || c.a > 100) return ${ret === "string" ? '""' : ret === "Nat" ? "0" : "[]"}; const size = (): Nat => a.length; const now = (): Nat => c.a; const sizes = (): Nat => size() + size(); const isPast = (x: Nat): boolean => x > size(); const plusSize = (x: Nat): Nat => Math.min(x + a.length, 1000); ${code} }\n`).join("");

/** Each of `codes` called with arrays of no item, one and more. */
const callsOf = (codes: readonly unknown[]): Call[] =>
  codes.flatMap((_, i) => [[], [5], [1, 2, 3]].flatMap((xs): Call[] => [[`f${i}`, xs, { a: 1, b: 0 }, undefined], [`f${i}`, xs, { a: 7, b: 2 }, { items: [1, 5] }]]));

describe("a change beside a local function that reads what it changes", () => {
  test("runs in its turn, or is refused, where its value is used", () => {
    const codes: readonly (readonly [ret: string, code: string])[] = [
      ["string", "return pair(a.pop() ?? 0, size());"],
      ["string", "return pair(size(), a.pop() ?? 0);"],
      ["string", "return pair(a.shift() ?? 0, size());"],
      ["string", "const both = pair(a.pop() ?? 0, size()); return both;"],
      ["string", 'let both = ""; both = pair(a.shift() ?? 0, size()); return both;'],
      ["string", "const last = a.pop() ?? 0, left = size(); return pair(last, left);"],
      ["Nat[]", "o.push(a.pop() ?? 9, size()); return o;"],
      ["Nat[]", "o.push(1); o.splice(0, 1, a.pop() ?? 9, size()); return o;"],
      ["string", "return pair(o.push(1), o.length);"],
      ["string", "return pair(a.push(1), size());"],
      ["string", "return pair(a.splice(0, 1).length, size());"],
      ["string", "return pair(c.a++, now());"],
      ["string", "return pair(now(), c.a++);"],
      ["string", "return pair(++c.a, now());"],
      ["string", "return pair(now(), ++c.a);"],
      ["string", "return pair(c.a--, now());"],
      ["string", "return pair(now(), --c.a);"],
      ["string", "return pair((c.a += 2), now());"],
      ["string", "return pair(now(), (c.a += 2));"],
      ["string", "return pair(now(), (c.a = 3));"],
      ["string", "let n: Nat = 1; const held = (): Nat => n; return pair(n++, held());"],
      // By another local function, in a callback, and in the function that is given the value.
      ["string", "return pair(a.pop() ?? 0, sizes());"],
      ["string", "return pair(a.pop() ?? 0, xs.filter(isPast).length);"],
      ["string", "return pair(a.pop() ?? 0, xs.filter((x) => x > size()).length);"],
      ["string", "return pair(a.pop() ?? 0, xs.filter((x) => x > a.length).length);"],
      ["string", "return pair(c.a++, xs.filter((x) => x > now()).length);"],
      ["Nat", "return plusSize(a.pop() ?? 0);"],
      ["string", "return pair(a.pop() ?? size(), size());"],
      // The call doesn't run where there is no bag, and nothing is taken out then.
      ["Nat", "const has = bag?.items.includes(a.pop() ?? 0); return has === true ? 100 : a.length;"],
    ];
    return agrees("found-order", besideLocals(codes), callsOf(codes), false);
  }, T);

  test("is still read where each of the two runs in a statement of its own, or only one of them runs", () => {
    const codes: readonly (readonly [ret: string, code: string])[] = [
      ["string", "const last = a.pop() ?? 0; return pair(last, size());"],
      ["string", "const last = a.pop() ?? size(); return pair(last, size());"],
      ["Nat[]", "a.push(size(), sizes()); return a;"],
      ["Nat[]", "a.splice(0, 1, size()); return a;"],
      ["Nat", "a.shift(); return size();"],
      ["Nat", "a.length = 0; return size();"],
      ["string", "c.b = now(); c.a = 7; return pair(c.b, now());"],
      ["string", "c.a += now(); return pair(c.a, now());"],
      ["string", "c.a++; const n = now(); c.a++; return pair(n, now());"],
      // The parameter is another variable of the same name.
      ["string", "return pair(a.pop() ?? 0, xs.filter((a) => a > 1).length);"],
    ];
    return agrees("found-in-turn", besideLocals(codes), callsOf(codes), true);
  }, T);

  test("is refused where its result is used and a local function reads the array after it, and is read where that ran before", async () => {
    const FIRST = "export function NAME(xs: Nat[]): RET { const a = [...xs]; const first = (): Nat => a[0] ?? 0; const plusFirst = (x: Nat): Nat => Math.min(x + first(), 1000);";
    const written = (cases: readonly (readonly [ret: string, code: string])[]) => cases.map(([ret, code], i) => `${FIRST.replace("NAME", `f${i}`).replace("RET", ret)} ${code} }\n`).join("");
    const again = (how: string) => `\`${how}\` changes \`a\` here, and \`a\` is read again after it`;
    const { problems } = await read(FOUND, "found-reordered", written([
      ["Nat", "const up = a.sort((x, y) => x - y); return first();"],
      ["Nat", "const up = a.reverse(); return first();"],
      ["Nat", "const up = a.fill(0); return first();"],
      ["Nat", "const up = a.reverse(); return plusFirst(1);"],
      ["Nat[]", "return a.reverse().map(plusFirst);"],
      // A call computes its arguments before the function it calls, or is passed, runs.
      ["Nat", "return plusFirst(a.reverse().length);"],
      ["Nat", "return xs.reduce((most, x) => Math.max(most, first()), a.reverse().length);"],
    ]));
    expect(problems.map((p) => p.problem)).toEqual([again("sort"), ...["reverse", "fill", "reverse", "reverse", "reverse", "reverse"].map(again)]);
    const calls = [[], [5], [3, 1, 2]].flatMap((xs): Call[] => [["f0", xs], ["f1", xs]]);
    await agrees("found-before", written([
      ["Nat[]", "return [first(), ...a.reverse()];"],
      ["Nat[]", "const before = first(); const up = a.sort((x, y) => x - y); return [before, ...up];"],
    ]), calls, true);
  }, T);

  test("is refused where the function reads a variable set after it by another local function", async () => {
    const { problems } = await read(FOUND, "found-set-after", "export function least(a: Nat): Nat { let m: Nat = 1; const low = (k: Nat): Nat => Math.min(k, m); const lower = (k: Nat): Nat => low(k); m = 5; return lower(a); }\n");
    expect(problems.map((p) => p.problem)).toEqual(["a local function that reads `m`, which is set after `lower` is declared, isn't translated yet"]);
  }, T);
});

test("a callback that reads a local with no value yet is refused, whatever else has the local's name", async () => {
  const { problems } = await read(FOUND, "found-early", `
export function inner(xs: Nat[]): boolean { let x: Nat; { let x: Nat = 0; x = 1; } const found = xs.some((n) => n > x); x = 2; return found; }
export function beside(xs: Nat[]): boolean { let x: Nat, found = xs.some((n) => n > x); x = 2; return found; }
export function another(xs: Nat[]): boolean { let x: Nat; const found = xs.some((x) => x > 1); x = 2; return found && xs.some((n) => n > x); }
`);
  const early = "this callback names `x`, which may have no value yet: TypeScript doesn't check that in a callback";
  expect(problems.map((p) => p.problem)).toEqual([early, early]);
}, T);

test("a record read at a key that every object inherits isn't read as one with no such key", () => agrees("found-inherited", `
export function enough(stock: Record<string, Nat>, sku: string): boolean { return (stock[sku] ?? 0) >= 0; }
export function has(stock: Record<string, Nat>, sku: string): boolean { return sku in stock; }
export function literal(stock: Record<string, Nat>): boolean { return stock["toString"] === undefined; }
`, [["enough", {}, "toString"], ["has", {}, "toString"], ["literal", {}]], false), T);

/** One use of what the tests around it say: a function `NAME`, calls to compare it on, and a law that is true of it beside one that is false. */
type Said = { readonly what: string; readonly name: string; readonly code: string; readonly calls: readonly (readonly unknown[])[]; readonly holds: string; readonly fails: string };

const STOCK = "stock: Record<string, Nat>, sku: string";
const BOXES = [{}, "a"] as const;

const SAID: readonly Said[] = [
  {
    what: "the last item is replaced after a return where the array is empty", name: "set_last",
    code: "(xs: Nat[], x: Nat): Nat[] { if (xs.length === 0) return xs; return xs.with(xs.length - 1, x); }",
    calls: [[[], 9], [[1], 9], [[1, 2, 3], 9]], holds: "eq(set_last([1, 2], 9), [1, 9])", fails: "eq(set_last([1, 2], 9), [9, 2])",
  },
  {
    what: "the second item from the end is replaced where there are two", name: "set_before_last",
    code: "(xs: Nat[], x: Nat): Nat[] { return xs.length >= 2 ? xs.with(xs.length - 2, x) : xs; }",
    calls: [[[], 9], [[1], 9], [[1, 2, 3], 9]], holds: "eq(set_before_last([1, 2], 9), [9, 2])", fails: "eq(set_before_last([1], 9), [9])",
  },
  {
    what: "a key tested by an early return inside a case", name: "in_case",
    code: `(${STOCK}, on: string): Nat { switch (on) { case "count": if (!Object.hasOwn(stock, sku)) return 0; return stock[sku]!; default: return 7; } }`,
    calls: [[...BOXES, "count"], [{ a: 3 }, "a", "count"], [{ a: 3 }, "toString", "count"], [{ a: 3 }, "a", "none"]], holds: 'eq(in_case({ a: 3 }, "a", "count"), 3)', fails: 'eq(in_case({ a: 3 }, "a", "count"), 0)',
  },
  {
    what: "a key that a template writes", name: "by_template",
    code: `(${STOCK}): Nat { return Object.hasOwn(stock, \`shop/\${sku}\`) ? (stock[\`shop/\${sku}\`] ?? 0) : 0; }`,
    calls: [[...BOXES], [{ "shop/a": 3 }, "a"], [{ "shop/a": 3 }, "b"]], holds: 'eq(by_template({ "shop/a": 3 }, "a"), 3)', fails: 'eq(by_template({ "shop/a": 3 }, "a"), 0)',
  },
  {
    what: "a key that a method gives", name: "by_trimmed",
    code: `(${STOCK}): Nat { if (!Object.hasOwn(stock, sku.trim())) return 0; return stock[sku.trim()]!; }`,
    calls: [[...BOXES], [{ a: 3 }, " a "], [{ a: 3 }, " valueOf"]], holds: 'eq(by_trimmed({ a: 3 }, " a "), 3)', fails: 'eq(by_trimmed({ a: 3 }, " a "), 0)',
  },
  {
    what: "a key that a local function gives", name: "by_local",
    code: `(${STOCK}): Nat { const key = (): string => sku + "!"; if (!Object.hasOwn(stock, key())) return 0; return stock[key()]!; }`,
    calls: [[...BOXES], [{ "a!": 3 }, "a"]], holds: 'eq(by_local({ "a!": 3 }, "a"), 3)', fails: 'eq(by_local({ "a!": 3 }, "a"), 0)',
  },
  {
    what: "a first item that the second of two tests says is there", name: "first_on",
    code: "(on: boolean, xs: Nat[]): Nat { if (on && xs.length > 0) return xs[0]!; return 0; }",
    calls: [[true, []], [true, [4, 5]], [false, [4]]], holds: "eq(first_on(true, [4, 5]), 4)", fails: "eq(first_on(true, [4, 5]), 5)",
  },
  {
    what: "two records with the key", name: "least",
    code: "(price: Record<string, Nat>, stock: Record<string, Nat>, sku: string): Nat { return Object.hasOwn(price, sku) && Object.hasOwn(stock, sku) ? Math.min(price[sku]!, stock[sku]!) : 0; }",
    calls: [[{}, {}, "a"], [{ a: 5 }, { a: 3 }, "a"], [{ a: 5 }, {}, "a"], [{}, { a: 5 }, "a"]], holds: 'eq(least({ a: 5 }, { a: 3 }, "a"), 3)', fails: 'eq(least({ a: 5 }, { a: 3 }, "a"), 5)',
  },
  {
    what: "a variable that a later test of an `if` says is there", name: "later_if",
    code: "(on: boolean, x: Nat | undefined): Nat { if (on && x !== undefined) return x; return 7; }",
    calls: [[true, 4], [true, undefined], [false, 4]], holds: "eq(later_if(true, 4), 4)", fails: "eq(later_if(true, undefined), 0)",
  },
  {
    what: "two variables that the tests of a `?:` say are there", name: "both_there",
    code: "(x: Nat | undefined, y: Nat | null): Nat { return x !== undefined && y !== null ? Math.min(x, y) : 7; }",
    calls: [[4, 2], [undefined, 2], [4, null], [undefined, null]], holds: "eq(both_there(4, 2), 2)", fails: "eq(both_there(undefined, 2), 0)",
  },
  {
    what: "a variable that `||` says is there on its other side", name: "other_side",
    code: "(on: boolean, x: Nat | undefined): Nat { return !on || x === undefined ? 7 : x; }",
    calls: [[true, 4], [true, undefined], [false, 4]], holds: "eq(other_side(true, 4), 4)", fails: "eq(other_side(false, 4), 4)",
  },
  {
    what: "an item at a position that a test says is there", name: "item_at",
    code: "(xs: Nat[], i: Nat): Nat { return i < xs.length ? xs[i]! : 7; }",
    calls: [[[], 0], [[4, 5], 1], [[4, 5], 2]], holds: "eq(item_at([4, 5], 1), 5)", fails: "eq(item_at([4, 5], 2), 0)",
  },
];

const saidFunctions = SAID.map(({ name, code }) => `export function ${name}${code}\n`).join("");

/** A project that holds the functions of {@link SAID} and `laws`, each by its name. */
const saidProject = (name: string, laws: readonly (readonly [name: string, law: string])[]): string => {
  const dir = workCopy(name, "access");
  for (const file of ["access.ts", "access.laws.ts", "orders.ts", "orders.laws.ts"]) rmSync(join(dir, "src", file));
  writeFileSync(join(dir, "bend-ts.json"), '{ "prove": ["src/found.ts"] }\n');
  writeFileSync(join(dir, "src", "found.ts"), `import type { Nat } from "@bend-bridge/ts";\n${saidFunctions}`);
  writeFileSync(join(dir, "src", "found.laws.ts"), `import { eq, implies, law, type Nat } from "@bend-bridge/ts";\nimport { ${SAID.map((one) => one.name).join(", ")} } from "./found.ts";\n${laws.map(([law, body]) => `export const ${law} = law(${body});\n`).join("")}`);
  return dir;
};

describe("what the tests around an expression say of it", () => {
  test("is known in every form that holds a test, and reads as the original runs", () => agrees("found-said", saidFunctions, SAID.flatMap(({ name, calls }) => calls.map((args): Call => [name, ...args])), true), T);

  test("proves a true law of each, and what `implies` says is known inside it", () => {
    const b = build(saidProject("found-said-true", [
      ...SAID.map(({ name, holds }) => [`${name}_holds`, `() => ${holds}`] as const),
      ["in_law_key", `(${STOCK}) => implies(Object.hasOwn(stock, sku), () => eq(least(stock, stock, sku), Math.min(stock[sku]!, stock[sku]!)))`],
      ["in_law_item", "(xs: Nat[]) => implies(xs.length > 0, () => eq(first_on(true, xs), xs[0]!))"],
      ["in_law_variable", "(on: boolean, x: Nat | undefined) => implies(on && x !== undefined, () => eq(later_if(on, x!), x!))"],
    ]));
    expect(b.out).toContain("ALL PROOFS CHECK");
    expect(b.code).toBe(0);
  }, T);

  test("proves no false law of any", () => {
    const laws = [
      ...SAID.map(({ name, fails }) => [`${name}_fails`, `() => ${fails}`] as const),
      ["in_law_item", "(xs: Nat[]) => implies(xs.length > 0, () => eq(first_on(false, xs), xs[0]!))"],
      ["in_law_variable", "(x: Nat | undefined) => implies(x !== undefined, () => eq(later_if(false, x!), x!))"],
    ] as const;
    const b = build(saidProject("found-said-false", laws));
    expect(b.code).toBe(1);
    const found = new Set([...b.out.matchAll(/- (\w+) \(src\/found\.laws\.ts:\d+\): /g)].map(([, name]) => name));
    expect(laws.map(([name]) => name).filter((name) => !found.has(name))).toEqual([]);
  }, T);

  test("is not known where the test doesn't say it, or where what it is of may have changed since", async () => {
    const INHERITED = "also finds what every object inherits";
    const NO_POSITION = "throws where the array has no such position";
    const SET_AFTER = "a local function that reads `k`, which is set after `key` is declared";
    const ASSERTED = "a non-null assertion (`!`) isn't translated yet";
    const ABSENT = "may be undefined here";
    const keyed = (set: string): string => `let k = pick; let j = pick; const key = (): string => k ?? sku; if (!Object.hasOwn(stock, key())) return 0; ${set} return stock[key()] ?? 0;`;
    const codes: readonly (readonly [code: string, problem: string])[] = [
      [keyed('k ??= "toString";'), SET_AFTER],
      [keyed('[k, j] = ["toString", j];'), SET_AFTER],
      [keyed('k = "toString";'), SET_AFTER],
      ['let k = sku; if (!Object.hasOwn(stock, k)) return 0; k += "!"; return stock[k] ?? 0;', INHERITED],
      ['let k = sku; let j = sku; if (!Object.hasOwn(stock, k)) return 0; [k, j] = ["toString", k]; return stock[k] ?? 0;', INHERITED],
      ["let k = sku; if (!Object.hasOwn(stock, `${k}!`)) return 0; for (const s of skus) { if (stock[`${k}!`] === 1) return 1; k = s; } return 0;", INHERITED],
      ["return Object.hasOwn(stock, `${sku}!`) ? (stock[`${sku}?`] ?? 0) : 0;", INHERITED],
      ["return Object.hasOwn(stock, sku.trim()) ? (stock[sku] ?? 0) : 0;", INHERITED],
      ["return Object.hasOwn(stock, sku) || on ? (stock[sku] ?? 0) : 0;", INHERITED],
      ["if (xs.length - 1 < xs.length) return xs.with(xs.length - 1, 1).length; return 0;", NO_POSITION],
      ["if (xs.length > 0) return xs.with(xs.length - 2, 1).length; return 0;", NO_POSITION],
      ["return xs.with(xs.length - 1, 1).length;", NO_POSITION],
      ["if (on || xs.length > 0) return xs[0]!; return 0;", ASSERTED],
      ["return i <= xs.length ? xs[i]! : 0;", ASSERTED],
      ["if (on || x !== undefined) return x; return 0;", ABSENT],
      ["let y = x; if (on && y !== undefined) { y = x; return y; } return 0;", ABSENT],
      ["switch (i) { case 1: if (x === undefined) return 0; return x; default: return x; }", ABSENT],
    ];
    const { problems } = await read(FOUND, "found-unsaid", codes.map(([code], i) => `export function f${i}(${STOCK}, skus: string[], pick: string | undefined, xs: Nat[], i: Nat, x: Nat | undefined, on: boolean): Nat { ${code} }\n`).join(""));
    expect(problems.map(({ problem }, i) => problem.includes(codes[i]?.[1] ?? "nothing more") || problem)).toEqual(codes.map(() => true));
  }, T);

  test("is told to test that the array isn't empty, where the last item is replaced", async () => {
    const { problems } = await read(FOUND, "found-last-advice", "export function f(xs: Nat[]): Nat[] { return xs.with(xs.length - 1, 1); }\nexport function g(xs: Nat[]): Nat[] { return xs.with(xs.length - 2, 1); }\n");
    expect(problems.map(({ fix }) => fix)).toEqual(["test it first: `if (xs.length > 0) { ... }`", "test it first: `if (xs.length >= 2) { ... }`"]);
  }, T);
});

test("an item taken out of an array in a loop changes that array for the loop's own bound, and for what a test before it said", async () => {
  const { problems } = await read(FOUND, "found-taken-in-loop", `
export function taken(xs: Nat[]): Nat { const a = [...xs]; let sum: Nat = 0; for (let i = 0; i < a.length; i++) { const last = a.pop() ?? 0; sum = Math.min(sum + last, 1000); } return sum; }
export function emptied(xs: Nat[]): Nat { const a = [...xs]; if (a.length === 0) return 0; let sum: Nat = 0; for (const x of xs) { if (a[0]! > x) return 1; const last = a.pop() ?? 0; sum = Math.min(sum + last, 1000); } return sum; }
`);
  expect(problems.map(({ problem }) => problem)).toEqual(["the loop's bound reads `a`, and the loop assigns to it", "a non-null assertion (`!`) isn't translated yet"]);
}, T);
