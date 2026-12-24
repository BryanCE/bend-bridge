/**
 * What every part of the reader shares: the run's context, the names in scope, and what a type declares.
 *
 * @module
 */
import { SymbolFlags, type TypeFlags } from "typescript/async";
import type { Symbol as TsSymbol, Type } from "typescript/async";
import type { ArrowFunction, BinaryExpression, BindingName, CallExpression, Expression, FunctionDeclaration, Identifier, Node, ParameterDeclaration, PropertyAccessExpression, Statement, TemplateExpression, VariableDeclaration } from "typescript/ast";
import { isCallExpression, isIdentifier, isPropertyAccessExpression, isShorthandPropertyAssignment } from "typescript/ast/is";
import { bendTypeOf, casesOfType, tagName } from "@bend-bridge/core";
import type { Decl, K, Problem, Stmt, Value, Where } from "@bend-bridge/core";
import type { Facts } from "../facts.ts";
import type { Target } from "../read-functions.ts";
import { tagOfType, type KindReader, type Site } from "../read-types.ts";
import type { TsProject } from "../ts-project.ts";
import { membersOf, NONE_STANDING, type Standing, stoodFor } from "../type-parameters.ts";
import { bare, methodIn, onlyArgumentIn, placeOf } from "./syntax.ts";

/** A variable's type, and how it was declared. An `index` is the one a counted loop's head declares. `setOf` is the type of the items of one that holds a `Set`, which is an array of those in `k`. `part` is what a name in a callback's pattern reads as: that part of the item, and the IR has no variable for it. */
export type Local = { readonly k: K; readonly by: "parameter" | "const" | "let" | "index"; readonly setOf?: K; readonly part?: Value };

/** What a variable can be at one place: the `tags` of the cases left of its type, and the type `k` it has there, which is that of the value inside the one case left where the host holds that bare. */
export type Left = { readonly tags: ReadonlySet<string>; readonly k: K };

/** The `text` that string variable `of` is known to have at one `end`, by a test of it. */
export type Affix = { readonly of: string; readonly end: "start" | "end"; readonly text: string };

/** The variable `name`, which the reader made to hold what `read` reads: the first item of an array, or what a record has at a key. That is so until one of the variables `of`, which those are read from, is set again. */
export type First = { readonly of: readonly string[]; readonly read: Value; readonly name: string };

/**
 * An arrow function that a `const` local holds. The local is a name for the arrow: each use of it reads as the arrow written there, in the scope of the use. A call
 * reads as the body, where each parameter is another way to write its argument's value, as `asParts` in patterns.ts reads the names of a pattern: an expression has no
 * place for a `let`. `given` holds the names that were given out where it is declared, so each use names the arrow's own variables anew. `isRunning` is true inside its body.
 */
export type Held = { readonly arrow: ArrowFunction; readonly declared: VariableDeclaration; readonly given: ReadonlyMap<number, string>; readonly isRunning: boolean };

/**
 * What is in scope: host variable names by symbol id, each name's type and how it was declared, and the law they are in (undefined in a function).
 * `given` holds the name of every variable of the whole function by symbol id, and `used` every name taken, with its type, those the app didn't write included:
 * the IR binds a name once, so a shadowing `x` is named `x2`.
 * `tested` holds each union variable whose tag was tested as a value, with the cases it could be there: TypeScript narrows the
 * variable by such a test and Bend doesn't. A branch on the variable, or a new value for it, takes it out.
 * `left` holds what each optional variable, and each of several plain values, can still be here. Core says that (`leftAfter` in optional.ts), and not
 * TypeScript's narrowing, which knows more.
 * `affixes` holds what each string variable is known to start or end with here (affixes.ts).
 * `firsts` holds each variable that has an array's first item here, or a record's value at a key, so that a test of the array's length, or of the key, says whether that is present (emptiness.ts).
 * `opened` holds each value, a variable or a field path, that a `?:`, `?.`, `&&` or `||` around this opens, with its name here: an optional one that is present, or a
 * union's, with the `cases` it can be.
 * `trials` holds each test of a union's tag around this that is read as if it said nothing, the outermost first (`readUntold` in narrowing.ts).
 * `functions` holds each local that is a name for an arrow function, by symbol id. `passed` is the function of the app's whose name `e` passes to an array's method:
 * that name reads as a call of it on the variables `args`.
 */
