# W9 R3 findings: source fixes, one owner per cause

Findings: docs/reviews/R3-report.md (#n below). Repo root: /mnt/c/dev/personal/bend-bridge.
Each task owns only the files it names. Match each file's style.
Already done (build against it, do not edit):
- packages/core/src/ir.ts: `K` array has `readonly readonly?: true` (a TS `readonly T[]`); `Field` has `readonly optional?: true` (a TS `x?:` key).
- packages/ts/src/generator/names.ts: `RT = "$rt"`, `APP = "$App"`, `CODECS = "$T"`, `BUILDERS_MODULE = "$Builders"`,
  `MAP_BUILDERS = "$mapBuilders"`, `CORE_MODULE = "$Core"`, `CORE = "$core"`: the only names generated TS gives its own imports.
Check your files with: bun lint <your files>. Do not run bun test. bun check may fail in other tasks' files; that's fine.

## T40 Bend reader: comments read once, Int only when shipped, map styles by Bend type (#12, #13, #2, #4)
Edit packages/core/src/read-module.ts only.
1. After the `BendFile` type add the one owner of comment handling:
```ts
/** `source` with every `#` comment blanked to spaces (strings kept), so offsets and lines still match the original. */
const codeOf = (source: string): string => source.replace(/"(?:[^"\\\n]|\\.)*"|#[^\n]*/g, (m) => (m.startsWith("#") ? " ".repeat(m.length) : m));
```
2. `defHeaders(source)`: its callers pass code (see 5), so delete the `.replace(/#[^\n]*/g, "")` on `params`.
3. `lawsOf` becomes line-based: the header and body are found in the code; `text` keeps the original (with its leading `#` doc lines):
```ts
/** `law name:` blocks, from a laws file. `text` is the original (leading comments included), `body` the code with comments blanked. */
export const lawsOf = (lawsSource: string): { name: string; text: string; body: string }[] => {
  const lines = lawsSource.replace(/\r\n/g, "\n").split("\n");
  const code = codeOf(lines.join("\n")).split("\n");
  const out: { name: string; text: string; body: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^law[ \t]+([\w.]+)[ \t]*:[ \t]*$/.exec(code[i]!);
    if (!m) continue;
    let start = i;
    while (start > 0 && lines[start - 1]!.startsWith("#")) start--;
    let end = i + 1;
    while (end < lines.length && /^[ \t]/.test(lines[end]!)) end++;
    out.push({ name: m[1]!, body: code.slice(i + 1, end).join("\n"), text: [...lines.slice(start, i + 1).map((l) => l.trimEnd()), ...lines.slice(i + 1, end)].join("\n").trimEnd() });
  }
  return out;
};
```
4. `unprovenLaws`: run both regexes on `codeOf(lawsSource.replace(/\r\n/g, "\n"))`, and the law regex becomes `/^law[ \t]+([\w.]+)[ \t]*:/gm`.
5. `readBindings`:
   - `const bendSource = codeOf(module.source.replace(/\r\n/g, "\n"));` (everything below reads code, never comments).
   - The laws `importPrefixes` call passes `{ path: laws.path, source: codeOf(laws.source.replace(/\r\n/g, "\n")) }`.
   - `callsIn` now gets code (comments already blank): its replace keeps only the string part: `body.replace(/"(?:[^"\\\n]|\\.)*"/g, "")`.
   - Add `usesInt` to the `./ir.ts` value import. The `Int` line in `toK`:
```ts
      if (base === "Int") {
        if (!usesInt(types)) return `uses ${t.name}, but no TS type uses Int, so bend-bridge's int.bend was not shipped (this Int is not bend-bridge's)`;
        return intPrefixes.includes(q) ? { k: "num", bend: "Int" } : `uses ${t.name}, which is not bend-bridge's Int (import ./int.bend and use its Int)`;
      }
```
   - The `Map` branch looks at every builder with that Bend value type (TS `Record<string, Date>` and `Map<string, Nat>` are both Bend `Map<Nat>`):
```ts
    if (base === "Map") {
      // A Map needs a builder for its value type, and one host shape for it; both come from the host types.
      const hs = types.maps.filter((m) => bendTypeOf(m.value, byName) === bendTypeOf(inner, byName));
      if (!hs.length) return "is a Map whose value type no map in your types uses (so it has no builder)";
      const styles = new Set(hs.flatMap((m) => m.styles));
      if (styles.size !== 1) return "is a Map your types use both as Record and as Map, so its TS shape is ambiguous (use one of the two)";
      return { k: "map", value: inner, style: [...styles][0]!, helper: hs[0]!.helper };
    }
