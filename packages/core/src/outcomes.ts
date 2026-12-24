/**
 * Functions that can throw, as functions that always return. Bend has no exceptions, so a function that can throw gives an
 * outcome instead: that it threw, or the value it returned. The statement a frontend reads for `throw` is a `return` of the
 * outcome {@link threw} makes. {@link withOutcomes} then makes every function that reaches one, itself or through a function
 * it calls, return the outcome on each path, and go no further where a call it makes threw. What a function throws, its message
 * and class, is no part of the outcome.
 *
 * It runs once, before anything else is made of the functions, so everything after it sees plain unions, returns and branches.
 *
 * @module
 */
import { beforeItems, callsIn, callsOf, hasBody, mapOwnValues, mapParts, ownValues, partsOf, returnsIn, withSides, type HostFn, type HostLaw, type Stmt, type Value, type Where } from "./host-ir.ts";
import type { Decl, K, Problem } from "./ir.ts";

/** An outcome as a host writes it: a union with `tagKey` as its tag, whose case `returned` holds the value in `value`. */
export const OUTCOME = { tagKey: "outcome", threw: "threw", returned: "returned", value: "value" } as const;

/** The outcome types: that of a function that returns a `k`, and whether a type is one. */
export type Outcomes = { readonly of: (k: K) => K; readonly has: (k: K) => boolean };

/** Whether `decl` is declared as an outcome is. */
export const isOutcome = (decl: Decl | undefined): boolean =>
  decl?.kind === "union" && decl.tagKey === OUTCOME.tagKey && decl.cases.length === 2 && decl.cases.every((c) => c.tag === OUTCOME.threw || c.tag === OUTCOME.returned);

/** That a function of outcome type `type` threw. */
export const threw = (type: K, at: Where): Value => ({ v: "make", type, tag: OUTCOME.threw, fields: new Map(), at });

/** What a value given by a function does, as a person says it: `shown` writes a value. */
export const givenAs = (v: Value, tense: "now" | "before", shown: (v: Value) => string): string => {
  const inside = v.v === "make" && v.tag === OUTCOME.returned ? v.fields.get(OUTCOME.value) : undefined;
  if (v.v === "make" && v.tag === OUTCOME.threw && v.fields.size === 0) return tense === "now" ? "throws" : "threw";
  return `${tense === "now" ? "returns" : "returned"} ${shown(inside ?? v)}`;
};

const returned = (type: K, value: Value): Value => ({ v: "make", type, tag: OUTCOME.returned, fields: new Map([[OUTCOME.value, value]]), at: value.at });

/** A value held by name, as a `type`, before what it is in goes on: a call that may throw (`throws`), or what a `bind` around such a call holds. */
type Held = { readonly name: string; readonly type: K; readonly value: Value; readonly throws: boolean };

/**
 * How a function or a law side of outcome type `type` ends with `gives`, once `held` are held: what the last call held gives, as it is, where `gives` is no more than the
 * value that call returned; else that it returned `gives`. `before` is what is held first.
 */
const ending = (held: readonly Held[], gives: Value, type: K): { readonly before: readonly Held[]; readonly end: Value } => {
  const last = held.at(-1);
  const isPassedOn = last?.throws === true && gives.v === "field" && gives.of.v === "var" && gives.of.name === last.name && JSON.stringify(last.type) === JSON.stringify(type);
  return isPassedOn ? { before: held.slice(0, -1), end: last.value } : { before: held, end: returned(type, gives) };
};

/** How many of the values directly inside `v`, from the first, are computed whatever they give. The rest may not be, or are computed again for each item. */
const surely = (v: Value): number => {
  if (hasBody(v)) return beforeItems(v).length;
  const chooses = v.v === "pick" || v.v === "when" || v.v === "bind" || v.v === "cases" || (v.v === "op" && (v.op === "bool.and" || v.op === "bool.or"));
  return chooses ? 1 : partsOf(v).length;
};

/** What {@link withOutcomes} gives. `throwing` is the id of each function that can throw, whose result is its outcome now. */
export type Elaborated<Law extends HostLaw> = { readonly throwing: ReadonlySet<string>; readonly fns: readonly HostFn[]; readonly laws: readonly Law[]; readonly problems: readonly Problem[] };

