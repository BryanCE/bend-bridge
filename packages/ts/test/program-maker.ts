// Makes small random TypeScript functions in the forms bend-ts translates, inputs for them, and
// smaller versions of one that still shows a bug. Each function is a tree: its text with the parts
// that can be replaced, each with its type, so a smaller version is a part put in its parent's place.

/** A source of numbers in [0, 1). */
export type Rand = () => number;

/** mulberry32: a small seeded PRNG, so every function and input replays from its seed. */
export const prng = (seed: number): Rand => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (r: Rand, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: Rand, xs: readonly [T, ...T[]]): T => xs[int(r, 0, xs.length - 1)] ?? xs[0];

const TYPES = ["Nat", "Int", "boolean", "string", "Side", "Item", "Shape", "Nat[]", "string[]", "Item[]", "Nat | undefined"] as const;
type Type = (typeof TYPES)[number];

/** The types the functions use, as the source declares them. */
export const DECLARATIONS = [
  'import type { Int, Nat } from "@bend-bridge/ts";',
  'export type Side = "left" | "right" | "top";',
  "export type Item = { name: string; count: Nat; side: Side; limit?: Nat };",
  'export type Shape = { kind: "circle"; radius: Nat } | { kind: "box"; width: Nat; label: string } | { kind: "none" };',
  "",
].join("\n");

/** What each type's smallest value is written as: the end of every shrink. */
const SIMPLEST: Record<Type, string> = {
  Nat: "0", Int: "0", boolean: "true", string: '""', Side: '"left"', Item: '{ name: "", count: 0, side: "left" }', Shape: '{ kind: "none" }',
  "Nat[]": "[]", "string[]": "[]", "Item[]": "[]", "Nat | undefined": "undefined",
};

/** The types a literal of which says something. One of any other type is empty, and TypeScript often can't type it. */
const LITERAL: ReadonlySet<Type> = new Set(["Nat", "Int", "boolean", "string", "Side"]);

/** A piece of a function's source. Only a piece of the same type may take its place; `statement` is one that may be left out. */
type Code = { readonly type: Type | "statement"; readonly parts: readonly (string | Code)[] };
type Var = { readonly name: string; readonly type: Type };
export type Program = { readonly params: readonly Var[]; readonly result: Type; readonly body: readonly Code[] };

const textOf = (code: string | Code): string => (typeof code === "string" ? code : code.parts.map(textOf).join(""));

/** `program` as an exported function called `name`, on one line. */
export const sourceOf = (program: Program, name: string): string =>
  `export function ${name}(${program.params.map((p) => `${p.name}: ${p.type}`).join(", ")}): ${program.result} { ${program.body.map(textOf).join("").trim()} }`;

const WORDS = ['""', '"a"', '"ab"', '"-"', '"é"', '"😀"', '" b "', '","'] as const;
const TEXTS = ['"a"', '"-"', '" "', '","', '"😀"'] as const;

/** Makes expressions and statements out of the variables in scope. `depth` is how many more levels a piece may nest. */
class Maker {
  private names = 0;
  constructor(private readonly r: Rand) {}

  /** A name no other local has. */
  name(prefix: string): string {
    return `${prefix}${this.names++}`;
  }

  expression(type: Type, scope: readonly Var[], depth: number): Code {
    const vars = scope.filter((v) => v.type === type).map((v): Code => ({ type, parts: [v.name] }));
    const [first, ...rest] = vars;
    // The newest local half the time, so a loop's item and a statement's result are used.
    if (first && this.r() < (depth <= 0 ? 0.85 : 0.25)) return this.r() < 0.5 ? (rest.at(-1) ?? first) : pick(this.r, [first, ...rest]);
    if (depth <= 0) return LITERAL.has(type) || !first ? this.literal(type) : first;
    if (this.r() < 0.12) {
      const [test, yes, no] = [this.expression("boolean", scope, depth - 1), this.expression(type, scope, depth - 1), this.expression(type, scope, depth - 1)];
      return { type, parts: ["(", test, " ? ", yes, " : ", no, ")"] };
    }
    const forms = this.forms(scope, depth - 1)[type];
    return { type, parts: pick(this.r, forms)() };
  }

