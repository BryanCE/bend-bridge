import { eq, implies, law } from "@bend-bridge/ts";
import { normalize, stem, withoutScheme } from "./tags.ts";

export const a_plain_tag_is_unchanged = law(() => eq(normalize("work"), "work"));
export const a_hash_is_dropped = law(() => eq(normalize(" #work "), "work"));
export const a_ts_file_loses_its_ending = law(() => eq(stem("main.ts"), "main"));
export const another_file_is_unchanged = law((file: string) => implies(!file.endsWith(".ts"), () => eq(stem(file), file)));
export const https_is_dropped = law(() => eq(withoutScheme("https://a.io"), "a.io"));
export const http_is_dropped = law(() => eq(withoutScheme("http://a.io"), "a.io"));
export const no_scheme_is_unchanged = law(() => eq(withoutScheme("a.io"), "a.io"));
export const normalizing_a_plain_tag_twice_is_once = law((tag: string) => implies(!tag.trim().startsWith("#"), () => eq(normalize(normalize(tag)), normalize(tag))));
