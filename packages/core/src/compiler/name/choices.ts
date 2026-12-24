/**
 * A choice by the case of a value, as a `match`. Each choice of the source is made here: an `if`, a `branch`, and every value that has a side for a case.
 *
 * @module
 */
import { type Case, casesOfType } from "../../cases.ts";
import type { Where } from "../../host-ir.ts";
import type { K } from "../../ir.ts";
import type { Binder, Exp, Label, Term } from "../block.ts";
import type { Changes, Cx } from "./table.ts";

/** Named code: a whole term, or one that lacks the code that runs next. It is written out when the function is all named, since only then is it known which parameters are read. */
export type Piece = { readonly goesOn: true; readonly before: (rest: Term) => Term } | { readonly goesOn: false; readonly term: () => Term };

/** The code for the cases `tags`. `isSmall` is code so short that each case has it for itself. */
export type Side = { readonly tags: readonly string[]; readonly isSmall: boolean; readonly run: () => Piece };

/** `on`, which is matched as a `type`. `source` names the value in each arm. `enter` puts what holds on the side for `tags` in the table, where `as` is the value as the one arm for them binds it. */
export type Choice = { readonly on: Exp; readonly type: K; readonly source: string; readonly sides: readonly Side[]; readonly enter: (tags: readonly string[], as: Binder | undefined) => void; readonly at: Where };

/** A path that goes on after a choice: the cases that take it, and what it changed. */
export type End = { readonly tags: readonly string[]; readonly changes: Changes };

/** A choice, named. `term` is its code, given what runs next on each of `ends`. */
type Chosen = { readonly ends: readonly End[]; readonly term: (rests: readonly Term[]) => Term };

export const jump = (to: Label, args: readonly Exp[], at: Where): Term => ({ t: "jump", to, args, at });

/** The value in the arm for case `c` of a `type`. A bool and an absent value have nothing to say there but the case. */
const binderIn = (cx: Cx, source: string, type: K, c: Case): Binder | undefined => {
  if (c.holds) return { name: cx.fresh(source), type: c.holds };
  return type.k === "ref" && c.tag !== undefined ? { name: cx.fresh(source), type, cases: [c.tag] } : undefined;
};

/** Names each side of a choice once, with the table as the choice finds it. A case that is on no side is one the tests before it ruled out, and a side for no case is code that no path gets to. */
export const choose = (cx: Cx, { on, type, source, sides, enter, at }: Choice): Chosen => {
  const arms = casesOfType(type, cx.types.decls).flatMap((c) => (c.tag === undefined ? [] : [{ tag: c.tag, as: binderIn(cx, source, type, c) }]));
  const binders = new Map(arms.map(({ tag, as }) => [tag, as]));
  const bodies = new Map<string, (rests: readonly Term[]) => Term>();
  const shared: ((start: Term, rests: readonly Term[]) => Term)[] = [];
  const ends: End[] = [];

  const named = (side: Side, tags: readonly string[], as: Binder | undefined): ((rests: readonly Term[]) => Term) => {
    const back = cx.table.open();
    enter(tags, as);
    const piece = side.run();
    const changes = back();
    if (!piece.goesOn) return piece.term;
    const place = ends.push({ tags, changes }) - 1;
    return (rests) => piece.before(rests[place]!);
  };

  for (const side of sides) {
    if (side.tags.length < 2 || side.isSmall) {
      for (const tag of side.tags) bodies.set(tag, named(side, [tag], binders.get(tag)));
      continue;
    }
    const label = cx.label("shared");
    const body = named(side, side.tags, undefined);
    shared.push((start, rests) => ({ t: "block", label, params: [], body: body(rests), start, at }));
    for (const tag of side.tags) bodies.set(tag, () => jump(label, [], at));
  }

  const isGone = (tag: string): Term => ({ t: "stop", why: { kind: "excluded", claim: `\`${source}\` can't be ${JSON.stringify(tag)} here` }, at });
  return {
    ends,
    term: (rests) => shared.reduce<Term>((start, block) => block(start, rests), {
      t: "match", on, type, dead: [], at,
      arms: arms.map(({ tag, as }) => ({ tag, ...(as && { as }), body: bodies.get(tag)?.(rests) ?? isGone(tag) })),
    }),
  };
};
