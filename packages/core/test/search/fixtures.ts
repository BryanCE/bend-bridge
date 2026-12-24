// What the proof search's tests share: a payments module as host IR, laws about it, a search over Bend's own checker or a made-up one, and a gate that runs the installed Bend.
import { expect } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { lemmasOf } from "../../src/bend-read.ts";
import { presentOf } from "../../src/host-ir.ts";
import type { How } from "../../src/proof.ts";
import type { OpName } from "../../src/ops.ts";
import {
  atMost,
  declsByName,
  emitBend,
  emitFoundProofs,
  emitLawStatements,
  emitProofsEntry,
  emitTranslatedModule,
  findProofs,
  INT_ALIAS,
  bendLibrary,
  lowerFunctions,
  lowerLaws,
  openBendChecker,
  openLoadedChecker,
  proveLaws,
  rolesOf,
  shippedPath,
  TRANSLATION_ALIASES,
  usesAlias,
  type BendDef,
  type BendLaw,
  type BendOutcome,
  type CheckerInput,
  type FoundProof,
  type HostFn,
  type HostLaw,
  type K,
  type ProofChecker,
  type Refused,
  type Roles,
  type SearchInput,
  type Stmt,
  type TranslationImports,
  type TypeSet,
  type Value,
} from "../../src/index.ts";
import { checksAtOnce, nodeBend, nodeFiles } from "../../src/host.ts";

const NAT_BEND_PATH = shippedPath(bendLibrary("lemmas"));
const STRING_BEND_PATH = shippedPath(bendLibrary("strings"));
const LIST_BEND_PATH = shippedPath(bendLibrary("lists"));
const INT_BEND_PATH = shippedPath(bendLibrary("int"));

/** Catches a test that hangs. The tests of a file run side by side, so each has only a share of the machine. */
export const T = { timeout: 600_000 };
export const LIMIT = 20;
/** The most turns a search gives a law and its helper laws where it finds none of them: the law's own, one for each of three helper laws, and one for each of six in its last round. */
export const OPEN_TURNS = 10;
export const natLemmas = lemmasOf(readFileSync(NAT_BEND_PATH, "utf8"), "N");
export const stringLemmas = lemmasOf(readFileSync(STRING_BEND_PATH, "utf8"), TRANSLATION_ALIASES.strings);
export const listLemmas = lemmasOf(readFileSync(LIST_BEND_PATH, "utf8"), TRANSLATION_ALIASES.lists);
export const intLemmas = lemmasOf(readFileSync(INT_BEND_PATH, "utf8"), INT_ALIAS);
/** No proofs from an earlier search. */
export const NO_EARLIER: ReadonlyMap<string, FoundProof> = new Map();

// --- types ---------------------------------------------------------------------

