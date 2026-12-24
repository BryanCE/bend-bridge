// The naming pass: host IR in, block form out. What it makes is written out as text here, and run beside the host IR it was made from.
import { describe, expect, test } from "bun:test";
import { eachInside, type Exp, type Rounds, type Term } from "../../src/compiler/block.ts";
import { faultsIn } from "../../src/compiler/check.ts";
import { NO_RETURN } from "../../src/compiler/know.ts";
import { nameProgram } from "../../src/compiler/name.ts";
import type { Types } from "../../src/compiler/pass.ts";
import { blockProgram } from "../../src/compiler/run.ts";
import type { HostFn, HostLaw, Stmt, Value } from "../../src/host-ir.ts";
import type { Decl, Field, K } from "../../src/ir.ts";
import { threw, withOutcomes } from "../../src/outcomes.ts";
import { hostProgram } from "../../src/run-host.ts";
import { at, BOOL, decls as paymentDecls, field, fnOf, label, LABEL, lit, local, make, MAYBE_NAT, NAT, NATS, of, op, ref, ret, set, STATE, STRING, v, when } from "../search/fixtures.ts";

// --- types ---------------------------------------------------------------------

const PAY = ref("Pay");
const MARK = ref("Mark");
const CELL = ref("Cell");
const SUM = ref("Sum");
const nat = (ts: string): Field => ({ ts, bend: ts, type: NAT });
const own: readonly Decl[] = [
  { kind: "union", name: "Pay", bendName: "Pay", tsExpr: "App.Pay", tagKey: "status", cases: [{ tag: "paid", ctor: "PayPaid", fields: [nat("cents"), nat("fee")] }, { tag: "refunded", ctor: "PayRefunded", fields: [nat("fee"), nat("cents")] }, { tag: "free", ctor: "PayFree", fields: [] }, { tag: "void", ctor: "PayVoid", fields: [] }] },
  { kind: "enum", name: "Mark", bendName: "Mark", tsExpr: "App.Mark", values: [{ value: "x", ctor: "X" }, { value: "y", ctor: "Y" }] },
  { kind: "either", name: "Cell", bendName: "Cell", tsExpr: "App.Cell", cases: [{ is: "string", ctor: "CellString", type: STRING }, { is: "number", ctor: "CellNumber", type: NAT }, { is: "boolean", ctor: "CellBoolean", type: BOOL }] },
  { kind: "union", name: "Sum", bendName: "Sum", tsExpr: "App.Sum", tagKey: "outcome", cases: [{ tag: "threw", ctor: "SumThrew", fields: [] }, { tag: "returned", ctor: "SumReturned", fields: [nat("value")] }] },
];
const decls: ReadonlyMap<string, Decl> = new Map([...paymentDecls, ...own.map((d) => [d.name, d] as const)]);
const typesOf = (fns: readonly HostFn[]): Types => ({ decls, fns: new Map(fns.map((fn) => [fn.id, { params: fn.params.map((p) => p.k), ret: fn.ret }])) });

// --- values and statements -----------------------------------------------------

const n = (value: number): Value => lit(NAT, value);
const add = (first: Value, ...others: readonly Value[]): Value => others.reduce<Value>((sum, x) => op("nat.add", sum, x), first);
const text = (value: string): Value => ({ v: "lit", k: STRING, value, at });
const none: Value = { v: "none", k: MAYBE_NAT, at };
const some = (value: Value): Value => ({ v: "some", value, k: MAYBE_NAT, at });
const pick = (cond: Value, yes: Value, no: Value): Value => ({ v: "pick", cond, yes, no, at });
const is = (value: Value, type: K, ...tags: string[]): Value => ({ v: "is", of: value, type, tags, at });
const cases = (on: Value, type: K, name: string, arms: Record<string, Value>, otherwise: Value): Value => ({ v: "cases", on, name, type, arms: Object.entries(arms).map(([tags, value]) => ({ tags: tags.split(" "), value })), otherwise, at });
/** A branch on `on`, with an arm for each key of `arms`: its tags, with a space between them. */
const branch = (on: string, arms: Record<string, Stmt[]>, otherwise: Stmt[] = []): Stmt => ({ s: "branch", on, arms: Object.entries(arms).map(([tags, body]) => ({ tags: tags.split(" "), body })), otherwise, at });
const iff = (cond: Value, yes: Stmt[], no: Stmt[] = []): Stmt => ({ s: "if", cond, yes, no, at });
const each = (item: string, list: string, ...body: Stmt[]): Stmt => ({ s: "each", item, k: NAT, list: v(list), body, at });
const count = (index: string, to: Value, ...body: Stmt[]): Stmt => ({ s: "count", index, from: n(0), to, body, at });
const next: Stmt = { s: "continue", at };
const leave: Stmt = { s: "break", at };

// --- block form as text ----------------------------------------------------------

const indented = (lines: readonly string[]): readonly string[] => lines.map((line) => `  ${line}`);

