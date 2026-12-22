// How object spread, destructuring, tuples and top-level constants read into the host IR, in functions and in laws,
// and which of them are refused.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { declsByName, lowerFunctions } from "@bend-bridge/core";
import { WORK } from "./helpers.ts";
import { plain, read, typesOf, type Fixture } from "./read.ts";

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
const INT = { k: "num", bend: "Int" };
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
export function deep_default({ line: { bill: { id = "x" }, sku = id } }: Parcel): boolean { return id === sku; }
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
    expect(body("ship")).toEqual([{ s: "branch", on: "state", arms: [{ tags: ["placed"], body: [ret(make("Shipment", { days: field("state", "days") }, "shipped"))] }], otherwise: [ret(v("state"))] }]);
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

  test("an array pattern in an object pattern reads the item by its position, absent past the array's end", async () => {
    const parcel = field("parcel", "tags");
    const first = { s: "let", name: "first", k: { k: "maybe", inner: STRING, style: "undefined" }, value: { v: "at", list: parcel, index: lit(NAT, 0) } };
    const others = { s: "let", name: "others", k: { k: "array", item: STRING }, value: { v: "slice", list: parcel, from: lit(NAT, 1) } };
    const { fns, problems } = await read(SHAPES, "shapes-array-in-object", "export function local(parcel: Parcel): boolean { const { tags: [first, ...others] } = parcel; return first === undefined; }\nexport function parameter({ tags: [first, ...others] }: Parcel): boolean { return first === undefined; }\n");
    expect(problems).toEqual([]);
    for (const name of ["local", "parameter"]) expect(plain(fns.find((f) => f.name === name)?.body)).toMatchObject([first, others, { s: "return", value: { v: "is", of: v("first"), tags: ["none"] } }]);
  }, T);

  test("a default of a field that is never undefined is left out", () => {
    expect(body("deep_default")).toEqual(body("deep_written"));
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
    expect(body("tagged")).toEqual([{ s: "branch", on: "state", arms: [{ tags: ["placed"], body: [ret(large)] }], otherwise: [ret(other)] }]);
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
    ['if (on && state.status === "placed") { const x: Shipment = { ...state, status: "shipped" }; } return on;', "`state.days` is read where state's case isn't known", "test the tag in its own if first, and put the rest inside it"],
    ['const next = { ...bill, note: "a" }; return on;', ...UNTYPED],
    ["const next = { ...point, z: now + 1 }; return on;", ...UNTYPED],
    ["const { sku, ...others } = line; return on;", "a rest pattern (`...others`) isn't translated yet", NAME_IT],
    ["const { bill: { id, ...others } } = line; return on;", "a rest pattern (`...others`) isn't translated yet", NAME_IT],
    ["const { tags: [, second] } = parcel; return on;", "a hole in an array pattern (`[, b]`) isn't translated yet", "read the item by its position, e.g. `const b = xs[1]`"],
    ["const { bill: [first] } = line; return on;", "an array pattern takes apart a Bill here, and only an array or a tuple can be", NAME_IT],
    ["const { tags: { length } } = parcel; return on;", "a pattern takes apart a string[] here, and only a record can be", NAME_IT],
    ["const [first] = line; return on;", "an array pattern takes apart a Line here, and only an array or a tuple can be", NAME_IT],
    ["const { status } = state; return on;", "a pattern takes apart a Shipment here, and only a record can be", NAME_IT],
    ["for (const { qty, ...others } of lines) return on; return on;", "a rest pattern (`...others`) isn't translated yet", NAME_IT],
    ["const { sku } = line; line.sku = sku; return on;", "`line.sku` is assigned here, and the caller would see the change", "build a new object: { ...line, sku }"],
    ["line.qty = 2; return on;", "`line.qty` is assigned here, and the caller would see the change", "build a new object: { ...line, qty: ... }"],
    ["return now > CALLED;", notLiteral("CALLED"), PARAMETER],
    ["return now > COPIED;", notLiteral("COPIED"), PARAMETER],
    ["return now > OBJECT.most;", notLiteral("OBJECT"), PARAMETER],
  ];
  const params = "on: boolean, now: Nat, bill: Bill, wrong: Wrong, state: Shipment, line: Line, lines: Line[], parcel: Parcel, point: Point, offset: Offset";
  const constants = "const CALLED = Math.max(1, 2);\nconst FIRST = 1;\nconst COPIED = FIRST;\nconst OBJECT = { most: 3 };\nexport interface Wrong { id: string; totalCents: U32 }\nexport interface Point { x: Nat; y: Nat }\nexport interface Offset { x: Nat; y: Nat }\n";
  const functions = cases.map(([code], i) => `export function f${i}(${params}): boolean { ${code} }\n`);
  const parameter = "export function parameter({ bill: { id, ...others } }: Line): string { return id; }\n";
  const refused = await read({ ...SHAPES, imports: SHAPES.imports + constants }, "shapes-refused", functions.join("") + parameter);
  const found = [...cases.map(([, problem, fix]) => [problem, fix]), ["a rest pattern (`...others`) isn't translated yet", NAME_IT]];
  expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(found);
  expect(refused.fns.map((f) => f.name)).toEqual(["step"]);
}, T);

test("an object whose structure equals two declared types is of the one it spreads", async () => {
  const types = `${SHAPES.types}export interface Point { x: Nat; y: Nat }\nexport interface Offset { x: Nat; y: Nat }\n`;
  const { fns, problems } = await read({ ...SHAPES, imports: SHAPES.imports.replace("Parcel,", "Offset, Parcel, Point,"), types }, "shapes-spread-type", "export function f(point: Point, offset: Offset): Nat { const next = { ...point }; const moved = { ...offset, x: next.x + 1 }; return moved.x; }\n");
  expect(problems).toEqual([]);
  expect(plain(fns.find((f) => f.name === "f")?.body)).toEqual([
    { s: "let", name: "next", k: ref("Point"), value: make("Point", { x: field("point", "x"), y: field("point", "y") }) },
    { s: "let", name: "moved", k: ref("Offset"), value: make("Offset", { x: op("nat.add", field("next", "x"), lit(NAT, 1)), y: field("offset", "y") }) },
    ret(field("moved", "x")),
  ]);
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
      ["Nat", "switch (r.ok) { case true: return r.seats; case false: return 0; }", [{ s: "branch", on: "r", arms: [{ tags: ["true"], body: [seats] }, { tags: ["false"], body: [zero] }], otherwise: [] }]],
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
      ["Nat", "if (on && r.ok) return r.seats; return 0;", ...LOOSE],
      ["boolean", "const ok = r.ok; return ok ? r.seats > 0 : on;", ...LOOSE],
      ["Result", "const next: Result = { ...r }; return next;", "`r` doesn't say which case of Result this object is", "write the case, e.g. `ok: true`"],
    ];
    const { problems } = await readAll("shapes-bool-refused", cases);
    expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, , problem, fix]) => [problem, fix]));
  }, T);
});

