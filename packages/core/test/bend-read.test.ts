// Reading Bend's terms and rewriting with a lemma: the steps written here are accepted by the real Bend.
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { nodeBend } from "../src/bend.ts";
import { readBendOutcome } from "../src/bend-failure.ts";
import { lemmasOf, readTerm, rewriteWith, showTerm, type Lemma, type Term } from "../src/bend-read.ts";

const T = { timeout: 120_000 };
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
  ])("%s reads and shows as itself", (text) => {
    expect(showTerm(read(text))).toBe(text);
  });

  test("each kind of term", () => {
    expect(read("T.Paid{1n+p}")).toEqual({ t: "ctor", ctor: "T.Paid", args: [{ t: "succ", n: 1, rest: { t: "var", name: "p" } }] });
    expect(read("[x]")).toEqual({ t: "cons", head: { t: "var", name: "x" }, tail: { t: "ctor", ctor: "Nil", args: [] } });
    expect(read("f(\"s\")")).toEqual({ t: "call", fn: "f", args: [{ t: "lit", text: "\"s\"" }] });
  });

  test.each(["", "f(a", "f(a))", "T.Paid{a", "[a, b", "(a", "a)", "f(a]", "\"open", "f(a,)", "f(a b)", "a <>", "1n+", "x => x", "(a, b)", "(x + 1 : U32)", "List<&2, Nat>"])("%p isn't read", (text) => {
    expect(readTerm(text)).toBeUndefined();
  });
});

describe("lemmas of a file", () => {
  test("nat.bend's gt_self, with its sides", () => {
    expect(named(natLemmas, "N.Nat.lemma.gt_self")).toEqual({ name: "N.Nat.lemma.gt_self", params: ["a"], lhs: read("Nat.is_gt(a, a)"), rhs: read("False{}"), type: "Bool" });
  });

  test("every law of nat.bend is one", () => {
    expect(natLemmas).toHaveLength(readFileSync(NAT_BEND_PATH, "utf8").match(/^law /gm)?.length ?? 0);
  });

  test("a law that isn't an equality over `for` variables is left out", () => {
    const law = (name: string, ...body: string[]) => [`law ${name}:`, ...body.map((l) => `  ${l}`), ""];
    const source = [
      ...law("kept", "for -A: Data # the item", "for +xs: List<&2, A>", "{List.append(&2, A, xs, [])", "  == xs : List<&2, A>}"),
      ...law("witness", "for a: Nat", "exs b: Nat", "{a == b : Nat}"),
      ...law("guarded", "for a: Nat where P(a)", "{a == a : Nat}"),
      ...law("implied", "for a: Nat", "{a == 0n : Nat} -> Empty"),
      ...law("two", "for a: Nat", "{a == a : Nat} & {a == a : Nat}"),
      ...law("unequal", "for a: Nat", "{a != 1n+a : Nat}"),
      ...law("claim", "for a: Nat", "P(a)"),
    ].join("\n");
    expect(lemmasOf(source, "L")).toEqual([{ name: "L.kept", params: ["A", "xs"], lhs: read("List.append(&2, A, xs, [])"), rhs: read("xs"), type: "List<&2, A>" }]);
  });
});

