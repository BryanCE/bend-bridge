/**
 * What an object literal is written from: the value it spreads, and the fields it writes.
 *
 * @module
 */
import type { Expression, ObjectLiteralElementLike, ObjectLiteralExpression } from "typescript/ast";
import { isSpreadAssignment } from "typescript/ast/is";
import type { Context } from "./context.ts";
import { propertyIn } from "./syntax.ts";

/** An object literal's parts: the value it spreads, which comes first, and each property it writes after that. */
type LiteralParts = { readonly spread: Expression | undefined; readonly properties: readonly ObjectLiteralElementLike[] };

export const partsIn = (cx: Context, e: ObjectLiteralExpression): LiteralParts | undefined => {
  const [first, ...rest] = e.properties;
  const spread = first && isSpreadAssignment(first) ? first.expression : undefined;
  const properties = spread ? rest : [...e.properties];
  const late = properties.find(isSpreadAssignment);
  return late ? cx.refuse(late, `a spread ${late === rest[0] && spread ? "after another spread" : "after a field"} isn't translated yet`, "put the one spread first") : { spread, properties };
};

/** What an object literal is written from: the value it spreads, and each field it writes. */
export type Entries = { readonly spread: Expression | undefined; readonly written: ReadonlyMap<string, Expression> };

/** The one value that `e` spreads, before the fields it sets, and the names of those; undefined for a literal written any other way. */
export const spreadFirst = (e: ObjectLiteralExpression): { readonly spread: Expression; readonly names: readonly string[] } | undefined => {
  const [first, ...rest] = e.properties;
  const names = rest.map((p) => propertyIn(p)?.name);
  return first && isSpreadAssignment(first) && names.every((name) => name !== undefined) ? { spread: first.expression, names } : undefined;
};

export const entriesOf = (cx: Context, e: ObjectLiteralExpression): Entries | undefined => {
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
