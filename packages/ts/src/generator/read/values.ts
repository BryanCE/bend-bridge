/**
 * Expressions to host values: the dispatcher, names, single literals and `?:`, and the type of any value read. Constants are in constants.ts, tables read by a key in tables.ts, object and array literals are in literals.ts, calls in calls.ts, fields and `?.` chains in fields.ts, operators in operators.ts, array methods and positions in arrays.ts, tuples in tuples.ts, maps by key in maps.ts, a local `Set` in sets.ts, string methods in strings.ts, and number methods in numbers.ts.
 *
 * @module
 */
import { TypeFlags } from "typescript/async";
import { SyntaxKind } from "typescript/ast";
import type { ConditionalExpression, Expression, Identifier } from "typescript/ast";
import { isArrayLiteralExpression, isArrowFunction, isBinaryExpression, isCallExpression, isConditionalExpression, isElementAccessExpression, isIdentifier, isNewExpression, isNonNullExpression, isNumericLiteral, isObjectLiteralExpression, isOptionalChain, isParenthesizedExpression, isPropertyAccessExpression, isTemplateExpression } from "typescript/ast/is";
import { innerOf, kindOf as typeOf, tagsOf } from "@bend-bridge/core";
import type { K, Kinds, PlainType, Value, Where } from "@bend-bridge/core";
import { indexed } from "./arrays.ts";
import { functionAmong, functionValue, heldBy } from "./callbacks.ts";
import { called, calledByName } from "./calls.ts";
import { constantIn, constantValue, memberIn, memberValue, sidesOf, tableIn } from "./constants.ts";
import { type Context, declOf, eitherIn, functionOf, heldAs, heldKind, isAll, kindName, type Left, nameIn, NAT, type Operand, type Refusal, refuseForm, type Scope, type Sides } from "./context.ts";
import { chained, fieldOf } from "./fields.ts";
import { listOf, made, merged } from "./literals.ts";
import { newMap } from "./maps.ts";
import { membership, membershipIn } from "./membership.ts";
import { casesKnown, toldBy, usedIn } from "./narrowing.ts";
import { BOOL, oneKind, pickedBy, REFUSED_OPERATORS, settled, STRING } from "./operators.ts";
import { absentIn, forPlace, lifted, misplaced, noneOf, OPTIONAL_INDEX, refuseTruthiness, widened } from "./optional.ts";
import { hasOwn } from "./owned.ts";
import { asserted, namedThere, NON_NULL } from "./present.ts";
import { unfilled } from "./series.ts";
import { newSetIn, setLeaves, setUnheld } from "./sets.ts";
import { bare, booleanIn, chainIn, partsWritten, stepIn, textIn } from "./syntax.ts";
import { chosenFrom } from "./tables.ts";
import { tupleIn, tupleMade } from "./tuples.ts";

/** `x++` or `x--` used as a value, by the operator it repeats. */
const stepAsValue = (op: "+" | "-"): Refusal => ({ what: `\`${op}${op}\``, fix: `write \`x ${op}= 1\` on a line of its own` });

/** The refusal of each expression that isn't translated and is no binary operator. A new form adds a row. */
const REFUSED: ReadonlyMap<SyntaxKind, Refusal> = new Map([
  [SyntaxKind.PrefixUnaryExpression, { what: "this operator", fix: "compute the value in TypeScript, outside the proven function (`!` and `-` are the only prefix operators translated)" }],
  [SyntaxKind.FunctionExpression, { what: "a function value", fix: "write a named function and call it" }],
  [SyntaxKind.AsExpression, { what: "a cast (`as`)", fix: "remove the cast: the translation keeps only what the types prove" }],
  [SyntaxKind.NonNullExpression, NON_NULL],
  [SyntaxKind.DeleteExpression, { what: "`delete`, which changes an object in place,", fix: "build the object without the key in TypeScript, and pass it in" }],
  [SyntaxKind.TypeOfExpression, { what: "`typeof` used as a value", fix: 'compare it with the name of a type, e.g. `typeof value === "string"`' }],
  [SyntaxKind.AwaitExpression, { what: "`await`", fix: "await in TypeScript and pass the resolved value in" }],
]);

