/**
 * Which names are read once the code is tidy.
 *
 * A name's value is only looked into once the name is read. So a parameter that is only passed on to the next round, or one that is only read to compute another that nobody
 * reads, isn't read.
 *
 * @module
 */
import { eachInside, type Exp, type Name, type Term } from "../block.ts";
import type { Settled } from "./settled.ts";

/** The names that `roots` read, with what is {@link Settled} already left out. */
export const readIn = (roots: readonly Term[], { standsFor, isOther, fixed, chosen, target, jumpsTo }: Settled): ReadonlySet<Name> => {
  const read = new Set<Name>();
  /** The values of each name that isn't read so far. */
  const unread = new Map<Name, Exp[]>();

  const exp = (written: Exp): void => {
    const e = written.e === "name" ? standsFor(written) : written;
    if (e.e !== "name") {
      eachInside(e, { exp, term });
      return;
    }
    if (read.has(e.name)) return;
    read.add(e.name);
    const values = unread.get(e.name) ?? [];
    unread.delete(e.name);
    values.forEach(exp);
  };

  /** `name` is bound to `value`, among others. */
  const bound = (name: Name, value: Exp | undefined): void => {
    if (!value || isOther(name)) return;
    if (read.has(name)) {
      exp(value);
      return;
    }
    const values = unread.get(name) ?? [];
    values.push(value);
    unread.set(name, values);
  };

  const term = (t: Term): void => {
    switch (t.t) {
      case "let":
        bound(t.binder.name, t.value);
        term(t.body);
        return;
      case "match": {
        const arm = chosen.get(t);
        if (!arm) {
          eachInside(t, { exp, term });
          return;
        }
        if (arm.as) bound(arm.as.name, fixed.get(arm.as.name) ?? t.on);
        term(arm.body);
        return;
      }
      case "block":
        for (const { name } of t.params) bound(name, fixed.get(name));
        term(t.start);
        if (jumpsTo(t.label) > 0) term(t.body);
        return;
      case "loop":
        for (const [i, { name }] of t.params.entries()) bound(name, fixed.get(name) ?? t.init[i]);
        if (t.rounds.by === "items") exp(t.rounds.list);
        else for (const end of [t.rounds.from, t.rounds.to]) exp(end);
        term(t.body);
        term(t.done);
        return;
      case "jump":
        for (const [i, { name }] of (target(t)?.params ?? []).entries()) if (!fixed.has(name)) bound(name, t.args[i]);
        return;
      case "return":
      case "stop": eachInside(t, { exp, term });
    }
  };

  roots.forEach(term);
  return read;
};