describe("one rewrite", () => {
  const goal = (lhs: string, rhs: string, type: string) => ({ lhs: read(lhs), rhs: read(rhs), type });
  const rewrite = (lemma: string, lhs: string) => rewriteWith(named(natLemmas, `N.Nat.lemma.${lemma}`), goal(lhs, "x", "Nat"));

  test("the step marks the place, and the left side after it has the lemma's right side there", () => {
    const step = rewriteWith(named(natLemmas, "N.Nat.lemma.gt_self"), goal("Bool.or(b, Nat.is_gt(1n+p, 1n+p))", "b", "Bool"));
    expect(step?.line).toBe("%Equal.sym(Bool, Nat.is_gt(1n+p, 1n+p), False{}, N.Nat.lemma.gt_self(1n+p)) : {Bool.or(b, _) == b : Bool}");
    expect(step?.lhs).toEqual(read("Bool.or(b, False{})"));
  });

  test("only the first place is rewritten, outermost first", () => {
    expect(rewrite("add_zero", "Nat.add(Nat.add(a, 0n), 0n)")?.line).toEndWith(" : {_ == x : Nat}");
    expect(rewrite("add_zero", "f(Nat.add(a, 0n), Nat.add(a, 0n))")?.lhs).toEqual(read("f(a, Nat.add(a, 0n))"));
  });

  test("a place the rewrite would leave as it is is passed over", () => {
    expect(rewrite("add_comm", "Nat.add(Nat.add(a, b), Nat.add(a, b))")?.lhs).toEqual(read("Nat.add(Nat.add(b, a), Nat.add(a, b))"));
    expect(rewrite("add_comm", "Nat.add(a, a)")).toBeUndefined();
  });

  test("`1n+b` fits any number known to be above zero", () => {
    expect(rewrite("add_succ", "Nat.add(a, 3n)")?.lhs).toEqual(read("1n+Nat.add(a, 2n)"));
    expect(rewrite("add_succ", "Nat.add(a, 2n+c)")?.lhs).toEqual(read("1n+Nat.add(a, 1n+c)"));
    expect(rewrite("add_succ", "Nat.add(a, 0n)")).toBeUndefined();
    expect(rewrite("add_succ", "Nat.add(a, c)")).toBeUndefined();
  });

  test("a lemma that doesn't occur, or can't say what its parameters are, gives nothing", () => {
    expect(rewrite("gt_self", "Nat.is_gt(a, b)")).toBeUndefined();
    const lemma = (lhs: string, rhs: string): Lemma => ({ name: "L.l", params: ["a", "b"], lhs: read(lhs), rhs: read(rhs), type: "Nat" });
    expect(rewriteWith(lemma("a", "Nat.add(a, 0n)"), goal("f(c)", "x", "Nat"))).toBeUndefined();
    expect(rewriteWith(lemma("f(a)", "a"), goal("f(c)", "x", "Nat"))).toBeUndefined();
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
  const check = ({ params, lhs, rhs, type }: Claim, proof: readonly string[], flag = "--check-only"): string => {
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
    return bend([file, flag], dir).out;
  };
  /** The two sides of `claim` as Bend prints them, once `{==}` alone has failed. */
  const printed = (claim: Claim): { readonly lhs: Term; readonly rhs: Term } => {
    const outcome = readBendOutcome(check(claim, ["{==}"]));
    if (outcome.kind !== "mismatch") throw new Error(`expected a mismatch: ${JSON.stringify(outcome)}`);
    return { lhs: read(outcome.expected), rhs: read(outcome.observed) };
  };
  /** `lemma` with its sides as Bend prints them. `params` are its `for` variables with their types. */
  const inPrintedForm = (lemma: Lemma, params: readonly string[]): Lemma => ({ ...lemma, ...printed({ params, lhs: showTerm(lemma.lhs), rhs: showTerm(lemma.rhs), type: lemma.type }) });
  /** Rewrite `claim` with `lemma` `times` times over, then compute; both of Bend's checkers must accept it. */
  const expectProven = (claim: Claim, lemma: Lemma, times: number): void => {
    const { rhs, ...start } = printed(claim);
    let { lhs } = start;
    const lines: string[] = [];
    for (let i = 0; i < times; i++) {
      const step = rewriteWith(lemma, { lhs, rhs, type: claim.type });
      if (!step) throw new Error(`${lemma.name} doesn't occur in ${showTerm(lhs)}`);
      lines.push(step.line);
      ({ lhs } = step);
    }
    for (const flag of ["--check-only", "--verdict"]) expect(check(claim, [...lines, "{==}"], flag)).toStartWith("ALL PROOFS CHECK");
  };

  test("a value is never over itself: one rewrite with gt_self", () => {
    const lemma = inPrintedForm(named(natLemmas, "N.Nat.lemma.gt_self"), ["+a: Nat"]);
    expectProven({ params: ["+a: Nat"], lhs: "M.over(a, a)", rhs: "False{}", type: "Bool" }, lemma, 1);
  }, T);

  test("a law that needs two rewrites in a row", () => {
    const lemma = inPrintedForm(named(natLemmas, "N.Nat.lemma.gt_self"), ["+a: Nat"]);
    expectProven({ params: ["+a: Nat", "+b: Nat"], lhs: "M.either_over(a, a, b, b)", rhs: "False{}", type: "Bool" }, lemma, 2);
  }, T);

  test("a lemma over any item type is used at the goal's type", () => {
    const lemma = inPrintedForm(named(lemmasOf(listLaws, "L"), "L.append_nil"), ["-A: Data", "+xs: List<&2, A>"]);
    const append = (xs: string) => `List.append(&2, M.Item, ${xs}, [])`;
    expectProven({ params: ["+xs: List<&2, M.Item>"], lhs: append(append("xs")), rhs: "xs", type: "List<&2, M.Item>" }, lemma, 2);
  }, T);
});
