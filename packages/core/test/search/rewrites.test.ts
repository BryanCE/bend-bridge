// Rewrites: a goal Bend refuses is rewritten with a lemma, or with a law found before this one.
import { describe, expect, test } from "bun:test";
import type { BendLaw } from "../../src/index.ts";
import { amountIsKept, at, gate, law, LIMIT, natLemmas, op, ownOf, PROVEN, refundedIsFinal, search, stepsWith, STRING, stringLemmas, T, v, writtenModule } from "./fixtures.ts";

test.concurrent.each([["after", [refundedIsFinal, amountIsKept]], ["before", [amountIsKept, refundedIsFinal]]])("a law listed %s the one it needs is found, and written after it", async (_, laws) => {
  const { found, open, printed } = await search(laws);
  expect(open).toEqual([]);
  expect(found.map((f) => f.law.name)).toEqual(["refunded_is_final", "amount_is_kept"]);
  expect(stepsWith(found[1]!.body, "L.refunded_is_final")).toBe(1);
  expect(found[1]!.how.uses).toEqual(["L.refunded_is_final"]);
  expect(printed).toEqual(["L.refunded_is_final"]);
  expect(await gate(laws, found)).toBe(PROVEN);
}, T);

test.concurrent("a string joined with an empty one is itself, by the lemma that says so", async () => {
  const l = law("nothing_more_to_say", { title: STRING }, op("string.concat", v("title"), { v: "lit", k: STRING, value: "", at }), v("title"), [], STRING);
  const { found, open } = await search([l], LIMIT, undefined, stringLemmas);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => f.how)).toEqual([{ method: "computation", on: [], uses: ["S.String.lemma.append_empty"] }]);
  expect(await gate([l], found)).toBe(PROVEN);
}, T);

