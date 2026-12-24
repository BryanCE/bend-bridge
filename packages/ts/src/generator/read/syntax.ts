/**
 * What a piece of TypeScript's syntax writes, told from the syntax alone.
 *
 * @module
 */
import { NodeFlags, SyntaxKind } from "typescript/ast";
import type { ArrowFunction, BindingName, CallExpression, Expression, ForOfStatement, ForStatement, Identifier, Node, ObjectLiteralElementLike, PropertyAccessExpression, SourceFile, Statement, TypeNode, VariableDeclarationList, WhileStatement } from "typescript/ast";
import { isArrayBindingPattern, isArrayLiteralExpression, isArrowFunction, isAsExpression, isBinaryExpression, isBlock, isBreakStatement, isCallExpression, isConstTypeReference, isContinueStatement, isElementAccessExpression, isExportDeclaration, isExpressionStatement, isForOfStatement, isForStatement, isFunctionDeclaration, isIdentifier, isImportDeclaration, isNoSubstitutionTemplateLiteral, isNumericLiteral, isObjectLiteralExpression, isOptionalChain, isParenthesizedExpression, isPostfixUnaryExpression, isPrefixUnaryExpression, isPropertyAccessExpression, isPropertyAssignment, isReturnStatement, isSatisfiesExpression, isShorthandPropertyAssignment, isStringLiteral, isSwitchStatement, isTypeOfExpression, isVariableDeclarationList, isWhileStatement } from "typescript/ast/is";

const hasModifier = (st: Statement, kind: SyntaxKind): boolean => st.getModifiers()?.some((m) => m.kind === kind) ?? false;

export const isExported = (st: Statement): boolean => hasModifier(st, SyntaxKind.ExportKeyword);

/** Whether `st` is written `export default`, so what it declares is exported under no name of its own. */
export const isDefault = (st: Statement): boolean => hasModifier(st, SyntaxKind.DefaultKeyword);

/** How a list declares its names; undefined for `var` and `using`, which bend-ts refuses. */
export const declaredBy = ({ flags }: VariableDeclarationList): "const" | "let" | undefined => (flags & NodeFlags.Using ? undefined : flags & NodeFlags.Const ? "const" : flags & NodeFlags.Let ? "let" : undefined);

export const isConst = (list: VariableDeclarationList): boolean => declaredBy(list) === "const";

/** `e` without the parentheses around it. */
export const bare = (e: Expression): Expression => (isParenthesizedExpression(e) ? bare(e.expression) : e);

/** What `e` joins by operator `token`, from left to right: `a`, `b` and `c` of `a && b && c`. `e` alone when it joins nothing by it. */
export const joinedBy = (e: Expression, token: SyntaxKind): readonly [Expression, ...Expression[]] => {
  const written = bare(e);
  return isBinaryExpression(written) && written.operatorToken.kind === token ? [...joinedBy(written.left, token), written.right] : [e];
};

/** A condition: that `e` is true, or, where `holds` is false, that it is false. */
export type Alternative = { readonly e: Expression; readonly holds: boolean };

/** The conditions that `condition` is true for any one of, from left to right: `a` and `b` for `a || b`, and the opposites of the two for `!(a && b)`. With `holds` false, those it is false for any one of. */
export const alternativesIn = (condition: Expression, holds = true): readonly Alternative[] => {
  const e = bare(condition);
  if (isPrefixUnaryExpression(e) && e.operator === SyntaxKind.ExclamationToken) return alternativesIn(e.operand, !holds);
  const parts = joinedBy(e, holds ? SyntaxKind.BarBarToken : SyntaxKind.AmpersandAmpersandToken);
  return parts.length > 1 ? parts.flatMap((part) => alternativesIn(part, holds)) : [{ e, holds }];
};

/** What `typeof x` asks about, the `x`; undefined for any other expression. */
export const typeofIn = (e: Expression): Expression | undefined => {
  const asks = bare(e);
  return isTypeOfExpression(asks) ? bare(asks.expression) : undefined;
};

/** Whether `n` has the name `name` anywhere in it. */
export const mentions = (n: Node, name: string): boolean => (isIdentifier(n) && n.text === name) || (n.forEachChild((part) => mentions(part, name) || undefined) ?? false);

/** The text `e` writes out, as a string literal; undefined for any other expression. */
export const textIn = (e: Expression): string | undefined => {
  const text = bare(e);
  return isStringLiteral(text) || isNoSubstitutionTemplateLiteral(text) ? text.text : undefined;
};

