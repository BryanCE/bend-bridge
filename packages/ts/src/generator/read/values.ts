/**
 * Expressions to host values: the dispatcher, names, constants, single literals and `?:`, and the type of any value read. Object and array literals are in literals.ts, calls in calls.ts, fields and `?.` chains in fields.ts, operators in operators.ts, array methods and positions in arrays.ts, maps by key in maps.ts, and string methods in strings.ts.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { ConditionalExpression, Expression, Identifier } from "typescript/ast";
import { isArrayLiteralExpression, isBinaryExpression, isCallExpression, isConditionalExpression, isElementAccessExpression, isIdentifier, isNewExpression, isNumericLiteral, isObjectLiteralExpression, isOptionalChain, isParenthesizedExpression, isPropertyAccessExpression, isTemplateExpression } from "typescript/ast/is";
import { innerOf, OPS, optionalOf, overKind } from "@bend-bridge/core";
import type { K, Value } from "@bend-bridge/core";
import { indexed } from "./arrays.ts";
import { called } from "./calls.ts";
import { constantIn, memberIn, memberValue, sidesOf } from "./constants.ts";
import { type Context, declOf, heldKind, kindName, nameIn, NAT, type Operand, type Refusal, refuseForm, type Scope, type Sides } from "./context.ts";
import { chained, fieldOf } from "./fields.ts";
import { listOf, made } from "./literals.ts";
import { newMap } from "./maps.ts";
import { REFUSED_OPERATORS, STRING, unlikeSides } from "./operators.ts";
import { absenceTest, absentIn, alike, belowNat, eitherKind, forPlace, lifted, NON_NULL, noneOf, openedIn, OPTIONAL_INDEX, refuseTruthiness, testedBy, whenPresent } from "./optional.ts";
import { bare, chainIn, objectIn, stepIn, textIn } from "./syntax.ts";

/** `x++` or `x--` used as a value, by the operator it repeats. */
const stepAsValue = (op: "+" | "-"): Refusal => ({ what: `\`${op}${op}\``, fix: `write \`x ${op}= 1\` on a line of its own` });

/** The refusal of each expression that isn't translated and is no binary operator. A new form adds a row. */
const REFUSED: ReadonlyMap<SyntaxKind, Refusal> = new Map([
  [SyntaxKind.PrefixUnaryExpression, { what: "this operator", fix: "compute the value in TypeScript, outside the proven function (`!` and `-` are the only prefix operators translated)" }],
  [SyntaxKind.ArrowFunction, { what: "a function value", fix: "write a named function and call it" }],
  [SyntaxKind.FunctionExpression, { what: "a function value", fix: "write a named function and call it" }],
  [SyntaxKind.AsExpression, { what: "a cast (`as`)", fix: "remove the cast: the translation keeps only what the types prove" }],
  [SyntaxKind.NonNullExpression, NON_NULL],
  [SyntaxKind.DeleteExpression, { what: "`delete`, which changes an object in place,", fix: "build the object without the key in TypeScript, and pass it in" }],
  [SyntaxKind.AwaitExpression, { what: "`await`", fix: "await in TypeScript and pass the resolved value in" }],
]);

/** Why the operator or form `e` is, which has no translation, is refused. */
export const refusalOf = (e: Expression): Refusal | undefined => {
  if (isBinaryExpression(e)) return REFUSED_OPERATORS.get(e.operatorToken.kind);
  if (isElementAccessExpression(e) && e.questionDotToken) return OPTIONAL_INDEX;
  const step = stepIn(e);
  return step ? stepAsValue(step.by) : REFUSED.get(e.kind);
};

const BOOL: K = { k: "bool" };

/** Refuse the name `id`, which is no variable in scope and no constant. */
export const unknownName = (cx: Context, id: Identifier): undefined => cx.refuse(id, `\`${id.text}\` isn't a parameter or a local of this function`, "use only the function's parameters, the locals declared before this line, and top-level constants set to a literal");

/** The name `id`, which is no variable in scope, read as the literal its constant is set to. */
const constantValue = async (cx: Context, id: Identifier, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const constant = await constantIn(cx, id);
  if (!constant) return unknownName(cx, id);
  const { declared, literal } = constant;
  if (!literal) return cx.refuse(id, `\`${id.text}\` is a top-level constant, and its value isn't a number, string or boolean literal`, "pass it in as a parameter");
  const k = declared.type ? await cx.kindAt(declared.name, `const ${id.text}`) : want;
  if (declared.type && !k) return undefined;
  const v = await value(cx, literal, k, scope);
  return v && { ...v, at: cx.where(id) };
};

/** The value `e` writes, for the place it is in: what a `want` takes for it ({@link lifted}). An optional value is refused where a plain one goes, and an Int where a Nat does. */
export const value = async (cx: Context, e: Expression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (!want) return asWritten(cx, e, want, scope);
  const read = forPlace(cx, e, await operand(cx, e, want, scope), want, scope);
  if (!read) return undefined;
  const why = belowNat(bare(e).getText(), read.k, want);
  return why ? cx.refuse(e, ...why) : lifted(read, want).value;
};

