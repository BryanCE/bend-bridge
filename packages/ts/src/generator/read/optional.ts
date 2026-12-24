/**
 * Values that a test opens, optional ones and one of several plain values: what writes an absent one, what tests for one, what a variable can still be after a statement, and what a place of a type takes for a value of another.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { Expression, Node } from "typescript/ast";
import { isBinaryExpression, isIdentifier, isPropertyAccessExpression } from "typescript/ast/is";
import { casesOfType, innerOf, opened, presentOf, tagsOf } from "@bend-bridge/core";
import type { HeldCase, K, PlainType, Stmt, Value } from "@bend-bridge/core";
import { type Advice, type Context, declOf, eitherIn, heldAs, heldKind, kindName, type Left, nameIn, NAT, type Operand, type Refusal, sameKind, type Scope, symbolRead } from "./context.ts";
import { heldTest } from "./emptiness.ts";
import { plainsLeft } from "./narrowing.ts";
import { bare, isNamed } from "./syntax.ts";

/** An absent value, as TypeScript writes it. */
type Absent = "undefined" | "null";

export type Optional = Extract<K, { k: "maybe" }>;

/** A value of an optional type. */
export type Openable = Operand & { readonly k: Optional };

export const OPTIONAL_CALL: Refusal = { what: "an optional call (`f?.()`)", fix: "call a named function declared at the top level of one of your files" };

export const OPTIONAL_INDEX: Refusal = { what: "optional indexing (`x?.[i]`)", fix: "test the array for undefined first, then loop over it with for...of" };

/** The absent value `e` writes out; undefined for any other expression. */
export const absentIn = async (cx: Context, e: Expression): Promise<Absent | undefined> => {
  const written = bare(e);
  if (written.kind === SyntaxKind.NullKeyword) return "null";
  if (!isIdentifier(written) || written.text !== "undefined") return undefined;
  // A function can declare a local of that name, and only JavaScript's own has no declaration.
  return (await symbolRead(cx, written))?.declarations.length ? undefined : "undefined";
};

/** The value `absent`, written at `e` where a `want` or nothing goes. Its type keeps the spelling, so a place that takes either gets the one the app wrote. */
export const noneOf = (cx: Context, e: Node, absent: Absent, want: K | undefined): Value | undefined =>
  want
    ? { v: "none", k: { k: "maybe", inner: innerOf(want), style: absent }, at: cx.where(e) }
    : cx.refuse(e, `\`${absent}\` is written where nothing says what type it is absent from`, `give it a type, e.g. a typed local: \`const note: string | ${absent} = ${absent}\``);

const isNumber = (k: K, bend: "Nat" | "Int"): boolean => k.k === "num" && k.bend === bend;

/** What `typeof` answers for a value of type `k`; undefined for one that isn't plain. */
export const plainType = ({ k }: K): PlainType | undefined => (k === "string" ? "string" : k === "bool" ? "boolean" : k === "num" ? "number" : undefined);

/** The type that a place of type `want` has for a value of type `k`: that of the case `k` goes in as where `want` is one of several plain values, else `want`. */
const placeFor = (cx: Context, want: K, k: K): K => eitherIn(cx, want)?.cases.find((c) => c.is === plainType(k))?.type ?? want;

/** `of` beside a value of type `k`, or in its place: a Nat where `k` is an Int is the Int of the same value, and a plain value where `k` is one of several is that case of it. */
export const widened = (cx: Context, of: Operand, k: K): Operand => {
  const either = eitherIn(cx, k);
  const is = plainType(of.k);
  if (either && is) {
    const type = placeFor(cx, k, of.k);
    // No case of the place is of that type.
    if (type === k) return of;
    const { value, k: plain } = widened(cx, of, type);
    return sameKind(cx, plain, type) ? { value: { v: "wrap", type: either.name, is, value, at: value.at }, k } : of;
  }
  return isNumber(of.k, "Nat") && isNumber(k, "Int") ? { value: { v: "op", op: "int.from_nat", args: [of.value], at: of.value.at }, k } : of;
};