const exp = (e: Exp): string => {
  const all = (es: readonly Exp[]): string => es.map(exp).join(", ");
  switch (e.e) {
    case "name": return e.name;
    case "lit": return JSON.stringify(e.value);
    case "op": return `${e.op}(${all(e.args)})`;
    case "call": return `${e.fn.split("#").at(-1) ?? ""}(${all(e.args)})`;
    case "make": return `${e.tag ?? ""}{${[...e.fields].map(([name, x]) => `${name}: ${exp(x)}`).join(", ")}}`;
    case "field": return `${exp(e.of)}.${e.field}`;
    case "none": return "none";
    case "some": return `some(${exp(e.value)})`;
    case "do": return `do { ${code(e.body)} }`;
    case "over": return `${e.how}(${exp(e.list)}, ${[e.item, ...(e.index ? [e.index] : [])].map((x) => x.name).join(", ")} => ${code(e.body)})`;
    case "list":
    case "join":
    case "count":
    case "sort":
    case "series":
    case "reverse":
    case "flat":
    case "item":
    case "slice":
    case "lookup":
    case "entries":
    case "listing": return e.e;
  }
};

/** `t` on one line. */
const code = (t: Term): string => linesOf(t).map((line) => line.trim()).join("; ");

const roundsText = (r: Rounds): string => (r.by === "items" ? `${[r.item, ...(r.index ? [r.index] : [])].map((x) => x.name).join(", ")} of ${exp(r.list)}` : `${r.index.name} from ${exp(r.from)} to ${exp(r.to)}`);

const linesOf = (t: Term): readonly string[] => {
  switch (t.t) {
    case "return": return [`return ${exp(t.value)}`];
    case "let": return [`let ${t.binder.name} = ${exp(t.value)}`, ...linesOf(t.body)];
    case "jump": return [`jump ${t.to}(${t.args.map(exp).join(", ")})`];
    case "stop": return [`stop: ${t.why}`];
    case "match": return [`match ${exp(t.on)}`, ...t.arms.flatMap((arm) => {
      const head = `  ${arm.tag}${arm.as ? ` ${arm.as.name}` : ""}:`;
      const body = linesOf(arm.body);
      return body.length === 1 ? [`${head} ${body.join("")}`] : [head, ...indented(indented(body))];
    })];
    case "block": return [`block ${t.label}`, ...indented(linesOf(t.start)), `${t.label}(${t.params.map((p) => p.name).join(", ")}):`, ...linesOf(t.body)];
    case "loop": return [`loop ${t.label}(${t.params.map((p, i) => `${p.name} = ${exp(t.init[i]!)}`).join(", ")}) over ${roundsText(t.rounds)}`, ...indented(linesOf(t.body)), "done:", ...linesOf(t.done)];
  }
};

/** How many values and terms there are in `x`, itself included. */
const sizeOf = (x: Exp | Term): number => {
  let size = 1;
  eachInside(x, { exp: (e) => { size += sizeOf(e); }, term: (t) => { size += sizeOf(t); } });
  return size;
};

// --- naming, checked and run -------------------------------------------------------

/** Whether `fault` is a field read from the whole value, after paths of several cases came together. Which cases it can be there is for the pass after this one to say. */
const isLeftToKnow = (fault: string): boolean => fault.includes("not every case it can be has that field");

/** The body of `fn` in block form, once it keeps the rules of block form and gives what the host IR gives for each of `inputs`. It may call `others`. */
const named = (fn: HostFn, inputs: readonly (readonly unknown[])[] = [], others: readonly HostFn[] = []): Term => {
  const fns = [...others, fn];
  const types = typesOf(fns);
  const { result, problems } = nameProgram(fns, [], types);
  expect(problems).toEqual([]);
  expect(faultsIn(result, types).filter((fault) => !isLeftToKnow(fault))).toEqual([]);
  const host = hostProgram(new Map(fns.map((f) => [f.id, f])), decls);
  const block = blockProgram(result, types);
  for (const args of inputs) {
    const expected = host.run(fn.id, args);
    expect(expected.kind).toBe("value");
    expect(block.run(fn.id, args)).toEqual(expected);
  }
  return result.fns.at(-1)!.body;
};
const shown = (fn: HostFn, ...inputs: (readonly unknown[])[]): readonly string[] => linesOf(named(fn, inputs));

/** What `fn` gives for `args`, in block form as in host IR. */
const answer = (fn: HostFn, ...args: unknown[]): unknown => {
  named(fn, [args]);
  const run = hostProgram(new Map([[fn.id, fn]]), decls).run(fn.id, args);
  return run.kind === "value" ? run.value : run;
};

const problemsOf = (...body: Stmt[]): readonly string[] => {
  const fn = fnOf("f", { n: NAT, state: STATE }, NAT, ...body);
  return nameProgram([fn], [], typesOf([fn])).problems.map((p) => p.problem);
};

const PENDING = { status: "pending" };
const PAID = { status: "paid", amountCents: 7 };
const REFUNDED = { status: "refunded", amountCents: 9 };
const FAILED = { status: "failed" };

