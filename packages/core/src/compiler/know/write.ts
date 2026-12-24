/**
 * The program with what the data flow found written in it: the cases of each name, no arm that no path takes, and a name of the right case wherever a field is read.
 *
 * @module
 */
import type { K, Problem } from "../../ir.ts";
import { type Binder, type Exp, insideExp, insideTerm, type Name, sourceOf, type Term } from "../block.ts";
import { bindIn, scopeOf, typeOfExp } from "../type-of.ts";
import type { Code } from "./code.ts";
import type { Facts, Key } from "./facts.ts";
import { type Can, type Flow, tagsIn } from "./flow.ts";

/** The `why` of a `stop` for a path that ends without a `return`. */
export const NO_RETURN = "a path through this function reaches its end without returning";

/** The `why` of a `stop` in place of code that was shown to run on no path. */
const UNREACHED = "no path comes here";

const unreached = (at: Term["at"]): Term => ({ t: "stop", why: UNREACHED, at });

const isUnreached = (t: Term): boolean => t.t === "stop" && t.why === UNREACHED;

/** The name an arm for case `tag` gives the value it matched. */
type Shown = { readonly name: Name; readonly tag: string };

/** The names that show a value's case, by its key. */
type ShownBy = ReadonlyMap<Key, Shown>;

/** A `match` to put before a term, for a field that the term reads: `on` is of the one case `tag` there. */
type Need = { readonly on: Exp; readonly type: K; readonly tag: string; readonly as: Binder };

/** Where a value is computed. */
type Place = { readonly facts: Facts; shown: ShownBy; readonly needs: Need[] };

type FieldRead = Extract<Exp, { e: "field" }>;

