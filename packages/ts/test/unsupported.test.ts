// Types that can't cross into Bend: the generator must report every one at
// once, with the exact message and a fix, and the build must write nothing.
import { describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TypeSet } from "@bend-bridge/core";
import { lowered, read, readProject, typesOf } from "./read.ts";
import { BEND, build, edit, WORK, workCopy } from "./helpers.ts";

const FIXTURE = join(import.meta.dir, "fixtures", "unsupported");
const r = await typesOf(join(FIXTURE, "src", "types.ts"), new Set(await BEND.baseNames()));

describe("unsupported types", () => {

  test("every problem, in order, with its exact message", () => {
    expect(r.problems.map((p) => [p.where, p.problem])).toEqual([
      ["Customer", "class Customer instances can't cross yet"],
      ["Everything.price", "plain `number` doesn't say which Bend number it is"],
      ["Everything.meta", "`any` can't cross into Bend"],
      ["Everything.payload", "`unknown` can't cross into Bend"],
      ["Everything.big", "bigint has no Bend type yet"],
      ["Everything.byId", "Map keys must be string (Bend maps are keyed by String), got number"],
      ["Everything.seen", "a Set has no Bend type yet"],
      ["Everything.ro", "ReadonlyMap isn't supported"],
      ["Everything.optTuple", "tuple EverythingOptTuple has optional or rest elements, so its length isn't fixed"],
      ["Everything.restTuple", "tuple EverythingRestTuple has optional or rest elements, so its length isn't fixed"],
      ["Everything.mixedIndex", "an object with both named fields and an index signature can't be one Bend type"],
      ["Everything.numIndex", "index signatures must be keyed by string (got number)"],
      ["Everything.onDone", "functions can't cross into Bend"],
      ["Everything.pending", "a Promise can't cross into Bend (Bend is pure)"],
      ["Everything.customer", "class Customer instances can't cross yet"],
      ["Everything.slug", "template literal types aren't supported yet"],
      ["Everything.id", "symbols can't cross into Bend"],
      ["Shape", "union Shape has no tag field, so its members can't be told apart reliably"],
      ["Mixed", "union Mixed mixes objects and primitives (or several primitive types)"],
    ]);
  });

  test("every problem comes with a fix", () => {
    for (const p of r.problems) expect(p.fix.length).toBeGreaterThan(10);
    expect(r.problems.find((p) => p.where === "Everything.price")!.fix).toContain("import { Nat, Int, U32, F32 } from \"@bend-bridge/ts\"");
  });

  test("the supported fields next to them are fine", () => {
    const where = new Set(r.problems.map((p) => p.where));
    for (const ok of ["ok", "tags", "scores", "pair", "boxed"]) expect([...where].some((w) => w.startsWith(`Everything.${ok}`))).toBe(false);
  });

  test("the build lists them all, exits 1 and writes nothing", () => {
    rmSync(join(FIXTURE, "bend"), { recursive: true, force: true });
    const b = build(FIXTURE);
    expect(b.code).toBe(1);
    expect(b.out).toContain("19 type(s) can't cross into Bend");
    expect(b.out).toContain("(nothing was written)");
    expect(existsSync(join(FIXTURE, "bend"))).toBe(false);
    expect(existsSync(join(FIXTURE, "src", "bend"))).toBe(false);
  });
});

/** The type set of a project that is only this types file. */
const typesIn = (name: string, text: string): Promise<TypeSet> => {
  const dir = join(WORK, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] }, include: ["src"] }));
  writeFileSync(join(dir, "src", "types.ts"), text);
  return typesOf(join(dir, "src", "types.ts"), new Set());
};

test("a type TS itself can't resolve is reported, not guessed", async () => {
  const { problems } = await typesIn("unresolved", 'import type { Nat } from "./missing.ts";\nexport interface A { n: Nat }\n');
  expect(problems.map((p) => [p.where, p.problem])).toEqual([
    ["A.n", "this type could not be resolved (TypeScript reports an error here, e.g. a broken import)"],
  ]);
});

