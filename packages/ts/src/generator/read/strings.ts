/**
 * A string's length, characters and methods: whether it starts with, ends with or holds another, the string without the white space around it or without what it is known to start or end with, with others after it or with one text in place of another, and the parts it splits into. And the string an array of them joins to.
 *
 * @module
 */
import { TypeFlags } from "typescript/async";
import { SyntaxKind } from "typescript/ast";
import type { CallExpression, Expression, PropertyAccessExpression } from "typescript/ast";
import { isBinaryExpression, isIdentifier, isNumericLiteral, isOptionalChain, isPrefixUnaryExpression, isPropertyAccessExpression } from "typescript/ast/is";
import type { K, OpName, Value } from "@bend-bridge/core";
import { constantIn, textOf } from "./constants.ts";
import { type Affix, type Context, isAll, kindName, nameIn, NAT, type Operand, PASS_RESULT, refuseForm, type Scope } from "./context.ts";
import { openedIn, sameRead } from "./narrowing.ts";
import { pickedBy, related, STRING, textRead } from "./operators.ts";
import { natIn, plainOnly } from "./optional.ts";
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

/** The count that `e`, the first argument of `method`, gives. */
const timesIn = (cx: Context, e: Expression, method: string, scope: Scope): Promise<Value | undefined> =>
  natIn(cx, e, scope, (text, k) => [`\`${text}\` is a ${kindName(k)}, and \`${method}\` counts by a Nat`, "pass a whole number that is not negative"]);

/** `s.repeat(n)`: the string written `n` times over. */
const repeating: TextReader = async (cx, { e, method: { expression }, of, scope }) => {
  const [count, ...more] = e.arguments;
  if (!count || more.length) return cx.refuse(e, `\`repeat\` is translated only with one argument, and it is given ${e.arguments.length}`, "write `s.repeat(n)`");
  const text = textOnly(cx, expression, "repeat", of, TAKE_TEXT, scope);
  const times = text && (await timesIn(cx, count, "repeat", scope));
  return times && { v: "op", op: "string.repeat", args: [text, times], at: cx.where(e) };
};

/** `s.padStart(n, "0")` or `s.padEnd(n, "0")`: the string with as many of the one character `at` that end as make it `n` long, which is none where it is that long already. */
const padding = (end: Affix["end"]): TextReader => async (cx, { e, method: { expression, name: { text: method } }, of, scope }) => {
  const [size, fill, ...more] = e.arguments;
  if (!size || more.length) return cx.refuse(e, `\`${method}\` is translated only with a length and a character, and it is given ${e.arguments.length} argument(s)`, `write \`s.${method}(n, "0")\``);
  const unit = fill ? textIn(fill) : " ";
  if (unit?.length !== 1) return cx.refuse(e, "padding with more than one character cuts the last copy by UTF-16 position", "pad with one character");
  const text = textOnly(cx, expression, method, of, TAKE_TEXT, scope);
  const wanted = text && (await timesIn(cx, size, method, scope));
  if (!wanted) return undefined;
  const at = cx.where(e);
  const has: Value = { v: "op", op: "string.length", args: [text], at };
  const short = related(cx, e, ">=", "ge", [{ value: wanted, k: NAT }, { value: has, k: NAT }]);
  if (!short) return undefined;
  const missing = pickedBy(cx, e, short, [{ value: { v: "op", op: "nat.sub", args: [wanted, has], at }, k: NAT }, { value: { v: "lit", k: NAT, value: 0, at }, k: NAT }]);
  const pad: Value = { v: "op", op: "string.repeat", args: [{ v: "lit", k: STRING, value: unit, at }, missing], at };
  return { v: "op", op: "string.concat", args: end === "start" ? [pad, text] : [text, pad], at };
};

