// Reading Bend's terms and rewriting with a lemma: the steps written here are accepted by the real Bend.
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { nodeBend } from "../src/bend.ts";
import { readBendOutcome } from "../src/bend-failure.ts";
import { lemmasOf, natOf, printedLemma, readTerm, rewriteWith, showTerm, type Goal, type Lemma, type Side, type Term } from "../src/bend-read.ts";

const T = { timeout: 600_000 };
const NAT_BEND_PATH = fileURLToPath(new URL("../bend/nat.bend", import.meta.url));

const read = (text: string): Term => {
  const term = readTerm(text);
  if (!term) throw new Error(`not read: ${text}`);
  return term;
};
const named = (lemmas: readonly Lemma[], name: string): Lemma => {
  const lemma = lemmas.find((l) => l.name === name);
  if (!lemma) throw new Error(`no lemma ${name}`);
  return lemma;
};
const natLemmas = lemmasOf(readFileSync(NAT_BEND_PATH, "utf8"), "N");

describe("a term as text", () => {
  test.each([
    "a",
    "Cmp.is_gt(Nat.cmp(a, Nat.add(b, c)))",
    "f()",
    "T.LineItem{\"a\", 2n}",
    "False{}",
    "0n",
    "300",
    "1.5",
    "1n+p",
    "2n+Nat.add(a, 0n)",
    String.raw`"a\"b, (c\n"`,
    String.raw`'\n'`,
    "[]",
    "[a, 1n, 2n+a]",
    "[[], ys]",
    "h <> t",
    "a <> (1n+a) <> xs",
    "(a <> xs) <> ys",
    "[a] <> ys",
    "List.append(&2, T.LineItem, xs, 1n <> a)",
    "(a, b)",
    "(a, 1n+b, [c], f((d, e)))",
    "((a, b), c)",
    "-1.5",
    "f(-0.0, -inf, -1.0e-7)",
    "Bool.pick(List<&2, List<&2, T.LineItem>>, Nat.is_le(a, b), xs, ys)",
  ])("%s reads and shows as itself", (text) => {
    expect(showTerm(read(text))).toBe(text);
  });

  test("each kind of term", () => {
    expect(read("T.Paid{1n+p}")).toEqual({ t: "ctor", ctor: "T.Paid", args: [{ t: "succ", n: 1, rest: { t: "var", name: "p" } }] });
    expect(read("[x]")).toEqual({ t: "cons", head: { t: "var", name: "x" }, tail: { t: "ctor", ctor: "Nil", args: [] } });
    expect(read("f(\"s\")")).toEqual({ t: "call", fn: "f", args: [{ t: "lit", text: "\"s\"" }] });
  });

  test.each(["", "f(a", "f(a))", "T.Paid{a", "[a, b", "(a", "a)", "f(a]", "\"open", "f(a,)", "f(a b)", "a <>", "1n+", "x => x", "()", "(a, b", "- 1.5", "f(a^0)", "99999999999999999999n+a", "(x + 1 : U32)", "List<&2, Nat", "List<&2 Nat>"])("%p isn't read", (text) => {
    expect(readTerm(text)).toBeUndefined();
  });
});

describe("terms as Bend builds them", () => {
  test("a tuple of three is a pair and a pair", () => {
    expect(read("(a, b, c)")).toEqual({ t: "ctor", ctor: "Tuple", args: [read("a"), { t: "ctor", ctor: "Tuple", args: [read("b"), read("c")] }] });
    expect(showTerm(read("(a, (b, c))"))).toBe("(a, b, c)");
  });

  test("a number above another is one step, however it is written", () => {
    expect(read("1n+2n+a")).toEqual(read("3n+a"));
    expect(read("1n+2n")).toEqual(read("3n"));
  });

  test("a number too large to be exact is kept as it is written", () => {
    for (const text of ["9007199254740993n", "f(1n+9007199254740991n)"]) expect(showTerm(read(text))).toBe(text);
    expect(natOf(read("9007199254740991n"))).toBe(9007199254740991);
    expect(natOf(read("9007199254740993n"))).toBeUndefined();
  });
});

