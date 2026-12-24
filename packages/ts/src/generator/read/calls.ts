/**
 * Calls to host values: of a function of the app's, by a call or by its name as a callback, of an arrow a local holds, of `Math`'s, of `String`, or of a method of an array, a string, a number, a `Map` or a local `Set`.
 *
 * @module
 */
import { TypeFlags } from "typescript/async";
import { SyntaxKind } from "typescript/ast";
import type { BindingName, CallExpression, Expression, Identifier, Node, ParameterDeclaration } from "typescript/ast";
import { isArrowFunction, isBinaryExpression, isCallExpression, isConditionalExpression, isIdentifier, isOptionalChain } from "typescript/ast/is";
import type { K, Value } from "@bend-bridge/core";
import { calledInPlace, functionAmong, functionValue, heldBy, scopeOfHeld, timesRead } from "./callbacks.ts";
import { type Context, type Found, functionOf, type Held, heldKind, isAll, isGlobal, kindName, onlyArgument, type Operand, type Param, type Refusal, refuseForm, type Scope, type Signature } from "./context.ts";
import { instanceAt } from "./instances.ts";
import { listed, listingNamed, mapCall } from "./maps.ts";
import { readOnce } from "./narrowing.ts";
import { isInteger, mathCall, numberCall, PARSERS } from "./numbers.ts";
import { notTranslated, textRead } from "./operators.ts";
import { absentIn, forPlace, lifted, misplaced, OPTIONAL_CALL, refuseOptional } from "./optional.ts";
import { givenInPlace } from "./patterns.ts";
import { isOnArray, isOnMap, isOnNumber, isOnSet } from "./receivers.ts";
import { calleeOf, isGeneric, signatureOf } from "./select.ts";
import { filledIn, fromLength, unfilled } from "./series.ts";
import { newSetIn, setCall, setItems, setNamed } from "./sets.ts";
import { charactersOf, textMethodOf } from "./strings.ts";
import { methodIn } from "./syntax.ts";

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
  return known ? refuseForm(cx, e, known) : cx.refuse(e, ...notTranslated(e));
};

/** `String(x)`: the text of a number, or a string as it is. */
const stringOf = async (cx: Context, e: CallExpression, scope: Scope): Promise<Value | undefined> => {
  const only = onlyArgument(cx, e, "write `String(n)`");
  return only && textRead(cx, only, scope);
};

/** `Array.from(seen)` or `Array.from(name)`: the items of a local `Set` or of a new one, or the characters of a string, as `[...seen]` and `[...name]` give them; or an array made {@link fromLength}. */
const arrayFrom = async (cx: Context, e: CallExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const counted = fromLength(cx, e, want, scope);
  if (counted) return counted;
  const [from, ...more] = e.arguments;
  const made = from && (await newSetIn(cx, from));
  const set = from && (await setNamed(cx, from, scope));
  const isText = from !== undefined && !set && !made && (await isAll(cx, from, TypeFlags.StringLike));
  if (set && !more.length) return set.list;
  if (made && !more.length) return (await setItems(cx, made, scope))?.list;
  if (isText && !more.length) {
    const text = await textRead(cx, from, scope);
    return text && charactersOf(cx, e, text);
  }
  if (set || made || isText) return refuseForm(cx, e, { what: "`Array.from` with a callback", fix: `write \`[...${from.getText()}].map((x) => ...)\`` });
  return refuseCall(cx, e);
};

