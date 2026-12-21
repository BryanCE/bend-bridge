/**
 * Host IR -> Bend: the translation's rules, owned once for every language frontend.
 *
 * - A branch on a variable's tag becomes a `match` on it, one arm per constructor in declared
 *   order. Code after the branch is written once: in a `_` arm when the constructors that reach it
 *   do nothing first, else in a helper def `f.after_x`. It is copied into each arm only when it is
 *   just a `return`, or when it depends on which case the variable is.
 * - Bend matches variables only in binder order, so a branch on an earlier variable than the last
 *   one matched moves to a helper def `f.on_x`, where that variable comes first.
 * - A local's value is computed where it is bound and passed to a helper def `f.let_x`, which holds
 *   the statements after it: Bend matches only parameters and fields. A local bound to a plain
 *   variable is that variable.
 * - An `if` passes its condition to a helper def `f.if_a_b`, named after the variables the condition
 *   reads, which matches it.
 * - Bend reads a file top down, so a function is written after those it calls.
 * - Inside an arm the variable is known: its fields are the arm's binders, and the variable
 *   itself is rebuilt from them (Bend's `match` consumes what it opens).
 * - A field read of a record variable opens it with a `match` first, where the read is returned.
 * - Bend picks every name; a name one path uses twice is marked `+` by the printer.
 *
 * Each problem names where, why and the fix; lowering goes on past a problem so all are reported.
 *
 * @module
 */
import { usesOf, type Arm, type BendDef, type BendLaw, type Expr, type Tail } from "./bend-term.ts";
import { bendTypeOf } from "./emit-bend.ts";
import { TRANSLATION_ALIASES } from "./emit-translation.ts";
import { callsOf, direct, looksInside, partsOf, readsOf, reboundIn, type HostFn, type HostLaw, type Stmt, type Value, type Where } from "./host-ir.ts";
import { BEND_KEYWORDS, type Decl, type Field, type K, type Problem } from "./ir.ts";
import { OPS } from "./ops.ts";

/** The Bend def name of a translated function, from its id; undefined when it isn't translated. */
export type DefName = (id: string) => string | undefined;

/** How the file being written names things: the types (always `T.`), and the translated functions (bare in their module, `P.` in the laws). */
type Names = { readonly types: string; readonly fn: DefName };

/** A translated function's signature, by id, so calls can type their arguments. */
export type Signature = { readonly params: readonly K[]; readonly ret: K };

/** One way a type is built: its constructor, the host tag that picks it (none for a record or tuple) and its fields. `base` marks a constructor of Bend's own Base. */
export type Case = { readonly ctor: string; readonly tag: string | undefined; readonly fields: readonly Field[]; readonly base?: true };

/** What a branch can match: a type's name for messages, and its cases in declared order. */
type Tagged = { readonly name: string; readonly cases: readonly Case[] };

const BOOL: Tagged = { name: "boolean", cases: [{ ctor: "True", tag: "true", fields: [], base: true }, { ctor: "False", tag: "false", fields: [], base: true }] };

/** What a host variable is at one point of a path: a Bend variable, or a known case whose fields are bound. */
type Bound =
  | { readonly kind: "plain"; readonly bend: string; readonly k: K }
  | { readonly kind: "case"; readonly k: K; readonly c: Case; readonly binds: readonly string[] };

/** What is in scope at one point of a path: the host variables, and the Bend variables a `match` may still open, in binder order. */
type Scope = { readonly vars: ReadonlyMap<string, Bound>; readonly matchable: readonly string[] };

/** A parameter of a helper def. `from` is the host variable it carries whole; undefined for a field already bound on this path. */
type Carried = { readonly name: string; readonly k: K; readonly from: string | undefined };

/** A def lifted out of a function: what its callers pass. */
type Helper = { readonly name: string; readonly params: readonly Carried[] };

type Branch = Extract<Stmt, { s: "branch" }>;

/** Why a def is lifted out of a function; it names the def: `f.on_x`, `f.after_x`, `f.let_x`, `f.if_a_b`. */
type Role = "on" | "after" | "let" | "if";

