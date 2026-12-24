/**
 * Bend source -> its top-level items. The one reader of Bend text: comments and strings are handled
 * once, and an indented block (a law's body) runs through blank and comment-only lines.
 *
 * @module
 */

/** A top-level item of a Bend file. `def.header` is undefined when the header can't be read; `text` is an item's source, leading comments included. */
export type BendItem =
  | { readonly kind: "import"; readonly path: string; readonly alias: string | undefined }
  | { readonly kind: "type"; readonly name: string }
  | { readonly kind: "def"; readonly name: string; readonly header: { readonly params: string; readonly ret: string } | undefined; readonly text: string }
  | { readonly kind: "law"; readonly name: string; readonly text: string; readonly body: string };

/** A string, a character such as `'"'` or `'#'`, or a comment: whichever starts first holds what looks like the others. */
const QUOTED = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)+'|#[^\n]*/g;

/** `source` with every `#` comment blanked to spaces, and the strings and characters too unless they are `kept`, so offsets and lines match the original. */
const codeOf = (source: string, kept: boolean): string => source.replace(QUOTED, (m) => (kept && !m.startsWith("#") ? m : " ".repeat(m.length)));

/**
 * Constructors a `case` pattern names without braces, e.g. `Paid` for `T.Paid{}`. Bend reads one of an
 * imported type as a new variable, which matches every case, so a law that uses it can hold of the wrong thing.
 */
export function bareConstructors(source: string): { readonly line: number; readonly name: string }[] {
  const code = codeOf(source.replace(/\r\n/g, "\n"), false);
  return code.split("\n").flatMap((text, i) => {
    const pattern = /^[ \t]*case[ \t]([^:]*):/.exec(text)?.[1] ?? "";
    return [...pattern.matchAll(/(?<![\w.])[A-Z]\w*(?![\w.{])/g)].map((m) => ({ line: i + 1, name: m[0] }));
  });
}

/**
 * The Bend files a source imports, as Bend's loader finds them: on the lines before the first that is no import, blank or comment,
 * with space before and after or not. `import Base` isn't among them.
 */
function importsIn(source: string): readonly Extract<BendItem, { readonly kind: "import" }>[] {
  const found: Extract<BendItem, { readonly kind: "import" }>[] = [];
  for (const line of source.split("\n").map((text) => text.trim())) {
    if (line === "" || line.startsWith("#")) continue;
    if (!/^import(?:\s|$)/.test(line)) break;
    const m = /^import\s+(\S+\.bend)(?:\s+as\s+([A-Za-z_]\w*))?\s*(?:#.*)?$/.exec(line);
    if (m) found.push({ kind: "import", path: m[1]!, alias: m[2] });
  }
  return found;
}

/** The C and JavaScript files that defs of a Bend source take their bodies from, as each import spells it. */
export const foreignImports = (source: string): readonly string[] => [...codeOf(source, true).matchAll(/\bimport\s*"([^"\n]+\.(?:c|js))"/g)].map((m) => m[1]!);

/** Every top-level item of a Bend source: its imports, then the rest in order. */
export function scanBend(source: string): BendItem[] {
  const src = source.replace(/\r\n/g, "\n");
  const lines = src.split("\n");
  const code = codeOf(src, true);
  const codeLines = code.split("\n");
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  /** The lines of the item that starts at `line`: its leading `#` comments, then its indented block, through blank and comment-only lines. */
  const blockOf = (line: number): { start: number; end: number } => {
    let end = line + 1;
    while (end < lines.length && (!codeLines[end]!.trim() || /^[ \t]/.test(codeLines[end]!))) end++;
    while (end > line + 1 && lines[end - 1]!.trim() === "") end--;
    let start = line;
    while (start > 0 && lines[start - 1]!.startsWith("#")) start--;
    return { start, end };
  };
  const items: BendItem[] = [...importsIn(src)];
  for (let line = 0; line < lines.length; line++) {
    const text = codeLines[line]!;
    if (!text || /^[ \t]/.test(text)) continue;
    let m = /^type[ \t]+([A-Za-z_]\w*)/.exec(text);
    if (m) {
      items.push({ kind: "type", name: m[1]! });
      continue;
    }
    m = /^def[ \t]+([A-Za-z_][\w.]*)[ \t]*\(/.exec(text);
    if (m) {
      const open = starts[line]! + m[0].length - 1;
      let depth = 1;
      let i = open + 1;
      for (; i < code.length && depth > 0; i++) depth += code[i] === "(" ? 1 : code[i] === ")" ? -1 : 0;
      const tail = /[ \t]*->[ \t]*([^\n]*?)[ \t]*:[ \t]*$/my;
      tail.lastIndex = i;
      const result = depth === 0 ? tail.exec(code) : null;
      const { start, end } = blockOf(line);
      items.push({ kind: "def", name: m[1]!, header: result ? { params: code.slice(open + 1, i - 1), ret: result[1]! } : undefined, text: lines.slice(start, end).join("\n").trimEnd() });
      continue;
    }
    m = /^law[ \t]+([\w.]+)[ \t]*:[ \t]*$/.exec(text);
    if (m) {
      const { start, end } = blockOf(line);
      items.push({
        kind: "law",
        name: m[1]!,
        body: codeLines.slice(line + 1, end).join("\n"),
        text: [...lines.slice(start, line + 1).map((l) => l.trimEnd()), ...lines.slice(line + 1, end)].join("\n").trimEnd(),
      });
    }
  }
  return items;
}
