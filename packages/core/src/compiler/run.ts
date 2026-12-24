/**
 * Block form run in TypeScript, on the same values the app's own functions take, with the limits and results of the interpreter of the host IR
 * (run-host.ts): both compile to closures that run/calls.ts runs. A build runs a program after each pass, and the first pass whose results
 * differ is the one with the bug.
 *
 * A term's closure gives the value it returns, or for a jump the mark of the label it goes to, once the arguments are in their places. The code around it
 * knows its own label's mark, and passes any other on.
 *
 * @module
 */
import type { Where } from "../host-ir.ts";
import { type Decl, declOf } from "../ir.ts";
import { building, called, type Code, compiledOnce, type FnCode, type HostProgram, type HostValue, programOf, stuck } from "../run/calls.ts";
import { allCode, countCode, entriesCode, fieldCode, flatCode, itemCode, itemsCode, joinCode, listingCode, lookupCode, makeCode, opCode, overCode, reverseCode, seriesCode, sliceCode, sortCode, variableCode, wholeCode } from "../run/codes.ts";
import { absentOf, tagReader } from "../run/values.ts";
import { type Binder, type BlockFn, type BlockLaw, boundByRounds, claimOf, type Exp, type Label, type Name, type Rounds, type Term } from "./block.ts";
import type { BlockProgram, Types } from "./pass.ts";

type Decls = ReadonlyMap<string, Decl>;
type TermOf<T extends Term["t"]> = Extract<Term, { t: T }>;

/** What a step in a row of them gives where the next one runs. */
const GOES_ON = Symbol("goes on");

/** Where a jump goes: what its code gives, and the places of the parameters it sets. */
type Target = { readonly mark: symbol; readonly params: readonly number[] };

