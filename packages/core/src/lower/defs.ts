/**
 * The defs lifted out of a function: what each takes, its name, and the call of it.
 *
 * @module
 */
import type { BendDef, Expr, LiftedRole, Tail } from "../bend-term.ts";
import { casesOf, casesOfType } from "../cases.ts";
import { COUNTED_RULE, countedCalls } from "../child-calls.ts";
import { callsOf, type HostFn, isInside, sourceName, type Stmt, type Value } from "../host-ir.ts";
import { declOf, type K } from "../ir.ts";
import { partsNeeded, unopened } from "./reads.ts";
import { type Bound, type Carried, type Helper, isReadOn, type Part, partKnown, partsKnown, type Route, routesFrom, type Scope, takenOn, type Then, unique, withLocal, withoutInside } from "./scope.ts";
import { takes, timesNeeded, UNIT } from "./terms.ts";
import { ctor, fresh, open, problem, typeOf, value, type ValueCx } from "./values.ts";

/** Statements that many paths go on to, and the one def that has them ({@link sharedRest}). `known` says what the def takes and knows. */
export type SharedRest = Route & { readonly loop: Scope["loop"]; readonly returns: K; readonly known: string; readonly helper: Helper };

/** What lowering a def of function `fn`, whose statements are {@link direct}, needs beside {@link ValueCx}: the def's name, what the paths being lowered return, the defs lifted out so far, by name, and those that many paths share. `copies` counts the times any statements were written out again. `choices` has the branch each value that chooses is lowered as, so each copy of the value has the same one. `block` lowers a statement list. */
export type DefCx = ValueCx & {
  readonly fn: HostFn;
  readonly name: string;
  readonly returns: K;
  readonly helpers: Map<string, BendDef>;
  readonly shared: SharedRest[];
  readonly copies: { made: number };
  readonly choices: Map<Value, Extract<Stmt, { s: "branch" }>>;
  readonly block: (cx: DefCx, stmts: readonly Stmt[], scope: Scope, then: Then) => Tail;
};

/** `cx` for paths that return a `returns`. */
export const returning = (cx: DefCx, returns: K): DefCx => ({ ...cx, returns });

/** For each role, what a lifted def holds, for its doc line, and the statement that needs it, for messages. */
const ROLES: Readonly<Record<LiftedRole, { readonly doc: (on: string) => string; readonly needs: string }>> = {
  on: { doc: (on) => `from its branch on ${on}`, needs: "branch" },
  after: { doc: (on) => `after its branch on ${on}`, needs: "branch" },
  let: { doc: (on) => `after its local ${on}`, needs: "local" },
  if: { doc: (on) => `from its if on ${on}`, needs: "condition" },
  pick: { doc: (on) => `the value it picks by ${on}`, needs: "condition" },
  when: { doc: (on) => `the value it gives by whether ${on} is present`, needs: "optional value" },
  cases: { doc: (on) => `the value it gives by the case of ${on}`, needs: "choice by case" },
  is: { doc: (on) => `its tag test on ${on}`, needs: "tag test" },
  for: { doc: (on) => `its loop over each ${on}`, needs: "loop" },
  forIndex: { doc: (on) => `its loop over each ${on} and its position`, needs: "loop" },
  times: { doc: (on) => `its loop that counts ${on}`, needs: "loop" },
  body: { doc: (on) => `what its loop does with each ${on}`, needs: "loop" },
  end: { doc: (on) => `after its loop over each ${on}`, needs: "loop" },
  some: { doc: (on) => `whether some ${on} passes its test`, needs: "loop" },
  every: { doc: (on) => `whether every ${on} passes its test`, needs: "loop" },
  filter: { doc: (on) => `each ${on} that passes its test`, needs: "loop" },
  find: { doc: (on) => `the first ${on} that passes its test`, needs: "loop" },
  findIndex: { doc: (on) => `the position of the first ${on} that passes its test`, needs: "loop" },
  map: { doc: (on) => `the list it makes from each ${on}`, needs: "loop" },
  series: { doc: (on) => `the list it makes from each ${on} below a count`, needs: "loop" },
  sort: { doc: (on) => `its list with each ${on} in order`, needs: "sort" },
  insert: { doc: (on) => `one ${on} put in its place in a sorted list`, needs: "sort" },
  each: { doc: (on) => `what it computes from each ${on}`, needs: "loop" },
  of: { doc: (on) => `what it returns for ${on}, from its answers for the parts of that`, needs: "loop" },
  pass: { doc: (on) => `the ${on} it calls itself with`, needs: "argument" },
  down: { doc: (on) => `what it returns for each ${on}, down to 0`, needs: "number" },
  step: { doc: (on) => `what it returns for ${on} above 0`, needs: "number" },
  zero: { doc: (on) => `what it returns where ${on} is 0`, needs: "number" },
};