describe("copies and sets", () => {
  test("neither a copy nor a set of a plain variable adds code, and a copy keeps the value it was given", () => {
    const kept = fnOf("kept", { a: NAT, b: NAT }, NAT, local("u", NAT, v("a")), local("held", NAT, v("u")), set("u", v("b")), ret(op("nat.sub", v("held"), v("u"))));
    expect(shown(kept, [5, 3])).toEqual(["return nat.sub(a, b)"]);
  });

  test("any other value is held by a name of its own, which starts with the source's", () => {
    const twice = fnOf("twice", { a: NAT }, NAT, local("t", NAT, add(v("a"), n(1))), set("t", add(v("t"), v("t"))), ret(v("t")));
    expect(shown(twice, [2])).toEqual(["let t = nat.add(a, 1)", "let t.2 = nat.add(t, t)", "return t.2"]);
  });

  test("each node keeps its place in the source", () => {
    const fn = fnOf("f", { xs: NATS }, NAT, { ...each("x", "xs", { s: "break", at: "a.ts:3" }), at: "a.ts:2" }, { ...ret(n(1)), at: "a.ts:4" });
    const block = named(fn);
    const loop = block.t === "block" ? block.start : block;
    expect([block.at, loop.at, loop.t === "loop" ? loop.body.at : undefined, block.t === "block" ? block.body.at : undefined]).toEqual(["a.ts:2", "a.ts:2", "a.ts:3", "a.ts:4"]);
  });
});

describe("branches", () => {
  test("the inner value of an optional is the arm's name, in the arm and after a branch that only it goes on from", () => {
    const kept = fnOf("kept", { first: MAYBE_NAT, second: MAYBE_NAT }, NAT, local("u", MAYBE_NAT, v("first")), branch("u", { none: [ret(n(0))] }), local("held", NAT, v("u")), set("u", v("second")), branch("u", { none: [ret(n(0))] }), ret(v("held")));
    expect(shown(kept, [4, 5], [undefined, 5], [4, undefined])).toEqual([
      "match first",
      "  none: return 0",
      "  some u:",
      "    match second",
      "      none: return 0",
      "      some u.2: return u",
    ]);
  });

  test("what an `if` shows inside it says nothing after it, though one side alone goes on", () => {
    const f = fnOf("f", { c: BOOL, u: MAYBE_NAT }, NAT, iff(v("c"), [branch("u", { none: [ret(n(0))] })], [ret(n(1))]), ret(when(v("u"), "it", v("it"), n(5))));
    expect(shown(f, [true, 3], [true, undefined], [false, 3])).toEqual([
      "match c",
      "  true:",
      "    match u",
      "      none: return 0",
      "      some u.2:",
      "        match u",
      "          none: return 5",
      "          some it: return it",
      "  false: return 1",
    ]);
  });

  test("an `either` is its plain value once one case is left, over several branches", () => {
    const f = fnOf("f", { x: CELL }, NAT, branch("x", { string: [ret(n(1))] }), branch("x", { number: [ret(v("x"))] }), ret(pick(v("x"), n(3), n(4))));
    expect(shown(f, ["a"], [9], [true], [false])).toEqual([
      "block after",
      "  match x",
      "    string x.2: return 1",
      "    number x.3: jump after()",
      "    boolean x.4: jump after()",
      "after():",
      "match x",
      "  string x.5: stop: `x` can't be \"string\" here",
      "  number x.6: return x.6",
      "  boolean x.7:",
      "    match x.7",
      "      true: return 3",
      "      false: return 4",
    ]);
  });

  test("every variable that holds a union's value is seen as the case the branch found", () => {
    const f = fnOf("f", { state: STATE }, NAT, local("other", STATE, v("state")), branch("state", { paid: [ret(field("other", "amountCents"))] }), ret(n(0)));
    expect(shown(f, [PAID], [REFUNDED])).toContain("    paid state.3: return state.3.amountCents");
  });

  test("statements that several cases share are written once, in a block", () => {
    const f = fnOf("f", { state: STATE, n: NAT }, NAT, local("t", NAT, n(0)), branch("state", { "paid refunded": [set("t", add(v("n"), n(1)))] }), ret(v("t")));
    expect(shown(f, [PAID, 2], [REFUNDED, 2], [PENDING, 2], [FAILED, 2])).toEqual([
      "let t = 0",
      "block after",
      "  block shared",
      "    match state",
      "      pending state.2: jump after(t)",
      "      paid state.3: jump shared()",
      "      refunded state.4: jump shared()",
      "      failed state.5: jump after(t)",
      "  shared():",
      "  let t.2 = nat.add(n, 1)",
      "  jump after(t.2)",
      "after(t.3):",
      "return t.3",
    ]);
  });

  test("a plain return that several cases share is written in each", () => {
    const f = fnOf("f", { state: STATE }, STATE, branch("state", { pending: [ret(make(STATE, "failed"))] }, [ret(v("state"))]));
    expect(shown(f, [PENDING], [PAID], [REFUNDED], [FAILED])).toEqual([
      "match state",
      "  pending state.2: return failed{}",
      "  paid state.3: return state.3",
      "  refunded state.4: return state.4",
      "  failed state.5: return state.5",
    ]);
  });

  test("the block after a branch has no parameter for a variable that is the same on each path, or that nothing reads", () => {
    const f = fnOf("f", { c: BOOL, a: NAT }, NAT, local("same", NAT, n(1)), local("unread", NAT, n(2)), iff(v("c"), [set("same", v("a"))], [set("same", v("a")), set("unread", v("a"))]), ret(v("same")));
    expect(shown(f, [true, 4], [false, 4])).toEqual([
      "let same = 1",
      "let unread = 2",
      "block after",
      "  match c",
      "    true: jump after()",
      "    false: jump after()",
      "after():",
      "return a",
    ]);
  });

  test("the end of the function is a `stop`", () => {
    expect(shown(fnOf("f", { c: BOOL }, NAT, iff(v("c"), [ret(n(1))])), [true])).toEqual(["match c", "  true: return 1", `  false: stop: ${NO_RETURN}`]);
  });
});

