/**
 * Bend's own checker over one set of imports, read and checked once. Pure and synchronous: a worker holds it (`worker.ts`), so that a check that never ends can be stopped.
 *
 * @module
 */
import {
  book_nil, book_valid, ctx_bind, ctx_nil, ctx_scope, err_show, expr_show, name_show, parse_book, pmap_to_array, term_wnf,
  type Book, type Checked, type Ctx, type Err, type File, type Span, type Term,
} from "../../vendor/bend/bend.mjs";
import type { BendOutcome } from "../bend-failure.ts";
import type { CheckAnswer, GoalsAnswer, OpenGoal, Refused } from "../proof-checker.ts";
import { addsTrust, ownIn, promisesOf, trusting } from "./promises.ts";
import type { Sources } from "./sources.ts";

/** An attempt file after its imports: how many lines those take, the text of each proven law with its proof, in order, and the text of what is checked. Each text ends its last line. */
export type AttemptText = { readonly head: number; readonly proven: readonly string[]; readonly tried: string };

/** Checks attempts against one set of imports. Every line in an answer is one of the attempt file, from 1. Each call may throw a `RangeError` where the stack is too small for it, which says nothing of the attempt. */
export type LoadedBook = {
  readonly check: (attempt: AttemptText) => CheckAnswer;
  /** What each `?TODO` in the def `name` still has to prove. */
  readonly goals: (attempt: AttemptText, name: string) => GoalsAnswer;
  readonly typeOf: (name: string, attempt: Omit<AttemptText, "tried">) => string | undefined;
};

/** Declarations Bend accepted, never changed: a check works on a copy. `trusted` has the names in it that rely on `@unsafe` or foreign code, `isBroken` whether one outside Base does. */
type Accepted = { readonly book: Book; readonly trusted: ReadonlySet<string>; readonly isBroken: boolean };

/** The most lists of proven laws whose books are kept. */
const KEPT_BOOKS = 64;

/** What Bend adds to a refused `{==}`. */
const SIDES = "Note: the left side of the equality is the expected";

const FAILED = "SOME PROOFS FAIL\n";

/** What Bend prints where `count` laws or holes have no proof. */
const todo = (count: number): Refused => ({
  kind: "refused",
  outcome: { kind: "todo", count },
  output: `${FAILED}Error: ${count} TODO${count === 1 ? "" : "s"} found.\nThe code is incomplete, and not a valid proof yet.`,
});

const isErr = (error: unknown): error is Err => typeof error === "object" && error !== null && "$" in error && error.$ === "Err";

/** A copy to check more in, as Bend's `book_seed` makes one: checking fills laws in and adds copies of templates, so neither may be shared. */
function copyOf(known: Book): Book {
  const book = book_nil();
  for (const [name, declared] of Object.entries(known.tlds)) book.tlds[name] = { ...declared };
  Object.assign(book.ctrs, known.ctrs);
  for (const [name, copies] of Object.entries(known.tmps)) book.tmps[name] = new Map(copies);
  book.order.push(...known.order);
  return book;
}

/** Whether `file` is Base: Base and an attempt both have the empty namespace. */
function isBase(book: Book, file: File): boolean {
  const bool = book.tlds.Bool;
  return bool?.b === true && bool.T.s?.file === file;
}

/** The line and the column of a place, each from 1. */
function placeOf({ file, beg }: Span): { readonly line: number; readonly column: number } {
  const before = file.str.slice(0, beg);
  return { line: before.split("\n").length, column: beg - before.lastIndexOf("\n") };
}

/** What is in scope, as Bend prints it under `Context:`. */
function scopeOf(book: Book, ctx: Ctx, file: File | undefined): OpenGoal["context"] {
  const names = ctx_scope(ctx);
  return pmap_to_array(ctx).toSorted(([a], [b]) => a - b).map(([at, { k: name, T }]) => ({
    name,
    type: `${expr_show(book, T, names.slice(0, at), file)}${names.lastIndexOf(name) === at ? "" : " (shadowed)"}`,
  }));
}

/** `al` with nothing but its own names, as Bend makes one: Bend asks whether a name is `in` it, and any other object has a `toString`. */
function bare(al: Sources["al"]): Sources["al"] {
  const own = { ...al };
  Object.setPrototypeOf(own, null);
  return own;
}