/** Why the operator or form `e` is, which has no translation, is refused. */
export const refusalOf = (e: Expression): Refusal | undefined => {
  if (isBinaryExpression(e)) return REFUSED_OPERATORS.get(e.operatorToken.kind);
  if (isElementAccessExpression(e) && e.questionDotToken) return OPTIONAL_INDEX;
  const step = stepIn(e);
  return step ? stepAsValue(step.by) : REFUSED.get(e.kind);
};

/** Refuse the name `id`, which is no variable in scope and no constant. */
export const unknownName = (cx: Context, id: Identifier): undefined => cx.refuse(id, `\`${id.text}\` isn't a parameter or a local of this function`, "use only the function's parameters, the locals declared before this line, and top-level constants set to a literal");

/** The value `e` writes, for the place it is in: what a `want` takes for it ({@link lifted}). A value that can be what the place doesn't take is refused: an optional one or one of several plain ones where a plain one goes, and an Int where a Nat does. */
export const value = async (cx: Context, e: Expression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (!want) return asWritten(cx, e, want, scope);
  const read = forPlace(cx, e, await operand(cx, e, want, scope), want, scope);
  if (!read) return undefined;
  const placed = lifted(cx, read, want);
  const why = misplaced(cx, bare(e).getText(), placed, want);
  return why ? cx.refuse(e, ...why) : placed.value;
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
  if (absent) return noneOf(cx, e, absent, hint);
  const written = await presentAsWritten(cx, e, want, scope);
  // A place for an optional value takes the variable as it is.
  const k = written && isIdentifier(e) && hint?.k !== "maybe" ? typeOf(written, kindsIn(cx, scope)) : undefined;
  return written && k ? namedThere(cx, e, { value: written, k }, scope) : written;
};

/** What TypeScript calls a type that `typeof` gives each answer for. */
const FLAGS: Readonly<Record<PlainType, TypeFlags>> = { string: TypeFlags.StringLike, number: TypeFlags.NumberLike, boolean: TypeFlags.BooleanLike };

/** The type that `e` goes in as, in a place of type `want`: where that is one of several plain values, the one TypeScript says `e` is, if it does. */
const wantedOf = async (cx: Context, e: Expression, want: K | undefined): Promise<K | undefined> => {
  for (const { is, type } of eitherIn(cx, want)?.cases ?? []) if (await isAll(cx, e, FLAGS[is])) return type;
  return want;
};

/** The string `text`, written at `at`: one of `hint` where that is a set of string literals that has it, and else a string. */
const textAs = (cx: Context, text: string, hint: K | undefined, at: Where): Value => {
  const d = declOf(cx, hint);
  return hint && d?.kind === "enum" && d.values.some(({ value }) => value === text) ? { v: "make", type: hint, tag: text, fields: new Map(), at } : { v: "lit", k: STRING, value: text, at };
};

