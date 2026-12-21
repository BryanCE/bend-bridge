// Shapes the type reader must record exactly: map styles, the absence styles, Int used only through aliases.
import type { Int, Nat } from "@bend-bridge/ts";

export type Maps = { byName: Record<string, Nat>; byId: Map<string, Nat> };
export type Absent = { a?: string | null; b: string | null; c?: string; d: string | undefined };
export type Deltas = Int[];
export type Delta = Int;
export type Basket = { items: readonly string[] };
