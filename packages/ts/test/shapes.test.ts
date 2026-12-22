// How object spread, destructuring and top-level constants read into the host IR, in functions and in laws,
// and which of them are refused.
import { describe, expect, test } from "bun:test";
import { plain, read, type Fixture } from "./read.ts";

const T = { timeout: 60_000 };

const SHAPES: Fixture = {
  file: "shapes",
  imports: 'import type { Nat, U32 } from "@bend-bridge/ts";\nimport type { Bill, Line, Paid, Parcel, Shipment, Size } from "./types.ts";\n',
  types: `
export type Size = "large" | "small";
export interface Bill { id: string; totalCents: Nat }
export interface Paid { id: string; totalCents: Nat; size: Size }
export interface Line { sku: string; priceCents: Nat; qty: Nat; bill: Bill }
export interface Parcel { line: Line; tags: string[] }
export type Shipment = { status: "placed"; days: Nat } | { status: "shipped"; days: Nat } | { status: "cancelled" };
`,
};

const NAT = { k: "num", bend: "Nat" };
const U32 = { k: "num", bend: "U32" };
const STRING = { k: "string" };
const ref = (name: string) => ({ k: "ref", name });
const v = (name: string) => ({ v: "var", name });
const lit = (k: unknown, value: unknown) => ({ v: "lit", k, value });
const op = (name: string, ...args: unknown[]) => ({ v: "op", op: name, args });
const field = (of: string, name: string) => ({ v: "field", of: v(of), field: name });
const make = (type: string, fields: unknown, tag?: string) => ({ v: "make", type: ref(type), ...(tag === undefined ? {} : { tag }), fields });
const taken = (name: string, k: unknown, of: string, from = name) => ({ s: "let", name, k, value: field(of, from) });
const ret = (value: unknown) => ({ s: "return", value });

// `read` tags each line that starts with `export`, and only a function can be tagged, so the constant's is indented.
// A `case` that returns still carries the clauses after it: core drops what follows a return.
const FUNCTIONS = `
  export const MOST = 3;
const LIMIT: Nat = 1000;
const BONUS = 5;
const SMALL = 7 as const;
const CODE = "usd";
const ON = true;
const PLACED = "placed";
const TOP: Size = "large";
export function ship(state: Shipment): Shipment {
  switch (state.status) {
    case "placed": return { ...state, status: "shipped" };
    default: return state;
  }
}
export function delay(state: Shipment, days: Nat): Shipment {
  if (state.status === "shipped") return { ...state, days };
  return state;
}
export function charge(order: Bill, fee: Nat): Bill {
  if (order.totalCents <= 1000 && fee <= 1000) return { ...order, totalCents: order.totalCents + fee };
  return order;
}
export function narrowed(line: Paid): Bill { return { ...line }; }
export function copied(bill: Bill): Bill { const next = { ...bill }; return next; }
export function copied_written(bill: Bill): Bill { const next: Bill = { ...bill }; return next; }
export function replaced(bill: Bill, id: string): Bill { const next = { ...bill, id }; return next; }
export function replaced_written(bill: Bill, id: string): Bill { const next: Bill = { ...bill, id }; return next; }
export function whole(id: string, totalCents: Nat): Bill { const next = { totalCents, id }; return next; }
export function whole_written(id: string, totalCents: Nat): Bill { const next: Bill = { totalCents, id }; return next; }
export function local(item: Line): boolean { const { priceCents, qty } = item; return priceCents > qty; }
export function renamed(item: Line): Nat { const { priceCents: price } = item; return price; }
export function parameter({ priceCents, qty }: Line, line: Nat): boolean { return priceCents > qty && qty > line; }
export const arrow = ({ sku }: Line): string => sku;
export function nested(line: Line): Nat { const { bill: { totalCents: total } } = line; return total; }
export function nested_written(line: Line): Nat { const total = line.bill.totalCents; return total; }
export function deep({ line: { bill: { id }, sku } }: Parcel): boolean { return id === sku; }
export function deep_written(parcel: Parcel): boolean { const id = parcel.line.bill.id; const sku = parcel.line.sku; return id === sku; }
export function nested_loop(lines: Line[]): boolean { for (const { bill: { id } } of lines) if (id === "a") return true; return false; }
export function nested_loop_written(lines: Line[]): boolean { for (const line of lines) { const id = line.bill.id; if (id === "a") return true; } return false; }
export function loop(items: Line[], sku: string): boolean {
  for (const { sku, qty } of items) if (sku === "a" && qty > 2) return true;
  return sku === "b";
}
export function limited(total: Nat): boolean { return total > LIMIT || LIMIT < total; }
export function untyped(small: U32, total: Nat): boolean { return SMALL < small || total > BONUS; }
export function coded(code: string): boolean { return code === CODE; }
export function switched(on: boolean): boolean { return on ? ON : false; }
export function tagged(state: Shipment, size: Size): Size {
  switch (state.status) {
    case PLACED: return TOP;
    default: return TOP === size ? size : "small";
  }
}
export function placed(): Shipment { return { status: PLACED, days: BONUS }; }
`;

