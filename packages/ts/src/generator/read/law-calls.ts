/**
 * Where the app declares its laws: every call that makes one, found through the checker, so that a law is read or refused and never left out.
 *
 * @module
 */
import { basename, dirname, posix } from "node:path";
import { SymbolFlags } from "typescript/async";
import type { Symbol as TsSymbol } from "typescript/async";
import type { CallExpression, ExportDeclaration, ExportSpecifier, Expression, ImportDeclaration, ImportSpecifier, Node, VariableDeclaration, VariableStatement } from "typescript/ast";
import { isBindingElement, isCallExpression, isElementAccessExpression, isExportAssignment, isExportDeclaration, isExportSpecifier, isIdentifier, isImportClause, isImportDeclaration, isImportSpecifier, isLiteralTypeNode, isNamedExports, isNamedImports, isNamespaceImport, isParenthesizedExpression, isPropertyAccessExpression, isQualifiedName, isShorthandPropertyAssignment, isStringLiteral, isTypeNode, isVariableDeclaration, isVariableDeclarationList, isVariableStatement } from "typescript/ast/is";
import { isLawsFile } from "../select.ts";
import type { Exported } from "../tracing.ts";
import type { SourceFile } from "../ts-project.ts";
import { type Context, final } from "./context.ts";
import { bare, isConst, isExported } from "./syntax.ts";

/** What the reader knows of the runtime package: its functions, and the type of a law. */
const NAMES = ["law", "eq", "implies", "throws", "Law"] as const;
type RuntimeName = (typeof NAMES)[number];

/** What tells the runtime's own things from the app's, whatever the app calls them. */
export type Runtime = {
  /** What `callee` names in the runtime package: by an import, through its namespace or another module, or by a `const` set to it. */
  readonly nameOf: (callee: Expression) => Promise<RuntimeName | undefined>;
  /** What an export of the app's names there. */
  readonly nameOfExport: (exported: TsSymbol) => Promise<RuntimeName | undefined>;
  /** Whether `call` gives a law. */
  readonly givesLaw: (call: CallExpression) => Promise<boolean>;
  /** Whether what `n` reads is the runtime's `law`, however it gets it. */
  readonly isLaw: (n: Node) => Promise<boolean>;
};

/** A call of `law` in the app's sources, and the export it declares; undefined when it isn't exported under its own name. */
export type LawCall = { readonly declared: VariableDeclaration; readonly init: CallExpression; readonly st: VariableStatement; readonly exported: Exported | undefined };

/** The app's laws, how the names of what they call are told, and the exports by which the app's own files pass `law` on. */
export type Laws = { readonly calls: readonly LawCall[]; readonly runtime: Runtime; readonly passedOn: readonly Exported[] };

/** Where a file can take `law` from: the name it has there, whether `module`, as the file `from` writes it, is that place, and a text that a file which names it has. */
export type LawSource = { readonly name: string; readonly isNamed: (module: string, from: string) => boolean; readonly mark: string };

/** `law` as the package `runtime` gives it. */
export const lawOf = (runtime: string): LawSource => ({ name: "law", isNamed: (module) => module === runtime, mark: runtime });

/** The path of a module without its extension, or without the `index` that a folder's name stands for. */
const moduleAt = (path: string): string => path.replaceAll("\\", "/").replace(/\.[cm]?[jt]sx?$/, "").replace(/\/index$/, "");

/** `law` as a file of the app's exports it. A name such as `@/kit`, which tsconfig.json gives a file, is told by its last part. */
export const lawPassedOnBy = ({ file, name }: Exported): LawSource => {
  const own = moduleAt(file);
  return {
    name,
    isNamed: (module, from) => (module.startsWith(".") ? moduleAt(posix.join(dirname(from).replaceAll("\\", "/"), module)) === own : basename(moduleAt(module)) === basename(own)),
    mark: /[\\/]index\.\w+$/.test(file) ? "." : basename(own),
  };
};

