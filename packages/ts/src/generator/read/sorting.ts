/**
 * An array put in order by a comparator: the rule that says one item goes no later than another, and the array sorted by it.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { CallExpression, Expression } from "typescript/ast";
import { isBinaryExpression } from "typescript/ast/is";
import { readsOf } from "@bend-bridge/core";
import type { Value } from "@bend-bridge/core";
import { type CallbackForm, callbackIn, givenAs } from "./callbacks.ts";
import { type Context, type Operand, refuseForm, type Scope } from "./context.ts";
import type { Comparison } from "./emptiness.ts";
import type { Items } from "./items.ts";
import { INT, related } from "./operators.ts";
import { bothPlain } from "./optional.ts";
import { bare, joinedBy, methodIn } from "./syntax.ts";

const COMPARATOR: CallbackForm = { takes: ["item", "item"], fix: "write the comparator as `(a, b) => a.n - b.n`, with `||` before what settles a tie", named: "hold the comparator in a local, or write it in place: `(a, b) => a.n - b.n`" };

/** The names of the two items a comparator compares, in the IR. */
type Pair = readonly [first: string, second: string];

/** The fields by which a value names a part of its own, or reads a variable. */
const NAMES: ReadonlySet<string> = new Set(["name", "item", "index", "acc", "first", "second"]);

/** `part` of a value as plain data to compare, without where it is, and with each name as `called` gives it. */
const shapeOf = (part: unknown, called: (name: string) => string): unknown => {
  if (part instanceof Map) return shapeOf([...part], called);
  if (Array.isArray(part)) return part.map((each) => shapeOf(each, called));
  if (typeof part !== "object" || part === null) return part;
  // A type has a `name` too, and only a value has a `v`.
  const isValue = "v" in part;
  return Object.entries(part).filter(([key]) => key !== "at").map(([key, held]) => [key, isValue && NAMES.has(key) && typeof held === "string" ? called(held) : shapeOf(held, called)]);
};

/** What `of` takes from `item`, as text: the same for two items where the same is taken from each. A name that isn't in `scope` is one `of` gives a part of its own, so only its order counts. */
const takenFrom = (of: Value, item: string, scope: Scope): string => {
  const own = new Map([[item, "0"]]);
  return JSON.stringify(shapeOf(of, (name) => {
    if (name !== item && scope.locals.has(name)) return name;
    const known = own.get(name) ?? String(own.size);
    own.set(name, known);
    return known;
  }));
};

/** Which item of `pair` `of` reads; undefined when it reads neither, or both. */
const itemRead = (of: Value, pair: Pair): 0 | 1 | undefined => {
  const reads = readsOf(of);
  const [first, second] = pair.map((item) => reads.includes(item));
  return first === second ? undefined : first ? 0 : 1;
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
  const numbers = bothPlain(cx, left, right, await cx.read.both(cx, left, right, undefined, scope), scope);
  if (!numbers) return undefined;
  const [from, other] = numbers.map(({ value }) => itemRead(value, pair));
  if (from === undefined || other === undefined || from === other) return refuse();
  if (takenFrom(numbers[0].value, pair[from], scope) !== takenFrom(numbers[1].value, pair[other], scope)) return refuse();
  const up = from === 0;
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
  const written = await callbackIn(cx, e, comparator, COMPARATOR, scope);
  if (!written) return undefined;
  const [first, second] = written.items;
  if (!first || !second) return refuseForm(cx, comparator, { what: "a comparator that doesn't take both items", fix: COMPARATOR.fix });
  const one = await givenAs(cx, first, k, written.within);
  const other = one && (await givenAs(cx, second, k, one.scope));
  const body = other && (await noLater(cx, joinedBy(written.gives, SyntaxKind.BarBarToken), [one.name, other.name], other.scope));
  return body && { v: "sort", list, first: one.name, second: other.name, k, body, at: cx.where(e) };
};
