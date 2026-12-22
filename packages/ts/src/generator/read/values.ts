/**
 * Expressions to host values: names, literals, constants, fields, objects, arrays, calls and `?:`. Operators are in operators.ts, array methods and positions in arrays.ts, maps by key in maps.ts, and string methods in strings.ts.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { ArrayLiteralExpression, BinaryExpression, CallExpression, ConditionalExpression, Expression, Identifier, Node, ObjectLiteralElementLike, ObjectLiteralExpression, PropertyAccessExpression } from "typescript/ast";
import { isArrayLiteralExpression, isBinaryExpression, isCallExpression, isComputedPropertyName, isConditionalExpression, isElementAccessExpression, isIdentifier, isNewExpression, isNumericLiteral, isObjectLiteralExpression, isOptionalChain, isParenthesizedExpression, isPropertyAccessExpression, isPropertyAssignment, isShorthandPropertyAssignment, isSpreadAssignment, isSpreadElement, isStringLiteral, isTemplateExpression } from "typescript/ast/is";
import { bendTypeOf, innerOf, OPS, optionalOf, overKind } from "@bend-bridge/core";
import type { K, Value } from "@bend-bridge/core";
import { indexed, isOnArray, overRead, PASS_RESULT } from "./arrays.ts";
import { constantIn, memberIn, memberValue, sidesOf, textOf } from "./constants.ts";
import { type Context, declOf, fieldsOfCase, heldKind, isGlobal, kindName, nameIn, NAT, type Operand, type Param, refuseForm, type Refusal, type Scope, type Sides, type Signature, tagsOf } from "./context.ts";
import { isOnMap, keyIn, LISTINGS, mapCall, type MapKind, newMap } from "./maps.ts";
import { REFUSED_OPERATORS, STRING, unlikeSides } from "./operators.ts";
import { absenceTest, absentIn, alike, belowNat, eitherKind, forPlace, isOpenable, lifted, NON_NULL, noneOf, openedIn, OPTIONAL_CALL, OPTIONAL_INDEX, plainOnly, refuseOptional, refuseTruthiness, testedBy, whenPresent, widened } from "./optional.ts";
import { calleeOf, signatureOf } from "./select.ts";
import { textTest, textTestOf } from "./strings.ts";
import { bare, chainIn, type Link, methodIn, objectIn, stepIn, textIn } from "./syntax.ts";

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

/** The `a / b` that is all a call is given; undefined for any other call. */
const divisionIn = ({ arguments: [only, ...rest] }: CallExpression): BinaryExpression | undefined => {
  const division = only && !rest.length ? bare(only) : undefined;
  return division && isBinaryExpression(division) && division.operatorToken.kind === SyntaxKind.SlashToken ? division : undefined;
};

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

/** The function of JavaScript's own `owner` that a call calls; undefined for any other call. */
const functionOf = async (cx: Context, owner: "Math" | "Object", { expression }: CallExpression): Promise<string | undefined> =>
  isPropertyAccessExpression(expression) && isIdentifier(expression.expression) && (await isGlobal(cx, expression.expression, owner)) ? expression.name.text : undefined;

/** Refuse the call `e`, of what is no function of the app's. */
const refuseCall = async (cx: Context, e: CallExpression): Promise<undefined> => {
  const listing = LISTINGS.get((await functionOf(cx, "Object", e)) ?? "");
  return listing ? refuseForm(cx, e, listing) : cx.refuse(e, `\`${e.expression.getText()}\` isn't a function bend-ts translates`, "call a named function declared at the top level of one of your files, or compute the value outside the proven function and pass it in");
};

