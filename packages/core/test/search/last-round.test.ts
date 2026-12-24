// What a law that nothing else finds gets in its last round, and the lemmas and splits that go with it. Each law is beside a false one of the same shape, which must stay open.
import { describe, expect, test } from "bun:test";
import { printExpr } from "../../src/bend-term.ts";
import type { K, Stmt, Value } from "../../src/index.ts";
import { appOf, at, BOOL, fnOf, gate, ifReturns, listLemmas, lit, local, NAT, natLemmas, NATS, of, op, OPEN_TURNS, ownOf, PROVEN, ret, search, set, STRING, stringLemmas, T, v, when } from "./fixtures.ts";

/** As many attempts as the build gives a law. */
const LIMIT = 40;
const STRINGS: K = { k: "array", item: STRING };
const GRID: K = { k: "array", item: NATS };
const MAYBE_NAT: K = { k: "maybe", inner: NAT, style: "undefined" };
const text = (value: string): Value => ({ v: "lit", k: STRING, value, at });
const [yes, no, zero] = [lit(BOOL, true), lit(BOOL, false), lit(NAT, 0)];
const lengthOf = (word: Value): Value => op("string.length", word);
/** `<list>.length`, of a list of numbers. */
const width = (list: Value): Value => ({ v: "over", how: "count", list, k: NAT, at });
const each = (item: string, k: K, list: string, body: Stmt): Stmt => ({ s: "each", item, k, list: v(list), body: [body], at });
const linesWhere = (body: Value): Value => ({ v: "over", how: "filter", list: v("lines"), item: "line", k: STRING, body, at });
/** `<list>.some((<item>) => <body>)`. */
const some = (list: Value, item: string, body: Value): Value => ({ v: "over", how: "some", list, item, k: STRING, body, at });
/** `<list>.includes(<sought>)`. */
const includes = (list: Value, sought: Value): Value => some(list, "string", op("string.eq", v("string"), sought));

// `let best = 0; for (const word of words) { if (word.length > best) best = word.length; } return best;`
const longest = fnOf("longest", { words: STRINGS }, NAT, local("best", NAT, zero),
  each("word", STRING, "words", { s: "if", cond: op("nat.gt", lengthOf(v("word")), v("best")), yes: [set("best", lengthOf(v("word")))], no: [], at }), ret(v("best")));
// `let best = 0; for (const word of words) best = word.length; return best;`
const lastLength = fnOf("lastLength", { words: STRINGS }, NAT, local("best", NAT, zero), each("word", STRING, "words", set("best", lengthOf(v("word")))), ret(v("best")));
// `let width = 0; for (const row of grid) width = Math.max(width, row.length); return width;`
const widest = fnOf("widest", { grid: GRID }, NAT, local("width", NAT, zero), each("row", NATS, "grid", set("width", op("nat.max", v("width"), width(v("row"))))), ret(v("width")));
// `return lines.filter((line) => line.trim() !== "");`
const nonEmpty = fnOf("nonEmpty", { lines: STRINGS }, STRINGS, ret(linesWhere(op("bool.not", op("string.eq", op("string.trim", v("line")), text(""))))));
// `return line.trimStart().startsWith("#");`
const isComment = fnOf("isComment", { line: STRING }, BOOL, ret(op("string.starts_with", op("string.trim_start", v("line")), text("#"))));
// `return lines.filter((line) => !isComment(line));`
const withoutComments = fnOf("withoutComments", { lines: STRINGS }, STRINGS, ret(linesWhere(op("bool.not", of(isComment, v("line"))))));
const isBlank = op("string.eq", v("clean"), text(""));
/** `const clean = tag.trim(); if (<skips>) return tags; return [...tags, clean];` */
const adds = (name: string, skips: Value) => fnOf(name, { tags: STRINGS, tag: STRING }, STRINGS, local("clean", STRING, op("string.trim", v("tag"))), ifReturns(skips, v("tags")),
  ret({ v: "join", k: STRING, parts: [v("tags"), { v: "list", k: STRING, items: [v("clean")], at }], at }));
const addTag = adds("addTag", op("bool.or", isBlank, includes(v("tags"), v("clean"))));
const pushTag = adds("pushTag", isBlank);

const { lowered, lawWithDefs } = appOf([longest, lastLength, widest, nonEmpty, isComment, withoutComments, addTag, pushTag]);
const lemmas = [...natLemmas, ...stringLemmas, ...listLemmas];

