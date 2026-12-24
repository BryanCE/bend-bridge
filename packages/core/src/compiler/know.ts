/**
 * Which cases each value can have at each point of a program (pass 4 of docs/COMPILER.md), and the program with that written in it: no arm that no path takes, and no field read from a name
 * that could be of a case without it.
 *
 * An arm is dead where no run gets to it, and the build proves laws of the program without it. So everything here errs one way: what isn't known is said to be possible. know/flow.ts has why each
 * thing it leaves out can't happen.
 *
 * @module
 */
import { BOOL, type Problem } from "../ir.ts";
import type { BlockFn, BlockLaw } from "./block.ts";
import { codeOf } from "./know/code.ts";
import { both, NO_FACTS } from "./know/facts.ts";
import { flowOf, type Start } from "./know/flow.ts";
import { toldIn } from "./know/tests.ts";
import { writerOf } from "./know/write.ts";
import type { BlockProgram, Passed, Types } from "./pass.ts";
import { asTerm, asValue } from "./places.ts";

export { NO_RETURN } from "./know/write.ts";

type Report = (problem: Problem) => void;

const knownFn = (fn: BlockFn, types: Types, report: Report): BlockFn => {
  const code = codeOf([fn.body], fn.params, types);
  const [body = fn.body] = code.roots;
  // A function is translated once for all that call it, so its parameters can be anything their types hold.
  const flow = flowOf(code, [{ at: body, facts: NO_FACTS }], fn.params.map((p) => p.name));
  return { ...fn, body: writerOf(code, flow, report)(body) };
};

const knownLaw = (law: BlockLaw, types: Types, report: Report): BlockLaw => {
  const code = codeOf([...law.given, law.lhs, law.rhs].map(asTerm), law.params, types);
  const toldBy = toldIn(code);
  let facts = NO_FACTS;
  const starts = code.roots.map((at, i): Start => {
    const start = { at, facts };
    // The law says nothing of values that don't meet its conditions, so its later conditions and its sides may count on each. One that is never true shows nothing here: the law then holds of no value.
    if (i < law.given.length && at.t === "return") facts = both(facts, toldBy(at.value).true ?? NO_FACTS) ?? facts;
    return start;
  });
  const flow = flowOf(code, starts, law.params.map((p) => p.name));
  const write = writerOf(code, flow, report);
  const given = law.given.map((value, i) => asValue(write(code.roots[i] ?? asTerm(value)), BOOL));
  const [lhs, rhs] = code.roots.slice(law.given.length).map((root) => asValue(write(root), law.type));
  return { ...law, given, lhs: lhs ?? law.lhs, rhs: rhs ?? law.rhs };
};

/** `program` with what every path through it shows. A problem is a field read, or an end of a function, that some path gets to and that nothing shows can't be. */
export const know = (program: BlockProgram, types: Types): Passed<BlockProgram> => {
  const problems: Problem[] = [];
  const report: Report = (problem) => { problems.push(problem); };
  const fns = program.fns.map((fn) => knownFn(fn, types, report));
  const laws = program.laws.map((law) => knownLaw(law, types, report));
  return { result: { fns, laws }, problems };
};