/** What a lifted def holds, for its doc line. */
const ROLE_DOC: Readonly<Record<Role, (on: string) => string>> = {
  on: (on) => `from its branch on ${on}`,
  after: (on) => `after its branch on ${on}`,
  let: (on) => `after its local ${on}`,
  if: (on) => `from its if on ${on}`,
};

/** Where a path goes when its statements run out: on to a helper, or nowhere (the host function doesn't return). */
type Then = { readonly go: "helper"; readonly helper: Helper } | { readonly go: "nowhere"; readonly at: Where };

/** The cases a declared type is matched by, in declared order; a record is its one case. */
export const casesOf = (d: Decl): readonly Case[] =>
  d.kind === "union" ? d.cases.map((c) => ({ ctor: c.ctor, tag: c.tag, fields: c.fields }))
  : d.kind === "enum" ? d.values.map((v) => ({ ctor: v.ctor, tag: v.value, fields: [] }))
  : d.kind === "record" ? [{ ctor: d.ctor, tag: undefined, fields: d.fields }]
  : [{ ctor: d.ctor, tag: undefined, fields: d.items.map((k, i) => ({ ts: String(i), bend: `v${i}`, type: k })) }];

/** A case's constructor as Bend code names it; `types` qualifies the types file, e.g. `T.`. */
export const ctorOf = (types: string, c: Case): string => (c.base ? c.ctor : `${types}${c.ctor}`);

/** Whether `name` is a plain Bend variable or def name (and no keyword). */
export const isBendName = (name: string): boolean => /^[a-z_][A-Za-z0-9_]*$/.test(name) && !BEND_KEYWORDS.has(name);

/** A host name as a Bend variable name. */
const bendName = (host: string): string => (isBendName(host) ? host : `v_${host.replace(/[^A-Za-z0-9_]/g, "_")}`);

/** A Bend variable name for `hint` that isn't in `visible`. */
export const freshName = (hint: string, visible: ReadonlySet<string>): string => {
  const base = bendName(hint);
  let n = base;
  for (let i = 2; visible.has(n); i++) n = `${base}${i}`;
  return n;
};

/** Text Bend reads the same as the host: printable ASCII with no quote or backslash (anything else is refused until its escapes are checked). */
const PLAIN_TEXT = /^[\x20-\x21\x23-\x5b\x5d-\x7e]*$/;

