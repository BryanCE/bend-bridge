/**
 * A program without what it has no use for (pass 5 of docs/COMPILER.md): a value nothing reads, a parameter that nothing reads or that always holds the same, a block nobody jumps to, and a choice that is made already.
 *
 * The proof search reads how a function is made. It tells what a loop adds to from the one value of its result's type that the loop carries, so a loop that also carries a limit it only compares with gets
 * no such helper law (`addedHelpers` and `raisedHelpers` in search/helper-laws.ts). And each `match` that is left is one more split in a proof.
 *
 * What can go is worked out first (tidy/settled.ts, then tidy/read.ts), and the program is written once.
 *
 * @module
 */
import { BOOL } from "../ir.ts";
import { type Binder, type BlockFn, type BlockLaw, type Exp, insideExp, insideTerm, type Term } from "./block.ts";
import type { BlockProgram } from "./pass.ts";
import { asTerm, asValue, placed } from "./places.ts";
import { readIn } from "./tidy/read.ts";
import { settledIn } from "./tidy/settled.ts";

/** Each of `written`, which see `params`, without what it has no use for. */
const tidied = (written: readonly Term[], params: readonly Binder[]): readonly Term[] => {
  const places = placed(written);
  const settled = settledIn(places, params);
  const { standsFor, isOther, fixed, chosen, target, jumpsTo } = settled;
  const read = readIn(places.roots, settled);

  const isLeft = ({ name }: Binder): boolean => read.has(name) && !isOther(name);
  /** Whether a jump gives `p` its value. */
  const isPassed = (p: Binder): boolean => isLeft(p) && !fixed.has(p.name);
  /** Those of `values` whose parameter, by position, is still passed. */
  const passed = (values: readonly Exp[], to: readonly Binder[]): readonly Exp[] => (to.every(isPassed) ? values : values.filter((_, i) => to.slice(i, i + 1).some(isPassed)));

  const exp = (e: Exp): Exp => {
    if (e.e === "name") {
      const to = standsFor(e);
      return to === e ? e : { ...to, at: e.at };
    }
    const made = insideExp(e, { exp, term });
    return made.e === "do" && made.body.t === "return" ? made.body.value : made;
  };

  /** `body`, before which each of `binders` that is read and always holds one value gets it. */
  const giving = (binders: readonly Binder[], body: Term): Term => binders.reduceRight((rest, binder) => {
    const value = isLeft(binder) ? fixed.get(binder.name) : undefined;
    return value ? { t: "let", binder, value: exp(value), body: rest, at: value.at } : rest;
  }, body);

  const term = (t: Term): Term => {
    switch (t.t) {
      case "let": return isLeft(t.binder) ? insideTerm(t, { exp, term }) : term(t.body);
      case "match": {
        const arm = chosen.get(t);
        if (!arm) return insideTerm(t, { exp, term });
        const { as } = arm;
        if (!as || !isLeft(as) || fixed.has(as.name)) return giving(as ? [as] : [], term(arm.body));
        if (t.arms.length === 1) return insideTerm(t, { exp, term });
        return { ...t, on: exp(t.on), arms: [{ ...arm, body: term(arm.body) }], dead: [...t.dead, ...t.arms.filter((x) => x !== arm).map((x) => x.tag)] };
      }
      case "block": {
        // Its body is written where the one jump to it is, or nowhere.
        if (jumpsTo(t.label) < 2) return term(t.start);
        if (t.params.every(isPassed)) return insideTerm(t, { exp, term });
        return { ...t, params: t.params.filter(isPassed), start: term(t.start), body: giving(t.params, term(t.body)) };
      }
      case "loop": {
        if (t.params.every(isPassed)) return insideTerm(t, { exp, term });
        return giving(t.params, insideTerm({ ...t, params: t.params.filter(isPassed), init: passed(t.init, t.params) }, { exp, term }));
      }
      case "jump": {
        const to = target(t);
        if (to?.t === "block" && jumpsTo(t.to) === 1) return giving(to.params, term(to.body));
        const args = passed(t.args, to?.params ?? []);
        return insideTerm(args === t.args ? t : { ...t, args }, { exp, term });
      }
      case "return":
      case "stop": return insideTerm(t, { exp, term });
    }
  };
  return places.roots.map(term);
};

const tidyFn = (fn: BlockFn): BlockFn => {
  const [body = fn.body] = tidied([fn.body], fn.params);
  return body === fn.body ? fn : { ...fn, body };
};

const tidyLaw = (law: BlockLaw): BlockLaw => {
  const { given, lhs, rhs, type } = law;
  const [left, right, ...conditions] = tidied([lhs, rhs, ...given].map(asTerm), law.params);
  return { ...law, given: conditions.map((t) => asValue(t, BOOL)), lhs: left ? asValue(left, type) : lhs, rhs: right ? asValue(right, type) : rhs };
};

/** `program` with nothing in it that it has no use for. It gives the same results. */
export const tidy = (program: BlockProgram): BlockProgram => ({ fns: program.fns.map(tidyFn), laws: program.laws.map(tidyLaw) });
