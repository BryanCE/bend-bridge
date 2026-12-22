/**
 * An array put in order by a comparator: the rule that says one item goes no later than another, and the array sorted by it.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { CallExpression, Expression, Identifier, Node } from "typescript/ast";
import { isBinaryExpression, isIdentifier, isShorthandPropertyAssignment } from "typescript/ast/is";
import type { Value } from "@bend-bridge/core";
import type { Items } from "./arrays.ts";
import { bindParameter, type CallbackForm, callbackIn } from "./callbacks.ts";
import { type Context, type Operand, refuseForm, type Scope, symbolRead } from "./context.ts";
import { type Comparison, INT, related } from "./operators.ts";
import { bothPlain } from "./optional.ts";
import { bare, joinedBy, methodIn } from "./syntax.ts";

const COMPARATOR: CallbackForm = { most: 2, fix: "write the comparator as `(a, b) => a.n - b.n`, with `||` before what settles a tie" };

/** The names a comparator gives the two items it compares. */
type Pair = readonly [first: Identifier, second: Identifier];

/** What an expression takes from one item: which of the {@link Pair} it reads, and its text around each place it does. */
type Taken = { readonly from: 0 | 1; readonly around: readonly string[] };

/** What `e` takes from one item of `pair`; undefined when it reads neither, or both. */
const takenIn = async (cx: Context, e: Expression, pair: Pair): Promise<Taken | undefined> => {
  const written = bare(e);
  const named: Identifier[] = [];
  const visit = (n: Node): void => {
    if (isIdentifier(n) && pair.some((item) => item.text === n.text)) named.push(n);
    n.forEachChild(visit);
  };
  visit(written);
  const symbols = await Promise.all(pair.map((item) => cx.checker.getSymbolAtLocation(item)));
  const text = written.getText();
  const start = written.getStart();
  const around: string[] = [];
  const read = new Set<number>();
  let after = 0;
  for (const id of named) {
    const symbol = await symbolRead(cx, id);
    const which = symbols.findIndex((item) => item !== undefined && item.id === symbol?.id);
    if (which < 0) continue;
    // `{ a }` names a field after the item, so it isn't the same for the other one.
    if (isShorthandPropertyAssignment(id.parent)) return undefined;
    read.add(which);
    around.push(text.slice(after, id.getStart() - start));
    after = id.end - start;
  }
  return read.size === 1 ? { from: read.has(0) ? 0 : 1, around: [...around, text.slice(after)] } : undefined;
};

/** One key of a comparator: the same number of each item of its pair, and whether the item with the smaller one goes first. */
type Key = { readonly numbers: readonly [Operand, Operand]; readonly up: boolean };

/** The key that `e`, a difference of two numbers, compares the items of `pair` by. The difference itself is never read, so it needs no guard. */
const keyIn = async (cx: Context, e: Expression, pair: Pair, scope: Scope): Promise<Key | undefined> => {
  const written = bare(e);
  const refuse = (): undefined => cx.refuse(e, `\`${written.getText()}\` isn't a number of one item less the same number of the other`, COMPARATOR.fix);
  // What is refused in any other expression says more than that it is no difference. A comparator gives a number of either sign.
  if (!isBinaryExpression(written) || written.operatorToken.kind !== SyntaxKind.MinusToken) return (await cx.read.operand(cx, written, INT, scope)) && refuse();
  const { left, right } = written;
  const taken = await takenIn(cx, left, pair);
  const other = await takenIn(cx, right, pair);
  if (!taken || !other || taken.from === other.from || JSON.stringify(taken.around) !== JSON.stringify(other.around)) return refuse();
  const numbers = bothPlain(cx, left, right, await cx.read.both(cx, left, right, undefined, scope), scope);
  if (!numbers) return undefined;
  const up = taken.from === 0;
  return { numbers: up ? numbers : [numbers[1], numbers[0]], up };
};

/** Whether the first item of `pair` goes no later than the second, by the first of the `keys` that tells the two apart. */
const noLater = async (cx: Context, [e, ...ties]: readonly [Expression, ...Expression[]], pair: Pair, scope: Scope): Promise<Value | undefined> => {
  const key = await keyIn(cx, e, pair, scope);
  if (!key) return undefined;
  const { numbers, up } = key;
  const compared = (by: Comparison): Value | undefined => related(cx, e, "-", by, numbers);
  const [next, ...more] = ties;
  if (!next) return compared(up ? "le" : "ge");
  const sooner = compared(up ? "lt" : "gt");
  const tied = sooner && compared("eq");
  const settled = tied && (await noLater(cx, [next, ...more], pair, scope));
  const at = cx.where(e);
  return settled && { v: "op", op: "bool.or", args: [sooner, { v: "op", op: "bool.and", args: [tied, settled], at }], at };
};

/** `items` in the order that the comparator given to `e`, a call of `sort` or `toSorted`, puts them. Items it doesn't tell apart keep theirs. */
export const ordered = async (cx: Context, e: CallExpression, { list, item: k }: Items, scope: Scope): Promise<Value | undefined> => {
  const [comparator] = e.arguments;
  if (!comparator) return cx.refuse(e, `\`${methodIn(e)?.name.text}\` with no comparator orders by text, where 10 goes before 9`, "say how two items compare, e.g. `(a, b) => a - b`");
  const written = callbackIn(comparator, COMPARATOR);
  if ("what" in written) return refuseForm(cx, comparator, written);
  const [first, second] = written.names;
  if (!first || !second) return refuseForm(cx, comparator, { what: "a comparator that doesn't take both items", fix: COMPARATOR.fix });
  const one = await bindParameter(cx, first, k, scope);
  const other = one && (await bindParameter(cx, second, k, one.scope));
  const body = other && (await noLater(cx, joinedBy(written.gives, SyntaxKind.BarBarToken), [first, second], other.scope));
  return body && { v: "sort", list, first: one.name, second: other.name, k, body, at: cx.where(e) };
};
