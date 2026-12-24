/**
 * The Bend terms lowering builds, and the rewrites of what a def returns.
 *
 * @module
 */
import { type Expr, type Tail, usesOf } from "../bend-term.ts";
import { MAYBE } from "../cases.ts";
import { INT_ALIAS } from "../bend-libraries.ts";
import { U32_MAX } from "../ir.ts";

/** The constructors of Bend's own List: no items, and an item before the rest. */
export const LIST = { empty: "Nil", item: "Con" } as const;

/** The constructors of Bend's own Nat: 0, and one more than another. */
export const COUNTING = { zero: "Zero", next: "Succ" } as const;

export const calling = (fn: string, ...args: readonly Expr[]): Expr => ({ t: "call", fn, args });

export const text = (bend: string): Expr => ({ t: "lit", text: bend });

export const UNIT = text("Unit{}");

export const ABSENT: Expr = { t: "ctor", ctor: MAYBE.none, args: [] };

export const NO_ITEMS: Expr = { t: "ctor", ctor: LIST.empty, args: [] };

export const itemBefore = (head: Expr, tail: Expr): Expr => ({ t: "ctor", ctor: LIST.item, args: [head, tail] });

const HALF = 2 ** 24;

/** `n`, from 0 to {@link NAT_MAX}, as a `Nat`. Bend reads no `Nat` literal above 2^32-1, so a larger one is computed from its two halves. */
export const natural = (n: number): Expr => (n <= U32_MAX ? text(`${n}n`) : calling("Nat.add", calling("Nat.mul", natural(Math.floor(n / HALF)), natural(HALF)), natural(n % HALF)));

/** `n`, from -{@link NAT_MAX} to {@link NAT_MAX}, by int.bend's two constructors: `IntPos{n}` is n, and `IntNeg{n}` is -(n + 1). */
export const integer = (n: number): Expr => ({ t: "ctor", ctor: `${INT_ALIAS}.${n < 0 ? "IntNeg" : "IntPos"}`, args: [natural(n < 0 ? -n - 1 : n)] });

/** What the round after the one at index `index` is given for it. */
export const nextIndex = (index: string): Expr => ({ t: "ctor", ctor: COUNTING.next, args: [{ t: "var", name: index }] });

/** `x` with each result replaced by what `to` makes of it. */
export const mapResults = (x: Tail, to: (result: Expr) => Expr): Tail =>
  x.t === "match" ? { ...x, arms: x.arms.map((a) => ({ ...a, body: mapResults(a.body, to) })), ...(x.rest && { rest: mapResults(x.rest, to) }) } : to(x);

/** `x` with `to` in place of variable `name`. */
export const putFor = (x: Expr, name: string, to: Expr): Expr =>
  x.t === "var" ? (x.name === name ? to : x) : x.t === "lit" ? x : { ...x, args: x.args.map((a) => putFor(a, name, to)) };

/** `x` with each call of `fn` in a result, at any depth, replaced by what `to` makes of the arguments. */
export const replaceCalls = (x: Tail, fn: string, to: (args: readonly Expr[]) => Expr): Tail => {
  const replaced = (e: Expr): Expr => {
    if (e.t === "var" || e.t === "lit") return e;
    const args = e.args.map(replaced);
    return e.t === "call" && e.fn === fn ? to(args) : { ...e, args };
  };
  return mapResults(x, replaced);
};

/** How many times `x` calls `fn`. */
const callsTo = (x: Expr, fn: string): number => (x.t === "var" || x.t === "lit" ? 0 : (x.t === "call" && x.fn === fn ? 1 : 0) + x.args.reduce((n, a) => n + callsTo(a, fn), 0));

/** How many times one path through `x` needs the function `name`: it calls it, or passes it on. */
export const timesNeeded = (x: Tail, name: string): number => (x.t === "match" ? Math.max(0, ...x.arms.map((a) => timesNeeded(a.body, name)), x.rest ? timesNeeded(x.rest, name) : 0) : usesOf(x, name) + callsTo(x, name));

/** Whether `x` needs `name` as a parameter: it reads it, or calls it as a function. */
export const takes = (x: Tail, name: string): boolean => usesOf(x, name) > 0 || timesNeeded(x, name) > 0;
