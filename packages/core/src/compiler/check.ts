/**
 * The rules of block form, checked: what {@link faultsIn} finds is a mistake in the pass that made the program, and never in the developer's code.
 *
 * It runs after every pass of every build, so it is one walk: each value and term is looked at once, from the inside out, and what can be read or
 * jumped to at each point is added on the way in and taken away on the way out.
 *
 * @module
 */
import type { Where } from "../host-ir.ts";
import { BOOL, declOf, type K, NAT } from "../ir.ts";
import { type Arm, type Binder, type BlockFn, type BlockLaw, boundByRounds, type Label, type Name, type Rounds, type Term } from "./block.ts";
import { checkAllAs, checkAs, checkBinder, type Checking, checkItems, checkValue } from "./check-values.ts";
import type { BlockProgram, Types } from "./pass.ts";
import { casesIn, sameType, scopeOf, typeText } from "./type-of.ts";

type TermOf<T extends Term["t"]> = Extract<Term, { t: T }>;

/** A block or a loop a jump may go to. `depth` is how many values with a body it is inside, and `shut` says where the walk is, once a jump there can't go to it. */
type Target = { readonly params: readonly K[]; readonly depth: number; readonly shut?: string };

/** Checks one function or law, `owner`, adding a line to `faults` for each rule it breaks. */
function walkOf(owner: string, types: Types, faults: string[]) {
  const scope = scopeOf(types);
  const bound = new Set<Name>();
  const targets = new Map<Label, Target>();
  let depth = 0;
  const fault = (what: string, at: Where): void => { faults.push(`${what}, in ${owner} (${at})`); };

  /** What `walk` does where `binders` can be read. */
  const seeing = (binders: readonly Binder[], at: Where, walk: () => void): void => {
    const before = binders.map(({ name }) => scope.names.get(name));
    for (const binder of binders) {
      const { name, type, cases } = binder;
      if (bound.has(name)) fault(`\`${name}\` is bound twice`, at);
      bound.add(name);
      scope.names.set(name, binder);
      if (cases) for (const tag of cases) if (!casesIn(type, types).has(tag)) fault(`\`${name}\` is said to be \`${tag}\`, which is no case of ${typeText(type)}`, at);
    }
    walk();
    binders.forEach(({ name }, i) => {
      const held = before[i];
      if (held) scope.names.set(name, held);
      else scope.names.delete(name);
    });
  };

  const cx: Checking = {
    scope, bound, fault,
    body: (body, ret, binders, at) => {
      depth++;
      seeing(binders, at, () => { term(body, ret); });
      depth--;
    },
  };

  const typesOf = (binders: readonly Binder[]): readonly K[] => binders.map((b) => b.type);

  /** What `walk` does where a jump may go to `label`. From then on none may, and `shut` says why. */
  const jumpable = ({ label, params, at }: TermOf<"block" | "loop">, shut: string, walk: () => void): void => {
    if (targets.has(label)) fault(`the label \`${label}\` is used twice`, at);
    const target: Target = { params: typesOf(params), depth };
    targets.set(label, target);
    walk();
    targets.set(label, { ...target, shut });
  };

  const jump = (t: TermOf<"jump">): void => {
    const target = targets.get(t.to);
    if (target && !target.shut && target.depth === depth) return checkAllAs(cx, t.args, target.params, `\`${t.to}\``, t.at);
    fault(!target ? `a jump goes to \`${t.to}\`, and no block or loop around it has that label` : `a jump goes to \`${t.to}\` ${target.shut ?? "out of the value it is computed in"}`, t.at);
    for (const arg of t.args) checkValue(cx, arg);
  };

  const block = (t: TermOf<"block">, ret: K): void => {
    jumpable(t, "from outside its `start`", () => { term(t.start, ret); });
    seeing(t.params, t.at, () => { term(t.body, ret); });
  };

  const checkRounds = (r: Rounds, at: Where): void => {
    if (r.by === "items") checkBinder(cx, r.item, checkItems(cx, r.list)?.item, at);
    else for (const end of [r.from, r.to]) checkAs(cx, end, NAT, "an end of a loop's numbers");
    if (r.index) checkBinder(cx, r.index, NAT, at);
  };

  const loop = (t: TermOf<"loop">, ret: K): void => {
    checkRounds(t.rounds, t.at);
    checkAllAs(cx, t.init, typesOf(t.params), `the first round of \`${t.label}\``, t.at);
    seeing(t.params, t.at, () => {
      jumpable(t, "from outside its rounds", () => { seeing(boundByRounds(t.rounds), t.at, () => { term(t.body, ret); }); });
      term(t.done, ret);
    });
  };

  /** What `arm` binds: the value inside an optional or an `either`, and for a union the value itself, known to be of the arm's case. */
  const checkHeld = ({ type, at }: TermOf<"match">, { tag, as }: Arm): void => {
    const decl = declOf(type, types.decls);
    const inside = casesIn(type, types).get(tag)?.holds;
    const holds = inside ?? (decl?.kind === "union" || decl?.kind === "enum" ? type : undefined);
    if (as && !holds) fault(`the arm \`${tag}\` binds \`${as.name}\`, and that case holds nothing`, at);
    if (!as && holds && decl?.kind !== "enum") fault(`the arm \`${tag}\` binds no name for its value`, at);
    if (!as) return;
    checkBinder(cx, as, holds, at);
    if (decl?.kind === "union" && !(as.cases?.length === 1 && as.cases[0] === tag)) fault(`\`${as.name}\` isn't said to be of its arm's one case, \`${tag}\``, at);
  };

  /** Whether there is one arm, in declared order, for each case but the dead ones, and for nothing else. */
  const checkArms = ({ type, arms, dead, at }: TermOf<"match">): void => {
    const places = new Map([...casesIn(type, types).keys()].flatMap((tag, i) => (tag === undefined ? [] : [[tag, i] as const])));
    if (places.size === 0) return fault(`a ${typeText(type)} has no cases to match`, at);
    const never = new Set(dead);
    for (const tag of never) if (!places.has(tag)) fault(`\`${tag}\` is said to be dead, and is no case of ${typeText(type)}`, at);
    const given = new Set<string>();
    let last = -1;
    for (const { tag } of arms) {
      const place = places.get(tag);
      if (place === undefined) fault(`there is an arm for \`${tag}\`, which is no case of ${typeText(type)}`, at);
      else if (given.has(tag)) fault(`there are two arms for \`${tag}\``, at);
      else if (never.has(tag)) fault(`there is an arm for \`${tag}\`, which is said to be dead`, at);
      else if (place < last) fault(`the arm for \`${tag}\` is out of the order its type is declared in`, at);
      given.add(tag);
      last = Math.max(last, place ?? last);
    }
    for (const tag of places.keys()) if (!given.has(tag) && !never.has(tag)) fault(`there is no arm for \`${tag}\``, at);
  };

  const match = (t: TermOf<"match">, ret: K): void => {
    checkAs(cx, t.on, t.type, "the value matched");
    checkArms(t);
    for (const arm of t.arms) {
      checkHeld(t, arm);
      seeing(arm.as ? [arm.as] : [], t.at, () => { term(arm.body, ret); });
    }
  };

  /** Checks `t`, which returns a `ret`. */
  const term = (t: Term, ret: K): void => {
    switch (t.t) {
      case "return": checkAs(cx, t.value, ret, "the value returned"); return;
      case "let":
        checkAs(cx, t.value, t.binder.type, `the value of \`${t.binder.name}\``);
        return seeing([t.binder], t.at, () => { term(t.body, ret); });
      case "match": return match(t, ret);
      case "block": return block(t, ret);
      case "loop": return loop(t, ret);
      case "jump": return jump(t);
      case "stop": return;
    }
  };

  return { cx, seeing, term };
}