```
Verify: packages/core/src/read-module.ts
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".

## T41 Runtime: only what the TS type allows crosses, both ways (#2, #3, #6, #7, #9, #10, #14, #16)
Edit packages/ts/src/runtime/index.ts only.
1. Decoding refuses shapes the binding doesn't declare (#2). After `fail` add:
```ts
/** Bend returned a value of another shape than the binding declares: the Bend def's type and its TS binding disagree. */
const wrongShape = (expected: string, b: unknown): never => {
  throw new Error(`bend-ts: Bend returned ${describe(b)} where ${expected} was expected (the Bend def's type doesn't match its binding; rebuild)`);
};
const isNatValue = (b: unknown): b is number => typeof b === "number" && Number.isInteger(b) && b >= 0 && b <= NAT_MAX;
```
   (Move `NAT_MAX` above it if needed.) Then each `fromBend`:
   - `integer`: `fromBend: (b) => (isNatValue(b) && b <= max ? b : wrongShape(\`a ${kind}\`, b)),`
   - `f32`: `fromBend: (b) => (typeof b === "number" ? b : wrongShape("an F32", b)),`
   - `string` / `bool`: `typeof b === "string" ? b : wrongShape("a String", b)` / `typeof b === "boolean" ? b : wrongShape("a Bool", b)`.
   - `date`: `fromBend: (b) => (isNatValue(b) ? new Date(b) : wrongShape("a Nat of milliseconds", b)),`
   - `int`: check `(b.$ === "IntPos" || b.$ === "IntNeg") && isNatValue(b.n)` first, else `wrongShape("an Int", b)`; then the existing range check.
   - `array`: after the loop, the list must end in `Nil`: `for (l = b; l.$ === "Con"; l = l.tail) ...; if (l.$ !== "Nil") wrongShape("a List", l);` (declare `let l` outside the loop).
   - `nullable`, `optional`, `nullish`: `b.$ === "Some" ? inner.fromBend(b.value) : b.$ === "None" ? <null|undefined|null> : wrongShape("a Maybe", b)`.
   - `record`: `if (b.$ !== c.ctor) return wrongShape(c.ctor, b);` before the fields. `tuple`: the same with `ctor`.
   - `mapLeaves`: a node that is none of MTip/MLeaf/MNode, or a leaf whose key isn't a string, is `wrongShape("a Map", n)`.
2. Absent keys (#3) and `__proto__` (#14). Field specs carry a third element `"optional"` for a TS `x?:` key. Types:
```ts
type IsOptional<TC, F extends keyof TC> = Record<never, never> extends Pick<TC, F> ? true : false;
/** One TS field: which Bend field it becomes, and how. A TS `x?:` key says so with "optional", so tsc catches a stale spec. */
type FieldFor<TV, BC, Opt extends boolean> = {
  [BF in BendFieldsOf<BC>]: Opt extends true ? readonly [BF, Codec<TV, BC[BF]>, "optional"] : readonly [BF, Codec<TV, BC[BF]>];
}[BendFieldsOf<BC>];
```
   `FieldsFor`: `FieldFor<TC[F], BC, IsOptional<TC, F>>`. `BendFieldsUsed`: match `readonly [infer BF, ...unknown[]]`.
   Runtime: `type RuntimeField = readonly [string, StoredCodec] | readonly [string, StoredCodec, "optional"];`, `RuntimeCase.fields?: Record<string, RuntimeField>`, and one owner for both `record` and `union`:
```ts
/** Set an own property, so a key like "__proto__" is ordinary data, never the prototype. */
const setOwn = (o: object, k: string, v: unknown): void => {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
};
/** A case's fields, TS -> Bend. A required key must be present (its value may still be undefined, if the type allows). */
const encodeFields = (v: object, c: RuntimeCase, path: string, out: object): void => {
  for (const [tsField, [bendField, codec, optional]] of Object.entries(c.fields ?? {})) {
    if (!optional && !(tsField in v)) fail(`${path}.${tsField}`, "required field is missing", undefined);
    setOwn(out, bendField, codec.toBend((v as Record<string, unknown>)[tsField], `${path}.${tsField}`));
  }
};
/** A case's fields, Bend -> TS. An optional key that comes back undefined is left out; a required one is always set. */
const decodeFields = (b: object, c: RuntimeCase, out: object): void => {
  for (const [tsField, [bendField, codec, optional]] of Object.entries(c.fields ?? {})) {
    const x = codec.fromBend((b as Record<string, unknown>)[bendField]);
    if (!optional || x !== undefined) setOwn(out, tsField, x);
  }
};
```
   `record` and `union` toBend/fromBend use these in place of their own field loops. Also use `setOwn` for the union's tag key on the way back and for `record_map`'s `Object.defineProperty` (replace it).
3. Dates (#6, #7):
```ts
/** An ISO 8601 date or date-time with real field ranges (`2026-12-20`, `2026-12-20T10:00:00.000Z`). */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;
/** A date string's milliseconds, or NaN unless it is ISO and its day exists (Date.parse turns 2025-02-29 into March 1). */
const isoMs = (s: string): number => {
  const m = ISO_DATE.exec(s);
  if (!m) return NaN;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = new Date(0);
  day.setUTCFullYear(y, mo - 1, d);
  return day.getUTCFullYear() === y && day.getUTCMonth() === mo - 1 && day.getUTCDate() === d ? Date.parse(s) : NaN;
};
/** A Date's own timestamp (not an overridable getTime), or NaN for anything that isn't a Date. */
const dateMs = (v: object): number => {
  try {
    return Date.prototype.getTime.call(v);
  } catch {
    return NaN;
  }
};
```
   In `date().toBend`: `const ms = typeof v === "string" ? isoMs(v) : typeof v === "object" && v !== null ? dateMs(v) : NaN;` (delete the old ISO regex constant).
4. Cycles (#9): one owner, used by `array`, `tuple`, `record`, `union`, `record_map` and `js_map` toBend around their encoding:
```ts
// The objects being encoded right now, on the current path. Encoding is synchronous, so one set serves every call.
const encoding = new Set<object>();
/** Encode `v` once on this path: a value that contains itself has no Bend form (Bend values are trees). */
const visit = <R>(v: object, path: string, encode: () => R): R => {
  if (encoding.has(v)) return fail(path, "this value contains itself (a cycle); Bend values can't", v);
  encoding.add(v);
  try {
    return encode();
  } finally {
    encoding.delete(v);
  }
};
```
   (A shared, acyclic subtree is fine: it leaves the set when its encoding returns.)
5. Tuples are checked both ways like records (#10): `items: { readonly [I in keyof T]: Codec<T[I], B[\`v${I & string}\` & keyof B]> }`.
6. `readonly` arrays (#16), after `array`:
```ts
/** TS `readonly T[]` <-> Bend `List<B>`. */
export const readonly_array = <T, B>(item: Codec<T, B>): Codec<readonly T[], BendList<B>> => {
  const a = array(item);
  return { toBend: a.toBend, fromBend: a.fromBend };
};
```
Verify: packages/ts/src/runtime/index.ts
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".

## T42 Type reader: cycles, readonly, strict null checks, plain number aliases, fresh names (#8, #15, #16, #17, #24, #11)
Edit packages/ts/src/generator/read-types.ts only.
1. Import `APP` and `RT` from "./names.ts". Every generated TS expression uses them: `App.${name}` -> `${APP}.${name}` (pending loop and `declare`), `rt.MapValue<${expr}>` -> `${RT}.MapValue<${expr}>` (both map branches).
2. Strict null checks (#17). In `readTypes`, after `project`:
```ts
    const o = project.program.getCompilerOptions();
    // TS 7 turns strict on by default; only an explicit false erases null and undefined from the types.
    if ((o.strictNullChecks ?? o.strict) === false)
      return { decls: [], renames: [], maps: [], inline: [], problems: [{ where: "tsconfig", problem: "strictNullChecks is off, so TypeScript erases null and undefined from your types and bend-ts can't tell which fields may be absent", fix: 'set "strict": true (or "strictNullChecks": true) in the tsconfig that contains your types' }] };
```
3. Plain number aliases are reported (#24). L112: only branded aliases are inline: `if (kind) { inline.push({ k: "num", bend: kind }); continue; }` and delete `|| has(t, TypeFlags.Number)` (a plain `export type Amount = number` now goes through `convert`, which reports it).
4. Names reserved for generated code (#11). In the export registration loop, before `exportNames.set`: `if (s.name.startsWith("$")) { problem(s.name, "names starting with $ are reserved for the code bend-ts generates", "rename the type"); continue; }`.
5. Fresh Bend names (#15). `bendTypeName`: keep `${name}Data`, then `${name}Data2`, `${name}Data3`... until unused; the rename note says `(${name} is taken by Bend's Base library)` when `baseNames.has(name)`, else `(${name} is taken)`. `ctorName`: the fallback is `${typeName}${pascal(raw)}`, then with `2`, `3`... appended until it is not taken by the same test as the first name (`usedCtors`, `BEND_KEYWORDS`, `BRIDGE_BEND_NAMES`, `baseNames` when not ownName).
6. Cycles through inline containers (#8). Move the `const already = named.get(t.id); if (already) return { k: "ref", name: already };` lines to right after the `TypeFlags.ESSymbol` check (a named type is never a nullable union, so this is safe). Then rename the rest of `convert`'s body to `convertShape` (same parameters) and make `convert` the guard:
```ts
  // Types being converted inline right now: one that reaches itself again only through arrays, maps or null has no Bend type.
  const inlineActive = new Set<number>();
```
   and in `convert`, after the `already` check: `if (inlineActive.has(t.id)) return problem(where, "this type contains itself only through arrays, maps or null, so it has no Bend type", "wrap it in an object, e.g. `type Nest = { items: Nest[] }`");` then `inlineActive.add(t.id); try { return await convertShape(t, expr, where, hint); } finally { inlineActive.delete(t.id); }`.
   (Named types return early via `already`, so recursion through records and unions still works.)
7. `readonly` arrays (#16): in the `isArrayType` branch, `const ro = (await t.getSymbol())?.name === "ReadonlyArray";` and return `{ k: "array", item: ..., ...(ro ? { readonly: true as const } : {}) }`.
8. Optional keys (#3): `fieldsOf` pushes `{ ts: p.name, bend: ..., type, ...(optional ? { optional: true as const } : {}) }`.
Verify: packages/ts/src/generator/read-types.ts
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".

## T43 Build: real file identities, the config protected, each module's import, int.bend listed (#1, #22, #23, #25)
Edit packages/ts/src/generator/build.ts only.
1. Above `outputCollision` add:
```ts
/** A path's identity here: symlinks resolved through its nearest existing folder, case folded where the file system ignores case (Windows, macOS). */
const identity = (f: string): string => {
  let dir = resolve(f);
  const rest: string[] = [];
  while (!existsSync(dir) && dirname(dir) !== dir) {
    rest.unshift(basename(dir));
    dir = dirname(dir);
  }
  const real = join(realpathSync.native(dir), ...rest);
  return process.platform === "win32" || process.platform === "darwin" ? real.toLowerCase() : real;
};
```
   (`realpathSync` from node:fs.) `outputCollision` keys its map by `identity(f)` in place of `resolve(f)`.
2. The inputs list starts with `[configPath, \`the config (${basename(configPath)})\`]` (#23).
3. `int.bend` is in `written` (#25): replace `if (usesInt(types)) log(\`    Int -> ${show(shipIntBend(bendTypes))}\`);` with
   `if (usesInt(types)) { const f = shipIntBend(bendTypes); written.push(f); log(\`    Int -> ${show(f)}\`); }`.
4. First run (#22): each missing Bend file gets its own import line. Replace the detail array with:
```ts
      [
        "  Bend files still to write, each importing the generated types:",
        ...missing.map((f) => {
          const r = relative(dirname(f), bendTypes).replace(/\\/g, "/");
          const role = cfg.laws && f === p(cfg.laws) ? "laws, each followed by its proof" : "the functions to prove and call from TS";
          return `    ${show(f)}   (${role}; \`import ${r.startsWith(".") ? r : `./${r}`} as T\`)`;
        }),
      ].join("\n"),
```
Verify: packages/ts/src/generator/build.ts
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".

## T44 TS emitter: generated names never collide, user text is escaped (#11, #14, #18, #20, #3, #16)
Edit packages/ts/src/generator/emit.ts only.
1. Import `APP, BUILDERS_MODULE, CODECS, CORE, CORE_MODULE, MAP_BUILDERS, RT` from "./names.ts". In every emitted string: `rt.` -> `${RT}.`, `import * as rt` -> `import * as ${RT}`, `import type * as App` -> `import type * as ${APP}`, `import Builders` -> `import ${BUILDERS_MODULE}` (and its use), `mapBuilders` -> `${MAP_BUILDERS}` (the export and the `codecOf` reference), `import * as T` -> `import * as ${CODECS}` and the `"T."` refPrefix -> `` `${CODECS}.` `` (and `T.B_` in `shapeRef`), `import Core` -> `import ${CORE_MODULE}`, `const core = Core` -> `const ${CORE} = ${CORE_MODULE}`, `core[...]` -> `${CORE}[...]`. `tsTypeOf`'s `.replace(/^App\./, "")` strips `${APP}.` instead.
2. The module's export name (#11): add
```ts
const RESERVED = new Set("break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static implements interface package private protected public await".split(" "));
/** A module's export name: word characters, not starting with a digit, never a reserved word (and never `$`, so never a generated name). */
const exportName = (moduleName: string): string => {
  const n = moduleName.replace(/\W/g, "_").replace(/^(?=\d)/, "_");
  return RESERVED.has(n) ? `${n}_` : n;
};
```
   and use `export const ${exportName(moduleName)} = {`.
3. User keys are computed keys (#14): in `fieldObj`, the enum spec and each union case, write `[${JSON.stringify(key)}]: ...` in place of `${JSON.stringify(key)}: ...` (a quoted `"__proto__":` in an object literal sets the prototype; a computed key is an own property). Bindings' `${JSON.stringify(b.def)}:` too.
4. Doc comments (#18): every doc line goes through `const docText = (s: string): string => s.replace(/\*\//g, "*\\/");` before `   * ` is prepended.
5. Relative specifiers (#20): in `rel`, `if (!/^\.\.?\//.test(r)) r = \`./${r}\`;`.
6. Optional keys (#3): `fieldObj` emits `[bend, codec, "optional"]` for a field with `f.optional`, else `[bend, codec]`.
7. `readonly` arrays (#16): `codecOf` array -> `${RT}.${k.readonly ? "readonly_array" : "array"}(...)`; `tsTypeOf` array -> `${k.readonly ? "readonly " : ""}${item}[]` (wrap the item in parentheses when it contains `|` or a space, e.g. `readonly (string | null)[]`; do the same for the non-readonly case).
Verify: packages/ts/src/generator/emit.ts
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".

## T45 Bend emitter comments and the docs (#19, #5, #21)
Edit packages/core/src/emit-bend.ts:
1. Add `/** User text inside a Bend line comment: a line break would end the comment, so it is written escaped. */ const oneLine = (s: string): string => s.replace(/\r\n|[\r\n  ]/g, (c) => JSON.stringify(c).slice(1, -1));`
   and use it for every user text after `#`: the header's `sourceLabel`, each rename note, the enum comment `# ${JSON.stringify(v.value)}` (JSON.stringify already escapes), the union comment `# ${oneLine(d.tagKey)}: ${JSON.stringify(c.tag)}`.
Edit packages/ts/README.md:
2. L141-142: `- **A result too big for Bend's numbers** (past 2^48−1): throws \`BendRuntimeError\`. Bend stops; for Nat and Int it never returns a wrapped or wrong value. \`U32\` is Bend's 32-bit unsigned number and wraps on overflow, like C's \`uint32_t\`: use \`Nat\` when wrapping would be wrong.`
   And in the Types table row for `Nat / U32 / F32 / Int`, add the sentence `` `U32` wraps on overflow. `` before `Nothing can be proven about \`F32\`.`
Edit packages/core/README.md:
3. The `readBindings` row: `` `readBindings(module, laws, mjsSrc, types, typesBend)` `` with description `A compiled Bend module (\`module\` and \`laws\` are \`{ path, source }\`; \`typesBend\` is the generated Bend types file, the only place its types resolve) → the defs a host can call, typed in the IR, each with the laws proven about it, plus every skipped def with the reason.`
4. The IR block: array `{ k: "array"; item: K; readonly?: true }`, maybe style `"null" | "undefined" | "nullish"`, map style `MapStyle` with `type MapStyle = "record" | "map"` on its own line, and a `Field` line: `type Field = { ts: string; bend: string; type: K; optional?: true };`.
Verify: packages/core/src/emit-bend.ts
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".
