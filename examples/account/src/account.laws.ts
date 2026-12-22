import { eq, implies, law, type Nat } from "@bend-bridge/ts";
import { canInvite, reduce, seatLimit, type Account, type Action } from "./account.ts";

export const suspended_accounts_never_change = law((account: Account, action: Action) => implies(account.suspended, () => eq(reduce(account, action), account)));
export const suspended_accounts_cannot_invite = law((account: Account) => implies(account.suspended, () => eq(canInvite(account), false)));
export const upgrade_gives_pro = law((id: string, seats: Nat) => eq(reduce({ id, plan: "free", seats, suspended: false }, { type: "upgrade" }).plan, "pro"));
export const downgrade_fits_the_free_limit = law((account: Account) => implies(!account.suspended, () => eq(reduce(account, { type: "downgrade" }).seats <= seatLimit("free"), true)));
export const suspend_is_final = law((account: Account, action: Action) => eq(reduce(reduce(account, { type: "suspend" }), action), reduce(account, { type: "suspend" })));
