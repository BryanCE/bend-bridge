// The List lemma library: Bend proves every law in list.bend, and every law the proof search rewrites with is there.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname } from "node:path";
import { bendLibrary, lemmasOf, libraryFile, shippedPath } from "../src/index.ts";
import { nodeBend, type Files } from "../src/host.ts";

const LIST_BEND_PATH = shippedPath(bendLibrary("lists"));

/** Each lemma's name after `List.lemma.`, with what it states. */
const LEMMAS: Readonly<Record<string, string>> = {
  append_nil: "List.append(&2, A, xs, Nil{}) == xs : List<&2, A>",
  append_assoc: "List.append(&2, A, List.append(&2, A, xs, ys), zs) == List.append(&2, A, xs, List.append(&2, A, ys, zs)) : List<&2, A>",
  length_append: "List.length(&2, A, List.append(&2, A, xs, ys)) == Nat.add(List.length(&2, A, xs), List.length(&2, A, ys)) : Nat",
  append_has_items: "Cmp.is_gt(Nat.cmp(List.length(&2, A, List.append(&2, A, xs, Con{x, ys})), 0n)) == True{} : Bool",
  drop_zero: "List.drop(&2, A, xs, 0n) == xs : List<&2, A>",
  take_zero: "List.take(&2, A, xs, 0n) == Nil{} : List<&2, A>",
  take_append_drop: "List.append(&2, A, List.take(&2, A, xs, n), List.drop(&2, A, xs, n)) == xs : List<&2, A>",
  length_take: "List.length(&2, A, List.take(&2, A, xs, n)) == Nat.min(n, List.length(&2, A, xs)) : Nat",
  length_drop: "List.length(&2, A, List.drop(&2, A, xs, n)) == Nat.sub(List.length(&2, A, xs), n) : Nat",
  take_length: "List.take(&2, A, xs, List.length(&2, A, xs)) == xs : List<&2, A>",
  drop_length: "List.drop(&2, A, xs, List.length(&2, A, xs)) == Nil{} : List<&2, A>",
  take_append_length: "List.take(&2, A, List.append(&2, A, xs, ys), List.length(&2, A, xs)) == xs : List<&2, A>",
  drop_append_length: "List.drop(&2, A, List.append(&2, A, xs, ys), List.length(&2, A, xs)) == ys : List<&2, A>",
  get_length: "List.get(&2, A, xs, List.length(&2, A, xs)) == None{} : Maybe<&2, A>",
  get_append_length: "List.get(&2, A, List.append(&2, A, xs, Con{x, ys}), List.length(&2, A, xs)) == Some{x} : Maybe<&2, A>",
  get_append_left: "List.get(&2, A, List.append(&2, A, xs, ys), i) == List.get(&2, A, xs, i) : Maybe<&2, A>",
  get_last: "List.get(&2, A, Con{h, t}, List.length(&2, A, t)) == Some{List.last.go(&2, A, t, h)} : Maybe<&2, A>",
  take_append_last: "List.append(&2, A, List.take(&2, A, Con{h, t}, List.length(&2, A, t)), Con{List.last.go(&2, A, t, h), Nil{}}) == Con{h, t} : List<&2, A>",
  reverse_reverse: "List.reverse(&2, A, List.reverse(&2, A, xs)) == xs : List<&2, A>",
  length_reverse: "List.length(&2, A, List.reverse(&2, A, xs)) == List.length(&2, A, xs) : Nat",
  reverse_append: "List.reverse(&2, A, List.append(&2, A, xs, ys)) == List.append(&2, A, List.reverse(&2, A, ys), List.reverse(&2, A, xs)) : List<&2, A>",
};

describe("list.bend", () => {
  const source = readFileSync(LIST_BEND_PATH, "utf8");

  test.each(Object.entries(LEMMAS))("states List.lemma.%s, for items of any type", (name, statement) => {
    const law = source.split("\n\n").find((block) => block.startsWith(`law List.lemma.${name}:\n  for -A: Data\n`));
    expect(law?.split("\n").at(-1)?.trim()).toBe(`{${statement}}`);
  });

  test("lemmasOf lists every lemma, and none of the steps of their proofs", () => {
    expect(lemmasOf(source, "Li").map((lemma) => lemma.name)).toEqual(Object.keys(LEMMAS).map((name) => `Li.List.lemma.${name}`));
  });

  test("goes beside the types, over an older one of bend-bridge's, never over the developer's own", () => {
    const filesWith = (there: Record<string, string>): Files => ({ read: (p) => new Map(Object.entries({ [LIST_BEND_PATH]: source, ...there })).get(p), write: () => undefined, remove: () => undefined, identity: (p) => p, real: (p) => p, passing: (p) => p });
    const placed = (there: Record<string, string>) => libraryFile(filesWith(there), bendLibrary("lists"), "/app/bend/types.bend");
    for (const there of [{}, { "/app/bend/list.bend": "# bend-bridge List: older\n" }]) expect(placed(there)).toEqual({ path: "/app/bend/list.bend", text: source });
    expect(placed({ "/app/bend/list.bend": "type MyList:\n" })).toEqual({ path: "/app/bend/list.bend", taken: "a file of your own is there (bend-bridge's list.bend starts with `# bend-bridge List:`)" });
  });

  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
  test.each(["--check-only", "--verdict"])("every law is proven under %s", async (flag) => {
    const { ok, out } = await bend.run([basename(LIST_BEND_PATH), flag], dirname(LIST_BEND_PATH));
    expect(out.split("\n", 1)[0]).toBe("ALL PROOFS CHECK");
    expect(ok).toBe(true);
  }, { timeout: 600_000 });
});
