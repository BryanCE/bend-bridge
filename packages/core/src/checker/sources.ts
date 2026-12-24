/**
 * Finds every file an attempt imports and reads it, by Bend's own rules for imports, so that Bend's checker can be given their text.
 *
 * @module
 */
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Files } from "../workspace.ts";

/** Path of Bend's own library, as `import Base` names it. The same place from `src/checker` and `dist/checker`. */
const BASE_BEND = fileURLToPath(new URL("../../vendor/bend/base.bend", import.meta.url));

/** What each import's alias stands for: the namespace of the file it names. */
type Aliases = Readonly<Record<string, string>>;

/** One file for Bend's parser: its namespace, and its text with the import lines blank, so that lines keep their numbers. `folder` ends with a slash. */
type Source = { readonly path: string; readonly folder: string; readonly ns: string; readonly al: Aliases; readonly text: string; readonly isBase: boolean };

/** What an attempt imports: each file after those it imports itself, and the aliases the attempt names them by. `entry` is the path the attempt goes by. Plain data, so a worker can be handed it. */
export type Sources = { readonly files: readonly Source[]; readonly al: Aliases; readonly entry: string; readonly folder: string };

/** The namespaces Bend takes: folders and a file of plain names. */
const NAMESPACE = /^(?:\.\.\/)*(?:[A-Za-z_][\w-]*\/)*[A-Za-z_][\w-]*$/;

/** One import line. */
const IMPORT = /^import\s+(?:Base|(?<path>\S+\.bend)\s+as\s+(?<alias>[A-Za-z_]\w*))\s*(?:#.*)?$/;

const slashed = (path: string): string => path.replaceAll("\\", "/");

/** Thrown where an import isn't one this reads. */
class UnreadImport extends Error {
  override readonly name = "UnreadImport";
}

/**
 * The files `text` imports, at any depth, as Bend reads them for a file at `entry`. Undefined when it has an import this doesn't read: a file that isn't
 * there, one from Bend's hub, a cycle, or a line Bend refuses. Only the installed Bend can answer for such a file.
 */
export function sourcesOf(files: Files, entry: string, text: string): Sources | undefined {
  const top = dirname(entry);
  const found: Source[] = [];
  /** The namespace of each file read, by identity; undefined while the files it imports are being read. */
  const namespaces = new Map<string, string | undefined>();
  const read = (path: string, ns: string, isBase: boolean): string => {
    const id = files.identity(path);
    if (namespaces.has(id)) {
      const known = namespaces.get(id);
      if (known === undefined) throw new UnreadImport(path);
      return known;
    }
    const source = files.read(path);
    if (source === undefined) throw new UnreadImport(path);
    namespaces.set(id, undefined);
    found.push({ path, folder: folderOf(path), ns, isBase, ...withoutImports(path, source) });
    namespaces.set(id, ns);
    return ns;
  };
  /** Reads the files `source` imports. The call comes back with every one of them in `found`. */
  const withoutImports = (path: string, source: string): Pick<Source, "al" | "text"> => {
    const lines = source.split("\n");
    const al = new Map<string, string>();
    for (const [i, full] of lines.entries()) {
      const line = full.trim();
      if (line === "" || line.startsWith("#")) continue;
      if (!/^import(?:\s|$)/.test(line)) break;
      const named = IMPORT.exec(line)?.groups;
      if (!named) throw new UnreadImport(line);
      lines[i] = "";
      const { path: at, alias } = named;
      if (at === undefined || alias === undefined) {
        read(BASE_BEND, "", true);
        continue;
      }
      const target = join(dirname(files.real(path)), at);
      const ns = slashed(relative(top, target)).replace(/\.bend$/, "");
      if (al.has(alias) || /^(?:\/|0x)|@/.test(at) || !NAMESPACE.test(ns)) throw new UnreadImport(line);
      al.set(alias, read(target, ns, false));
    }
    return { al: Object.fromEntries(al), text: lines.join("\n") };
  };
  try {
    return { al: withoutImports(entry, text).al, files: found, entry, folder: folderOf(entry) };
  } catch (error) {
    if (error instanceof UnreadImport) return undefined;
    throw error;
  }
}

const folderOf = (path: string): string => `${slashed(dirname(path))}/`;