describe("lemmas of a file", () => {
  test("nat.bend's gt_self, with its sides", () => {
    expect(named(natLemmas, "N.Nat.lemma.gt_self")).toEqual({ name: "N.Nat.lemma.gt_self", params: ["a"], lhs: read("Nat.is_gt(a, a)"), rhs: read("False{}"), type: "Bool" });
  });

  test("every Nat.lemma law of nat.bend is one, and the steps of its own proofs aren't", () => {
    const laws = readFileSync(NAT_BEND_PATH, "utf8").match(/^law [\w.]+/gm) ?? [];
    expect(laws).toContain("law Nat.fact.gt_not_le");
    expect(natLemmas.map((l) => l.name)).toEqual(laws.filter((l) => l.startsWith("law Nat.lemma.")).map((l) => l.replace("law ", "N.")));
  });

  test("a law that isn't an equality over `for` variables is left out", () => {
    const law = (name: string, ...body: string[]) => [`law List.lemma.${name}:`, ...body.map((l) => `  ${l}`), ""];
    const source = [
      ...law("kept", "for -A: Data # the item", "for +xs: List<&2, A>", "{List.append(&2, A, xs, [])", "  == xs : List<&2, A>}"),
      ...law("witness", "for a: Nat", "exs b: Nat", "{a == b : Nat}"),
      ...law("guarded", "for a: Nat where P(a)", "{a == a : Nat}"),
      ...law("implied", "for a: Nat", "{a == 0n : Nat} -> Empty"),
      ...law("two", "for a: Nat", "{a == a : Nat} & {a == a : Nat}"),
      ...law("unequal", "for a: Nat", "{a != 1n+a : Nat}"),
      ...law("claim", "for a: Nat", "P(a)"),
    ].join("\n");
    expect(lemmasOf(source, "L")).toEqual([{ name: "L.List.lemma.kept", params: ["A", "xs"], lhs: read("List.append(&2, A, xs, [])"), rhs: read("xs"), type: "List<&2, A>" }]);
  });
});

describe("a lemma as Bend prints it", () => {
  test("its parameters and unfolded sides", () => {
    expect(printedLemma("N.gt_self", "@+a:Nat -> {Cmp.is_gt(Nat.cmp(a, a)) == False{} : Bool}")).toEqual({ name: "N.gt_self", params: ["a"], lhs: read("Cmp.is_gt(Nat.cmp(a, a))"), rhs: read("False{}"), type: "Bool" });
    expect(printedLemma("L.append_nil", "@-A:Data -> @xs:List<&2, A> -> {List.append(&2, A, xs, []) == xs : List<&2, A>}")?.params).toEqual(["A", "xs"]);
    expect(printedLemma("L.one", "{f(1n) == 1n : Nat}")?.params).toEqual([]);
  });

  test("a statement that isn't an equality over plain parameters isn't one", () => {
    for (const statement of ["", "Nat", "@a:Nat -> Nat", "@a:Nat -> @e:{a == 0n : Nat} -> {f(a) == 0n : Nat}"]) expect(printedLemma("L.l", statement)).toBeUndefined();
  });
});