export const NAT: K = { k: "num", bend: "Nat" };
export const INT: K = { k: "num", bend: "Int" };
export const BOOL: K = { k: "bool" };
export const STRING: K = { k: "string" };
export const ref = (name: string): K => ({ k: "ref", name });
export const STATE = ref("PaymentState");
export const EVENT = ref("PaymentEvent");
export const EVENTS: K = { k: "array", item: EVENT };
export const COUNT = ref("Count");
export const ITEM = ref("Item");
export const COUPON = ref("Coupon");
const PLAN = ref("Plan");
export const ACCOUNT = ref("Account");
export const MAYBE_ACCOUNT: K = { k: "maybe", inner: ACCOUNT, style: "undefined" };
export const MAYBE_NAT: K = { k: "maybe", inner: NAT, style: "undefined" };
export const MAYBE_COUPON: K = { k: "maybe", inner: COUPON, style: "undefined" };
export const INVITE = ref("Invite");
export const ACTION = ref("Action");
export const FLAGS = ref("Flags");
export const TREE = ref("Tree");
export const RULE = ref("Rule");
export const CART = ref("Cart");
export const PANEL = ref("Panel");
export const USER = ref("User");
export const LABEL = ref("Label");
const LEVEL = ref("Level");
const ADDRESS = ref("Address");
export const CARD = ref("Card");
export const SQUAD = ref("Squad");
const CHANGE = ref("Change");
export const CARDS: K = { k: "array", item: CARD };
const PROGRESS = ref("Progress");
const MAYBE_PROGRESS: K = { k: "maybe", inner: PROGRESS, style: "undefined" };
export const JOB = ref("Job");
export const JOBS: K = { k: "array", item: JOB };
const MAYBE_JOB: K = { k: "maybe", inner: JOB, style: "undefined" };
export const QUEUE = ref("Queue");
export const OUTCOME = ref("Outcome");
export const SLOT = ref("Slot");
const cents = [{ ts: "amountCents", bend: "amountCents", type: NAT }];
const types: TypeSet = {
  decls: [
    { kind: "union", name: "PaymentState", bendName: "PaymentState", tsExpr: "App.PaymentState", tagKey: "status", cases: [{ tag: "pending", ctor: "Pending", fields: [] }, { tag: "paid", ctor: "Paid", fields: cents }, { tag: "refunded", ctor: "Refunded", fields: cents }, { tag: "failed", ctor: "Failed", fields: [] }] },
    { kind: "union", name: "PaymentEvent", bendName: "PaymentEvent", tsExpr: "App.PaymentEvent", tagKey: "type", cases: [{ tag: "pay", ctor: "Pay", fields: cents }, { tag: "refund", ctor: "Refund", fields: [] }, { tag: "decline", ctor: "Decline", fields: [] }] },
    { kind: "record", name: "Line", bendName: "Line", tsExpr: "App.Line", ctor: "Line", fields: [{ ts: "gift", bend: "gift", type: BOOL }, { ts: "qty", bend: "qty", type: NAT }] },
    { kind: "tuple", name: "Span", bendName: "Span", tsExpr: "App.Span", ctor: "Span", items: [NAT, BOOL] },
    { kind: "enum", name: "Nine", bendName: "Nine", tsExpr: "App.Nine", values: Array.from({ length: 9 }, (_, i) => ({ value: `n${i}`, ctor: `N${i}` })) },
    { kind: "enum", name: "Size", bendName: "Size", tsExpr: "App.Size", values: [{ value: "large", ctor: "Large" }, { value: "small", ctor: "Small" }] },
    { kind: "enum", name: "Count", bendName: "Count", tsExpr: "App.Count", values: [{ value: "none", ctor: "CountNone" }, { value: "some", ctor: "CountSome" }] },
    { kind: "record", name: "Item", bendName: "Item", tsExpr: "App.Item", ctor: "Item", fields: [{ ts: "sku", bend: "sku", type: STRING }, { ts: "priceCents", bend: "priceCents", type: NAT }, { ts: "qty", bend: "qty", type: NAT }] },
    { kind: "union", name: "Coupon", bendName: "Coupon", tsExpr: "App.Coupon", tagKey: "kind", cases: [{ tag: "none", ctor: "NoCoupon", fields: [] }, { tag: "flat", ctor: "Flat", fields: cents }] },
    { kind: "enum", name: "Plan", bendName: "Plan", tsExpr: "App.Plan", values: [{ value: "free", ctor: "Free" }, { value: "team", ctor: "Team" }, { value: "business", ctor: "Business" }] },
    { kind: "record", name: "Account", bendName: "Account", tsExpr: "App.Account", ctor: "Account", fields: [{ ts: "id", bend: "id", type: STRING }, { ts: "plan", bend: "plan", type: PLAN }, { ts: "seats", bend: "seats", type: NAT }, { ts: "suspended", bend: "suspended", type: BOOL }] },
    { kind: "record", name: "Invite", bendName: "Invite", tsExpr: "App.Invite", ctor: "Invite", fields: [{ ts: "from", bend: "from", type: MAYBE_ACCOUNT }, { ts: "email", bend: "email", type: STRING }] },
    { kind: "union", name: "Action", bendName: "Action", tsExpr: "App.Action", tagKey: "type", cases: [{ tag: "upgrade", ctor: "Upgrade", fields: [] }, { tag: "addSeat", ctor: "AddSeat", fields: [] }, { tag: "suspend", ctor: "Suspend", fields: [] }] },
    { kind: "record", name: "Flags", bendName: "Flags", tsExpr: "App.Flags", ctor: "Flags", fields: ["a", "b", "c", "d"].map((name) => ({ ts: name, bend: name, type: BOOL })) },
    { kind: "union", name: "Tree", bendName: "Tree", tsExpr: "App.Tree", tagKey: "kind", cases: [{ tag: "leaf", ctor: "Leaf", fields: [] }, { tag: "node", ctor: "Node", fields: [{ ts: "left", bend: "left", type: TREE }, { ts: "right", bend: "right", type: TREE }, { ts: "label", bend: "label", type: STRING }] }] },
    { kind: "record", name: "Cart", bendName: "Cart", tsExpr: "App.Cart", ctor: "Cart", fields: [{ ts: "qty", bend: "qty", type: NAT }] },
    { kind: "union", name: "Rule", bendName: "Rule", tsExpr: "App.Rule", tagKey: "kind", cases: [{ tag: "always", ctor: "Always", fields: [] }, { tag: "minQty", ctor: "MinQty", fields: [{ ts: "qty", bend: "qty", type: NAT }] }, { tag: "all", ctor: "All", fields: [{ ts: "rules", bend: "rules", type: { k: "array", item: RULE } }] }, { tag: "not", ctor: "Not", fields: [{ ts: "rule", bend: "rule", type: RULE }] }] },
    { kind: "either", name: "Label", bendName: "Label", tsExpr: "App.Label", cases: [{ is: "string", ctor: "LabelString", type: STRING }, { is: "number", ctor: "LabelNumber", type: NAT }] },
    { kind: "record", name: "Panel", bendName: "Panel", tsExpr: "App.Panel", ctor: "Panel", fields: [{ ts: "title", bend: "title", type: STRING }, { ts: "flags", bend: "flags", type: FLAGS }] },
    { kind: "enum", name: "Level", bendName: "Level", tsExpr: "App.Level", values: [{ value: "basic", ctor: "Basic" }, { value: "gold", ctor: "Gold" }] },
    { kind: "record", name: "Address", bendName: "Address", tsExpr: "App.Address", ctor: "Address", fields: [{ ts: "city", bend: "city", type: STRING }, { ts: "zip", bend: "zip", type: STRING }] },
    { kind: "record", name: "User", bendName: "User", tsExpr: "App.User", ctor: "User", fields: [{ ts: "name", bend: "name", type: STRING }, { ts: "level", bend: "level", type: LEVEL }, { ts: "address", bend: "address", type: ADDRESS }, { ts: "logins", bend: "logins", type: NAT }] },
    { kind: "enum", name: "Progress", bendName: "Progress", tsExpr: "App.Progress", values: [{ value: "todo", ctor: "Todo" }, { value: "doing", ctor: "Doing" }, { value: "done", ctor: "Finished" }] },
    { kind: "record", name: "Card", bendName: "Card", tsExpr: "App.Card", ctor: "Card", fields: [{ ts: "id", bend: "id", type: STRING }, { ts: "title", bend: "title", type: STRING }, { ts: "progress", bend: "progress", type: PROGRESS }, { ts: "points", bend: "points", type: NAT }] },
    { kind: "record", name: "Squad", bendName: "Squad", tsExpr: "App.Squad", ctor: "Squad", fields: [{ ts: "plan", bend: "plan", type: PLAN }, { ts: "seats", bend: "seats", type: NAT }, { ts: "used", bend: "used", type: NAT }, { ts: "trial", bend: "trial", type: BOOL }] },
    { kind: "union", name: "Change", bendName: "Change", tsExpr: "App.Change", tagKey: "kind", cases: [{ tag: "upgrade", ctor: "UpgradeTo", fields: [{ ts: "to", bend: "to", type: PLAN }] }, { tag: "addSeats", ctor: "AddSeats", fields: [{ ts: "count", bend: "count", type: NAT }] }] },
    { kind: "enum", name: "Priority", bendName: "Priority", tsExpr: "App.Priority", values: [{ value: "low", ctor: "Low" }, { value: "normal", ctor: "Normal" }, { value: "urgent", ctor: "Urgent" }] },
    { kind: "record", name: "Job", bendName: "Job", tsExpr: "App.Job", ctor: "Job", fields: [{ ts: "id", bend: "id", type: STRING }, { ts: "priority", bend: "priority", type: ref("Priority") }, { ts: "attempts", bend: "attempts", type: NAT }, { ts: "payload", bend: "payload", type: STRING }] },
    { kind: "record", name: "Queue", bendName: "Queue", tsExpr: "App.Queue", ctor: "Queue", fields: [...["waiting", "running", "failed"].map((name) => ({ ts: name, bend: name, type: JOBS })), ...["maxRunning", "maxAttempts"].map((name) => ({ ts: name, bend: name, type: NAT }))] },
    { kind: "union", name: "Outcome", bendName: "Outcome", tsExpr: "App.Outcome", tagKey: "ok", cases: [{ tag: "true", ctor: "Succeeded", fields: [] }, { tag: "false", ctor: "Broke", fields: [{ ts: "retry", bend: "retry", type: BOOL }] }] },
    { kind: "record", name: "Slot", bendName: "Slot", tsExpr: "App.Slot", ctor: "Slot", fields: [{ ts: "start", bend: "start", type: NAT }, { ts: "end", bend: "end", type: NAT }] },
  ],
  problems: [], renames: [], maps: [], inline: [], aliases: [],
};
export const decls = declsByName(types);

