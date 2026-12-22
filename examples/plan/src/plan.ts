import type { Nat } from "@bend-bridge/ts";

export enum Level {
  Free = "free",
  Pro = "pro",
}

export type Address = { city: string; zip: string };
export type User = { name: string; level: Level; address: Address; logins: Nat };

/** @bend-ts */
export const isPro = (user: User): boolean => user.level === Level.Pro;

/** @bend-ts */
export function moveTo(user: User, city: string): User {
  return { ...user, address: { ...user.address, city } };
}

/** @bend-ts */
export function grade(logins: Nat): string {
  if (logins >= 100) {
    return "gold";
  } else if (logins >= 10) {
    return "silver";
  } else {
    return "bronze";
  }
}

/** @bend-ts */
export function seatsFor(level: Level, extra: Nat = 0): Nat {
  switch (level) {
    case Level.Pro:
      return Math.max(extra, 5);
    default:
      return 1;
  }
}

/** @bend-ts */
export function sameCity(a: User, b: User): boolean {
  const { address: { city: left } } = a;
  return left === b.address.city;
}

/** @bend-ts */
export function rename(user: User, name: string): User {
  const next = { ...user, name };
  return next;
}
