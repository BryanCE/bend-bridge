/**
 * Calls to host values: of a function of the app's, of `Math`'s, of `String`, or of a method of an array, a string, a number, a `Map` or a local `Set`.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { BinaryExpression, CallExpression, Expression } from "typescript/ast";
import { isBinaryExpression, isIdentifier, isPropertyAccessExpression } from "typescript/ast/is";
import type { K, Value } from "@bend-bridge/core";
import { isOnArray, onlyArgument } from "./arrays.ts";
import { type Advice, type Arithmetic, type Context, type Found, isGlobal, type Param, refuseForm, type Refusal, type Scope, type Signature } from "./context.ts";
import { instanceAt } from "./instances.ts";
import { isOnMap, listed, listingNamed, mapCall } from "./maps.ts";
import { isOnNumber, numberCall, PARSERS } from "./numbers.ts";
import { textRead } from "./operators.ts";
import { absentIn, OPTIONAL_CALL, plainOnly, refuseOptional } from "./optional.ts";
import { calleeOf, signatureOf } from "./select.ts";
import { isOnSet, newSetIn, setCall, setNamed, setUnheld } from "./sets.ts";
import { textMethodOf } from "./strings.ts";
import { bare, methodIn } from "./syntax.ts";

/** The `a / b` that is all a call is given; undefined for any other call. */
const divisionIn = ({ arguments: [only, ...rest] }: CallExpression): BinaryExpression | undefined => {
  const division = only && !rest.length ? bare(only) : undefined;
  return division && isBinaryExpression(division) && division.operatorToken.kind === SyntaxKind.SlashToken ? division : undefined;
};

/** The function of JavaScript's own `owner` that a call calls; undefined for any other call. */
const functionOf = async (cx: Context, owner: "Math" | "Object" | "Number" | "Array", { expression }: CallExpression): Promise<string | undefined> =>
  isPropertyAccessExpression(expression) && isIdentifier(expression.expression) && (await isGlobal(cx, expression.expression, owner)) ? expression.name.text : undefined;

/** Whether a call calls JavaScript's own function `name`, and not one the app declares. */
const callsGlobal = async (cx: Context, { expression }: CallExpression, name: string): Promise<boolean> => isIdentifier(expression) && expression.text === name && (await isGlobal(cx, expression, name));

/** The refusal of the call `e`, where it reads text as a number: `parseInt(s)`, or `Number.parseInt(s)`. */
const parserIn = async (cx: Context, e: CallExpression): Promise<Refusal | undefined> => {
  for (const [name, refusal] of PARSERS) if (await callsGlobal(cx, e, name)) return refusal;
  return PARSERS.get((await functionOf(cx, "Number", e)) ?? "");
};

/** Refuse the call `e`, of what is no function of the app's. */
export const refuseCall = async (cx: Context, e: CallExpression): Promise<undefined> => {
  const known = await parserIn(cx, e);
  return known ? refuseForm(cx, e, known) : cx.refuse(e, `\`${e.expression.getText()}\` isn't a function bend-ts translates`, "call a named function declared at the top level of one of your files, or compute the value outside the proven function and pass it in");
};

/** `Math.abs(x)`: an Int without its sign. A Nat has none, so it is `x` itself. */
const absolute = async (cx: Context, e: CallExpression, scope: Scope): Promise<Value | undefined> => {
  const [only, ...more] = e.arguments;
  if (!only || more.length) return refuseCall(cx, e);
  const read = plainOnly(cx, only, await cx.read.operand(cx, only, undefined, scope), scope);
  if (!read) return undefined;
  const { value, k } = read;
  if (k.k === "num" && k.bend === "Nat") return value;
  return k.k === "num" && k.bend === "Int" ? { v: "op", op: "int.abs", args: [value], at: cx.where(e) } : refuseCall(cx, e);
};

/** The division that each function of `Math`'s makes of the `a / b` it is given, by its name. A Nat has no sign, so `trunc` rounds it as `floor` does. */
const ROUNDINGS: ReadonlyMap<string, Arithmetic> = new Map([
  ["floor", "div"],
  ["trunc", "div"],
  ["ceil", "div_ceil"],
]);

/** Why `Math.round` of a division is refused. */
const HALF_ROUNDED: Advice = ["Math.round(a / b) can differ from whole-number rounding for large numbers", "round with whole numbers: Math.floor((2 * a + b) / (2 * b))"];

/** The call `e` of `Math`'s function `name`. */
const mathCall = async (cx: Context, e: CallExpression, name: string, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (name === "min" || name === "max") return cx.read.extreme(cx, e, name, scope);
  if (name === "abs") return absolute(cx, e, scope);
  const division = divisionIn(e);
  const rounding = ROUNDINGS.get(name);
  if (division && rounding) return cx.read.calculated(cx, division, rounding, want, scope, true);
  return division && name === "round" ? cx.refuse(e, ...HALF_ROUNDED) : refuseCall(cx, e);
};

/** `String(x)`: the text of a number, or a string as it is. */
const stringOf = async (cx: Context, e: CallExpression, scope: Scope): Promise<Value | undefined> => {
  const only = onlyArgument(cx, e, "write `String(n)`");
  return only && textRead(cx, only, scope);
};