/** Every variable a def lifted out at `scope` could need, by each host variable that holds it. */
export const carriable = (cx: DefCx, scope: Scope): readonly Carried[] => [
  ...[...scope.vars].flatMap(([host, b]): readonly Carried[] => [
    ...(b.kind === "plain" ? [{ from: "host", host, name: b.bend, k: b.k, type: typeOf(cx, b.k) } as const] : []),
    ...partsKnown(b).map((p) => ({ from: "field", host, field: p.field.ts, name: p.bend, type: typeOf(cx, p.field.type) }) as const),
  ]),
  ...scope.nexts.map((n): Carried => ({ from: "next", ...n })),
];

const selfCallRefused = (cx: DefCx, role: LiftedRole, why: string | undefined): void => {
  const what = `${cx.fn.name} calls itself after a ${ROLES[role].needs} that Bend needs in a function of its own`;
  // Each def that would call it has the same problem.
  if (cx.problems.some((p) => p.problem === what)) return;
  problem(cx, cx.fn.at, what, why === undefined ? "branch on the parameters in the order they are declared, and make the recursive call inside the last branch" : `${COUNTED_RULE}: ${why}`);
};

/** Refuse a call of the function itself in `stmts`, which move to a def written before it. */
export const refuseSelfCall = (cx: DefCx, role: LiftedRole, stmts: readonly Stmt[]): void => {
  if (!callsOf(stmts).includes(cx.fn.id)) return;
  const counted = countedCalls(cx.fn, (k) => casesOfType(k, cx.decls));
  selfCallRefused(cx, role, counted.ok ? "here it calls itself inside a loop, so make the call before the loop or after it" : counted.why);
};

/** Refuse a def for `role` that returns `body`, where one path calls the function itself by `scope`'s `next` more than once. */
export const refuseTwice = (cx: DefCx, role: LiftedRole, body: Tail, scope: Scope): void => {
  if (scope.own && timesNeeded(body, scope.own.next) > 1) selfCallRefused(cx, role, "here one path calls it more than once, so keep what it returns in a local");
};

export const docOf = (cx: DefCx, role: LiftedRole, on: string): string => `${cx.fn.name}, ${ROLES[role].doc(on)}.`;

/** Write the def for `role`, with a name no other def of this function has; `bodyOf` gets that name. */
export const define = (cx: DefCx, role: LiftedRole, on: string, params: readonly { readonly name: string; readonly type: string }[], bodyOf: (own: string) => Tail): string => {
  const base = `${cx.name}.${role}_${on}`;
  let own = base;
  for (let i = 2; cx.helpers.has(own); i++) own = `${base}${i}`;
  cx.helpers.set(own, { doc: [docOf(cx, role, on)], role, name: own, params: params.map((p) => ({ name: p.name, type: p.type })), ret: typeOf(cx, cx.returns), body: bodyOf(own) });
  return own;
};

/** Write the def for `role` that returns `body`, taking those of `params` it needs. */
export const helper = (cx: DefCx, role: LiftedRole, on: string, params: readonly Carried[], body: Tail): Helper => {
  const used = params.filter((p) => takes(body, p.name));
  return { name: define(cx, role, on, used, () => body), params: used };
};

/** Make `stmts` a def of their own, taking the variables they use (`first` first, so all can be matched). */
export const lift = (cx: DefCx, role: LiftedRole, on: string, stmts: readonly Stmt[], scope: Scope, then: Then, first?: string): Helper => {
  if (!scope.own) refuseSelfCall(cx, role, stmts);
  const all = unique(carriable(cx, scope));
  const params = [...all.filter((p) => p.name === first), ...all.filter((p) => p.name !== first)];
  const body = cx.block(cx, stmts, { ...scope, matchable: params.map((p) => p.name) }, then);
  refuseTwice(cx, role, body, scope);
  return helper(cx, role, on, params, body);
};

