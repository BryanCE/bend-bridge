/**
 * Compiled Bend module -> bindings: which defs a host can call, their
 * parameter and return types in the IR, and the laws proven about each.
 *
 * Bend has no machine-readable signature output yet, so this reads `def`
 * headers (on one line or several) from the source and keeps only defs the compiled .mjs exports.
 *
 * @module
 */
import { basename, dirname, resolve } from "node:path";
import { bendTypeOf, declsByName } from "./emit-bend.ts";
import { intBendFor, usesInt } from "./ir.ts";
import type { K, TypeSet } from "./ir.ts";

/** A Bend def a host can call, typed in the IR. */
export type Binding = {
  readonly def: string;
  readonly params: readonly { readonly name: string; readonly k: K }[];
  readonly ret: K;
  /** Each law whose statement mentions this def, with its leading comment. */
  readonly laws: readonly string[];
  /** The def's header, on one line. */
  readonly header: string;
};

/** A def the compiled module exports that has no host type, and why. */
export type Skipped = { readonly def: string; readonly why: string };

type BT = { name: string; args: BT[] };

/** A Bend source file: where it lives (imports resolve against it) and its text. */
export type BendFile = { readonly path: string; readonly source: string };

/** `source` with every `#` comment blanked to spaces (strings kept), so offsets and lines still match the original. */
const codeOf = (source: string): string => source.replace(/"(?:[^"\\\n]|\\.)*"|#[^\n]*/g, (m) => (m.startsWith("#") ? " ".repeat(m.length) : m));

type Header = { readonly def: string } & ({ readonly ok: true; readonly params: string; readonly ret: string } | { readonly ok: false });

