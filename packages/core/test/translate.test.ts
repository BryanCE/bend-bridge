// The language-neutral translation: host IR in, Bend out. The host IR here is what any frontend
// (TypeScript today) reads `step` into; the output must be the Bend Bend itself proves and compiles.
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
  bendLibrary,
  declsByName,
  emitAttempt,
  emitBend,
  emitFoundProofs,
  emitLawStatements,
  emitProofsEntry,
  emitTranslatedModule,
  INT_ALIAS,
  lowerFunctions,
  lowerLaws,
  OPS,
  printLaw,
  proofStub,
  proveLaws,
  runHost,
  shippedPath,
  TRANSLATION_ALIASES,
  compileModule,
  type BendDef,
  type BendLaw,
  type Expr,
  type HostFn,
  type HostLaw,
  type K,
  type OpName,
  type Stmt,
  type Tail,
  type TranslationImports,
  type TypeSet,
  type Value,
} from "../src/index.ts";
import { nodeBend, nodeFiles, TRANSLATED_MARK } from "../src/host.ts";
import { COPIES } from "../src/lower/branches.ts";

const INT_BEND_PATH = shippedPath(bendLibrary("int"));
const LIST_BEND_PATH = shippedPath(bendLibrary("lists"));
const MAP_BEND_PATH = shippedPath(bendLibrary("maps"));
const NAT_BEND_PATH = shippedPath(bendLibrary("lemmas"));
const STRING_BEND_PATH = shippedPath(bendLibrary("strings"));

const T = { timeout: 600_000 };
/** What a build that ships every library gives a generated file to import from. */
const LIBRARIES: TranslationImports = { types: "./types.bend", int: "./int.bend", maps: "./map.bend", lemmas: "./nat.bend", strings: "./string.bend", lists: "./list.bend" };
const NAT: K = { k: "num", bend: "Nat" };
const INT: K = { k: "num", bend: "Int" };
const STATE: K = { k: "ref", name: "PaymentState" };
const EVENT: K = { k: "ref", name: "PaymentEvent" };
const types: TypeSet = {
  decls: [
    {
      kind: "union", name: "PaymentState", bendName: "PaymentState", tsExpr: "App.PaymentState", tagKey: "status",
      cases: [
        { tag: "pending", ctor: "Pending", fields: [] },
        { tag: "paid", ctor: "Paid", fields: [{ ts: "amountCents", bend: "amountCents", type: NAT }] },
        { tag: "refunded", ctor: "Refunded", fields: [{ ts: "amountCents", bend: "amountCents", type: NAT }] },
        { tag: "failed", ctor: "Failed", fields: [] },
      ],
    },
    {
      kind: "union", name: "PaymentEvent", bendName: "PaymentEvent", tsExpr: "App.PaymentEvent", tagKey: "type",
      cases: [
        { tag: "pay", ctor: "Pay", fields: [{ ts: "amountCents", bend: "amountCents", type: NAT }] },
        { tag: "refund", ctor: "Refund", fields: [] },
        { tag: "decline", ctor: "Decline", fields: [] },
      ],
    },
  ],
  problems: [], renames: [], maps: [], inline: [], aliases: [],
};
const decls = declsByName(types);
const at = "payments.ts";
const v = (name: string): Value => ({ v: "var", name, at });
const make = (type: K, tag: string | undefined, fields: Record<string, Value> = {}): Value => ({ v: "make", type, tag, fields: new Map(Object.entries(fields)), at });
const ret = (value: Value): Stmt => ({ s: "return", value, at });

// function step(state, event) {
//   switch (state.status) {
//     case "pending": switch (event.type) { case "pay": return { status: "paid", amountCents: event.amountCents }; case "refund": return state; case "decline": return { status: "failed" }; }
//     case "paid": if (event.type === "refund") return { status: "refunded", amountCents: state.amountCents }; return state;
//     case "refunded": case "failed": return state;
//   } }
const step: HostFn = {
  id: "payments.ts#step", name: "step", doc: ["What one event does to a payment."], at,
  params: [{ name: "state", k: STATE }, { name: "event", k: EVENT }], ret: STATE,
  body: [{
    s: "branch", on: "state", at, otherwise: [],
    arms: [
      { tags: ["pending"], body: [{ s: "branch", on: "event", at, otherwise: [], arms: [
        { tags: ["pay"], body: [ret(make(STATE, "paid", { amountCents: { v: "field", of: v("event"), field: "amountCents", at } }))] },
        { tags: ["refund"], body: [ret(v("state"))] },
        { tags: ["decline"], body: [ret(make(STATE, "failed"))] },
      ] }] },
      { tags: ["paid"], body: [
        { s: "branch", on: "event", at, otherwise: [], arms: [{ tags: ["refund"], body: [ret(make(STATE, "refunded", { amountCents: { v: "field", of: v("state"), field: "amountCents", at } }))] }] },
        ret(v("state")),
      ] },
      { tags: ["refunded", "failed"], body: [ret(v("state"))] },
    ],
  }],
};
const names = (id: string) => (id === step.id ? "step" : undefined);
const call = (...args: Value[]): Value => ({ v: "call", fn: step.id, args, at });
const firstPayWins: HostLaw = {
  name: "first_pay_wins", doc: ["A second pay never overwrites the first amount."], at, k: STATE,
  params: [{ name: "a", k: NAT }, { name: "b", k: NAT }],
  given: [],
  lhs: call(call(make(STATE, "pending"), make(EVENT, "pay", { amountCents: v("a") })), make(EVENT, "pay", { amountCents: v("b") })),
  rhs: make(STATE, "paid", { amountCents: v("a") }),
};

