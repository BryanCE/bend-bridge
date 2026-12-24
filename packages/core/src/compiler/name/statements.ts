/**
 * Statements of the host IR in block form. Each is gone through once. What several paths go on to is one `block`, and what one path alone goes on to is written
 * inside its arm, so the statements after a branch are never copied.
 *
 * @module
 */
import { type LoopStmt, setIn, type Stmt, tagsByArm, type Where } from "../../host-ir.ts";
import { BOOL, NAT } from "../../ir.ts";
import type { Binder, Exp, Name, Rounds, Term } from "../block.ts";
import { choose, jump, type Piece, type Side } from "./choices.ts";
import { bound, caseOf, type Changes, type Cx, declare, type Entry, innermost, narrow } from "./table.ts";
import { checkTags, hold, isPlain, tagsToChoose, tailOf, valueOf, variable } from "./values.ts";

type Of<S extends Stmt["s"]> = Extract<Stmt, { s: S }>;

/** The loop around a statement: what a `continue` or the end of its body does at `at`, and what a `break` does. */
type Around = { readonly again: (at: Where) => () => Term; readonly leave: (at: Where) => () => Term };

/** Code that adds nothing. */
const NOTHING: Piece = { goesOn: true, before: (rest) => rest };

/** Whether `stmts` are no more than a jump or a plain return, so that each case can have them for itself. */
const isShort = ([first]: readonly Stmt[]): boolean => !first || first.s === "continue" || first.s === "break" || (first.s === "return" && isPlain(first.value));

/** Passes the values `names` as `params`. What it gives are the arguments for those that are read, once {@link Cx.settle} has told which. */
const passed = (cx: Cx, params: readonly Binder[], names: readonly Name[], at: Where): (() => readonly Exp[]) => {
  params.forEach((param, i) => cx.flows(param.name, names[i]!));
  return () => names.flatMap((name, i) => (cx.isRead(params[i]!.name) ? [{ e: "name", name, at }] : []));
};

const kept = (cx: Cx, params: readonly Binder[]): readonly Binder[] => params.filter((param) => cx.isRead(param.name));

/** Those of `names` that have a value here and `isSet` holds for, as they were declared. */
const inOrder = (cx: Cx, names: Iterable<string>, isSet: (name: string, was: Entry) => boolean): readonly (readonly [string, Entry])[] =>
  [...new Set(names)]
    .flatMap((name) => {
      const was = cx.table.get(name);
      return was && isSet(name, was) ? [[name, was] as const] : [];
    })
    .sort(([, a], [, b]) => a.place - b.place);

/** A path that ends, at `at` in the source, where others do too: what the variables it set hold there. */
type PathEnd = { readonly variables: ReadonlyMap<string, Entry>; readonly at: Where };

/** What variable `name` holds at `end`, where it held `was` before the path. */
const heldAfter = ({ variables }: PathEnd, name: string, was: Entry): Entry => variables.get(name) ?? was;

/** Paths that come together. `jumps` are what each ends with, in the order of the ends they were made from. */
type Join = { readonly jumps: () => readonly Term[]; readonly block: (rest: Term, start: Term) => Term };

/**
 * The one block that the paths of `ends` go on to. A variable the paths leave different is a parameter of it, and holds that from here on. `isInside` says
 * that the values were bound by the code before the block, which it can't see, so each variable that was set is a parameter.
 */
const joined = (cx: Cx, ends: readonly PathEnd[], isInside: boolean, at: Where): Join => {
  const label = cx.label("after");
  const wasSet = inOrder(cx, ends.flatMap((end) => [...end.variables.keys()]), (name, was) => ends.some((end) => heldAfter(end, name, was).since !== was.since));
  const params: { readonly binder: Binder; readonly names: readonly Name[] }[] = [];
  for (const [name, was] of wasSet) {
    const names = ends.map((end) => heldAfter(end, name, was).held.name);
    const [first] = names;
    if (first !== undefined && !isInside && names.every((x) => x === first)) {
      cx.table.give(name, was.type, first);
      continue;
    }
    const binder: Binder = { name: cx.fresh(name), type: was.type };
    cx.table.give(name, was.type, binder.name);
    params.push({ binder, names });
  }
  const binders = params.map((x) => x.binder);
  const args = ends.map((end, i) => passed(cx, binders, params.map((x) => x.names[i]!), end.at));
  return {
    jumps: () => args.map((given, i) => jump(label, given(), ends[i]!.at)),
    block: (body, start) => ({ t: "block", label, params: kept(cx, binders), body, start, at }),
  };
};

