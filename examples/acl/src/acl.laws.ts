import { eq, implies, law } from "@bend-bridge/ts";
import type { Nat } from "@bend-bridge/ts";
import { can, denied, invite, inviters, lastAction, record, revoke, roleOf, summary, type Action, type Doc, type Entry, type Role } from "./acl.ts";

export const the_owner_is_an_owner = law((doc: Doc) => eq(roleOf(doc, doc.ownerId), "owner"));
export const the_owner_can_do_anything = law((doc: Doc, action: Action) => eq(can(doc, doc.ownerId, action), true));
export const strangers_only_read_public_docs = law((doc: Doc, userId: string) => implies(roleOf(doc, userId) === undefined, () => eq(can(doc, userId, "write"), false)));
export const a_locked_doc_keeps_editors_out = law((doc: Doc, userId: string) => implies(roleOf(doc, userId) === "editor", () => eq(can({ ...doc, locked: true }, userId, "write"), false)));
export const invite_needs_share = law((doc: Doc, by: string, userId: string, role: Role) => implies(!can(doc, by, "share"), () => eq(invite(doc, by, userId, role), doc)));
export const invite_never_drops_members = law((doc: Doc, by: string, userId: string, role: Role) => eq(invite(doc, by, userId, role).members.length >= doc.members.length, true));
export const revoke_never_adds_members = law((doc: Doc, by: string, userId: string) => eq(revoke(doc, by, userId).members.length <= doc.members.length, true));
export const revoke_keeps_the_owner = law((doc: Doc, by: string, userId: string) => eq(revoke(doc, by, userId).ownerId, doc.ownerId));
export const recording_grows_the_log = law((log: Entry[], doc: Doc, userId: string, action: Action, at: Nat) => eq(record(log, doc, userId, action, at).length, log.length + 1));
export const nothing_denied_in_an_empty_log = law(() => eq(denied([]), []));
export const an_empty_log_has_no_last_action = law(() => eq(lastAction([]), undefined));
export const nobody_invited_nobody = law((doc: Doc) => eq(inviters({ ...doc, members: [] }), []));
export const an_empty_doc_says_nobody = law((doc: Doc) => eq(summary({ ...doc, id: "d", members: [], locked: false }), "d: nobody"));
