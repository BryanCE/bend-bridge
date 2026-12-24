// How arithmetic reads into the host IR, and which of it is refused: JavaScript and Bend agree on it only
// where the result is a whole number from 0 to 2^53 - 1.
import { describe, expect, test } from "bun:test";
import { lawLimits, type Stmt } from "@bend-bridge/core";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 600_000 };

const SUMS: Fixture = { file: "sums", imports: 'import type { Int, Nat, U32 } from "@bend-bridge/ts";\n' };

const NAT = { k: "num", bend: "Nat" };
const v = (name: string) => ({ v: "var", name });
const nat = (value: number) => ({ v: "lit", k: NAT, value });
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const ret = (value: unknown) => ({ s: "return", value });
const iff = (cond: unknown, ...yes: unknown[]) => ({ s: "if", cond, yes, no: [] });

const belowZero = (difference: string) => `${difference} can go below zero, where JavaScript gives a negative number and Bend stops at 0`;
const guard = (condition: string) => `guard it: if (${condition}) { ... }`;
const NAT_TOP = 2n ** 48n - 1n;

const { fns, problems } = await read(
  SUMS,
  "arithmetic-read",
  `
export function add(a: Nat, b: Nat): Nat { return a + b; }
export function times(a: Nat, b: Nat): Nat { if (a <= 1000 && b <= 1000) { return a * b; } return 0; }
export function minus(a: Nat, b: Nat): Nat { if (a >= b) { return a - b; } return 0; }
export function over(a: Nat, b: Nat): Nat { if (b > 0) { return Math.floor(a / b); } return 0; }
export function over_cut(a: Nat, b: Nat): Nat { if (b > 0) { return Math.trunc(a / b); } return 0; }
export function over_up(a: Nat, b: Nat): Nat { if (b > 0) { return Math.ceil((a / b)); } return 0; }
export function rest(a: Nat, b: Nat): Nat { if (b !== 0) { return a % b; } return 0; }
export function literals(a: Nat): Nat { return 1 + a; }
export function compound(a: Nat, b: Nat): Nat { let sum = a; sum += b; return sum; }
export function up_after(a: Nat): Nat { let x = a; x++; return x; }
export function up_before(a: Nat): Nat { let x = a; ++x; return x; }
export function down_after(a: Nat): Nat { let x = a; if (x > 0) { x--; } return x; }
export function down_before(a: Nat): Nat { let x = a; if (x > 0) { --x; } return x; }
`,
);
const body = (name: string): readonly Stmt[] => fns.find((f) => f.name === name)?.body ?? [];

describe("what is read", () => {
  test("nothing is refused", () => {
    expect(problems).toEqual([]);
  });

  test("a + b, and a literal operand on either side", () => {
    expect(plain(body("add"))).toEqual([ret(op("nat.add", v("a"), v("b")))]);
    expect(plain(body("literals"))).toEqual([ret(op("nat.add", nat(1), v("a")))]);
  });

  test("a * b, a - b, a / b made whole by Math.floor, Math.trunc or Math.ceil, and a % b, each under its guard", () => {
    const small = op("bool.and", op("nat.le", v("a"), nat(1000)), op("nat.le", v("b"), nat(1000)));
    const zero = ret(nat(0));
    expect(plain(body("times"))).toEqual([iff(small, ret(op("nat.mul", v("a"), v("b")))), zero]);
    expect(plain(body("minus"))).toEqual([iff(op("nat.ge", v("a"), v("b")), ret(op("nat.sub", v("a"), v("b")))), zero]);
    expect(plain(body("over"))).toEqual([iff(op("nat.gt", v("b"), nat(0)), ret(op("nat.div", v("a"), v("b")))), zero]);
    expect(plain(body("over_cut"))).toEqual(plain(body("over")));
    expect(plain(body("over_up"))).toEqual([iff(op("nat.gt", v("b"), nat(0)), ret(op("nat.div_ceil", v("a"), v("b")))), zero]);
    expect(plain(body("rest"))).toEqual([iff(op("nat.ne", v("b"), nat(0)), ret(op("nat.mod", v("a"), v("b")))), zero]);
  });

  test("a += b sets the local to the sum", () => {
    expect(plain(body("compound"))).toEqual([{ s: "let", name: "sum", k: NAT, value: v("a") }, { s: "set", name: "sum", value: op("nat.add", v("sum"), v("b")) }, ret(v("sum"))]);
  });

  test("x++ and ++x add 1 to the local, and x-- and --x take 1 from it", () => {
    const start = { s: "let", name: "x", k: NAT, value: v("a") };
    const by = (name: string) => ({ s: "set", name: "x", value: op(name, v("x"), nat(1)) });
    const up = [start, by("nat.add"), ret(v("x"))];
    const down = [start, iff(op("nat.gt", v("x"), nat(0)), by("nat.sub")), ret(v("x"))];
    expect(["up_after", "up_before", "down_after", "down_before"].map((name) => plain(body(name)))).toEqual([up, up, down, down]);
  });
});