/** Loads what `sources` holds; Bend's refusal of it where it has a mistake, which is then its answer to every attempt. */
export function loadBook(sources: Sources): LoadedBook | Refused {
  const { files, entry, folder } = sources;
  const al = bare(sources.al);

  /** Bend's text for `err`, with the place it adds, and what it says of an attempt. */
  const refusalOf = (err: Err): Refused => {
    const { bok: book, spn: span } = err;
    const file = span?.file;
    const isAttempt = file?.ns === "" && !isBase(book, file);
    const said = (outcome: BendOutcome | undefined, shown: Err): Refused => {
      const from = file && (isBase(book, file) ? files.find((f) => f.isBase) : files.find((f) => !f.isBase && f.ns === file.ns));
      const at = span && placeOf(span);
      const output = `${FAILED}${err_show(shown)}${at ? `\n--> ${from?.path ?? entry}:${at.line}:${at.column}` : ""}`;
      return { kind: "refused", outcome: outcome ?? { kind: "other", text: output }, output };
    };
    if (!isAttempt || span === undefined || err.def === undefined || err.obs === undefined || typeof err.exp === "string") return said(undefined, err);
    const names = ctx_scope(err.ctx);
    const expected = expr_show(book, err.exp, names, file);
    const kind = err.nte?.startsWith(SIDES) ? "mismatch" : expected.startsWith("{") ? "wrong-proof" : undefined;
    if (!kind) return said(undefined, err);
    const observed = expr_show(book, err.obs, names, file);
    const context = scopeOf(book, err.ctx, file);
    // The sides are printed already: Bend prints a text as it is.
    return said({ kind, expected, observed, context, def: name_show(file, err.def), line: placeOf(span).line }, { ...err, exp: expected, obs: observed });
  };

  /** Runs `check`; Bend's refusal where it throws one. */
  const refused = <Result>(check: () => Result): Result | Refused => {
    try {
      return check();
    } catch (error) {
      if (isErr(error)) return refusalOf(error);
      throw error;
    }
  };

  /** `known` with the declarations in `text`, checked. `line` counts the lines above `text` in the attempt file. */
  const add = (known: Book, text: string, line: number): Book => {
    const book = copyOf(known);
    parse_book(book, folder, "\n".repeat(line) + text, "", al);
    book_valid(book, known.order.length);
    return book;
  };

  const loaded = refused((): Accepted => {
    const book = book_nil();
    for (const file of files) {
      const from = book.order.length;
      parse_book(book, file.folder, file.text, file.ns, bare(file.al));
      if (file.isBase) {
        for (const name of book.order.slice(from)) {
          const declared = book.tlds[name];
          if (declared) declared.b = true;
        }
      }
    }
    book_valid(book);
    const trusted = trusting(book);
    return { book, trusted, isBroken: ownIn(book).some((name) => trusted.has(name)) };
  });
  if ("kind" in loaded) return loaded;
  /** Laws without a proof in the imports. Bend counts them once it has found no mistake, so no attempt is accepted. */
  const open = loaded.book.hols;

  /** The books of the lists of proven laws used last, the oldest first, by all their text. */
  const kept = new Map<string, Accepted>();
  /** What Bend has after `proven`. Undefined when it refuses one of them, or one relies on code Bend takes on trust. */
  const after = ({ head, proven }: Omit<AttemptText, "tried">): Accepted | undefined => {
    let [known, text, line]: [Accepted, string, number] = [loaded, "", head];
    for (const law of proven) {
      text += law;
      let next = kept.get(text);
      if (!next) {
        const from = known;
        const book = refused(() => add(from.book, law, line));
        if ("kind" in book || book.hols > 0 || addsTrust(book, from.book, from.trusted)) return undefined;
        next = { ...from, book };
      }
      kept.delete(text);
      kept.set(text, next);
      for (const oldest of kept.keys()) {
        if (kept.size <= KEPT_BOOKS) break;
        kept.delete(oldest);
      }
      known = next;
      line += law.split("\n").length - 1;
    }
    return known;
  };

  /**
   * The book after an attempt, and what it was added to; Bend's refusal when it has a mistake. Where a proven law doesn't hold, all of it is checked as one file, as Bend itself
   * does, for the answer to be Bend's: it reads the whole file before it checks the first law.
   */
  const enter = (attempt: AttemptText): { readonly book: Book; readonly known: Accepted; readonly isWhole: boolean } | Refused => {
    const lines = attempt.proven.reduce((n, law) => n + law.split("\n").length - 1, attempt.head);
    const known = after(attempt);
    return refused(() =>
      known
        ? { book: add(known.book, attempt.tried, lines), known, isWhole: false }
        : { book: add(loaded.book, attempt.proven.join("") + attempt.tried, attempt.head), known: loaded, isWhole: true });
  };

  return {
    check: (attempt) => {
      const entered = enter(attempt);
      if ("kind" in entered) return entered;
      const { book, known } = entered;
      if (book.hols + open > 0) return todo(book.hols + open);
      const broken = known.isBroken || addsTrust(book, known.book, known.trusted) ? promisesOf(book) : undefined;
      if (broken === undefined) return { kind: "accepted" };
      const output = FAILED + broken;
      return { kind: "refused", outcome: { kind: "other", text: output }, output };
    },
    goals: (attempt, name) => {
      const entered = enter(attempt);
      if ("kind" in entered) return entered;
      const { book, isWhole } = entered;
      const def = book.tlds[name];
      if (def?.$ !== "Def" || !def.e || isWhole || open > 0) return todo(book.hols + open);
      // While Bend checks a law's proof the law itself doesn't compute, and it prints goals so.
      book.tlds[name] = { ...def, v: null };
      const goals = holesIn(book, def.e).map((hole) => goalAt(book, hole));
      return goals.every((goal) => goal !== undefined) ? { kind: "goals", goals } : todo(book.hols);
    },
    typeOf: (name, attempt) => {
      const known = after(attempt);
      const [, alias = "", rest = ""] = /^(\w+)\.(.+)$/.exec(name) ?? [];
      const ns = al[alias];
      const def = known && ((ns === undefined ? undefined : known.book.tlds[`${ns}:${rest}`]) ?? known.book.tlds[name]);
      // A template has a type only once it is given its arguments.
      return known && def?.$ === "Def" && def.x === 0 ? expr_show(known.book, def.T, [], { str: "", ns: "", al }) : undefined;
    },
  };
}