/** Writes terms of `code` as `flow` found them, and says to `report` what no fact shows. */
export const writerOf = (code: Code, flow: Flow, report: (problem: Problem) => void): ((t: Term) => Term) => {
  const { names, types, casesOf, keyOf } = code;
  const taken = new Set(names.keys());

  /** A name that nothing else has, for a later value of what the source calls `source`. */
  const fresh = (source: string): Name => {
    let name = source;
    for (let i = 2; taken.has(name); i++) name = `${source}.${i}`;
    taken.add(name);
    return name;
  };

  /** `binder` with the cases of `can`, or with none where those are all its type has. */
  const withCases = ({ name, type }: Binder, can: Can | undefined): Binder => {
    const cases = casesOf(type);
    const tags = can === undefined ? [] : tagsIn(can, cases);
    return tags.length > 0 && tags.length < cases.length ? { name, type, cases: tags } : { name, type };
  };
  const bound = (binder: Binder): Binder => withCases(binder, flow.held(binder.name));
  /** Every name as it is written, so with the cases that say which fields it has. */
  const scope = scopeOf(types, [...names.values()].map(({ binder }) => bound(binder)));

  /** A name for `on`, a value of the union `type`, in an arm for its case `tag`. */
  const inArm = (on: Exp, type: K, tag: string): Binder => {
    const as: Binder = { name: fresh(on.e === "name" ? sourceOf(on.name) : on.e === "field" ? on.field : "value"), type, cases: [tag] };
    bindIn(scope, [as]);
    return as;
  };

  const readFrom = ({ field, at }: FieldRead, name: Name): Exp => ({ e: "field", of: { e: "name", name, at }, field, at });

  /** `e`, whose own values are written as `of`. Where the path knows more than the name read from says, a `match` before the term says it, as one arm has the field and the others are dead. */
  const fieldRead = (e: FieldRead, of: Exp, place: Place): Exp => {
    const written: Exp = of === e.of ? e : { ...e, of };
    const type = typeOfExp(of, scope);
    // An optional or an `either` has no fields: what is inside it is opened by a `match`.
    const cases = casesOf(type).filter((c) => !c.holds);
    const can = type && cases.length > 0 ? flow.known(e.of, type, place.facts) : undefined;
    // A record has one case, and its fields are always there.
    if (!type || !can) return written;
    const tags = tagsIn(can, cases);
    const has = (tag: string): boolean => cases.some((c) => c.tag === tag && c.fields.some((f) => f.ts === e.field));
    if (!tags.every(has)) {
      const name = e.of.e === "name" ? sourceOf(e.of.name) : undefined;
      report(name === undefined
        ? { where: e.at, problem: `\`${e.field}\` is read from a value whose case isn't known`, fix: "give the value a name, branch on its tag, and read the field inside the branch" }
        : { where: e.at, problem: `\`${name}.${e.field}\` is read where ${name}'s case isn't known`, fix: `branch on ${name}'s tag first, and read the field inside the branch` });
      return written;
    }
    // The name says it itself, by its cases, as a value just made does by its tag.
    const held = e.of.e === "name" ? flow.held(e.of.name) : undefined;
    if (e.of.e === "make" || (held && tagsIn(held, cases).every(has))) return written;
    const key = keyOf(e.of);
    const [tag, another] = tags;
    if (tag === undefined) return written;
    const shown = place.shown.get(key);
    if (another === undefined) {
      if (shown?.tag === tag) return readFrom(e, shown.name);
      const as = inArm(e.of, type, tag);
      place.needs.push({ on: of, type, tag, as });
      place.shown = new Map(place.shown).set(key, { name: as.name, tag });
      return readFrom(e, as.name);
    }
    // Each of several cases has the field, and an arm is for one, so the value of the field is chosen by case.
    const field = cases.find((c) => c.tag === tag)?.fields.find((f) => f.ts === e.field);
    const arms = tags.map((x) => {
      const as = inArm(e.of, type, x);
      return { tag: x, as, body: { t: "return", value: readFrom(e, as.name), at: e.at } as const };
    });
    const body: Term = { t: "match", on: of, type, arms, dead: othersThan(tags, type), at: e.at };
    return field ? { e: "do", type: field.type, body, at: e.at } : written;
  };

  /** The tags of `type` that aren't in `tags`, in declared order. */
  const othersThan = (tags: readonly string[], type: K): readonly string[] => casesOf(type).map((c) => c.tag).filter((tag) => !tags.includes(tag));

  const valueIn = (place: Place) => {
    const value = (e: Exp): Exp => {
      if (e.e === "field") return fieldRead(e, value(e.of), place);
      return insideExp(e, { exp: value, term: (body) => term(body, place.shown) });
    };
    return value;
  };

  /** `t` without the arms that no path takes. */
  const matched = (t: Extract<Term, { t: "match" }>, on: Exp, place: Place): Term => {
    const can = flow.known(t.on, t.type, place.facts);
    // Each case the value can be has to have its arm: an earlier pass can't leave one out on its own word.
    for (const tag of can ? tagsIn(can, casesOf(t.type)) : []) {
      if (!t.arms.some((arm) => arm.tag === tag)) report({ where: t.at, problem: `a value that can be ${JSON.stringify(tag)} here has no code for that case`, fix: `handle ${JSON.stringify(tag)} too` });
    }
    const arms = t.arms.flatMap((arm) => {
      if (!flow.factsAt(arm.body)) return [];
      const { as, tag } = arm;
      const body = term(arm.body, as ? new Map(place.shown).set(keyOf(t.on), { name: as.name, tag }) : place.shown);
      // Every path through the arm would have to go on to code that none gets to, so none enters it.
      if (isUnreached(body)) return [];
      if (!as) return [{ tag, body }];
      return [{ tag, as: casesOf(t.type).some((c) => c.tag === tag && c.holds) ? bound(as) : { ...as, cases: [tag] }, body }];
    });
    if (arms.length === 0) return unreached(t.at);
    const dropped = t.arms.map((arm) => arm.tag).filter((tag) => !arms.some((arm) => arm.tag === tag));
    const gone = new Set([...t.dead, ...dropped]);
    return { ...t, on, arms, dead: casesOf(t.type).map((c) => c.tag).filter((tag) => gone.has(tag)) };
  };

  /** `t` itself, with what its values need known in `place`. */
  const written = (t: Term, place: Place): Term => {
    const exp = valueIn(place);
    const inside = (x: Term): Term => term(x, place.shown);
    switch (t.t) {
      case "return":
      case "jump": return insideTerm(t, { exp, term: inside });
      case "let": {
        const value = exp(t.value);
        const body = inside(t.body);
        return isUnreached(body) ? body : { ...t, binder: bound(t.binder), value, body };
      }
      case "match": return matched(t, exp(t.on), place);
      case "block": {
        const start = inside(t.start);
        // With no path to its body no jump to it is left, as every jump on a path leads there.
        return isUnreached(start) || !flow.factsAt(t.body) ? start : { ...t, params: t.params.map(bound), start, body: inside(t.body) };
      }
      case "loop": {
        const made = insideTerm(t, { exp, term: inside });
        return made.t === "loop" ? { ...made, params: made.params.map(bound) } : made;
      }
      case "stop":
        report(t.why === NO_RETURN
          ? { where: t.at, problem: t.why, fix: "return a value on every path" }
          : { where: t.at, problem: `nothing shows that ${t.why}`, fix: "test for it on every path that gets here" });
        return t;
    }
  };

  const term = (t: Term, shown: ShownBy): Term => {
    const facts = flow.factsAt(t);
    if (!facts) return unreached(t.at);
    const place: Place = { facts, shown, needs: [] };
    const made = written(t, place);
    if (isUnreached(made)) return made;
    // The first one needed is outermost, as a later one may read the name it binds. Putting it before the term is safe: the facts hold where the term starts, and computing a value changes nothing.
    return place.needs.reduceRight<Term>((body, { on, type, tag, as }) => ({ t: "match", on, type, arms: [{ tag, as, body }], dead: othersThan([tag], type), at: on.at }), made);
  };

  return (t) => term(t, new Map());
};