/** `fns` and `laws` with each function that can throw returning its outcome, and what each says that has no place in one. */
export function withOutcomes<Law extends HostLaw>(fns: readonly HostFn[], laws: readonly Law[], outcomes: Outcomes): Elaborated<Law> {
  const isThrew = (v: Value): boolean => v.v === "make" && v.tag === OUTCOME.threw && outcomes.has(v.type);
  const byId = new Map(fns.map((fn) => [fn.id, fn]));
  const throwing = new Set(fns.filter((fn) => returnsIn(fn.body).some((s) => isThrew(s.value))).map((fn) => fn.id));
  const callersOf = new Map<string, string[]>();
  for (const fn of fns) for (const id of new Set(callsOf(fn.body))) callersOf.set(id, [...(callersOf.get(id) ?? []), fn.id]);
  // A set grows while it is walked, so the callers of each function found are found in turn.
  for (const id of throwing) for (const caller of callersOf.get(id) ?? []) throwing.add(caller);
  const problems: Problem[] = [];
  const mayThrow = (v: Value): string | undefined => callsIn(v).find((id) => throwing.has(id));
  const nameOf = (id: string): string => byId.get(id)?.name ?? id;

  /** Hold each call in `v` that may throw, in the order they run, by a name `fresh` gives: `v` with the value each returned in its place. */
  const hold = (v: Value, fresh: () => string, held: Held[]): Value => {
    // The body of a `bind` is computed wherever the whole is, and what it calls can read the name.
    if (v.v === "bind" && mayThrow(v.body) !== undefined) {
      held.push({ name: v.name, type: v.k, value: hold(v.value, fresh, held), throws: false });
      return hold(v.body, fresh, held);
    }
    const sure = surely(v);
    const inside = mapParts(v, (part, place) => {
      if (place < sure) return hold(part, fresh, held);
      const id = mayThrow(part);
      if (id !== undefined) problems.push({ where: part.at, problem: `${nameOf(id)} can throw, and it is called here only on some paths, or once for each item`, fix: `call it in a statement of its own, e.g. \`const x = ${nameOf(id)}(...)\` inside an \`if\` or a \`for...of\`` });
      return part;
    });
    const callee = inside.v === "call" && throwing.has(inside.fn) ? byId.get(inside.fn) : undefined;
    if (!callee) return inside;
    const name = fresh();
    held.push({ name, type: outcomes.of(callee.ret), value: inside, throws: true });
    return { v: "field", of: { v: "var", name, at: v.at }, field: OUTCOME.value, at: v.at };
  };

  /** Names that nothing in `within` has. */
  const freshIn = (within: unknown): (() => string) => {
    const text = JSON.stringify(within, (_, x: unknown) => (x instanceof Map ? [...x] : x));
    let n = 0;
    return () => {
      for (;;) {
        n++;
        const name = n === 1 ? OUTCOME.tagKey : `${OUTCOME.tagKey}${n}`;
        if (!text.includes(`"${name}"`)) return name;
      }
    };
  };

  const inFn = (fn: HostFn): HostFn => {
    const ret = outcomes.of(fn.ret);
    const fresh = freshIn(fn);
    /** The statements that hold `held`, and end the function where one of them threw. */
    const holding = (held: readonly Held[]): readonly Stmt[] =>
      held.flatMap(({ name, type, value, throws }): readonly Stmt[] => {
        const { at } = value;
        const named: Stmt = { s: "let", name, k: type, value, at };
        return throws ? [named, { s: "branch", on: name, arms: [{ tags: [OUTCOME.threw], body: [{ s: "return", value: threw(ret, at), at }] }], otherwise: [], at }] : [named];
      });
    const list = (stmts: readonly Stmt[]): readonly Stmt[] => stmts.flatMap(statement);
    const statement = (s: Stmt): readonly Stmt[] => {
      if (s.s === "return") {
        const { value } = s;
        if (isThrew(value)) return [{ ...s, value: threw(ret, value.at) }];
        // What the body of a `bind` chooses between can throw on its own too.
        if (value.v === "bind" && mayThrow(value.body) !== undefined) return list([{ s: "let", name: value.name, k: value.k, value: value.value, at: value.at }, { ...s, value: value.body }]);
        // Each side of a chosen value can throw on its own.
        if (value.v === "pick" && [value.yes, value.no].some((side) => mayThrow(side) !== undefined))
          return statement({ s: "if", cond: value.cond, yes: [{ ...s, value: value.yes }], no: [{ ...s, value: value.no }], at: s.at });
        const held: Held[] = [];
        const gives = hold(value, fresh, held);
        const { before, end } = ending(held, gives, ret);
        return [...holding(before), { ...s, value: end }];
      }
      const held: Held[] = [];
      const own = ownValues(s).length === 0 ? s : mapOwnValues(s, (v) => hold(v, fresh, held));
      return [...holding(held), withSides(own, list)];
    };
    return { ...fn, ret, body: list(fn.body) };
  };

  const inLaw = (law: Law): Law => {
    const inCondition = law.given.flatMap((when) => mayThrow(when) ?? []).at(0);
    if (inCondition !== undefined) problems.push({ where: law.at, problem: `the condition of law ${law.name} calls ${nameOf(inCondition)}, which can throw`, fix: "state the condition without it" });
    const sides = [law.lhs, law.rhs];
    if (!sides.some((side) => isThrew(side) || mayThrow(side) !== undefined)) return law;
    if (isThrew(law.rhs) && mayThrow(law.lhs) === undefined) problems.push({ where: law.at, problem: `law ${law.name} says that something throws, and nothing it calls can`, fix: "say what it returns: `eq(f(x), ...)`" });
    const k = outcomes.of(law.k);
    const fresh = freshIn(law);
    const side = (v: Value): Value => {
      if (isThrew(v)) return threw(k, v.at);
      const held: Held[] = [];
      const gives = hold(v, fresh, held);
      const { before, end } = ending(held, gives, k);
      return before.reduceRight<Value>((then, { name, type, value, throws }) => {
        const { at } = value;
        return throws ? { v: "cases", on: value, name, type, arms: [{ tags: [OUTCOME.threw], value: threw(k, at) }], otherwise: then, at } : { v: "bind", name, k: type, value, body: then, at };
      }, end);
    };
    return { ...law, k, lhs: side(law.lhs), rhs: side(law.rhs) };
  };

  return { throwing, fns: fns.map((fn) => (throwing.has(fn.id) ? inFn(fn) : fn)), laws: laws.map(inLaw), problems };
}
