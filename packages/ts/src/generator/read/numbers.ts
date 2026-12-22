/**
 * A number's methods: its text, and why any other is refused. And the functions that read text as a number, which are all refused.
 *
 * @module
 */
import { TypeFlags } from "typescript/async";
import type { CallExpression, PropertyAccessExpression } from "typescript/ast";
import type { Value } from "@bend-bridge/core";
import { type Context, isAll, type Operand, refuseForm, type Refusal, type Scope } from "./context.ts";
import { asText, CONVERT_OUTSIDE } from "./operators.ts";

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