export type Scope = { readonly names: ReadonlyMap<number, string>; readonly locals: ReadonlyMap<string, Local>; readonly given: Map<number, string>; readonly used: Map<string, K>; readonly tested: Map<string, ReadonlySet<string>>; readonly left: ReadonlyMap<string, Left>; readonly affixes: readonly Affix[]; readonly firsts: readonly First[]; readonly opened: readonly { readonly of: Value; readonly name: string; readonly cases: ReadonlySet<string> | undefined }[]; readonly trials: readonly Trial[]; readonly functions: ReadonlyMap<number, Held>; readonly passed?: { readonly e: Expression; readonly args: readonly string[] }; readonly law: string | undefined };

/**
 * A test of the tag of `of`, a value of the union type `k`, while what follows it is read to see whether it has to say which case `of` is: `needed` turns true
 * where it does. `cases` are those `of` could be before the test, where the tests around it don't say.
 */
export type Trial = { readonly of: Value; readonly k: K; readonly cases: ReadonlySet<string> | undefined; needed: boolean };

/** A variable just bound: its name in the IR, and the scope that holds it. */
type Named = { readonly name: string; readonly scope: Scope };

/** A function as the app wrote it: its name, the function itself, and the statement that holds its tag and doc. */
export type Written = { readonly name: Identifier; readonly fn: FunctionDeclaration | ArrowFunction; readonly st: Statement };

/** A function bend-ts translates, as the app wrote it and as the build knows it. `symbol` is what every reference to it resolves to, and `standing` is what its type parameters stand for: nothing, unless it is one instance of a generic function. */
export type Found = { readonly written: Written; readonly target: Target; readonly symbol: TsSymbol; readonly standing: Standing };

/** What a call that leaves an argument out passes in its place: the `default` its parameter is given, or the absent value of an `x?`. */
export type LeftOut = { readonly by: "default" | "question"; readonly value: Value };

/** A parameter, as its function names it or takes it apart. `leftOut` is undefined where every call has to pass it. */
export type Param = { readonly name: BindingName; readonly k: K; readonly leftOut: LeftOut | undefined };

/** A function's parameters, and its result's type. */
export type Signature = { readonly params: readonly Param[]; readonly ret: K };

/**
 * A top-level `const` of the app's, or one entry of an object it is set to: the const's declaration, the type the app gives the value, if any,
 * and the literal the value is, an array or object of literals included; undefined when it is anything else. One whose value `canChange` has no literal:
 * it is an array or an object that nothing keeps the app from changing. An entry that is `leftOut` has none either: the object's type lets it be, so it reads as `undefined`.
 */
export type Constant = { readonly declared: VariableDeclaration; readonly type: Type | undefined; readonly literal: Expression | undefined; readonly canChange: boolean; readonly leftOut?: true };

/** A value read from an expression, with its type. */
export type Operand = { readonly value: Value; readonly k: K };

/** Statements as they are read, and the names in scope after them. Which of those are present there is for `stmts` in statements.ts to say. */
export type Run = { readonly stmts: readonly Stmt[]; readonly scope: Scope };

/** Two expressions of one type: the one that says which type, and the other, which takes it. `swapped` when the one that says it is the second. */
export type Sides = { readonly typed: Expression; readonly other: Expression; readonly swapped: boolean };

/** The arithmetic an operator does. */
export type Arithmetic = "add" | "sub" | "mul" | "div" | "div_ceil" | "div_trunc" | "mod" | "pow";

/** A problem and its fix. */
export type Advice = readonly [problem: string, fix: string];

/** What a TS form the translator doesn't keep is called in a refusal, and how to write it instead. */
export type Refusal = { readonly what: string; readonly fix: string };

/**
 * The readers that call each other: a value holds an operator, and an operator holds values. Each gets the others here, so no
 * file imports in a circle. Each gives undefined for what it refused (already reported). `want` is the type its place expects.
 */