/** The lowering of values, shared by functions and laws: names, scopes and problems. */
function valueLowerer(decls: ReadonlyMap<string, Decl>, names: Names, sigs: ReadonlyMap<string, Signature>, taken: Set<string>) {
  const problems: Problem[] = [];
  const HOLE: Expr = { t: "lit", text: "?" };
  const problem = (where: Where, p: string, fix: string): Expr => {
    problems.push({ where, problem: p, fix });
    return HOLE;
  };
  /** A Bend name for `hint` that no def and no variable visible in `scope` has (arms are separate paths, so they may share names). */
  const fresh = (hint: string, scope: Scope, also: readonly string[] = []): string => {
    return freshName(hint, new Set([...taken, ...also, ...[...scope.vars.values()].flatMap((b) => (b.kind === "plain" ? [b.bend] : b.binds))]));
  };
  const declOf = (k: K): Decl | undefined => (k.k === "ref" ? decls.get(k.name) : undefined);
  const ctor = (c: Case) => ctorOf(names.types, c);
  /** What a branch on a value of type `k` can match; undefined when the type has no tag. */
  const tagged = (k: K): Tagged | undefined => {
    if (k.k === "bool") return BOOL;
    const decl = declOf(k);
    return decl?.kind === "union" || decl?.kind === "enum" ? { name: decl.name, cases: casesOf(decl) } : undefined;
  };

  const rebuild = (b: Extract<Bound, { kind: "case" }>): Expr => ({ t: "ctor", ctor: ctor(b.c), args: b.binds.map((name) => ({ t: "var", name })) });

  /** The variables a match on `bend` leaves matchable: those bound after it. */
  const after = (scope: Scope, bend: string): readonly string[] => scope.matchable.slice(scope.matchable.indexOf(bend) + 1);

  /** Open a known case of `on` (already bound as a Bend variable) in `scope`. */
  const open = (scope: Scope, on: string, b: Extract<Bound, { kind: "plain" }>, c: Case): { binds: string[]; scope: Scope } => {
    const binds: string[] = [];
    for (const f of c.fields) binds.push(fresh(`${b.bend}_${f.bend}`, scope, binds));
    return { binds, scope: { vars: new Map(scope.vars).set(on, { kind: "case", k: b.k, c, binds }), matchable: [...binds, ...after(scope, b.bend)] } };
  };

  const value = (v: Value, want: K, scope: Scope): Expr => {
    switch (v.v) {
      case "var": {
        const b = scope.vars.get(v.name);
        if (!b) return problem(v.at, `\`${v.name}\` isn't a parameter or local of this function`, "use only the function's parameters and locals, and the values built from them");
        return b.kind === "plain" ? { t: "var", name: b.bend } : rebuild(b);
      }
      case "field": {
        const b = scope.vars.get(v.of);
        if (!b) return problem(v.at, `\`${v.of}\` isn't a parameter or local of this function`, "use only the function's parameters and locals, and the values built from them");
        if (b.kind === "plain") return problem(v.at, `\`${v.of}.${v.field}\` is read where ${v.of}'s case isn't known`, `branch on ${v.of}'s tag first, and read the field inside the branch`);
        const i = b.c.fields.findIndex((f) => f.ts === v.field);
        if (i < 0) return problem(v.at, `\`${v.of}.${v.field}\` reads the tag (or a field the case doesn't have) as a value`, "return a value built from the case's own fields");
        return { t: "var", name: b.binds[i]! };
      }
      case "make": {
        const decl = declOf(v.type);
        if (!decl) return problem(v.at, "this value's type isn't one of your declared types", "give the value a declared record or union type");
        const c = casesOf(decl).find((x) => x.tag === v.tag);
        if (!c) return problem(v.at, `${decl.name} has no case ${JSON.stringify(v.tag)}`, `use one of ${casesOf(decl).map((x) => JSON.stringify(x.tag)).join(", ")}`);
        for (const name of v.fields.keys()) if (!c.fields.some((f) => f.ts === name)) problem(v.at, `${decl.name} ${c.tag === undefined ? "" : `case ${JSON.stringify(c.tag)} `}has no field ${name}`, "remove the field: only declared fields cross into Bend");
        const args = c.fields.map((f) => {
          const given = v.fields.get(f.ts);
          return given ? value(given, f.type, scope) : problem(v.at, `field ${f.ts} isn't given`, `write ${f.ts} in the object (an absent optional field isn't translated yet)`);
        });
        return { t: "ctor", ctor: ctor(c), args };
      }
      case "call": {
        const name = names.fn(v.fn);
        const sig = sigs.get(v.fn);
        if (!name || !sig) return problem(v.at, `\`${v.fn}\` isn't a function bend-ts translates`, "mark it for translation too, or compute the value without it");
        if (sig.params.length !== v.args.length) return problem(v.at, `\`${v.fn}\` takes ${sig.params.length} argument(s), given ${v.args.length}`, "pass every argument (defaults and optional arguments aren't translated)");
        return { t: "call", fn: name, args: v.args.map((a, i) => value(a, sig.params[i]!, scope)) };
      }
      case "op": {
        const op = OPS[v.op];
        if (op.args.length !== v.args.length) return problem(v.at, `${v.op} takes ${op.args.length} argument(s), given ${v.args.length}`, "pass the operation each of its arguments");
        return { t: "call", fn: op.bend, args: v.args.map((a, i) => value(a, op.args[i]!, scope)) };
      }
      case "lit":
        return literal(v, want);
    }
  };

  const literal = (v: Extract<Value, { v: "lit" }>, want: K): Expr => {
    const k = want.k === v.k.k ? want : v.k;
    if (k.k === "bool" && typeof v.value === "boolean") return { t: "lit", text: v.value ? "True{}" : "False{}" };
    if (k.k === "num" && k.bend === "Nat" && typeof v.value === "number") {
      if (!Number.isSafeInteger(v.value) || v.value < 0 || v.value > 2 ** 48 - 1) return problem(v.at, `${v.value} isn't a Nat Bend can hold (a whole number from 0 to 2^48-1)`, "use a whole number in that range");
      return { t: "lit", text: `${v.value}n` };
    }
    if (k.k === "string" && typeof v.value === "string") {
      if (!PLAIN_TEXT.test(v.value)) return problem(v.at, "this string literal has characters outside printable ASCII (or a quote or backslash)", "use plain ASCII text here, or pass the text in as a parameter");
      return { t: "lit", text: `"${v.value}"` };
    }
    return problem(v.at, `a ${k.k === "num" ? k.bend : k.k} literal isn't translated yet`, "pass the value in as a parameter");
  };

  /** The scope a function or law starts in: each parameter as a Bend variable of its own name. */
  const bindParams = (params: readonly { readonly name: string; readonly k: K }[]): { scope: Scope; params: { name: string; k: K }[] } => {
    const vars = new Map<string, Bound>();
    const bound: { name: string; k: K }[] = [];
    for (const p of params) {
      const bend = fresh(p.name, { vars, matchable: [] });
      vars.set(p.name, { kind: "plain", bend, k: p.k });
      bound.push({ name: bend, k: p.k });
    }
    return { scope: { vars, matchable: bound.map((p) => p.name) }, params: bound };
  };

  return { problems, problem, value, open, after, ctor, declOf, tagged, fresh, bindParams };
}