  literal(type: Type): Code {
    const { r } = this;
    switch (type) {
      case "Nat": return { type, parts: [String(pick(r, [0, 1, 2, 3, 7, 10, 100]))] };
      case "Int": return { type, parts: [String(pick(r, [0, 1, -1, 2, -3, 10, -10]))] };
      case "boolean": return { type, parts: [pick(r, ["true", "false"])] };
      case "string": return { type, parts: [pick(r, WORDS)] };
      case "Side": return { type, parts: [pick(r, ['"left"', '"right"', '"top"'])] };
      case "Item": case "Shape": case "Nat[]": case "string[]": case "Item[]": case "Nat | undefined": return { type, parts: [SIMPLEST[type]] };
    }
  }

  /** The ways to write a value of each type, with parts that nest `depth` deep. A row here is a form under test. */
  private forms(scope: readonly Var[], depth: number): Record<Type, readonly [() => Code["parts"], ...(() => Code["parts"])[]]> {
    const { r } = this;
    const e = (type: Type, more: readonly Var[] = []): Code => this.expression(type, [...scope, ...more], depth);
    /** A callback over a list's items: its parameter, and its body of type `type`. */
    const each = (item: Type, type: Type): readonly [string, Code] => {
      const x = this.name("x");
      return [x, e(type, [{ name: x, type: item }])];
    };
    const over = (list: Type, item: Type, method: string, type: Type) => (): Code["parts"] => {
      const [x, body] = each(item, type);
      return [e(list), `.${method}((${x}) => (`, body, "))"];
    };
    const small = (): string => String(int(r, 1, 9));
    const compared = pick(r, ["===", "!==", "<", "<=", ">", ">="]);
    const same = pick(r, ["===", "!=="]);
    return {
      Nat: [
        () => ["(", e("Nat"), " + ", e("Nat"), ")"],
        () => ["(", e("Nat"), ` * ${small()})`],
        () => { const [a, b] = [this.simple("Nat", scope), this.simple("Nat", scope)]; return ["(", `${a} >= ${b} ? ${a} - ${b} : `, e("Nat"), ")"]; },
        () => ["Math.floor(", e("Nat"), ` / ${small()})`],
        () => ["Math.ceil(", e("Nat"), ` / ${small()})`],
        () => ["(", e("Nat"), ` % ${small()})`],
        () => { const b = this.simple("Nat", scope); return [`(${b} !== 0 ? `, e("Nat"), ` % ${b} : `, e("Nat"), ")"]; },
        () => ["Math.min(", e("Nat"), ", ", e("Nat"), ")"],
        () => ["Math.max(", e("Nat"), ", ", e("Nat"), ")"],
        () => ["Math.abs(", e("Int"), ")"],
        () => [e("Nat[]"), ".length"],
        () => [e("string[]"), ".length"],
        () => ["[...", e("string"), "].length"],
        () => [e("Item"), ".count"],
        () => ["(", e("Nat | undefined"), " ?? ", e("Nat"), ")"],
        () => { const [x, m] = [this.name("x"), this.name("m")]; return [e("Nat[]"), `.reduce((${m}, ${x}) => `, this.expression("Nat", [...scope, { name: x, type: "Nat" }, { name: m, type: "Nat" }], Math.min(depth, 1)), ", 0)"]; },
        () => ["Math.max(0, ...", e("Nat[]"), ")"],
        () => { const s = this.simple("Shape", scope); return [`(${s}.kind === "circle" ? ${s}.radius : `, e("Nat"), ")"]; },
        () => { const s = this.simple("Shape", scope); return [`(${s}.kind !== "box" ? `, e("Nat"), ` : ${s}.width)`]; },
      ],
      Int: [
        () => ["(", e("Int"), " + ", e("Int"), ")"],
        () => ["(", e("Int"), " - ", e("Int"), ")"],
        () => ["(", e("Int"), ` * ${small()})`],
        () => ["(-(", e("Int"), "))"],
        () => ["Math.floor(", e("Int"), ` / ${small()})`],
        () => ["Math.trunc(", e("Int"), ` / ${small()})`],
        () => ["(", e("Int"), ` % ${small()})`],
        () => ["Math.sign(", e("Int"), ")"],
        () => [e("Nat[]"), ".indexOf(", e("Nat"), ")"],
        over("Item[]", "Item", "findIndex", "boolean"),
      ],
      boolean: [
        () => ["!", e("boolean")],
        () => ["(", e("boolean"), " && ", e("boolean"), ")"],
        () => ["(", e("boolean"), " || ", e("boolean"), ")"],
        () => ["(", e("Nat"), ` ${compared} `, e("Nat"), ")"],
        () => ["(", e("Int"), ` ${compared} `, e("Int"), ")"],
        () => ["(", e("string"), ` ${compared} `, e("string"), ")"],
        () => ["(", e("Side"), ` ${same} `, e("Side"), ")"],
        () => ["(", e("Nat | undefined"), ` ${same} undefined)`],
        () => ["(", e("Nat | undefined"), ` ${same} `, e("Nat"), ")"],
        () => ["(", e("Shape"), `.kind ${same} ${pick(r, ['"circle"', '"box"', '"none"'])})`],
        () => [e("string"), `.${pick(r, ["startsWith", "endsWith", "includes"])}(`, e("string"), ")"],
        () => [e("Nat[]"), ".includes(", e("Nat"), ")"],
        () => [e("string[]"), ".includes(", e("string"), ")"],
        over("Nat[]", "Nat", "some", "boolean"),
        over("Item[]", "Item", "every", "boolean"),
      ],
      string: [
        () => ["(", e("string"), " + ", e("string"), ")"],
        () => ["`${", e("string"), "}:${", e("Nat"), "}`"],
        () => ["String(", e("Int"), ")"],
        () => [e("string"), `.${pick(r, ["trim", "trimStart", "trimEnd"])}()`],
        () => [e("string"), `.${pick(r, ["replaceAll", "replace"])}(${pick(r, TEXTS)}, ${pick(r, WORDS)})`],
        () => [e("string"), ".concat(", e("string"), ")"],
        () => [e("string"), `.${pick(r, ["padStart", "padEnd"])}(${small()}, ${pick(r, ['"0"', '" "'])})`],
        () => [e("Item"), ".name"],
        () => [e("string[]"), `.join(${pick(r, WORDS)})`],
      ],
      Side: [() => [e("Item"), ".side"]],
      Item: [
        () => ["{ name: ", e("string"), ", count: ", e("Nat"), ", side: ", e("Side"), " }"],
        () => ["{ ...", e("Item"), ", count: ", e("Nat"), " }"],
        () => ["{ ...", e("Item"), ", limit: ", e("Nat"), ", side: ", e("Side"), " }"],
      ],
      Shape: [
        () => ['{ kind: "circle", radius: ', e("Nat"), " }"],
        () => ['{ kind: "box", width: ', e("Nat"), ", label: ", e("string"), " }"],
      ],
      "Nat[]": [
        () => ["[", e("Nat"), ", ", e("Nat"), "]"],
        () => ["[...", e("Nat[]"), ", ", e("Nat"), "]"],
        () => ["[", e("Nat"), ", ...", e("Nat[]"), "]"],
        () => [e("Nat[]"), ".concat(", e("Nat[]"), ")"],
        () => [e("Nat[]"), pick(r, [".slice(1)", ".slice(0, -1)", ".slice(-2)", ".toReversed()", ".toSorted((a, b) => a - b)", ".toSorted((a, b) => b - a)"])],
        () => ["[...new Set(", e("Nat[]"), ")]"],
        over("Nat[]", "Nat", "filter", "boolean"),
        over("Nat[]", "Nat", "map", "Nat"),
        over("Item[]", "Item", "map", "Nat"),
        over("Nat[]", "Nat", "flatMap", "Nat[]"),
      ],
      "string[]": [
        () => ["[...", e("string"), "]"],
        () => [e("string"), `.split(${pick(r, TEXTS)})`],
        () => ["[...", e("string[]"), ", ", e("string"), "]"],
        over("Item[]", "Item", "map", "string"),
        over("string[]", "string", "filter", "boolean"),
      ],
      "Item[]": [
        () => ["[...", e("Item[]"), ", ", e("Item"), "]"],
        () => [e("Item[]"), pick(r, [".toSorted((a, b) => a.count - b.count)", ".toReversed()", ".slice(1)"])],
        over("Item[]", "Item", "filter", "boolean"),
        over("Item[]", "Item", "map", "Item"),
      ],
      "Nat | undefined": [
        () => [e("Item"), ".limit"],
        () => [e("Nat[]"), pick(r, ["[0]", ".at(-1)", ".at(0)"])],
        over("Nat[]", "Nat", "find", "boolean"),
        over("Nat[]", "Nat", "findLast", "boolean"),
      ],
    };
  }