describe("by rewriting with a lemma", () => {
  // `const over = amount > limit; if (over) return large; return small;` lowers to a helper def that takes the Bool.
  const module = writtenModule(`import Base
import ./types.bend as T

def tier.over(over: Bool) -> T.Size:
  match over:
    case True{}: T.Large{}
    case False{}: T.Small{}

def tier(amount: Nat, limit: Nat) -> T.Size:
  tier.over(Nat.is_gt(amount, limit))

def tier_unless(vip: Bool, amount: Nat, limit: Nat) -> T.Size:
  match vip:
    case True{}: T.Small{}
    case False{}: tier(amount, limit)

def tier_of(state: T.PaymentState) -> T.Size:
  match state:
    case T.Pending{}: T.Small{}
    case T.Paid{+cents}: tier(cents, cents)
    case T.Refunded{cents}: T.Small{}
    case T.Failed{}: T.Small{}

def tier_either(a: Nat, b: Nat, c: Nat, d: Nat) -> T.Size:
  tier.over(Bool.or(Nat.is_gt(a, b), Nat.is_gt(c, d)))
`);
  const nats = (...params: string[]) => params.map((name) => ({ name, type: "Nat" }));
  const small = (name: string, params: BendLaw["params"], fn: string, ...args: string[]): BendLaw =>
    ({ doc: [], name, params, given: [], lhs: { t: "call", fn: `P.${fn}`, args: args.map((text) => ({ t: "lit", text })) }, rhs: { t: "ctor", ctor: "T.Small", args: [] }, type: "T.Size" });
  const atLimit = small("at_limit", nats("a"), "tier", "a", "a");
  // Induction doesn't settle a product against itself: the law on the smaller value is about another product.
  const total = "Nat.mul(q, p)";
  const totalAtLimit = small("total_at_limit", nats("q", "p"), "tier", total, total);
  const vipAtLimit = small("vip_at_limit", [{ name: "vip", type: "Bool" }, ...nats("q", "p")], "tier_unless", "vip", total, total);
  const everyState = small("every_state", [{ name: "s", type: "T.PaymentState" }], "tier_of", "s");
  const eitherAtLimit = small("either_at_limit", nats("a", "b"), "tier_either", "a", "a", "b", "b");
  const find = (laws: readonly BendLaw[], lemmas = natLemmas) => search(laws, LIMIT, module, lemmas);
  const laws = [atLimit, totalAtLimit, vipAtLimit, everyState, eitherAtLimit];
  let searched: ReturnType<typeof find> | undefined;
  /** The one search over every law here, run by the first test that needs it. */
  const all = () => (searched ??= find(laws));
  const bodyOf = async (law: BendLaw): Promise<readonly string[] | undefined> => (await all()).found.find((f) => f.law === law)?.body;
  /** The step that rewrites `of > of`, the goal's whole argument to `tier.over`. */
  const step = (of: string): string => `%Equal.sym(Bool, Cmp.is_gt(Nat.cmp(${of}, ${of})), False{}, N.Nat.lemma.gt_self(${of})) : {P.tier.over(_) == T.Small{} : T.Size}`;

  test.concurrent("a value at its own limit is found by induction, before any lemma is tried", async () => {
    const { found, printed } = await find([atLimit]);
    expect(found.map((f) => f.body)).toEqual([["  match a:", "    case Zero{}: {==}", "    case Succ{a_pred}: L.at_limit(a_pred)"]]);
    expect(printed).toEqual([]);
  }, T);

  test.concurrent("every law here is found, and each lemma is printed at most once over all of them", async () => {
    const { refuted, open, printed } = await all();
    expect(refuted).toEqual([]);
    expect(open).toEqual([]);
    expect(printed).toContain("N.Nat.lemma.gt_self");
    expect(printed).toEqual([...new Set(printed)]);
  }, T);

  test.concurrent("a total at its own limit takes one rewrite, and stays open without the lemma", async () => {
    expect(await bodyOf(totalAtLimit)).toEqual([`  ${step(total)}`, "  {==}"]);
    expect((await find([totalAtLimit], natLemmas.filter((l) => l.name === "N.Nat.lemma.not_not"))).open.map((r) => r.law)).toEqual([totalAtLimit]);
  }, T);

  test.concurrent("one arm of a split rewrites, the others compute", async () => {
    expect(await bodyOf(vipAtLimit)).toEqual(["  match vip:", "    case True{}: {==}", "    case False{}:", `      ${step(total)}`, "      {==}"]);
    expect(await bodyOf(everyState)).toEqual(["  match s:", "    case T.Pending{}: {==}", "    case T.Paid{+s_amountCents}:", `      ${step("s_amountCents")}`, "      {==}", "    case T.Refunded{+s_amountCents}: {==}", "    case T.Failed{}: {==}"]);
  }, T);

  test.concurrent("a stuck term on the right is rewritten there, once the left side has had its turn", async () => {
    const l: BendLaw = { ...totalAtLimit, name: "limit_at_total", lhs: totalAtLimit.rhs, rhs: totalAtLimit.lhs };
    const { found, open } = await find([l], natLemmas.filter((x) => x.name === "N.Nat.lemma.gt_self"));
    expect(open).toEqual([]);
    expect(found[0]!.body).toEqual([`  %Equal.sym(Bool, Cmp.is_gt(Nat.cmp(${total}, ${total})), False{}, N.Nat.lemma.gt_self(${total})) : {T.Small{} == P.tier.over(_) : T.Size}`, "  {==}"]);
    expect(await gate([l], found, module)).toBe(PROVEN);
  }, T);

  test.concurrent("two rewrites in a row, with one lemma, which how the proof goes names once", async () => {
    expect((await bodyOf(eitherAtLimit))?.filter((line) => line.includes("gt_self"))).toHaveLength(2);
    expect((await all()).found.find((f) => f.law === eitherAtLimit)?.how.uses).toEqual(["N.Nat.lemma.gt_self"]);
  }, T);

  test.concurrent("how a proof with two rewrites goes names both lemmas, in the order the proof has them", async () => {
    const l = small("neither_over", nats("q", "p"), "tier_either", total, total, "0n", "p");
    const { found, open } = await find([l]);
    expect(open).toEqual([]);
    expect(found.map((f) => f.how)).toEqual([{ method: "computation", on: [], uses: ["N.Nat.lemma.gt_self", "N.Nat.lemma.zero_gt"] }]);
  }, T);

  test.concurrent("a lemma that applies and doesn't close the goal gives way to the next one that applies to the same goal", async () => {
    const l: BendLaw = { doc: [], name: "less_is_no_more", params: nats("a", "b"), given: [], lhs: { t: "lit", text: "Nat.is_le(Nat.sub(a, b), a)" }, rhs: { t: "lit", text: "True{}" }, type: "Bool" };
    const { found, open } = await find([l]);
    expect(open).toEqual([]);
    expect(found.map((f) => f.how)).toEqual([{ method: "computation", on: [], uses: ["N.Nat.lemma.sub_le"] }]);
  }, T);

  test.concurrent("a false law stays open", async () => {
    const l = small("always_small", nats("a", "b"), "tier", "a", "b");
    const { found, open, attempts } = await find([l]);
    expect(ownOf(found)).toEqual([]);
    expect(open.map((r) => r.law)).toEqual([l]);
    // A turn for the law and one for each of at most three helper laws: `tier` waits on `a > b`, which gets one.
    expect(attempts).toBeLessThanOrEqual(LIMIT * 4);
  }, T);

  test.concurrent("the proofs check in the files the gate reads, also with --verdict", async () => {
    const { found } = await all();
    expect(await gate(laws, found, module)).toBe(PROVEN);
  }, T);
});
