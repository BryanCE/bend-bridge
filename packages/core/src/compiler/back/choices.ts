/**
 * Choices by the case of a value.
 *
 * Bend opens only a variable. So a choice by a computed value is a function that takes that value first, and so is each choice inside a value, since Bend matches only where a
 * def returns.
 *
 * @module
 */
import type { LiftedRole } from "../../bend-term.ts";
import { innerOf } from "../../host-ir.ts";
import type { K } from "../../ir.ts";
import { type Binder, type Exp, sourceOf, type Term } from "../block.ts";
import { bindIn, casesIn } from "../type-of.ts";
import { type Code, type CodeArm, funOf, give, run, type Val, type Var } from "./code.ts";
import { baseCall, bound, type Cx, functionOf, readNames, standing } from "./context.ts";
import { copyOf, isPlain } from "./copies.ts";

type Of<T extends Term["t"]> = Extract<Term, { t: T }>;

/** The `match` that `t` starts with, before which it computes nothing. */
export const headOf = (t: Term): Of<"match"> | undefined => (t.t === "match" ? t : t.t === "block" ? headOf(t.start) : undefined);

/** What `t` falls back to, where it is `a ?? b`: it gives what an optional holds, or another value that costs nothing. `ret` is the type it gives. */
const fallsBackTo = (t: Term, ret: K): Exp | undefined => {
  if (t.t !== "match" || t.type.k !== "maybe" || t.dead.length > 0) return undefined;
  const [none, some] = ["none", "some"].map((tag) => t.arms.find((arm) => arm.tag === tag));
  if (none?.body.t !== "return" || some?.body.t !== "return" || !isPlain(none.body.value)) return undefined;
  const { value } = some.body;
  const isOptional = ret.k === "maybe";
  const held = isOptional && value.e === "some" ? value.value : value;
  const isHeld = held.e === "name" && held.name === some.as?.name && (!isOptional || value.e === "some");
  const isWhole = isOptional && value.e === "name" && t.on.e === "name" && value.name === t.on.name;
  return isHeld || isWhole ? none.body.value : undefined;
};

/** Whether `e` is a call of Base's def for `a ?? b`. */
export const isFallback = (e: Extract<Exp, { e: "do" }>): boolean => fallsBackTo(e.body, e.type) !== undefined;

/** The call of that def, where `t` is one. `by` is the value it falls back from. */
const fallback = (cx: Cx, t: Term, by = t.t === "match" ? t.on : undefined): Val | undefined => {
  const other = fallsBackTo(t, cx.ret);
  return by && other && baseCall(cx, cx.ret.k === "maybe" ? "Maybe.or" : "Maybe.default", innerOf(cx.ret), cx.value(cx, by), cx.value(cx, other));
};

/** Whether `t` only tells whether a value is one of some cases. */
const isTest = (t: Of<"match">): boolean => t.type.k !== "bool" && t.arms.every(({ body }) => body.t === "return" && body.value.e === "lit" && typeof body.value.value === "boolean");

/** What the function for the choice `t` is for: `inValue` says it is part of a value. */
const roleOf = (t: Of<"match">, inValue: boolean): LiftedRole => {
  if (t.type.k === "bool") return inValue ? "pick" : "if";
  if (isTest(t)) return "is";
  return t.type.k === "maybe" ? "when" : "cases";
};

/** A choice to make in a function of its own: `whole` starts with `head`, and is by the value `by`. `known` is told which variable has that there. */
type Choice = { readonly whole: Term; readonly head: Of<"match">; readonly by: Exp; readonly inValue: boolean; readonly cases?: readonly string[] | undefined; readonly known: (tested: Var) => void };

/** Runs a choice in a function that takes the value it is by first. */
const chosen = (cx: Cx, { whole, head, by, inValue, cases, known }: Choice): Val => {
  const role = roleOf(head, inValue);
  const reads = readNames(cx, by);
  const tested: Var = { hint: `${role}_${reads}`, type: head.type, ...(cases && { cases }) };
  known(tested);
  const fun = functionOf(cx, { role, on: reads, front: [tested], ret: cx.ret, at: head.at }, () => cx.code(cx, whole));
  return run(fun, [[tested, cx.value(cx, by)]]);
};

