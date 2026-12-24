/**
 * Whether an object, an array or a `Map` can be changed in place: only where nothing but the local it is read from holds it, so no one else can see it change.
 *
 * @module
 */
import type { Expression, Identifier, Node, ObjectLiteralExpression, PropertyAccessExpression, VariableDeclaration } from "typescript/ast";
import { isArrayLiteralExpression, isArrowFunction, isCallExpression, isConditionalExpression, isElementAccessExpression, isForOfStatement, isIdentifier, isNewExpression, isNonNullExpression, isObjectLiteralExpression, isParenthesizedExpression, isPropertyAccessExpression, isReturnStatement, isSpreadElement, isThrowStatement, isVariableDeclaration } from "typescript/ast/is";
import { type Advice, type Context, type Local, symbolRead } from "./context.ts";
import { entriesOf } from "./entries.ts";
import { bare, fieldPathIn, fieldsReadFrom, isLoop, methodIn } from "./syntax.ts";
import { assignedBy, holds, namedIn, usesIn, variablesOf } from "./uses.ts";

/** How each kind of value that can change in place is made new: whether an expression makes one, the name a message gives a copy that has none, and the copy of what `text` writes, undefined where no copy of it is translated. */
const MADE = {
  Map: { isLiteral: isNewExpression, name: "next", copy: undefined },
  object: { isLiteral: isObjectLiteralExpression, name: "next", copy: (text: string): string => `{ ...${text} }` },
  array: { isLiteral: isArrayLiteralExpression, name: "out", copy: (text: string): string => `[...${text}]` },
} as const;

/** A change to an object, an array or a `Map` in place: the `whole` expression that makes it, what that `did`, and the fixes: to build a new value `instead`, and the one for a value the `caller` holds. `always` is its refusal where that is the same whatever else holds the value. */
export type Change = { readonly whole: Expression; readonly of: keyof typeof MADE; readonly did: string; readonly instead: string; readonly caller: string; readonly always?: Advice };

/** How to hold a copy of the value that `text` writes in a const named `name`. */
const copyFirst = (of: "object" | "array", name: string, text: string): string => `copy it first: const ${name} = ${MADE[of].copy(text)}`;

/** The fix for `change` that `says` makes with the copy of what `text` writes, or to build a new value instead where no copy is translated. */
const byCopying = ({ of, instead }: Change, text: string, says: (copy: string) => string): string => {
  const { copy } = MADE[of];
  return copy ? says(copy(text)) : instead;
};

/** The assignment `whole`, which sets the field `target` to what `from` gives. */
export const fieldSet = (whole: Expression, target: PropertyAccessExpression, from: Expression): Change => {
  const field = target.name.text;
  const instead = `build a new object: { ...${target.expression.getText()}, ${from.getText() === field ? field : `${field}: ...`} }`;
  return { whole, of: "object", did: `\`${target.getText()}\` is assigned here`, instead, caller: instead };
};

/** The call `whole` of method `name`, which changes `array` in place. `anew` writes the new array it could be instead. */
export const arrayChanged = (whole: Expression, name: string, array: Expression, anew: string): Change => ({
  whole,
  of: "array",
  did: `\`${name}\` changes \`${array.getText()}\` here`,
  instead: `build a new array: ${anew}`,
  caller: copyFirst("array", MADE.array.name, array.getText()),
});

/** The assignment `whole`, which sets the `length` of `array`. */
export const lengthSet = (whole: Expression, array: Expression): Change => ({
  ...arrayChanged(whole, "length", array, "`[]`, in a const of its own"),
  did: `\`${array.getText()}.length\` is assigned here`,
});

/** The variable that `place` is a part of, by fields and items, or is; undefined where it is a part of anything else. */
const variableOf = (place: Expression): Identifier | undefined => {
  const { root } = fieldPathIn(place);
  if (isElementAccessExpression(root) || isNonNullExpression(root)) return variableOf(root.expression);
  return isIdentifier(root) ? root : undefined;
};

/** The methods that change an array or a `Map` in place and are translated. */
const IN_PLACE = ["push", "unshift", "pop", "shift", "splice", "fill", "reverse", "sort", "set"] as const;

/** A method that changes an array or a `Map` in place, and is translated. */
export type InPlace = (typeof IN_PLACE)[number];

/** Whether method `name` changes an array or a `Map` in place, and is translated. */
export const changesInPlace = (name: string): name is InPlace => IN_PLACE.some((one) => one === name);

/** The variable that each change `n` itself makes is to: one it assigns to, sets a field or an item of, or changes in place, a `Set` by `add` too. What no variable holds, such as a new array, changes for no one else. */
export const changedBy = (n: Node): readonly Identifier[] => {
  const method = isCallExpression(n) ? methodIn(n) : undefined;
  const places = method && (changesInPlace(method.name.text) || method.name.text === "add") ? [method.expression] : assignedBy(n);
  return places.map(variableOf).filter((of) => of !== undefined);
};

