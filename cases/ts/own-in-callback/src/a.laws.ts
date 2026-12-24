import { eq, law, type Nat } from "@bend-bridge/ts";
import { above } from "./a.ts";

export const empty_has_none = law((sku: string, xs: Nat[]) => eq(above({}, sku, xs), []));
