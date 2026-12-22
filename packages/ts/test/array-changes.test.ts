// How a change to a local's own array, a new array made from another, and one made from a count read into the host IR, which forms of them are refused, and a build of a law about a counted one's length.
import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BuildReport } from "../src/generator/report.ts";
import { build, workCopy } from "./helpers.ts";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 60_000 };

const CHANGES: Fixture = { file: "changes", imports: 'import type { Int, Nat } from "@bend-bridge/ts";\n' };

const NAT = { k: "num", bend: "Nat" };
const BOOL = { k: "bool" };
const v = (name: string) => ({ v: "var", name });
const nat = (value: number) => ({ v: "lit", k: NAT, value });
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const series = (to: unknown, body: unknown, index?: string) => ({ v: "series", count: v("n"), ...(index !== undefined && { index }), to, body });

/** Each `code` as what a function returns where `n` is at most 100. */
const functions = (cases: readonly (readonly [ret: string, code: string, ...expected: unknown[]])[]): string =>
  `const twice = (n: Nat): Nat => (n <= 1000 ? n + n : 0);\n${cases.map(([ret, code], i) => `export function f${i}(n: Nat, a: Nat, b: Nat, k: Int, on: boolean): ${ret} { if (n > 100) return []; return ${code}; }\n`).join("")}`;

describe("an array made from a count", () => {
  test("is the list of what its callback gives for each index, or of what fills it", async () => {
    const cases: readonly (readonly [ret: string, code: string, value: unknown])[] = [
      ["Nat[]", "Array.from({ length: n }, (_, i) => i)", series(NAT, v("i"), "i")],
      ["Nat[]", "Array.from({ length: n }, (_, i) => i + a)", series(NAT, op("nat.add", v("i"), v("a")), "i")],
      ["Nat[]", "Array.from({ length: n }, () => a)", series(NAT, v("a"))],
      ["boolean[]", "Array.from({ length: n }, (_) => on)", series(BOOL, v("on"))],
      ["Nat[][]", "Array.from({ length: n }, (_, i) => [i])", series({ k: "array", item: NAT }, { v: "list", k: NAT, items: [v("i")] }, "i")],
      ["Nat[]", "new Array<Nat>(n).fill(0)", series(NAT, nat(0))],
      ["Nat[]", "Array<Nat>(n).fill(a)", series(NAT, v("a"))],
      ["Nat[]", "new Array(n).fill(a)", series(NAT, v("a"))],
      ["Nat[]", "Array(n).fill(0)", series(NAT, nat(0))],
      ["Nat[]", "new Array<Nat>(n).fill(a + b)", { v: "bind", name: "filled", k: NAT, value: op("nat.add", v("a"), v("b")), body: series(NAT, v("filled")) }],
      ["Nat[]", "Array.from({ length: n }, (_, i) => i).filter((x) => x > a)", { v: "over", how: "filter", list: series(NAT, v("i"), "i"), item: "x", k: NAT, body: op("nat.gt", v("x"), v("a")) }],
    ];
    const { fns, problems } = await read(CHANGES, "changes-counted", functions(cases));
    expect(problems).toEqual([]);
    for (const [i, [, code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body.at(-1))]).toEqual([code, { s: "return", value }]);
  }, T);

  test("is refused where nothing says what is in it, or its callback takes what isn't there", async () => {
    const EMPTY = "fill it where it is made: `new Array<Nat>(n).fill(0)`, or `Array.from({ length: n }, (_, i) => i)`";
    const cases: readonly (readonly [ret: string, code: string, problem: string, fix: string])[] = [
      ["unknown[]", "Array.from({ length: n })", "`Array.from({ length: n })` with no callback, which makes an array of `undefined`, isn't translated yet", "give each item: `Array.from({ length: n }, (_, i) => i)`"],
      ["Nat[]", "new Array<Nat>(n)", "an array with nothing in its places (`new Array<Nat>(n)`) isn't translated yet", EMPTY],
      ["Nat[]", "Array(n)", "an array with nothing in its places (`Array(n)`) isn't translated yet", EMPTY],
      ["Nat[]", "new Array<Nat>(a, b)", "`new Array<Nat>(a, b)` isn't translated yet", "write the array's items: `[a, b]`"],
      ["boolean[]", "Array.from({ length: n }, (x) => x === undefined)", "`x` is `undefined` for every item here", "read the index, which is the callback's second parameter: `(_, i) => i`"],
      ["Nat[]", "new Array<Nat>(n).fill(0, 1)", "`fill` on a new array is translated only with one argument, and it is given 2", "fill the whole array: `new Array<Nat>(n).fill(0)`"],
      ["Nat[]", "Array.from({ length: k }, (_, i) => i)", "`k` is a Int, and the length of an array is a Nat", "make it from a Nat"],
    ];
    const { problems } = await read(CHANGES, "changes-counted-refused", functions(cases));
    expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, , problem, fix]) => [problem, fix]));
  }, T);

  test("is refused where its count has no top, or can go below zero", async () => {
    const { problems } = await read(CHANGES, "changes-counted-ranges", `
export function every(n: Nat): Nat[] { return Array.from({ length: n }, (_, i) => i); }
export function filled(n: Nat): Nat[] { return new Array<Nat>(n).fill(0); }
export function between(a: Nat, b: Nat): Nat[] { if (a > 100) return []; return Array.from({ length: a - b }, () => 0); }
`);
    const many = ["this can make an array longer than JavaScript holds (2^32 - 1 items)", "bound the count first, e.g. if (n <= 1000) { ... }"];
    expect(problems.map((p) => [p.problem, p.fix])).toEqual([many, many, ["a - b can go below zero, where JavaScript gives a negative number and Bend stops at 0", "guard it: if (a >= b) { ... }"]]);
  }, T);
});