/** What a place of type `k` takes for `of`: what {@link widened} gives, and a plain value as one that is present where `k` is optional. */
export const lifted = (cx: Context, of: Operand, k: K): Operand => {
  if (k.k !== "maybe" || of.k.k === "maybe") return widened(cx, of, k);
  const { value, k: inner } = widened(cx, of, k.inner);
  const some: K = { ...k, inner };
  return { value: { v: "some", value, k: some, at: value.at }, k: some };
};

/** Why a value of type `k`, written `text`, can't go where a `want` is expected: it is an Int, and a Nat can't hold every one. Undefined when that isn't so. */
export const belowNat = (text: string, k: K, want: K): Advice | undefined =>
  isNumber(innerOf(k), "Int") && isNumber(innerOf(want), "Nat")
    ? [`\`${text}\` is an Int where a Nat is expected, and an Int can be negative`, "test that it is 0 or more and build the Nat in TypeScript, outside the proven function"]
    : undefined;

/** The plain values that one of type `k` can be, as a message lists them: `a string or a Nat`. */
const severalOf = (cx: Context, k: K, tags = tagsOf(k, cx.decls)): string => (eitherIn(cx, k)?.cases ?? []).filter((c) => tags.includes(c.is)).map((c) => `a ${kindName(c.type)}`).join(", ").replace(/, (?=[^,]*$)/, " or ");

/** Whether a new object can be written from the fields of a `k`. */
const isObject = (cx: Context, k: K): boolean => ["record", "union"].includes(declOf(cx, k)?.kind ?? "");

/** How to write a `place` from `text`, which is a `k`: two types that TypeScript takes for each other, and Bend doesn't. */
const madeFit = (cx: Context, text: string, k: K, place: K): string => {
  if (eitherIn(cx, place)) return `give it ${severalOf(cx, place)}`;
  if (k.k === "num" && place.k === "num") return "keep the two apart: bend-ts has no conversion yet";
  if (k.k === "array" && place.k === "array")
    return sameKind(cx, innerOf(k.item), innerOf(place.item)) ? `make each item a ${kindName(place.item)} first, e.g. \`${text}.map((x) => x)\`` : `make each item \`x\` a ${kindName(place.item)} first, with \`map\`: ${madeFit(cx, "x", innerOf(k.item), innerOf(place.item))}`;
  if (declOf(cx, k)?.kind === "enum") return `return the ${kindName(place)} for each of its literals, from a \`switch\` on it`;
  return isObject(cx, k) && isObject(cx, place) ? `write a new one from its fields: \`{ ...${text} }\`` : `give it a ${kindName(place)}`;
};

/** Why `of`, written `text`, can't go where a `want` is expected; undefined when it can. TypeScript goes by structure, and takes any number for any other, so it lets by what are two types in Bend. */
export const misplaced = (cx: Context, text: string, { k }: Operand, want: K): Advice | undefined => {
  const [inner, place] = [innerOf(k), innerOf(want)];
  const below = belowNat(text, k, placeFor(cx, place, inner));
  if (below || sameKind(cx, inner, place)) return below;
  return [`\`${text}\` is a ${kindName(k)} where a ${kindName(want)} is expected`, madeFit(cx, text, inner, place)];
};

/** Two values as one type: each as the other's place takes it ({@link lifted}). */
export const alike = (cx: Context, [a, b]: readonly [Operand, Operand]): readonly [Operand, Operand] => [lifted(cx, a, b.k), lifted(cx, b, a.k)];

/** Whether `of` may be absent. */
export const isOpenable = (of: Operand): of is Openable => of.k.k === "maybe";

/** `k` without `undefined`: a parameter with a default is never that, whatever its type says. */
export const neverUndefined = (k: K): K => (k.k !== "maybe" || k.style === "null" ? k : k.style === "undefined" ? k.inner : { ...k, style: "null" });

/** What an optional value is where it is absent, as a message says it. */
const spelled = ({ style }: Optional): string => (style === "nullish" ? "null or undefined" : style);