type Readers = {
  /** values.ts: any expression. `value` gives what a place of type `want` takes; for `operand`, `want` only types a literal. */
  readonly value: (cx: Context, e: Expression, want: K | undefined, scope: Scope) => Promise<Value | undefined>;
  readonly operand: (cx: Context, e: Expression, want: K | undefined, scope: Scope) => Promise<Operand | undefined>;
  readonly condition: (cx: Context, e: Expression, scope: Scope, whenOptional?: string) => Promise<Value | undefined>;
  readonly both: (cx: Context, left: Expression, right: Expression, want: K | undefined, scope: Scope) => Promise<readonly [Operand, Operand] | undefined>;
  readonly withOther: (cx: Context, sides: Sides, typed: Operand, want: K, scope: Scope) => Promise<readonly [Operand, Operand] | undefined>;
  readonly kindOf: (cx: Context, v: Value, e: Expression, scope: Scope) => Promise<K | undefined>;
  /** operators.ts: an operator's expression; undefined, and no promise, when `e` isn't one that is translated. */
  readonly operation: (cx: Context, e: Expression, want: K | undefined, scope: Scope) => Promise<Value | undefined> | undefined;
  readonly calculated: (cx: Context, e: BinaryExpression, by: Arithmetic | undefined, want: K | undefined, scope: Scope, rounded?: boolean) => Promise<Value | undefined>;
  readonly extreme: (cx: Context, e: CallExpression, name: "min" | "max", scope: Scope) => Promise<Value | undefined>;
  readonly joinedText: (cx: Context, e: TemplateExpression, scope: Scope) => Promise<Value | undefined>;
  /** calls.ts: the parameters that the function of the app's which `e` names declares; undefined when it names none. */
  readonly declaredBy: (cx: Context, e: Expression) => Promise<readonly ParameterDeclaration[] | undefined>;
  /** arrays.ts: a call of an array's method. */
  readonly overArray: (cx: Context, e: CallExpression, method: PropertyAccessExpression, want: K | undefined, scope: Scope) => Promise<Value | undefined>;
};

/** What a run is given. */
type Given = {
  readonly decls: ReadonlyMap<string, Decl>;
  /** The JSDoc tag that selects one function. */
  readonly tag: string;
  /** The runtime package's name: `law` and `eq` count only when imported from it. */
  readonly runtime: string;
  /** A file's path as messages show it. */
  readonly show: (file: string) => string;
  readonly read: Readers;
};

/** What a run shares wherever it reads. */
type Shared = Given & {
  readonly kOf: KindReader;
  readonly checker: Facts;
  readonly appFiles: TsProject["appFiles"];
  readonly parsed: TsProject["parsed"];
  /** The node a declaration is, where one of the app's own files has it. */
  readonly inApp: TsProject["inApp"];
  /** Whether `name` is one of the app's own files. */
  readonly isAppFile: TsProject["isAppFile"];
  readonly where: (n: Node) => Where;
  /** The functions the app selected, by their symbols' ids, in the order they are found. A generic one is here once, as it is written. */
  readonly selected: Map<number, Found>;
  /** The instances of the selected generic functions, by function and types, in the order they are first called. */
  readonly instances: Map<string, Found>;
  /** The app functions a selected one calls, at any depth, by id, in the order they are first called. A generic one is here once for each instance, by function and types. */
  readonly helpers: Map<string, Found>;
  /** Each function's signature by its id, read once; undefined when it has a problem (already reported). */
  readonly signatures: Map<string, Signature | undefined>;
  /** Each name's constant by its symbol's id, looked up once. */
  readonly constants: Map<number, Constant | undefined>;
  /** The type of each field that its union's cases disagree on, as the checker narrows it where it is read: by the value it is read from, then by its name. */
  readonly narrowed: WeakMap<Value, ReadonlyMap<string, K>>;
};

/** What every part of the reader is given: what the run shares, and the reading of types for the function, or the instance of one, that is read. */
export type Context = Shared & {
  /** What the type parameters of the function being read stand for. */
  readonly standing: Standing;
  /** Every problem found, in order. */
  readonly problems: Problem[];
  /** Report a problem at `n`. */
  readonly refuse: (n: Node, problem: string, fix: string) => undefined;
  /** What `type` is in the type IR. `label` says where it is, and `mentionedBy` what uses it; `site` names one written in place. */
  readonly kindOfType: (type: Type, label: string, mentionedBy: string, site?: Site) => Promise<K | undefined>;
  /** The type at `n`. `label` says what `n` is, and `mentionedBy` what uses its type, when that is more than `n` itself; `site` names one written in place. */
  readonly kindAt: (n: Node, label: string, mentionedBy?: string, site?: Site) => Promise<K | undefined>;
  /** The declared type whose structure `n` has; undefined, with nothing reported, when no one type is. */
  readonly kindLike: (n: Node) => Promise<K | undefined>;
};

