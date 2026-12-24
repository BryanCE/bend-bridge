// Reading Bend's output: every shape comes from the real binary, so a new Bend that words one differently fails here.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { nodeBend } from "../src/bend.ts";
import { neverEqual, readBendOutcome } from "../src/bend-failure.ts";

const T = { timeout: 600_000 };

describe("Bend's output as text", () => {
  const sample = [
    "SOME PROOFS FAIL",
    "Error:",
    "- expected : T.flip(T.flip(c))",
    "- observed : c",
    "Context:",
    "- c : T.Color",
    "Location: L.flip_twice",
    "6 | def L.flip_twice(c):",
    "7>|   {==}",
    "  |   ^^^^",
    "8 | ",
    "Note: the left side of the equality is the expected, the right side is the observed.",
  ].join("\n");
  const read = { kind: "mismatch", expected: "T.flip(T.flip(c))", observed: "c", context: [{ name: "c", type: "T.Color" }], def: "L.flip_twice", line: 7 } as const;

  test("a failed equality gives its sides, its variables and its place", () => {
    expect(readBendOutcome(sample)).toEqual(read);
    expect(readBendOutcome(sample.replaceAll("\n", "\r\n"))).toEqual(read);
  });

  test("a side or a variable's type over several lines is joined with one space", () => {
    const wrapped = sample
      .replace("- expected : T.flip(T.flip(c))", "- expected : T.flip(\n    T.flip(c))")
      .replace("- observed : c", "- observed : T.pick(c,\n  c)")
      .replace("- c : T.Color", "- c : T.Pair<T.Color,\n      T.Color>\n- long_name : Nat");
    expect(readBendOutcome(wrapped)).toEqual({ ...read, expected: "T.flip( T.flip(c))", observed: "T.pick(c, c)", context: [{ name: "c", type: "T.Pair<T.Color, T.Color>" }, { name: "long_name", type: "Nat" }] });
  });

  test("a goal stuck on a field gives each variable and each hypothesis, with its type as printed", () => {
    const stuck = [
      "SOME PROOFS FAIL",
      "Error:",
      "- expected : P.reduce.if_account(account_suspended, account_id, account_plan, account_seats, account_suspended, T.Upgrade{})",
      "- observed : T.Account{account_id, account_plan, account_seats, account_suspended}",
      "Context:",
      "- account_suspended : Bool",
      "- h1                : {account_suspended == True{} : Bool}",
      "Location: suspended_never_changes",
      "16 |       match action:",
      "17>|         case T.Upgrade{}: {==}",
      "   |                           ^^^^",
      "18 |         case T.AddSeat{}: {==}",
      "Note: the left side of the equality is the expected, the right side is the observed.",
    ].join("\n");
    expect(readBendOutcome(stuck)).toEqual({
      kind: "mismatch",
      expected: "P.reduce.if_account(account_suspended, account_id, account_plan, account_seats, account_suspended, T.Upgrade{})",
      observed: "T.Account{account_id, account_plan, account_seats, account_suspended}",
      context: [{ name: "account_suspended", type: "Bool" }, { name: "h1", type: "{account_suspended == True{} : Bool}" }],
      def: "suspended_never_changes",
      line: 17,
    });
  });

  test("a variable that another of the same name hides is not one of them", () => {
    const hidden = sample.replace("- c : T.Color", "- c  : Nat (shadowed)\n- h1 : {c == 0n : Nat} (shadowed)\n- c  : T.Color\n- h1 : {f(\" (shadowed)\") == c : T.Color}");
    expect(readBendOutcome(hidden)).toEqual({ ...read, context: [{ name: "c", type: "T.Color" }, { name: "h1", type: "{f(\" (shadowed)\") == c : T.Color}" }] });
  });

  const SORRY = "Sorry - this is a mismatch between the TypeScript implementation, and the formalized BendTT kernel. Your proofs may or may not be correct, and we cannot validate them yet. This will be addressed in a future update. Meanwhile, feel free to open an issue to report this bug.";

  test.each([
    ["in the file Bend was given", "t", { def: "t", file: undefined }],
    ["in a file it imports", "laws_2d_ts_3a_a__number__as__text", { def: "a_number_as_text", file: "laws-ts.bend" }],
    ["in another folder, beside a digit and a dot", "_2e_._2f_x_2f_up_3a_Nat.show__2", { def: "Nat.show_2", file: "../x/up.bend" }],
  ])("the kernel out of steps names the def %s", (_, name, { def, file }) => {
    const spent = `SOME PROOFS FAIL\nIn ${name}:\nout of fuel\n${SORRY}`;
    expect(readBendOutcome(spent)).toEqual({ kind: "out-of-steps", def, file });
    expect(readBendOutcome(spent.replaceAll("\n", "\r\n"))).toEqual({ kind: "out-of-steps", def, file });
  });

  test("a proof the kernel refuses is not one it ran out of steps on", () => {
    const refused = `SOME PROOFS FAIL\nIn t:\nexpected: (.Zero, ())\nobserved: (.Succ, ((.Zero, ()), ()))\n${SORRY}`;
    expect(readBendOutcome(refused)).toEqual({ kind: "other", text: refused });
  });

  test("only the exact verdict line is a pass, and text of no known shape is kept whole", () => {
    for (const text of ["", "ALL PROOFS CHECKED", " ALL PROOFS CHECK", "warning\nALL PROOFS CHECK", "SOME PROOFS FAIL", "SOME PROOFS FAIL\nError:\nLocation: f"]) {
      expect(readBendOutcome(text)).toEqual({ kind: "other", text });
    }
  });
});