/** A change by `how` to an array in place that gives the array itself, so that its call can be used as a value, and its refusal, whose fix is to change a copy. */
export type Reordering = Change & { readonly how: Extract<InPlace, "reverse" | "sort" | "fill">; readonly always: Advice };

/** The call `whole` of the method `how`, which puts the items of `array` in another order in place, or others in their stead. */
export const arrayReordered = (whole: Expression, how: Reordering["how"], array: Expression): Reordering => {
  const copied = `${MADE.array.copy(array.getText())}.${how}(${how === "reverse" ? "" : "..."})`;
  return { ...arrayChanged(whole, how, array, copied), how, always: [`${how} changes the array in place, and the caller would see it`, `copy it first: ${copied}`] };
};

const NEW_RECORD = "hold the values in a Record, and build a new one: `{ ...stock, [key]: value }`";

/** The call `whole` of method `name`, which changes `map`, a `Map`, in place. */
export const mapChanged = (whole: Expression, name: string, map: Expression): Change => ({ whole, of: "Map", did: `\`${name}\` changes \`${map.getText()}\` here`, instead: NEW_RECORD, caller: NEW_RECORD });

/** Why `change` is refused, when `why` is what is wrong with it. */
export const refused = ({ did, always }: Change, why: string, fix: string): Advice => always ?? [`${did}, and ${why}`, fix];

/** What is wrong with changing `text`, a value that other code may hold too. */
const notCopied = ({ of }: Change, text: string): string => `\`${text}\` isn't a copy, so whatever else holds the ${of} would see the change`;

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

/** Where the code that can run before `whole` ends, once `declared`, a declaration or a test, has run: a loop around `whole`, or the callback of a `forEach`, runs all of its body again. */
export const reachOf = (whole: Expression, declared: Node): number => {
  let { end } = whole;
  for (let n: Node = whole; n.pos > declared.pos; n = n.parent) if (isLoop(n) || isArrowFunction(n)) ({ end } = n);
  return end;
};

/** Whether `n` is the side of a `?:` that isn't computed where `whole`, in the other side, is. */
const isOtherSide = (n: Node, whole: Expression): boolean => {
  const { parent } = n;
  if (!isConditionalExpression(parent) || (n !== parent.whenTrue && n !== parent.whenFalse)) return false;
  return holds(n === parent.whenTrue ? parent.whenFalse : parent.whenTrue, whole);
};

/** Each place that names local `root` and can run before `whole` does. A `return` leaves the function, so nothing in one runs before what is outside it. */
const usesBefore = async (cx: Context, root: Identifier, whole: Expression, declared: VariableDeclaration): Promise<readonly Identifier[]> => {
  const reach = reachOf(whole, declared);
  // From the block that holds the statement `declared` is in: the local has no use outside it. What a local function does with it is found in that function.
  const named = await namedIn(cx, declared.parent.parent.parent, await variablesOf(cx, [root]), (n, inArrow) => n.pos >= reach || ((isReturnStatement(n) || isThrowStatement(n)) && !inArrow && !holds(n, whole)) || isOtherSide(n, whole));
  return named.filter(({ pos }) => pos >= declared.end);
};

/** Whether the use `id`, written before the end of `whole`, runs after it all the same. A call computes its arguments first: the function it calls, or is passed, runs once `whole`, in one of them, has. */
const runsLater = (id: Identifier, whole: Expression): boolean => {
  if (holds(whole, id)) return false;
  let around = id.parent;
  while (!holds(around, whole)) around = around.parent;
  return isCallExpression(around) && [around.expression, ...around.arguments].some((part) => holds(part, id) && (bare(part) === id || isArrowFunction(bare(part))));
};

/** Whether local `root` can be read again once `whole` has run, by its name or by a local function called there: after it, or by `whole` itself, where a loop or a callback around it runs it again. Nothing outside a `return` runs after one. */
const readAgain = async (cx: Context, root: Identifier, whole: Expression, declared: VariableDeclaration): Promise<boolean> => {
  let left: Node | undefined;
  for (let n: Node = whole; n.pos > declared.pos; n = n.parent) {
    if (isArrowFunction(n) || (!left && isLoop(n))) return true;
    if (isReturnStatement(n) || isThrowStatement(n)) left = n;
  }
  const block = declared.parent.parent.parent;
  const { end } = left ?? block;
  const uses = await usesIn(cx, block, root, (n) => n.pos >= end || isOtherSide(n, whole));
  return uses.some((id) => id.end > whole.end || runsLater(id, whole));
};

