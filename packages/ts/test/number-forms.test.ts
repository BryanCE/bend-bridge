// Powers, signs, whole-number rounding and the division of Ints: what each reads as in the host IR, and which of them is refused.
import { expect, test } from "bun:test";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 60_000 };

const FORMS: Fixture = { file: "forms", imports: 'import type { F32, Int, Nat, U32 } from "@bend-bridge/ts";\n' };

const NAT = { k: "num", bend: "Nat" };
const INT = { k: "num", bend: "Int" };
const v = (name: string) => ({ v: "var", name });
const lit = (k: unknown, value: unknown) => ({ v: "lit", k, value });
const nat = (value: number) => lit(NAT, value);
const int = (value: number) => lit(INT, value);
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const pick = (cond: unknown, yes: unknown, no: unknown) => ({ v: "pick", cond, yes, no });
const TRUE = lit({ k: "bool" }, true);
/** `body`, where `name` holds `value`: how a computed operand that is read more than once is computed once. */
const once = (k: { readonly bend: string }, value: unknown, body: (held: unknown) => unknown) => {
  const name = k.bend.toLowerCase();
  return { v: "bind", name, k, value, body: body(v(name)) };
};

/** What each of `cases`, the `return` of a function of `signature`, gives in the host IR. */
const returned = async (name: string, signature: string, cases: readonly string[]): Promise<readonly unknown[]> => {
  const { fns, problems } = await read(FORMS, name, cases.map((code, i) => `export function f${i}${signature} { ${code} }\n`).join(""));
  expect(problems).toEqual([]);
  return cases.map((_, i) => {
    const last = fns.find((f) => f.name === `f${i}`)?.body.at(-1);
    return last?.s === "return" ? plain(last.value) : last;
  });
};

/** The problem and the fix of each of `cases`, one function each. */
const refused = async (name: string, signature: string, cases: readonly string[]): Promise<readonly (readonly [string, string])[]> => {
  const { problems } = await read(FORMS, name, cases.map((code, i) => `export function f${i}${signature} { ${code} }\n`).join(""));
  return problems.map((p) => [p.problem, p.fix]);
};

test("a power is its base that many times over, on a Nat and on an Int, and 1 for none", async () => {
  const [n, m] = [v("n"), v("m")];
  expect(await returned("number-powers", "(n: Nat, m: Nat): Nat", [
    "if (n > 9) return 0; return n ** 2;",
    "if (n > 9) return 0; return Math.pow(n, 3);",
    "return n ** 1;",
    "return n ** 0;",
    "if (n > 9 || m > 9) return 0; return (n + m) ** (2);",
  ])).toEqual([
    op("nat.mul", n, n),
    op("nat.mul", op("nat.mul", n, n), n),
    n,
    nat(1),
    once(NAT, op("nat.add", n, m), (held) => op("nat.mul", held, held)),
  ]);
  expect(await returned("number-powers-int", "(a: Int): Int", ["if (a > 9 || a < -9) return 0; return a ** 2;", "return a ** 0;", "return Math.pow(-2, 3);"])).toEqual([
    op("int.mul", v("a"), v("a")),
    int(1),
    op("int.mul", op("int.mul", int(-2), int(-2)), int(-2)),
  ]);
}, T);

test("`x **= 2` sets the local to the product", async () => {
  const { fns, problems } = await read(FORMS, "number-powers-set", "export function squared(n: Nat): Nat { let x = n; if (x < 9) { x **= 2; } return x; }\n");
  expect(problems).toEqual([]);
  expect(plain(fns[0]?.body)).toContainEqual({ s: "if", cond: op("nat.lt", v("x"), nat(9)), yes: [{ s: "set", name: "x", value: op("nat.mul", v("x"), v("x")) }], no: [] });
}, T);

test("a power is checked as the product it is", async () => {
  const top = 2n ** 48n - 1n;
  expect(await refused("number-powers-ranges", "(n: Nat): Nat", ["return n ** 2;", "if (n > 1000) return 0; return n ** 5;", "if (n > 1000) return 0; return n ** 6;"])).toEqual([
    [`this can reach ${top ** 2n}, past 2^53 - 1 (9007199254740991), where JavaScript stops being exact`, "bound an operand first, e.g. if (x <= 1000000) { ... }"],
    [`this can reach ${10n ** 18n}, past 2^53 - 1 (9007199254740991), where JavaScript stops being exact`, "bound an operand first, e.g. if (x <= 1000000) { ... }"],
  ]);
}, T);