test("a build proves what arrays made from a count of 0, 4 and 100 hold, and they agree with the original", () => {
  const dir = workCopy("changes-build", "access");
  const src = (name: string) => join(dir, "src", name);
  for (const name of ["access.ts", "access.laws.ts", "orders.ts", "orders.laws.ts"]) rmSync(src(name));
  writeFileSync(join(dir, "bend-ts.json"), '{ "prove": ["src/changes.ts"] }\n');
  writeFileSync(src("changes.ts"), `import type { Nat } from "@bend-bridge/ts";

export function range(n: Nat): Nat[] {
  if (n <= 100) return Array.from({ length: n }, (_, i) => i);
  return [];
}

export function zeros(n: Nat): Nat[] {
  return n <= 100 ? new Array<Nat>(n).fill(0) : [];
}
`);
  writeFileSync(src("changes.laws.ts"), `import { eq, law } from "@bend-bridge/ts";
import { range, zeros } from "./changes.ts";

export const none = law(() => eq(range(0), []));
export const in_order = law(() => eq(range(4), [0, 1, 2, 3]));
export const as_many_as_asked = law(() => eq(range(100).length, 100));
export const past_the_limit = law(() => eq(range(101), []));
export const filled = law(() => eq(zeros(4), [0, 0, 0, 0]));
`);
  const b = build(dir);
  expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
  expect(b.code).toBe(0);
  const { functions: built } = JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as BuildReport;
  for (const { compared } of built) expect([compared.reading, compared.agreed]).toEqual([compared.cases, compared.cases]);
}, 240_000);

const PARAMS = "a: Nat, b: Nat, i: Int, on: boolean, ns: Nat[], names: string[], rows: Nat[][], blocks: Nat[][][], gaps: (Nat | undefined)[], pairs: [Nat, Nat][][]";
const OWN = "const out = [...ns];";
/** The local that {@link OWN} makes, as one that the plain form can assign to. */
const SET = "let out = [...ns];";

const listing = (cases: readonly (readonly [ret: string, code: string])[]): string => cases.map(([ret, code], at) => `export function f${at}(${PARAMS}): ${ret} { ${code} }\n`).join("");