/** `text` on one line, where it quotes code that spans lines. */
const onOneLine = (text: string): string => text.replace(/\s*[\r\n]\s*/g, " ");

/** The context that reads a function whose type parameters stand for `standing`, and puts what it finds wrong in `problems`. */
const contextOver = (shared: Shared, standing: Standing, problems: Problem[]): Context => {
  const { checker, kOf, where } = shared;
  const report = (found: Problem): void => {
    problems.push({ where: onOneLine(found.where), problem: onOneLine(found.problem), fix: onOneLine(found.fix) });
  };
  const kindOfType: Context["kindOfType"] = async (type, label, mentionedBy, site) => {
    const r = await kOf.read(type, label, mentionedBy, site, standing);
    if ("k" in r) return r.k;
    r.problems.forEach(report);
    return undefined;
  };
  return {
    ...shared,
    standing,
    problems,
    refuse: (n, problem, fix) => {
      report({ where: where(n), problem, fix });
      return undefined;
    },
    kindOfType,
    kindAt: async (n, label, mentionedBy = label, site) => kindOfType(await checker.getTypeAtLocation(n), `${where(n)} ${label}`, mentionedBy, site),
    kindLike: async (n) => {
      const r = await kOf.read(await checker.getTypeAtLocation(n), where(n), n.getText(), undefined, standing);
      return "k" in r ? r.k : undefined;
    },
  };
};

/** A new run's context, with nothing read yet. */
export const contextFor = ({ checker, appFiles, parsed, inApp, isAppFile }: TsProject, kOf: KindReader, given: Given): Context =>
  contextOver({
    ...given,
    kOf,
    checker,
    appFiles,
    parsed,
    inApp,
    isAppFile,
    where: (n) => placeOf(n, given.show),
    selected: new Map(),
    instances: new Map(),
    helpers: new Map(),
    signatures: new Map(),
    constants: new Map(),
    narrowed: new WeakMap(),
  }, NONE_STANDING, []);

/** What `read` makes of the body of `f`, where each type parameter is what it stands for. A problem every instance of `f` has is reported once. */
export const readWithin = async <R>(cx: Context, { standing }: Found, read: (inside: Context) => Promise<R>): Promise<R> => {
  if (!standing.size) return read(cx);
  const inside = contextOver(cx, standing, []);
  const made = await read(inside);
  const isKnown = (p: Problem): boolean => cx.problems.some((q) => q.where === p.where && q.problem === p.problem && q.fix === p.fix);
  for (const p of inside.problems) if (!isKnown(p)) cx.problems.push(p);
  return made;
};

/** A new variable, named `written` or, when the function already uses that, the first of `written2`, `written3`... that it doesn't. */
export const hold = (scope: Scope, written: string, local: Local): Named => {
  let name = written;
  for (let i = 2; scope.used.has(name); i++) name = `${written}${i}`;
  scope.used.set(name, local.k);
  return { name, scope: { ...scope, locals: new Map(scope.locals).set(name, local) } };
};

export const bind = (scope: Scope, symbol: TsSymbol, written: string, local: Local): Named => {
  const known = scope.given.get(symbol.id);
  const { name, scope: after } = known === undefined ? hold(scope, written, local) : { name: known, scope: { ...scope, locals: new Map(scope.locals).set(known, local) } };
  scope.given.set(symbol.id, name);
  return { name, scope: { ...after, names: new Map(scope.names).set(symbol.id, name) } };
};

export const emptyScope = (law: string | undefined): Scope => ({ names: new Map(), locals: new Map(), given: new Map(), used: new Map(), tested: new Map(), left: new Map(), affixes: [], firsts: [], opened: [], trials: [], functions: new Map(), law });

/** The type variable `name` has here: an optional one that is known to be present has its inner type, and one of several plain values known to be one of them has that one's. */
export const heldKind = (scope: Scope, name: string): K | undefined => scope.left.get(name)?.k ?? scope.locals.get(name)?.k;

export const PASS_RESULT = "compute it outside the proven function and pass the result in";