/** `s.split(",")`: the parts of a string between each `,`. JavaScript splits at every UTF-16 unit by an empty separator, so it has to be seen that this one isn't. */
const splitting: TextReader = (cx, { e, method, of, scope }) => {
  const [by, limit] = e.arguments;
  const written = by && textIn(by);
  const parts = (): Value | undefined => {
    if (!by) return cx.refuse(e, "`split` is given no separator, so it splits nothing", "write the separator, e.g. `s.split(\",\")`, or `[s]` for the whole string");
    if (limit) return refuseForm(cx, e, { what: "`split` with a limit", fix: "take the first parts after it, e.g. `s.split(\",\").slice(0, 2)`" });
    if (written === undefined) return refuseForm(cx, e, { what: "`split` by a separator that isn't a string literal", fix: "write the separator out, e.g. `s.split(\",\")`" });
    if (!written) return cx.refuse(e, "`split(\"\")` splits a string into UTF-16 units in JavaScript, and Bend counts characters", `write \`[...${bare(method.expression).getText()}]\`, which gives whole characters`);
    const text = textOnly(cx, method.expression, "split", of, TAKE_TEXT, scope);
    const at = cx.where(e);
    return text && { v: "op", op: "string.split", args: [text, { v: "lit", k: STRING, value: written, at }], at };
  };
  return Promise.resolve(parts());
};

/** `a.concat(b, c)`: what `a + b + c` joins. */
const appending: TextReader = async (cx, { e, method, of, scope }) => {
  const at = cx.where(e);
  let joined = textOnly(cx, method.expression, "concat", of, TAKE_TEXT, scope);
  for (const argument of e.arguments) {
    const part = joined && (await textRead(cx, argument, scope));
    if (!joined || !part) return undefined;
    joined = { v: "op", op: "string.concat", args: [joined, part], at };
  }
  return joined;
};

/** `s.replaceAll("-", "_")` or `s.replace("-", "_")`, which do `op`. JavaScript finds an empty text inside a character too, and reads `$&` and its like in what it puts in, so it has to be seen that there is neither. */
const replacing = (op: OpName): TextReader => async (cx, { e, method: { expression, name: { text: method } }, of, scope }) => {
  const [from, to, ...more] = e.arguments;
  const example = `\`s.${method}("-", "_")\``;
  if (!from || !to || more.length) return cx.refuse(e, `\`${method}\` is translated only with two arguments, and it is given ${e.arguments.length}`, `write ${example}`);
  const sought = await textOf(cx, from);
  if (sought === undefined) return refuseForm(cx, from, { what: `\`${method}\` of what isn't a string literal`, fix: `write the text to replace out, e.g. ${example}: JavaScript finds an empty one inside a character too` });
  if (!sought) return cx.refuse(from, `\`${method}\` finds an empty text by UTF-16 position, and Bend has characters`, `write the text to replace, e.g. ${example}`);
  const put = await textOf(cx, to);
  if (put === undefined || put.includes("$")) {
    const WHY = `JavaScript reads \`$&\` and its like in what \`${method}\` puts in`;
    const parts = `${expression.getText()}.split(${from.getText()}).join(${to.getText()})`;
    const what = `\`${method}\` by ${put === undefined ? "what isn't a string literal" : "a text with a `$` in it"}`;
    return refuseForm(cx, to, { what, fix: op === "string.replace_all" ? `write \`${parts}\`: ${WHY}` : `write a string literal with no \`$\` in it: ${WHY}` });
  }
  const text = textOnly(cx, expression, method, of, TAKE_TEXT, scope);
  const at = cx.where(e);
  return text && { v: "op", op, args: [text, { v: "lit", k: STRING, value: sought, at }, { v: "lit", k: STRING, value: put, at }], at };
};

/** `s.indexOf(x)` or `s.lastIndexOf(x)`, as a number. A comparison that asks only whether there is one is read before it. */
const placing: TextReader = (cx, { e, method, of }) =>
  Promise.resolve(of && cx.refuse(e, `\`${bare(e).getText()}\` gives a position in UTF-16 units, and Bend has characters`, `ask only whether it is there, with \`${method.expression.getText()}.includes(...)\`, or ${PASS_RESULT}`));

/** The characters of the string `text`, which `e` writes, each as a string: what `[...s]` and `Array.from(s)` give. */
export const charactersOf = (cx: Context, e: Expression, text: Value): Value => ({ v: "op", op: "string.chars", args: [text], at: cx.where(e) });

/** Refuse `e`, which reads part of a string by position. JavaScript counts those in UTF-16 units, and one can be half a character. */
export const refuseByUnits = (cx: Context, e: Expression, fix = PASS_RESULT): undefined => cx.refuse(e, `\`${bare(e).getText()}\` reads a string by UTF-16 position, and Bend has characters`, fix);