// --- values and statements -----------------------------------------------------

export const at = "payments.ts";
export const v = (name: string): Value => ({ v: "var", name, at });
export const field = (of: string, name: string): Value => ({ v: "field", of: v(of), field: name, at });
export const make = (type: K, tag: string, fields: Record<string, Value> = {}): Value => ({ v: "make", type, tag, fields: new Map(Object.entries(fields)), at });
export const lit = (k: K, value: number | boolean): Value => ({ v: "lit", k, value, at });
/** The plain value `value` as a `Label`. */
export const label = (is: "string" | "number", value: Value): Value => ({ v: "wrap", type: "Label", is, value, at });
/** `some` when `of` is present, where `name` is its inner value, else `none`. */
export const when = (of: Value, name: string, some: Value, none: Value): Value => ({ v: "when", of, name, some, none, at });
export const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
export const of = (fn: HostFn, ...args: Value[]): Value => ({ v: "call", fn: fn.id, args, at });
export const ret = (value: Value): Stmt => ({ s: "return", value, at });
const on = (name: string, arms: Record<string, Stmt[]>): Stmt => ({ s: "branch", on: name, at, otherwise: [], arms: Object.entries(arms).map(([tag, body]) => ({ tags: [tag], body })) });
export const pending = make(STATE, "pending");
export const refund = make(EVENT, "refund");
export const paid = (amountCents: Value) => make(STATE, "paid", { amountCents });
export const refunded = (amountCents: Value) => make(STATE, "refunded", { amountCents });
export const pay = (amountCents: Value) => make(EVENT, "pay", { amountCents });

// --- functions -----------------------------------------------------------------

// examples/payments/src/payments.ts's step; what no arm returns keeps the state.
const step: HostFn = {
  id: "payments.ts#step", name: "step", doc: [], at, params: [{ name: "state", k: STATE }, { name: "event", k: EVENT }], ret: STATE,
  body: [
    on("state", {
      pending: [on("event", { pay: [ret(paid(field("event", "amountCents")))], decline: [ret(make(STATE, "failed"))] })],
      paid: [on("event", { refund: [ret(refunded(field("state", "amountCents")))] })],
    }),
    ret(v("state")),
  ],
};
export const after = (state: Value, event: Value): Value => of(step, state, event);
/** A function of a payment that returns `then` for the states in `tags`, and `other` for the rest. */
const ofState = (name: string, k: K, tags: readonly string[], then: Value, other: Value): HostFn => ({
  id: `payments.ts#${name}`, name, doc: [], at, params: [{ name: "state", k: STATE }], ret: k,
  body: [{ s: "branch", on: "state", at, otherwise: [], arms: [{ tags, body: [ret(then)] }] }, ret(other)],
});
const whether = (name: string, ...tags: string[]): HostFn => ofState(name, BOOL, tags, lit(BOOL, true), lit(BOOL, false));
export const isPaid = whether("isPaid", "paid");
export const isRefunded = whether("isRefunded", "refunded");
export const isLive = whether("isLive", "pending", "paid");
const amountOf = ofState("amountOf", NAT, ["paid"], field("state", "amountCents"), lit(NAT, 0));
const amountKept = ofState("amountKept", NAT, ["paid", "refunded"], field("state", "amountCents"), lit(NAT, 0));

export const fnOf = (name: string, params: Record<string, K>, k: K, ...body: Stmt[]): HostFn => ({ id: `payments.ts#${name}`, name, doc: [], at, params: Object.entries(params).map(([n, p]) => ({ name: n, k: p })), ret: k, body });
export const local = (name: string, k: K, value: Value): Stmt => ({ s: "let", name, k, value, at });
export const set = (name: string, value: Value): Stmt => ({ s: "set", name, value, at });
const eachEvent = (...body: Stmt[]): Stmt => ({ s: "each", item: "e", k: EVENT, list: v("events"), body, at });
export const none = make(COUNT, "none");
export const some = make(COUNT, "some");
const isPay = fnOf("isPay", { e: EVENT }, BOOL, on("e", { pay: [ret(lit(BOOL, true))] }), ret(lit(BOOL, false)));
const ifPay = (yes: Stmt[], no: Stmt[]): Stmt => ({ s: "if", cond: of(isPay, v("e")), yes, no, at });
// `for (const e of events) state = step(state, e);`
export const replay = fnOf("replay", { events: EVENTS, start: STATE }, STATE, local("state", STATE, v("start")), eachEvent(set("state", after(v("state"), v("e")))), ret(v("state")));
// `for (const e of events) if (isPay(e)) seen = "some";`
export const countFrom = fnOf("countFrom", { events: EVENTS, start: COUNT }, COUNT, local("seen", COUNT, v("start")), eachEvent(ifPay([set("seen", some)], [])), ret(v("seen")));
export const count = fnOf("count", { events: EVENTS }, COUNT, ret(of(countFrom, v("events"), none)));
/** Whether there are events and each is a payment. */
export const onlyPays = fnOf("onlyPays", { events: EVENTS }, BOOL, local("only", BOOL, lit(BOOL, false)), eachEvent(ifPay([set("only", lit(BOOL, true))], [ret(lit(BOOL, false))])), ret(v("only")));
// `for (const e of events) out = out + x;`
export const addEach = fnOf("addEach", { events: EVENTS, x: NAT }, NAT, local("out", NAT, lit(NAT, 0)), eachEvent(set("out", op("nat.add", v("out"), v("x")))), ret(v("out")));
/** `let <carried> = start; for (let i = 0; i < n; i++) { <carried> = next; } return <carried>;` */
const counts = (name: string, params: Record<string, K>, k: K, carried: string, start: Value, next: Value): HostFn =>
  fnOf(name, { n: NAT, ...params }, k, local(carried, k, start), { s: "count", index: "i", from: lit(NAT, 0), to: v("n"), body: [set(carried, next)], at }, ret(v(carried)));