/** Whether `fn` has the type its callers are told. */
const signatureFaults = (fn: BlockFn, types: Types): readonly string[] => {
  const told = types.fns.get(fn.id);
  const isSame = told?.params.length === fn.params.length && told.params.every((k, i) => fn.params[i] && sameType(k, fn.params[i].type)) && sameType(told.ret, fn.ret);
  return isSame ? [] : [`${told ? "the parameters or the result aren't of the types its callers are told" : `there is no function \`${fn.id}\` among the program's types`}, in \`${fn.name}\` (${fn.at})`];
};

const functionFaults = (fn: BlockFn, types: Types, faults: string[]): void => {
  const { seeing, term } = walkOf(`\`${fn.name}\``, types, faults);
  faults.push(...signatureFaults(fn, types));
  seeing(fn.params, fn.at, () => { term(fn.body, fn.ret); });
};

const lawFaults = (law: BlockLaw, types: Types, faults: string[]): void => {
  const { cx, seeing } = walkOf(`law \`${law.name}\``, types, faults);
  seeing(law.params, law.at, () => {
    for (const condition of law.given) checkAs(cx, condition, BOOL, "a condition");
    checkAs(cx, law.lhs, law.type, "the left side");
    checkAs(cx, law.rhs, law.type, "the right side");
  });
};

/** A line for each rule of block form that `program` breaks, with the function, the name and the place in the source. A program from a correct pass has none. */
export const faultsIn = (program: BlockProgram, types: Types): readonly string[] => {
  const faults: string[] = [];
  for (const fn of program.fns) functionFaults(fn, types, faults);
  for (const law of program.laws) lawFaults(law, types, faults);
  return faults;
};
