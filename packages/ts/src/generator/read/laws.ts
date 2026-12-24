/**
 * Laws files to host laws: each `law(...)`, the `eq` it returns and the `implies` around it.
 *
 * @module
 */
import { basename } from "node:path";
import type { Symbol as TsSymbol } from "typescript/async";
import type { ArrowFunction, Expression } from "typescript/ast";
import { isArrowFunction, isCallExpression, isIdentifier } from "typescript/ast/is";
import { innerOf, threw } from "@bend-bridge/core";
import type { Decl, HostLaw, K, Value } from "@bend-bridge/core";
import type { DeclaredLaw } from "../read-functions.ts";
import { isLawsFile } from "../select.ts";
import { type Advice, bind, type Context, declOf, emptyScope, kindName, type Scope } from "./context.ts";
import { refuseGenericLaw } from "./instances.ts";
import type { LawCall, Laws, Runtime } from "./law-calls.ts";
import { mixing } from "./operators.ts";
import { alike } from "./optional.ts";
import { bare, docOf, returnedBy } from "./syntax.ts";

/** The name a source file and its laws file share: `payments` for payments.ts and payments.laws.ts. */
const stemOf = (file: string): string => basename(file).replace(/(\.laws)?\.[cm]?tsx?$/, "");

/** The claim `e` makes: the two sides of its `eq`, or what its `throws` says throws, and the condition of each `implies` around it, from the outside in. */
type ClaimNodes = { readonly given: readonly Expression[]; readonly lhs: Expression; readonly rhs: Expression | "throws" };

const claimIn = async (runtime: Runtime, written: Expression | undefined): Promise<ClaimNodes | undefined> => {
  const e = written && bare(written);
  if (!e || !isCallExpression(e)) return undefined;
  const [first, second, ...more] = e.arguments.map(bare);
  if (!first || more.length) return undefined;
  const calls = await runtime.nameOf(e.expression);
  if (!second) {
    const does = calls === "throws" && isArrowFunction(first) ? returnedBy(first) : undefined;
    return does && { given: [], lhs: does, rhs: "throws" };
  }
  if (calls === "eq") return { given: [], lhs: first, rhs: second };
  if (calls !== "implies" || !isArrowFunction(second)) return undefined;
  const inner = await claimIn(runtime, returnedBy(second));
  return inner && { ...inner, given: [first, ...inner.given] };
};

/** A law's parameters by name, and the scope its claim is read in; undefined when one is refused. */
const openingOf = async (cx: Context, arrow: ArrowFunction, law: string): Promise<{ readonly params: HostLaw["params"]; readonly scope: Scope } | undefined> => {
  const params: { name: string; k: K; symbol: TsSymbol }[] = [];
  for (const p of arrow.parameters) {
    const k = isIdentifier(p.name) ? await cx.kindAt(p.name, `law ${law} parameter ${p.name.text}`, undefined, { owner: law, part: p.name.text }) : cx.refuse(p, "a law parameter must be a plain name", "name it, e.g. `(a: Nat)`");
    const symbol = isIdentifier(p.name) ? await cx.checker.getSymbolAtLocation(p.name) : undefined;
    if (k && symbol && isIdentifier(p.name)) params.push({ name: p.name.text, k, symbol });
  }
  if (params.length !== arrow.parameters.length) return undefined;
  const scope = params.reduce((within, p) => bind(within, p.symbol, p.name, { k: p.k, by: "parameter" }).scope, emptyScope(law));
  return { params: params.map(({ name, k }) => ({ name, k })), scope };
};

/** The types of what a value of the type `d` holds. */
const heldBy = (d: Decl): readonly K[] => {
  switch (d.kind) {
    case "record": return d.fields.map(({ type }) => type);
    case "union": return d.cases.flatMap(({ fields }) => fields.map(({ type }) => type));
    case "either": return d.cases.map(({ type }) => type);
    case "tuple": return d.items;
    case "enum": return [];
  }
};

/** The part of `k`, at any depth, that can be both null and undefined; undefined when there is none. `seen` holds the named types looked through: one can hold itself. */
const bothAbsentIn = (cx: Context, k: K, seen = new Set<string>()): K | undefined => {
  if (k.k === "maybe") return k.style === "nullish" ? k : bothAbsentIn(cx, k.inner, seen);
  if (k.k === "array") return bothAbsentIn(cx, k.item, seen);
  if (k.k === "map") return bothAbsentIn(cx, k.value, seen);
  const d = declOf(cx, k);
  if (!d || seen.has(d.name)) return undefined;
  seen.add(d.name);
  for (const held of heldBy(d)) {
    const part = bothAbsentIn(cx, held, seen);
    if (part) return part;
  }
  return undefined;
};