/** What an import or an export takes under a name: `law as rule` takes `law`. */
const taken = ({ name, propertyName }: ImportSpecifier | ExportSpecifier): string => (propertyName ?? name).text;

const isDefined = <T>(x: T | undefined): x is T => x !== undefined;

/** Each import and export of `file` that takes from the module of `source`. */
const takesFrom = (file: SourceFile, { isNamed }: LawSource) =>
  file.statements.filter((st) => isImportDeclaration(st) || isExportDeclaration(st)).filter(({ moduleSpecifier: from }) => from && isStringLiteral(from) && isNamed(from.text, file.fileName));

const runtimeOf = async (cx: Context, files: readonly SourceFile[]): Promise<Runtime> => {
  const { checker } = cx;
  const specifiers = files.flatMap((file) => takesFrom(file, lawOf(cx.runtime)).flatMap(({ moduleSpecifier }) => moduleSpecifier ?? []));
  const modules = new Map((await Promise.all(specifiers.map((from) => checker.getSymbolAtLocation(from)))).filter(isDefined).map((module) => [module.id, module]));
  const exported = await Promise.all([...modules.values()].flatMap((module) => NAMES.map(async (name) => ({ name, symbol: await final(cx, await checker.getMemberInModuleExports(module, name)) }))));
  const known = new Map(exported.flatMap(({ name, symbol }) => (symbol ? [[symbol.id, name] as const] : [])));
  const lawTypes = async (): Promise<readonly number[]> => (await Promise.all(exported.flatMap(({ name, symbol }) => (name === "law" && symbol ? [checker.getTypeOfSymbol(symbol)] : [])))).map(({ id }) => id);

  const nameOf = async (callee: Expression, through: ReadonlySet<number>): Promise<RuntimeName | undefined> => {
    const named = bare(callee);
    const at = isPropertyAccessExpression(named) ? named.name : isIdentifier(named) ? named : undefined;
    return at && nameOfSymbol(await checker.getSymbolAtLocation(at), through);
  };
  const nameOfSymbol = async (named: TsSymbol | undefined, through: ReadonlySet<number>): Promise<RuntimeName | undefined> => {
    const symbol = await final(cx, named);
    if (!symbol || through.has(symbol.id)) return undefined;
    const own = known.get(symbol.id);
    if (own || !(symbol.flags & SymbolFlags.BlockScopedVariable)) return own;
    const declared = await cx.inApp(symbol.declarations[0]);
    if (!declared || !isVariableDeclaration(declared) || !declared.initializer || !isVariableDeclarationList(declared.parent) || !isConst(declared.parent)) return undefined;
    return nameOf(declared.initializer, new Set([...through, symbol.id]));
  };
  return {
    nameOf: (callee) => nameOf(callee, new Set()),
    nameOfExport: (symbol) => nameOfSymbol(symbol, new Set()),
    givesLaw: async (call) => {
      const alias = await (await checker.getTypeAtLocation(call)).getAliasSymbol();
      return alias !== undefined && known.get(alias.id) === "Law";
    },
    isLaw: async (n) => {
      const [own, { id }] = await Promise.all([lawTypes(), checker.getTypeAtLocation(isBindingElement(n) ? (n.name ?? n) : n)]);
      return own.includes(id);
    },
  };
};

/** The names by which `file` has the `law` of `source`, and that module as a whole. */
const namesIn = (file: SourceFile, source: LawSource): { readonly laws: ReadonlySet<string>; readonly packages: ReadonlySet<string> } => {
  const [laws, packages] = [new Set<string>(), new Set<string>()];
  for (const st of takesFrom(file, source)) {
    const bindings = isImportDeclaration(st) ? st.importClause?.namedBindings : undefined;
    if (!bindings) continue;
    if (isNamespaceImport(bindings)) packages.add(bindings.name.text);
    else for (const one of bindings.elements) if (taken(one) === source.name) laws.add(one.name.text);
  }
  return { laws, packages };
};