describe("a test of a union's tag in a `?:`, `&&` or `||`", () => {
  const SEATS: Fixture = {
    file: "seats",
    imports: 'import type { Nat } from "@bend-bridge/ts";\nimport type { Kind, Result, Row, Seat } from "./types.ts";\n',
    types: `
export type Result = { ok: true; seats: Nat } | { ok: false; reason: string };
export type Seat = { kind: "free"; row: Nat } | { kind: "held"; row: Nat; by: string; days: Nat } | { kind: "sold"; row: Nat; by: string; cents: Nat };
export interface Row { seat: Seat; other: Seat; all: Seat[]; maybe?: Seat }
export type Kind = "free" | "held" | "sold";
`,
  };
  const PARAMS = "r: Result, q: Result, s: Seat, row: Row, on: boolean, n: Nat";
  const readAll = (name: string, bodies: readonly (readonly [ret: string, code: string, ...unknown[]])[]) =>
    read(SEATS, name, bodies.map(([type, code], i) => `export function f${i}(${PARAMS}): ${type} { ${code} }\n`).join(""));
  const agree = async (name: string, cases: readonly (readonly [ret: string, code: string, body: unknown])[]): Promise<void> => {
    const { fns, problems } = await readAll(name, cases);
    expect(problems).toEqual([]);
    for (const [i, [, code, body]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, body]);
  };
  const of = (on: unknown, name: string, type: string, tag: string, value: unknown, otherwise: unknown) => ({ v: "cases", on, name, type: ref(type), arms: [{ tags: [tag], value }], otherwise });
  const seat = (tag: string, value: unknown, otherwise: unknown) => of(v("s"), "seat", "Seat", tag, value, otherwise);
  const result = (value: unknown, otherwise: unknown) => of(v("r"), "result", "Result", "true", value, otherwise);
  const is = (on: unknown, type: string, tag: string) => ({ v: "is", of: on, type: ref(type), tags: [tag] });
  const pick = (cond: unknown, yes: unknown, no: unknown) => ({ v: "pick", cond, yes, no });
  const [zero, one, yes, no] = [lit(NAT, 0), lit(NAT, 1), lit({ k: "bool" }, true), lit({ k: "bool" }, false)];
  const above = (x: unknown, y: unknown = zero) => op("nat.gt", x, y);
  const [days, seats] = [field("seat", "days"), field("result", "seats")];

  test("gives the side that reads a field only some cases have the value, known to be one of them", async () => {
    const path = (name: string) => field("row", name);
    await agree("shapes-tag-conditional", [
      ["Nat", 'return s.kind === "held" ? s.days : 0;', [ret(seat("held", days, zero))]],
      ["Nat", 'return "held" === (s).kind ? (s).days : 0;', [ret(seat("held", days, zero))]],
      ["Nat", 'return s.kind !== "held" ? 0 : s.days;', [ret(seat("held", days, zero))]],
      ["string", 'return s.kind === "free" ? "" : s.by;', [ret(seat("free", lit(STRING, ""), field("seat", "by")))]],
      ["Nat", 'return row.seat.kind === "held" ? row.seat.days : 0;', [ret(of(path("seat"), "seat", "Seat", "held", days, zero))]],
      ["Seat", 'return s.kind === "held" ? { ...s, days: n } : s;', [ret(seat("held", make("Seat", { row: field("seat", "row"), by: field("seat", "by"), days: v("n") }, "held"), v("seat")))]],
      ["Nat", 'return s.kind === "held" ? s.days : s.kind === "sold" ? s.cents : 0;', [ret(seat("held", days, of(v("seat"), "seat2", "Seat", "sold", field("seat2", "cents"), zero)))]],
      ["Nat", "return r.ok ? r.seats : 0;", [ret(result(seats, zero))]],
      ["Nat", "return !r.ok ? 0 : r.seats;", [ret(result(seats, zero))]],
      ["Nat", "return r.ok === false ? 0 : r.seats;", [ret(result(seats, zero))]],
      ["Nat", 'return r.ok ? r.seats : r.reason === "" ? 0 : 1;', [ret(result(seats, pick(op("string.eq", field("result", "reason"), lit(STRING, "")), zero, one)))]],
    ]);
  }, T);

  test("gives the right side of `&&` and `||` the value, and the other side its answer", async () => {
    const both = result(of(v("q"), "result2", "Result", "true", above(seats, field("result2", "seats")), no), no);
    const sold = (answer: unknown) => seat("free", answer, of(v("seat"), "seat2", "Seat", "held", answer, above(field("seat2", "cents"), v("n"))));
    await agree("shapes-tag-connective", [
      ["boolean", 'return s.kind === "held" && s.days > 0;', [ret(seat("held", above(days), no))]],
      ["boolean", 'return s.kind !== "held" || s.days > 0;', [ret(seat("held", above(days), yes))]],
      ["boolean", "return r.ok && r.seats > 0;", [ret(result(above(seats), no))]],
      ["boolean", "return !r.ok || r.seats > 0;", [ret(result(above(seats), yes))]],
      ["boolean", "return r.ok && q.ok && r.seats > q.seats;", [ret(both)]],
      ["boolean", 'return s.kind !== "free" && s.kind !== "held" && s.cents > n;', [ret(sold(no))]],
      ["boolean", 'return s.kind === "free" || s.kind === "held" || s.cents > n;', [ret(sold(yes))]],
      ["boolean", "return on && r.ok && r.seats > 0 && n > 1;", [ret(op("bool.and", v("on"), result(op("bool.and", above(seats), above(v("n"), one)), no)))]],
    ]);
  }, T);

  test("on the left of an `if`'s `&&` is a branch, where its body or the rest reads such a field", async () => {
    const branch = (on: string, tag: string, body: unknown[], otherwise: unknown[] = []) => ({ s: "branch", on, arms: [{ tags: [tag], body }], otherwise });
    const when = (cond: unknown, body: unknown[], otherwise: unknown[] = []) => ({ s: "if", cond, yes: body, no: otherwise });
    const rs = field("r", "seats");
    await agree("shapes-tag-if", [
      ["Nat", 'if (s.kind === "held" && on) return s.days; return 0;', [branch("s", "held", [when(v("on"), [ret(field("s", "days"))])]), ret(zero)]],
      ["Nat", 'if (s.kind !== "free" && s.kind !== "held" && on) return s.cents; return 0;', [branch("s", "free", [], [branch("s", "held", [], [when(v("on"), [ret(field("s", "cents"))])])]), ret(zero)]],
      ["Nat", "if (r.ok && r.seats > 1) return 1; return 0;", [branch("r", "true", [when(above(rs, one), [ret(one)])]), ret(zero)]],
      ["Nat", "if (r.ok && on) return r.seats; else return n;", [branch("r", "true", [when(v("on"), [ret(rs)], [ret(v("n"))])], [ret(v("n"))])]],
      ["Nat", "if (r.ok && q.ok && on) return r.seats; return q.ok ? q.seats : 0;", [
        branch("r", "true", [when(op("bool.and", is(v("q"), "Result", "true"), v("on")), [ret(rs)])]),
        ret(of(v("q"), "result", "Result", "true", seats, zero)),
      ]],
    ]);
  }, T);

  test("in an early return on `a || b` or `!(a && b)`, is known after it", async () => {
    const pairs: readonly (readonly [code: string, written: string])[] = [
      ['if (s.kind !== "held" || on) return 0; return s.days;', 'if (s.kind !== "held") return 0; if (on) return 0; return s.days;'],
      ["if (n > 1 || !r.ok) return 0; return r.seats;", "if (n > 1) return 0; if (!r.ok) return 0; return r.seats;"],
      ['if (s.kind === "free" || s.kind === "held" || s.cents > n) return 0; return s.cents;', 'if (s.kind === "free") return 0; if (s.kind === "held") return 0; if (s.cents > n) return 0; return s.cents;'],
      ['if (!(s.kind === "held" && on)) return 0; return s.days;', 'if (s.kind !== "held") return 0; if (!on) return 0; return s.days;'],
      ["if (!(r.ok && q.ok)) return 0; return r.seats + q.seats;", "if (!r.ok) return 0; if (!q.ok) return 0; return r.seats + q.seats;"],
    ];
    const { fns, problems } = await readAll("shapes-tag-early", pairs.flat().map((code) => ["Nat", code] as const));
    expect(problems).toEqual([]);
    const bodyOf = (i: number): unknown => plain(fns.find((f) => f.name === `f${i}`)?.body);
    for (const [i, [code]] of pairs.entries()) expect([code, bodyOf(2 * i)]).toEqual([code, bodyOf(2 * i + 1)]);
    expect(bodyOf(0)).toEqual([
      { s: "branch", on: "s", arms: [{ tags: ["held"], body: [] }], otherwise: [ret(zero)] },
      { s: "if", cond: v("on"), yes: [ret(zero)], no: [] },
      ret(field("s", "days")),
    ]);
    // A plain condition says nothing of the case, so nothing is read twice.
    const whole = await readAll("shapes-tag-early-plain", [["Nat", "if (on || n > 1) return 0; return 1;"], ["Nat", 'if (s.kind === "free" || s.kind === "held") return 0; return s.cents;']]);
    expect(whole.problems).toEqual([]);
    expect(plain(whole.fns.find((f) => f.name === "f0")?.body)).toEqual([{ s: "if", cond: op("bool.or", v("on"), above(v("n"), one)), yes: [ret(zero)], no: [] }, ret(one)]);
    expect(plain(whole.fns.find((f) => f.name === "f1")?.body)).toEqual([{ s: "branch", on: "s", arms: [{ tags: ["free", "held"], body: [ret(zero)] }], otherwise: [] }, ret(field("s", "cents"))]);
  }, T);

  test("stays the test it is where nothing reads such a field", async () => {
    const [isHeld, ok] = [is(v("s"), "Seat", "held"), is(v("r"), "Result", "true")];
    await agree("shapes-tag-plain", [
      ["Nat", 'return s.kind === "held" ? n : 0;', [ret(pick(isHeld, v("n"), zero))]],
      ["Seat", 'return s.kind !== "held" ? s : row.other;', [ret(pick(op("bool.not", isHeld), v("s"), field("row", "other")))]],
      ["Nat", 'return s.kind === "held" ? s.row : 0;', [ret(pick(isHeld, field("s", "row"), zero))]],
      ["boolean", "return r.ok && on && n > 1;", [ret(op("bool.and", op("bool.and", ok, v("on")), above(v("n"), one)))]],
      ["Nat", "if (r.ok && on) return 1; return 0;", [{ s: "if", cond: op("bool.and", ok, v("on")), yes: [ret(one)], no: [] }, ret(zero)]],
      ["Nat", "if (r.ok && on) { if (r.ok) return r.seats; } return 0;", [
        { s: "if", cond: op("bool.and", ok, v("on")), yes: [{ s: "branch", on: "r", arms: [{ tags: ["true"], body: [ret(field("r", "seats"))] }], otherwise: [] }], no: [] },
        ret(zero),
      ]],
      // The first test takes no name, so the second has the one it would have on its own.
      ["Nat", 'const a = s.kind === "held" ? 1 : 0; return s.kind === "held" ? s.days : a;', [{ s: "let", name: "a", k: NAT, value: pick(isHeld, one, zero) }, ret(seat("held", days, v("a")))]],
    ]);
  }, T);

  test("isn't needed where the tag itself is read as text: its literal is chosen by case", async () => {
    const literalOf = (on: unknown, name = "seat") => ({ v: "cases", on, name, type: ref("Seat"), arms: ["free", "held"].map((tag) => ({ tags: [tag], value: lit(STRING, tag) })), otherwise: lit(STRING, "sold") });
    const kind = literalOf(v("s"));
    const textOrNone = { k: "maybe", inner: STRING, style: "undefined" };
    const joined = (...parts: readonly unknown[]) => parts.reduce((before, part) => op("string.concat", before, part));
    await agree("shapes-tag-text", [
      ["string", "return s.kind;", [ret(kind)]],
      ["string", "return (row.seat).kind;", [ret(literalOf(field("row", "seat")))]],
      ["string", "return `${s.kind}`;", [ret(kind)]],
      ["string", "return `a ${s.kind} seat`;", [ret(joined(lit(STRING, "a "), kind, lit(STRING, " seat")))]],
      ["string", 'const label = s.kind + "!"; return label;', [{ s: "let", name: "label", k: STRING, value: joined(kind, lit(STRING, "!")) }, ret(v("label"))]],
      ["string", "return n + s.kind;", [ret(joined(op("nat.show", v("n")), kind))]],
      ["string", "return String(s.kind);", [ret(kind)]],
      ["string", "const kind: string = s.kind; return kind;", [{ s: "let", name: "kind", k: STRING, value: kind }, ret(v("kind"))]],
      ["string", 'return on ? s.kind : "";', [ret(pick(v("on"), kind, lit(STRING, "")))]],
      ["string", 'return s.kind === "held" ? s.kind : "";', [ret(pick(is(v("s"), "Seat", "held"), kind, lit(STRING, "")))]],
      ["string", 'if (s.kind === "held") return s.kind; return "";', [{ s: "branch", on: "s", arms: [{ tags: ["held"], body: [ret(kind)] }], otherwise: [] }, ret(lit(STRING, ""))]],
      ["string[]", "return row.all.map((x) => x.kind);", [ret({ v: "over", how: "map", list: field("row", "all"), item: "x", k: ref("Seat"), to: STRING, body: literalOf(v("x")) })]],
      ["string | undefined", "return row.maybe?.kind;", [ret({ v: "when", of: field("row", "maybe"), name: "seat", some: { v: "some", value: literalOf(v("seat"), "seat2"), k: textOrNone }, none: { v: "none", k: textOrNone } })]],
    ]);
    const passed = await read(SEATS, "shapes-tag-passed", "export function same(name: string): string { return name; }\nexport function named(s: Seat): string { return same(s.kind); }\n");
    expect(passed.problems).toEqual([]);
    expect(plain(passed.fns.find((f) => f.name === "named")?.body)).toEqual([ret({ v: "call", fn: "src/seats.ts#same", args: [kind] })]);
  }, T);

  test("is still needed where the tag's place is no string", async () => {
    const refusal = ["`s.kind` is a union's tag, and it is read here as a value", 'compare it against a literal, e.g. `s.kind === "free"`'];
    const { problems } = await readAll("shapes-tag-untold", [["boolean", "const kind = s.kind; return on;"], ["Kind", "return s.kind;"]]);
    expect(problems.map((p) => [p.problem, p.fix])).toEqual([refusal, refusal]);
  }, T);

  test("opens a law's parameter too", async () => {
    const { laws, problems } = await read(
      SEATS,
      "shapes-tag-law",
      "export function left(r: Result): Nat { return r.ok ? r.seats : 0; }\n",
      'import { eq, implies, law } from "@bend-bridge/ts";\nimport type { Result } from "./types.ts";\nimport { left } from "./seats.ts";\nexport const same = law((r: Result) => implies(r.ok && r.seats > 0, () => eq(left(r), r.ok ? r.seats : 0)));\n',
    );
    expect(problems).toEqual([]);
    const rhs = of(v("r"), "result2", "Result", "true", field("result2", "seats"), zero);
    expect(plain(laws.find((l) => l.name === "same"))).toMatchObject({ given: [result(above(seats), no)], rhs, k: NAT });
  }, T);

  test("on the wrong side opens nothing, and the read is refused", async () => {
    const problem = (name: string, part: string) => `\`${name}.${part}\` is read where ${name}'s case isn't known`;
    const OWN_IF = "test the tag in its own if first, and put the rest inside it";
    const cases: readonly (readonly [ret: string, code: string, problem: string, fix: string])[] = [
      ["boolean", 'return s.kind === "held" || s.days > 0;', problem("s", "days"), OWN_IF],
      ["boolean", "return !r.ok && r.seats > 0;", problem("r", "seats"), OWN_IF],
      ["Nat", 'return s.kind === "held" ? 0 : s.days;', problem("s", "days"), OWN_IF],
      ["Nat", 'const isHeld = s.kind === "held"; return s.kind !== "free" ? (isHeld ? s.days : 0) : 0;', problem("s", "days"), OWN_IF],
    ];
    const refused = await readAll("shapes-tag-refused", cases);
    expect(refused.problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, , found, fix]) => [found, fix]));

    // A read before any test is core's to refuse.
    const before = await readAll("shapes-tag-before", [["boolean", 'return s.days > 0 && s.kind === "held";'], ["boolean", "return r.seats > 0 && r.ok;"], ["Nat", "if (r.ok || on) return r.seats; return 0;"]]);
    expect(before.problems).toEqual([]);
    expect(plain(before.fns.find((f) => f.name === "f1")?.body)).toEqual([ret(op("bool.and", above(field("r", "seats")), is(v("r"), "Result", "true")))]);
    const types = await typesOf(join(WORK, "shapes-tag-before", "src", "types.ts"), new Set());
    const { problems } = lowerFunctions(before.fns, declsByName(types), (id) => id.replace(/.*#/, ""));
    expect(problems.map((p) => [p.problem, p.fix])).toEqual([
      ...[["s", "days"], ["r", "seats"]].map(([name, part]) => [problem(name!, part!), `branch on ${name}'s tag first, and read the field inside the branch`]),
      // The body is read once more where `r.ok` is false.
      ["`r.seats` reads the tag (or a field the case doesn't have) as a value", "return a value built from the case's own fields"],
    ]);
  }, T);
});