// `for (let i = 0; i < n; i++) { out = out + x; }`
export const repeat = counts("repeat", { x: NAT }, NAT, "out", lit(NAT, 0), op("nat.add", v("out"), v("x")));
// `for (let i = 0; i < n; i++) { up = !up; }`
export const flip = counts("flip", { start: BOOL }, BOOL, "up", v("start"), op("bool.not", v("up")));
// `for (let i = 0; i < n; i++) { up = up || i > 3; }`
export const latch = counts("latch", { start: BOOL }, BOOL, "up", v("start"), op("bool.or", v("up"), op("nat.gt", v("i"), lit(NAT, 3))));
// `if (item.priceCents <= 100000000 && item.qty <= 10000) return item.priceCents * item.qty; return 0;`
export const lineTotal = fnOf("lineTotal", { item: ITEM }, NAT, {
  s: "if", at, no: [],
  cond: op("bool.and", op("nat.le", field("item", "priceCents"), lit(NAT, 100_000_000)), op("nat.le", field("item", "qty"), lit(NAT, 10_000))),
  yes: [ret(op("nat.mul", field("item", "priceCents"), field("item", "qty")))],
}, ret(lit(NAT, 0)));
// A flat coupon gives `amountCents > total ? 0 : total - amountCents`; no coupon gives `total`.
export const applyCoupon = fnOf("applyCoupon", { total: NAT, coupon: COUPON }, NAT, on("coupon", {
  flat: [ret({ v: "pick", cond: op("nat.gt", field("coupon", "amountCents"), v("total")), yes: lit(NAT, 0), no: op("nat.sub", v("total"), field("coupon", "amountCents")), at })],
}), ret(v("total")));
// `if (coupon === undefined) return false; switch (coupon.kind) { case "flat": return true; case "none": return false; }`
export const isFlat = fnOf("isFlat", { coupon: MAYBE_COUPON }, BOOL, on("coupon", {
  some: [on(presentOf("coupon"), { flat: [ret(lit(BOOL, true))], none: [ret(lit(BOOL, false))] })],
  none: [ret(lit(BOOL, false))],
}));
/** `return cond ? yes : no;` */
const picks = (name: string, params: Record<string, K>, cond: Value, yes: Value, no: Value): HostFn => fnOf(name, params, NAT, ret({ v: "pick", cond, yes, no, at }));
export const seats = { seats: NAT };
export const twoNats = { a: NAT, b: NAT };
export const higher = picks("higher", twoNats, op("nat.gt", v("a"), v("b")), v("a"), v("b"));
export const capped = picks("capped", seats, op("nat.gt", v("seats"), lit(NAT, 3)), lit(NAT, 3), v("seats"));
export const cappedFlipped = picks("cappedFlipped", seats, op("nat.lt", lit(NAT, 3), v("seats")), lit(NAT, 3), v("seats"));
export const lower = picks("lower", twoNats, op("nat.lt", v("a"), v("b")), v("a"), v("b"));
export const oneInOrder = picks("oneInOrder", twoNats, op("nat.le", v("a"), v("b")), lit(NAT, 1), lit(NAT, 2));
export const seatLimit = fnOf("seatLimit", { plan: PLAN }, NAT, on("plan", { free: [ret(lit(NAT, 3))], team: [ret(lit(NAT, 20))], business: [ret(lit(NAT, 100))] }));
// `return account === undefined ? 0 : account.seats;`
export const seatsOrNone = fnOf("seatsOrNone", { account: MAYBE_ACCOUNT }, NAT, ret(when(v("account"), "present", field("present", "seats"), lit(NAT, 0))));
// `return account?.seats ?? 0;`
export const seatsOf = fnOf("seatsOf", { account: MAYBE_ACCOUNT }, NAT, ret(when(
  when(v("account"), "present", { v: "some", value: field("present", "seats"), k: MAYBE_NAT, at }, { v: "none", k: MAYBE_NAT, at }),
  "seats", v("seats"), lit(NAT, 0),
)));
/** `{ ...account, <changed> }`. */
const accountWith = (changed: Record<string, Value>): Value => ({ v: "make", type: ACCOUNT, tag: undefined, fields: new Map([...["id", "plan", "seats", "suspended"].map((name) => [name, field("account", name)] as const), ...Object.entries(changed)]), at });
// `if (account.suspended) return account; switch (action.type) { ... }`
export const reduce = fnOf("reduce", { account: ACCOUNT, action: ACTION }, ACCOUNT, { s: "if", at, cond: field("account", "suspended"), yes: [ret(v("account"))], no: [] }, on("action", {
  upgrade: [ret(accountWith({ plan: make(PLAN, "business") }))],
  addSeat: [ret(accountWith({ seats: op("nat.add", field("account", "seats"), lit(NAT, 1)) }))],
  suspend: [ret(accountWith({ suspended: lit(BOOL, true) }))],
}));
// `return !account.suspended && account.seats < seatLimit(account.plan);`
export const canInvite = fnOf("canInvite", { account: ACCOUNT }, BOOL, ret(op("bool.and", op("bool.not", field("account", "suspended")), op("nat.lt", field("account", "seats"), of(seatLimit, field("account", "plan"))))));
/** A call of `payments.ts`'s function `name`, for one that calls itself. */
const again = (name: string, ...args: Value[]): Value => ({ v: "call", fn: `payments.ts#${name}`, args, at });
// `if (tree.kind === "leaf") return tree; return { kind: "node", left: mirror(tree.right), right: mirror(tree.left), label: tree.label };`
export const mirror = fnOf("mirror", { tree: TREE }, TREE, on("tree", {
  leaf: [ret(v("tree"))],
  node: [ret(make(TREE, "node", { left: again("mirror", field("tree", "right")), right: again("mirror", field("tree", "left")), label: field("tree", "label") }))],
}));
// `if (tree.kind === "leaf") return false; return tree.label === label || hasLabel(tree.left, label) || hasLabel(tree.right, label);`
export const hasLabel = fnOf("hasLabel", { tree: TREE, label: STRING }, BOOL, on("tree", {
  leaf: [ret(lit(BOOL, false))],
  node: [ret(op("bool.or", op("bool.or", op("string.eq", field("tree", "label"), v("label")), again("hasLabel", field("tree", "left"), v("label"))), again("hasLabel", field("tree", "right"), v("label"))))],
}));
// `switch (rule.kind) { case "always": return true; case "minQty": return cart.qty >= rule.qty; case "all": return rule.rules.every((inner) => holds(inner, cart)); case "not": return !holds(rule.rule, cart); }`
export const holds = fnOf("holds", { rule: RULE, cart: CART }, BOOL, on("rule", {
  always: [ret(lit(BOOL, true))],
  minQty: [ret(op("nat.ge", field("cart", "qty"), field("rule", "qty")))],
  all: [ret({ v: "over", how: "every", list: field("rule", "rules"), item: "inner", k: RULE, body: again("holds", v("inner"), v("cart")), at })],
  not: [ret(op("bool.not", again("holds", field("rule", "rule"), v("cart"))))],
}));
const record = (type: K, fields: Record<string, Value>): Value => ({ v: "make", type, tag: undefined, fields: new Map(Object.entries(fields)), at });
/** `<of>.address.<name>`. */
const inAddress = (of: string, name: string): Value => ({ v: "field", of: field(of, "address"), field: name, at });
// `return { ...user, address: { ...user.address, city } };`
export const moveTo = fnOf("moveTo", { user: USER, city: STRING }, USER, ret(record(USER, {
  name: field("user", "name"), level: field("user", "level"), address: record(ADDRESS, { city: v("city"), zip: inAddress("user", "zip") }), logins: field("user", "logins"),
})));
// `return a.address.city === b.address.city;`
export const sameCity = fnOf("sameCity", { a: USER, b: USER }, BOOL, ret(op("string.eq", inAddress("a", "city"), inAddress("b", "city"))));
const hash = (n: Value): Value => op("string.concat", { v: "lit", k: STRING, value: "#", at }, op("nat.show", n));
// `if (typeof value === "string") return value; return `#${value}`;`
export const describeLabel = fnOf("describeLabel", { value: LABEL }, STRING, on("value", { string: [ret(v("value"))] }), ret(hash(v("value"))));
// `return typeof value === "string" ? value : `#${value}`;`
export const labelText = fnOf("labelText", { value: LABEL }, STRING, ret({ v: "cases", on: v("value"), name: "it", type: LABEL, arms: [{ tags: ["string"], value: v("it") }], otherwise: hash(v("it")), at }));
/** A value from every card of `cards`, by whether its id is `id`. */
const overCards = (how: "some" | "filter" | "find", body: Value): Value => ({ v: "over", how, list: v("cards"), item: "card", k: CARD, body, at });
const hasThatId = op("string.eq", field("card", "id"), v("id"));
/** `[...list, item]`. */
const withItem = (k: K, list: Value, item: Value): Value => ({ v: "join", k, parts: [list, { v: "list", k, items: [item], at }], at });
// `return [...cards, card];`
export const addCard = fnOf("addCard", { cards: CARDS, card: CARD }, CARDS, ret(withItem(CARD, v("cards"), v("card"))));
// `return cards.filter((card) => card.id !== id);`
export const removeCard = fnOf("removeCard", { cards: CARDS, id: STRING }, CARDS, ret(overCards("filter", op("bool.not", hasThatId))));
// `return cards.filter((card) => !(card.id === id && card.title === title));`
export const removeTitled = fnOf("removeTitled", { cards: CARDS, id: STRING, title: STRING }, CARDS, ret(overCards("filter", op("bool.not", op("bool.and", hasThatId, op("string.eq", field("card", "title"), v("title")))))));
// `return cards.some((card) => card.id === id);`
export const hasCard = fnOf("hasCard", { cards: CARDS, id: STRING }, BOOL, ret(overCards("some", hasThatId)));
const isPointed = op("nat.gt", field("card", "points"), lit(NAT, 0));
// `return cards.filter((card) => card.points > 0);`
export const pointedCards = fnOf("pointedCards", { cards: CARDS }, CARDS, ret(overCards("filter", isPointed)));
// `return [...cards.filter((card) => card.points > 0), ...cards.filter((card) => !(card.points > 0))];`
export const pointedFirst = fnOf("pointedFirst", { cards: CARDS }, CARDS, ret({ v: "join", k: CARD, parts: [overCards("filter", isPointed), overCards("filter", op("bool.not", isPointed))], at }));
/** `<list>.length`. */
export const cardCount = (list: Value): Value => ({ v: "over", how: "count", list, k: CARD, at });
export const ifReturns = (cond: Value, value: Value): Stmt => ({ s: "if", cond, yes: [ret(value)], no: [], at });
// `if (card.id === id) return false; if (card.title === id) return false; if (card.points > 1) return true; return false;`
const isPicked = fnOf("isPicked", { card: CARD, id: STRING }, BOOL,
  ifReturns(hasThatId, lit(BOOL, false)), ifReturns(op("string.eq", field("card", "title"), v("id")), lit(BOOL, false)), ifReturns(op("nat.gt", field("card", "points"), lit(NAT, 1)), lit(BOOL, true)), ret(lit(BOOL, false)));