const isCalled = (n: Node): boolean => isCallExpression(n.parent) && n.parent.expression === n;

/** Whether another file can get the runtime's `law` from `file`: it exports it from the package, or does anything with it but call it. */
const passesLawOn = (file: SourceFile, runtime: string): boolean => {
  const passes = takesFrom(file, lawOf(runtime)).some((st) => {
    if (!isExportDeclaration(st) || st.isTypeOnly) return false;
    const { exportClause: names } = st;
    return !names || !isNamedExports(names) || names.elements.some((one) => taken(one) === "law");
  });
  if (passes) return true;
  const { laws, packages } = namesIn(file, lawOf(runtime));
  const visit = (n: Node): boolean => {
    if (isImportDeclaration(n) || isExportDeclaration(n) && n.moduleSpecifier) return false;
    // By `import(...)` or `require(...)`, the package can be under any name.
    if (isStringLiteral(n) && n.text === runtime) return !isLiteralTypeNode(n.parent);
    if (isIdentifier(n) && laws.has(n.text)) return !isCalled(n);
    if (isIdentifier(n) && packages.has(n.text)) {
      const { parent } = n;
      const isRead = isPropertyAccessExpression(parent) && parent.expression === n;
      return isRead ? parent.name.text === "law" && !isCalled(parent) : !isQualifiedName(parent);
    }
    return n.forEachChild((part) => visit(part) || undefined) ?? false;
  };
  return visit(file);
};

/** The name `n` reads something by: `law` for `law`, `x.law`, `x["law"]` and `{ law } = x`; undefined for any other node. */
const nameRead = (n: Node): string | undefined => {
  if (isIdentifier(n)) return n.text;
  if (isPropertyAccessExpression(n)) return n.name.text;
  if (isElementAccessExpression(n)) return isStringLiteral(n.argumentExpression) ? n.argumentExpression.text : undefined;
  if (!isBindingElement(n)) return undefined;
  const from = n.propertyName ?? n.name;
  return from !== undefined && (isIdentifier(from) || isStringLiteral(from)) ? from.text : undefined;
};

/** Whether `st` takes `name` from the module it names: by that name, as its default, or in an `export *` of all the module has. */
const takes = (st: ImportDeclaration | ExportDeclaration, name: string): boolean => {
  if (isExportDeclaration(st) && !st.isTypeOnly && !(st.exportClause && isNamedExports(st.exportClause))) return true;
  if (isImportDeclaration(st) && name === "default" && st.importClause?.name) return true;
  const names = isImportDeclaration(st) ? st.importClause?.namedBindings : st.exportClause;
  return names !== undefined && (isNamedImports(names) || isNamedExports(names)) && names.elements.some((one) => taken(one) === name);
};

