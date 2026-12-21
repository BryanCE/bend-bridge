/**
 * Compiled Bend module -> bindings: which defs a host can call, their
 * parameter and return types in the IR, and the laws proven about each.
 *
 * Bend has no machine-readable signature output yet, so this reads `def`
 * headers (on one line or several) from the source and keeps only defs the compiled .mjs exports.
 *
 * @module
 */
import { dirname, resolve } from "node:path";
import { bendTypeOf, declsByName } from "./emit-bend.ts";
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
    return r ? { def: m[1]!, ok: true, params: source.slice(open, i - 1).replace(/#[^\n]*/g, ""), ret: r[1]! } : { def: m[1]!, ok: false };
  });

/** How `laws` names `module`'s defs: `P.` for `import ./m.bend as P`, "" for an import without `as`. */
const prefixesIn = (laws: BendFile, module: BendFile): string[] =>
  [...laws.source.matchAll(/^import\s+(\S+\.bend)(?:\s+as\s+(\w+))?[ \t]*$/gm)]
    .filter((m) => resolve(dirname(laws.path), m[1]!) === resolve(module.path))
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

/** `law name:` blocks (with their leading comments), from a laws file. */
export const lawsOf = (lawsSource: string): { name: string; text: string; body: string }[] =>
  [...lawsSource.replace(/\r\n/g, "\n").matchAll(/^((?:#[^\n]*\n)*)law\s+([\w.]+):\n((?:[ \t]+[^\n]*\n?)*)/gm)].map((m) => ({
    name: m[2]!,
    body: m[3]!,
    text: `${m[1]!}law ${m[2]}:\n${m[3]!.trimEnd()}`,
  }));

/** Laws in a laws file that have no `def <same name>(...)` proof. */
export const unprovenLaws = (lawsSource: string): string[] => {
  const proofs = new Set([...lawsSource.matchAll(/^def\s+([\w.]+)\s*\(/gm)].map((m) => m[1]!));
  return [...lawsSource.matchAll(/^law\s+([\w.]+)\s*:/gm)].map((m) => m[1]!).filter((n) => !proofs.has(n));
};

/**
 * Read the callable defs of a Bend module.
 * @param module the module's .bend file
 * @param laws the laws file; a law is attached to a def it mentions through the laws file's import of this module
 * @param mjsSource the module compiled by `bend <file> -o <file>.mjs`
 * @param types the type set the module's types came from
 */
export function readBindings(module: BendFile, laws: BendFile | undefined, mjsSource: string, types: TypeSet): { bindings: Binding[]; skipped: Skipped[] } {
  const bendSource = module.source.replace(/\r\n/g, "\n");
  const exported = exportsOfMjs(mjsSource);
  const byBendName = new Map(types.decls.map((d) => [d.bendName, d]));
  const byName = declsByName(types);

  const toK = (t: BT): K | undefined => {
    const base = t.name.split(".").pop()!;
    if (!t.args.length) {
      if (base === "Nat" || base === "U32" || base === "F32" || base === "Int") return { k: "num", bend: base };
      if (base === "String") return { k: "string" };
      if (base === "Bool") return { k: "bool" };
      const d = byBendName.get(base);
      return d ? { k: "ref", name: d.name } : undefined;
    }
    if (base === "List" && t.args.length === 1) {
      const i = toK(t.args[0]!);
      return i && { k: "array", item: i };
    }
    if (base === "Maybe" && t.args.length === 1) {
      const i = toK(t.args[0]!);
      return i && { k: "maybe", inner: i, style: "null" };
    }
    if (base === "Map" && t.args.length === 1) {
      // A Map parameter needs a builder for its value type; one exists if the host types use that map.
      const v = toK(t.args[0]!);
      const h = v && types.maps.find((m) => bendTypeOf(m.value, byName) === bendTypeOf(v, byName));
      return v && h ? { k: "map", value: v, style: "record", helper: h.helper } : undefined;
    }
    return undefined;
  };

  // Every qualified name a law calls (`P.replay(`, `total(`), read once per law.
  const lawList = (laws ? lawsOf(laws.source) : []).map((l) => ({ text: l.text, calls: new Set([...l.body.matchAll(/(?<![\w.])([A-Za-z_][\w.]*)\(/g)].map((m) => m[1]!)) }));
  const prefixes = laws ? prefixesIn({ path: laws.path, source: laws.source.replace(/\r\n/g, "\n") }, module) : [];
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
      const k = bt && toK(bt);
      if (!k) {
        why = `parameter ${pm[2]}: ${pm[3]} has no host type (define it in your types, or keep this def internal)`;
        break;
      }
      params.push({ name: pm[2]!, k });
    }
    const rbt = !why ? parseBendType(retSrc) : undefined;
    const ret = rbt && toK(rbt);
    if (!why && !ret) why = `return type ${retSrc.trim()} has no host type`;
    if (why || !ret) {
      skipped.push({ def, why: why ?? "unknown" });
      continue;
    }
    const header = `def ${def}(${splitTop(paramSrc).join(", ")}) -> ${retSrc.trim()}:`;
    bindings.push({ def, params, ret, laws: lawList.filter((l) => prefixes.some((p) => l.calls.has(`${p}${def}`))).map((l) => l.text), header });
  }
  return { bindings, skipped };
}
