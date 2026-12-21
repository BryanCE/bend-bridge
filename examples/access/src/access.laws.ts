// What the product owner promises about permissions, in TypeScript against the real functions.
import { eq, law, type Nat } from "@bend-bridge/ts";
import { decide, isLive, roleAllows } from "./access.ts";
import type { Action, Role } from "./types.ts";

/** An owner may do anything. */
export const owner_may_do_anything = law((action: Action) => eq(roleAllows("owner", action), true));

/** With no grant, every request is denied, at any time. */
export const no_grant_is_denied = law((action: Action, now: Nat) => eq(decide({ kind: "none" }, action, now), "deny"));

/** A viewer can never delete. */
export const viewer_never_deletes = law((now: Nat) => eq(decide({ kind: "permanent", role: "viewer" }, "delete", now), "deny"));

/** A temporary grant is no longer live at its expiry time. */
export const grant_ends_at_its_expiry = law((role: Role, now: Nat) => eq(isLive({ kind: "temporary", role, expiresAt: now }, now), false));

/** An expired grant is denied, whatever its role. */
export const expired_grant_is_denied = law((role: Role, action: Action, now: Nat) =>
  eq(decide({ kind: "temporary", role, expiresAt: now }, action, now), "deny"),
);
