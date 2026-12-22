/**
 * The instances of a generic function: one for each list of types that a call in a law or in a translated function uses it with.
 *
 * @module
 */
import { TypeFlags } from "typescript/async";
import type { Signature as TsSignature, Type } from "typescript/async";
import type { CallExpression, Expression, Node, TypeParameterDeclaration } from "typescript/ast";
import { isCallExpression } from "typescript/ast/is";
import type { K } from "@bend-bridge/core";
import { tsTypeOf } from "../emit.ts";
import { namesParameter, type Standing, stoodFor } from "../type-parameters.ts";
import type { Context, Found, Scope } from "./context.ts";
import { signatureOf } from "./select.ts";

/** A call of the function named `called` that writes its type arguments, as an example in a fix. */
const withTypes = (called: string, parameters: number): string => `${called}<${Array.from({ length: parameters }, () => "string").join(", ")}>(...)`;

const concreteLaw = (called: string, parameters: number): string => `state the law for a concrete type, e.g. ${withTypes(called, parameters)}`;

/** The first call in `n`, itself included. */
const callIn = (n: Node): CallExpression | undefined => (isCallExpression(n) ? n : n.forEachChild(callIn));

/** Refuse a law that has type parameters of its own, and says `claim`. */
export const refuseGenericLaw = (cx: Context, law: string, claim: Expression, parameters: number): undefined =>
  cx.refuse(claim, `law ${law} is generic, and a proof is about concrete types`, concreteLaw(callIn(claim)?.expression.getText() ?? "first", parameters));

/** A type parameter, and the type a call gives it: as TypeScript has it, and in the type IR. */
type Argument = { readonly parameter: Type; readonly type: Type; readonly k: K };

/** What call `e` of `f` gives type parameter `p`, which TypeScript resolved to `resolved`; undefined when that is refused. */
const argumentFor = async (cx: Context, e: CallExpression, { written: { fn }, target: { declared } }: Found, p: TypeParameterDeclaration, resolved: Type, scope: Scope): Promise<Argument | undefined> => {
  const named = p.name.text;
  const count = fn.typeParameters?.length ?? 1;
  const type = await stoodFor(cx.checker, resolved, cx.standing);
  // What TypeScript infers where nothing says what the type is, as in `first([])`.
  if (type.flags & (TypeFlags.Unknown | TypeFlags.Never))
    return cx.refuse(e, `nothing says what ${named} of ${declared} is in \`${e.getText()}\``, scope.law === undefined ? `write the type, e.g. ${withTypes(declared, count)}` : concreteLaw(declared, count));
  const parameter = await cx.checker.getTypeAtLocation(p);
  if (cx.standing.has(parameter.id) && (await namesParameter(cx.checker, type)))
    return cx.refuse(e, `\`${e.getText()}\` calls ${declared} again with a type made from its own ${named}, so there is no end to the types it is used with`, "call it with the type it has, or write the inner call as a function of its own");
  const k = await cx.kindOfType(type, `${cx.where(e)} ${named} in \`${e.getText()}\``, `\`${e.getText()}\``, { owner: declared, part: named });
  return k && { parameter, type, k };
};

/** What the type parameters stand for in a body used with `args`. A type made from one of the caller's own needs what those stand for too. */
const standingFor = async (cx: Context, args: readonly Argument[]): Promise<Standing> => {
  const own = args.map(({ parameter, type }) => [parameter.id, type] as const);
  for (const { type } of args) if (await namesParameter(cx.checker, type)) return new Map([...cx.standing, ...own]);
  return new Map(own);
};

/** The instance of the generic function `f` for `args`, whose signature is `signature`: the one an earlier call asked for, or a new one, put in `known`. */
const instanceFor = async (cx: Context, f: Found, args: readonly Argument[], signature: TsSignature, known: Map<string, Found>): Promise<Found> => {
  const kinds = JSON.stringify(args.map(({ k }) => k));
  const same = known.get(`${f.target.id}<${kinds}>`);
  if (same) return same;
  const written = `<${args.map(({ k }) => tsTypeOf(k, cx.decls)).join(", ")}>`;
  const ids = new Set([...known.values()].map(({ target }) => target.id));
  // Two types of one name, from two files, are written alike.
  let suffix = written;
  for (let i = 2; ids.has(f.target.id + suffix); i++) suffix = `${written}#${i}`;
  const instance: Found = { ...f, target: { ...f.target, id: f.target.id + suffix, name: f.target.declared + suffix }, standing: await standingFor(cx, args) };
  known.set(`${f.target.id}<${kinds}>`, instance);
  await signatureOf(cx, instance, signature);
  return instance;
};

/** The instance of the generic function `f` that call `e` uses, with the type arguments TypeScript resolved there; undefined when one is refused. */
export const instanceAt = async (cx: Context, e: CallExpression, f: Found, known: Map<string, Found>, scope: Scope): Promise<Found | undefined> => {
  const signature = await cx.checker.getResolvedSignature(e);
  const resolved = await cx.checker.getTypeArgumentsForResolvedSignature(signature);
  const args: Argument[] = [];
  for (const [i, p] of (f.written.fn.typeParameters ?? []).entries()) {
    const type = resolved[i];
    if (!type) return cx.refuse(e, `TypeScript can't tell which types \`${e.getText()}\` uses ${f.target.declared} with`, "run tsc on your project and fix the error it reports here first");
    const argument = await argumentFor(cx, e, f, p, type, scope);
    if (!argument) return undefined;
    args.push(argument);
  }
  return instanceFor(cx, f, args, signature, known);
};
