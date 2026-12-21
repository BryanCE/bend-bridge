/**
 * What a piece of TypeScript's syntax writes, told from the syntax alone.
 *
 * @module
 */
import { NodeFlags, SyntaxKind } from "typescript/ast";
import type { ArrowFunction, Expression, Node, PropertyAccessExpression, Statement, VariableDeclarationList } from "typescript/ast";
import { isAsExpression, isBlock, isCallExpression, isConstTypeReference, isExportDeclaration, isImportDeclaration, isNoSubstitutionTemplateLiteral, isNumericLiteral, isParenthesizedExpression, isPostfixUnaryExpression, isPrefixUnaryExpression, isPropertyAccessExpression, isReturnStatement, isStringLiteral } from "typescript/ast/is";

export const isExported = (st: Statement): boolean => st.getModifiers()?.some((m) => m.kind === SyntaxKind.ExportKeyword) ?? false;

/** How a list declares its names; undefined for `var` and `using`, which bend-ts refuses. */
export const declaredBy = ({ flags }: VariableDeclarationList): "const" | "let" | undefined => (flags & NodeFlags.Using ? undefined : flags & NodeFlags.Const ? "const" : flags & NodeFlags.Let ? "let" : undefined);

export const isConst = (list: VariableDeclarationList): boolean => declaredBy(list) === "const";

/** `e` without the parentheses around it. */
export const bare = (e: Expression): Expression => (isParenthesizedExpression(e) ? bare(e.expression) : e);

/** The text `e` writes out, as a string literal; undefined for any other expression. */
export const textIn = (e: Expression): string | undefined => {
  const text = bare(e);
  return isStringLiteral(text) || isNoSubstitutionTemplateLiteral(text) ? text.text : undefined;
};

/** The number `-5` writes out; undefined for any other expression. Bend has one zero, so `-0` is 0. */
export const negativeIn = (e: Expression): number | undefined => {
  const written = bare(e);
  const digits = isPrefixUnaryExpression(written) && written.operator === SyntaxKind.MinusToken ? bare(written.operand) : undefined;
  return digits && isNumericLiteral(digits) ? 0 - Number(digits.text) : undefined;
};

/** The number, text or boolean `e` writes out, without an `as const` on it; undefined for any other expression. */
export const literalIn = (e: Expression): Expression | undefined => {
  const written = bare(e);
  if (isAsExpression(written)) return isConstTypeReference(written.type) ? literalIn(written.expression) : undefined;
  const isLiteral = isNumericLiteral(written) || negativeIn(written) !== undefined || textIn(written) !== undefined || written.kind === SyntaxKind.TrueKeyword || written.kind === SyntaxKind.FalseKeyword;
  return isLiteral ? written : undefined;
};

/** The `xs.name` that `xs.name(...)` calls; undefined for any other expression. */
export const methodIn = (e: Expression): PropertyAccessExpression | undefined => (isCallExpression(e) && isPropertyAccessExpression(e.expression) ? e.expression : undefined);

/** What `e` reads a field of; `e` itself when it reads none. */
export const objectIn = (e: Expression): Expression => {
  const read = bare(e);
  return isPropertyAccessExpression(read) ? read.expression : read;
};

/** What `x++`, `++x`, `x--` or `--x` changes by 1, and which way; undefined for any other expression. */
export const stepIn = (e: Expression): { readonly target: Expression; readonly by: "+" | "-" } | undefined => {
  if (!isPostfixUnaryExpression(e) && !isPrefixUnaryExpression(e)) return undefined;
  if (e.operator === SyntaxKind.PlusPlusToken) return { target: e.operand, by: "+" };
  return e.operator === SyntaxKind.MinusMinusToken ? { target: e.operand, by: "-" } : undefined;
};

/** What `arrow` returns, when that is all it does. */
export const returnedBy = ({ body }: ArrowFunction): Expression | undefined => {
  if (!isBlock(body)) return body;
  const [only, ...rest] = body.statements;
  return only && !rest.length && isReturnStatement(only) ? only.expression : undefined;
};

/** The module that the import or export holding `part` names; undefined when it names none. */
export const moduleNamedAt = (part: Node): string | undefined => {
  for (let n: Node | undefined = part; n; n = n.parent)
    if (isImportDeclaration(n) || isExportDeclaration(n)) return n.moduleSpecifier && isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : undefined;
  return undefined;
};

/** A declaration's doc comment as lines, without its `@` tags. */
export const docOf = (n: Node): string[] =>
  (n.jsDoc ?? []).flatMap((d) => (d.comment ?? []).map((c) => c.text).join("").split(/\r?\n/)).map((l) => l.trim()).filter(Boolean);
