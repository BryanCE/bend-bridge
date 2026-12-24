/**
 * Reads of a part of a value that has no name: Bend opens only what a def takes, so that value gets a name first.
 *
 * @module
 */
import { eachInside, type Exp, insideExp, insideTerm, type Term } from "../block.ts";
import { bound, type Cx, nameFor, typeOf } from "./context.ts";

/** The values that `t` computes before it chooses or binds anything: for a choice what it is by, where no variable has that yet. */
const headsOf = (cx: Cx, t: Term): readonly Exp[] => {
  if (t.t === "block") return headsOf(cx, t.start);
  if (t.t === "match" && cx.heads.has(t)) return [];
  const heads: Exp[] = [];
  eachInside(t, { exp: (e) => { heads.push(e); }, term: () => undefined });
  return heads;
};

/** The values inside `e` that are computed where `e` is. The bodies it runs are computed in functions of their own. */
const computedWith = (cx: Cx, e: Exp): readonly Exp[] => {
  if (e.e === "do") return headsOf(cx, e.body);
  const parts: Exp[] = [];
  eachInside(e, { exp: (part) => { parts.push(part); }, term: () => undefined });
  return parts;
};

type FieldRead = Extract<Exp, { e: "field" }>;

/** The first read of a part of something other than a name that `e` needs; what it reads from needs none. */
const unnamedIn = (cx: Cx, e: Exp): FieldRead | undefined => {
  for (const part of computedWith(cx, e)) {
    const found = unnamedIn(cx, part);
    if (found) return found;
  }
  return e.e === "field" && e.of.e !== "name" ? e : undefined;
};

/** Whether what `e` computes where it stands reads a part of something other than a name. */
export const needsName = (cx: Cx, e: Exp): boolean => unnamedIn(cx, e) !== undefined;

/** `t` with `to` in place of `from` where `t` computes it itself. */
const replacedIn = (cx: Cx, t: Term, from: Exp, to: Exp): Term => {
  const exp = (e: Exp): Exp => (e === from ? to : insideExp(e, { exp, term: e.e === "do" ? head : (body) => body }));
  const head = (x: Term): Term => {
    if (x.t === "block") return { ...x, start: head(x.start) };
    return x.t === "match" && cx.heads.has(x) ? x : insideTerm(x, { exp, term: (body) => body });
  };
  return head(t);
};

const hintFor = ({ of, field }: FieldRead): string => {
  if (of.e !== "field") return `of_${field}`;
  return /^\d/.test(of.field) ? `item${of.field}` : of.field;
};

/** `t` as a `let` of the first value it needs a name for, and `t` with that; undefined where it needs none. */
export const withName = (cx: Cx, t: Term): Extract<Term, { t: "let" }> | undefined => {
  for (const head of headsOf(cx, t)) {
    const found = unnamedIn(cx, head);
    const type = found && typeOf(cx, found.of);
    if (!found || !type) continue;
    const binder = nameFor(cx, hintFor(found), type, found.of);
    bound(cx, binder);
    return { t: "let", binder, value: found.of, body: replacedIn(cx, t, found, { ...found, of: { e: "name", name: binder.name, at: found.at } }), at: found.at };
  }
  return undefined;
};
