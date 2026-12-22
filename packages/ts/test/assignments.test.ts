// How a local is given a value: one declared with none, `??=`, `||=` and `&&=`, a step whose value is used, `[a, b] = [b, a]` and the rest of a record,
// each as the host IR it reads as, and each form of them that is refused.
import { describe, expect, test } from "bun:test";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 600_000 };

const ASSIGNED: Fixture = {
  file: "assigned",
  imports: 'import type { F32, Int, Nat } from "@bend-bridge/ts";\nimport type { Chain, Item, Kind, Named, Pair, State, User } from "./types.ts";\n',
  types: `
export type Kind = "small" | "large";
export interface Item { id: string; name: string; qty: Nat }
export interface Named { name: string; qty: Nat }
export interface User { name: string; nickname?: string; active: boolean }
export interface Extras { nickname?: string; active: boolean }
export type State = { status: "open"; since: Nat } | { status: "closed" };
export type Pair = [string, Nat];
export interface Chain { next: Chain }
`,
};
const PARAMS = "a: Nat, b: Nat, on: boolean, text: string, note: string | undefined, gone: string | null, kind: Kind, item: Item, user: User, ns: Nat[], chain: Chain";

const NAT = { k: "num", bend: "Nat" };
const STRING = { k: "string" };
const BOOL = { k: "bool" };
const MAYBE = { k: "maybe", inner: STRING, style: "undefined" };
const ref = (name: string) => ({ k: "ref", name });
const v = (name: string) => ({ v: "var", name });
const lit = (k: unknown, value: unknown) => ({ v: "lit", k, value });
const nat = (value: number) => lit(NAT, value);
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const field = (of: string, name: string) => ({ v: "field", of: v(of), field: name });
const make = (type: string, fields: unknown, tag?: string) => ({ v: "make", type: ref(type), ...(tag !== undefined && { tag }), fields });
const let_ = (name: string, k: unknown, value: unknown) => ({ s: "let", name, k, value });
const set = (name: string, value: unknown) => ({ s: "set", name, value });
const ret = (value: unknown) => ({ s: "return", value });
const when = (cond: unknown, yes: unknown[], no: unknown[] = []) => ({ s: "if", cond, yes, no });
const more = (name: string) => set(name, op("nat.add", v(name), nat(1)));

type Case = readonly [ret: string, code: string, body: readonly unknown[]];

/** The body each of `cases` reads as, once every one of them is read with no problem. */
const bodiesOf = async (name: string, cases: readonly Case[], above = ""): Promise<readonly unknown[]> => {
  const { fns, problems } = await read(ASSIGNED, name, above + cases.map(([type, code], i) => `export function f${i}(${PARAMS}): ${type} { ${code} }\n`).join(""));
  expect(problems).toEqual([]);
  return cases.map((_, i) => plain(fns.find((f) => f.name === `f${i}`)?.body));
};

/** Each case beside what it reads as, so that a failure says which it is. */
const readsAs = async (name: string, cases: readonly Case[], above?: string): Promise<void> => {
  const bodies = await bodiesOf(name, cases, above);
  expect(cases.map(([, code], i) => [code, bodies[i]])).toEqual(cases.map(([, code, body]) => [code, [...body]]));
};

const refusals = async (name: string, cases: readonly (readonly [code: string, problem: string, fix: string])[]): Promise<void> => {
  const { problems } = await read(ASSIGNED, name, cases.map(([code], i) => `export function f${i}(${PARAMS}): boolean { ${code} return on; }\n`).join(""));
  expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
};

