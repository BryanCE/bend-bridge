// Laws about a list with its newest item last: put at the end, read from there and cut off, found with the list lemmas about a list's own length.
import { expect, test } from "bun:test";
import { emitTranslatedModule, lowerFunctions, lowerLaws, type HostFn, type K, type Value } from "../../src/index.ts";
import { at, CARD, CARDS, decls, gate, LIMIT, listLemmas, lit, NAT, natLemmas, o, of, op, PROVEN, search, T, v } from "./fixtures.ts";

const MAYBE_CARD: K = { k: "maybe", inner: CARD, style: "undefined" };
const [xs, x] = [v("xs"), v("x")];
const one = lit(NAT, 1);
const length: Value = { v: "over", how: "count", list: xs, k: CARD, at };
const fnOf = (name: string, params: HostFn["params"], ret: K, body: HostFn["body"]): HostFn => ({ id: `history.ts#${name}`, name, doc: [], at, params, ret, body });
/** `if (xs.length > 0) return some; return none;` */
const unlessEmpty = (some: Value, none: Value): HostFn["body"] => [
  { s: "if", cond: op("nat.gt", length, lit(NAT, 0)), yes: [{ s: "return", value: some, at }], no: [], at },
  { s: "return", value: none, at },
];
const LIST = { name: "xs", k: CARDS };
const ITEM = { name: "x", k: CARD };
// `return [...xs, x];`
const push = fnOf("push", [LIST, ITEM], CARDS, [{ s: "return", value: { v: "join", k: CARD, parts: [xs, { v: "list", k: CARD, items: [x], at }], at }, at }]);
// `if (xs.length > 0) return xs[xs.length - 1]; return undefined;`
const last = fnOf("last", [LIST], MAYBE_CARD, unlessEmpty({ v: "at", list: xs, index: op("nat.sub", length, one), at }, { v: "none", k: MAYBE_CARD, at }));
// `if (xs.length > 0) return xs.slice(0, xs.length - 1); return xs;`
const init = fnOf("init", [LIST], CARDS, unlessEmpty({ v: "slice", list: xs, from: lit(NAT, 0), to: op("nat.sub", length, one), at }, xs));

const fns = [push, last, init];
const names = (id: string) => fns.find((f) => f.id === id)?.name;
const sigs = new Map(fns.map((f) => [f.id, { params: f.params.map((p) => p.k), ret: f.ret }]));
const lowered = lowerFunctions(fns, decls, names);
const module = emitTranslatedModule(lowered.defs, "history.ts", o);

test.concurrent.each([
  { name: "the last item of a list with one put at the end is that one", law: "last_of_push", k: MAYBE_CARD, lhs: of(last, of(push, xs, x)), rhs: { v: "some", value: x, k: MAYBE_CARD, at } as const, uses: "get_append_length" },
  { name: "a list with one put at the end, without its last item, is the list", law: "init_of_push", k: CARDS, lhs: of(init, of(push, xs, x)), rhs: xs, uses: "take_append_length" },
])("$name: found", async ({ law, k, lhs, rhs, uses }) => {
  const { laws, problems } = lowerLaws([{ name: law, doc: [], at, k, params: [LIST, ITEM], given: [], lhs, rhs }], sigs, decls, names);
  expect([lowered.problems, problems]).toEqual([[], []]);
  const { found, open, refuted } = await search(laws, LIMIT, module, [...natLemmas, ...listLemmas]);
  expect(open.map((l) => l.output)).toEqual([]);
  expect(refuted).toEqual([]);
  expect(found.flatMap((f) => f.how.uses)).toContain(`E.List.lemma.${uses}`);
  expect(await gate(laws, found, module)).toBe(PROVEN);
}, T);