const { fns, laws, problems } = await read(
  SHAPES,
  "shapes-read",
  FUNCTIONS,
  `import { eq, implies, law, type Nat } from "@bend-bridge/ts";
import type { Bill } from "./types.ts";
import { MOST, arrow, charge, coded, limited, renamed } from "./shapes.ts";
const LEAST: Nat = 9;
const EUR = "eur";
export const counts = law((a: Nat) => implies(a > LEAST, () => eq(limited(a), a > MOST)));
export const texts = law((code: string) => implies(code === EUR, () => eq(coded(EUR), false)));
export const constant_first = law((bill: Bill) => eq(MOST, charge({ ...bill, id: EUR }, LEAST).totalCents));
export const typed_first = law((bill: Bill) => eq(LEAST, charge(bill, 0).totalCents));
`,
);

describe("what is read", () => {
  const fn = (name: string) => fns.find((f) => f.name === name);
  const body = (name: string): unknown => plain(fn(name)?.body);
  const lawOf = (name: string) => laws.find((l) => l.name === name);

  test("nothing is refused", () => {
    expect(problems).toEqual([]);
  });

  test("a spread supplies each field of the result's case that the literal doesn't write", () => {
    expect(body("ship")).toEqual([{ s: "branch", on: "state", arms: [{ tags: ["placed"], body: [ret(make("Shipment", { days: field("state", "days") }, "shipped")), ret(v("state"))] }], otherwise: [ret(v("state"))] }]);
    const sum = op("nat.add", field("order", "totalCents"), v("fee"));
    expect(plain(fn("charge")?.body[0])).toMatchObject({ s: "if", yes: [ret(make("Bill", { id: field("order", "id"), totalCents: sum }))] });
    expect(body("narrowed")).toEqual([ret(make("Bill", { id: field("line", "id"), totalCents: field("line", "totalCents") }))]);
  });

  test("a spread narrowed to one case says which case the object is", () => {
    expect(plain(fn("delay")?.body[0])).toMatchObject({ s: "branch", arms: [{ tags: ["shipped"], body: [ret(make("Shipment", { days: v("days") }, "shipped"))] }] });
  });

  test("an object with no declared type is of the one declared type its structure equals", () => {
    expect(body("replaced")).toEqual([{ s: "let", name: "next", k: ref("Bill"), value: make("Bill", { id: v("id"), totalCents: field("bill", "totalCents") }) }, ret(v("next"))]);
    for (const name of ["copied", "replaced", "whole"]) expect(body(name)).toEqual(body(`${name}_written`));
  });

  test("a pattern is one let per name, each a field read", () => {
    const over = op("nat.gt", v("priceCents"), v("qty"));
    expect(body("local")).toEqual([taken("priceCents", NAT, "item"), taken("qty", NAT, "item"), ret(over)]);
    expect(body("renamed")).toEqual([taken("price", NAT, "item", "priceCents"), ret(v("price"))]);
  });

  test("a nested pattern reads as the field path to each name, in a const, a parameter and a loop's head", () => {
    expect(body("nested")).toEqual([{ s: "let", name: "total", k: NAT, value: { v: "field", of: field("line", "bill"), field: "totalCents" } }, ret(v("total"))]);
    for (const name of ["nested", "deep", "nested_loop"]) {
      expect(plain(fn(name)?.params)).toEqual(plain(fn(`${name}_written`)?.params));
      expect(body(name)).toEqual(body(`${name}_written`));
    }
  });

  test("a parameter's pattern gives the parameter a name no other one has", () => {
    expect(plain(fn("parameter")?.params)).toEqual([{ name: "line2", k: ref("Line") }, { name: "line", k: NAT }]);
    expect(body("parameter")).toEqual([taken("priceCents", NAT, "line2"), taken("qty", NAT, "line2"), ret(op("bool.and", op("nat.gt", v("priceCents"), v("qty")), op("nat.gt", v("qty"), v("line"))))]);
    expect(body("arrow")).toEqual([taken("sku", STRING, "line"), ret(v("sku"))]);
  });

  test("a loop head's pattern is read at the top of the loop's body", () => {
    const test = op("bool.and", op("string.eq", v("sku2"), lit(STRING, "a")), op("nat.gt", v("qty"), lit(NAT, 2)));
    expect(body("loop")).toEqual([
      { s: "each", item: "line", k: ref("Line"), list: v("items"), body: [taken("sku2", STRING, "line", "sku"), taken("qty", NAT, "line"), { s: "if", cond: test, yes: [ret(lit({ k: "bool" }, true))], no: [] }] },
      ret(op("string.eq", v("sku"), lit(STRING, "b"))),
    ]);
  });

  test("a constant is its literal, of its own type or the one its place wants", () => {
    const limit = lit(NAT, 1000);
    expect(body("limited")).toEqual([ret(op("bool.or", op("nat.gt", v("total"), limit), op("nat.lt", limit, v("total"))))]);
    expect(body("untyped")).toEqual([ret(op("bool.or", op("u32.lt", lit(U32, 7), v("small")), op("nat.gt", v("total"), lit(NAT, 5))))]);
    expect(body("coded")).toEqual([ret(op("string.eq", v("code"), lit(STRING, "usd")))]);
    expect(body("switched")).toEqual([ret({ v: "pick", cond: v("on"), yes: lit({ k: "bool" }, true), no: lit({ k: "bool" }, false) })]);
  });

  test("a constant is a tag wherever a string literal is one", () => {
    const large = make("Size", {}, "large");
    const other = { v: "pick", cond: { v: "is", of: v("size"), type: ref("Size"), tags: ["large"] }, yes: v("size"), no: make("Size", {}, "small") };
    expect(body("tagged")).toEqual([{ s: "branch", on: "state", arms: [{ tags: ["placed"], body: [ret(large), ret(other)] }], otherwise: [ret(other)] }]);
    expect(body("placed")).toEqual([ret(make("Shipment", { days: lit(NAT, 5) }, "placed"))]);
  });

  test("a law takes a spread, and constants of its own file and of one it imports", () => {
    expect(plain(lawOf("counts"))).toMatchObject({ given: [op("nat.gt", v("a"), lit(NAT, 9))], rhs: op("nat.gt", v("a"), lit(NAT, 3)) });
    expect(plain(lawOf("texts"))).toMatchObject({ given: [op("string.eq", v("code"), lit(STRING, "eur"))], lhs: { v: "call", args: [lit(STRING, "eur")] } });
    const bill = make("Bill", { id: lit(STRING, "eur"), totalCents: field("bill", "totalCents") });
    expect(plain(lawOf("constant_first"))).toMatchObject({ lhs: lit(NAT, 3), rhs: { v: "field", of: { v: "call", args: [bill, lit(NAT, 9)] } }, k: NAT });
    expect(plain(lawOf("typed_first"))).toMatchObject({ lhs: lit(NAT, 9), k: NAT });
  });
});

