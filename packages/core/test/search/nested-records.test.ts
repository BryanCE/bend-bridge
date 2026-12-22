// Laws stuck on a record inside a record: the inner one is opened below the split of the outer.
import { expect, test } from "bun:test";
import type { Value } from "../../src/index.ts";
import { at, BOOL, field, gate, lawWithDefs, LIMIT, lit, moveTo, natLemmas, of, PROVEN, sameCity, search, STRING, T, USER, v } from "./fixtures.ts";

const user = v("user");
const moved = (to: string): Value => of(moveTo, user, v(to));
const read = (from: Value, name: string): Value => ({ v: "field", of: from, field: name, at });
const oneMove = { user: USER, city: STRING };

test.each([
  { name: "moving keeps the name", ...lawWithDefs("moving_keeps_the_name", oneMove, read(moved("city"), "name"), field("user", "name"), [], STRING) },
  { name: "moving sets the city", ...lawWithDefs("moving_sets_the_city", oneMove, read(read(moved("city"), "address"), "city"), v("city"), [], STRING) },
  { name: "the last move wins", ...lawWithDefs("last_move_wins", { user: USER, a: STRING, b: STRING }, of(moveTo, moved("a"), v("b")), moved("b"), [], USER) },
  { name: "a user lives in their own city", ...lawWithDefs("same_city_as_self", { user: USER }, of(sameCity, user, user), lit(BOOL, true), [], BOOL) },
])("$name", ({ l, module }) => {
  const tried: string[] = [];
  const { found, open } = search([l], LIMIT, module, natLemmas, undefined, tried);
  if (process.env.DBG) { console.log(tried.join("\n---\n")); console.log(open[0]?.output); console.log(found[0]?.body.join("\n"), found[0]?.how); }
  expect(open).toEqual([]);
  expect(found.map((f) => f.how)).toEqual([{ method: "cases", on: ["user", "user.address"], uses: [] }]);
  expect(gate([l], found, module)).toBe(PROVEN);
}, T);
