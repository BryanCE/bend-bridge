/**
 * Whether a field can be set on an object: only where nothing but the local it is read from holds that object, so no one else can see it change.
 *
 * @module
 */
import type { Expression, Identifier, Node, ObjectLiteralExpression, PropertyAccessExpression, VariableDeclaration } from "typescript/ast";
import { isArrowFunction, isForOfStatement, isForStatement, isIdentifier, isObjectLiteralExpression, isReturnStatement, isVariableDeclaration } from "typescript/ast/is";
import { type Advice, type Context, type Local, symbolRead } from "./context.ts";
import { entriesOf } from "./literals.ts";
import { bare, fieldsReadFrom } from "./syntax.ts";

/** An assignment to a field: the whole of it, the field it sets, and the expression its value comes from. */
type FieldSet = { readonly whole: Expression; readonly target: PropertyAccessExpression; readonly from: Expression };

/** Why the field is refused, when `why` is what is wrong with setting it. */
const refused = ({ target }: FieldSet, why: string, fix: string): Advice => [`\`${target.getText()}\` is assigned here, and ${why}`, fix];

/** What is wrong with setting a field of `text`, an object that other code may hold too. */
const notCopied = (text: string): string => `\`${text}\` isn't a copy, so whatever else holds the object would see the change`;

/** How to write a new object with the field in it. */
const buildNew = ({ target, from }: FieldSet): string => {
  const field = target.name.text;
  return `build a new object: { ...${target.expression.getText()}, ${from.getText() === field ? field : `${field}: ...`} }`;
};

/** The first field on the path `fields` that `literal` doesn't write as an object literal of its own, and the text its object comes from; undefined when each is one. */
const uncopiedIn = (cx: Context, literal: ObjectLiteralExpression, [field, ...deeper]: readonly PropertyAccessExpression[]): { readonly field: PropertyAccessExpression; readonly source: string } | undefined => {
  if (!field) return undefined;
  const name = field.name.text;
  const entries = entriesOf(cx, literal);
  const written = entries?.written.get(name);
  const inner = written && bare(written);
  if (inner && isObjectLiteralExpression(inner)) return uncopiedIn(cx, inner, deeper);
  return { field, source: written?.getText() ?? (entries?.spread ? `${entries.spread.getText()}.${name}` : field.getText()) };
};

/** Where the code that can run before `whole` ends, once `declared` has run: a loop around `whole` runs all of its body again. */
const reachOf = (whole: Expression, declared: VariableDeclaration): number => {
  let { end } = whole;
  for (let n: Node = whole; n.pos > declared.pos; n = n.parent) if (isForOfStatement(n) || isForStatement(n)) ({ end } = n);
  return end;
};

/** Each use of local `root` that can run before `whole` does. A `return` leaves the function, so nothing in one runs before it. */
const usesBefore = async (cx: Context, root: Identifier, whole: Expression, declared: VariableDeclaration): Promise<readonly Identifier[]> => {
  const named: Identifier[] = [];
  const reach = reachOf(whole, declared);
  const visit = (n: Node, inArrow: boolean): void => {
    if (n.pos >= reach || (isReturnStatement(n) && !inArrow)) return;
    if (isIdentifier(n) && n.text === root.text && n.pos >= declared.end) named.push(n);
    n.forEachChild((part) => visit(part, inArrow || isArrowFunction(n)));
  };
  // From the block that holds the statement `declared` is in: the local has no use outside it.
  visit(declared.parent.parent.parent, false);
  const local = await symbolRead(cx, root);
  const uses: Identifier[] = [];
  for (const id of named) if ((await symbolRead(cx, id))?.id === local?.id) uses.push(id);
  return uses;
};

/** Whether the use `id` of a local is of one of the objects on the path `held`, from the local itself on, as a whole: it reads that object, or puts another in its place. */
const takes = (id: Identifier, held: readonly PropertyAccessExpression[]): boolean => {
  const read = fieldsReadFrom(id);
  return read.length <= held.length && read.every((name, i) => name === held[i]?.name.text);
};

/** Why the field that `set` sets can't be: something other than local `root` holds its object, or one of the objects that the path `held` goes through to it. Undefined when nothing does. */
export const seenElsewhere = async (cx: Context, set: FieldSet, root: Expression, held: readonly PropertyAccessExpression[], by: Local["by"] | undefined): Promise<Advice | undefined> => {
  if (by === "parameter") return refused(set, "the caller would see the change", buildNew(set));
  const declared = isIdentifier(root) ? await (await symbolRead(cx, root))?.declarations[0]?.resolve() : undefined;
  const local = declared && isVariableDeclaration(declared) && isIdentifier(declared.name) ? declared : undefined;
  const first = local?.initializer && bare(local.initializer);
  const text = root.getText();
  if (!isIdentifier(root) || !local || !first || !isObjectLiteralExpression(first)) return refused(set, notCopied(text), `copy it first: const ${first ? text : "next"} = { ...${first?.getText() ?? text} }`);
  const uncopied = uncopiedIn(cx, first, held);
  if (uncopied) return refused(set, notCopied(uncopied.field.getText()), `copy it where \`${text}\` is declared: ${uncopied.field.name.text}: { ...${uncopied.source} }`);
  const use = (await usesBefore(cx, root, set.whole, local)).find((id) => takes(id, held));
  if (!use) return undefined;
  const where = use.pos < set.whole.pos ? "above" : use.pos < set.whole.end ? "in the value it is given" : "in the loop around this";
  return refused(set, `\`${[text, ...fieldsReadFrom(use)].join(".")}\` is already used as a whole value ${where}`, buildNew(set));
};