describe("two sides that can never be equal", () => {
  /** Whether the sides can never be equal, whichever is first. */
  const never = (a: string, b: string): boolean => {
    expect(neverEqual(b, a)).toBe(neverEqual(a, b));
    return neverEqual(a, b);
  };

  test.each([
    ["two constructors", "Paid{a}", "Refunded{a}"],
    ["two constructors inside one", "Full{Red{}, a}", "Full{Green{}, b}"],
    ["two literals", "Paid{1n}", "Paid{2n}"],
    ["two texts", `"a"`, `"b"`],
    ["a list and one with an item more", "[a]", "[a, b]"],
    ["zero and a successor", "0n", "1n+a"],
    ["a number below the least the other can be", "Paid{2n}", "Paid{3n+a}"],
  ])("%s", (_, a, b) => expect(never(a, b)).toBe(true));

  test.each([
    ["two variables may be the same", "Paid{a}", "Paid{b}"],
    ["a variable may be the constructor", "Paid{a}", "b"],
    ["a call left", "Nat.add(a, 0n)", "a"],
    ["a call left beside two constructors", "Full{Red{}, Nat.add(a, 0n)}", "Full{Green{}, a}"],
    ["a number the other can reach", "3n", "3n+a"],
    ["two successors", "1n+a", "2n+b"],
    ["equal sides", "Paid{1n}", "Paid{1n}"],
    ["text no term is read from", "a => Red{}", "Green{}"],
    ["two types, where one may have the other's variable", "Box{List<&2, A>}", "Box{List<&2, Nat>}"],
  ])("not for %s", (_, a, b) => expect(never(a, b)).toBe(false));
});

