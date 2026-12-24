/**
 * The lists of answers a function read as `ChildCalls` has, gone through beside a loop's own list.
 *
 * @module
 */
import type { Expr, Tail } from "../bend-term.ts";
import { isAnswerFor } from "../child-calls.ts";
import type { DefCx } from "./defs.ts";
import { type Carried, type Scope, withLocal } from "./scope.ts";
import { LIST } from "./terms.ts";
import { fresh, typeOf, value } from "./values.ts";

/** The lists of answers in `scope` for the items of the loop that names one `item`, of those its body `reads`. */
export const answersIn = (scope: Scope, item: string, reads: (name: string) => boolean): readonly string[] => [...scope.vars.keys()].filter((name) => isAnswerFor(item, name) && reads(name));

/** `scope` without the lists of answers a loop goes through itself. */
export const withoutAnswers = (scope: Scope, answers: readonly string[]): Scope => ({ ...scope, vars: new Map([...scope.vars].filter(([host]) => !answers.includes(host))) });

/** How a loop's def goes through the lists `answers` beside its own: the parameters it takes first, one per list, and what stands for each list and its first answer. No name is one of `also`. */
export const besideItems = (cx: DefCx, answers: readonly string[], scope: Scope, also: readonly string[]) => {
  const names: string[] = [];
  const free = (hint: string): string => {
    const name = fresh(cx, hint, scope, [...also, ...names]);
    names.push(name);
    return name;
  };
  const lists = answers.map((host) => ({ host, list: free(host), answer: free("answer"), rest: free("rest") }));
  return {
    names,
    params: lists.map((x) => ({ name: x.list, type: typeOf(cx, { k: "array", item: cx.fn.ret }) })),
    /** Each list at the loop's first call. */
    lists: (at: Scope): readonly Expr[] => lists.map((x) => value(cx, { v: "var", name: x.host, at: cx.fn.at }, { k: "array", item: cx.fn.ret }, at)),
    rest: lists.map((x): Expr => ({ t: "var", name: x.rest })),
    /** The answers for the current item, as a def the body moves to takes them. */
    own: lists.map((x): Carried => ({ from: "host", host: x.host, name: x.answer, k: cx.fn.ret, type: typeOf(cx, cx.fn.ret) })),
    /** `scope` in the loop's body, where each name is the answer for the current item. */
    bound: (at: Scope): Scope => lists.reduce((inner, x) => withLocal(inner, x.host, x.answer, cx.fn.ret), at),
    /** `body` with the first answer of each list open. The lists are as long as the loop's own, so `none`, what the loop returns where no item is left, is never reached by one of them alone. */
    opened: (none: Tail, body: Tail): Tail =>
      lists.reduceRight((inner, x): Tail => ({ t: "match", on: x.list, arms: [{ ctor: LIST.empty, binds: [], body: none }, { ctor: LIST.item, binds: [x.answer, x.rest], body: inner }] }), body),
  };
};