/** Argument `a`, for parameter `param`. JavaScript puts a default in the place of `undefined`, and Bend doesn't, so one that may be `undefined` is refused there. */
const argumentIn = async (cx: Context, a: Expression, { name, k, leftOut }: Param, scope: Scope): Promise<Value | undefined> => {
  if (leftOut?.by !== "default") return value(cx, a, k, scope);
  if ((await absentIn(cx, a)) === "undefined") return cx.refuse(a, `\`undefined\` is passed for ${name.getText()}, and JavaScript takes its default there`, "leave the argument out, or pass a value");
  const v = await value(cx, a, k, scope);
  const read = v && (k.k === "maybe" ? await kindOf(cx, v, a, scope) : k);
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

/** A call: of an array's, a string's or a `Map`'s method, of `Math`'s, or of a function of the app's. */
const called = async (cx: Context, e: CallExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const at = cx.where(e);
  if (e.questionDotToken) return refuseForm(cx, e, OPTIONAL_CALL);
  const method = methodIn(e);
  if (method && (await isOnArray(cx, method))) return cx.read.overArray(cx, e, method, want, scope);
  const test = method && (await textTestOf(cx, method));
  if (test) return textTest(cx, e, method, test, await operand(cx, method.expression, undefined, scope), scope);
  if (method && (await isOnMap(cx, method))) return mapCall(cx, e, method, await operand(cx, method.expression, undefined, scope), scope);
  const math = await functionOf(cx, "Math", e);
  const division = math === "floor" ? divisionIn(e) : undefined;
  if (division) return cx.read.calculated(cx, division, "div", want, scope, true);
  if (math === "min" || math === "max") return cx.read.extreme(cx, e, math, scope);
  const callee = await calleeOf(cx, e);
  if (!callee) return refuseCall(cx, e);
  if (callee.is === "package") return cx.refuse(e, `${e.expression.getText()} comes from ${callee.name}, which bend-ts doesn't read`, "call it outside the proven function and pass its result in");
  const t = callee.target;
  if (callee.is === "unselected" && scope.law !== undefined) {
    const file = cx.show(t.file);
    return cx.refuse(e, `law ${scope.law} calls ${t.name}, which isn't selected for proving`, `add @${cx.tag} above ${t.name} in ${file}, or list ${file} under "prove" in bend-ts.json`);
  }
  if (callee.is === "unselected" && !cx.helpers.has(t.id)) cx.helpers.set(t.id, callee);
  const signature = await signatureOf(cx, callee);
  const args = signature && (await argumentsOf(cx, e, signature, scope));
  return args && { v: "call", fn: t.id, args, at };
};

/** Whether only a tag test used as a value says that variable `name` is a case with `field`. */
const onlyTested = (cx: Context, name: string, field: string, scope: Scope): boolean => {
  const cases = scope.tested.get(name);
  const d = declOf(cx, heldKind(scope, name));
  if (!cases || d?.kind !== "union" || field === d.tagKey) return false;
  const having = d.cases.filter((c) => c.fields.some((f) => f.ts === field)).map((c) => c.tag);
  return having.length > 0 && [...cases].some((tag) => !having.includes(tag));
};

/** Field `field` of `of`, read at `n`, which a message calls `text`. */
const fieldRead = (cx: Context, n: Node, of: Value, field: string, text: string, scope: Scope): Value | undefined => {
  if (of.v === "var" && onlyTested(cx, of.name, field, scope)) return cx.refuse(n, `\`${text}\` is read where ${of.name}'s case isn't known`, "test the tag in its own if first, and put the rest inside it");
  return { v: "field", of, field, at: cx.where(n) };
};

/** `of.length`: how many items an array has, or a field of that name. */
const lengthOf = (cx: Context, e: PropertyAccessExpression, { value: of, k }: Operand, scope: Scope): Value | undefined => {
  if (k.k === "array") return { v: "over", how: "count", list: of, k: k.item, at: cx.where(e) };
  const text = e.getText();
  if (k.k === "string" || declOf(cx, k)?.kind === "enum") return cx.refuse(e, `\`${text}\` isn't translated: JavaScript counts a string's UTF-16 units, and Bend counts its characters`, PASS_RESULT);
  return fieldRead(cx, e, of, "length", text, scope);
};

/** The field `e` reads, of the value `of` before it. */
const fieldOn = (cx: Context, e: PropertyAccessExpression, of: Operand, scope: Scope): Value | undefined => {
  const read = e.name.text === "length" ? lengthOf(cx, e, of, scope) : fieldRead(cx, e, of.value, e.name.text, e.getText(), scope);
  return read && openedIn(scope, read);
};

/** `of.field`, for any value `of`. */
const fieldOf = async (cx: Context, e: PropertyAccessExpression, scope: Scope): Promise<Value | undefined> => {
  const of = plainOnly(cx, e.expression, await operand(cx, e.expression, undefined, scope), scope);
  return of && fieldOn(cx, e, of, scope);
};

/** What `link` gives of `of`, the value before it. */
const linked = async (cx: Context, { access, call }: Link, of: Operand, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (!call) return fieldOn(cx, access, of, scope);
  if (of.k.k === "array") return overRead(cx, call, access, of, want, scope);
  if (of.k.k === "map") return mapCall(cx, call, access, of, scope);
  const test = await textTestOf(cx, access);
  return test ? textTest(cx, call, access, test, of, scope) : refuseCall(cx, call);
};

/** What chain `e` gives from `of`, the value before `links`. What follows a `?.` is read only where the value before that is present, and the chain is `undefined` where it is absent. */
const chained = async (cx: Context, e: Expression, [link, ...rest]: readonly Link[], of: Operand, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (!link) return of.value;
  const before = link.access.expression;
  const from = async (plain: Operand, inside: Scope): Promise<Value | undefined> => {
    const value = await linked(cx, link, plain, rest.length ? undefined : want, inside);
    if (!value || !rest.length) return value;
    const k = await kindOf(cx, value, link.e, inside);
    return k && chained(cx, e, rest, { value, k }, want, inside);
  };
  if (!link.access.questionDotToken) {
    const plain = plainOnly(cx, before, of, scope);
    return plain && from(plain, scope);
  }
  if (!isOpenable(of)) return cx.refuse(link.e, `\`${before.getText()}\` is a ${kindName(of.k)}, which is never absent`, "write `.` in place of `?.`");
  return whenPresent(cx, e, of, scope, async (inner, inside) => {
    const value = await from(inner, inside);
    const k = value && (await kindOf(cx, value, e, inside));
    if (!k) return undefined;
    const read = want ? widened({ value, k }, want) : { value, k };
    const absent = optionalOf(innerOf(read.k));
    const some = lifted(read, absent);
    return { some: some.value, none: { v: "none", k: eitherKind(some.k, absent), at: cx.where(e) } };
  });
};

/** An object literal's parts: the value it spreads, which comes first, and each property it writes after that. */
type LiteralParts = { readonly spread: Expression | undefined; readonly properties: readonly ObjectLiteralElementLike[] };

const partsIn = (cx: Context, e: ObjectLiteralExpression): LiteralParts | undefined => {
  const [first, ...rest] = e.properties;
  const spread = first && isSpreadAssignment(first) ? first.expression : undefined;
  const properties = spread ? rest : [...e.properties];
  const late = properties.find(isSpreadAssignment);
  return late ? cx.refuse(late, `a spread ${late === rest[0] && spread ? "after another spread" : "after a field"} isn't translated yet`, "put the one spread first") : { spread, properties };
};

/** What an object literal is written from: the value it spreads, and each field it writes. */
type Entries = { readonly spread: Expression | undefined; readonly written: ReadonlyMap<string, Expression> };

const entriesOf = (cx: Context, e: ObjectLiteralExpression): Entries | undefined => {
  const parts = partsIn(cx, e);
  if (!parts) return undefined;
  const written = new Map<string, Expression>();
  for (const p of parts.properties) {
    if (isShorthandPropertyAssignment(p) && isIdentifier(p.name)) written.set(p.name.text, p.name);
    else if (isPropertyAssignment(p) && (isIdentifier(p.name) || isStringLiteral(p.name))) written.set(p.name.text, p.initializer);
    else return cx.refuse(p, "only `field: value` entries and one spread are translated (no methods or computed keys)", "write each field as `name: value`");
  }
  return { spread: parts.spread, written };
};

/** The key property `p` of a map's literal sets, and the expression its value comes from. */
const keyedBy = async (cx: Context, p: ObjectLiteralElementLike, scope: Scope): Promise<{ readonly key: Value; readonly from: Expression } | undefined> => {
  const text = (value: string): Value => ({ v: "lit", k: STRING, value, at: cx.where(p) });
  if (isShorthandPropertyAssignment(p) && isIdentifier(p.name)) return { key: text(p.name.text), from: p.name };
  if (isPropertyAssignment(p)) {
    const { name, initializer: from } = p;
    if (isComputedPropertyName(name)) {
      const key = await keyIn(cx, name.expression, scope);
      return key && { key, from };
    }
    if (isIdentifier(name) || isStringLiteral(name))
      return name.text === "__proto__" ? cx.refuse(p, "`__proto__: value` sets the object's prototype in JavaScript, and adds no key", 'write it as `["__proto__"]: value`') : { key: text(name.text), from };
  }
  return cx.refuse(p, "only `key: value` and `[key]: value` entries and one spread are translated in a map", "write each entry as `[key]: value`");
};

/** The map that `...e` puts the entries of into an object literal of type `want`. JavaScript spreads a `Map` as an object with no entries. */
const baseIn = async (cx: Context, e: Expression, want: MapKind, scope: Scope): Promise<Value | undefined> => {
  const read = plainOnly(cx, e, await operand(cx, e, want, scope), scope);
  if (!read) return undefined;
  const { value: base, k } = read;
  const text = e.getText();
  if (k.k !== "map" || k.style !== "record") return cx.refuse(e, `\`${text}\` is a ${k.k === "map" ? "Map" : kindName(k)}, and only a Record can be spread into a Record`, "write each entry as `[key]: value`");
  return sameKind(cx, k, want) ? base : cx.refuse(e, `\`${text}\` holds ${kindName(k.value)} values, and it is spread into a Record of ${kindName(want.value)} values`, "give both the same type of value");
};

/** An object literal where a map is expected: the map it spreads, or an empty one, with each entry it writes set in order. */
const mapOf = async (cx: Context, e: ObjectLiteralExpression, want: MapKind, scope: Scope): Promise<Value | undefined> => {
  const parts = partsIn(cx, e);
  const base = parts?.spread && (await baseIn(cx, parts.spread, want, scope));
  if (!parts || (parts.spread && !base)) return undefined;
  const entries: { readonly key: Value; readonly value: Value }[] = [];
  for (const p of parts.properties) {
    const keyed = await keyedBy(cx, p, scope);
    const set = keyed && (await value(cx, keyed.from, want.value, scope));
    if (!set) return undefined;
    entries.push({ key: keyed.key, value: set });
  }
  return { v: "entries", entries, ...(base && { base }), k: want, at: cx.where(e) };
};

/** The case of union `type` an object literal makes: the tag it writes, or the one case the value it spreads can be there. */
const caseMade = async (cx: Context, e: ObjectLiteralExpression, { spread, written }: Entries, type: string, tagKey: string): Promise<{ readonly tag: string | undefined } | undefined> => {
  const own = written.get(tagKey);
  if (own) {
    const tag = await textOf(cx, own);
    return tag === undefined ? cx.refuse(own, `the tag ${tagKey} must be a string literal`, `write the case, e.g. \`${tagKey}: "paid"\``) : { tag };
  }
  if (!spread) return { tag: undefined };
  const [tag, ...others] = await tagsOf(cx, spread, tagKey);
  return tag === undefined || others.length ? cx.refuse(e, `\`${spread.getText()}\` doesn't say which case of ${type} this object is`, `write the case, e.g. \`${tagKey}: "paid"\``) : { tag };
};

/** Whether two types are one type in Bend. */
const sameKind = (cx: Context, a: K, b: K): boolean => bendTypeOf(a, cx.decls) === bendTypeOf(b, cx.decls);

/** Field `name`, of type `k`, of an object that spreads `from` (written `spread`) and doesn't write the field itself. */
const supplied = async (cx: Context, spread: Expression, from: Operand, name: string, k: K, scope: Scope): Promise<Value | undefined> => {
  const WRITE_IT = "write the field in the literal";
  const text = spread.getText();
  const d = declOf(cx, from.k);
  const cases = d?.kind === "union" ? await tagsOf(cx, spread, d.tagKey) : new Set([undefined]);
  const kinds = [...cases].map((tag) => fieldsOfCase(cx, from.k, tag).get(name));
  if (!kinds.length || kinds.includes(undefined)) return cx.refuse(spread, `\`${text}\` has no field ${name}, and this object needs it`, WRITE_IT);
  // A field that is plain in every case is one that is present, where this object's is optional.
  const needed = kinds.some((x) => x?.k === "maybe") ? k : innerOf(k);
  const other = kinds.find((x) => x && !sameKind(cx, x, needed));
  if (other) return cx.refuse(spread, `\`${text}\` has a ${kindName(other)} as its ${name}, and this object needs a ${kindName(k)}`, WRITE_IT);
  const read = fieldRead(cx, spread, from.value, name, `${text}.${name}`, scope);
  return read && lifted({ value: read, k: needed }, k).value;
};

/** An object literal: each field its type declares, as written there, or else read from the value it spreads. With no spread, an optional field it leaves out is absent. Where its place expects no type, it is of the declared type its structure equals. */
const made = async (cx: Context, e: ObjectLiteralExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const type = want ?? (await cx.kindLike(e));
  if (type?.k === "map") return mapOf(cx, e, type, scope);
  if (type?.k !== "ref") return cx.refuse(e, "this object's type isn't one of your declared types", "give it a declared type (a return type, a parameter type, or a typed variable)");
  const entries = entriesOf(cx, e);
  const d = cx.decls.get(type.name);
  const tagKey = d?.kind === "union" ? d.tagKey : undefined;
  const which = entries && (tagKey === undefined ? { tag: undefined } : await caseMade(cx, e, entries, type.name, tagKey));
  if (!which) return undefined;
  const { spread, written } = entries;
  const declared = fieldsOfCase(cx, type, which.tag);
  const fields = new Map<string, Value>();
  if (spread) {
    const from = plainOnly(cx, spread, await operand(cx, spread, undefined, scope), scope);
    if (!from) return undefined;
    for (const [name, k] of declared) {
      if (written.has(name)) continue;
      const v = await supplied(cx, spread, from, name, k, scope);
      if (!v) return undefined;
      fields.set(name, v);
    }
  }
  for (const [name, init] of written) {
    if (name === tagKey) continue;
    const v = await value(cx, init, declared.get(name), scope);
    if (!v) return undefined;
    fields.set(name, v);
  }
  const at = cx.where(e);
  for (const [name, k] of declared) if (!fields.has(name) && k.k === "maybe" && k.style !== "null") fields.set(name, { v: "none", k, at });
  return { v: "make", type, tag: which.tag, fields, at };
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

/** The array that `...e` puts the items of into an array literal of type `want`. */
const spreadIn = async (cx: Context, e: Expression, want: Extract<K, { k: "array" }>, scope: Scope): Promise<Value | undefined> => {
  const read = plainOnly(cx, e, await operand(cx, e, want, scope), scope);
  if (!read) return undefined;
  const text = e.getText();
  if (read.k.k !== "array") return cx.refuse(e, `\`${text}\` is a ${kindName(read.k)}, and only an array can be spread into an array`, "spread an array, or build one in TypeScript and pass it in");
  return sameKind(cx, read.k, want) ? read.value : cx.refuse(e, `\`${text}\` is a ${kindName(read.k)}, and it is spread into a ${kindName(want)}`, `make each item a ${kindName(want.item)} first, e.g. \`...${text}.map((x) => x)\``);
};

/** An array literal, read as a list of the item type its place expects. With a spread in it, it is the lists it is written from joined in order: each spread array, and each run of items between them. */
const listOf = async (cx: Context, e: ArrayLiteralExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (want?.k !== "array") return cx.refuse(e, "this array literal isn't where an array type is expected", "give it an array type, e.g. a typed local: `const events: PaymentEvent[] = [...]`");
  const k = want.item;
  const parts: Value[] = [];
  let run: Value[] = [];
  const endRun = (): void => {
    const [first] = run;
    if (first) parts.push({ v: "list", k, items: run, at: first.at });
    run = [];
  };
  for (const element of e.elements) {
    const read = isSpreadElement(element) ? await spreadIn(cx, element.expression, want, scope) : await value(cx, element, k, scope);
    if (!read) return undefined;
    if (isSpreadElement(element)) {
      endRun();
      parts.push(read);
    } else run.push(read);
  }
  const at = cx.where(e);
  if (!parts.length) return { v: "list", k, items: run, at };
  endRun();
  return { v: "join", k, parts, at };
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
