// Laws stuck on a record inside a record: the inner one is opened below the split of the outer.
import { expect, test } from "bun:test";
import type { Value } from "../../src/index.ts";
import { at, BOOL, field, gate, lawWithDefs, LIMIT, lit, moveTo, NAT, natLemmas, of, PANEL, PROVEN, sameCity, search, STRING, stringLemmas, T, USER, v } from "./fixtures.ts";

const user = v("user");
const moved = (to: string): Value => of(moveTo, user, v(to));
const read = (from: Value, name: string): Value => ({ v: "field", of: from, field: name, at });
const oneMove = { user: USER, city: STRING };

test.concurrent.each([
  { name: "moving keeps the name", ...lawWithDefs("moving_keeps_the_name", oneMove, read(moved("city"), "name"), field("user", "name"), [], STRING), uses: [] },
  { name: "moving sets the city", ...lawWithDefs("moving_sets_the_city", oneMove, read(read(moved("city"), "address"), "city"), v("city"), [], STRING), uses: [] },
  { name: "the last move wins", ...lawWithDefs("last_move_wins", { user: USER, a: STRING, b: STRING }, of(moveTo, moved("a"), v("b")), moved("b"), [], USER), uses: [] },
  { name: "a user lives in their own city", ...lawWithDefs("same_city_as_self", { user: USER }, of(sameCity, user, user), lit(BOOL, true), [], BOOL), uses: ["S.String.lemma.eq_self"] },
])("$name", async ({ l, module, uses }) => {
  const { found, open } = await search([l], LIMIT, module, [...natLemmas, ...stringLemmas]);
  expect(open).toEqual([]);
  expect(found.map((f) => f.how)).toEqual([{ method: "cases", on: ["user", "user.address"], uses }]);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent("opening a record isn't one of the three splits an arm may have", async () => {
  // `p.flags.a ? 1 : p.flags.b ? 1 : p.flags.c ? 1 : 1`
  const one = lit(NAT, 1);
  const chosen = ["a", "b", "c"].reduceRight<Value>((rest, flag) => ({ v: "pick", cond: read(field("panel", "flags"), flag), yes: one, no: rest, at }), one);
  const { l, module } = lawWithDefs("three_nested_flags", { panel: PANEL }, chosen, one, [], NAT);
  expect((await search([l], LIMIT, module)).found.map((f) => f.how.on)).toEqual([["panel", "panel.flags", "panel.flags.a", "panel.flags.b", "panel.flags.c"]]);
}, T);