/** Check that each `code` reads as the host IR that `plainly`, which says the same with new arrays alone, does. */
const readsAs = async (name: string, cases: readonly (readonly [ret: string, code: string, plainly: string])[]): Promise<void> => {
  const { fns, problems } = await read(CHANGES, name, listing(cases.flatMap(([ret, code, plainly]) => [[ret, code], [ret, plainly]] as const)));
  expect(problems).toEqual([]);
  const body = (at: number) => plain(fns.find((f) => f.name === `f${at}`)?.body);
  for (const [at, [, code]] of cases.entries()) expect([code, body(2 * at)]).toEqual([code, body(2 * at + 1)]);
};

/** Check that each `code` is refused with that problem and fix, and nothing else is. */
const refusals = async (name: string, cases: readonly (readonly [code: string, problem: string, fix: string])[]): Promise<void> => {
  const { problems } = await read(CHANGES, name, listing(cases.map(([code]) => ["boolean", `${code} return on;`] as const)));
  expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
};

describe("a local's own array changed in place", () => {
  test("is the local set to the new array", () => readsAs("changes-in-place", [
    ["Nat[]", `${OWN} out.pop(); return out;`, `${SET} out = out.slice(0, -1); return out;`],
    ["Nat[]", `${OWN} out.shift(); return out;`, `${SET} out = out.slice(1); return out;`],
    ["Nat[]", `${OWN} out.splice(a, b); return out;`, `${SET} out = [...out.slice(0, a), ...out.slice(a + b)]; return out;`],
    ["Nat[]", `${OWN} out.splice(a, 1, b, ...ns); return out;`, `${SET} out = [...out.slice(0, a), b, ...ns, ...out.slice(a + 1)]; return out;`],
    ["Nat[]", `${OWN} out.splice(0, 2); return out;`, `${SET} out = [...out.slice(2)]; return out;`],
    ["Nat[]", `${OWN} out.splice(1, 2, a); return out;`, `${SET} out = [...out.slice(0, 1), a, ...out.slice(3)]; return out;`],
    ["Nat[]", `${OWN} out.splice(a); return out;`, `${SET} out = [...out.slice(0, a)]; return out;`],
    ["Nat[]", `${OWN} out.fill(a); return out;`, `${SET} out = out.map((nat) => a); return out;`],
    ["Nat[]", `${OWN} out.length = 0; out.push(a); return out;`, `${SET} out = []; out = [...out, a]; return out;`],
    ["Nat[]", `${OWN} for (const n of ns) { if (n > a) out.pop(); } return out;`, `${SET} for (const n of ns) { if (n > a) out = out.slice(0, -1); } return out;`],
    ["string[]", "const out = [...names]; const seen = new Set(names); out.splice(0, 0, ...seen); return out;", "let out = [...names]; const seen = new Set(names); out = [...seen, ...out.slice(0)]; return out;"],
  ]), T);

  test("gives the item that it takes out, read before the change", () => readsAs("changes-taken", [
    ["Nat[]", `${OWN} const last = out.pop(); return last === undefined ? [] : out;`, `${SET} const last = out.at(-1); out = out.slice(0, -1); return last === undefined ? [] : out;`],
    ["Nat[]", `${OWN} const first = out.shift(); return first === undefined ? [] : out;`, `${SET} const first = out.at(0); out = out.slice(1); return first === undefined ? [] : out;`],
    ["Nat[]", `${OWN} const last = out.pop() ?? 0; return [...out, last];`, `${SET} const last = out.at(-1) ?? 0; out = out.slice(0, -1); return [...out, last];`],
    ["Nat[]", `${OWN} let last: Nat = 0; last = out.pop() ?? a; return [...out, last];`, `${SET} let last: Nat = 0; last = out.at(-1) ?? a; out = out.slice(0, -1); return [...out, last];`],
    ["Nat[]", `${OWN} const kept: Nat[] = []; for (const n of ns) { kept.push(out.pop() ?? n); } return kept;`, `${SET} let kept: Nat[] = []; for (const n of ns) { kept = [...kept, out.at(-1) ?? n]; out = out.slice(0, -1); } return kept;`],
    ["Nat | undefined", `${OWN} return out.pop();`, `${SET} return out.at(-1);`],
    ["Nat", `${OWN} return out.shift() ?? 0;`, `${SET} return out.at(0) ?? 0;`],
  ]), T);

  test("is refused where something else holds the array, and where the change can't be told apart from what is around it", async () => {
    const CALLER = "the caller would see the change";
    const COPY = "copy it first: const out = [...ns]";
    const inside = (method: string, name: string) => [`\`${method}\` inside an expression, or beside another use of its array, isn't translated yet`, `hold the item in a const of its own first: \`const ${name} = xs.${method}()\``] as const;
    const CUT = ["`out.length` is assigned here, and only `out.length = 0` is translated", "build a new array of its first items: `out.slice(0, n)`"] as const;
    const POSITIONS = "pass whole-number positions that are not negative";
    await refusals("changes-refused", [
      ["ns.pop();", `\`pop\` changes \`ns\` here, and ${CALLER}`, COPY],
      ["const last = ns.pop();", `\`pop\` changes \`ns\` here, and ${CALLER}`, COPY],
      ["if (on) return ns.shift() === undefined;", ...inside("shift", "first")],
      ["ns.splice(0, 1);", `\`splice\` changes \`ns\` here, and ${CALLER}`, COPY],
      ["ns.length = 0;", `\`ns.length\` is assigned here, and ${CALLER}`, COPY],
      ["ns.fill(0);", "fill changes the array in place, and the caller would see it", "copy it first: [...ns].fill(...)"],
      ["const out = ns; out.length = 0;", "`out.length` is assigned here, and `out` isn't a copy, so whatever else holds the array would see the change", COPY],
      [`${OWN} const held = out; out.pop();`, "`pop` changes `out` here, and `out` is already used as a whole value above", "build a new array: out.slice(0, -1)"],
      [`${OWN} const held = out; out.length = 0;`, "`out.length` is assigned here, and `out` is already used as a whole value above", "build a new array: `[]`, in a const of its own"],
      [`${OWN} for (const n of out) out.shift();`, "`shift` changes `out` here, and the loop around it goes over `out`", "loop over a copy: [...out]"],
      [`${OWN} const gone = out.splice(0, 1);`, "`splice`'s result isn't translated yet", "read the items with `slice` first, and put the `splice` on a line of its own"],
      [`${OWN} const both = (out.pop() ?? 0) + 1;`, ...inside("pop", "last")],
      [`${OWN} out.push(out.shift() ?? 0);`, ...inside("shift", "first")],
      [`${OWN} out.length = 2;`, ...CUT],
      [`${OWN} out.length -= 1;`, ...CUT],
      [`${OWN} out.splice(-1, 1);`, "`-1` is a negative position", POSITIONS],
      [`${OWN} out.splice(i, 1);`, "`i` is a Int, and a position in an array is a Nat", POSITIONS],
      [`${OWN} out.fill(0, 1);`, "`fill` is translated only with one argument, and it is given 2", "write `xs.fill(x)`, or build the array from its parts to fill only some of it"],
      ["const out = [...gaps]; const last = out.pop();", "`out.pop()` reads an item that may itself be absent, so an absent item and a position past the end look the same", "put the optional value in a record, and make a list of those"],
    ]);
  }, T);

  test("is refused in what a function returns, where the array is the caller's", async () => {
    const { problems } = await read(CHANGES, "changes-returned", "export function last(ns: Nat[]): Nat | undefined { return ns.pop(); }\n");
    expect(problems.map((p) => [p.problem, p.fix])).toEqual([["`pop` changes `ns` here, and the caller would see the change", "copy it first: const out = [...ns]"]]);
  }, T);
});

