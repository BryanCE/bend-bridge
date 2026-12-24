// The type reader on its own: what it records about each TS shape.
import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { declsByName, usesInt, type Decl, type HostFn, type K, type Problem, type TypeSet } from "@bend-bridge/core";
import type { Codec } from "@bend-bridge/ts";
import { emitCodecs, tsTypeOf } from "../src/generator/emit.ts";
import { readFunctions } from "../src/generator/read-functions.ts";
import { readTypes } from "../src/generator/read-types.ts";
import { withProject } from "../src/generator/ts-project.ts";
import { NONE_STANDING } from "../src/generator/type-parameters.ts";
import { tsc, WORK, workCopy } from "./helpers.ts";
import { typesOf } from "./read.ts";

const r = await typesOf(join(import.meta.dir, "fixtures", "shapes", "src", "types.ts"), new Set());

test("one map builder per value type, with every host shape it is used with", () => {
  expect(r.problems).toEqual([]);
  expect(r.maps).toEqual([{ helper: "bendts.map_from0", value: { k: "num", bend: "Nat" }, styles: ["record", "map"] }]);
});

test("`x?: T | null` is nullish; null, undefined and `?:` keep their own style", () => {
  const absent = r.decls.find((d) => d.name === "Absent");
  expect(absent?.kind === "record" ? absent.fields.map((f) => [f.ts, f.type.k === "maybe" ? f.type.style : f.type.k]) : []).toEqual([
    ["a", "nullish"], ["b", "null"], ["c", "undefined"], ["d", "undefined"],
  ]);
});

test("Int used only through exported aliases still ships int.bend", () => {
  expect(r.decls.flatMap((d) => (d.kind === "record" ? d.fields : [])).some((f) => JSON.stringify(f.type).includes("Int"))).toBe(false);
  expect(r.inline).toContainEqual({ k: "num", bend: "Int" });
  expect(r.inline).toContainEqual({ k: "array", item: { k: "num", bend: "Int" } });
  expect(usesInt(r)).toBe(true);
});

test("a field named _ gets a name Bend can read, which no other field has", async () => {
  const file = join(workCopy("types-underscore"), "src", "types.ts");
  appendFileSync(file, "\nexport interface Held { _: string; f__: string }\n");
  const held = (await typesOf(file, new Set())).decls.find((d) => d.name === "Held");
  expect(held?.kind === "record" ? held.fields.map((f) => [f.ts, f.bend]) : []).toEqual([["_", "f__"], ["f__", "f___"]]);
});

test("readonly arrays and optional keys are recorded (#16, #3)", () => {
  const basket = r.decls.find((d) => d.name === "Basket");
  expect(basket?.kind === "record" ? basket.fields[0]!.type : undefined).toEqual({ k: "array", item: { k: "string" }, readonly: true });
  const absent = r.decls.find((d) => d.name === "Absent");
  expect(absent?.kind === "record" ? absent.fields.map((f) => [f.ts, f.optional ?? false]) : []).toEqual([["a", true], ["b", false], ["c", true], ["d", false]]);
});

test("cycles through arrays, plain number aliases and $ names are refused; colliding constructors get fresh names (#8, #24, #11, #15)", async () => {
  const bad = await typesOf(join(import.meta.dir, "fixtures", "shapes", "src", "bad.ts"), new Set());
  expect(bad.problems.map((p) => [p.where, p.problem])).toEqual([
    ["$Bad", "names starting with $ are reserved for the code bend-ts generates"],
    ["Nest[]", "this type contains itself only through arrays, maps or null, so it has no Bend type"],
    ["Amount", "plain `number` doesn't say which Bend number it is"],
  ]);
  const shipping = bad.decls.find((d) => d.name === "Shipping");
  expect(shipping?.kind === "enum" ? shipping.values.map((v) => v.ctor) : []).toEqual(["InStock", "ShippingInStock", "ShippingInStock2"]);
  expect(bad.decls.some((d) => d.name === "Ok")).toBe(true);
}, 600_000);

test("strictNullChecks off is one clear problem (#17)", async () => {
  const loose = await typesOf(join(import.meta.dir, "fixtures", "loose", "src", "types.ts"), new Set());
  expect(loose.problems).toEqual([{ where: "tsconfig", problem: "strictNullChecks is off, so TypeScript erases null and undefined from your types and bend-ts can't tell which fields may be absent", fix: 'set "strict": true (or "strictNullChecks": true) in the tsconfig that contains your types' }]);
}, 600_000);

test("each export is read by its declaration (R4 #12-#18, #25)", async () => {
  const r4 = await typesOf(join(import.meta.dir, "fixtures", "shapes", "src", "r4.ts"), new Set());
  expect(r4.problems.map((p) => [p.where, p.problem])).toEqual([
    ["Invoice", "class Invoice instances can't cross yet"],
    ["default", "a default export has no name for its Bend type"],
    ["Label", "type Label isn't supported"],
    ["Row.label", "type Label isn't supported"],
  ]);
  expect(r4.decls.some((d) => d.name === "Account")).toBe(true);
  expect(r4.decls.some((d) => d.name === "Wallet")).toBe(true);
  expect(r4.decls.some((d) => d.name === "Payer")).toBe(false);
  expect(r4.aliases).toEqual([{ name: "Payer", of: "Wallet" }]);
  const entry = r4.decls.find((d) => d.name === "Entry");
  expect(entry?.kind === "record" ? entry.fields.find((f) => f.ts === "when")?.type.k : undefined).toBe("ref");
  expect(r4.decls.some((d) => d.name === "Date")).toBe(true);
  const row = r4.decls.find((d) => d.name === "Row");
  expect(row?.kind === "record" ? row.fields.find((f) => f.ts === "label")?.type.k : undefined).not.toBe("num");
  expect(r4.problems.some((p) => p.problem.includes("only through arrays"))).toBe(false);
  expect(r4.decls.some((d) => d.name === "TreeNode")).toBe(true);
  const action = r4.decls.find((d) => d.name === "Action");
  expect(action?.kind === "union" ? action.tagKey : undefined).toBe("");
  expect(action?.kind === "union" ? action.cases.map((c) => c.tag) : []).toEqual(["pay", "refund"]);
}, 600_000);