/** A method that takes positions. */
const byUnits: TextReader = (cx, { e, of }) => Promise.resolve(of && refuseByUnits(cx, e));

/** How many UTF-16 units `e` writes: a number, or the `length` of a text, each written out or named by a constant. Undefined for any other expression. */
const unitsIn = async (cx: Context, e: Expression): Promise<number | undefined> => {
  const read = bare(e);
  if (isPropertyAccessExpression(read) && read.name.text === "length" && !isOptionalChain(read)) return (await textOf(cx, read.expression))?.length;
  const written = bare((await constantIn(cx, read))?.literal ?? read);
  return isNumericLiteral(written) ? Number(written.text) : undefined;
};

/** What a `slice` cuts off a string: so many UTF-16 `units` at one `end`. */
type Cut = Pick<Affix, "end"> & { readonly units: number };

/** Whether `e` reads the length of the string `of`. */
const isLengthOf = async (cx: Context, e: Expression, of: Value, scope: Scope): Promise<boolean> => {
  const read = bare(e);
  const on = isPropertyAccessExpression(read) && read.name.text === "length" ? bare(read.expression) : undefined;
  const name = on && isIdentifier(on) ? await nameIn(cx, on, scope) : undefined;
  return name !== undefined && sameRead(openedIn(scope, { v: "var", name, at: of.at }), of);
};

/** What a call of `method` that keeps `of` from its start to the position `to` cuts off its end: `s.length - n`, or for `slice` also `-n`. */
const cutBefore = async (cx: Context, to: Expression, method: string, of: Value, scope: Scope): Promise<Cut | undefined> => {
  const stop = bare(to);
  if (isBinaryExpression(stop) && stop.operatorToken.kind === SyntaxKind.MinusToken && (await isLengthOf(cx, stop.left, of, scope))) {
    const units = await unitsIn(cx, stop.right);
    return units === undefined ? undefined : { end: "end", units };
  }
  // `substring` takes a negative position as 0, and -0 is the start of the string and not its end.
  if (method !== "slice" || !isPrefixUnaryExpression(stop) || stop.operator !== SyntaxKind.MinusToken) return undefined;
  const units = await unitsIn(cx, stop.operand);
  return units ? { end: "end", units } : undefined;
};

/** What the call `e` of `method` cuts off one end of the string `of`; undefined when it does anything else. */
const cutIn = async (cx: Context, { arguments: positions }: CallExpression, method: string, of: Value, scope: Scope): Promise<Cut | undefined> => {
  const [from, to, ...others] = positions;
  const units = from && !others.length ? await unitsIn(cx, from) : undefined;
  if (units === undefined) return undefined;
  if (!to) return { end: "start", units };
  return units === 0 ? cutBefore(cx, to, method, of, scope) : undefined;
};

/** The operation that drops what a string is known to have at each end. */
const DROPS: Readonly<Record<Affix["end"], OpName>> = { start: "string.drop_start", end: "string.drop_end" };

/** `s.slice(1)` and its like, where `s` is a variable known to start or end with a text of the length it cuts: the string without that. What is cut is whole characters there, and any other cut can go through one. */
const slicing: TextReader = async (cx, { e, method: { expression, name: { text: method } }, of, scope }) => {
  if (!of) return undefined;
  const { value } = of;
  const cut = value.v === "var" ? await cutIn(cx, e, method, value, scope) : undefined;
  const known = cut && scope.affixes.find((affix) => value.v === "var" && affix.of === value.name && affix.end === cut.end && affix.text.length === cut.units);
  if (!known) return refuseByUnits(cx, e, 'test s.startsWith("...") first and slice by that length, or compute it outside');
  const text = textOnly(cx, expression, method, of, TAKE_TEXT, scope);
  const at = cx.where(e);
  return text && { v: "op", op: DROPS[known.end], args: [text, { v: "lit", k: STRING, value: known.text, at }], at };
};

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
  ["concat", appending],
  ["replaceAll", replacing("string.replace_all")],
  ["replace", replacing("string.replace_first")],
  ["indexOf", placing],
  ["lastIndexOf", placing],
  ["repeat", repeating],
  ["padStart", padding("start")],
  ["padEnd", padding("end")],
  ...["at", "charAt", "charCodeAt", "codePointAt", "substr"].map((name) => [name, byUnits] as const),
  ["slice", slicing],
  ["substring", slicing],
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
