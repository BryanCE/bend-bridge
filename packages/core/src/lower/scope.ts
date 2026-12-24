/**
 * What is in scope at one point of a path, and where the path goes from there.
 *
 * @module
 */
import type { Case } from "../cases.ts";
import { around, isInside, jumpsIn, movedTo, presentOf, type Stmt, uses, type Where } from "../host-ir.ts";
import type { Field, K } from "../ir.ts";

/** A field of a host variable's value, and the Bend variable that has it. */
export type Part = { readonly field: Field; readonly bend: string };

/**
 * What a host variable is at one point of a path: a Bend variable, or a known case whose fields are bound. `parts` are fields that every
 * path to this point found, whichever case each found, so they can be read where the case isn't known.
 */
export type Bound = { readonly k: K; readonly parts?: readonly Part[] } & (
  | { readonly kind: "plain"; readonly bend: string }
  | { readonly kind: "case"; readonly c: Case; readonly binds: readonly string[] }
);

/** The fields of `b` that can be read with no `match`. What a case holds with nothing around it is a variable of its own, not a field. */
export const partsKnown = (b: Bound): readonly Part[] => [...(b.kind === "case" && !b.c.holds ? b.c.fields.map((field, i) => ({ field, bend: b.binds[i]! })) : []), ...(b.parts ?? [])];

/** The one of {@link partsKnown} that goes by `name` ({@link partName}). */
export const partKnown = (b: Bound, name: string): Part | undefined => partsKnown(b).find((p) => p.field.ts === name);

/**
 * What is in scope at one point of a path: the host variables, the Bend variables a `match` may
 * still open, in binder order, the functions that go on with each loop the path is in, and the nearest
 * of those loops. `made` has the locals lowering binds itself, each with the developer's variables its value reads. `own` is how a
 * function that counts down parameter number `place` calls itself here: by `next`, one of `nexts`, which takes its other parameters.
 * `copies` is how many paths the statements being lowered are written out for, in the def they are in.
 */
export type Scope = {
  readonly vars: ReadonlyMap<string, Bound>;
  readonly matchable: readonly string[];
  readonly nexts: readonly { readonly name: string; readonly type: string }[];
  readonly loop: Loop | undefined;
  readonly made: ReadonlyMap<string, readonly string[]>;
  readonly copies: number;
  readonly own?: { readonly fn: string; readonly place: number; readonly next: string };
};

/**
 * A parameter of a helper def, by what its callers pass: a host variable whole, a field bound on
 * this path, the function that goes on with a loop, or `Unit{}` (a `next` with nothing to carry
 * still takes an argument, so that the rest of the loop runs only when it is called).
 */
export type Carried = { readonly name: string; readonly type: string } & (
  | { readonly from: "host"; readonly host: string; readonly k: K }
  | { readonly from: "field"; readonly host: string; readonly field: string }
  | { readonly from: "next" }
  | { readonly from: "unit" }
);

/** A def lifted out of a function, or the function that goes on with a loop: what its callers pass. */
export type Helper = { readonly name: string; readonly params: readonly Carried[] };

/** Where a path goes when its statements run out: on to a helper, or nowhere (the host function doesn't return). */
export type Then = { readonly go: "helper"; readonly helper: Helper } | { readonly go: "nowhere"; readonly at: Where };

/** Statements a path has left to run, and where it goes after them. */
export type Route = { readonly stmts: readonly Stmt[]; readonly onward: Then };

/** A loop a path is in: the helper a `continue` calls, the route a `break` takes, and the loop around it, which that route is in. */
export type Loop = { readonly next: Helper; readonly after: Route; readonly outer: Loop | undefined };

/** Whether `stmts` do nothing but end their path, so that a copy of them costs no more than a call. */
export const onlyEnds = ([first]: readonly Stmt[]): boolean => first === undefined || first.s === "return" || first.s === "continue" || first.s === "break";

/** Every route a path on `route` in `loop` can take: that one, and those its `continue`s and `break`s go on to. */
export const routesFrom = (route: Route, loop: Loop | undefined): readonly Route[] => {
  const jumps = jumpsIn(route.stmts);
  return [
    route,
    ...(loop && jumps.has("continue") ? [{ stmts: [], onward: { go: "helper", helper: loop.next } } as const] : []),
    ...(loop && jumps.has("break") ? routesFrom(loop.after, loop.outer) : []),
  ];
};

