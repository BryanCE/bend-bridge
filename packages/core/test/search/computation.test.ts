// Computation and case splits: which candidates the search tries and in what order, and that the real Bend accepts what it finds,
// alone and through the three files the gate checks. The searches here ask the installed Bend, not the loaded checker.
import { describe, expect, test } from "bun:test";
import { emitAttempt, emitFoundProofs, emitLawStatements, emitProofsEntry, findProofs, openBendChecker, proveLaws, type BendLaw, type K } from "../../src/index.ts";
import { after, amountIsKept, BOOL, computed, decls, EVENT, files, firstPayWins, inputFor, isPaid, law, LIMIT, lowered, madeUp, NAT, natLemmas, NO_EARLIER, o, of, paid, pending, ref, refund, refunded, refundOf, refundReturns, search, searchInstalled, STATE, T, v, workspace } from "./fixtures.ts";
import { bend } from "../real-bend.ts";

/** Every body the search asks about for `l`, when Bend accepts none: a proof with one arm whole, and any other with its arms left open. */
const tried = async (l: BendLaw, limit = LIMIT): Promise<string[]> => {
  const bodies: string[] = [];
  const checker = madeUp((_, body) => {
    bodies.push(body.join("\n"));
    return { kind: "other", text: "no" };
  });
  await findProofs({ laws: [l], decls, lemmas: natLemmas, earlier: NO_EARLIER, checker, roles: new Map(), limit });
  return bodies;
};

describe("the candidates", () => {
  const same = (params: Record<string, K>) => law("same", params, pending, pending);

  test.concurrent("computation, then each parameter that can be split, then each pair, then induction, alone and with each other split, in parameter order", async () => {
    const l = same({ n: NAT, b: BOOL, s: STATE, e: EVENT });
    const splits = (await tried(l)).map((body) => [...new Set([...body.matchAll(/match (\w+):/g)].map((m) => m[1]))].join(" "));
    expect(splits).toEqual(["", "b", "s", "e", "b s", "b e", "s e", "n", "n b", "n s", "n e"]);
    expect(await tried(l)).toEqual((await tried(l)));
    expect((await tried(l))[1]).toBe(["  match b:", "    case True{}: ?TODO", "    case False{}: ?TODO"].join("\n"));
  });

  test.concurrent("a field's name never clashes with a parameter or a field bound outside it", async () => {
    expect((await tried(same({ s: STATE, s_amountCents: NAT })))[1]).toContain("case T.Paid{s_amountCents2}: ?TODO");
    expect((await tried(same({ p: ref("Span"), l: ref("Line") })))[3]).toBe(["  match p:", "    case T.Span{p_v0, p_v1}:", "      match l:", "        case T.Line{l_gift, l_qty}: {==}"].join("\n"));
  });

  test.concurrent("a split of more than 64 arms is skipped", async () => {
    expect((await tried(same({ x: ref("Nine"), y: ref("Nine"), b: BOOL }))).map((body) => body.split(/\{==\}|\?TODO/).length - 1)).toEqual([1, 9, 9, 2, 18, 18]);
  });

  test.concurrent("the search stops at the limit, for each law on its own", async () => {
    expect((await tried(same({ s: STATE, e: EVENT }), 2))).toHaveLength(2);
    let calls = 0;
    const { found, open } = await findProofs({ laws: [firstPayWins, refundReturns], decls, lemmas: [], earlier: NO_EARLIER, checker: madeUp(() => ({ kind: "other", text: `no ${++calls}` })), roles: new Map(), limit: 1 });
    expect(found).toEqual([]);
    expect(open).toEqual([{ law: firstPayWins, output: "no 1" }, { law: refundReturns, output: "no 2" }]);
  });
});