// `return cards.filter((card) => isPicked(card, id));`
export const pickedCards = fnOf("pickedCards", { cards: CARDS, id: STRING }, CARDS, ret(overCards("filter", of(isPicked, v("card"), v("id")))));
// `if (!hasCard(cards, by)) return cards; return removeCard(cards, id);`
export const removeCardBy = fnOf("removeCardBy", { cards: CARDS, by: STRING, id: STRING }, CARDS, ifReturns(op("bool.not", of(hasCard, v("cards"), v("by"))), v("cards")), ret(of(removeCard, v("cards"), v("id"))));
// `if (id === own) return "done"; return cards.find((card) => card.id === id)?.progress;`
export const progressOf = fnOf("progressOf", { cards: CARDS, id: STRING, own: STRING }, MAYBE_PROGRESS,
  ifReturns(op("string.eq", v("id"), v("own")), { v: "some", value: make(PROGRESS, "done"), k: MAYBE_PROGRESS, at }),
  ret(when(overCards("find", hasThatId), "present", { v: "some", value: field("present", "progress"), k: MAYBE_PROGRESS, at }, { v: "none", k: MAYBE_PROGRESS, at })));
/** `return progress === "<tag>";`, false where there is none. */
const isProgress = (name: string, tag: string): HostFn => fnOf(name, { progress: MAYBE_PROGRESS }, BOOL, on("progress", { none: [ret(lit(BOOL, false))], some: [on(presentOf("progress"), { [tag]: [ret(lit(BOOL, true))] })] }), ret(lit(BOOL, false)));
export const isDoing = isProgress("isDoing", "doing");
export const isDone = isProgress("isDone", "done");
// `return x === y ? "some" : "none";`
export const countSame = fnOf("countSame", { x: STRING, y: STRING }, COUNT, ret({ v: "pick", cond: op("string.eq", v("x"), v("y")), yes: some, no: none, at }));
/** A function of a count that returns `then` for "some", and `other` for "none". */
const ofCount = (name: string, k: K, then: Value, other: Value): HostFn => fnOf(name, { count: COUNT }, k, on("count", { some: [ret(then)], none: [ret(other)] }));
export const isSome = ofCount("isSome", BOOL, lit(BOOL, true), lit(BOOL, false));
export const worth = ofCount("worth", NAT, lit(NAT, 1), lit(NAT, 0));
// `if (account.id !== id) return false; if (account.suspended) return account.id === id; return true;`
const isOwnId = op("string.eq", field("account", "id"), v("id"));
export const mayOpen = fnOf("mayOpen", { account: ACCOUNT, id: STRING }, BOOL, ifReturns(op("bool.not", isOwnId), lit(BOOL, false)), ifReturns(field("account", "suspended"), isOwnId), ret(lit(BOOL, true)));
// `if (x < lo) return lo; if (x > hi) return hi; return x;`
export const clamp = fnOf("clamp", { x: NAT, lo: NAT, hi: NAT }, NAT, ifReturns(op("nat.lt", v("x"), v("lo")), v("lo")), ifReturns(op("nat.gt", v("x"), v("hi")), v("hi")), ret(v("x")));
// `return squad.seats >= squad.used ? squad.seats - squad.used : 0;`
const freeSeats = picks("freeSeats", { squad: SQUAD }, op("nat.ge", field("squad", "seats"), field("squad", "used")), op("nat.sub", field("squad", "seats"), field("squad", "used")), lit(NAT, 0));
// `return count <= freeSeats(squad);`
const canAdd = fnOf("canAdd", { squad: SQUAD, count: NAT }, BOOL, ret(op("nat.le", v("count"), of(freeSeats, v("squad")))));
/** `{ ...squad, <changed> }`. */
const squadWith = (changed: Record<string, Value>): Value => record(SQUAD, { ...Object.fromEntries(["plan", "seats", "used", "trial"].map((name) => [name, field("squad", name)])), ...changed });
// `switch (change.kind) { case "upgrade": return { ...squad, plan: change.to }; case "addSeats": return canAdd(squad, change.count) ? { ...squad, used: Math.min(squad.used + change.count, squad.seats) } : squad; }`
const change = fnOf("change", { squad: SQUAD, change: CHANGE }, SQUAD, on("change", {
  upgrade: [ret(squadWith({ plan: field("change", "to") }))],
  addSeats: [ret({ v: "pick", at, cond: of(canAdd, v("squad"), field("change", "count")), no: v("squad"), yes: squadWith({ used: op("nat.min", op("nat.add", field("squad", "used"), field("change", "count")), field("squad", "seats")) }) })],
}));
/** `change(squad, { kind: "addSeats", count }).used`. */
export const usedAfterAdding: Value = { v: "field", of: of(change, v("squad"), make(CHANGE, "addSeats", { count: v("count") })), field: "used", at };
/** `<list>.length`. */
export const jobCount = (list: Value): Value => ({ v: "over", how: "count", list, k: JOB, at });
/** `{ ...queue, <changed> }`. */
const queueWith = (changed: Record<string, Value>): Value => record(QUEUE, { ...Object.fromEntries(["waiting", "running", "failed", "maxRunning", "maxAttempts"].map((name) => [name, field("queue", name)])), ...changed });
// `return queue.running.length < queue.maxRunning;`
export const hasRoom = fnOf("hasRoom", { queue: QUEUE }, BOOL, ret(op("nat.lt", jobCount(field("queue", "running")), field("queue", "maxRunning"))));
// `const [next, ...rest] = queue.waiting; if (next === undefined || !hasRoom(queue)) return queue; return { ...queue, waiting: rest, running: [...queue.running, next] };`
export const start = fnOf("start", { queue: QUEUE }, QUEUE,
  local("next", MAYBE_JOB, { v: "at", list: field("queue", "waiting"), index: lit(NAT, 0), at }),
  local("rest", JOBS, { v: "slice", list: field("queue", "waiting"), from: lit(NAT, 1), at }),
  on("next", { none: [ret(v("queue"))] }),
  ifReturns(op("bool.not", of(hasRoom, v("queue"))), v("queue")),
  ret(queueWith({ waiting: v("rest"), running: withItem(JOB, field("queue", "running"), v("next")) })),
);
/** `job.attempts < queue.maxAttempts`. */
const canRetry = op("nat.lt", field("job", "attempts"), field("queue", "maxAttempts"));
/** A value from every running job of `queue`, by its id. */
const overRunning = (how: "find" | "filter", body: Value): Value => ({ v: "over", how, list: field("queue", "running"), item: "j", k: JOB, body, at });
const hasJobId = op("string.eq", field("j", "id"), v("id"));
// `const job = queue.running.find((j) => j.id === id); if (job === undefined) return queue; const running = queue.running.filter((j) => j.id !== id); if (outcome.ok) return { ...queue, running };
//  const tried = { ...job, attempts: canRetry ? job.attempts + 1 : job.attempts }; if (outcome.retry && canRetry) return { ...queue, running, waiting: [...queue.waiting, tried] }; return { ...queue, running, failed: [...queue.failed, tried] };`
export const finish = fnOf("finish", { queue: QUEUE, id: STRING, outcome: OUTCOME }, QUEUE,
  local("job", MAYBE_JOB, overRunning("find", hasJobId)),
  on("job", { none: [ret(v("queue"))] }),
  local("running", JOBS, overRunning("filter", op("bool.not", hasJobId))),
  on("outcome", { true: [ret(queueWith({ running: v("running") }))] }),
  local("tried", JOB, record(JOB, { ...Object.fromEntries(["id", "priority", "payload"].map((name) => [name, field("job", name)])), attempts: { v: "pick", cond: canRetry, yes: op("nat.add", field("job", "attempts"), lit(NAT, 1)), no: field("job", "attempts"), at } })),
  ifReturns(op("bool.and", field("outcome", "retry"), canRetry), queueWith({ running: v("running"), waiting: withItem(JOB, field("queue", "waiting"), v("tried")) })),
  ret(queueWith({ running: v("running"), failed: withItem(JOB, field("queue", "failed"), v("tried")) })),
);
// `return queue.waiting.length + queue.running.length + queue.failed.length;`
export const size = fnOf("size", { queue: QUEUE }, NAT, ret(op("nat.add", op("nat.add", jobCount(field("queue", "waiting")), jobCount(field("queue", "running"))), jobCount(field("queue", "failed")))));
export const NATS: K = { k: "array", item: NAT };
/** `return <list>.toSorted((a, b) => ...);`, where `a` goes no later than `b` when `inOrder` holds. */
const sorts = (name: string, param: string, k: K, item: K, inOrder: Value): HostFn => fnOf(name, { [param]: k }, k, ret({ v: "sort", list: v(param), first: "a", second: "b", k: item, body: inOrder, at }));
// `return jobs.toSorted((a, b) => a.attempts - b.attempts);`
export const freshestFirst = sorts("freshestFirst", "jobs", JOBS, JOB, op("nat.le", field("a", "attempts"), field("b", "attempts")));
// `return xs.toSorted((a, b) => a - b);`
export const rising = sorts("rising", "xs", NATS, NAT, op("nat.le", v("a"), v("b")));
// `return slot.end <= slot.start;`
export const isEmpty = fnOf("isEmpty", { slot: SLOT }, BOOL, ret(op("nat.le", field("slot", "end"), field("slot", "start"))));
const twoSlots = { a: SLOT, b: SLOT };
// `return a.start < b.end && b.start < a.end;`
export const overlaps = fnOf("overlaps", twoSlots, BOOL, ret(op("bool.and", op("nat.lt", field("a", "start"), field("b", "end")), op("nat.lt", field("b", "start"), field("a", "end")))));
// `return outer.start <= inner.start && inner.end <= outer.end;`
export const contains = fnOf("contains", { outer: SLOT, inner: SLOT }, BOOL, ret(op("bool.and", op("nat.le", field("outer", "start"), field("inner", "start")), op("nat.le", field("inner", "end"), field("outer", "end")))));
// `return { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) };`
export const spanOf = fnOf("spanOf", twoSlots, SLOT, ret(record(SLOT, { start: op("nat.min", field("a", "start"), field("b", "start")), end: op("nat.max", field("a", "end"), field("b", "end")) })));
// `return freshestFirst(jobs.filter((job) => job.id === id));`
export const freshestOf = fnOf("freshestOf", { jobs: JOBS, id: STRING }, JOBS, ret(of(freshestFirst, { v: "over", how: "filter", list: v("jobs"), item: "job", k: JOB, body: op("string.eq", field("job", "id"), v("id")), at })));
// `let at = start; for (const x of xs) { if (x > at) break; at = Math.max(at, x); } return at;`
export const reach = fnOf("reach", { xs: NATS, start: NAT }, NAT, local("at", NAT, v("start")), {
  s: "each", item: "x", k: NAT, list: v("xs"), at,
  body: [{ s: "if", cond: op("nat.gt", v("x"), v("at")), yes: [{ s: "break", at }], no: [], at }, set("at", op("nat.max", v("at"), v("x")))],
}, ret(v("at")));
// `return { ...queue, running: queue.running.filter((j) => !(j.id === id)) };`
export const dropJob = fnOf("dropJob", { queue: QUEUE, id: STRING }, QUEUE, ret(queueWith({ running: overRunning("filter", op("bool.not", hasJobId)) })));
/** `<queue>.running.some((j) => j.id === id)`. */
export const isRunning = (of: Value): Value => ({ v: "over", how: "some", list: { v: "field", of, field: "running", at }, item: "j", k: JOB, body: hasJobId, at });
export const ROWS: K = { k: "array", item: FLAGS };
/** `<list>.length`. */
export const rowCount = (list: Value): Value => ({ v: "over", how: "count", list, k: FLAGS, at });
const countsWhen = (name: string, cond: Value): Stmt => ({ s: "if", cond, yes: [set(name, op("nat.add", v(name), lit(NAT, 1)))], no: [], at });
// `let first = 0; let second = 0; for (const row of rows) { if (row.a) first++; if (row.b) second++; } return { start: rows.length, end: first + second };`
export const tally = fnOf("tally", { rows: ROWS }, SLOT, local("first", NAT, lit(NAT, 0)), local("second", NAT, lit(NAT, 0)), {
  s: "each", item: "row", k: FLAGS, list: v("rows"), at, body: [countsWhen("first", field("row", "a")), countsWhen("second", field("row", "b"))],
}, ret(record(SLOT, { start: rowCount(v("rows")), end: op("nat.add", v("first"), v("second")) })));
/** `return { ...queue, waiting: [...queue.waiting, job], maxRunning: job.attempts };` */
const enter = fnOf("enter", { queue: QUEUE, job: JOB }, QUEUE, ret(queueWith({
  waiting: { v: "join", k: JOB, parts: [field("queue", "waiting"), { v: "list", k: JOB, items: [v("job")], at }], at }, maxRunning: field("job", "attempts"),
})));
const noJobs: Value = { v: "list", k: JOB, items: [], at };
// `let queue = { waiting: [], running: [], failed: [], maxRunning: 0, maxAttempts: 0 }; for (const job of jobs) queue = enter(queue, job); return queue;`
export const fill = fnOf("fill", { jobs: JOBS }, QUEUE, local("queue", QUEUE, record(QUEUE, { waiting: noJobs, running: noJobs, failed: noJobs, maxRunning: lit(NAT, 0), maxAttempts: lit(NAT, 0) })), {
  s: "each", item: "job", k: JOB, list: v("jobs"), at, body: [set("queue", of(enter, v("queue"), v("job")))],
}, ret(v("queue")));
const fns = [step, isPaid, isRefunded, isLive, amountOf, amountKept, isPay, replay, countFrom, count, onlyPays, addEach, repeat, flip, latch, lineTotal, applyCoupon, isFlat, higher, capped, cappedFlipped, lower, oneInOrder, seatLimit, seatsOrNone, seatsOf, reduce, canInvite, mirror, hasLabel, holds, moveTo, sameCity, describeLabel, labelText, addCard, removeCard, hasCard, pointedCards, pointedFirst, isPicked, pickedCards, removeCardBy, progressOf, isDoing, isDone, countSame, isSome, worth, mayOpen, clamp, freeSeats, canAdd, change, hasRoom, start, finish, size, freshestFirst, rising, isEmpty, overlaps, contains, spanOf, removeTitled, freshestOf, reach, dropJob, tally, enter, fill];