/** Goes on from the one end of a choice that goes on. What was shown of a variable there stays only where `isShown`: that is what a read of it means after the choice, as host-ir.ts has it. */
const resume = (cx: Cx, { variables, seen }: Changes, isShown: boolean): void => {
  for (const [name, entry] of variables) {
    const was = cx.table.get(name);
    if (!was) continue;
    if (isShown) cx.table.put(name, entry);
    else if (entry.since !== was.since) cx.table.put(name, { ...entry, held: { name: entry.held.name, type: entry.held.type } });
  }
  for (const [name, as] of seen) cx.table.see(name, as);
};

/** What follows a choice, by how many of its `ends` go on. `on` is the variable it was made by, for a `branch`. */
const settled = (cx: Cx, { ends, term }: ReturnType<typeof choose>, on: string | undefined, at: Where): Piece => {
  const [only, ...others] = ends;
  if (!only) return { goesOn: false, term: () => term([]) };
  const was = on === undefined ? undefined : cx.table.get(on);
  const onward = ends.flatMap((end) => end.tags);
  /** The variable is one of the cases that go on, unless it was set since. */
  const stillOne = (): void => { if (on !== undefined && cx.table.get(on)?.since === was?.since) narrow(cx, on, onward); };
  if (!others.length) {
    const isShown = was !== undefined && onward.length === 1 && caseOf(cx, innermost(was.held).type, onward[0])?.holds !== undefined;
    resume(cx, only.changes, isShown);
    if (!isShown) stillOne();
    return { goesOn: true, before: (rest) => term([rest]) };
  }
  const { jumps, block } = joined(cx, ends.map((end) => ({ variables: end.changes.variables, at })), false, at);
  stillOne();
  return { goesOn: true, before: (rest) => block(rest, term(jumps())) };
};

const branch = (cx: Cx, s: Of<"branch">, around: Around | undefined): Piece => {
  const entry = cx.table.get(s.on);
  const { exp: on } = variable(cx, s.on, s.at);
  if (!entry) return NOTHING;
  const { type, left } = innermost(entry.held);
  const tags = tagsToChoose(cx, type, s.at);
  if (!tags.length) return NOTHING;
  checkTags(cx, s.arms, tags, s.at);
  const taken = tagsByArm(s.arms, left ?? tags);
  const sides = [...s.arms.map((arm) => arm.body), s.otherwise].map((body, i): Side => ({ tags: taken[i] ?? [], isSmall: isShort(body), run: () => listOf(cx, body, around) }));
  return settled(cx, choose(cx, { on, type, source: s.on, sides, enter: (here, as) => narrow(cx, s.on, here, as), at: s.at }), s.on, s.at);
};

const ifElse = (cx: Cx, s: Of<"if">, around: Around | undefined): Piece => {
  const side = (tag: string, body: readonly Stmt[]): Side => ({ tags: [tag], isSmall: true, run: () => listOf(cx, body, around) });
  const { exp: on } = valueOf(cx, s.cond);
  return settled(cx, choose(cx, { on, type: BOOL, source: "test", sides: [side("true", s.yes), side("false", s.no)], enter: () => undefined, at: s.at }), undefined, s.at);
};

/** What `s` goes through, and what makes that once the names of a round are bound: a position only where something reads it. */
const roundsOf = (cx: Cx, s: LoopStmt): (() => () => Rounds) => {
  if (s.s === "count") {
    const [from, to] = [valueOf(cx, s.from).exp, valueOf(cx, s.to).exp];
    return () => {
      const index = bound(cx, s.index, NAT, s.at);
      return () => ({ by: "numbers", from, to, index });
    };
  }
  const list = valueOf(cx, s.list).exp;
  return () => {
    const item = bound(cx, s.item, s.k, s.at);
    const index = s.index === undefined ? undefined : bound(cx, s.index, NAT, s.at);
    return () => ({ by: "items", list, item, ...(index && cx.isRead(index.name) && { index }) });
  };
};

