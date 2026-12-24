/**
 * The operations a value computes that might differ, and the guard each still needs.
 *
 * @module
 */
import { beforeItems, hasBody, partsOf, type Value } from "../host-ir.ts";
import { isInside, type Arithmetic, isArithmetic, SIGNED } from "./intervals.ts";
import { isAtLeast, isNotZero, keyOf, type Path, type WalkCx } from "./path.ts";
import { COUNT } from "./reach.ts";
import { compared, spelled } from "./spelling.ts";
import { assume, differencesIn, inBind, inSeries, numberOf, plus, reachOf, roundedUp, sidesOf, whenPresent, withItem } from "./values.ts";

/** The most UTF-16 units a string holds in every engine: V8 holds the fewest, and throws a `RangeError` past it. */
const TEXT_MAX = 2n ** 29n - 24n;

/** Whether `a` is shown to be at least `b` on `path`. A difference is, where what it takes from is at least `b` with what it takes away added. */
const isShownAtLeast = (cx: WalkCx, path: Path, a: Value, b: Value): boolean => {
  if (isAtLeast(cx, path, keyOf(cx, path, a), keyOf(cx, path, b)) || numberOf(cx, path, a).lo >= numberOf(cx, path, b).hi) return true;
  const [difference] = differencesIn(a);
  return difference !== undefined && isShownAtLeast(cx, path, difference.from, plus(b, difference.taken));
};

/** The condition that `a - b` stays at zero or above still needs here; undefined when it is shown. */
const guardAtLeast = (cx: WalkCx, path: Path, a: Value, b: Value): string | undefined => (isShownAtLeast(cx, path, a, b) ? undefined : `${compared(cx, path, a)} >= ${compared(cx, path, b)}`);

/** The condition arithmetic on `a` and `b` still needs here; undefined when it needs none. */
const guardFor = (cx: WalkCx, path: Path, op: Arithmetic, a: Value, b: Value): string | undefined => {
  switch (op) {
    case "nat.add":
    case "nat.mul":
    case "nat.min":
    case "nat.max":
    case "int.add":
    case "int.sub":
    case "int.mul":
    case "int.neg":
    case "int.abs": return undefined;
    case "nat.sub": return guardAtLeast(cx, path, a, b);
    case "nat.div":
    case "nat.div_ceil":
    case "nat.mod":
    case "int.div_trunc":
    case "int.div_floor":
    case "int.rem": {
      const { lo, hi } = numberOf(cx, path, b);
      return lo > 0n || hi < 0n || isNotZero(path, keyOf(cx, path, b)) ? undefined : `${compared(cx, path, b)} !== 0`;
    }
  }
};

/** Report each operation in `v` that might differ here. */
export const check = (cx: WalkCx, path: Path, v: Value): void => {
  if (v.v === "pick" || v.v === "cases") {
    check(cx, path, v.v === "pick" ? v.cond : v.on);
    for (const side of sidesOf(cx, path, v)) check(cx, side.path, side.value);
    return;
  }
  if (hasBody(v)) {
    for (const x of beforeItems(v)) check(cx, path, x);
    if (v.v === "series") {
      if (numberOf(cx, path, v.count).hi > COUNT.hi) cx.report(v, { kind: "too-many", fn: cx.fn.id, at: v.at });
      const inside = inSeries(cx, path, v);
      if (inside) check(cx, inside, v.body);
    } else if (v.v === "over" && v.how === "fold") cx.folded(cx, path, v);
    else check(cx, withItem(cx, path, v), v.body);
    return;
  }
  if (v.v === "bind") {
    check(cx, path, v.value);
    check(cx, inBind(cx, path, v), v.body);
    return;
  }
  if (v.v === "when") {
    check(cx, path, v.of);
    check(cx, whenPresent(cx, path, v), v.some);
    check(cx, path, v.none);
    return;
  }
  const [a, b = a] = partsOf(v);
  if (v.v === "op" && a && b && (v.op === "bool.and" || v.op === "bool.or")) {
    // The second part matters only when the first doesn't settle it.
    check(cx, path, a);
    const second = assume(cx, path, a, v.op === "bool.and");
    if (second) check(cx, second, b);
    return;
  }
  for (const x of partsOf(v)) check(cx, path, x);
  // The callee's own operations are checked with these arguments.
  if (v.v === "call") reachOf(cx, path, v);
  if (v.v !== "op" || !a || !b) return;
  if (v.op === "string.repeat" && !(a.v === "lit" && typeof a.value === "string" && BigInt(a.value.length) * numberOf(cx, path, b).hi <= TEXT_MAX)) cx.report(v, { kind: "too-long", fn: cx.fn.id, at: v.at, op: v.op });
  if (!isArithmetic(v.op)) return;
  const about = { fn: cx.fn.id, at: v.at, op: v.op };
  const guard = guardFor(cx, path, v.op, a, b);
  const range = numberOf(cx, path, v);
  if (guard !== undefined) cx.report(v, { kind: "needs-guard", ...about, guard, left: spelled(cx, path, a), right: spelled(cx, path, b) });
  else if (!isInside(range, SIGNED)) cx.report(v, { kind: "may-exceed", ...about, range, what: spelled(cx, path, v) });
};

/** Report each operation in `v`, the bound a counted loop stops before, that might differ here. A difference needs no guard there, nor does one a bound divides and rounds up: below 0 or stopped at it, no round runs. */
export const checkBound = (cx: WalkCx, path: Path, v: Value): void => {
  const division = roundedUp(cx, path, v);
  if (division) {
    checkBound(cx, path, division.divided);
    check(cx, path, division.by);
    return;
  }
  const differences = differencesIn(v);
  check(cx, path, differences.at(-1)?.from ?? v);
  for (const { taken } of [...differences].reverse()) check(cx, path, taken);
};