/** `<fn>([word, ...rest]) >= word.length`. */
const startsAtTheFirst = (fn: typeof longest): Value =>
  op("nat.ge", of(fn, { v: "join", k: STRING, parts: [{ v: "list", k: STRING, items: [v("word")], at }, v("rest")], at }), lengthOf(v("word")));
/** `grid[y]?.length ?? 0`. */
const widthAt = when(when({ v: "at", list: v("grid"), index: v("y"), at }, "row", { v: "some", value: width(v("row")), k: MAYBE_NAT, at }, { v: "none", k: MAYBE_NAT, at }), "n", v("n"), zero);
const twice = (add: typeof addTag): readonly [Value, Value] => [of(add, of(add, v("tags"), v("tag")), v("tag")), of(add, v("tags"), v("tag"))];
const words = { word: STRING, rest: STRINGS };
const grid = { grid: GRID, y: NAT };
const lines = { lines: STRINGS };
const tags = { tags: STRINGS, tag: STRING };
const kept = of(withoutComments, v("lines"));

test("every function here is translated", () => {
  expect(lowered.problems).toEqual([]);
});

describe("found, with helper laws that say", () => {
  test.concurrent.each([
    {
      name: "that a loop never gives less than it starts from", ...lawWithDefs("the_longest_is_at_least_the_first", words, startsAtTheFirst(longest), yes, [], BOOL),
      says: "Cmp.is_le(Nat.cmp(best, P.longest.for_word(words, best)))",
    },
    {
      name: "the goal for any start of the loop, whose next round is inside a longer left side", ...lawWithDefs("no_row_is_wider_than_the_widest", grid, op("nat.le", widthAt, of(widest, v("grid"))), yes, [], BOOL),
      says: "Cmp.is_le(Nat.cmp(width, P.widest.for_row(grid, width)))",
    },
    {
      name: "that a list with an item put at its end always has it", ...lawWithDefs("adding_twice_is_adding_once", tags, ...twice(addTag), [], STRINGS),
      says: "P.addTag.some_string(List.append(&2, String, tags, [v]), v, Unit{})",
    },
  ])("$name", async ({ l, module, says }) => {
    const { found, open } = await search([l], LIMIT, module, lemmas);
    expect(open.map((o) => o.output)).toEqual([]);
    expect(found.at(-1)?.law).toEqual(l);
    expect(found.map((f) => printExpr(f.law.lhs))).toContain(says);
    expect(await gate([l], found, module)).toBe(PROVEN);
  }, T);
});

test.concurrent.each([
  { name: "a string is split where a condition compares it with an empty one", ...lawWithDefs("no_blank_line_is_kept", lines, includes(of(nonEmpty, v("lines")), text("")), no, [], BOOL) },
  { name: "a condition is split below what a filter keeps", ...lawWithDefs("no_comment_is_kept", lines, some(kept, "line", of(isComment, v("line"))), no, [], BOOL) },
])("found: $name", async ({ l, module }) => {
  const { found, open } = await search([l], LIMIT, module, lemmas);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => f.law.name)).toEqual([`${l.name}.helper1`, l.name]);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent.each([
  // The last word may be shorter.
  { name: "a loop that may lower what it starts from", ...lawWithDefs("the_last_is_at_least_the_first", words, startsAtTheFirst(lastLength), yes, [], BOOL) },
  { name: "a row at least as wide as the widest", ...lawWithDefs("every_row_is_the_widest", grid, op("nat.ge", widthAt, of(widest, v("grid"))), yes, [], BOOL) },
  { name: "a string a filter may keep", ...lawWithDefs("no_a_is_kept", lines, includes(of(nonEmpty, v("lines")), text("a")), no, [], BOOL) },
  { name: "a condition that holds of all a filter keeps", ...lawWithDefs("only_comments_are_kept", lines, some(kept, "line", op("bool.not", of(isComment, v("line")))), no, [], BOOL) },
  { name: "an item put at the end twice", ...lawWithDefs("pushing_twice_is_pushing_once", tags, ...twice(pushTag), [], STRINGS) },
])("a false law about $name isn't found, inside the limit of its turns", async ({ l, module }) => {
  const { found, open, refuted, attempts } = await search([l], LIMIT, module, lemmas);
  expect(ownOf(found)).toEqual([]);
  expect([...open, ...refuted].map((x) => x.law)).toEqual([l]);
  expect(attempts).toBeLessThanOrEqual(LIMIT * OPEN_TURNS);
}, T);