test("every form Bend can't keep is refused, with its fix", async () => {
  const ONE_SPREAD = "put the one spread first";
  const WRITE_IT = "write the field in the literal";
  const NAME_IT = "name the value and read its fields";
  const PARAMETER = "pass it in as a parameter";
  const UNTYPED = ["this object's type isn't one of your declared types", "give it a declared type (a return type, a parameter type, or a typed variable)"] as const;
  const notLiteral = (name: string) => `\`${name}\` is a top-level constant, and its value isn't a number, string or boolean literal`;
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["const x: Paid = { ...bill }; return on;", "`bill` has no field size, and this object needs it", WRITE_IT],
    ["const x: Bill = { ...wrong }; return on;", "`wrong` has a U32 as its totalCents, and this object needs a Nat", WRITE_IT],
    ["const x: Bill = { totalCents: 1, ...bill }; return on;", "a spread after a field isn't translated yet", ONE_SPREAD],
    ["const x: Bill = { ...bill, ...bill }; return on;", "a spread after another spread isn't translated yet", ONE_SPREAD],
    ["const x: Shipment = { ...state }; return on;", "`state` doesn't say which case of Shipment this object is", 'write the case, e.g. `status: "placed"`'],
    ['const x: Shipment = { ...state, status: "shipped" }; return on;', "`state` has no field days, and this object needs it", WRITE_IT],
    ['if (state.status === "placed" && on) { const x: Shipment = { ...state, status: "shipped" }; } return on;', "`state.days` is read where state's case isn't known", "test the tag in its own if first, and put the rest inside it"],
    ['const next = { ...bill, note: "a" }; return on;', ...UNTYPED],
    ["const next = { ...point }; return on;", ...UNTYPED],
    ["const { qty = 0 } = line; return on;", "a default in a pattern (`qty = 0`) isn't translated yet", NAME_IT],
    ["const { sku, ...others } = line; return on;", "a rest pattern (`...others`) isn't translated yet", NAME_IT],
    ['const { bill: { id = "x" } } = line; return on;', "a default in a pattern (`qty = 0`) isn't translated yet", NAME_IT],
    ["const { bill: { id, ...others } } = line; return on;", "a rest pattern (`...others`) isn't translated yet", NAME_IT],
    ["const { tags: [first] } = parcel; return on;", "an array pattern inside an object pattern isn't translated yet", NAME_IT],
    ["const { tags: { length } } = parcel; return on;", "a pattern takes apart a string[] here, and only a record can be", NAME_IT],
    ["const [first] = line; return on;", "an array pattern takes apart a Line here, and only an array can be", NAME_IT],
    ["const { status } = state; return on;", "a pattern takes apart a Shipment here, and only a record can be", NAME_IT],
    ["for (const { qty = 0 } of lines) return on; return on;", "a default in a pattern (`qty = 0`) isn't translated yet", NAME_IT],
    ["const { sku } = line; line.sku = sku; return on;", "`line.sku` is assigned here, and the caller would see the change", "build a new object: { ...line, sku }"],
    ["line.qty = 2; return on;", "`line.qty` is assigned here, and the caller would see the change", "build a new object: { ...line, qty: ... }"],
    ["return now > CALLED;", notLiteral("CALLED"), PARAMETER],
    ["return now > COPIED;", notLiteral("COPIED"), PARAMETER],
    ["return now > OBJECT.most;", notLiteral("OBJECT"), PARAMETER],
  ];
  const params = "on: boolean, now: Nat, bill: Bill, wrong: Wrong, state: Shipment, line: Line, lines: Line[], parcel: Parcel, point: Point, offset: Offset";
  const constants = "const CALLED = Math.max(1, 2);\nconst FIRST = 1;\nconst COPIED = FIRST;\nconst OBJECT = { most: 3 };\nexport interface Wrong { id: string; totalCents: U32 }\nexport interface Point { x: Nat; y: Nat }\nexport interface Offset { x: Nat; y: Nat }\n";
  const functions = cases.map(([code], i) => `export function f${i}(${params}): boolean { ${code} }\n`);
  const parameter = "export function parameter({ bill: { id = \"x\" } }: Line): string { return id; }\n";
  const refused = await read({ ...SHAPES, imports: SHAPES.imports + constants }, "shapes-refused", functions.join("") + parameter);
  const found = [...cases.map(([, problem, fix]) => [problem, fix]), ["a default in a pattern (`qty = 0`) isn't translated yet", NAME_IT]];
  expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(found);
  expect(refused.fns.map((f) => f.name)).toEqual(["step"]);
}, T);

