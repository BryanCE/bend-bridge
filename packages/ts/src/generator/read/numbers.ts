/**
 * A number's methods: its text, and why any other is refused. The functions of `Math`'s, and `Number.isInteger`. And the functions that read text as a number, which are all refused.
 *
 * @module
 */
import { TypeFlags } from "typescript/async";
import { SyntaxKind } from "typescript/ast";
import type { BinaryExpression, CallExpression, PropertyAccessExpression } from "typescript/ast";
import { isBinaryExpression } from "typescript/ast/is";
import type { K, Value } from "@bend-bridge/core";
import { type Advice, type Arithmetic, type Context, isAll, type Operand, refuseForm, type Refusal, type Scope } from "./context.ts";
import { asText, BOOL, comparing, CONVERT_OUTSIDE, notTranslated, powered } from "./operators.ts";
import { isRead, readOnce } from "./narrowing.ts";
import { plainOnly } from "./optional.ts";
import { bare } from "./syntax.ts";

/** The refusal of each method of a number that has a fix of its own, by its name. */
const REFUSED_METHODS: ReadonlyMap<string, Refusal> = new Map([["toFixed", { what: "`toFixed`, which writes a number with decimals,", fix: "write the whole number with `String(n)`, or format it outside the proven function" }]]);

const RADIX: Refusal = { what: "`toString` with a radix", fix: "write `n.toString()` for the decimal digits, or convert it outside the proven function" };

const readsText = (name: string): Refusal => ({ what: `\`${name}\`, which reads a number from text,`, fix: "read the number in TypeScript, outside the proven function, and pass it in" });

/** The refusal of each function of JavaScript's own that reads text as a number, by its name. */
export const PARSERS: ReadonlyMap<string, Refusal> = new Map(["Number", "parseInt", "parseFloat"].map((name) => [name, readsText(name)]));

/** Whether `method` is one of a number's, which may be absent. */
export const isOnNumber = (cx: Context, method: PropertyAccessExpression): Promise<boolean> => isAll(cx, method.expression, TypeFlags.NumberLike);

/** A call of a number's `method`, on `of`, which was read before it. */
export const numberCall = (cx: Context, e: CallExpression, { expression, name: { text: name } }: PropertyAccessExpression, of: Operand | undefined, scope: Scope): Value | undefined => {
  if (name !== "toString") return refuseForm(cx, e, REFUSED_METHODS.get(name) ?? { what: `\`${name}\` on a number`, fix: CONVERT_OUTSIDE });
  return e.arguments.length ? refuseForm(cx, e, RADIX) : asText(cx, expression, of, scope);
};

// --- Math ----------------------------------------------------------------------

/** The `a / b` that is all a call is given; undefined for any other call. */
const divisionIn = ({ arguments: [only, ...rest] }: CallExpression): BinaryExpression | undefined => {
  const division = only && !rest.length ? bare(only) : undefined;
  return division && isBinaryExpression(division) && division.operatorToken.kind === SyntaxKind.SlashToken ? division : undefined;
};

/** The division that each function of `Math`'s makes of the `a / b` it is given, by its name. */
const ROUNDINGS: ReadonlyMap<string, Arithmetic> = new Map([
  ["floor", "div"],
  ["trunc", "div_trunc"],
  ["ceil", "div_ceil"],
]);

/** Why `Math.round` of a division is refused. */
const HALF_ROUNDED: Advice = ["Math.round(a / b) can differ from whole-number rounding for large numbers", "round with whole numbers: Math.floor((2 * a + b) / (2 * b))"];

/** The refusal of each function of `Math`'s that has a fix of its own, by its name. */
const REFUSED_MATH: ReadonlyMap<string, Refusal> = new Map([["sqrt", { what: "a square root (`Math.sqrt`)", fix: "take the root outside the proven function, and pass the whole number in" }]]);