describe("host IR -> Bend", () => {
  const lowered = lowerFunctions([step], decls, names);

  test("a branch on a tag is a match in declared order; the code after it is carried into each arm", () => {
    expect(lowered.problems).toEqual([]);
    expect(emitTranslatedModule(lowered.defs, "../src/payments.ts", { types: "./types.bend", int: undefined, lemmas: undefined })).toBe([
      "# Generated by bend-bridge from ../src/payments.ts. Do not edit: change the source and rebuild.",
      "import Base",
      "import ./types.bend as T",
      "",
      "# What one event does to a payment.",
      "def step(state: T.PaymentState, event: T.PaymentEvent) -> T.PaymentState:",
      "  match state:",
      "    case T.Pending{}:",
      "      match event:",
      "        case T.Pay{event_amountCents}: T.Paid{event_amountCents}",
      "        case T.Refund{}: T.Pending{}",
      "        case T.Decline{}: T.Failed{}",
      "    case T.Paid{state_amountCents}:",
      "      match event:",
      "        case T.Pay{event_amountCents}: T.Paid{state_amountCents}",
      "        case T.Refund{}: T.Refunded{state_amountCents}",
      "        case T.Decline{}: T.Paid{state_amountCents}",
      "    case T.Refunded{state_amountCents}: T.Refunded{state_amountCents}",
      "    case T.Failed{}: T.Failed{}",
      "",
    ].join("\n"));
  });

  test("every refusal names where, why and the fix, and the function is left out", () => {
    const bad: HostFn = { ...step, body: [ret({ v: "field", of: v("state"), field: "amountCents", at: "payments.ts:3" })] };
    const r = lowerFunctions([bad], decls, names);
    expect(r.defs).toEqual([]);
    expect(r.problems).toEqual([{ where: "payments.ts:3", problem: "`state.amountCents` is read where state's case isn't known", fix: "branch on state's tag first, and read the field inside the branch" }]);
    const noReturn: HostFn = { ...step, body: [{ s: "branch", on: "state", at, otherwise: [], arms: [{ tags: ["paid"], body: [ret(v("state"))] }] }] };
    expect(lowerFunctions([noReturn], decls, names).problems.map((p) => p.problem)).toEqual(Array.from({ length: 3 }, () => "a path through this function reaches its end without returning"));
  });

  test("the statements, the found proofs, the entry and an attempt are separate generated files", () => {
    const { laws, problems } = lowerLaws([firstPayWins], new Map([[step.id, { params: [STATE, EVENT], ret: STATE }]]), decls, names);
    expect(problems).toEqual([]);
    const [law] = laws;
    const o = { types: "./types.bend", int: undefined, lemmas: undefined };
    const imports = ["import Base", "import ./types.bend as T", "import ./payments-ts.bend as P"];
    const statement = ["law first_pay_wins:", "  for +a: Nat", "  for +b: Nat", "  {P.step(P.step(T.Pending{}, T.Pay{a}), T.Pay{b}) == T.Paid{a} : T.PaymentState}"];
    const statements = emitLawStatements(laws, "../src/payments.laws.ts", "./payments-ts.bend", o);
    const found = emitFoundProofs([{ law: law!, body: ["  {==}"], how: { method: "computation", on: [], uses: [] } }], "./payments-laws.bend", "./payments-ts.bend", o);
    const record = {
      law: { name: "first_pay_wins", params: [{ name: "a", type: "Nat" }, { name: "b", type: "Nat" }], given: [], lhs: "P.step(P.step(T.Pending{}, T.Pay{a}), T.Pay{b})", rhs: "T.Paid{a}", type: "T.PaymentState" },
      how: { method: "computation", on: [], uses: [] },
    };
    const entry = emitProofsEntry("./payments-found.bend", "./payments-proofs.bend");
    const attempt = emitAttempt(law!, ["  {==}"], "./payments-ts.bend", o);
    for (const text of [statements, found, entry, attempt]) expect(text.startsWith(`${TRANSLATED_MARK} `)).toBe(true);
    const code = (text: string) => text.split("\n").slice(1);
    expect(code(statements)).toEqual([...imports, "", "# A second pay never overwrites the first amount.", ...statement, ""]);
    expect(code(found)).toEqual([...imports, "import ./payments-laws.bend as L", "", `# proof: ${JSON.stringify(record)}`, "def L.first_pay_wins(a, b):", "  {==}", ""]);
    expect(code(entry)).toEqual(["import Base", "import ./payments-found.bend as Found", "import ./payments-proofs.bend as Own", ""]);
    expect(code(emitProofsEntry("./payments-found.bend", undefined))).toEqual(["import Base", "import ./payments-found.bend as Found", ""]);
    expect(code(attempt)).toEqual([...imports, "", "# A second pay never overwrites the first amount.", "law L.first_pay_wins:", ...statement.slice(1), "", "def L.first_pay_wins(a, b):", "  {==}", ""]);
    expect(proofStub(law!, TRANSLATION_ALIASES.laws)).toEqual(["def L.first_pay_wins(a, b):", "  {==}"]);
  });

  describe("a module and its laws import a library when their text uses its alias", () => {
    const imported = (text: string): string[] => text.split("\n").filter((line) => line.startsWith("import ")).slice(2);
    const calling = (fn: string, doc: string[] = []) => ({ role: "function", name: "f", doc, params: [], ret: "Nat", body: { t: "lit", text: `${fn}()` } }) as const;
    const stating = (fn: string, doc: string[] = []) => ({ name: "l", doc, params: [], given: [], lhs: { t: "lit", text: `${fn}()` }, rhs: { t: "lit", text: "0n" }, type: "Nat" }) as const;
    const lines = { [INT_ALIAS]: "int", M: "map", N: "nat", S: "string", E: "list" };

    test.each(Object.entries(lines))("%s", (alias, file) => {
      const line = `import ./${file}.bend as ${alias}`;
      expect(imported(emitTranslatedModule([calling(`${alias}.g`)], "x.ts", LIBRARIES))).toEqual([line]);
      const inLaw = imported(emitLawStatements([stating(`${alias}.g`)], "x.laws.ts", "./m.bend", LIBRARIES));
      expect(inLaw.toSorted()).toEqual([line, "import ./m.bend as P"].toSorted());
    });

    test("a comment, a longer name that ends in the alias, and a def of Base's use none", () => {
      const names = Object.keys(lines);
      const defs = [calling("Nat.add", names.map((alias) => `${alias}.g`)), ...names.map((alias) => calling(`T.${alias}.g`)), ...names.map((alias) => calling(`X${alias}.g`))];
      expect(imported(emitTranslatedModule(defs, "x.ts", LIBRARIES))).toEqual([]);
      expect(imported(emitLawStatements([stating("Nat.add", names.map((alias) => `${alias}.g`))], "x.laws.ts", "./m.bend", LIBRARIES))).toEqual(["import ./m.bend as P"]);
    });

    test("every op whose def is a library's brings the import in", () => {
      const ofLibraries = Object.values(OPS).flatMap(({ bend }) => (Object.keys(lines).some((alias) => bend.startsWith(`${alias}.`)) ? [bend] : []));
      expect(ofLibraries).toContain("S.String.split_by");
      for (const def of ofLibraries) expect(imported(emitTranslatedModule([calling(def)], "x.ts", LIBRARIES)).map((line) => `${line.split(" ").at(-1)}.`)).toEqual([def.slice(0, def.indexOf(".") + 1)]);
    });
  });

  describe("with the bend binary", () => {
    const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
    const files = nodeFiles(process.platform);
    const dir = mkdtempSync(join(tmpdir(), "bend-bridge-translate-"));
    const write = (name: string, text: string) => writeFileSync(join(dir, name), text);
    write("types.bend", emitBend(types, "types.ts"));
    write("payments-ts.bend", emitTranslatedModule(lowered.defs, "payments.ts", { types: "./types.bend", int: undefined, lemmas: undefined }));
    const { laws } = lowerLaws([firstPayWins], new Map([[step.id, { params: [STATE, EVENT], ret: STATE }]]), decls, names);
    write("payments-laws.bend", emitAttempt(laws[0]!, ["  {==}"], "./payments-ts.bend", { types: "./types.bend", int: undefined, lemmas: undefined }));

    test("Bend proves the law about the translation, also with --verdict, and compiles it", async () => {
      const r = await proveLaws(files, bend.run, join(dir, "payments-laws.bend"), { verdict: true });
      expect(r.ok ? r.status : r.output).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");
      const c = await compileModule(files, bend.run, join(dir, "payments-ts.bend"));
      expect(c.ok && c.js).toContain('"step": run_lib(');
    }, T);

    test("a broken transition fails the proof", async () => {
      const broken: HostFn = { ...step, body: [ret(make(STATE, "paid", { amountCents: { v: "lit", k: NAT, value: 0, at } }))] };
      write("payments-ts.bend", emitTranslatedModule(lowerFunctions([broken], decls, names).defs, "payments.ts", { types: "./types.bend", int: undefined, lemmas: undefined }));
      const r = await proveLaws(files, bend.run, join(dir, "payments-laws.bend"));
      expect(r.ok).toBe(false);
    }, T);
  });

  describe("a law with conditions", () => {
    const BOOL: K = { k: "bool" };
    const amount: Value = { v: "field", of: v("state"), field: "amountCents", at };
    const lit = (k: K, value: number | boolean): Value => ({ v: "lit", k, value, at });
    /** A function of a payment: what it returns for a paid one, and for any other. */
    const ofPaid = (name: string, k: K, paid: Value, other: Value): HostFn => ({
      id: name, name, doc: [], at, ret: k, params: [{ name: "state", k: STATE }],
      body: [{ s: "branch", on: "state", at, otherwise: [], arms: [{ tags: ["paid"], body: [ret(paid)] }] }, ret(other)],
    });
    const isPaid = ofPaid("isPaid", BOOL, lit(BOOL, true), lit(BOOL, false));
    const amountOf = ofPaid("amountOf", NAT, amount, lit(NAT, 0));
    const fns = [step, isPaid, amountOf];
    const nameOf = (id: string) => fns.find((f) => f.id === id)?.name;
    const sigs = new Map(fns.map((f) => [f.id, { params: f.params.map((p) => p.k), ret: f.ret }]));
    const of = (fn: HostFn, ...args: Value[]): Value => ({ v: "call", fn: fn.id, args, at });
    const refundReturns: HostLaw = {
      name: "refund_returns", doc: ["For a paid payment, a refund returns the amount."], at, k: STATE,
      params: [{ name: "state", k: STATE }],
      given: [of(isPaid, v("state"))],
      lhs: of(step, v("state"), make(EVENT, "refund")),
      rhs: make(STATE, "refunded", { amountCents: of(amountOf, v("state")) }),
    };
    const lowerLaw = (law: HostLaw) => {
      const { laws, problems } = lowerLaws([law], sigs, decls, nameOf);
      expect(problems).toEqual([]);
      return laws[0]!;
    };

    test("a condition is a hypothesis of the law, and a proof uses it where the condition is false", async () => {
      const law = lowerLaw(refundReturns);
      expect(printLaw(law)).toEqual([
        "# For a paid payment, a refund returns the amount.",
        "law refund_returns:",
        "  for +state: T.PaymentState",
        "  for h1: {P.isPaid(state) == True{} : Bool}",
        "  {P.step(state, T.Refund{}) == T.Refunded{P.amountOf(state)} : T.PaymentState}",
      ]);
      expect(proofStub(law, TRANSLATION_ALIASES.laws)).toEqual(["def L.refund_returns(state, h1):", "  {==}"]);

      const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
      const dir = mkdtempSync(join(tmpdir(), "bend-bridge-given-"));
      const o = { types: "./types.bend", int: undefined, lemmas: undefined };
      writeFileSync(join(dir, "types.bend"), emitBend(types, "types.ts"));
      const module = lowerFunctions(fns, decls, nameOf);
      expect(module.problems).toEqual([]);
      writeFileSync(join(dir, "m.bend"), emitTranslatedModule(module.defs, "payments.ts", o));
      writeFileSync(join(dir, "laws.bend"), emitLawStatements([law], "payments.laws.ts", "./m.bend", o));
      const refuted = (state: string, refunded: string) => `refuted(clash(h1), ${state}, T.Refunded{${refunded}})`;
      const prove = (impossible: typeof refuted) => {
        writeFileSync(join(dir, "proofs.bend"), [
          "import Base",
          "import ./types.bend as T",
          "import ./laws.bend as L",
          "",
          "def disc(b: Bool) -> Type:",
          "  match b:",
          "    case True{}: Empty",
          "    case False{}: Unit",
          "",
          "def clash(h: {False{} == True{} : Bool}) -> Empty:",
          "  %h : disc(_)",
          "  Unit{}",
          "",
          "def refuted(e: Empty, -a: T.PaymentState, -b: T.PaymentState) -> {a == b : T.PaymentState}:",
          "  match e:",
          "",
          proofStub(law, TRANSLATION_ALIASES.laws)[0]!,
          "  match state:",
          `    case T.Pending{}: ${impossible("T.Pending{}", "0n")}`,
          "    case T.Paid{n}: {==}",
          `    case T.Refunded{n}: ${impossible("T.Refunded{n}", "0n")}`,
          `    case T.Failed{}: ${impossible("T.Failed{}", "0n")}`,
          "",
        ].join("\n"));
        return proveLaws(nodeFiles(process.platform), bend.run, join(dir, "proofs.bend"), { verdict: true });
      };
      const r = await prove(refuted);
      expect(r.ok ? r.status : r.output).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");
      expect((await prove(() => "{==}")).ok).toBe(false);
    }, T);

    test("conditions are numbered in order, and a parameter with a hypothesis's name takes another", () => {
      const law = lowerLaw({
        ...refundReturns, params: [{ name: "state", k: STATE }, { name: "h1", k: NAT }],
        given: [of(isPaid, v("state")), { v: "op", op: "nat.gt", args: [of(amountOf, v("state")), v("h1")], at }],
      });
      expect(printLaw(law).slice(2, -1)).toEqual([
        "  for +state: T.PaymentState",
        "  for +h12: Nat",
        "  for h1: {P.isPaid(state) == True{} : Bool}",
        "  for h2: {Nat.is_gt(P.amountOf(state), h12) == True{} : Bool}",
      ]);
      expect(proofStub(law, TRANSLATION_ALIASES.laws)[0]).toBe("def L.refund_returns(state, h12, h1, h2):");
    });

    test("every parameter but a function is reusable, as Bend refuses `+` on one", async () => {
      const law: BendLaw = {
        doc: [], name: "holds_at_two", given: [], lhs: { t: "lit", text: "Nat.is_le(2n, n)" }, rhs: { t: "lit", text: "True{}" }, type: "Bool",
        params: [{ name: "n", type: "Nat" }, { name: "e", type: "{n == 2n : Nat}" }, { name: "s", type: "@+at:Nat -> {Nat.is_le(at, n) == True{} : Bool}" }],
      };
      expect(printLaw(law).slice(1, -1)).toEqual(["  for +n: Nat", "  for +e: {n == 2n : Nat}", "  for s: @+at:Nat -> {Nat.is_le(at, n) == True{} : Bool}"]);

      const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
      const file = join(mkdtempSync(join(tmpdir(), "bend-bridge-function-")), "law.bend");
      const prove = (statement: readonly string[]) => {
        writeFileSync(file, ["import Base", "", ...statement, "", "def holds_at_two(n, e, s):", "  s(2n)", ""].join("\n"));
        return proveLaws(nodeFiles(process.platform), bend.run, file);
      };
      const r = await prove(printLaw(law));
      expect(r.ok ? "" : r.output).toBe("");
      expect((await prove(printLaw(law).map((line) => line.replace("for s:", "for +s:")))).ok).toBe(false);
    }, T);

    test("a problem in a condition is reported, and the law is left out", () => {
      const r = lowerLaws([{ ...refundReturns, given: [of(isPaid, v("gone"))] }], sigs, decls, nameOf);
      expect(r.laws).toEqual([]);
      expect(r.problems.map((p) => p.problem)).toEqual(["`gone` isn't a parameter or local of this function"]);
    });
  });

  test("a function named `law` is refused: the defs of the laws' sides start with it", () => {
    const named: HostFn = { ...step, name: "law" };
    expect(lowerFunctions([named], decls, () => "law")).toEqual({ defs: [], problems: [{ where: at, problem: "law has no Bend name", fix: "rename the function to a plain name (letters, digits and _) that isn't a Bend keyword" }] });
  });

  describe("the shape of a function, checked by Bend", () => {
    const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
    const files = nodeFiles(process.platform);
    const BOOL: K = { k: "bool" };
    const WAY: K = { k: "ref", name: "Way" };
    const ways: TypeSet = {
      ...types,
      decls: [...types.decls, { kind: "either", name: "Label", bendName: "Label", tsExpr: "App.Label", cases: [{ is: "string", ctor: "LabelString", type: { k: "string" } }, { is: "number", ctor: "LabelNumber", type: NAT }] }, { kind: "either", name: "Cell", bendName: "Cell", tsExpr: "App.Cell", cases: [{ is: "string", ctor: "CellString", type: { k: "string" } }, { is: "number", ctor: "CellNumber", type: NAT }, { is: "boolean", ctor: "CellBoolean", type: { k: "bool" } }] }, { kind: "enum", name: "Way", bendName: "Way", tsExpr: "App.Way", values: [{ value: "a", ctor: "Aa" }, { value: "b", ctor: "Bb" }, { value: "c", ctor: "Cc" }] }, { kind: "enum", name: "Count", bendName: "Count", tsExpr: "App.Count", values: [{ value: "none", ctor: "CountNone" }, { value: "one", ctor: "CountOne" }, { value: "many", ctor: "CountMany" }] }, { kind: "enum", name: "Size", bendName: "Size", tsExpr: "App.Size", values: [{ value: "large", ctor: "Large" }, { value: "small", ctor: "Small" }] }, { kind: "record", name: "Customer", bendName: "Customer", tsExpr: "App.Customer", ctor: "Customer", fields: [{ ts: "points", bend: "points", type: NAT }] }, { kind: "record", name: "Order", bendName: "Order", tsExpr: "App.Order", ctor: "Order", fields: [{ ts: "customer", bend: "customer", type: { k: "ref", name: "Customer" } }, { ts: "total", bend: "total", type: NAT }] }, { kind: "record", name: "Box", bendName: "Box", tsExpr: "App.Box", ctor: "Box", fields: [{ ts: "shipment", bend: "shipment", type: { k: "ref", name: "Shipment" } }] }, { kind: "record", name: "Parcel", bendName: "Parcel", tsExpr: "App.Parcel", ctor: "Parcel", fields: [{ ts: "box", bend: "box", type: { k: "ref", name: "Box" } }] }, { kind: "enum", name: "Action", bendName: "Action", tsExpr: "App.Action", values: [{ value: "read", ctor: "Read" }, { value: "edit", ctor: "Edit" }, { value: "delete", ctor: "Delete" }] }, { kind: "union", name: "Shape", bendName: "Shape", tsExpr: "App.Shape", tagKey: "kind", cases: [{ tag: "dot", ctor: "ShapeDot", fields: [] }, { tag: "box", ctor: "ShapeBox", fields: [{ ts: "n", bend: "n", type: NAT }] }] }, { kind: "union", name: "Shipment", bendName: "Shipment", tsExpr: "App.Shipment", tagKey: "status", cases: [{ tag: "placed", ctor: "Placed", fields: [{ ts: "total", bend: "total", type: NAT }] }, { tag: "shipped", ctor: "Shipped", fields: [{ ts: "total", bend: "total", type: NAT }] }, { tag: "cancelled", ctor: "Cancelled", fields: [] }] }, { kind: "record", name: "Item", bendName: "Item", tsExpr: "App.Item", ctor: "Item", fields: [{ ts: "sku", bend: "sku", type: { k: "string" } }, { ts: "qty", bend: "qty", type: NAT }, { ts: "priceCents", bend: "priceCents", type: NAT }] }, { kind: "record", name: "Coupon", bendName: "Coupon", tsExpr: "App.Coupon", ctor: "Coupon", fields: [{ ts: "percent", bend: "percent", type: NAT }] }, { kind: "record", name: "Basket", bendName: "Basket", tsExpr: "App.Basket", ctor: "Basket", fields: [{ ts: "total", bend: "total", type: NAT }, { ts: "coupon", bend: "coupon", type: { k: "maybe", inner: { k: "ref", name: "Coupon" }, style: "undefined" }, optional: true }] }, { kind: "tuple", name: "Split", bendName: "Split", tsExpr: "App.Split", ctor: "Split", items: [{ k: "array", item: { k: "ref", name: "Item" } }, { k: "array", item: { k: "ref", name: "Item" } }] }, { kind: "tuple", name: "Ranked", bendName: "Ranked", tsExpr: "App.Ranked", ctor: "Ranked", items: [NAT, { k: "ref", name: "Item" }] }, { kind: "record", name: "Cart", bendName: "Cart", tsExpr: "App.Cart", ctor: "Cart", fields: [{ ts: "qty", bend: "qty", type: NAT }] }, { kind: "union", name: "Rule", bendName: "Rule", tsExpr: "App.Rule", tagKey: "kind", cases: [{ tag: "always", ctor: "Always", fields: [] }, { tag: "minQty", ctor: "MinQty", fields: [{ ts: "qty", bend: "qty", type: NAT }] }, { tag: "all", ctor: "All", fields: [{ ts: "rules", bend: "rules", type: { k: "array", item: { k: "ref", name: "Rule" } } }] }, { tag: "not", ctor: "Not", fields: [{ ts: "rule", bend: "rule", type: { k: "ref", name: "Rule" } }] }] }, { kind: "record", name: "Part", bendName: "Part", tsExpr: "App.Part", ctor: "Part", fields: [{ ts: "qty", bend: "qty", type: NAT }, { ts: "needs", bend: "needs", type: { k: "array", item: { k: "ref", name: "Part" } } }, { ts: "spares", bend: "spares", type: { k: "array", item: { k: "ref", name: "Part" } } }] }],
    };
    const nat = (value: number): Value => ({ v: "lit", k: NAT, value, at });
    /** `if (on === tag) ...body` */
    const when = (on: string, tag: string, ...body: Stmt[]): Stmt => ({ s: "branch", on, at, otherwise: [], arms: [{ tags: [tag], body }] });
    const fn = (name: string, params: Record<string, K>, r: K, ...body: Stmt[]): HostFn => ({ id: name, name, doc: [], at, params: Object.entries(params).map(([n, k]) => ({ name: n, k })), ret: r, body });
    const lower = (...fns: HostFn[]) => lowerFunctions(fns, declsByName(ways), (id) => fns.find((f) => f.id === id)?.name);

    /** The Bend `fns` lower to and the folder it is in, once Bend accepts it and every equation in `holds` (each `lhs == rhs : type`, by computation). */
    const checked = async (fns: HostFn[], holds: string[]): Promise<{ dir: string; module: string }> => {
      const { defs, problems } = lower(...fns);
      expect(problems).toEqual([]);
      const dir = mkdtempSync(join(tmpdir(), "bend-bridge-shape-"));
      const module = emitTranslatedModule(defs, "x.ts", LIBRARIES);
      for (const path of [INT_BEND_PATH, MAP_BEND_PATH, NAT_BEND_PATH, STRING_BEND_PATH, LIST_BEND_PATH]) copyFileSync(path, join(dir, basename(path)));
      writeFileSync(join(dir, "types.bend"), emitBend(ways, "types.ts"));
      writeFileSync(join(dir, "m.bend"), module);
      writeFileSync(join(dir, "LAWS.bend"), ["import Base", "import ./types.bend as T", "import ./m.bend as P", ...holds.flatMap((h, i) => [`law l${i}:`, `  {${h}}`, `def l${i}():`, "  {==}"]), ""].join("\n"));
      const r = await proveLaws(files, bend.run, join(dir, "LAWS.bend"), { verdict: true });
      expect(r.ok ? "" : r.output).toBe("");
      return { dir, module };
    };
    const proven = async (fns: HostFn[], holds: string[]): Promise<string> => (await checked(fns, holds)).module;

    /** `fns` checked and compiled by Bend: the Bend text, `call`, which calls a compiled function, and `run`, which does too (a case comes back as its constructor's name). */
    const compiled = async (...fns: HostFn[]) => {
      const { dir, module } = await checked(fns, []);
      const c = await compileModule(files, bend.run, join(dir, "m.bend"));
      expect(c.ok ? "" : c.output).toBe("");
      writeFileSync(join(dir, "m.mjs"), c.ok ? c.js : "");
      const { default: defs } = (await import(join(dir, "m.mjs"))) as { default: Record<string, (...args: unknown[]) => unknown> };
      const call = (name: string, ...args: unknown[]): unknown => defs[name]!(...args);
      const run = (name: string, ...args: unknown[]): unknown => {
        const got = call(name, ...args);
        return typeof got === "object" && got !== null && "$" in got ? got.$ : got;
      };
      return { module, call, run };
    };

    const hostDecls = declsByName(ways);
    /** The constructor and fields of `x`, a host or Bend value of the record, tuple or union type `name`, and the tag a union's case has; a tuple's fields go by their positions. */
    const fieldsOf = (name: string, x: object) => {
      const decl = hostDecls.get(name);
      if (decl?.kind === "union") {
        const c = decl.cases.find((one) => ("$" in x ? one.ctor === x.$ : one.tag === Reflect.get(x, decl.tagKey)));
        return c && { kind: decl.kind, ctor: c.ctor, fields: c.fields, tag: [decl.tagKey, c.tag] as const };
      }
      if (decl?.kind === "tuple") return { kind: decl.kind, ctor: decl.ctor, fields: decl.items.map((type, i) => ({ ts: String(i), bend: `v${i}`, type })) };
      return decl?.kind === "record" ? { kind: decl.kind, ctor: decl.ctor, fields: decl.fields } : undefined;
    };
    /** The cases of `k` where it is an `either`. */
    const plainCases = (k: K) => {
      const decl = k.k === "ref" ? hostDecls.get(k.name) : undefined;
      return decl?.kind === "either" ? decl.cases : [];
    };
    /** A host value as compiled Bend takes it, and back: Ints, lists, records, tuples, unions, optional values, those of an `either`, and what is the same in both. */
    const toBend = (k: K, x: unknown): unknown => {
      const plain = plainCases(k).find((c) => c.is === typeof x);
      if (plain) return { $: plain.ctor, value: toBend(plain.type, x) };
      if (k.k === "num" && k.bend === "Int") return Number(x) < 0 ? { $: "IntNeg", n: -Number(x) - 1 } : { $: "IntPos", n: x };
      if (k.k === "array" && Array.isArray(x)) return x.reduceRight<unknown>((tail, head) => ({ $: "Con", head: toBend(k.item, head), tail }), { $: "Nil" });
      if (k.k === "maybe") return x === undefined || x === null ? { $: "None" } : { $: "Some", value: toBend(k.inner, x) };
      const record = k.k === "ref" && typeof x === "object" && x !== null ? fieldsOf(k.name, x) : undefined;
      return record && typeof x === "object" && x !== null ? { $: record.ctor, ...Object.fromEntries(record.fields.map((f) => [f.bend, toBend(f.type, Reflect.get(x, f.ts))])) } : x;
    };
    const fromBend = (k: K, x: unknown): unknown => {
      if (typeof x !== "object" || x === null) return x;
      const plain = plainCases(k).find((c) => "$" in x && c.ctor === x.$);
      if (plain && "value" in x) return fromBend(plain.type, x.value);
      if (k.k === "num" && "$" in x && "n" in x) return x.$ === "IntNeg" ? -Number(x.n) - 1 : x.n;
      if (k.k === "maybe") return "value" in x ? fromBend(k.inner, x.value) : k.style === "null" ? null : undefined;
      if (k.k === "array") {
        const items: unknown[] = [];
        for (let left: unknown = x; typeof left === "object" && left !== null && "head" in left && "tail" in left; left = left.tail) items.push(fromBend(k.item, left.head));
        return items;
      }
      if (k.k === "map") {
        const entriesIn = (map: unknown): [unknown, unknown][] => {
          if (typeof map !== "object" || map === null) return [];
          if ("lo" in map && "hi" in map) return [...entriesIn(map.lo), ...entriesIn(map.hi)];
          return "key" in map && "val" in map ? [[map.key, fromBend(k.value, map.val)]] : [];
        };
        return k.style === "map" ? new Map(entriesIn(x)) : Object.fromEntries(entriesIn(x));
      }
      const record = k.k === "ref" ? fieldsOf(k.name, x) : undefined;
      if (!record) return x;
      const held = record.fields.map((f): [string, unknown] => [f.ts, fromBend(f.type, Reflect.get(x, f.bend))]);
      return record.kind === "tuple" ? held.map(([, item]) => item) : Object.fromEntries(record.kind === "union" ? [record.tag, ...held] : held);
    };

    /** `fns` compiled, and `run` on host values: the compiled Bend's result, once `runHost` gives the same. */
    const agreed = async (...fns: HostFn[]) => {
      const { module, call } = await compiled(...fns);
      const byId = new Map(fns.map((f) => [f.id, f]));
      const run = (name: string, ...args: unknown[]): unknown => {
        const f = byId.get(name)!;
        const value = fromBend(f.ret, call(name, ...f.params.map((p, i) => toBend(p.k, args[i]))));
        expect(runHost(byId, hostDecls, name, args)).toEqual({ kind: "value", value });
        return value;
      };
      return { module, call, run };
    };

    test("a division rounded up is nat.bend's, which the module imports only where it uses it", async () => {
      const divided = (name: string, by: OpName) => fn(name, { total: NAT, size: NAT }, NAT, ret(op(by, v("total"), v("size"))));
      const { module, run } = await agreed(divided("pages", "nat.div_ceil"));
      expect(module).toContain("import ./nat.bend as N\n");
      expect(module).toContain("  N.Nat.div_ceil(total, size)");
      expect([[0, 3], [1, 3], [3, 3], [4, 3], [7, 2]].map(([a, b]) => run("pages", a, b))).toEqual([0, 1, 1, 2, 4]);
      expect(await proven([divided("full", "nat.div")], [])).not.toContain("nat.bend");
    }, T);

    describe("a type that is one of several plain values", () => {
      const STRING: K = { k: "string" };
      const LABEL: K = { k: "ref", name: "Label" };
      const CELL: K = { k: "ref", name: "Cell" };
      const text = (value: string): Value => ({ v: "lit", k: STRING, value, at });
      const calls = (id: string, ...args: Value[]): Value => ({ v: "call", fn: id, args, at });
      const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
      const wrap = (type: "Label" | "Cell", is: "string" | "number" | "boolean", value: Value): Value => ({ v: "wrap", type, is, value, at });
      const hash = (n: Value): Value => op("string.concat", text("#"), op("nat.show", n));
      /** `on` by its case, where it goes by `it`. */
      const byCase = (on: Value, type: K, arms: Record<string, Value>, otherwise: Value): Value => ({ v: "cases", on, name: "it", type, arms: Object.entries(arms).map(([tag, value]) => ({ tags: [tag], value })), otherwise, at });
      // `if (typeof value === "string") return value; return `#${value}`;`
      const describes = fn("describe", { value: LABEL }, STRING, when("value", "string", ret(v("value"))), ret(hash(v("value"))));

      test("it is a type with a constructor per case, and each arm of a branch has the plain value", async () => {
        expect(emitBend(ways, "types.ts")).toContain('type Label is Data:\n  LabelString{value: String}  # typeof: "string"\n  LabelNumber{value: Nat}  # typeof: "number"\n');
        const { module, run } = await agreed(describes);
        expect(module).toContain(["def describe(value: T.Label) -> String:", "  match value:", "    case T.LabelString{value}: value", '    case T.LabelNumber{value}: String.append("#", Nat.show(value))'].join("\n"));
        expect([run("describe", "home"), run("describe", ""), run("describe", 7), run("describe", 0)]).toEqual(["home", "", "#7", "#0"]);
      }, T);

      test("a function returns either value by a condition, and a call takes it", async () => {
        const either = fn("either", { name: STRING, n: NAT }, LABEL, { s: "if", cond: op("string.eq", v("name"), text("")), yes: [ret(wrap("Label", "number", v("n")))], no: [], at }, ret(wrap("Label", "string", v("name"))));
        const shown = fn("shown", { name: STRING, n: NAT }, STRING, ret(calls("describe", calls("either", v("name"), v("n")))));
        const { run } = await agreed(describes, either, shown);
        expect([run("either", "home", 7), run("either", "", 7), run("either", "", 0)]).toEqual(["home", 7, 0]);
        expect([run("shown", "home", 7), run("shown", "", 7)]).toEqual(["home", "#7"]);
      }, T);

      test("a choice by case has the plain value by its name, and a tag test tells the cases apart", async () => {
        const chosen = fn("chosen", { value: LABEL }, STRING, ret(byCase(v("value"), LABEL, { string: v("it") }, hash(v("it")))));
        const isText = fn("isText", { value: LABEL }, BOOL, ret({ v: "is", of: v("value"), type: LABEL, tags: ["string"], at }));
        const all = fn("all", { labels: { k: "array", item: LABEL } }, { k: "array", item: STRING }, ret({ v: "over", how: "map", list: v("labels"), item: "x", k: LABEL, to: STRING, body: byCase(v("x"), LABEL, { number: hash(v("it")) }, v("it")), at }));
        const { run } = await agreed(chosen, isText, all);
        expect(["home", 7].flatMap((x) => [run("chosen", x), run("isText", x)])).toEqual(["home", true, "#7", false]);
        expect(run("all", ["a", 1, "b"])).toEqual(["a", "#1", "b"]);
      }, T);

      test("with the other cases gone, what is left is the plain value: after returns in a row, and in a value chosen after one", async () => {
        const plusOne = op("nat.add", v("cell"), nat(1));
        const inRow = fn("inRow", { cell: CELL }, NAT, when("cell", "string", ret(op("string.length", v("cell")))), when("cell", "boolean", ret(nat(0))), ret(plusOne));
        const after = fn("after", { cell: CELL, limit: NAT }, NAT, when("cell", "string", ret(nat(9))), { s: "let", name: "more", k: NAT, value: op("nat.add", v("limit"), nat(1)), at }, ret(op("nat.add", v("more"), byCase(v("cell"), CELL, { boolean: nat(0) }, v("it")))));
        // Two cases go on, so the value is still the whole there.
        const kept = fn("kept", { cell: CELL }, CELL, when("cell", "string", ret(wrap("Cell", "boolean", { v: "lit", k: BOOL, value: false, at }))), ret(v("cell")));
        const { run } = await agreed(inRow, after, kept);
        expect(["home", true, 7].flatMap((x) => [run("inRow", x), run("after", x, 2), run("kept", x)])).toEqual([4, 9, false, 0, 3, true, 8, 10, 7]);
      }, T);

      test("a local, a loop and a helper def carry it", async () => {
        const add = (value: Value): Stmt => ({ s: "set", name: "sum", value: op("nat.add", v("sum"), value), at });
        const total = fn("total", { cells: { k: "array", item: CELL }, first: CELL, way: WAY }, NAT,
          { s: "let", name: "sum", k: NAT, value: nat(0), at },
          { s: "each", item: "x", k: CELL, list: v("cells"), body: [when("x", "number", add(v("x")))], at },
          when("way", "a", ret(v("sum"))),
          { s: "let", name: "own", k: CELL, value: v("first"), at },
          when("own", "number", ret(op("nat.add", v("sum"), v("own")))),
          ret(v("sum")),
        );
        const { module, call } = await compiled(total);
        expect(module).toContain("T.CellNumber{");
        const byId = new Map([[total.id, total]]);
        const run = (cells: unknown[], first: unknown, way: string): unknown => {
          const value = call("total", toBend(total.params[0]!.k, cells), toBend(CELL, first), { $: way === "a" ? "Aa" : "Bb" });
          expect(runHost(byId, hostDecls, total.id, [cells, first, way])).toEqual({ kind: "value", value });
          return value;
        };
        expect([run(["a", 2, true, 3], 10, "b"), run([4], 10, "a"), run([4], "x", "b")]).toEqual([15, 4, 4]);
      }, T);

      test("a case the type lacks, and an object built as one, are refused", () => {
        const problems = (value: Value) => lower(fn("f", {}, LABEL, ret(value))).problems.map((p) => p.problem);
        expect(problems(wrap("Label", "boolean", { v: "lit", k: BOOL, value: true, at }))).toEqual(["Label isn't a type with a boolean among its plain values"]);
        expect(problems(make(LABEL, "string", { value: text("a") }))).toEqual(["this value's type isn't one of your declared types with named fields or tags"]);
      });
    });

    test("early returns in a row share one `_` arm each, so the output grows by the line", async () => {
      const params = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`p${i}`, WAY]));
      const f = fn("f", params, NAT, ...Object.keys(params).map((p, i) => when(p, "b", ret(nat(i)))), ret(nat(99)));
      const all = (hit: number) => Array.from({ length: 12 }, (_, i) => (i === hit ? "T.Bb{}" : i % 2 ? "T.Aa{}" : "T.Cc{}")).join(", ");
      const text = await proven([f], [`P.f(${all(0)}) == 0n : Nat`, `P.f(${all(11)}) == 11n : Nat`, `P.f(${all(-1)}) == 99n : Nat`]);
      expect(text.split("\n").length).toBeLessThan(50);
    }, T);

    test("arms that do different things and go on share one helper", async () => {
      const f = fn("f", { x: WAY, y: WAY, z: WAY }, NAT,
        { s: "branch", on: "x", at, otherwise: [], arms: [{ tags: ["a"], body: [when("y", "a", ret(nat(1)))] }, { tags: ["b"], body: [when("y", "b", ret(nat(2)))] }] },
        when("z", "c", ret(nat(3))),
        ret(nat(4)),
      );
      const text = await proven([f], [
        "P.f(T.Aa{}, T.Aa{}, T.Cc{}) == 1n : Nat", "P.f(T.Aa{}, T.Bb{}, T.Cc{}) == 3n : Nat", "P.f(T.Bb{}, T.Bb{}, T.Aa{}) == 2n : Nat",
        "P.f(T.Bb{}, T.Aa{}, T.Aa{}) == 4n : Nat", "P.f(T.Cc{}, T.Aa{}, T.Cc{}) == 3n : Nat",
      ]);
      expect(text.match(/def f\.after_x\(z: T\.Way\)/g)).toHaveLength(1);
    }, T);

    test("a branch on an earlier parameter than the last one matched moves to a helper, keeping what the path knows", async () => {
      const paid: Value = { v: "field", of: v("event"), field: "amountCents", at };
      const f = fn("f", { state: STATE, event: EVENT }, STATE, when("event", "pay", when("state", "pending", ret(make(STATE, "paid", { amountCents: paid }))), ret(make(STATE, "refunded", { amountCents: paid }))), ret(v("state")));
      const text = await proven([f], [
        "P.f(T.Pending{}, T.Pay{5n}) == T.Paid{5n} : T.PaymentState", "P.f(T.Failed{}, T.Pay{5n}) == T.Refunded{5n} : T.PaymentState", "P.f(T.Paid{7n}, T.Refund{}) == T.Paid{7n} : T.PaymentState",
      ]);
      expect(text).toContain("def f.on_state(state: T.PaymentState, event_amountCents: Nat) -> T.PaymentState:");
    }, T);

    test("a later branch on the same variable still knows which cases are left", async () => {
      const f = fn("f", { x: WAY, y: WAY }, NAT, when("x", "a", ret(nat(1))), when("y", "a", ret(nat(2))), { s: "branch", on: "x", at, otherwise: [], arms: [{ tags: ["b"], body: [ret(nat(3))] }, { tags: ["c"], body: [ret(nat(4))] }] });
      await proven([f], ["P.f(T.Aa{}, T.Aa{}) == 1n : Nat", "P.f(T.Bb{}, T.Aa{}) == 2n : Nat", "P.f(T.Bb{}, T.Bb{}) == 3n : Nat", "P.f(T.Cc{}, T.Bb{}) == 4n : Nat"]);
    }, T);

    test("a function is written after those it calls, and booleans are Bend's", async () => {
      const caller = fn("caller", { x: WAY }, BOOL, ret({ v: "call", fn: "callee", args: [v("x")], at }));
      const callee = fn("callee", { x: WAY }, BOOL, when("x", "a", ret({ v: "lit", k: BOOL, value: true, at })), ret({ v: "lit", k: BOOL, value: false, at }));
      await proven([caller, callee], ["P.caller(T.Aa{}) == True{} : Bool", "P.caller(T.Cc{}) == False{} : Bool"]);
    }, T);

    test("functions that call each other are refused, naming the ring", () => {
      const calls = (name: string, other: string) => fn(name, { x: WAY }, BOOL, ret({ v: "call", fn: other, args: [v("x")], at }));
      expect(lower(calls("even", "odd"), calls("odd", "even")).problems).toEqual([{ where: at, problem: "these functions call each other: even -> odd -> even", fix: "merge them into one function (Bend has no mutual recursion)" }]);
    });

    const SIZE: K = { k: "ref", name: "Size" };
    const large = ret(make(SIZE, "large"));
    const small = ret(make(SIZE, "small"));
    const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
    const local = (name: string, k: K, value: Value): Stmt => ({ s: "let", name, k, value, at });
    const iff = (cond: Value, yes: Stmt[], no: Stmt[] = []): Stmt => ({ s: "if", cond, yes, no, at });
    const TWO = { amount: NAT, limit: NAT };
    const over = op("nat.gt", v("amount"), v("limit"));

    test("a U32 literal is a whole number from 0 to 2^32 - 1", async () => {
      const U32: K = { k: "num", bend: "U32" };
      const u32 = (value: number): Value => ({ v: "lit", k: U32, value, at });
      const atLeast = (name: string, n: number) => fn(name, { x: U32 }, BOOL, ret(op("u32.ge", v("x"), u32(n))));
      const { module, run } = await compiled(atLeast("three", 3), atLeast("top", 2 ** 32 - 1), fn("zero", {}, U32, ret(u32(0))));
      expect(module).toContain("def three(x: U32) -> Bool:\n  U32.is_ge(x, 3)");
      expect([run("three", 2), run("three", 3), run("top", 2 ** 32 - 2), run("top", 2 ** 32 - 1), run("zero")]).toEqual([false, true, false, true, 0]);
      for (const n of [-1, 1.5, 2 ** 32]) expect(lower(atLeast("f", n)).problems.map((p) => p.problem)).toEqual([`${n} isn't a U32 Bend can hold (a whole number from 0 to 2^32-1)`]);
    }, T);

    test("an Int literal is int.bend's constructor for its sign", async () => {
      const int = (value: number): Value => ({ v: "lit", k: INT, value, at });
      const { module, run } = await agreed(
        fn("positive", { a: INT }, BOOL, ret(op("int.gt", v("a"), int(0)))),
        fn("above", { a: INT }, BOOL, ret(op("int.gt", v("a"), int(-5)))),
        fn("lowest", {}, INT, ret(int(-(2 ** 48 - 1)))),
        fn("short", { balance: INT, cost: NAT }, BOOL, ret(op("int.lt", v("balance"), op("int.from_nat", v("cost"))))),
      );
      expect(module).toContain(`${INT_ALIAS}.Int.is_gt(a, ${INT_ALIAS}.IntPos{0n})`);
      expect(module).toContain(`${INT_ALIAS}.Int.is_gt(a, ${INT_ALIAS}.IntNeg{4n})`);
      expect([-1, 0, 1].map((a) => run("positive", a))).toEqual([false, false, true]);
      expect([-6, -5, -4, 0].map((a) => run("above", a))).toEqual([false, false, true, true]);
      expect(run("lowest")).toBe(-(2 ** 48 - 1));
      expect([run("short", -1, 0), run("short", 3, 3), run("short", 2, 3)]).toEqual([true, false, true]);
      for (const n of [1.5, 2 ** 48, -(2 ** 48)]) expect(lower(fn("f", {}, INT, ret(int(n)))).problems.map((p) => p.problem)).toEqual([`${n} isn't an Int Bend can hold (a whole number from -(2^48-1) to 2^48-1)`]);
    }, T);

    test("a Nat literal above 2^32 - 1, which Bend reads no literal for, is computed", async () => {
      const values = [2 ** 32 - 1, 2 ** 32, 2 ** 48 - 1];
      const { run } = await agreed(...values.map((n) => fn(`n${n}`, {}, NAT, ret(nat(n)))));
      expect(values.map((n) => run(`n${n}`))).toEqual(values);
    }, T);

    test("a string literal is written as Bend writes each of its characters", async () => {
      const STRING: K = { k: "string" };
      const text = (value: string): Value => ({ v: "lit", k: STRING, value, at });
      const written = [
        ["plain", "it's 5 # {a}", '"it\'s 5 # {a}"'],
        ["newline", "a\nb", String.raw`"a\nb"`],
        ["carriage", "a\r\nb", String.raw`"a\r\nb"`],
        ["tab", "a\tb", String.raw`"a\tb"`],
        ["quote", 'say "a"', String.raw`"say \"a\""`],
        ["backslash", "a\\nb", String.raw`"a\\nb"`],
        ["zero", "\u00005", String.raw`"\05"`],
        ["control", "\u001b[0m\u007f", String.raw`"\u{1b}[0m\u{7f}"`],
        ["accent", "h\u00e9llo", '"h\u00e9llo"'],
        ["separator", "a\u2028b", '"a\u2028b"'],
        ["emoji", "a\u{1F600}b", '"a\u{1F600}b"'],
      ] as const;
      const { module, run } = await agreed(...written.map(([name, value]) => fn(name, {}, STRING, ret(text(value)))));
      for (const [name, value, literal] of written) {
        expect(module).toContain(`def ${name}() -> String:\n  ${literal}\n`);
        expect([name, run(name)]).toEqual([name, value]);
      }
      const lone = (value: string) => lower(fn("f", {}, STRING, ret(text(value)))).problems.map((p) => [p.problem, p.fix]);
      const refusal = (half: string) => [[`this string literal has ${half}, half of a surrogate pair, and a Bend string holds whole characters`, String.raw`write the whole character, e.g. "\u{1F600}"`]];
      expect(lone("a\ud83d")).toEqual(refusal(String.raw`\ud83d`));
      expect(lone("\ude00\ud83d")).toEqual(refusal(String.raw`\ude00`));
    }, T);

    test("a local is passed to a helper that can branch on it", async () => {
      const { module, run } = await compiled(fn("tier", TWO, SIZE, local("over", BOOL, over), iff(v("over"), [large]), small));
      expect([run("tier", 5, 3), run("tier", 3, 5), run("tier", 3, 3)]).toEqual(["Large", "Small", "Small"]);
      expect(module).toContain([
        "# tier, after its local over.",
        "def tier.let_over(over: Bool) -> T.Size:",
        "  match over:",
        "    case True{}: T.Large{}",
        "    case False{}: T.Small{}",
        "",
        "def tier(amount: Nat, limit: Nat) -> T.Size:",
        "  tier.let_over(Nat.is_gt(amount, limit))",
      ].join("\n"));
    }, T);

    test("an `if` runs its side, and a side that doesn't return goes on after it", async () => {
      const { module, run } = await compiled(
        fn("either", TWO, SIZE, iff(over, [large], [small])),
        fn("through", TWO, NAT, iff(over, [iff(op("nat.eq", v("limit"), nat(0)), [ret(nat(1))])], [iff(op("nat.eq", v("amount"), nat(0)), [ret(nat(2))])]), iff(op("nat.lt", v("amount"), nat(9)), [ret(nat(3))]), ret(v("amount"))),
      );
      expect([run("either", 5, 3), run("either", 3, 3)]).toEqual(["Large", "Small"]);
      expect([[5, 0], [0, 5], [5, 3], [3, 5], [12, 3], [10, 11]].map(([a, b]) => Number(run("through", a, b)))).toEqual([1, 2, 3, 3, 12, 10]);
      expect(module).toContain("def either.if_amount_limit(if_amount_limit: Bool) -> T.Size:");
      // What follows the first `if` is written once, though both of its sides reach it.
      expect(module.match(/Nat\.is_lt\(amount, 9n\)/g)).toHaveLength(1);
    }, T);

    test("an `if` inside a union's arm, and a branch on a union inside an `if`", async () => {
      const paid: Value = { v: "field", of: v("state"), field: "amountCents", at };
      const { run } = await compiled(
        fn("inArm", { state: STATE, limit: NAT }, SIZE, when("state", "paid", iff(op("nat.gt", paid, v("limit")), [large])), small),
        fn("inIf", { state: STATE, ...TWO }, NAT, iff(over, [when("state", "paid", ret(paid)), when("state", "failed", ret(nat(1)))]), ret(v("limit"))),
      );
      const isPaid = (n: number) => ({ $: "Paid", amountCents: n });
      expect([run("inArm", isPaid(5), 3), run("inArm", isPaid(3), 3), run("inArm", { $: "Pending" }, 3)]).toEqual(["Large", "Small", "Small"]);
      expect([run("inIf", isPaid(7), 5, 3), run("inIf", { $: "Failed" }, 5, 3), run("inIf", { $: "Pending" }, 5, 3), run("inIf", isPaid(7), 3, 5)].map(Number)).toEqual([7, 1, 3, 5]);
    }, T);

    test("and, or and not in one condition", async () => {
      const { run } = await compiled(fn("f", { a: BOOL, b: BOOL, c: BOOL }, SIZE, iff(op("bool.or", op("bool.and", v("a"), op("bool.not", v("b"))), v("c")), [large]), small));
      const both = [true, false];
      for (const a of both) for (const b of both) for (const c of both) expect(run("f", a, b, c)).toBe((a && !b) || c ? "Large" : "Small");
    }, T);

    test("a local bound to a variable is that variable: no helper, and it shares what a branch learns", async () => {
      const f = fn("f", { state: STATE }, NAT, local("s", STATE, v("state")), when("state", "paid", ret({ v: "field", of: v("s"), field: "amountCents", at })), ret(nat(0)));
      const { module, run } = await compiled(f);
      expect(module.match(/^def /gm)).toHaveLength(1);
      expect([run("f", { $: "Paid", amountCents: 7 }), run("f", { $: "Pending" })].map(Number)).toEqual([7, 0]);
    }, T);

    test("a branch on a local declared in the same arm still goes on to the code after", async () => {
      const f = fn("f", { x: WAY, ...TWO }, NAT, when("x", "a", local("big", BOOL, over), iff(v("big"), [ret(nat(1))])), iff(op("nat.eq", v("limit"), nat(0)), [ret(nat(2))]), ret(nat(3)));
      const { run } = await compiled(f);
      const x = (ctor: string) => ({ $: ctor });
      expect([run("f", x("Aa"), 5, 3), run("f", x("Aa"), 0, 0), run("f", x("Aa"), 3, 5), run("f", x("Bb"), 5, 0), run("f", x("Cc"), 5, 3)].map(Number)).toEqual([1, 2, 3, 2, 3]);
    }, T);

    test("an unrelated `if` above another leaves its helper's name alone", async () => {
      const last = [iff(over, [large]), small];
      const extra = iff(op("nat.eq", v("other"), nat(0)), [small]);
      const params = { ...TWO, other: NAT };
      const helpers = (module: string) => [...module.matchAll(/^def (f\.\w+)/gm)].map((m) => m[1]);
      const before = await compiled(fn("f", params, SIZE, ...last));
      const after = await compiled(fn("f", params, SIZE, extra, ...last));
      expect(helpers(before.module)).toEqual(["f.if_amount_limit"]);
      expect(helpers(after.module)).toEqual(["f.if_amount_limit", "f.if_other"]);
      expect([after.run("f", 5, 3, 0), after.run("f", 5, 3, 1), after.run("f", 3, 5, 1)]).toEqual(["Small", "Large", "Small"]);
    }, T);

    test("a name bound twice, a wrong argument count and a call to itself after an `if` are refused", () => {
      const problems = (...body: Stmt[]) => lower(fn("f", TWO, SIZE, ...body)).problems.map((p) => p.problem);
      expect(problems(iff(over, [local("limit", NAT, nat(1)), large]), small)).toEqual(["`limit` is bound again where it already has a value"]);
      expect(problems(iff(op("nat.gt", v("amount")), [large]), small)).toEqual(["nat.gt takes 2 argument(s), given 1"]);
      expect(problems(iff(over, [large]), ret({ v: "call", fn: "f", args: [v("limit"), v("amount")], at }))).toEqual(["f calls itself after a condition that Bend needs in a function of its own"]);
    });

    describe("a field of any value, and a value picked by a condition", () => {
      const ORDER: K = { k: "ref", name: "Order" };
      const field = (of: Value, name: string): Value => ({ v: "field", of, field: name, at });
      const pick = (cond: Value, yes: Value, no: Value): Value => ({ v: "pick", cond, yes, no, at });
      const callOf = (id: string, ...args: Value[]): Value => ({ v: "call", fn: id, args, at });
      const order = (points: number, total: number) => ({ $: "Order", customer: { $: "Customer", points }, total });
      const isPaid = (amountCents: number) => ({ $: "Paid", amountCents });
      const defsOf = (module: string) => [...module.matchAll(/^def ([\w.]+)/gm)].map((m) => m[1]);
      const total = field(v("order"), "total");
      const points = field(field(v("order"), "customer"), "points");
      const capped = fn("capped", { order: ORDER, limit: NAT }, ORDER, ret(make(ORDER, undefined, { customer: field(v("order"), "customer"), total: pick(op("nat.gt", total, v("limit")), v("limit"), total) })));

      test("a field of a call's result, and a `pick` inside an object literal's field", async () => {
        const { module, run } = await compiled(capped, fn("cappedTotal", { order: ORDER, limit: NAT }, NAT, ret(field(callOf("capped", v("order"), v("limit")), "total"))));
        expect(defsOf(module)).toEqual(["capped.pick_order_limit", "capped", "cappedTotal.let_of_total", "cappedTotal"]);
        expect([run("cappedTotal", order(4, 9), 5), run("cappedTotal", order(4, 3), 5)].map(Number)).toEqual([5, 3]);
      }, T);

      test("a field of a field of a record parameter", async () => {
        const { module, run } = await compiled(fn("points", { order: ORDER }, NAT, ret(points)), fn("sum", { order: ORDER, other: ORDER }, NAT, ret(op("nat.add", points, field(field(v("other"), "customer"), "points")))));
        expect(module).toContain("def points.let_customer(customer: T.Customer) -> Nat:");
        expect([run("points", order(4, 9)), run("sum", order(4, 9), order(3, 1))].map(Number)).toEqual([4, 7]);
      }, T);

      test("a returned `pick` is a helper that takes the condition first", async () => {
        const { module, run } = await compiled(fn("size", TWO, SIZE, ret(pick(over, make(SIZE, "large"), make(SIZE, "small")))), fn("most", TWO, NAT, ret(pick(over, v("amount"), v("limit")))));
        expect(module).toContain([
          "# most, the value it picks by amount_limit.",
          "def most.pick_amount_limit(pick_amount_limit: Bool, amount: Nat, limit: Nat) -> Nat:",
          "  match pick_amount_limit:",
          "    case True{}: amount",
          "    case False{}: limit",
          "",
          "def most(+amount: Nat, +limit: Nat) -> Nat:",
          "  most.pick_amount_limit(Nat.is_gt(amount, limit), amount, limit)",
        ].join("\n"));
        expect([run("size", 5, 3), run("size", 3, 5)]).toEqual(["Large", "Small"]);
        expect([run("most", 5, 3), run("most", 3, 5)].map(Number)).toEqual([5, 5]);
      }, T);

      test("a local given a `pick`, then a branch on a tag", async () => {
        const f = fn("charge", { state: STATE, ...TWO }, NAT, local("fee", NAT, pick(over, nat(5), nat(1))), when("state", "paid", ret(op("nat.add", v("fee"), field(v("state"), "amountCents")))), ret(v("fee")));
        const { module, run } = await compiled(f);
        expect(module).toContain("def charge.pick_amount_limit(pick_amount_limit: Bool) -> Nat:");
        expect([run("charge", isPaid(7), 5, 3), run("charge", isPaid(7), 3, 5), run("charge", { $: "Pending" }, 5, 3), run("charge", { $: "Failed" }, 3, 5)].map(Number)).toEqual([12, 8, 5, 1]);
      }, T);

      test("a side that is itself a `pick` or reads a chain, a field of a `pick`, and a `pick` in a loop", async () => {
        const { run } = await compiled(
          fn("nested", { order: ORDER, ...TWO }, NAT, ret(pick(over, points, pick(op("nat.eq", points, nat(0)), nat(1), total)))),
          fn("ofPick", { order: ORDER, other: ORDER, up: BOOL }, NAT, ret(field(field(pick(v("up"), v("order"), v("other")), "customer"), "points"))),
          fn("largest", { xs: { k: "array", item: NAT } }, NAT, local("top", NAT, nat(0)), { s: "each", item: "x", k: NAT, list: v("xs"), body: [{ s: "set", name: "top", value: pick(op("nat.gt", v("x"), v("top")), v("x"), v("top")), at }], at }, ret(v("top"))),
        );
        const list = (...items: number[]): unknown => items.reduceRight<unknown>((tail, head) => ({ $: "Con", head, tail }), { $: "Nil" });
        expect([run("nested", order(4, 9), 5, 3), run("nested", order(0, 9), 3, 5), run("nested", order(4, 9), 3, 5)].map(Number)).toEqual([4, 1, 9]);
        expect([run("ofPick", order(4, 9), order(3, 1), true), run("ofPick", order(4, 9), order(3, 1), false)].map(Number)).toEqual([4, 3]);
        expect([run("largest", list(2, 7, 3)), run("largest", list())].map(Number)).toEqual([7, 0]);
      }, T);

      test("a value named inside an expression is a parameter of a helper, and one that is a variable is that variable", async () => {
        const plus = (a: Value, b: Value) => op("nat.add", a, b);
        const bind = (name: string, k: K, value: Value, body: Value): Value => ({ v: "bind", name, k, value, body, at });
        const { module, run } = await compiled(
          fn("squared", TWO, NAT, ret(bind("n", NAT, plus(v("amount"), v("limit")), op("nat.mul", v("n"), v("n"))))),
          fn("same", { amount: NAT }, NAT, ret(bind("n", NAT, v("amount"), plus(v("n"), v("n"))))),
          fn("inSide", TWO, NAT, ret(pick(over, bind("n", NAT, plus(v("amount"), nat(1)), bind("m", NAT, plus(v("n"), v("n")), plus(v("m"), v("n")))), nat(0)))),
          fn("ofRecord", { order: ORDER }, NAT, ret(bind("o", ORDER, callOf("capped", v("order"), nat(5)), plus(field(v("o"), "total"), field(field(v("o"), "customer"), "points"))))),
          fn("inLoop", { xs: { k: "array", item: NAT } }, NAT, local("sum", NAT, nat(0)), { s: "each", item: "x", k: NAT, list: v("xs"), body: [{ s: "set", name: "sum", value: bind("n", NAT, plus(v("sum"), v("x")), plus(v("n"), v("n"))), at }], at }, ret(v("sum"))),
          capped,
        );
        expect(module).toContain([
          "# squared, after its local n.",
          "def squared.let_n(+n: Nat) -> Nat:",
          "  Nat.mul(n, n)",
          "",
          "def squared(amount: Nat, limit: Nat) -> Nat:",
          "  squared.let_n(Nat.add(amount, limit))",
        ].join("\n"));
        expect(module).toContain("def same(+amount: Nat) -> Nat:\n  Nat.add(amount, amount)");
        const list = (...items: number[]): unknown => items.reduceRight<unknown>((tail, head) => ({ $: "Con", head, tail }), { $: "Nil" });
        expect([run("squared", 2, 3), run("same", 4), run("inSide", 5, 3), run("inSide", 3, 5), run("ofRecord", order(4, 9)), run("inLoop", list(1, 2))].map(Number)).toEqual([25, 8, 18, 0, 9, 8]);
      }, T);

      test("a law's side that names a value is a def of its own, and a name already visible is refused", () => {
        const bind = (name: string): Value => ({ v: "bind", name, k: NAT, value: op("nat.add", v("amount"), v("limit")), body: op("nat.mul", v(name), v(name)), at });
        const f = fn("f", TWO, NAT, ret(bind("n")));
        expect(lowerLaws([{ name: "square", doc: [], at, k: NAT, given: [], params: [...f.params], lhs: bind("n"), rhs: { v: "call", fn: "f", args: [v("amount"), v("limit")], at } }], new Map([["f", { params: [NAT, NAT], ret: NAT }]]), declsByName(ways), (id) => id)).toMatchObject({ problems: [], laws: [{ lhs: { t: "call", fn: "P.law.square.left" } }] });
        expect(lower(fn("f", TWO, NAT, ret(bind("limit")))).problems.map((p) => p.problem)).toEqual(["`limit` is bound again where it already has a value"]);
      });

      test("an unrelated `pick` above another leaves its helper's name alone, even one on the same variables", async () => {
        const last = ret(pick(over, v("amount"), v("limit")));
        const above = (cond: Value) => local("extra", NAT, pick(cond, nat(1), nat(2)));
        const before = await compiled(fn("f", { ...TWO, other: NAT }, NAT, last));
        const helper = before.module.slice(before.module.indexOf("def f.pick_amount_limit(")).split("\n\n")[0]!;
        for (const cond of [op("nat.eq", v("other"), nat(0)), op("nat.lt", v("amount"), v("limit"))]) {
          const after = await compiled(fn("f", { ...TWO, other: NAT }, NAT, above(cond), iff(op("nat.eq", v("extra"), nat(1)), [ret(nat(0))]), last));
          expect(after.module).toContain(helper);
          expect([after.run("f", 5, 3, 1), after.run("f", 3, 5, 0)].map(Number)).toEqual([5, 0]);
        }
      }, T);

      test("a field of a union whose case isn't known, and a call to itself in a side, are refused", () => {
        const problems = (r: K, value: Value) => lower(step, fn("f", { state: STATE, event: EVENT }, r, ret(value))).problems.map((p) => p.problem);
        expect(problems(NAT, field(callOf(step.id, v("state"), v("event")), "amountCents"))).toEqual(["`amountCents` is read from a value whose case isn't known"]);
        expect(problems(NAT, field(callOf("gone"), "amountCents"))).toEqual(["`gone` isn't a function bend-ts translates"]);
        expect(problems(STATE, pick({ v: "lit", k: BOOL, value: true, at }, v("state"), callOf("f", v("state"), v("event"))))).toEqual(["f calls itself after a condition that Bend needs in a function of its own"]);
      });
    });

    describe("a tag test as a value", () => {
      const ACTION: K = { k: "ref", name: "Action" };
      const SHIPMENT: K = { k: "ref", name: "Shipment" };
      const is = (of: Value, type: K, ...tags: string[]): Value => ({ v: "is", of, type, tags, at });
      const pick = (cond: Value, yes: Value, no: Value): Value => ({ v: "pick", cond, yes, no, at });
      const tierOf = (...args: Value[]): Value => ({ v: "call", fn: "tier", args, at });
      const tier = fn("tier", TWO, SIZE, iff(over, [large]), small);
      const shipped = is(v("state"), SHIPMENT, "shipped");
      const done = op("bool.or", shipped, is(v("state"), SHIPMENT, "cancelled"));
      const actions = ["Read", "Edit", "Delete"].map(($) => ({ $ }));
      const states = [{ $: "Placed", total: 4 }, { $: "Shipped", total: 4 }, { $: "Cancelled" }];
      const defsOf = (module: string) => [...module.matchAll(/^def ([\w.]+)/gm)].map((m) => m[1]);

      test("a string literal that isn't one tag", async () => {
        const { module, run } = await compiled(fn("allowed", { action: ACTION }, BOOL, ret(op("bool.not", is(v("action"), ACTION, "delete")))));
        expect(module).toContain([
          "# allowed, its tag test on action.",
          "def allowed.is_action(is_action: T.Action) -> Bool:",
          "  match is_action:",
          "    case T.Read{}: False{}",
          "    case T.Edit{}: False{}",
          "    case T.Delete{}: True{}",
          "",
          "def allowed(action: T.Action) -> Bool:",
          "  Bool.not(allowed.is_action(action))",
        ].join("\n"));
        expect(actions.map((a) => run("allowed", a))).toEqual([true, true, false]);
      }, T);

      test("two tests of one union, whose cases carry fields", async () => {
        const { module, run } = await compiled(fn("done", { state: SHIPMENT }, BOOL, ret(done)));
        expect(defsOf(module)).toHaveLength(3);
        expect(module).toContain("    case T.Shipped{is_state_total}: True{}");
        expect(states.map((s) => run("done", s))).toEqual([false, true, true]);
      }, T);

      test("the same test written twice shares one helper; other tags take their own", async () => {
        const inside = fn("inside", { state: SHIPMENT, up: BOOL }, BOOL, iff(op("bool.and", shipped, v("up")), [ret(shipped)]), ret(is(v("state"), SHIPMENT, "shipped", "cancelled")));
        const { module, run } = await compiled(inside);
        expect(defsOf(module).filter((name) => name!.startsWith("inside.is_"))).toEqual(["inside.is_state", "inside.is_state2"]);
        expect(states.flatMap((s) => [run("inside", s, true), run("inside", s, false)])).toEqual([false, false, true, true, true, true]);
      }, T);

      test("on a call's result, as the condition of an `if`", async () => {
        const { module, run } = await compiled(tier, fn("big", TWO, BOOL, iff(is(tierOf(v("amount"), v("limit")), SIZE, "large"), [ret({ v: "lit", k: BOOL, value: true, at })]), ret({ v: "lit", k: BOOL, value: false, at })));
        expect(module).toContain("def big.is_amount_limit(is_amount_limit: T.Size) -> Bool:");
        expect([run("big", 5, 3), run("big", 3, 5)]).toEqual([true, false]);
      }, T);

      test("as the condition of a `pick`", async () => {
        const { run } = await compiled(fn("fee", { state: SHIPMENT, ...TWO }, NAT, ret(pick(done, v("amount"), v("limit")))));
        expect(states.map((s) => Number(run("fee", s, 5, 3)))).toEqual([3, 5, 5]);
      }, T);

      test("a tag the type lacks, and a type with no tag, are refused", () => {
        const problems = (k: K, ...tags: string[]) => lower(fn("f", { x: k }, BOOL, ret(is(v("x"), k, ...tags)))).problems;
        expect(problems(ACTION, "delete", "gone")).toEqual([{ where: at, problem: 'Action has no case "gone"', fix: 'use one of "read", "edit", "delete"' }]);
        expect(problems(NAT, "one").map((p) => p.problem)).toEqual(["the value tested here isn't a union, a set of string literals or a boolean, so it has no tag to test"]);
      });
    });

    describe("optional values", () => {
      const STRING: K = { k: "string" };
      const COUPON: K = { k: "ref", name: "Coupon" };
      const BASKET: K = { k: "ref", name: "Basket" };
      const COUNT: K = { k: "ref", name: "Count" };
      const orUndefined = (inner: K): K => ({ k: "maybe", inner, style: "undefined" });
      const orNull = (inner: K): K => ({ k: "maybe", inner, style: "null" });
      const MAYBE_NAT = orUndefined(NAT);
      const none = (k: K): Value => ({ v: "none", k, at });
      const some = (k: K, value: Value): Value => ({ v: "some", value, k, at });
      const opens = (of: Value, name: string, present: Value, absent: Value): Value => ({ v: "when", of, name, some: present, none: absent, at });
      /** `of ?? absent`, of the optional type `k` when `absent` may be absent too. */
      const or = (of: Value, absent: Value, k?: K): Value => opens(of, "there", k ? some(k, v("there")) : v("there"), absent);
      const is = (of: Value, type: K, ...tags: string[]): Value => ({ v: "is", of, type, tags, at });
      const bool = (value: boolean): Value => ({ v: "lit", k: BOOL, value, at });
      const text = (value: string): Value => ({ v: "lit", k: STRING, value, at });
      const set = (name: string, value: Value): Stmt => ({ s: "set", name, value, at });
      const branch = (on: string, arms: Record<string, Stmt[]>): Stmt => ({ s: "branch", on, at, otherwise: [], arms: Object.entries(arms).map(([tag, body]) => ({ tags: [tag], body })) });
      const percent: Value = { v: "field", of: v("coupon"), field: "percent", at };

      test("absent on one path and a record on the other", async () => {
        const { module, run } = await agreed(fn("couponFor", { total: NAT }, orUndefined(COUPON), iff(op("nat.gt", v("total"), nat(100)), [ret(some(orUndefined(COUPON), make(COUPON, undefined, { percent: nat(10) })))]), ret(none(orUndefined(COUPON)))));
        expect(module).toContain("def couponFor(total: Nat) -> Maybe<&2, T.Coupon>:");
        expect([run("couponFor", 101), run("couponFor", 100)]).toEqual([{ percent: 10 }, undefined]);
      }, T);

      test("a branch on a `string | null`, which is its inner value once the absent side has returned", async () => {
        const { module, run } = await agreed(
          fn("label", { note: orNull(STRING) }, STRING, branch("note", { none: [ret(text("none"))] }), ret(v("note"))),
          fn("same", { note: orNull(STRING) }, orNull(STRING), branch("note", { none: [ret(none(orNull(STRING)))], some: [ret(some(orNull(STRING), v("note")))] })),
        );
        expect(module).toContain(["def label(note: Maybe<&2, String>) -> String:", "  match note:", '    case None{}: "none"', "    case Some{note}: note"].join("\n"));
        expect([run("label", null), run("label", "hi"), run("same", null), run("same", "hi")]).toEqual(["none", "hi", null, "hi"]);
      }, T);

      describe("a variable narrowed once for each type inside the one before it", () => {
        const LABEL: K = { k: "ref", name: "Label" };
        const SHAPE: K = { k: "ref", name: "Shape" };
        const hash = (n: Value): Value => op("string.concat", text("#"), op("nat.show", n));
        const size: Value = { v: "field", of: v("shape"), field: "n", at };

        test("an optional one of several plain values: absent, then by its case", async () => {
          const { module, run } = await agreed(
            // `if (value === undefined) return "none"; if (typeof value === "string") return value; return `#${value}`;`
            fn("describe", { value: orUndefined(LABEL) }, STRING, branch("value", { none: [ret(text("none"))] }), branch("value", { string: [ret(v("value"))] }), ret(hash(v("value")))),
            fn("nested", { value: orUndefined(LABEL) }, STRING, branch("value", { some: [branch("value", { number: [ret(hash(v("value")))] }), ret(v("value"))] }), ret(text("none"))),
          );
          expect(module).toContain(["def describe(value: Maybe<&2, T.Label>) -> String:", "  match value:", '    case None{}: "none"', "    case Some{value}:", "      match value:", "        case T.LabelString{value}: value", '        case T.LabelNumber{value}: String.append("#", Nat.show(value))'].join("\n"));
          for (const name of ["describe", "nested"]) expect([undefined, "home", "", 7, 0].map((x) => run(name, x))).toEqual(["none", "home", "", "#7", "#0"]);
        }, T);

        test("an optional union: absent, then by its tag, and its fields after that", async () => {
          const { run } = await agreed(
            fn("sizeOf", { shape: orUndefined(SHAPE) }, NAT, branch("shape", { none: [ret(nat(0))] }), branch("shape", { dot: [ret(nat(1))] }), ret(size)),
          );
          expect([undefined, { kind: "dot" }, { kind: "box", n: 7 }].map((x) => run("sizeOf", x))).toEqual([0, 1, 7]);
        }, T);

        test("a local that is set again is the whole value, and is narrowed anew from there", async () => {
          const label = (is: "string" | "number", value: Value): Value => ({ v: "wrap", type: "Label", is, value, at });
          const { run } = await agreed(
            fn("again", { value: orUndefined(LABEL), n: NAT }, STRING,
              { s: "let", name: "x", k: orUndefined(LABEL), value: v("value"), at },
              branch("x", { none: [ret(text("none"))] }),
              branch("x", { string: [set("x", some(orUndefined(LABEL), label("number", v("n"))))] }),
              branch("x", { none: [ret(text("gone"))] }),
              branch("x", { string: [ret(v("x"))] }),
              ret(hash(v("x")))),
          );
          expect([run("again", undefined, 3), run("again", "home", 3), run("again", 7, 3)]).toEqual(["none", "#3", "#7"]);
        }, T);

        test("another local that holds the same value is still the whole of it, in a loop too", async () => {
          const kept = (...rest: Stmt[]): Stmt[] => [
            { s: "let", name: "y", k: orUndefined(LABEL), value: v("value"), at },
            branch("value", { none: [ret(none(orUndefined(LABEL)))] }),
            branch("value", { string: [ret(v("y"))] }),
            ...rest,
            { s: "if", cond: op("nat.gt", v("value"), nat(5)), yes: [set("y", none(orUndefined(LABEL)))], no: [], at },
            ret(v("y")),
          ];
          const { run } = await agreed(
            fn("other", { value: orUndefined(LABEL) }, orUndefined(LABEL), ...kept()),
            fn("looped", { value: orUndefined(LABEL), ns: { k: "array", item: NAT } }, orUndefined(LABEL), ...kept({ s: "each", item: "n", k: NAT, list: v("ns"), at, body: [{ s: "if", cond: op("nat.gt", v("n"), v("value")), yes: [ret(v("y"))], no: [], at }] })),
          );
          expect([undefined, "home", 3, 7].map((x) => run("other", x))).toEqual([undefined, "home", 3, undefined]);
          expect([undefined, "home", 3, 7, 12].map((x) => run("looped", x, [1, 9]))).toEqual([undefined, "home", 3, 7, undefined]);
        }, T);
      });

      test("a fallback that is a literal or a variable is Base's own; another is computed only where it is needed", async () => {
        const { module, run } = await agreed(
          fn("less", { total: NAT, discount: MAYBE_NAT }, NAT, ret(op("nat.sub", v("total"), or(v("discount"), nat(0))))),
          fn("fee", { discount: MAYBE_NAT, total: NAT }, NAT, ret(or(v("discount"), op("nat.add", v("total"), nat(1))))),
          fn("either", { a: MAYBE_NAT, b: MAYBE_NAT }, MAYBE_NAT, ret(or(v("a"), v("b"), MAYBE_NAT))),
          fn("first", { a: MAYBE_NAT, b: MAYBE_NAT, c: NAT }, MAYBE_NAT, ret(or(v("a"), or(v("b"), some(MAYBE_NAT, v("c")), MAYBE_NAT), MAYBE_NAT))),
        );
        expect(module).toContain("  Nat.sub(total, Maybe.default(&2, Nat, discount, 0n))");
        expect(module).toContain([
          "# fee, the value it gives by whether discount is present.",
          "def fee.when_discount(when_discount: Maybe<&2, Nat>, total: Nat) -> Nat:",
          "  match when_discount:",
          "    case None{}: Nat.add(total, 1n)",
          "    case Some{when_discount}: when_discount",
          "",
          "def fee(discount: Maybe<&2, Nat>, total: Nat) -> Nat:",
          "  fee.when_discount(discount, total)",
        ].join("\n"));
        expect([run("less", 9, undefined), run("less", 9, 4), run("fee", undefined, 9), run("fee", 4, 9)]).toEqual([9, 5, 10, 4]);
        expect([run("either", undefined, undefined), run("either", 1, 2), run("either", undefined, 2)]).toEqual([undefined, 1, 2]);
        expect([run("first", undefined, undefined, 3), run("first", undefined, 2, 3), run("first", 1, 2, 3)]).toEqual([3, 2, 1]);
      }, T);

      test("a value that opens an optional variable, and reads its inner value where it is present", async () => {
        const off = (absent: Value): Value => opens(v("coupon"), "c", { v: "field", of: v("c"), field: "percent", at }, absent);
        const { module, run } = await agreed(
          fn("off", { coupon: orUndefined(COUPON) }, NAT, ret(off(nat(0)))),
          fn("maybeOff", { coupon: orUndefined(COUPON) }, MAYBE_NAT, ret(opens(v("coupon"), "c", some(MAYBE_NAT, { v: "field", of: v("c"), field: "percent", at }), none(MAYBE_NAT)))),
          fn("left", { total: NAT, coupon: orUndefined(COUPON) }, NAT, local("rest", NAT, op("nat.sub", v("total"), off(v("total")))), ret(op("nat.add", v("rest"), nat(1)))),
          fn("both", { a: MAYBE_NAT, b: MAYBE_NAT }, NAT, ret(opens(v("a"), "x", opens(v("b"), "y", op("nat.add", v("x"), v("y")), v("x")), nat(0)))),
        );
        expect(module).toContain(["def off.when_coupon(when_coupon: Maybe<&2, T.Coupon>) -> Nat:", "  match when_coupon:", "    case None{}: 0n", "    case Some{when_coupon}:", "      match when_coupon:"].join("\n"));
        expect([run("off", undefined), run("off", { percent: 20 }), run("maybeOff", undefined), run("maybeOff", { percent: 20 })]).toEqual([0, 20, undefined, 20]);
        expect([run("left", 50, undefined), run("left", 50, { percent: 20 })]).toEqual([1, 31]);
        expect([run("both", undefined, 2), run("both", 1, undefined), run("both", 1, 2)]).toEqual([0, 1, 3]);
      }, T);

      test("a value that opens an optional field or the result of a call", async () => {
        const coupon: Value = { v: "field", of: v("basket"), field: "coupon", at };
        const cut = (of: Value): Value => opens(of, "c", op("nat.add", { v: "field", of: v("c"), field: "percent", at }, v("extra")), v("extra"));
        const { run } = await agreed(
          fn("couponFor", { total: NAT }, orUndefined(COUPON), iff(op("nat.gt", v("total"), nat(100)), [ret(some(orUndefined(COUPON), make(COUPON, undefined, { percent: nat(10) })))]), ret(none(orUndefined(COUPON)))),
          fn("ofField", { basket: BASKET, extra: NAT }, NAT, ret(cut(coupon))),
          fn("ofCall", { total: NAT, extra: NAT }, NAT, ret(cut({ v: "call", fn: "couponFor", args: [v("total")], at }))),
        );
        expect([run("ofField", { total: 5 }, 3), run("ofField", { total: 5, coupon: { percent: 20 } }, 3)]).toEqual([3, 23]);
        expect([run("ofCall", 100, 3), run("ofCall", 101, 3)]).toEqual([3, 13]);
      }, T);

      test("an inner value named as something the function already has is refused", () => {
        expect(lower(fn("f", { a: MAYBE_NAT, b: NAT }, NAT, ret(opens(v("a"), "b", v("b"), nat(0))))).problems).toEqual([{ where: at, problem: "`b` is bound again where it already has a value", fix: "give each local a name of its own" }]);
      });

      test("a test for absence as the condition of an `if`", async () => {
        const { module, run } = await agreed(fn("missing", { note: orNull(STRING), up: BOOL }, BOOL, iff(op("bool.and", is(v("note"), orNull(STRING), "none"), v("up")), [ret(bool(true))]), ret(bool(false))));
        expect(module).toContain(["def missing.is_note(is_note: Maybe<&2, String>) -> Bool:", "  match is_note:", "    case None{}: True{}", "    case Some{is_note}: False{}"].join("\n"));
        expect([run("missing", null, true), run("missing", null, false), run("missing", "hi", true)]).toEqual([true, false, false]);
      }, T);

      test("an optional field, read into a local and branched on", async () => {
        const coupon = local("coupon", orUndefined(COUPON), { v: "field", of: v("basket"), field: "coupon", at });
        const { run } = await agreed(fn("off", { basket: BASKET }, NAT, coupon, branch("coupon", { none: [ret(nat(0))] }), iff(op("nat.gt", percent, nat(50)), [ret(nat(50))]), ret(percent)));
        expect([run("off", { total: 5 }), run("off", { total: 5, coupon: { percent: 20 } }), run("off", { total: 5, coupon: { percent: 80 } })]).toEqual([0, 20, 50]);
      }, T);

      test("after a branch both sides go on from, and once it is set, the variable is optional again", async () => {
        const larger = iff(op("nat.gt", v("x"), v("best")), [set("best", some(MAYBE_NAT, v("x")))]);
        const { run } = await agreed(
          fn("again", { a: MAYBE_NAT }, MAYBE_NAT, local("n", NAT, nat(0)), branch("a", { some: [set("n", v("a"))] }), iff(op("nat.gt", v("n"), nat(9)), [ret(none(MAYBE_NAT))]), branch("a", { none: [ret(some(MAYBE_NAT, nat(1)))] }), ret(some(MAYBE_NAT, op("nat.add", v("a"), v("n"))))),
          fn("cleared", { a: MAYBE_NAT }, NAT, local("b", MAYBE_NAT, v("a")), branch("b", { none: [ret(nat(7))], some: [iff(op("nat.gt", v("b"), nat(5)), [set("b", none(MAYBE_NAT))]), ret(or(v("b"), nat(0)))] })),
          fn("top", { xs: { k: "array", item: NAT } }, MAYBE_NAT, local("best", MAYBE_NAT, none(MAYBE_NAT)), { s: "each", item: "x", k: NAT, list: v("xs"), at, body: [branch("best", { none: [set("best", some(MAYBE_NAT, v("x")))], some: [larger] })] }, ret(v("best"))),
        );
        expect([run("again", undefined), run("again", 4), run("again", 12)]).toEqual([1, 8, undefined]);
        expect([run("cleared", undefined), run("cleared", 3), run("cleared", 6)]).toEqual([7, 3, 0]);
        expect([run("top", []), run("top", [2, 7, 3])]).toEqual([undefined, 7]);
      }, T);

      test("an optional whose inner type has a tag of the same name", async () => {
        const f = fn("f", { count: orUndefined(COUNT) }, NAT, branch("count", { none: [ret(nat(0))] }), branch("count", { none: [ret(nat(1))] }), ret(nat(2)));
        const { run } = await compiled(f);
        const present = (ctor: string) => ({ $: "Some", value: { $: ctor } });
        expect([run("f", { $: "None" }), run("f", present("CountNone")), run("f", present("CountOne"))]).toEqual([0, 1, 2]);
        expect([undefined, "none", "one"].map((count) => runHost(new Map([[f.id, f]]), hostDecls, "f", [count]))).toEqual([0, 1, 2].map((value) => ({ kind: "value", value })));
      }, T);

      test("a tag an optional doesn't have is refused", () => {
        const problem = { where: at, problem: 'an optional value has no case "gone"', fix: 'use one of "none", "some"' };
        expect(lower(fn("f", { a: MAYBE_NAT }, NAT, branch("a", { gone: [ret(nat(1))] }), ret(nat(2)))).problems).toEqual([problem]);
        expect(lower(fn("f", { a: MAYBE_NAT }, BOOL, ret(is(v("a"), MAYBE_NAT, "gone")))).problems).toEqual([problem]);
      });
    });

    describe("a value chosen by a union's case", () => {
      const ORDER: K = { k: "ref", name: "Order" };
      const field = (of: Value, name: string): Value => ({ v: "field", of, field: name, at });
      const cases = (on: Value, type: K, arms: Record<string, Value>, otherwise: Value): Value => ({ v: "cases", on, name: "it", type, arms: Object.entries(arms).map(([tags, value]) => ({ tags: tags.split(" "), value })), otherwise, at });
      const cents = field(v("it"), "amountCents");
      const next: Value = { v: "call", fn: "next", args: [v("state")], at };
      const nextFn = fn("next", { state: STATE }, STATE, when("state", "pending", ret(make(STATE, "paid", { amountCents: nat(3) }))), ret(v("state")));
      const all = [{ status: "pending" }, { status: "paid", amountCents: 7 }, { status: "refunded", amountCents: 9 }, { status: "failed" }];

      test("over a variable, a field of the case it is", async () => {
        const { module, run } = await agreed(
          fn("due", { state: STATE }, NAT, ret(cases(v("state"), STATE, { paid: cents }, nat(0)))),
          fn("either", { state: STATE, extra: NAT }, NAT, ret(cases(v("state"), STATE, { "paid refunded": op("nat.add", cents, v("extra")), failed: nat(1) }, v("extra")))),
          fn("swapped", { state: STATE }, NAT, ret(cases(v("state"), STATE, { "pending failed": nat(0) }, cents))),
          fn("whole", { state: STATE }, STATE, ret(cases(v("state"), STATE, { paid: make(STATE, "refunded", { amountCents: cents }) }, v("it")))),
        );
        expect(module).toContain([
          "# due, the value it gives by the case of state.",
          "def due.cases_state(cases_state: T.PaymentState) -> Nat:",
          "  match cases_state:",
          "    case T.Pending{}: 0n",
          "    case T.Paid{cases_state_amountCents}: cases_state_amountCents",
          "    case T.Refunded{cases_state_amountCents}: 0n",
          "    case T.Failed{}: 0n",
          "",
          "def due(state: T.PaymentState) -> Nat:",
          "  due.cases_state(state)",
        ].join("\n"));
        expect(all.map((s) => run("due", s))).toEqual([0, 7, 0, 0]);
        expect(all.map((s) => run("either", s, 2))).toEqual([2, 9, 11, 1]);
        expect(all.map((s) => run("swapped", s))).toEqual([0, 7, 9, 0]);
        expect(all.map((s) => run("whole", s))).toEqual([all[0], { status: "refunded", amountCents: 7 }, all[2], all[3]]);
      }, T);

      test("over a call's result, as a side of a `&&`, in a local and in a condition", async () => {
        const chosen = cases(next, STATE, { paid: cents }, nat(0));
        const { module, run } = await agreed(
          nextFn,
          fn("due", { state: STATE }, NAT, ret(chosen)),
          fn("large", { state: STATE, limit: NAT }, BOOL, iff(cases(next, STATE, { paid: op("nat.gt", cents, v("limit")) }, { v: "lit", k: BOOL, value: false, at }), [ret({ v: "lit", k: BOOL, value: true, at })]), ret({ v: "lit", k: BOOL, value: false, at })),
          fn("more", { state: STATE }, NAT, local("n", NAT, chosen), ret(op("nat.add", v("n"), nat(1)))),
        );
        expect(module).toContain("def due.cases_state(cases_state: T.PaymentState) -> Nat:");
        expect(all.map((s) => run("due", s))).toEqual([3, 7, 0, 0]);
        expect(all.map((s) => run("large", s, 5))).toEqual([false, true, false, false]);
        expect(all.map((s) => run("more", s))).toEqual([4, 8, 1, 1]);
      }, T);

      test("over a field path", async () => {
        const SHIPMENT: K = { k: "ref", name: "Shipment" };
        const { module, run } = await agreed(fn("left", { parcel: { k: "ref", name: "Parcel" }, extra: NAT }, NAT, ret(cases(field(field(v("parcel"), "box"), "shipment"), SHIPMENT, { placed: op("nat.add", field(v("it"), "total"), v("extra")) }, v("extra")))));
        expect(module).toContain("def left.cases_parcel(cases_parcel: T.Shipment, extra: Nat) -> Nat:");
        const parcel = (shipment: object) => ({ box: { shipment } });
        expect([{ status: "placed", total: 4 }, { status: "shipped", total: 5 }, { status: "cancelled" }].map((s) => run("left", parcel(s), 2))).toEqual([6, 2, 2]);
      }, T);

      test("where a branch already knows the case there is no match, and a field of the value it gives has a type", async () => {
        const order = (total: Value): Value => make(ORDER, undefined, { customer: make({ k: "ref", name: "Customer" }, undefined, { points: nat(1) }), total });
        const { module, run } = await agreed(
          fn("known", { state: STATE }, NAT, when("state", "paid", ret(cases(v("state"), STATE, { paid: cents }, nat(0)))), ret(nat(5))),
          fn("total", { state: STATE }, NAT, ret(field(cases(v("state"), STATE, { "pending failed": order(nat(0)) }, order(cents)), "total"))),
          fn("inEach", { states: { k: "array", item: STATE } }, { k: "array", item: NAT }, ret({ v: "over", how: "map", list: v("states"), item: "s", k: STATE, to: NAT, body: cases(v("s"), STATE, { paid: cents }, nat(0)), at })),
        );
        expect(module).not.toContain("known.cases_state");
        expect(all.map((s) => run("known", s))).toEqual([5, 7, 5, 5]);
        expect(all.map((s) => run("total", s))).toEqual([0, 7, 9, 0]);
        expect(run("inEach", all)).toEqual([0, 7, 0, 0]);
      }, T);

      test("after an early return on another case and a local, a field only the cases left have", async () => {
        const SHAPE: K = { k: "ref", name: "Shape" };
        const SHIPMENT: K = { k: "ref", name: "Shipment" };
        const more = (value: Value): Stmt => ({ s: "let", name: "more", k: NAT, value, at });
        const plusOne: Value = { v: "op", op: "nat.add", args: [v("extra"), nat(1)], at };
        const total = field(v("it"), "total");
        const inner: Value = { ...cases(v("it"), SHIPMENT, { placed: v("more") }, field(v("left"), "total")), name: "left" } as Value;
        const shipped = (name: string, value: Value) => fn(name, { s: SHIPMENT, extra: NAT }, NAT, when("s", "cancelled", ret(nat(0))), more(plusOne), ret(value));
        const { run } = await agreed(
          fn("size", { s: SHAPE, extra: NAT }, NAT, when("s", "dot", ret(nat(0))), more(v("extra")), ret(cases(v("s"), SHAPE, { box: field(v("it"), "n") }, v("more")))),
          // Two cases go on, and the side for the tags not listed reads the field.
          shipped("rest", cases(v("s"), SHIPMENT, { placed: v("more") }, total)),
          shipped("nested", cases(v("s"), SHIPMENT, {}, inner)),
        );
        expect([{ kind: "dot" }, { kind: "box", n: 7 }].map((s) => run("size", s, 2))).toEqual([0, 7]);
        const shipments = [{ status: "placed", total: 4 }, { status: "shipped", total: 5 }, { status: "cancelled" }];
        for (const name of ["rest", "nested"]) expect(shipments.map((s) => run(name, s, 2))).toEqual([3, 5, 0]);
      }, T);

      test("a field another case has, a tag the type lacks and a name already there are refused", () => {
        const problems = (value: Value) => lower(fn("f", { state: STATE }, NAT, ret(value))).problems.map((p) => p.problem);
        expect(problems(cases(v("state"), STATE, { failed: cents }, nat(0)))).toEqual(["`it.amountCents` reads the tag (or a field the case doesn't have) as a value"]);
        expect(problems(cases(v("state"), STATE, { gone: nat(1) }, nat(0)))).toEqual(['PaymentState has no case "gone"']);
        expect(problems({ ...cases(v("state"), STATE, { paid: nat(1), failed: nat(2) }, nat(0)), name: "state" } as Value)).toEqual(["`state` is bound again where it already has a value"]);
      });
    });

    describe("a law whose sides need defs of their own", () => {
      const ORDER: K = { k: "ref", name: "Order" };
      const SHIPMENT: K = { k: "ref", name: "Shipment" };
      const field = (of: Value, name: string): Value => ({ v: "field", of, field: name, at });
      const is = (of: Value, ...tags: string[]): Value => ({ v: "is", of, type: SHIPMENT, tags, at });
      const callOf = (id: string, ...args: Value[]): Value => ({ v: "call", fn: id, args, at });
      const total = field(v("state"), "total");
      // The order a shipment leaves: its total, or 0 once it is cancelled.
      const orderOf = fn("orderOf", { state: SHIPMENT, points: NAT }, ORDER,
        local("customer", { k: "ref", name: "Customer" }, make({ k: "ref", name: "Customer" }, undefined, { points: v("points") })),
        when("state", "cancelled", ret(make(ORDER, undefined, { customer: v("customer"), total: nat(0) }))),
        ret(make(ORDER, undefined, { customer: v("customer"), total: nat(7) })));
      const totalOf = fn("totalOf", { state: SHIPMENT }, NAT, when("state", "placed", ret(total)), when("state", "shipped", ret(total)), ret(nat(0)));
      const isFinal = fn("isFinal", { state: SHIPMENT }, BOOL, when("state", "placed", ret({ v: "lit", k: BOOL, value: false, at })), ret({ v: "lit", k: BOOL, value: true, at }));
      const same = fn("same", { order: ORDER }, ORDER, ret(v("order")));
      const fns = [orderOf, totalOf, isFinal, same];
      const law = (name: string, params: Record<string, K>, k: K, lhs: Value, rhs: Value, ...given: Value[]): HostLaw =>
        ({ name, doc: [], at, k, given, lhs, rhs, params: Object.entries(params).map(([n, p]) => ({ name: n, k: p })) });
      const lowerLaw = (l: HostLaw) => lowerLaws([l], new Map(fns.map((f) => [f.id, { params: f.params.map((p) => p.k), ret: f.ret }])), declsByName(ways), (id) => fns.find((f) => f.id === id)?.name);

      /** What `l` lowers to, once Bend accepts `proof` of its statement, with `above` before it, and refuses `{==}` alone. */
      const provenLaw = async (l: HostLaw, proof: string[], above: string[] = []): Promise<{ law: string[]; defs: string[] }> => {
        const { laws, defs, problems } = lowerLaw(l);
        expect(problems).toEqual([]);
        const dir = mkdtempSync(join(tmpdir(), "bend-bridge-law-"));
        const o = { types: "./types.bend", int: undefined, lemmas: undefined };
        writeFileSync(join(dir, "types.bend"), emitBend(ways, "types.ts"));
        writeFileSync(join(dir, "m.bend"), emitTranslatedModule([...lower(...fns).defs, ...defs], "x.ts", o));
        writeFileSync(join(dir, "laws.bend"), emitLawStatements(laws, "x.laws.ts", "./m.bend", o));
        const prove = (body: string[]) => {
          writeFileSync(join(dir, "proofs.bend"), ["import Base", "import ./types.bend as T", "import ./laws.bend as L", "", ...above, proofStub(laws[0]!, TRANSLATION_ALIASES.laws)[0]!, ...body, ""].join("\n"));
          return proveLaws(files, bend.run, join(dir, "proofs.bend"), { verdict: true });
        };
        const r = await prove(proof);
        expect(r.ok ? r.status : r.output).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");
        expect((await prove(["  {==}"])).ok).toBe(false);
        return { law: printLaw(laws[0]!), defs: defs.map((d) => d.name) };
      };
      const split = (...arms: string[]) => ["  match state:", ...["T.Placed{n}", "T.Shipped{n}", "T.Cancelled{}"].map((c, i) => `    case ${c}: ${arms[i] ?? "{==}"}`)];

      test("a field of a call's result on the left is a call of the side's def, proved by a split", async () => {
        const points = field(field(callOf("orderOf", v("state"), v("points")), "customer"), "points");
        const { law: text, defs } = await provenLaw(law("keeps_points", { state: SHIPMENT, points: NAT }, NAT, points, v("points")), split());
        expect(text).toEqual([
          "law keeps_points:",
          "  for +state: T.Shipment",
          "  for +points: Nat",
          "  {P.law.keeps_points.left(state, points) == points : Nat}",
        ]);
        expect(defs.at(-1)).toBe("law.keeps_points.left");
        expect(defs.every((name) => name.startsWith("law.keeps_points.left"))).toBe(true);
      }, T);

      test("a tag test on the right over a union's cases, proved by a split", async () => {
        const { law: text, defs } = await provenLaw(law("final_tags", { state: SHIPMENT }, BOOL, callOf("isFinal", v("state")), op("bool.or", is(v("state"), "shipped"), is(v("state"), "cancelled"))), split());
        expect(text.at(-1)).toBe("  {P.isFinal(state) == P.law.final_tags.right(state) : Bool}");
        expect(defs).toEqual(["law.final_tags.right.is_state", "law.final_tags.right.is_state2", "law.final_tags.right"]);
      }, T);

      test("a `pick` in a condition is a hypothesis about the condition's def", async () => {
        const yes = { v: "lit", k: BOOL, value: true, at } as const;
        const given: Value = { v: "pick", cond: callOf("isFinal", v("state")), yes: is(v("state"), "cancelled"), no: { ...yes, value: false }, at };
        const { law: text, defs } = await provenLaw(
          law("cancelled_is_free", { state: SHIPMENT }, NAT, callOf("totalOf", v("state")), nat(0), yes, given),
          split("refuted(clash(h2), n, 0n)", "refuted(clash(h2), n, 0n)"),
          [
            "def disc(b: Bool) -> Type:", "  match b:", "    case True{}: Empty", "    case False{}: Unit", "",
            "def clash(h: {False{} == True{} : Bool}) -> Empty:", "  %h : disc(_)", "  Unit{}", "",
            "def refuted(e: Empty, -a: Nat, -b: Nat) -> {a == b : Nat}:", "  match e:", "",
          ],
        );
        expect(text.slice(2)).toEqual([
          "  for h1: {True{} == True{} : Bool}",
          "  for h2: {P.law.cancelled_is_free.given2(state) == True{} : Bool}",
          "  {P.totalOf(state) == 0n : Nat}",
        ]);
        expect(defs.at(-1)).toBe("law.cancelled_is_free.given2");
      }, T);

      test("a field of a record parameter is read in the side's def, whose names clash with no function or hypothesis", async () => {
        const { law: text, defs } = await provenLaw(law("same_total", { h1: ORDER, same: ORDER }, NAT, field(callOf("same", v("h1")), "total"), field(v("h1"), "total"), { v: "lit", k: BOOL, value: true, at }), ["  match h12:", "    case T.Order{c, t}: {==}"]);
        expect(text.at(-1)).toBe("  {P.law.same_total.left(h12, same) == P.law.same_total.right(h12, same) : Nat}");
        expect(defs).toEqual(["law.same_total.left.let_of_total", "law.same_total.left", "law.same_total.right"]);
      }, T);

      test("a law that needs no def has none, and a problem in a side leaves out the law and its defs", () => {
        expect(lowerLaw(law("plain", { state: SHIPMENT }, BOOL, callOf("isFinal", v("state")), callOf("isFinal", v("state")))).defs).toEqual([]);
        const r = lowerLaw(law("bad", { state: SHIPMENT }, NAT, field(callOf("orderOf", v("state"), nat(1)), "total"), total));
        expect([r.laws, r.defs]).toEqual([[], []]);
        expect(r.problems.map((p) => p.problem)).toEqual(["`state.total` is read where state's case isn't known"]);
      });
    });

    describe("a value computed from every item of a list", () => {
      const STRING: K = { k: "string" };
      const ITEM: K = { k: "ref", name: "Item" };
      const ORDER: K = { k: "ref", name: "Order" };
      const listOf = (item: K): K => ({ k: "array", item });
      const ITEMS = listOf(ITEM);
      const NATS = listOf(NAT);
      const field = (of: Value, name: string): Value => ({ v: "field", of, field: name, at });
      const bool = (value: boolean): Value => ({ v: "lit", k: BOOL, value, at });
      const pick = (cond: Value, yes: Value, no: Value): Value => ({ v: "pick", cond, yes, no, at });
      const over = (how: "some" | "every" | "filter" | "find", list: Value, item: string, k: K, body: Value): Value => ({ v: "over", how, list, item, k, body, at });
      const mapped = (list: Value, item: string, k: K, to: K, body: Value): Value => ({ v: "over", how: "map", list, item, k, to, body, at });
      const count = (list: Value, k: K): Value => ({ v: "over", how: "count", list, k, at });
      const folded = (list: Value, item: string, k: K, to: K, init: Value, body: Value): Value => ({ v: "over", how: "fold", list, item, k, acc: "acc", init, to, body, at });
      const qty = field(v("i"), "qty");
      const defsOf = (module: string) => [...module.matchAll(/^def ([\w.]+)/gm)].map((m) => m[1]);

      const item = (sku: string, units: number, priceCents = 100) => ({ sku, qty: units, priceCents });
      const cart = [item("a", 2), item("b", 0), item("c", 5, 0)];
      const LONG = 1_000;
      const long = Array.from({ length: LONG }, (_, i) => item(`s${i}`, 1 + (i % 2)));
      const inStock = over("filter", v("items"), "i", ITEM, op("nat.gt", qty, nat(0)));

      test("some, every, filter, map and a count, on no items, a few, and 1,000", async () => {
        const { module, call, run } = await agreed(
          fn("anyOut", { items: ITEMS }, BOOL, ret(over("some", v("items"), "i", ITEM, op("nat.eq", qty, nat(0))))),
          fn("allPriced", { items: ITEMS }, BOOL, ret(over("every", v("items"), "i", ITEM, op("nat.gt", field(v("i"), "priceCents"), nat(0))))),
          fn("inStock", { items: ITEMS }, ITEMS, ret(inStock)),
          fn("skus", { items: ITEMS }, listOf(STRING), ret(mapped(v("items"), "i", ITEM, STRING, field(v("i"), "sku")))),
          fn("size", { items: ITEMS }, NAT, ret(count(v("items"), ITEM))),
        );
        expect(module).toContain([
          "# anyOut, whether some i passes its test.",
          "def anyOut.some_i(items: List<&2, T.Item>, unit: Unit) -> Bool:",
          "  match items:",
          "    case Nil{}: False{}",
          "    case Con{i, rest}:",
          "      match i:",
          "        case T.Item{i_sku, i_qty, i_priceCents}: List.any.if(anyOut.some_i(rest), Nat.is_eq(i_qty, 0n))",
          "",
          "def anyOut(items: List<&2, T.Item>) -> Bool:",
          "  anyOut.some_i(items, Unit{})",
        ].join("\n"));
        // What the rest of the list gives is built on in place, with no parameter for the items so far.
        expect(module).toContain([
          "def inStock.filter_i(items: List<&2, T.Item>) -> List<&2, T.Item>:",
          "  match items:",
          "    case Nil{}: Nil{}",
          "    case Con{i, rest}:",
          "      match i:",
          "        case T.Item{i_sku, +i_qty, i_priceCents}: List.filter.put(T.Item, T.Item{i_sku, i_qty, i_priceCents}, inStock.filter_i(rest), Nat.is_gt(i_qty, 0n))",
        ].join("\n"));
        expect(module).toContain("        case T.Item{i_sku, i_qty, i_priceCents}: Con{i_sku, skus.map_i(rest)}");
        expect(module).toContain("def size(items: List<&2, T.Item>) -> Nat:\n  List.length(&2, T.Item, items)");
        expect(defsOf(module).filter((name) => name!.includes("."))).toEqual(["anyOut.some_i", "allPriced.every_i", "inStock.filter_i", "skus.map_i"]);
        const all = (items: unknown) => ["anyOut", "allPriced", "inStock", "skus", "size"].map((name) => run(name, items));
        expect(all([])).toEqual([false, true, [], [], 0]);
        expect(all(cart)).toEqual([true, false, [cart[0], cart[2]], ["a", "b", "c"], 3]);
        expect(all(long)).toEqual([false, true, long, long.map((i) => i.sku), LONG]);
        // The rest of the list is never read once an item has settled the answer.
        const settled = { $: "Con", head: toBend(ITEM, item("b", 0, 0)), tail: { get $(): unknown { throw new Error("the rest of the list was read"); } } };
        expect([call("anyOut", settled), call("allPriced", settled)]).toEqual([true, false]);
      }, T);

      test("a body that reads other parameters: an `includes`, a field of a record, and one of a known case", async () => {
        const { module, run, call } = await agreed(
          fn("includes", { names: listOf(STRING), name: STRING }, BOOL, ret(over("some", v("names"), "n", STRING, op("string.eq", v("n"), v("name"))))),
          fn("above", { order: ORDER, items: ITEMS }, BOOL, ret(over("some", v("items"), "i", ITEM, op("nat.gt", qty, field(v("order"), "total"))))),
          fn("paidOne", { state: STATE, xs: NATS }, BOOL, when("state", "paid", ret(over("some", v("xs"), "x", NAT, op("nat.eq", v("x"), field(v("state"), "amountCents"))))), ret(bool(false))),
        );
        expect(module).toContain("def includes.some_n(names: List<&2, String>, +name: String, unit: Unit) -> Bool:");
        expect([run("includes", [], "b"), run("includes", ["a", "b"], "b"), run("includes", ["a", "b"], "c"), run("includes", Array.from({ length: LONG }, () => "a"), "b")]).toEqual([false, true, false, false]);
        const order = (total: number) => ({ customer: { points: 1 }, total });
        expect([run("above", order(4), cart), run("above", order(5), cart), run("above", order(0), [])]).toEqual([true, false, false]);
        const nats = (...xs: number[]) => toBend(NATS, xs);
        expect([call("paidOne", { $: "Paid", amountCents: 7 }, nats(1, 7)), call("paidOne", { $: "Paid", amountCents: 7 }, nats(1)), call("paidOne", { $: "Pending" }, nats(7))]).toEqual([true, false, false]);
      }, T);

      test("a `for...of` over a filtered list, and one form over another's result", async () => {
        const set = (name: string, value: Value): Stmt => ({ s: "set", name, value, at });
        const { run } = await agreed(
          fn("units", { items: ITEMS }, NAT, local("total", NAT, nat(0)), { s: "each", item: "x", k: ITEM, list: inStock, body: [set("total", op("nat.add", v("total"), field(v("x"), "qty")))], at }, ret(v("total"))),
          fn("stocked", { items: ITEMS }, listOf(STRING), ret(mapped(inStock, "i", ITEM, STRING, field(v("i"), "sku")))),
          fn("kinds", { items: ITEMS }, NAT, ret(op("nat.add", count(inStock, ITEM), nat(1)))),
        );
        expect(["units", "stocked", "kinds"].map((name) => run(name, []))).toEqual([0, [], 1]);
        expect(["units", "stocked", "kinds"].map((name) => run(name, cart))).toEqual([7, ["a", "c"], 3]);
        expect([run("units", long), run("kinds", long)]).toEqual([LONG * 1.5, LONG + 1]);
      }, T);

      test("a body that needs a helper of its own: a `pick`, a tag test, a field of a field, and another list", async () => {
        const isPay: Value = { v: "is", of: v("e"), type: EVENT, tags: ["pay"], at };
        const { module, run, call } = await agreed(
          fn("capped", { items: ITEMS, limit: NAT }, NATS, ret(mapped(v("items"), "i", ITEM, NAT, pick(op("nat.gt", qty, v("limit")), v("limit"), qty)))),
          fn("anyPay", { events: listOf(EVENT) }, BOOL, ret(over("some", v("events"), "e", EVENT, isPay))),
          fn("points", { orders: listOf(ORDER) }, NATS, ret(mapped(v("orders"), "o", ORDER, NAT, field(field(v("o"), "customer"), "points")))),
          fn("covers", { xs: NATS, ys: NATS }, BOOL, ret(over("every", v("xs"), "x", NAT, over("some", v("ys"), "y", NAT, op("nat.eq", v("x"), v("y")))))),
        );
        expect(module).toContain("def points.each_o(o: T.Order) -> Nat:");
        expect([run("capped", [], 3), run("capped", cart, 3)]).toEqual([[], [2, 0, 3]]);
        const events = (...of: unknown[]) => of.reduceRight((tail, head) => ({ $: "Con", head, tail }), { $: "Nil" });
        expect([call("anyPay", events()), call("anyPay", events({ $: "Refund" })), call("anyPay", events({ $: "Refund" }, { $: "Pay", amountCents: 1 }))]).toEqual([false, false, true]);
        expect([run("points", []), run("points", [{ customer: { points: 4 }, total: 9 }, { customer: { points: 2 }, total: 1 }])]).toEqual([[], [4, 2]]);
        expect([run("covers", [], []), run("covers", [1, 2], [2, 1]), run("covers", [1, 3], [2, 1])]).toEqual([true, true, false]);
      }, T);

      test("two of one form on the same item name take helpers of their own", async () => {
        const has = (n: number) => over("some", v("xs"), "x", NAT, op("nat.eq", v("x"), nat(n)));
        const { module, run } = await agreed(fn("both", { xs: NATS }, BOOL, ret(op("bool.and", has(1), has(2)))));
        expect(defsOf(module)).toEqual(["both.some_x", "both.some_x2", "both"]);
        expect([run("both", [2, 1]), run("both", [1]), run("both", [])]).toEqual([true, false, false]);
      }, T);

      test("find is the first item its body holds for, and absent when there is none", async () => {
        const maybe = (inner: K): K => ({ k: "maybe", inner, style: "undefined" });
        const { module, call, run } = await agreed(
          fn("firstOver", { items: ITEMS, limit: NAT }, maybe(ITEM), ret(over("find", v("items"), "i", ITEM, op("nat.gt", qty, v("limit"))))),
          fn("firstBig", { xs: NATS }, NAT, ret({ v: "when", of: over("find", v("xs"), "x", NAT, op("nat.gt", v("x"), nat(4))), name: "big", some: v("big"), none: nat(0), at })),
        );
        expect(module).toContain([
          "# firstOver, the first i that passes its test.",
          "def firstOver.find_i(items: List<&2, T.Item>, +limit: Nat, unit: Unit) -> Maybe<&2, T.Item>:",
          "  match items:",
          "    case Nil{}: None{}",
          "    case Con{i, rest}:",
          "      match i:",
          "        case T.Item{i_sku, +i_qty, i_priceCents}: List.find.if(T.Item, T.Item{i_sku, i_qty, i_priceCents}, firstOver.find_i(rest, limit), Nat.is_gt(i_qty, limit))",
        ].join("\n"));
        expect([[], [cart[0]], cart].map((items) => run("firstOver", items, 1))).toEqual([undefined, cart[0], cart[0]]);
        expect([run("firstOver", [cart[1]], 1), run("firstOver", cart, 2), run("firstOver", cart, 5)]).toEqual([undefined, cart[2], undefined]);
        expect([[], [7], [1, 6, 9]].map((xs) => run("firstBig", xs))).toEqual([0, 7, 6]);
        // The rest of the list is never read once an item is found.
        const found = { $: "Con", head: 7, tail: { get $(): unknown { throw new Error("the rest of the list was read"); } } };
        expect(call("firstBig", found)).toBe(7);
      }, T);

      test("findIndex is the position of the first item its body holds for, and -1 when there is none", async () => {
        const position = (list: Value, item: string, k: K, body: Value): Value => ({ v: "over", how: "findIndex", list, item, k, body, at });
        const { module, call, run } = await agreed(
          fn("whereOver", { items: ITEMS, limit: NAT }, INT, ret(position(v("items"), "i", ITEM, op("nat.gt", qty, v("limit"))))),
          fn("hasBig", { xs: NATS }, BOOL, ret(op("int.ge", position(v("xs"), "x", NAT, op("nat.gt", v("x"), nat(4))), { v: "lit", k: INT, value: 0, at }))),
        );
        expect(module).toContain([
          "# whereOver, the position of the first i that passes its test.",
          "def whereOver.findIndex_i(items: List<&2, T.Item>, +limit: Nat, unit: Unit) -> BendBridgeInt.Int:",
          "  match items:",
          "    case Nil{}: BendBridgeInt.IntNeg{0n}",
          "    case Con{i, rest}:",
          "      match i:",
          "        case T.Item{i_sku, i_qty, i_priceCents}: BendBridgeInt.Int.position.if(whereOver.findIndex_i(rest, limit), Nat.is_gt(i_qty, limit))",
        ].join("\n"));
        // First, last, absent, and in a list with no items.
        expect([1, 2, 5].map((limit) => run("whereOver", cart, limit))).toEqual([0, 2, -1]);
        expect(run("whereOver", [], 0)).toBe(-1);
        expect([run("whereOver", long, 1), run("whereOver", long, 2)]).toEqual([1, -1]);
        expect([[], [7], [1, 6], [1, 2]].map((xs) => run("hasBig", xs))).toEqual([false, true, true, false]);
        // The rest of the list is never read once an item is found.
        const found = { $: "Con", head: 7, tail: { get $(): unknown { throw new Error("the rest of the list was read"); } } };
        expect(call("hasBig", found)).toBe(true);
      }, T);

      test("a body that reads the item's position takes it after the list, from 0", async () => {
        const RANKED: K = { k: "ref", name: "Ranked" };
        const { module, run } = await agreed(
          fn("ranked", { items: ITEMS }, listOf(RANKED), ret({ v: "over", how: "map", list: v("items"), item: "x", index: "i", k: ITEM, to: RANKED, body: { v: "tuple", items: [v("i"), v("x")], k: RANKED, at }, at })),
          fn("fixed", { xs: NATS, by: NAT }, INT, ret({ v: "over", how: "findIndex", list: v("xs"), item: "x", index: "i", k: NAT, body: op("nat.eq", v("x"), op("nat.add", v("i"), v("by"))), at })),
          fn("evens", { xs: NATS }, NATS, ret({ v: "over", how: "filter", list: v("xs"), item: "x", index: "i", k: NAT, body: pick(op("nat.eq", op("nat.mod", v("i"), nat(2)), nat(0)), op("nat.gt", v("x"), nat(0)), bool(false)), at })),
          fn("weighed", { xs: NATS }, NAT, ret({ v: "over", how: "fold", list: v("xs"), item: "x", index: "i", k: NAT, acc: "acc", init: nat(0), to: NAT, body: op("nat.add", v("acc"), op("nat.mul", v("x"), v("i"))), at })),
        );
        expect(module).toContain([
          "# ranked, the list it makes from each x.",
          "def ranked.map_x(items: List<&2, T.Item>, +i: Nat) -> List<&2, T.Ranked>:",
          "  match items:",
          "    case Nil{}: Nil{}",
          "    case Con{x, rest}: Con{T.Ranked{i, x}, ranked.map_x(rest, Succ{i})}",
          "",
          "def ranked(items: List<&2, T.Item>) -> List<&2, T.Ranked>:",
          "  ranked.map_x(items, 0n)",
        ].join("\n"));
        expect(module).toContain("def fixed.findIndex_x(xs: List<&2, Nat>, +i: Nat, +by: Nat, unit: Unit) -> BendBridgeInt.Int:");
        expect(module).toContain("  fixed.findIndex_x(xs, 0n, by, Unit{})");
        expect([[], [cart[0]], cart].map((items) => run("ranked", items))).toEqual([[], [[0, cart[0]]], cart.map((x, i) => [i, x])]);
        expect([run("fixed", [], 1), run("fixed", [1], 1), run("fixed", [5, 5, 3], 1), run("fixed", [5, 5, 5], 1)]).toEqual([-1, 0, 2, -1]);
        expect([[], [4], [4, 5, 6], [4, 5, 0]].map((xs) => run("evens", xs))).toEqual([[], [4], [4, 6], [4]]);
        expect([[], [4], [4, 5, 6]].map((xs) => run("weighed", xs))).toEqual([0, 0, 17]);
      }, T);

      test("a list reversed is Base's `List.reverse`, of any list and with no helper def", async () => {
        const reversed = (list: Value): Value => ({ v: "reverse", list, at });
        const { module, run } = await agreed(
          fn("back", { xs: NATS }, NATS, ret(reversed(v("xs")))),
          fn("lastStocked", { items: ITEMS }, listOf(STRING), ret(mapped(reversed(inStock), "i", ITEM, STRING, field(v("i"), "sku")))),
        );
        expect(module).toContain("def back(xs: List<&2, Nat>) -> List<&2, Nat>:\n  List.reverse(&2, Nat, xs)");
        expect(module).toContain("List.reverse(&2, T.Item, lastStocked.filter_i(items))");
        expect([[], [7], [4, 5, 6]].map((xs) => run("back", xs))).toEqual([[], [7], [6, 5, 4]]);
        expect([[], cart].map((items) => run("lastStocked", items))).toEqual([[], ["c", "a"]]);
        const problems = (list: Value) => lower(fn("f", { n: NAT }, NATS, ret(reversed(list)))).problems.map((p) => p.problem);
        expect([problems(v("n")), problems(v("ys"))]).toEqual([["the value reversed here isn't a list"], ["`ys` isn't a parameter or local of this function"]]);
      }, T);

      describe("sorted by a rule", () => {
        const sorted = (list: Value, k: K, body: Value): Value => ({ v: "sort", list, first: "a", second: "b", k, body, at });
        const by = (name: string, test: OpName): Value => op(test, field(v("a"), name), field(v("b"), name));

        test("records by a field, up and down: items the rule doesn't tell apart keep their order", async () => {
          const { module, run } = await agreed(
            fn("rising", { items: ITEMS }, ITEMS, ret(sorted(v("items"), ITEM, by("qty", "nat.le")))),
            fn("falling", { items: ITEMS }, ITEMS, ret(sorted(v("items"), ITEM, by("qty", "nat.ge")))),
          );
          expect(module).toContain([
            "# rising, one a put in its place in a sorted list.",
            "def rising.insert_a(a: T.Item, sorted: List<&2, T.Item>) -> List<&2, T.Item>:",
            "  match a:",
            "    case T.Item{+a_sku, +a_qty, +a_priceCents}:",
            "      match sorted:",
            "        case Nil{}: Con{T.Item{a_sku, a_qty, a_priceCents}, Nil{}}",
            "        case Con{b, +rest}:",
            "          match b:",
            "            case T.Item{+b_sku, +b_qty, +b_priceCents}: Bool.pick(List<&2, T.Item>, Nat.is_le(a_qty, b_qty), Con{T.Item{a_sku, a_qty, a_priceCents}, Con{T.Item{b_sku, b_qty, b_priceCents}, rest}}, Con{T.Item{b_sku, b_qty, b_priceCents}, rising.insert_a(T.Item{a_sku, a_qty, a_priceCents}, rest)})",
            "",
            "# rising, its list with each a in order.",
            "def rising.sort_a(items: List<&2, T.Item>) -> List<&2, T.Item>:",
            "  match items:",
            "    case Nil{}: Nil{}",
            "    case Con{a, rest}: rising.insert_a(a, rising.sort_a(rest))",
            "",
            "def rising(items: List<&2, T.Item>) -> List<&2, T.Item>:",
            "  rising.sort_a(items)",
          ].join("\n"));
          // Two ties: b and d, and a and e.
          const [a, b, c, d, e] = [item("a", 5), item("b", 2), item("c", 9), item("d", 2), item("e", 5)];
          expect([run("rising", []), run("falling", [])]).toEqual([[], []]);
          expect([run("rising", [a]), run("falling", [a])]).toEqual([[a], [a]]);
          expect(run("rising", [a, b, c, d, e])).toEqual([b, d, a, e, c]);
          expect(run("falling", [a, b, c, d, e])).toEqual([c, a, e, b, d]);
        }, T);

        test("plain items, a rule that reads parameters, one that reads the second item first, and ones that need defs of their own", async () => {
          const total = field(field(v("o"), "customer"), "points");
          const points = (name: string): Value => field(field(v(name), "customer"), "points");
          const near = (name: string): Value => pick(op("nat.ge", v(name), v("to")), op("nat.sub", v(name), v("to")), op("nat.sub", v("to"), v(name)));
          const twoKeys = op("bool.or", by("qty", "nat.lt"), op("bool.and", by("qty", "nat.eq"), by("priceCents", "nat.ge")));
          const { module, run } = await agreed(
            fn("plain", { xs: NATS }, NATS, ret(sorted(v("xs"), NAT, op("nat.le", v("a"), v("b"))))),
            fn("nearest", { xs: NATS, to: NAT }, NATS, ret(sorted(v("xs"), NAT, op("nat.le", near("a"), near("b"))))),
            fn("late", { items: ITEMS, o: ORDER }, ITEMS, ret(sorted(v("items"), ITEM, op("nat.ge", op("nat.add", field(v("b"), "qty"), field(v("o"), "total")), op("nat.add", field(v("a"), "qty"), field(v("o"), "total")))))),
            fn("deep", { orders: listOf(ORDER), o: ORDER }, listOf(ORDER), ret(sorted(v("orders"), ORDER, op("nat.le", op("nat.mul", points("a"), total), op("nat.mul", points("b"), total))))),
            fn("two", { items: ITEMS }, listOf(STRING), ret(mapped(sorted(inStock, ITEM, twoKeys), "i", ITEM, STRING, field(v("i"), "sku")))),
          );
          expect(module).toContain("    case Con{+b, +rest}: Bool.pick(List<&2, Nat>, Nat.is_le(a, b), Con{a, Con{b, rest}}, Con{b, plain.insert_a(a, rest)})");
          expect(module).toContain("def deep.each_a(");
          expect([[], [7], [3, 1, 2, 1]].map((xs) => run("plain", xs))).toEqual([[], [7], [1, 1, 2, 3]]);
          expect([[], [7], [9, 1, 6, 4, 5]].map((xs) => run("nearest", xs, 5))).toEqual([[], [7], [5, 6, 4, 9, 1]]);
          const order = (count: number, sum: number) => ({ customer: { points: count }, total: sum });
          expect(run("late", cart, order(1, 1))).toEqual([cart[1], cart[0], cart[2]]);
          expect(run("deep", [order(3, 1), order(1, 2), order(3, 3), order(2, 4)], order(2, 0))).toEqual([order(1, 2), order(2, 4), order(3, 1), order(3, 3)]);
          expect(run("two", [item("a", 2, 1), item("b", 0), item("c", 1), item("d", 2, 8)])).toEqual(["c", "d", "a"]);
        }, T);

        test("a value that isn't a list, a name already there, and a rule that calls the function itself on an item are refused", () => {
          const PART: K = { k: "ref", name: "Part" };
          const problems = (f: HostFn) => lower(f).problems.map((p) => p.problem);
          expect(problems(fn("f", { xs: NATS, a: NAT }, NATS, ret(sorted(v("xs"), NAT, op("nat.le", v("a"), v("b"))))))).toEqual(["`a` is bound again where it already has a value"]);
          expect(problems(fn("f", { a1: NAT }, NATS, ret(sorted(v("xs"), NAT, op("nat.le", v("a"), v("b"))))))).toEqual(["`xs` isn't a parameter or local of this function"]);
          const own = (name: string): Value => ({ v: "call", fn: "f", args: [v(name)], at });
          expect(problems(fn("f", { part: PART }, NAT, ret(count(sorted(field(v("part"), "needs"), PART, op("nat.le", own("a"), own("b"))), PART))))).toEqual(["f calls itself to compare the items of a list it sorts, and Bend needs those answers before it sorts"]);
        });
      });

      test("an absolute value is int.bend's", async () => {
        const { module, run } = await agreed(
          fn("size", { a: INT }, INT, ret(op("int.abs", v("a")))),
          fn("apart", { a: INT, b: INT }, INT, ret(op("int.abs", op("int.sub", v("a"), v("b"))))),
        );
        expect(module).toContain("  BendBridgeInt.Int.abs(a)");
        expect([-7, -1, 0, 7].map((a) => run("size", a))).toEqual([7, 1, 0, 7]);
        expect([[2, 5], [5, 2], [-3, -3], [-3, 4]].map(([a, b]) => run("apart", a, b))).toEqual([3, 3, 0, 7]);
      }, T);

      test("a list of lists flattened is Base's `List.concat`, of any lists and with no helper def", async () => {
        const flat = (list: Value): Value => ({ v: "flat", list, at });
        const { module, run } = await agreed(
          fn("flattened", { xss: listOf(NATS) }, NATS, ret(flat(v("xss")))),
          fn("once", { groups: listOf(listOf(ITEMS)) }, listOf(ITEMS), ret(flat(v("groups")))),
        );
        expect(module).toContain("def flattened(xss: List<&2, List<&2, Nat>>) -> List<&2, Nat>:\n  List.concat(&2, Nat, xss)");
        expect(module).toContain("  List.concat(&2, List<&2, T.Item>, groups)");
        expect(module.match(/^def /gm)).toHaveLength(2);
        expect([[], [[], []], [[1, 2], [3, 4]]].map((xss) => run("flattened", xss))).toEqual([[], [], [1, 2, 3, 4]]);
        expect(run("once", [[cart, []], [cart]])).toEqual([cart, [], cart]);
        const problems = (list: Value) => lower(fn("f", { xs: NATS }, NATS, ret(flat(list)))).problems.map((p) => p.problem);
        expect([problems(v("xs")), problems(v("ys"))]).toEqual([["the value flattened here isn't a list of lists"], ["`ys` isn't a parameter or local of this function"]]);
      }, T);

      test("a number as text is Base's `show`, or int.bend's for an Int", async () => {
        const { module, run } = await agreed(
          fn("nat", { n: NAT }, STRING, ret(op("nat.show", v("n")))),
          fn("u32", { n: { k: "num", bend: "U32" } }, STRING, ret(op("u32.show", v("n")))),
          fn("int", { n: INT }, STRING, ret(op("int.show", v("n")))),
        );
        for (const shown of ["  Nat.show(n)", "  U32.show(n)", "  BendBridgeInt.Int.show(n)"]) expect(module).toContain(shown);
        expect([0, 10, 2 ** 48 - 1].map((n) => run("nat", n))).toEqual(["0", "10", "281474976710655"]);
        expect([0, 10, 2 ** 32 - 1].map((n) => run("u32", n))).toEqual(["0", "10", "4294967295"]);
        expect([0, 10, -1, -(2 ** 48 - 1)].map((n) => run("int", n))).toEqual(["0", "10", "-1", "-281474976710655"]);
      }, T);

      test("a fold is the def of the loop that sets one local", async () => {
        const step = op("nat.add", v("acc"), qty);
        const loop: Stmt = { s: "each", item: "i", k: ITEM, list: v("items"), body: [{ s: "set", name: "acc", value: step, at }], at };
        const { module, run } = await agreed(
          fn("units", { items: ITEMS, start: NAT }, NAT, ret(folded(v("items"), "i", ITEM, NAT, v("start"), step))),
          fn("looped", { items: ITEMS, start: NAT }, NAT, local("acc", NAT, v("start")), loop, ret(v("acc"))),
        );
        const defOf = (name: string) => module.split("\n\n").find((d) => d.includes(`def ${name}.for_i(`))?.replaceAll(name, "f");
        expect(defOf("units")).toContain("def f.for_i(items: List<&2, T.Item>, acc: Nat) -> Nat:");
        expect(defOf("units")).toBe(defOf("looped"));
        expect(module).toContain("def units(items: List<&2, T.Item>, start: Nat) -> Nat:\n  units.for_i(items, start)");
        expect([[], [cart[0]], cart, long].map((items) => run("units", items, 3))).toEqual([3, 5, 10, 3 + LONG * 1.5]);
      }, T);

      test("a fold inside other values: picks in its start and body, another list in its body, and a start of another type", async () => {
        const has = op("bool.or", v("acc"), op("nat.eq", v("x"), v("n")));
        const higher = pick(op("nat.gt", v("x"), v("acc")), v("x"), v("acc"));
        const { run } = await agreed(
          fn("highest", { xs: NATS, n: NAT }, NAT, ret(op("nat.add", folded(v("xs"), "x", NAT, NAT, pick(op("nat.gt", v("n"), nat(5)), nat(5), v("n")), higher), nat(1)))),
          fn("has", { xs: NATS, n: NAT }, BOOL, ret(folded(v("xs"), "x", NAT, BOOL, bool(false), has))),
          fn("shared", { xs: NATS, ys: NATS }, NAT, ret(folded(v("xs"), "x", NAT, NAT, nat(0), op("nat.add", v("acc"), count(over("filter", v("ys"), "y", NAT, op("nat.eq", v("x"), v("y"))), NAT))))),
          fn("reversed", { xs: NATS }, NATS, ret(folded(v("xs"), "x", NAT, NATS, { v: "list", k: NAT, items: [], at }, { v: "join", k: NAT, parts: [{ v: "list", k: NAT, items: [v("x")], at }, v("acc")], at }))),
          fn("inEach", { orders: listOf(ORDER), xs: NATS }, NATS, ret(mapped(v("orders"), "o", ORDER, NAT, folded(v("xs"), "x", NAT, NAT, field(v("o"), "total"), op("nat.add", v("acc"), v("x")))))),
          fn("sums", { xs: NATS }, NAT, local("total", NAT, nat(0)), { s: "each", item: "y", k: NAT, list: v("xs"), body: [{ s: "set", name: "total", value: op("nat.add", v("total"), folded(v("xs"), "x", NAT, NAT, v("y"), op("nat.add", v("acc"), v("x")))), at }], at }, ret(v("total"))),
        );
        const lists = [[], [7], [2, 9, 4]];
        expect(lists.map((xs) => run("highest", xs, 8))).toEqual([6, 8, 10]);
        expect(lists.map((xs) => run("has", xs, 4))).toEqual([false, false, true]);
        expect(lists.map((xs) => run("shared", xs, [9, 7, 9]))).toEqual([0, 1, 2]);
        expect(lists.map((xs) => run("reversed", xs))).toEqual([[], [7], [4, 9, 2]]);
        const orders = [{ customer: { points: 1 }, total: 1 }, { customer: { points: 1 }, total: 3 }];
        expect(lists.map((xs) => run("inEach", orders, xs))).toEqual([[1, 3], [8, 10], [16, 18]]);
        expect(lists.map((xs) => run("sums", xs))).toEqual([0, 14, 60]);
      }, T);

      test("a find over items that may be absent is refused, and so is a fold whose names clash or whose body calls the function", () => {
        const problems = (ret_: K, value: Value) => lower(fn("f", { xs: NATS, ms: listOf({ k: "maybe", inner: NAT, style: "undefined" }), acc: NAT }, ret_, ret(value))).problems.map((p) => p.problem);
        const inner: K = { k: "maybe", inner: NAT, style: "undefined" };
        expect(problems(inner, over("find", v("ms"), "m", inner, bool(true)))).toEqual(["an item that may be absent is looked for, so finding an absent item and finding none look the same"]);
        expect(problems(NAT, folded(v("xs"), "x", NAT, NAT, nat(0), v("x")))).toEqual(["`acc` is bound again where it already has a value"]);
        const own = (item: string, acc: string, body: Value): Value => ({ v: "over", how: "fold", list: v("xs"), item, k: NAT, acc, init: nat(0), to: NAT, body, at });
        expect(problems(NAT, own("n", "n", v("n")))).toEqual(["`n` is bound again where it already has a value"]);
        expect(problems(NAT, own("x", "sum", { v: "call", fn: "f", args: [v("xs"), v("ms"), v("sum")], at }))).toEqual(["f calls itself on a value that isn't a part of the one it was given, so Bend can't see that it ends"]);
      });

      test("an item named as a variable already there, and a call to itself in a body, are refused", () => {
        const problems = (value: Value) => lower(fn("f", { xs: NATS, x: NAT }, BOOL, ret(value))).problems.map((p) => p.problem);
        expect(problems(over("some", v("xs"), "x", NAT, op("nat.eq", v("x"), nat(1))))).toEqual(["`x` is bound again where it already has a value"]);
        expect(problems(over("some", v("xs"), "y", NAT, { v: "call", fn: "f", args: [v("xs"), v("y")], at }))).toEqual(["f calls itself on a value that isn't a part of the one it was given, so Bend can't see that it ends"]);
      });

      test("in a law, the length of a list is written in the law itself", () => {
        const { laws, defs, problems } = lowerLaws([{ name: "sized", doc: [], at, k: NAT, params: [{ name: "xs", k: NATS }], given: [], lhs: count(v("xs"), NAT), rhs: count(v("xs"), NAT) }], new Map(), hostDecls, () => undefined);
        expect([problems, defs]).toEqual([[], []]);
        expect(printLaw(laws[0]!).at(-1)).toBe("  {List.length(&2, Nat, xs) == List.length(&2, Nat, xs) : Nat}");
      });

      test("in a law, it is computed in the side's def, and induction on the list proves it", async () => {
        const never: HostLaw = { name: "never", doc: [], at, k: BOOL, params: [{ name: "xs", k: NATS }], given: [], lhs: over("some", v("xs"), "x", NAT, bool(false)), rhs: bool(false) };
        const { laws, defs, problems } = lowerLaws([never], new Map(), hostDecls, () => undefined);
        expect(problems).toEqual([]);
        expect(defs.map((d) => d.name)).toEqual(["law.never.left.some_x", "law.never.left"]);
        const lawDir = mkdtempSync(join(tmpdir(), "bend-bridge-over-"));
        const o = { types: "./types.bend", int: undefined, lemmas: undefined };
        writeFileSync(join(lawDir, "types.bend"), emitBend(ways, "types.ts"));
        writeFileSync(join(lawDir, "m.bend"), emitTranslatedModule(defs, "x.ts", o));
        writeFileSync(join(lawDir, "laws.bend"), emitLawStatements(laws, "x.laws.ts", "./m.bend", o));
        writeFileSync(join(lawDir, "proofs.bend"), ["import Base", "import ./laws.bend as L", "", proofStub(laws[0]!, TRANSLATION_ALIASES.laws)[0]!, "  match xs:", "    case Nil{}: {==}", "    case Con{x, rest}: L.never(rest)", ""].join("\n"));
        const r = await proveLaws(files, bend.run, join(lawDir, "proofs.bend"), { verdict: true });
        expect(r.ok ? r.status : r.output).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");
      }, T);
    });

    describe("a list read by position", () => {
      const ITEM: K = { k: "ref", name: "Item" };
      const ITEMS: K = { k: "array", item: ITEM };
      const NATS: K = { k: "array", item: NAT };
      const orUndefined = (inner: K): K => ({ k: "maybe", inner, style: "undefined" });
      const itemAt = (list: Value, index: Value): Value => ({ v: "at", list, index, at });
      const part = (list: Value, from: Value, to?: Value): Value => ({ v: "slice", list, from, ...(to && { to }), at });
      const three = [4, 5, 6];

      test("the item at a position, absent past the end", async () => {
        const { module, run } = await agreed(
          fn("get", { xs: NATS, i: NAT }, orUndefined(NAT), ret(itemAt(v("xs"), v("i")))),
          fn("getItem", { items: ITEMS, i: NAT }, orUndefined(ITEM), ret(itemAt(v("items"), v("i")))),
          fn("orZero", { xs: NATS, i: NAT }, NAT, ret({ v: "when", of: itemAt(v("xs"), v("i")), name: "there", some: v("there"), none: nat(0), at })),
          fn("next", { xs: NATS, i: NAT }, NAT, ret({ v: "when", of: itemAt(v("xs"), v("i")), name: "there", some: op("nat.add", v("there"), nat(1)), none: nat(0), at })),
        );
        expect(module).toContain("def get(xs: List<&2, Nat>, i: Nat) -> Maybe<&2, Nat>:\n  List.get(&2, Nat, xs, i)");
        expect(module).toContain("  List.get(&2, T.Item, items, i)");
        expect(module).toContain("  Maybe.default(&2, Nat, List.get(&2, Nat, xs, i), 0n)");
        expect([0, 2, 3].map((i) => run("get", three, i))).toEqual([4, 6, undefined]);
        expect([0, 2, 3].map((i) => run("orZero", three, i))).toEqual([4, 6, 0]);
        expect([0, 2, 3].map((i) => run("next", three, i))).toEqual([5, 7, 0]);
        expect(run("get", [], 0)).toBeUndefined();
        const item = { sku: "a", qty: 1, priceCents: 2 };
        expect([run("getItem", [item], 0), run("getItem", [item], 1)]).toEqual([item, undefined]);
      }, T);

      test("part of a list, up to the end or to a position", async () => {
        const { module, run } = await agreed(
          fn("from", { xs: NATS, a: NAT }, NATS, ret(part(v("xs"), v("a")))),
          fn("between", { xs: NATS, a: NAT, b: NAT }, NATS, ret(part(v("xs"), v("a"), v("b")))),
          fn("first", { xs: NATS, b: NAT }, NATS, ret(part(v("xs"), nat(0), v("b")))),
          fn("nested", { xs: NATS, a: NAT }, orUndefined(NAT), ret(itemAt(part(v("xs"), v("a")), nat(0)))),
        );
        expect(module).toContain("  List.drop(&2, Nat, xs, a)");
        expect(module).toContain("  List.take(&2, Nat, List.drop(&2, Nat, xs, a), Nat.sub(b, a))");
        expect(module).toContain("  List.take(&2, Nat, List.drop(&2, Nat, xs, 0n), b)");
        expect([0, 2, 3, 4].map((a) => run("from", three, a))).toEqual([[4, 5, 6], [6], [], []]);
        expect([[0, 0], [0, 2], [1, 2], [2, 3], [3, 3], [1, 9]].map(([a, b]) => run("between", three, a, b))).toEqual([[], [4, 5], [5], [6], [], [5, 6]]);
        expect([[3, 1], [1, 0], [9, 2]].flatMap(([a, b]) => [[], three].map((xs) => run("between", xs, a, b)))).toEqual([[], [], [], [], [], []]);
        expect([0, 2, 3].map((b) => run("first", three, b))).toEqual([[], [4, 5], [4, 5, 6]]);
        expect([0, 2, 3].map((a) => run("nested", three, a))).toEqual([4, 6, undefined]);
      }, T);

      test("a position that needs a def of its own is computed once", () => {
        const start: Value = { v: "pick", cond: op("nat.gt", v("a"), nat(1)), yes: nat(1), no: v("a"), at };
        const { defs, problems } = lower(fn("f", { xs: NATS, a: NAT, b: NAT }, NATS, ret(part(v("xs"), start, v("b")))));
        expect(problems).toEqual([]);
        expect(defs.map((d) => d.name)).toEqual(["f.pick_a", "f"]);
      });

      test("in a law, both are written in the law itself", () => {
        const law: HostLaw = { name: "first", doc: [], at, k: orUndefined(NAT), params: [{ name: "xs", k: NATS }, { name: "n", k: NAT }], given: [], lhs: itemAt(part(v("xs"), v("n")), nat(0)), rhs: itemAt(v("xs"), v("n")) };
        const { laws, defs, problems } = lowerLaws([law], new Map(), hostDecls, () => undefined);
        expect([problems, defs]).toEqual([[], []]);
        expect(printLaw(laws[0]!).at(-1)).toBe("  {List.get(&2, Nat, List.drop(&2, Nat, xs, n), 0n) == List.get(&2, Nat, xs, n) : Maybe<&2, Nat>}");
      });

      test("a value that isn't a list, an unknown one, and a list whose items may be absent are refused", () => {
        const problems = (k: K, list = v("xs")) => lower(fn("f", { xs: k, i: NAT }, orUndefined(NAT), ret(itemAt(list, v("i"))))).problems.map((p) => p.problem);
        expect(problems(NAT)).toEqual(["the value read by position here isn't a list"]);
        expect(problems(NATS, v("ys"))).toEqual(["`ys` isn't a parameter or local of this function"]);
        expect(problems({ k: "array", item: orUndefined(NAT) })).toEqual(["an item that may be absent is read by position, so an absent item and a position past the end look the same"]);
      });
    });

    describe("tuples, and strings joined together", () => {
      const ITEM: K = { k: "ref", name: "Item" };
      const ITEMS: K = { k: "array", item: ITEM };
      const SPLIT: K = { k: "ref", name: "Split" };
      const RANKED: K = { k: "ref", name: "Ranked" };
      const STRING: K = { k: "string" };
      const tuple = (k: K, ...items: Value[]): Value => ({ v: "tuple", items, k, at });
      const item = (of: Value, index: number): Value => ({ v: "item", of, index, at });
      const field = (of: Value, name: string): Value => ({ v: "field", of, field: name, at });
      const keep = (test: OpName): Value => ({ v: "over", how: "filter", list: v("items"), item: "x", k: ITEM, body: op(test, field(v("x"), "qty"), v("least")), at });
      const split = fn("split", { items: ITEMS, least: NAT }, SPLIT, ret(tuple(SPLIT, keep("nat.ge"), keep("nat.lt"))));
      const few = { sku: "a", qty: 1, priceCents: 2 };
      const many = { sku: "b", qty: 9, priceCents: 3 };

      test("a function returns a tuple of two lists, and others read each element of one", async () => {
        const { module, run } = await agreed(split, fn("kept", { both: SPLIT }, ITEMS, ret(item(v("both"), 0))), fn("dropped", { both: SPLIT }, ITEMS, ret(item(v("both"), 1))));
        expect(module).toContain("def split(+items: List<&2, T.Item>, +least: Nat) -> T.Split:\n  T.Split{split.filter_x(items, least), split.filter_x2(items, least)}");
        expect(module).toContain("def kept(both: T.Split) -> List<&2, T.Item>:\n  match both:\n    case T.Split{both_v0, both_v1}: both_v0");
        expect(module).toContain("def dropped(both: T.Split) -> List<&2, T.Item>:\n  match both:\n    case T.Split{both_v0, both_v1}: both_v1");
        expect([run("split", [few, many, few], 5), run("split", [], 5)]).toEqual([[[many], [few, few]], [[], []]]);
        expect([run("kept", [[many], [few]]), run("dropped", [[many], [few]])]).toEqual([[many], [few]]);
      }, T);

      test("an element is read as a record's field is: of a call's result, inside a chain, and of a variable a helper has to open", async () => {
        const { module, run } = await agreed(
          split,
          fn("keptOf", { items: ITEMS, least: NAT }, ITEMS, ret(item({ v: "call", fn: "split", args: [v("items"), v("least")], at }, 0))),
          fn("worth", { ranked: RANKED }, NAT, ret(op("nat.mul", item(v("ranked"), 0), field(item(v("ranked"), 1), "priceCents")))),
          fn("late", { ranked: RANKED, none: BOOL }, NAT, when("none", "true", ret(nat(0))), ret(item(v("ranked"), 0))),
          fn("raised", { ranked: RANKED }, RANKED, ret(tuple(RANKED, op("nat.add", item(v("ranked"), 0), nat(1)), item(v("ranked"), 1)))),
        );
        expect(module).toContain("def keptOf.let_of_0(of_0: T.Split) -> List<&2, T.Item>:");
        expect(module).toContain("def worth.let_item1(");
        expect(module).toContain("def late.on_ranked(ranked: T.Ranked) -> Nat:");
        expect(run("keptOf", [few, many], 5)).toEqual([many]);
        expect(run("worth", [4, many])).toBe(12);
        expect([run("late", [4, few], true), run("late", [4, few], false)]).toEqual([0, 4]);
        expect(run("raised", [4, few])).toEqual([5, few]);
      }, T);

      test("a law about an element is a call of its side's def, and one about a whole tuple is written in the law", () => {
        const law = (name: string, lhs: Value, k: K): HostLaw => ({ name, doc: [], at, k, params: [{ name: "n", k: NAT }, { name: "x", k: ITEM }], given: [], lhs, rhs: lhs });
        const pair = tuple(RANKED, v("n"), v("x"));
        const { laws, defs, problems } = lowerLaws([law("whole", pair, RANKED), law("first", item(pair, 0), NAT)], new Map(), hostDecls, () => undefined);
        expect(problems).toEqual([]);
        expect(printLaw(laws[0]!).at(-1)).toBe("  {T.Ranked{n, x} == T.Ranked{n, x} : T.Ranked}");
        expect(printLaw(laws[1]!).at(-1)).toBe("  {P.law.first.left(n, x) == P.law.first.right(n, x) : Nat}");
        expect(defs.map((d) => d.name)).toEqual(["law.first.left.let_of_0", "law.first.left", "law.first.right.let_of_0", "law.first.right"]);
      });

      test("a mapped list of strings is joined", async () => {
        const skus: Value = { v: "over", how: "map", list: v("items"), item: "x", k: ITEM, to: STRING, body: field(v("x"), "sku"), at };
        const { module, run } = await agreed(fn("skus", { items: ITEMS }, STRING, ret(op("string.join", skus, { v: "lit", k: STRING, value: ", ", at }))));
        expect(module).toContain('  String.join(skus.map_x(items), ", ")');
        expect([[], [few], [few, many, few]].map((items) => run("skus", items))).toEqual(["", "a", "a, b, a"]);
      }, T);

      test("a string is trimmed and split", async () => {
        const text = (value: string): Value => ({ v: "lit", k: STRING, value, at });
        const { module, run } = await agreed(
          fn("tidy", { s: STRING }, STRING, ret(op("string.trim", v("s")))),
          fn("ends", { s: STRING }, STRING, ret(op("string.concat", op("string.trim_start", v("s")), op("string.trim_end", v("s"))))),
          fn("words", { s: STRING }, { k: "array", item: STRING }, ret(op("string.split", op("string.trim", v("s")), text(", ")))));
        expect(module).toContain("\nimport ./string.bend as S\n");
        expect([" a b\u3000", "", "  "].map((s) => run("tidy", s))).toEqual(["a b", "", ""]);
        expect(run("ends", " a ")).toBe("a  a");
        expect(["a, b", "", " a, , b ", "a,b"].map((s) => run("words", s))).toEqual([["a", "b"], [""], ["a", "", "b"], ["a,b"]]);
      }, T);

      test("a type that isn't a tuple, a wrong count, an element that isn't there and a tuple built by field names are refused", () => {
        const problems = (r: K, value: Value) => lower(fn("f", { n: NAT, x: ITEM, ranked: RANKED }, r, ret(value))).problems.map((p) => p.problem);
        expect(problems(ITEM, tuple(ITEM, v("n")))).toEqual(["this value's type isn't one of your declared tuple types"]);
        expect(problems(RANKED, tuple(RANKED, v("n")))).toEqual(["Ranked has 2 element(s), given 1"]);
        expect(problems(NAT, item(v("ranked"), 2))).toEqual(["element 2 is read from a value that has none there"]);
        expect(problems(NAT, item(v("x"), 0))).toEqual(["element 0 is read from a value that has none there"]);
        expect(problems(NAT, item(tuple(RANKED, v("n"), v("x")), 2))).toEqual(["element 2 is read from a value that has none there"]);
        expect(problems(RANKED, make(RANKED, undefined, { 0: v("n"), 1: v("x") }))).toEqual(["this value's type isn't one of your declared types with named fields or tags"]);
      });
    });

    describe("a map read and built by key", () => {
      const STRING: K = { k: "string" };
      const ITEM: K = { k: "ref", name: "Item" };
      const mapOf = (value: K, style: "record" | "map" = "record"): Extract<K, { k: "map" }> => ({ k: "map", value, style, helper: "map_of" });
      const STOCK = mapOf(NAT);
      const orUndefined = (inner: K): K => ({ k: "maybe", inner, style: "undefined" });
      const text = (value: string): Value => ({ v: "lit", k: STRING, value, at });
      const read = (map: Value, key: Value): Value => ({ v: "lookup", map, key, at });
      const built = (k: K, entries: [Value, Value][], base?: Value): Value => ({ v: "entries", k, entries: entries.map(([key, value]) => ({ key, value })), ...(base && { base }), at });
      const two = built(STOCK, [[text("a"), v("n")], [text("b"), nat(2)]]);

      test("a lookup is map.bend's def, and a built map is Base's Map.set for each entry", async () => {
        const module = await proven([
          fn("get", { stock: STOCK, sku: STRING }, orUndefined(NAT), ret(read(v("stock"), v("sku")))),
          fn("item", { items: mapOf(ITEM, "map"), sku: STRING }, orUndefined(ITEM), ret(read(v("items"), v("sku")))),
          fn("two", { n: NAT }, STOCK, ret(two)),
          fn("put", { stock: STOCK, sku: STRING, n: NAT }, STOCK, ret(built(STOCK, [[v("sku"), v("n")]], v("stock")))),
        ], []);
        expect(module).toContain("\nimport ./map.bend as M\n");
        expect(module).toContain("def get(stock: Map<&2, Nat>, sku: String) -> Maybe<&2, Nat>:\n  M.Map.lookup(Nat, stock, sku)");
        expect(module).toContain("  M.Map.lookup(T.Item, items, sku)");
        expect(module).toContain('  Map.set(&2, Nat, Map.set(&2, Nat, Map.new(&2, Nat), "a", n), "b", 2n)');
        expect(module).toContain("  Map.set(&2, Nat, stock, sku, n)");
      }, T);

      test("a key that is there, one that isn't, one set twice, and the empty map", async () => {
        const { run } = await agreed(
          fn("none", { sku: STRING }, orUndefined(NAT), ret(read(built(STOCK, []), v("sku")))),
          fn("two", { sku: STRING, n: NAT }, orUndefined(NAT), ret(read(two, v("sku")))),
          fn("onto", { sku: STRING, n: NAT }, orUndefined(NAT), ret(read(built(STOCK, [[v("sku"), nat(9)]], two), text("a")))),
          fn("twice", { n: NAT }, orUndefined(NAT), ret(read(built(STOCK, [[text("a"), nat(1)], [text("a"), v("n")]]), text("a")))),
          fn("orZero", { sku: STRING, n: NAT }, NAT, ret({ v: "when", of: read(two, v("sku")), name: "there", some: v("there"), none: nat(0), at })),
          fn("empty", {}, STOCK, ret(built(STOCK, []))),
          fn("record", { sku: STRING, n: NAT }, STOCK, ret(built(STOCK, [[v("sku"), nat(9)]], two))),
          fn("map", { sku: STRING, n: NAT }, mapOf(NAT, "map"), ret(built(mapOf(NAT, "map"), [[v("sku"), v("n")], [text("b"), nat(2)]]))),
        );
        expect(["", "a", "toString"].map((sku) => run("none", sku))).toEqual([undefined, undefined, undefined]);
        expect(["a", "b", "", "ab", "toString"].map((sku) => run("two", sku, 7))).toEqual([7, 2, undefined, undefined, undefined]);
        expect(["a", "b", "ab"].map((sku) => run("onto", sku, 7))).toEqual([9, 7, 7]);
        expect(run("twice", 7)).toBe(7);
        expect([run("orZero", "b", 7), run("orZero", "c", 7)]).toEqual([2, 0]);
        expect(run("empty")).toEqual({});
        expect([run("record", "a", 7), run("record", "c", 7)]).toEqual([{ a: 9, b: 2 }, { a: 7, b: 2, c: 9 }]);
        expect([run("map", "a", 7), run("map", "b", 7)]).toEqual([new Map([["a", 7], ["b", 2]]), new Map([["b", 2]])]);
      }, T);

      const listing = (of: "keys" | "values", k: K = of === "keys" ? STRING : NAT, map = v("stock")): Value => ({ v: "listing", of, map, k, at });
      const count = (list: Value, k: K): Value => ({ v: "over", how: "count", list, k, at });

      test("a map's keys and values are Base's lists of them, and how many there are is Base's Map.size", async () => {
        const module = await proven([
          fn("keys", { stock: STOCK }, { k: "array", item: STRING }, ret(listing("keys"))),
          fn("values", { stock: mapOf(ITEM, "map") }, { k: "array", item: ITEM }, ret(listing("values", ITEM))),
          fn("size", { stock: STOCK }, NAT, ret(count(listing("keys"), STRING))),
          fn("held", { stock: STOCK }, NAT, ret(count(listing("values"), NAT))),
        ], []);
        expect(module).toContain("  Map.keys(&2, Nat, stock)");
        expect(module).toContain("  Map.values(&2, T.Item, stock)");
        expect(module.split("  Map.size(&2, Nat, stock)")).toHaveLength(3);
        expect(module).not.toContain("List.length");
        expect(lower(fn("f", { stock: NAT }, NAT, ret(count(listing("keys"), STRING)))).problems.map((p) => p.problem)).toEqual(["the value whose keys are listed here isn't a map"]);
      }, T);

      test("a question about a map's keys or values has the host's answer, on three keys and on none", async () => {
        const asks = (how: "some" | "every", of: "keys" | "values", body: Value): Value => ({ v: "over", how, list: listing(of), item: "x", k: of === "keys" ? STRING : NAT, body, at });
        // A map is built in Bend, since a host object is no Bend map.
        const three = built(STOCK, [[text("b"), nat(1)], [text("a"), v("n")], [text("10"), nat(2)]]);
        const over = (name: string, map: Value, r: K, value: Value) => fn(name, { n: NAT, sku: STRING }, r, local("stock", STOCK, map), ret(value));
        const questions = [
          ["big", BOOL, asks("some", "values", op("nat.gt", v("x"), nat(2)))],
          ["small", BOOL, asks("every", "values", op("nat.le", v("x"), nat(2)))],
          ["has", BOOL, asks("some", "keys", op("string.eq", v("x"), v("sku")))],
          ["size", NAT, count(listing("keys"), STRING)],
        ] as const;
        const { run } = await agreed(...questions.flatMap(([name, r, value]) => [over(`${name}3`, three, r, value), over(`${name}0`, built(STOCK, []), r, value)]));
        const answers = (n: number, sku: string) => questions.map(([name]) => [run(`${name}3`, n, sku), run(`${name}0`, n, sku)]);
        expect(answers(3, "a")).toEqual([[true, false], [false, true], [true, false], [3, 0]]);
        expect(answers(2, "c")).toEqual([[false, false], [true, true], [false, false], [3, 0]]);
      }, T);

      test("a key and a value read from a record's fields, and a map set in a loop", async () => {
        const field = (name: string): Value => ({ v: "field", of: v("i"), field: name, at });
        const items: K = { k: "array", item: ITEM };
        const { run } = await agreed(fn("counted", { items, sku: STRING }, orUndefined(NAT),
          local("stock", STOCK, built(STOCK, [])),
          { s: "each", item: "i", k: ITEM, list: v("items"), body: [{ s: "set", name: "stock", value: built(STOCK, [[field("sku"), field("qty")]], v("stock")), at }], at },
          ret(read(v("stock"), v("sku")))));
        const item = (sku: string, qty: number) => ({ sku, qty, priceCents: 1 });
        const cart = [item("a", 1), item("bb", 2), item("b", 3), item("a", 4)];
        expect(["a", "b", "bb", "c"].map((sku) => run("counted", cart, sku))).toEqual([4, 3, 2, undefined]);
      }, T);

      test("a law about a key just set, and one about the empty map, are proven by map.bend's lemmas", async () => {
        const law = (name: string, map: Value, rhs: Value): HostLaw => ({ name, doc: [], at, k: orUndefined(NAT), params: [{ name: "stock", k: STOCK }, { name: "sku", k: STRING }, { name: "n", k: NAT }], given: [], lhs: read(map, v("sku")), rhs });
        const { laws, defs, problems } = lowerLaws([
          law("set", built(STOCK, [[v("sku"), v("n")]], v("stock")), { v: "some", value: v("n"), k: orUndefined(NAT), at }),
          law("empty", built(STOCK, []), { v: "none", k: orUndefined(NAT), at }),
        ], new Map(), hostDecls, () => undefined);
        expect([problems, defs]).toEqual([[], []]);
        const lawDir = mkdtempSync(join(tmpdir(), "bend-bridge-map-"));
        const o = { types: "./types.bend", int: undefined, maps: "./map.bend", lemmas: undefined };
        writeFileSync(join(lawDir, "types.bend"), emitBend(ways, "types.ts"));
        copyFileSync(MAP_BEND_PATH, join(lawDir, "map.bend"));
        copyFileSync(STRING_BEND_PATH, join(lawDir, "string.bend"));
        writeFileSync(join(lawDir, "m.bend"), emitTranslatedModule([], "x.ts", o));
        const prove = async (law: (typeof laws)[number], proof: string) => {
          writeFileSync(join(lawDir, "attempt.bend"), emitAttempt(law, [`  ${proof}`], "./m.bend", o));
          const r = await proveLaws(files, bend.run, join(lawDir, "attempt.bend"), { verdict: true });
          return r.ok ? r.status : r.output;
        };
        const proved = "ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)";
        expect(await prove(laws[0]!, "M.Map.lemma.lookup_set(Nat, stock, sku, n)")).toBe(proved);
        expect(await prove(laws[1]!, "M.Map.lemma.lookup_new(Nat, sku)")).toBe(proved);
      }, T);

      test("a value that isn't a map, an unknown one, a map whose values may be absent, and a map of another type are refused", () => {
        const problems = (k: K, map = v("m")) => lower(fn("f", { m: k, sku: STRING }, orUndefined(NAT), ret(read(map, v("sku"))))).problems.map((p) => p.problem);
        expect(problems(NAT)).toEqual(["the value read by key here isn't a map"]);
        expect(problems(STOCK, v("gone"))).toEqual(["`gone` isn't a parameter or local of this function"]);
        expect(problems(mapOf(orUndefined(NAT)))).toEqual(["a value that may be absent is read by key, so an absent value and a key the map lacks look the same"]);
        expect(lower(fn("f", {}, NAT, ret(built(NAT, [])))).problems.map((p) => p.problem)).toEqual(["the map built here is given a type that isn't a map"]);
      });
    });

    describe("loops and lists", () => {
      const EVENTS: K = { k: "array", item: EVENT };
      const COUNT: K = { k: "ref", name: "Count" };
      const set = (name: string, value: Value): Stmt => ({ s: "set", name, value, at });
      const each = (item: string, k: K, list: Value, ...body: Stmt[]): Stmt => ({ s: "each", item, k, list, body, at });
      const callOf = (id: string, ...args: Value[]): Value => ({ v: "call", fn: id, args, at });
      const listOf = (k: K, ...items: Value[]): Value => ({ v: "list", k, items, at });
      const bool = (value: boolean): Value => ({ v: "lit", k: BOOL, value, at });
      const amount = (of: string): Value => ({ v: "field", of: v(of), field: "amountCents", at });
      const replay = fn("replay", { events: EVENTS, start: STATE }, STATE, local("state", STATE, v("start")), each("e", EVENT, v("events"), set("state", callOf(step.id, v("state"), v("e")))), ret(v("state")));
      const isPay = fn("isPay", { event: EVENT }, BOOL, when("event", "pay", ret(bool(true))), ret(bool(false)));
      const isRefund = fn("isRefund", { event: EVENT }, BOOL, when("event", "refund", ret(bool(true))), ret(bool(false)));
      const more = fn("more", { n: COUNT }, COUNT, when("n", "none", ret(make(COUNT, "one"))), ret(make(COUNT, "many")));

      const pay = (amountCents: number) => ({ $: "Pay", amountCents });
      const refund = { $: "Refund" };
      const decline = { $: "Decline" };
      const pending = { $: "Pending" };
      const list = (...items: unknown[]): unknown => items.reduceRight((tail, head) => ({ $: "Con", head, tail }), { $: "Nil" });
      const many = (item: unknown): unknown => list(...Array.from({ length: 100_000 }, () => item));
      const helpers = (module: string, name: string) => [...module.matchAll(/^def ([\w.]+)/gm)].map((m) => m[1]!).filter((n) => n.startsWith(`${name}.`));

      test("a loop that replaces a local is one def that recurses on the list", async () => {
        const { module, run } = await compiled(step, replay);
        expect(module).toContain([
          "# replay, its loop over each e.",
          "def replay.for_e(events: List<&2, T.PaymentEvent>, state: T.PaymentState) -> T.PaymentState:",
          "  match events:",
          "    case Nil{}: state",
          "    case Con{e, rest}: replay.for_e(rest, step(state, e))",
          "",
          "def replay(events: List<&2, T.PaymentEvent>, start: T.PaymentState) -> T.PaymentState:",
          "  replay.for_e(events, start)",
        ].join("\n"));
        expect([run("replay", list(), pending), run("replay", list(pay(5), refund), pending), run("replay", many(pay(5)), pending)]).toEqual(["Pending", "Refunded", "Paid"]);
      }, T);

      test("a local copied from another keeps its value when the other is set", async () => {
        const next = set("state", callOf(step.id, v("state"), v("e")));
        const { run } = await compiled(
          step,
          fn("before", { start: STATE, e: EVENT }, STATE, local("state", STATE, v("start")), local("s", STATE, v("state")), next, ret(v("s"))),
          fn("after", { start: STATE, e: EVENT }, STATE, local("state", STATE, v("start")), local("s", STATE, v("state")), next, ret(v("state"))),
          fn("source", { start: STATE, e: EVENT }, STATE, local("state", STATE, v("start")), next, ret(v("start"))),
          fn("previous", { events: EVENTS, start: STATE }, STATE, local("state", STATE, v("start")), local("last", STATE, v("start")), each("e", EVENT, v("events"), local("s", STATE, v("state")), next, set("last", v("s"))), ret(v("last"))),
        );
        expect([run("before", pending, pay(5)), run("after", pending, pay(5)), run("source", pending, pay(5))]).toEqual(["Pending", "Paid", "Pending"]);
        expect([run("previous", list(pay(5)), pending), run("previous", list(pay(5), refund), pending)]).toEqual(["Pending", "Paid"]);
      }, T);

      test("a `set` on one side of an `if` or a branch is seen after it, with the fields the other side knew", async () => {
        const paid = make(STATE, "paid", { amountCents: nat(9) });
        const { run } = await compiled(
          fn("sided", { ...TWO }, NAT, local("n", NAT, v("amount")), iff(over, [set("n", v("limit"))]), iff(op("nat.eq", v("n"), nat(0)), [ret(nat(1))]), ret(v("n"))),
          fn("known", { state: STATE, x: WAY }, STATE, when("state", "paid", when("x", "a", set("state", make(STATE, "refunded", { amountCents: amount("state") }))), when("x", "b", set("state", paid)), ret(v("state"))), ret(v("state"))),
        );
        expect([[5, 3], [3, 5], [5, 0]].map(([a, b]) => Number(run("sided", a, b)))).toEqual([3, 3, 1]);
        const isPaid = { $: "Paid", amountCents: 7 };
        expect([run("known", isPaid, { $: "Aa" }), run("known", isPaid, { $: "Bb" }), run("known", isPaid, { $: "Cc" }), run("known", pending, { $: "Aa" })]).toEqual(["Refunded", "Paid", "Paid", "Pending"]);
      }, T);

      const counted = [local("n", COUNT, make(COUNT, "none")), each("e", EVENT, v("events"), iff(callOf("isPay", v("e")), [set("n", callOf("more", v("n")))]))];

      test("a loop that counts with an `if` and a `set`", async () => {
        const { run } = await compiled(isPay, more, fn("pays", { events: EVENTS }, COUNT, ...counted, ret(v("n"))));
        expect([run("pays", list()), run("pays", list(refund, pay(1))), run("pays", list(pay(1), refund, pay(2))), run("pays", many(pay(1)))]).toEqual(["CountNone", "CountOne", "CountMany", "CountMany"]);
      }, T);

      test("the statements after a loop read what it set", async () => {
        const { run } = await compiled(isPay, more, fn("size", { events: EVENTS, limit: NAT }, NAT, ...counted, when("n", "none", ret(nat(0))), iff(op("nat.gt", v("limit"), nat(3)), [ret(v("limit"))]), ret(nat(1))));
        expect([run("size", list(refund), 9), run("size", list(pay(1)), 9), run("size", list(pay(1)), 2)].map(Number)).toEqual([0, 9, 1]);
      }, T);

      test("a loop inside a branch's arm, and a branch inside a loop's body", async () => {
        const { run } = await compiled(
          step,
          fn("inArm", { x: WAY, events: EVENTS, start: STATE }, STATE, local("state", STATE, v("start")), when("x", "a", each("e", EVENT, v("events"), set("state", callOf(step.id, v("state"), v("e"))))), iff(op("bool.not", bool(false)), [ret(v("state"))]), ret(v("start"))),
          fn("inBody", { events: EVENTS }, NAT, local("last", NAT, nat(0)), each("e", EVENT, v("events"), { s: "branch", on: "e", at, otherwise: [], arms: [{ tags: ["pay"], body: [set("last", amount("e"))] }, { tags: ["refund"], body: [set("last", nat(0))] }] }), ret(v("last"))),
        );
        const events = list(pay(5), refund);
        expect([run("inArm", { $: "Aa" }, events, pending), run("inArm", { $: "Bb" }, events, pending)]).toEqual(["Refunded", "Pending"]);
        expect([run("inBody", list(pay(5), decline)), run("inBody", events), run("inBody", list()), run("inBody", many(pay(4)))].map(Number)).toEqual([5, 0, 0, 4]);
      }, T);

      test("a `return` inside a loop's body ends the function at that item", async () => {
        const { run } = await compiled(
          isRefund,
          fn("refunded", { events: EVENTS }, BOOL, each("e", EVENT, v("events"), iff(callOf("isRefund", v("e")), [ret(bool(true))])), ret(bool(false))),
          fn("firstPay", { events: EVENTS }, NAT, each("e", EVENT, v("events"), when("e", "pay", ret(amount("e")))), ret(nat(0))),
        );
        expect([run("refunded", list()), run("refunded", list(pay(1), refund, pay(2))), run("refunded", list(pay(1))), run("refunded", many(pay(1)))]).toEqual([false, true, false, false]);
        // The rest of the list is never read once the function has returned.
        expect(run("refunded", { $: "Con", head: refund, get tail(): unknown { return many(pay(1)); } })).toBe(true);
        expect([run("firstPay", list(refund, pay(3), pay(4))), run("firstPay", many(refund))].map(Number)).toEqual([3, 0]);
      }, T);

      test("two loops in a row, and a loop inside a loop that returns from both", async () => {
        const NATS: K = { k: "array", item: NAT };
        const { run } = await compiled(
          step,
          fn("both", { events: EVENTS, later: EVENTS, start: STATE }, STATE, local("state", STATE, v("start")), each("e", EVENT, v("events"), set("state", callOf(step.id, v("state"), v("e")))), each("l", EVENT, v("later"), set("state", callOf(step.id, v("state"), v("l")))), ret(v("state"))),
          fn("shared", { xs: NATS, ys: NATS }, NAT, local("seen", NAT, nat(0)), each("x", NAT, v("xs"), each("y", NAT, v("ys"), iff(op("nat.eq", v("x"), v("y")), [ret(v("x"))])), set("seen", v("x"))), ret(v("seen"))),
        );
        expect([run("both", list(pay(1)), list(refund), pending), run("both", list(refund), list(pay(1)), pending), run("both", list(), list(), pending)]).toEqual(["Refunded", "Paid", "Pending"]);
        expect([run("shared", list(1, 2, 3), list(5, 3, 2)), run("shared", list(1, 4), list(5, 3)), run("shared", list(), list(1)), run("shared", many(1), list(2, 3)), run("shared", list(1, 2), many(3))].map(Number)).toEqual([2, 4, 0, 1, 2]);
      }, T);

      test("a list literal is a list of its items", async () => {
        const once = fn("once", { a: NAT, start: STATE }, STATE, ret(callOf("replay", listOf(EVENT, make(EVENT, "pay", { amountCents: v("a") }), make(EVENT, "refund")), v("start"))));
        const none = fn("none", { start: STATE }, STATE, ret(callOf("replay", listOf(EVENT), v("start"))));
        const { module, run } = await compiled(step, replay, once, none);
        expect(module).toContain("replay(Con{T.Pay{a}, Con{T.Refund{}, Nil{}}}, start)");
        expect([run("once", 5, pending), run("none", pending)]).toEqual(["Refunded", "Pending"]);
      }, T);

      describe("lists joined together", () => {
        const NATS: K = { k: "array", item: NAT };
        const ITEM: K = { k: "ref", name: "Item" };
        const ITEMS: K = { k: "array", item: ITEM };
        const join2 = (k: K, ...parts: Value[]): Value => ({ v: "join", k, parts, at });
        const nats = (...items: Value[]): Value => listOf(NAT, ...items);

        test("an item before a list, an item after one, and two lists", async () => {
          const { module, run } = await agreed(
            fn("front", { x: NAT, rest: NATS }, NATS, ret(join2(NAT, nats(v("x")), v("rest")))),
            fn("back", { a: NATS, b: NAT }, NATS, ret(join2(NAT, v("a"), nats(v("b"))))),
            fn("both", { a: NATS, b: NATS }, NATS, ret(join2(NAT, v("a"), v("b")))),
            fn("mixed", { a: NATS, x: NAT }, NATS, ret(join2(NAT, nats(v("x")), v("a"), nats(nat(8), nat(9)), v("a"), nats()))),
            fn("empty", {}, NATS, ret(join2(NAT))),
          );
          expect(module).toContain("def front(x: Nat, rest: List<&2, Nat>) -> List<&2, Nat>:\n  Con{x, rest}");
          expect(module).toContain("  List.append(&2, Nat, a, Con{b, Nil{}})");
          expect(module).toContain("  List.append(&2, Nat, a, b)");
          expect([run("front", 1, []), run("front", 1, [2, 3])]).toEqual([[1], [1, 2, 3]]);
          expect([run("back", [], 1), run("back", [2, 3], 1)]).toEqual([[1], [2, 3, 1]]);
          expect([run("both", [], []), run("both", [1], []), run("both", [], [2]), run("both", [1, 2], [3])]).toEqual([[], [1], [2], [1, 2, 3]]);
          expect([run("mixed", [1, 2], 5), run("empty")]).toEqual([[5, 1, 2, 8, 9, 1, 2], []]);
        }, T);

        test("a law about `[x, ...rest]` computes past the first item of a loop", async () => {
          const hasFree = fn("hasFree", { items: ITEMS }, BOOL, each("i", ITEM, v("items"), iff(op("nat.eq", { v: "field", of: v("i"), field: "priceCents", at }, nat(0)), [ret(bool(true))])), ret(bool(false)));
          const free = make(ITEM, undefined, { sku: v("sku"), qty: v("qty"), priceCents: nat(0) });
          const law: HostLaw = {
            name: "free_first", doc: [], at, k: BOOL, given: [], rhs: bool(true),
            params: [{ name: "sku", k: { k: "string" } }, { name: "qty", k: NAT }, { name: "rest", k: ITEMS }],
            lhs: callOf("hasFree", join2(ITEM, listOf(ITEM, free), v("rest"))),
          };
          const { laws, defs, problems } = lowerLaws([law], new Map([["hasFree", { params: [ITEMS], ret: BOOL }]]), hostDecls, (id) => id);
          expect([problems, defs]).toEqual([[], []]);
          const lawDir = mkdtempSync(join(tmpdir(), "bend-bridge-join-"));
          const o = { types: "./types.bend", int: undefined, lemmas: undefined };
          writeFileSync(join(lawDir, "types.bend"), emitBend(ways, "types.ts"));
          writeFileSync(join(lawDir, "m.bend"), emitTranslatedModule(lower(hasFree).defs, "x.ts", o));
          writeFileSync(join(lawDir, "laws.bend"), emitLawStatements(laws, "x.laws.ts", "./m.bend", o));
          writeFileSync(join(lawDir, "proofs.bend"), ["import Base", "import ./laws.bend as L", "", ...proofStub(laws[0]!, TRANSLATION_ALIASES.laws), ""].join("\n"));
          const r = await proveLaws(files, bend.run, join(lawDir, "proofs.bend"), { verdict: true });
          expect(r.ok ? r.status : r.output).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");
        }, T);
      });

      describe("leaving a round of a loop, or the loop", () => {
        const NATS: K = { k: "array", item: NAT };
        const next: Stmt = { s: "continue", at };
        const stop: Stmt = { s: "break", at };
        const add = (name: string, value: Value) => set(name, op("nat.add", v(name), value));
        const LONG = Array.from({ length: 100_000 }, () => 1);

        test("a `continue` skips the rest of the body for that item", async () => {
          const { module, run } = await agreed(
            // Adds up to 100 of the items that aren't 0.
            fn("counted", { xs: NATS }, NAT, local("n", NAT, nat(0)), each("x", NAT, v("xs"), iff(op("nat.eq", v("x"), nat(0)), [next]), iff(op("nat.ge", v("n"), nat(100)), [next]), add("n", nat(1))), ret(v("n"))),
            // The local set just before the `continue` keeps its new value.
            fn("last", { xs: NATS }, NAT, local("n", NAT, nat(0)), each("x", NAT, v("xs"), iff(op("nat.gt", v("x"), nat(5)), [set("n", v("x")), next]), add("n", nat(1))), ret(v("n"))),
          );
          expect(module).toContain("next(n)");
          expect([[], [0], [3, 0, 4], LONG].map((xs) => run("counted", xs))).toEqual([0, 0, 2, 100]);
          expect([[], [1, 9, 2], [9, 1, 7], LONG].map((xs) => run("last", xs))).toEqual([0, 10, 7, 100_000]);
        }, T);

        test("a `break` goes on after the loop with the locals as they are", async () => {
          const search = (...after: Stmt[]) => [local("seen", NAT, nat(0)), local("found", NAT, nat(0)), each("x", NAT, v("xs"), iff(op("nat.gt", v("x"), v("limit")), [set("found", v("x")), stop]), add("seen", nat(1))), ...after];
          const params = { xs: NATS, limit: NAT };
          const { module, run } = await agreed(
            fn("before", params, NAT, ...search(ret(v("seen")))),
            fn("first", params, NAT, ...search(iff(op("nat.eq", v("found"), nat(0)), [ret(v("seen"))]), ret(op("nat.add", v("found"), v("limit"))))),
          );
          expect(helpers(module, "before").some((name) => name.includes(".end_"))).toBe(false);
          expect(helpers(module, "first").filter((name) => name.includes(".end_"))).toEqual(["first.end_x"]);
          expect([run("before", [], 3), run("before", [1, 2, 7, 1], 3), run("before", [1, 2], 3), run("before", LONG, 3)]).toEqual([0, 2, 2, 100_000]);
          expect([run("first", [], 3), run("first", [1, 7, 9], 3), run("first", [1, 2], 3), run("first", [...LONG, 5], 3)]).toEqual([0, 10, 2, 8]);
        }, T);

        test("the item's position stays right after a `continue`, and up to a `break`", async () => {
          const placed = (...body: Stmt[]): Stmt => ({ s: "each", item: "x", index: "i", k: NAT, list: v("xs"), body, at });
          const isZero = op("nat.eq", v("x"), nat(0));
          const { module, run } = await agreed(
            fn("lastAt", { xs: NATS }, NAT, local("last", NAT, nat(9)), placed(iff(isZero, [next]), set("last", v("i"))), ret(v("last"))),
            fn("zeroAt", { xs: NATS }, NAT, local("found", NAT, nat(9)), placed(iff(isZero, [set("found", v("i")), stop])), iff(op("nat.gt", v("found"), nat(5)), [ret(nat(50))]), ret(v("found"))),
            fn("lastOne", { xs: NATS }, NAT, local("last", NAT, nat(9)), placed(set("last", v("i"))), ret(v("last"))),
          );
          expect(module).toContain([
            "# lastOne, its loop over each x and its position.",
            "def lastOne.forIndex_x(xs: List<&2, Nat>, +i: Nat, last: Nat) -> Nat:",
            "  match xs:",
            "    case Nil{}: last",
            "    case Con{x, rest}: lastOne.forIndex_x(rest, Succ{i}, i)",
          ].join("\n"));
          expect(module).toContain("lastAt.forIndex_x(rest, Succ{i})");
          expect([[], [4], [0], [4, 0, 6], [4, 6, 0]].map((xs) => run("lastAt", xs))).toEqual([9, 0, 9, 2, 1]);
          expect([[], [0], [4, 0, 0], [4, 5, 6]].map((xs) => run("zeroAt", xs))).toEqual([50, 0, 1, 50]);
          expect([[], [4], [4, 5, 6], LONG].map((xs) => run("lastOne", xs))).toEqual([9, 0, 2, 99_999]);
        }, T);

        test("a body that needs no helper stays in the loop's def, and the rest of the list is never read after a `break`", async () => {
          const { module, run } = await compiled(
            fn("firstAmount", { events: EVENTS }, NAT, local("n", NAT, nat(0)), each("e", EVENT, v("events"), { s: "branch", on: "e", at, otherwise: [next], arms: [{ tags: ["pay"], body: [set("n", amount("e")), stop] }] }), ret(v("n"))),
          );
          expect(helpers(module, "firstAmount").filter((name) => !name.includes(".let_"))).toEqual(["firstAmount.for_e"]);
          expect([run("firstAmount", list()), run("firstAmount", list(refund, pay(3), pay(4))), run("firstAmount", many(refund))].map(Number)).toEqual([0, 3, 0]);
          expect(run("firstAmount", { $: "Con", head: pay(2), get tail(): unknown { throw new Error("the rest of the list was read"); } })).toBe(2);
        }, T);

        test("each is of the nearest loop, and one after an inner loop is of the outer", async () => {
          const isShared = [local("shared", BOOL, bool(false)), each("y", NAT, v("ys"), iff(op("nat.eq", v("x"), v("y")), [set("shared", bool(true)), stop]))];
          const params = { xs: NATS, ys: NATS };
          const { run } = await agreed(
            fn("apart", params, NAT, local("n", NAT, nat(0)), each("x", NAT, v("xs"), ...isShared, iff(v("shared"), [next]), add("n", nat(1))), ret(v("n"))),
            fn("until", params, NAT, local("n", NAT, nat(0)), each("x", NAT, v("xs"), ...isShared, iff(v("shared"), [stop]), add("n", nat(1))), iff(op("nat.eq", v("n"), nat(0)), [ret(nat(50))]), ret(v("n"))),
            fn("inner", params, NAT, local("n", NAT, nat(0)), each("x", NAT, v("xs"), each("y", NAT, v("ys"), stop), stop), ret(v("n"))),
          );
          expect([run("apart", [1, 2, 3], [2]), run("apart", [1, 2], []), run("apart", [], [1])]).toEqual([2, 2, 0]);
          expect([run("until", [1, 3, 2, 4], [2, 9]), run("until", [2], [2]), run("until", [1, 3], [])]).toEqual([2, 50, 2]);
          expect(run("inner", [1], [1])).toBe(0);
        }, T);

        test("each is refused outside a loop", () => {
          const problems = (...body: Stmt[]) => lower(fn("f", { xs: NATS }, NAT, ...body)).problems;
          const fix = "write it inside the loop it is for";
          expect(problems(stop)).toEqual([{ where: at, problem: "a `break` is outside a loop", fix }]);
          expect(problems(each("x", NAT, v("xs"), stop), next)).toContainEqual({ where: at, problem: "a `continue` is outside a loop", fix });
        });
      });

      describe("counted loops", () => {
        const NATS: K = { k: "array", item: NAT };
        const N = { n: NAT };
        const count = (index: string, from: Value, to: Value, ...body: Stmt[]): Stmt => ({ s: "count", index, from, to, body, at });
        const plus = (a: Value, b: Value) => op("nat.add", a, b);
        const oneMore = (name: string) => set(name, plus(nat(1), v(name)));
        const stop: Stmt = { s: "break", at };
        const countTo = fn("countTo", N, NAT, local("c", NAT, nat(0)), count("i", nat(0), v("n"), oneMore("c")), ret(v("c")));

        test("one is a def that recurses on the rounds left, with the index and the locals beside it", async () => {
          const { module, run } = await agreed(countTo, fn("between", { a: NAT, b: NAT }, NAT, local("last", NAT, nat(0)), count("i", v("a"), v("b"), set("last", v("i"))), ret(v("last"))));
          expect(module).toContain([
            "# countTo, its loop that counts i.",
            "def countTo.times_i(left: Nat, i: Nat, c: Nat) -> Nat:",
            "  match left:",
            "    case Zero{}: c",
            "    case Succ{rest}: countTo.times_i(rest, Succ{i}, Nat.add(1n, c))",
            "",
            "# countTo, after its local c.",
            "def countTo.let_c(c: Nat, n: Nat) -> Nat:",
            "  countTo.times_i(n, 0n, c)",
          ].join("\n"));
          expect(module).toContain("  between.times_i(Nat.sub(b, a), a, last)");
          expect([0, 1, 7, 100_000].map((n) => run("countTo", n))).toEqual([0, 1, 7, 100_000]);
          expect([[2, 5], [5, 5], [5, 2], [0, 100_000]].map(([a, b]) => run("between", a, b))).toEqual([4, 0, 0, 99_999]);
        }, T);

        test("one with index `i` and the length of a filtered list that reads `i` take defs of different names", async () => {
          const higher: Value = { v: "over", how: "filter", list: v("xs"), item: "x", k: NAT, body: op("nat.gt", v("x"), v("i")), at };
          const { module, run } = await agreed(
            fn("above", { xs: NATS, n: NAT }, NAT, local("c", NAT, nat(0)), count("i", nat(0), v("n"), set("c", plus({ v: "over", how: "count", list: higher, k: NAT, at }, v("c")))), ret(v("c"))),
          );
          expect(helpers(module, "above")).toEqual(["above.filter_x", "above.times_i", "above.let_c"]);
          expect(module).toContain("List.length(&2, Nat, above.filter_x(xs, i))");
          expect([run("above", [1, 2, 3], 0), run("above", [1, 2, 3], 2), run("above", [], 2)]).toEqual([0, 5, 0]);
        }, T);

        test("one counts what a condition on the index holds for, into a local that stops at a limit", async () => {
          const third = op("nat.eq", op("nat.mod", v("i"), nat(3)), nat(0));
          const { module, run } = await agreed(fn("thirds", N, NAT, local("hits", NAT, nat(0)), count("i", nat(0), v("n"), iff(op("bool.and", third, op("nat.lt", v("hits"), nat(1000))), [oneMore("hits")])), ret(v("hits"))));
          expect(helpers(module, "thirds")).toEqual(["thirds.if_i_hits", "thirds.body_i", "thirds.times_i", "thirds.let_hits"]);
          expect([0, 1, 3, 10, 100_000].map((n) => run("thirds", n))).toEqual([0, 1, 1, 4, 1000]);
        }, T);

        test("a `return` ends the function, and a `break` goes on after the loop", async () => {
          const isRoot = op("nat.ge", op("nat.mul", v("i"), v("i")), v("n"));
          const { run } = await agreed(
            fn("root", N, NAT, count("i", nat(0), v("n"), iff(isRoot, [ret(v("i"))])), ret(v("n"))),
            fn("rootAfter", N, NAT, local("r", NAT, nat(0)), count("i", nat(1), v("n"), iff(isRoot, [stop]), set("r", v("i"))), iff(op("nat.eq", v("r"), nat(0)), [ret(nat(50))]), ret(v("r"))),
            fn("never", N, NAT, count("i", nat(0), v("n"), iff(op("nat.gt", v("i"), v("n")), [ret(nat(1))])), ret(nat(2))),
            fn("odd", N, NAT, local("c", NAT, nat(0)), count("i", nat(0), v("n"), iff(op("nat.eq", op("nat.mod", v("i"), nat(2)), nat(0)), [{ s: "continue", at }]), oneMore("c")), ret(v("c"))),
          );
          expect([0, 1, 10, 100_000].map((n) => run("root", n))).toEqual([0, 1, 4, 317]);
          expect([0, 1, 10, 100_000].map((n) => run("rootAfter", n))).toEqual([50, 50, 3, 316]);
          expect([0, 100_000].map((n) => run("never", n))).toEqual([2, 2]);
          expect([0, 1, 5, 100_000].map((n) => run("odd", n))).toEqual([0, 0, 2, 50_000]);
        }, T);

        test("one inside a loop over a list, and inside another that counts", async () => {
          const { run } = await agreed(
            fn("sum", { xs: NATS }, NAT, local("c", NAT, nat(0)), each("x", NAT, v("xs"), count("i", nat(0), v("x"), oneMore("c"))), ret(v("c"))),
            fn("has", { xs: NATS, n: NAT }, BOOL, each("x", NAT, v("xs"), count("i", nat(0), v("x"), iff(op("nat.eq", v("i"), v("n")), [ret(bool(true))]))), ret(bool(false))),
            fn("pairs", N, NAT, local("c", NAT, nat(0)), count("i", nat(0), v("n"), count("j", plus(v("i"), nat(1)), v("n"), set("c", plus(v("c"), v("j"))))), ret(v("c"))),
          );
          expect([[], [0], [2, 0, 3], [100_000], Array.from({ length: 100_000 }, () => 1)].map((xs) => run("sum", xs))).toEqual([0, 0, 5, 100_000, 100_000]);
          expect([run("has", [], 0), run("has", [1, 4], 3), run("has", [1, 3], 3)]).toEqual([false, true, false]);
          expect([0, 1, 4].map((n) => run("pairs", n))).toEqual([0, 0, 14]);
        }, T);

        test("its ends are computed once, before the loop, from a record's fields too", async () => {
          const field = (name: string): Value => ({ v: "field", of: v("item"), field: name, at });
          const { run } = await agreed(
            fn("grows", N, NAT, count("i", nat(0), v("n"), set("n", plus(v("n"), nat(2)))), ret(v("n"))),
            fn("span", { item: { k: "ref", name: "Item" } }, NAT, local("c", NAT, nat(0)), count("i", field("qty"), field("priceCents"), oneMore("c")), ret(v("c"))),
          );
          expect([0, 3].map((n) => run("grows", n))).toEqual([0, 9]);
          expect([run("span", { sku: "a", qty: 2, priceCents: 9 }), run("span", { sku: "a", qty: 9, priceCents: 2 })]).toEqual([7, 0]);
        }, T);

        test("a law at 0 computes, and one for every `n` is proven by induction on the rounds left", async () => {
          const law = (name: string, params: HostLaw["params"], n: Value): HostLaw => ({ name, doc: [], at, k: NAT, given: [], params, lhs: callOf("countTo", n), rhs: n });
          const { laws, problems } = lowerLaws([law("none", [], nat(0)), law("all", [{ name: "n", k: NAT }], v("n"))], new Map([["countTo", { params: [NAT], ret: NAT }]]), hostDecls, (id) => id);
          expect(problems).toEqual([]);
          const lawDir = mkdtempSync(join(tmpdir(), "bend-bridge-count-"));
          const o = { types: "./types.bend", int: undefined, lemmas: undefined };
          writeFileSync(join(lawDir, "types.bend"), emitBend(ways, "types.ts"));
          copyFileSync(NAT_BEND_PATH, join(lawDir, "nat.bend"));
          writeFileSync(join(lawDir, "m.bend"), emitTranslatedModule(lower(countTo).defs, "x.ts", o));
          writeFileSync(join(lawDir, "laws.bend"), emitLawStatements(laws, "x.laws.ts", "./m.bend", o));
          writeFileSync(join(lawDir, "proofs.bend"), [
            "import Base",
            "import ./nat.bend as N",
            "import ./m.bend as P",
            "import ./laws.bend as L",
            "",
            "law adds:",
            "  for left: Nat",
            "  for +i: Nat",
            "  for +c: Nat",
            "  {P.countTo.times_i(left, i, c) == Nat.add(left, c) : Nat}",
            "",
            "def adds(left, i, c):",
            "  match left:",
            "    case 0n: {==}",
            "    case 1n++p:",
            "      %N.Nat.lemma.add_succ(p, c) : {P.countTo.times_i(p, 1n+i, 1n+c) == _ : Nat}",
            "      adds(p, 1n+i, 1n+c)",
            "",
            ...proofStub(laws[0]!, TRANSLATION_ALIASES.laws),
            "",
            proofStub(laws[1]!, TRANSLATION_ALIASES.laws)[0]!,
            "  %N.Nat.lemma.add_zero(n) : {P.countTo(n) == _ : Nat}",
            "  adds(n, 0n, 0n)",
            "",
          ].join("\n"));
          const r = await proveLaws(files, bend.run, join(lawDir, "proofs.bend"), { verdict: true });
          expect(r.ok ? r.status : r.output).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");
        }, T);

        test("a body that sets the index, and an index that reuses a name, are refused", () => {
          const problems = (...body: Stmt[]) => lower(fn("f", N, NAT, ...body, ret(nat(1)))).problems.map((p) => p.problem);
          expect(problems(count("i", nat(0), v("n"), set("i", nat(9))))).toEqual(["`i` is given a new value in the loop that counts it"]);
          expect(problems(count("n", nat(0), v("n")))).toEqual(["`n` is bound again where it already has a value"]);
        });
      });

      describe("a function that calls itself on a list of children", () => {
        const CART: K = { k: "ref", name: "Cart" };
        const RULE: K = { k: "ref", name: "Rule" };
        const PART: K = { k: "ref", name: "Part" };
        const PARTS: K = { k: "array", item: PART };
        const field = (of: string, name: string): Value => ({ v: "field", of: v(of), field: name, at });
        const plus = (a: Value, b: Value) => op("nat.add", a, b);
        const over = (how: "some" | "every" | "filter" | "find", list: Value, k: K, body: Value): Value => ({ v: "over", how, list, item: "c", k, body, at });
        const sum = (list: Value, k: K, body: Value): Value => ({ v: "over", how: "fold", list, item: "c", k, acc: "sum", init: nat(0), to: NAT, body: plus(v("sum"), body), at });
        const byRule = (arms: Record<string, Value>): Stmt => ({ s: "branch", on: "rule", at, otherwise: [], arms: Object.entries(arms).map(([tag, value]) => ({ tags: [tag], body: [ret(value)] })) });
        const holds = fn("holds", { rule: RULE, cart: CART }, BOOL, byRule({
          always: bool(true),
          minQty: op("nat.ge", field("cart", "qty"), field("rule", "qty")),
          all: over("every", field("rule", "rules"), RULE, callOf("holds", v("c"), v("cart"))),
          not: op("bool.not", callOf("holds", field("rule", "rule"), v("cart"))),
        }));
        const needs = field("part", "needs");
        const ofPart = (name: string, r: K, ...body: Stmt[]) => fn(name, { part: PART }, r, ...body);
        const part = (qty: number, needed: unknown[] = [], spares: unknown[] = []) => ({ qty, needs: needed, spares });

        const always = { kind: "always" };
        const min = (qty: number) => ({ kind: "minQty", qty });
        const all = (...rules: unknown[]) => ({ kind: "all", rules });
        const not = (rule: unknown) => ({ kind: "not", rule });

        test("`every` over the rules in a rule: one def recurses on the rule and on what is left of its list", async () => {
          const { module, run } = await agreed(holds);
          expect(module).toContain([
            "    case T.All{rule_rules}:",
            "      match rule_rules:",
            "        case Nil{}:",
            "          match step:",
            "            case Zero{}: holds.of_All(Nil{})",
            "            case Succ{left}: Nil{}",
            "        case Con{item, rest}:",
            "          match step:",
            "            case Zero{}: holds.of_All(Con{holds.walk_rule(item, 0n, cart), holds.walk_rule(T.All{rest}, 1n, cart)})",
            "            case Succ{left}: Con{holds.walk_rule(item, 0n, cart), holds.walk_rule(T.All{rest}, 1n, cart)}",
          ].join("\n"));
          const deep = all(min(1), all(always, not(min(9)), all(min(3))), not(all(min(5), always)));
          expect([0, 3, 5, 9].map((qty) => run("holds", deep, { qty }))).toEqual([false, true, false, false]);
          expect([all(), not(all()), not(not(min(2))), always].map((rule) => run("holds", rule, { qty: 2 }))).toEqual([true, false, true, true]);
        }, T);

        test("the count of all nodes, one more than the sum over the children", async () => {
          const { run } = await agreed(
            fn("count", { rule: RULE }, NAT, byRule({ always: nat(1), minQty: nat(1), all: plus(nat(1), sum(field("rule", "rules"), RULE, callOf("count", v("c")))), not: plus(nat(1), callOf("count", field("rule", "rule"))) })),
            ofPart("size", NAT, ret(plus(nat(1), sum(needs, PART, callOf("size", v("c")))))),
          );
          expect([always, all(), all(always, not(all(min(1), always)), all())].map((rule) => run("count", rule))).toEqual([1, 1, 7]);
          expect([part(0), part(0, [part(0), part(0, [part(0), part(0)])])].map((x) => run("size", x))).toEqual([1, 5]);
        }, T);

        test("`some`, `map`, `filter` and `find`, with the item read beside its answer", async () => {
          const heavy = (name: string, x: string) => op("nat.gt", callOf(name, v(x)), nat(3));
          const { module, run } = await agreed(
            ofPart("anyFive", BOOL, ret(op("bool.or", op("nat.eq", field("part", "qty"), nat(5)), over("some", needs, PART, callOf("anyFive", v("c")))))),
            ofPart("doubled", PART, ret(make(PART, undefined, { qty: plus(field("part", "qty"), field("part", "qty")), needs: { v: "over", how: "map", list: needs, item: "c", k: PART, to: PART, body: callOf("doubled", v("c")), at }, spares: field("part", "spares") }))),
            ofPart("heavyKids", NAT, ret(plus(field("part", "qty"), { v: "over", how: "count", list: over("filter", needs, PART, heavy("heavyKids", "c")), k: PART, at }))),
            ofPart("firstHeavy", NAT, ret({ v: "when", of: over("find", needs, PART, heavy("firstHeavy", "c")), name: "kid", some: plus(nat(10), field("kid", "qty")), none: field("part", "qty"), at })),
            ofPart("weighted", NAT, ret(plus(field("part", "qty"), sum(needs, PART, op("nat.mul", field("c", "qty"), callOf("weighted", v("c"))))))),
          );
          expect(module).toContain("def heavyKids.filter_c(c_answers: List<&2, Nat>, items: List<&2, T.Part>) -> List<&2, T.Part>:");
          const tree = part(1, [part(2, [part(5)]), part(4), part(3, [part(4), part(9)])]);
          expect([run("anyFive", tree), run("anyFive", part(1, [part(2)])), run("anyFive", part(5))]).toEqual([true, false, true]);
          expect(run("doubled", tree)).toEqual(part(2, [part(4, [part(10)]), part(8), part(6, [part(8), part(18)])]));
          expect([run("heavyKids", tree), run("heavyKids", part(7))]).toEqual([3, 7]);
          expect([run("firstHeavy", tree), run("firstHeavy", part(1, [part(2), part(4)])), run("firstHeavy", part(1, [part(2)]))]).toEqual([12, 14, 1]);
          expect(run("weighted", tree)).toBe(1 + 2 * (2 + 25) + 16 + 3 * (3 + 16 + 81));
        }, T);

        test("a loop with locals, an early return and a `continue`, after a condition and a local of its own", async () => {
          const params = { part: PART, by: NAT };
          const total = callOf("cost", v("c"), v("next"));
          const { run } = await agreed(
            fn("cost", params, NAT,
              iff(op("nat.eq", field("part", "qty"), nat(0)), [ret(nat(0))]),
              local("next", NAT, op("nat.mul", v("by"), field("part", "qty"))),
              local("sum", NAT, v("next")),
              each("c", PART, needs, iff(op("nat.eq", field("c", "qty"), nat(7)), [{ s: "continue", at }]), iff(op("nat.gt", total, nat(400)), [ret(nat(1000))]), set("sum", plus(v("sum"), total))),
              iff(op("nat.gt", v("sum"), nat(500)), [ret(nat(500))]),
              ret(v("sum"))),
          );
          expect([run("cost", part(0, [part(1)]), 2), run("cost", part(3, [part(2), part(7, [part(1)]), part(1, [part(4)])]), 2)]).toEqual([0, 6 + 12 + 6 + 24]);
          expect([run("cost", part(10, [part(20), part(30)]), 1), run("cost", part(10, [part(200)]), 1)]).toEqual([500, 1000]);
        }, T);

        test("two lists of one case, each with its own argument, and the same list twice", async () => {
          const at2 = (name: string, by: Value) => sum(field("part", name), PART, callOf("cost", v("c"), by));
          const { run } = await agreed(fn("cost", { part: PART, by: NAT }, NAT, ret(plus(op("nat.mul", v("by"), field("part", "qty")), plus(at2("needs", op("nat.mul", v("by"), field("part", "qty"))), at2("spares", v("by")))))),
            ofPart("twice", NAT, ret(plus(field("part", "qty"), plus(sum(needs, PART, callOf("twice", v("c"))), sum(needs, PART, callOf("twice", v("c"))))))));
          const tree = part(2, [part(3, [], [part(1)]), part(1)], [part(5), part(1, [part(1)])]);
          expect(run("cost", tree, 10)).toBe(20 + (60 + 20) + 20 + 50 + (10 + 10));
          expect([run("cost", part(2), 1), run("cost", part(2, [part(1)]), 1), run("cost", part(2, [], [part(1)]), 1)]).toEqual([2, 4, 3]);
          expect(run("twice", part(1, [part(2, [part(3)])]))).toBe(1 + 2 * (2 + 6));
        }, T);

        test("the position of a child beside its answer, and an argument read from another record", async () => {
          const placed: Value = { v: "over", how: "fold", list: needs, item: "c", index: "i", k: PART, acc: "sum", init: nat(0), to: NAT, body: plus(v("sum"), op("nat.mul", plus(v("i"), field("c", "qty")), callOf("placed", v("c")))), at };
          const less = make(CART, undefined, { qty: op("nat.sub", field("cart", "qty"), nat(1)) });
          const { module, run } = await agreed(
            ofPart("placed", NAT, ret(plus(nat(1), placed))),
            fn("fits", { cart: CART, part: PART }, BOOL, ret(op("bool.and", op("nat.le", field("part", "qty"), field("cart", "qty")), over("every", needs, PART, callOf("fits", less, v("c")))))),
          );
          expect(module).toContain("def fits.pass_cart(cart: T.Cart) -> T.Cart:");
          expect(run("placed", part(0, [part(2), part(3, [part(1)]), part(1)]))).toBe(1 + 2 + 4 * 2 + 3);
          const tree = part(3, [part(2, [part(1)]), part(1)]);
          expect([run("fits", { qty: 3 }, tree), run("fits", { qty: 2 }, tree), run("fits", { qty: 3 }, part(3, [part(2, [part(2)])]))]).toEqual([true, false, false]);
        }, T);

        test("a call on what isn't a part of the parameter, and one given what the loop changes, are refused", () => {
          const problems = (...body: Stmt[]) => lower(fn("f", { part: PART, others: PARTS, by: NAT }, NAT, ...body)).problems;
          const notAPart = [{ where: at, problem: "f calls itself on a value that isn't a part of the one it was given, so Bend can't see that it ends", fix: "call it on a field of the parameter it branches on, or on an item of a list that parameter holds" }];
          expect(problems(ret(sum(v("others"), PART, callOf("f", v("c"), v("others"), v("by")))))).toEqual(notAPart);
          expect(problems(ret(sum(needs, PART, callOf("f", v("part"), v("others"), v("by")))))).toEqual(notAPart);
          const threaded = problems(local("n", NAT, v("by")), each("c", PART, needs, set("n", callOf("f", v("c"), v("others"), v("n")))), ret(v("n")));
          expect(threaded).toEqual([{ where: at, problem: "f calls itself with an argument that isn't computed from its own parameters alone", fix: "pass it only its parameters and what is computed from them, and combine what it returns in the loop: `total += f(child)`, not `total = f(child, total)`" }]);
          expect(problems(ret(sum(needs, PART, callOf("f", v("c"), needs, v("by"))))).map((p) => p.problem)).toEqual(["f calls itself with an argument computed from the list whose items it calls itself on"]);
        });
      });

      describe("a list made from a count", () => {
        const NATS: K = { k: "array", item: NAT };
        const series = (count: Value, index: string | undefined, to: K, body: Value): Value => ({ v: "series", count, ...(index !== undefined && { index }), to, body, at });

        test("is one def that recurses on the items left, with the index beside it", async () => {
          const { module, run } = await agreed(
            fn("range", { n: NAT }, NATS, ret(series(v("n"), "i", NAT, v("i")))),
            fn("filled", { n: NAT, x: NAT }, NATS, ret(series(v("n"), undefined, NAT, v("x")))),
            fn("lines", { n: NAT, item: { k: "ref", name: "Item" } }, NATS, ret(series(v("n"), "i", NAT, op("nat.mul", v("i"), { v: "field", of: v("item"), field: "qty", at })))),
            fn("grid", { n: NAT }, { k: "array", item: NATS }, ret(series(v("n"), "i", NATS, series(v("i"), "j", NAT, op("nat.add", v("i"), v("j")))))),
            fn("evens", { n: NAT }, NAT, ret({ v: "over", how: "count", k: NAT, list: { v: "over", how: "filter", list: series(v("n"), "i", NAT, v("i")), item: "x", k: NAT, body: op("nat.eq", op("nat.mod", v("x"), nat(2)), nat(0)), at }, at })),
          );
          expect(module).toContain([
            "# range, the list it makes from each i below a count.",
            "def range.series_i(left: Nat, +i: Nat) -> List<&2, Nat>:",
            "  match left:",
            "    case Zero{}: Nil{}",
            "    case Succ{rest}: Con{i, range.series_i(rest, Succ{i})}",
            "",
            "def range(n: Nat) -> List<&2, Nat>:",
            "  range.series_i(n, 0n)",
          ].join("\n"));
          expect(module).toContain("  filled.series_item(n, x)");
          expect([0, 1, 4].map((n) => run("range", n))).toEqual([[], [0], [0, 1, 2, 3]]);
          expect([run("filled", 0, 7), run("filled", 3, 7)]).toEqual([[], [7, 7, 7]]);
          expect(run("lines", 3, { sku: "a", qty: 5, priceCents: 1 })).toEqual([0, 5, 10]);
          expect([run("grid", 3), run("evens", 5)]).toEqual([[[], [1], [2, 3]], 3]);
        }, T);
      });

      describe("a function that calls itself with one less than a number", () => {
        const N = { n: NAT };
        const NATS: K = { k: "array", item: NAT };
        const less = op("nat.sub", v("n"), nat(1));
        const isZero = op("nat.eq", v("n"), nat(0));
        const isPositive = op("nat.gt", v("n"), nat(0));
        const not = (x: Value) => op("bool.not", x);
        const plus = (a: Value, b: Value) => op("nat.add", a, b);
        const pick = (cond: Value, yes: Value, no: Value): Value => ({ v: "pick", cond, yes, no, at });
        const again = (...args: Value[]) => callOf("f", ...args);
        const f = (params: Record<string, K>, r: K, ...body: Stmt[]) => fn("f", params, r, ...body);
        const isEven = (...body: Stmt[]) => f({ n: NAT }, BOOL, ...body);
        const rounds = [0, 1, 2, 50];

        test("each way to test the number is one def that matches it, with the call on what the match binds", async () => {
          const spelled = [
            isEven(iff(isZero, [ret(bool(true))]), ret(not(again(less)))),
            isEven(iff(isPositive, [ret(not(again(less)))]), ret(bool(true))),
            isEven(iff(op("nat.ge", v("n"), nat(1)), [ret(not(again(less)))]), ret(bool(true))),
            isEven(ret(pick(isPositive, not(again(less)), bool(true)))),
            isEven(ret(pick(op("nat.ne", nat(0), v("n")), not(again(less)), bool(true)))),
            isEven(local("done", BOOL, isZero), iff(v("done"), [ret(bool(true))]), local("m", NAT, less), ret(not(again(v("m"))))),
          ];
          const defs = spelled.map((one) => lower(one));
          for (const one of defs) expect(one).toEqual(defs[0]!);
          const { module, run } = await agreed(spelled[0]!);
          expect(module).toContain([
            "def f(n: Nat) -> Bool:",
            "  match n:",
            "    case Zero{}: True{}",
            "    case Succ{n_less}: Bool.not(f(n_less))",
          ].join("\n"));
          expect(rounds.map((n) => run("f", n))).toEqual([true, false, true, true]);
        }, T);

        test("the other parameters may change; one before the number that does puts the number first in a def of its own", async () => {
          const turned = [iff(isZero, [ret(v("on"))])];
          const after = await agreed(f({ n: NAT, on: BOOL }, BOOL, ...turned, ret(again(less, not(v("on"))))));
          expect(after.module).toContain("    case Succ{n_less}: f(n_less, Bool.not(on))");
          const before = await agreed(f({ on: BOOL, n: NAT }, BOOL, ...turned, ret(again(not(v("on")), less))));
          expect(before.module).toContain([
            "# f, what it returns for each n, down to 0.",
            "def f.down_n(n: Nat, on: Bool) -> Bool:",
            "  match n:",
            "    case Zero{}: on",
            "    case Succ{n_less}: f.down_n(n_less, Bool.not(on))",
            "",
            "def f(on: Bool, n: Nat) -> Bool:",
            "  f.down_n(n, on)",
          ].join("\n"));
          const kept = await agreed(f({ a: NAT, n: NAT }, NAT, iff(isZero, [ret(v("a"))]), ret(plus(nat(1), again(v("a"), less)))));
          expect(kept.module).toContain("    case Succ{n_less}: Nat.add(1n, f(a, n_less))");
          expect(rounds.map((n) => [after.run("f", n, true), before.run("f", true, n), kept.run("f", 3, n)])).toEqual([[true, true, 3], [false, false, 4], [true, true, 5], [true, true, 53]]);
        }, T);

        test("a condition beside it takes the call as a function, so a path that doesn't make the call doesn't run it", async () => {
          const { module, run } = await agreed(f({ n: NAT }, NAT, iff(op("bool.or", isZero, op("nat.gt", v("n"), nat(100))), [ret(nat(0))]), ret(plus(nat(1), again(less)))));
          expect(helpers(module, "f")).toEqual(["f.if_n", "f.step_n", "f.down_n"]);
          expect(module).toContain("def f.if_n(if_n: Bool, next: Unit -> Nat) -> Nat:");
          expect(module).toContain("    case Succ{+n_less}: f.step_n(n_less, f.down_n(n_less))");
          expect([...rounds, 100, 101, 2 ** 48 - 1].map((n) => run("f", n))).toEqual([0, 1, 2, 50, 100, 0, 0]);
        }, T);

        test("a branch, a local and a loop before the call, and different calls on different paths", async () => {
          const isOdd = op("nat.eq", op("nat.mod", v("n"), nat(2)), nat(1));
          const odds = await agreed(f({ a: NAT, n: NAT }, NAT, iff(isZero, [ret(plus(v("a"), v("a")))]), iff(isOdd, [ret(again(plus(v("a"), v("n")), less))]), ret(again(v("a"), less))));
          expect(rounds.map((n) => odds.run("f", 1, n))).toEqual([2, 4, 4, 1252]);
          const both = await agreed(f({ n: NAT, on: BOOL }, NAT, iff(isZero, [iff(v("on"), [ret(nat(1))], [ret(nat(2))])]), local("r", NAT, again(less, not(v("on")))), iff(op("nat.gt", v("r"), nat(20)), [ret(v("r"))]), ret(plus(v("r"), v("n")))));
          expect(rounds.map((n) => both.run("f", n, true))).toEqual([1, 3, 4, 22]);
          const summed = await agreed(f({ xs: NATS, n: NAT }, NAT, iff(isZero, [ret(nat(0))]), local("t", NAT, nat(0)), each("x", NAT, v("xs"), set("t", plus(v("t"), v("x")))), ret(plus(v("t"), again(v("xs"), less)))));
          expect(rounds.map((n) => summed.run("f", [1, 2], n))).toEqual([0, 3, 6, 150]);
        }, T);

        test("what doesn't count down by one under a test is refused, and the fix says what is missing", () => {
          const problems = (params: Record<string, K>, ...body: Stmt[]) => lower(f(params, NAT, ...body)).problems;
          const rule = "a function may call itself with n - 1, under a test that n is not 0: here ";
          const inOwn = (needs: string) => `f calls itself after a ${needs} that Bend needs in a function of its own`;
          const N_M = { n: NAT, m: NAT };
          expect(problems(N, iff(op("nat.le", v("n"), nat(1)), [ret(nat(0))]), ret(again(op("nat.sub", v("n"), nat(2)))))).toEqual([{ where: at, problem: inOwn("condition"), fix: `${rule}no parameter is passed less 1 at every call` }]);
          expect(problems(N, ret(again(less)))).toEqual([{ where: at, problem: "f calls itself where Bend can't see that it ends", fix: `${rule}n can be 0 where it calls itself` }]);
          expect(problems(N_M, iff(op("nat.eq", v("m"), nat(0)), [ret(nat(0))]), ret(again(less, v("m"))))).toEqual([{ where: at, problem: inOwn("condition"), fix: `${rule}n can be 0 where it calls itself` }]);
          const half = local("h", NAT, op("nat.div", v("n"), nat(2)));
          expect(problems(N, half, iff(op("nat.gt", v("h"), nat(0)), [ret(again(op("nat.sub", v("h"), nat(1))))]), ret(nat(0))).at(-1)?.fix).toBe(`${rule}no parameter is passed less 1 at every call`);
          expect(problems({ n: NAT, xs: NATS }, iff(isZero, [ret(nat(0))]), each("x", NAT, v("xs"), iff(op("nat.gt", v("x"), nat(3)), [ret(again(less, v("xs")))])), ret(nat(1)))).toEqual([{ where: at, problem: inOwn("loop"), fix: `${rule}it calls itself inside a loop, so make the call before the loop or after it` }]);
          const twice = plus(again(less, nat(1)), again(less, nat(2)));
          expect(problems(N_M, iff(isZero, [ret(nat(0))]), iff(op("nat.gt", v("m"), nat(3)), [ret(twice)]), ret(nat(1))).map((p) => p.fix)).toEqual([`${rule}one path calls it more than once, so keep what it returns in a local`]);
        });
      });

      test("an unrelated loop above another leaves its helpers' names alone", async () => {
        const params = { events: EVENTS, others: EVENTS };
        const search = (over: string) => each("e", EVENT, v(over), iff(callOf("isRefund", v("e")), [ret(bool(true))]));
        const before = await compiled(isRefund, fn("f", params, BOOL, search("events"), ret(bool(false))));
        const after = await compiled(isRefund, fn("f", params, BOOL, search("others"), search("events"), ret(bool(false))));
        const defs = (module: string, name: string) => module.slice(module.indexOf(`def ${name}(`)).split("\n\n")[0];
        expect(helpers(before.module, "f")).toEqual(["f.if_e", "f.body_e", "f.for_e"]);
        for (const name of helpers(before.module, "f")) expect(defs(after.module, name)).toBe(defs(before.module, name));
        expect([after.run("f", list(pay(1)), list(refund)), after.run("f", list(refund), list()), after.run("f", list(), list())]).toEqual([true, true, false]);
      }, T);

      test("a `set` of no local, a loop item that reuses a name and a call to itself in a loop are refused", () => {
        const problems = (...body: Stmt[]) => lower(fn("f", { events: EVENTS, limit: NAT }, NAT, ...body)).problems.map((p) => p.problem);
        expect(problems(set("n", nat(1)), ret(nat(1)))).toEqual(["`n` is given a new value where it isn't a local of this function"]);
        expect(problems(each("limit", EVENT, v("events")), ret(nat(1)))).toEqual(["`limit` is bound again where it already has a value"]);
        const placed = (index: string, ...body: Stmt[]): Stmt => ({ s: "each", item: "e", index, k: EVENT, list: v("events"), body, at });
        expect(["limit", "e"].map((index) => problems(placed(index), ret(nat(1))))).toEqual([["`limit` is bound again where it already has a value"], ["`e` is bound again where it already has a value"]]);
        expect(problems(placed("i", set("i", nat(9))), ret(nat(1)))).toEqual(["`i` is given a new value in the loop that counts it"]);
        expect(problems(each("e", EVENT, v("events"), ret(callOf("f", v("events"), v("limit")))), ret(nat(1)))).toEqual(["f calls itself on a value that isn't a part of the one it was given, so Bend can't see that it ends"]);
      });
    });
  });
});

