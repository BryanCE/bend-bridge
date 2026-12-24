/**
 * The back end: a program in block form as Bend's defs and laws (passes 6 to 9 of docs/COMPILER.md).
 *
 * Each function goes through {@link share}, which copies what is small or settled and leaves the rest as blocks, then through `recur`, which makes a function of each loop, block and choice,
 * then {@link order}, which puts each `match` where Bend takes it, and last {@link lift}, which makes each of those functions a def.
 *
 * What the defs are called, and how a function is split into them, is what the proof search was made on. It reads a def's role, what it matches first and what changes from round to round.
 *
 * @module
 */
import { isBendName } from "../bend-names.ts";
import type { BendDef, BendLaw } from "../bend-term.ts";
import { TRANSLATION_ALIASES } from "../bend-libraries.ts";
import type { Problem } from "../ir.ts";
import type { Module } from "./back/code.ts";
import { callsAny } from "./back/counted.ts";
import { defsOf } from "./back/functions.ts";
import { lawOf } from "./back/laws.ts";
import type { BlockFn } from "./block.ts";
import type { BlockProgram, Passed, Types } from "./pass.ts";

/** `fns` with each after those it calls, else in source order; functions that call each other in a ring are a problem. */
const inCallOrder = (fns: readonly BlockFn[], problems: Problem[]): readonly BlockFn[] => {
  const byId = new Map(fns.map((fn) => [fn.id, fn]));
  const ordered = new Set<BlockFn>();
  const visit = (fn: BlockFn, path: readonly BlockFn[]): void => {
    if (ordered.has(fn)) return;
    const at = path.indexOf(fn);
    if (at >= 0) {
      const ring = [...path.slice(at), fn].map((f) => f.name).join(" -> ");
      problems.push({ where: fn.at, problem: `these functions call each other: ${ring}`, fix: "merge them into one function (Bend has no mutual recursion)" });
      return;
    }
    for (const id of callsAny(fn.body)) {
      const callee = byId.get(id);
      if (callee && callee !== fn) visit(callee, [...path, fn]);
    }
    ordered.add(fn);
  };
  for (const fn of fns) visit(fn, []);
  return [...ordered];
};

/**
 * The defs and laws of `program`, each def after those it calls, and those the laws call last. `defName` gives a function's name in Bend by its id. A function or law with a problem is
 * left out, and the others are still made.
 */
export const bendOf = (program: BlockProgram, types: Types, defName: (id: string) => string | undefined): Passed<{ readonly defs: readonly BendDef[]; readonly laws: readonly BendLaw[] }> => {
  const problems: Problem[] = [];
  const module: Module = { types, defName, prefix: `${TRANSLATION_ALIASES.types}.`, taken: new Set([...types.fns.keys()].flatMap((id) => defName(id) ?? [])), problems };
  const defs: BendDef[] = [];
  for (const fn of inCallOrder(program.fns, problems)) {
    const name = defName(fn.id);
    // A keyword is no name either, so no function is named `law`, which starts the names of the laws' defs.
    if (name !== undefined && isBendName(name)) defs.push(...defsOf(module, fn, "function", name));
    else problems.push({ where: fn.at, problem: `${fn.name} has no Bend name`, fix: "rename the function to a plain name (letters, digits and _) that isn't a Bend keyword" });
  }
  const laws: BendLaw[] = [];
  for (const law of program.laws) {
    const made = lawOf(module, law);
    if (!made) continue;
    defs.push(...made.defs);
    laws.push(made.law);
  }
  return { result: { defs, laws }, problems };
};
