/**
 * Assignments to `let` locals: `x = value`, `x += value`, `x++` and their like, and why any other target is refused.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { Expression, ExpressionStatement, Identifier } from "typescript/ast";
import { isBinaryExpression, isElementAccessExpression, isIdentifier, isPropertyAccessExpression, isVariableDeclaration } from "typescript/ast/is";
import { innerOf } from "@bend-bridge/core";
import type { K, Value } from "@bend-bridge/core";
import { type Advice, type Context, heldKind, kindName, nameIn, type Run, type Scope, symbolRead } from "./context.ts";
import { ARITHMETIC, calculating, COMPOUND, noArithmetic } from "./operators.ts";
import { belowNat, forPlace, lifted, refuseOptional } from "./optional.ts";
import { bare, stepIn } from "./syntax.ts";
import { unknownName } from "./values.ts";

/** Why `target` can't be assigned to: only a `let` local can. `from` is the expression its value comes from. */
const unassignable = async (cx: Context, target: Expression, from: Expression, scope: Scope): Promise<undefined> => {
  const text = target.getText();
  if (isPropertyAccessExpression(target)) {
    const field = target.name.text;
    return cx.refuse(target, `\`${text}\` is a field, and it is assigned here`, `build a new object: { ...${target.expression.getText()}, ${from.getText() === field ? field : `${field}: ...`} }`);
  }
  if (isElementAccessExpression(target)) return cx.refuse(target, `\`${text}\` is an item of an array or object, and it is assigned here`, "build a new array with the changed item");
  if (!isIdentifier(target)) return cx.refuse(target, "destructuring isn't translated yet", "assign one local at a time");
  const name = await nameIn(cx, target, scope);
  const local = name === undefined ? undefined : scope.locals.get(name);
  if (local?.by === "index") return cx.refuse(target, `the loop's own update is the only place \`${text}\` changes`, "copy it into a let local first");
  return local ? cx.refuse(target, `\`${text}\` is a ${local.by}, and it is assigned here`, "copy it into a let local first") : unknownName(cx, target);
};

/** An assignment: what it assigns to, the expression its value comes from, and that value, given the local it assigns to and that local's declared type. */
type Assignment = { readonly to: Expression; readonly from: Expression; readonly valueFor: (name: string, k: K) => Promise<Value | undefined> };

/** What the step `e` gives `target`, local `name`, whose type here is `k`: 1 more or 1 less. */
const stepped = (cx: Context, e: Expression, { target, by }: { readonly target: Expression; readonly by: "+" | "-" }, name: string, k: K, scope: Scope): Value | undefined => {
  if (k.k === "maybe") return refuseOptional(cx, target, k, scope);
  const op = k.k === "num" ? calculating(k, by === "+" ? "add" : "sub") : undefined;
  if (!op) return cx.refuse(e, ...noArithmetic(`${by}${by}`, k));
  const at = cx.where(e);
  return { v: "op", op, args: [{ v: "var", name, at }, { v: "lit", k, value: 1, at }], at };
};

/** The assignment `e` makes: `x = value`, `x += value` and its like, or `x++` and its like. Undefined when it makes none. */
export const assignmentIn = (cx: Context, e: Expression, scope: Scope): Assignment | undefined => {
  const step = stepIn(e);
  if (step) return { to: step.target, from: e, valueFor: (name, k) => Promise.resolve(stepped(cx, e, step, name, heldKind(scope, name) ?? k, scope)) };
  if (!isBinaryExpression(e)) return undefined;
  if (e.operatorToken.kind === SyntaxKind.EqualsToken) return { to: e.left, from: e.right, valueFor: async (_, k) => forPlace(cx, e.right, await cx.read.operand(cx, e.right, k, scope), k, scope)?.value };
  const compound = COMPOUND.get(e.operatorToken.kind);
  return compound === undefined ? undefined : { to: e.left, from: e, valueFor: (_, k) => cx.read.calculated(cx, e, ARITHMETIC.get(compound), k, scope) };
};

/** Why `target`, a `let` local of type `held`, can't be given a value of type `k`; undefined when it can. TypeScript takes any number for a `let` whose type came from a literal: `let n = 0` is a Nat here. */
const misfit = async (cx: Context, target: Identifier, held: K, k: K): Promise<Advice | undefined> => {
  const [inner, given] = [innerOf(held), innerOf(k)];
  if (given.k !== "num" || kindName(given) === kindName(inner)) return undefined;
  const declared = await (await symbolRead(cx, target))?.declarations[0]?.resolve();
  const below = declared && isVariableDeclaration(declared) && declared.type ? belowNat(target.text, k, held) : undefined;
  return below ?? [`\`${target.text}\` is a ${kindName(held)}, and it is assigned a ${kindName(k)}`, `declare it with its type, e.g. \`let ${target.text}: ${kindName(k)} = ...\``];
};

/** What the assignment `st` does, which is `assignment`: it sets a `let` local, or is refused. */
export const setBy = async (cx: Context, st: ExpressionStatement, assignment: Assignment, scope: Scope): Promise<Run | undefined> => {
  const target = bare(assignment.to);
  if (!isIdentifier(target)) return unassignable(cx, target, assignment.from, scope);
  const name = await nameIn(cx, target, scope);
  const local = name === undefined ? undefined : scope.locals.get(name);
  if (name === undefined || local?.by !== "let") return unassignable(cx, target, assignment.from, scope);
  const v = await assignment.valueFor(name, local.k);
  const k = v && (await cx.read.kindOf(cx, v, assignment.from, scope));
  if (!k) return undefined;
  const { value, k: given } = lifted({ value: v, k }, local.k);
  const why = await misfit(cx, target, local.k, given);
  if (why) return cx.refuse(bare(st.expression), ...why);
  scope.tested.delete(name);
  return { stmts: [{ s: "set", name, value, at: cx.where(st) }], scope };
};