/** Runs `whole`, a choice by a value that has no variable. */
const chosenByValue = (cx: Cx, whole: Term, head: Of<"match">, inValue: boolean): Val =>
  chosen(cx, { whole, head, by: head.on, inValue, known: (tested) => { cx.heads.set(head, tested); } });

/** `t`, a choice or a block that starts with one, where the value it is by has no variable yet; undefined where Bend can open it as it is. */
export const computedChoice = (cx: Cx, t: Term): Code | undefined => {
  const head = headOf(t);
  if (!head) return undefined;
  const value = cx.heads.has(head) ? undefined : fallback(cx, t);
  if (value) return give(value);
  return head.on.e === "name" || cx.heads.has(head) ? undefined : give(chosenByValue(cx, t, head, false));
};

/** The variable that `t` matches. */
export const matchedBy = (cx: Cx, t: Of<"match">): Var | undefined => cx.heads.get(t) ?? (t.on.e === "name" ? cx.vars.get(t.on.name) : undefined);

/** The code of a `match` on `on`. An arm that `isRest` holds for goes with all others like it, as `rest`. */
export const matchCode = (cx: Cx, t: Of<"match">, on: Var, isRest: (body: Term) => boolean, rest: (() => Code) | undefined): Code => {
  const arms = [...casesIn(t.type, cx.module.types).values()].flatMap((c): readonly CodeArm[] => {
    const arm = t.arms.find((x) => x.tag === c.tag);
    if (!arm) return rest ? [] : [{ c, body: give(standing(cx.module, cx.ret, t.at)) }];
    if (rest && isRest(arm.body)) return [];
    const { as } = arm;
    if (as && !c.holds) cx.vars.set(as.name, on);
    return [{ c, ...(as && c.holds && { as: bound(cx, as, { whole: on }) }), body: cx.code(cx, arm.body) }];
  });
  const others = rest?.();
  return arms.length === 0 && others ? others : { c: "match", on, arms, ...(others && { rest: others }) };
};

/** Runs `whole`, a choice inside a value. What it is by is read as the function takes it, even where that is a variable already. */
const chosenInValue = (cx: Cx, whole: Term, head: Of<"match">): Val => {
  const { on } = head;
  const binder = on.e === "name" ? cx.scope.names.get(on.name) : undefined;
  if (on.e !== "name" || !binder) return chosenByValue(cx, whole, head, true);
  const own: Binder = { ...binder, name: cx.fresh(on.name) };
  bindIn(cx.scope, [own]);
  cx.stands.set(own.name, cx.stands.get(on.name) ?? [sourceOf(on.name)]);
  // Only the one name changes, so what is bound inside keeps its own.
  const inside = copyOf(whole, new Map([[binder, { ...on, name: own.name }]]), new Map(), (name) => name);
  return chosen(cx, { whole: inside, head: headOf(inside) ?? head, by: on, inValue: true, cases: binder.cases, known: (tested) => { cx.vars.set(own.name, tested); } });
};

/** What a `do` gives. */
export const choiceValue = (outer: Cx, e: Extract<Exp, { e: "do" }>): Val => {
  const cx: Cx = { ...outer, ret: e.type };
  const { body } = e;
  if (body.t === "let") {
    const { binder, value: by, body: whole } = body;
    const head = headOf(whole);
    // The function for a choice by a local takes the local's value, so that needs no function of its own.
    if (head?.on.e === "name" && head.on.name === binder.name) return fallback(cx, whole, by) ?? chosen(cx, { whole, head, by, inValue: true, cases: binder.cases, known: (tested) => { cx.vars.set(binder.name, tested); } });
  }
  const head = headOf(body);
  if (head) return fallback(cx, body) ?? chosenInValue(cx, body, head);
  const code = cx.code(cx, body);
  if (code.c === "give") return code.value;
  const fun = funOf({ role: "let", on: "value", ret: cx.ret, at: e.at });
  cx.bodies.set(fun, code);
  return run(fun);
};