/** The value `e` writes, as it is. A `hint` is the type of its place or of a value beside it, and gives a literal its type. */
const asWritten = async (cx: Context, e: Expression, hint: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (isParenthesizedExpression(e)) return asWritten(cx, e.expression, hint, scope);
  if (isConditionalExpression(e)) return picked(cx, e, hint, scope);
  const want = hint && innerOf(hint);
  const chain = chainIn(e);
  if (chain) {
    const base = await operand(cx, chain.base, undefined, scope);
    return base && chained(cx, e, chain.links, base, want, scope);
  }
  const absent = await absentIn(cx, e);
  return absent ? noneOf(cx, e, absent, hint) : presentAsWritten(cx, e, want, scope);
};

/** {@link asWritten}, for an expression that is no `undefined` or `null`, no `?:` and no chain with a `?.`. */
const presentAsWritten = async (cx: Context, e: Expression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const at = cx.where(e);
  if (isIdentifier(e)) {
    const name = await nameIn(cx, e, scope);
    return name ? openedIn(scope, { v: "var", name, at }) : constantValue(cx, e, want, scope);
  }
  if (isPropertyAccessExpression(e)) {
    const member = await memberIn(cx, e);
    return member ? memberValue(cx, e, member, want) : fieldOf(cx, e, scope);
  }
  if (isElementAccessExpression(e) && !e.questionDotToken) return indexed(cx, e, scope);
  if (isObjectLiteralExpression(e)) return made(cx, e, want, scope);
  if (isArrayLiteralExpression(e)) return listOf(cx, e, want, scope);
  if (isCallExpression(e)) return called(cx, e, want, scope);
  if (isNewExpression(e)) return newMap(cx, e, want);
  if (isTemplateExpression(e)) return cx.read.joinedText(cx, e, scope);
  if (isNumericLiteral(e)) return { v: "lit", k: want?.k === "num" ? want : NAT, value: Number(e.text), at };
  const text = textIn(e);
  if (text !== undefined) return want && declOf(cx, want)?.kind === "enum" ? { v: "make", type: want, tag: text, fields: new Map(), at } : { v: "lit", k: STRING, value: text, at };
  if (e.kind === SyntaxKind.TrueKeyword || e.kind === SyntaxKind.FalseKeyword) return { v: "lit", k: BOOL, value: e.kind === SyntaxKind.TrueKeyword, at };
  const operation = cx.read.operation(cx, e, want, scope);
  if (operation) return operation;
  return refuseForm(cx, e, refusalOf(e) ?? { what: "this expression", fix: "use parameters, locals, their fields, object and array literals, literals and calls of translated functions" });
};

/** The two sides of `e`, as two values of one type, each read in its own scope. */
const bothSides = async (cx: Context, e: ConditionalExpression, want: K | undefined, within: { readonly yes: Scope; readonly no: Scope }): Promise<{ readonly yes: Value; readonly no: Value } | undefined> => {
  const sides = await sidesOf(cx, e.whenTrue, e.whenFalse);
  const [typed, other] = sides.swapped ? [within.no, within.yes] : [within.yes, within.no];
  const first = await operand(cx, sides.typed, want, typed);
  const both = first && (await withOther(cx, sides, first, want ?? first.k, other));
  if (!both) return undefined;
  const [yes, no] = alike(both);
  const why = unlikeSides("?:", yes.k, no.k);
  return why ? cx.refuse(e, ...why) : { yes: yes.value, no: no.value };
};

/** `cond ? yes : no`. A test for absence opens the value it tests in the side where that is present. */
const picked = async (cx: Context, e: ConditionalExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const test = await absenceTest(cx, e.condition);
  if (test) {
    const of = await testedBy(cx, e.condition, test, scope);
    return of && whenPresent(cx, e, of, scope, async (_, inside) => {
      const sides = await bothSides(cx, e, want, test.absent ? { yes: scope, no: inside } : { yes: inside, no: scope });
      return sides && (test.absent ? { some: sides.no, none: sides.yes } : { some: sides.yes, none: sides.no });
    });
  }
  const cond = await condition(cx, e.condition, scope);
  const sides = cond && (await bothSides(cx, e, want, { yes: scope, no: scope }));
  return sides && { v: "pick", cond, ...sides, at: cx.where(e) };
};

/** A field's declared type. The checker is asked only when a union's cases disagree on it, because it narrows a compared field to a literal. */
const kindOfField = async (cx: Context, v: Extract<Value, { v: "field" }>, e: Expression, scope: Scope): Promise<K | undefined> => {
  const of = await kindOf(cx, v.of, objectIn(e), scope);
  if (!of) return undefined;
  const d = declOf(cx, of);
  const text = e.getText();
  if (d?.kind === "union" && d.tagKey === v.field) return cx.refuse(e, `\`${text}\` is a union's tag, and it is read here as a value`, isOptionalChain(bare(e)) ? "test what it is read from for undefined first, then compare the tag against a literal" : `compare it against a literal, e.g. \`${text} === ${JSON.stringify(d.cases[0]?.tag)}\``);
  const fields = d?.kind === "union" ? d.cases.flatMap((c) => c.fields) : d?.kind === "record" ? d.fields : [];
  const kinds = new Map(fields.filter((f) => f.ts === v.field).map((f) => [JSON.stringify(f.type), f.type]));
  if (kinds.size > 1) return cx.kindAt(e, text);
  const [k] = kinds.values();
  return k ?? cx.refuse(e, `\`${text}\` isn't a field of one of your declared types`, "read a field the type declares");
};

