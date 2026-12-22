/**
 * A string's methods: whether it starts with, ends with or holds another.
 *
 * @module
 */
import { TypeFlags } from "typescript/async";
import type { CallExpression, Expression, PropertyAccessExpression } from "typescript/ast";
import type { OpName, Value } from "@bend-bridge/core";
import { type Context, kindName, type Operand, refuseForm, type Scope } from "./context.ts";
import { STRING } from "./operators.ts";
import { plainOnly } from "./optional.ts";
import { bare } from "./syntax.ts";

/** The operation each translated method of a string reads as, by its name. */
const TESTS: ReadonlyMap<string, OpName> = new Map<string, OpName>([
  ["startsWith", "string.starts_with"],
  ["endsWith", "string.ends_with"],
  ["includes", "string.includes"],
]);

/** The operation `method` reads as, when it is one of a string's that is translated. The string may be absent. */
export const textTestOf = async (cx: Context, method: PropertyAccessExpression): Promise<OpName | undefined> => {
  const op = TESTS.get(method.name.text);
  if (!op) return undefined;
  const type = await cx.checker.getNonNullableType(await cx.checker.getTypeAtLocation(method.expression));
  const members = type.isUnionType() ? await type.getTypes() : [type];
  return members.every((t) => (t.flags & TypeFlags.StringLike) !== 0) ? op : undefined;
};

/** `of`, read from `e`, which `method` tests or looks for; undefined when it was refused, or is a set of string literals, which Bend holds as cases and not as text. */
const textOnly = (cx: Context, e: Expression, method: string, of: Operand | undefined, scope: Scope): Value | undefined => {
  const plain = plainOnly(cx, e, of, scope);
  if (!plain) return undefined;
  return plain.k.k === "string" ? plain.value : cx.refuse(e, `\`${bare(e).getText()}\` is a ${kindName(plain.k)}, and \`${method}\` takes only strings`, "compare it against each literal, with ===");
};

/** `s.includes(sought)` and its like, which do `op`, on the string `of` that was read before it. */
export const textTest = async (cx: Context, e: CallExpression, { expression, name: { text: method } }: PropertyAccessExpression, op: OpName, of: Operand | undefined, scope: Scope): Promise<Value | undefined> => {
  const [sought, position] = e.arguments;
  if (!sought) return cx.refuse(e, `\`${method}\` is given nothing to look for`, `write \`s.${method}(p)\``);
  if (position) return refuseForm(cx, e, { what: `\`${method}\` with a position`, fix: "compare the whole string, without a position" });
  const text = textOnly(cx, expression, method, of, scope);
  const part = text && textOnly(cx, sought, method, await cx.read.operand(cx, sought, STRING, scope), scope);
  return part && { v: "op", op, args: [text, part], at: cx.where(e) };
};