/** The boolean `e` writes out; undefined for any other expression. */
export const booleanIn = (e: Expression): boolean | undefined => {
  const { kind } = bare(e);
  return kind === SyntaxKind.TrueKeyword ? true : kind === SyntaxKind.FalseKeyword ? false : undefined;
};

/** The number `5` writes out; undefined for any other expression, one below zero included. */
export const numberIn = (e: Expression): number | undefined => {
  const written = bare(e);
  return isNumericLiteral(written) ? Number(written.text) : undefined;
};

/** The number `-5` writes out; undefined for any other expression. Bend has one zero, so `-0` is 0. */
export const negativeIn = (e: Expression): number | undefined => {
  const written = bare(e);
  const digits = isPrefixUnaryExpression(written) && written.operator === SyntaxKind.MinusToken ? numberIn(written.operand) : undefined;
  return digits === undefined ? undefined : 0 - digits;
};

/** The number `e` writes out, of either sign; undefined for any other expression. */
export const signedIn = (e: Expression): number | undefined => numberIn(e) ?? negativeIn(e);

/** An expression without the `as const` and `satisfies T` around it, whether it had the first, and the `T` of the second. */
type Asserted = { readonly written: Expression; readonly isConst: boolean; readonly satisfies: TypeNode | undefined };

/** What `e` writes inside each `as const` and `satisfies T` on it. */
export const assertedIn = (e: Expression): Asserted => {
  const written = bare(e);
  if (isSatisfiesExpression(written)) return { ...assertedIn(written.expression), satisfies: written.type };
  return isAsExpression(written) && isConstTypeReference(written.type) ? { ...assertedIn(written.expression), isConst: true } : { written, isConst: false, satisfies: undefined };
};

/** The name that property `p` of an object literal sets, and the expression its value comes from; undefined for a spread, a method, a computed name, and `__proto__: value`, which sets no property. */
export const propertyIn = (p: ObjectLiteralElementLike): { readonly name: string; readonly from: Expression } | undefined => {
  if (isShorthandPropertyAssignment(p) && isIdentifier(p.name)) return { name: p.name.text, from: p.name };
  return isPropertyAssignment(p) && (isIdentifier(p.name) || isStringLiteral(p.name)) && p.name.text !== "__proto__" ? { name: p.name.text, from: p.initializer } : undefined;
};

/** The expressions that the array or object literal `e` is written from; undefined for any other expression, and for an object that sets anything but plain properties. */
export const partsWritten = (e: Expression): readonly Expression[] | undefined => {
  if (isArrayLiteralExpression(e)) return [...e.elements];
  if (!isObjectLiteralExpression(e)) return undefined;
  const parts = e.properties.map((p) => propertyIn(p)?.from);
  return parts.every((part) => part !== undefined) ? parts : undefined;
};

/** The number, text or boolean `e` writes out, without an `as const` or a `satisfies` on it; undefined for any other expression. */
export const literalIn = (e: Expression): Expression | undefined => {
  const { written } = assertedIn(e);
  const isLiteral = signedIn(written) !== undefined || textIn(written) !== undefined || booleanIn(written) !== undefined;
  return isLiteral ? written : undefined;
};

/** The `xs.name` that `xs.name(...)` calls; undefined for any other expression. */
export const methodIn = (e: Expression): PropertyAccessExpression | undefined => (isCallExpression(e) && isPropertyAccessExpression(e.expression) ? e.expression : undefined);

/** The one argument that the call `e` is given; undefined where it is given another number of them. */
export const onlyArgumentIn = ({ arguments: [only, ...more] }: CallExpression): Expression | undefined => (more.length ? undefined : only);

/** One link of a chain, which `e` writes: the field `access` reads, or the `call` of the method it names. */
export type Link = { readonly e: Expression; readonly access: PropertyAccessExpression; readonly call: CallExpression | undefined };

/** A chain with a `?.` in it: the value before its first `?.`, and each link from there on, in order. */
type Chain = { readonly base: Expression; readonly links: readonly Link[] };

/** The link `e` ends with; undefined when it ends with no field and no method, or calls one by `?.()`. */
const linkIn = (e: Expression): Link | undefined => {
  if (isPropertyAccessExpression(e)) return { e, access: e, call: undefined };
  const access = methodIn(e);
  return access && isCallExpression(e) && !e.questionDotToken ? { e, access, call: e } : undefined;
};