  /** A variable of `type`, which a test can speak of twice; a literal where there is none. */
  private simple(type: Type, scope: readonly Var[]): string {
    const [first, ...rest] = scope.filter((v) => v.type === type).map((v) => v.name);
    return first === undefined ? textOf(this.literal(type)) : pick(this.r, [first, ...rest]);
  }

  /** Up to `count` statements, then a return of `result`. */
  body(result: Type, scope: readonly Var[], count: number): Code[] {
    const returned: Code = { type: "statement", parts: ["return ", this.expression(result, scope, 3), "; "] };
    if (count === 0) return [returned];
    const { made, adds } = this.statement(result, scope);
    return [made, ...this.body(result, [...scope, ...adds], count - 1)];
  }

  /** One statement, and the local it leaves for the ones after it. */
  private statement(result: Type, scope: readonly Var[]): { readonly made: Code; readonly adds: readonly Var[] } {
    const { r } = this;
    const e = (type: Type, more: readonly Var[] = [], depth = 2): Code => this.expression(type, [...scope, ...more], depth);
    const statement = (parts: Code["parts"], ...adds: readonly Var[]) => ({ made: { type: "statement", parts } as const, adds });
    /** A `let` of a plain type that a loop goes on to change. */
    const total = (): Var => ({ name: this.name("t"), type: pick(r, ["Nat", "Int", "boolean", "string"]) });
    /** What a loop's round does with `t`, `more` being its own variables. */
    const round = (t: Var, more: readonly Var[]): Code["parts"] => {
      const set: Code = { type: "statement", parts: [`${t.name} = `, e(t.type, [t, ...more]), "; "] };
      const leave = pick(r, ["continue", "break"]);
      return pick<() => Code["parts"]>(r, [
        () => [set],
        () => ["if (", e("boolean", [t, ...more]), ") { ", set, "} "],
        () => ["if (", e("boolean", [t, ...more]), `) ${leave}; `, set],
        () => ["if (", e("boolean", [t, ...more]), ") return ", e(result, [t, ...more]), "; ", set],
      ])();
    };
    return pick<() => ReturnType<typeof statement>>(r, [
      () => { const type = pick(r, TYPES); const c = this.name("c"); return statement([`const ${c}: ${type} = `, e(type), "; "], { name: c, type }); },
      () => statement(["if (", e("boolean"), ") return ", e(result), "; "]),
      () => {
        const t = total(), item = pick(r, ["Nat", "Item"] as const), x: Var = { name: this.name("x"), type: item };
        return statement([`let ${t.name}: ${t.type} = `, e(t.type), `; for (const ${x.name} of `, e(`${item}[]`), ") { ", ...round(t, [x]), "} "], t);
      },
      () => {
        const t = total(), i: Var = { name: this.name("i"), type: "Nat" };
        return statement([`let ${t.name}: ${t.type} = `, e(t.type), `; for (let ${i.name} = 0; ${i.name} < ${this.simple("Nat", scope)}; ${i.name}++) { `, ...round(t, [i]), "} "], t);
      },
      () => {
        const out: Var = { name: this.name("out"), type: "Nat[]" }, x: Var = { name: this.name("x"), type: "Nat" };
        return statement([`const ${out.name}: Nat[] = []; for (const ${x.name} of `, e("Nat[]"), ") { if (", e("boolean", [x]), `) ${out.name}.push(`, e("Nat", [x]), "); } "], out);
      },
      () => {
        const side = this.simple("Side", scope);
        return statement([`switch (${side}) { case "left": return `, e(result), '; case "right": return ', e(result), "; default: break; } "]);
      },
      () => {
        const next: Var = { name: this.name("next"), type: "Item" };
        return statement([`const ${next.name}: Item = { ...`, e("Item"), ` }; ${next.name}.count = `, e("Nat"), "; "], next);
      },
      () => {
        const c = this.name("c");
        return statement([`let ${c}: Nat = `, e("Nat"), "; if (", e("boolean"), `) ${c} = `, e("Nat"), "; else ", `${c} += ${int(r, 1, 5)}; `], { name: c, type: "Nat" });
      },
    ])();
  }
}

