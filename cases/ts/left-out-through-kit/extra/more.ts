import { same } from "../src/a.ts";
import { claim, eq } from "../src/kit.ts";

export const wrong = claim((n: Parameters<typeof same>[0]) => eq(same(n), n + 1));
