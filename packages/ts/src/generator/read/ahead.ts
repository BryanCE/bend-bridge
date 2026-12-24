/**
 * Asks TypeScript in a few messages for what the reader needs of the selected functions and the laws. The reader goes through them one by one, so that names
 * and problems always come in one order, and would send a message for each question. The answers are remembered (facts.ts). Nothing depends on this: what isn't
 * asked for here is asked when the reader comes to it.
 *
 * @module
 */
import type { Expression, Node } from "typescript/ast";
import { isArrowFunction, isCallExpression, isIdentifier, isPropertyAccessExpression } from "typescript/ast/is";
import { type Context, type Found, presentTypeAt } from "./context.ts";
import type { LawCall } from "./law-calls.ts";
import { signatureTypes } from "./select.ts";
import { methodIn } from "./syntax.ts";

/** What the calls in `n` name: each value that a method is called on, and each function's or method's own name. */
const calledIn = (n: Node): { readonly on: readonly Expression[]; readonly names: readonly Node[] } => {
  const on: Expression[] = [];
  const names: Node[] = [];
  const visit = (part: Node): void => {
    const method = isCallExpression(part) ? methodIn(part) : undefined;
    if (method) on.push(method.expression);
    if (isCallExpression(part)) {
      const { expression: callee } = part;
      if (isPropertyAccessExpression(callee)) names.push(callee.name);
      else if (isIdentifier(callee)) names.push(callee);
    }
    part.forEachChild(visit);
  };
  visit(n);
  return { on, names };
};

/** Ask for the types in the signatures of `functions` and in the parameters of `laws`, for the type of each value that they call a method on, and for what each name they call is. */
export const askAhead = async (cx: Context, functions: readonly Found[], laws: readonly LawCall[]): Promise<void> => {
  const claims = laws.flatMap(({ init }) => init.arguments.filter((given) => isArrowFunction(given)));
  const called = [...functions.map(({ written }) => written.st), ...claims].map(calledIn);
  await Promise.all([
    ...functions.map((f) => signatureTypes(cx, f)),
    ...claims.flatMap(({ parameters }) => parameters.map(({ name }) => cx.checker.getTypeAtLocation(name))),
    ...called.flatMap(({ on }) => on).map((value) => presentTypeAt(cx, value)),
    ...called.flatMap(({ names }) => names).map((name) => cx.checker.getSymbolAtLocation(name)),
  ]);
};
