/**
 * Ranges of whole numbers, and what each operation makes of them.
 *
 * @module
 */
import type { OpName } from "../ops.ts";

/** A range of whole numbers, both ends included. */
export type Range = { readonly lo: bigint; readonly hi: bigint };

/** The largest whole number JavaScript holds exactly. */
export const SAFE_MAX: bigint = 2n ** 53n - 1n;

export type Division = "nat.div" | "nat.div_ceil" | "int.div_trunc" | "int.div_floor";

export type Arithmetic = "nat.add" | "nat.sub" | "nat.mul" | Division | "nat.mod" | "nat.min" | "nat.max" | "int.add" | "int.sub" | "int.mul" | "int.rem" | "int.neg" | "int.abs";

export const STILL: Range = { lo: 0n, hi: 0n };

/** Any whole number from 0 both sides hold: what a number is when nothing narrower is known. One past it was reported where it was computed. */
export const EXACT: Range = { lo: 0n, hi: SAFE_MAX };

/** {@link EXACT} for a number that can be negative. */
export const SIGNED: Range = { lo: -SAFE_MAX, hi: SAFE_MAX };

const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);

export const most = (a: bigint, b: bigint): bigint => (a > b ? a : b);

/** `a / b`, rounded up. */
const dividedUp = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;

/** `a / b`, rounded down. */
const dividedDown = (a: bigint, b: bigint): bigint => (a % b !== 0n && a < 0n !== b < 0n ? a / b - 1n : a / b);

export const hull = (a: Range, b: Range): Range => ({ lo: least(a.lo, b.lo), hi: most(a.hi, b.hi) });

/** The numbers in both ranges; undefined when there are none. */
export const meet = (a: Range, b: Range): Range | undefined => {
  const both = { lo: most(a.lo, b.lo), hi: least(a.hi, b.hi) };
  return both.lo > both.hi ? undefined : both;
};

/** All the numbers from the least of `ends` to the greatest. */
const spanning = ([first, ...ends]: readonly [bigint, ...bigint[]]): Range => ({ lo: ends.reduce(least, first), hi: ends.reduce(most, first) });

/** The results of dividing a number in `a` by one in `b` that isn't 0, each rounded by `divide`: on either side of 0, the ends of both give the least and the greatest. */
const quotients = (a: Range, b: Range, divide: (a: bigint, b: bigint) => bigint): Range => {
  const divisors = [meet(b, { lo: b.lo, hi: -1n }), meet(b, { lo: 1n, hi: b.hi })].flatMap((side) => (side ? [side.lo, side.hi] : []));
  const [first, ...rest] = divisors.flatMap((by) => [divide(a.lo, by), divide(a.hi, by)]);
  return first === undefined ? STILL : spanning([first, ...rest]);
};

/** Whether `inner` stays inside `outer`. */
export const isInside = (inner: Range, outer: Range): boolean => inner.lo >= outer.lo && inner.hi <= outer.hi;

/** All that a number reaching `r` could be: {@link SIGNED} when `r` goes below 0, else {@link EXACT}. */
export const widest = (r: Range): Range => (r.lo < 0n ? SIGNED : EXACT);

/** The results each operation can give on operands in `a` and `b` (for a negation or an absolute value, `a` alone), where it is guarded. */
export const ARITHMETIC: Readonly<Record<Arithmetic, (a: Range, b: Range) => Range>> = {
  "nat.add": (a, b) => ({ lo: a.lo + b.lo, hi: a.hi + b.hi }),
  "nat.sub": (a, b) => ({ lo: most(0n, a.lo - b.hi), hi: most(0n, a.hi - b.lo) }),
  "nat.mul": (a, b) => ({ lo: a.lo * b.lo, hi: a.hi * b.hi }),
  "nat.div": (a, b) => ({ lo: a.lo / most(1n, b.hi), hi: a.hi / most(1n, b.lo) }),
  "nat.div_ceil": (a, b) => ({ lo: dividedUp(a.lo, most(1n, b.hi)), hi: dividedUp(a.hi, most(1n, b.lo)) }),
  "nat.mod": (_, b) => ({ lo: 0n, hi: most(1n, b.hi) - 1n }),
  "nat.min": (a, b) => ({ lo: least(a.lo, b.lo), hi: least(a.hi, b.hi) }),
  "nat.max": (a, b) => ({ lo: most(a.lo, b.lo), hi: most(a.hi, b.hi) }),
  "int.add": (a, b) => ({ lo: a.lo + b.lo, hi: a.hi + b.hi }),
  "int.sub": (a, b) => ({ lo: a.lo - b.hi, hi: a.hi - b.lo }),
  "int.mul": (a, b) => spanning([a.lo * b.lo, a.lo * b.hi, a.hi * b.lo, a.hi * b.hi]),
  "int.div_trunc": (a, b) => quotients(a, b, (x, by) => x / by),
  "int.div_floor": (a, b) => quotients(a, b, dividedDown),
  "int.rem": (a, b) => {
    const left = most(most(-b.lo, b.hi), 1n) - 1n;
    return { lo: most(least(a.lo, 0n), -left), hi: least(most(a.hi, 0n), left) };
  },
  "int.neg": (a) => ({ lo: -a.hi, hi: -a.lo }),
  "int.abs": (a) => ({ lo: 0n, hi: most(-a.lo, a.hi) }),
};

export const isArithmetic = (op: OpName): op is Arithmetic => op in ARITHMETIC;

/** The part of `r` that is exact; an end past it was reported where it was computed. */
export const exactly = ({ lo, hi }: Range): Range => ({ lo: most(-SAFE_MAX, least(lo, SAFE_MAX)), hi: most(-SAFE_MAX, least(hi, SAFE_MAX)) });

/** `r` reached from 0 `times` times over, for a range around 0. */
export const repeated = (r: Range, times: bigint): Range => ({ lo: r.lo * times, hi: r.hi * times });