test("a generic type is no problem on its own, and is read where a type uses it", async () => {
  const BOX = "export type Box<T> = { value: T };\n";
  const alone = await typesIn("generic-alone", BOX);
  expect([alone.problems, alone.decls]).toEqual([[], []]);
  const used = await typesIn("generic-used", `${BOX}export interface Shelf { boxed: Box<string> }\n`);
  expect(used.problems).toEqual([]);
  const fields = (name: string): unknown => {
    const d = used.decls.find((x) => x.name === name);
    return d?.kind === "record" ? d.fields.map((f) => [f.ts, f.type]) : undefined;
  };
  expect(used.decls.map((d) => d.name).sort()).toEqual(["BoxString", "Shelf"]);
  expect([fields("Shelf"), fields("BoxString")]).toEqual([[["boxed", { k: "ref", name: "BoxString" }]], [["value", { k: "string" }]]]);
});

test("an item by position, and a value by key, is refused where TypeScript hides that it can be absent", async () => {
  const dir = workCopy("unchecked-index");
  edit(join(dir, "tsconfig.json"), '"noEmit": true,', '"noEmit": true, "noUncheckedIndexedAccess": false,');
  const functions = [
    "by_index(ns: Nat[]): Nat { return ns[0]; }",
    "by_test(ns: Nat[]): Nat { return ns[0] === undefined ? 0 : ns[0]; }",
    "by_pattern(ns: Nat[]): Nat { const [first] = ns; return first; }",
    // The rest is always there, and \`at\` always says it may give undefined.
    "the_rest(ns: Nat[]): Nat[] { const [...rest] = ns; return rest; }",
    "by_method(ns: Nat[]): Nat | undefined { return ns.at(0); }",
    "by_key(stock: Record<string, Nat>, sku: string): Nat { if (!Object.hasOwn(stock, sku)) return 0; return stock[sku]; }",
    // `get` always says it may give undefined.
    "by_get(limits: Map<string, Nat>, sku: string): Nat | undefined { return limits.get(sku); }",
  ];
  writeFileSync(join(dir, "src", "indexed.ts"), `import type { Nat } from "@bend-bridge/ts";\n${functions.map((f) => `/** @bend-ts */\nexport function ${f}\n`).join("")}`);
  const { fns, problems } = await readProject(dir);
  const hidden = (read: string, line: number) => ({ where: `src/indexed.ts:${line}`, problem: `\`${read}\` can be undefined, and TypeScript doesn't say so here`, fix: "turn on noUncheckedIndexedAccess in your tsconfig, or loop over the array with for...of" });
  expect(problems).toEqual([hidden("ns[0]", 3), hidden("ns[0]", 5), hidden("first", 7), { ...hidden("stock[sku]", 13), fix: "turn on noUncheckedIndexedAccess in your tsconfig" }]);
  expect(fns.map((f) => f.name)).toEqual(["the_rest", "by_method", "by_get", "step"]);
}, 600_000);

