/**
 * Production runs the proven code: every value reference to an original `@bend-ts` function is a
 * bypass, except where the original must be seen (its own declaration, calls between translated
 * functions, the laws, and the generated proven entry). Resolved through the checker, so a barrel,
 * an alias or a same-file call is caught however it is spelled. Type-only references
 * (`typeof step`, `import type`) don't run code and are allowed.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { Node } from "typescript/ast";
import { isImportClause, isImportSpecifier, isExportSpecifier } from "typescript/ast/is";
import type { Problem } from "@bend-bridge/core";
import type { Target } from "./read-functions.ts";
import type { TsProject } from "./ts-project.ts";

/** Whether `n` sits in a type position or a type-only import or export, where it runs nothing. */
const typeOnly = (n: Node): boolean => {
  for (let p: Node | undefined = n; p && p.kind !== SyntaxKind.SourceFile; p = p.parent) {
    if (p.kind === SyntaxKind.TypeQuery) return true;
    if ((isImportSpecifier(p) || isExportSpecifier(p)) && p.isTypeOnly) return true;
    if (isImportClause(p) && p.phaseModifier === SyntaxKind.TypeKeyword) return true;
  }
  return false;
};

/**
 * Every place app code reaches an original target at run time.
 * @param allowed whether a file may reference the originals (the laws files and the generated proven entries)
 * @param entryOf the proven entry a target's callers import instead, as messages show it
 */
export async function bypasses(project: TsProject, targets: readonly Target[], allowed: (file: string) => boolean, entryOf: (t: Target) => string, show: (file: string) => string): Promise<Problem[]> {
  const problems: Problem[] = [];
  const insideTarget = (n: Node): boolean => {
    for (let p: Node | undefined = n.parent; p && p.kind !== SyntaxKind.SourceFile; p = p.parent)
      if (p.kind === SyntaxKind.FunctionDeclaration && targets.some((t) => t.file === n.getSourceFile().fileName && p.getStart() === t.start)) return true;
    return false;
  };
  for (const file of project.appFiles) {
    if (allowed(file.fileName)) continue;
    for (const t of targets) {
      for (const handle of await project.checker.getReferencesToSymbolInFile(file.fileName, t.symbol)) {
        const n = await handle.resolve();
        if (!n || typeOnly(n) || insideTarget(n)) continue;
        if (file.fileName === t.file && n.getStart() === t.nameStart) continue;
        problems.push({
          where: `${show(file.fileName)}:${file.getLineAndCharacterOfPosition(n.getStart(file)).line + 1}`,
          problem: `this reaches the original ${t.name}, not the proven one`,
          fix: `import ${t.name} from ${entryOf(t)} (the original stays for translation and the laws)`,
        });
      }
    }
  }
  return problems;
}