test("arithmetic that JavaScript and Bend could compute differently is refused, with its guard", async () => {
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["return a - b;", belowZero("a - b"), guard("a >= b")],
    ["return a - (b + c);", belowZero("a - (b + c)"), guard("a >= b + c")],
    ["return a - pick(b >= c, (b));", belowZero("a - pick(b >= c, b)"), guard("a >= pick(b >= c, b)")],
    ["return pick(b >= c, b) - a;", belowZero("pick(b >= c, b) - a"), guard("pick(b >= c, b) >= a")],
    ["let left = a; left -= b; return left;", belowZero("left - b"), guard("left >= b")],
    ["let left = a; left--; return left;", belowZero("left - 1"), guard("left >= 1")],
    ["return Math.floor(a / b);", "b can be zero here", guard("b !== 0")],
    ["return Math.ceil(a / b);", "b can be zero here", guard("b !== 0")],
    ["return a % b;", "b can be zero here", guard("b !== 0")],
  ];
  const refused = await read(SUMS, "arithmetic-ranges", `function pick(when: boolean, x: Nat): Nat { if (when) return x; return 0; }\n${cases.map(([code], i) => `export function f${i}(a: Nat, b: Nat, c: Nat): Nat { ${code} }\n`).join("")}`);
  // The imports, `pick`, then each function under its own tag line.
  expect(refused.problems).toEqual(cases.map(([, problem, fix], i) => ({ where: `src/sums.ts:${4 + 2 * i}`, problem, fix })));
}, T);

test("a result that can pass what JavaScript holds exactly is read, on either side of zero", async () => {
  const { problems } = await read(SUMS, "arithmetic-int", "export function grows(a: Int, b: Int): Int { return a * b; }\nexport function sinks(a: Int, b: Nat): Int { if (a < 0) { return a * TOP; } return 0; }\nexport function times(a: Nat, b: Nat): Nat { return a * b; }\nconst TOP: Int = 1000;\n");
  expect(problems).toEqual([]);
}, T);

test("arithmetic with no translation is refused, naming the type it is on", async () => {
  const ONLY = "isn't translated yet (only +, -, *, **, %, Math.floor(a / b) and Math.trunc(a / b) on Nat and Int are, Math.ceil(a / b) on Nat, and + on string)";
  const INSTEAD = "write it with those, or compute it outside the proven function and pass the result in";
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["return a / b;", "a / b gives a fraction in JavaScript", "write Math.floor(a / b) for whole-number division"],
    ["let x = a; x /= b + 1; return x;", "x / (b + 1) gives a fraction in JavaScript", "write Math.floor(x / (b + 1)) for whole-number division"],
    ["const square = small ** 2; return a;", `** on U32 ${ONLY}`, INSTEAD],
    ["return -a;", `- on Nat ${ONLY}`, INSTEAD],
    ["return small + 1;", `+ on U32 ${ONLY}`, INSTEAD],
    ["return a + small;", `+ on U32 ${ONLY}`, INSTEAD],
    ["const shorter = name - 1; return a;", `- on string ${ONLY}`, INSTEAD],
    ["const half = signed / 2; return a;", "signed / 2 gives a fraction in JavaScript", "write Math.floor(signed / 2) for whole-number division"],
    ["const half = Math.ceil(signed / 2); return a;", `/ on Int ${ONLY}`, INSTEAD],
    ["return Math.round(a / b);", "Math.round(a / b) can differ from whole-number rounding for large numbers", "round with whole numbers: Math.floor((2 * a + b) / (2 * b))"],
    ["const rest = small % 2; return a;", `% on U32 ${ONLY}`, INSTEAD],
    ["let x = a; const y = x++ + 1; return y;", "`++` isn't translated yet", "write `x += 1` on a line of its own"],
    ["let x = a; return b + --x;", "`--` isn't translated yet", "write `x -= 1` on a line of its own"],
    ["let x = small; x++; return a;", `++ on U32 ${ONLY}`, INSTEAD],
    ["a++; return a;", "`a` is a parameter, and it is assigned here", "copy it into a let local first"],
    ["let x = a; const y = (x += 1); return y;", "an assignment used as a value isn't translated yet", "put the assignment on a line of its own, and use the local after it"],
  ];
  const refused = await read(SUMS, "arithmetic-forms", cases.map(([code], i) => `export function f${i}(a: Nat, b: Nat, small: U32, signed: Int, name: string): Nat { ${code} }\n`).join(""));
  expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
}, T);