describe("a local declared with no value", () => {
  test("starts as a value that stands for none, and is set on each path", async () => {
    const many = op("nat.gt", v("a"), nat(9));
    await readsAs("assigned-none", [
      ["string", 'let label: string; if (a > 9) label = "many"; else label = "few"; return label;', [let_("label", STRING, lit(STRING, "")), when(many, [set("label", lit(STRING, "many"))], [set("label", lit(STRING, "few"))]), ret(v("label"))]],
      ["Nat", "let n: Nat; n = a; return n;", [let_("n", NAT, nat(0)), set("n", v("a")), ret(v("n"))]],
      ["Nat", 'let n: Nat; switch (kind) { case "small": n = 1; break; case "large": n = 2; break; } return n;', [
        let_("n", NAT, nat(0)), { s: "branch", on: "kind", arms: [{ tags: ["small"], body: [set("n", nat(1))] }, { tags: ["large"], body: [set("n", nat(2))] }], otherwise: [] }, ret(v("n")),
      ]],
    ]);
  }, T);

  test("of any type the reader holds has a value to stand for it, and one that can be `undefined` is that", async () => {
    const standing: readonly (readonly [type: string, value: unknown])[] = [
      ["boolean", lit(BOOL, false)],
      ["Int", lit({ k: "num", bend: "Int" }, 0)],
      ["Nat[]", { v: "list", k: NAT, items: [] }],
      // The reader keeps string literals in an order of its own.
      ["Kind", make("Kind", {}, "large")],
      ["Item", make("Item", { id: lit(STRING, ""), name: lit(STRING, ""), qty: nat(0) })],
      ["User", { v: "make", type: ref("User"), fields: { name: lit(STRING, ""), nickname: { v: "none" }, active: lit(BOOL, false) } }],
      ["State", make("State", { since: nat(0) }, "open")],
      ["Pair", { v: "tuple", items: [lit(STRING, ""), nat(0)], k: ref("Pair") }],
      ["Record<string, Nat>", { v: "entries", entries: [] }],
      ["string | undefined", { v: "none", k: MAYBE }],
      ["string | null", { v: "none" }],
      ["Date", nat(0)],
    ];
    const bodies = await bodiesOf("assigned-standing", standing.map(([type]) => ["boolean", `let x: ${type}; return on;`, []]));
    for (const [i, [type, value]] of standing.entries()) expect([type, bodies[i]]).toMatchObject([type, [{ s: "let", name: "x", value }, ret(v("on"))]]);
  }, T);

  test("is read in a callback only once every path has given it a value", async () => {
    const bodies = await bodiesOf("assigned-callback", [
      ["boolean", "let most: Nat; if (on) most = 1; else { most = 2; } return ns.some((n) => n > most);", []],
      ["boolean", "let most: Nat; switch (a) { case 1: case 2: most = 1; break; default: most = 2; } return ns.some((n) => n > most);", []],
      ["boolean", "let least: Nat | undefined; return ns.some((n) => least === undefined);", []],
    ]);
    for (const body of bodies) expect(body).toMatchObject([{ s: "let" }, ...(body === bodies[2] ? [] : [{ s: "if" }]), { s: "return" }]);
    const early = (name: string) => [`this callback names \`${name}\`, which may have no value yet: TypeScript doesn't check that in a callback`, `copy it into a const after it is assigned, and use that in the callback: \`const held = ${name};\``] as const;
    await refusals("assigned-callback-early", [
      ["let most: Nat; const any = ns.some((n) => n > most); most = 1;", ...early("most")],
      ["let most: Nat; if (on) most = 1; const any = ns.some((n) => n > most);", ...early("most")],
    ]);
  }, T);

  test("is refused where nothing says its type, where TypeScript is told not to check it, and where no value can stand for it", async () => {
    await refusals("assigned-none-refused", [
      ["let x; x = 1;", "`x` has no value and no type", "write its type, e.g. `let x: Nat;`, or give it its value where it is declared"],
      ["let x!: Nat;", "`x!` tells TypeScript not to check that `x` has a value where it is read", "remove the `!`, and give the local a value on every path that reads it"],
      ["let x: Chain; x = chain;", "`x` has no value, and nothing can stand for a Chain until it has one", "give the local its value where it is declared"],
      ["let x: F32;", "`x` has no value, and nothing can stand for a F32 until it has one", "give the local its value where it is declared"],
    ]);
  }, T);
});

