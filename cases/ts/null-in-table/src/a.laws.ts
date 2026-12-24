import { eq, law } from "@bend-bridge/ts";
import { parent } from "./a.ts";

export const an_owner_has_none = law(() => eq(parent("owner"), null));
export const an_editor_has_one = law(() => eq(parent("editor"), "owner"));
