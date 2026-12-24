/**
 * What TypeScript's checker says of the app's nodes, symbols, types and signatures, each asked once a session. The checker runs in another
 * process. Its client sends the requests made in one tick as one message, so ask for facts that don't need each other with `Promise.all`.
 *
 * @module
 */
import type { Checker, IndexKind, Signature, SignatureKind, Symbol as TsSymbol, SymbolFlags, Type, TypeFlags, TypeReference } from "typescript/async";
import type { Node, TypeNode } from "typescript/ast";

/** `ask`, whose answer for each subject is remembered. */
const once = <S, F>(ask: (subject: S) => Promise<F>): ((subject: S) => Promise<F>) => {
  const known = new Map<S, Promise<F>>();
  return (subject) => {
    const held = known.get(subject);
    if (held) return held;
    const asked = ask(subject);
    known.set(subject, asked);
    return asked;
  };
};

/** `ask`, whose answer for each subject and detail is remembered. */
const onceFor = <S, D, F>(ask: (subject: S, detail: D) => Promise<F>): ((subject: S, detail: D) => Promise<F>) => {
  const of = new Map<S, (detail: D) => Promise<F>>();
  return (subject, detail) => {
    const known = of.get(subject) ?? once((d: D) => ask(subject, d));
    of.set(subject, known);
    return known(detail);
  };
};

/** The checker's answers, by the names the checker gives its questions. */
export type Facts = {
  readonly getTypeAtLocation: (node: Node) => Promise<Type>;
  readonly getTypeFromTypeNode: (node: TypeNode) => Promise<Type>;
  readonly getSymbolAtLocation: (node: Node) => Promise<TsSymbol | undefined>;
  readonly getShorthandAssignmentValueSymbol: (node: Node) => Promise<TsSymbol | undefined>;
  readonly getResolvedSignature: (node: Node) => Promise<Signature>;
  readonly getSymbolOfSourceFile: (file: string) => Promise<TsSymbol | undefined>;
  readonly resolveName: (name: string, meaning: SymbolFlags) => Promise<TsSymbol | undefined>;
  readonly getTypeOfSymbol: (symbol: TsSymbol) => Promise<Type>;
  readonly getDeclaredTypeOfSymbol: (symbol: TsSymbol) => Promise<Type>;
  readonly getAliasedSymbol: (symbol: TsSymbol) => Promise<TsSymbol>;
  readonly getImmediateAliasedSymbol: (symbol: TsSymbol) => Promise<TsSymbol | undefined>;
  readonly getExportsOfModule: (symbol: TsSymbol) => Promise<readonly TsSymbol[]>;
  readonly getMemberInModuleExports: (symbol: TsSymbol, name: string) => Promise<TsSymbol | undefined>;
  readonly getPropertiesOfType: (type: Type) => Promise<readonly TsSymbol[]>;
  readonly getPropertyOfType: (type: Type, name: string) => Promise<TsSymbol | undefined>;
  readonly getTypeOfPropertyOfType: (type: Type, name: string) => Promise<Type | undefined>;
  readonly getIndexInfosOfType: Checker["getIndexInfosOfType"];
  readonly getIndexTypeOfType: (type: Type, kind: IndexKind) => Promise<Type | undefined>;
  readonly getSignaturesOfType: (type: Type, kind: SignatureKind) => Promise<readonly Signature[]>;
  readonly getTypeArguments: (type: TypeReference) => Promise<readonly Type[]>;
  readonly getNonNullableType: (type: Type) => Promise<Type>;
  readonly getNullableType: (type: Type, flags: TypeFlags) => Promise<Type>;
  readonly getNeverType: () => Promise<Type>;
  readonly isArrayType: (type: Type) => Promise<boolean>;
  readonly isTupleType: (type: Type) => Promise<boolean>;
  readonly isTypeAssignableTo: (source: Type, target: Type) => Promise<boolean>;
  readonly isReadonlySymbol: (symbol: TsSymbol) => Promise<boolean>;
  readonly typeToString: (type: Type) => Promise<string>;
  readonly getParameterType: (signature: Signature, index: number) => Promise<Type>;
  readonly getReturnTypeOfSignature: (signature: Signature) => Promise<Type>;
  readonly getTypeArgumentsForResolvedSignature: (signature: Signature) => Promise<readonly Type[]>;
};

/** What `checker` says, each answer remembered. */
export const factsOf = (checker: Checker): Facts => ({
  getTypeAtLocation: once((node) => checker.getTypeAtLocation(node)),
  getTypeFromTypeNode: once((node) => checker.getTypeFromTypeNode(node)),
  getSymbolAtLocation: once((node) => checker.getSymbolAtLocation(node)),
  getShorthandAssignmentValueSymbol: once((node) => checker.getShorthandAssignmentValueSymbol(node)),
  getResolvedSignature: once((node) => checker.getResolvedSignature(node)),
  getSymbolOfSourceFile: once((file) => checker.getSymbolOfSourceFile(file)),
  resolveName: onceFor((name, meaning) => checker.resolveName(name, meaning)),
  getTypeOfSymbol: once((symbol) => checker.getTypeOfSymbol(symbol)),
  getDeclaredTypeOfSymbol: once((symbol) => checker.getDeclaredTypeOfSymbol(symbol)),
  getAliasedSymbol: once((symbol) => checker.getAliasedSymbol(symbol)),
  getImmediateAliasedSymbol: once((symbol) => checker.getImmediateAliasedSymbol(symbol)),
  getExportsOfModule: once((symbol) => checker.getExportsOfModule(symbol)),
  getMemberInModuleExports: onceFor((symbol, name) => checker.getMemberInModuleExports(symbol, name)),
  getPropertiesOfType: once((type) => checker.getPropertiesOfType(type)),
  getPropertyOfType: onceFor((type, name) => checker.getPropertyOfType(type, name)),
  getTypeOfPropertyOfType: onceFor((type, name) => checker.getTypeOfPropertyOfType(type, name)),
  getIndexInfosOfType: once((type) => checker.getIndexInfosOfType(type)),
  getIndexTypeOfType: onceFor((type, kind) => checker.getIndexTypeOfType(type, kind)),
  getSignaturesOfType: onceFor((type, kind) => checker.getSignaturesOfType(type, kind)),
  getTypeArguments: once((type) => checker.getTypeArguments(type)),
  getNonNullableType: once((type) => checker.getNonNullableType(type)),
  getNullableType: onceFor((type, flags) => checker.getNullableType(type, flags)),
  getNeverType: () => checker.getNeverType(),
  isArrayType: once((type) => checker.isArrayType(type)),
  isTupleType: once((type) => checker.isTupleType(type)),
  isTypeAssignableTo: onceFor((source, target) => checker.isTypeAssignableTo(source, target)),
  isReadonlySymbol: once((symbol) => checker.isReadonlySymbol(symbol)),
  typeToString: once((type) => checker.typeToString(type)),
  getParameterType: onceFor((signature, index) => checker.getParameterType(signature, index)),
  getReturnTypeOfSignature: once((signature) => checker.getReturnTypeOfSignature(signature)),
  getTypeArgumentsForResolvedSignature: once((signature) => checker.getTypeArgumentsForResolvedSignature(signature)),
});