test("a constant table or list that isn't literals all the way, or lacks an entry, is refused", async () => {
  const PARAMETER = "pass it in as a parameter";
  const notLiteral = (name: string) => `\`${name}\` is a top-level constant, and its value isn't a number, string or boolean literal`;
  const canChange = (name: string) => [`\`${name}\` is a top-level constant whose value your app can change while it runs`, "make it readonly throughout: write `as const` after the value, or give it a type such as `Readonly<...>` or `readonly T[]`"] as const;
  const canChangeTyped = (name: string) => [canChange(name)[0], "make its type readonly throughout, with `Readonly<...>`, `readonly T[]` or readonly fields, and the types inside it too"] as const;
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["return SEATS[plan];", 'SEATS has no entry for "team"', "add the entry"],
    ["return FEW[plan];", 'FEW has no entry for "pro", "team"', "add the entries"],
    ["return MIXED[plan] === 1 ? 1 : 2;", "`\"six\"` is a string where a Nat is expected", "give it a Nat"],
    ["return FULL[name];", "`name` is a string, and FULL is read by one of its own keys", "give the key a union of string literals as its type"],
    ["return FULL[sought];", "`sought` may be undefined here", "test it in its own if first, e.g. `if (sought === undefined) return ...`, and use it after that"],
    ["return CALLED.pro;", notLiteral("CALLED"), PARAMETER],
    ["return CALLED[plan];", notLiteral("CALLED"), PARAMETER],
    ["return READS.pro;", notLiteral("READS"), PARAMETER],
    ["return LOOSE.free;", ...canChange("LOOSE")],
    ["return DEEP.free;", ...canChangeTyped("DEEP")],
    ["return FORCED.free;", ...canChangeTyped("FORCED")],
    ["return SPREAD.free;", notLiteral("SPREAD"), PARAMETER],
    ["return LIST.length;", notLiteral("LIST"), PARAMETER],
    ["return LOOSE_LIST.length;", ...canChange("LOOSE_LIST")],
    ["return ITSELF.length;", notLiteral("ITSELF"), PARAMETER],
    ["return PAID.includes(size) ? 1 : 2;", "`includes` compares a Plan with a Size", "compare two values of the same type"],
  ];
  const constants = `
let changing = 5;
const SEATS = { free: 1, pro: 5 } as const;
const FEW = { free: 1 } as const;
const MIXED = { free: 1, pro: "five", team: "six" } as const;
const FULL = { free: 1, pro: 5, team: 25 } as const;
const CALLED: Record<Plan, Nat> = { free: 1, pro: Math.max(1, 2), team: 25 };
const READS = { free: 1, pro: changing } as const;
const LOOSE = { free: 1 };
const DEEP: { readonly free: Nat; readonly rest: { pro: Nat } } = { free: 1, rest: { pro: 2 } };
// The type written here says that \`free\` can be set.
const FORCED: { free: Nat } = { free: 1 } as const;
const SPREAD = { ...FULL } as const;
const LIST: readonly Nat[] = [1, changing];
const LOOSE_LIST = [1, 2];
const ITSELF: readonly unknown[] = [ITSELF];
const PAID: readonly Plan[] = ["pro", "team"];
`;
  const { problems, fns } = await read(
    { file: "tables", imports: `import type { Nat } from "@bend-bridge/ts";\nimport type { Plan, Size } from "./types.ts";\n${constants}`, types: '\nexport type Plan = "free" | "pro" | "team";\nexport type Size = "large" | "small";\n' },
    "unsupported-tables",
    cases.map(([code], i) => `export function f${i}(plan: Plan, size: Size, name: string, sought?: Plan): Nat { ${code} }\n`).join(""),
  );
  expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  expect(fns.map((f) => f.name)).toEqual(["step"]);
}, 600_000);

