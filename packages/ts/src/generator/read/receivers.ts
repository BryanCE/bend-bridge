/**
 * What a method is called on: an array, a string, a number, a `Map` or a `Set`, each of which may be absent there.
 *
 * @module
 */
import { SymbolFlags, TypeFlags } from "typescript/async";
import type { Type } from "typescript/async";
import type { PropertyAccessExpression } from "typescript/ast";
import { type Context, isAll, presentTypeAt } from "./context.ts";

/** Whether `type` is JavaScript's own type of one of these `names`, and not one the app declares. */
export const isOwnType = async (cx: Context, type: Type, names: readonly string[]): Promise<boolean> => {
  const id = (await type.getSymbol())?.id;
  if (id === undefined) return false;
  const own = await Promise.all(names.map((name) => cx.checker.resolveName(name, SymbolFlags.Type)));
  return own.some((symbol) => symbol?.id === id);
};

/** Whether `type` is JavaScript's own `Set`, or a `ReadonlySet`. */
export const isSetType = (cx: Context, type: Type): Promise<boolean> => isOwnType(cx, type, ["Set", "ReadonlySet"]);

/** Whether `method` is one of an array's. A list that is `as const` is one, and to TypeScript a readonly tuple. */
export const isOnArray = async (cx: Context, method: PropertyAccessExpression): Promise<boolean> => {
  const type = await presentTypeAt(cx, method.expression);
  return type.isTupleType() ? (await type.getTarget()).readonly : cx.checker.isArrayType(type);
};

/** Whether `method` is one of a string's. */
export const isOnText = (cx: Context, method: PropertyAccessExpression): Promise<boolean> => isAll(cx, method.expression, TypeFlags.StringLike);

/** Whether `method` is one of a number's. */
export const isOnNumber = (cx: Context, method: PropertyAccessExpression): Promise<boolean> => isAll(cx, method.expression, TypeFlags.NumberLike);

/** Whether `method` is one of a `Map`'s. */
export const isOnMap = async (cx: Context, method: PropertyAccessExpression): Promise<boolean> => isOwnType(cx, await presentTypeAt(cx, method.expression), ["Map"]);

/** Whether `method` is one of a `Set`'s. */
export const isOnSet = async (cx: Context, method: PropertyAccessExpression): Promise<boolean> => isSetType(cx, await presentTypeAt(cx, method.expression));