/** The test of `text`, of type `k`, that is true where it is absent (`=`) or present (`!`). `== null` is true of both spellings. */
const testOf = (text: string, { style }: Optional, by: "=" | "!"): string => (style === "nullish" ? `${text} ${by}= null` : `${text} ${by}== ${style}`);

/** How to have a plain value where `e`, of type `k`, may be absent. */
const waysOut = (e: Expression, k: Optional, scope: Scope): string => {
  const test = (text: string): string => `\`if (${testOf(text, k, "=")}) return ...\``;
  if (!isIdentifier(e)) return `hold it in a const, test that in its own if first, e.g. ${test("x")}, and use the const after it`;
  return scope.law === undefined ? `test it in its own if first, e.g. ${test(e.text)}, and use it after that` : `take a plain ${kindName(k.inner)} as the law's parameter`;
};

/** Refuse `e`, of optional type `k`, where a plain value is needed. TypeScript can know that it is present there: only a branch on a variable tells Bend. */
export const refuseOptional = (cx: Context, e: Expression, k: Optional, scope: Scope): undefined => {
  const read = bare(e);
  return cx.refuse(e, `\`${read.getText()}\` may be ${spelled(k)} here`, waysOut(read, k, scope));
};

/** Refuse `of`, read from `e`, which is one of several plain values, where one of a known type is needed. */
export const refuseSeveral = (cx: Context, e: Expression, { value, k }: Operand, scope: Scope): undefined => {
  const read = bare(e);
  const text = read.getText();
  const left = value.v === "var" ? plainsLeft(scope, value.name) : undefined;
  const tags = tagsOf(k, cx.decls).filter((tag) => left?.has(tag) ?? true);
  const test = (name: string): string => `e.g. \`if (typeof ${name} === ${JSON.stringify(tags[0] ?? tagsOf(k, cx.decls)[0])}) return ...\``;
  const fix = scope.law !== undefined ? "take a plain value as the law's parameter" : isIdentifier(read) ? `test it in its own if first, ${test(text)}, and use it after that` : `hold it in a const, test that in its own if first, ${test("x")}, and use the const after it`;
  return cx.refuse(e, `\`${text}\` may be ${severalOf(cx, k, tags.length ? tags : undefined)} here`, fix);
};

/** `of`, read from `e`, where a plain value of one type is needed; undefined when it was refused, is optional, or is one of several. */
export const plainOnly = (cx: Context, e: Expression, of: Operand | undefined, scope: Scope): Operand | undefined => {
  if (of?.k.k === "maybe") return refuseOptional(cx, e, of.k, scope);
  return of && eitherIn(cx, of.k) ? refuseSeveral(cx, e, of, scope) : of;
};

/** `of`, read from `e`, for a place of type `want`: undefined when it was refused, or can be what the place doesn't take. */
export const forPlace = (cx: Context, e: Expression, of: Operand | undefined, want: K, scope: Scope): Operand | undefined => {
  if (of && eitherIn(cx, of.k) && sameKind(cx, of.k, innerOf(want))) return of;
  return want.k === "maybe" && of?.k.k === "maybe" ? of : plainOnly(cx, e, of, scope);
};

/** `e` read as a Nat. `unless` says why a value of any other type `k`, written `text`, is refused. */
export const natIn = async (cx: Context, e: Expression, scope: Scope, unless: (text: string, k: K) => Advice): Promise<Value | undefined> => {
  const read = plainOnly(cx, e, await cx.read.operand(cx, e, NAT, scope), scope);
  if (!read) return undefined;
  return isNumber(read.k, "Nat") ? read.value : cx.refuse(e, ...unless(bare(e).getText(), read.k));
};

/** `operands`, read from `left` and `right`, where two plain values are needed. */
export const bothPlain = (cx: Context, left: Expression, right: Expression, operands: readonly [Operand, Operand] | undefined, scope: Scope): readonly [Operand, Operand] | undefined =>
  operands && plainOnly(cx, left, operands[0], scope) && plainOnly(cx, right, operands[1], scope) && operands;