/** The helper a path on `route` in `loop` goes straight to; undefined when it does something first. */
export const straightTo = ({ stmts: [first], onward }: Route, loop: Loop | undefined): Helper | undefined => {
  if (!first) return onward.go === "helper" ? onward.helper : undefined;
  if (first.s === "continue") return loop?.next;
  return first.s === "break" && loop ? straightTo(loop.after, loop.outer) : undefined;
};

/** The Bend type of a function from `params`, in order, to `ret`. */
export const functionType = (params: readonly Carried[], ret: string): string => [...params.map((p) => (p.from === "next" ? `(${p.type})` : p.type)), ret].join(" -> ");

/** Whether a loop must carry `p` for a path on this route: its statements read it, or what the path goes on to takes it. */
export const needed = (p: Carried, { stmts, onward }: Route): boolean => {
  const helper = onward.go === "helper" ? onward.helper : undefined;
  const params = helper?.params ?? [];
  const passed = params.some((q) => q.from === p.from && (q.name === p.name || (q.from === "field" && p.from === "field" && q.host === p.host && q.field === p.field)));
  // A variable read whole is built from what it holds.
  if ((p.from === "host" || p.from === "field") && around(p.host).some((host) => uses(host, stmts) || params.some((q) => q.from === "host" && q.host === host))) return true;
  switch (p.from) {
    case "host": return uses(p.host, stmts) || params.some((q) => q.from === "host" && q.host === p.host);
    case "field": return uses(p.host, stmts, p.field) || passed || params.some((q) => q.from === "host" && q.host === p.host);
    case "next": return passed || helper?.name === p.name;
    case "unit": return false;
  }
};

/** What a helper takes that a path on this route goes on to. */
export const takenOn = ({ onward }: Route): readonly Carried[] => (onward.go === "helper" ? onward.helper.params : []);

/** Whether a path on this route reads host variable `host` or one that holds it, or what it goes on to takes one of them. */
export const isReadOn = (host: string, route: Route): boolean =>
  [host, ...around(host)].some((name) => uses(name, route.stmts) || takenOn(route).some((q) => (q.from === "host" || q.from === "field") && q.host === name));

/** The variables of `scope` that a body which `reads` those names needs: each one it reads, and what that holds, since one read whole is built from it. */
export const readBy = (reads: ReadonlySet<string>, scope: Scope): ReadonlyMap<string, Bound> => new Map([...scope.vars].filter(([host]) => [host, ...around(host)].some((name) => reads.has(name))));

/** `params` with each Bend variable once: two host variables can be one Bend variable. */
export const unique = (params: readonly Carried[]): readonly Carried[] => [...new Map(params.toReversed().map((p) => [p.name, p])).values()].toReversed();

/** What host variable `host` holds with nothing around it as case `c`, whose first field is Bend variable `bend`, by the name it has there; none for any other case. */
export const heldBy = (host: string, c: Case, bend = ""): readonly (readonly [string, Bound])[] => (c.holds ? [[presentOf(host), { kind: "plain", bend, k: c.holds }]] : []);

/** The variables a match on `bend` leaves matchable: those bound after it. */
export const after = (scope: Scope, bend: string): readonly string[] => scope.matchable.slice(scope.matchable.indexOf(bend) + 1);

/** The variables of `scope` but what `name` holds inside it, which goes when `name` is bound anew. */
export const withoutInside = (scope: Scope, name: string): readonly (readonly [string, Bound])[] => [...scope.vars].filter(([host]) => !isInside(name, host));

/** `scope` with host variable `name` bound to Bend variable `bend`. */
export const withLocal = (scope: Scope, name: string, bend: string, k: K): Scope => ({ ...scope, vars: new Map(withoutInside(scope, name)).set(name, { kind: "plain", bend, k }) });

/** `scope` with host variable `name` bound to what variable `from` is, and to each value that is known to hold with nothing around it; undefined where `from` isn't bound. */
export const copied = (scope: Scope, name: string, from: string): Scope | undefined => {
  const inside = [...scope.vars].flatMap(([host, b]) => (isInside(from, host) ? [[movedTo(host, from, name) ?? host, b] as const] : []));
  const held = scope.vars.get(from);
  return held && { ...scope, vars: new Map([...withoutInside(scope, name), [name, held], ...inside]) };
};
