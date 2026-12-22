/**
 * A string's length and methods: whether it starts with, ends with or holds another, the string without the white space around it, and the parts it splits into. And the string an array of them joins to.
 *
 * @module
 */
import { TypeFlags } from "typescript/async";
import type { CallExpression, Expression, PropertyAccessExpression } from "typescript/ast";
import type { K, OpName, Value } from "@bend-bridge/core";
import { type Context, isAll, kindName, type Operand, PASS_RESULT, refuseForm, type Scope } from "./context.ts";
import { STRING } from "./operators.ts";
import { plainOnly } from "./optional.ts";
import { bare, textIn } from "./syntax.ts";

/** A call of a string's `method`: the call, and the string `of` it is on, which was read before it; undefined when that was refused. */
type TextCall = { readonly e: CallExpression; readonly method: PropertyAccessExpression; readonly of: Operand | undefined; readonly scope: Scope };

type TextReader = (cx: Context, call: TextCall) => Promise<Value | undefined>;

/** `of`, read from `e`, which `method` takes; undefined when it was refused, or is a set of string literals, which Bend holds as cases and not as text. `fix` says what to write in place of one. */
const textOnly = (cx: Context, e: Expression, method: string, of: Operand | undefined, fix: string, scope: Scope): Value | undefined => {
  const plain = plainOnly(cx, e, of, scope);
  if (!plain) return undefined;
  return plain.k.k === "string" ? plain.value : cx.refuse(e, `\`${bare(e).getText()}\` is a ${kindName(plain.k)}, and \`${method}\` takes only strings`, fix);
};

const EACH_LITERAL = "compare it against each literal, with ===";

const TAKE_TEXT = "take a string in its place";

/** `s.includes(sought)` and its like, which do `op`. */
const testing = (op: OpName): TextReader => async (cx, { e, method: { expression, name: { text: method } }, of, scope }) => {
  const [sought, position] = e.arguments;
  if (!sought) return cx.refuse(e, `\`${method}\` is given nothing to look for`, `write \`s.${method}(p)\``);
  if (position) return refuseForm(cx, e, { what: `\`${method}\` with a position`, fix: "compare the whole string, without a position" });
  const text = textOnly(cx, expression, method, of, EACH_LITERAL, scope);
  const part = text && textOnly(cx, sought, method, await cx.read.operand(cx, sought, STRING, scope), EACH_LITERAL, scope);
  return part && { v: "op", op, args: [text, part], at: cx.where(e) };
};

/** `s.trim()` and its like, which do `op`. */
const trimming = (op: OpName): TextReader => (cx, { e, method, of, scope }) => {
  const text = textOnly(cx, method.expression, method.name.text, of, TAKE_TEXT, scope);
  return Promise.resolve(text && { v: "op", op, args: [text], at: cx.where(e) });
};

/** `s.split(",")`: the parts of a string between each `,`. JavaScript splits at every UTF-16 unit by an empty separator, so it has to be seen that this one isn't. */
const splitting: TextReader = (cx, { e, method, of, scope }) => {
  const [by, limit] = e.arguments;
  const written = by && textIn(by);
  const parts = (): Value | undefined => {
    if (!by) return cx.refuse(e, "`split` is given no separator, so it splits nothing", "write the separator, e.g. `s.split(\",\")`, or `[s]` for the whole string");
    if (limit) return refuseForm(cx, e, { what: "`split` with a limit", fix: "take the first parts after it, e.g. `s.split(\",\").slice(0, 2)`" });
    if (written === undefined) return refuseForm(cx, e, { what: "`split` by a separator that isn't a string literal", fix: "write the separator out, e.g. `s.split(\",\")`" });
    if (!written) return cx.refuse(e, "`split(\"\")` splits a string into UTF-16 units in JavaScript, and Bend counts characters", PASS_RESULT);
    const text = textOnly(cx, method.expression, "split", of, TAKE_TEXT, scope);
    const at = cx.where(e);
    return text && { v: "op", op: "string.split", args: [text, { v: "lit", k: STRING, value: written, at }], at };
  };
  return Promise.resolve(parts());
};

/** Refuse `e`, which reads part of a string by position. JavaScript counts those in UTF-16 units, and one can be half a character. */
export const refuseByUnits = (cx: Context, e: Expression): undefined => cx.refuse(e, `\`${bare(e).getText()}\` reads a string by UTF-16 position, and Bend has characters`, PASS_RESULT);

/** A method that takes positions. */
const byUnits: TextReader = (cx, { e, of }) => Promise.resolve(of && refuseByUnits(cx, e));

/** A method whose answer depends on Unicode's tables or on the locale. */
const byLocale: TextReader = (cx, { e, method, of }) => Promise.resolve(of && cx.refuse(e, `${method.name.text} follows Unicode and locale rules Bend has no copy of`, PASS_RESULT));

/** How each method of a string is read, by its name, those with a refusal of their own included. A new method adds a row. */
const METHODS: ReadonlyMap<string, TextReader> = new Map<string, TextReader>([
  ["startsWith", testing("string.starts_with")],
  ["endsWith", testing("string.ends_with")],
  ["includes", testing("string.includes")],
  ["trim", trimming("string.trim")],
  ["trimStart", trimming("string.trim_start")],
  ["trimEnd", trimming("string.trim_end")],
  ["split", splitting],
  ...["at", "charAt", "charCodeAt", "codePointAt", "slice", "substring", "substr"].map((name) => [name, byUnits] as const),
  ["toUpperCase", byLocale],
  ["toLowerCase", byLocale],
  ["localeCompare", byLocale],
]);

/** How a call of `method` is read, when that is a string's and has a row in {@link METHODS}. The string may be absent. */
export const textMethodOf = async (cx: Context, method: PropertyAccessExpression): Promise<TextReader | undefined> => {
  const reader = METHODS.get(method.name.text);
  return reader && (await isAll(cx, method.expression, TypeFlags.StringLike)) ? reader : undefined;
};

/** `s.length`, which `e` writes, on the string `of`: how many UTF-16 units it has, in Bend too. */
export const lengthOfText = (cx: Context, e: PropertyAccessExpression, of: Operand, scope: Scope): Value | undefined => {
  const text = textOnly(cx, e.expression, "length", of, TAKE_TEXT, scope);
  return text && { v: "op", op: "string.length", args: [text], at: cx.where(e) };
};

/** `xs.join(between)`, on `list`, whose items are of type `k`. With nothing `between`, JavaScript puts a comma there. */
export const textsJoined = async (cx: Context, e: CallExpression, list: Value, k: K, scope: Scope): Promise<Value | undefined> => {
  if (k.k !== "string") return refuseForm(cx, e, { what: "join on an array that isn't of strings", fix: "map each item to a string first" });
  const at = cx.where(e);
  const [written] = e.arguments;
  const between: Value | undefined = written ? textOnly(cx, written, "join", await cx.read.operand(cx, written, STRING, scope), "write the separator as a string literal, or take a string", scope) : { v: "lit", k: STRING, value: ",", at };
  return between && { v: "op", op: "string.join", args: [list, between], at };
};
