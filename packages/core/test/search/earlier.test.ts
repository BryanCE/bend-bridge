// The proofs of an earlier search: each is tried first, and what they are read back from.
import { describe, expect, test } from "bun:test";
import { emitFoundProofs, readFoundProofs, type BendLaw, type FoundProof } from "../../src/index.ts";
import { contextOf } from "../../src/search/context.ts";
import { reuseEarlier } from "../../src/search/earlier.ts";
import { after, amountIsKept, computed, decls, EVENT, EVENTS, firstPayWins, gate, law, LIMIT, madeUp, NAT, o, of, paid, PROVEN, refund, refunded, refundReturns, replay, search, T, v } from "./fixtures.ts";

const refundable = law("paid_stays_refundable", { n: NAT, e: EVENT }, after(after(paid(v("n")), v("e")), refund), refunded(v("n")));
/** The found proofs file of `found`, and the proofs read back from it. */
const fileOf = (found: readonly FoundProof[]): string => emitFoundProofs(found, "./payments-laws.bend", "./payments-ts.bend", o);
const readBack = (found: readonly FoundProof[]) => readFoundProofs(fileOf(found));
const again = (laws: readonly BendLaw[], earlier: ReadonlyMap<string, FoundProof>) => search(laws, LIMIT, undefined, [], earlier);

test.concurrent("a law whose earlier proof still holds costs one attempt, and keeps how it goes", async () => {
  const { found } = await search([refundable]);
  expect((await again([refundable], readBack(found)))).toEqual({ found, reused: 1, refuted: [], open: [], attempts: 1, printed: [] });
}, T);

test.concurrent("a helper law and the law that uses it are checked as one, and neither is searched for", async () => {
  const refundedStays = law("refunded_stays", { events: EVENTS, n: NAT }, of(replay, v("events"), refunded(v("n"))), refunded(v("n")));
  const { found } = await search([amountIsKept]);
  expect(found.map((f) => f.helps?.name)).toEqual(["amount_is_kept", undefined]);
  const next = await again([refundedStays, amountIsKept], readBack(found));
  expect(next.found.slice(0, 2).map(({ law: { name }, body, how, helps }) => ({ name, body, how, helps }))).toEqual(found.map(({ law: { name }, body, how, helps }) => ({ name, body, how, helps })));
  expect(next.reused).toBe(1);
  expect(next.open).toEqual([]);
  expect(await gate([refundedStays, amountIsKept], next.found)).toBe(PROVEN);
  expect((await again([amountIsKept], readBack(found))).attempts).toBe(1);
}, T);

test.concurrent("an earlier proof Bend refuses falls back to the search, one attempt later", async () => {
  const { found, attempts } = await search([refundable]);
  const refused = new Map([[refundable.name, { law: refundable, body: ["  {==}"], how: computed }]]);
  expect(await again([refundable], refused)).toEqual({ found, reused: 0, refuted: [], open: [], attempts: attempts + 1, printed: [] });
}, T);

test.concurrent("the earlier proof of a law that says something else now isn't tried, and a new doc changes nothing", async () => {
  const { found } = await search([refundReturns]);
  const changed = { ...firstPayWins, name: refundReturns.name };
  const { reused, attempts } = await again([changed], readBack(found));
  expect([reused, attempts]).toEqual([0, 1]);
  const documented = { ...refundReturns, doc: ["Now with a doc."] };
  expect((await again([documented], readBack(found)))).toMatchObject({ found: [{ law: documented }], reused: 1, attempts: 1 });
}, T);

test.concurrent("a file that has no proof lines, or one that can't be read, gives no earlier proofs", () => {
  const file = fileOf([{ law: firstPayWins, body: ["  {==}"], how: computed }, { law: refundReturns, body: ["  {==}"], how: computed }]);
  expect([...readFoundProofs(file).keys()]).toEqual([firstPayWins.name, refundReturns.name]);
  expect([...readFoundProofs(file.replaceAll("\n", "\r\n")).keys()]).toEqual([firstPayWins.name, refundReturns.name]);
  const broken = [
    "",
    file.split("\n").filter((line) => !line.startsWith("# proof: ")).join("\n"),
    file.replace('"method":"computation"', '"method":"magic"'),
    file.replace('# proof: {', "# proof: "),
    file.replace("def L.first_pay_wins(a, b):", "def L.first_pay_wins(a):"),
    fileOf([{ law: firstPayWins, body: ["  {==}"], how: computed, helps: refundReturns }]).replace(/"helps":\{.*\}\}$/m, `"helps":"${refundReturns.name}"}`),
  ];
  for (const text of broken) expect(readFoundProofs(text).size).toBe(0);
});

test.concurrent("a helper law proven for a law that is still open is read back, with the law it was stated for", () => {
  const helper: FoundProof = { law: firstPayWins, body: ["  {==}"], how: computed, helps: refundReturns };
  const read = readBack([helper]).get(firstPayWins.name);
  expect(read).toMatchObject({ law: { name: firstPayWins.name }, body: helper.body, how: computed, helps: { name: refundReturns.name } });
  expect(fileOf(read ? [read] : [])).toBe(fileOf([helper]));
});

describe("checked in one go", () => {
  const laws = ["a", "b", "c", "d"].map((name): BendLaw => ({ ...refundReturns, name }));
  /** A proof of each law; the last uses the one before it. */
  const earlier = new Map(laws.map((l): [string, FoundProof] => [l.name, { law: l, body: ["  {==}"], how: l.name === "d" ? { ...computed, uses: ["L.c"] } : computed }]));
  /** Which proofs are kept where Bend refuses that of `bad`, naming it when `isNamed`, and how many proofs each question was about. */
  const kept = async (bad: string | undefined, isNamed: boolean) => {
    const asked: number[] = [];
    const checker = madeUp((l, _, proven) => {
      asked.push(proven.length + 1);
      if (![l, ...proven.map((p) => p.law)].some((x) => x.name === bad)) return undefined;
      return isNamed ? { kind: "mismatch", expected: "a", observed: "b", context: [], def: `L.${bad}`, line: 0 } : { kind: "other", text: "no" };
    });
    const input = { laws, decls, lemmas: [], earlier, checker, roles: new Map(), limit: LIMIT };
    const context = contextOf(input);
    const reused = await reuseEarlier(input, context);
    expect(context.found.map((f) => f.law.name)).toEqual([...reused].map((l) => l.name));
    return { kept: context.found.map((f) => f.law.name), asked };
  };

  test("proofs that all hold cost one check", async () => {
    expect(await kept(undefined, false)).toEqual({ kept: ["a", "b", "c", "d"], asked: [4] });
  });

  test("the one Bend names goes, with the one that uses it", async () => {
    expect(await kept("c", true)).toEqual({ kept: ["a", "b"], asked: [4, 2] });
  });

  test("one Bend doesn't name is found by halves", async () => {
    expect(await kept("c", false)).toEqual({ kept: ["a", "b"], asked: [4, 2, 3, 2] });
  });
});