test("a constant that follows any part of the advice for one the app can change is read", async () => {
  const followed: readonly (readonly [advice: string, constant: string, ret: string, code: string])[] = [
    ["`as const` on an object", "const SEATS = { free: 1, pro: 5 } as const;", "Nat", "SEATS[plan]"],
    ["`as const` on a list", "const STEPS = [1, 3] as const;", "readonly Nat[]", "STEPS"],
    ["`as const` on an object that a type checks", "const LIMITS = { free: 1, pro: 5 } as const satisfies Record<Plan, Nat>;", "Nat", "LIMITS[plan]"],
    ["`Readonly<...>` of a named type", 'const DEFAULTS: Readonly<Terms> = { days: 3, note: "none" };', "Terms", "DEFAULTS"],
    ["`Readonly<...>` of a table", "const PRICES: Readonly<Record<Plan, Nat>> = { free: 0, pro: 9 };", "Nat", "PRICES[plan]"],
    ["`Readonly<...>` of a list", 'const PAID: Readonly<Plan[]> = ["pro"];', "readonly Plan[]", "PAID"],
    ["`Readonly<...>` under a name", 'const NAMED: Frozen = { days: 3, note: "none" };', "Terms", "NAMED"],
    ["`readonly T[]`", "const SIZES: readonly Nat[] = [1, 2];", "Nat", "SIZES.length"],
    ["`readonly T[]` of `Readonly<...>`", 'const OFFERS: readonly Readonly<Terms>[] = [{ days: 3, note: "none" }];', "boolean", "OFFERS.some((offer) => offer.days > 1)"],
    ["readonly fields in the app's own type", "const OWN: Fixed = { days: 3, tiers: [1, 2] };", "Fixed", "OWN"],
  ];
  const types = '\nexport type Plan = "free" | "pro";\nexport interface Terms { days: Nat; note: string }\nexport type Frozen = Readonly<Terms>;\nexport interface Fixed { readonly days: Nat; readonly tiers: readonly Nat[] }\n';
  const { problems, fns } = await read(
    { file: "followed", imports: `import type { Nat } from "@bend-bridge/ts";\nimport type { Fixed, Frozen, Plan, Terms } from "./types.ts";\n${followed.map(([, constant]) => `${constant}\n`).join("")}`, types },
    "constants-followed",
    followed.map(([, , ret, code], i) => `export function f${i}(plan: Plan): ${ret} { return ${code}; }\n`).join(""),
  );
  expect(problems).toEqual([]);
  expect(followed.filter((_, i) => !fns.some((f) => f.name === `f${i}`))).toEqual([]);
}, 600_000);

