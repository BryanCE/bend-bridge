/**
 * What making Bend's functions of one function in block form works with.
 *
 * @module
 */
import { bendName } from "../../bend-names.ts";
import { casesOf } from "../../cases.ts";
import { bendTypeOf } from "../../emit-bend.ts";
import type { Where } from "../../host-ir.ts";
import { declOf, type K } from "../../ir.ts";
import { integer, natural, NO_ITEMS, text } from "../../lower/terms.ts";
import { type Binder, eachInside, type Exp, freeIn, type Label, type Name, sourceOf, type Term } from "../block.ts";
import { bindIn, type Scope, typeOfExp } from "../type-of.ts";
import { closed, type Code, ctorIn, defined, FALSE, type Fun, funOf, made, type Module, NONE, type Val, type Var } from "./code.ts";
import { type Fresh, namedBy } from "./copies.ts";

/** The answers a function gives for the items of a list, where it calls itself on each: `list` has one per item, and in a loop over those items `answer` is the current one's. */
export type Beside = { readonly list: Name; readonly answer: Binder };

export type Cx = {
  readonly module: Module;
  /** What the host calls the function, for messages. */
  readonly host: string;
  /** What the code being made returns. */
  readonly ret: K;
  readonly bodies: Map<Fun, Code>;
  /** The type of every name in the function. */
  readonly scope: Scope;
  readonly vars: Map<Name, Var>;
  readonly fresh: Fresh;
  /** What a jump to a block or a loop runs. */
  readonly labels: Map<Label, (args: readonly Val[]) => Val>;
  /** The variable that has the value a `match` is on, for each `match` inside the function that takes that value. */
  readonly heads: Map<Term, Var>;
  /** The source's variables that a name this pass made is computed from. */
  readonly stands: Map<Name, readonly string[]>;
  /** The lists of answers that a loop goes through beside its own, by the name of its item. */
  readonly beside: ReadonlyMap<Name, readonly Beside[]>;
  /** The function's call of itself. */
  readonly self: (args: readonly Val[], at: Where) => Val;
  readonly value: (cx: Cx, e: Exp) => Val;
  readonly code: (cx: Cx, t: Term) => Code;
};

/** Notes a problem, and gives what stands for the value that has it. */
export const problem = (cx: Cx, where: Where, what: string, fix: string): Val => {
  cx.module.problems.push({ where, problem: what, fix });
  return closed(text("?"));
};

/** `k` as Bend writes it. */
export const bendType = ({ module }: Pick<Cx, "module">, k: K): string => bendTypeOf(k, module.types.decls, module.prefix);

export const typeOf = (cx: Cx, e: Exp): K | undefined => typeOfExp(e, cx.scope);

/** The variable for the name `binder` binds. It is one variable, whoever asks first. */
export const bound = (cx: Cx, binder: Binder, of?: Var["of"]): Var => {
  const before = cx.vars.get(binder.name);
  if (before) return before;
  const { name, type, cases } = binder;
  const source = sourceOf(name);
  const variable: Var = { hint: source, source, type, ...(cases && { cases }), ...(of && { of }) };
  cx.vars.set(name, variable);
  return variable;
};

/** A name of this pass's own for a value of type `type`, computed from what `from` reads. */
export const nameFor = (cx: Cx, hint: string, type: K, from: Exp): Binder => {
  const binder: Binder = { name: cx.fresh(hint), type };
  cx.stands.set(binder.name, sourcesOf(cx, from));
  bindIn(cx.scope, [binder]);
  return binder;
};

export const hiddenVar = (hint: string, type?: K): Var => ({ hint, type, hidden: true });

/** A new function with the code that `body` gives, which can run it. */
export const functionOf = (cx: Cx, about: Parameters<typeof funOf>[0], body: (own: Fun) => Code): Fun => {
  const fun = funOf(about);
  cx.bodies.set(fun, body(fun));
  return fun;
};

const sourcesOf = (cx: Cx, e: Exp): readonly string[] => [...new Set([...freeIn(e)].flatMap((name) => cx.stands.get(name) ?? [sourceOf(name)]))];

/** The source's variables that `e` reads, as one name for a def. */
export const readNames = (cx: Cx, e: Exp): string => [...new Set(sourcesOf(cx, e).map(bendName))].join("_") || "literal";

/** A call of Base's `fn`, a function over any type, for type `k`. */
export const baseCall = (cx: Pick<Cx, "module">, fn: string, k: K, ...args: readonly Val[]): Val => defined(fn, closed(text("&2")), closed(text(bendType(cx, k))), ...args);

/** The smallest value of type `k`; undefined for a type with none that can be written: one of the types `around` it, or an F32. */
const smallest = (module: Module, k: K, around: ReadonlySet<string>): Val | undefined => {
  switch (k.k) {
    case "bool": return FALSE;
    case "string": return closed(text('""'));
    case "date": return closed(natural(0));
    case "num": return k.bend === "F32" ? undefined : k.bend === "U32" ? closed(text("0")) : k.bend === "Nat" ? closed(natural(0)) : closed(integer(0));
    case "array": return closed(NO_ITEMS);
    case "maybe": return NONE;
    case "map": return baseCall({ module }, "Map.new", k.value);
    case "ref": {
      const decl = around.has(k.name) ? undefined : declOf(k, module.types.decls);
      const inside = new Set([...around, k.name]);
      for (const c of decl ? casesOf(decl) : []) {
        const parts = c.fields.flatMap((f) => smallest(module, f.type, inside) ?? []);
        if (parts.length === c.fields.length) return made(ctorIn(module, c), ...parts);
      }
      return undefined;
    }
  }
};

/** What stands where no path comes but Bend asks for a value of type `k`. */
export const standing = (module: Module, k: K, at: Where): Val => {
  const value = smallest(module, k, new Set());
  if (value) return value;
  module.problems.push({
    where: at, problem: `Bend asks for a value of type ${bendType({ module }, k)} for a case that can't come here, and none can be written`,
    fix: "return a value that has a smallest one, such as an optional or a list, or test the cases in one place",
  });
  return closed(text("?"));
};

/** Puts the type of every name bound in `x` in `scope`. */
export const bindAllIn = (scope: Scope, x: Exp | Term): void => {
  bindIn(scope, namedBy(x));
  const inside = (y: Exp | Term): void => bindAllIn(scope, y);
  eachInside(x, { exp: inside, term: inside });
};
