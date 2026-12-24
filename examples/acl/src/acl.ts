import type { Nat } from "@bend-bridge/ts";

export type Action = "read" | "write" | "delete" | "share";
export type Role = "viewer" | "editor" | "owner";
export type Member = { userId: string; role: Role; invitedBy?: string };
export type Doc = { id: string; ownerId: string; members: Member[]; locked: boolean; publicRead: boolean };
export type Entry = { at: Nat; userId: string; action: Action; allowed: boolean };

const GRANTS: Readonly<Record<Role, readonly Action[]>> = {
  viewer: ["read"],
  editor: ["read", "write"],
  owner: ["read", "write", "delete", "share"],
};

/** @bend-ts */
export function roleOf(doc: Doc, userId: string): Role | undefined {
  if (doc.ownerId === userId) return "owner";
  return doc.members.find((member) => member.userId === userId)?.role;
}

/** @bend-ts */
export function can(doc: Doc, userId: string, action: Action): boolean {
  const role = roleOf(doc, userId);
  if (role === undefined) return action === "read" && doc.publicRead;
  if (doc.locked && action !== "read") return role === "owner";
  return GRANTS[role].includes(action);
}

/** @bend-ts */
export function invite(doc: Doc, by: string, userId: string, role: Role): Doc {
  if (!can(doc, by, "share") || roleOf(doc, userId) !== undefined) return doc;
  return { ...doc, members: [...doc.members, { userId, role, invitedBy: by }] };
}

/** @bend-ts */
export function revoke(doc: Doc, by: string, userId: string): Doc {
  if (!can(doc, by, "share")) return doc;
  return { ...doc, members: doc.members.filter((member) => member.userId !== userId) };
}

/** @bend-ts */
export function record(log: Entry[], doc: Doc, userId: string, action: Action, at: Nat): Entry[] {
  return [...log, { at, userId, action, allowed: can(doc, userId, action) }];
}

/** @bend-ts */
export function denied(log: Entry[]): Entry[] {
  return log.filter(({ allowed }) => !allowed);
}

/** @bend-ts */
export function lastAction(log: Entry[]): Action | undefined {
  return log.at(-1)?.action;
}

/** @bend-ts */
export function inviters(doc: Doc): string[] {
  const out: string[] = [];
  for (const { invitedBy } of doc.members) {
    if (invitedBy !== undefined && !out.includes(invitedBy)) out.push(invitedBy);
  }
  return out;
}

/** @bend-ts */
export function summary(doc: Doc): string {
  const count = doc.members.length;
  const who = count === 0 ? "nobody" : count === 1 ? "1 member" : `${count} members`;
  return `${doc.id}: ${who}${doc.locked ? " (locked)" : ""}`;
}