/** A `?TODO` in a checked body: its type, and what is in scope there. */
type Hole = { readonly type: Term; readonly ctx: Ctx; readonly at: Span | undefined };

/** The holes in a checked body, in the order they are written. The types the checker put in it say what is in scope. */
function holesIn(book: Book, body: Checked): readonly Hole[] {
  const found: Hole[] = [];
  const visit = (x: Checked, type: Term | undefined, ctx: Ctx): void => {
    switch (x.$) {
      case "Ann": return visit(x.x, x.T, ctx);
      case "Hol":
        if (type) found.push({ type, ctx, at: x.s });
        return;
      case "Lam": {
        const all = type && term_wnf(book, type);
        if (all?.$ === "All") visit(x.f, undefined, ctx_bind(ctx, x.i, all.q, x.k, all.A));
        return;
      }
      case "Let": {
        for (const value of x.v) visit(value, undefined, ctx);
        const inner = x.v.reduce((scope, value, j) => {
          const [at, name, q] = [x.i[j], x.k[j], x.q[j]];
          return at === undefined || name === undefined || !q || value.$ !== "Ann" ? scope : ctx_bind(scope, at, q, name, value.T);
        }, ctx);
        return visit(x.f, undefined, inner);
      }
      case "App":
        visit(x.f, undefined, ctx);
        return visit(x.x, undefined, ctx);
      case "ADT":
      case "Ctr":
        for (const part of x.x) visit(part, undefined, ctx);
        return;
      case "Mat":
        visit(x.h, undefined, ctx);
        return visit(x.m, undefined, ctx);
      case "Rwt":
        for (const part of [x.e, x.p, x.f]) visit(part, undefined, ctx);
        return;
      // The rest holds no proof.
      case "Var": case "Ref": case "Sub": case "Typ": case "Qnt": case "Qua": case "Min": case "All": case "Lit": case "Efq": case "Eql": case "Rfl": return;
    }
  };
  visit(body, undefined, ctx_nil());
  return found.toSorted((a, b) => (a.at?.beg ?? 0) - (b.at?.beg ?? 0));
}

/** The equality `hole` has to prove, as Bend prints one it refuses; undefined when it stands for something else. */
function goalAt(book: Book, { type, ctx, at }: Hole): OpenGoal | undefined {
  const goal = term_wnf(book, type);
  if (goal.$ !== "Eql" || !at) return undefined;
  const names = ctx_scope(ctx);
  const [expected, observed, of] = [goal.a, goal.b, goal.T].map((side) => expr_show(book, side, names, at.file));
  return expected === undefined || observed === undefined || of === undefined
    ? undefined
    : { expected, observed, type: of, context: scopeOf(book, ctx, at.file), line: placeOf(at).line };
}
