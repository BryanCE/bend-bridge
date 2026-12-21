// The type reader on its own: what it records about each TS shape.
import { expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { usesInt, type Problem, type TypeSet } from "@bend-bridge/core";
import { readFunctions } from "../src/generator/read-functions.ts";
import { readTypes } from "../src/generator/read-types.ts";
import { withProject } from "../src/generator/ts-project.ts";
import { WORK } from "./helpers.ts";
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
}, 30_000);

test("strictNullChecks off is one clear problem (#17)", async () => {
  const loose = await typesOf(join(import.meta.dir, "fixtures", "loose", "src", "types.ts"), new Set());
  expect(loose.problems).toEqual([{ where: "tsconfig", problem: "strictNullChecks is off, so TypeScript erases null and undefined from your types and bend-ts can't tell which fields may be absent", fix: 'set "strict": true (or "strictNullChecks": true) in the tsconfig that contains your types' }]);
}, 30_000);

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
}, 30_000);

/** A project of these files and no types file, read as a build reads it: the types its tagged functions reach, and the problems in the functions. */
const reached = (name: string, files: Readonly<Record<string, string>>): Promise<{ readonly types: TypeSet; readonly problems: readonly Problem[]; readonly dir: string }> => {
  const dir = join(WORK, name);
  rmSync(dir, { recursive: true, force: true });
  const sources = { "tsconfig.json": '{ "compilerOptions": { "strict": true, "module": "nodenext", "noEmit": true, "allowImportingTsExtensions": true, "types": [] }, "include": ["src"] }', ...files };
  for (const [file, text] of Object.entries(sources)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return withProject(join(dir, "tsconfig.json"), undefined, async (project) => {
    const reading = await readTypes(project, undefined, new Set());
    const { problems } = await readFunctions(project, reading.kOf, reading.decls, "@bend-bridge/ts", (f) => f.slice(dir.length + 1), []);
    return { types: reading.finish(), problems, dir };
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
}, 30_000);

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
}, 30_000);

test("a type a signature uses must be exported, and one with no name must get one", async () => {
  const { problems } = await reached("reached-unexported", {
    "src/app.ts": 'type Tier = "small" | "large";\n/** @bend-ts */\nexport function tier(t: Tier): boolean { return true; }\n/** @bend-ts */\nexport function city(at: { city: string }): boolean { return true; }\n',
  });
  expect(problems).toEqual([
    { where: "src/app.ts:3 parameter t", problem: "type Tier is used by tier's signature and isn't exported", fix: "export it, so the generated code can name it" },
    { where: "src/app.ts:5 parameter at", problem: "type { city: string; } has no name in your source, so the generated code can't refer to it", fix: "declare it as a type of its own, e.g. `export type Receipt = ...`, and use that name here" },
  ]);
}, 30_000);