describe("an assignment that its target decides", () => {
  test("is the `if` it means, on a local and on a field of a fresh copy", async () => {
    const none = lit(STRING, "none");
    const bodies = await bodiesOf("assigned-where", [
      ["string", 'let label = note; label ??= "none"; return label;', []],
      ["string", 'let label = gone; label ??= "none"; return label;', []],
      ["User", "const next = { ...user }; next.nickname ??= next.name; return next;", []],
      ["boolean", "let x = on; x ||= a > b; return x;", []],
      ["boolean", "let x = on; x &&= a > b; return x;", []],
      ["boolean", 'let label = note; if (on) label ??= "none"; return label === undefined;', []],
      ["boolean", "let label = note; label ??= user.nickname; return label === undefined;", []],
    ]);
    for (const [i, value] of [[5, { v: "some", value: none }], [6, field("user", "nickname")]] as const) {
      const branch = { s: "branch", on: "label", arms: [{ tags: ["none"], body: [{ s: "set", name: "label", value }] }], otherwise: [] };
      expect(bodies[i]).toMatchObject([{ s: "let", name: "label" }, i === 5 ? { s: "if", cond: v("on"), yes: [branch] } : branch, { s: "return" }]);
    }
    // A local that is never absent after it is a plain one from there on.
    for (const body of bodies.slice(0, 2)) expect(body).toMatchObject([{ s: "let", name: "label" }, { s: "let", name: "label2", k: STRING, value: { v: "when", of: v("label"), none } }, ret(v("label2"))]);
    expect(bodies[2]).toMatchObject([{ s: "let", name: "next" }, { s: "if", cond: { v: "is", of: field("next", "nickname"), tags: ["none"] }, yes: [{ s: "set", name: "next", value: { v: "make", fields: { nickname: { v: "some", value: field("next", "name") } } } }], no: [] }, ret(v("next"))]);
    const larger = op("nat.gt", v("a"), v("b"));
    expect(bodies[3]).toEqual([let_("x", BOOL, v("on")), when(op("bool.not", v("x")), [set("x", larger)]), ret(v("x"))]);
    expect(bodies[4]).toEqual([let_("x", BOOL, v("on")), when(v("x"), [set("x", larger)]), ret(v("x"))]);
  }, T);

  test("is refused where the target is never absent or no boolean, and where it can't be assigned to", async () => {
    const truthy = (text: string, kind: string, token: string) => `\`${text}\` is a ${kind}, and \`${token}\` goes by truthiness, where JavaScript also takes 0, "" and absent as false`;
    const WRITE_IF = "write an `if` with the comparison, and a plain assignment inside it";
    await refusals("assigned-where-refused", [
      ["let x = a; x ||= 1;", truthy("x", "Nat", "||="), WRITE_IF],
      ['let x = text; x &&= "a";', truthy("x", "string", "&&="), WRITE_IF],
      ['let x = note; x ||= "a";', truthy("x", "string | undefined", "||="), "write `x ??= ...` where only an absent value is replaced"],
      ["let x = a; x ??= 1;", "`x` is a Nat here, which is never absent", "remove the assignment"],
      ['note ??= "a";', "`note` is a parameter, and it is assigned here", "copy it into a let local first"],
      ['user.nickname ??= "a";', "`user.nickname` is assigned here, and the caller would see the change", "build a new object: { ...user, nickname: ... }"],
      ['let x = note; const y = (x ??= "a");', "this operator (`??=`) isn't translated yet", "write an `if` with a plain assignment inside it"],
    ]);
  }, T);
});