describe("a tuple", () => {
  const TUPLES: Fixture = {
    file: "tuples",
    imports: 'import type { Int, Nat } from "@bend-bridge/ts";\nimport type { Boxed, Held, Loose, Pair, Span } from "./types.ts";\n',
    types: "export type Pair = [Nat, string];\nexport type Span = readonly [Pair, Int];\nexport type Loose = [Nat | undefined, Nat];\nexport interface Held { pair: Pair }\nexport type Boxed = [Held, Nat];\n",
  };
  const PARAMS = "pair: Pair, span: Span, spans: Span[], boxed: Boxed, loose: Loose, held: Held, pairs: Pair[], ns: Nat[], n: Nat, s: string, on: boolean";
  const tuple = (type: string, ...items: unknown[]) => ({ v: "tuple", items, k: ref(type) });
  const item = (of: unknown, index: number) => ({ v: "item", of, index });
  const bound = (name: string, k: unknown, value: unknown) => ({ s: "let", name, k, value });
  const readAll = (name: string, bodies: readonly (readonly [ret: string, code: string, ...unknown[]])[]) =>
    read(TUPLES, name, `const FIRST = 0;\nconst START: Pair = [1, "a"];\nfunction swap(p: Pair): Pair { return p; }\n${bodies.map(([type, code], i) => `export function f${i}(${PARAMS}): ${type} { ${code} }\n`).join("")}`);

  test("is an array literal where its type is expected, and is read by position or by a pattern", async () => {
    const made = tuple("Pair", v("n"), v("s"));
    const one = tuple("Pair", lit(NAT, 1), lit(STRING, "a"));
    const cases: readonly (readonly [ret: string, code: string, body: unknown])[] = [
      ["Pair", "return [n, s];", [ret(made)]],
      ["Pair", "const next: Pair = [n, s]; return next;", [bound("next", ref("Pair"), made), ret(v("next"))]],
      ["Pair", "return swap([n, s]);", [ret({ v: "call", fn: "src/tuples.ts#swap", args: [made] })]],
      ["Pair | undefined", "return [n, s];", [ret({ v: "some", value: made, k: { k: "maybe", inner: ref("Pair"), style: "undefined" } })]],
      ["Pair", "return on ? [n, s] : pair;", [ret({ v: "pick", cond: v("on"), yes: made, no: v("pair") })]],
      ["Span", "return [[n, s], n];", [ret(tuple("Span", made, op("int.from_nat", v("n"))))]],
      ["Held", "return { pair: [n, s] };", [ret(make("Held", { pair: made }))]],
      ["Pair[]", "return [pair, [n, s]];", [ret({ v: "list", k: ref("Pair"), items: [v("pair"), made] })]],
      ["Pair[]", "return pairs.concat([[n, s]]);", [ret({ v: "join", k: ref("Pair"), parts: [v("pairs"), { v: "list", k: ref("Pair"), items: [made] }] })]],
      ["Pair[]", "return ns.map((x) => [x, s]);", [ret({ v: "over", how: "map", list: v("ns"), item: "x", k: NAT, to: ref("Pair"), body: tuple("Pair", v("x"), v("s")) })]],
      ["Pair", "return START;", [ret(one)]],
      ["Nat", "return pair[0];", [ret(item(v("pair"), 0))]],
      ["string", "return pair[(1)];", [ret(item(v("pair"), 1))]],
      ["Nat", "return pair[FIRST];", [ret(item(v("pair"), 0))]],
      ["string", "return span[0][1];", [ret(item(item(v("span"), 0), 1))]],
      ["string", "return held.pair[1];", [ret(item(field("held", "pair"), 1))]],
      ["boolean", "return pair[0] > n;", [ret(op("nat.gt", item(v("pair"), 0), v("n")))]],
      ["Nat", "return loose[0] ?? n;", [ret({ v: "when", of: item(v("loose"), 0), name: "nat", some: v("nat"), none: v("n") })]],
      ["Nat", "return loose[0] === undefined ? loose[1] : loose[0];", [ret({ v: "when", of: item(v("loose"), 0), name: "nat", some: v("nat"), none: item(v("loose"), 1) })]],
      ["string", "const [a, b] = pair; return b;", [bound("a", NAT, item(v("pair"), 0)), bound("b", STRING, item(v("pair"), 1)), ret(v("b"))]],
      ["Nat", "for (const [a, b] of pairs) return a; return n;", [{ s: "each", item: "pair2", k: ref("Pair"), list: v("pairs"), body: [bound("a", NAT, item(v("pair2"), 0)), bound("b", STRING, item(v("pair2"), 1)), ret(v("a"))] }, ret(v("n"))]],
      ["Int", "const [[a, b], c] = span; return c;", [bound("a", NAT, item(item(v("span"), 0), 0)), bound("b", STRING, item(item(v("span"), 0), 1)), bound("c", INT, item(v("span"), 1)), ret(v("c"))]],
      ["Nat", "const { pair: [a] } = held; return a;", [bound("a", NAT, item(field("held", "pair"), 0)), ret(v("a"))]],
      ["Nat", "const [{ pair: [a] }] = boxed; return a;", [bound("a", NAT, item({ v: "field", of: item(v("boxed"), 0), field: "pair" }, 0)), ret(v("a"))]],
      ["Nat", "const [[a] = pair] = pairs; return a;", [bound("a", NAT, item({ v: "when", of: { v: "at", list: v("pairs"), index: lit(NAT, 0) }, name: "pair2", some: v("pair2"), none: v("pair") }, 0)), ret(v("a"))]],
      ["Nat", "for (const [[a], c] of spans) return a; return n;", [{ s: "each", item: "span2", k: ref("Span"), list: v("spans"), body: [bound("a", NAT, item(item(v("span2"), 0), 0)), bound("c", INT, item(v("span2"), 1)), ret(v("a"))] }, ret(v("n"))]],
      ["boolean", "return spans.some(([[a]]) => a > n);", [ret({ v: "over", how: "some", list: v("spans"), item: "span2", k: ref("Span"), body: op("nat.gt", item(item(v("span2"), 0), 0), v("n")) })]],
    ];
    const { fns, problems } = await readAll("shapes-tuples", cases);
    expect(problems).toEqual([]);
    for (const [i, [, code, body]] of cases.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, body]);
  }, T);

  test("is taken apart where a parameter names it, and is a side of a law", async () => {
    const { fns, laws, problems } = await read(
      TUPLES,
      "shapes-tuples-law",
      "export function turned([n, s]: Pair): Pair { return [n, s]; }\nexport function inner([[n]]: Span): Nat { return n; }\n",
      'import { eq, law, type Nat } from "@bend-bridge/ts";\nimport type { Pair } from "./types.ts";\nimport { turned } from "./tuples.ts";\nexport const same = law((p: Pair) => eq(turned(p), [p[0], p[1]]));\nexport const first = law((n: Nat, s: string) => eq(turned([n, s])[0], n));\n',
    );
    expect(problems).toEqual([]);
    const turned = fns.find((f) => f.name === "turned");
    expect(plain(turned?.params)).toEqual([{ name: "pair", k: ref("Pair") }]);
    expect(plain(turned?.body)).toEqual([bound("n", NAT, item(v("pair"), 0)), bound("s", STRING, item(v("pair"), 1)), ret(tuple("Pair", v("n"), v("s")))]);
    const inner = fns.find((f) => f.name === "inner");
    expect(plain([inner?.params, inner?.body])).toEqual([[{ name: "span", k: ref("Span") }], [bound("n", NAT, item(item(v("span"), 0), 0)), ret(v("n"))]]);
    const call = (arg: unknown) => ({ v: "call", fn: "src/tuples.ts#turned", args: [arg] });
    expect(plain(laws.find((l) => l.name === "same"))).toMatchObject({ lhs: call(v("p")), rhs: tuple("Pair", item(v("p"), 0), item(v("p"), 1)), k: ref("Pair") });
    expect(plain(laws.find((l) => l.name === "first"))).toMatchObject({ lhs: item(call(tuple("Pair", v("n"), v("s"))), 0), rhs: v("n"), k: NAT });
  }, T);

  test("is refused in the forms Bend can't keep, with the fix", async () => {
    const literal = (text: string) => [`indexing a tuple by anything but a literal position (\`${text}\`) isn't translated yet`, "write the position, e.g. `pair[0]`"] as const;
    const past = (text: string) => [`\`${text}\` reads position 2 of Pair, which has 2 item(s)`, "read a position the tuple has, counted from 0"] as const;
    const length = (written: number) => [`Pair has 2 item(s), and this literal writes ${written}`, "write one item for each position of the tuple"] as const;
    const cases: readonly (readonly [ret: string, code: string, problem: string, fix: string])[] = [
      ["Nat", "const x = pair[2]; return n;", ...past("pair[2]")],
      ["Nat", "const [a, b, c] = pair; return n;", ...past("c")],
      ["Nat", "const x = pair[n]; return n;", ...literal("pair[n]")],
      ["Nat", "const x = pair[-1]; return n;", ...literal("pair[-1]")],
      ["Pair", "return [...pair];", "a spread in a tuple literal isn't translated yet", "write each item by its position, e.g. `[pair[0], pair[1]]`"],
      ["Nat", "const [a, ...rest] = pair; return n;", "a rest in a tuple pattern (`[a, ...rest]`) isn't translated yet", "name each item of the tuple"],
      ["Pair", "return [n];", ...length(1)],
      ["Pair", "return [n, s, n];", ...length(3)],
      ["Nat", "const [[a, b, c]] = span; return n;", ...past("c")],
      ["Nat", "const [[a, ...rest]] = span; return n;", "a rest in a tuple pattern (`[a, ...rest]`) isn't translated yet", "name each item of the tuple"],
      ["Nat", "const [[a]] = pairs; return n;", "`[a]` takes apart a Pair | undefined, which may be absent", "name the value, test whether it is absent, and then read its parts"],
      ["Nat", "const all = pairs.concat(pair); return n;", "concat with a single item isn't translated yet", "wrap it: a.concat([x])"],
      ["Nat", "const x = [n, s]; return n;", "this array literal isn't where an array type is expected", "give it an array type, e.g. a typed local: `const events: PaymentEvent[] = [...]`"],
    ];
    const { problems } = await readAll("shapes-tuples-refused", cases);
    expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, , problem, fix]) => [problem, fix]));
  }, T);
});