// --- laws ----------------------------------------------------------------------

/** What the tests need of `fns`: their defs, and laws about them. */
export const appOf = (fns: readonly HostFn[]) => {
  const names = (id: string) => fns.find((f) => f.id === id)?.name;
  const sigs = new Map(fns.map((f) => [f.id, { params: f.params.map((p) => p.k), ret: f.ret }]));
  const lowered = lowerFunctions(fns, decls, names);
  /** The Bend law `lhs == rhs` of two values of type `k`, for every value of `params` that makes each condition in `given` true, and the defs it has of its own. */
  const lawAndDefs = (name: string, params: Record<string, K>, lhs: Value, rhs: Value, given: readonly Value[], k: K) => {
    const host: HostLaw = { name, doc: [], at, k, params: Object.entries(params).map(([n, p]) => ({ name: n, k: p })), given, lhs, rhs };
    const { laws, defs, problems } = lowerLaws([host], sigs, decls, names);
    expect(problems).toEqual([]);
    return { l: laws[0]!, defs };
  };
  return {
    lowered,
    law: (name: string, params: Record<string, K>, lhs: Value, rhs: Value, given: readonly Value[] = [], k: K = STATE): BendLaw => lawAndDefs(name, params, lhs, rhs, given, k).l,
    /** A law whose sides or conditions read a field has defs of its own, which the module must hold. */
    lawWithDefs: (name: string, params: Record<string, K>, lhs: Value, rhs: Value, given: readonly Value[], k: K) => {
      const { l, defs } = lawAndDefs(name, params, lhs, rhs, given, k);
      return { l, module: moduleOf([...lowered.defs, ...defs]) };
    },
  };
};
export const { lowered, law, lawWithDefs } = appOf(fns);

