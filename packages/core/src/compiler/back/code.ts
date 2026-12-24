/**
 * The form between block form and defs: functions inside functions, each of which will be a def of its own.
 *
 * A {@link Fun} reads the variables around it, and what it needs of them becomes its parameters only when it is lifted out. A loop is a `Fun` that runs itself
 * again. Recur makes {@link Code} from block form, where a `match` can be on any variable. Order makes {@link Ordered} of that, where each is on one that
 * Bend can open there, and every variable that is opened is read by its parts.
 *
 * @module
 */
import type { Expr, LiftedRole } from "../../bend-term.ts";
import { type Case, ctorOf } from "../../cases.ts";
import type { Where } from "../../host-ir.ts";
import type { K, Problem } from "../../ir.ts";
import { ABSENT, COUNTING, LIST, NO_ITEMS, text, UNIT } from "../../lower/terms.ts";
import type { Types } from "../pass.ts";

/**
 * A Bend variable, one object for one variable. `hint` is what it is named after where nothing else has that name, and `type` is undefined for a `Unit` or a function. `source` is the
 * source's variable it is a value of. A variable that a `match` binds is `of` the one matched: its field `field`, or with none what that holds bare, which takes its
 * name. One that is `hidden` is read by the `Fun` that has it and by nothing inside that.
 */
export type Var = {
  readonly hint: string;
  readonly type: K | undefined;
  readonly source?: string;
  readonly cases?: readonly string[];
  readonly of?: { readonly whole: Var; readonly field?: string };
  readonly hidden?: true;
};

export type Run = {
  readonly v: "run";
  readonly fun: Fun;
  /** What `fun` is given for its own parameters, `front`, `back` and `last`. What else it takes, it takes as that is where it is run. One of `last` with nothing here is left for later. */
  readonly args: ReadonlyMap<Var, Val>;
  /** Whether this goes on from inside `fun` to its next round. */
  readonly again?: true;
  /** What is open here. Order says it. */
  readonly open?: Open;
};

/** A value. */
export type Val =
  | { readonly v: "var"; readonly of: Var }
  /** Part `field` of what `of` holds, by the host's name. Order puts the variable that has it in its place. */
  | { readonly v: "part"; readonly of: Var; readonly field: string; readonly type: K; readonly at: Where }
  /** Bend text that reads no variable. */
  | { readonly v: "closed"; readonly expr: Expr }
  | { readonly v: "ctor"; readonly ctor: string; readonly args: readonly Val[] }
  /** A call of a def that is written before this function's: one of Base's or a library's, or another function's. */
  | { readonly v: "def"; readonly fn: string; readonly args: readonly Val[] }
  | Run;

/** What a variable was found to be: a constructor with its fields in `binds`, or another variable. */
type Found = { readonly ctor: string; readonly c: Case; readonly binds: readonly Var[] } | { readonly same: Var };

/** The variables that are open at one point. */
export type Open = ReadonlyMap<Var, Found>;

/**
 * How a {@link Fun} goes through its rounds. The first `shrinks` of its parameters say which round it is at: what it recurses on comes first, and `onward` has what the next round is
 * given for each. `body` is the code of a round and `ends` the code where none is left. Each is written in the def itself where that can be, and is a def of its own where it can't.
 * Then `body` can't call the def, since that is written after it. It is given the rest of the rounds as a function, `next`, which takes what is carried: `unit` where nothing is.
 */
export type Rounds = {
  readonly shrinks: readonly Var[];
  readonly onward: ReadonlyMap<Var, Val>;
  readonly body: Fun;
  readonly ends: Fun;
  readonly next: Var;
  readonly unit: Var;
  /** For a function that counts down a number of its own, whether each call passes the parameters before that as they are, so that the function itself can be the def. */
  readonly counts?: { readonly keepsBefore: boolean; readonly place: number };
};

/** A function that becomes a def, or part of the one it is in. `on` names it. Its parameters are `front`, then those of the variables around it that it reads, then `back`, then `last`. */
export type Fun = {
  readonly role: LiftedRole | "function" | "side" | "walk" | "out";
  readonly on: Var | string;
  readonly front: readonly Var[];
  readonly back: readonly Var[];
  readonly last: readonly Var[];
  /** Whether all of `front` are parameters, read or not. */
  readonly isFixed: boolean;
  /** Its type: a host type, `Type` itself, or what the def `type` gives for `on`. */
  readonly ret: K | "Type" | { readonly by: Fun; readonly on: Var };
  readonly doc?: readonly string[];
  readonly rounds?: Rounds;
  readonly at: Where;
};

/**
 * The arm for constructor `c`. `binds` are its fields, where the code needs to name them; Order makes them otherwise. `as` is what a case holds bare. `brings` are the variables that are in
 * scope from here on, where that isn't each of `binds`, and `matchable` those a `match` may open in the arm, where the ones after what is matched aren't all.
 */