/** An `export *`, which gives a module's names without saying them. */
const EXPORTS_ALL = /\bexport\b[^;'"]*\*/;

/** Whether {@link lawTakenIn} could find something in a file with this `text`. Most hold nothing, and only one that could is parsed. */
export const couldTakeLaw = (text: string, { mark, name }: LawSource): boolean => text.includes(mark) && (name === "default" || text.includes(name) || EXPORTS_ALL.test(text));

/**
 * Where `file` first takes `law` from `source`, told without the checker: by its name, under any other, or from the whole module.
 * Which of its values is the module isn't followed, so in a file that has all of it, `law` read from anything counts.
 */
export const lawTakenIn = (file: SourceFile, source: LawSource): Node | undefined => {
  const named = takesFrom(file, source).find((st) => takes(st, source.name));
  if (named) return named;
  let hasModule = namesIn(file, source).packages.size > 0;
  let read: Node | undefined;
  const visit = (n: Node): void => {
    // By `import(...)` or `require(...)`.
    if (isStringLiteral(n) && isCallExpression(n.parent) && source.isNamed(n.text, file.fileName)) hasModule = true;
    if (!read && !isIdentifier(n) && nameRead(n) === source.name) read = n;
    n.forEachChild(visit);
  };
  visit(file);
  return hasModule ? read : undefined;
};

/** What `file` gives another name, by an import, an export or a constant, and what an `export *` passes on under its own. */
const renamedIn = (file: SourceFile): readonly { readonly from: string; readonly to: string }[] => {
  const renamed: { readonly from: string; readonly to: string }[] = [];
  const add = (from: string | undefined, to: string | undefined): void => {
    if (from !== undefined && to !== undefined) renamed.push({ from, to });
  };
  const visit = (n: Node): void => {
    if (isImportSpecifier(n) || isExportSpecifier(n)) add(taken(n), n.name.text);
    if (isImportClause(n)) add("default", n.name?.text);
    if (isExportAssignment(n)) add(nameRead(bare(n.expression)), "default");
    if (isVariableDeclaration(n) && isIdentifier(n.name) && n.initializer) add(nameRead(bare(n.initializer)), n.name.text);
    n.forEachChild(visit);
  };
  visit(file);
  return renamed;
};

/** Every name that `law` can have in `files`: its own, and those it is given in them, at any remove. Something else can have one of them too. */
const namesOfLaw = (files: readonly SourceFile[]): ReadonlySet<string> => {
  const names = new Set(["law"]);
  const renamed = files.flatMap(renamedIn);
  let before: number;
  do {
    before = names.size;
    for (const { from, to } of renamed) if (names.has(from)) names.add(to);
  } while (names.size > before);
  return names;
};

/** Whether `n` is the name of what its parent declares, sets or reads, and reads nothing itself. */
const isOwnName = (n: Node): boolean => {
  const { parent } = n;
  if (isShorthandPropertyAssignment(parent)) return false;
  return ("name" in parent && parent.name === n) || (isBindingElement(parent) && parent.propertyName === n);
};

/** Whether `use` only gives what it reads another name, which the reader follows: `const claim = law`, or `export default law`. */
const isRenaming = (use: Node): boolean => {
  let at = use.parent;
  while (isParenthesizedExpression(at)) at = at.parent;
  return isExportAssignment(at) || (isVariableDeclaration(at) && isIdentifier(at.name) && isVariableDeclarationList(at.parent) && isConst(at.parent));
};

/** Everywhere `file` reads something by one of `names`, apart from its imports, its exports and its types. */
const usesIn = (file: SourceFile, names: ReadonlySet<string>): readonly Node[] => {
  const uses: Node[] = [];
  const visit = (n: Node): void => {
    if (isImportDeclaration(n) || isExportDeclaration(n) || isTypeNode(n)) return;
    const name = isIdentifier(n) && isOwnName(n) ? undefined : nameRead(n);
    if (name !== undefined && names.has(name) && !isRenaming(n)) uses.push(n);
    n.forEachChild(visit);
  };
  visit(file);
  return uses;
};

/** The exports of `files` by which another file can take the runtime's `law`. */
const passedOnIn = async (cx: Context, runtime: Runtime, files: readonly SourceFile[], names: ReadonlySet<string>): Promise<readonly Exported[]> => {
  const found = await Promise.all(files.map(async ({ fileName: file }) => {
    const module = await cx.checker.getSymbolOfSourceFile(file);
    const exported = module ? (await cx.checker.getExportsOfModule(module)).filter(({ name }) => names.has(name)) : [];
    const meant = await Promise.all(exported.map(runtime.nameOfExport));
    return exported.flatMap(({ name }, i) => (meant[i] === "law" ? [{ file, name }] : []));
  }));
  return found.flat();
};

/** The files where a call can make a law, and whether one of them passes `law` on to any other. A laws file is always one of them, however it gets `law`. */
const filesWithLaws = async (cx: Context, asked: readonly SourceFile[]): Promise<{ readonly files: readonly SourceFile[]; readonly passes: boolean }> => {
  if (asked.some((file) => passesLawOn(file, cx.runtime))) return { files: await cx.parsed(cx.appFiles), passes: true };
  const files = asked.filter((file) => {
    const { laws, packages } = namesIn(file, lawOf(cx.runtime));
    return isLawsFile(file.fileName) || laws.size + packages.size > 0;
  });
  return { files, passes: false };
};

/** Each constant that `file` declares at its top level by a call. */
const declaredByCalls = (file: SourceFile): readonly LawCall[] =>
  file.statements.filter((st) => isVariableStatement(st)).flatMap((st) => st.declarationList.declarations.flatMap((declared): readonly LawCall[] => {
    const init = declared.initializer && bare(declared.initializer);
    if (!init || !isCallExpression(init)) return [];
    return [{ declared, init, st, exported: isIdentifier(declared.name) && isExported(st) ? { file: file.fileName, name: declared.name.text } : undefined }];
  }));

/** Every call in `file` that is neither one of `read` nor inside one. */
const otherCalls = (file: SourceFile, read: ReadonlySet<Node>): readonly CallExpression[] => {
  const calls: CallExpression[] = [];
  const visit = (n: Node): void => {
    if (read.has(n)) return;
    if (isCallExpression(n)) calls.push(n);
    n.forEachChild(visit);
  };
  visit(file);
  return calls;
};

/** Whether `n` is inside one of `outer`. */
const isWithin = (n: Node, outer: ReadonlySet<Node>): boolean => {
  for (let at: Node | undefined = n.parent; at; at = at.parent) if (outer.has(at)) return true;
  return false;
};

const WRITE_LAW = "write `export const law_name = law((a: Nat) => eq(lhs, rhs))`";

/** Every law the app declares as a constant, in source order. A call that makes a law anywhere else is refused, and so is `law` where anything but a call or another name takes it. */
export const lawCalls = async (cx: Context): Promise<Laws> => {
  const asked = await cx.parsed(cx.appFiles.filter(({ fileName, text }) => isLawsFile(fileName) || text.includes(cx.runtime)));
  const [runtime, { files, passes }] = await Promise.all([runtimeOf(cx, asked), filesWithLaws(cx, asked)]);
  const declared = files.flatMap(declaredByCalls);
  const names = await Promise.all(declared.map(({ init }) => runtime.nameOf(init.expression)));
  const calls = declared.filter((_, i) => names[i] === "law");
  const read = new Set<Node>(calls.map(({ init }) => init));
  const others = files.flatMap((file) => otherCalls(file, read));
  const gives = await Promise.all(others.map((call) => runtime.givesLaw(call)));
  const unread = others.filter((_, i) => gives[i]);
  const outer = new Set<Node>(unread);
  for (const call of unread.filter((each) => !isWithin(each, outer)))
    if ((await runtime.nameOf(call.expression)) === "law") cx.refuse(call, "a law must be exported under its own name", "write `export const law_name = law(...)`");
    else cx.refuse(call, `\`${call.expression.getText()}\` makes a law, and bend-ts reads a law only where \`law\` itself is called`, WRITE_LAW);
  const reported = new Set<Node>([...read, ...outer]);
  const lawNames = namesOfLaw(files);
  const uses = files.flatMap((file) => usesIn(file, lawNames)).filter((use) => !isWithin(use, reported));
  const areLaw = await Promise.all(uses.map(runtime.isLaw));
  for (const use of uses.filter((_, i) => areLaw[i])) cx.refuse(use, `\`${use.getText()}\` is used here as a value, and bend-ts reads a law only where \`law\` itself is called`, WRITE_LAW);
  return { calls, runtime, passedOn: passes ? await passedOnIn(cx, runtime, files, lawNames) : [] };
};
