import { eq, law } from "@bend-bridge/ts";
import { total, type Pay } from "./app.ts";

export const a_pending_first_is_nothing = law((rest: Pay) => eq(total({ status: "pending" }, rest, rest, rest, rest, rest, rest, rest, rest, rest, rest, rest, rest, rest, rest, rest), 0));