describe("loops", () => {
  test("`continue` goes to the loop, and `break` to a block around it", () => {
    const f = fnOf("f", { xs: NATS, limit: NAT }, NAT, local("t", NAT, n(0)), each("x", "xs", iff(op("nat.eq", v("x"), n(0)), [next]), iff(op("nat.gt", v("t"), v("limit")), [leave]), set("t", add(v("t"), v("x")))), ret(v("t")));
    expect(shown(f, [[], 5], [[1, 0, 2], 5], [[4, 4, 4, 4], 5])).toEqual([
      "let t = 0",
      "block after",
      "  loop round(t.2 = t) over x of xs",
      "    match nat.eq(x, 0)",
      "      true: jump round(t.2)",
      "      false:",
      "        match nat.gt(t.2, limit)",
      "          true: jump after(t.2)",
      "          false:",
      "            let t.3 = nat.add(t.2, x)",
      "            jump round(t.3)",
      "  done:",
      "  jump after(t.2)",
      "after(t.4):",
      "return t.4",
    ]);
  });

  test("a variable that no later round and nothing after the loop reads is no parameter", () => {
    const f = fnOf("f", { xs: NATS }, NAT, local("last", NAT, n(0)), local("sum", NAT, n(0)), each("x", "xs", set("last", add(v("x"), n(1))), set("sum", add(v("sum"), v("last")))), ret(v("sum")));
    expect(shown(f, [[]], [[1, 2]])).toEqual([
      "let last = 0",
      "let sum = 0",
      "loop round(sum.2 = sum) over x of xs",
      "  let last.3 = nat.add(x, 1)",
      "  let sum.3 = nat.add(sum.2, last.3)",
      "  jump round(sum.3)",
      "done:",
      "return sum.2",
    ]);
  });

  test("a counted loop, and a list's position only where it is read", () => {
    const sums = (added: Value): HostFn => fnOf("f", { xs: NATS }, NAT, local("t", NAT, n(0)), { s: "each", item: "x", index: "i", k: NAT, list: v("xs"), body: [set("t", add(v("t"), added))], at }, ret(v("t")));
    expect(shown(sums(v("i")), [[5, 5, 5]])).toContain("loop round(t.2 = t) over x, i of xs");
    expect(shown(sums(v("x")), [[5, 5, 5]])).toContain("loop round(t.2 = t) over x of xs");
    const counted = fnOf("f", { n: NAT }, NAT, local("t", NAT, n(0)), count("i", v("n"), set("t", add(v("t"), v("i")))), ret(v("t")));
    expect(shown(counted, [0], [4])).toContain("loop round(t.2 = t) over i from 0 to n");
  });

  // export function firstPast(steps: number[], from: number | undefined, limit: number): number {
  //   let at = from; if (at === undefined) return 0; const start = at;
  //   for (const step of steps) { if (at > limit) return start; at += step; }
  //   return at; }
  // The loop sets `at`, so in host IR it is optional again in the loop and after it, and is tested there.
  test("firstPast, the function of docs/research/compiler-techniques.md", () => {
    const present = branch("at", { none: [ret(n(0))] });
    const firstPast = fnOf("firstPast", { steps: NATS, from: MAYBE_NAT, limit: NAT }, NAT,
      local("at", MAYBE_NAT, v("from")), present, local("start", NAT, v("at")),
      each("step", "steps", present, iff(op("nat.gt", v("at"), v("limit")), [ret(v("start"))]), set("at", some(add(v("at"), v("step"))))),
      present, ret(v("at")));
    expect(answer(firstPast, [5, 9], 4, 8)).toBe(4);
    expect(shown(firstPast, [[1, 1], 4, 8], [[1], undefined, 8])).toEqual([
      "match from",
      "  none: return 0",
      "  some at:",
      "    loop round(at.2 = from) over step of steps",
      "      match at.2",
      "        none: return 0",
      "        some at.3:",
      "          match nat.gt(at.3, limit)",
      "            true: return at",
      "            false:",
      "              let at.4 = some(nat.add(at.3, step))",
      "              jump round(at.4)",
      "    done:",
      "    match at.2",
      "      none: return 0",
      "      some at.5: return at.5",
    ]);
  });
});