test("a Set that leaves the function, holds what it can't compare, or is used in a way Bend can't keep is refused", async () => {
  const LEAVES = "a Set crosses out of the function here";
  const ITEMS = "read its items as an array: `[...seen]`";
  const HOLD = "hold it in a const of the function first, e.g. `const seen = new Set(xs)`";
  const ID = "hold a string or a number that tells them apart, such as an id";
  const OVER_ITSELF = "go over the Set itself: `for (const x of seen)`, or `[...seen]`";
  const ON_ITS_OWN = "put each `add` on a line of its own, and use the Set after it";
  const unheld = (text: string) => `\`${text}\` is a Set that no local of this function holds`;
  const later = (what: string) => `${what} isn't translated yet`;
  const NEW = "const seen = new Set<string>();";
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    [`${NEW} const next = new Set(seen); return next.size;`, LEAVES, ITEMS],
    [`${NEW} const box: Box = { seen }; return 0;`, LEAVES, ITEMS],
    [`${NEW} const other = seen; return other.size;`, "`other` is a second name for the Set that `seen` holds", "use the first name, or start a new Set from its items: `new Set([...seen])`"],
    ["return new Set(names).size;", unheld("new Set(names)"), HOLD],
    ["return new Set(names).has(name) ? 1 : 0;", unheld("new Set(names)"), HOLD],
    ["return ALLOWED.has(name) ? 1 : 0;", unheld("ALLOWED"), HOLD],
    ["let seen = new Set<string>(); seen = new Set(names); return seen.size;", unheld("new Set(names)"), HOLD],
    ["const seen = new Set<Point>(); return seen.size;", "a Set of records compares by identity", ID],
    ["const seen = new Set<Nat[]>(); return seen.size;", "a Set of arrays compares by identity", ID],
    ["const seen = new Set<Date>(); return seen.size;", "a Set of dates compares by identity", ID],
    ["const seen = new Set<F32>(); return seen.size;", later("a Set of F32 values"), "hold strings, booleans, or Nat, U32 or Int values"],
    ["const seen: Set<string> | undefined = new Set<string>(); return 0;", "`seen` is given a new Set, and its type isn't one", "leave its type out, or write `Set<...>`"],
    ["const seen = new Set<Nat>(small); return seen.size;", "`small` is a U32[], and this Set starts from a Nat[]", "pass it a Nat[]"],
    [`const seen = new Set<Nat>(); for (const x of small) seen.add(x); return seen.size;`, "`add` compares a Nat with a U32", "compare two values of the same type"],
    [`${NEW} for (const x of seen) seen.add(name + x); return seen.size;`, "`add` changes `seen` here, and the loop around it goes over `seen`", "loop over a copy: [...seen]"],
    [`${NEW} for (let i = 0; i < seen.size; i++) seen.add(name); return seen.size;`, "the loop's bound reads `seen`, and the loop assigns to it", "copy the bound into a const before the loop"],
    [`${NEW} const next = seen.add(name).size; return next;`, later("`add` used as a value"), ON_ITS_OWN],
    [`${NEW} seen.add(name).add(name); return seen.size;`, later("`add` used as a value"), ON_ITS_OWN],
    [`${NEW} seen.delete(name); return seen.size;`, later("`delete`, which takes an item out of a Set,"), "build an array without the item: `[...seen].filter((x) => x !== item)`"],
    [`${NEW} return seen.delete(name) ? 1 : 0;`, later("`delete`, which takes an item out of a Set,"), "build an array without the item: `[...seen].filter((x) => x !== item)`"],
    [`${NEW} seen.clear(); return seen.size;`, later("`clear`, which empties a Set,"), "start a new one: `const next = new Set<string>()`"],
    [`${NEW} seen.forEach((x) => { return; }); return 0;`, later("`forEach` on a Set"), "write `for (const x of seen)`"],
    [`${NEW} for (const x of seen.values()) return 1; return 0;`, later("`values` on a Set"), OVER_ITSELF],
    [`${NEW} for (const x of seen.keys()) return 1; return 0;`, later("`keys` on a Set"), OVER_ITSELF],
    [`${NEW} for (const [x] of seen.entries()) return 1; return 0;`, later("`entries` on a Set"), OVER_ITSELF],
    [`${NEW} return Array.from(seen, (x) => x).length;`, later("`Array.from` with a callback"), "write `[...seen].map((x) => ...)`"],
  ];
  const { problems, fns } = await read(
    {
      file: "sets",
      imports: 'import type { F32, Nat, U32 } from "@bend-bridge/ts";\nimport type { Box, Point } from "./types.ts";\nconst ALLOWED = new Set(["a", "b"]);\n',
      types: "\nexport interface Point { x: Nat }\nexport interface Box { seen: Set<string> }\n",
    },
    "unsupported-sets",
    `export function size_of(seen: Set<string>): Nat { return seen.size; }
export function made(names: string[]): Set<string> { return new Set(names); }
${cases.map(([code], i) => `export function f${i}(names: string[], name: string, small: U32[]): Nat { ${code} }\n`).join("")}`,
  );
  expect(problems.map((p) => [p.problem, p.fix])).toEqual([
    [LEAVES, "take an array, and start a local Set from it: `const seen = new Set(xs)`"],
    [LEAVES, "return an array of its items: `[...seen]`"],
    ...cases.map(([, problem, fix]) => [problem, fix]),
  ]);
  expect(fns.map((f) => f.name)).toEqual(["step"]);
}, 600_000);