/** A call of `h` at `scope`; `local`, when given, is a host variable bound here and its value. */
export const call = (cx: DefCx, h: Helper, scope: Scope, local?: { readonly host: string; readonly value: Expr }): Extract<Expr, { t: "call" }> => ({
  t: "call",
  fn: h.name,
  args: h.params.map((p): Expr => {
    switch (p.from) {
      case "host": return p.host === local?.host ? local.value : value(cx, { v: "var", name: p.host, at: cx.fn.at }, p.k, scope);
      case "field": {
        // Each path that calls the def may have its own name for the field.
        const b = scope.vars.get(p.host);
        return { t: "var", name: (b && partKnown(b, p.field))?.bend ?? p.name };
      }
      case "next": return { t: "var", name: p.name };
      case "unit": return UNIT;
    }
  }),
});

/** Open each record or tuple `v` reads a part of by a `match`, and go on with `use`; or with `closed`, at the first one (Bend variable `bend`) no `match` here can open. */
export const opening = (cx: DefCx, v: Value, scope: Scope, closed: (bend: string, scope: Scope) => Tail, use: (scope: Scope) => Tail): Tail => {
  const on = unopened(v, scope, cx.decls);
  const b = on === undefined ? undefined : scope.vars.get(on);
  const decl = b?.kind === "plain" ? declOf(b.k, cx.decls) : undefined;
  if (on === undefined || b?.kind !== "plain" || !decl) return use(scope);
  if (!scope.matchable.includes(b.bend)) return closed(b.bend, scope);
  const [c] = casesOf(decl);
  const opened = open(cx, scope, b, c!);
  return { t: "match", on: b.bend, arms: [{ ctor: ctor(cx, c!), binds: opened.binds, body: opening(cx, v, opened.scope, closed, use) }] };
};

/** Go on with `use` where `v`, which the first of `stmts` computes, can be lowered: a record or tuple it reads a part of is opened by a `match` first. */
export const readable = (cx: DefCx, v: Value, stmts: readonly Stmt[], scope: Scope, then: Then, use: (scope: Scope) => Tail): Tail =>
  opening(cx, v, scope, (bend, at) => call(cx, lift(cx, "on", bend, stmts, at, then, bend), at), use);

/**
 * Compute `v`, the value the first of `stmts` needs, where it is {@link readable}, and go on with `use`. `use` lowers `v` by calling `x`, after the statements that follow it, so a `pick` added above another
 * takes the later name.
 */
export const computed = (cx: DefCx, v: Value, k: K, stmts: readonly Stmt[], scope: Scope, then: Then, use: (x: () => Expr, scope: Scope) => Tail): Tail =>
  readable(cx, v, stmts, scope, then, (at) => use(() => value(cx, v, k, at), at));

/** `scope` with host variable `name` bound anew, to a Bend variable of its own. */
export const rebind = (cx: DefCx, scope: Scope, name: string, k: K): { readonly bend: string; readonly scope: Scope } => {
  const vars = new Map(withoutInside(scope, name));
  vars.delete(name);
  const bend = fresh(cx, name, { ...scope, vars });
  return { bend, scope: withLocal({ ...scope, vars }, name, bend, k) };
};

/** `scope` where paths that set some of `names` meet: each is a Bend variable of its own, whichever value a path gave it. */
export const joined = (cx: DefCx, scope: Scope, names: readonly string[]): Scope =>
  names.reduce((at, name) => {
    const b = at.vars.get(name);
    return b ? rebind(cx, at, name, b.k).scope : at;
  }, scope);

/** What a path on `route` needs of variable `host`, a value of type `k`, that matching it again doesn't give, as {@link partsNeeded} has it. */
const partsOnRoute = (cx: DefCx, host: string, k: K, route: Route): readonly (string | undefined)[] => [
  ...partsNeeded(host, route.stmts, casesOfType(k, cx.decls)),
  ...takenOn(route).flatMap((q) => (q.from === "field" && q.host === host ? [q.field] : q.from === "host" && isInside(host, q.host) ? [undefined] : [])),
];

/**
 * `scope` where paths that found different cases of `host`, bound as `b`, meet: it is a Bend variable of its own, and so is each field `needs` names. Where they
 * need the case itself, or a field `b` lacks, it stays the case it is. The names are the same whichever path it is.
 */