/** The first record variable whose field `v` reads before it is opened. */
const unopened = (v: Value, scope: Scope, declOf: (k: K) => Decl | undefined): string | undefined => {
  if (v.v === "field") {
    const b = scope.vars.get(v.of);
    return b?.kind === "plain" && declOf(b.k)?.kind === "record" ? v.of : undefined;
  }
  for (const x of partsOf(v)) {
    const found = unopened(x, scope, declOf);
    if (found) return found;
  }
  return undefined;
};

/** Lower one function to its def, after the helper defs it needs. */
function lowerFunction(fn: HostFn, name: string, l: ReturnType<typeof valueLowerer>, typeOf: (k: K) => string): readonly BendDef[] {
  const helpers: BendDef[] = [];

  /** Every variable a def lifted out at `scope` could need. */
  const carriable = (scope: Scope): readonly Carried[] =>
    [...scope.vars].flatMap(([from, b]): readonly Carried[] => (b.kind === "plain" ? [{ name: b.bend, k: b.k, from }] : b.binds.map((bind, i) => ({ name: bind, k: b.c.fields[i]!.type, from: undefined }))));

  /** Make `stmts` a def of their own, taking the variables they use (`first` first, so all can be matched). */
  const lift = (role: Role, on: string, stmts: readonly Stmt[], scope: Scope, then: Then, first?: string): Helper => {
    if (callsOf(stmts).includes(fn.id)) l.problem(fn.at, `${fn.name} calls itself after a ${role === "let" ? "local" : role === "if" ? "condition" : "branch"} that Bend needs in a function of its own`, "branch on the parameters in the order they are declared, and make the recursive call inside the last branch");
    const all = carriable(scope);
    const params = [...all.filter((p) => p.name === first), ...all.filter((p) => p.name !== first)];
    const body = block(stmts, { vars: scope.vars, matchable: params.map((p) => p.name) }, then);
    const used = params.filter((p) => usesOf(body, p.name) > 0);
    const base = `${name}.${role}_${on}`;
    let own = base;
    for (let i = 2; helpers.some((h) => h.name === own); i++) own = `${base}${i}`;
    helpers.push({ doc: [`${fn.name}, ${ROLE_DOC[role](on)}.`], name: own, params: used.map((p) => ({ name: p.name, type: typeOf(p.k) })), ret: typeOf(fn.ret), body });
    return { name: own, params: used };
  };

  /** A call of `h` at `scope`; `local`, when given, is the parameter bound here and its value. */
  const call = (h: Helper, scope: Scope, local?: { readonly name: string; readonly value: Expr }): Expr => ({
    t: "call",
    fn: h.name,
    args: h.params.map((p) => (p.name === local?.name ? local.value : p.from === undefined ? { t: "var", name: p.name } : l.value({ v: "var", name: p.from, at: fn.at }, p.k, scope))),
  });

  /** Compute `v`, the value the first of `stmts` needs, and go on with `use`: a record whose field it reads is opened by a `match` first. */
  const computed = (v: Value, k: K, stmts: readonly Stmt[], scope: Scope, then: Then, use: (x: Expr, scope: Scope) => Tail): Tail => {
    const on = unopened(v, scope, l.declOf);
    const b = on === undefined ? undefined : scope.vars.get(on);
    const decl = b?.kind === "plain" ? l.declOf(b.k) : undefined;
    if (on === undefined || b?.kind !== "plain" || !decl) return use(l.value(v, k, scope), scope);
    if (!scope.matchable.includes(b.bend)) return call(lift("on", b.bend, stmts, scope, then, b.bend), scope);
    const [c] = casesOf(decl);
    const opened = l.open(scope, on, b, c!);
    return { t: "match", on: b.bend, arms: [{ ctor: l.ctor(c!), binds: opened.binds, body: computed(v, k, stmts, opened.scope, then, use) }] };
  };

  /** `scope` with host variable `name` bound to Bend variable `bend`. */
  const withLocal = (scope: Scope, name: string, bend: string, k: K): Scope => ({ ...scope, vars: new Map(scope.vars).set(name, { kind: "plain", bend, k }) });

  /** Bind a local and run `rest` in a helper that takes it first. */
  const bound = (s: Extract<Stmt, { s: "let" }>, rest: readonly Stmt[], scope: Scope, then: Then): Tail =>
    computed(s.value, s.k, [s, ...rest], scope, then, (x, at) => {
      const bend = l.fresh(s.name, at);
      return call(lift("let", bend, rest, withLocal(at, s.name, bend, s.k), then, bend), at, { name: bend, value: x });
    });

  /** Compute an `if`'s condition and branch on it in a helper that takes it first. */
  const chosen = (s: Extract<Stmt, { s: "if" }>, rest: readonly Stmt[], scope: Scope, then: Then): Tail =>
    computed(s.cond, { k: "bool" }, [s, ...rest], scope, then, (x, at) => {
      const reads = readsOf(s.cond).map(bendName).join("_") || "literal";
      const bend = l.fresh(`if_${reads}`, at);
      // No host variable has a space in its name, so the condition's can't clash with one.
      const cond = `if ${bend}`;
      const on: Branch = { s: "branch", on: cond, arms: [{ tags: ["true"], body: s.yes }], otherwise: s.no, at: s.at };
      return call(lift("if", reads, [on, ...rest], withLocal(at, cond, bend, { k: "bool" }), then, bend), at, { name: bend, value: x });
    });

  /** Whether some path through `stmts` runs past their end. */
  const falls = (stmts: readonly Stmt[], scope: Scope): boolean => {
    const [s, ...rest] = stmts;
    if (!s) return true;
    switch (s.s) {
      case "return": return false;
      case "let": return falls(rest, withLocal(scope, s.name, s.name, s.k));
      case "if": return (falls(s.yes, scope) || falls(s.no, scope)) && falls(rest, scope);
      case "branch": {
        const b = scope.vars.get(s.on);
        const cases = b?.kind === "case" ? [b.c] : ((b && l.tagged(b.k)?.cases) ?? []);
        return cases.some((c) => falls(armOf(s, c.tag), scope)) && falls(rest, scope);
      }
    }
  };

  /** What a branch matches on: its variable and that variable's cases, or the hole left by a problem. */
  const scrutinee = (s: Branch, scope: Scope): { readonly ok: true; readonly b: Bound; readonly cases: readonly Case[] } | { readonly ok: false; readonly hole: Expr } => {
    const b = scope.vars.get(s.on);
    if (!b) return { ok: false, hole: l.problem(s.at, `\`${s.on}\` isn't a parameter or local of this function`, "branch on a parameter's or local's tag") };
    const type = l.tagged(b.k);
    if (!type) return { ok: false, hole: l.problem(s.at, `\`${s.on}\` isn't a union, a set of string literals or a boolean, so it has no tag to branch on`, "branch on a tagged union's tag") };
    const { cases } = type;
    for (const tag of s.arms.flatMap((a) => a.tags)) if (!cases.some((c) => c.tag === tag)) l.problem(s.at, `${type.name} has no case ${JSON.stringify(tag)}`, `use one of ${cases.map((c) => JSON.stringify(c.tag)).join(", ")}`);
    return { ok: true, b, cases };
  };

  const branch = (stmts: readonly Stmt[], first: Branch, rest: readonly Stmt[], scope: Scope, then: Then): Tail => {
    const on = scrutinee(first, scope);
    if (!on.ok) return on.hole;
    const { b, cases } = on;
    // A case already known on this path takes its arm with no match.
    if (b.kind === "case") return block([...armOf(first, b.c.tag), ...rest], scope, then);
    if (!scope.matchable.includes(b.bend)) return call(lift("on", b.bend, stmts, scope, then, b.bend), scope);

    const arm = (c: Case, body: readonly Stmt[], next: Then): Arm => {
      const opened = l.open(scope, first.on, b, c);
      return { ctor: l.ctor(c), binds: opened.binds, body: block(body, opened.scope, next) };
    };
    const falling = cases.filter((c) => falls(armOf(first, c.tag), scope));
    if (falling.length < 2 || !rest[0] || rest[0].s === "return" || looksInside(first.on, rest))
      return { t: "match", on: b.bend, arms: cases.map((c) => arm(c, [...armOf(first, c.tag), ...rest], then)) };

    const body = armOf(first, falling[0]!.tag);
    if (looksInside(first.on, body) || falling.some((c) => armOf(first, c.tag) !== body)) {
      const next: Then = { go: "helper", helper: lift("after", b.bend, rest, scope, then) };
      return { t: "match", on: b.bend, arms: cases.map((c) => arm(c, armOf(first, c.tag), next)) };
    }
    const arms = cases.filter((c) => !falling.includes(c)).map((c) => arm(c, armOf(first, c.tag), then));
    const common = block([...body, ...rest], { vars: scope.vars, matchable: l.after(scope, b.bend) }, then);
    return arms.length ? { t: "match", on: b.bend, arms, rest: common } : common;
  };

  const block = (stmts: readonly Stmt[], scope: Scope, then: Then): Tail => {
    const [first, ...rest] = stmts;
    if (!first) return then.go === "helper" ? call(then.helper, scope) : l.problem(then.at, "a path through this function reaches its end without returning", "return a value on every path");
    switch (first.s) {
      case "return": return computed(first.value, fn.ret, [first], scope, then, (x) => x);
      case "let": return bound(first, rest, scope, then);
      case "if": return chosen(first, rest, scope, then);
      case "branch": return branch(stmts, first, rest, scope, then);
    }
  };

  const { scope, params } = l.bindParams(fn.params);
  for (const s of reboundIn(fn.params.map((p) => p.name), fn.body)) l.problem(s.at, `\`${s.name}\` is bound again where it already has a value`, "give each local a name of its own");
  const body = block(direct(fn.body), scope, { go: "nowhere", at: fn.at });
  return [...helpers, { doc: fn.doc, name, params: params.map((p) => ({ name: p.name, type: typeOf(p.k) })), ret: typeOf(fn.ret), body }];
}

