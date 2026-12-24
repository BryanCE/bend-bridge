/**
 * What each function takes of the variables around it, and which of them are defs of their own.
 *
 * @module
 */
import { type Fun, heldIn, type Open, type Ordered, type Placed, type Run, type Val, type Var } from "./code.ts";

/** What each function takes, once its code is in place. */
export type Parts = {
  /** The parameters of its def, in order. */
  readonly params: (fun: Fun) => readonly Var[];
  /** What a function that recurses carries from round to round, which is what its `next` takes. */
  readonly carried: (fun: Fun) => readonly Var[];
  /** The variables it reads, those it binds itself among them. */
  readonly needs: (fun: Fun) => ReadonlySet<Var>;
  /** Whether `fun`, which goes on with rounds, gives its body the rest of them as a function. */
  readonly passesNext: (fun: Fun) => boolean;
  /** The functions that go on with a next round of `fun`, but for the body of its rounds. */
  readonly callers: (fun: Fun) => readonly Fun[];
};

const NOTHING_OPEN: Open = new Map();

/** What the code of a function does with variables: those it reads, and the functions it runs. */
type Uses = { readonly reads: Set<Var>; readonly runs: Run[]; readonly inside: { readonly fun: Fun; readonly open: Open }[] };

const usesOf = (code: Ordered): Uses => {
  const uses: Uses = { reads: new Set(), runs: [], inside: [] };
  const value = (v: Val): void => {
    if (v.v === "var") uses.reads.add(v.of);
    if (v.v === "ctor" || v.v === "def") v.args.forEach((arg) => value(arg));
    if (v.v === "run") uses.runs.push(v);
  };
  const walk = (c: Ordered): void => {
    switch (c.c) {
      case "give": return value(c.value);
      case "match": {
        uses.reads.add(c.on);
        for (const arm of c.arms) walk(arm.body);
        if (c.rest) walk(c.rest);
        return;
      }
      case "first": return walk(c.inner);
      case "in": uses.inside.push(c);
    }
  };
  walk(code);
  // What a run is given can itself run others, whether or not it is taken.
  for (const run of uses.runs) for (const arg of run.args.values()) for (const nested of runsIn(arg)) uses.runs.push(nested);
  return uses;
};

/** The runs that `value` itself is, or has with no other around them. */
const runsIn = (value: Val): readonly Run[] => (value.v === "run" ? [value] : value.v === "ctor" || value.v === "def" ? value.args.flatMap(runsIn) : []);

/** The variables that `value` reads, but for what the runs in it are given. */
const readsIn = (value: Val): readonly Var[] => (value.v === "var" ? [value.of] : value.v === "ctor" || value.v === "def" ? value.args.flatMap(readsIn) : []);

export const partsOf = (placed: ReadonlyMap<Fun, Placed>): Parts => {
  const uses = new Map([...placed].map(([fun, { body }]) => [fun, usesOf(body)]));
  const needs = new Map<Fun, Set<Var>>([...placed.keys()].map((fun) => [fun, new Set()]));
  const callers = new Map<Fun, Fun[]>();
  const usedBy = new Map<Fun, Set<Fun>>();
  for (const [fun, { runs, inside }] of uses) {
    for (const run of runs) if (run.again && run.fun !== fun && run.fun.rounds?.body !== fun) callers.set(run.fun, [...(callers.get(run.fun) ?? []), fun]);
    for (const other of [...runs, ...inside]) usedBy.set(other.fun, (usedBy.get(other.fun) ?? new Set<Fun>()).add(fun));
  }
  const passesNext = (fun: Fun): boolean => fun.rounds !== undefined && callers.has(fun);

  const taken = (fun: Fun): ReadonlySet<Var> => needs.get(fun) ?? new Set();

  /** The parameters of `fun`, but for a `Unit` that stands for nothing carried. */
  const taking = (fun: Fun): readonly Var[] => {
    const read = taken(fun);
    const { scope = [], loops = [] } = placed.get(fun) ?? {};
    const isRead = (x: Var): boolean => read.has(x);
    return [
      ...fun.front.filter((x) => fun.isFixed || isRead(x)),
      ...scope.filter((x) => isRead(x) && !fun.front.includes(x) && !fun.back.includes(x)),
      ...fun.back.filter(isRead),
      ...loops.flatMap(({ rounds }) => (rounds && isRead(rounds.next) ? [rounds.next] : [])),
      ...fun.last,
    ];
  };
  const params = (fun: Fun): readonly Var[] => {
    const all = taking(fun);
    const { rounds } = fun;
    return rounds && passesNext(fun) && all.every((x) => rounds.shrinks.includes(x)) ? [...all, rounds.unit] : all;
  };
  const carried = (fun: Fun): readonly Var[] => params(fun).filter((x) => !fun.rounds?.shrinks.includes(x));

  /** What a run needs of the variables where it is: what its function takes, by what stands for each there. */
  const neededBy = (run: Run): readonly Var[] => {
    const { fun, args, open = NOTHING_OPEN } = run;
    const isNext = run.again === true && passesNext(fun);
    const takes = (isNext ? carried(fun) : params(fun)).filter((x) => x !== fun.rounds?.unit && !(fun.last.includes(x) && !args.has(x)));
    return [
      ...(isNext && fun.rounds ? [fun.rounds.next] : []),
      ...takes.flatMap((x) => {
        const arg = args.get(x);
        return arg ? readsIn(arg) : heldIn(x, open);
      }),
    ];
  };

  const waiting = new Set(placed.keys());
  for (const fun of waiting) {
    waiting.delete(fun);
    const own = needs.get(fun);
    const use = uses.get(fun);
    if (!own || !use) continue;
    const before = own.size;
    for (const x of use.reads) own.add(x);
    for (const run of use.runs) for (const x of neededBy(run)) own.add(x);
    for (const { fun: other, open } of use.inside) for (const x of taken(other)) for (const held of heldIn(x, open)) own.add(held);
    if (own.size > before) for (const user of usedBy.get(fun) ?? []) waiting.add(user);
    // A function that runs itself is given what it was just found to take.
    if (own.size > before && usedBy.get(fun)?.has(fun)) waiting.add(fun);
  }

  return { params, carried, needs: taken, passesNext, callers: (fun) => callers.get(fun) ?? [] };
};
