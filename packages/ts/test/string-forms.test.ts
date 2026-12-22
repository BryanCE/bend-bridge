// How `replace`, `replaceAll` and `concat` on a string, its order, its characters and a test of `indexOf` read into the host IR, which forms of them are refused, and a build of each.
import { expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BuildReport } from "../src/generator/report.ts";
import { build, workCopy } from "./helpers.ts";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 600_000 };

const FORMS: Fixture = { file: "forms", imports: 'import type { Nat } from "@bend-bridge/ts";\nimport type { Side } from "./types.ts";\nconst DASH = "-";\n', types: '\nexport type Side = "left" | "right";\n' };
const functions = (ret: string, codes: readonly string[]): string =>
  codes.map((code, i) => `export function f${i}(s: string, t: string, u: string, n: Nat, side: Side): ${ret} { return ${code}; }\n`).join("");

const STRING = { k: "string" };
const v = (name: string) => ({ v: "var", name });
const text = (value: string) => ({ v: "lit", k: STRING, value });
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const not = (of: unknown) => op("bool.not", of);

/** Each `code`, returned from a function whose result is `ret`, is read as the value beside it. */
const readsAs = async (name: string, ret: string, cases: readonly (readonly [code: string, value: unknown])[]): Promise<void> => {
  const { fns, problems } = await read(FORMS, name, functions(ret, cases.map(([code]) => code)));
  expect(problems).toEqual([]);
  for (const [i, [code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, [{ s: "return", value }]]);
};

/** Each `code` is refused with the problem and the fix beside it. */
const refuses = async (name: string, ret: string, cases: readonly (readonly [code: string, problem: string, fix: string])[]): Promise<void> => {
  const { problems } = await read(FORMS, name, functions(ret, cases.map(([code]) => code)));
  expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
};

test("replaceAll and replace by string literals, and concat as the + it is", () =>
  readsAs("forms-replace", "string", [
    ['s.replaceAll("-", "_")', op("string.replace_all", v("s"), text("-"), text("_"))],
    ['s.replace("-", "_")', op("string.replace_first", v("s"), text("-"), text("_"))],
    ['s.replaceAll(DASH, "")', op("string.replace_all", v("s"), text("-"), text(""))],
    ['s.trim().replaceAll("😀", `x`)', op("string.replace_all", op("string.trim", v("s")), text("😀"), text("x"))],
    ["s.concat(t)", op("string.concat", v("s"), v("t"))],
    ['s.concat(t, "!")', op("string.concat", op("string.concat", v("s"), v("t")), text("!"))],
    ["s.concat()", v("s")],
  ]), T);

test("one string before another, by the one operation that says so", () =>
  readsAs("forms-order", "boolean", [
    ["s < t", op("string.lt", v("s"), v("t"))],
    ["s > t", op("string.lt", v("t"), v("s"))],
    ["s <= t", not(op("string.lt", v("t"), v("s")))],
    ["s >= t", not(op("string.lt", v("s"), v("t")))],
    ['s < "m"', op("string.lt", v("s"), text("m"))],
    ['"m" < s', op("string.lt", text("m"), v("s"))],
  ]), T);

test("a string's characters, by a spread or Array.from", () => {
  const chars = op("string.chars", v("s"));
  return readsAs("forms-chars", "string[]", [
    ["[...s]", { v: "join", k: STRING, parts: [chars] }],
    ["Array.from(s)", chars],
    ["[t, ...s]", { v: "join", k: STRING, parts: [{ v: "list", k: STRING, items: [v("t")] }, chars] }],
    ["[...s].toReversed()", { v: "reverse", list: chars }],
  ]);
}, T);

test("a position that is only asked whether it is there is `includes`, or its opposite", async () => {
  const has = op("string.includes", v("s"), text("@"));
  const there = ["!== -1", ">= 0", "> -1"];
  const missing = ["=== -1", "< 0", "<= -1"];
  const mirrored = { "-1 !==": has, "0 <=": has, "-1 <": has, "-1 ===": not(has), "0 >": not(has), "-1 >=": not(has) };
  await readsAs("forms-places", "boolean", ["indexOf", "lastIndexOf"].flatMap((method) => [
    ...there.map((asked) => [`s.${method}("@") ${asked}`, has] as const),
    ...missing.map((asked) => [`s.${method}("@") ${asked}`, not(has)] as const),
    ...Object.entries(mirrored).map(([asked, value]) => [`${asked} s.${method}("@")`, value] as const),
  ]));
}, T);

test("what JavaScript finds by UTF-16 position, or reads in a replacement, is refused", async () => {
  const OUTSIDE = "compute it outside the proven function and pass the result in";
  const READS = (method: string) => `JavaScript reads \`$&\` and its like in what \`${method}\` puts in`;
  const NO_DOLLAR = `write a string literal with no \`$\` in it: ${READS("replace")}`;
  const write = (method: string) => `s.${method}("-", "_")`;
  const literal = (method: string) => [`\`${method}\` of what isn't a string literal isn't translated yet`, `write the text to replace out, e.g. \`${write(method)}\`: JavaScript finds an empty one inside a character too`] as const;
  const empty = (method: string) => [`\`${method}\` finds an empty text by UTF-16 position, and Bend has characters`, `write the text to replace, e.g. \`${write(method)}\``] as const;
  await refuses("forms-replace-refused", "string", [
    ["s.replaceAll(t, u)", ...literal("replaceAll")],
    ['s.replace(/-/, "_")', ...literal("replace")],
    ['s.replaceAll("", "_")', ...empty("replaceAll")],
    ['s.replace("", "_")', ...empty("replace")],
    ['s.replaceAll("-", t)', "`replaceAll` by what isn't a string literal isn't translated yet", `write \`s.split("-").join(t)\`: ${READS("replaceAll")}`],
    ['s.replaceAll("-", "$&")', "`replaceAll` by a text with a `$` in it isn't translated yet", `write \`s.split("-").join("$&")\`: ${READS("replaceAll")}`],
    ['s.replace("-", t)', "`replace` by what isn't a string literal isn't translated yet", NO_DOLLAR],
    ['s.replace("-", "$1")', "`replace` by a text with a `$` in it isn't translated yet", NO_DOLLAR],
    ['side.replace("l", "r")', "`side` is a Side, and `replace` takes only strings", "take a string in its place"],
  ]);
  const position = (code: string) => [`\`${code}\` gives a position in UTF-16 units, and Bend has characters`, `ask only whether it is there, with \`s.includes(...)\`, or ${OUTSIDE}`] as const;
  await refuses("forms-places-refused", "boolean", [
    ['s.indexOf("@") === 0', ...position('s.indexOf("@")')],
    ['s.lastIndexOf("@") > 0', ...position('s.lastIndexOf("@")')],
    ['s.indexOf("@", 1) !== -1', ...position('s.indexOf("@", 1)')],
    ["side < side", "< on Side isn't translated yet (only Nat, U32, Int and string are, and boolean with === and !==)", "compare Nat, U32, Int or string values, or branch on a tag"],
    ["s < n", "< compares a string with a Nat", "compare two values of the same type"],
  ]);
  await refuses("forms-chars-refused", "string[]", [
    ['s.split("")', '`split("")` splits a string into UTF-16 units in JavaScript, and Bend counts characters', "write `[...s]`, which gives whole characters"],
    ["Array.from(s, (c) => c + c)", "`Array.from` with a callback isn't translated yet", "write `[...s].map((x) => ...)`"],
  ]);
  // TypeScript refuses a difference of two strings, unless a comment tells it not to look.
  const sorted = await read(FORMS, "forms-sort-refused", "export function f(names: string[]): string[] { return names.toSorted((x, y) => x - y); }\n");
  expect(sorted.problems.map((p) => p.problem)).toEqual(["- on string isn't translated yet (only +, -, *, **, %, Math.floor(a / b) and Math.trunc(a / b) on Nat and Int are, Math.ceil(a / b) on Nat, and + on string)"]);
}, T);

test("each form builds, proves its law and agrees with the original on every case", () => {
  const dir = workCopy("forms-build", "access");
  const src = (name: string) => join(dir, "src", name);
  for (const name of ["access.ts", "access.laws.ts", "orders.ts", "orders.laws.ts"]) rmSync(src(name));
  writeFileSync(join(dir, "bend-ts.json"), '{ "prove": ["src/forms.ts"] }\n');
  const forms = {
    snake: ["(s: string): string", 's.replaceAll("-", "_")'],
    first: ["(s: string): string", 's.replace("-", "_")'],
    joined: ["(a: string, b: string): string", 'a.concat("/", b)'],
    before: ["(a: string, b: string): boolean", "a < b"],
    no_later: ["(a: string, b: string): boolean", "a <= b"],
    after: ["(a: string, b: string): boolean", "a > b"],
    no_sooner: ["(a: string, b: string): boolean", "a >= b"],
    letters: ["(s: string): string[]", "[...s]"],
    letters_from: ["(s: string): string[]", "Array.from(s)"],
    has_at: ["(s: string): boolean", 's.indexOf("@") !== -1'],
    no_at: ["(s: string): boolean", 's.lastIndexOf("@") < 0'],
  } as const;
  const names = Object.keys(forms);
  writeFileSync(src("forms.ts"), Object.entries(forms).map(([name, [signature, code]]) => `export function ${name}${signature} { return ${code}; }\n`).join(""));
  writeFileSync(
    src("forms.laws.ts"),
    `import { eq, law } from "@bend-bridge/ts";
import { ${names.join(", ")} } from "./forms.ts";

export const every_dash = law(() => eq(snake("a-b-c"), "a_b_c"));
export const one_dash = law((s: string) => eq(first("-" + s), "_" + s));
export const joined_is_added = law((a: string, b: string) => eq(joined(a, b), a + "/" + b));
export const empty_is_before = law((s: string) => eq(before("", "a" + s), true));
export const empty_is_no_later = law((s: string) => eq(no_later("", s), true));
export const none_is_after = law((s: string) => eq(after("", s), false));
export const before_or_no_sooner = law((a: string, b: string) => eq(no_sooner(a, b), !before(a, b)));
export const letter_by_letter = law((s: string) => eq(letters("a" + s), ["a", ...letters(s)]));
export const same_letters = law((s: string) => eq(letters_from(s), letters(s)));
export const at_the_start = law((s: string) => eq(has_at("@" + s), true));
export const none_or_some = law((s: string) => eq(no_at(s), !has_at(s)));
`,
  );
  const b = build(dir);
  expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
  expect(b.code).toBe(0);
  const { functions: built } = JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as BuildReport;
  expect(built.map((f) => f.name).toSorted()).toEqual(names.toSorted());
  for (const { name, compared } of built) expect([name, compared.reading, compared.agreed]).toEqual([name, compared.cases, compared.cases]);
}, 600_000);