/** The chain `e` is, such as `a?.b.c`; undefined for any other expression. Parentheses end a chain. */
export const chainIn = (e: Expression): Chain | undefined => {
  const link = isOptionalChain(e) ? linkIn(e) : undefined;
  if (!link) return undefined;
  const base = link.access.expression;
  const before = chainIn(base);
  return before ? { base: before.base, links: [...before.links, link] } : { base, links: [link] };
};

/** What `e` reads a field or an item of, or calls a method of; `e` itself when it does none of those. */
export const objectIn = (e: Expression): Expression => {
  const read = bare(e);
  return isPropertyAccessExpression(read) || isElementAccessExpression(read) ? read.expression : (methodIn(read)?.expression ?? read);
};

/** A path of fields, such as `a.b.c`: what it starts from, and each field read from there on. */
type FieldPath = { readonly root: Expression; readonly fields: readonly PropertyAccessExpression[] };

/** The path of fields `e` reads. It has none when `e` reads no field. */
export const fieldPathIn = (e: Expression): FieldPath => {
  const read = bare(e);
  if (!isPropertyAccessExpression(read)) return { root: read, fields: [] };
  const { root, fields } = fieldPathIn(read.expression);
  return { root, fields: [...fields, read] };
};

/** The names of the fields read from `e` where it is written, in order: `b` and `c` for the `a` of `a.b.c`, and none where `a` is used whole. */
export const fieldsReadFrom = ({ parent }: Expression): readonly string[] => {
  if (isParenthesizedExpression(parent)) return fieldsReadFrom(parent);
  return isPropertyAccessExpression(parent) ? [parent.name.text, ...fieldsReadFrom(parent)] : [];
};

/** What a step changes by 1, and which way. */
type Step = { readonly target: Expression; readonly by: "+" | "-" };

/** The step `x++`, `++x`, `x--` or `--x` is; undefined for any other expression. */
export const stepIn = (e: Expression): Step | undefined => {
  if (!isPostfixUnaryExpression(e) && !isPrefixUnaryExpression(e)) return undefined;
  if (e.operator === SyntaxKind.PlusPlusToken) return { target: e.operand, by: "+" };
  return e.operator === SyntaxKind.MinusMinusToken ? { target: e.operand, by: "-" } : undefined;
};

/** Whether `e` reads the variable `name`. */
export const isNamed = (e: Expression, name: string): boolean => {
  const read = bare(e);
  return isIdentifier(read) && read.text === name;
};

/** What the update of a loop does to its index: a step, and what that adds or takes away, undefined where it is written as one more or one less. */
type Update = Step & { readonly size: Expression | undefined };

/** `target` stepped by what `size` writes. */
const steppedBy = (target: Expression, by: Step["by"], size: Expression): Update => ({ target, by, size: numberIn(size) === 1 ? undefined : size });

/** The update `x = x + n` or `x = x - n` is; undefined for any other assignment. */
const writtenOut = (target: Expression, given: Expression): Update | undefined => {
  const to = bare(target);
  const sum = bare(given);
  if (!isIdentifier(to) || !isBinaryExpression(sum) || !isNamed(sum.left, to.text)) return undefined;
  if (sum.operatorToken.kind === SyntaxKind.PlusToken) return steppedBy(target, "+", sum.right);
  return sum.operatorToken.kind === SyntaxKind.MinusToken ? steppedBy(target, "-", sum.right) : undefined;
};

/** The update `x += n`, `x -= n`, `x = x + n` or `x = x - n` is; undefined for any other expression. */
const longStepIn = (e: Expression): Update | undefined => {
  if (!isBinaryExpression(e)) return undefined;
  const { kind } = e.operatorToken;
  if (kind === SyntaxKind.EqualsToken) return writtenOut(e.left, e.right);
  if (kind === SyntaxKind.PlusEqualsToken) return steppedBy(e.left, "+", e.right);
  return kind === SyntaxKind.MinusEqualsToken ? steppedBy(e.left, "-", e.right) : undefined;
};

/** The step that `e`, the update of a loop, makes, however it writes it; undefined when it makes none. */
const updateIn = (e: Expression): Update | undefined => {
  const update = bare(e);
  const step = stepIn(update);
  return step ? { ...step, size: undefined } : longStepIn(update);
};

/** What a counted loop goes up or down to, `by` a step a round: its bound, which is itself counted when the loop goes `through` it (`i <= b`, `i >= b`). */
type Limit = { readonly by: Step["by"]; readonly bound: Expression; readonly through: boolean };