/** {@link asWritten}, for an expression that is no `undefined` or `null`, no `?:` and no chain with a `?.`. */
const presentAsWritten = async (cx: Context, e: Expression, place: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const at = cx.where(e);
  const want = await wantedOf(cx, e, place);
  const constant = await constantIn(cx, e);
  if (constant) return constantValue(cx, e, constant, want, scope);
  if (isIdentifier(e)) {
    if (scope.passed?.e === e) return calledByName(cx, e, scope.passed.args, scope);
    const name = await nameIn(cx, e, scope);
    if (!name) return (await heldBy(cx, e, scope)) ? refuseForm(cx, e, functionValue(e)) : unknownName(cx, e);
    const local = scope.locals.get(name);
    return local?.setOf ? cx.refuse(e, ...setLeaves(e.text)) : usedIn(cx, scope, local?.part ?? { v: "var", name, at });
  }
  if (isPropertyAccessExpression(e)) {
    const member = await memberIn(cx, e);
    return member ? memberValue(cx, e, member, want) : fieldOf(cx, e, want, scope);
  }
  if (isElementAccessExpression(e) && !e.questionDotToken) {
    const table = await tableIn(cx, e.expression);
    return table ? chosenFrom(cx, e, table, want, scope) : indexed(cx, e, scope);
  }
  const held = await functionAmong(cx, partsWritten(e) ?? [], scope);
  if (held) return refuseForm(cx, held, functionValue(held));
  if (isObjectLiteralExpression(e)) return made(cx, e, want, scope);
  if (isArrayLiteralExpression(e)) {
    const tuple = tupleIn(cx, want);
    return want && tuple ? tupleMade(cx, e, want, tuple, scope) : listOf(cx, e, want, scope);
  }
  if (isCallExpression(e)) {
    const own = await functionOf(cx, "Object", e);
    return own === "assign" ? merged(cx, e, want, scope) : own === "hasOwn" ? hasOwn(cx, e, scope) : called(cx, e, want, scope);
  }
  if (isArrowFunction(e)) return refuseForm(cx, e, functionValue(e));
  if (isNonNullExpression(e)) return asserted(cx, e, want, scope);
  if (isNewExpression(e)) {
    const unmade = await unfilled(cx, e);
    if (unmade) return unmade();
    return (await newSetIn(cx, e)) ? cx.refuse(e, ...setUnheld(e)) : newMap(cx, e, want);
  }
  if (isTemplateExpression(e)) return cx.read.joinedText(cx, e, scope);
  if (isNumericLiteral(e)) return { v: "lit", k: want?.k === "num" ? want : NAT, value: Number(e.text), at };
  const text = textIn(e);
  if (text !== undefined) return textAs(cx, text, want, at);
  const answer = booleanIn(e);
  if (answer !== undefined) return { v: "lit", k: BOOL, value: answer, at };
  const test = membershipIn(e);
  if (test) return membership(cx, test, scope);
  const operation = cx.read.operation(cx, e, want, scope);
  if (operation) return operation;
  return refuseForm(cx, e, refusalOf(e) ?? { what: "this expression", fix: "use parameters, locals, their fields, object and array literals, literals and calls of translated functions" });
};

/** `sides`, each as the case it is of `want` where that is one of several plain values and the two aren't one type already. */
const asSeveral = (cx: Context, [yes, no]: readonly [Operand, Operand], want: K | undefined): readonly [Operand, Operand] => {
  const place = want && innerOf(want);
  return place && eitherIn(cx, place) && kindName(innerOf(yes.k)) !== kindName(innerOf(no.k)) ? [widened(cx, yes, place), widened(cx, no, place)] : [yes, no];
};

/** The two sides of `e`, as two values of one type, each read in its own scope. A place for text says nothing of which number a literal is, so there the other side does. */
const bothSides = async (cx: Context, e: ConditionalExpression, want: K | undefined, within: { readonly yes: Scope; readonly no: Scope }): Promise<readonly [yes: Operand, no: Operand] | undefined> => {
  const sides = await sidesOf(cx, e.whenTrue, e.whenFalse);
  const [typed, other] = sides.swapped ? [within.no, within.yes] : [within.yes, within.no];
  const first = await operand(cx, sides.typed, want, typed);
  const hint = want?.k === "string" && first?.k.k === "num" ? first.k : (want ?? first?.k);
  const both = first && hint && (await withOther(cx, sides, first, hint, other));
  return both && oneKind(cx, e, "?:", asSeveral(cx, both, want));
};

/** `cond ? yes : no`. What `cond` tests is known in each side ({@link toldBy}). Where `cond` is settled, and the place says which type the whole is, it is the side that JavaScript runs. */
const picked = async (cx: Context, e: ConditionalExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const cond = await condition(cx, e.condition, scope);
  const answered = want && cond && settled(cond);
  if (answered !== undefined) return asWritten(cx, answered ? e.whenTrue : e.whenFalse, want, scope);
  const told = cond && (await toldBy(cx, e, cond, scope, { read: (within) => bothSides(cx, e, want, within), values: ([yes, no]) => ({ yes: yes.value, no: no.value }) }));
  if (!told) return undefined;
  return "chosen" in told ? told.chosen : pickedBy(cx, e, cond, told.apart);
};

