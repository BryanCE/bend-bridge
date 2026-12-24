/**
 * Asks TypeScript in a few messages for what the reader needs of the selected functions and the laws. The reader goes through them one by one, so that names
 * and problems always come in one order, and would send a message for each question. The answers are remembered (facts.ts). Nothing depends on this: what isn't
 * asked for here is asked when the reader comes to it.
 *
 * @module
 */
import type { Expression, Node } from "typescript/ast";
import { isArrowFunction, isCallExpression } from "typescript/ast/is";
import { type Context, type Found, presentTypeAt } from "./context.ts";
import type { LawCall } from "./laws.ts";
import { signatureTypes } from "./select.ts";
import { methodIn } from "./syntax.ts";

/** Each value in `n` that a method is called on. */
const calledOnIn = (n: Node): readonly Expression[] => {
  const found: Expression[] = [];
  const visit = (part: Node): void => {
    const method = isCallExpression(part) ? methodIn(part) : undefined;
    if (method) found.push(method.expression);
    part.forEachChild(visit);
  };
  visit(n);
  return found;
};

/** Ask for the types in the signatures of `functions` and in the parameters of `laws`, and for the type of each value that they call a method on. */
export const askAhead = async (cx: Context, functions: readonly Found[], laws: readonly LawCall[]): Promise<void> => {
  const claims = laws.flatMap(({ init }) => init.arguments.filter((given) => isArrowFunction(given)));
  await Promise.all([
    ...functions.map((f) => signatureTypes(cx, f)),
    ...claims.flatMap(({ parameters }) => parameters.map(({ name }) => cx.checker.getTypeAtLocation(name))),
    ...[...functions.map(({ written }) => written.st), ...claims].flatMap(calledOnIn).map((on) => presentTypeAt(cx, on)),
  ]);
};