/** `structuredClone(x)`: `x` itself, since nothing tells a value from a copy of it but a change in place, which is refused where anything else holds the value. */
const cloned = async (cx: Context, e: CallExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const only = onlyArgument(cx, e, "write `structuredClone(x)`");
  return only && (await cx.read.operand(cx, only, want, scope))?.value;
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

/** A function of the app's, and whether the app selected it. */
type AppFunction = Found & { readonly is: "selected" | "unselected" };

/** `callee`, which `named` names in `e`, where that can use it: refused for a package's function, and in a law for one that isn't selected. */
const usable = (cx: Context, e: Expression, named: Expression, callee: NonNullable<Awaited<ReturnType<typeof calleeOf>>>, scope: Scope): AppFunction | undefined => {
  if (callee.is === "package") return cx.refuse(e, `${named.getText()} comes from ${callee.name}, which bend-ts doesn't read`, "call it outside the proven function and pass its result in");
  if (callee.is === "selected" || scope.law === undefined) return callee;
  const { name, file: path } = callee.target;
  const file = cx.show(path);
  return cx.refuse(e, `law ${scope.law} calls ${name}, which isn't selected for proving`, `add @${cx.tag} above ${name} in ${file}, or list ${file} under "prove" in bend-ts.json`);
};

/** `callee`, which has no type parameters. One the app didn't select is a helper from here on. */
const reached = (cx: Context, callee: AppFunction): Found => {
  if (callee.is === "unselected" && !cx.helpers.has(callee.target.id)) cx.helpers.set(callee.target.id, callee);
  return callee;
};

/** The function that `e`, a call of `callee`, runs: `callee`, or the instance of it for the types used here. */
const functionCalled = async (cx: Context, e: CallExpression, callee: AppFunction, scope: Scope): Promise<Found | undefined> =>
  isGeneric(callee) ? instanceAt(cx, e, callee, callee.is === "selected" ? cx.instances : cx.helpers, scope) : reached(cx, callee);

/** The parameters that the function of the app's which `e` names declares; undefined when it names none. */
export const declaredBy = async (cx: Context, e: Expression): Promise<readonly ParameterDeclaration[] | undefined> => {
  const callee = await calleeOf(cx, { expression: e });
  return callee && callee.is !== "package" ? [...callee.written.fn.parameters] : undefined;
};

/** The variable `name`, which an array's method gives the function that `e` names, for its parameter `param`. */
const givenTo = (cx: Context, e: Identifier, name: string, { name: to, k: want, leftOut }: Param, scope: Scope): Value | undefined => {
  const k = heldKind(scope, name);
  const read = k && forPlace(cx, e, { value: { v: "var", name, at: cx.where(e) }, k }, want, scope);
  if (!read) return undefined;
  if (leftOut?.by === "default" && read.k.k === "maybe" && read.k.style !== "null")
    return cx.refuse(e, `\`${e.text}\` is given a ${kindName(read.k)} for ${to.getText()}, and JavaScript takes its default for undefined`, `write (x) => ${e.text}(x), with a test for undefined before the call`);
  const placed = lifted(cx, read, want);
  const why = misplaced(cx, to.getText(), placed, want);
  return why ? cx.refuse(e, ...why) : placed.value;
};

/** The call of the top-level function that `e` names on the variables `names`, where `e` is passed to an array's method. */
export const calledByName = async (cx: Context, e: Identifier, names: readonly string[], scope: Scope): Promise<Value | undefined> => {
  const callee = await calleeOf(cx, { expression: e });
  const f = callee && usable(cx, e, e, callee, scope);
  if (!f) return undefined;
  if (isGeneric(f)) return refuseForm(cx, e, { what: `a generic function passed by name (\`${e.text}\`)`, fix: `write (x) => ${e.text}(x)` });
  const signature = await signatureOf(cx, reached(cx, f));
  const args: Value[] = [];
  for (const [i, param] of (signature?.params ?? []).entries()) {
    const name = names[i];
    const v = name === undefined ? undefined : givenTo(cx, e, name, param, scope);
    if (!v) return undefined;
    args.push(v);
  }
  return signature && { v: "call", fn: f.target.id, args, at: cx.where(e) };
};

/** The operators whose right side runs only for some values of the left. */
const CHOOSING: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.AmpersandAmpersandToken, SyntaxKind.BarBarToken, SyntaxKind.QuestionQuestionToken]);

/** The parts of `n` that JavaScript runs only on some paths, or once for each item. */
const sometimesIn = (n: Node): readonly Node[] => {
  if (isArrowFunction(n)) return [n];
  if (isConditionalExpression(n)) return [...sometimesIn(n.condition), n.whenTrue, n.whenFalse];
  if (isBinaryExpression(n) && CHOOSING.has(n.operatorToken.kind)) return [...sometimesIn(n.left), n.right];
  if (isCallExpression(n) && isOptionalChain(n)) return [...sometimesIn(n.expression), ...n.arguments];
  const found: Node[] = [];
  n.forEachChild((part) => void found.push(...sometimesIn(part)));
  return found;
};

/** Whether `body`, that of a function, reads the parameter `to` once whenever it runs, so an argument can be computed in that place. */
const isReadInPlace = async (cx: Context, body: Node, to: BindingName): Promise<boolean> => {
  if (!isIdentifier(to) || (await timesRead(cx, body, to)) !== 1) return false;
  for (const part of sometimesIn(body)) if ((await timesRead(cx, part, to)) > 0) return false;
  return true;
};