/** Refuse `e`, of optional type `k`, as a condition. `fix` is given where a comparison isn't the way to write it. */
export const refuseTruthiness = (cx: Context, e: Expression, k: Optional, fix: string | undefined): undefined => {
  const text = bare(e).getText();
  return cx.refuse(e, `\`${text}\` may be ${spelled(k)}, and it is used as a condition, where JavaScript also takes 0, "" and false as absent`, fix ?? `compare with ${k.style === "undefined" ? "undefined" : "null"}: \`${testOf(text, k, "!")}\``);
};

/** Each comparison that can test for an absent value, by its token: whether it is true of an absent one, and whether it takes `null` and `undefined` as one. */
const EQUALITIES: ReadonlyMap<SyntaxKind, { readonly absent: boolean; readonly loose: boolean }> = new Map([
  [SyntaxKind.EqualsEqualsEqualsToken, { absent: true, loose: false }],
  [SyntaxKind.ExclamationEqualsEqualsToken, { absent: false, loose: false }],
  [SyntaxKind.EqualsEqualsToken, { absent: true, loose: true }],
  [SyntaxKind.ExclamationEqualsToken, { absent: false, loose: true }],
]);

/** A comparison with `undefined` or `null`: what it tests, the value it `sought`, and which side it is true of ({@link EQUALITIES}). */
type AbsenceTest = { readonly of: Expression; readonly sought: Absent; readonly absent: boolean; readonly loose: boolean };

/** The test for absence `e` is, with the absent value on either side; undefined for any other expression. */
export const absenceTest = async (cx: Context, e: Expression): Promise<AbsenceTest | undefined> => {
  const written = bare(e);
  if (!isBinaryExpression(written)) return undefined;
  const how = EQUALITIES.get(written.operatorToken.kind);
  if (!how) return undefined;
  const onRight = await absentIn(cx, written.right);
  const sought = onRight ?? (await absentIn(cx, written.left));
  return sought && { ...how, sought, of: onRight ? written.left : written.right };
};

/** What `n` itself asks the absence of: the `x` of `x ?? y`, of `x?.y` and of a test for absence; undefined for anything else. */
const askedAbsent = async (cx: Context, n: Node): Promise<Expression | undefined> => {
  if (isPropertyAccessExpression(n)) return n.questionDotToken && n.expression;
  if (!isBinaryExpression(n)) return undefined;
  return n.operatorToken.kind === SyntaxKind.QuestionQuestionToken ? n.left : (await absenceTest(cx, n))?.of;
};

/** Whether anything in `n` asks if the variable `name` is absent. */
export const asksWhetherAbsent = async (cx: Context, n: Node, name: string): Promise<boolean> => {
  const asked = await askedAbsent(cx, n);
  if (asked && isNamed(asked, name)) return true;
  const parts: Node[] = [];
  n.forEachChild((part) => void parts.push(part));
  for (const part of parts) if (await asksWhetherAbsent(cx, part, name)) return true;
  return false;
};

/** Whether `test` tells every absent value of type `k` from a present one. */
export const tellsApart = ({ sought, loose }: AbsenceTest, k: Optional): boolean => loose || k.style === sought;

/** Why `test`, of a value of type `k`, is refused; undefined when it tells every absent value from a present one. */
const misses = (test: AbsenceTest, k: Optional): Advice | undefined => {
  const { of, sought, absent } = test;
  const text = bare(of).getText();
  return tellsApart(test, k) ? undefined : [`\`${text}\` can be ${spelled(k)}, and this tests only for ${sought}`, `write \`${testOf(text, k, absent ? "=" : "!")}\``];
};

/** The tag of an optional value that `test` is true of. */
const tagSought = ({ absent }: AbsenceTest): "none" | "some" => (absent ? "none" : "some");

/** The optional value that `test`, which `e` writes, tests. */
const testedBy = async (cx: Context, e: Expression, test: AbsenceTest, scope: Scope): Promise<Openable | undefined> => {
  const read = await cx.read.operand(cx, test.of, undefined, scope);
  if (!read) return undefined;
  if (!isOpenable(read)) return cx.refuse(e, `\`${bare(test.of).getText()}\` is a ${kindName(read.k)}, which is never ${test.sought}`, "remove the test");
  const why = misses(test, read.k);
  return why ? cx.refuse(e, ...why) : read;
};