/** The types that part `part` has in the cases of a `k`, each once: a field by its name, or a tuple's item by its position. */
const partKinds = (cx: Context, k: K | undefined, part: string): readonly K[] => {
  const d = declOf(cx, k);
  if (d?.kind === "tuple") return d.items.filter((_, i) => String(i) === part);
  const fields = d?.kind === "union" ? d.cases.flatMap((c) => c.fields) : d?.kind === "record" ? d.fields : [];
  return [...new Map(fields.filter((f) => f.ts === part).map((f) => [JSON.stringify(f.type), f.type])).values()];
};

/** What the name that `v` gives its value can be in the arm for `tag`, or with no `tag` where no arm lists its case. `known` is what the names given around `v` can be. */
const leftInCase = (cx: Context, scope: Scope, { on, type, arms }: Extract<Value, { v: "cases" }>, tag: string | undefined, known: ReadonlyMap<string, Left>): Left => {
  const possible = (on.v === "var" ? known.get(on.name)?.tags : undefined) ?? casesKnown(scope, on) ?? new Set(tagsOf(type, cx.decls));
  const listed = arms.filter((arm) => tag === undefined || arm.tags.includes(tag)).flatMap((arm) => arm.tags);
  const tags = new Set([...possible].filter((each) => listed.includes(each) === (tag !== undefined)));
  return { tags, k: heldAs(cx, type, tags) };
};

/** What the reader knows of the types in a value. A name a value gives a part of its own is in no scope outside it: `known` has its type where that is by its case, and `scope.used` has it elsewhere. */
const kindsIn = (cx: Context, scope: Scope, known: ReadonlyMap<string, Left> = new Map()): Kinds => {
  const kinds: Kinds = {
    variable: (name) => known.get(name)?.k ?? heldKind(scope, name) ?? scope.used.get(name),
    result: (fn) => cx.signatures.get(fn)?.ret,
    field: (of, part) => {
      const [k, ...others] = partKinds(cx, typeOf(of, kinds), part);
      return others.length ? cx.narrowed.get(of)?.get(part) : k;
    },
    inCase: (v, tag) => kindsIn(cx, scope, new Map(known).set(v.name, leftInCase(cx, scope, v, tag, known))),
    // Every variable of the reader's has a name of its own, whose type `scope.used` has.
    naming: () => kinds,
  };
  return kinds;
};

/** A field's declared type. The checker is asked only when a union's cases disagree on it, because it narrows a compared field to a literal. */
const kindOfField = async (cx: Context, v: Extract<Value, { v: "field" }>, e: Expression, scope: Scope): Promise<K | undefined> => {
  const of = typeOf(v.of, kindsIn(cx, scope));
  if (!of) return undefined;
  const d = declOf(cx, of);
  const text = e.getText();
  if (d?.kind === "union" && d.tagKey === v.field) return cx.refuse(e, `\`${text}\` is a union's tag, and it is read here as a value`, isOptionalChain(bare(e)) ? "test what it is read from for undefined first, then compare the tag against a literal" : `compare it against a literal, e.g. \`${text} === ${JSON.stringify(d.cases[0]?.tag)}\``);
  const [declared, ...others] = partKinds(cx, of, v.field);
  if (!declared) return cx.refuse(e, `\`${text}\` isn't a field of one of your declared types`, "read a field the type declares");
  if (!others.length) return declared;
  const k = await cx.kindAt(e, text);
  if (k) cx.narrowed.set(v.of, new Map(cx.narrowed.get(v.of)).set(v.field, k));
  return k;
};

/**
 * The type of `v`, which was read from `e`; undefined when it has none (already reported). Core has the rule for every value.
 * Only a `field` needs `e`: to refuse it there, and to ask the checker for the type of one that a union's cases disagree on.
 * A field inside `v` was asked about when it was read itself.
 */
export const kindOf = async (cx: Context, v: Value, e: Expression, scope: Scope): Promise<K | undefined> => (v.v === "field" ? kindOfField(cx, v, e, scope) : typeOf(v, kindsIn(cx, scope)));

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
