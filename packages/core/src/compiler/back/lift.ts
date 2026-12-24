/**
 * Each function as a def of its own (pass 9 of docs/COMPILER.md), with what it reads as parameters, written before the first that runs it.
 *
 * The body of a round is written in the loop's def where the loop is all that goes on to the next round. Bend has no mutual recursion, so where a def that the body needs goes on with
 * the rounds, the body is a def too, and takes the rest of them as a function.
 *
 * @module
 */
import { roleDoc, ROLES } from "../../bend-roles.ts";
import { type BendDef, type Expr, type LiftedRole, type Tail, usesOf } from "../../bend-term.ts";
import { COUNTED_RULE } from "../../child-calls.ts";
import { bendTypeOf } from "../../emit-bend.ts";
import { calling, timesNeeded, UNIT } from "../../lower/terms.ts";
import { type Fun, type Module, type Open, type Ordered, type Placed, type Run, type Val, type Var, wholeOf } from "./code.ts";
import { nameOn, namesIn } from "./names.ts";
import { type Parts, partsOf } from "./needs.ts";

/** What a def is written as: its name in Bend and in the host, its own doc lines, and `why` it can't call itself where a function of its own does, for the fix. */
export type Written = { readonly name: string; readonly host: string; readonly doc: readonly string[]; readonly why: string | undefined };

type Match = Extract<Tail, { t: "match" }>;

const isLifted = (role: Fun["role"]): role is LiftedRole => role in ROLES;

/** What in the source needs `fun` to be a def, for messages. */
const needsOf = ({ role }: Fun): string => (isLifted(role) ? ROLES[role].needs : "branch");

const NOTHING_OPEN: Open = new Map();

const isMatch = (body: Tail): body is Match => body.t === "match";

/** The function that counts down for `main`, where all `main` does is run it and Bend can see that `main` itself ends. */
const countedBy = (main: Fun, placed: ReadonlyMap<Fun, Placed>, parts: Parts): Fun | undefined => {
  const code = placed.get(main)?.body;
  const fun = code?.c === "give" && code.value.v === "run" ? code.value.fun : undefined;
  const counts = fun?.rounds?.counts;
  if (!fun || !counts) return undefined;
  return (parts.passesNext(fun) ? counts.place === 0 && main.front.length > 1 : counts.keepsBefore) ? fun : undefined;
};