describe("with the bend binary", () => {
  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
  const dir = mkdtempSync(join(tmpdir(), "bend-bridge-failure-"));
  const write = (name: string, lines: readonly string[]) => writeFileSync(join(dir, name), [...lines, ""].join("\n"));
  const imports = ["import Base", "import ./types.bend as T", ""];
  write("types.bend", [
    "import Base",
    "",
    "type Color is Data:",
    "  Red{}",
    "  Green{}",
    "",
    "type Box is Data:",
    "  Full{inner: Color, size: Nat}",
    "  Empty{}",
    "",
    "def flip(c: Color) -> Color:",
    "  match c:",
    "    case Red{}: Green{}",
    "    case Green{}: Red{}",
  ]);

  /** Bend's output for a file of `lines`, and what is read from it. */
  const run = async (name: string, ...lines: string[]) => {
    write(name, [...imports, ...lines]);
    const { out } = await bend.run([name, "--check-only"], dir);
    return { out, outcome: readBendOutcome(out) };
  };

  test("a file whose proofs hold checks", async () => {
    expect((await run("pass.bend", "law red:", "  {T.flip(T.Red{}) == T.Green{} : T.Color}", "def red():", "  {==}")).outcome).toEqual({ kind: "checks" });
  }, T);

  test("laws without a proof are counted", async () => {
    const open = (name: string) => [`law ${name}:`, "  for c: T.Color", "  {T.flip(c) == c : T.Color}", ""];
    expect((await run("one.bend", ...open("a"))).outcome).toEqual({ kind: "todo", count: 1 });
    expect((await run("two.bend", ...open("a"), ...open("b"))).outcome).toEqual({ kind: "todo", count: 2 });
  }, T);

  test("a proof by computation that fails on a union", async () => {
    const { outcome } = await run("union.bend", "law flip_twice:", "  for c: T.Color", "  {T.flip(T.flip(c)) == c : T.Color}", "def flip_twice(c):", "  {==}");
    expect(outcome).toEqual({ kind: "mismatch", expected: "T.flip(T.flip(c))", observed: "c", context: [{ name: "c", type: "T.Color" }], def: "flip_twice", line: 8 });
  }, T);

  test("a proof that fails inside a match arm has the arm's binders in scope", async () => {
    const { outcome } = await run("arm.bend",
      "def inner(b: T.Box) -> T.Color:",
      "  match b:",
      "    case T.Full{inner, size}: inner",
      "    case T.Empty{}: T.Red{}",
      "",
      "law arm:",
      "  for b: T.Box",
      "  for c: T.Color",
      "  {inner(b) == c : T.Color}",
      "def arm(b, c):",
      "  match b:",
      "    case T.Full{x, y}:",
      "      {==}",
      "    case T.Empty{}:",
      "      {==}",
    );
    expect(outcome).toEqual({ kind: "mismatch", expected: "x", observed: "c", context: [{ name: "x", type: "T.Color" }, { name: "y", type: "Nat" }, { name: "c", type: "T.Color" }], def: "arm", line: 16 });
  }, T);

  test("a variable an arm hides is left out, whichever of the two that is", async () => {
    const { out, outcome } = await run("hidden.bend", "law hidden:", "  for b: T.Box", "  for c: T.Color", "  {b == T.Full{c, 0n} : T.Box}", "def hidden(b, c):", "  match b:", "    case T.Full{c, size}:", "      {==}", "    case T.Empty{}:", "      {==}");
    expect(out).toContain(" : T.Color (shadowed)\n");
    expect(outcome).toMatchObject({ kind: "mismatch" });
    const context = "context" in outcome ? outcome.context : [];
    expect(context.map(({ name, type }) => `${name}: ${type}`).toSorted()).toEqual(["c: T.Color", "size: Nat"]);
  }, T);

  test("a law used where it states something else gives both statements and its line", async () => {
    const law = (name: string, claim: string) => [`law ${name}:`, "  for +c: T.Color", `  {${claim} : T.Color}`];
    const lines = [...law("twice", "T.flip(T.flip(c)) == c"), "def twice(c):", "  match c:", "    case T.Red{}: {==}", "    case T.Green{}: {==}", "", ...law("once", "T.flip(c) == c"), "def once(c):"];
    const read = { kind: "wrong-proof", expected: "{T.flip(c) == c : T.Color}", context: [{ name: "c", type: "T.Color" }], def: "once", line: 16 } as const;
    expect((await run("call.bend", ...lines, "  twice(c)")).outcome).toEqual({ ...read, observed: "{T.flip(T.flip(c)) == c : T.Color}" });
    // Without its arguments, the law is printed with its parameters.
    expect((await run("bare.bend", ...lines, "  twice")).outcome).toEqual({ ...read, observed: "@+c:T.Color -> {T.flip(T.flip(c)) == c : T.Color}" });
  }, T);

  test("a long side and long variable names are read whole", async () => {
    const names = ["a_rather_long_first_parameter_name", "a_longer_still_second_parameter_name", "third"];
    const side = `[${names.flatMap((n) => Array.from({ length: 4 }, () => `T.flip(T.flip(${n}))`)).join(", ")}]`;
    const { outcome } = await run("long.bend", "law wide:", ...names.map((n) => `  for +${n}: T.Color`), `  {${side} == [] : List<T.Color>}`, `def wide(${names.join(", ")}):`, "  {==}");
    expect(outcome).toEqual({ kind: "mismatch", expected: side, observed: "[]", context: names.map((name) => ({ name, type: "T.Color" })), def: "wide", line: 10 });
  }, T);

  test("a syntax error, an unknown name and a wrong type are kept whole", async () => {
    const broken = {
      "syntax.bend": ["def f( -> Nat:", "  0n"],
      "unknown.bend": ["def f(n: Nat) -> Nat:", "  g(n)"],
      "type.bend": ["def f(n: Nat) -> Bool:", "  n"],
    };
    for (const [name, lines] of Object.entries(broken)) {
      const { out, outcome } = await run(name, ...lines);
      expect(out).toStartWith("SOME PROOFS FAIL");
      expect(outcome).toEqual({ kind: "other", text: out });
    }
  }, T);
});
