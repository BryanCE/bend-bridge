/**
 * Compiled functions, and the runs of them: the one owner of how a run calls, how deep it goes and how it ends, for every form a function is run in.
 *
 * Calls are JavaScript calls until the JavaScript stack has {@link ROOM} of them, counted by how deep each
 * function's code nests. The next call then ends the run so far, runs on an empty stack, and the run starts
 * again from the last empty stack with that answer: a function has no effects, so it asks for the same calls
 * in the same order. So no input overflows the JavaScript stack, and endless recursion ends as `stuck`.
 *
 * @module
 */
import type { HostFn } from "../host-ir.ts";

/** The result of running a host function: its value, or why it has none. `inexact` is a run where JavaScript rounded a whole number, past 2^53 - 1 on either side of 0, so nothing it gives after that says what the function means. */
export type HostRun = { readonly kind: "value"; readonly value: unknown } | { readonly kind: "stuck"; readonly why: string } | { readonly kind: "inexact"; readonly why: string };

const MAX_DEPTH = 10_000;

/** How deep code may nest on the JavaScript stack, over every call that is open there. A level is a few hundred bytes, and Node's stack is just under a megabyte. */
const ROOM = 1000;

/** Ends a run with no value, from any depth. */
class Stuck extends Error {}

/** Ends a run at the first whole number that JavaScript may have rounded, from any depth. */
class Inexact extends Error {}

/** Ends a run at a call the JavaScript stack has no room for, from any depth. */
class Deeper extends Error {
  constructor(readonly call: Call) {
    super();
  }
}

/** Ends the run with no value. */
export const stuck = (why: string): never => {
  throw new Stuck(why);
};

/** Ends the run where JavaScript may have rounded a whole number. */
export const inexact = (why: string): never => {
  throw new Inexact(why);
};

/** What a run works with. `depth` is how many calls are open, and `room` how much deeper code may nest here. `returned` is for statements to leave a result in. `answers` are the calls a run that started again asks for first, in order, and `used` is how many it has had. */
export type Run = { readonly codeOf: (id: string) => FnCode | undefined; depth: number; room: number; returned: unknown; readonly answers: readonly unknown[]; used: number };

/** The variables of one call, each at the place its name has in the function. */
export type Slots = unknown[];

/** A value, compiled. */
export type Code<T = unknown> = (slots: Slots, run: Run) => T;

/** A function, compiled. `height`: how deep its code nests. `literals` and `calls`: the numbers and strings written in it, and the ids it calls. */
export type FnCode = { readonly start: (args: readonly unknown[], run: Run) => unknown; readonly height: number; readonly literals: ReadonlySet<string | number>; readonly calls: ReadonlySet<string> };

/** A call, not yet run. */
type Call = { readonly code: FnCode; readonly args: readonly unknown[]; readonly depth: number };

/** What the place of a variable holds while it has no value. */
export const UNBOUND = Symbol("unbound");

/** What is kept while one function, or one value outside any, is compiled. */
export type Building = {
  readonly literals: Set<string | number>;
  readonly calls: Set<string>;
  /** The place of one more variable. */
  readonly place: () => number;
  /** What `compile` gives, one level deeper. */
  readonly inside: <T>(compile: () => T) => T;
  /** The function whose parameters have the first `params` places, in order, and whose code, compiled by now, is `start`. A parameter given no argument has no value. */
  readonly finish: (params: number, start: Code) => FnCode;
};

export const building = (): Building => {
  const literals = new Set<string | number>();
  const calls = new Set<string>();
  let places = 0;
  let nesting = 0;
  let height = 0;
  return {
    literals, calls,
    place: () => places++,
    inside: (compile) => {
      height = Math.max(height, ++nesting);
      const code = compile();
      nesting--;
      return code;
    },
    finish: (params, start) => {
      const blank = Array.from({ length: places }, () => UNBOUND);
      return {
        start: (args, run) => {
          const slots: Slots = blank.slice();
          for (let i = 0; i < params && i < args.length; i++) slots[i] = args[i];
          return start(slots, run);
        },
        height, literals, calls,
      };
    },
  };
};

const noFunction = (id: string): string => `no function \`${id}\``;