test("any other exponent is refused, saying which are taken", async () => {
  const cases = ["return n ** m;", "return n ** 9;", "return Math.pow(n, m);", "return n ** 0.5;", "return n ** -1;", "let x = n; x **= m; return x;"];
  expect(await refused("number-powers-refused", "(n: Nat, m: Nat): Nat", cases)).toEqual(
    cases.map(() => ["a power whose exponent isn't a whole number from 0 to 8 written out isn't translated yet", "write the exponent as a literal up to 8, as in `n ** 2`, or compute the power outside the proven function and pass it in"]),
  );
}, T);

test("Math.sign is -1, 0 or 1 by comparisons on an Int, and 0 or 1 on a Nat", async () => {
  const signed = (of: unknown) => pick(op("int.gt", of, int(0)), int(1), pick(op("int.lt", of, int(0)), int(-1), int(0)));
  expect(await returned("number-signs", "(a: Int, b: Int): Int", ["return Math.sign(a);", "return Math.sign(a - b);"])).toEqual([signed(v("a")), once(INT, op("int.sub", v("a"), v("b")), signed)]);
  expect(await returned("number-signs-nat", "(n: Nat): Nat", ["return Math.sign(n);"])).toEqual([pick(op("nat.gt", v("n"), nat(0)), nat(1), nat(0))]);
}, T);

const ROUNDERS = ["trunc", "round", "floor", "ceil"] as const;

test("rounding a whole number gives the number itself", async () => {
  const each = ROUNDERS.map((name) => `return Math.${name}(x);`);
  for (const type of ["Nat", "U32", "Int"]) expect(await returned(`number-rounded-${type.toLowerCase()}`, `(x: ${type}): ${type}`, each)).toEqual(ROUNDERS.map(() => v("x")));
}, T);

test("Number.isInteger is true of a whole number, and still checks what computes it", async () => {
  const rest = op("int.rem", v("a"), v("b"));
  expect(await returned("number-integers", "(n: Nat, s: U32, a: Int, b: Int): boolean", [
    "return Number.isInteger(n);",
    "return Number.isInteger(s);",
    "return Number.isInteger(a);",
    "if (b === 0) return false; return Number.isInteger(a % b);",
  ])).toEqual([TRUE, TRUE, TRUE, once(INT, rest, (held) => op("int.eq", held, held))]);
  // JavaScript gives NaN for a remainder by 0, which is no integer.
  expect(await refused("number-integers-refused", "(a: Int, b: Int): boolean", ["return Number.isInteger(a % b);"])).toEqual([["b can be zero here", "guard it: if (b !== 0) { ... }"]]);
}, T);

test("Ints divide toward zero, down, and with a remainder, where the divisor is not 0", async () => {
  const codes = ["Math.trunc(a / b)", "Math.floor(a / b)", "a % b"];
  const ops = ["int.div_trunc", "int.div_floor", "int.rem"].map((name) => op(name, v("a"), v("b")));
  const guarded = ["b === 0", "b <= 0", "b >= 0"].flatMap((zero) => codes.map((code) => `if (${zero}) return 0; return ${code};`));
  expect(await returned("number-divided", "(a: Int, b: Int): Int", guarded)).toEqual([...ops, ...ops, ...ops]);
  expect(await refused("number-divided-refused", "(a: Int, b: Int): Int", codes.map((code) => `return ${code};`))).toEqual(codes.map(() => ["b can be zero here", "guard it: if (b !== 0) { ... }"]));
}, T);

test("a square root, and rounding what is no whole number, are refused", async () => {
  const OUTSIDE = "call a named function declared at the top level of one of your files, or compute the value outside the proven function and pass it in";
  expect(await refused("number-refused", "(n: Nat, m: Nat, f: F32, a: Int): Nat", [
    "return Math.floor(Math.sqrt(n));",
    "const whole = Math.round(f); return n;",
    "const whole = Number.isInteger(f); return n;",
    "return Math.floor(n / m + 1);",
    "const up = Math.ceil(a / 2); return n;",
  ])).toEqual([
    ["a square root (`Math.sqrt`) isn't translated yet", "take the root outside the proven function, and pass the whole number in"],
    ["`Math.round` isn't a function bend-ts translates", OUTSIDE],
    ["`Number.isInteger` isn't a function bend-ts translates", OUTSIDE],
    ["n / m gives a fraction in JavaScript", "write Math.floor(n / m) for whole-number division"],
    ["/ on Int isn't translated yet (only +, -, *, **, %, Math.floor(a / b) and Math.trunc(a / b) on Nat and Int are, Math.ceil(a / b) on Nat, and + on string)", "write it with those, or compute it outside the proven function and pass the result in"],
  ]);
}, T);
