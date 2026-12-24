/**
 * What a test says of the value it tests, for what is read after it: an optional value is present there, or a union's, or one of several plain values, is one of some cases. A value it opens goes by a name of its own.
 *
 * @module
 */
import type { Node } from "typescript/ast";
import { innerOf, tagsOf } from "@bend-bridge/core";
import type { K, Value, Where } from "@bend-bridge/core";
import { whereTold } from "./affixes.ts";
import { type Context, declOf, eitherIn, heldAs, hold, nameFor, type Operand, type Scope, type Trial } from "./context.ts";
import type { Openable } from "./optional.ts";

/** Whether `a` and `b` read the same variable, or the same field, item or value by key of one, by a path of any length. */
export const sameRead = (a: Value, b: Value): boolean => {
  if (a.v === "field" && b.v === "field") return a.field === b.field && sameRead(a.of, b.of);
  if (a.v === "item" && b.v === "item") return a.index === b.index && sameRead(a.of, b.of);
  if (a.v === "at" && b.v === "at") return sameRead(a.list, b.list) && sameRead(a.index, b.index);
  if (a.v === "lookup" && b.v === "lookup") return sameRead(a.map, b.map) && sameRead(a.key, b.key);
  if (a.v === "lit" && b.v === "lit") return a.value === b.value;
  // A literal of a set of them, such as "owner" for a role.
  if (a.v === "make" && b.v === "make") return a.tag === b.tag && a.fields.size === 0 && b.fields.size === 0;
  return a.v === "var" && b.v === "var" && a.name === b.name;
};

/** Whether reading `v` again computes nothing: it is a literal, or {@link sameRead} can follow what it reads. */
export const isRead = (v: Value): boolean => sameRead(v, v);

/** Whether not computing `v` can't be told from computing it: it is written out, {@link isRead}, or put together from such values. Anything else can throw, or be refused for what it calculates. */
export const isInert = (v: Value): boolean => {
  if (v.v === "some" || v.v === "wrap") return isInert(v.value);
  if (v.v === "list" || v.v === "tuple") return v.items.every(isInert);
  if (v.v === "make") return [...v.fields.values()].every(isInert);
  return v.v === "none" || isRead(v);
};

/**
 * What `gives` makes of `read`, which it may read more than once, only on some paths, or never: `read` itself where that {@link isRead}, and else a name for it, so that what is at `at`
 * computes it once, whatever `gives` makes of it. JavaScript computes an operand before what uses it, and one that throws does so even where nothing reads it.
 * The one owner of a local inside an expression, so a reader that drops, repeats or postpones an operand reads it by this.
 */
export const readOnce = async (at: Where, read: Operand, scope: Scope, gives: (once: Operand, inside: Scope) => Promise<Value | undefined> | Value | undefined, written = nameFor(innerOf(read.k))): Promise<Value | undefined> => {
  const { value, k } = read;
  if (isRead(value)) return gives(read, scope);
  const { name, scope: inside } = hold(scope, written, { k, by: "const" });
  const body = await gives({ value: { v: "var", name, at }, k }, inside);
  return body && { v: "bind", name, k, value, body, at };
};

/** Whether `a` and `b` are one value: a name in a callback's pattern is the same one wherever it is written, and any other is one by what it reads. */
const isOne = (a: Value, b: Value): boolean => a === b || sameRead(a, b);

/** `read` as it is in `scope`: the name it was last opened as, where a `?:`, `?.`, `&&` or `||` around it tests it, or the variable that holds it. */
export const openedIn = (scope: Scope, read: Value): Value => {
  const known = scope.opened.find(({ of }) => isOne(of, read)) ?? scope.firsts.find((first) => isOne(first.read, read));
  return known ? openedIn(scope, { v: "var", name: known.name, at: read.at }) : read;
};

/** The first test around `scope` of the value `of` that is read as if it said nothing. */
export const trialOf = (scope: Scope, of: Value): Trial | undefined => scope.trials.find((trial) => isOne(trial.of, of));