describe("values that are chosen", () => {
  test("a chosen value is a `do`, and a returned one is the code of it", () => {
    const f = fnOf("f", { c: BOOL }, NAT, local("t", NAT, pick(v("c"), n(1), n(2))), ret(pick(v("c"), v("t"), n(3))));
    expect(shown(f, [true], [false])).toEqual(["let t = do { match c; true: return 1; false: return 2 }", "match c", "  true: return t", "  false: return 3"]);
  });

  test("a test of a tag matches and gives a bool", () => {
    const f = fnOf("f", { state: STATE }, BOOL, local("isDone", BOOL, is(v("state"), STATE, "refunded", "failed")), ret(v("isDone")));
    expect(shown(f, [PAID], [FAILED])).toEqual(["let isDone = do { match state; pending state.2: return false; paid state.3: return false; refunded state.4: return true; failed state.5: return true }", "return isDone"]);
  });

  test("`&&` computes both sides where the second always has an answer, and else only what the host does", () => {
    const both = (second: Value): HostFn => fnOf("f", { a: NAT, b: NAT }, BOOL, ret(op("bool.and", op("nat.gt", v("a"), v("b")), second)));
    expect(shown(both(op("nat.gt", v("b"), n(1))), [3, 2], [1, 2])).toEqual(["return bool.and(nat.gt(a, b), nat.gt(b, 1))"]);
    expect(shown(both(op("nat.gt", op("nat.sub", v("a"), v("b")), n(1))), [5, 2], [1, 2])).toEqual(["return do { match nat.gt(a, b); true: return nat.gt(nat.sub(a, b), 1); false: return false }"]);
  });

  test("a value known to be of a case outside is known inside", () => {
    const f = fnOf("f", { state: STATE }, NAT, branch("state", { paid: [local("t", NAT, cases(v("state"), STATE, "it", { paid: field("it", "amountCents") }, n(0))), ret(v("t"))] }), ret(n(1)));
    expect(shown(f, [PAID], [REFUNDED]).join("\n")).toContain("let t = do { match state.3; pending it: stop: `it` can't be \"pending\" here; paid it.2: return it.2.amountCents;");
  });

  test("a value that is opened is computed once, and code that its cases share is one block", () => {
    const f = fnOf("f", { a: STATE, b: STATE, c: BOOL }, NAT, ret(cases(pick(v("c"), v("a"), v("b")), STATE, "it", { "paid refunded": add(field("it", "amountCents"), n(1)) }, n(0))));
    expect(shown(f, [PAID, PENDING, true], [PAID, REFUNDED, false], [PAID, PENDING, false])).toEqual([
      "let it = do { match c; true: return a; false: return b }",
      "block shared",
      "  match it",
      "    pending it.2: return 0",
      "    paid it.3: jump shared()",
      "    refunded it.4: jump shared()",
      "    failed it.5: return 0",
      "shared():",
      "return nat.add(it.amountCents, 1)",
    ]);
  });

  test("a fold is a loop, and a local inside a value is a name", () => {
    const sum: Value = { v: "over", how: "fold", list: v("xs"), item: "x", k: NAT, acc: "acc", init: n(0), to: NAT, body: { v: "bind", name: "y", k: NAT, value: add(v("x"), n(1)), body: add(v("acc"), v("y"), v("y")), at }, at };
    expect(shown(fnOf("f", { xs: NATS }, NAT, ret(sum)), [[]], [[1, 2]])).toEqual([
      "loop round(acc = 0) over x of xs",
      "  jump round(do { let y = nat.add(x, 1); return nat.add(nat.add(acc, y), y) })",
      "done:",
      "return acc",
    ]);
  });

  test("the body of a list's value is code of its own", () => {
    const list: Value = { v: "over", how: "map", list: v("xs"), item: "x", k: NAT, to: NAT, body: pick(op("nat.gt", v("x"), v("n")), v("x"), n(0)), at };
    expect(shown(fnOf("f", { xs: NATS, n: NAT }, NATS, ret(list)), [[1, 5], 3])).toEqual(["return map(xs, x => match nat.gt(x, n); true: return x; false: return 0)"]);
  });
});

describe("laws and problems", () => {
  test("a law's conditions and sides see its parameters, and no name is bound twice in it", () => {
    const side = when(v("u"), "it", v("it"), n(0));
    const law: HostLaw = { name: "same", doc: [], at, k: NAT, params: [{ name: "u", k: MAYBE_NAT }], given: [is(v("u"), MAYBE_NAT, "some")], lhs: side, rhs: side };
    const { result, problems } = nameProgram([], [law], typesOf([]));
    expect(problems).toEqual([]);
    expect(faultsIn(result, typesOf([]))).toEqual([]);
    expect(result.laws.map(({ given, lhs, rhs }) => [...given, lhs, rhs].map(exp))).toEqual([[
      "do { match u; none: return false; some u.2: return true }",
      "do { match u; none: return 0; some it: return it }",
      "do { match u; none: return 0; some it.2: return it.2 }",
    ]]);
  });

  test("what the source says that has no place in block form is a problem, once", () => {
    expect(problemsOf(ret(field("gone", "x")))).toEqual(["`gone` isn't a parameter or local of this function"]);
    expect(problemsOf(set("gone", n(1)), ret(n(1)))).toEqual(["`gone` is given a new value where it isn't a local of this function"]);
    expect(problemsOf(leave, ret(n(1)))).toEqual(["a `break` is outside a loop"]);
    expect(problemsOf(branch("state", { lost: [ret(n(1))] }), ret(n(1)))).toEqual(["the value tested here has no case \"lost\""]);
    expect(problemsOf(branch("n", { some: [ret(n(1))] }), ret(n(1)))).toHaveLength(1);
    expect(problemsOf(local("n", NAT, n(1)), ret(v("n")))).toEqual(["`n` is bound again where it already has a value"]);
    expect(problemsOf(ret({ v: "call", fn: "gone", args: [], at }))).toEqual(["`gone` isn't a function that is translated"]);
  });
});

