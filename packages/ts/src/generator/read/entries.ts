/**
 * What an object is written from, by a literal or by `Object.assign`: the value it spreads, and the fields it writes.
 *
 * @module
 */
import type { CallExpression, Expression, ObjectLiteralElementLike, ObjectLiteralExpression } from "typescript/ast";
import { isCallExpression, isObjectLiteralExpression, isSpreadAssignment } from "typescript/ast/is";
import type { Context } from "./context.ts";
import { bare, propertyIn } from "./syntax.ts";

/** What writes a new object: a literal, or a call `Object.assign({}, a, b)`, which makes what the literal `{ ...a, ...b }` does. */
export type ObjectWritten = ObjectLiteralExpression | CallExpression;

/** One part of a new object: a value it spreads, or a property it writes. */
type Part = { readonly spread: Expression } | { readonly property: ObjectLiteralElementLike };

const isSpread = (part: Part): part is Extract<Part, { spread: Expression }> => "spread" in part;

/** The parts of `e`, in order. A literal that `Object.assign` is given puts its own parts there. */
const partsOf = (e: ObjectWritten): readonly Part[] => {
  if (!isCallExpression(e)) return e.properties.map((p) => (isSpreadAssignment(p) ? { spread: p.expression } : { property: p }));
  return e.arguments.slice(1).flatMap((source): readonly Part[] => {
    const written = bare(source);
    return isObjectLiteralExpression(written) ? partsOf(written) : [{ spread: source }];
  });
};

/** A new object's parts: the value it spreads, which comes first, and each property it writes after that. */
type ObjectParts = { readonly spread: Expression | undefined; readonly properties: readonly ObjectLiteralElementLike[] };

export const partsIn = (cx: Context, e: ObjectWritten): ObjectParts | undefined => {
  const parts = partsOf(e);
  const [first] = parts;
  const spread = first && isSpread(first) ? first.spread : undefined;
  const properties: ObjectLiteralElementLike[] = [];
  for (const part of spread ? parts.slice(1) : parts) {
    if (isSpread(part)) return cx.refuse(part.spread, `a spread ${spread && !properties.length ? "after another spread" : "after a field"} isn't translated yet`, "put the one spread first");
    properties.push(part.property);
  }
  return { spread, properties };
};

/** What a new object is written from: the value it spreads, and each field it writes. */
export type Entries = { readonly spread: Expression | undefined; readonly written: ReadonlyMap<string, Expression> };

/** The one value that `e` spreads, before the fields it sets, and the names of those; undefined for an object written any other way. */
export const spreadFirst = (e: ObjectWritten): { readonly spread: Expression; readonly names: readonly string[] } | undefined => {
  const [first, ...rest] = partsOf(e);
  const names = rest.map((part) => (isSpread(part) ? undefined : propertyIn(part.property)?.name));
  return first && isSpread(first) && names.every((name) => name !== undefined) ? { spread: first.spread, names } : undefined;
};

export const entriesOf = (cx: Context, e: ObjectWritten): Entries | undefined => {
  const parts = partsIn(cx, e);
  if (!parts) return undefined;
  const written = new Map<string, Expression>();
  for (const p of parts.properties) {
    const property = propertyIn(p);
    if (!property) return cx.refuse(p, "only `field: value` entries and one spread are translated (no methods or computed keys)", "write each field as `name: value`");
    written.set(property.name, property.from);
  }
  return { spread: parts.spread, written };
};