/** The tests that go on until a loop which steps that way gets to its bound: the one that stops before it, and the one that goes through it. */
const LIMITS = {
  "+": { before: SyntaxKind.LessThanToken, through: SyntaxKind.LessThanEqualsToken, written: "a `for` loop with a condition other than `i < n` or `i <= n`" },
  "-": { before: SyntaxKind.GreaterThanToken, through: SyntaxKind.GreaterThanEqualsToken, written: "a `for` loop that counts down with a condition other than `i > n` or `i >= n`" },
} as const;

/** What the test `condition` says that `index` goes to, in a loop that steps that way: `i < b` or `i <= b` up, `i > b` or `i >= b` down; undefined for any other test. */
const limitIn = (condition: Expression, by: Step["by"]): (Limit & { readonly index: Identifier }) | undefined => {
  const test = bare(condition);
  if (!isBinaryExpression(test)) return undefined;
  const index = bare(test.left);
  const { kind } = test.operatorToken;
  const { before, through } = LIMITS[by];
  return isIdentifier(index) && (kind === before || kind === through) ? { index, by, bound: test.right, through: kind === through } : undefined;
};

/** What the head of a counted loop writes: its index, the value that starts at, what it goes to, and the size of its step ({@link Update}). */
type Counting = Limit & Pick<Update, "size"> & { readonly index: Identifier; readonly from: Expression };

/** The index `st` declares and the value it starts at; or what the loop is called, when it declares anything else. */
const startIn = ({ initializer: head }: ForStatement): Pick<Counting, "index" | "from"> | string => {
  if (!head) return "a `for` loop with no start";
  if (!isVariableDeclarationList(head) || declaredBy(head) !== "let") return "a `for` loop that doesn't declare its index with let";
  const [only, ...others] = head.declarations;
  if (others.length) return "a `for` loop with more than one variable";
  if (!only || !isIdentifier(only.name)) return "a `for` loop that takes a value apart";
  return only.initializer ? { index: only.name, from: only.initializer } : "a `for` loop with no start";
};

/** The head of `st`, when that is `let i = a; i < b; i++`, `let i = a; i > b; i--` or their like, with a step of any size; or what the loop is called, when it is any other. */
export const countingIn = (st: ForStatement): Counting | string => {
  const start = startIn(st);
  if (typeof start === "string") return start;
  if (!st.condition) return "a `for` loop with no condition";
  if (!st.incrementor) return "a `for` loop with no update";
  const step = updateIn(st.incrementor);
  if (!step || !isNamed(step.target, start.index.text)) return "a `for` loop with an update that doesn't add to its index or take from it";
  const limit = limitIn(st.condition, step.by);
  return limit?.index.text === start.index.text ? { ...limit, ...start, size: step.size } : LIMITS[step.by].written;
};

/** Whether `n` is a loop that bend-ts reads. */
export const isLoop = (n: Node): n is ForOfStatement | ForStatement | WhileStatement => isForOfStatement(n) || isForStatement(n) || isWhileStatement(n);

/** Whether `n`, a part of a loop's body, has a `break` or a `continue` of that loop in it, and not only of a loop or a `switch` inside it. */
const cutsShort = (n: Node, inSwitch = false): boolean =>
  isContinueStatement(n) || (isBreakStatement(n) && !inSwitch) || (!isLoop(n) && (n.forEachChild((part) => cutsShort(part, inSwitch || isSwitchStatement(n)) || undefined) ?? false));

/** What a `while` that counts writes: its counter where the test reads it and where the last statement steps it, what that goes to, and the statements each round runs before the step. */
type CountingWhile = Limit & { readonly index: Identifier; readonly stepped: Identifier; readonly rounds: readonly Statement[] };

/** What `st` writes, when it is `while (i < b) { ...; i++; }`, `while (i > b) { ...; i--; }` or their like, and nothing in it skips the step or leaves the loop early; undefined for any other `while`. */
export const countingWhileIn = (st: WhileStatement): CountingWhile | undefined => {
  const body = isBlock(st.statement) ? [...st.statement.statements] : [st.statement];
  const last = body.pop();
  const step = last && isExpressionStatement(last) ? updateIn(last.expression) : undefined;
  const limit = step && !step.size ? limitIn(st.expression, step.by) : undefined;
  const stepped = step && bare(step.target);
  if (!limit || !stepped || !isIdentifier(stepped) || body.some((part) => cutsShort(part))) return undefined;
  return { ...limit, stepped, rounds: body };
};