test("Math.abs drops an Int's sign, and leaves a Nat as it is", async () => {
  const INT = { k: "num", bend: "Int" };
  const { fns, problems } = await read(SUMS, "arithmetic-abs", `
export function size(a: Int): Int { return Math.abs(a); }
export function apart(a: Int, b: Int): Int { return Math.abs(a - b); }
export function of_literal(): Int { return Math.abs(-5); }
export function of_nat(a: Nat): Nat { return Math.abs(a); }
export function nat_as_int(a: Nat): Int { return Math.abs(a); }
`);
  expect(problems).toEqual([]);
  const returned = (name: string) => plain(fns.find((f) => f.name === name)?.body);
  expect(returned("size")).toEqual([ret(op("int.abs", v("a")))]);
  expect(returned("apart")).toEqual([ret(op("int.abs", op("int.sub", v("a"), v("b"))))]);
  expect(returned("of_literal")).toEqual([ret(op("int.abs", { v: "lit", k: INT, value: -5 }))]);
  expect(returned("of_nat")).toEqual([ret(v("a"))]);
  expect(returned("nat_as_int")).toEqual([ret(op("int.from_nat", v("a")))]);
}, T);

test("Math.abs on anything else is refused as any other function of Math's is", async () => {
  const { problems } = await read(SUMS, "arithmetic-abs-refused", "export function small(a: U32): boolean { const size = Math.abs(a); return true; }\nexport function sign(a: U32): boolean { const which = Math.sign(a); return true; }\n");
  const OUTSIDE = "call a named function declared at the top level of one of your files, or compute the value outside the proven function and pass it in";
  expect(problems.map((p) => [p.problem, p.fix])).toEqual([
    ["`Math.abs` isn't a function bend-ts translates", OUTSIDE],
    ["`Math.sign` isn't a function bend-ts translates", OUTSIDE],
  ]);
}, T);