/** `f(args)`, where `f` is a local that holds the arrow function `held`: its body, read here ({@link Held}). An argument is read in the place of its parameter where the body always reads that once, and else before the body ({@link readOnce}). */
const heldCalled = async (cx: Context, e: CallExpression, held: Held, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const { arrow } = held;
  const within = await scopeOfHeld(cx, held, e.expression, scope);
  if ("what" in within) return refuseForm(cx, e, within);
  const body = calledInPlace(arrow);
  if ("what" in body) return refuseForm(cx, e, body);
  const name = held.declared.name.getText();
  const given = [...arrow.parameters];
  /** The body, where each parameter before number `i` has its argument, once those from `i` on have theirs. */
  const from = async (i: number, inside: Scope): Promise<Value | undefined> => {
    const p = given[i];
    if (!p) {
      if (!arrow.type) return (await cx.read.operand(cx, body.gives, want, inside))?.value;
      const ret = await cx.kindAt(arrow.type, `${name}'s result`, `\`${name}\``, { owner: name, part: "result" });
      return ret && cx.read.value(cx, body.gives, ret, inside);
    }
    const a = e.arguments[i];
    const part = p.name.getText();
    if (!a) return cx.refuse(e, `this call leaves out ${part}, which has no default`, "pass a value for it");
    const k = await cx.kindAt(p.type ?? p, `parameter ${part}`, `\`${name}\``, { owner: name, part });
    const value = k && (await cx.read.value(cx, a, k, scope));
    if (!value) return undefined;
    const then = async (of: Operand, here: Scope): Promise<Value | undefined> => {
      const next = await givenInPlace(cx, p.name, of, here);
      return next && from(i + 1, next);
    };
    return (await isReadInPlace(cx, body.gives, p.name)) ? then({ value, k }, inside) : readOnce(cx.where(a), { value, k }, inside, then, isIdentifier(p.name) ? part : undefined);
  };
  return from(0, within);
};

/** A call: of an array's, a string's, a number's, a `Map`'s or a local `Set`'s method, of `Math`'s, of `String`, of what lists a record, or of a function of the app's. */
export const called = async (cx: Context, e: CallExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const at = cx.where(e);
  if (e.questionDotToken) return refuseForm(cx, e, OPTIONAL_CALL);
  const filled = await filledIn(cx, e);
  if (filled) return filled(want, scope);
  const unmade = await unfilled(cx, e);
  if (unmade) return unmade();
  const method = methodIn(e);
  if (method && (await isOnArray(cx, method))) return cx.read.overArray(cx, e, method, want, scope);
  const onText = method && (await textMethodOf(cx, method));
  if (onText) return onText(cx, { e, method, of: await cx.read.operand(cx, method.expression, undefined, scope), scope });
  if (method && (await isOnMap(cx, method))) return mapCall(cx, e, method, await cx.read.operand(cx, method.expression, undefined, scope), scope);
  if (method && (await isOnSet(cx, method))) return setCall(cx, e, method, scope);
  if (method && (await isOnNumber(cx, method))) return numberCall(cx, e, method, await cx.read.operand(cx, method.expression, undefined, scope), scope);
  if (await callsGlobal(cx, e, "String")) return stringOf(cx, e, scope);
  if (await callsGlobal(cx, e, "structuredClone")) return cloned(cx, e, want, scope);
  const math = await functionOf(cx, "Math", e);
  if (math !== undefined) return mathCall(cx, e, math, want, scope);
  if ((await functionOf(cx, "Number", e)) === "isInteger") return isInteger(cx, e, scope);
  if ((await functionOf(cx, "Array", e)) === "from") return arrayFrom(cx, e, want, scope);
  const listing = listingNamed(await functionOf(cx, "Object", e));
  if (listing) return listed(cx, e, listing, scope);
  const held = await heldBy(cx, e.expression, scope);
  if (held) return heldCalled(cx, e, held, want, scope);
  const passed = await functionAmong(cx, [...e.arguments], scope);
  if (passed) return refuseForm(cx, passed, functionValue(passed));
  const callee = await calleeOf(cx, e);
  if (!callee) return refuseCall(cx, e);
  const app = usable(cx, e, e.expression, callee, scope);
  const f = app && (await functionCalled(cx, e, app, scope));
  const signature = f && (await signatureOf(cx, f));
  const args = signature && (await argumentsOf(cx, e, signature, scope));
  return args && { v: "call", fn: f.target.id, args, at };
};
