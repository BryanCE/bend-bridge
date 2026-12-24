/**
 * The naming pass: host IR, where a variable can be set again, to block form, where every name is bound once (SSA).
 *
 * It is the construction of Braun et al. 2013 on nested statements. A table says which value each source variable holds, and goes along each path. Setting a variable
 * changes the table, and so does a copy of one, which is why neither adds code. A test puts in the table what it shows, for the arm where that holds. Where paths come together, a
 * variable they leave different is a parameter of the block they go on to.
 *
 * A parameter that nothing reads is never made, since every jump would have to lose it later. No other code is dropped for being dead, nor copied for being small: the passes after this
 * one decide that.
 *
 * @module
 */
import type { HostFn, HostLaw } from "../host-ir.ts";
import type { Problem } from "../ir.ts";
import type { BlockFn, BlockLaw } from "./block.ts";
import { NO_RETURN } from "./know.ts";
import { listOf } from "./name/statements.ts";
import { bound, contextOf } from "./name/table.ts";
import { valueOf } from "./name/values.ts";
import type { BlockProgram, Passed, Types } from "./pass.ts";

const functionOf = (fn: HostFn, types: Types, problems: Problem[]): BlockFn => {
  const { id, name, doc, ret, at } = fn;
  const cx = contextOf(types, problems);
  const params = fn.params.map((p) => bound(cx, p.name, p.k, at));
  const body = listOf(cx, fn.body, undefined);
  cx.settle();
  return { id, name, doc, params, ret, body: body.goesOn ? body.before({ t: "stop", why: NO_RETURN, at }) : body.term(), at };
};

const lawOf = (law: HostLaw, types: Types, problems: Problem[]): BlockLaw => {
  const { name, doc, k: type, at } = law;
  const cx = contextOf(types, problems);
  const params = law.params.map((p) => bound(cx, p.name, p.k, at));
  const given = law.given.map((when) => valueOf(cx, when).exp);
  return { name, doc, params, given, lhs: valueOf(cx, law.lhs).exp, rhs: valueOf(cx, law.rhs).exp, type, at };
};

/** `fns` and `laws`, as `withOutcomes` leaves them, in block form. */
export const nameProgram = (fns: readonly HostFn[], laws: readonly HostLaw[], types: Types): Passed<BlockProgram> => {
  const problems: Problem[] = [];
  return { result: { fns: fns.map((fn) => functionOf(fn, types, problems)), laws: laws.map((law) => lawOf(law, types, problems)) }, problems };
};
