/**
 * Which parameters decide how many rounds a counted loop runs, how many items a list made from a count has, or how many times over a
 * function calls itself. A caller that makes up values for a function or a law draws those small, or one run could take 2^48 rounds.
 *
 * The answer may name a parameter that bounds no loop, never miss one that does: a local counts as
 * computed from everything any path assigns it, and a call's result from every argument.
 *
 * @module
 */
import { countedCalls } from "./child-calls.ts";
import { callsOf, direct, ownValues, partsOf, readsOf, roundVariables, type HostFn, type HostLaw, type Stmt, type Value } from "./host-ir.ts";

/** The parameters that can reach a loop's `from` or `to`, by name: of each function by its id, and of each law by its name. */
export type LoopBounds = {
  readonly fns: ReadonlyMap<string, ReadonlySet<string>>;
  readonly laws: ReadonlyMap<string, ReadonlySet<string>>;
};

type Call = Extract<Value, { v: "call" }>;

/** Variable `to` can hold something computed from the variables `from`. */
type Flow = { readonly to: string; readonly from: readonly string[] };

/** What one function or law does that can carry a parameter to a loop's bound. */
type Facts = { readonly flows: readonly Flow[]; readonly calls: readonly Call[]; readonly bounds: readonly Value[] };

/** `v` and every value inside it. */
const within = (v: Value): readonly Value[] => [v, ...partsOf(v).flatMap(within)];

/** What a fold's body reads besides the value it builds: each round's result becomes that value, so those reach it too. */
const fedBack = (v: Value, to: string): readonly string[] =>
  v.v === "over" && v.how === "fold" && v.acc === to ? readsOf(v.body).filter((name) => name !== to) : [];

/**
 * The names `v` binds for its own parts, such as an `over`'s item: a part reads them and `v` as a whole doesn't. Each comes from
 * the parts that don't read it, since the part a name is bound to can't see it. A fold's built-up value also comes from its body.
 */
const boundInside = (v: Value): readonly Flow[] => {
  const free = new Set(readsOf(v));
  const parts = partsOf(v).map(readsOf);
  return [...new Set(parts.flat())].filter((name) => !free.has(name)).map((to) => ({ to, from: [...parts.filter((reads) => !reads.includes(to)).flat(), ...fedBack(v, to)] }));
};

const factsOfValues = (values: readonly Value[]): Facts => {
  const all = values.flatMap(within);
  return { flows: all.flatMap(boundInside), calls: all.filter((v) => v.v === "call"), bounds: all.flatMap((v) => (v.v === "series" ? [v.count] : [])) };
};

const merged = (facts: readonly Facts[]): Facts => ({ flows: facts.flatMap((f) => f.flows), calls: facts.flatMap((f) => f.calls), bounds: facts.flatMap((f) => f.bounds) });

/** What `s` adds to the values it computes. A counted loop's index needs no flow: it comes from the bounds, which count already. */
const factsOfStep = (s: Stmt): Facts => {
  const flow = (to: string, value: Value): Facts => ({ flows: [{ to, from: readsOf(value) }], calls: [], bounds: [] });
  switch (s.s) {
    case "let":
    case "set": return flow(s.name, s.value);
    case "each": return merged([...roundVariables(s).map(({ name }) => flow(name, s.list)), factsOf(s.body)]);
    case "count": return merged([{ flows: [], calls: [], bounds: [s.from, s.to] }, factsOf(s.body)]);
    case "if": return merged([factsOf(s.yes), factsOf(s.no)]);
    case "branch": return merged([...s.arms.map((arm) => factsOf(arm.body)), factsOf(s.otherwise)]);
    case "return":
    case "continue":
    case "break": return merged([]);
  }
};

const factsOf = (stmts: readonly Stmt[]): Facts => merged(stmts.flatMap((s) => [factsOfValues(ownValues(s)), factsOfStep(s)]));

/** The parameters that decide how many times over `fn` calls itself on a number: the one it counts down, or, where that isn't seen, each number it passes changed. */
const countedDown = (fn: HostFn): readonly Value[] => {
  if (!callsOf(fn.body).includes(fn.id)) return [];
  const counted = countedCalls({ ...fn, body: direct(fn.body) }, () => []);
  const own = factsOf(fn.body).calls.filter((call) => call.fn === fn.id);
  const isPassed = (v: Value | undefined, name: string): boolean => v?.v === "var" && v.name === name;
  return fn.params.flatMap(({ name, k }, i): readonly Value[] => {
    const bounds = counted.ok ? i === counted.place : k.k === "num" && own.some((call) => !isPassed(call.args[i], name));
    return bounds ? [{ v: "var", name, at: fn.at }] : [];
  });
};

/** `names` and every variable that can reach one of them. */
const sourcesOf = (names: readonly string[], flows: readonly Flow[]): ReadonlySet<string> => {
  const sources = new Set(names);
  // A set grows while it is walked, so each source found is followed in turn.
  for (const name of sources) for (const flow of flows) if (flow.to === name) for (const from of flow.from) sources.add(from);
  return sources;
};

/** See {@link LoopBounds}. A law has no loop: it bounds those of the functions it calls, and the lists it makes from a count. */
export function loopBounds(fns: readonly HostFn[], laws: readonly HostLaw[]): LoopBounds {
  const bodies = fns.map((fn) => ({ fn, facts: merged([factsOf(fn.body), { flows: [], calls: [], bounds: countedDown(fn) }]) }));
  const paramsOf = new Map(fns.map((fn) => [fn.id, fn.params]));

  type Known = LoopBounds["fns"];
  /** Whether argument `i` of `call` goes to a parameter that `known` says bounds a loop. */
  const isBound = (call: Call, i: number, known: Known): boolean => {
    const param = paramsOf.get(call.fn)?.[i];
    return param !== undefined && (known.get(call.fn)?.has(param.name) ?? false);
  };
  /** Those of `params` that reach a bound in `facts`, there or in a function it calls. */
  const reaching = (params: HostFn["params"], { flows, calls, bounds }: Facts, known: Known): ReadonlySet<string> => {
    const passed = calls.flatMap((call) => call.args.filter((_, i) => isBound(call, i, known)));
    const sources = sourcesOf([...bounds, ...passed].flatMap(readsOf), flows);
    return new Set(params.map((p) => p.name).filter((name) => sources.has(name)));
  };

  /** Each round can only add parameters, so the rounds end, recursive functions included. */
  const settled = (known: Known): Known => {
    const next = new Map(bodies.map(({ fn, facts }) => [fn.id, reaching(fn.params, facts, known)]));
    return [...next].every(([id, names]) => names.size === known.get(id)?.size) ? next : settled(next);
  };

  const known = settled(new Map());
  return { fns: known, laws: new Map(laws.map((law) => [law.name, reaching(law.params, factsOfValues([...law.given, law.lhs, law.rhs]), known)])) };
}
