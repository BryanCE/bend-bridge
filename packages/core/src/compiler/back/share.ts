/**
 * What follows where paths come together: written into each path, or once (pass 6 of docs/COMPILER.md).
 *
 * A block no longer than a jump to it is copied into its jumps. So is one that asks for the case of a value which each path to it knows already, since in the copy
 * that is settled, and the proofs then have one choice less. Those copies can multiply from choice to choice, so they stop where the function would be more than
 * {@link GROWTH} times its size, and every block past that stays one. The size grows with the source and never with the number of paths.
 *
 * @module
 */
import { type Binder, eachInside, type Exp, insideExp, insideTerm, type Label, type Name, type Term } from "../block.ts";
import { oncePer } from "../../remember.ts";
import { copyOf, type Facts, factsIn, type Fresh, freshIn, holdsBare, knownOf } from "./copies.ts";

type Of<T extends Term["t"]> = Extract<Term, { t: T }>;

/** How many times its own size a function may become by copies that settle a choice. */
const GROWTH = 8;
/** What a function may always grow by, so that a short one isn't held to its size. */
const FREE = 400;

/** How many values and terms `x` is made of. */
const sizeOf = oncePer((x: Exp | Term): number => {
  let size = 1;
  const add = (inside: Exp | Term): void => { size += sizeOf(inside); };
  eachInside(x, { exp: add, term: add });
  return size;
});

/** Whether `e` has no choice in it. A loop that builds up a value is a call. */
const isDecided = (e: Exp): boolean => {
  let decided = !(e.e === "do" && e.body.t !== "loop");
  eachInside(e, { exp: (inside) => { decided &&= isDecided(inside); }, term: () => undefined });
  return decided;
};

const isSmall = (body: Term): boolean => body.t === "jump" || body.t === "stop" || (body.t === "return" && isDecided(body.value));

/** A jump, and what is known where it is. */
type Jump = { readonly args: readonly Exp[]; readonly facts: Facts };

/** Each jump to `label` in `start`. */
const jumpsIn = (start: Term, label: Label): readonly Jump[] => {
  const found: Jump[] = [];
  const walk = (t: Term, facts: Facts): void => {
    if (t.t === "jump" && t.to === label) found.push({ args: t.args, facts });
    if (t.t === "match") {
      for (const arm of t.arms) walk(arm.body, factsIn(facts, t.on, arm, holdsBare(t, arm.as)));
      return;
    }
    const known = t.t === "let" ? knownOf(t.value, facts) : undefined;
    eachInside(t, { exp: () => undefined, term: (inside) => walk(inside, t.t === "let" && known ? new Map(facts).set(t.binder.name, known) : facts) });
  };
  walk(start, new Map());
  return found;
};

/** The names whose case `body` asks for: it matches them, or reads a field of them. */
const askedIn = (body: Term): ReadonlySet<Name> => {
  const asked = new Set<Name>();
  const exp = (e: Exp): void => {
    if (e.e === "field" && e.of.e === "name") asked.add(e.of.name);
    eachInside(e, { exp, term });
  };
  const term = (t: Term): void => {
    if (t.t === "match" && t.on.e === "name") asked.add(t.on.name);
    eachInside(t, { exp, term });
  };
  term(body);
  return asked;
};

/** Whether `body` asks for the case of a value that each of `jumps` knows. */
const isSettledBy = ({ params, body }: Of<"block">, jumps: readonly Jump[]): boolean => {
  const places = new Map(params.map((p, i) => [p.name, i]));
  return [...askedIn(body)].some((name) => {
    const place = places.get(name);
    return jumps.every(({ args, facts }) => {
      const arg = place === undefined ? undefined : args[place];
      return place === undefined ? facts.has(name) : arg !== undefined && knownOf(arg, facts) !== undefined;
    });
  });
};

/** `start` with what `to` gives for each jump to `label`, in the order {@link jumpsIn} has them. */
const withJumps = (start: Term, label: Label, to: readonly Term[]): Term => {
  let next = 0;
  const term = (t: Term): Term => (t.t === "jump" && t.to === label ? to[next++]! : insideTerm(t, { exp: (e) => e, term }));
  return term(start);
};

/** What copying so far has left to add to a function. */
type Budget = { left: number };

const sharedIn = (budget: Budget, fresh: Fresh): ((t: Term) => Term) => {
  const exp = (e: Exp): Exp => insideExp(e, { exp, term });

  const block = (t: Of<"block">): Term => {
    // What it goes on to is copied first, since that is the shortest.
    const now: Of<"block"> = { ...t, start: term(t.start), body: term(t.body) };
    const jumps = jumpsIn(now.start, t.label);
    const copied = (): readonly Term[] => jumps.map(({ args, facts }) => copyOf(now.body, new Map(t.params.map((p, i): [Binder, Exp] => [p, args[i]!])), facts, fresh));
    if (jumps.length < 2 || isSmall(now.body)) return withJumps(now.start, t.label, copied());
    if (!isSettledBy(now, jumps)) return now;
    // A choice inside a copy may be settled too, and what it went on to have one jump left.
    const copies = copied().map(term);
    const growth = copies.reduce((size, copy) => size + sizeOf(copy), 0) - sizeOf(now.body);
    if (growth > budget.left) return now;
    budget.left -= growth;
    return withJumps(now.start, t.label, copies);
  };

  const term = (t: Term): Term => (t.t === "block" ? block(t) : insideTerm(t, { exp, term }));
  return term;
};

/** `body`, code of a function or law that sees `params`, with each block of it copied or shared. `fresh` gives the names of the copies, where more code than `body` is in one function with it. */
export const share = (body: Term, params: readonly Binder[], fresh: Fresh = freshIn([body], params)): Term => sharedIn({ left: sizeOf(body) * (GROWTH - 1) + FREE }, fresh)(body);