describe("a number in text", () => {
  const STRING = { k: "string" };
  const TEXT_OR_NONE = { k: "maybe", inner: STRING, style: "undefined" };
  const text = (value: string) => ({ v: "lit", k: STRING, value });
  const joined = (...parts: readonly unknown[]) => parts.reduce((before, part) => op("string.concat", before, part));
  const [n, small, signed] = [op("nat.show", v("n")), op("u32.show", v("small")), op("int.show", v("signed"))];
  const PARAMS = "n: Nat, small: U32, signed: Int, name: string, maybe: Nat | undefined, half: F32, on: boolean, stock: Record<string, Nat>";
  const TEXTS: Fixture = { ...SUMS, imports: 'import type { F32, Int, Nat, U32 } from "@bend-bridge/ts";\n' };
  const functions = (codes: readonly string[]) => `const LIMIT = 5;\nconst LOW = -3;\nconst SMALL: U32 = 7;\nconst SHOWN = true;\nconst RATES = { a: 1, b: 2 } as const;\n${codes.map((code, i) => `export function f${i}(${PARAMS}): string { ${code} }\n`).join("")}`;

  test("is its digits, in a template, beside a string in a +, and by String and toString", async () => {
    const cases: readonly (readonly [code: string, value: unknown])[] = [
      ["return `${n} item(s)`;", joined(n, text(" item(s)"))],
      ["return `${n}${small}, ${signed}`;", joined(n, small, text(", "), signed)],
      ["return `${n + 1}`;", op("nat.show", op("nat.add", v("n"), nat(1)))],
      ["return `${LIMIT}${-1}`;", joined(op("nat.show", nat(5)), op("int.show", { v: "lit", k: { k: "num", bend: "Int" }, value: -1 }))],
      ["return `${LOW}${SMALL}${RATES.a}`;", joined(op("int.show", { v: "lit", k: { k: "num", bend: "Int" }, value: -3 }), op("u32.show", { v: "lit", k: { k: "num", bend: "U32" }, value: 7 }), op("nat.show", nat(1)))],
      ["return `${n + LIMIT}`;", op("nat.show", op("nat.add", v("n"), nat(5)))],
      ["return `${on ? LIMIT : n}`;", op("nat.show", { v: "pick", cond: v("on"), yes: nat(5), no: v("n") })],
      ["return `${on ? small : 0}`;", op("u32.show", { v: "pick", cond: v("on"), yes: v("small"), no: { v: "lit", k: { k: "num", bend: "U32" }, value: 0 } })],
      ["return `${on ? LIMIT : signed}`;", op("int.show", { v: "pick", cond: v("on"), yes: { v: "lit", k: { k: "num", bend: "Int" }, value: 5 }, no: v("signed") })],
      ["return `${maybe ?? LIMIT}`;", op("nat.show", { v: "when", of: v("maybe"), name: "nat", some: v("nat"), none: nat(5) })],
      ['return "at least " + n;', joined(text("at least "), n)],
      ["return name + LIMIT;", joined(v("name"), op("nat.show", nat(5)))],
      ["return LIMIT + name;", joined(op("nat.show", nat(5)), v("name"))],
      ["return String(LIMIT);", op("nat.show", nat(5))],
      ["return LIMIT.toString();", op("nat.show", nat(5))],
      ["return n + name;", joined(n, v("name"))],
      ["return name + signed + small;", joined(v("name"), signed, small)],
      ["return n + n + name;", joined(op("nat.show", op("nat.add", v("n"), v("n"))), v("name"))],
      ["return name + 1;", joined(v("name"), op("nat.show", nat(1)))],
      ["return String(n);", n],
      ["return String((signed));", signed],
      ["return String(name);", v("name")],
      ["return small.toString();", small],
      ["return (n + 1).toString();", op("nat.show", op("nat.add", v("n"), nat(1)))],
      ['return maybe?.toString() ?? "none";', { v: "when", of: { v: "when", of: v("maybe"), name: "nat", some: { v: "some", value: op("nat.show", v("nat")), k: TEXT_OR_NONE }, none: { v: "none", k: TEXT_OR_NONE } }, name: "string", some: v("string"), none: text("none") }],
    ];
    const { fns, problems } = await read(TEXTS, "arithmetic-text", functions(cases.map(([code]) => code)));
    expect(problems).toEqual([]);
    for (const [i, [code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, [ret(value)]]);
  }, T);

  test("joins a string local by +=, and is a side of a law", async () => {
    const { fns, laws, problems } = await read(
      SUMS,
      "arithmetic-text-law",
      'const LIMIT = 5;\nexport function label(n: Nat): string { let all = "n: "; all += n; return all; }\nexport function limited(name: string): string { let all = name; all += LIMIT; return all; }\n',
      'import { eq, law, type Nat } from "@bend-bridge/ts";\nimport { label } from "./sums.ts";\nexport const same = law((n: Nat) => eq(label(n), `n: ${n}`));\n',
    );
    expect(problems).toEqual([]);
    expect(plain(fns.find((f) => f.name === "label")?.body[1])).toEqual({ s: "set", name: "all", value: joined(v("all"), n) });
    expect(plain(fns.find((f) => f.name === "limited")?.body[1])).toEqual({ s: "set", name: "all", value: joined(v("all"), op("nat.show", nat(5))) });
    expect(plain(laws.find((l) => l.name === "same"))).toMatchObject({ rhs: joined(text("n: "), n), k: STRING });
  }, T);

  test("is refused in any other form, and so is a number read from text", async () => {
    const CONVERT = "convert it outside the proven function";
    const used = (written: string, k: string) => [`\`${written}\` is a ${k} used as text, and only a string, Nat, U32 or Int can be`, CONVERT] as const;
    const parsed = (name: string) => [`\`${name}\`, which reads a number from text, isn't translated yet`, "read the number in TypeScript, outside the proven function, and pass it in"] as const;
    const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
      ["return n.toString(16);", "`toString` with a radix isn't translated yet", "write `n.toString()` for the decimal digits, or convert it outside the proven function"],
      ["return n.toFixed(2);", "`toFixed`, which writes a number with decimals, isn't translated yet", "write the whole number with `String(n)`, or format it outside the proven function"],
      ["return n.toPrecision(2);", "`toPrecision` on a number isn't translated yet", CONVERT],
      ["const x = Number(name); return name;", ...parsed("Number")],
      ["const x = parseInt(name); return name;", ...parsed("parseInt")],
      ["const x = Number.parseInt(name, 10); return name;", ...parsed("parseInt")],
      ["const x = parseFloat(name); return name;", ...parsed("parseFloat")],
      ["return String();", "`String` is translated only with one argument, and it is given 0", "write `String(n)`"],
      ["return String(on);", ...used("on", "boolean")],
      ["return `${half}`;", ...used("half", "F32")],
      ["return `${SHOWN}`;", ...used("SHOWN", "boolean")],
      ['const ns: Nat[] = [n, LIMIT]; return ns.join(",");', "join on an array that isn't of strings isn't translated yet", "map each item to a string first"],
      ["return `${stock[LIMIT] ?? 0}`;", "`LIMIT` is a Nat, and a map's key is a string", "use a string as the key"],
      ["return half.toString();", ...used("half", "F32")],
      ["return `${maybe}`;", "`maybe` may be undefined here", "test it in its own if first, e.g. `if (maybe === undefined) return ...`, and use it after that"],
    ];
    const { problems } = await read(TEXTS, "arithmetic-text-refused", functions(cases.map(([code]) => code)));
    expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  }, T);

  test("is String's only when String is JavaScript's own", async () => {
    const { fns, problems } = await read(SUMS, "arithmetic-text-own", "function String(n: Nat): Nat { return n; }\nexport function same(a: Nat): Nat { return String(a); }\n");
    expect(problems).toEqual([]);
    expect(plain(fns.find((f) => f.name === "same")?.body)).toEqual([ret({ v: "call", fn: "src/sums.ts#String", args: [v("a")] })]);
  }, T);
});