/** The defs of `main`, each after those it calls, `main` last. */
export const lift = (module: Module, main: Fun, all: ReadonlyMap<Fun, Placed>, written: Written): readonly BendDef[] => {
  const before = partsOf(all);
  const counted = countedBy(main, all, before);
  const placed = counted ? new Map([...all].filter(([fun]) => fun !== main)) : all;
  const parts = counted ? partsOf(placed) : before;
  const root = counted ?? main;
  const paramsOf = (fun: Fun): readonly Var[] => (fun === counted ? main.front : parts.params(fun));

  const names = namesIn(root, placed, parts, module.taken);
  const defs = new Map<string, BendDef>();
  const defNames = new Map<Fun, string>([[root, written.name]]);
  const emitted = new Set<Fun>();
  /** What a round ends with, for each function whose end is a def of its own. */
  const endCalls = new Map<Fun, Expr>();
  let refused = false;

  const nameOf = (x: Var): string => {
    const name = names.get(x);
    if (name === undefined) throw new Error(`bend-bridge: ${x.hint} has no name in ${written.name}`);
    return name;
  };
  const defNameOf = (fun: Fun): string => {
    const name = defNames.get(fun);
    if (name === undefined) throw new Error(`bend-bridge: a def of ${written.name} is called before it is written`);
    return name;
  };
  const typeText = (x: Var): string => {
    const loop = nexts.get(x);
    if (loop) return [...parts.carried(loop).map((p) => (nexts.has(p) ? `(${typeText(p)})` : typeText(p))), retText(loop)].join(" -> ");
    return x.type ? bendTypeOf(x.type, module.types.decls, module.prefix) : "Unit";
  };
  const retText = ({ ret }: Fun): string => (ret === "Type" ? ret : "by" in ret ? `${defNameOf(ret.by)}(${nameOf(ret.on)})` : bendTypeOf(ret, module.types.decls, module.prefix));
  const nexts = new Map<Var, Fun>([...placed.keys()].flatMap((fun) => (fun.rounds ? [[fun.rounds.next, fun] as const] : [])));

  const refuse = (needs: string, fix: string): void => {
    if (!refused) module.problems.push({ where: main.at, problem: `${written.host} calls itself after a ${needs} that Bend needs in a function of its own`, fix });
    refused = true;
  };

  const variable = (x: Var): Expr => ({ t: "var", name: nameOf(x) });

  const expr = (v: Val): Expr => {
    switch (v.v) {
      case "var": return variable(v.of);
      case "part": throw new Error(`bend-bridge: \`${v.field}\` is read in ${written.name} from a value that is still whole`);
      case "closed": return v.expr;
      case "ctor": return { t: "ctor", ctor: v.ctor, args: v.args.map(expr) };
      case "def": return calling(v.fn, ...v.args.map(expr));
      case "run": return calling(calledName(v), ...argsOf(v));
    }
  };

  const goesOnBy = ({ fun, again }: Run): Var | undefined => (again && parts.passesNext(fun) ? fun.rounds?.next : undefined);
  const calledName = (run: Run): string => {
    const next = goesOnBy(run);
    return next ? nameOf(next) : defNameOf(run.fun);
  };
  const argsOf = (run: Run): readonly Expr[] => {
    const { fun, args, open } = run;
    return (goesOnBy(run) ? parts.carried(fun) : paramsOf(fun)).flatMap((x) => {
      const arg = args.get(x);
      if (arg) return [expr(arg)];
      if (x === fun.rounds?.unit) return [UNIT];
      return fun.last.includes(x) ? [] : [expr(wholeOf(x, open ?? NOTHING_OPEN))];
    });
  };

  /** The rest of the rounds of `fun`, as its own body is given them. */
  const restOf = (fun: Fun): Expr => calling(defNameOf(fun), ...(fun.rounds?.shrinks ?? []).map((x) => { const to = fun.rounds?.onward.get(x); return to ? expr(to) : variable(x); }));

  /** The code of `fun`, where every def it calls has its name. */
  const tailOf = (code: Ordered, owner: Fun): Tail => {
    switch (code.c) {
      case "give": return expr(code.value);
      case "match": return {
        t: "match", on: nameOf(code.on), arms: code.arms.map(({ ctor, binds, body }) => ({ ctor, binds: binds.map(nameOf), body: tailOf(body, owner) })),
        ...(code.rest && { rest: tailOf(code.rest, owner) }),
      };
      case "first": return tailOf(code.inner, owner);
      case "in": {
        const { fun, open } = code;
        const end = endCalls.get(fun);
        if (end) return end;
        if (!defNames.has(fun)) return tailOf(codeOf(fun), owner);
        return calling(defNameOf(fun), ...paramsOf(fun).map((x) => (x === owner.rounds?.next ? restOf(owner) : expr(wholeOf(x, open)))));
      }
    }
  };
  const codeOf = (fun: Fun): Ordered => {
    const code = placed.get(fun)?.body;
    if (!code) throw new Error(`bend-bridge: a function of ${written.name} has no code`);
    return code;
  };

  /** The marks the proof search reads: what a def matches first, and what is different from round to round. */
  const marksOf = (fun: Fun, body: Tail): Pick<BendDef, "matches" | "changes"> => {
    const changes = changedIn(fun);
    return { ...(isMatch(body) && paramsOf(fun).some((x) => nameOf(x) === body.on) && { matches: body.on }), ...(changes.length > 0 && { changes }) };
  };
  const changedIn = (fun: Fun): readonly string[] => {
    const own = new Set<Var>(fun.rounds?.shrinks);
    const runs = againIn.get(fun) ?? [];
    for (const { args } of runs) for (const [x, arg] of args) if (!(arg.v === "var" && arg.of === x)) own.add(x);
    return runs.length > 0 ? paramsOf(fun).filter((x) => own.has(x)).map(nameOf) : [];
  };

  /** Each run of a function from inside it, by the function. */
  const againIn = new Map<Fun, Run[]>();
  const noteRuns = (v: Val): void => {
    if (v.v === "ctor" || v.v === "def") v.args.forEach(noteRuns);
    if (v.v !== "run") return;
    if (v.again) againIn.set(v.fun, [...(againIn.get(v.fun) ?? []), v]);
    for (const arg of v.args.values()) noteRuns(arg);
  };
  const noteCode = (code: Ordered): void => {
    if (code.c === "give") noteRuns(code.value);
    if (code.c === "first") noteCode(code.inner);
    if (code.c !== "match") return;
    for (const arm of code.arms) noteCode(arm.body);
    if (code.rest) noteCode(code.rest);
  };
  for (const { body } of placed.values()) noteCode(body);

  const freeName = (fun: Fun): string => {
    const base = `${written.name}.${fun.role}_${nameOn(fun.on, names)}`;
    let name = base;
    for (let i = 2; defs.has(name); i++) name = `${base}${i}`;
    return name;
  };

  /** Writes the def of `fun`, whose code is `body`. */
  const write = (fun: Fun, name: string, body: Tail): void => {
    const params = paramsOf(fun).map((x) => ({ name: nameOf(x), type: typeText(x) }));
    const less = paramsOf(fun).find((x) => nexts.get(x)?.rounds?.counts);
    if (less && timesNeeded(body, nameOf(less)) > 1) refuse(needsOf(fun), `${COUNTED_RULE}: here one path calls it more than once, so keep what it returns in a local`);
    defs.set(name, {
      doc: fun === root ? written.doc : (fun.doc ?? (isLifted(fun.role) ? [roleDoc(written.host, fun.role, nameOn(fun.on, names))] : [])),
      role: fun === root ? main.role : fun.role, name, params, ret: retText(fun), body, ...marksOf(fun, body),
    });
  };

  /** A test that is the same as one already written is that one. */
  const sameTest = (fun: Fun, body: Tail): string | undefined => {
    if (fun.role !== "is") return undefined;
    const [param] = paramsOf(fun);
    const doc = roleDoc(written.host, "is", nameOn(fun.on, names));
    const type = param && typeText(param);
    return [...defs.values()].find((d) => d.role === "is" && d.doc[0] === doc && d.params[0]?.type === type && d.params.length === paramsOf(fun).length && JSON.stringify(d.body) === JSON.stringify(body))?.name;
  };

  /** Writes `fun` as a def, after those it calls, unless it is written already. */
  const emit = (fun: Fun): void => {
    if (emitted.has(fun)) return;
    emitted.add(fun);
    emitInside(codeOf(fun), fun);
    if (fun.ret !== "Type" && "by" in fun.ret) emit(fun.ret.by);
    if (fun === root) return write(fun, written.name, tailOf(codeOf(fun), fun));
    if (fun.role === "is") {
      const body = tailOf(codeOf(fun), fun);
      const same = sameTest(fun, body);
      if (same !== undefined) {
        defNames.set(fun, same);
        return;
      }
    }
    const name = freeName(fun);
    defNames.set(fun, name);
    const body = tailOf(codeOf(fun), fun);
    write(fun, name, body);
  };

  /** Writes what the end of a round of `owner` calls. It is a def of its own where it reads what is carried more than once: its def is passed as a value, and Bend takes only one that uses each parameter at most once. */
  const emitEnds = (fun: Fun, owner: Fun): void => {
    if (emitted.has(fun)) return;
    emitted.add(fun);
    const code = codeOf(fun);
    emitInside(code, owner);
    const body = tailOf(code, owner);
    const carried = parts.carried(owner);
    const isOften = parts.passesNext(owner) && carried.some((x) => x !== owner.rounds?.unit && usesOf(body, nameOf(x)) > 1);
    // A loop beside other lists has its end in more than one arm.
    const isRepeated = isMatch(body) && (owner.rounds?.shrinks.filter((x) => x.hidden).length ?? 0) > 1;
    if (!isOften && !isRepeated) return;
    const name = freeName(fun);
    defNames.set(fun, name);
    write(fun, name, body);
    endCalls.set(fun, calling(name, ...paramsOf(fun).map(variable)));
  };

  const emitInside = (code: Ordered, owner: Fun): void => {
    switch (code.c) {
      case "give": return emitRuns(code.value);
      case "match": {
        for (const arm of code.arms) emitInside(arm.body, owner);
        if (code.rest) emitInside(code.rest, owner);
        return;
      }
      case "first": {
        emit(code.fun);
        return emitInside(code.inner, owner);
      }
      case "in": {
        if (code.fun !== owner.rounds?.body) return emitEnds(code.fun, owner);
        return parts.passesNext(owner) ? emit(code.fun) : emitInside(codeOf(code.fun), owner);
      }
    }
  };
  /** Writes what `v` runs: a function comes before those that compute what it is given. */
  const emitRuns = (v: Val): void => {
    if (v.v === "ctor" || v.v === "def") return v.args.forEach(emitRuns);
    if (v.v !== "run") return;
    if (!v.again) emit(v.fun);
    for (const arg of v.args.values()) emitRuns(arg);
  };

  for (const caller of root.rounds ? [] : parts.callers(root)) {
    refuse(needsOf(caller), written.why === undefined ? "branch on the parameters in the order they are declared, and make the recursive call inside the last branch" : `${COUNTED_RULE}: ${written.why}`);
  }
  emit(root);
  return [...defs.values()];
};
