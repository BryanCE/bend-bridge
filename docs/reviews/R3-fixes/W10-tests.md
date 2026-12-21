# W10 R3 findings: tests

Findings: docs/reviews/R3-report.md (#n). Source fixes: docs/reviews/R3-fixes/W9-src.md (read the section your tests cover).
Repo root: /mnt/c/dev/personal/bend-bridge. Each task owns only the files it names. Match each file's style.
Run `bun run build` once first (the e2e tests and @bend-bridge/core imports use dist). Run only your own test file, as each task says.
Lint: bun lint <your files>. Every message below is exact: if the source produces a different one, report it, don't change the source.

## T46 core.test.ts: comments, Int only when shipped, map styles by Bend type, Bend comment escaping (#12, #13, #2, #4, #19)
Edit packages/core/test/core.test.ts only. Add to `describe("readBindings")`:
```ts
  test("comments never change what is read: imports, headers, laws (#12, #13)", () => {
    const commented = file("/app/bend/payment.bend", `import Base
import ./types.bend as T  # generated

def total(events: List<&2, T.EventData>) -> Nat:  # public
  0n

def lookup(
  l: T.Ledger,  # (unbalanced paren in a comment
  key: String,
) -> Maybe<&2, String>:
  None{}
`);
    const lawsC = file("/app/bend/LAWS.bend", "import ./payment.bend as P  # the module\n\nlaw total_empty:   \n  {P.total([]) == 0n : Nat}\n\ndef total_empty():\n  {==}\n");
    const r = readBindings(commented, lawsC, mjs, types, TB);
    expect(r.bindings.map((b) => [b.def, b.laws.length])).toEqual([["total", 1], ["lookup", 0]]);
    expect(r.bindings[1]!.header).toBe("def lookup(l: T.Ledger, key: String) -> Maybe<&2, String>:");
    expect(unprovenLaws(lawsC.source)).toEqual([]);
  });

  test("Int is bend-bridge's only when the types ship int.bend (#2)", () => {
    const noInt: TypeSet = { ...types, decls: [types.decls[0]!], maps: [], inline: [] };
    const m = file("/app/bend/payment.bend", "import ./int.bend as I\n\ndef neg(x: I.Int) -> Nat:\n  0n\n");
    expect(readBindings(m, undefined, `export default {\n  "neg": run_lib((a0) => 0, 1),\n};`, noInt, TB).skipped).toEqual([
      { def: "neg", why: "parameter x: I.Int uses I.Int, but no TS type uses Int, so bend-bridge's int.bend was not shipped (this Int is not bend-bridge's)" },
    ]);
  });

  test("a Map's TS shape counts every builder with the same Bend value type (#4)", () => {
    const both: TypeSet = { ...types, maps: [
      { helper: "bendts.map_from0", value: { k: "date" }, styles: ["record"] },
      { helper: "bendts.map_from1", value: { k: "num", bend: "Nat" }, styles: ["map"] },
    ] };
    const m = file("/app/bend/payment.bend", "import ./types.bend as T\n\ndef count(m: Map<&2, Nat>) -> Nat:\n  0n\n");
    expect(readBindings(m, undefined, `export default {\n  "count": run_lib((a0) => 0, 1),\n};`, both, TB).skipped).toEqual([
      { def: "count", why: "parameter m: Map<&2, Nat> is a Map your types use both as Record and as Map, so its TS shape is ambiguous (use one of the two)" },
    ]);
  });
```
Add to `describe("emitBend")`:
```ts
  test("user text in a Bend comment can't end the comment (#19)", () => {
    const nl: TypeSet = { decls: [{ kind: "enum", name: "Label", bendName: "Label", tsExpr: "$App.Label", values: [{ value: "first\nsecond", ctor: "FirstSecond" }] }], problems: [], renames: ["Label \"a\nb\" is constructor X"], maps: [], inline: [] };
    const out = emitBend(nl, "../src/types.ts");
    expect(out).toContain('  FirstSecond{}  # "first\\nsecond"');
    expect(out).toContain('#   Label "a\\nb" is constructor X');
    expect(out.split("\n").filter((l) => l.startsWith("second") || l.startsWith("b\""))).toEqual([]);
  });
```
Verify: packages/core/test/core.test.ts   and run: bun test packages/core/test/core.test.ts -t "readBindings|emitBend"   (all pass)
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".

## T47 runtime.test.ts: decode checks, required keys, dates, cycles, __proto__, readonly arrays, tuple types (#2, #3, #6, #7, #9, #10, #14, #16)
Edit packages/ts/test/runtime.test.ts only.
1. The R2 test line `expect(err(rec, {})).toBe("$.note: expected a string, got nothing (field missing)");` becomes
   `expect(err(rec, {})).toBe("$.note: required field is missing");` (a required key is now checked before its value).
2. Add a new describe at the end:
```ts
describe("R3: only what the TS type allows crosses", () => {
  test("decoding refuses a shape the binding doesn't declare (#2)", () => {
    expect(() => rt.int().fromBend({ $: "Amount", value: 5 } as never)).toThrow("bend-ts: Bend returned an object with keys $, value where an Int was expected");
    expect(() => rt.nat().fromBend(-1)).toThrow("where a Nat was expected");
    expect(() => rt.nullable(rt.nat()).fromBend({ $: "Nope" } as never)).toThrow("where a Maybe was expected");
    expect(() => rt.array(rt.nat()).fromBend({ $: "Con", head: 1, tail: { $: "Oops" } } as never)).toThrow("where a List was expected");
    const r = rt.record<{ a: string }, { $: "R"; a: string }>()({ ctor: "R", fields: { a: ["a", rt.string()] } });
    expect(() => r.fromBend({ $: "S", a: "x" } as never)).toThrow("where R was expected");
  });

  test("a required key must be present; an optional one may be absent (#3)", () => {
    const req = rt.record<{ text: string | undefined }, { $: "M"; text: rt.BendMaybe<string> }>()({ ctor: "M", fields: { text: ["text", rt.optional(rt.string())] } });
    expect(err(req, {})).toBe("$.text: required field is missing");
    const back = req.fromBend(req.toBend({ text: undefined }));
    expect(Object.hasOwn(back, "text")).toBe(true);
    const opt = rt.record<{ text?: string }, { $: "M"; text: rt.BendMaybe<string> }>()({ ctor: "M", fields: { text: ["text", rt.optional(rt.string()), "optional"] } });
    expect(Object.hasOwn(opt.fromBend(opt.toBend({})), "text")).toBe(false);
  });

  test("dates must exist, and a Date's own timestamp is used (#6, #7)", () => {
    expect(err(rt.date(), "2025-02-29")).toBe('$: expected a Date or ISO date string, got string "2025-02-29"');
    expect(err(rt.date(), "2026-13-01")).toBe('$: expected a Date or ISO date string, got string "2026-13-01"');
    expect(err(rt.date(), "2026-01-01T24:00")).toBe('$: expected a Date or ISO date string, got string "2026-01-01T24:00"');
    expect(rt.date().toBend("2024-02-29")).toBe(Date.UTC(2024, 1, 29));
    expect(rt.date().toBend(Object.assign(new Date(0), { getTime: () => 1.5 }))).toBe(0);
    expect(err(rt.date(), Object.create(Date.prototype))).toBe("$: expected a Date or ISO date string, got a Date");
  });

  test("a value that contains itself is refused with its path; a shared subtree is fine (#9)", () => {
    const loop: unknown[] = [];
    loop.push(loop);
    expect(err(rt.array(rt.array(rt.nat())), loop)).toBe("$[0]: this value contains itself (a cycle); Bend values can't");
    type Node = { children: Node[] };
    const node: rt.Codec<Node, { $: "N"; children: rt.BendList<unknown> }> = rt.record<Node, { $: "N"; children: rt.BendList<unknown> }>()({ ctor: "N", fields: { children: ["children", rt.array(rt.lazy(() => node)) as never] } });
    const n: Node = { children: [] };
    n.children.push(n);
    expect(err(node, n)).toBe("$.children[0]: this value contains itself (a cycle); Bend values can't");
    const leaf: Node = { children: [] };
    expect(node.fromBend(node.toBend({ children: [leaf, leaf] }))).toEqual({ children: [{ children: [] }, { children: [] }] });
  });

  test("__proto__ is ordinary data: enum values, fields and tags (#14)", () => {
    const mode = rt.enumOf<"__proto__" | "cash", { $: "Proto" } | { $: "Cash" }>()({ ["__proto__"]: "Proto", cash: "Cash" });
    expect(mode.fromBend(mode.toBend("__proto__"))).toBe("__proto__");
    const r = rt.record<{ __proto__: string }, { $: "R"; p: string }>()({ ctor: "R", fields: { ["__proto__"]: ["p", rt.string()] } });
    const back = r.fromBend({ $: "R", p: "x" });
    expect(Object.hasOwn(back, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(back)).toBe(Object.prototype);
  });

  test("readonly arrays round-trip (#16)", () => {
    const ro: rt.Codec<readonly string[], rt.BendList<string>> = rt.readonly_array(rt.string());
    expect(ro.fromBend(ro.toBend(["a", "b"]))).toEqual(["a", "b"]);
  });

  test("a tuple spec whose items don't match the tuple fails tsc (#10)", () => {
    // @ts-expect-error: the second item is Int | null now, and an Int codec no longer fits it
    rt.tuple<[string, rt.Int | null], { $: "A"; v0: string; v1: rt.BendInt }>()("A", [rt.string(), rt.int()]);
    expect(true).toBe(true);
  });
});
```
   If the `node` codec line needs a different shape to typecheck (the `as never` is only there to tie the recursive knot), simplify it but keep the cast inside that one line; say so in your report.
Verify: packages/ts/test/runtime.test.ts   and run: bun test packages/ts/test/runtime.test.ts   (all pass), then bun check (no errors in runtime.test.ts)
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".

## T48 read-types.test.ts: cycles, readonly, optional keys, plain numbers, fresh names, $ names, strictNullChecks (#8, #16, #3, #24, #15, #11, #17)
1. packages/ts/test/fixtures/shapes/src/types.ts: add `export type Basket = { items: readonly string[] };`.
2. Create packages/ts/test/fixtures/shapes/src/bad.ts:
```ts
// Shapes the type reader must refuse, each with its message (and still finish).
export type Nest = Nest[];
export type Amount = number;
export type $Bad = { a: string };
export type Shipping = "in-stock" | "in stock" | "in_stock";
export type Ok = { items: Ok[] };
```
3. Create packages/ts/test/fixtures/loose/tsconfig.json (the unsupported fixture's tsconfig with `"strict": false` in place of `"strict": true`)
   and packages/ts/test/fixtures/loose/src/types.ts: `export type Memo = { text: string | null };`
4. Add to packages/ts/test/read-types.test.ts:
```ts
test("readonly arrays and optional keys are recorded (#16, #3)", () => {
  const basket = r.decls.find((d) => d.name === "Basket");
  expect(basket?.kind === "record" ? basket.fields[0]!.type : undefined).toEqual({ k: "array", item: { k: "string" }, readonly: true });
  const absent = r.decls.find((d) => d.name === "Absent");
  expect(absent?.kind === "record" ? absent.fields.map((f) => [f.ts, f.optional ?? false]) : []).toEqual([["a", true], ["b", false], ["c", true], ["d", false]]);
});

test("cycles through arrays, plain number aliases and $ names are refused; colliding constructors get fresh names (#8, #24, #11, #15)", async () => {
  const bad = await readTypes(join(import.meta.dir, "fixtures", "shapes", "src", "bad.ts"), new Set());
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
  const loose = await readTypes(join(import.meta.dir, "fixtures", "loose", "src", "types.ts"), new Set());
  expect(loose.problems).toEqual([{ where: "tsconfig", problem: "strictNullChecks is off, so TypeScript erases null and undefined from your types and bend-ts can't tell which fields may be absent", fix: 'set "strict": true (or "strictNullChecks": true) in the tsconfig that contains your types' }]);
}, 30_000);
```
   (The order of the problems is the reader's order: registration problems first, then conversions in export order. If the order differs but each problem is right, match the real order and say so.)
Verify: packages/ts/test/read-types.test.ts and the new fixture files   and run: bun test packages/ts/test/read-types.test.ts   (all pass)
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".

## T49 build.test.ts: real paths, the config, imports per module, generated names and escaping end to end (#1, #22, #23, #25, #11, #14, #16, #18, #20)
Edit packages/ts/test/build.test.ts only.
1. The R2 collision test's expected text becomes:
   `"the Map builders (beside codecs) and bend/payment.bend's compiled module (out) would both be written to src/bend/types.mjs; give them different paths in bend-ts.json (nothing was written)"`.
2. Add `symlinkSync` to the node:fs import and `import { build as buildApi } from "../dist/generator/build.js";` (check the dist path exists after `bun run build`). Add at the end:
```ts
describe("R3: paths and generated code", () => {
  test("the config, a symlinked input and a case-folded input are never overwritten (#23, #1)", () => {
    const dir = workCopy("protect");
    edit(join(dir, "bend-ts.json"), '"bendTypes": "bend/types.bend"', '"bendTypes": "bend-ts.json"');
    const b = build(dir);
    expect(b.code).toBe(1);
    expect(b.out).toContain("bend-ts.json would be written as the Bend types (bendTypes), but it is the config (bend-ts.json); give them different paths in bend-ts.json (nothing was written)");
    edit(join(dir, "bend-ts.json"), '"bendTypes": "bend-ts.json"', '"bendTypes": "bend/types.bend"');
    if (process.platform === "linux") {
      symlinkSync(join(dir, "src/types.ts"), join(dir, "src/alias.ts"));
      edit(join(dir, "bend-ts.json"), '"codecs": "src/bend/types.gen.ts"', '"codecs": "src/alias.ts"');
      expect(build(dir).out).toContain("src/alias.ts would be written as the codecs (codecs), but it is your TS types (types)");
    } else {
      edit(join(dir, "bend-ts.json"), '"codecs": "src/bend/types.gen.ts"', '"codecs": "src/Types.ts"');
      expect(build(dir).out).toContain("src/Types.ts would be written as the codecs (codecs), but it is your TS types (types)");
    }
  }, T);

  test("first run: a module in a subfolder is told its own import path (#22)", () => {
    const dir = workCopy("subfolder");
    edit(join(dir, "bend-ts.json"), '"bend": "bend/payment.bend"', '"bend": "bend/payments/replay.bend"');
    const b = build(dir);
    expect(b.code).toBe(1);
    expect(b.out).toContain("bend/payments/replay.bend   (the functions to prove and call from TS; `import ../types.bend as T`)");
  }, T);

  test("the build API lists int.bend among the written files (#25)", async () => {
    const dir = workCopy("api");
    const r = await buildApi(join(dir, "bend-ts.json"));
    expect(r.written).toContain(join(dir, "bend", "int.bend"));
  }, T);

  test("a module named core, a hidden codecs folder, __proto__, readonly and */ in a law all build and pass strict tsc (#11, #20, #14, #16, #18)", async () => {
    const dir = workCopy("names");
    edit(join(dir, "bend-ts.json"), '"codecs": "src/bend/types.gen.ts"', '"codecs": "src/bend/.generated/types.gen.ts"');
    edit(join(dir, "bend-ts.json"), '"out": "src/bend/payment"', '"out": "src/bend/core"');
    appendFileSync(join(dir, "src/types.ts"), '\nexport type Mode = "__proto__" | "cash";\nexport type Basket = { items: readonly string[]; mode: Mode };\n');
    edit(join(dir, "bend/LAWS.bend"), "# Once refunded, no later event of any kind changes the payment.\n", "# Once refunded, no later event of any kind changes the payment.\n# Applies to paths matching */orders\n");
    const b = build(dir);
    expect(b.out).toContain("bend-ts: done.");
    const t = tsc(dir);
    expect(t.out).toBe("");
    expect(t.code).toBe(0);
    expect(readFileSync(join(dir, "src/bend/core.gen.ts"), "utf8")).toContain("*\\/orders");
    const C = await importGenerated<{ Mode: GeneratedCodec; Basket: GeneratedCodec }>(join(dir, "src/bend/.generated/types.gen.ts"));
    expect(C.Mode.fromBend(C.Mode.toBend("__proto__"))).toBe("__proto__");
    expect(C.Basket.fromBend(C.Basket.toBend({ items: ["a"], mode: "cash" }))).toEqual({ items: ["a"], mode: "cash" });
    const { core } = await importGenerated<{ core: Pick<Payment, "net"> }>(join(dir, "src/bend/core.gen.ts"));
    expect(core.net([1, -2])).toBe(-1);
  }, T);
});
```
   The example app (src/server.ts) imports `./bend/payment.gen.ts`; in the "names" copy, change that import to `./bend/core.gen.ts` and its `payment.` uses to `core.` with `edit` (or sed-like replaceAll on that one file) before running tsc, so tsc checks the renamed module. Say how you did it.
3. Any existing assertion that names a generated identifier that changed (`import * as rt`, `import * as T`, `mapBuilders`, `import Core`, `const core = Core`) now names `$rt`, `$T`, `$mapBuilders`, `$Core`, `$core`: update it.
Verify: packages/ts/test/build.test.ts   and run: bun test packages/ts/test/build.test.ts   (all pass; about 60 s)
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".