describe("one rewrite", () => {
  const goal = (lhs: string, rhs: string, type: string) => ({ lhs: read(lhs), rhs: read(rhs), type });
  const rewrite = (lemma: string, lhs: string) => rewriteWith(named(natLemmas, `N.Nat.lemma.${lemma}`), goal(lhs, "x", "Nat"), "lhs");

  test("the step marks the place, and the left side after it has the lemma's right side there", () => {
    const step = rewriteWith(named(natLemmas, "N.Nat.lemma.gt_self"), goal("Bool.or(b, Nat.is_gt(1n+p, 1n+p))", "b", "Bool"), "lhs");
    expect(step?.line).toBe("%Equal.sym(Bool, Nat.is_gt(1n+p, 1n+p), False{}, N.Nat.lemma.gt_self(1n+p)) : {Bool.or(b, _) == b : Bool}");
    expect(step?.goal).toEqual(goal("Bool.or(b, False{})", "b", "Bool"));
  });

  test("on the right side, the left side stays as it is", () => {
    const flipped = goal("Nat.is_gt(b, b)", "Bool.or(b, Nat.is_gt(a, a))", "Bool");
    const step = rewriteWith(named(natLemmas, "N.Nat.lemma.gt_self"), flipped, "rhs");
    expect(step?.line).toBe("%Equal.sym(Bool, Nat.is_gt(a, a), False{}, N.Nat.lemma.gt_self(a)) : {Nat.is_gt(b, b) == Bool.or(b, _) : Bool}");
    expect(step?.goal).toEqual(goal("Nat.is_gt(b, b)", "Bool.or(b, False{})", "Bool"));
    expect(rewriteWith(named(natLemmas, "N.Nat.lemma.gt_self"), goal("Nat.is_gt(b, b)", "b", "Bool"), "rhs")).toBeUndefined();
  });

  test("only the first place is rewritten, outermost first", () => {
    expect(rewrite("add_zero", "Nat.add(Nat.add(a, 0n), 0n)")?.line).toEndWith(" : {_ == x : Nat}");
    expect(rewrite("add_zero", "f(Nat.add(a, 0n), Nat.add(a, 0n))")?.goal.lhs).toEqual(read("f(a, Nat.add(a, 0n))"));
  });

  test("a place the rewrite would leave as it is is passed over", () => {
    expect(rewrite("add_comm", "Nat.add(Nat.add(a, b), Nat.add(a, b))")?.goal.lhs).toEqual(read("Nat.add(Nat.add(b, a), Nat.add(a, b))"));
    expect(rewrite("add_comm", "Nat.add(a, a)")).toBeUndefined();
  });

  test("`1n+b` fits any number known to be above zero", () => {
    expect(rewrite("add_succ", "Nat.add(a, 3n)")?.goal.lhs).toEqual(read("1n+Nat.add(a, 2n)"));
    expect(rewrite("add_succ", "Nat.add(a, 2n+c)")?.goal.lhs).toEqual(read("1n+Nat.add(a, 1n+c)"));
    expect(rewrite("add_succ", "Nat.add(a, 0n)")).toBeUndefined();
    expect(rewrite("add_succ", "Nat.add(a, c)")).toBeUndefined();
  });

  test("a lemma that doesn't occur, or can't say what its parameters are, gives nothing", () => {
    expect(rewrite("gt_self", "Nat.is_gt(a, b)")).toBeUndefined();
    const lemma = (lhs: string, rhs: string): Lemma => ({ name: "L.l", params: ["a", "b"], lhs: read(lhs), rhs: read(rhs), type: "Nat" });
    expect(rewriteWith(lemma("a", "Nat.add(a, 0n)"), goal("f(c)", "x", "Nat"), "lhs")).toBeUndefined();
    expect(rewriteWith(lemma("f(a)", "a"), goal("f(c)", "x", "Nat"), "lhs")).toBeUndefined();
  });
});

