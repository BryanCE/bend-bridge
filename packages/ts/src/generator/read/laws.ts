/**
 * Laws files to host laws: each `law(...)`, the `eq` it returns and the `implies` around it.
 *
 * @module
 */
import { basename } from "node:path";
import { SymbolFlags } from "typescript/async";
import type { Symbol as TsSymbol } from "typescript/async";
import type { ArrowFunction, CallExpression, Expression, VariableDeclaration, VariableStatement } from "typescript/ast";
import { isArrowFunction, isCallExpression, isIdentifier, isImportSpecifier, isVariableStatement } from "typescript/ast/is";
import { innerOf, threw } from "@bend-bridge/core";
import type { HostLaw, K, Value } from "@bend-bridge/core";
import type { DeclaredLaw } from "../read-functions.ts";
import type { Exported } from "../tracing.ts";
import { isLawsFile } from "../select.ts";
import { type Advice, bind, type Context, emptyScope, kindName, type Scope } from "./context.ts";
import { refuseGenericLaw } from "./instances.ts";
import { mixing } from "./operators.ts";
import { alike } from "./optional.ts";
import { docOf, isExported, moduleNamedAt, returnedBy } from "./syntax.ts";

/** The name a source file and its laws file share: `payments` for payments.ts and payments.laws.ts. */
const stemOf = (file: string): string => basename(file).replace(/(\.laws)?\.[cm]?tsx?$/, "");

const fromRuntime = async (cx: Context, callee: Expression, name: string): Promise<boolean> => {
  if (!isIdentifier(callee)) return false;
  const s = await cx.checker.getSymbolAtLocation(callee);
  const spec = s && s.flags & SymbolFlags.Alias ? await (s.declarations?.[0])?.resolve() : undefined;
  if (!spec || !isImportSpecifier(spec)) return false;
  return (spec.propertyName ?? spec.name).text === name && moduleNamedAt(spec) === cx.runtime;
};

/** The claim `e` makes: the two sides of its `eq`, or what its `throws` says throws, and the condition of each `implies` around it, from the outside in. */
type ClaimNodes = { readonly given: readonly Expression[]; readonly lhs: Expression; readonly rhs: Expression | "throws" };

const claimIn = async (cx: Context, e: Expression | undefined): Promise<ClaimNodes | undefined> => {
  if (!e || !isCallExpression(e)) return undefined;
  const [first, second, ...more] = e.arguments;
  if (!first || more.length) return undefined;
  if (!second) {
    const does = isArrowFunction(first) && (await fromRuntime(cx, e.expression, "throws")) ? returnedBy(first) : undefined;
    return does && { given: [], lhs: does, rhs: "throws" };
  }
  if (await fromRuntime(cx, e.expression, "eq")) return { given: [], lhs: first, rhs: second };
  if (!isArrowFunction(second) || !(await fromRuntime(cx, e.expression, "implies"))) return undefined;
  const inner = await claimIn(cx, returnedBy(second));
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

/** Why `eq` of values of types `k` and `other` is refused: they spell absent differently, which `eq` tells apart and Bend, with one absent value, doesn't. Undefined when that isn't so. */
const apart = (k: K, other: K): Advice | undefined =>
  k.k === "maybe" && other.k === "maybe" && k.style !== other.style ? [`eq compares a ${kindName(k)} with a ${kindName(other)}, and undefined never equals null`, "spell the absent value the same way on both sides"] : undefined;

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
  const why = mixing("eq", innerOf(k), innerOf(other)) ?? apart(k, other);
  return why ? cx.refuse(claim.lhs, ...why) : { given, lhs, rhs, k };
};

/** The law that `init`, a call of `law` which `st` exports as `name` from `file`, declares; undefined when it is refused. */
const lawFrom = async (cx: Context, init: CallExpression, st: VariableStatement, { file, name }: Exported): Promise<DeclaredLaw | undefined> => {
  const besideItsSource = isLawsFile(file) && cx.isAppFile(file.replace(/\.laws\.ts$/, ".ts"));
  const stem = stemOf(file);
  if (!besideItsSource) cx.refuse(init.parent, `law ${name} is declared in ${cx.show(file)}; laws live in ${stem}.laws.ts beside ${stem}.ts`, "move it to a .laws.ts file beside the function it is about");
  const arrow = init.arguments[0];
  if (!arrow || !isArrowFunction(arrow)) return cx.refuse(init, `law ${name} doesn't take an arrow function`, "write `law((a: Nat) => eq(lhs, rhs))`");
  const nodes = await claimIn(cx, returnedBy(arrow));
  if (!nodes) return cx.refuse(arrow, `law ${name} doesn't return eq(lhs, rhs)`, "end the law with `eq(lhs, rhs)` or `throws(() => f(x))`, on its own or inside `implies(when, () => ...)`");
  if (arrow.typeParameters?.length) return refuseGenericLaw(cx, name, nodes.lhs, arrow.typeParameters.length);
  const opening = await openingOf(cx, arrow, name);
  const claim = opening && (await claimOf(cx, nodes, opening.scope));
  return claim && { name, doc: docOf(st), params: opening.params, ...claim, at: cx.where(st), file };
};

/** A call of `law` in the app's sources, and the export it declares; undefined when it isn't exported under its own name. */
export type LawCall = { readonly declared: VariableDeclaration; readonly init: CallExpression; readonly st: VariableStatement; readonly exported: Exported | undefined };

/** Every call of the runtime's `law` that declares a constant, in source order. */
export const lawCalls = async (cx: Context): Promise<readonly LawCall[]> => {
  // `law` counts only where the file imports it from the runtime, by name.
  const files = await cx.parsed(cx.appFiles.filter(({ text }) => text.includes(cx.runtime)));
  const calls = files.flatMap((file) => file.statements.filter((st) => isVariableStatement(st)).flatMap((st) => st.declarationList.declarations.flatMap((declared): readonly LawCall[] => {
    const init = declared.initializer;
    if (!init || !isCallExpression(init)) return [];
    return [{ declared, init, st, exported: isIdentifier(declared.name) && isExported(st) ? { file: file.fileName, name: declared.name.text } : undefined }];
  })));
  const isLaw = await Promise.all(calls.map(({ init }) => fromRuntime(cx, init.expression, "law")));
  return calls.filter((_, i) => isLaw[i]);
};

/**
 * Every law these calls declare. A law is `export const name = law((params) => eq(lhs, rhs))`, or the `eq` inside
 * `implies(when, () => ...)`, all imported from the runtime, in the laws file beside a source file.
 */
export const readLaws = async (cx: Context, calls: readonly LawCall[]): Promise<readonly DeclaredLaw[]> => {
  const laws: DeclaredLaw[] = [];
  for (const { declared, init, st, exported } of calls) {
    if (!exported) {
      cx.refuse(declared, "a law must be exported under its own name", "write `export const law_name = law(...)`");
      continue;
    }
    const law = await lawFrom(cx, init, st, exported);
    if (law) laws.push(law);
  }
  return laws;
};
