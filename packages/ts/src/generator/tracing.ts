/**
 * Which app files, types and uses of generic types some of the app's exports lead to, by every name they use, at any depth. The files decide
 * what the lock covers: one that is missing here is one whose change a build doesn't see.
 *
 * What a symbol leads to is asked for as soon as the symbol is found, all of one depth together.
 *
 * @module
 */
import { SymbolFlags } from "typescript/async";
import type { Symbol as TsSymbol } from "typescript/async";
import type { Expression, Identifier, Node, SourceFile, TypeReferenceNode } from "typescript/ast";
import { isExportDeclaration, isExportSpecifier, isIdentifier, isImportDeclaration, isImportSpecifier, isImportTypeNode, isLiteralTypeNode, isShorthandPropertyAssignment, isSourceFile, isStringLiteral, isTypeReferenceNode } from "typescript/ast/is";
import type { TsProject } from "./ts-project.ts";

/** Something a file exports, by the name it exports it under. */
export type Exported = { readonly file: string; readonly name: string };

/** A declaration that gives a type its name: an alias, an interface or an enum. */
export const NAMES_A_TYPE = SymbolFlags.TypeAlias | SymbolFlags.Interface | SymbolFlags.Enum;

/** What was reached: the app's files that declare or re-export a name in use, the packages' files that declare or re-export a type in use, the app's named types, and the types that are given type arguments. */
export type Reached = { readonly files: ReadonlySet<string>; readonly packageFiles: ReadonlySet<string>; readonly types: readonly TsSymbol[]; readonly applied: readonly TypeReferenceNode[] };

/** Follow every name that these exports and symbols use. What it gives holds all that was reached so far, by the calls before this one too. */
export type Trace = (exports: readonly Exported[], symbols: readonly TsSymbol[]) => Promise<Reached>;

/** A module an import or export names, and the name it takes from it; no name when it takes the whole module. */
type ModuleUse = { readonly module: Expression; readonly name: string | undefined };

/** Something to follow once, by its key, and how to read what it leads to. */
type Step = { readonly key: string; readonly read: () => Promise<Found> };

/** What one step found itself, and the steps after it. */
type Found = { readonly files: readonly string[]; readonly packageFiles: readonly string[]; readonly types: readonly TsSymbol[]; readonly applied: readonly TypeReferenceNode[]; readonly next: readonly Step[] };

/** The names written in `node`, the types it gives type arguments, and the modules its `import("...")` types name. */
const mentionsIn = (node: Node): { readonly names: readonly Identifier[]; readonly applied: readonly TypeReferenceNode[]; readonly modules: readonly ModuleUse[] } => {
  const names: Identifier[] = [];
  const applied: TypeReferenceNode[] = [];
  const modules: ModuleUse[] = [];
  const visit = (n: Node): void => {
    if (isIdentifier(n)) names.push(n);
    if (isTypeReferenceNode(n) && n.typeArguments?.length) applied.push(n);
    if (isImportTypeNode(n) && isLiteralTypeNode(n.argument) && isStringLiteral(n.argument.literal)) modules.push({ module: n.argument.literal, name: undefined });
    n.forEachChild(visit);
  };
  visit(node);
  return { names, applied, modules };
};

/** The module the import or export that declares an alias takes it from; undefined when it names none. */
const moduleUsedBy = (declared: Node): ModuleUse | undefined => {
  const name = isImportSpecifier(declared) || isExportSpecifier(declared) ? (declared.propertyName ?? declared.name).text : undefined;
  for (let n: Node | undefined = declared; n; n = n.parent)
    if (isImportDeclaration(n) || isExportDeclaration(n)) return n.moduleSpecifier && { module: n.moduleSpecifier, name };
  return undefined;
};

const isDefined = <T>(x: T | undefined): x is T => x !== undefined;

/** The modules that `file` passes on whole, by `export * from "..."`. */
const passedOnBy = (file: SourceFile): readonly Expression[] =>
  file.statements.flatMap((st) => (isExportDeclaration(st) && !st.exportClause && st.moduleSpecifier ? [st.moduleSpecifier] : []));

/** The property that marks one of bend-ts's own numbers, `Nat` and the rest. Their file is part of bend-ts, whose code the lock has. */
const NUMBER_MARK = "__bend";

const isMarked = (declared: Node): boolean => mentionsIn(declared).names.some(({ text }) => text === NUMBER_MARK);

const filesOf = (nodes: readonly Node[]): readonly string[] => nodes.map((node) => node.getSourceFile().fileName);