/** The answer of function `id` on `args`, run on this stack where it has room. */
export const called = (run: Run, id: string, args: readonly unknown[]): unknown => {
  if (run.depth === MAX_DEPTH) return stuck(`more than ${MAX_DEPTH} calls deep, at \`${id}\``);
  const code = run.codeOf(id) ?? stuck(noFunction(id));
  if (code.height > run.room) {
    if (run.used < run.answers.length) return run.answers[run.used++];
    throw new Deeper({ code, args, depth: run.depth + 1 });
  }
  run.depth++;
  run.room -= code.height;
  const answer = code.start(args, run);
  run.depth--;
  run.room += code.height;
  return answer;
};

/** Run `first` to its value. Each call inside it that has no room starts on an empty stack. */
const drive = (first: Pick<Call, "code" | "args">, codeOf: Run["codeOf"]): HostRun => {
  /** The calls this run waits for, each made by the one before, with the answers it has had. */
  const waiting: { readonly call: Call; readonly answers: unknown[] }[] = [];
  let now: (typeof waiting)[number] = { call: { ...first, depth: 0 }, answers: [] };
  for (;;) {
    const { call: { code, args, depth }, answers } = now;
    try {
      const answer = code.start(args, { codeOf, depth, room: ROOM - code.height, returned: undefined, answers, used: 0 });
      const caller = waiting.pop();
      if (!caller) return { kind: "value", value: answer };
      caller.answers.push(answer);
      now = caller;
    } catch (ended) {
      if (ended instanceof Stuck) return { kind: "stuck", why: ended.message };
      if (ended instanceof Inexact) return { kind: "inexact", why: ended.message };
      if (!(ended instanceof Deeper)) throw ended;
      waiting.push(now);
      now = { call: ended.call, answers: [] };
    }
  }
};

/** A host value outside any function, compiled for a {@link HostProgram} to run: one side of a law, or its condition. */
export type HostValue = { readonly code: FnCode };

/** Functions to run as often as needed, each compiled once. `Fn` is the form they are written in. */
export type HostProgram<Fn = HostFn> = {
  /**
   * Run function `id` on host values, the same values the app's own function takes:
   * a union value is an object with its tag key, a record is an object, a tuple an array, an enum its string, an `either` its plain value, a map an object or a `Map`,
   * an absent optional `undefined` or `null`.
   */
  readonly run: (id: string, args: readonly unknown[]) => HostRun;
  /** Run a value outside any function, with its variables' values in order. */
  readonly evaluate: (value: HostValue, args: readonly unknown[]) => HostRun;
  /** The numbers and strings written in function `id` and in those it calls, at any depth. */
  readonly literals: (id: string) => ReadonlySet<string | number>;
  /** This program with `fn` in place of the function of its id. The others stay compiled. */
  readonly with: (fn: Fn) => HostProgram<Fn>;
  /** This program, telling `note` the id of each function a run calls, each time. */
  readonly noting: (note: (id: string) => void) => HostProgram<Fn>;
};

/** The program of the functions `codeOf` gives, where `compile` compiles one more. */
export const programOf = <Fn extends { readonly id: string }>(codeOf: Run["codeOf"], compile: (fn: Fn) => FnCode): HostProgram<Fn> => ({
  run: (id, args) => {
    const code = codeOf(id);
    return code ? drive({ code, args }, codeOf) : { kind: "stuck", why: noFunction(id) };
  },
  evaluate: ({ code }, args) => drive({ code, args }, codeOf),
  literals: (id) => {
    const reached = new Set([id]);
    const written = new Set<string | number>();
    // A set gives what is added while it is read.
    for (const callee of reached) {
      const code = codeOf(callee);
      for (const literal of code?.literals ?? []) written.add(literal);
      for (const next of code?.calls ?? []) reached.add(next);
    }
    return written;
  },
  with: (fn) => {
    let own: FnCode | undefined;
    return programOf((id) => (id === fn.id ? (own ??= compile(fn)) : codeOf(id)), compile);
  },
  noting: (note) => programOf((id) => {
    note(id);
    return codeOf(id);
  }, compile),
});

/** What `compile` makes of the one of `sources` with an id, made the first time it is asked for. */
export const compiledOnce = <Source, Made extends object>(sources: ReadonlyMap<string, Source>, compile: (source: Source) => Made): ((id: string) => Made | undefined) => {
  const ready = new Map<string, Made>();
  return (id) => {
    const source = sources.get(id);
    const made = ready.get(id) ?? (source && compile(source));
    if (made) ready.set(id, made);
    return made;
  };
};