/** `program` without the parameters its body doesn't name; it keeps one where it names none. */
function onlyNamed(program: Program): Program {
  const text = program.body.map(textOf).join("");
  const named = program.params.filter((p) => new RegExp(`\\b${p.name}\\b`).test(text));
  return { ...program, params: named.length ? named : program.params.slice(0, 1) };
}

/** A random function: up to three statements and a return, over parameters of any type. */
export function makeProgram(r: Rand): Program {
  const params = TYPES.flatMap((type, i): Var[] => [{ name: `p${i}`, type }, ...(type === "Nat" || type === "Int" ? [{ name: `q${i}`, type }] : [])]);
  const result = pick(r, TYPES);
  return onlyNamed({ params, result, body: new Maker(r).body(result, params, int(r, 0, 3)) });
}

const TEXT_INPUTS = ["", "a", "b", "ab", "a-b", " a ", "a,b", "é", "😀", "-", "a😀b", "0"] as const;

/** A value of `type` for a function to run on. Numbers are small, so sums and loops over them stay far from every limit. */
export function inputOf(r: Rand, type: Type): unknown {
  const listOf = (item: Type): unknown[] => Array.from({ length: int(r, 0, 4) }, () => inputOf(r, item));
  switch (type) {
    case "Nat": return pick(r, [0, 1, 2, int(r, 0, 12), int(r, 0, 60)]);
    case "Int": return pick(r, [0, 1, -1, int(r, -12, 12), int(r, -60, 60)]);
    case "boolean": return r() < 0.5;
    case "string": return pick(r, TEXT_INPUTS);
    case "Side": return pick(r, ["left", "right", "top"]);
    case "Item": return { name: pick(r, TEXT_INPUTS), count: inputOf(r, "Nat"), side: inputOf(r, "Side"), ...(r() < 0.5 ? { limit: inputOf(r, "Nat") } : {}) };
    case "Shape": return pick<unknown>(r, [{ kind: "none" }, { kind: "circle", radius: inputOf(r, "Nat") }, { kind: "box", width: inputOf(r, "Nat"), label: inputOf(r, "string") }]);
    case "Nat[]": return listOf("Nat");
    case "string[]": return listOf("string");
    case "Item[]": return listOf("Item");
    case "Nat | undefined": return r() < 0.3 ? undefined : inputOf(r, "Nat");
  }
}

