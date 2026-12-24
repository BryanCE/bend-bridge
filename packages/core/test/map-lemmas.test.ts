// The Map library: Bend proves every law in map.bend, and every law the proof search rewrites with is there.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname } from "node:path";
import { bendLibrary, lemmasOf, libraryFile, shippedPath } from "../src/index.ts";
import { nodeBend, type Files } from "../src/host.ts";

const MAP_BEND_PATH = shippedPath(bendLibrary("maps"));

/** Each lemma's name after `Map.lemma.`, with what it states. */
const LEMMAS: Readonly<Record<string, string>> = {
  lookup_new: "Map.lookup(V, Map.new(&2, V), key) == None{} : Maybe<&2, V>",
  lookup_set: "Map.lookup(V, Map.set(&2, V, m, key, x), key) == Some{x} : Maybe<&2, V>",
};

describe("map.bend", () => {
  const source = readFileSync(MAP_BEND_PATH, "utf8");

  test.each(Object.entries(LEMMAS))("states Map.lemma.%s", (name, statement) => {
    const law = source.split("\n\n").find((block) => block.startsWith(`law Map.lemma.${name}:\n`));
    expect(law?.split("\n").at(-1)?.trim()).toBe(`{${statement}}`);
  });

  test("lemmasOf lists every lemma, and none of the steps of their proofs", () => {
    expect(lemmasOf(source, "M").map((lemma) => lemma.name)).toEqual(Object.keys(LEMMAS).map((name) => `M.Map.lemma.${name}`));
  });

  test("goes beside the types, over an older one of bend-bridge's, never over the developer's own", () => {
    const filesWith = (there: Record<string, string>): Files => ({ read: (p) => new Map(Object.entries({ [MAP_BEND_PATH]: source, ...there })).get(p), write: () => undefined, remove: () => undefined, identity: (p) => p, real: (p) => p, passing: (p) => p });
    const placed = (there: Record<string, string>) => libraryFile(filesWith(there), bendLibrary("maps"), "/app/bend/types.bend");
    for (const there of [{}, { "/app/bend/map.bend": "# bend-bridge Map: older\n" }]) expect(placed(there)).toEqual({ path: "/app/bend/map.bend", text: source });
    expect(placed({ "/app/bend/map.bend": "type MyMap:\n" })).toEqual({ path: "/app/bend/map.bend", taken: "a file of your own is there (bend-bridge's map.bend starts with `# bend-bridge Map:`)" });
  });

  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
  test.each(["--check-only", "--verdict"])("every law is proven under %s", async (flag) => {
    const { ok, out } = await bend.run([basename(MAP_BEND_PATH), flag], dirname(MAP_BEND_PATH));
    expect(out.split("\n", 1)[0]).toBe("ALL PROOFS CHECK");
    expect(ok).toBe(true);
  }, { timeout: 600_000 });
});
