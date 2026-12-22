/**
 * Core's range findings as problems, each with the condition that fixes it.
 *
 * @module
 */
import { checkLawRanges, checkRanges } from "@bend-bridge/core";
import type { HostFn, HostLaw, Limit, RangeFinding } from "@bend-bridge/core";
import { isLawsFile } from "../select.ts";
import type { Advice, Context } from "./context.ts";

/** The subtraction that guard `a >= b` makes safe. The guard spells an operator between spaces, and one inside an operand only in brackets, so with those blanked out the `>=` left is its own. */
const subtractionIn = (guard: string): string => {
  const blank = (text: string): string => text.replace(/"(?:[^"\\]|\\.)*"|\([^()"]*\)|\[[^[\]"]*\]|\{[^{}"]*\}/g, (part) => "_".repeat(part.length));
  let outer = guard;
  for (let next = blank(outer); next !== outer; next = blank(outer)) outer = next;
  const cut = outer.indexOf(" >= ");
  const from = cut + " >= ".length;
  const taken = guard.slice(from);
  return `${guard.slice(0, cut)} - ${outer.includes(" ", from) ? `(${taken})` : taken}`;
};

/** How a function, and a law, does something only where `condition` holds. */
const inFunction = (condition: string): string => `if (${condition}) { ... }`;

const inLaw = (condition: string): string => `implies(${condition}, () => eq(...))`;

/** What is wrong with an operation JavaScript and Bend can compute differently, and the condition that fixes it, written by `under`. */
const rangeProblem = (found: Exclude<RangeFinding, Limit>, under: (condition: string) => string): Advice => {
  switch (found.kind) {
    case "too-long": return ["this can make a string longer than JavaScript holds (2^29 - 24 characters)", `bound the count first, e.g. ${under("n <= 1000")}`];
    case "too-many": return ["this can make an array longer than JavaScript holds (2^32 - 1 items)", `bound the count first, e.g. ${under("n <= 1000")}`];
    case "needs-guard": {
      const { guard } = found;
      const problem = found.op === "nat.sub" ? `${subtractionIn(guard)} can go below zero, where JavaScript gives a negative number and Bend stops at 0` : `${guard.replace(/ !== 0$/, "")} can be zero here`;
      return [problem, found.op === "nat.sub" && found.left.endsWith(".length") ? `test the length first: ${guard}` : `guard it: ${under(guard)}`];
    }
  }
};

/** Report the arithmetic of every function and law where JavaScript and Bend could disagree on it, but for a result that can pass what JavaScript holds exactly: that is a limit of what a law says (core's `lawLimits`), which the build's report prints. */
export const reportRanges = (cx: Context, fns: readonly HostFn[], laws: readonly HostLaw[]): void => {
  const report = (found: RangeFinding, under: (condition: string) => string): void => {
    if (found.kind === "may-exceed") return;
    const [problem, fix] = rangeProblem(found, under);
    // A bound written once is a value twice in the IR of a `while`: what the loop stops at, and what its counter is after it.
    if (!cx.problems.some((p) => p.where === found.at && p.problem === problem && p.fix === fix)) cx.problems.push({ where: found.at, problem, fix });
  };
  for (const found of checkRanges(fns, cx.decls)) report(found, inFunction);
  // A law can also take a function's own operation out of range: that one is guarded in the function.
  for (const found of checkLawRanges(laws, fns, cx.decls)) report(found, isLawsFile(found.at.replace(/:\d+$/, "")) ? inLaw : inFunction);
};
