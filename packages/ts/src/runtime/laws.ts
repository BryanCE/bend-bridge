/**
 * Laws written in TypeScript about the functions bend-ts proves.
 *
 * ```ts
 * export const first_pay_wins = law((a: Nat, b: Nat) =>
 *   eq(step(step({ status: "pending" }, { type: "pay", amountCents: a }), { type: "pay", amountCents: b }),
 *      { status: "paid", amountCents: a }));
 * ```
 *
 * `bend-ts build` runs each law as a property test against your TS function, translates it to a
 * Bend law about the translated function, and proves it. A law is plain data at run time.
 *
 * @module
 */

const CLAIM: unique symbol = Symbol("bend-bridge claim");
const LAW: unique symbol = Symbol("bend-bridge law");

/** What a law says: its two sides are equal, or a claim that holds whenever a condition does. */
export type Claim =
  | { readonly [CLAIM]: true; readonly kind: "eq"; readonly lhs: unknown; readonly rhs: unknown }
  | { readonly [CLAIM]: true; readonly kind: "implies"; readonly when: boolean; readonly claim: () => Claim };

/** A law: for every value of its parameters, `holds` gives a claim that is true. */
export type Law<A extends readonly unknown[]> = { readonly [LAW]: true; readonly holds: (...args: A) => Claim };

/** `lhs` and `rhs` are equal (as data, field by field). The right side is typed by the left. */
export const eq = <T>(lhs: T, rhs: NoInfer<T>): Claim => ({ [CLAIM]: true, kind: "eq", lhs, rhs });

/** What running a function that can throw came to: that it threw, or the value it returned. */
export type Outcome<T> = { readonly outcome: "threw" } | { readonly outcome: "returned"; readonly value: T };

export const THREW: Outcome<never> = { outcome: "threw" };

/** The outcome of `run`. */
export const outcomeOf = <T>(run: () => T): Outcome<T> => {
  try {
    return { outcome: "returned", value: run() };
  } catch {
    return THREW;
  }
};

/** `run` throws, whatever it throws. */
export const throws = (run: () => unknown): Claim => ({ [CLAIM]: true, kind: "eq", lhs: outcomeOf(run), rhs: THREW });

/** When `when` is true, `claim()` must hold. `claim` runs only when `when` is true. */
export const implies = (when: boolean, claim: () => Claim): Claim => ({ [CLAIM]: true, kind: "implies", when, claim });

/** A law over the parameters of `holds`. Their types say which values it is for (e.g. `Nat`). */
export const law = <A extends readonly unknown[]>(holds: (...args: A) => Claim): Law<A> => ({ [LAW]: true, holds });

/** Whether `x` is a {@link Claim} (what the property runner checks before judging one). */
export const isClaim = (x: unknown): x is Claim => typeof x === "object" && x !== null && CLAIM in x;

/** Whether `x` is a {@link Law} (what the property runner checks before running one). */
export const isLaw = (x: unknown): x is Law<readonly unknown[]> => typeof x === "object" && x !== null && LAW in x;