/** Why the method `name` of `on` is refused, which nothing translates: for what `refused` says of it, where that has a fix of its own, and else with `fix`. */
export const refusedMethod = (refused: ReadonlyMap<string, Refusal>, name: string, on: string, fix: string): Refusal => refused.get(name) ?? { what: `\`${name}\` on ${on}`, fix };

/** Refuse `n`, a form that isn't translated. */
export const refuseForm = (cx: Context, n: Node, { what, fix }: Refusal): undefined => cx.refuse(n, `${what} isn't translated yet`, fix);

/** The one argument that `e`, a call of a method or of a function by its name, takes. */
export const onlyArgument = (cx: Context, e: CallExpression, fix: string): Expression | undefined => {
  const only = onlyArgumentIn(e);
  return only ?? cx.refuse(e, `\`${(methodIn(e)?.name ?? e.expression).getText()}\` is translated only with one argument, and it is given ${e.arguments.length}`, fix);
};

export const final = async (cx: Context, s: TsSymbol | undefined): Promise<TsSymbol | undefined> => (s && s.flags & SymbolFlags.Alias ? await cx.checker.getAliasedSymbol(s) : s);

// In `{ amount }` the name is the property's own; what it reads is a symbol of its own.
export const symbolRead = (cx: Context, id: Identifier): Promise<TsSymbol | undefined> => (isShorthandPropertyAssignment(id.parent) ? cx.checker.getShorthandAssignmentValueSymbol(id.parent) : cx.checker.getSymbolAtLocation(id));

/** Whether `id` is JavaScript's own value `name`, such as `Math`, and not one the app declares. */
export const isGlobal = async (cx: Context, id: Identifier, name: string): Promise<boolean> => {
  const named = await cx.checker.getSymbolAtLocation(id);
  return named !== undefined && named.id === (await cx.checker.resolveName(name, SymbolFlags.Value))?.id;
};

/** The function of JavaScript's own `owner` that a call calls; undefined for any other call. */
export const functionOf = async (cx: Context, owner: "Math" | "Object" | "Number" | "Array", { expression }: CallExpression): Promise<string | undefined> =>
  isPropertyAccessExpression(expression) && isIdentifier(expression.expression) && (await isGlobal(cx, expression.expression, owner)) ? expression.name.text : undefined;

/** A record, and a key of it, as the app writes the two. */
export type KeyOf = { readonly record: Expression; readonly key: Expression };

/** What `e` asks by `Object.hasOwn(record, key)`; undefined for any other expression. */
export const ownAskedIn = async (cx: Context, e: Expression): Promise<KeyOf | undefined> => {
  const call = bare(e);
  if (!isCallExpression(call)) return undefined;
  const [record, key, ...more] = call.arguments;
  return record && key && !more.length && (await functionOf(cx, "Object", call)) === "hasOwn" ? { record, key } : undefined;
};

export const nameIn = async (cx: Context, id: Identifier, scope: Scope): Promise<string | undefined> => {
  const s = await symbolRead(cx, id);
  return s && scope.names.get(s.id);
};

export const declOf = (cx: Context, k: K | undefined): Decl | undefined => (k?.k === "ref" ? cx.decls.get(k.name) : undefined);

/** The declaration of `k` where it is one of several plain values, which `typeof` tells apart; undefined for any other type. */
export const eitherIn = (cx: Context, k: K | undefined): Extract<Decl, { kind: "either" }> | undefined => {
  const d = declOf(cx, k);
  return d?.kind === "either" ? d : undefined;
};

/** The type of a `k` that is known to be one of `tags`: that of the value inside the one case left, where the host holds that bare, else `k`. */
export const heldAs = (cx: Context, k: K, tags: ReadonlySet<string>): K => {
  const [tag, ...others] = tags;
  return (others.length ? undefined : casesOfType(k, cx.decls).find((c) => c.tag === tag)?.holds) ?? k;
};

export const fieldsOfCase = (cx: Context, k: K, tag: string | undefined): ReadonlyMap<string, K> => {
  const d = declOf(cx, k);
  const fields = d?.kind === "union" ? d.cases.find((c) => tagName(c) === tag)?.fields : d?.kind === "record" ? d.fields : undefined;
  return new Map((fields ?? []).map((f) => [f.ts, f.type]));
};

