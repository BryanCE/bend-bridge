// The app's own types. Nothing Bend-specific here except `Nat`, a plain number to your code,
// which tells the generator which Bend number to use.
import type { Nat } from "@bend-bridge/ts";

export type Role = "owner" | "editor" | "viewer";

export type Action = "read" | "write" | "delete";

/** What a user holds on a document. */
export type Grant =
  | { kind: "none" }
  | { kind: "permanent"; role: Role }
  | { kind: "temporary"; role: Role; expiresAt: Nat };

export type Decision = "allow" | "deny";

export type OrderState =
  | { status: "draft" }
  | { status: "placed"; totalCents: Nat }
  | { status: "shipped"; totalCents: Nat }
  | { status: "cancelled" };

export type OrderEvent =
  | { type: "place"; totalCents: Nat }
  | { type: "ship" }
  | { type: "cancel" };

/** Who placed an order. A nickname, when there is one, is what the shop shows. */
export type Customer = { name: string; nickname?: string };