/** The names that pattern `to` gives the parts of an entry of `xs.entries()`: `i` and `x` for `[i, x]`, where either may be left out; undefined for any other pattern. */
export const entryIn = (to: BindingName): { readonly index: Identifier | undefined; readonly item: BindingName | undefined } | undefined => {
  if (!isArrayBindingPattern(to) || to.elements.length > 2 || to.elements.some((part) => part.dotDotDotToken !== undefined || part.initializer !== undefined)) return undefined;
  const [index, item] = to.elements.map((part) => part.name);
  if (index && !isIdentifier(index)) return undefined;
  return (index ?? item) ? { index, item } : undefined;
};

/** What `arrow` returns, when that is all it does. */
export const returnedBy = ({ body }: ArrowFunction): Expression | undefined => {
  if (!isBlock(body)) return body;
  const [only, ...rest] = body.statements;
  return only && !rest.length && isReturnStatement(only) ? only.expression : undefined;
};

/** What a `return` at `n` leaves: its whole function, or the callback it is in, which runs once a round, from inside a loop of the callback's own or not. */
export const leftAt = ({ parent }: Node, inLoop = false): "function" | "round" | "loop in a round" => {
  if (isFunctionDeclaration(parent)) return "function";
  if (!isArrowFunction(parent)) return leftAt(parent, inLoop || isLoop(parent));
  let holder: Node = parent.parent;
  while (isParenthesizedExpression(holder)) holder = holder.parent;
  if (!isCallExpression(holder)) return "function";
  return inLoop ? "loop in a round" : "round";
};

/** The module that the import or export holding `part` names; undefined when it names none. */
export const moduleNamedAt = (part: Node): string | undefined => {
  for (let n: Node | undefined = part; n; n = n.parent)
    if (isImportDeclaration(n) || isExportDeclaration(n)) return n.moduleSpecifier && isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : undefined;
  return undefined;
};

/** The position `at` in `file`, as messages show it: the file, as `show` has it, and the line. */
export const placeAt = (file: SourceFile, at: number, show: (file: string) => string): string => `${show(file.fileName)}:${file.getLineAndCharacterOfPosition(at).line + 1}`;

/** Where `n` starts, as messages show it ({@link placeAt}). */
export const placeOf = (n: Node, show: (file: string) => string): string => placeAt(n.getSourceFile(), n.getStart(), show);

/** Whether `n` itself has a doc comment with the tag `tag`. */
export const isTagged = (n: Node, tag: string): boolean => n.jsDoc?.some(({ tags }) => tags?.some((t) => t.tagName.text === tag)) ?? false;

/** What writes text, where a `//` or a `/*` starts no comment. */
const TEXT: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.StringLiteral, SyntaxKind.NoSubstitutionTemplateLiteral, SyntaxKind.TemplateHead, SyntaxKind.TemplateMiddle, SyntaxKind.TemplateTail, SyntaxKind.RegularExpressionLiteral, SyntaxKind.JsxText,
]);

/** Whether the position `at`, in `n`, is in a text the code writes. */
const isInText = (n: Node, at: number): boolean => {
  const part = n.forEachChild((child) => (child.getStart() <= at && at < child.end ? child : undefined));
  return part ? isInText(part, at) : TEXT.has(n.kind);
};

/** Where a comment of `file` starts a line with the tag `tag` and TypeScript reads no tag for what the file declares: a plain comment, or a doc comment with nothing under it. */
export const strayTags = (file: SourceFile, tag: string): readonly number[] => {
  const mark = `@${tag}`;
  const written = [...file.text.matchAll(new RegExp(`(?:^[ \\t]*\\*?|//+|/\\*+)[ \\t]*${mark}(?![\\w/-])`, "gm"))].map(({ index, 0: { length } }) => index + length - mark.length);
  if (!written.length) return [];
  const read = new Set<number>();
  const visit = (n: Node): void => {
    for (const { tags } of n.jsDoc ?? []) for (const each of tags ?? []) read.add(each.pos);
    n.forEachChild(visit);
  };
  file.statements.forEach(visit);
  return written.filter((at) => !read.has(at) && !isInText(file, at));
};

/** A declaration's doc comment as lines, without its `@` tags. */
export const docOf = (n: Node): string[] =>
  (n.jsDoc ?? []).flatMap((d) => (d.comment ?? []).map((c) => c.text).join("").split(/\r?\n/)).map((l) => l.trim()).filter(Boolean);