describe("TypeScript's own errors in the files bend-ts reads", () => {
  const FIX = "fix: fix the TypeScript error and rebuild";
  /** The build of a copy of the access example once `change` has edited it, which has to stop in its first step and write nothing. */
  const stopped = (name: string, change: (src: string) => void): string => {
    const dir = workCopy(name, "access");
    change(join(dir, "src"));
    const b = build(dir);
    expect(b.code).toBe(1);
    expect(b.out).toContain("error(s) in the files bend-ts reads; fix them and rebuild (nothing was written)");
    expect(b.out).not.toContain("[2]");
    expect(existsSync(join(dir, "bend-ts"))).toBe(false);
    return b.out;
  };

  test("a syntax error stops the build before anything is read", () => {
    const out = stopped("ts-syntax", (src) => appendFileSync(join(src, "access.ts"), "}\n"));
    expect(out).toMatch(/- src\/access\.ts:\d+\n {6}Declaration or statement expected\.\n {6}/);
    expect(out).toContain(FIX);
  }, 600_000);

  test("so does a type error, in a tagged function's file, a laws file and a helper's file", () => {
    const NOT_NUMBER = "Type 'string' is not assignable to type 'number'.";
    const tagged = stopped("ts-type", (src) => writeFileSync(join(src, "wrong.ts"), 'import type { Nat } from "@bend-bridge/ts";\n/** @bend-ts */\nexport function wrong(s: string): Nat {\n  return s;\n}\n'));
    expect(tagged).toContain(`- src/wrong.ts:4\n      Type 'string' is not assignable to type 'Nat'. ${NOT_NUMBER}`);
    const laws = stopped("ts-type-laws", (src) => writeFileSync(join(src, "more.laws.ts"), 'export const n: number = "text";\n'));
    expect(laws).toContain(`- src/more.laws.ts:1\n      ${NOT_NUMBER}`);
    const helper = stopped("ts-type-helper", (src) => {
      writeFileSync(join(src, "helper.ts"), 'export function twice(on: boolean): boolean {\n  const n: number = "text";\n  return on;\n}\n');
      writeFileSync(join(src, "caller.ts"), 'import { twice } from "./helper.ts";\n/** @bend-ts */\nexport function caller(on: boolean): boolean {\n  return twice(on);\n}\n');
    });
    expect(helper).toContain(`- src/helper.ts:2\n      ${NOT_NUMBER}`);
  }, 600_000);

  test("an error in a file bend-ts doesn't read doesn't stop it", () => {
    const dir = join(WORK, "ts-elsewhere");
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] }, include: ["src"] }));
    writeFileSync(join(dir, "bend-ts.json"), '{ "types": "src/types.ts" }\n');
    writeFileSync(join(dir, "src", "types.ts"), "export interface User { name: string }\n");
    writeFileSync(join(dir, "src", "elsewhere.ts"), '// Not a tag: @bend-ts\nexport const n: number = "text";\n');
    const b = build(dir);
    expect([b.code, existsSync(join(dir, "bend-ts", "types.bend"))]).toEqual([0, true]);
  }, 600_000);
});

test("half of a surrogate pair is refused in every place a string is written", async () => {
  const H = '"\\uD83D"';
  const bodies: readonly (readonly [result: string, code: string])[] = [
    ["boolean", `text.includes(${H})`],
    ["boolean", `text.startsWith(${H})`],
    ["boolean", `text.endsWith(${H})`],
    ["boolean", `text.indexOf(${H}) !== -1`],
    ["string[]", `text.split(${H})`],
    ["boolean", `text === ${H}`],
    ["boolean", `text < ${H}`],
    ["string", `text.replaceAll(${H}, "a")`],
    ["string", `text.replaceAll("a", ${H})`],
    ["string", `text.padStart(3, ${H})`],
    ["string", `text + ${H}`],
    ["string", "`${text}\\uD83D`"],
    ["string", H],
    ["string", `texts.join(${H})`],
    ["boolean", `texts.includes(${H})`],
    ["Record<string, boolean>", `({ [${H}]: true })`],
    ["string", "text + HALF"],
  ];
  const source = bodies.map(([result, code], i) => `export function f${i}(text: string, texts: string[]): ${result} { return ${code}; }\n`).join("");
  const { fns, problems } = await read({ file: "halves", imports: 'const HALF = "\\uD83D";\n' }, "unsupported-halves", source);
  expect(problems).toEqual([]);
  const refused = (await lowered("unsupported-halves", fns.filter((fn) => fn.name !== "step"))).problems;
  // Line 1 is the constant, and each function has a line for its tag.
  expect(refused.map((p) => [p.where, p.problem, p.fix])).toEqual(
    bodies.map((_, i) => [`src/halves.ts:${2 * i + 3}`, "this string literal has \\ud83d, half of a surrogate pair, and a Bend string holds whole characters", 'write the whole character, e.g. "\\u{1F600}"']),
  );
}, 600_000);