/** `test`, which `e` writes, as a boolean value. */
export const absenceValue = async (cx: Context, e: Expression, test: AbsenceTest, scope: Scope): Promise<Value | undefined> => {
  const read = await testedBy(cx, e, test, scope);
  return read && { v: "is", of: read.value, type: read.k, tags: [tagSought(test)], at: cx.where(e) };
};

/** The optional variable that the whole of condition `e` tests, or the one that holds the first item of an array it tests for being empty, by its name in the IR and as it is `written`, and the tag it is true of; undefined for any other condition, and for a test that is refused as a value. */
export const presenceTest = async (cx: Context, e: Expression, scope: Scope): Promise<{ readonly on: string; readonly written: string; readonly tag: "none" | "some" } | undefined> => {
  const filled = await heldTest(cx, e, scope);
  if (filled) return { ...filled, written: filled.on };
  const test = await absenceTest(cx, e);
  if (!test) return undefined;
  const read = bare(test.of);
  const on = isIdentifier(read) ? await nameIn(cx, read, scope) : undefined;
  const k = on === undefined ? undefined : heldKind(scope, on);
  return isIdentifier(read) && on !== undefined && k?.k === "maybe" && !misses(test, k) ? { on, written: read.text, tag: tagSought(test) } : undefined;
};

/** What is known of a variable `on`: that it is one of `tags`, or with `not` that it is none of them. */
type Known = { readonly on: string; readonly tags: readonly string[]; readonly not?: true };

/** A branch that only what is `known` goes on from. */
const goesOnWhere = ({ on, tags, not }: Known): Stmt => {
  const gone: readonly Stmt[] = [{ s: "return", value: { v: "var", name: on, at: "" }, at: "" }];
  return { s: "branch", on, arms: [{ tags, body: not ? gone : [] }], otherwise: not ? [] : gone, at: "" };
};

/** Whether a variable of type `k` is another type's value where one case is left: an optional one, and one of several plain values. */
const opensInside = (cx: Context, k: K): boolean => casesOfType(k, cx.decls).some((c) => c.holds);

/** A type a variable can be, the name core has for it as that, and the tag of the case that holds it, in the type before it; the variable's own type is in none. */
type Layer = { readonly k: K; readonly name: string; readonly tag?: string | undefined };

/** The types variable `name`, of type `k`, can be in turn as tests open it, as far as the last that has cases to test. */
const layersOf = (cx: Context, name: string, k: K, tag?: string): readonly [Layer, ...Layer[]] => {
  const inner = casesOfType(k, cx.decls).find((c) => tagsOf(c.holds, cx.decls).length);
  return [{ k, name, tag }, ...(inner?.holds ? layersOf(cx, presentOf(name), inner.holds, inner.tag) : [])];
};

/** What is known of `on`, the first of `layers`, where it can only be one of `tags`: those can be of a type inside its own, and then each case around that is known too. */
const knownOf = (cx: Context, on: string, [{ k }, ...inner]: readonly [Layer, ...Layer[]], tags: ReadonlySet<string>): readonly Known[] => {
  const [next, ...others] = inner;
  const own = tagsOf(k, cx.decls);
  if (next?.tag === undefined || [...tags].every((tag) => own.includes(tag))) return [{ on, tags: [...tags] }];
  return [{ on, tags: [next.tag] }, ...knownOf(cx, on, [next, ...others], tags)];
};

/** The name a value goes by where {@link leftAfter} asks about it, and where it asks. No host variable has a space in its name. */
const ASKED = "what it is";

/** The items of the list `v`. */
const itemsIn = (v: Value | undefined): readonly Value[] => (v?.v === "list" ? v.items : []);

