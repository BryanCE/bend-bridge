import { eq, law, type Nat } from "@bend-bridge/ts";
import { least } from "./a.ts";

export const empty_has_none = law((sku: string) => eq(least({}, {}, sku), 0));
