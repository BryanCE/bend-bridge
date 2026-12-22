/**
 * A test by `typeof` of which plain value one of several is: what it reads, and why any other `typeof` is refused.
 *
 * @module
 */
import type { Expression, Node } from "typescript/ast";
import { tagsOf } from "@bend-bridge/core";
import type { K, PlainType, Value } from "@bend-bridge/core";
import { caseNamed } from "./constants.ts";
import { type Context, eitherIn, kindName, type Operand, type Scope, tagIs } from "./context.ts";
import { casesKnown } from "./narrowing.ts";
import { plainType, refuseOptional } from "./optional.ts";

/** What `typeof` answers for any plain value. */
const PLAIN: readonly PlainType[] = ["string", "number", "boolean"];

/** What `typeof` can answer for a `k`: for one of several plain values, their own answers. */
const answersOf = (cx: Context, k: K): readonly string[] => (eitherIn(cx, k) ? tagsOf(k, cx.decls) : PLAIN);

/** Whether `read`, a plain value, is known to be that only by a test around it, and not by its type. */
const isTold = (scope: Scope, { value, k }: Operand): boolean => plainType(k) !== undefined && casesKnown(scope, value)?.size === 1;

/** `asked`, which a `typeof` asks about: one of several plain values, or one that a test around it says which of them it is. Asking doesn't need to know which, so the tests around it stay as they are. */
export const askedPlain = async (cx: Context, asked: Expression, scope: Scope): Promise<Operand | undefined> => {
  const read = await cx.read.operand(cx, asked, undefined, { ...scope, trials: scope.trials.filter(({ k }) => !eitherIn(cx, k)) });
  if (!read || eitherIn(cx, read.k) || isTold(scope, read)) return read;
  if (read.k.k === "maybe") return refuseOptional(cx, asked, read.k, scope);
  return cx.refuse(asked, `\`typeof ${asked.getText()}\` is always the same here: \`${asked.getText()}\` is a ${kindName(read.k)}`, "remove the test");
};

/** The case of a `k` that `sought` names, which `asked`'s `typeof` is compared with. */
export const plainNamed = async (cx: Context, asked: Expression, k: K, sought: Expression): Promise<string | undefined> => {
  const tag = await caseNamed(cx, sought);
  const answers = answersOf(cx, k);
  if (tag !== undefined && answers.includes(tag)) return tag;
  const listed = answers.map((answer) => JSON.stringify(answer)).join(" or ");
  return cx.refuse(sought, `\`typeof ${asked.getText()}\` is compared with \`${sought.getText()}\`, and it is only ever ${listed}`, `compare it with ${listed}`);
};

/** Whether the `typeof` of `asked` is `sought`, as `e` writes it. */
export const plainTest = async (cx: Context, e: Node, asked: Expression, sought: Expression, scope: Scope): Promise<Value | undefined> => {
  const read = await askedPlain(cx, asked, scope);
  const tag = read && (await plainNamed(cx, asked, read.k, sought));
  if (!read || tag === undefined) return undefined;
  const at = cx.where(e);
  return eitherIn(cx, read.k) ? tagIs(cx, asked, read, tag, at, scope) : { v: "lit", k: { k: "bool" }, value: plainType(read.k) === tag, at };
};