describe("one of several plain values, told apart by typeof", () => {
  const LABELS: Fixture = {
    file: "labels",
    imports: 'import type { Int, Nat } from "@bend-bridge/ts";\nimport type { Label, Row, Size, Three, Whole } from "./types.ts";\n',
    types: `
export type Label = string | Nat;
export type Three = string | Nat | boolean;
export type Whole = Int | boolean;
export type Size = "large" | "small";
export interface Row { label: Label; note?: Label; size: Size }
`,
  };
  const PARAMS = "x: Label, t: Three, row: Row, name: string, n: Nat, i: Int, on: boolean, o?: Label";
  const readAll = (name: string, bodies: readonly (readonly [ret: string, code: string, ...unknown[]])[]) =>
    read(LABELS, name, bodies.map(([type, code], i) => `export function f${i}(${PARAMS}): ${type} { ${code} }\n`).join(""));
  const agree = async (name: string, forms: readonly (readonly [ret: string, code: string, body: unknown])[]): Promise<void> => {
    const { fns, problems } = await readAll(name, forms);
    expect(problems).toEqual([]);
    for (const [i, [, code, body]] of forms.entries()) expect([code, plain(fns.find((f) => f.name === `f${i}`)?.body)]).toEqual([code, body]);
  };
  const text = (value: string) => lit(STRING, value);
  const wrap = (is: string, value: unknown, type = "Label") => ({ v: "wrap", type, is, value });
  const isA = (tag: string) => ({ v: "is", of: v("x"), type: ref("Label"), tags: [tag] });
  const branch = (on: string, arms: readonly (readonly [tag: string, body: unknown[]])[], otherwise: unknown[] = []) => ({ s: "branch", on, arms: arms.map(([tag, body]) => ({ tags: [tag], body })), otherwise });
  const byCase = (on: unknown, name: string, type: string, tag: string, value: unknown, otherwise: unknown) => ({ v: "cases", on, name, type: ref(type), arms: [{ tags: [tag], value }], otherwise });
  const label = (tag: string, value: unknown, otherwise: unknown) => byCase(v("x"), "label", "Label", tag, value, otherwise);
  const pick = (cond: unknown, yes: unknown, no: unknown) => ({ v: "pick", cond, yes, no });
  const digits = (name: string) => op("nat.show", v(name));
  const hashed = (name: string) => op("string.concat", text("#"), digits(name));
  const [zero, one, seven, no, yes] = [lit(NAT, 0), lit(NAT, 1), lit(NAT, 7), lit({ k: "bool" }, false), lit({ k: "bool" }, true)];

  test("takes a plain value as the case it is", async () => {
    const optional = { k: "maybe", inner: ref("Label"), style: "undefined" };
    await agree("shapes-plain-wrapped", [
      ["Label", 'return "a";', [ret(wrap("string", text("a")))]],
      ["Label", "return n + 1;", [ret(wrap("number", op("nat.add", v("n"), one)))]],
      ["Label", "return name.trim();", [ret(wrap("string", op("string.trim", v("name"))))]],
      ["Label", "return x;", [ret(v("x"))]],
      ["Whole", "return -7;", [ret(wrap("number", lit({ k: "num", bend: "Int" }, -7), "Whole"))]],
      ["Whole", "return n;", [ret(wrap("number", op("int.from_nat", v("n")), "Whole"))]],
      ["Whole", "return on;", [ret(wrap("boolean", v("on"), "Whole"))]],
      ["Label", 'return on ? "a" : 7;', [ret(pick(v("on"), wrap("string", text("a")), wrap("number", seven)))]],
      ["Label", "return on ? x : 7;", [ret(pick(v("on"), v("x"), wrap("number", seven)))]],
      ["Label", "return o ?? 7;", [ret({ v: "when", of: v("o"), name: "label", some: v("label"), none: wrap("number", seven) })]],
      ["Label | undefined", "return n;", [ret({ v: "some", value: wrap("number", v("n")), k: optional })]],
      ["Label[]", 'return ["a", x];', [ret({ v: "list", k: ref("Label"), items: [wrap("string", text("a")), v("x")] })]],
      ["Row", 'return { label: "a", size: "large" };', [ret(make("Row", { label: wrap("string", text("a")), size: make("Size", {}, "large"), note: { v: "none", k: optional } }))]],
    ]);
    const { fns, laws, problems } = await read(
      LABELS,
      "shapes-plain-called",
      'export function shown(x: Label): string { return typeof x === "string" ? x : `#${x}`; }\nexport function named(name: string): string { return shown(name); }\nexport function relabelled(name: string): string { return shown(named(name)); }\nexport function same(x: Label): Label { return x; }\n',
      'import { eq, law, type Nat } from "@bend-bridge/ts";\nimport { same, shown } from "./labels.ts";\nexport const text = law((n: Nat) => eq(shown(n), shown("a")));\nexport const kept = law((n: Nat) => eq(same(n), n));\n',
    );
    expect(problems).toEqual([]);
    const call = (name: string, arg: unknown) => ({ v: "call", fn: `src/labels.ts#${name}`, args: [arg] });
    const body = (name: string): unknown => plain(fns.find((f) => f.name === name)?.body);
    expect(body("named")).toEqual([ret(call("shown", wrap("string", v("name"))))]);
    expect(body("relabelled")).toEqual([ret(call("shown", wrap("string", call("named", v("name")))))]);
    expect(plain(laws.find((l) => l.name === "text"))).toMatchObject({ lhs: call("shown", wrap("number", v("n"))), rhs: call("shown", wrap("string", text("a"))) });
    expect(plain(laws.find((l) => l.name === "kept"))).toMatchObject({ lhs: call("same", wrap("number", v("n"))), rhs: wrap("number", v("n")), k: ref("Label") });
  }, T);

  test("is narrowed by an `if`, by what follows an early return, and by a switch", async () => {
    const flagged = pick(v("t"), text("y"), text("n"));
    await agree("shapes-plain-branch", [
      ["string", 'if (typeof x === "string") return x; return `#${x}`;', [branch("x", [["string", [ret(v("x"))]]]), ret(hashed("x"))]],
      ["string", 'if (typeof x !== "string") return `#${x}`; return x;', [branch("x", [["string", []]], [ret(hashed("x"))]), ret(v("x"))]],
      ["string", 'if ("number" === typeof (x)) { return `#${x}`; } else { return x; }', [branch("x", [["number", [ret(hashed("x"))]]], [ret(v("x"))])]],
      ["string", 'switch (typeof x) { case "string": return x; default: return `#${x}`; }', [branch("x", [["string", [ret(v("x"))]]], [ret(hashed("x"))])]],
      ["string", 'switch (typeof t) { case "string": return t; case "number": return `${t}`; case "boolean": return t ? "y" : "n"; }', [branch("t", [["string", [ret(v("t"))]], ["number", [ret(digits("t"))]], ["boolean", [ret(flagged)]]])]],
      ["string", 'if (typeof t === "string") return t; if (typeof t === "number") return `${t}`; return t ? "y" : "n";', [branch("t", [["string", [ret(v("t"))]]]), branch("t", [["number", [ret(digits("t"))]]]), ret(flagged)]],
      ["string", 'if (typeof x !== "string" || on) return ""; return x;', [branch("x", [["string", []]], [ret(text(""))]), { s: "if", cond: v("on"), yes: [ret(text(""))], no: [] }, ret(v("x"))]],
      ["string", 'if (!(typeof x === "string" && x !== "a")) return ""; return x;', [branch("x", [["string", []]], [ret(text(""))]), { s: "if", cond: op("bool.not", op("bool.not", op("string.eq", v("x"), text("a")))), yes: [ret(text(""))], no: [] }, ret(v("x"))]],
      ["Label", 'if (typeof x === "string") return x; return x;', [branch("x", [["string", [ret(wrap("string", v("x")))]]]), ret(wrap("number", v("x")))]],
      ["Nat", 'if (typeof x === "number" && x > 1) return x; return 0;', [branch("x", [["number", [{ s: "if", cond: op("nat.gt", v("x"), one), yes: [ret(v("x"))], no: [] }]]]), ret(zero)]],
      // The `else` runs on both sides, and what `x` is there settles its own test.
      ["Nat", 'if (typeof x === "string" && x === "a") return 1; else if (typeof x === "number") return x; return 0;', [
        branch("x", [["string", [{ s: "if", cond: op("string.eq", v("x"), text("a")), yes: [ret(one)], no: [] }]]], [ret(v("x"))]),
        ret(zero),
      ]],
      ["string", 'let y: Label = name; if (typeof y === "string") y = 7; if (typeof y === "number") return ""; return y;', [
        { s: "let", name: "y", k: ref("Label"), value: wrap("string", v("name")) },
        branch("y", [["string", [{ s: "set", name: "y", value: wrap("number", seven) }]]]),
        branch("y", [["number", [ret(text(""))]]]),
        ret(v("y")),
      ]],
    ]);
  }, T);

  test("is narrowed inside `?:`, `&&` and `||`, where a side uses it", async () => {
    const rest = byCase(v("three"), "three2", "Three", "number", digits("three2"), pick(v("three2"), text("y"), text("n")));
    await agree("shapes-plain-value", [
      ["string", 'return typeof x === "string" ? x : `#${x}`;', [ret(label("string", v("label"), hashed("label")))]],
      ["string", 'return typeof t === "string" ? t : typeof t === "number" ? `${t}` : t ? "y" : "n";', [ret(byCase(v("t"), "three", "Three", "string", v("three"), rest))]],
      ["string", 'return typeof row.label === "string" ? row.label : "";', [ret(byCase(field("row", "label"), "label", "Label", "string", v("label"), text("")))]],
      ["boolean", 'return typeof x === "string" && x === "a";', [ret(label("string", op("string.eq", v("label"), text("a")), no))]],
      ["boolean", 'return typeof x !== "number" || x > 1;', [ret(label("number", op("nat.gt", v("label"), one), yes))]],
    ]);
  }, T);

  test("stays the test it is where nothing uses the value", async () => {
    await agree("shapes-plain-test", [
      ["boolean", 'return typeof x === "string";', [ret(isA("string"))]],
      ["boolean", 'return typeof x !== "string";', [ret(op("bool.not", isA("string")))]],
      ["Nat", 'return typeof x === "string" ? 1 : 0;', [ret(pick(isA("string"), one, zero))]],
      ["boolean", 'return typeof x === "string" || typeof x === "number";', [ret(op("bool.or", isA("string"), isA("number")))]],
      ["Nat", 'if (typeof x === "string" && on) return 1; return 0;', [{ s: "if", cond: op("bool.and", isA("string"), v("on")), yes: [ret(one)], no: [] }, ret(zero)]],
    ]);
  }, T);

  test("is refused where nothing says which it is, and so is any other `typeof`", async () => {
    const LOOSE = ["`x` may be a string or a Nat here", 'test it in its own if first, e.g. `if (typeof x === "string") return ...`, and use it after that'] as const;
    const only = (sought: string) => [`\`typeof x\` is compared with \`${sought}\`, and it is only ever "string" or "number"`, 'compare it with "string" or "number"'] as const;
    const ALWAYS = ["`typeof name` is always the same here: `name` is a string", "remove the test"] as const;
    const refusals: readonly (readonly [ret: string, code: string, problem: string, fix: string])[] = [
      ["string", "return `${x}`;", ...LOOSE],
      ["boolean", 'return x === "a";', ...LOOSE],
      ["string", 'if (on && typeof x === "string") return x; return "";', ...LOOSE],
      ["Three", "return x;", ...LOOSE],
      ["boolean", 'if (typeof t === "string") return on; return t === 1;', "`t` may be a Nat or a boolean here", 'test it in its own if first, e.g. `if (typeof t === "number") return ...`, and use it after that'],
      ["Label", "return i;", "`i` is an Int where a Nat is expected, and an Int can be negative", "test that it is 0 or more and build the Nat in TypeScript, outside the proven function"],
      ["Label", "return row.size;", "`row.size` is a Size where a Label is expected", "give it a string or a Nat"],
      ["boolean", 'return typeof name === "string";', ...ALWAYS],
      ["string", 'switch (typeof name) { case "string": return name; default: return ""; }', ...ALWAYS],
      ["boolean", 'return typeof o === "string";', "`o` may be undefined here", "test it in its own if first, e.g. `if (o === undefined) return ...`, and use it after that"],
      ["boolean", 'return typeof x === "boolean";', ...only('"boolean"')],
      ["boolean", "return typeof x === name;", ...only("name")],
      ["string", 'switch (typeof x) { case "object": return ""; default: return name; }', ...only('"object"')],
      ["string", 'switch (typeof row.label) { case "string": return ""; default: return name; }', "`typeof row.label` is switched on, and only the `typeof` of a variable can be", "hold the value in a const first, and switch on the `typeof` of that"],
      ["string", "return typeof x;", "`typeof` used as a value isn't translated yet", 'compare it with the name of a type, e.g. `typeof value === "string"`'],
    ];
    const { problems } = await readAll("shapes-plain-refused", refusals);
    expect(problems.map((p) => [p.problem, p.fix])).toEqual(refusals.map(([, , problem, fix]) => [problem, fix]));
  }, T);
});

