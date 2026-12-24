/**
 * `key in of`: whether a record has a key, or whether a union's value is one of the cases that have a field.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { BinaryExpression, Expression } from "typescript/ast";
import { isBinaryExpression, isIdentifier } from "typescript/ast/is";
import { tagName } from "@bend-bridge/core";
import type { K, Value } from "@bend-bridge/core";
import { textOf } from "./constants.ts";
import { type Context, declOf, heldKind, nameIn, refuseForm, type Refusal, type Scope, tagAmong } from "./context.ts";
import { INHERITED } from "../read-types.ts";
import { plainOnly } from "./optional.ts";
import { ownKeyIn } from "./owned.ts";
import { bare } from "./syntax.ts";

const NEITHER: Refusal = {
  what: "this use of `in`",
  fix: "use it for a key of a `Record<string, T>`, as in `\"apple\" in stock`, or for a field that some cases of a union have and the others don't, as in `\"radius\" in shape`",
};

/** The test `key in of` that `e` is; undefined for any other expression. */
export const membershipIn = (e: Expression): BinaryExpression | undefined => {
  const written = bare(e);
  return isBinaryExpression(written) && written.operatorToken.kind === SyntaxKind.InKeyword ? written : undefined;
};

/** The tags of the cases of `k` that have the field `field`; undefined where having it tells none of the cases apart: every case has it or none does, one may leave it out, or every object inherits it. */
const casesHaving = (cx: Context, k: K | undefined, field: string | undefined): readonly string[] | undefined => {
  const d = declOf(cx, k);
  if (d?.kind !== "union" || field === undefined || field === d.tagKey || INHERITED.has(field)) return undefined;
  const having = d.cases.flatMap((c) => {
    const found = c.fields.find((f) => f.ts === field);
    return found ? [{ tag: tagName(c), optional: found.optional === true }] : [];
  });
  return having.length && having.length < d.cases.length && !having.some(({ optional }) => optional) ? having.map(({ tag }) => tag) : undefined;
};

/** The variable whose case `test` tells, and the tags it is true of; undefined where it tests anything else. */
export const caseTested = async (cx: Context, { left, right }: BinaryExpression, scope: Scope): Promise<{ readonly on: string; readonly tags: readonly string[] } | undefined> => {
  const of = bare(right);
  const on = isIdentifier(of) ? await nameIn(cx, of, scope) : undefined;
  const tags = on === undefined ? undefined : casesHaving(cx, heldKind(scope, on), await textOf(cx, left));
  return on !== undefined && tags ? { on, tags } : undefined;
};

/** `test` as a boolean value. */
export const membership = async (cx: Context, test: BinaryExpression, scope: Scope): Promise<Value | undefined> => {
  const { left, right } = test;
  const of = plainOnly(cx, right, await cx.read.operand(cx, right, undefined, scope), scope);
  if (!of) return undefined;
  if (of.k.k === "map" && of.k.style === "record") return ownKeyIn(cx, test, { value: of.value, k: of.k }, { record: right, key: left }, scope);
  const tags = casesHaving(cx, of.k, await textOf(cx, left));
  return tags ? tagAmong(cx, right, of, tags, cx.where(test), scope) : refuseForm(cx, test, NEITHER);
};
