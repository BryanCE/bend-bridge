/**
 * What the names in a function, or in a law, are bound to, and the key of each value there.
 *
 * A name never changes, so one that is bound to a value is that value wherever it is read. This is all that aliases come to: `held` and `u` are one value, by one key.
 *
 * @module
 */
import type { Case } from "../../cases.ts";
import type { K } from "../../ir.ts";
import { type Binder, boundByExp, boundByRounds, eachInside, type Exp, type Name, type Term } from "../block.ts";
import type { Types } from "../pass.ts";
import { eachValueOf, partOf, placed, type Placed } from "../places.ts";
import { casesIn } from "../type-of.ts";
import { insideKey, type Key } from "./facts.ts";

/** The value a name is bound to: `value`, or with a tag in `inside` what `value` holds where it is of that case. */
type From = { readonly value: Exp; readonly inside?: string };

/** A name with no `from` is a parameter, an item of a list, or a position. */
type Named = { readonly binder: Binder; readonly from?: From };

/** Code as this pass asks about it. */
export type Code = Placed & {
  readonly names: ReadonlyMap<Name, Named>;
  readonly keyOf: (e: Exp) => Key;
  readonly types: Types;
  /** The cases of a type that has a tag for each; none for any other type. */
  readonly casesOf: (type: K | undefined) => readonly Tagged[];
};

/** A case that has a tag. */
export type Tagged = Case & { readonly tag: string };

const isTagged = (c: Case): c is Tagged => c.tag !== undefined;

/** Every name bound in `terms`, and `params`, in the order they are bound. */
const namesIn = (terms: readonly Term[], params: readonly Binder[], casesOf: Code["casesOf"]): ReadonlyMap<Name, Named> => {
  const names = new Map<Name, Named>();
  const bind = (binders: readonly Binder[]): void => { for (const binder of binders) names.set(binder.name, { binder }); };
  bind(params);
  for (const t of terms) {
    eachValueOf(t, (e) => bind(boundByExp(e)));
    if (t.t === "let") names.set(t.binder.name, { binder: t.binder, from: { value: t.value } });
    if (t.t === "block" || t.t === "loop") bind(t.params);
    if (t.t === "loop") bind(boundByRounds(t.rounds));
    if (t.t !== "match") continue;
    for (const { tag, as } of t.arms) {
      if (!as) continue;
      const holds = casesOf(t.type).find((c) => c.tag === tag)?.holds;
      names.set(as.name, { binder: as, from: holds ? { value: t.on, inside: tag } : { value: t.on } });
    }
  }
  return names;
};

/** The one value that `body` returns, where all its other ends are a `stop`; undefined where it has two, or a loop or a block on the way. A `stop` that a path does reach is a problem of its own, so what this says needn't hold there. */
const soleReturn = (body: Term): Exp | undefined => {
  if (body.t === "return") return body.value;
  if (body.t === "let") return soleReturn(body.body);
  if (body.t !== "match") return undefined;
  const [only, another] = body.arms.filter((arm) => arm.body.t !== "stop");
  return only && !another ? soleReturn(only.body) : undefined;
};

const keysIn = (names: Code["names"]): Code["keyOf"] => {
  const byText = new Map<string, Key>();
  const byValue = new Map<Exp, Key>();
  // Short, however deep the value: a key is made of the keys of its parts, and not of their text.
  const keyFor = (text: string): Key => {
    const key = byText.get(text) ?? `#${byText.size}`;
    byText.set(text, key);
    return key;
  };
  const ofName = (name: Name): Key => {
    const from = names.get(name)?.from;
    if (!from) return keyFor(`name ${name}`);
    const key = keyOf(from.value);
    return from.inside === undefined ? key : insideKey(key, from.inside);
  };
  const made = (e: Exp): Key => {
    if (e.e === "name") return ofName(e.name);
    const sole = e.e === "do" ? soleReturn(e.body) : undefined;
    if (sole) return keyOf(sole);
    const parts: Key[] = [];
    let hasBody = false;
    eachInside(e, { exp: (part) => { parts.push(keyOf(part)); }, term: () => { hasBody = true; } });
    // Whether two bodies compute the same isn't asked, so each value with one is only itself.
    return keyFor(hasBody ? `body ${byText.size}` : `${e.e} ${partOf(e)} ${parts.join(",")}`);
  };
  const keyOf = (e: Exp): Key => {
    const before = byValue.get(e);
    if (before !== undefined) return before;
    const key = made(e);
    byValue.set(e, key);
    return key;
  };
  // In the order they are bound, so that a long chain of names isn't followed from its end.
  for (const { from } of names.values()) if (from) keyOf(from.value);
  return keyOf;
};

/** The code `roots`, which sees `params`. */
export const codeOf = (roots: readonly Term[], params: readonly Binder[], types: Types): Code => {
  const byType = new Map<K, readonly Tagged[]>();
  const casesOf = (type: K | undefined): readonly Tagged[] => {
    if (!type) return [];
    const cases = byType.get(type) ?? [...casesIn(type, types).values()].filter(isTagged);
    byType.set(type, cases);
    return cases;
  };
  const places = placed(roots);
  const names = namesIn(places.terms, params, casesOf);
  return { ...places, names, types, casesOf, keyOf: keysIn(names) };
};