/** Every piece inside `code`, itself left out. */
const inside = (code: Code): Code[] => code.parts.flatMap((p) => (typeof p === "string" ? [] : [p, ...inside(p)]));

/** `code` with one piece of it, or the whole, made smaller, each way there is. */
function smallerCode(code: Code): Code[] {
  const { type } = code;
  const own: Code[] = type === "statement"
    ? [{ type, parts: [] }]
    : [...inside(code).filter((c) => c.type === type), { type, parts: [SIMPLEST[type]] }];
  const within = code.parts.flatMap((part, i) => (typeof part === "string" ? [] : smallerCode(part).map((p): Code => ({ type, parts: code.parts.toSpliced(i, 1, p) }))));
  return [...own, ...within];
}

/** Smaller versions of `program`, smallest first. Some are not valid TypeScript: a statement may be gone whose local is still read. */
export function smaller(program: Program): Program[] {
  const size = sourceOf(program, "f").length;
  const bodies = program.body.flatMap((code, i) => smallerCode(code).map((c) => ({ ...program, body: program.body.toSpliced(i, 1, c) })));
  const seen = new Set<string>();
  return bodies
    .map((body) => onlyNamed(body))
    .map((made) => ({ made, source: sourceOf(made, "f") }))
    .filter(({ source }) => source.length < size && !seen.has(source) && seen.add(source))
    .sort((a, b) => a.source.length - b.source.length)
    .map(({ made }) => made);
}