/** What a branch runs for a case's tag. */
const armOf = (s: Branch, tag: string | undefined): readonly Stmt[] => s.arms.find((a) => tag !== undefined && a.tags.includes(tag))?.body ?? s.otherwise;

/** `fns` with each after those it calls, else in source order; functions that call each other in a ring are a problem. */
function inCallOrder(fns: readonly HostFn[]): { readonly ordered: readonly HostFn[]; readonly problems: readonly Problem[] } {
  const byId = new Map(fns.map((f) => [f.id, f]));
  const ordered = new Set<HostFn>();
  const problems: Problem[] = [];
  const visit = (fn: HostFn, path: readonly HostFn[]): void => {
    if (ordered.has(fn)) return;
    const at = path.indexOf(fn);
    if (at >= 0) {
      const ring = [...path.slice(at), fn].map((f) => f.name).join(" -> ");
      problems.push({ where: fn.at, problem: `these functions call each other: ${ring}`, fix: "merge them into one function (Bend has no mutual recursion)" });
      return;
    }
    for (const id of callsOf(fn.body)) {
      const callee = byId.get(id);
      if (callee && callee !== fn) visit(callee, [...path, fn]);
    }
    ordered.add(fn);
  };
  for (const fn of fns) visit(fn, []);
  return { ordered: [...ordered], problems };
}

