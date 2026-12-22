import { eq, implies, law } from "@bend-bridge/ts";
import { decide, domain, isOn, matches, onKeys, type Condition, type Env, type Flag, type User } from "./flags.ts";

export const an_empty_any_matches_nobody = law((user: User) => eq(matches({ op: "anyOf", conditions: [] }, user), false));
export const an_empty_all_matches_everybody = law((user: User) => eq(matches({ op: "allOf", conditions: [] }, user), true));
export const any_of_one_is_that_one = law((c: Condition, user: User) => eq(matches({ op: "anyOf", conditions: [c] }, user), matches(c, user)));
export const a_disabled_flag_is_off = law((flag: Flag, user: User, env: Env) => eq(decide({ ...flag, enabled: false }, user, env).on, false));
export const a_disabled_flag_says_why = law((flag: Flag, user: User, env: Env) => eq(decide({ ...flag, enabled: false }, user, env).reason, "disabled"));
export const a_decision_keeps_the_key = law((flag: Flag, user: User, env: Env) => eq(decide(flag, user, env).key, flag.key));
export const no_envs_is_off = law((flag: Flag, user: User, env: Env) => eq(decide({ ...flag, envs: [] }, user, env).on, false));
export const a_rule_hit_is_on = law((flag: Flag, user: User, env: Env) => implies(decide(flag, user, env).reason === "rule", () => eq(decide(flag, user, env).on, true)));
export const no_flags_means_off = law((key: string, user: User, env: Env) => eq(isOn([], key, user, env), false));
export const no_flags_no_keys = law((user: User, env: Env) => eq(onKeys([], user, env), []));
export const on_keys_never_outnumber_flags = law((flags: Flag[], user: User, env: Env) => eq(onKeys(flags, user, env).length <= flags.length, true));
export const no_at_no_domain = law(() => eq(domain("nobody"), ""));
