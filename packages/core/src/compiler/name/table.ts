/**
 * What naming knows at one point: the value each source variable holds, and what the tests on the way here showed of it.
 *
 * A variable of an optional or `either` type means the value inside it where a test showed which case it is, by the rule host-ir.ts states. That is known of
 * the variable, since a copy of it means the whole value until it is tested itself. For any other type a test changes no meaning, only what is known. So
 * that is known of the value ({@link Table.see}), and of every variable that holds it.
 *
 * The table is changed in place. Going back over the changes of one arm costs no more than making them did, so no arm needs a copy of the table.
 *
 * @module
 */
import { type Case, casesOfType } from "../../cases.ts";
import type { Where } from "../../host-ir.ts";
import type { K, Problem } from "../../ir.ts";
import type { Binder, Exp, Label, Name } from "../block.ts";
import type { Types } from "../pass.ts";

/** A value a variable holds. `left` are the cases it can be by the tests of this variable, where there were any, and `inner` the value inside it where one case is left that holds one bare. */
export type Held = { readonly name: Name; readonly type: K; readonly left?: readonly string[]; readonly inner?: Held };

/** What a variable of type `type` holds. `since` is one of a kind for each time it is given a value, and `place` orders variables as they are declared. */
export type Entry = { readonly type: K; readonly held: Held; readonly since: number; readonly place: number };

/** What was put in the table since some point: the last entry of each variable, and how each value is seen. */
export type Changes = { readonly variables: ReadonlyMap<string, Entry>; readonly seen: ReadonlyMap<Name, Binder> };

/** The table from source variables to values. */
export type Table = {
  readonly get: (variable: string) => Entry | undefined;
  readonly put: (variable: string, entry: Entry) => void;
  /** Makes `variable`, new or not, hold the value `name`, of which the tests of this variable say nothing yet. */
  readonly give: (variable: string, type: K, name: Name) => void;
  /** The value `name` as the arm around this point binds it: the same value, known to be of one case. */
  readonly seen: (name: Name) => Binder | undefined;
  readonly see: (name: Name, as: Binder) => void;
  /** Starts a stretch of code that can be left again. What it gives takes back every change made since, and gives them. */
  readonly open: () => () => Changes;
};

/** A map whose changes since a point can be taken back. */
const undoable = <T extends object>() => {
  const now = new Map<string, T>();
  const trail: { readonly key: string; readonly was: T | undefined }[] = [];
  return {
    get: (key: string): T | undefined => now.get(key),
    put: (key: string, to: T): void => {
      trail.push({ key, was: now.get(key) });
      now.set(key, to);
    },
    open: () => {
      const from = trail.length;
      return (): ReadonlyMap<string, T> => {
        const changed = new Map<string, T>();
        for (const { key, was } of trail.splice(from).toReversed()) {
          const last = now.get(key);
          if (last && !changed.has(key)) changed.set(key, last);
          if (was) now.set(key, was);
          else now.delete(key);
        }
        return changed;
      };
    },
  };
};

const tableOf = (): Table => {
  const variables = undoable<Entry>();
  const seen = undoable<Binder>();
  let given = 0;
  return {
    get: variables.get,
    put: variables.put,
    give: (variable, type, name) => {
      const since = ++given;
      variables.put(variable, { type, held: { name, type }, since, place: variables.get(variable)?.place ?? since });
    },
    seen: seen.get,
    see: seen.put,
    open: () => {
      const [backVariables, backSeen] = [variables.open(), seen.open()];
      return () => ({ variables: backVariables(), seen: backSeen() });
    },
  };
};

/** What naming one function or law works with. */
export type Cx = {
  readonly types: Types;
  readonly table: Table;
  /** Reports what the source says that has no place in the block form. */
  readonly problem: (where: Where, problem: string, fix: string) => void;
  /** A name for another value of the source variable `source`. */
  readonly fresh: (source: string) => Name;
  readonly label: (what: string) => Label;
  /** A read of the value `name` by the code. */
  readonly read: (name: Name, at: Where) => Exp;
  /** Says that parameter `param` is given the value `name` on some path, which reads that only if the parameter is read. */
  readonly flows: (param: Name, name: Name) => void;
  /** Whether the code named so far reads the value `name`. */
  readonly isRead: (name: Name) => boolean;
  /** Counts each value that flows to one that is read as read too: to be called once, when all the code is named. */
  readonly settle: () => void;
};

/** `source`, then `source.2` and so on. */
const numbered = (): ((source: string) => string) => {
  const made = new Map<string, number>();
  return (source) => {
    const n = (made.get(source) ?? 0) + 1;
    made.set(source, n);
    return n === 1 ? source : `${source}.${n}`;
  };
};

export const contextOf = (types: Types, problems: Problem[]): Cx => {
  const reads = new Set<Name>();
  const from = new Map<Name, Name[]>();
  return {
    types, table: tableOf(), fresh: numbered(), label: numbered(),
    problem: (where, problem, fix) => void problems.push({ where, problem, fix }),
    read: (name, at) => {
      reads.add(name);
      return { e: "name", name, at };
    },
    flows: (param, name) => {
      const names = from.get(param);
      if (names) names.push(name);
      else from.set(param, [name]);
    },
    isRead: (name) => reads.has(name),
    settle: () => {
      // A set grows while it is walked, so what flows to each value found is found in turn.
      for (const name of reads) for (const source of from.get(name) ?? []) reads.add(source);
    },
  };
};

/** What `f` gives, with the table as it was before it. */
export const within = <T>(cx: Cx, f: () => T): T => {
  const back = cx.table.open();
  const made = f();
  back();
  return made;
};

/** What a read of a variable that holds `held` means: the innermost value the tests show. */
export const innermost = (held: Held): Held => (held.inner ? innermost(held.inner) : held);

const atInnermost = (held: Held, to: (held: Held) => Held): Held => (held.inner ? { ...held, inner: atInnermost(held.inner, to) } : to(held));

/** The case `tag` of type `k`. */
export const caseOf = (cx: Cx, k: K, tag: string | undefined): Case | undefined => casesOfType(k, cx.types.decls).find((c) => c.tag === tag);

/** What `variable` means here is one of `tags`, and is `as` where that is one case that an arm binds. */
export const narrow = (cx: Cx, variable: string, tags: readonly string[], as?: Binder): void => {
  const entry = cx.table.get(variable);
  if (!entry) return;
  const { name, type } = innermost(entry.held);
  const isInside = as !== undefined && caseOf(cx, type, tags[0])?.holds !== undefined;
  cx.table.put(variable, { ...entry, held: atInnermost(entry.held, (held) => ({ ...held, left: tags, ...(isInside && { inner: { name: as.name, type: as.type } }) })) });
  if (as && !isInside) cx.table.see(name, as);
};

/** Reports `variable` where it already has a value at `at`, where the source binds it. */
export const declare = (cx: Cx, variable: string, at: Where): void => {
  if (cx.table.get(variable)) cx.problem(at, `\`${variable}\` is bound again where it already has a value`, "give each local a name of its own");
};

/** A new variable whose value something else gives: a parameter, or the item of a list. */
export const bound = (cx: Cx, variable: string, type: K, at: Where): Binder => {
  declare(cx, variable, at);
  const name = cx.fresh(variable);
  cx.table.give(variable, type, name);
  return { name, type };
};
