/**
 * What the passes over block form ask of code: where each term is, which values it computes itself, and what a value is.
 *
 * @module
 */
import type { K } from "../ir.ts";
import { eachInside, type Exp, insideExp, insideTerm, type Term } from "./block.ts";

/** Code whose every term is an object of its own, each at its place in the order they run: a term comes before those inside it, and a `block`'s `start` before its `body`. */
export type Placed = { readonly roots: readonly Term[]; readonly terms: readonly Term[]; readonly at: ReadonlyMap<Term, number> };

/** `roots` with a place for each term in them. A term that is written in two places as one object becomes two, so that what is kept for the one isn't taken for the other. */
export const placed = (roots: readonly Term[]): Placed => {
  const at = new Map<Term, number>();
  const terms: Term[] = [];
  let next = 0;
  const exp = (e: Exp): Exp => insideExp(e, { exp, term });
  const term = (t: Term): Term => {
    const place = next++;
    const inside = insideTerm(t, { exp, term });
    const own = at.has(inside) ? { ...inside } : inside;
    at.set(own, place);
    terms[place] = own;
    return own;
  };
  return { roots: roots.map(term), terms, at };
};

/** Calls `see` for each value `t` computes itself, and each value inside one: all but those in the terms inside `t` and in the bodies its values run. */
export const eachValueOf = (t: Term, see: (e: Exp) => void): void => {
  const exp = (e: Exp): void => {
    see(e);
    eachInside(e, { exp, term: () => undefined });
  };
  eachInside(t, { exp, term: () => undefined });
};

/** Calls `see` for the first term of each body that a value of `t` runs, but not for those inside such a body. */
export const eachBodyOf = (t: Term, see: (body: Term, of: Exp) => void): void => eachValueOf(t, (e) => eachInside(e, { exp: () => undefined, term: (body) => see(body, e) }));

/** What `e` is besides the values it is made of: two values without a body are computed the same way where they have the same kind, this and the same values in them. */
export const partOf = (e: Exp): string => {
  if (e.e === "lit") return JSON.stringify(e.value);
  if (e.e === "op") return e.op;
  if (e.e === "call") return e.fn;
  if (e.e === "make") return JSON.stringify([e.type, e.tag, ...e.fields.keys()]);
  if (e.e === "field") return JSON.stringify(e.field);
  if (e.e === "listing") return e.of;
  return e.e === "entries" && e.base ? "onto" : "";
};

/** A term that returns `value`, for a pass over the sides of a law. */
export const asTerm = (value: Exp): Term => ({ t: "return", value, at: value.at });

/** The value `t` returns, of type `type`. */
export const asValue = (t: Term, type: K): Exp => (t.t === "return" ? t.value : { e: "do", type, body: t, at: t.at });