describe("a new array made from another", () => {
  test("is the parts it keeps, joined", () => readsAs("changes-anew", [
    ["Nat[]", "return ns.toSpliced(a, b);", "return [...ns.slice(0, a), ...ns.slice(a + b)];"],
    ["Nat[]", "return ns.toSpliced(a, 1, b, ...ns.slice(2));", "return [...ns.slice(0, a), b, ...ns.slice(2), ...ns.slice(a + 1)];"],
    ["Nat[]", "return [...ns].fill(0);", "return ns.map((nat) => 0);"],
    ["Nat[]", `${OWN} return out.fill(a);`, `${OWN} return out.map((nat) => a);`],
    ["Nat[]", "return blocks.flat(2);", "return blocks.flat().flat();"],
    ["Nat[]", "return rows.flat(3);", "return rows.flat();"],
    ["Nat", "return Math.max(a, ...ns);", "return ns.reduce((most, nat) => Math.max(most, nat), a);"],
    ["Nat", "return Math.min(100, ...ns.slice(1));", "return ns.slice(1).reduce((least, nat) => Math.min(least, nat), 100);"],
  ]), T);

  test("computes its position once", async () => {
    const { fns, problems } = await read(CHANGES, "changes-once", listing([["Nat[]", "return ns.toSpliced(a + b, 1);"]]));
    expect(problems).toEqual([]);
    const at = v("nat");
    const slice = (from: unknown, to?: unknown) => ({ v: "slice", list: v("ns"), from, ...(to !== undefined && { to }) });
    expect(plain(fns.find((f) => f.name === "f0")?.body)).toEqual([{ s: "return", value: { v: "bind", name: "nat", k: NAT, value: op("nat.add", v("a"), v("b")), body: { v: "join", k: NAT, parts: [slice(nat(0), at), slice(op("nat.add", at, nat(1)))] } } }]);
  }, T);

  test("has an item replaced where a test says that the array has its position", () => {
    const parts = (at: string, next: string) => `[...ns.slice(0, ${at}), b, ...ns.slice(${next})]`;
    const known = parts("a", "a + 1");
    const cases: readonly (readonly [code: string, plainly: string])[] = [
      ["if (a < ns.length) return ns.with(a, b); return ns;", `if (a < ns.length) return ${known}; return ns;`],
      ["if (a >= ns.length) return ns; return ns.with(a, b);", `if (a >= ns.length) return ns; return ${known};`],
      ["if (on || ns.length <= a) return ns; return ns.with(a, b);", `if (on || ns.length <= a) return ns; return ${known};`],
      ["return ns.length > a ? ns.with(a, b) : ns;", `return ns.length > a ? ${known} : ns;`],
      ["return !(a < ns.length) ? ns : ns.with(a, b);", `return !(a < ns.length) ? ns : ${known};`],
      ["if (on && a < ns.length) { return ns.with(a, b); } return ns;", `if (on && a < ns.length) { return ${known}; } return ns;`],
      ["return ns.length > 0 ? ns.with(0, b) : ns;", "return ns.length > 0 ? [b, ...ns.slice(1)] : ns;"],
      ["return ns.length === 0 ? ns : ns.with(0, b);", "return ns.length === 0 ? ns : [b, ...ns.slice(1)];"],
      ["return ns.length >= 3 ? ns.with(2, b) : ns;", `return ns.length >= 3 ? ${parts("2", "3")} : ns;`],
      ["let last = ns; for (let j = 0; j < ns.length; j++) { last = ns.with(j, b); } return last;", `let last = ns; for (let j = 0; j < ns.length; j++) { last = ${parts("j", "j + 1")}; } return last;`],
    ];
    return readsAs("changes-with", cases.map(([code, plainly]) => ["Nat[]", code, plainly] as const));
  }, T);

  test("is refused where no test says that, or what it tested may have changed since", async () => {
    const untested = (code: string, by: string) => [`\`${code}\` throws where the array has no such position, and no test here says that it has`, `test it first: \`if (${by}) { ... }\``] as const;
    await refusals("changes-with-refused", [
      ["const next = ns.with(a, b);", ...untested("ns.with(a, b)", "a < ns.length")],
      ["if (a <= ns.length) { const next = ns.with(a, b); }", ...untested("ns.with(a, b)", "a < ns.length")],
      ["if (b < ns.length) { const next = ns.with(a, b); }", ...untested("ns.with(a, b)", "a < ns.length")],
      ["const next = ns.length >= 2 ? ns.with(2, b) : ns;", ...untested("ns.with(2, b)", "2 < ns.length")],
      ["if (a >= ns.length) { const next = ns.with(a, b); }", ...untested("ns.with(a, b)", "a < ns.length")],
      ["let at = a; if (at < ns.length) { at += 1; const next = ns.with(at, b); }", ...untested("ns.with(at, b)", "at < ns.length")],
      [`${OWN} if (a < out.length) { out.pop(); const next = out.with(a, b); }`, ...untested("out.with(a, b)", "a < out.length")],
      [`${OWN} if (a < out.length) { for (const n of ns) { const size = out.with(a, n).length; out.pop(); } }`, ...untested("out.with(a, n)", "a < out.length")],
      ["const next = ns.with(a);", "`with` takes a position and an item, and it is given 1 argument(s)", "write `xs.with(i, x)`"],
    ]);
  }, T);

  test("is refused where JavaScript has no answer of that type, or bend-ts can't read what it is given", async () => {
    const DEPTH = ["`flat` with a depth that isn't a whole number from 1 written out isn't translated yet", "write the depth as a literal, e.g. `xs.flat(2)`"] as const;
    const refused = await read(CHANGES, "changes-anew-tuples", listing([["boolean", "const all = pairs.flat(2); return on;"]]));
    expect(refused.problems).toMatchObject([{ fix: "call it on an array of arrays" }]);
    await refusals("changes-anew-refused", [
      ["const most = Math.max(...ns);", "Math.max of nothing but a spread gives -Infinity on an empty array", "give it a first value: Math.max(0, ...ns)"],
      ["const least = Math.min(...ns);", "Math.min of nothing but a spread gives Infinity on an empty array", "give it a first value: Math.min(a, ...ns)"],
      ["const most = Math.max(a, b, ...ns);", "Math.max is translated only as Math.max(a, b), and it is given 3 argument(s)", "write Math.max(a, b) on two Nat values, one inside another for more"],
      ["const all = blocks.flat(0);", ...DEPTH],
      ["const all = blocks.flat(a);", ...DEPTH],
    ]);
  }, T);

  test("holds each item of a Set once, with no local for the Set", async () => {
    const { fns, problems } = await read(CHANGES, "changes-set", listing([["string[]", "return [...new Set(names)];"], ["string[]", "return Array.from(new Set(names));"], ["string[]", "const seen = new Set(names); return [...seen];"]]));
    expect(problems).toEqual([]);
    const [spread, from, held] = [0, 1, 2].map((at) => fns.find((f) => f.name === `f${at}`)?.body);
    const first = held?.[0];
    const value = plain(first?.s === "let" ? first.value : undefined);
    expect(value).toMatchObject({ v: "over", how: "fold", list: v("names"), init: { v: "list", items: [] } });
    expect(plain(spread)).toEqual([{ s: "return", value: { v: "join", k: { k: "string" }, parts: [value] } }]);
    expect(plain(from)).toEqual([{ s: "return", value }]);
  }, T);

  test("has an item replaced in a law, under the condition that the law says", async () => {
    const source = "export function set_at(ns: Nat[], i: Nat, n: Nat): Nat[] { return i < ns.length ? ns.with(i, n) : ns; }\n";
    const law = (claim: string) => `import { eq, implies, law, type Nat } from "@bend-bridge/ts";\nimport { set_at } from "./changes.ts";\nexport const sets = law((ns: Nat[], i: Nat, n: Nat) => ${claim});\n`;
    const said = await read(CHANGES, "changes-law", source, law("implies(i < ns.length, () => eq(set_at(ns, i, n), ns.with(i, n)))"));
    expect(said.problems).toEqual([]);
    const unsaid = await read(CHANGES, "changes-law-refused", source, law("eq(set_at(ns, i, n), ns.with(i, n))"));
    expect(unsaid.problems.map((p) => p.fix)).toEqual(["say it in the law: `implies(i < ns.length, () => eq(...))`"]);
  }, T);
});