describe("with the bend binary", () => {
  test.concurrent("the payment laws are found by computation, in one attempt each", async () => {
    expect(lowered.problems).toEqual([]);
    for (const l of [firstPayWins, refundReturns]) expect(await searchInstalled([l], LIMIT, undefined, natLemmas)).toEqual({ found: [{ law: l, body: ["  {==}"], how: computed }], reused: 0, refuted: [], open: [], attempts: 1, printed: [] });
  }, T);

  test.concurrent("a law over every event is found by one split, when computation is stuck on the event", async () => {
    // step matches the state first and never looks at the event of a refunded payment, so this one only computes.
    const final = law("refunded_is_final", { n: NAT, e: EVENT }, after(refunded(v("n")), v("e")), refunded(v("n")));
    expect(await searchInstalled([final])).toEqual({ found: [{ law: final, body: ["  {==}"], how: computed }], reused: 0, refuted: [], open: [], attempts: 1, printed: [] });

    const refundable = law("paid_stays_refundable", { n: NAT, e: EVENT }, after(after(paid(v("n")), v("e")), refund), refunded(v("n")));
    const body = ["  match e:", "    case T.Pay{e_amountCents}: {==}", "    case T.Refund{}: {==}", "    case T.Decline{}: {==}"];
    expect(await searchInstalled([refundable])).toEqual({ found: [{ law: refundable, body, how: { method: "cases", on: ["e"], uses: [] } }], reused: 0, refuted: [], open: [], attempts: 3, printed: [] });
  }, T);

  test.concurrent("a law over every state and event is found by a split on both", async () => {
    const once = after(v("s"), v("e"));
    const r = await searchInstalled([law("twice_is_once", { s: STATE, e: EVENT }, after(once, v("e")), once)]);
    expect(r.open).toEqual([]);
    // `{==}`, the goals of a split on each and of one on both, and the whole proof.
    expect(r.attempts).toBe(5);
    expect(r.found[0]!.body.filter((line) => line.includes("match"))).toEqual(["  match s:", ...Array.from({ length: 4 }, () => "      match e:")]);
  }, T);

  test.concurrent("a search over the loaded checker finds what one over the installed Bend does, in as many questions", async () => {
    const laws = [firstPayWins, refundReturns, amountIsKept];
    expect(await search(laws)).toEqual(await searchInstalled(laws));
  }, T);

  test.concurrent("the installed Bend refuses the proof that showed a law false, with the same two sides", async () => {
    const l = law("refund_gives_pending", { state: STATE }, refundOf, pending, [of(isPaid, v("state"))]);
    const [refuted] = (await search([firstPayWins, l])).refuted;
    expect(refuted?.proven.map((p) => p.law)).toEqual([firstPayWins]);
    const answer = refuted && (await openBendChecker(inputFor([l])).check(l, refuted.body, refuted.proven));
    expect(answer).toMatchObject({ kind: "refused", outcome: { kind: "mismatch", expected: refuted?.left, observed: refuted?.right } });
  }, T);

  test.concurrent("booleans, records and tuples split the way Bend names them", async () => {
    const l = law("same", { b: BOOL, l: ref("Line"), p: ref("Span") }, pending, pending);
    const write = workspace();
    for (const body of (await tried(l))) {
      const r = await proveLaws(files, bend.run, write("attempt.bend", emitAttempt(l, body.replaceAll("?TODO", "{==}").split("\n"), "./payments-ts.bend", o)));
      expect(r.ok ? "" : `${body}\n${r.output}`).toBe("");
    }
  }, T);

  test.concurrent("the statements, the found proofs and the entry check together, also with --verdict", async () => {
    const laws = [firstPayWins, refundReturns];
    const { found } = await searchInstalled(laws);
    const write = workspace();
    write("payments-laws.bend", emitLawStatements(laws, "payments.laws.ts", "./payments-ts.bend", o));
    const entry = write("payments-entry.bend", emitProofsEntry("./payments-found.bend", undefined));
    const check = (proofs: typeof found) => {
      write("payments-found.bend", emitFoundProofs(proofs, "./payments-laws.bend", "./payments-ts.bend", o));
      return proveLaws(files, bend.run, entry, { verdict: true });
    };
    const all = await check(found);
    expect(all.ok ? all.status : all.output).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");

    // A law with no proof fails the entry, until the developer's own file proves it.
    expect((await check(found.slice(1))).ok).toBe(false);
    write("payments-proofs.bend", emitFoundProofs(found.slice(0, 1), "./payments-laws.bend", "./payments-ts.bend", o));
    write("payments-entry.bend", emitProofsEntry("./payments-found.bend", "./payments-proofs.bend"));
    const split = await proveLaws(files, bend.run, entry, { verdict: true });
    expect(split.ok ? "" : split.output).toBe("");
  }, T);
});
