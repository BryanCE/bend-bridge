// The parts of Bend's checker that bend-bridge uses, written by hand. bend.mjs exports more.

/** A file handed to the parser: its text, its namespace, and what each import's alias stands for. */
export type File = { readonly str: string; readonly ns: string; readonly al: Readonly<Record<string, string>> };
export type Span = { readonly file: File; readonly beg: number; readonly end: number };
export type Quant = { readonly $: "None" } | { readonly $: "Lone" } | { readonly $: "Many" };

/** A term as Bend computes with it: what a binder holds is a function of the bound value. */
export type Term = { readonly s?: Span } & (
  | { readonly $: "Var"; readonly k: string; readonly i: number }
  | { readonly $: "Ref"; readonly k: string }
  | { readonly $: "All"; readonly q: Quant; readonly k: string; readonly A: Term; readonly B: (x: Term) => Term }
  | { readonly $: "ADT" | "Ctr"; readonly k: string; readonly x: readonly Term[] }
  | { readonly $: "Eql"; readonly a: Term; readonly b: Term; readonly T: Term }
  | { readonly $: "Sub" | "Let" | "Typ" | "Qnt" | "Qua" | "Min" | "Lam" | "App" | "Lit" | "Mat" | "Efq" | "Rfl" | "Rwt" | "Hol" | "Ann" }
);

/** A def's body once it is checked: a tree without functions, where the checker put each node in an `Ann` with its type. `i` is how many binders are above a bound name. */
export type Checked = { readonly s?: Span } & (
  | { readonly $: "Ann"; readonly x: Checked; readonly T: Term }
  | { readonly $: "Hol"; readonly k: string }
  | { readonly $: "Lam"; readonly k: string; readonly i: number; readonly f: Checked }
  | { readonly $: "Let"; readonly k: readonly string[]; readonly i: readonly number[]; readonly q: readonly Quant[]; readonly v: readonly Checked[]; readonly f: Checked }
  | { readonly $: "App"; readonly f: Checked; readonly x: Checked }
  | { readonly $: "ADT" | "Ctr"; readonly k: string; readonly x: readonly Checked[] }
  | { readonly $: "Mat"; readonly k: string; readonly h: Checked; readonly m: Checked }
  | { readonly $: "Rwt"; readonly e: Checked; readonly p: Checked; readonly f: Checked }
  | { readonly $: "Var" | "Ref" | "Sub" | "Typ" | "Qnt" | "Qua" | "Min" | "All" | "Lit" | "Efq" | "Eql" | "Rfl" }
);

export type Constructor = { readonly k: string; readonly T: Term };
export type Datatype = { readonly $: "ADT"; readonly T: Term; readonly c: readonly Constructor[]; b?: boolean };
/** `v` is the body, null while a law has none. `x` counts its template parameters. `b` is a def of Base, `u` an `@unsafe` one, `l` one declared by a law, and `i` the files of a foreign one. */
export type Def = { readonly $: "Def"; readonly x: number; readonly T: Term; readonly v: Term | null; readonly e?: Checked; b?: boolean; readonly u?: boolean; readonly l?: boolean; readonly i?: readonly string[] };
/** Everything declared so far, by name. `order` has each declaration as it was read, `hols` counts the holes and the laws without a proof. */
export type Book = {
  tlds: Record<string, Datatype | Def>;
  readonly ctrs: Record<string, Constructor>;
  readonly order: string[];
  hols: number;
  readonly tmps: Record<string, Map<string, string>>;
};

/** The variables in scope, by how many binders are above each. */
export type Ctx = { readonly $: "Emp" | "Bin" };
export type Ann = { readonly q: Quant; readonly k: string; readonly T: Term };

/** What the checker throws: a type or a sentence it expected, and what it found. It holds the whole book. */
export type Err = {
  readonly $: "Err";
  readonly bok: Book;
  readonly exp: Term | string;
  readonly obs?: Term | string;
  readonly ctx: Ctx;
  readonly def?: string;
  readonly spn?: Span;
  readonly nte?: string;
};

export function book_nil(): Book;
/** Read `src` into `book`. `dir` is the folder foreign files are named from, and ends with a slash. */
export function parse_book(book: Book, dir: string, src: string, ns: string, al: Readonly<Record<string, string>>): void;
/** Check `book`, all but its first `done` declarations. Throws an {@link Err}. */
export function book_valid(book: Book, done?: number): void;
export function ctx_nil(): Ctx;
export function ctx_bind(ctx: Ctx, i: number, q: Quant, k: string, T: Term): Ctx;
export function ctx_scope(ctx: Ctx): string[];
export function pmap_to_array(ctx: Ctx): [number, Ann][];
export function term_wnf(book: Book, term: Term): Term;
export function term_lower(term: Term): Checked;
export function expr_show(book: Book, x: Term | string, bnd?: readonly string[], file?: File): string;
export function err_show(err: Err): string;
export function name_key(name: string): string;
export function name_show(file: File | undefined, name: string): string;