/** A loop. Its parameters are the variables its body sets, which a walk of the body tells before it is named, and of those the ones that turn out to be read. */
const loop = (cx: Cx, s: LoopStmt): Piece => {
  const { at } = s;
  const sets = setIn(s.body);
  if (s.index !== undefined && sets.includes(s.index)) cx.problem(at, `\`${s.index}\` is given a new value in the loop that counts it`, "use a local of its own for the new value, or leave the loop with a `break`");
  const enter = roundsOf(cx, s);
  const carried = inOrder(cx, sets, () => true);
  const params = carried.map(([name, { type }]): Binder => ({ name: cx.fresh(name), type }));
  const init = passed(cx, params, carried.map(([, was]) => was.held.name), at);
  const label = cx.label("round");

  const back = cx.table.open();
  carried.forEach(([name, { type }], i) => cx.table.give(name, type, params[i]!.name));
  const held = (from: Where): PathEnd => ({ variables: new Map(carried.map(([name, was]) => [name, cx.table.get(name) ?? was])), at: from });
  const ends = [held(at)];
  const rounds = enter();
  let leaving: readonly Term[] = [];
  const again = (from: Where): (() => Term) => {
    const args = passed(cx, params, [...held(from).variables.values()].map((entry) => entry.held.name), from);
    return () => jump(label, args(), from);
  };
  const body = listOf(cx, s.body, {
    again,
    leave: (from) => {
      const place = ends.push(held(from)) - 1;
      return () => leaving[place]!;
    },
  });
  const round = body.goesOn ? again(at) : undefined;
  back();

  const term = (done: Term): Term => ({
    t: "loop", label, rounds: rounds(), params: kept(cx, params), init: init(),
    body: body.goesOn ? body.before(round!()) : body.term(), done, at,
  });
  if (ends.length === 1) {
    carried.forEach(([name, { type }], i) => cx.table.give(name, type, params[i]!.name));
    return { goesOn: true, before: term };
  }
  const { jumps, block } = joined(cx, ends, true, at);
  return {
    goesOn: true,
    before: (rest) => {
      leaving = jumps();
      return block(rest, term(leaving[0]!));
    },
  };
};

const outside = (cx: Cx, s: Of<"continue" | "break">): Piece => {
  cx.problem(s.at, `a \`${s.s}\` is outside a loop`, "write it inside the loop it is for");
  return NOTHING;
};

const statement = (cx: Cx, s: Stmt, around: Around | undefined): Piece => {
  switch (s.s) {
    case "return": {
      const { term } = tailOf(cx, s.value);
      const own = term.t === "return" ? { ...term, at: s.at } : term;
      return { goesOn: false, term: () => own };
    }
    case "let": {
      declare(cx, s.name, s.at);
      return { goesOn: true, before: hold(cx, s.name, s.k, s.value, s.at).before };
    }
    case "set": {
      const was = cx.table.get(s.name);
      if (!was) cx.problem(s.at, `\`${s.name}\` is given a new value where it isn't a local of this function`, "declare it as a local first");
      return was ? { goesOn: true, before: hold(cx, s.name, was.type, s.value, s.at).before } : NOTHING;
    }
    case "each":
    case "count": return loop(cx, s);
    case "continue": return around ? { goesOn: false, term: around.again(s.at) } : outside(cx, s);
    case "break": return around ? { goesOn: false, term: around.leave(s.at) } : outside(cx, s);
    case "if": return ifElse(cx, s, around);
    case "branch": return branch(cx, s, around);
  }
};

/** `stmts` in order, up to one that no path gets past. */
export const listOf = (cx: Cx, stmts: readonly Stmt[], around: Around | undefined): Piece => {
  const before: ((rest: Term) => Term)[] = [];
  const all = (last: Term): Term => before.reduceRight((rest, add) => add(rest), last);
  for (const s of stmts) {
    const piece = statement(cx, s, around);
    if (!piece.goesOn) return { goesOn: false, term: () => all(piece.term()) };
    before.push(piece.before);
  }
  return { goesOn: true, before: all };
};