/** A trace of `project`, with nothing reached yet. */
export const traceOf = ({ checker, inOwnFile, inPackage }: TsProject): Trace => {
  /** The nodes that declare `symbol` in the app's files. */
  const declaredInApp = async (symbol: TsSymbol): Promise<readonly Node[]> => (await Promise.all(symbol.declarations.map(inOwnFile))).filter(isDefined);

  const inPackages = async ({ declarations }: TsSymbol): Promise<readonly Node[]> => (await Promise.all(declarations.map(inPackage))).filter(isDefined);

  /** The nodes that declare `symbol` in a package's files, where it is a type or another name of one, or a type of the package's uses it. No other value of a package's crosses into Bend. */
  const declaredInPackage = async (symbol: TsSymbol, usedInPackage: boolean): Promise<readonly Node[]> => {
    const meant = symbol.flags & SymbolFlags.Alias ? await checker.getAliasedSymbol(symbol) : symbol;
    if (!usedInPackage && !(meant.flags & NAMES_A_TYPE)) return [];
    const [own, type] = await Promise.all([inPackages(symbol), inPackages(meant)]);
    return type.some(isMarked) ? [] : own;
  };

  /** The module that `use` names, as a step; undefined where there is none, or it has no such name. TypeScript resolves a name straight through `export *`, so the files it passes are followed here. */
  const passing = async ({ module, name }: ModuleUse): Promise<Step | undefined> => {
    const symbol = await checker.getSymbolAtLocation(module);
    const member = symbol && name !== undefined ? await checker.getMemberInModuleExports(symbol, name) : undefined;
    if (!symbol || (name !== undefined && !member)) return undefined;
    return {
      key: `module ${symbol.id} ${name ?? "*"}`,
      read: async () => {
        const isPackageType = member !== undefined && (await declaredInPackage(member, false)).length > 0;
        const files = (await declaredInApp(symbol)).filter((node) => isSourceFile(node));
        const packageFiles = isPackageType ? (await inPackages(symbol)).filter((node) => isSourceFile(node)) : [];
        const next = await Promise.all([...files, ...packageFiles].flatMap(passedOnBy).map((passed) => passing({ module: passed, name })));
        return { files: filesOf(files), packageFiles: filesOf(packageFiles), types: [], applied: [], next: next.filter(isDefined) };
      },
    };
  };

  /** What `declared`, one declaration of a symbol, leads to. A module's own is its whole file, and the names taken from it are followed one by one. */
  const readDeclaration = async (declared: Node, isAlias: boolean, usedInPackage: boolean): Promise<Pick<Found, "applied" | "next">> => {
    if (isSourceFile(declared)) return { applied: [], next: [] };
    const source = isAlias ? moduleUsedBy(declared) : undefined;
    const { names, applied, modules } = mentionsIn(declared);
    // In `{ amount }` the name is the property's own; what it reads is a symbol of its own.
    const shorthand = names.flatMap(({ parent }) => (isShorthandPropertyAssignment(parent) ? [parent] : []));
    const [named, read, passed] = await Promise.all([
      Promise.all(names.map(checker.getSymbolAtLocation)),
      Promise.all(shorthand.map(checker.getShorthandAssignmentValueSymbol)),
      Promise.all((source ? [source, ...modules] : modules).map(passing)),
    ]);
    return { applied, next: [...passed, ...[...named, ...read].map((s) => s && stepTo(s, usedInPackage))].filter(isDefined) };
  };

  /** `symbol`, as a step. `usedInPackage` is whether a type of a package's uses it, and not the app itself. */
  const stepTo = (symbol: TsSymbol, usedInPackage: boolean): Step => ({
    key: `symbol ${symbol.id}${usedInPackage ? " in a package" : ""}`,
    read: async () => {
      const isAlias = (symbol.flags & SymbolFlags.Alias) !== 0;
      const [target, declared, packaged] = await Promise.all([isAlias ? checker.getImmediateAliasedSymbol(symbol) : undefined, declaredInApp(symbol), declaredInPackage(symbol, usedInPackage)]);
      const [read, readInPackage] = await Promise.all([Promise.all(declared.map((node) => readDeclaration(node, isAlias, false))), Promise.all(packaged.map((node) => readDeclaration(node, isAlias, true)))]);
      return {
        files: filesOf(declared),
        packageFiles: filesOf(packaged),
        types: !usedInPackage && symbol.flags & NAMES_A_TYPE ? [symbol] : [],
        applied: read.flatMap((d) => d.applied),
        next: [...(target ? [stepTo(target, usedInPackage)] : []), ...[...read, ...readInPackage].flatMap((d) => d.next)],
      };
    },
  });

  const taken = new Set<string>();
  const files = new Set<string>();
  const packageFiles = new Set<string>();
  const types: TsSymbol[] = [];
  const applied: TypeReferenceNode[] = [];

  /** `steps` without those already taken, each once, which are taken now. */
  const untaken = (steps: readonly Step[]): readonly Step[] =>
    steps.filter(({ key }) => {
      const isNew = !taken.has(key);
      taken.add(key);
      return isNew;
    });

  const exportedBy = async ({ file, name }: Exported): Promise<TsSymbol | undefined> => {
    const module = await checker.getSymbolOfSourceFile(file);
    return module && checker.getMemberInModuleExports(module, name);
  };

  return async (exports, symbols) => {
    const named = (await Promise.all(exports.map(exportedBy))).filter(isDefined);
    for (let steps = untaken([...symbols, ...named].map((symbol) => stepTo(symbol, false))); steps.length; ) {
      const found = await Promise.all(steps.map((step) => step.read()));
      for (const each of found) {
        for (const file of each.files) files.add(file);
        for (const file of each.packageFiles) packageFiles.add(file);
        types.push(...each.types);
        applied.push(...each.applied);
      }
      steps = untaken(found.flatMap((each) => each.next));
    }
    return { files, packageFiles, types, applied };
  };
};