describe("what the defs of a function need", () => {
  const BOOL: K = { k: "bool" };
  const NATS: K = { k: "array", item: NAT };
  const MAYBE: K = { k: "maybe", inner: NAT, style: "undefined" };
  const nat = (value: number): Value => ({ v: "lit", k: NAT, value, at });
  const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
  const set = (name: string, value: Value): Stmt => ({ s: "set", name, value, at });
  const local = (name: string, k: K, value: Value): Stmt => ({ s: "let", name, k, value, at });
  const branch = (on: string, tags: string[], ...body: Stmt[]): Stmt => ({ s: "branch", on, arms: [{ tags, body }], otherwise: [], at });
  const fn = (params: Record<string, K>, k: K, ...body: Stmt[]): HostFn => ({ id: "f", name: "f", doc: [], params: Object.entries(params).map(([name, type]) => ({ name, k: type })), ret: k, body, at });

  /** The defs of `f`, which lowers with no problem. */
  const defsOf = (f: HostFn, set: TypeSet = types): readonly BendDef[] => {
    const { defs, problems } = lowerFunctions([f], declsByName(set), (id) => id);
    expect(problems).toEqual([]);
    return defs;
  };

  /** Every name a def reads or calls that nothing binds there, as `def: name`. A name with a dot is a def of Base, of a library or of `defs`. */
  const unbound = (defs: readonly BendDef[]): readonly string[] => {
    const own = new Set(defs.map((d) => d.name));
    const inExpr = (x: Expr, bound: ReadonlySet<string>): readonly string[] => {
      if (x.t === "lit") return [];
      if (x.t === "var") return bound.has(x.name) ? [] : [x.name];
      return [...(x.t === "call" && !x.fn.includes(".") && !own.has(x.fn) && !bound.has(x.fn) ? [x.fn] : []), ...x.args.flatMap((arg) => inExpr(arg, bound))];
    };
    const inTail = (x: Tail, bound: ReadonlySet<string>): readonly string[] =>
      x.t !== "match" ? inExpr(x, bound) : [...(bound.has(x.on) ? [] : [x.on]), ...x.arms.flatMap((arm) => inTail(arm.body, new Set([...bound, ...arm.binds]))), ...(x.rest ? inTail(x.rest, bound) : [])];
    return defs.flatMap((d) => inTail(d.body, new Set(d.params.map((p) => p.name))).map((name) => `${d.name}: ${name}`));
  };

  const files = nodeFiles(process.platform);
  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
  const o = { types: "./types.bend", int: undefined, lemmas: undefined };
  /** A folder that holds the module with `defs`, and the types it imports. */
  const written = (defs: readonly BendDef[], set: TypeSet = types): string => {
    const dir = mkdtempSync(join(tmpdir(), "bend-bridge-needs-"));
    writeFileSync(join(dir, "types.bend"), emitBend(set, "types.ts"));
    writeFileSync(join(dir, "m.bend"), emitTranslatedModule(defs, "app.ts", o));
    return dir;
  };

  /** What Bend says of the claim that `f`, given `args`, is `result`: it has to compute both to the same. */
  const computes = async (f: HostFn, args: readonly Value[], result: Value, set: TypeSet = types): Promise<string> => {
    const dir = written(defsOf(f, set), set);
    const law: HostLaw = { name: "computes", doc: [], at, k: f.ret, params: [], given: [], lhs: { v: "call", fn: "f", args, at }, rhs: result };
    const { laws, problems } = lowerLaws([law], new Map([["f", { params: f.params.map((p) => p.k), ret: f.ret }]]), declsByName(set), (id) => id);
    expect(problems).toEqual([]);
    writeFileSync(join(dir, "laws.bend"), emitAttempt(laws[0]!, ["  {==}"], "./m.bend", o));
    const proved = await proveLaws(files, bend.run, join(dir, "laws.bend"));
    return proved.ok ? "proved" : proved.output;
  };

  describe("a copy of a variable keeps its value when the variable is set later", () => {
    const some = (n: number): Value => ({ v: "some", value: nat(n), k: MAYBE, at });
    const LABEL: K = { k: "ref", name: "Label" };
    const labels: TypeSet = { ...types, decls: [...types.decls.filter((d) => d.name !== "Label"), { kind: "either", name: "Label", bendName: "Label", tsExpr: "App.Label", cases: [{ is: "string", ctor: "LabelString", type: { k: "string" } }, { is: "number", ctor: "LabelNumber", type: NAT }] }] };
    const number = (n: number): Value => ({ v: "wrap", type: "Label", is: "number", value: nat(n), at });

    test("a copy of what an optional was narrowed to", async () => {
      const kept = fn({ first: MAYBE, second: MAYBE }, NAT, local("u", MAYBE, v("first")), branch("u", ["none"], ret(nat(0))), local("held", NAT, v("u")), set("u", v("second")), branch("u", ["none"], ret(nat(0))), ret(v("held")));
      expect(await computes(kept, [some(4), some(5)], nat(4))).toBe("proved");
    }, T);

    test("a copy that is read once the variable is absent", async () => {
      const kept = fn({ first: MAYBE }, NAT, local("u", MAYBE, v("first")), branch("u", ["none"], ret(nat(0))), local("held", NAT, v("u")), set("u", { v: "none", k: MAYBE, at }), ret(v("held")));
      expect(await computes(kept, [some(4)], nat(4))).toBe("proved");
    }, T);

    test("a copy of the plain value of an either", async () => {
      const kept = fn({ a: LABEL, b: LABEL }, NAT, local("u", LABEL, v("a")), branch("u", ["string"], ret(nat(0))), local("held", NAT, v("u")), set("u", v("b")), branch("u", ["string"], ret(nat(0))), ret(v("held")));
      expect(await computes(kept, [number(4), number(5)], nat(4), labels)).toBe("proved");
    }, T);

    test("a copy taken in a loop's round, before the round sets the variable", async () => {
      const rising = fn({ xs: NATS }, BOOL, local("u", MAYBE, { v: "none", k: MAYBE, at }), {
        s: "each", item: "x", k: NAT, list: v("xs"), at,
        body: [{ s: "branch", on: "u", arms: [{ tags: ["none"], body: [set("u", { v: "some", value: v("x"), k: MAYBE, at })] }], otherwise: [local("held", NAT, v("u")), set("u", { v: "some", value: v("x"), k: MAYBE, at }), { s: "if", cond: op("nat.gt", v("held"), v("x")), yes: [ret({ v: "lit", k: BOOL, value: false, at })], no: [], at }], at }],
      }, ret({ v: "lit", k: BOOL, value: true, at }));
      expect(await computes(rising, [{ v: "list", k: NAT, items: [nat(2), nat(1)], at }], { v: "lit", k: BOOL, value: false, at })).toBe("proved");
      expect(await computes(rising, [{ v: "list", k: NAT, items: [nat(1), nat(2), nat(2)], at }], { v: "lit", k: BOOL, value: true, at })).toBe("proved");
    }, T);
  });

  describe("a present value that is read whole keeps what it holds", () => {
    const u = v("u");
    const orC: Value = { v: "when", of: u, name: "held", some: v("held"), none: v("c"), at };
    const isTwo: Value = { v: "when", of: u, name: "two", some: op("nat.eq", v("two"), nat(2)), none: { v: "lit", k: BOOL, value: false, at }, at };
    /** Its last statement is written in each arm of the branch before it, where the case of `u` is known. */
    const afterBranch = (k: K, value: Value): HostFn => fn({ xs: NATS, u: MAYBE }, k, local("c", NAT, nat(0)), branch("u", ["some"], set("c", nat(1))), ret(value));

    const forms: Record<string, HostFn> = {
      "in the code after a loop": fn({ xs: NATS }, NAT, local("c", NAT, nat(0)), {
        s: "each", item: "a", k: NAT, list: v("xs"), at, body: [
          local("u", MAYBE, { v: "over", how: "find", list: v("xs"), item: "w", k: NAT, body: op("nat.gt", v("w"), v("a")), at }),
          branch("u", ["some"], { s: "each", item: "y", k: NAT, list: v("xs"), body: [set("c", v("y"))], at }),
          { s: "if", cond: isTwo, yes: [set("c", nat(5))], no: [], at },
        ],
      }, ret(v("c"))),
      "in some": afterBranch(BOOL, { v: "over", how: "some", list: v("xs"), item: "w", k: NAT, body: op("nat.eq", v("w"), orC), at }),
      "in map": afterBranch(NATS, { v: "over", how: "map", list: v("xs"), item: "w", k: NAT, to: NAT, body: op("nat.add", v("w"), orC), at }),
      "in toSorted": afterBranch(NATS, { v: "sort", list: v("xs"), first: "a", second: "b", k: NAT, body: op("nat.le", op("nat.add", v("a"), orC), v("b")), at }),
      "in Array.from": afterBranch(NATS, { v: "series", count: nat(3), index: "i", to: NAT, body: op("nat.add", v("i"), orC), at }),
    };

    test.each(Object.keys(forms))("%s", async (form) => {
      const defs = defsOf(forms[form]!);
      expect(unbound(defs)).toEqual([]);
      const compiled = await compileModule(files, bend.run, join(written(defs), "m.bend"));
      expect(compiled.ok ? "compiled" : compiled.output).toBe("compiled");
    }, T);
  });

  describe("code that depends on many earlier branches", () => {
    const flags = (n: number): readonly string[] => Array.from({ length: n }, (_, i) => `b${i}`);
    /** Adds 1 for each of `n` flags that is set, then again, so all that follows a branch on a flag depends on it. */
    const twice = (n: number): HostFn => {
      const adds = flags(n).map((flag) => branch(flag, ["true"], set("c", op("nat.add", v("c"), nat(1)))));
      return fn(Object.fromEntries(flags(n).map((flag) => [flag, BOOL])), NAT, local("c", NAT, nat(0)), ...adds, ...adds, ret(v("c")));
    };
    const armsIn = (x: Tail): number => (x.t === "match" ? x.arms.reduce((sum, arm) => sum + 1 + armsIn(arm.body), 0) + (x.rest ? 1 + armsIn(x.rest) : 0) : 0);
    const arms = (defs: readonly BendDef[]): number => defs.reduce((sum, d) => sum + armsIn(d.body), 0);

    test("is copied into each arm up to the limit, and is one def past it, so the output grows by the same for each branch", () => {
      // Each branch doubles the copies, so the limit is reached after `within` of them.
      const within = Math.log2(COPIES);
      const small = defsOf(twice(within));
      expect(small.some((d) => d.role === "after")).toBe(false);
      const [once, double] = [2, 4].map((times) => defsOf(twice((within + 1) * times)));
      expect(unbound(double!)).toEqual([]);
      expect(arms(double!)).toBeLessThan(arms(once!) * 2.5);
    });

    test("still gives what the function does: Bend computes it", async () => {
      expect(await computes(twice(14), flags(14).map((_, i): Value => ({ v: "lit", k: BOOL, value: i % 3 !== 0, at })), nat(18))).toBe("proved");
    }, T);

    describe("is one def past the limit too where it reads a field that only some cases have", () => {
      const names = (n: number): readonly string[] => Array.from({ length: n }, (_, i) => `s${i}`);
      const amountOf = (of: string): Value => ({ v: "field", of: v(of), field: "amountCents", at });
      /** What `f` returns for `n` payments: 0 where one was not paid, or else what `last` does. */
      const allPaid = (n: number, ...last: readonly Stmt[]): HostFn => fn(Object.fromEntries(names(n).map((name) => [name, STATE])), NAT, local("c", NAT, nat(0)), ...names(n).map((name) => branch(name, ["pending", "failed"], ret(nat(0)))), ...last);
      const total = (n: number): Value => names(n).map(amountOf).reduce((a, b) => op("nat.add", a, b));
      const forms: Record<string, (n: number) => HostFn> = {
        "with no branch of its own": (n) => allPaid(n, ret(total(n))),
        "after a branch on the same payment": (n) => allPaid(n, ...names(n).map((name) => branch(name, ["refunded"], set("c", op("nat.add", v("c"), amountOf(name))))), ret(op("nat.add", v("c"), total(n)))),
        "in a loop": (n) => allPaid(n, { s: "count", index: "i", from: nat(0), to: nat(3), at, body: [set("c", op("nat.add", v("c"), total(n)))] }, ret(v("c"))),
      };

      test.each(Object.keys(forms))("%s", async (form) => {
        const [once, double] = [14, 28].map((n) => defsOf(forms[form]!(n)));
        expect(unbound(double!)).toEqual([]);
        expect(arms(double!)).toBeLessThan(arms(once!) * 2.5);
        const compiled = await compileModule(files, bend.run, join(written(once!), "m.bend"));
        expect(compiled.ok ? "compiled" : compiled.output).toBe("compiled");
      }, T);

      test("and gives what the function does: Bend computes it", async () => {
        const n = 10;
        // Every third payment is refunded, so its amount counts twice: 55, and 1 + 4 + 7 + 10 again.
        const args = names(n).map((_, i): Value => ({ v: "make", type: STATE, tag: i % 3 === 0 ? "refunded" : "paid", fields: new Map([["amountCents", nat(i + 1)]]), at }));
        expect(await computes(forms["after a branch on the same payment"]!(n), args, nat(77))).toBe("proved");
      }, T);
    });

    describe("is one def past the limit too where each case has fields of its own", () => {
      const PAY: K = { k: "ref", name: "Pay" };
      const cents = { ts: "cents", bend: "cents", type: NAT };
      const pays: TypeSet = {
        ...types,
        decls: [...types.decls, { kind: "union", name: "Pay", bendName: "Pay", tsExpr: "App.Pay", tagKey: "status", cases: [{ tag: "pending", ctor: "PayPending", fields: [] }, { tag: "paid", ctor: "PayPaid", fields: [cents] }, { tag: "refunded", ctor: "PayRefunded", fields: [{ ts: "back", bend: "back", type: NAT }] }] }],
      };
      const names = (n: number): readonly string[] => Array.from({ length: n }, (_, i) => `p${i}`);
      const field = (of: string, name: string): Value => ({ v: "field", of: v(of), field: name, at });
      const sum = (values: readonly Value[]): Value => values.reduce((a, b) => op("nat.add", a, b));
      const sides = (on: string, tags: string[], body: Stmt[], otherwise: Stmt[]): Stmt => ({ s: "branch", on, arms: [{ tags, body }], otherwise, at });
      const params = (n: number) => Object.fromEntries(names(n).map((name) => [name, PAY]));
      /** What `last` does, once no payment is pending. */
      const settled = (n: number, ...last: readonly Stmt[]): HostFn => fn(params(n), NAT, local("c", NAT, nat(0)), ...names(n).map((name) => branch(name, ["pending"], ret(nat(0)))), ...last);
      const amount = (name: string): Value => ({ v: "cases", on: v(name), name: `${name}Case`, type: PAY, arms: [{ tags: ["paid"], value: field(`${name}Case`, "cents") }], otherwise: field(name, "back"), at });
      const forms: Record<string, (n: number) => HostFn> = {
        "read in the arms of a later branch": (n) => settled(n, ...names(n).map((name) => sides(name, ["paid"], [set("c", op("nat.add", v("c"), field(name, "cents")))], [set("c", op("nat.add", v("c"), field(name, "back")))])), ret(v("c"))),
        "read in a value chosen by case": (n) => settled(n, ret(sum(names(n).map(amount)))),
        "with a last branch that has no arm for a case that is gone": (n) => settled(n, ...names(n).map((name) => branch(name, ["refunded"], set("c", op("nat.add", v("c"), field(name, "back"))))), { s: "branch", on: "p0", arms: [{ tags: ["paid"], body: [ret(op("nat.add", v("c"), field("p0", "cents")))] }, { tags: ["refunded"], body: [ret(v("c"))] }], otherwise: [], at }),
        "with each branch in the side the one before it leaves": (n) => fn(params(n), NAT, ...names(n).reduceRight<Stmt[]>((inner, name) => [sides(name, ["paid"], [ret(field(name, "cents"))], inner)], [ret(nat(0))])),
        "with each choice in the side the one before it leaves": (n) => fn(params(n), NAT, ret(names(n).reduceRight<Value>((inner, name) => ({ v: "cases", on: v(name), name: `${name}Case`, type: PAY, arms: [{ tags: ["paid"], value: field(name, "cents") }], otherwise: inner, at }), nat(0)))),
      };

      test.each(Object.keys(forms))("%s", async (form) => {
        const [once, double] = [14, 28].map((n) => defsOf(forms[form]!(n), pays));
        expect(unbound(double!)).toEqual([]);
        expect(arms(double!)).toBeLessThan(arms(once!) * 2.5);
        expect(double!.length).toBeLessThan(28 * COPIES);
        const compiled = await compileModule(files, bend.run, join(written(once!, pays), "m.bend"));
        expect(compiled.ok ? "compiled" : compiled.output).toBe("compiled");
      }, T);

      test("and gives what the function does: Bend computes it", async () => {
        const n = 10;
        const args = names(n).map((_, i): Value => ({ v: "make", type: PAY, tag: i % 3 === 0 ? "paid" : "refunded", fields: new Map([[i % 3 === 0 ? "cents" : "back", nat(i + 1)]]), at }));
        expect(await computes(forms["read in the arms of a later branch"]!(n), args, nat(55), pays)).toBe("proved");
        expect(await computes(forms["read in a value chosen by case"]!(n), args, nat(55), pays)).toBe("proved");
        // Those refunded are 33, and the first was paid 1.
        expect(await computes(forms["with a last branch that has no arm for a case that is gone"]!(n), args, nat(34), pays)).toBe("proved");
        const pending: Value = { v: "make", type: PAY, tag: "pending", fields: new Map(), at };
        expect(await computes(forms["with a last branch that has no arm for a case that is gone"]!(n), args.with(9, pending), nat(0), pays)).toBe("proved");
        const back: Value = { v: "make", type: PAY, tag: "refunded", fields: new Map([["back", nat(9)]]), at };
        expect(await computes(forms["with each branch in the side the one before it leaves"]!(n), names(n).map((_, i) => (i === 8 ? args[0]! : back)), nat(1), pays)).toBe("proved");
      }, T);
    });

    test("an arm stands in only for a case that no path brings, also one that a round of a loop sets", async () => {
      const state = (tag: string, fields: Record<string, Value> = {}): Value => ({ v: "make", type: STATE, tag, fields: new Map(Object.entries(fields)), at });
      const last = fn({ xs: NATS }, NAT, local("u", STATE, state("paid", { amountCents: nat(1) })), { s: "each", item: "x", k: NAT, list: v("xs"), body: [set("u", state("pending"))], at }, { s: "branch", on: "u", arms: [{ tags: ["paid"], body: [ret(nat(1))] }, { tags: ["pending"], body: [ret(nat(2))] }], otherwise: [], at });
      const list = (...items: Value[]): Value => ({ v: "list", k: NAT, items, at });
      expect(await computes(last, [list(nat(5))], nat(2))).toBe("proved");
      expect(await computes(last, [list()], nat(1))).toBe("proved");
      // With nothing known of it, a case with no arm is a path with no return.
      const any = fn({ u: STATE }, NAT, branch("u", ["paid"], ret(nat(1))));
      expect(lowerFunctions([any], decls, (id) => id).problems).toHaveLength(3);
    }, T);

    test("is refused with the reason where it calls the function itself, which no def of its own can", () => {
      const CHAIN: K = { k: "ref", name: "Chain" };
      const chains: TypeSet = { ...types, decls: [...types.decls, { kind: "union", name: "Chain", bendName: "Chain", tsExpr: "App.Chain", tagKey: "k", cases: [{ tag: "end", ctor: "ChainEnd", fields: [] }, { tag: "more", ctor: "ChainMore", fields: [{ ts: "next", bend: "next", type: CHAIN }] }] }] };
      const calls = (n: number): HostFn => {
        const looks = flags(n).map((flag) => branch(flag, ["true"]));
        const again: Value = { v: "call", fn: "f", args: [...flags(n).map((flag) => v(flag)), { v: "field", of: v("chain"), field: "next", at }], at };
        return fn({ ...Object.fromEntries(flags(n).map((flag) => [flag, BOOL])), chain: CHAIN }, NAT, ...looks, ...looks, branch("chain", ["more"], ret(again)), ret(nat(0)));
      };
      const problemsOf = (n: number) => lowerFunctions([calls(n)], declsByName(chains), (id) => id).problems.map((p) => p.problem);
      expect(problemsOf(3)).toEqual([]);
      expect(problemsOf(14)).toEqual(["f calls itself after a branch that Bend needs in a function of its own"]);
    });
  });
});