/** A value, the expression it was read from, and the scope that was in. */
type Side = readonly [v: Value, e: Expression, scope: Scope];

/** The type of a value that is one of two sides. */
const kindOfSides = async (cx: Context, first: Side, second: Side): Promise<K | undefined> => {
  const k = await kindOf(cx, ...first);
  const other = k?.k === "maybe" ? await kindOf(cx, ...second) : k;
  return k && other && eitherKind(k, other);
};

/** The type of `v`, which was read from the `?:`, the `??` or the chain `e`. */
const kindOfWhen = async (cx: Context, v: Extract<Value, { v: "when" }>, e: Expression, scope: Scope): Promise<K | undefined> => {
  // The absent side of a `??` or a chain has the type of the whole.
  if (!isConditionalExpression(e)) return kindOf(cx, v.none, isBinaryExpression(e) ? e.right : e, scope);
  const test = await absenceTest(cx, e.condition);
  const of = test && (await kindOf(cx, v.of, test.of, scope));
  if (!of) return undefined;
  const [some, none] = test.absent ? [e.whenFalse, e.whenTrue] : [e.whenTrue, e.whenFalse];
  const inside: Scope = { ...scope, locals: new Map(scope.locals).set(v.name, { k: innerOf(of), by: "const" }) };
  return kindOfSides(cx, [v.none, none, scope], [v.some, some, inside]);
};

/** The type of `v`, which was read from `e`; undefined when it has none (already reported). */
export const kindOf = async (cx: Context, v: Value, e: Expression, scope: Scope): Promise<K | undefined> => {
  switch (v.v) {
    case "var": return heldKind(scope, v.name);
    case "field": return kindOfField(cx, v, e, scope);
    case "pick": {
      const read = bare(e);
      const [whenTrue, whenFalse] = isConditionalExpression(read) ? [read.whenTrue, read.whenFalse] : [read, read];
      return kindOfSides(cx, [v.yes, whenTrue, scope], [v.no, whenFalse, scope]);
    }
    case "is": return BOOL;
    case "make": return v.type;
    case "over": return overKind(v);
    case "list":
    case "join": return { k: "array", item: v.k };
    case "at": {
      const list = await kindOf(cx, v.list, objectIn(e), scope);
      return list?.k === "array" ? optionalOf(list.item) : undefined;
    }
    case "slice": return kindOf(cx, v.list, objectIn(e), scope);
    case "lookup": {
      const map = await kindOf(cx, v.map, objectIn(e), scope);
      return map?.k === "map" ? optionalOf(map.value) : undefined;
    }
    case "call": return cx.signatures.get(v.fn)?.ret;
    case "op": return OPS[v.op].ret;
    case "when": return kindOfWhen(cx, v, bare(e), scope);
    case "entries":
    case "none":
    case "some":
    case "lit": return v.k;
  }
};

/** `e` read as a boolean. JavaScript also takes any other value as a condition; Bend doesn't. `whenOptional` is the fix for an optional value, where a comparison isn't the way to write it. */
export const condition = async (cx: Context, e: Expression, scope: Scope, whenOptional?: string): Promise<Value | undefined> => {
  const read = await operand(cx, e, undefined, scope);
  if (!read) return undefined;
  if (read.k.k === "maybe") return refuseTruthiness(cx, e, read.k, whenOptional);
  return read.k.k === "bool" ? read.value : cx.refuse(e, `\`${e.getText()}\` is used as a condition, and it is a ${kindName(read.k)}, not a boolean`, "write the comparison, e.g. `amount !== 0`");
};

/** `e` read as the value it is, with its type; `want` only gives a literal its type. */
export const operand = async (cx: Context, e: Expression, want: K | undefined, scope: Scope): Promise<Operand | undefined> => {
  const v = await asWritten(cx, e, want, scope);
  const k = v && (await kindOf(cx, v, e, scope));
  return v && k && { value: v, k };
};

/** Both of `sides` in the order they are written, given the typed one, with the other read as a `want`. */
export const withOther = async (cx: Context, sides: Sides, typed: Operand, want: K, scope: Scope): Promise<readonly [Operand, Operand] | undefined> => {
  const other = await operand(cx, sides.other, want, scope);
  return other && (sides.swapped ? [other, typed] : [typed, other]);
};

/** Two expressions of one type, in the order they are written. One with no type of its own takes the other's; when neither has one, they take `want`. */
export const both = async (cx: Context, left: Expression, right: Expression, want: K | undefined, scope: Scope): Promise<readonly [Operand, Operand] | undefined> => {
  const sides = await sidesOf(cx, left, right);
  const typed = await operand(cx, sides.typed, want, scope);
  return typed && withOther(cx, sides, typed, typed.k, scope);
};
