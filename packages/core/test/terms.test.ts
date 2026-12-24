// Terms by structure: what is equal, where a lemma applies, and what is kept so it is worked out once.
import { describe, expect, test } from "bun:test";
import { lemmasFor, printedLemma, readTerm, replaceTerm, rewriteWith, sameTerm, showTerm, substitute, valuesAt, type Goal, type Lemma, type Term } from "../src/bend-read.ts";
import { scanBend, bareConstructors } from "../src/bend-source.ts";
import { oncePer, oncePerText } from "../src/remember.ts";
import { isSimplifying, simplifying } from "../src/search/simplify.ts";
import { differencesBetween, namesIn, readSignature, termsIn } from "../src/search/terms.ts";

const read = (text: string): Term => {
  const term = readTerm(text);
  if (!term) throw new Error(`not read: ${text}`);
  return term;
};
/** The term of `text`, with no object in common with what {@link readTerm} gives. */
const copy = (text: string): Term => structuredClone(read(text));
const lemma = (name: string, statement: string): Lemma => {
  const printed = printedLemma(name, statement);
  if (!printed) throw new Error(`no lemma: ${statement}`);
  return printed;
};
const goal = (lhs: string, rhs = "x"): Goal => ({ lhs: read(lhs), rhs: read(rhs), type: "Nat" });

const TERMS = ["a", "b", "f()", "g()", "f(a)", "f(b)", "f(a, b)", "f(b, a)", "C{}", "C{a}", "f(C{a})", "0n", "1n", "1n+a", "2n+a", "1n+f(a)", "[]", "[a]", "a <> b", "[a, b]", "a <> b <> c", '"a"', '"a, b"', "f(\"a\", b)", "List<&2, T.A>", "(a, b)", "(b, a)"];

describe("the same term", () => {
  test("two terms are the same exactly where they read the same", () => {
    for (const a of TERMS) for (const b of TERMS) expect([a, b, sameTerm(copy(a), copy(b))]).toEqual([a, b, a === b]);
  });

  test("one text gives one term", () => {
    expect(readTerm("f(a, 1n+b)")).toBe(readTerm("f(a, 1n+b)"));
    expect(printedLemma("N.l", "@a:Nat -> {f(a) == a : Nat}")).toBe(printedLemma("N.l", "@a:Nat -> {f(a) == a : Nat}"));
    expect(printedLemma("N.m", "@a:Nat -> {f(a) == a : Nat}")?.name).toBe("N.m");
  });

  test("the places two terms differ", () => {
    const at = (a: string, b: string) => differencesBetween(copy(a), copy(b), (x, y) => (x.t === "var" ? [showTerm(x), showTerm(y)] : undefined));
    expect(at("f(a, g(b), c)", "f(a, g(d), 0n)")).toEqual([["b", "d"], ["c", "0n"]]);
    expect(at("f(a)", "f(a)")).toEqual([]);
    expect(at("f(1n)", "f(2n)")).toBeUndefined();
    expect(at("f(1n)", "f(1n, a)")).toBeUndefined();
  });
});

describe("a term with another in it", () => {
  test("every place is replaced, and a term without it stays the object it is", () => {
    const x = read("f(g(a), h(g(a), b), 1n+g(a))");
    expect(showTerm(replaceTerm(x, copy("g(a)"), read("0n")))).toBe("f(0n, h(0n, b), 1n)");
    expect(replaceTerm(x, copy("g(b)"), read("0n"))).toBe(x);
    expect(replaceTerm(x, copy("k(a)"), read("0n"))).toBe(x);
  });

  test("a variable's value goes in its place, and what has none is shared", () => {
    const x = read("f(g(a), 1n+b)");
    const made = substitute(x, new Map([["b", read("2n+c")]]));
    expect(showTerm(made)).toBe("f(g(a), 3n+c)");
    expect(made.t === "call" && x.t === "call" && made.args[0] === x.args[0]).toBe(true);
    expect(substitute(x, new Map([["z", read("0n")]]))).toBe(x);
  });

  test("every term inside, outermost first, and the names", () => {
    expect(termsIn(read("f(g(a), 1n+b)")).map(showTerm)).toEqual(["f(g(a), 1n+b)", "g(a)", "a", "1n+b", "b"]);
    expect([...namesIn(read("f(b, T.A, g(a, b))"))]).toEqual(["b", "T.A", "a"]);
  });
});