/** Compiles the code of one function or law; `owner` names it in the reasons a run stops for. */
function compiler(decls: Decls, owner: string) {
  const { literals, calls, inside, place, finish } = building();
  const seen = new Map<Name, number>();
  let targets = new Map<Label, Target>();
  const stops = (why: string, at: Where): never => stuck(`${why}, in ${owner} (${at})`);

  /** What `compile` gives where `binders` can be read, each at the place in `slots` it has. */
  const seeing = <T>(binders: readonly Binder[], slots: readonly number[], compile: () => T): T => {
    binders.forEach(({ name }, i) => seen.set(name, slots[i]!));
    const code = compile();
    for (const { name } of binders) seen.delete(name);
    return code;
  };
  const places = (binders: readonly Binder[]): readonly number[] => binders.map(place);

  const items = (list: Exp, at: Where): Code<readonly unknown[]> => itemsCode(exp(list), "the list", at);
  const whole = (e: Exp): Code<number> => wholeCode(exp(e));

  /** The value that `body` returns, where `binders` are at `slots`. No jump in it goes out of it. */
  const bodyCode = (body: Term, binders: readonly Binder[] = [], slots: readonly number[] = []): Code => {
    const outside = targets;
    targets = new Map();
    const code = seeing(binders, slots, () => term(body));
    targets = outside;
    return code;
  };

  /** A tuple's fields go by position, and an `either` holds its one value bare. */
  const made = (e: Extract<Exp, { e: "make" }>): Code => {
    const decl = declOf(e.type, decls);
    const part = (field: string): Code => {
      const value = e.fields.get(field);
      return value ? exp(value) : () => stops(`a value is made without its field \`${field}\``, e.at);
    };
    if (!decl) return () => stops("a value is made of a type that isn't declared", e.at);
    if (decl.kind === "tuple") return allCode(decl.items.map((_, i) => part(String(i))));
    if (decl.kind === "either") return part("value");
    return makeCode(decl, e.tag, new Map([...e.fields].map(([name, x]) => [name, exp(x)])));
  };

  const over = (e: Extract<Exp, { e: "over" }>): Code => {
    const list = items(e.list, e.at);
    const [item, index] = [place(), place()];
    return overCode(e.how, list, item, index, bodyCode(e.body, e.index ? [e.item, e.index] : [e.item], [item, index]));
  };

  const sorted = (e: Extract<Exp, { e: "sort" }>): Code => {
    const list = items(e.list, e.at);
    const [first, second] = [place(), place()];
    return sortCode(list, first, second, bodyCode(e.body, [e.first, e.second], [first, second]));
  };

  const series = (e: Extract<Exp, { e: "series" }>): Code => {
    const count = whole(e.count);
    const index = place();
    return seriesCode(count, index, bodyCode(e.body, e.index ? [e.index] : [], [index]));
  };

  const valueCode = (e: Exp): Code => {
    switch (e.e) {
      case "name": return variableCode(seen.get(e.name), e.name, e.at);
      case "lit":
        if (typeof e.value !== "boolean") literals.add(e.value);
        return () => e.value;
      case "op": return opCode(e.op, e.args.map(exp), e.at);
      case "call": {
        calls.add(e.fn);
        const args = allCode(e.args.map(exp));
        return (slots, run) => called(run, e.fn, args(slots, run));
      }
      case "make": return made(e);
      case "field": return fieldCode(exp(e.of), e.field);
      case "none": {
        const absent = absentOf(e.type);
        return () => absent;
      }
      case "some": return exp(e.value);
      case "do": return bodyCode(e.body);
      case "list": return allCode(e.items.map(exp));
      case "join": return joinCode(e.parts.map(exp), e.at);
      case "over": return over(e);
      case "count": return countCode(items(e.list, e.at));
      case "sort": return sorted(e);
      case "series": return series(e);
      case "reverse": return reverseCode(items(e.list, e.at));
      case "flat": return flatCode(items(e.list, e.at), e.at);
      case "item": return itemCode(items(e.list, e.at), whole(e.index));
      case "slice": return sliceCode(items(e.list, e.at), whole(e.from), e.to && whole(e.to));
      case "lookup": return lookupCode(exp(e.map), exp(e.key), e.at);
      case "entries": return entriesCode(e.type, e.base && exp(e.base), e.entries.map(({ key, value }) => [exp(key), exp(value)] as const), e.at);
      case "listing": return listingCode(e.of, exp(e.map), e.at);
    }
  };
  const exp = (e: Exp): Code => inside(() => valueCode(e));

  /** Puts the values of `args` in the places `to`, once all are computed: a later one may read what an earlier one is put over. */
  const assigned = (args: readonly Exp[], to: readonly number[]): Code<void> => {
    const codes = args.map(exp);
    const [only] = codes;
    const [slot] = to;
    if (codes.length === 1 && only && slot !== undefined) return (slots, run) => { slots[slot] = only(slots, run); };
    const all = allCode(codes);
    return (slots, run) => {
      const given = all(slots, run);
      for (let i = 0; i < to.length; i++) slots[to[i]!] = given[i];
    };
  };

  /** `compile`, where a jump may go to `label`, and the mark such a jump gives. */
  const jumpable = (label: Label, params: readonly number[], compile: () => Code): { readonly code: Code; readonly mark: symbol } => {
    const mark = Symbol(label);
    targets.set(label, { mark, params });
    const code = compile();
    targets.delete(label);
    return { code, mark };
  };

  const jump = (t: TermOf<"jump">): Code => {
    const target = targets.get(t.to);
    if (!target) return () => stops(`a jump goes to \`${t.to}\`, which isn't around it`, t.at);
    const assign = assigned(t.args, target.params);
    const { mark } = target;
    return (slots, run) => {
      assign(slots, run);
      return mark;
    };
  };

  /** Runs a loop's `body` for each of `rounds`, each found at `slots`, until none is left or one gives something other than `mark`. */
  const roundsCode = (rounds: Rounds, slots: readonly number[], body: Code, mark: symbol, at: Where): Code => {
    if (rounds.by === "numbers") {
      const [from, to] = [whole(rounds.from), whole(rounds.to)];
      const index = slots[0]!;
      return (held, run) => {
        const end = to(held, run);
        for (let i = from(held, run); i < end; i++) {
          held[index] = i;
          const got = body(held, run);
          if (got !== mark) return got;
        }
        return GOES_ON;
      };
    }
    const list = itemsCode(exp(rounds.list), "the loop's list", at);
    const [item, index] = [slots[0]!, slots[1]];
    return (held, run) => {
      const xs = list(held, run);
      for (let i = 0; i < xs.length; i++) {
        held[item] = xs[i];
        if (index !== undefined) held[index] = i;
        const got = body(held, run);
        if (got !== mark) return got;
      }
      return GOES_ON;
    };
  };

  const loop = (t: TermOf<"loop">, params: readonly number[]): Code => {
    const init = assigned(t.init, params);
    const binders = boundByRounds(t.rounds);
    const slots = places(binders);
    const { code, mark } = jumpable(t.label, params, () => seeing([...t.params, ...binders], [...params, ...slots], () => term(t.body)));
    const rounds = roundsCode(t.rounds, slots, code, mark, t.at);
    return (held, run) => {
      init(held, run);
      return rounds(held, run);
    };
  };

  /** The arm for the case a value is, with the value at the place the arm names it by. */
  const match = (t: TermOf<"match">): Code => {
    const on = exp(t.on);
    const arms = new Map(t.arms.map(({ tag, as, body }) => {
      const slot = as && place();
      return [tag, { slot, body: as && slot !== undefined ? seeing([as], [slot], () => term(body)) : term(body) }] as const;
    }));
    const [yes, no] = [arms.get("true")?.body, arms.get("false")?.body];
    if (t.type.k === "bool" && yes && no) return (slots, run) => (on(slots, run) === true ? yes(slots, run) : no(slots, run));
    const tagOf = tagReader(t.type, decls);
    const none = (tag: string): never => stops(t.dead.includes(tag) ? `a value of the case \`${tag}\` comes to a match where that case is said to be dead` : `a match has no arm for \`${tag}\``, t.at);
    return (slots, run) => {
      const x = on(slots, run);
      const tag = tagOf(x);
      const arm = arms.get(tag) ?? none(tag);
      if (arm.slot !== undefined) slots[arm.slot] = x;
      return arm.body(slots, run);
    };
  };

  /** A term that nothing comes after. */
  const ending = (t: TermOf<"return" | "match" | "jump" | "stop">): Code => {
    switch (t.t) {
      case "return": return exp(t.value);
      case "match": return match(t);
      case "jump": return jump(t);
      case "stop": return () => stops(`a path runs that was said never to: ${claimOf(t.why)}`, t.at);
    }
  };

  /** A term as a row of steps: a `let`, a `block`'s start or a loop's rounds, each before what comes after it. So code that is long but not deep takes no room on the stack. */
  const row = (first: Term): Code => {
    const steps: Code[] = [];
    const bound: Binder[] = [];
    const bind = (binders: readonly Binder[], slots: readonly number[]): void => {
      binders.forEach(({ name }, i) => seen.set(name, slots[i]!));
      bound.push(...binders);
    };
    let t = first;
    for (;;) {
      if (t.t === "let") {
        const value = exp(t.value);
        const slot = place();
        steps.push((slots, run) => {
          slots[slot] = value(slots, run);
          return GOES_ON;
        });
        bind([t.binder], [slot]);
        t = t.body;
      } else if (t.t === "block") {
        const { start, label } = t;
        const params = places(t.params);
        const { code, mark } = jumpable(label, params, () => term(start));
        steps.push((slots, run) => {
          const got = code(slots, run);
          return got === mark ? GOES_ON : got;
        });
        bind(t.params, params);
        t = t.body;
      } else if (t.t === "loop") {
        const params = places(t.params);
        steps.push(loop(t, params));
        bind(t.params, params);
        t = t.done;
      } else break;
    }
    const end = ending(t);
    for (const { name } of bound) seen.delete(name);
    if (steps.length === 0) return end;
    return (slots, run) => {
      for (const step of steps) {
        const got = step(slots, run);
        if (got !== GOES_ON) return got;
      }
      return end(slots, run);
    };
  };
  const term = (t: Term): Code => inside(() => row(t));

  /** The code that `compile` gives for these parameters. */
  const code = (params: readonly Binder[], compile: () => Code): FnCode => finish(params.length, seeing(params, places(params), compile));
  return { exp, term, code };
}