/** `Array.from(seen)`: the items of a local `Set`, as `[...seen]` gives them. */
const arrayFrom = async (cx: Context, e: CallExpression, scope: Scope): Promise<Value | undefined> => {
  const [from, ...more] = e.arguments;
  const set = from && (await setNamed(cx, from, scope));
  if (set && !more.length) return set.list;
  if (set) return refuseForm(cx, e, { what: "`Array.from` with a callback", fix: `write \`[...${from.getText()}].map((x) => ...)\`` });
  return from && (await newSetIn(cx, from)) ? cx.refuse(from, ...setUnheld(from)) : refuseCall(cx, e);
};

/** Argument `a`, for parameter `param`. JavaScript puts a default in the place of `undefined`, and Bend doesn't, so one that may be `undefined` is refused there. */
const argumentIn = async (cx: Context, a: Expression, { name, k, leftOut }: Param, scope: Scope): Promise<Value | undefined> => {
  if (leftOut?.by !== "default") return cx.read.value(cx, a, k, scope);
  if ((await absentIn(cx, a)) === "undefined") return cx.refuse(a, `\`undefined\` is passed for ${name.getText()}, and JavaScript takes its default there`, "leave the argument out, or pass a value");
  const v = await cx.read.value(cx, a, k, scope);
  const read = v && (k.k === "maybe" ? await cx.read.kindOf(cx, v, a, scope) : k);
  return read?.k === "maybe" && read.style !== "null" ? refuseOptional(cx, a, read, scope) : v;
};

/** What `e` passes for each parameter of the function it calls: the argument it writes, or what stands for one it leaves out. */
const argumentsOf = async (cx: Context, e: CallExpression, { params }: Signature, scope: Scope): Promise<readonly Value[] | undefined> => {
  const args: Value[] = [];
  for (const [i, param] of params.entries()) {
    const a = e.arguments[i];
    if (!a && !param.leftOut) return cx.refuse(e, `this call leaves out ${param.name.getText()}, which has no default`, "pass a value for it");
    const v = a ? await argumentIn(cx, a, param, scope) : param.leftOut && { ...param.leftOut.value, at: cx.where(e) };
    if (!v) return undefined;
    args.push(v);
  }
  return args;
};

/** The function that `e`, a call of `callee`, runs: `callee`, or the instance of it for the types used here. One the app didn't select is a helper from here on. */
const functionCalled = async (cx: Context, e: CallExpression, callee: Found & { readonly is: "selected" | "unselected" }, scope: Scope): Promise<Found | undefined> => {
  const isSelected = callee.is === "selected";
  if (callee.written.fn.typeParameters?.length) return instanceAt(cx, e, callee, isSelected ? cx.instances : cx.helpers, scope);
  if (!isSelected && !cx.helpers.has(callee.target.id)) cx.helpers.set(callee.target.id, callee);
  return callee;
};

/** A call: of an array's, a string's, a number's, a `Map`'s or a local `Set`'s method, of `Math`'s, of `String`, of what lists a record, or of a function of the app's. */
export const called = async (cx: Context, e: CallExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const at = cx.where(e);
  if (e.questionDotToken) return refuseForm(cx, e, OPTIONAL_CALL);
  const method = methodIn(e);
  if (method && (await isOnArray(cx, method))) return cx.read.overArray(cx, e, method, want, scope);
  const onText = method && (await textMethodOf(cx, method));
  if (onText) return onText(cx, { e, method, of: await cx.read.operand(cx, method.expression, undefined, scope), scope });
  if (method && (await isOnMap(cx, method))) return mapCall(cx, e, method, await cx.read.operand(cx, method.expression, undefined, scope), scope);
  if (method && (await isOnSet(cx, method))) return setCall(cx, e, method, scope);
  if (method && (await isOnNumber(cx, method))) return numberCall(cx, e, method, await cx.read.operand(cx, method.expression, undefined, scope), scope);
  if (await callsGlobal(cx, e, "String")) return stringOf(cx, e, scope);
  const math = await functionOf(cx, "Math", e);
  if (math !== undefined) return mathCall(cx, e, math, want, scope);
  if ((await functionOf(cx, "Array", e)) === "from") return arrayFrom(cx, e, scope);
  const listing = listingNamed(await functionOf(cx, "Object", e));
  if (listing) return listed(cx, e, listing, scope);
  const callee = await calleeOf(cx, e);
  if (!callee) return refuseCall(cx, e);
  if (callee.is === "package") return cx.refuse(e, `${e.expression.getText()} comes from ${callee.name}, which bend-ts doesn't read`, "call it outside the proven function and pass its result in");
  const t = callee.target;
  if (callee.is === "unselected" && scope.law !== undefined) {
    const file = cx.show(t.file);
    return cx.refuse(e, `law ${scope.law} calls ${t.name}, which isn't selected for proving`, `add @${cx.tag} above ${t.name} in ${file}, or list ${file} under "prove" in bend-ts.json`);
  }
  const f = await functionCalled(cx, e, callee, scope);
  const signature = f && (await signatureOf(cx, f));
  const args = signature && (await argumentsOf(cx, e, signature, scope));
  return args && { v: "call", fn: f.target.id, args, at };
};