/** A project of these files and no types file, read as a build reads it: the types its tagged functions reach, and the problems in the functions. */
const reached = (name: string, files: Readonly<Record<string, string>>): Promise<{ readonly types: TypeSet; readonly fns: readonly HostFn[]; readonly problems: readonly Problem[]; readonly dir: string }> => {
  const dir = join(WORK, name);
  rmSync(dir, { recursive: true, force: true });
  const sources = { "tsconfig.json": '{ "compilerOptions": { "strict": true, "module": "nodenext", "noEmit": true, "allowImportingTsExtensions": true, "types": [] }, "include": ["src"] }', ...files };
  for (const [file, text] of Object.entries(sources)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return withProject(join(dir, "tsconfig.json"), undefined, async (project) => {
    const reading = await readTypes(project, undefined, new Set());
    const { fns, problems } = await readFunctions(project, reading.kOf, reading.decls, "@bend-bridge/ts", (f) => f.slice(dir.length + 1), []);
    return { types: reading.finish(), fns, problems, dir };
  });
};

test("with no types file, a signature's types are read from the files that declare them, at any depth", async () => {
  const { types, problems, dir } = await reached("reached-types", {
    "src/role.ts": 'export type Role = "owner" | "viewer";\n',
    "src/user.ts": 'import type { Role } from "./role.ts";\nexport interface User { name: string; role: Role; backup: Role | null; address: { city: string } }\n',
    // Nobody selected these, so the class and the `any` are no problem.
    "src/unused.ts": "export class Session { id = 1 }\nexport type Loose = { x: any };\n",
    "src/app.ts": 'import type { User } from "./user.ts";\n/** @bend-ts */\nexport function same(users: User[]): User[] { return users; }\n',
  });
  expect(problems).toEqual([]);
  expect(types.problems).toEqual([]);
  expect(types.decls.map((d) => [d.name, d.tsExpr, d.declaredIn?.slice(dir.length + 1)]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([
    ["Role", "$App.Role", "src/role.ts"],
    ["User", "$App.User", "src/user.ts"],
    ["UserAddress", '$App.User["address"]', "src/user.ts"],
  ]);
}, 600_000);

test("two files that declare one type name are both read, and the second is renamed", async () => {
  const { types, problems } = await reached("reached-twice", {
    "src/a.ts": 'export type Tier = "small" | "large";\n/** @bend-ts */\nexport function a(t: Tier): Tier { return t; }\n',
    "src/b.ts": 'export type Tier = "free" | "paid";\n/** @bend-ts */\nexport function b(t: Tier): Tier { return t; }\n',
  });
  expect(problems).toEqual([]);
  expect(types.decls.map((d) => [d.name, d.bendName, d.kind === "enum" ? new Set(d.values.map((v) => v.value)) : d.kind])).toEqual([
    ["Tier", "Tier", new Set(["small", "large"])],
    ["Tier2", "TierData", new Set(["free", "paid"])],
  ]);
  expect(types.renames).toEqual(["type Tier is named TierData in Bend (Tier is taken)"]);
}, 600_000);

test("a type a signature uses must be exported, and one with no reading must get a name", async () => {
  const { problems } = await reached("reached-unexported", {
    "src/app.ts": 'type Tier = "small" | "large";\n/** @bend-ts */\nexport function tier(t: Tier): boolean { return true; }\n/** @bend-ts */\nexport function boxed(at: Box<string>): boolean { return true; }\n/** @bend-ts */\nexport function mixed(at: { city: string } | { zip: string }): boolean { return true; }\ntype Box<T> = { held: T };\n',
  });
  expect(problems).toEqual([
    { where: "src/app.ts:3 parameter t", problem: "type Tier is used by tier's signature and isn't exported", fix: "export it, so the generated code can name it" },
    { where: "src/app.ts:5 parameter at", problem: "type Box is used by boxed's signature and isn't exported", fix: "export it, so the generated code can name it" },
    { where: "src/app.ts:7 parameter at", problem: "type { city: string; } | { zip: string; } has no name in your source, so the generated code can't refer to it", fix: "declare it as a type of its own, e.g. `export type Receipt = ...`, and use that name here" },
  ]);
}, 600_000);

describe("a type written in place", () => {
  /** The parameters' types of the function `name`. */
  const paramsOf = (fns: readonly HostFn[], name: string): readonly K[] | undefined => fns.find((f) => f.name === name)?.params.map((p) => p.k);
  const names = (types: TypeSet): string[] => types.decls.map((d) => d.name).sort();
  const ref = (name: string): K => ({ k: "ref", name });
  /** A declaration as Bend sees it, under one name for every type. */
  const unnamed = (d: Decl | undefined): string => JSON.stringify({ ...d, tsExpr: undefined, declaredIn: undefined }).replaceAll(d?.name ?? "", "X");

  test("a union of string literals reads as its named twin does, but for the name", async () => {
    const inline = await reached("inline-union", { "src/app.ts": '/** @bend-ts */\nexport function badge(status: "open" | "closed"): boolean { return status === "open"; }\n' });
    const named = await reached("inline-union-named", { "src/app.ts": 'export type Status = "open" | "closed";\n/** @bend-ts */\nexport function badge(status: Status): boolean { return status === "open"; }\n' });
    expect([inline.problems, named.problems]).toEqual([[], []]);
    expect([names(inline.types), names(named.types)]).toEqual([["BadgeStatus"], ["Status"]]);
    expect(unnamed(inline.types.decls[0])).toBe(unnamed(named.types.decls[0]));
  }, 600_000);

  test("one structure has one declaration, named after its first site", async () => {
    const { types, fns, problems } = await reached("inline-shared", {
      "src/app.ts": '/** @bend-ts */\nexport function badge(status: "open" | "closed", at: { x: string; y: boolean }): boolean { return at.y; }\n/** @bend-ts */\nexport function label(s: "closed" | "open", to: { y: boolean; x: string }): boolean { return to.y; }\n',
    });
    expect(problems).toEqual([]);
    expect(names(types)).toEqual(["BadgeAt", "BadgeStatus"]);
    expect(paramsOf(fns, "label")).toEqual([ref("BadgeStatus"), ref("BadgeAt")]);
  }, 600_000);

  test("the structure of one named type uses that type, wherever the named one is read", async () => {
    const badge = '/** @bend-ts */\nexport function badge(status: "open" | "closed"): boolean { return IS; }\n';
    const status = 'export type Status = "open" | "closed";\n';
    const label = "export function label(s: Status): boolean { return true; }\n";
    const LAW = 'import { eq, law } from "@bend-bridge/ts";\nimport { badge, type Status } from "./app.ts";\nexport const steady = law((s: Status) => eq(badge(s), badge(s)));\n';
    const later: Readonly<Record<string, Readonly<Record<string, string>>>> = {
      signature: { "src/app.ts": `${badge.replace("IS", "true")}/** @bend-ts */\n${label}${status}` },
      helper: { "src/app.ts": badge.replace("IS", "label(status)") + label + status },
      constant: { "src/app.ts": `${badge.replace("IS", "status === FIRST")}const FIRST: Status = "open";\n${status}` },
      law: { "src/app.ts": badge.replace("IS", "true") + status, "src/app.laws.ts": LAW },
      field: { "src/app.ts": `${badge.replace("IS", "true")}/** @bend-ts */\nexport function shut(door: Door): boolean { return true; }\nexport interface Door { status: Status; was: "closed" | "open" | null }\n${status}` },
    };
    for (const [place, files] of Object.entries(later)) {
      const { types, fns, problems } = await reached(`inline-named-${place}`, files);
      expect([place, problems]).toEqual([place, []]);
      expect([place, names(types)]).toEqual([place, place === "field" ? ["Door", "Status"] : ["Status"]]);
      expect(paramsOf(fns, "badge")).toEqual([ref("Status")]);
    }
  }, 600_000);

  test("two named types of its structure leave it a declaration of its own", async () => {
    const { types, problems } = await reached("inline-ambiguous", {
      "src/app.ts": 'export type A = "x" | "y";\nexport type B = "x" | "y";\n/** @bend-ts */\nexport function three(a: A, b: B, c: "x" | "y"): boolean { return true; }\n',
    });
    expect(problems).toEqual([]);
    expect(names(types)).toEqual(["A", "B", "ThreeC"]);
  }, 600_000);

  test("a name the app declares is left to it", async () => {
    const { types, problems } = await reached("inline-collision", {
      "src/app.ts": '/** @bend-ts */\nexport function badge(status: "open" | "closed"): boolean { return true; }\n/** @bend-ts */\nexport function other(s: BadgeStatus): boolean { return true; }\nexport type BadgeStatus = "new" | "old";\n',
    });
    expect(problems).toEqual([]);
    expect(types.decls.map((d) => [d.name, d.bendName])).toEqual([["BadgeStatus2", "BadgeStatus2"], ["BadgeStatus", "BadgeStatus"]]);
  }, 600_000);

  test("objects, results, tagged unions, tuples and a law's parameter are read, and the codecs type-check against the app", async () => {
    const { types, problems, dir } = await reached("inline-objects", {
      "src/role.ts": 'export type Role = "owner" | "viewer";\n',
      "src/app.ts": [
        'import type { Nat } from "@bend-bridge/ts";',
        'import type { Role } from "./role.ts";',
        "export interface Leaf { kind: \"leaf\"; n: Nat }",
        "export interface Fork { kind: \"fork\"; kids: (Leaf | Fork)[] }",
        "/** @bend-ts */",
        "export function place(at: { role: Role; readonly count: Nat; note?: string; home: { city: string | null }; span: [Nat, boolean] }): { ok: boolean } { return { ok: true }; }",
        "/** @bend-ts */",
        'export function step(by: { type: "add"; n: Nat } | { type: "reset" }, tree: Leaf | Fork): boolean { return true; }',
        "",
      ].join("\n"),
      "src/app.laws.ts": 'import { eq, law } from "@bend-bridge/ts";\nimport { place } from "./app.ts";\nexport const steady = law((s: { a: string }) => eq(s, s));\n',
    });
    expect(problems).toEqual([]);
    expect(types.decls.map((d) => [d.name, d.kind]).sort((a, b) => a[0]!.localeCompare(b[0]!))).toEqual([
      ["PlaceAt", "record"], ["PlaceAtHome", "record"], ["PlaceAtSpan", "tuple"], ["PlaceResult", "record"], ["Role", "enum"], ["SteadyS", "record"], ["StepBy", "union"], ["StepTree", "union"],
    ]);
    const out = join(dir, "src", "types.gen.ts");
    writeFileSync(out, emitCodecs(types, out, undefined, undefined, { runtime: "@bend-bridge/ts", importExtension: ".ts" }));
    // A codec is invariant in the app's type, so each line holds only when the written type is the parameter's own.
    const holds = (codec: string, type: string): string => `export const as${codec}: Codec<${type}, B_${codec}> = ${codec};\n`;
    writeFileSync(
      join(dir, "src", "use.ts"),
      'import type { Codec } from "@bend-bridge/ts";\nimport type { place, step } from "./app.ts";\nimport { PlaceAt, PlaceResult, StepBy, StepTree, type B_PlaceAt, type B_PlaceResult, type B_StepBy, type B_StepTree } from "./types.gen.ts";\n' +
        holds("PlaceAt", "Parameters<typeof place>[0]") + holds("PlaceResult", "ReturnType<typeof place>") + holds("StepBy", "Parameters<typeof step>[0]") + holds("StepTree", "Parameters<typeof step>[1]"),
    );
    expect(tsc(dir)).toEqual({ code: 0, out: "" });
  }, 600_000);
});

describe("a generic type used at concrete types", () => {
  const NAT = 'import type { Nat } from "@bend-bridge/ts";\n';
  const RESULT = "export type Result<T> = { ok: true; value: T } | { ok: false; reason: string };\n";
  const tagged = (declared: string): string => `/** @bend-ts */\nexport function ${declared}\n`;
  const paramsOf = (fns: readonly HostFn[], name: string): readonly K[] | undefined => fns.find((f) => f.name === name)?.params.map((p) => p.k);
  const ref = (name: string): K => ({ k: "ref", name });
  const names = (types: TypeSet): string[] => types.decls.map((d) => d.name).sort();
  /** Each declaration as people read it. */
  const shown = (types: TypeSet): string[] => types.decls.map((d) => tsTypeOf(ref(d.name), declsByName(types))).sort();
  /** The generated codecs of `types`, written beside the app in `dir`. */
  const codecs = async (types: TypeSet, dir: string): Promise<Readonly<Record<string, Codec<unknown, unknown>>>> => {
    const out = join(dir, "src", "types.gen.ts");
    writeFileSync(out, emitCodecs(types, out, undefined, undefined, { runtime: "@bend-bridge/ts", importExtension: ".ts" }));
    return (await import(out)) as Readonly<Record<string, Codec<unknown, unknown>>>;
  };

  test("is one declaration for each list of arguments, and its codecs round-trip", async () => {
    const { types, fns, problems, dir } = await reached("instances", {
      "src/result.ts": RESULT,
      "src/app.ts": `${NAT}import type { Result } from "./result.ts";\nexport type Cents = Nat;\n${tagged("priced(a: Result<Nat>, b: Result<string>): Result<Nat> { return a; }")}${tagged("again(a: Result<Cents>, b?: Result<Nat> | null): boolean { return true; }")}`,
    });
    expect([problems, types.problems]).toEqual([[], []]);
    expect(names(types)).toEqual(["ResultNat", "ResultString"]);
    expect(shown(types)).toEqual(["Result<Nat>", "Result<string>"]);
    expect(paramsOf(fns, "priced")).toEqual([ref("ResultNat"), ref("ResultString")]);
    expect(fns.find((f) => f.name === "priced")?.ret).toEqual(ref("ResultNat"));
    expect(paramsOf(fns, "again")).toEqual([ref("ResultNat"), { k: "maybe", inner: ref("ResultNat"), style: "nullish" }]);
    const fieldsAt = (name: string, tag: boolean): unknown => {
      const d = types.decls.find((x) => x.name === name);
      return d?.kind === "union" ? d.cases.find((c) => c.tag === tag)?.fields.map((f) => [f.ts, f.type]) : undefined;
    };
    expect([fieldsAt("ResultNat", true), fieldsAt("ResultNat", false)]).toEqual([[["value", { k: "num", bend: "Nat" }]], [["reason", { k: "string" }]]]);
    expect([fieldsAt("ResultString", true), fieldsAt("ResultString", false)]).toEqual([[["value", { k: "string" }]], [["reason", { k: "string" }]]]);
    const generated = await codecs(types, dir);
    expect(tsc(dir)).toEqual({ code: 0, out: "" });
    for (const [name, value] of [["ResultNat", 7], ["ResultString", "seven"]] as const)
      for (const result of [{ ok: true, value }, { ok: false, reason: "none" }]) expect(generated[name]?.fromBend(generated[name].toBend(result))).toEqual(result);
    expect(() => generated.ResultNat?.toBend({ ok: true, value: "seven" })).toThrow();
  }, 600_000);

  test("takes app types, lists, other instances and types written in place, in an interface or an alias, at any depth", async () => {
    const { types, problems, dir } = await reached("instances-nested", {
      "src/order.ts": `${NAT}export interface Order { id: string; total: Nat }\n`,
      "src/page.ts": "export interface Page<T> { items: T[]; next: Page<T> | null; meta: { first: T | null } }\nexport type Pair<A, B> = { left: A; right: B };\n",
      "src/app.ts": `${NAT}import type { Order } from "./order.ts";\nimport type { Page, Pair } from "./page.ts";\nexport interface Shelf { page: Page<Order>; hidden: Hidden<Nat> }\ntype Hidden<T> = { held: T };\n${tagged('page(a: Page<Order>, b: Pair<Page<Order>, string[]>, c: Pair<"x" | "y", Nat | null>, d: Shelf): Page<Order> { return a; }')}`,
    });
    expect([problems, types.problems]).toEqual([[], []]);
    expect(shown(types)).toEqual(['"x" | "y"', "Order", 'Page<Order>', 'Page<Order>["meta"]', 'Pair<"x" | "y", Nat | null>', "Pair<Page<Order>, string[]>", "Shelf", 'Shelf["hidden"]']);
    expect(names(types)).toEqual(["HiddenNat", "Order", "PageCValue", "PageOrder", "PageOrderMeta", "PairPageCValueMaybeNat", "PairPageOrderStringArray", "Shelf"]);
    const generated = await codecs(types, dir);
    expect(tsc(dir)).toEqual({ code: 0, out: "" });
    const page = { items: [{ id: "a", total: 3 }], next: null, meta: { first: null } };
    const pair = { left: { ...page, next: page }, right: ["r"] };
    expect(generated.PairPageOrderStringArray?.fromBend(generated.PairPageOrderStringArray.toBend(pair))).toEqual(pair);
  }, 600_000);

  test("is the same declaration where a type of its structure is written in place, and in the body of a generic function", async () => {
    const { types, fns, problems } = await reached("instances-shared", {
      "src/app.ts": `${NAT}${tagged("early(r: { ok: true; value: Nat } | { ok: false; reason: string }): boolean { return true; }")}${RESULT}function wrap<T>(value: T): Result<T> { const made: Result<T> = { ok: true, value }; return made; }\n${tagged("whole(n: Nat): Result<Nat> { return wrap(n); }")}${tagged("text(s: string): Result<string> { return wrap(s); }")}`,
    });
    expect(problems).toEqual([]);
    expect(names(types)).toEqual(["ResultNat", "ResultString"]);
    expect(paramsOf(fns, "early")).toEqual([ref("ResultNat")]);
    expect(fns.filter((f) => f.name.startsWith("wrap<")).map((f) => f.ret)).toEqual([ref("ResultNat"), ref("ResultString")]);
  }, 600_000);

  test("leaves a name the app declares to it", async () => {
    const { types, problems } = await reached("instances-collision", {
      "src/app.ts": `${NAT}${RESULT}${tagged("same(a: Result<Nat>, b: ResultNat): boolean { return true; }")}export type ResultNat = { n: Nat };\n`,
    });
    expect(problems).toEqual([]);
    expect(names(types)).toEqual(["ResultNat", "ResultNat2"]);
  }, 600_000);

  test("is read from a types file too, where an export that names one keeps its name", async () => {
    const { dir } = await reached("instances-types-file", {
      "src/box.ts": "export interface Box<T> { held: T }\n",
      "src/types.ts": `${NAT}import type { Box } from "./box.ts";\nexport type Count = Box<Nat>;\nexport interface Shelf { a: Box<Nat>; b: Box<string>; c: Box<string> | null; d: Box<{ city: string }> }\nexport type Label = Box<string>;\nexport type Tag = Box<string>;\n`,
    });
    const types = await typesOf(join(dir, "src", "types.ts"), new Set());
    expect(types.problems).toEqual([]);
    // The first export of one use names it, though a field reaches it before that; a second export is an alias.
    expect(types.aliases).toEqual([{ name: "Tag", of: "Label" }]);
    const shelf = types.decls.find((d) => d.name === "Shelf");
    expect(shelf?.kind === "record" ? shelf.fields.map((f) => f.type) : []).toEqual([ref("Count"), ref("Label"), { k: "maybe", inner: ref("Label"), style: "null" }, ref("BoxShelfDValue")]);
    const out = join(dir, "src", "types.gen.ts");
    writeFileSync(out, emitCodecs(types, out, join(dir, "src", "types.ts"), undefined, { runtime: "@bend-bridge/ts", importExtension: ".ts" }));
    expect(tsc(dir)).toEqual({ code: 0, out: "" });
  }, 600_000);

  test("is refused where it is used when an argument has no Bend type, a type parameter is open, it is a class, or it has no end", async () => {
    const { problems } = await reached("instances-refused", {
      "src/app.ts": [
        NAT.trim(),
        RESULT.trim(),
        "export interface Open<T> { result: Result<T> }",
        "export interface Nest<T> { held: T; next: Nest<T[]> | null }",
        "export class Cell<T> { constructor(readonly held: T) {} }",
        "/** @bend-ts */ export function a(r: Result<number>): boolean { return true; }",
        "/** @bend-ts */ export function b(r: Result<Set<string>>): boolean { return true; }",
        "/** @bend-ts */ export function c(r: Cell<string>): boolean { return true; }",
        "/** @bend-ts */ export function d(r: Nest<Nat>): boolean { return true; }",
        "/** @bend-ts */ export function e(r: Result<Missing>): boolean { return true; }",
        "interface Missing { n: Nat }",
        "",
      ].join("\n"),
    });
    const [endless, ...others] = [...problems].sort((x, y) => Number(y.problem.startsWith("Nest")) - Number(x.problem.startsWith("Nest")));
    expect(others.map((p) => [p.where, p.problem])).toEqual([
      ["src/app.ts:6 parameter r number in Result<number>", "plain `number` doesn't say which Bend number it is"],
      ["src/app.ts:7 parameter r Set<string> in Result<Set<string>>", "a Set has no Bend type yet"],
      ["src/app.ts:8 parameter r", "class Cell instances can't cross yet"],
      ["src/app.ts:10 parameter r Missing in Result<Missing>", "type Missing is used by e's signature and isn't exported"],
    ]);
    expect(endless?.where.startsWith("src/app.ts:9 parameter r.next")).toBe(true);
    expect(endless?.problem).toBe("Nest uses itself with a type made from its own type arguments, so there is no end to the types it needs");
  }, 600_000);

  test("that the types file exports is read at each use, and is no problem where nothing uses it", async () => {
    const { dir } = await reached("instances-exported", {
      "src/page.ts": "export interface Page<T> { items: T[] }\n",
      "src/types.ts": `${NAT}export type { Page } from "./page.ts";\nimport type { Page } from "./page.ts";\n${RESULT}export type Unused<T> = { result: Result<T> };\nexport type Tagged<T> = string;\nexport interface Held<T> { held: T }\nexport interface Order { total: Result<Nat>; note: Result<string>; was: Held<Result<Nat>> | null; pages: Page<string> }\nexport type Count = Result<Nat>;\n`,
    });
    const file = join(dir, "src", "types.ts");
    const types = await typesOf(file, new Set());
    expect(types.problems).toEqual([]);
    expect(names(types)).toEqual(["Count", "HeldCount", "Order", "PageString", "ResultString"]);
    expect(types.inline).toEqual([]);
    const out = join(dir, "src", "types.gen.ts");
    writeFileSync(out, emitCodecs(types, out, file, undefined, { runtime: "@bend-bridge/ts", importExtension: ".ts" }));
    expect(tsc(dir)).toEqual({ code: 0, out: "" });
  }, 600_000);

  test("with a type parameter that is still open is refused", async () => {
    const { dir } = await reached("instances-open", { "src/types.ts": "export type Open<T> = { held: T[] };\n" });
    const file = join(dir, "src", "types.ts");
    const problems = await withProject(file, undefined, async (project) => {
      const { kOf } = await readTypes(project, file, new Set());
      const module = await project.checker.getSymbolOfSourceFile(file);
      const open = module && (await project.checker.getMemberInModuleExports(module, "Open"));
      const held = open && (await project.checker.getPropertyOfType(await project.checker.getDeclaredTypeOfSymbol(open), "held"));
      if (!held) throw new Error("Open has no field held");
      const reading = await kOf.read(await project.checker.getTypeOfSymbol(held), "Open.held", "Open", undefined, NONE_STANDING);
      return "problems" in reading ? reading.problems.map((p) => [p.where, p.problem]) : reading;
    });
    expect(problems).toEqual([["Open.held[]", "a generic type parameter can't cross into Bend"]]);
  }, 600_000);
});

describe("`Readonly<X>`", () => {
  const NAT = 'import type { Nat } from "@bend-bridge/ts";\n';
  const names = (types: TypeSet): string[] => types.decls.map((d) => d.name).sort();

  test("reads as X in every place a type is read", async () => {
    const { types, fns, problems } = await reached("readonly-places", {
      "src/app.ts": `${NAT}
// The names of a \`Readonly<...>\` come first, so none of them can take the type's own place.
export type Frozen = Readonly<Terms>;
export type FrozenEvent = Readonly<Event>;
export interface Terms { days: Nat }
export type Event = { type: "pay"; terms: Readonly<Terms> } | { type: "stop" };
export type Pair = [Nat, string];
export interface Held { one: Readonly<Terms>; left?: Readonly<Terms>; none: Readonly<Terms> | null; list: readonly Readonly<Terms>[]; by: Readonly<Record<string, Readonly<Terms>>>; last: Readonly<Event> | null }
/** @bend-ts */
export function same(held: Held, one: Readonly<Terms>, twice: Readonly<Readonly<Terms>>, frozen: Frozen, list: Readonly<Terms[]>, by: Readonly<Record<string, Nat>>, event: Readonly<Event>, named: FrozenEvent, pair: Readonly<Pair>): Readonly<Terms> { return one; }
function kept<T>(x: Readonly<T>): Readonly<T> { return x; }
/** @bend-ts */
export function through(terms: Terms): Terms { return kept<Terms>(terms); }
`,
    });
    expect([problems, types.problems]).toEqual([[], []]);
    expect(names(types)).toEqual(["Event", "Held", "Pair", "Terms"]);
    const shown = (k: K): string => tsTypeOf(k, declsByName(types));
    const signature = (name: string): readonly string[] => fns.filter((f) => f.name === name).flatMap((f) => [...f.params.map((p) => shown(p.k)), shown(f.ret)]);
    expect(signature("same")).toEqual(["Held", "Terms", "Terms", "Terms", "readonly Terms[]", "Record<string, Nat>", "Event", "Event", "Pair", "Terms"]);
    expect(signature("kept<Terms>")).toEqual(["Terms", "Terms"]);
    const held = types.decls.find((d) => d.name === "Held");
    expect(held?.kind === "record" ? held.fields.map((f) => shown(f.type)) : []).toEqual(["Terms", "Terms | undefined", "Terms | null", "readonly Terms[]", "Record<string, Terms>", "Event | null"]);
  }, 600_000);

  test("goes by the app's name for it where X has none, or isn't exported", async () => {
    const { types, problems } = await reached("readonly-named", {
      "src/app.ts": `export type Row = Readonly<{ id: string }>;
type Hidden = { city: string };
export type Shown = Readonly<Hidden>;
/** @bend-ts */
export function same(row: Row, rows: readonly Row[], shown: Shown): Row { return row; }
`,
    });
    expect([problems, types.problems]).toEqual([[], []]);
    expect(types.decls.map((d) => [d.name, d.tsExpr]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([["Hidden", "$App.Shown"], ["Row", "$App.Row"]]);
  }, 600_000);

  test("that the types file exports is another name of X, and its codec type-checks", async () => {
    const { dir } = await reached("readonly-exported", {
      "src/types.ts": `${NAT}export type Frozen = Readonly<Terms>;\nexport interface Terms { days: Nat; was: Frozen | null }\nexport type Row = Readonly<{ id: string }>;\nexport interface Held { row: Row; terms: Readonly<Terms> }\n`,
    });
    const file = join(dir, "src", "types.ts");
    const types = await typesOf(file, new Set());
    expect(types.problems).toEqual([]);
    expect(names(types)).toEqual(["Held", "Row", "Terms"]);
    expect(types.aliases).toEqual([{ name: "Frozen", of: "Terms" }]);
    const out = join(dir, "src", "types.gen.ts");
    writeFileSync(out, emitCodecs(types, out, file, undefined, { runtime: "@bend-bridge/ts", importExtension: ".ts" }));
    expect(tsc(dir)).toEqual({ code: 0, out: "" });
  }, 600_000);
});

describe("an enum", () => {
  const LEVEL = 'export enum Level { Free = "free", Pro = "pro" }\n';

  test("reads as the union of its members' strings, under its own name, wherever a type mentions it", async () => {
    const { types, fns, problems, dir } = await reached("enum-named", {
      "src/level.ts": `${LEVEL}export enum Only { One = "one" }\n`,
      "src/app.ts": 'import type { Level, Only } from "./level.ts";\nexport interface User { level: Level; was: Level | null; next?: Level; only: Only }\n/** @bend-ts */\nexport function same(user: User, level: Level, only: Only): User { return user; }\n',
    });
    expect([problems, types.problems]).toEqual([[], []]);
    const [level, only] = [{ k: "ref", name: "Level" }, { k: "ref", name: "Only" }] as const;
    expect(fns[0]?.params.map((p) => p.k)).toEqual([{ k: "ref", name: "User" }, level, only]);
    const user = types.decls.find((d) => d.name === "User");
    expect(user?.kind === "record" ? user.fields.map((f) => f.type) : []).toEqual([level, { k: "maybe", inner: level, style: "null" }, { k: "maybe", inner: level, style: "undefined" }, only]);
    const declaredIn = join(dir, "src", "level.ts");
    expect(types.decls.filter((d) => d.kind === "enum")).toEqual([
      { kind: "enum", name: "Level", bendName: "Level", tsExpr: "$App.Level", declaredIn, values: [{ value: "free", ctor: "Free" }, { value: "pro", ctor: "Pro" }] },
      { kind: "enum", name: "Only", bendName: "Only", tsExpr: "$App.Only", declaredIn, values: [{ value: "one", ctor: "One" }] },
    ]);
  }, 600_000);

  test("its codec type-checks against the enum itself", async () => {
    const { types, problems, dir } = await reached("enum-codec", {
      "src/app.ts": `${LEVEL}export type Plan = { level: Level.Free } | { level: Level.Pro; seats: string };\n/** @bend-ts */\nexport function same(level: Level, plan: Plan): Level { return level; }\n`,
    });
    expect(problems).toEqual([]);
    const out = join(dir, "src", "types.gen.ts");
    writeFileSync(out, emitCodecs(types, out, undefined, undefined, { runtime: "@bend-bridge/ts", importExtension: ".ts" }));
    writeFileSync(join(dir, "src", "use.ts"), 'import type { Codec } from "@bend-bridge/ts";\nimport type { Level as App } from "./app.ts";\nimport { Level, type B_Level } from "./types.gen.ts";\nexport const asLevel: Codec<App, B_Level> = Level;\n');
    expect(tsc(dir)).toEqual({ code: 0, out: "" });
  }, 600_000);

  test("one whose members aren't all string literals, or that is const, is refused", async () => {
    const enums = ["enum E { A, B }", "enum E { A = 1 }", "const enum E { A = \"a\" }", "enum E { A = \"a\", B = \"b\".length }", "enum E { A = \"a\", B = A }"];
    const refusal = (where: string): Problem => ({ where, problem: "only enums whose members are string literals are translated", fix: "give each member a string value, or use a union of string literals" });
    for (const [i, declared] of enums.entries()) {
      const { problems } = await reached(`enum-refused-${i}`, { "src/app.ts": `export ${declared}\n/** @bend-ts */\nexport function f(e: E): boolean { return true; }\n/** @bend-ts */\nexport function g(on: boolean): boolean { const e = E.A; return on; }\n` });
      expect([declared, problems]).toEqual([declared, [refusal("src/app.ts:3 parameter e"), refusal("src/app.ts:5 E.A")]]);
    }
    const { problems } = await reached("enum-refused-tag", { "src/app.ts": 'const enum E { A = "a", B = "b" }\nexport type U = { kind: E.A } | { kind: E.B; on: boolean };\n/** @bend-ts */\nexport function f(u: U): boolean { return true; }\n' });
    expect(problems).toEqual([refusal("src/app.ts:4 parameter u.kind")]);
  }, 600_000);
});

describe("a union tagged by a boolean", () => {
  const app = (types: string, type: string): Readonly<Record<string, string>> => ({ "src/app.ts": `${types}\n/** @bend-ts */\nexport function same(r: ${type}): ${type} { return r; }\n` });
  const RESULT = "{ ok: true; seats: string } | { ok: false; reason: string }";
  const text = (name: string) => ({ ts: name, bend: name, type: { k: "string" } }) as const;

  test("has one case per member, and its codec type-checks against the app's type, named or written in place", async () => {
    for (const [name, files] of [["bool-named", app(`export type Result = ${RESULT};`, "Result")], ["bool-in-place", app("", RESULT)]] as const) {
      const { types, problems, dir } = await reached(name, files);
      expect([problems, types.problems]).toEqual([[], []]);
      const [d] = types.decls;
      const cases = d?.kind === "union" ? [...d.cases].sort((a, b) => Number(b.tag) - Number(a.tag)) : [];
      expect(d?.kind === "union" ? d.tagKey : undefined).toBe("ok");
      expect(cases).toEqual([{ tag: true, ctor: `${d?.bendName}True`, fields: [text("seats")] }, { tag: false, ctor: `${d?.bendName}False`, fields: [text("reason")] }]);
      const out = join(dir, "src", "types.gen.ts");
      writeFileSync(out, emitCodecs(types, out, undefined, undefined, { runtime: "@bend-bridge/ts", importExtension: ".ts" }));
      expect(tsc(dir)).toEqual({ code: 0, out: "" });
    }
  }, 600_000);

  test("whose members also share a field of strings is tagged by that field", async () => {
    const { types, problems } = await reached("bool-beside-string", app('export type Both = { ok: true; why: "paid" } | { ok: false; why: "refused" };', "Both"));
    // `ok` is then a field like any other, and a literal boolean isn't a type of its own.
    expect(problems.map((p) => p.problem)).toEqual(["type true isn't supported", "type false isn't supported"]);
    expect(types.decls.map((d) => (d.kind === "union" ? d.tagKey : undefined))).toEqual(["why"]);
  }, 600_000);

  test("with a third member is refused", async () => {
    const { problems } = await reached("bool-three", app("export type Three = { ok: true; a: string } | { ok: false; b: string } | { ok: false; c: string };", "Three"));
    expect(problems.map((p) => p.problem)).toEqual(["union Three has no tag field, so its members can't be told apart reliably"]);
  }, 600_000);
});

describe("a union of plain values", () => {
  const app = (types: string, params: string): Readonly<Record<string, string>> => ({
    "src/app.ts": `import type { Int, Nat } from "@bend-bridge/ts";\n${types}\n/** @bend-ts */\nexport function same(${params}): boolean { return true; }\n`,
  });
  const NAT: K = { k: "num", bend: "Nat" };
  const text = (type: string) => ({ is: "string", ctor: `${type}String`, type: { k: "string" } }) as const;
  const count = (type: string) => ({ is: "number", ctor: `${type}Number`, type: NAT }) as const;
  const flag = (type: string) => ({ is: "boolean", ctor: `${type}Boolean`, type: { k: "bool" } }) as const;
  /** The cases of each union of plain values, by its name. */
  const eithers = ({ decls }: TypeSet) => Object.fromEntries(decls.flatMap((d) => (d.kind === "either" ? [[d.name, d.cases] as const] : [])));

  test("has a case for each, under its alias or its parts' names, and its codecs type-check against the app", async () => {
    const { types, fns, problems, dir } = await reached("plain-union", app(
      "export type Label = string | Nat;\nexport interface Row { label: Label | null; flag?: Nat | boolean }",
      "a: Label, b: string | Nat, c: boolean | Nat | string, d: Row, e?: Nat | boolean",
    ));
    expect([problems, types.problems]).toEqual([[], []]);
    expect(eithers(types)).toEqual({
      Label: [text("Label"), count("Label")],
      NatOrBoolean: [count("NatOrBoolean"), flag("NatOrBoolean")],
      StringOrNatOrBoolean: [text("StringOrNatOrBoolean"), count("StringOrNatOrBoolean"), flag("StringOrNatOrBoolean")],
    });
    const ref = (name: string): K => ({ k: "ref", name });
    const maybe: K = { k: "maybe", inner: ref("NatOrBoolean"), style: "undefined" };
    expect(fns[0]?.params.map((p) => p.k)).toEqual([ref("Label"), ref("Label"), ref("StringOrNatOrBoolean"), ref("Row"), maybe]);
    const row = types.decls.find((d) => d.name === "Row");
    expect(row?.kind === "record" ? row.fields.map((f) => f.type) : []).toEqual([{ k: "maybe", inner: ref("Label"), style: "null" }, maybe]);
    const out = join(dir, "src", "types.gen.ts");
    writeFileSync(out, emitCodecs(types, out, undefined, undefined, { runtime: "@bend-bridge/ts", importExtension: ".ts" }));
    expect(tsc(dir)).toEqual({ code: 0, out: "" });
  }, 600_000);

  test("written in place is one type, named by its parts, in whichever order they are written", async () => {
    const { types, problems, dir } = await reached("plain-union-in-place", app("", "a: string | Nat, b: Nat | string"));
    expect(problems).toEqual([]);
    expect(eithers(types)).toEqual({ StringOrNat: [text("StringOrNat"), count("StringOrNat")] });
    const out = join(dir, "src", "types.gen.ts");
    writeFileSync(out, emitCodecs(types, out, undefined, undefined, { runtime: "@bend-bridge/ts", importExtension: ".ts" }));
    expect(tsc(dir)).toEqual({ code: 0, out: "" });
  }, 600_000);

  test("is refused where typeof can't tell its parts apart, with why", async () => {
    const PARTS = "among its parts, and only string, boolean and one number type can be told apart by typeof";
    const refusals = [
      ["Both", "Nat | Int", "union Both has two number types, and typeof cannot tell Nat from Int"],
      ["Loose", "string | number", "plain `number` doesn't say which Bend number it is"],
      ["Mixed", "string | Order", "union Mixed mixes objects and primitives (or several primitive types)"],
      ["Partly", '"a" | Nat', `union Partly has "a" ${PARTS}`],
      ["Half", "string | true", `union Half has true ${PARTS}`],
    ] as const;
    const types = ["export interface Order { id: string }", ...refusals.map(([name, type]) => `export type ${name} = ${type};`)].join("\n");
    const { problems } = await reached("plain-union-refused", app(types, refusals.map(([name], i) => `p${i}: ${name}`).join(", ")));
    expect(problems.map((p) => p.problem)).toEqual(refusals.map(([, , problem]) => problem));
    for (const { fix } of problems) expect(fix).toMatch(/tagged union of objects|import \{ Nat, Int/);
  }, 600_000);
});
