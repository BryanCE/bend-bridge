/**
 * Copies of block-form code: each with names of its own, and without the choices that are settled where the copy goes.
 *
 * @module
 */
import { type Arm, type Binder, boundByExp, boundByRounds, eachInside, type Exp, insideExp, insideTerm, type Label, type Name, type Rounds, sourceOf, type Term } from "../block.ts";

/** What is known of a value: its case, and where the code can name it, what that holds bare, the name of the value known to be of that case, or what it was made as. */
export type Known = { readonly tag: string; readonly inside?: Exp; readonly same?: Exp; readonly made?: Extract<Exp, { e: "make" }> };

/** What is known of each name at one point. */
export type Facts = ReadonlyMap<Name, Known>;

/** Gives a name nothing else in the function has, for another value of the same source variable, or another label. */
export type Fresh = (name: Name) => Name;

const boundByTerm = (t: Term): readonly Binder[] => {
  if (t.t === "let") return [t.binder];
  if (t.t === "match") return t.arms.flatMap((arm) => arm.as ?? []);
  return t.t === "block" ? t.params : t.t === "loop" ? [...t.params, ...boundByRounds(t.rounds)] : [];
};

/** The names that `x` itself binds, for what is inside it. */
export const namedBy = (x: Exp | Term): readonly Binder[] => ("e" in x ? boundByExp(x) : boundByTerm(x));

/** Names and labels that are in none of `roots` and not given before. */
export const freshIn = (roots: readonly (Exp | Term)[], params: readonly Binder[]): Fresh => {
  const last = new Map<string, number>();
  const see = (name: string): void => {
    const source = sourceOf(name);
    last.set(source, Math.max(last.get(source) ?? 1, Number(name.slice(source.length + 1)) || 1));
  };
  const all = (x: Exp | Term): void => {
    for (const { name } of namedBy(x)) see(name);
    if ("t" in x && (x.t === "block" || x.t === "loop")) see(x.label);
    eachInside(x, { exp: all, term: all });
  };
  for (const { name } of params) see(name);
  roots.forEach(all);
  return (name) => {
    const source = sourceOf(name);
    const n = (last.get(source) ?? 0) + 1;
    last.set(source, n);
    return n === 1 ? source : `${source}.${n}`;
  };
};

/** How many jumps in `t` go to `label`. */
export const jumpsTo = (t: Term, label: Label): number => {
  let count = t.t === "jump" && t.to === label ? 1 : 0;
  eachInside(t, { exp: () => undefined, term: (inside) => { count += jumpsTo(inside, label); } });
  return count;
};

/** Whether anything in `x` reads `name`. */
export const reads = (x: Exp | Term, name: Name): boolean => {
  let found = "e" in x && x.e === "name" && x.name === name;
  const inside = (y: Exp | Term): void => { found ||= reads(y, name); };
  if (!found) eachInside(x, { exp: inside, term: inside });
  return found;
};

/** Whether `e` costs nothing to compute, so that it can be written in many places: a name or a literal, an enum's or an absent value among them. */
export const isPlain = (e: Exp): boolean => e.e === "name" || e.e === "lit" || e.e === "none" || (e.e === "make" && e.fields.size === 0);

/** What `e` shows of the value it is. */
export const knownOf = (e: Exp, facts: Facts): Known | undefined => {
  if (e.e === "name") return facts.get(e.name);
  if (e.e === "lit") return typeof e.value === "boolean" ? { tag: String(e.value) } : undefined;
  if (e.e === "none") return { tag: "none" };
  if (e.e === "some") return { tag: "some", inside: e.value };
  if (e.e !== "make" || e.tag === undefined) return undefined;
  const inside = e.fields.get("value");
  return { tag: e.tag, made: e, ...(inside && e.fields.size === 1 && { inside }) };
};

/** What is known in `arm`, one for a value `on`. */
export const factsIn = (facts: Facts, on: Exp, arm: Arm, isBare: boolean): Facts => {
  const { tag, as } = arm;
  const named: Exp | undefined = as && { e: "name", name: as.name, at: on.at };
  const known = new Map(facts);
  if (on.e === "name") known.set(on.name, { tag, ...(named && (isBare ? { inside: named } : { same: named })) });
  if (as && !isBare) known.set(as.name, { tag });
  return known;
};

/** Whether the name an arm of `t` binds is what a case holds bare, and not the value matched. */
export const holdsBare = (t: Extract<Term, { t: "match" }>, as: Binder | undefined): boolean => as !== undefined && !(t.type.k === "ref" && as.type.k === "ref" && t.type.name === as.type.name);

/**
 * `body` as it is where `given` has a value for each of its parameters and `facts` hold. Each `match` whose case is known is its arm. A value that costs something and
 * is read is bound once, before the copy.
 */