/** The whole number that is all the call `e` is given: a Nat, a U32 or an Int. */
const wholeIn = async (cx: Context, e: CallExpression, want: K | undefined, scope: Scope): Promise<Operand | undefined> => {
  const [only, ...more] = e.arguments;
  if (!only || more.length) return cx.refuse(e, ...notTranslated(e));
  const read = plainOnly(cx, only, await cx.read.operand(cx, only, want, scope), scope);
  if (!read) return undefined;
  return read.k.k === "num" && read.k.bend !== "F32" ? read : cx.refuse(e, ...notTranslated(e));
};

/** `Math.abs(x)`: an Int without its sign. A Nat has none, so it is `x` itself. */
const absolute = async (cx: Context, e: CallExpression, scope: Scope): Promise<Value | undefined> => {
  const read = await wholeIn(cx, e, undefined, scope);
  if (!read) return undefined;
  if (read.k.k === "num" && read.k.bend === "U32") return cx.refuse(e, ...notTranslated(e));
  return read.k.k === "num" && read.k.bend === "Int" ? { v: "op", op: "int.abs", args: [read.value], at: cx.where(e) } : read.value;
};

/** `Math.sign(x)`: 1 above 0, -1 below it, and 0 at it. */
const signOf = async (cx: Context, e: CallExpression, scope: Scope): Promise<Value | undefined> => {
  const read = await wholeIn(cx, e, undefined, scope);
  if (!read) return undefined;
  const { value, k } = read;
  const at = cx.where(e);
  const lit = (n: number): Value => ({ v: "lit", k, value: n, at });
  if (k.k === "num" && k.bend === "Nat") return { v: "pick", cond: { v: "op", op: "nat.gt", args: [value, lit(0)], at }, yes: lit(1), no: lit(0), at };
  if (k.k !== "num" || k.bend !== "Int") return cx.refuse(e, ...notTranslated(e));
  return readOnce(at, read, scope, ({ value: once }) => {
    const below: Value = { v: "pick", cond: { v: "op", op: "int.lt", args: [once, lit(0)], at }, yes: lit(-1), no: lit(0), at };
    return { v: "pick", cond: { v: "op", op: "int.gt", args: [once, lit(0)], at }, yes: lit(1), no: below, at };
  });
};

/** `Math.pow(base, exponent)`. */
const powerOf = async (cx: Context, e: CallExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const [base, exponent, ...more] = e.arguments;
  return base && exponent && !more.length ? powered(cx, e, base, exponent, want, scope) : cx.refuse(e, ...notTranslated(e));
};

/** The call `e` of `Math`'s function `name`. One that rounds leaves a whole number as it is. */
export const mathCall = async (cx: Context, e: CallExpression, name: string, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (name === "min" || name === "max") return cx.read.extreme(cx, e, name, scope);
  if (name === "abs") return absolute(cx, e, scope);
  if (name === "sign") return signOf(cx, e, scope);
  if (name === "pow") return powerOf(cx, e, want, scope);
  const refused = REFUSED_MATH.get(name);
  if (refused) return refuseForm(cx, e, refused);
  const rounding = ROUNDINGS.get(name);
  if (!rounding && name !== "round") return cx.refuse(e, ...notTranslated(e));
  const division = divisionIn(e);
  if (!division) return (await wholeIn(cx, e, want, scope))?.value;
  return rounding ? cx.read.calculated(cx, division, rounding, want, scope, true) : cx.refuse(e, ...HALF_ROUNDED);
};

/** `Number.isInteger(x)`: true of a whole number. One that is computed is compared with itself, which is true of all but `NaN`, so what computes it is still checked. */
export const isInteger = async (cx: Context, e: CallExpression, scope: Scope): Promise<Value | undefined> => {
  const read = await wholeIn(cx, e, undefined, scope);
  if (!read) return undefined;
  const { value, k } = read;
  const at = cx.where(e);
  const same = comparing(k, "eq");
  if (isRead(value) || !same) return { v: "lit", k: BOOL, value: true, at };
  return readOnce(at, read, scope, ({ value: once }) => ({ v: "op", op: same.op, args: [once, once], at }));
};