const functionCode = (fn: BlockFn, decls: Decls): FnCode => {
  const { term, code } = compiler(decls, `\`${fn.name}\``);
  return code(fn.params, () => term(fn.body));
};

/** `law` as a function of its parameters, as core's `lawAsFn` makes one of a host law: it gives the list of its two sides, or an empty one where a condition is false. */
const lawAsCode = (law: BlockLaw, decls: Decls): FnCode => {
  const { exp, code } = compiler(decls, `law \`${law.name}\``);
  return code(law.params, () => {
    const given = law.given.map(exp);
    const sides = allCode([exp(law.lhs), exp(law.rhs)]);
    return (slots, run) => (given.every((condition) => condition(slots, run) === true) ? sides(slots, run) : []);
  });
};

/** A law's conditions and sides, each to be run by itself with a program's `evaluate` on the values of the law's parameters, in order. */
export type LawCode = { readonly given: readonly HostValue[]; readonly lhs: HostValue; readonly rhs: HostValue };

const lawCode = (law: BlockLaw, decls: Decls): LawCode => {
  const compiled = (e: Exp): HostValue => {
    const { exp, code } = compiler(decls, `law \`${law.name}\``);
    return { code: code(law.params, () => exp(e)) };
  };
  return { given: law.given.map(compiled), lhs: compiled(law.lhs), rhs: compiled(law.rhs) };
};

/**
 * A program in block form, to run as often as needed. A law goes by its name, which no function's id is: `run` gives the list of its two sides, or an empty
 * one where a condition is false, and `literals` what it and the functions it calls are written with.
 */
export type BlockRunner = HostProgram<BlockFn> & {
  /** The conditions and sides of law `name`, for this program or one made from it (`with`, `noting`) to evaluate one at a time. */
  readonly law: (name: string) => LawCode | undefined;
};

/** `program`, ready to run. A function or a law is compiled the first time it is asked for. */
export const blockProgram = (program: BlockProgram, { decls }: Types): BlockRunner => {
  const laws = new Map(program.laws.map((law) => [law.name, law]));
  const functionOf = compiledOnce(new Map(program.fns.map((fn) => [fn.id, fn])), (fn) => functionCode(fn, decls));
  const lawOf = compiledOnce(laws, (law) => lawAsCode(law, decls));
  return {
    ...programOf((id) => functionOf(id) ?? lawOf(id), (fn: BlockFn) => functionCode(fn, decls)),
    law: compiledOnce(laws, (law) => lawCode(law, decls)),
  };
};