/** Which of several plain values variable `name` can still be; undefined where nothing says, or only whether it is present. */
export const plainsLeft = (scope: Scope, name: string): ReadonlySet<string> | undefined => {
  const left = scope.left.get(name)?.tags;
  return left?.has("some") || left?.has("none") ? undefined : left;
};

/** The cases that value `of`, a union's or one of several plain ones, could be where it was tested, or can be where that test opened it or a branch on it leaves them; undefined where no test says. */
export const casesKnown = (scope: Scope, of: Value): ReadonlySet<string> | undefined => {
  if (of.v !== "var") return undefined;
  const { name } = of;
  return scope.opened.find((known) => known.name === name)?.cases ?? scope.tested.get(name) ?? plainsLeft(scope, name);
};

/** `read` where its place uses it ({@link openedIn}). One of several plain values that a test around it tells apart stops the read, and the test is read again. */
export const usedIn = (cx: Context, scope: Scope, read: Value): Value | undefined => {
  const here = openedIn(scope, read);
  const trial = trialOf(scope, here);
  if (!trial || !eitherIn(cx, trial.k)) return here;
  trial.needed = true;
  return undefined;
};

/** Give back what is in `notes` now, when it is called. */
const restoring = <Key, Held>(notes: Map<Key, Held>): (() => void) => {
  const before = [...notes];
  return () => {
    notes.clear();
    for (const [key, held] of before) notes.set(key, held);
  };
};

/**
 * What `read` makes where nothing is known of the case of `tested`. `needed` is whether it reads a field that only some of the cases have, or uses one of several plain values.
 * Then it stops there with nothing reported, every name it took is free again, and the caller reads it again with the value opened.
 */
export const readUntold = async <Read>(scope: Scope, tested: Omit<Trial, "needed">, read: (inside: Scope) => Promise<Read | undefined>): Promise<{ readonly needed: boolean; readonly made: Read | undefined }> => {
  const trial: Trial = { ...tested, needed: false };
  const restore = [restoring(scope.given), restoring(scope.used), restoring(scope.tested)];
  const made = await read({ ...scope, trials: [...scope.trials, trial] });
  if (trial.needed) for (const giveBack of restore) giveBack();
  return { needed: trial.needed, made };
};

/** A name for `of` once it is opened as a `k`, and the scope where every read of `of` is that name: the value `of` is there, known to be one of `cases` when it is a union's or one of several plain values. */
const openedAs = (cx: Context, scope: Scope, of: Value, k: K): { readonly name: string; readonly inside: (cases?: ReadonlySet<string>) => Scope } => {
  const { name, scope: held } = hold(scope, nameFor(k), { k, by: "const" });
  return { name, inside: (cases) => ({ ...held, locals: new Map(held.locals).set(name, { k: cases ? heldAs(cx, k, cases) : k, by: "const" }), opened: [...scope.opened, { of, name, cases }] }) };
};

/** What `e` gives where `of` is present, and where it is absent. `arms` reads both, given the inner value of `of` and the scope where every read of `of` is that value. */
export const whenPresent = async (cx: Context, e: Node, of: Openable, scope: Scope, arms: (inner: Operand, inside: Scope) => Promise<{ readonly some: Value; readonly none: Value } | undefined>): Promise<Extract<Value, { v: "when" }> | undefined> => {
  const { inner: k } = of.k;
  const at = cx.where(e);
  const { name, inside } = openedAs(cx, scope, of.value, k);
  const read = await arms({ value: { v: "var", name, at }, k }, inside());
  return read && { v: "when", of: of.value, name, ...read, at };
};

type Cases = Extract<Value, { v: "cases" }>;

/** The value that `e` chooses by the case of the union value `of`, which goes by `name` in each one. */
const chosenByCase = (cx: Context, e: Node, { value: on, k: type }: Operand, name: string, { arms, otherwise }: Pick<Cases, "arms" | "otherwise">): Cases => ({ v: "cases", on, name, type, arms, otherwise, at: cx.where(e) });