describe("a step whose value is used", () => {
  test("is a statement of its own: after what uses it for `x++`, and before that for `++x`", async () => {
    const start = let_("x", NAT, v("a"));
    const less = set("x", op("nat.sub", v("x"), nat(1)));
    const twice = (of: unknown) => ({ v: "call", fn: "src/assigned.ts#twice", args: [of] });
    const push = set("out", { v: "join", k: NAT, parts: [v("out"), { v: "list", k: NAT, items: [v("x")] }] });
    await readsAs("assigned-steps", [
      ["Nat", "let x = a; const id = x++; return id;", [start, let_("id", NAT, v("x")), more("x"), ret(v("id"))]],
      ["Nat", "let x = a; const id = ++x; return id;", [start, more("x"), let_("id", NAT, v("x")), ret(v("id"))]],
      ["Nat", "let x = a; let y = b; if (x > 0) { y = --x; } return y;", [start, let_("y", NAT, v("b")), when(op("nat.gt", v("x"), nat(0)), [less, set("y", v("x"))]), ret(v("y"))]],
      ["Nat", "let x = a; const y = twice(x++); return y;", [start, let_("y", NAT, twice(v("x"))), more("x"), ret(v("y"))]],
      ["Nat", "let x = a; return twice(twice(++x));", [start, more("x"), ret(twice(twice(v("x"))))]],
      ["Nat", "let x = a; return x++;", [start, ret(v("x"))]],
      ["Nat[]", "let x = a; const out: Nat[] = []; for (const n of ns) out.push(x++); return out;", [start, let_("out", { k: "array", item: NAT }, { v: "list", k: NAT, items: [] }), { s: "each", item: "n", k: NAT, list: v("ns"), body: [push, more("x")] }, ret(v("out"))]],
    ], "export function twice(n: Nat): Nat { return n; }\n");
  }, T);

  test("is refused anywhere else, and where the rest of its statement names what it steps", async () => {
    const OWN_LINE = ["`++` isn't translated yet", "write `x += 1` on a line of its own"] as const;
    await refusals("assigned-steps-refused", [
      ["let x = a; const y = x++ + 1;", ...OWN_LINE],
      ["let x = a; const y = on ? x++ : 1;", ...OWN_LINE],
      ["let x = a; x = x++;", ...OWN_LINE],
      ["let x = a; const y = Math.max(x++, x);", ...OWN_LINE],
      ["let x = a; let y = b; y += x++;", ...OWN_LINE],
      ["let x = a; if (x++ > 1) return true;", ...OWN_LINE],
      ["const y = a++;", "`a` is a parameter, and it is assigned here", "copy it into a let local first"],
    ]);
  }, T);
});

describe("an array pattern assigned from an array literal", () => {
  test("reads every item before it sets any name", async () => {
    await readsAs("assigned-pairs", [
      ["Nat", "let x = a; let y = b; [x, y] = [y, x]; return y;", [let_("x", NAT, v("a")), let_("y", NAT, v("b")), let_("nat", NAT, v("y")), let_("nat2", NAT, v("x")), set("x", v("nat")), set("y", v("nat2")), ret(v("y"))]],
    ]);
  }, T);

  test("is refused from any other value, to anything but a `let` local, and with another number of items", async () => {
    const DESTRUCTURING = ["destructuring isn't translated yet", "assign one local at a time"] as const;
    await refusals("assigned-pairs-refused", [
      ["let x = a; let y = b; [x, y] = [y];", ...DESTRUCTURING],
      ["let x = a; [x] = ns;", ...DESTRUCTURING],
      ["const next = { ...item }; [next.qty] = [a];", ...DESTRUCTURING],
      ["let x = a; [x, a] = [a, x];", "`a` is a parameter, and it is assigned here", "copy it into a let local first"],
    ]);
  }, T);
});

test("the rest of a record is a record of the fields its pattern doesn't name", async () => {
  const rest = make("Named", { name: field("item", "name"), qty: field("item", "qty") });
  const bodies = await bodiesOf("assigned-rest", [
    ["Named", "const { id, ...rest } = item; return rest;", []],
    ["string", "const { name, ...others } = user; return others.nickname ?? name;", []],
    ["boolean", "return [item].some(({ id, ...rest }) => rest.qty > a);", []],
  ]);
  expect(bodies[0]).toEqual([let_("id", STRING, field("item", "id")), let_("rest", ref("Named"), rest), ret(v("rest"))]);
  expect(bodies[1]).toMatchObject([let_("name", STRING, field("user", "name")), { s: "let", name: "others", k: ref("Extras"), value: { v: "make", fields: { nickname: field("user", "nickname"), active: field("user", "active") } } }, { s: "return" }]);
  expect(bodies[2]).toMatchObject([{ s: "return", value: { v: "over", how: "some", body: { v: "op", op: "nat.gt" } } }]);
}, T);

test("the rest of a record is refused where no declared type has its fields", async () => {
  await refusals("assigned-rest-refused", [
    ["const { id, name, ...rest } = item;", "`...rest` leaves { qty: Nat; }, which is none of your declared types", "declare a type with those fields and use it in the function's signature, or read the fields by name"],
  ]);
}, T);
