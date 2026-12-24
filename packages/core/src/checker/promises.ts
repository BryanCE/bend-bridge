/**
 * Bend's last refusal: a file that checks, but where something outside Base relies on `@unsafe` or foreign code, which Bend takes on trust.
 * `promisesOf` and `namesIn` say what `book_promises` and `term_refs` in Bend's `main.ts` do, which the vendored checker doesn't hold.
 *
 * @module
 */
import { name_key, term_lower, type Book, type Datatype, type Def } from "../../vendor/bend/bend.mjs";

/** A part of a term, whichever it is. */
type Node = Readonly<Record<string, unknown>>;
const isNode = (x: unknown): x is Node => typeof x === "object" && x !== null;

/** The names in a term, those in the types the checker put in it too. A span is skipped. */
function namesIn(term: Node, into: Set<string>): void {
  const seen = new Set([term]);
  const waiting = [term];
  for (let x = waiting.pop(); x !== undefined; x = waiting.pop()) {
    if ((x.$ === "Ref" || x.$ === "ADT") && typeof x.k === "string") into.add(x.k);
    for (const field in x) {
      const part = x[field];
      if (field === "s" || !isNode(part) || seen.has(part)) continue;
      seen.add(part);
      waiting.push(part);
    }
  }
}

/** Every name the type, the body or the constructors of a declaration have. */
function usedBy(declared: Datatype | Def): ReadonlySet<string> {
  const names = new Set<string>();
  for (const { T } of declared.$ === "ADT" ? [declared, ...declared.c] : [declared]) namesIn(term_lower(T), names);
  if (declared.$ === "Def" && declared.e) namesIn(declared.e, names);
  return names;
}

/** What a def asks Bend to trust, as Bend's refusal names it. */
const KINDS = ["@unsafe", "foreign effects"] as const;
const promiseOf = (declared: Datatype | Def): (typeof KINDS)[number] | undefined => {
  if (declared.$ === "ADT") return undefined;
  if (declared.u === true) return "@unsafe";
  return declared.i !== undefined && declared.b !== true ? "foreign effects" : undefined;
};

/** The names in `book` that are a promise of `kind` or rely on one, Base's among them. `users` has, for each name, who names it. */
function relying(book: Book, kind: (typeof KINDS)[number], users: ReadonlyMap<string, readonly string[]>): ReadonlySet<string> {
  const bad = new Set(Object.entries(book.tlds).flatMap(([name, declared]) => (promiseOf(declared) === kind ? [name] : [])));
  for (const name of bad) for (const user of users.get(name) ?? []) bad.add(user);
  return bad;
}

/** Who names each name in `book`. */
function usersIn(book: Book): ReadonlyMap<string, readonly string[]> {
  const users = new Map<string, string[]>();
  for (const [name, declared] of Object.entries(book.tlds)) {
    for (const used of usedBy(declared)) {
      const known = users.get(used);
      if (known) known.push(name);
      else users.set(used, [name]);
    }
  }
  return users;
}

/** Every name in `book` that relies on `@unsafe` or foreign code, Base's among them. */
export function trusting(book: Book): ReadonlySet<string> {
  const users = usersIn(book);
  return new Set(KINDS.flatMap((kind) => [...relying(book, kind, users)]));
}

/** The declarations of `book` outside Base, each once, in order: those Bend answers for. */
export const ownIn = (book: Book): readonly string[] => [...new Set(book.order)].filter((name) => book.tlds[name]?.b !== true);

/** Whether what `book` has and `known` hasn't relies on such code. `trusted` has the names in `known` that do. */
export function addsTrust(book: Book, known: Book, trusted: ReadonlySet<string>): boolean {
  const added = new Set(book.order.slice(known.order.length));
  for (const name of added) {
    const declared = book.tlds[name];
    if (!declared) continue;
    if (promiseOf(declared)) return true;
    for (const used of usedBy(declared)) {
      if (trusted.has(used)) return true;
      // A template's copy is made where it is first called, so it is in no file's order.
      if (!(used in known.tlds)) added.add(used);
    }
  }
  return false;
}

/** What Bend prints where a def outside Base relies on such code; undefined where none does. */
export function promisesOf(book: Book): string | undefined {
  const users = usersIn(book);
  const own = ownIn(book);
  const broken = KINDS.map((on) => {
    const bad = relying(book, on, users);
    return { on, names: own.filter((name) => bad.has(name)) };
  }).filter(({ names }) => names.length > 0);
  const all = [...new Set(broken.flatMap(({ names }) => names))];
  if (all.length === 0) return undefined;
  const isUsed = all.some((name) => {
    const declared = book.tlds[name];
    return !name.includes(":") || (declared?.$ === "Def" && declared.l === true);
  });
  return [
    `Error: ${all.length} def${all.length === 1 ? " relies" : "s rely"} on unsafe or foreign code:`,
    ...broken.map(({ on, names }) => `defs that depend on ${on}: ${names.map(name_key).join(", ")}`),
    ...(isUsed ? [] : [`Hint: no law or proof uses these defs. Move them to a file this proof does not import, and the proofs will check: ${all.map(name_key).join(", ")}`]),
  ].join("\n");
}
