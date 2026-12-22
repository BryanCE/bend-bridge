import type { Nat } from "@bend-bridge/ts";

export type Result<T> = { ok: true; value: T } | { ok: false; reason: string };
export type Page<T> = { items: T[]; page: Nat; pages: Nat };
export type User = { id: string; name: string; nickname?: string; age: Nat; active: boolean };

/** @bend-ts */
export function pageCount(total: Nat, size: Nat): Nat {
  if (size === 0) return 0;
  return Math.ceil(total / size);
}

/** @bend-ts */
export function paginate(users: User[], page: Nat, start: Nat, end: Nat, size: Nat): Page<User> {
  return { items: users.slice(start, end), page, pages: pageCount(users.length, size) };
}

/** @bend-ts */
export function parseAge(age: Nat): Result<Nat> {
  if (age > 150) return { ok: false, reason: "too old" };
  return { ok: true, value: age };
}

/** @bend-ts */
export function oldest(users: User[]): User | undefined {
  let best: User | undefined = undefined;
  for (const user of users) {
    if (best === undefined || user.age > best.age) best = user;
  }
  return best;
}

/** @bend-ts */
export function byAge(users: User[]): User[] {
  return [...users].sort((a, b) => a.age - b.age);
}

/** @bend-ts */
export function activeNames(users: User[]): string[] {
  return users.filter((u) => u.active).map((u) => u.name.trim());
}

/** @bend-ts */
export function ids(users: User[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of users) {
    if (!seen.has(u.id)) {
      seen.add(u.id);
      out.push(u.id);
    }
  }
  return out;
}

/** @bend-ts */
export function greeting(user: User): string {
  const { name, nickname = "friend", active } = user;
  return active ? "Hi " + nickname + " (" + name + ")" : "Bye";
}
