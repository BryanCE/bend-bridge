// The String lemma library: Bend proves every law in string.bend, and every law the proof search rewrites with is there.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname } from "node:path";
import { bendLibrary, lemmasOf, libraryFile, shippedPath } from "../src/index.ts";
import { nodeBend, type Files } from "../src/host.ts";

const STRING_BEND_PATH = shippedPath(bendLibrary("strings"));

/** Each lemma's name after `String.lemma.`, with what it states. */
const LEMMAS: Readonly<Record<string, string>> = {
  eq_self: "String.eq(s, s) == True{} : Bool",
  append_empty: 'String.append(s, "") == s : String',
  empty_append: 'String.append("", s) == s : String',
  append_assoc: "String.append(String.append(a, b), c) == String.append(a, String.append(b, c)) : String",
  drop_zero: "String.drop(s, 0n) == s : String",
  replace_first_here: "String.replace_first.go(t, h, from, to, True{}) == String.append(to, String.drop(SCon{h, t}, String.length(from))) : String",
  none_before_empty: 'Cmp.is_lt(String.unit_order.go(s, "", EQ{})) == False{} : Bool',
  strip_again: "String.strip(String.strip(s)) == String.strip(s) : String",
};

describe("string.bend", () => {
  const source = readFileSync(STRING_BEND_PATH, "utf8");

  test.each(Object.entries(LEMMAS))("states String.lemma.%s", (name, statement) => {
    const law = source.split("\n\n").find((block) => block.startsWith(`law String.lemma.${name}:\n`));
    expect(law?.split("\n").at(-1)?.trim()).toBe(`{${statement}}`);
  });

  test("lemmasOf lists every lemma, and none of the steps of their proofs", () => {
    expect(lemmasOf(source, "S").map((lemma) => lemma.name)).toEqual(Object.keys(LEMMAS).map((name) => `S.String.lemma.${name}`));
  });

  test("goes beside the types, over an older one of bend-bridge's, never over the developer's own", () => {
    const filesWith = (there: Record<string, string>): Files => ({ read: (p) => new Map(Object.entries({ [STRING_BEND_PATH]: source, ...there })).get(p), write: () => undefined, remove: () => undefined, identity: (p) => p, real: (p) => p, passing: (p) => p });
    const placed = (there: Record<string, string>) => libraryFile(filesWith(there), bendLibrary("strings"), "/app/bend/types.bend");
    for (const there of [{}, { "/app/bend/string.bend": "# bend-bridge String: older\n" }]) expect(placed(there)).toEqual({ path: "/app/bend/string.bend", text: source });
    expect(placed({ "/app/bend/string.bend": "type MyString:\n" })).toEqual({ path: "/app/bend/string.bend", taken: "a file of your own is there (bend-bridge's string.bend starts with `# bend-bridge String:`)" });
  });

  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
  test.each(["--check-only", "--verdict"])("every law is proven under %s", async (flag) => {
    const { ok, out } = await bend.run([basename(STRING_BEND_PATH), flag], dirname(STRING_BEND_PATH));
    expect(out.split("\n", 1)[0]).toBe("ALL PROOFS CHECK");
    expect(ok).toBe(true);
  }, { timeout: 600_000 });
});