/** The rare input of the cases: true where `n` is 123456 alone. */
const isRare = op("nat.eq", add(v("n"), n(111111)), n(234567));

describe("the held cases of cases/ts", () => {
  test("held-in-loop", () => {
    const rising = fnOf("rising", { xs: NATS }, BOOL, local("prev", MAYBE_NAT, none),
      each("x", "xs", branch("prev", { some: [local("before", NAT, v("prev")), set("prev", some(v("x"))), iff(op("nat.gt", v("before"), v("x")), [ret(lit(BOOL, false))])] }, [set("prev", some(v("x")))])),
      ret(lit(BOOL, true)));
    expect([[], [2, 1], [1, 2, 2]].map((xs) => answer(rising, xs))).toEqual([true, false, true]);
    expect(shown(rising)).toEqual([
      "let prev = none",
      "loop round(prev.2 = prev) over x of xs",
      "  block after",
      "    match prev.2",
      "      none:",
      "        let prev.5 = some(x)",
      "        jump after(prev.5)",
      "      some prev.3:",
      "        let prev.4 = some(x)",
      "        match nat.gt(prev.3, x)",
      "          true: return false",
      "          false: jump after(prev.4)",
      "  after(prev.6):",
      "  jump round(prev.6)",
      "done:",
      "return true",
    ]);
  });

  test("held-plain-union", () => {
    const picked = fnOf("picked", { a: LABEL, b: LABEL, n: NAT }, STRING, local("v", LABEL, v("a")), branch("v", { number: [ret(text(""))] }), local("s", STRING, v("v")), set("v", v("b")), branch("v", { number: [ret(text(""))] }), ret(pick(isRare, v("s"), v("v"))));
    expect([["x", "y", 1], ["x", "y", 123456], [3, "y", 1], ["x", 3, 1]].map((args) => answer(picked, ...args))).toEqual(["y", "x", "", ""]);
  });

  test("the plain value of an `either`, made an `either` again", () => {
    const f = fnOf("f", { a: LABEL }, LABEL, branch("a", { number: [ret(label("string", text("")))] }), ret(label("string", v("a"))));
    expect(shown(f, ["x"], [3])).toEqual(["match a", "  string a.2: return string{value: a.2}", "  number a.3: return string{value: \"\"}"]);
  });

  test("held-then-cleared", () => {
    const joined = fnOf("joined", { first: MAYBE_NAT, second: MAYBE_NAT }, NAT, local("u", MAYBE_NAT, v("first")), branch("u", { none: [ret(n(0))] }), local("held", NAT, v("u")), set("u", v("second")), ret(add(v("held"), when(v("u"), "it", v("it"), n(0)))));
    expect([answer(joined, 4, undefined), answer(joined, 4, 5), answer(joined, undefined, 5)]).toEqual([4, 9, 0]);
    expect(shown(joined)).toEqual(["match first", "  none: return 0", "  some u: return nat.add(u, do { match second; none: return 0; some it: return it })"]);
  });

  // held-then-set is the first test of the branches above.
  test("held-then-set-rare", () => {
    const replaced = fnOf("replaced", { first: MAYBE_NAT, second: MAYBE_NAT, n: NAT }, NAT, local("u", MAYBE_NAT, v("first")), branch("u", { none: [ret(n(0))] }), local("held", NAT, v("u")), set("u", v("second")), branch("u", { none: [ret(n(0))] }), ret(pick(isRare, v("held"), v("u"))));
    expect([answer(replaced, 1, 2, 3), answer(replaced, 1, 2, 123456)]).toEqual([2, 1]);
  });
});

const paid = (cents: number, fee = 0): unknown => ({ status: "paid", cents, fee });
const refunded = (cents: number, fee = 0): unknown => ({ status: "refunded", fee, cents });
const FREE = { status: "free" };
const VOID = { status: "void" };
/** `many` names of parameters. */
const letters = (many: number): readonly string[] => Array.from({ length: many }, (_, i) => `p${i}`);
const params = (names: readonly string[], k: K): Record<string, K> => Object.fromEntries(names.map((name) => [name, k]));
const plus = (name: string, value: Value): Stmt => set(name, add(v(name), value));
const total = (parts: readonly Value[]): Value => add(n(0), ...parts);