export const firstPayWins = law("first_pay_wins", twoNats, after(after(pending, pay(v("a"))), pay(v("b"))), paid(v("a")));
export const refundReturns = law("refund_returns_the_amount", { a: NAT }, after(paid(v("a")), refund), refunded(v("a")));
export const refundOf = after(v("state"), refund);
export const refundedAmount = refunded(of(amountOf, v("state")));
export const refundOfPaid = law("refund_of_paid", { state: STATE }, refundOf, refundedAmount, [of(isPaid, v("state"))]);
export const refundedIsFinal = law("refunded_is_final", { events: EVENTS, n: NAT }, of(replay, v("events"), refunded(v("n"))), refunded(v("n")));
export const amountIsKept = law("amount_is_kept", { events: EVENTS, n: NAT }, of(amountKept, of(replay, v("events"), paid(v("n")))), v("n"), [], NAT);

// --- the real Bend -------------------------------------------------------------

const place = { bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform };
export const bend = nodeBend(place);
/** Lets as many searches run at once as a build runs checks: each has a checker of its own. */
const inTurn = atMost(checksAtOnce());
export const files = nodeFiles(process.platform);
export const o: TranslationImports = { types: "./types.bend", int: undefined, lemmas: "./nat.bend", strings: "./string.bend", lists: "./list.bend" };

