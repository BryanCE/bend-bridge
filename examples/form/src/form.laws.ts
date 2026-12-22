import { eq, law } from "@bend-bridge/ts";
import type { Int } from "@bend-bridge/ts";
import { backwards, distance, isBlank, isValid, lastName, names, position, problems, type Field } from "./form.ts";

export const empty_is_blank = law(() => eq(isBlank(""), true));
export const no_fields_no_problems = law(() => eq(problems([]), []));
export const no_fields_is_valid = law(() => eq(isValid([]), true));
export const no_fields_no_names = law(() => eq(names([]), []));
export const a_number_is_no_distance_from_itself = law((a: Int) => eq(distance(a, a), 0));
export const no_fields_no_last_name = law(() => eq(lastName([]), ""));
export const backwards_twice_is_forwards = law((fields: Field[]) => eq(backwards(backwards(fields)), fields));
export const nothing_is_found_in_nothing = law((name: string) => eq(position([], name), -1));
