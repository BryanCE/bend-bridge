// Every app under examples/ builds from a fresh copy, and every one of its laws is proven but those listed here as open.
import { atMost } from "@bend-bridge/core";
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { buildBeside, REPO, workCopy } from "./helpers.ts";

/** True laws the proof search finds no proof for, by app. One that gets a proof fails this test until it is taken off. */
const OPEN: Readonly<Partial<Record<string, readonly string[]>>> = {
  history: ["undo_keeps_the_depth", "a_replay_has_one_past_for_each_edit", "a_replay_has_no_future"],
  notes: ["adding_twice_is_adding_once", "search_never_adds_notes", "searching_twice_is_searching_once", "pinned_never_outnumber_notes"],
  pages: ["a_clamped_page_is_inside", "clamping_twice_is_clamping_once", "minutes_stay_under_an_hour", "no_row_is_wider_than_the_widest"],
  tags: ["normalizing_a_plain_tag_twice_is_once"],
  text: ["no_blank_line_is_kept", "the_longest_is_at_least_the_first", "no_comment_is_kept"],
};

const apps = readdirSync(join(REPO, "examples"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
/** Each build runs several Bend checks at once, so few builds run side by side. */
const inTurn = atMost(3);

describe("every example builds, and only the laws listed as open have no proof", () => {
  // A build waits for its turn within this limit.
  test.concurrent.each(apps)("%s", async (app) => {
    const b = await inTurn(() => buildBeside(workCopy(`example-${app}`, app)));
    const open = OPEN[app];
    expect(b.out).toContain(open ? `bend-ts: bend-ts couldn't find a proof for: ${open.join(", ")}\n` : "bend-ts: done. ALL PROOFS CHECK");
    expect(b.code).toBe(open ? 1 : 0);
  }, 3_600_000);
});
