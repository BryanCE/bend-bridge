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

/** What a law says: its two sides are equal (as data, field by field). */
export type Claim = { readonly [CLAIM]: true; readonly lhs: unknown; readonly rhs: unknown };

/** A law: for every value of its parameters, `holds` gives a claim that is true. */
export type Law<A extends readonly unknown[]> = { readonly [LAW]: true; readonly holds: (...args: A) => Claim };

/** `lhs` and `rhs` are equal. The right side is typed by the left. */
export const eq = <T>(lhs: T, rhs: NoInfer<T>): Claim => ({ [CLAIM]: true, lhs, rhs });

/** A law over the parameters of `holds`. Their types say which values it is for (e.g. `Nat`). */
export const law = <A extends readonly unknown[]>(holds: (...args: A) => Claim): Law<A> => ({ [LAW]: true, holds });

/** Whether `x` is a {@link Law} (what the property runner checks before running one). */
export const isLaw = (x: unknown): x is Law<readonly unknown[]> => typeof x === "object" && x !== null && LAW in x;