describe("a switch on a string, a number or a boolean", () => {
  const CODES: Fixture = {
    file: "codes",
    imports: 'import type { Int, Nat, U32 } from "@bend-bridge/ts";\nimport type { Fare } from "./types.ts";\n',
    types: "export interface Fare { code: string; cents: Nat }\n",
  };
  const PARAMS = "code: string, n: Nat, small: U32, i: Int, on: boolean, fare: Fare, maybe: string | undefined, ns: Nat[]";
  const readAll = (name: string, codes: readonly string[]) =>
    read(CODES, name, `const FREE = "free";\nexport function trimmed(code: string): string { return code.trim(); }\n${codes.map((code, i) => `export function f${i}(${PARAMS}): Nat { ${code} }\n`).join("")}`);
  /** Checks that both sides of each pair read, and to the same host IR. */
  const readsAlike = async (name: string, pairs: readonly (readonly [written: string, meant: string])[]): Promise<void> => {
    const bodiesOf = async (side: 0 | 1) => {
      const { fns, problems } = await readAll(`${name}-${side}`, pairs.map((pair) => pair[side]));
      expect(problems).toEqual([]);
      return pairs.map(([code], i) => [code, plain(fns.find((f) => f.name === `f${i}`)?.body)]);
    };
    expect(await bodiesOf(0)).toEqual(await bodiesOf(1));
  };

  test("is the chain of ifs it means, with one test for the cases that share a body", async () => {
    const { fns, problems } = await readAll("shapes-switch", ['switch (code) { case "a": case "b": return 1; case "c": return 2; default: return 0; }']);
    expect(problems).toEqual([]);
    const is = (text: string) => op("string.eq", v("code"), lit(STRING, text));
    const when = (cond: unknown, yes: number, no: unknown) => ({ s: "if", cond, yes: [ret(lit(NAT, yes))], no: [no] });
    expect(plain(fns.find((f) => f.name === "f0")?.body)).toEqual([when(op("bool.or", is("a"), is("b")), 1, when(is("c"), 2, ret(lit(NAT, 0))))]);
  }, T);

  test("reads as those ifs written out, whatever its type and however its cases end", () =>
    readsAlike("shapes-switch-alike", [
      ["let k: Nat = 0; switch (n) { case 1: k = 5; break; case 2: k = 6; } return k;", "let k: Nat = 0; if (n === 1) { k = 5; } else if (n === 2) { k = 6; } return k;"],
      ["switch (small) { case 3: return 1; } return 0;", "if (small === 3) { return 1; } return 0;"],
      ["switch (i) { case -1: return 1; case 0: return 2; default: return 0; }", "if (i === -1) return 1; else if (i === 0) return 2; else return 0;"],
      ["switch (on) { case true: return 1; default: return 0; }", "if (on === true) return 1; else return 0;"],
      ["switch (on) { case false: return 1; case true: return 0; }", "if (on === false) return 1; else return 0;"],
      ["switch (fare.code) { case FREE: return 0; default: return fare.cents; }", "if (fare.code === FREE) return 0; else return fare.cents;"],
      ['switch (code) { case "a": default: return 0; }', "return 0;"],
      ["let k: Nat = 0; switch (n) { case 1: k = 5; case 2: k = 6; break; default: k = 9; } return k;", "let k: Nat = 0; if (n === 1) { k = 5; k = 6; } else if (n === 2) { k = 6; } else { k = 9; } return k;"],
      ["let k: Nat = 0; for (const x of ns) { switch (x) { case 0: continue; case 1: break; default: k = x; } } return k;", "let k: Nat = 0; for (const x of ns) { if (x === 0) { continue; } else if (x === 1) {} else { k = x; } } return k;"],
    ]), T);

  test("reads a subject that computes something once, before the first test", () =>
    readsAlike("shapes-switch-once", [
      ['switch (trimmed(code)) { case "a": return 1; case "b": return 2; default: return 0; }', 'const string = trimmed(code); if (string === "a") return 1; else if (string === "b") return 2; else return 0;'],
      ["const nat = n; switch (ns.length) { case 0: return nat; default: return 1; }", "const nat = n; const nat2 = ns.length; if (nat2 === 0) return nat; else return 1;"],
    ]), T);

  test("is refused where a case isn't a literal, `default` isn't last, or the subject is no plain value", async () => {
    const LITERAL = ["a case must be a literal here", "write the test as an `if`"] as const;
    const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
      ["switch (code) { case fare.code: return 1; default: return 0; }", ...LITERAL],
      ["switch (code) { case trimmed(code): return 1; default: return 0; }", ...LITERAL],
      ["switch (n) { default: return 0; case 1: return 1; }", "a `default` before the last case isn't translated here", "move it last"],
      ["switch (n) { case 1: { break; } default: return 1; } return 0;", "a `break` before the end of a case isn't translated", "end the case with its `break` or `return`"],
      ['switch (maybe) { case "a": return 1; default: return 0; }', "`maybe` may be undefined here", "test it in its own if first, e.g. `if (maybe === undefined) return ...`, and use it after that"],
      ["switch (fare) { default: return 0; }", "only a switch on a union's tag, a set of string literals, a string, a boolean or a whole number is translated", "switch on the tag field, e.g. `switch (state.status)`"],
    ];
    const { problems } = await readAll("shapes-switch-refused", cases.map(([code]) => code));
    expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  }, T);
});