const met = (cx: DefCx, scope: Scope, host: string, b: Bound, needs: readonly (string | undefined)[]): Scope => {
  const parts = needs.flatMap((name) => (name === undefined ? [] : (partKnown(b, name) ?? [])));
  const isKept = b.kind === "case" && parts.length < needs.length;
  const vars = new Map(isKept ? scope.vars : withoutInside(scope, host));
  vars.delete(host);
  const clear: Scope = { ...scope, vars };
  const bend = fresh(cx, sourceName(host), clear);
  const own: Part[] = [];
  for (const { field } of isKept ? partsKnown(b) : parts) own.push({ field, bend: fresh(cx, `${bend}_${field.bend}`, clear, [bend, ...own.map((p) => p.bend)]) });
  if (!isKept) return { ...clear, vars: vars.set(host, { kind: "plain", bend, k: b.k, parts: own }) };
  const fields = b.c.holds ? 0 : b.c.fields.length;
  return { ...clear, vars: vars.set(host, { ...b, binds: own.slice(0, fields).map((p) => p.bend), parts: own.slice(fields) }) };
};

/** What a def takes and knows of a variable, as text: two paths with the same can share it. */
const knownOf = (cx: DefCx, host: string, b: Bound): readonly unknown[] => [host, typeOf(cx, b.k), b.kind === "plain" ? b.bend : b.c.ctor, partsKnown(b).map((p) => [p.field.ts, p.bend, typeOf(cx, p.field.type)])];

const isSameThen = (a: Then, b: Then): boolean => (a.go === "helper" ? b.go === "helper" && a.helper === b.helper : b.go === "nowhere");

/** How many defs {@link sharedRest} writes for the same statements, each for other cases, before it refuses. */
const SHARED_BY_CASE = 64;

/**
 * The one def for `rest`, which every path that gets there goes on to. It takes each variable whole and matches it again, and beside it the fields `rest` reads
 * with no `match` of its own. So which case a path found is not in it, and that is what makes the def the same for all. Where `rest` needs the case itself, each
 * case has a def. `on` names it.
 */
export const sharedRest = (cx: DefCx, role: LiftedRole, on: string, rest: readonly Stmt[], scope: Scope, then: Then): Helper => {
  const { loop } = scope;
  const route: Route = { stmts: rest, onward: then };
  const routes = routesFrom(route, loop);
  // Paths bind and set in different orders, so the variables are put in one: each comes before what it holds inside it, which goes with it.
  const vars = [...scope.vars].filter(([host]) => routes.some((r) => isReadOn(host, r))).toSorted(([a], [b]) => (a < b ? -1 : 1));
  const at = vars.reduce<Scope>((inner, [host, b]) => (inner.vars.has(host) ? met(cx, inner, host, b, [...new Set(routes.flatMap((r) => partsOnRoute(cx, host, b.k, r)))]) : inner), { ...scope, vars: new Map(vars), copies: 1 });
  const known = JSON.stringify([...at.vars].map(([host, b]) => knownOf(cx, host, b)));
  const same = cx.shared.filter((x) => isSameThen(x.onward, then) && x.loop === loop && x.returns === cx.returns && x.stmts.length === rest.length && x.stmts.every((s, i) => s === rest[i]));
  const before = same.find((x) => x.known === known);
  if (before) return before.helper;
  const last = same[SHARED_BY_CASE - 1];
  if (last) {
    const where = rest[0]?.at ?? cx.fn.at;
    if (!cx.problems.some((p) => p.where === where)) problem(cx, where, `what follows here depends on which cases earlier branches found, in more than ${SHARED_BY_CASE} combinations`, "branch on each value again where its case matters, or move this code to a function of its own");
    return last.helper;
  }
  const helper = lift(cx, role, on, rest, at, then);
  cx.shared.push({ ...route, loop, returns: cx.returns, known, helper });
  return helper;
};

/** Return `v` from a def of its own; and the call of it. */
export const once = (cx: DefCx, role: LiftedRole, on: string, v: Value, scope: Scope): Expr => call(cx, lift(cx, role, on, [{ s: "return", value: v, at: v.at }], scope, { go: "nowhere", at: v.at }), scope);