/** Every `def` header in a source, also one split over several lines. */
const defHeaders = (source: string): Header[] =>
  [...source.matchAll(/^def\s+([A-Za-z_][\w.]*)\s*\(/gm)].map((m) => {
    const open = m.index + m[0].length;
    let depth = 1;
    let i = open;
    for (; i < source.length && depth > 0; i++) depth += source[i] === "(" ? 1 : source[i] === ")" ? -1 : 0;
    const tail = /[ \t]*->[ \t]*([^\n]*?)[ \t]*:[ \t]*$/my;
    tail.lastIndex = i;
    const r = depth === 0 ? tail.exec(source) : null;
    return r ? { def: m[1]!, ok: true, params: source.slice(open, i - 1), ret: r[1]! } : { def: m[1]!, ok: false };
  });

/** How `from` names `target`'s defs and types: `P.` for `import ./m.bend as P`, "" for an import without `as`. */
const importPrefixes = (from: BendFile, target: string): string[] =>
  [...from.source.matchAll(/^import\s+(\S+\.bend)(?:\s+as\s+(\w+))?[ \t]*$/gm)]
    .filter((m) => resolve(dirname(from.path), m[1]!) === resolve(target))
    .map((m) => (m[2] ? `${m[2]}.` : ""));

const splitTop = (s: string): string[] => {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if ("<({".includes(ch)) depth++;
    if (">)}".includes(ch)) depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
};

const parseBendType = (s: string): BT | undefined => {
  s = s.trim();
  if (s.includes("->") || s.startsWith("{") || s.startsWith("(") || (s.includes("&") && !s.includes("<"))) return undefined;
  const m = /^([A-Za-z_][\w.]*)\s*(?:<(.*)>)?$/.exec(s);
  if (!m) return undefined;
  const args: BT[] = [];
  for (const a of m[2] ? splitTop(m[2]) : []) {
    if (a.startsWith("&")) continue; // a quantity argument, not a type
    const p = parseBendType(a);
    if (!p) return undefined;
    args.push(p);
  }
  return { name: m[1]!, args };
};

/** The names a compiled .mjs exports (Bend exports every non-IO, non-proof def). */
export const exportsOfMjs = (mjsSource: string): Set<string> =>
  new Set([...mjsSource.matchAll(/^\s+"([^"]+)": run_lib\(/gm)].map((m) => m[1]!));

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

/** Laws in a laws file that have no `def <same name>(...)` proof. */
export const unprovenLaws = (lawsSource: string): string[] => {
  const code = codeOf(lawsSource.replace(/\r\n/g, "\n"));
  const proofs = new Set([...code.matchAll(/^def\s+([\w.]+)\s*\(/gm)].map((m) => m[1]!));
  return [...code.matchAll(/^law[ \t]+([\w.]+)[ \t]*:/gm)].map((m) => m[1]!).filter((n) => !proofs.has(n));
};

/**
 * Read the callable defs of a Bend module.
 * @param module the module's .bend file
 * @param laws the laws file; a law is attached to a def it mentions through the laws file's import of this module
 * @param mjsSource the module compiled by `bend <file> -o <file>.mjs`
 * @param types the type set the module's types came from
 * @param typesBend the generated Bend types file; a type resolves only through the module's import of it
 */
export function readBindings(module: BendFile, laws: BendFile | undefined, mjsSource: string, types: TypeSet, typesBend: string): { bindings: Binding[]; skipped: Skipped[] } {
  const bendSource = codeOf(module.source.replace(/\r\n/g, "\n"));
  const exported = exportsOfMjs(mjsSource);
  const byBendName = new Map(types.decls.map((d) => [d.bendName, d]));
  const byName = declsByName(types);
  const here: BendFile = { path: module.path, source: bendSource };
  const typePrefixes = importPrefixes(here, typesBend);
  const intPrefixes = importPrefixes(here, intBendFor(typesBend));
  const localTypes = new Set([...bendSource.matchAll(/^type\s+([A-Za-z_]\w*)/gm)].map((m) => m[1]!));
  const NO_HOST = "has no host type (define it in your types, or keep this def internal)";

  // A string result says why the type has no host type.
  const toK = (t: BT): K | string => {
    const dot = t.name.lastIndexOf(".");
    const [q, base] = [t.name.slice(0, dot + 1), t.name.slice(dot + 1)];
    if (!t.args.length) {
      if (base === "Int") {
        if (!usesInt(types)) return `uses ${t.name}, but no TS type uses Int, so bend-bridge's int.bend was not shipped (this Int is not bend-bridge's)`;
        return intPrefixes.includes(q) ? { k: "num", bend: "Int" } : `uses ${t.name}, which is not bend-bridge's Int (import ./int.bend and use its Int)`;
      }
      if (q === "" && (base === "Nat" || base === "U32" || base === "F32")) return { k: "num", bend: base };
      if (q === "" && base === "String") return { k: "string" };
      if (q === "" && base === "Bool") return { k: "bool" };
      const d = byBendName.get(base);
      if (!d) return NO_HOST;
      if (!typePrefixes.includes(q) || (q === "" && localTypes.has(base)))
        return `uses ${t.name}, which is not the generated ${base} (import ${basename(typesBend)} and use its ${base})`;
      return { k: "ref", name: d.name };
    }
    if (q !== "") return NO_HOST;
    const inner = toK(t.args[0]!);
    if (typeof inner === "string" || t.args.length !== 1) return typeof inner === "string" ? inner : NO_HOST;
    if (base === "List") return { k: "array", item: inner };
    if (base === "Maybe") return { k: "maybe", inner, style: "null" };
    if (base === "Map") {
      // A Map needs a builder for its value type, and one host shape for it; both come from the host types.
      const hs = types.maps.filter((m) => bendTypeOf(m.value, byName) === bendTypeOf(inner, byName));
      if (!hs.length) return "is a Map whose value type no map in your types uses (so it has no builder)";
      const styles = new Set(hs.flatMap((m) => m.styles));
      if (styles.size !== 1) return "is a Map your types use both as Record and as Map, so its TS shape is ambiguous (use one of the two)";
      return { k: "map", value: inner, style: [...styles][0]!, helper: hs[0]!.helper };
    }
    return NO_HOST;
  };

  // Every qualified name a law calls (`P.replay(`, `total(`), read once per law; strings and `#` comments don't count.
  const callsIn = (body: string): Set<string> =>
    new Set([...body.replace(/"(?:[^"\\\n]|\\.)*"/g, "").matchAll(/(?<![\w.])([A-Za-z_][\w.]*)\(/g)].map((m) => m[1]!));
  const lawList = (laws ? lawsOf(laws.source) : []).map((l) => ({ text: l.text, calls: callsIn(l.body) }));
  const prefixes = laws ? importPrefixes({ path: laws.path, source: codeOf(laws.source.replace(/\r\n/g, "\n")) }, module.path) : [];
  const bindings: Binding[] = [];
  const skipped: Skipped[] = [];
  for (const h of defHeaders(bendSource)) {
    const def = h.def;
    if (!exported.has(def)) continue; // IO defs and proofs are not exported by Bend
    if (!h.ok) {
      skipped.push({ def, why: "can't read its header (expected `def name(params) -> Type:`)" });
      continue;
    }
    const [paramSrc, retSrc] = [h.params, h.ret];
    const params: { name: string; k: K }[] = [];
    let why: string | undefined;
    for (const p of splitTop(paramSrc)) {
      const pm = /^([+\-~]?)([A-Za-z_]\w*)\s*:\s*(.+)$/.exec(p);
      if (!pm) {
        why = `can't read parameter "${p}"`;
        break;
      }
      if (pm[1] === "-" || pm[1] === "~") {
        why = `parameter ${pm[2]} is erased or a template`;
        break;
      }
      const bt = parseBendType(pm[3]!);
      const k = bt ? toK(bt) : NO_HOST;
      if (typeof k === "string") {
        why = `parameter ${pm[2]}: ${pm[3]} ${k}`;
        break;
      }
      params.push({ name: pm[2]!, k });
    }
    const rbt = !why ? parseBendType(retSrc) : undefined;
    const ret = why ? undefined : rbt ? toK(rbt) : NO_HOST;
    if (!why && typeof ret === "string") why = `return type ${retSrc.trim()} ${ret}`;
    if (why || ret === undefined || typeof ret === "string") {
      skipped.push({ def, why: why ?? "unknown" });
      continue;
    }
    const header = `def ${def}(${splitTop(paramSrc).join(", ")}) -> ${retSrc.trim()}:`;
    bindings.push({ def, params, ret, laws: lawList.filter((l) => prefixes.some((p) => l.calls.has(`${p}${def}`))).map((l) => l.text), header });
  }
  return { bindings, skipped };
}