/** Expects the code for 2, 4 and 6 of something to grow by as much each time. */
const growsEvenly = (make: (many: number) => HostFn): void => {
  const [two = 0, four = 0, six = 0] = [2, 4, 6].map((many) => sizeOf(named(make(many))));
  expect(six - four).toBe(four - two);
};

describe("the shared cases of cases/ts", () => {
  test("shared-fields: what follows sixteen branches is written once", () => {
    const fields = (many: number): HostFn => {
      const names = letters(many);
      return fnOf("total", params(names, PAY), NAT, ...names.flatMap((p, i) => [branch(p, { free: [ret(n(i + 1))] }), branch(p, { void: [ret(n(i + 11))] })]), ret(total(names.map((p, i) => op("nat.mul", field(p, i % 2 ? "fee" : "cents"), n(i + 1))))));
    };
    const all = letters(8).map((_, i) => (i % 2 ? refunded(100, i) : paid(i, 100)));
    // 0*1 + 1*2 + 2*3 + 3*4 + 4*5 + 5*6 + 6*7 + 7*8 = 168
    expect(answer(fields(8), ...all)).toBe(168);
    expect(answer(fields(8), ...all.with(5, VOID))).toBe(16);
    expect(answer(fields(8), ...all.with(2, FREE))).toBe(3);
    growsEvenly(fields);
  });

  test("shared-in-loop: the shared code goes on to the next round, the end of the loop or out of it", () => {
    const flags = ["a", "b", "c", "d", "e", "f", "g"];
    const rounds = fnOf("rounds", { ns: NATS, ...params(flags, BOOL) }, NAT, local("t", NAT, n(0)), each("n", "ns",
      ...flags.map((x) => iff(v(x), [plus("t", n(1))], [plus("t", n(2))])),
      ...flags.map((x) => iff(v(x), [plus("t", v("n"))], x === "b" ? [iff(op("nat.eq", v("n"), n(6)), [next])] : [])),
      iff(op("nat.gt", v("t"), n(40)), [leave])), ret(v("t")));
    expect(answer(rounds, [5, 6, 7, 8], true, false, true, false, true, false, true)).toBe(84);
    expect(answer(rounds, [], true, false, true, false, true, false, true)).toBe(0);
  });

  test("shared-left-by-path: one path leaves the variable as another case", () => {
    const flags = letters(7);
    const amount = (p: string): Stmt => branch(p, { "paid refunded": [plus("t", field(p, "cents"))] });
    const f = fnOf("total", { a: PAY, ...params(flags, BOOL) }, NAT, branch("a", { free: [ret(n(1000))] }), local("cur", PAY, v("a")), local("t", NAT, n(0)),
      ...flags.map((x, i) => iff(v(x), [plus("t", n(1))], [i === 6 ? set("cur", make(PAY, "free")) : plus("t", n(2))])),
      ...flags.map((x) => iff(v(x), [plus("t", n(10))])),
      amount("a"), amount("cur"), ret(v("t")));
    expect(answer(f, refunded(100), true, false, true, false, true, false, true)).toBe(250);
    expect(answer(f, paid(100), true, false, true, false, true, false, false)).toBe(139);
    expect(answer(f, FREE, true, true, true, true, true, true, true)).toBe(1000);
  });

  test("shared-optional: a value is opened again in code that paths where it is absent share", () => {
    const optionals = (many: number): HostFn => {
      const names = letters(many);
      return fnOf("total", params(names, MAYBE_NAT), NAT, local("sum", NAT, n(0)),
        ...names.map((p) => branch(p, { some: [plus("sum", v(p))] }, [plus("sum", n(1))])),
        ...names.map((p) => branch(p, { none: [plus("sum", n(10))] }, [iff(op("nat.gt", v(p), n(3)), [plus("sum", v(p))])])),
        ret(v("sum")));
    };
    expect(answer(optionals(7), 1, undefined, 3, undefined, 5, undefined, 7)).toBe(61);
    growsEvenly(optionals);
  });

  test("shared-rare-set: the case that is set on one rare path is still there", () => {
    const f = fnOf("total", { a: PAY, c: BOOL, n: NAT }, NAT, branch("a", { free: [ret(n(0))] }), local("cur", PAY, v("a")), local("t", NAT, n(0)), iff(v("c"), [plus("t", n(1))], [plus("t", n(2))]), iff(op("nat.eq", v("t"), n(1000)), [ret(n(0))]), iff(isRare, [set("cur", make(PAY, "free"))]), branch("cur", { "paid refunded void": [ret(n(0))], free: [ret(n(5))] }));
    expect([answer(f, paid(1), true, 1), answer(f, paid(1), true, 123456)]).toEqual([0, 5]);
  });

  test("shared-set-union: the shared code reads what its own path left", () => {
    const names = ["a", "b", "c", "d", "e", "f", "g"];
    const f = fnOf("total", params([...names, "next"], PAY), NAT, local("cur", PAY, v("a")),
      ...names.slice(1).map((p) => branch(p, { paid: [set("cur", v(p))], refunded: [set("cur", v("next"))] })),
      local("sum", NAT, n(0)), ...names.map((p) => branch(p, { free: [], "paid refunded": [plus("sum", field(p, "cents"))] })),
      branch("cur", { paid: [ret(add(v("sum"), field("cur", "cents")))] }), ret(add(v("sum"), n(7))));
    expect(answer(f, FREE, paid(1), refunded(2), FREE, paid(4), FREE, refunded(16), paid(100))).toBe(123);
    expect(answer(f, FREE, paid(1), refunded(2), FREE, paid(4), FREE, FREE, paid(100))).toBe(11);
  });

  test("shared-throws: a function that can throw, and one that calls it", () => {
    const names = letters(8);
    const adds = fnOf("total", params(names, PAY), NAT, ...names.map((p) => branch(p, { "free void": [ret(threw(SUM, at))] })), ret(total(names.map((p) => field(p, "cents")))));
    const more = fnOf("more", { p: PAY }, NAT, ret(add(of(adds, ...names.map(() => v("p"))), n(1))));
    const { fns, problems } = withOutcomes([adds, more], [], { of: () => SUM, has: (k) => k.k === "ref" && k.name === "Sum" });
    expect(problems).toEqual([]);
    const [thrower, caller] = fns;
    const all = names.map((_, i) => paid(i));
    expect(answer(thrower!, ...all)).toEqual({ outcome: "returned", value: 28 });
    expect(answer(thrower!, ...all.with(7, VOID))).toEqual({ outcome: "threw" });
    expect(linesOf(named(caller!, [[paid(2)], [FREE]], [thrower!]))).toEqual([
      `let outcome = total(${names.map(() => "p").join(", ")})`,
      "match outcome",
      "  threw outcome.2: return threw{}",
      "  returned outcome.3: return returned{value: nat.add(outcome.3.value, 1)}",
    ]);
  });
});