/**
 * Lower host functions to Bend defs over the types in `decls`, each after the defs it calls. A
 * function with a problem is left out and its problems are returned; the others still lower.
 */
export function lowerFunctions(fns: readonly HostFn[], decls: ReadonlyMap<string, Decl>, defName: DefName): { readonly defs: readonly BendDef[]; readonly problems: readonly Problem[] } {
  const names: Names = { types: `${TRANSLATION_ALIASES.types}.`, fn: defName };
  const sigs = new Map(fns.map((f) => [f.id, { params: f.params.map((p) => p.k), ret: f.ret }]));
  const taken = new Set(fns.flatMap((f) => names.fn(f.id) ?? []));
  const { ordered, problems: rings } = inCallOrder(fns);
  const defs: BendDef[] = [];
  const problems: Problem[] = [...rings];
  for (const fn of ordered) {
    const name = names.fn(fn.id);
    if (!name) {
      problems.push({ where: fn.at, problem: `${fn.name} has no Bend name`, fix: "rename the function to a plain name (letters, digits and _)" });
      continue;
    }
    const l = valueLowerer(decls, names, sigs, taken);
    const lowered = lowerFunction(fn, name, l, (k) => bendTypeOf(k, decls, names.types));
    if (l.problems.length) problems.push(...l.problems);
    else defs.push(...lowered);
  }
  return { defs, problems };
}

