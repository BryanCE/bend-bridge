import { eq, law, type Nat } from "@bend-bridge/ts";
import { look } from "./a.ts";

export const empty_has_none = law((shop: string, sku: string) => eq(look({}, shop, sku), 0));