describe("with the bend binary", () => {
  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
  const dir = mkdtempSync(join(tmpdir(), "bend-bridge-read-"));
  copyFileSync(NAT_BEND_PATH, join(dir, "nat.bend"));
  writeFileSync(join(dir, "module.bend"), [
    "import Base",
    "",
    "type Item is Data:",
    "  Item{qty: Nat}",
    "",
    "def over(a: Nat, b: Nat) -> Bool:",
    "  Nat.is_gt(a, b)",
    "",
    "def either_over(a: Nat, b: Nat, c: Nat, d: Nat) -> Bool:",
    "  Bool.or(over(a, b), over(c, d))",
    "",
  ].join("\n"));
  const listLaws = [
    "import Base",
    "",
    "law append_nil:",
    "  for -A: Data",
    "  for xs: List<&2, A>",
    "  {List.append(&2, A, xs, []) == xs : List<&2, A>}",
    "",
    "def append_nil(A, xs):",
    "  match xs:",
    "    case Nil{}: {==}",
    "    case h <> t:",
    "      %append_nil(A, t) : {h <> List.append(&2, A, t, []) == h <> _ : List<&2, A>}",
    "      {==}",
    "",
  ].join("\n");
  writeFileSync(join(dir, "list.bend"), listLaws);

  type Claim = { readonly params: readonly string[]; readonly lhs: string; readonly rhs: string; readonly type: string };
  let files = 0;
  /** What Bend says of `claim` proven by `proof`. */
  const check = async ({ params, lhs, rhs, type }: Claim, proof: readonly string[], flag = "--check-only"): Promise<string> => {
    const file = `claim${files++}.bend`;
    const names = params.map((p) => p.replace(/^[+-]|:.*$/g, "")).join(", ");
    writeFileSync(join(dir, file), [
      "import Base",
      "import ./module.bend as M",
      "import ./nat.bend as N",
      "import ./list.bend as L",
      "",
      "law claim:",
      ...params.map((p) => `  for ${p}`),
      `  {${lhs} == ${rhs} : ${type}}`,
      "",
      `def claim(${names}):`,
      ...proof.map((l) => `  ${l}`),
      "",
    ].join("\n"));
    return (await bend.run([file, flag], dir)).out;
  };
  /** The two sides of `claim` as Bend prints them, once `{==}` alone has failed. */
  const printed = async (claim: Claim): Promise<{ readonly lhs: Term; readonly rhs: Term }> => {
    const outcome = readBendOutcome(await check(claim, ["{==}"]));
    if (outcome.kind !== "mismatch") throw new Error(`expected a mismatch: ${JSON.stringify(outcome)}`);
    return { lhs: read(outcome.expected), rhs: read(outcome.observed) };
  };
  /** The lemma `name` with its sides as Bend prints them: named alone as a proof of something else, it is refused with its statement. */
  const inPrintedForm = async (name: string): Promise<Lemma> => {
    const outcome = readBendOutcome(await check({ params: [], lhs: "0n", rhs: "1n", type: "Nat" }, [name]));
    const lemma = outcome.kind === "wrong-proof" ? printedLemma(name, outcome.observed) : undefined;
    if (!lemma) throw new Error(`expected a statement: ${JSON.stringify(outcome)}`);
    return lemma;
  };
  /** Rewrite one side of `claim` with `lemma` `times` times over, then compute; both of Bend's checkers must accept it. */
  const expectProven = async (claim: Claim, lemma: Lemma, times: number, side: Side = "lhs"): Promise<void> => {
    let goal: Goal = { ...(await printed(claim)), type: claim.type };
    const lines: string[] = [];
    for (let i = 0; i < times; i++) {
      const step = rewriteWith(lemma, goal, side);
      if (!step) throw new Error(`${lemma.name} doesn't occur in ${showTerm(goal[side])}`);
      lines.push(step.line);
      ({ goal } = step);
    }
    for (const flag of ["--check-only", "--verdict"]) expect(await check(claim, [...lines, "{==}"], flag)).toStartWith("ALL PROOFS CHECK");
  };

  test("a value is never over itself: one rewrite with gt_self", async () => {
    const lemma = await inPrintedForm("N.Nat.lemma.gt_self");
    await expectProven({ params: ["+a: Nat"], lhs: "M.over(a, a)", rhs: "False{}", type: "Bool" }, lemma, 1);
  }, T);

  test("a law with the stuck term on the right: one rewrite there", async () => {
    const lemma = await inPrintedForm("N.Nat.lemma.gt_self");
    await expectProven({ params: ["+a: Nat"], lhs: "False{}", rhs: "M.over(a, a)", type: "Bool" }, lemma, 1, "rhs");
  }, T);

  test("a law that needs two rewrites in a row", async () => {
    const lemma = await inPrintedForm("N.Nat.lemma.gt_self");
    await expectProven({ params: ["+a: Nat", "+b: Nat"], lhs: "M.either_over(a, a, b, b)", rhs: "False{}", type: "Bool" }, lemma, 2);
  }, T);

  test("a lemma over any item type is used at the goal's type", async () => {
    const lemma = await inPrintedForm("L.append_nil");
    const append = (xs: string) => `List.append(&2, M.Item, ${xs}, [])`;
    await expectProven({ params: ["+xs: List<&2, M.Item>"], lhs: append(append("xs")), rhs: "xs", type: "List<&2, M.Item>" }, lemma, 2);
  }, T);
});
