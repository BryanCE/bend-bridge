// Who may do what to a document, written as ordinary TypeScript.
// `@bend-ts` marks a function bend-ts must prove against the laws in access.laws.ts.
import type { Nat } from "@bend-bridge/ts";
import type { Action, Decision, Grant, Role } from "./types.ts";

/**
 * What a role may do: an owner anything, an editor all but delete, a viewer only read.
 * @bend-ts
 */
export function roleAllows(role: Role, action: Action): boolean {
  switch (role) {
    case "owner":
      return true;
    case "editor":
      if (action === "delete") return false;
      return true;
    case "viewer":
      if (action === "read") return true;
      return false;
  }
}

/**
 * Whether a grant counts at `now`. A temporary grant stops at its expiry time.
 * @bend-ts
 */
export function isLive(grant: Grant, now: Nat): boolean {
  switch (grant.kind) {
    case "none":
      return false;
    case "permanent":
      return true;
    case "temporary":
      return now < grant.expiresAt;
  }
}

/**
 * The answer to one request: allowed when the grant is live and its role allows the action.
 * @bend-ts
 */
export function decide(grant: Grant, action: Action, now: Nat): Decision {
  if (grant.kind === "none") return "deny";
  const live = isLive(grant, now);
  const allowed = roleAllows(grant.role, action);
  if (live && allowed) return "allow";
  return "deny";
}
