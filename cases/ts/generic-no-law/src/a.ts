import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function first_of<T>(items: T[]): T | undefined { return items[0]; }

/** @bend-ts */
export function has_first(xs: Nat[]): boolean { return first_of(xs) !== undefined; }
