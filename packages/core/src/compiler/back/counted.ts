/**
 * A function that calls itself with one less than a number it is given, under a test that the number is not 0. It is read as what it does at 0, where it calls itself nowhere, and what it
 * does at one more than another number, which each call is given.
 *
 * @module
 */
import { BOOL, NAT, type K } from "../../ir.ts";
import { type OpName, OPS } from "../../ops.ts";
import { type BlockFn, eachInside, type Exp, insideExp, insideTerm, type Name, type Term } from "../block.ts";
import { jumpsTo } from "./copies.ts";

type Call = Extract<Exp, { e: "call" }>;

/** The calls of function `id` in `x`, at any depth. */
export const callsIn = (x: Exp | Term, id: string): readonly Call[] => {
  const found: Call[] = [];
  const see = (y: Exp | Term): void => {
    if ("e" in y && y.e === "call" && y.fn === id) found.push(y);
    eachInside(y, { exp: see, term: see });
  };
  see(x);
  return found;
};

/** The ids of the functions that `x` calls, each once. */
export const callsAny = (x: Term): ReadonlySet<string> => {
  const ids = new Set<string>();
  const see = (y: Exp | Term): void => {
    if ("e" in y && y.e === "call") ids.add(y.fn);
    eachInside(y, { exp: see, term: see });
  };
  see(x);
  return ids;
};

/**
 * A function by the number it counts down, parameter number `place`: what it does `atZero`, and what it does `above` that, where the name `less` is the number less 1. `keepsBefore`
 * says whether each call passes the parameters before that one as they are. Or `why` it can't be read so, as the end of a fix; undefined where it has no such number, or calls itself
 * on parts of another parameter.
 */
export type Counted =
  | { readonly ok: true; readonly place: number; readonly less: Name; readonly atZero: Term; readonly above: Term; readonly keepsBefore: boolean }
  | { readonly ok: false; readonly why: string | undefined };

const RELATIONS: ReadonlySet<OpName> = new Set<OpName>(["nat.eq", "nat.ne", "nat.lt", "nat.le", "nat.gt", "nat.ge"]);

const isNamed = (e: Exp | undefined, name: Name): boolean => e?.e === "name" && e.name === name;
const truthOf = (e: Exp): boolean | undefined => (e.e === "lit" && typeof e.value === "boolean" ? e.value : undefined);
const isNat = (k: K): boolean => k.k === "num" && k.bend === "Nat";

/** `body` where its number `n` is 0, or where it is `above` that, with each test that settles taken. */
const atNumber = (body: Term, n: Name, less: Name, above: boolean): Term => {
  /** The locals whose value is settled, or is `less`: each read of one is that value. */
  const known = new Map<Name, Exp>();
  const bool = (value: boolean, { at }: Exp): Exp => ({ e: "lit", type: BOOL, value, at });

  /** What comparing `n` with a literal gives, where it is the same for every number `n` can be here. */
  const settled = ({ op, args: [a, b] }: Extract<Exp, { e: "op" }>): boolean | undefined => {
    const other = isNamed(a, n) ? b : a;
    if (!RELATIONS.has(op) || !a || !b || !(isNamed(a, n) || isNamed(b, n)) || other?.e !== "lit") return undefined;
    const { value } = other;
    // A comparison changes at the literal or nowhere.
    const [first, ...others] = (above ? [1, Math.max(1, Number(value)), Infinity] : [0]).map((x) => OPS[op].js(other === b ? x : value, other === b ? value : x) === true);
    return others.every((x) => x === first) ? first : undefined;
  };

  /** `made` where one side of an `&&` or `||`, or what a `!` turns round, is settled. */
  const connected = (made: Extract<Exp, { e: "op" }>): Exp => {
    const [a, b] = made.args;
    if (made.op === "bool.not" && a) {
      const truth = truthOf(a);
      return truth === undefined ? made : bool(!truth, made);
    }
    if (!a || !b || (made.op !== "bool.and" && made.op !== "bool.or")) return made;
    const settles = made.op === "bool.or";
    const [left, right] = [truthOf(a), truthOf(b)];
    if (left !== undefined) return left === settles ? a : b;
    if (right !== undefined) return right === settles ? b : a;
    return made;
  };

  const exp = (e: Exp): Exp => {
    if (e.e === "name") {
      if (e.name === n && !above) return { e: "lit", type: NAT, value: 0, at: e.at };
      const to = known.get(e.name);
      return to ? { ...to, at: e.at } : e;
    }
    if (e.e === "op") {
      const truth = settled(e);
      if (truth !== undefined) return bool(truth, e);
      const [a, b] = e.args;
      if (above && e.op === "nat.sub" && isNamed(a, n) && b?.e === "lit" && b.value === 1) return { e: "name", name: less, at: e.at };
    }
    const made = insideExp(e, { exp, term });
    if (made.e === "op") return connected(made);
    return made.e === "do" && made.body.t === "return" ? made.body.value : made;
  };

  const term = (t: Term): Term => {
    if (t.t === "let") {
      const value = exp(t.value);
      if (truthOf(value) === undefined && !isNamed(value, less)) return { ...t, value, body: term(t.body) };
      known.set(t.binder.name, value);
      return term(t.body);
    }
    if (t.t === "match") {
      const on = exp(t.on);
      const truth = truthOf(on);
      const arm = truth === undefined ? undefined : t.arms.find((x) => x.tag === String(truth));
      if (truth !== undefined) return arm ? term(arm.body) : { t: "stop", why: { kind: "excluded", claim: `the test here is always ${truth}` }, at: t.at };
      return { ...t, on, arms: t.arms.map((x) => ({ ...x, body: term(x.body) })) };
    }
    if (t.t === "block") {
      const start = term(t.start);
      return jumpsTo(start, t.label) > 0 ? { ...t, start, body: term(t.body) } : start;
    }
    return insideTerm(t, { exp, term });
  };
  return term(body);
};

/** Reads `fn` as {@link Counted} by the first number that every call of itself is given less 1. `less` is a name that nothing in it has. */
export const countedCalls = ({ id, params, body }: BlockFn, less: Name): Counted => {
  const tries = params.flatMap(({ name, type }, place) => {
    if (!isNat(type)) return [];
    const [zero, above] = [atNumber(body, name, less, false), atNumber(body, name, less, true)];
    const calls = callsIn(above, id);
    const counts = calls.length > 0 && calls.every((c) => c.args.length === params.length && isNamed(c.args[place], less));
    return [{ name, place, zero, above, calls, counts }];
  });
  const counted = tries.find((t) => t.counts && callsIn(t.zero, id).length === 0);
  if (counted) {
    const { place, zero, above, calls } = counted;
    const keepsBefore = calls.every((c) => params.slice(0, place).every((p, i) => isNamed(c.args[i], p.name)));
    return { ok: true, place, less, atZero: zero, above, keepsBefore };
  }
  const [first] = tries;
  const names = new Set(params.map((p) => p.name));
  const isPart = (e: Exp | undefined): boolean => e?.e === "field" || (e?.e === "name" && !names.has(e.name));
  const onParts = first !== undefined && first.calls.length > 0 && params.some(({ type }, i) => (type.k === "ref" || type.k === "array" || type.k === "maybe") && first.calls.every((c) => isPart(c.args[i])));
  if (!first || onParts) return { ok: false, why: undefined };
  const near = tries.find((t) => t.counts);
  return { ok: false, why: near ? `here ${near.name} can be 0 where it calls itself` : "here no parameter is passed less 1 at every call" };
};
