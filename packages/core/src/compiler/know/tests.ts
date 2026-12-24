/**
 * What a test shows: the facts that hold where a bool value is true, and where it is false.
 *
 * They are told from how the value is computed alone, and hold wherever it is, so each value is looked at once.
 *
 * @module
 */
import type { Exp, Label, Term } from "../block.ts";
import type { Code } from "./code.ts";
import { both, either, type Facts, isCase, NO_FACTS } from "./facts.ts";

/** What holds where a value is true, and where it is false; undefined where it never is. */
export type Told = { readonly true: Facts | undefined; readonly false: Facts | undefined };

const NEVER: Told = { true: undefined, false: undefined };
const NOTHING: Told = { true: NO_FACTS, false: NO_FACTS };

/** What holds where both do, where either may be on no path. */
const and = (a: Facts | undefined, b: Facts | undefined): Facts | undefined => a && b && both(a, b);

/** `told`, on a path where `facts` hold. */
const within = (facts: Facts | undefined, told: Told): Told => ({ true: and(facts, told.true), false: and(facts, told.false) });

/** What a bool value of `code` shows. */
export const toldIn = ({ names, keyOf }: Pick<Code, "names" | "keyOf">): ((e: Exp) => Told) => {
  const known = new Map<Exp, Told>();
  /** What the body of each block met so far shows where it returns true or false. */
  const after = new Map<Label, Told>();

  /**
   * What holds where `t` returns true, and where it returns false. A run that returned true took one of the paths that can return it. So what all of those show
   * holds, and what the other paths show says nothing. A `stop` returns nothing: where a path does get to one, that is a problem, and no law is proven with it.
   */
  const returned = (t: Term): Told => {
    switch (t.t) {
      case "return": return toldBy(t.value);
      case "let": return returned(t.body);
      case "match": {
        const on = t.type.k === "bool" ? toldBy(t.on) : undefined;
        const key = keyOf(t.on);
        return t.arms.map(({ tag, body }) => within(on && (tag === "true" || tag === "false") ? on[tag] : isCase(key, tag), returned(body)))
          .reduce((one, other) => ({ true: either(one.true, other.true), false: either(one.false, other.false) }), NEVER);
      }
      case "block": {
        after.set(t.label, returned(t.body));
        return returned(t.start);
      }
      // A jump inside a loop may be to its next round. All that is known of what a loop returns is nothing, and the jumps in it that leave it are part of that.
      case "loop": return NOTHING;
      case "jump": return after.get(t.to) ?? NOTHING;
      case "stop": return NEVER;
    }
  };

  /** What operation `op` shows. Both sides of an `and` are true where it is. Where it is false one of them is, and only what both would show is known. An `or` is the same the other way round. */
  const connected = (op: string, a: Exp, b: Exp | undefined): Told => {
    if (op === "bool.not") {
      const { true: yes, false: no } = toldBy(a);
      return { true: no, false: yes };
    }
    if (!b || (op !== "bool.and" && op !== "bool.or")) return NOTHING;
    const [one, other] = [toldBy(a), toldBy(b)];
    return op === "bool.and" ? { true: and(one.true, other.true), false: either(one.false, other.false) } : { true: either(one.true, other.true), false: and(one.false, other.false) };
  };

  /** What `e` shows by what it is computed from. */
  const computed = (e: Exp): Told => {
    if (e.e === "lit") return { true: e.value === true ? NO_FACTS : undefined, false: e.value === true ? undefined : NO_FACTS };
    if (e.e === "do") return returned(e.body);
    if (e.e === "op") return e.args[0] ? connected(e.op, e.args[0], e.args[1]) : NOTHING;
    // A name is the value it is bound to, and what that reads is still what it was.
    const from = e.e === "name" ? names.get(e.name)?.from : undefined;
    return from && from.inside === undefined ? toldBy(from.value) : NOTHING;
  };

  const toldBy = (e: Exp): Told => {
    const before = known.get(e);
    if (before) return before;
    const key = keyOf(e);
    const { true: yes, false: no } = computed(e);
    // The value itself is known too, so the same test asked again has the same answer.
    const told: Told = { true: and(isCase(key, "true"), yes), false: and(isCase(key, "false"), no) };
    known.set(e, told);
    return told;
  };
  return toldBy;
};