describe("where a lemma applies", () => {
  test("the values are in the order of the parameters", () => {
    expect([...(valuesAt(lemma("N.l", "@a:Nat -> @b:Nat -> {f(b, a) == a : Nat}"), read("g(f(c, 1n))")) ?? [])]).toEqual([["a", read("1n")], ["b", read("c")]]);
  });

  test("only lemmas whose heads a side has are asked for, and none that applies is left out", () => {
    const lemmas = ["{f(a) == a : Nat}", "{g(f(a)) == a : Nat}", "{f(1n+a) == a : Nat}", "{h(a, a) == a : Nat}", "{f(0n) == 0n : Nat}"].map((claim, i) => lemma(`N.l${i}`, `@a:Nat -> ${claim}`));
    for (const lhs of ["f(3n)", "g(f(b))", "f(g(b))", "h(b, b)", "h(b, c)", "f(0n)", "k(1n+f(2n+b))", "b"]) {
      const at = goal(lhs);
      const applying = lemmas.filter((l) => rewriteWith(l, at, "lhs")).map((l) => l.name);
      const offered = lemmasFor(lemmas, at, ["lhs"]).map((l) => l.name);
      expect([lhs, applying.filter((name) => !offered.includes(name))]).toEqual([lhs, []]);
    }
    expect(lemmasFor(lemmas, goal("k(b)"), ["lhs"])).toEqual([]);
    expect(lemmasFor(lemmas, goal("k(b)", "h(b, b)"), ["lhs", "rhs"]).map((l) => l.name)).toEqual(["N.l3"]);
  });

  test("a number above zero fits a literal as it fits `1n+b`", () => {
    const pred = lemma("N.pred", "@a:Nat -> {f(1n+a) == a : Nat}");
    expect(showTerm(rewriteWith(pred, goal("g(f(4n))"), "lhs")!.goal.lhs)).toBe("g(3n)");
    expect(rewriteWith(pred, goal("g(f(0n))"), "lhs")).toBeUndefined();
  });

  test("a repeated parameter needs the same value, however large", () => {
    const self = lemma("N.self", "@a:Nat -> {f(a, a) == 0n : Nat}");
    const large = `g(${"h(".repeat(40)}b${")".repeat(40)}, [c, 1n+d])`;
    expect(rewriteWith(self, goal(`f(${large}, ${large})`), "lhs")?.goal.lhs).toEqual(read("0n"));
    expect(rewriteWith(self, goal(`f(${large}, ${large.replace("d]", "e]")})`), "lhs")).toBeUndefined();
  });
});

describe("normal form", () => {
  const nil = lemma("L.nil", "@a:Nat -> {f(a, []) == a : Nat}");
  const comm = lemma("L.comm", "@a:Nat -> @b:Nat -> {f(a, b) == f(b, a) : Nat}");

  test("a lemma that says the same in another order doesn't simplify", () => {
    expect([nil, comm].map(isSimplifying)).toEqual([true, false]);
  });

  test("the lemmas that simplify are used until none applies, and the same again", () => {
    const lemmas = [comm, nil];
    for (let time = 0; time < 2; time++) {
      const steps = [...simplifying(goal("f(f(b, []), [])", "f(b, [])"), lemmas, ["lhs", "rhs"])];
      expect(steps.map(({ lemma: { name }, side }) => `${name} ${side}`)).toEqual(["L.nil lhs", "L.nil lhs", "L.nil rhs"]);
      expect(steps.at(-1)?.made.goal).toEqual(goal("b", "b"));
      expect([...simplifying(goal("f(b, [])", "b"), lemmas, ["rhs"])]).toEqual([]);
    }
  });
});

describe("a printed type", () => {
  test("its parameters, whatever their types hold", () => {
    expect(readSignature("@+a:Nat -> @f:(@_:Nat -> Bool) -> List<&2, Nat>")).toEqual({ params: [{ name: "a", type: "Nat" }, { name: "f", type: "(@_:Nat -> Bool)" }], ret: "List<&2, Nat>" });
    expect(readSignature("@h:{P.f(\"a) -> (b\") == True{} : Bool} -> Nat")).toEqual({ params: [{ name: "h", type: "{P.f(\"a) -> (b\") == True{} : Bool}" }], ret: "Nat" });
    expect(readSignature("@x:Pair<@_:Nat -> Nat, Nat> -> Nat")).toEqual({ params: [{ name: "x", type: "Pair<@_:Nat -> Nat, Nat>" }], ret: "Nat" });
  });
});

describe("Bend source", () => {
  test("a quote or `#` that is a character starts no string and no comment", () => {
    const source = "def is_quote(c: Char) -> Bool:\n  same(c, '\"') # \"\n\nlaw L.a:\n  for +n: Nat\n  {f('#', n) == 0n : Nat}\n";
    const items = scanBend(source);
    expect(items.map((item) => item.kind)).toEqual(["def", "law"]);
    expect(items.flatMap((item) => (item.kind === "law" ? [item.body] : []))).toEqual(["  for +n: Nat\n  {f('#', n) == 0n : Nat}"]);
    expect(bareConstructors("case '\"': a\ncase Paid: \"b\"\n")).toEqual([{ line: 2, name: "Paid" }]);
  });
});

describe("work done once", () => {
  test("for each object, and for each text, an answer of undefined too", () => {
    const asked: unknown[] = [];
    const ofObject = oncePer((x: { readonly n: number }) => void asked.push(x.n));
    const one = { n: 1 };
    ofObject(one);
    ofObject(one);
    ofObject({ n: 1 });
    const ofText = oncePerText((text) => void asked.push(text));
    ofText("a");
    ofText("a");
    expect(asked).toEqual([1, 1, "a"]);
  });
});