export const copyOf = (body: Term, given: ReadonlyMap<Binder, Exp>, facts: Facts, fresh: Fresh): Term => {
  const stands = new Map<Name, Exp>();
  const known = new Map(facts);
  const labels = new Map<Label, Label>();

  const own = (binder: Binder): Binder => {
    const name = fresh(binder.name);
    stands.set(binder.name, { e: "name", name, at: "" });
    return { ...binder, name };
  };
  /** Makes `binder` the value `value`: `value` itself where it is plain, and else a name that `before` binds to it. */
  const holding = (binder: Binder, value: Exp): ((rest: Term) => Term) => {
    if (isPlain(value)) {
      stands.set(binder.name, value);
      return (rest) => rest;
    }
    const fact = knownOf(value, known);
    const to = own(binder);
    if (fact) known.set(to.name, fact);
    const held: Binder = fact && binder.type.k === "ref" ? { ...to, cases: [fact.tag] } : to;
    return (rest) => ({ t: "let", binder: held, value, body: rest, at: value.at });
  };

  const exp = (e: Exp): Exp => {
    if (e.e === "name") {
      const to = stands.get(e.name);
      return to ? { ...to, at: e.at } : e;
    }
    if (e.e === "field") {
      const of = exp(e.of);
      const fact = of.e === "name" ? known.get(of.name) : undefined;
      const value = fact?.made?.fields.get(e.field);
      return value && isPlain(value) ? { ...value, at: e.at } : { ...e, of: fact?.same ?? of };
    }
    if (e.e === "over") return { ...e, list: exp(e.list), item: own(e.item), ...(e.index && { index: own(e.index) }), body: term(e.body) };
    if (e.e === "sort") return { ...e, list: exp(e.list), first: own(e.first), second: own(e.second), body: term(e.body) };
    if (e.e === "series") return { ...e, count: exp(e.count), ...(e.index && { index: own(e.index) }), body: term(e.body) };
    return insideExp(e, { exp, term });
  };

  const rounds = (r: Rounds): Rounds =>
    r.by === "items" ? { by: "items", list: exp(r.list), item: own(r.item), ...(r.index && { index: own(r.index) }) } : { by: "numbers", from: exp(r.from), to: exp(r.to), index: own(r.index) };

  const labelled = (label: Label): Label => {
    const name = fresh(label);
    labels.set(label, name);
    return name;
  };

  const match = (t: Extract<Term, { t: "match" }>): Term => {
    const on = exp(t.on);
    const fact = knownOf(on, known);
    const arm = fact && t.arms.find((x) => x.tag === fact.tag);
    if (fact && !arm) return { t: "stop", why: { kind: "excluded", claim: `a value can't be ${JSON.stringify(fact.tag)} here` }, at: t.at };
    if (arm) {
      const value = arm.as && holdsBare(t, arm.as) ? fact.inside : (fact.same ?? on);
      if (!arm.as) return term(arm.body);
      if (value) return holding(arm.as, value)(term(arm.body));
    }
    const arms = t.arms.map((x): Arm => {
      const as = x.as && own(x.as);
      // The names of a copy are its own, so what an arm shows can stay in the table after it: only what it shows of `on` has to go.
      const before = on.e === "name" ? known.get(on.name) : undefined;
      for (const [name, is] of factsIn(new Map(), on, { ...x, ...(as && { as }) }, holdsBare(t, as))) known.set(name, is);
      const made: Arm = { tag: x.tag, ...(as && { as }), body: term(x.body) };
      if (on.e === "name") {
        if (before) known.set(on.name, before);
        else known.delete(on.name);
      }
      return made;
    });
    return { ...t, on, arms };
  };

  const term = (t: Term): Term => {
    switch (t.t) {
      case "let": {
        const value = exp(t.value);
        return { ...t, value, binder: own(t.binder), body: term(t.body) };
      }
      case "match": return match(t);
      case "block": {
        const label = labelled(t.label);
        const start = term(t.start);
        return { ...t, label, start, params: t.params.map(own), body: term(t.body) };
      }
      case "loop": {
        const init = t.init.map(exp);
        const of = rounds(t.rounds);
        const label = labelled(t.label);
        return { ...t, label, init, rounds: of, params: t.params.map(own), body: term(t.body), done: term(t.done) };
      }
      case "jump": return { ...t, to: labels.get(t.to) ?? t.to, args: t.args.map(exp) };
      case "return":
      case "stop": return insideTerm(t, { exp, term });
    }
  };

  const before = [...given].map(([param, value]) => holding(param, value));
  const copy = term(body);
  return before.reduceRight((rest, add) => add(rest), copy);
};