/** The types `n` can have there: a union's members, or its one type. */
export const membersAt = async (cx: Context, n: Node): Promise<readonly Type[]> => membersOf(cx.checker, await cx.checker.getTypeAtLocation(n), cx.standing);

/** The type `e` has there where it is present. */
export const presentTypeAt = async (cx: Context, e: Expression): Promise<Type> => cx.checker.getNonNullableType(await stoodFor(cx.checker, await cx.checker.getTypeAtLocation(e), cx.standing));

/** Whether `type` has one of `flags`, as each member of a union does. A brand is an intersection, and has those of any part of it: a `Nat` is a number. */
const hasFlags = async (type: Type, flags: TypeFlags): Promise<boolean> => {
  if (!type.isUnionType() && !type.isIntersectionType()) return (type.flags & flags) !== 0;
  const parts = await Promise.all((await type.getTypes()).map((part) => hasFlags(part, flags)));
  return type.isUnionType() ? parts.every(Boolean) : parts.some(Boolean);
};

/** Whether each type `e` can have there, where it is present, has one of `flags`. */
export const isAll = async (cx: Context, e: Expression, flags: TypeFlags): Promise<boolean> => hasFlags(await presentTypeAt(cx, e), flags);

/** The tags (field `tagKey`) that the object `e` can have there, by TypeScript's narrowing. */
export const tagsOf = async (cx: Context, e: Expression, tagKey: string): Promise<ReadonlySet<string>> => {
  const tags = new Set<string>();
  for (const member of await membersAt(cx, e)) {
    const field = await cx.checker.getPropertyOfType(member, tagKey);
    const tag = field && tagOfType(await cx.checker.getTypeOfSymbol(field));
    if (tag !== undefined) tags.add(tagName({ tag }));
  }
  return tags;
};

/** The case of a `k` that its field `field` is true of, where that field is the tag and holds a boolean; undefined for any other field. */
export const caseWhenTrue = (cx: Context, k: K | undefined, field: string): string | undefined => {
  const d = declOf(cx, k);
  const held = d?.kind === "union" && d.tagKey === field ? d.cases.find((c) => c.tag === true) : undefined;
  return held && tagName(held);
};

/** Whether `of`, which `written` writes, is one of its type's cases `tags`, as a value. A union variable's cases there go in `scope.tested`. */
export const tagAmong = async (cx: Context, written: Expression, { value: of, k }: Operand, tags: readonly string[], at: Where, scope: Scope): Promise<Value> => {
  const d = declOf(cx, k);
  // A law has no `if` to put the test in, so core says how to write it instead.
  if (of.v === "var" && d?.kind === "union" && scope.law === undefined && !scope.tested.has(of.name)) scope.tested.set(of.name, await tagsOf(cx, written, d.tagKey));
  return { v: "is", of, type: k, tags, at };
};

/** {@link tagAmong}, of the one case `tag`. */
export const tagIs = (cx: Context, written: Expression, of: Operand, tag: string, at: Where, scope: Scope): Promise<Value> => tagAmong(cx, written, of, [tag], at, scope);

/** Whether two types are one type in Bend. */
export const sameKind = (cx: Context, a: K, b: K): boolean => bendTypeOf(a, cx.decls) === bendTypeOf(b, cx.decls);

/** The number `v` writes out; undefined for any other value. */
export const numberOf = (v: Value): number | undefined => (v.v === "lit" && typeof v.value === "number" ? v.value : undefined);

/** The type of a count, and of a position in an array. */
export const NAT: K = { k: "num", bend: "Nat" };

/** A type as a message names it. */
export const kindName = (k: K): string => {
  switch (k.k) {
    case "array": return k.item.k === "maybe" ? `(${kindName(k.item)})[]` : `${kindName(k.item)}[]`;
    case "maybe": return `${kindName(k.inner)} | ${k.style === "nullish" ? "null | undefined" : k.style}`;
    case "num": return k.bend;
    case "ref": return k.name;
    case "bool": return "boolean";
    case "date": return "Date";
    case "string":
    case "map": return k.k;
  }
};

/** The name a value of type `k` goes by when the app takes it apart where it would name it: `lineItem` for a `LineItem`. */
export const nameFor = (k: K): string => kindName(k).replace(/^./, (first) => first.toLowerCase());