describe("a union tagged by a boolean", () => {
  const RESULTS: Fixture = {
    file: "results",
    imports: 'import type { Nat } from "@bend-bridge/ts";\nimport type { Result } from "./types.ts";\n',
    types: "export type Result = { ok: true; seats: Nat } | { ok: false; reason: string };\n",
  };
  const PARAMS = "r: Result, other: Result, on: boolean, n: Nat";
  const BOOL = { k: "bool" };
  const held = (of: string) => ({ v: "is", of: v(of), type: ref("Result"), tags: ["true"] });
  const readAll = (name: string, bodies: readonly (readonly [ret: string, code: string, ...unknown[]])[]) =>
    read(RESULTS, name, `const YES = true;\n${bodies.map(([type, code], i) => `export function f${i}(${PARAMS}): ${type} { ${code} }\n`).join("")}`);

  test("is narrowed by each test of its tag", async () => {
    const seats = ret(field("r", "seats"));
    const zero = ret(lit(NAT, 0));
    const branch = (tags: readonly string[], body: unknown[], otherwise: unknown[]) => ({ s: "branch", on: "r", arms: [{ tags, body }], otherwise });
    const whenTrue = [branch(["true"], [seats], [zero])];
    const cases: readonly (readonly [ret: string, code: string, body: unknown])[] = [
      ["Nat", "if (r.ok) return r.seats; else return 0;", whenTrue],
      ["Nat", "if (r.ok === true) return r.seats; else return 0;", whenTrue],
      ["Nat", "if (true === r.ok) return r.seats; else return 0;", whenTrue],
      ["Nat", "if (r.ok === YES) return r.seats; else return 0;", whenTrue],
      ["Nat", "if (!r.ok) return 0; else return r.seats;", whenTrue],
      ["Nat", "if (!(r.ok)) return 0; else return r.seats;", whenTrue],
      ["Nat", "if (r.ok !== true) return 0; else return r.seats;", whenTrue],
      ["Nat", "if (r.ok === false) return 0; else return r.seats;", [branch(["false"], [zero], [seats])]],
      ["Nat", "if (r.ok !== false) return r.seats; else return 0;", [branch(["false"], [zero], [seats])]],
      ["Nat", "if (!r.ok) return 0; return r.seats;", [branch(["true"], [], [zero]), seats]],
      ["Nat", "switch (r.ok) { case true: return r.seats; case false: return 0; }", [{ s: "branch", on: "r", arms: [{ tags: ["true"], body: [seats, zero] }, { tags: ["false"], body: [zero] }], otherwise: [] }]],
    ];
    const { fns, problems } = await readAll("shapes-bool-tests", cases);
    expect(problems).toEqual([]);
    for (const [i, [, code, body]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, body]);
  }, T);

  test("has its tag read as the test for true, wherever a boolean goes", async () => {
    const not = (x: unknown) => op("bool.not", x);
    const cases: readonly (readonly [ret: string, code: string, value: unknown])[] = [
      ["boolean", "return r.ok;", held("r")],
      ["boolean", "return !r.ok;", not(held("r"))],
      ["boolean", "return r.ok && on;", op("bool.and", held("r"), v("on"))],
      ["boolean", "return on || r.ok;", op("bool.or", v("on"), held("r"))],
      ["boolean", "return r.ok === false;", not(held("r"))],
      ["boolean", "return r.ok !== false;", held("r")],
      ["boolean", "return r.ok === on;", { v: "pick", cond: v("on"), yes: held("r"), no: not(held("r")) }],
      ["boolean", "return on !== r.ok;", { v: "pick", cond: v("on"), yes: not(held("r")), no: held("r") }],
      ["boolean", "return r.ok === other.ok;", { v: "pick", cond: held("other"), yes: held("r"), no: not(held("r")) }],
      ["Nat", "return r.ok ? n : 0;", { v: "pick", cond: held("r"), yes: v("n"), no: lit(NAT, 0) }],
      ["Result", "return { ok: true, seats: n };", make("Result", { seats: v("n") }, "true")],
      ["Result", 'return on ? { ok: YES, seats: n } : { ok: false, reason: "full" };', { v: "pick", cond: v("on"), yes: make("Result", { seats: v("n") }, "true"), no: make("Result", { reason: lit(STRING, "full") }, "false") }],
    ];
    const { fns, problems } = await readAll("shapes-bool-values", cases);
    expect(problems).toEqual([]);
    for (const [i, [, code, value]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, [ret(value)]]);
    const passed = await read(RESULTS, "shapes-bool-passed", "export function f(on: boolean): boolean { return on; }\nexport function g(r: Result): boolean { const ok = r.ok; return f(ok); }\n");
    expect(passed.problems).toEqual([]);
    expect(plain(passed.fns.find((f) => f.name === "g")?.body[0])).toEqual({ s: "let", name: "ok", k: BOOL, value: held("r") });
  }, T);

  test("is refused where a string tag's union is", async () => {
    const LOOSE = ["`r.seats` is read where r's case isn't known", "test the tag in its own if first, and put the rest inside it"] as const;
    const cases: readonly (readonly [ret: string, code: string, problem: string, fix: string])[] = [
      ["Nat", "return r.ok ? r.seats : 0;", ...LOOSE],
      ["boolean", "return r.ok && r.seats > 0;", ...LOOSE],
      ["boolean", "const ok = r.ok; return ok ? r.seats > 0 : on;", ...LOOSE],
      ["Result", "const next: Result = { ...r }; return next;", "`r` doesn't say which case of Result this object is", "write the case, e.g. `ok: true`"],
    ];
    const { problems } = await readAll("shapes-bool-refused", cases);
    expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, , problem, fix]) => [problem, fix]));
  }, T);
});