/** The tag of `of`, a union's value or one of a set of string literals, which `e` reads, as text of type `k`: the literal of the case that `of` is. */
export const tagWritten = (cx: Context, e: Node, of: Operand, k: K, scope: Scope): Value | undefined => {
  const arms = tagsOf(of.k, cx.decls).map((tag) => ({ tags: [tag], value: { v: "lit", k, value: tag, at: cx.where(e) } as const }));
  const last = arms.pop();
  return last && chosenByCase(cx, e, of, openedAs(cx, scope, of.value, of.k).name, { arms, otherwise: last.value });
};

/** The two sides of a condition: what goes where it is true, and where it is false. */
type BySide<Side> = { readonly yes: Side; readonly no: Side };

/** How the sides of a condition are read: `read` reads them, each in its scope, `values` are what they give, and `only` is the one side that is read when the other is fixed. */
type Reading<Read> = {
  readonly read: (within: BySide<Scope>) => Promise<Read | undefined>;
  readonly values: (made: Read) => BySide<Value>;
  readonly only?: keyof BySide<Value>;
};

/** What the sides of a condition make: the one value `chosen` between them by opening what the condition tests, or, where that isn't needed, the sides `apart`. */
type Told<Read> = { readonly chosen: Value } | { readonly apart: Read };

/** The one tag test that `cond` is, and whether `cond` is true where the test `holds`; undefined for any other condition. */
const testIn = (cond: Value): { readonly test: Extract<Value, { v: "is" }>; readonly holds: boolean } | undefined => {
  if (cond.v === "is") return { test: cond, holds: true };
  const [negated] = cond.v === "op" && cond.op === "bool.not" ? cond.args : [];
  const inner = negated && testIn(negated);
  return inner && { ...inner, holds: !inner.holds };
};

/** The sides of `cond`, which `e` writes, each read where what `cond` tests is known. A string is known to start or end with what it was tested for. An optional value is opened in the side where it is present, a union's only when a side reads a field that some of its cases lack, and one of several plain values only when a side uses it. */
export const toldBy = async <Read>(cx: Context, e: Node, cond: Value, scope: Scope, { read: readSides, values, only }: Reading<Read>): Promise<Told<Read> | undefined> => {
  const read = ({ yes, no }: BySide<Scope>): Promise<Read | undefined> => readSides({ yes: whereTold(yes, cond, true), no: whereTold(no, cond, false) });
  const apart = async (inside: Scope): Promise<Told<Read> | undefined> => {
    const made = await read({ yes: inside, no: inside });
    return made && { apart: made };
  };
  const found = testIn(cond);
  if (!found) return apart(scope);
  const { test: { of, type: k, tags }, holds } = found;
  if (k.k === "maybe") {
    const present = tags.includes("some") ? "yes" : "no";
    if (!holds || (only && only !== present)) return apart(scope);
    const chosen = await whenPresent(cx, e, { value: of, k }, scope, async (_, inside) => {
      const made = await read({ yes: scope, no: scope, [present]: inside });
      const sides = made && values(made);
      return sides && { some: sides[present], none: sides[present === "yes" ? "no" : "yes"] };
    });
    return chosen && { chosen };
  }
  if (declOf(cx, k)?.kind !== "union" && !eitherIn(cx, k)) return apart(scope);
  const cases = casesKnown(scope, of) ?? new Set(tagsOf(k, cx.decls));
  const untold = await readUntold(scope, { of, k, cases }, apart);
  if (!untold.needed) return untold.made;
  const { name, inside } = openedAs(cx, scope, of, k);
  const listed = inside(new Set([...cases].filter((tag) => tags.includes(tag))));
  const others = inside(new Set([...cases].filter((tag) => !tags.includes(tag))));
  const made = await read(holds ? { yes: listed, no: others } : { yes: others, no: listed });
  const sides = made && values(made);
  if (!sides) return undefined;
  const [value, otherwise] = holds ? [sides.yes, sides.no] : [sides.no, sides.yes];
  return { chosen: chosenByCase(cx, e, { value: of, k }, name, { arms: [{ tags, value }], otherwise }) };
};