test("Math.floor counts only when Math is JavaScript's own", async () => {
  const { problems } = await read({ ...SUMS, imports: `${SUMS.imports}const Math = { floor: (x: number): number => x };\n` }, "arithmetic-math", "export function half(a: Nat): Nat { return Math.floor(a / 2); }\n");
  expect(problems.map((p) => p.problem)).toEqual(["`Math.floor` isn't a function bend-ts translates"]);
}, T);

test("a law's own arithmetic is checked too", async () => {
  const { laws, fns, problems } = await read(
    SUMS,
    "arithmetic-laws",
    `export function same(a: Nat): Nat { return a; }\nexport function up(a: Nat): Nat { return a + ${2n ** 53n - 1n - NAT_TOP}; }\n`,
    `import { eq, implies, law, type Nat } from "@bend-bridge/ts";
import { same, up } from "./sums.ts";
export const adds = law((a: Nat, b: Nat) => eq(same(a) + b, a + b));
export const takes = law((a: Nat, b: Nat) => eq(same(a) - b, a));
export const guarded = law((a: Nat, b: Nat) => implies(same(a) >= b, () => eq(same(a) - b, a)));
export const multiplies = law((a: Nat, b: Nat) => eq(same(a) * b, a));
export const past_the_top = law((a: Nat) => eq(up(a + 1), a));
`,
  );
  const adds = laws.find((l) => l.name === "adds");
  const same = { v: "call", fn: "src/sums.ts#same", args: [v("a")] };
  expect(plain(adds && [adds.lhs, adds.rhs, adds.k])).toEqual([op("nat.add", same, v("b")), op("nat.add", v("a"), v("b")), NAT]);
  expect(problems).toEqual([
    { where: "src/sums.laws.ts:4", problem: belowZero("same(a) - b"), fix: "guard it: implies(same(a) >= b, () => eq(...))" },
  ]);
  const limits = lawLimits(laws, fns, new Map());
  const said = (name: string) => limits.get(name)?.map(({ what, at }) => [what, at]);
  expect(said("adds")).toEqual([]);
  expect(said("multiplies")).toEqual([["same(a) * b", "src/sums.laws.ts:6"]]);
  // The law's argument takes the function's own sum past the exact range.
  expect(said("past_the_top")).toEqual([[`a + ${2n ** 53n - 1n - NAT_TOP}`, "src/sums.ts:5"]]);
}, T);

test("a running total over an array is read", async () => {
  const { fns: total, problems } = await read(SUMS, "arithmetic-total", "export function sum(ns: Nat[]): Nat { let total = 0; for (const n of ns) total += n; return total; }\n");
  expect(plain(total.find((f) => f.name === "sum")?.body)).toEqual([
    { s: "let", name: "total", k: NAT, value: nat(0) },
    { s: "each", item: "n", k: NAT, list: v("ns"), body: [{ s: "set", name: "total", value: op("nat.add", v("total"), v("n")) }] },
    ret(v("total")),
  ]);
  expect(problems).toEqual([]);
}, T);