/** Lower host laws to Bend laws, over the functions with `sigs`. A law with a problem is left out and its problems are returned. */
export function lowerLaws(laws: readonly HostLaw[], sigs: ReadonlyMap<string, Signature>, decls: ReadonlyMap<string, Decl>, defName: DefName): { readonly laws: readonly BendLaw[]; readonly problems: readonly Problem[] } {
  const names: Names = { types: `${TRANSLATION_ALIASES.types}.`, fn: (id) => { const n = defName(id); return n && `${TRANSLATION_ALIASES.module}.${n}`; } };
  const out: BendLaw[] = [];
  const problems: Problem[] = [];
  for (const law of laws) {
    const l = valueLowerer(decls, names, sigs, new Set([law.name]));
    const { scope, params } = l.bindParams(law.params);
    const lhs = l.value(law.lhs, law.k, scope);
    const rhs = l.value(law.rhs, law.k, scope);
    if (!isBendName(law.name)) l.problems.push({ where: law.at, problem: `law name ${law.name} isn't a plain Bend name`, fix: "name the law with lowercase letters, digits and _" });
    if (l.problems.length) problems.push(...l.problems);
    else out.push({ doc: law.doc, name: law.name, params: params.map((p) => ({ name: p.name, type: bendTypeOf(p.k, decls, names.types) })), lhs, rhs, type: bendTypeOf(law.k, decls, names.types) });
  }
  return { laws: out, problems };
}