/** What core makes of the question {@link leftAfter} asks after `stmts`, in the form it opens them to: that moves into the arm of a branch that only that arm goes on from. */
const answersIn = (stmts: readonly Stmt[]): readonly Value[] | undefined => {
  const last = stmts.at(-1);
  if (last?.s === "branch") return [...last.arms.map((arm) => arm.body), last.otherwise].map(answersIn).find(Boolean);
  return last?.s === "return" && last.at === ASKED ? itemsIn(last.value) : undefined;
};

/**
 * What each variable of `after` that {@link opensInside} can still be once `stmts` have run from `before`. Core has the rule: `opened` gives a
 * name another one wherever it is known to be a case that holds a value bare. So this asks by which name each variable goes there, which says the
 * one of its {@link layersOf} that is left, and by which name its value goes in an arm for each tag of that, as a type whose every case holds one:
 * another wherever the variable can still be that case. A case that holds a type with no tags doesn't open the variable here, so its tag is asked about as the others are.
 */
export const leftAfter = (cx: Context, stmts: readonly Stmt[], before: Scope, after: Scope = before): ReadonlyMap<string, Left> => {
  const ret: K = { k: "bool" };
  const answer: Value = { v: "lit", k: ret, value: true, at: "" };
  const listed = (items: readonly Value[]): Value => ({ v: "list", k: ret, items, at: "" });
  const asking = new Map<K, readonly HeldCase[]>();
  /** One question for each tag of `k`: whether variable `name` can be that. */
  const askedOf = (name: string, k: K): Value => {
    const type = { ...k };
    const tags = tagsOf(k, cx.decls);
    asking.set(type, tags.map((tag) => ({ tag, holds: ret })));
    return listed(tags.map((tag) => ({ v: "cases", on: { v: "var", name, at: "" }, name: ASKED, type, arms: [{ tags: [tag], value: { v: "var", name: ASKED, at: "" } }], otherwise: answer, at: "" })));
  };
  const asked = [...after.locals].flatMap(([name, { k }]) => (opensInside(cx, k) ? [{ name, layers: layersOf(cx, name, k) }] : []));
  const items = asked.map(({ name, layers }) => listed([{ v: "var", name, at: "" }, ...layers.map(({ k }) => askedOf(name, k))]));
  const params = [...before.locals].map(([name, { k }]) => ({ name, k }));
  const known = [...before.left].flatMap(([on, { tags }]) => {
    const local = before.locals.get(on);
    return local ? knownOf(cx, on, layersOf(cx, on, local.k), tags).map(goesOnWhere) : [];
  });
  const casesOf = (k: K): readonly HeldCase[] => asking.get(k) ?? casesOfType(k, cx.decls).map((c) => (tagsOf(c.holds, cx.decls).length ? c : { tag: c.tag }));
  const { body } = opened({ id: "", name: "", doc: [], params, ret, body: [...known, ...stmts, { s: "return", value: listed(items), at: ASKED }], at: "" }, casesOf);
  const answers = answersIn(body) ?? [];
  return new Map(asked.flatMap(({ name, layers }, i): readonly (readonly [string, Left])[] => {
    const [named, ...byLayer] = itemsIn(answers[i]);
    const depth = Math.max(0, layers.findIndex((layer) => named?.v === "var" && named.name === layer.name));
    const { k, tag } = layers[depth] ?? layers[0];
    // A type that holds no other bare is all that is said of the variable here: that it is that one.
    if (tag !== undefined && !opensInside(cx, k)) return [[name, { tags: new Set([tag]), k }]];
    const all = tagsOf(k, cx.decls);
    const tags = new Set(all.filter((_, place) => {
      const read = itemsIn(byLayer[depth])[place];
      return read?.v === "cases" && read.arms.some(({ value }) => value.v === "var" && value.name === presentOf(ASKED));
    }));
    return depth > 0 || tags.size < all.length ? [[name, { tags, k: heldAs(cx, k, tags) }]] : [];
  }));
};

/** `scope` where that is `known` of a variable. */
export const whereKnown = (cx: Context, known: Known, scope: Scope): Scope => {
  const k = heldKind(scope, known.on);
  return k && opensInside(cx, k) ? { ...scope, left: leftAfter(cx, [goesOnWhere(known)], scope) } : scope;
};
