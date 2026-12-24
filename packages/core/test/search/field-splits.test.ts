// Laws stuck on a variable or a field: it is split where the goal waits on it, a field below the split of its record.
import { expect, test } from "bun:test";
import type { Value } from "../../src/index.ts";
import { ACCOUNT, ACTION, at, BOOL, canInvite, CARD, computed, describeLabel, dropJob, field, FLAGS, gate, INVITE, isFlat, isRunning, LABEL, label, labelText, lawWithDefs, LIMIT, listLemmas, lit, make, MAYBE_ACCOUNT, MAYBE_COUPON, MAYBE_NAT, NAT, natLemmas, of, op, PROVEN, QUEUE, reduce, search, seatLimit, seatsOf, seatsOrNone, STRING, stringLemmas, T, v, when } from "./fixtures.ts";

const yes = lit(BOOL, true);
const no = lit(BOOL, false);
const [account, action] = [v("account"), v("action")];
const both = { account: ACCOUNT, action: ACTION };
const suspended = field("account", "suspended");
const suspend = of(reduce, account, make(ACTION, "suspend"));

const neverChanges = lawWithDefs("suspended_never_changes", both, of(reduce, account, action), account, [suspended], ACCOUNT);
const cantInvite = lawWithDefs("suspended_cant_invite", { account: ACCOUNT }, of(canInvite, account), no, [suspended], BOOL);
const isFinal = lawWithDefs("suspending_is_final", both, of(reduce, suspend, action), suspend, [], ACCOUNT);
const inviterIsntSuspended = lawWithDefs("inviter_isnt_suspended", { account: ACCOUNT }, suspended, no, [of(canInvite, account)], BOOL);
const someSeats = lawWithDefs("some_seats", { account: ACCOUNT }, op("nat.ge", of(seatLimit, field("account", "plan")), lit(NAT, 3)), yes, [], BOOL);

test.concurrent("a suspended account never changes: the field is split, and its false side refuted", async () => {
  const { l, module } = neverChanges;
  const { found, open } = await search([l], LIMIT, module);
  expect(open).toEqual([]);
  expect(found).toEqual([{
    law: l,
    body: [
      "  match account:",
      "    case T.Account{account_id, account_plan, account_seats, account_suspended}:",
      "      match account_suspended:",
      "        case True{}: {==}",
      "        case False{}:",
      "          %h1 : {Bool.pick(T.Account, _, P.reduce(account, action), account) == account : T.Account}",
      "          {==}",
    ],
    how: { method: "cases", on: ["account", "account.suspended"], uses: [] },
  }]);
}, T);