export type CodeArm = { readonly c: Case; readonly binds?: readonly Var[]; readonly as?: Var; readonly brings?: readonly Var[]; readonly matchable?: readonly Var[]; readonly body: Code };

/** What a def returns, before Order. */
export type Code =
  | { readonly c: "give"; readonly value: Val }
  /** `rest` is the code of each case with no arm. */
  | { readonly c: "match"; readonly on: Var; readonly arms: readonly CodeArm[]; readonly rest?: Code }
  /** `inner`, with the record or tuple `on` opened first where a `match` can do that here. */
  | { readonly c: "open"; readonly on: Var; readonly inner: Code }
  /** `inner`, which runs `fun` in more than one place. */
  | { readonly c: "first"; readonly fun: Fun; readonly inner: Code }
  /** What `to` makes of the value `each` gives. That is computed here where what it reads can be opened here, and `isWhole` says it never can. */
  | { readonly c: "step"; readonly each: Fun; readonly isWhole: boolean; readonly to: (value: Val) => Val }
  /** The code of `fun`, the body or the end of a round: written here, or a call of its def. */
  | { readonly c: "in"; readonly fun: Fun };

/** {@link Code} in an order Bend takes. No value in it has a `part`, and each {@link Run} says what is `open`. */
export type Ordered =
  | { readonly c: "give"; readonly value: Val }
  | { readonly c: "match"; readonly on: Var; readonly arms: readonly { readonly ctor: string; readonly binds: readonly Var[]; readonly body: Ordered }[]; readonly rest?: Ordered }
  | { readonly c: "first"; readonly fun: Fun; readonly inner: Ordered }
  | { readonly c: "in"; readonly fun: Fun; readonly open: Open };

/** A {@link Fun} with its code. `scope` are the variables around it, in the order a def takes them, and `loops` the functions it is a round of, from the outside in. */
export type Placed = { readonly body: Ordered; readonly scope: readonly Var[]; readonly loops: readonly Fun[] };

/** What the back end knows while it writes one function: the program's types, and the names of its defs. `problems` are those found so far, which it adds to. */
export type Module = {
  readonly types: Types;
  readonly defName: (id: string) => string | undefined;
  /** What the types file goes by, as in `T.`. */
  readonly prefix: string;
  /** Names no variable may have. */
  readonly taken: ReadonlySet<string>;
  readonly problems: Problem[];
};

export const give = (value: Val): Code => ({ c: "give", value });
export const read = (of: Var): Val => ({ v: "var", of });
export const closed = (expr: Expr): Val => ({ v: "closed", expr });
export const made = (ctor: string, ...args: readonly Val[]): Val => ({ v: "ctor", ctor, args });
export const defined = (fn: string, ...args: readonly Val[]): Val => ({ v: "def", fn, args });
export const run = (fun: Fun, args: Iterable<readonly [Var, Val]> = [], again = false): Run => ({ v: "run", fun, args: new Map(args), ...(again && { again }) });

export const NOTHING_IN = closed(NO_ITEMS);
export const NONE = closed(ABSENT);
export const TRUE = closed(text("True{}"));
export const FALSE = closed(text("False{}"));
export const UNIT_VALUE = closed(UNIT);

export const consOf = (head: Val, tail: Val): Val => made(LIST.item, head, tail);
export const oneMore = (n: Val): Val => made(COUNTING.next, n);

const inBase = (ctor: string): Case => ({ ctor, tag: undefined, fields: [], base: true });

/** The constructors a list and a number are matched by. Their arms say what they bind. */
export const NIL = inBase(LIST.empty);
export const CONS = inBase(LIST.item);
export const ZERO = inBase(COUNTING.zero);
export const SUCC = inBase(COUNTING.next);

/** A {@link Fun} with only what `about` says of it. */
export const funOf = (about: Pick<Fun, "role" | "on" | "ret" | "at"> & Partial<Fun>): Fun => ({ front: [], back: [], last: [], isFixed: false, ...about });

/** The constructor of `c`, as the module being written names it. */
export const ctorIn = ({ prefix }: Pick<Module, "prefix">, c: Case): string => ctorOf(prefix, c);

/** The variable that `x` is at a point where `open` is open. */
export const sameAs = (x: Var, open: Open): Var => {
  const found = open.get(x);
  return found && "same" in found ? sameAs(found.same, open) : x;
};

/** The variables that hold what `x` does where `open` is open. */
export const heldIn = (x: Var, open: Open): readonly Var[] => {
  const own = sameAs(x, open);
  const found = open.get(own);
  return found && "binds" in found ? found.binds.flatMap((part) => heldIn(part, open)) : [own];
};

/** The value of `x` where `open` is open: a `match` takes what it opens, so that is built again from its parts. */
export const wholeOf = (x: Var, open: Open): Val => {
  const own = sameAs(x, open);
  const found = open.get(own);
  return found && "binds" in found ? made(found.ctor, ...found.binds.map((part) => wholeOf(part, open))) : read(own);
};
