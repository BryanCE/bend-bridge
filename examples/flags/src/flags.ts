import type { Nat } from "@bend-bridge/ts";

export type Env = "dev" | "staging" | "prod";
export type User = { id: string; email: string; groups: string[]; bucket: Nat };
export type Condition =
  | { op: "inGroup"; group: string }
  | { op: "emailEndsWith"; suffix: string }
  | { op: "bucketBelow"; percent: Nat }
  | { op: "anyOf"; conditions: Condition[] }
  | { op: "allOf"; conditions: Condition[] };
export type Flag = { key: string; enabled: boolean; envs: Env[]; rule: Condition | null; fallback: boolean };
export type Decision = { key: string; on: boolean; reason: "disabled" | "env" | "rule" | "fallback" };

/** @bend-ts */
export function matches(condition: Condition, user: User): boolean {
  switch (condition.op) {
    case "inGroup":
      return user.groups.includes(condition.group);
    case "emailEndsWith":
      return user.email.endsWith(condition.suffix);
    case "bucketBelow":
      return user.bucket % 100 < condition.percent;
    case "anyOf":
      return condition.conditions.some((inner) => matches(inner, user));
    case "allOf":
      return condition.conditions.every((inner) => matches(inner, user));
  }
}

/** @bend-ts */
export function decide(flag: Flag, user: User, env: Env): Decision {
  const { key } = flag;
  if (!flag.enabled) return { key, on: false, reason: "disabled" };
  if (!flag.envs.includes(env)) return { key, on: false, reason: "env" };
  if (flag.rule !== null && matches(flag.rule, user)) return { key, on: true, reason: "rule" };
  return { key, on: flag.fallback, reason: "fallback" };
}

/** @bend-ts */
export function isOn(flags: Flag[], key: string, user: User, env: Env): boolean {
  for (const flag of flags) {
    if (flag.key === key) return decide(flag, user, env).on;
  }
  return false;
}

/** @bend-ts */
export function onKeys(flags: Flag[], user: User, env: Env): string[] {
  return flags.filter((flag) => decide(flag, user, env).on).map((flag) => flag.key);
}

/** @bend-ts */
export function domain(email: string): string {
  const parts = email.split("@");
  return parts.length === 2 ? (parts[1] ?? "") : "";
}