/** What the files about `laws` can import: int.bend too when a law uses Int, as the build ships it. */
const importsOf = (laws: readonly BendLaw[]): TranslationImports => (usesAlias({ defs: [], laws }, INT_ALIAS) ? { ...o, int: "./int.bend" } : o);

/** A translated module: its text, and what each def in it is for. */
export type Module = { readonly text: string; readonly roles: Roles };
/** The module of `defs`. */
export const moduleOf = (defs: readonly BendDef[], source = "payments.ts"): Module => ({ text: emitTranslatedModule(defs, source, o), roles: rolesOf(defs) });
/** A module written by hand, with no def that `lowerFunctions` lifted out of another. */
export const writtenModule = (text: string): Module => ({ text, roles: new Map() });
const PAYMENTS = moduleOf(lowered.defs);

/** A temp folder holding the types and the translated module, and a writer into it. */
export const workspace = (module = PAYMENTS) => {
  const dir = mkdtempSync(join(tmpdir(), "bend-bridge-find-"));
  const write = (name: string, text: string): string => {
    const path = join(dir, name);
    writeFileSync(path, text);
    return path;
  };
  write("types.bend", emitBend(types, "types.ts"));
  write("payments-ts.bend", module.text);
  copyFileSync(NAT_BEND_PATH, join(dir, "nat.bend"));
  copyFileSync(STRING_BEND_PATH, join(dir, "string.bend"));
  copyFileSync(INT_BEND_PATH, join(dir, "int.bend"));
  copyFileSync(LIST_BEND_PATH, join(dir, "list.bend"));
  return write;
};

/** The longest one check may take, in milliseconds. None takes near it, so only a runaway one meets it. */
const CHECK_LIMIT = 120_000;

/** What a checker of `module` is opened on, for proofs of `laws`, in a folder of its own. */
export const inputFor = (laws: readonly BendLaw[], module?: Module): CheckerInput => {
  const folder = dirname(workspace(module)("payments.txt", ""));
  return { files, bend: bend.run, folder, module: "./payments-ts.bend", imports: importsOf(laws), limit: CHECK_LIMIT };
};

/** A search for proofs of `laws` over the checker `open` gives, counting the proofs it asks about, adding the body of each to `tried`, and naming the facts and defs it asks the type of. */
const searchOver = (open: (input: CheckerInput) => ProofChecker) =>
  (laws: readonly BendLaw[], limit = LIMIT, module = PAYMENTS, lemmas: typeof natLemmas = [], earlier = NO_EARLIER, tried: string[] = []) => inTurn(async () => {
    const printed: string[] = [];
    const real = open(inputFor(laws, module));
    const checker: SearchInput["checker"] = {
      check: (law, body, proven) => {
        tried.push(body.join("\n").trim());
        return real.check(law, body, proven);
      },
      goals: (law, body, proven) => {
        tried.push(body.join("\n").trim());
        return real.goals(law, body, proven);
      },
      typeOf: (term, scope, proven) => {
        printed.push(term);
        return real.typeOf(term, scope, proven);
      },
    };
    try {
      return { ...(await findProofs({ laws, decls, lemmas, earlier, checker, roles: module.roles, limit })), attempts: tried.length, printed };
    } finally {
      await real.close();
    }
  });

/** A search over Bend's checker as a build has it, loaded once. */
export const search = searchOver(openLoadedChecker);
/** The same search over the installed Bend. */
export const searchInstalled = searchOver(openBendChecker);

/** Those of `found` that prove one of the developer's laws. A search returns the helper laws it proved for a law still open too. */
export const ownOf = (found: readonly FoundProof[]): readonly FoundProof[] => found.filter((f) => !f.helps);

/** Bend's refusal of a `{==}`: its sides, and what is in scope there. */
export const mismatch = (expected: string, observed: string, context: Readonly<Record<string, string>> = {}): BendOutcome =>
  ({ kind: "mismatch", expected, observed, context: Object.entries(context).map(([name, type]) => ({ name, type })), def: "", line: 0 });

/** A checker with made-up answers: `refusal` says why it refuses a proof, or undefined where it accepts it, and `types` has the types it knows. It has no goal to show for an arm left open. */
export const madeUp = (refusal: (...asked: Parameters<ProofChecker["check"]>) => BendOutcome | undefined, types: Readonly<Record<string, string>> = {}): SearchInput["checker"] => {
  const refused = (outcome: BendOutcome): Refused => ({ kind: "refused", outcome, output: outcome.kind === "other" ? outcome.text : JSON.stringify(outcome) });
  return {
    check: (...asked) => {
      const outcome = refusal(...asked);
      return Promise.resolve(outcome ? refused(outcome) : { kind: "accepted" });
    },
    goals: (...asked) => {
      const outcome = refusal(...asked);
      return Promise.resolve(outcome ? refused(outcome) : { kind: "goals", goals: [] });
    },
    typeOf: (term) => Promise.resolve(types[term]),
  };
};

/** What the gate says of the proofs of `found`, in the files it reads. The helper laws are stated with `laws`. */
export const gate = async (laws: readonly BendLaw[], found: readonly FoundProof[], module?: Module): Promise<string> => {
  const write = workspace(module);
  const imports = importsOf(laws);
  write("payments-laws.bend", emitLawStatements([...laws, ...found.flatMap((f) => (f.helps ? [f.law] : []))], "payments.laws.ts", "./payments-ts.bend", imports));
  write("payments-found.bend", emitFoundProofs(found, "./payments-laws.bend", "./payments-ts.bend", imports));
  const r = await proveLaws(files, bend.run, write("payments-entry.bend", emitProofsEntry("./payments-found.bend", undefined)), { verdict: true });
  return r.ok ? r.status : r.output;
};
export const PROVEN = "ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)";
/** How a proof that is only `{==}` goes. */
export const computed: How = { method: "computation", on: [], uses: [] };
/** How many steps of `body` rewrite with `name`. */
export const stepsWith = (body: readonly string[] | undefined, name: string): number => body?.filter((line) => line.includes(`${name}(`) && line.trimStart().startsWith("%")).length ?? 0;