describe("the hang cases of cases/ts: no code is gone through twice", () => {
  test("hang-nested-choices", () => {
    const choices = (many: number): HostFn => {
      const names = letters(many);
      return fnOf("added", params(names, PAY), NAT, ret(names.reduceRight<Value>((then, p) => cases(v(p), PAY, `in_${p}`, { paid: then }, n(0)), total(names.map((p) => field(p, "cents"))))));
    };
    expect(answer(choices(22), ...letters(22).map(() => paid(1)))).toBe(22);
    expect(answer(choices(22), ...letters(22).map((_, i) => (i === 21 ? FREE : paid(1))))).toBe(0);
    growsEvenly(choices);
  });

  test("hang-nested-loops", () => {
    const DEPTH = 9;
    const marks = (i: number): readonly string[] => ["a", "b", "c", "d", "e"].map((x) => `${x}${i}`);
    const x = make(MARK, "x");
    const loop = (i: number): Stmt[] => {
      if (i === DEPTH) return [];
      const own = marks(i);
      const [first = "", ...later] = own;
      return [count(`i${i}`, n(1),
        branch(first, { x: [plus("t", n(1))] }),
        ...later.map((name, j) => set(own[j]!, v(name))), set(own.at(-1)!, make(MARK, "y")),
        ...(i + 1 < DEPTH ? marks(i + 1).map((name) => set(name, x)) : []),
        ...loop(i + 1))];
    };
    const names = Array.from({ length: DEPTH }, (_, i) => marks(i)).flat();
    const rounds = fnOf("rounds", { n: NAT }, NAT, local("t", NAT, v("n")), ...names.map((name) => local(name, MARK, x)), ...loop(0), ret(v("t")));
    expect(answer(rounds, 5)).toBe(5 + DEPTH);
  });

  test("hang-nested-optionals", () => {
    const optionals = (many: number): HostFn => {
      const names = letters(many);
      const nested = names.reduceRight<Stmt[]>((then, p, i) => [branch(p, { some: then }, [ret(n(i))])], [set("sum", total(names.map((p) => v(p))))]);
      return fnOf("added", params(names, MAYBE_NAT), NAT, local("sum", NAT, n(0)), ...nested, ret(v("sum")));
    };
    expect(answer(optionals(26), ...letters(26).map(() => 1))).toBe(26);
    expect(answer(optionals(26), ...letters(26).map((_, i) => (i === 9 ? undefined : 1)))).toBe(9);
    expect(shown(optionals(26)).filter((line) => line.includes("block"))).toEqual([]);
    growsEvenly(optionals);
  });

  test("thirty `if`s inside each other, each with code after it", () => {
    const ifs = (many: number): HostFn => fnOf("f", { n: NAT }, NAT, local("t", NAT, n(0)), ...Array.from({ length: many }, (_, i) => i).reduceRight<Stmt[]>((then, i) => [iff(op("nat.gt", v("n"), n(i)), then), plus("t", n(1))], []), ret(v("t")));
    expect([answer(ifs(30), 0), answer(ifs(30), 12), answer(ifs(30), 99)]).toEqual([1, 13, 30]);
    growsEvenly(ifs);
  });
});