/** The declaration of the local that `root` names; undefined when it names none, or one that a pattern binds. */
const declarationOf = async (cx: Context, root: Expression): Promise<VariableDeclaration | undefined> => {
  const declared = isIdentifier(root) ? await (await symbolRead(cx, root))?.declarations[0]?.resolve() : undefined;
  return declared && isVariableDeclaration(declared) && isIdentifier(declared.name) ? declared : undefined;
};

/** Whether the value read from `e`, by the fields read from it there, is only gone over or read by position: `[...xs]`, `xs[i]` and `for (const x of xs)` give its items, and nothing that holds the array itself. */
const givesItems = (e: Expression): boolean => {
  const { parent } = e;
  if (isParenthesizedExpression(parent) || isPropertyAccessExpression(parent)) return givesItems(parent);
  return isSpreadElement(parent) || ((isElementAccessExpression(parent) || isForOfStatement(parent)) && parent.expression === e);
};

/** Whether the use `id` of a local is of one of the values on the path `held`, from the local itself on, as a whole: it reads that value, or puts another in its place. */
const takes = (id: Identifier, held: readonly PropertyAccessExpression[]): boolean => {
  const read = fieldsReadFrom(id);
  if (read.length > held.length || !read.every((name, i) => name === held[i]?.name.text)) return false;
  return read.length < held.length || !givesItems(id);
};

/** The loop that goes over `e`, by `for...of`, over its items, `e.entries()` or `e.keys()`, or by `forEach`; undefined when none does. */
const loopOver = (e: Expression): Node | undefined => {
  const { parent } = e;
  if (isParenthesizedExpression(parent)) return loopOver(parent);
  if (isForOfStatement(parent)) return parent.expression === e ? parent : undefined;
  if (!isPropertyAccessExpression(parent) || !isCallExpression(parent.parent)) return undefined;
  const { text } = parent.name;
  if (text === "forEach") return parent.parent;
  return text === "entries" || text === "keys" ? loopOver(parent.parent) : undefined;
};

/** Whether a loop around `whole` goes over the array that `id` names: JavaScript goes on to what the loop adds to it, and Bend goes over the items it started with. */
const loopsAround = (id: Identifier, whole: Expression): boolean => {
  const loop = loopOver(id);
  return loop !== undefined && holds(loop, whole);
};

/** Why `change` can't be made: something other than local `root` holds the value it changes, or one of the objects that the path `held` goes through to it. Undefined when nothing does. */
export const seenElsewhere = async (cx: Context, change: Change, root: Expression, held: readonly PropertyAccessExpression[], by: Local["by"] | undefined): Promise<Advice | undefined> => {
  const { whole, of, instead } = change;
  if (by === "parameter") return refused(change, "the caller would see the change", change.caller);
  const local = await declarationOf(cx, root);
  const first = local?.initializer && bare(local.initializer);
  const text = root.getText();
  if (!isIdentifier(root) || !local || !first || !MADE[of].isLiteral(first)) return refused(change, notCopied(change, text), byCopying(change, first?.getText() ?? text, (copy) => `copy it first: const ${first ? text : MADE[of].name} = ${copy}`));
  const uncopied = isObjectLiteralExpression(first) ? uncopiedIn(cx, first, held) : undefined;
  if (uncopied) return refused(change, notCopied(change, uncopied.field.getText()), byCopying(change, uncopied.source, (copy) => `copy it where \`${text}\` is declared: ${uncopied.field.name.text}: ${copy}`));
  const uses = await usesBefore(cx, root, whole, local);
  if (uses.some((id) => loopsAround(id, whole))) return refused(change, `the loop around it goes over \`${text}\``, byCopying(change, text, (copy) => `loop over a copy: ${copy}`));
  const use = uses.find((id) => takes(id, held));
  if (!use) return undefined;
  const where = use.pos < whole.pos ? "above" : use.pos < whole.end ? "in the value it is given" : "in the loop around this";
  return refused(change, `\`${[text, ...fieldsReadFrom(use)].join(".")}\` is already used as a whole value ${where}`, instead);
};

/** Why `change`, to the items of the array `root` by a call whose result is used, is refused: something else holds the array, or `root` is read again, where it would have to be the array as that leaves it. Undefined when neither is so. */
export const reorderingSeen = async (cx: Context, change: Reordering, root: Expression, by: Local["by"] | undefined): Promise<Advice | undefined> => {
  const local = by && (await declarationOf(cx, root));
  if (!local || !isIdentifier(root)) return change.always;
  const why = await seenElsewhere(cx, change, root, [], by);
  if (why) return why;
  return (await readAgain(cx, root, change.whole, local)) ? [`${change.did}, and \`${root.text}\` is read again after it`, change.always[1]] : undefined;
};
