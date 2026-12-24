/**
 * The code of each kind of value that more than one form has, made from the code of what is inside it.
 *
 * @module
 */
import type { Where } from "../host-ir.ts";
import type { Decl, K } from "../ir.ts";
import type { OpName } from "../ops.ts";
import { type Code, type Run, type Slots, stuck, UNBOUND } from "./calls.ts";
import { applying, builderOf, entriesOf, fieldOf, heldAt, itemsOf } from "./values.ts";

type ListCode = Code<readonly unknown[]>;

/** The value of variable `name`, at place `slot`; with none, nothing binds it here. */
export const variableCode = (slot: number | undefined, name: string, at: Where): Code => {
  const unbound = (): never => stuck(`\`${name}\` isn't bound (${at})`);
  return slot === undefined ? unbound : (slots) => (slots[slot] === UNBOUND ? unbound() : slots[slot]);
};

/** The values of `codes`, in order. */
export const allCode = (codes: readonly Code[]): Code<unknown[]> => (slots, run) => {
  const given: unknown[] = [];
  for (const code of codes) given.push(code(slots, run));
  return given;
};

/** The value of `code` as an array; `what` names it when it isn't one. */
export const itemsCode = (code: Code, what: string, at: Where): ListCode => (slots, run) => itemsOf(code(slots, run), what, at);

export const wholeCode = (code: Code): Code<number> => (slots, run) => Number(code(slots, run));

export const fieldCode = (of: Code, field: string): Code => (slots, run) => fieldOf(of(slots, run), field);

/** The operation on all of its arguments. */
export const opCode = (op: OpName, args: readonly Code[], at: Where): Code => {
  const apply = applying(op, at);
  // Not by way of allCode: operations nest the deepest, and that would put one more call on the stack for each.
  return (slots, run) => {
    const given: unknown[] = [];
    for (const code of args) given.push(code(slots, run));
    return apply(given);
  };
};

/** A value of `decl`, built from its fields by name. */
export const makeCode = (decl: Decl, tag: string | undefined, fields: ReadonlyMap<string, Code>): Code => {
  const build = builderOf(decl, tag);
  const names = [...fields.keys()];
  const all = allCode([...fields.values()]);
  return (slots, run) => {
    const given = all(slots, run);
    return build(names.map((name, i) => [name, given[i]]));
  };
};

export const joinCode = (parts: readonly Code[], at: Where): Code => {
  const all = allCode(parts);
  return (slots, run) => all(slots, run).flatMap((part) => itemsOf(part, "a list joined to others", at));
};

/** What an `over` gives of its list, by how, its body run for the items in turn, each at place `item`, and its position at `index`. `some`, `every`, `find` and `findIndex` stop at the first item that settles them. */
export const overCode = (how: "some" | "every" | "filter" | "find" | "findIndex" | "map", list: ListCode, item: number, index: number, body: Code): Code => {
  const each = (slots: Slots, run: Run) => (x: unknown, i: number): unknown => {
    slots[item] = x;
    slots[index] = i;
    return body(slots, run);
  };
  const holds = (slots: Slots, run: Run): ((x: unknown, i: number) => boolean) => {
    const got = each(slots, run);
    return (x, i) => got(x, i) === true;
  };
  switch (how) {
    case "some": return (slots, run) => list(slots, run).some(holds(slots, run));
    case "every": return (slots, run) => list(slots, run).every(holds(slots, run));
    case "filter": return (slots, run) => list(slots, run).filter(holds(slots, run));
    case "find": return (slots, run) => list(slots, run).find(holds(slots, run));
    case "findIndex": return (slots, run) => list(slots, run).findIndex(holds(slots, run));
    case "map": return (slots, run) => list(slots, run).map(each(slots, run));
  }
};

/** The list in the order its body gives. Each item, the last one first, is put before the first item there that it goes no later than, so those the body doesn't tell apart keep their order. */
export const sortCode = (list: ListCode, first: number, second: number, body: Code): Code => (slots, run) => {
  const ordered: unknown[] = [];
  for (const x of list(slots, run).toReversed()) {
    slots[first] = x;
    const at = ordered.findIndex((y) => {
      slots[second] = y;
      return body(slots, run) === true;
    });
    ordered.splice(at < 0 ? ordered.length : at, 0, x);
  }
  return ordered;
};

/** The body for each number from 0 up to the count, which is at place `index`. */
export const seriesCode = (count: Code<number>, index: number, body: Code): Code => (slots, run) => {
  const list: unknown[] = [];
  for (let i = 0, to = count(slots, run); i < to; i++) {
    slots[index] = i;
    list.push(body(slots, run));
  }
  return list;
};

export const reverseCode = (list: ListCode): Code => (slots, run) => list(slots, run).toReversed();

export const countCode = (list: ListCode): Code => (slots, run) => list(slots, run).length;

export const flatCode = (list: ListCode, at: Where): Code => (slots, run) => list(slots, run).flatMap((part) => itemsOf(part, "an item of the list of lists", at));

/** The item at a position, absent past the end. */
export const itemCode = (list: ListCode, index: Code<number>): Code => (slots, run) => list(slots, run)[index(slots, run)];

export const sliceCode = (list: ListCode, from: Code<number>, to: Code<number> | undefined): Code => (slots, run) => list(slots, run).slice(from(slots, run), to?.(slots, run));

export const lookupCode = (map: Code, key: Code, at: Where): Code => (slots, run) => heldAt(map(slots, run), String(key(slots, run)), at);

export const listingCode = (of: "keys" | "values", map: Code, at: Where): Code => (slots, run) => {
  const entries = entriesOf(map(slots, run), at);
  return [...(of === "keys" ? entries.keys() : entries.values())];
};

/** A map of type `type`, in the shape that has in the app: `base`, or an empty one, with each of `added` set in order. */
export const entriesCode = (type: K, base: Code | undefined, added: readonly (readonly [key: Code, value: Code])[], at: Where): Code => {
  const asMap = type.k === "map" && type.style === "map";
  return (slots, run) => {
    const entries = base ? entriesOf(base(slots, run), at) : new Map<string, unknown>();
    for (const [key, x] of added) entries.set(String(key(slots, run)), x(slots, run));
    return asMap ? entries : Object.fromEntries(entries);
  };
};