test.concurrent.each([
  { name: "a suspended account can't invite", ...cantInvite, on: ["account", "account.suspended"] },
  { name: "suspending is final, with the field split before the later parameter", ...isFinal, on: ["account", "account.suspended", "action"] },
  { name: "an account that can invite isn't suspended: only the condition waits on the field", ...inviterIsntSuspended, on: ["account", "account.suspended"] },
  { name: "every plan has some seats: a translated function waits on a string-literal field", ...someSeats, on: ["account", "account.plan"] },
])("$name", async ({ l, module, on }) => {
  const { found, open } = await search([l], LIMIT, module);
  expect(open).toEqual([]);
  expect(found.map((f) => f.how)).toEqual([{ method: "cases", on, uses: [] }]);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

const sameSeats = lawWithDefs("same_seats", { account: MAYBE_ACCOUNT }, of(seatsOf, v("account")), of(seatsOrNone, v("account")), [], NAT);
const inviterSeats = lawWithDefs("inviter_seats", { invite: INVITE }, of(seatsOf, field("invite", "from")), of(seatsOrNone, field("invite", "from")), [], NAT);
const addsNothing = lawWithDefs("adds_nothing", { n: MAYBE_NAT }, when(v("n"), "x", v("x"), lit(NAT, 0)), when(v("n"), "x", op("nat.add", lit(NAT, 0), v("x")), lit(NAT, 0)), [], NAT);
const flatOrNot = lawWithDefs("flat_or_not", { coupon: MAYBE_COUPON }, op("bool.or", of(isFlat, v("coupon")), op("bool.not", of(isFlat, v("coupon")))), yes, [], BOOL);

test.concurrent("two ways to read an optional record agree: the optional is split, and its record opened", async () => {
  const { l, module } = sameSeats;
  const { found, open } = await search([l], LIMIT, module);
  expect(open).toEqual([]);
  expect(found).toEqual([{
    law: l,
    body: [
      "  match account:",
      "    case None{}: {==}",
      "    case Some{account_value}:",
      "      match account_value:",
      "        case T.Account{account_value_id, account_value_plan, account_value_seats, account_value_suspended}: {==}",
    ],
    how: { method: "cases", on: ["account"], uses: [] },
  }]);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent.each([
  { name: "an optional field is split below its record", ...inviterSeats, on: ["invite", "invite.from"] },
  { name: "an optional union is split, then the union in it, where one def matches both", ...flatOrNot, on: ["coupon"] },
  { name: "an optional that only falls back is split: Base's def waits on it", ...addsNothing, on: ["n"] },
])("$name", async ({ l, module, on }) => {
  const { found, open } = await search([l], LIMIT, module);
  expect(open).toEqual([]);
  expect(found.map((f) => f.how)).toEqual([{ method: "cases", on, uses: [] }]);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

const textStays = lawWithDefs("text_stays", { text: STRING }, of(describeLabel, label("string", v("text"))), v("text"), [], STRING);
const sameText = lawWithDefs("same_text", { value: LABEL }, of(describeLabel, v("value")), of(labelText, v("value")), [], STRING);

test.concurrent("one of several plain values: a law about one case computes, and one about any is split into a goal per case", async () => {
  const known = await search([textStays.l], LIMIT, textStays.module);
  expect(known.found.map((f) => f.how)).toEqual([computed]);
  expect(await gate([textStays.l], known.found, textStays.module)).toBe(PROVEN);
  const any = await search([sameText.l], LIMIT, sameText.module);
  expect(any.open).toEqual([]);
  expect(any.found).toEqual([{
    law: sameText.l,
    body: ["  match value:", "    case T.LabelString{value_value}: {==}", "    case T.LabelNumber{value_value}: {==}"],
    how: { method: "cases", on: ["value"], uses: [] },
  }]);
  expect(await gate([sameText.l], any.found, sameText.module)).toBe(PROVEN);
}, T);

test.concurrent("a law whose own left side reads more records than a shape splits has each of them opened", async () => {
  const same = (name: string): Value => op("nat.eq", field(name, "points"), field(name, "points"));
  const { l, module } = lawWithDefs("each_is_itself", { a: CARD, b: CARD, c: CARD }, op("bool.and", op("bool.and", same("a"), same("b")), same("c")), yes, [], BOOL);
  const { found, open } = await search([l], LIMIT, module, natLemmas);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => f.how)).toEqual([{ method: "cases", on: ["a", "b", "c"], uses: ["N.Nat.lemma.eq_self"] }]);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent("an arm is split at most three times below its parameters", async () => {
  // `x ? 1 : y ? 1 : ... 1` is 1, and waits on each of its flags in turn. No helper law says so: it isn't `||` of the flags, and each condition is a field.
  const one = lit(NAT, 1);
  const someFlag = (name: string, flags: readonly string[]) =>
    lawWithDefs(name, { flags: FLAGS }, flags.reduceRight<Value>((rest, flag) => ({ v: "pick", cond: field("flags", flag), yes: one, no: rest, at }), one), one, [], NAT);
  const three = someFlag("three_flags", ["a", "b", "c"]);
  expect((await search([three.l], LIMIT, three.module)).found.map((f) => f.how.on)).toEqual([["flags", "flags.a", "flags.b", "flags.c"]]);
  const four = someFlag("four_flags", ["a", "b", "c", "d"]);
  expect((await search([four.l], LIMIT, four.module)).open.map((x) => x.law)).toEqual([four.l]);
}, T);

const [queue, id] = [v("queue"), v("id")];
const dropped = of(dropJob, queue, id);
test.concurrent.each([
  lawWithDefs("a_dropped_job_is_gone", { queue: QUEUE, id: STRING }, isRunning(dropped), no, [], BOOL),
  lawWithDefs("dropping_twice_is_dropping_once", { queue: QUEUE, id: STRING }, of(dropJob, dropped, id), dropped, [], QUEUE),
])("$l.name: a list that is a field gets a helper law of its own, proven by induction on it", async ({ l, module }) => {
  const { found, open } = await search([l], LIMIT, module, [...natLemmas, ...stringLemmas, ...listLemmas]);
  expect(open.map((o) => o.output)).toEqual([]);
  const alone = found.find((f) => f.how.method === "induction");
  expect(alone!.helps).toEqual(l);
  expect(alone!.how.on).toEqual(["queue_running"]);
  expect(alone!.law.type).not.toContain("Queue");
  expect(found.at(-1)!.how).toMatchObject({ method: "cases", on: ["queue"] });
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);