/** Why `eq` of values of type `k` is refused: something in them can be null or undefined, which `eq` tells apart and Bend, with one absent value, doesn't. Undefined when that isn't so. */
const ambiguous = (cx: Context, k: K): Advice | undefined => {
  const part = bothAbsentIn(cx, k);
  const holds = part && part !== k ? `, which holds a ${kindName(part)}` : "";
  return part && [`eq compares a ${kindName(k)}${holds}, and Bend has one absent value for null and undefined`, "let the type have only one of null and undefined, or compare the parts that are never absent"];
};

/** Why `eq` of values of types `k` and `other` is refused: at some depth they spell absent differently. Undefined when that isn't so. */
const apart = (k: K, other: K): Advice | undefined => {
  if (k.k === "array" && other.k === "array") return apart(k.item, other.item);
  if (k.k === "map" && other.k === "map") return apart(k.value, other.value);
  if (k.k !== "maybe" || other.k !== "maybe") return undefined;
  return k.style === other.style ? apart(k.inner, other.inner) : [`eq compares a ${kindName(k)} with a ${kindName(other)}, and undefined never equals null`, "spell the absent value the same way on both sides"];
};

/** What a law says of its parameters: its conditions, and two sides of one type. */
const claimOf = async (cx: Context, claim: ClaimNodes, scope: Scope): Promise<Pick<HostLaw, "given" | "lhs" | "rhs" | "k"> | undefined> => {
  const given: Value[] = [];
  for (const when of claim.given) {
    const v = await cx.read.condition(cx, when, scope);
    if (v) given.push(v);
  }
  if (claim.rhs === "throws") {
    const does = await cx.read.operand(cx, claim.lhs, undefined, scope);
    return does && given.length === claim.given.length ? { given, lhs: does.value, rhs: threw(cx.kOf.outcomes.of(does.k), cx.where(claim.lhs)), k: does.k } : undefined;
  }
  // A side like `[]` has no type of its own, so the other gives the law's type.
  const sides = await cx.read.both(cx, claim.lhs, claim.rhs, undefined, scope);
  if (!sides || given.length !== claim.given.length) return undefined;
  const [{ value: lhs, k }, { value: rhs, k: other }] = alike(cx, sides);
  const why = mixing("eq", innerOf(k), innerOf(other)) ?? ambiguous(cx, k) ?? ambiguous(cx, other) ?? apart(k, other);
  return why ? cx.refuse(claim.lhs, ...why) : { given, lhs, rhs, k };
};

/** The law that `init`, a call of `law` which `st` exports as `name` from `file`, declares; undefined when it is refused. */
const lawFrom = async (cx: Context, runtime: Runtime, { init, st }: Pick<LawCall, "init" | "st">, { file, name }: NonNullable<LawCall["exported"]>): Promise<DeclaredLaw | undefined> => {
  const besideItsSource = isLawsFile(file) && cx.isAppFile(file.replace(/\.laws\.ts$/, ".ts"));
  const stem = stemOf(file);
  if (!besideItsSource) cx.refuse(init.parent, `law ${name} is declared in ${cx.show(file)}; laws live in ${stem}.laws.ts beside ${stem}.ts`, "move it to a .laws.ts file beside the function it is about");
  const arrow = init.arguments[0] && bare(init.arguments[0]);
  if (!arrow || !isArrowFunction(arrow)) return cx.refuse(init, `law ${name} doesn't take an arrow function`, "write `law((a: Nat) => eq(lhs, rhs))`");
  const nodes = await claimIn(runtime, returnedBy(arrow));
  if (!nodes) return cx.refuse(arrow, `law ${name} doesn't return eq(lhs, rhs)`, "end the law with `eq(lhs, rhs)` or `throws(() => f(x))`, on its own or inside `implies(when, () => ...)`");
  if (arrow.typeParameters?.length) return refuseGenericLaw(cx, name, nodes.lhs, arrow.typeParameters.length);
  const opening = await openingOf(cx, arrow, name);
  const claim = opening && (await claimOf(cx, nodes, opening.scope));
  return claim && { name, doc: docOf(st), params: opening.params, ...claim, at: cx.where(st), file };
};

/**
 * Every law these calls declare. A law is `export const name = law((params) => eq(lhs, rhs))`, or the `eq` inside
 * `implies(when, () => ...)`, all imported from the runtime, in the laws file beside a source file.
 */
export const readLaws = async (cx: Context, { calls, runtime }: Laws): Promise<readonly DeclaredLaw[]> => {
  const laws: DeclaredLaw[] = [];
  const places = new Map<string, string>();
  for (const call of calls) {
    const { declared, exported } = call;
    if (!exported) {
      cx.refuse(declared, "a law must be exported under its own name", "write `export const law_name = law(...)`");
      continue;
    }
    const other = places.get(exported.name);
    if (other !== undefined) {
      cx.refuse(declared, `law ${exported.name} is declared in ${other} too`, "give each law a name of its own: all of them go in one Bend file");
      continue;
    }
    places.set(exported.name, cx.where(declared));
    const law = await lawFrom(cx, runtime, call, exported);
    if (law) laws.push(law);
  }
  return laws;
};
