/**
 * The operations a host expression may apply, one row each: its types, the Bend def that computes
 * it, and the same operation on host values. A frontend picks the op; an op with no row is refused.
 * The arithmetic rows do not clamp or check. Where JavaScript and Bend differ (a negative `Nat` difference,
 * a zero divisor, a result past 2^53 - 1), `js` gives JavaScript's answer, and ranges.ts refuses those inputs.
 *
 * @module
 */
import { INT_ALIAS } from "./emit-bend.ts";
import { TRANSLATION_ALIASES } from "./emit-translation.ts";
import type { K } from "./ir.ts";

export type OpName =
  | "bool.not" | "bool.and" | "bool.or"
  | "nat.add" | "nat.sub" | "nat.mul" | "nat.div" | "nat.div_ceil" | "nat.mod"
  | "nat.min" | "nat.max"
  | "nat.eq" | "nat.ne" | "nat.lt" | "nat.le" | "nat.gt" | "nat.ge"
  | "u32.eq" | "u32.ne" | "u32.lt" | "u32.le" | "u32.gt" | "u32.ge"
  | "int.add" | "int.sub" | "int.mul" | "int.div_trunc" | "int.div_floor" | "int.rem" | "int.neg" | "int.abs" | "int.from_nat"
  | "int.eq" | "int.ne" | "int.lt" | "int.le" | "int.gt" | "int.ge"
  | "nat.show" | "u32.show" | "int.show"
  | "string.eq" | "string.lt" | "string.concat" | "string.join" | "string.repeat"
  | "string.starts_with" | "string.ends_with" | "string.includes"
  | "string.trim" | "string.trim_start" | "string.trim_end" | "string.drop_start" | "string.drop_end" | "string.split" | "string.length"
  | "string.replace_all" | "string.replace_first" | "string.chars";

/** An op that writes a number as text. */
export type ShowOp = Extract<OpName, `${string}.show`>;
export const isShow = (op: OpName): op is ShowOp => op.endsWith(".show");

export type Op = {
  readonly args: readonly K[];
  readonly ret: K;
  /** The def that computes it, as generated Bend names it: one of Base's, one of int.bend's under {@link INT_ALIAS}, or one of another library's under its alias in {@link TRANSLATION_ALIASES}. */
  readonly bend: string;
  /** The same operation on host values: booleans, strings, whole numbers for `Nat`, `U32` and `Int`, and arrays. */
  readonly js: (...args: readonly unknown[]) => unknown;
};

const BOOL: K = { k: "bool" };
const STRING: K = { k: "string" };
/** The type of a position `at` and `slice` read, of a list's length, and of a loop's count. */
export const NAT: K = { k: "num", bend: "Nat" };
const U32: K = { k: "num", bend: "U32" };
/** The type of the position a `findIndex` gives, which is -1 where nothing matches. */
export const INT: K = { k: "num", bend: "Int" };

const connective = (bend: string, js: (a: boolean, b: boolean) => boolean): Op => ({ args: [BOOL, BOOL], ret: BOOL, bend, js: (a, b) => js(a === true, b === true) });

type Ordering = (a: number, b: number) => boolean;
const eq: Ordering = (a, b) => a === b;
const ne: Ordering = (a, b) => a !== b;
const lt: Ordering = (a, b) => a < b;
const le: Ordering = (a, b) => a <= b;
const gt: Ordering = (a, b) => a > b;
const ge: Ordering = (a, b) => a >= b;

const comparison = (on: K, bend: string, js: Ordering): Op => ({ args: [on, on], ret: BOOL, bend, js: (a, b) => js(Number(a), Number(b)) });

const arithmetic = (on: K, bend: string, js: (a: number, b: number) => number): Op => ({ args: [on, on], ret: on, bend, js: (a, b) => js(Number(a), Number(b)) });

/** A number as text, as `String(n)` writes it: its digits, after a `-` when it is below 0. */
const show = (on: K, bend: string): Op => ({ args: [on], ret: STRING, bend, js: (n) => String(Number(n)) });

/**
 * Whether a string starts with, ends with or holds another. JavaScript compares UTF-16 units and Bend compares characters. The
 * answers are the same for well-formed strings, since none starts or ends in half a character.
 */
const stringTest = (bend: string, js: (s: string, sought: string) => boolean): Op => ({ args: [STRING, STRING], ret: BOOL, bend, js: (s, sought) => js(String(s), String(sought)) });

/** A string without the white space at one end or both. string.bend's defs drop all that JavaScript calls white space, and Base's only the ASCII part of it. */
const trimming = (def: string, js: (s: string) => string): Op => ({ args: [STRING], ret: STRING, bend: `${TRANSLATION_ALIASES.strings}.${def}`, js: (s) => js(String(s)) });

/** A string without `affix` at one end, and the string itself where that isn't there. JavaScript cuts UTF-16 units and Bend characters, and what is cut is the whole of `affix`, so both leave the same. */
const dropping = (def: string, js: (s: string, affix: string) => string): Op => ({ args: [STRING, STRING], ret: STRING, bend: `${TRANSLATION_ALIASES.strings}.${def}`, js: (s, affix) => js(String(s), String(affix)) });

/** A string with `to` in place of the `from` in it. `to` is given as a function, since JavaScript reads `$&` and its kin in a text. */
const replacing = (def: string, js: (s: string, from: string, to: () => string) => string): Op => ({ args: [STRING, STRING, STRING], ret: STRING, bend: `${TRANSLATION_ALIASES.strings}.${def}`, js: (s, from, to) => js(String(s), String(from), () => String(to)) });

export const OPS: Readonly<Record<OpName, Op>> = {
  "bool.not": { args: [BOOL], ret: BOOL, bend: "Bool.not", js: (a) => a !== true },
  "bool.and": connective("Bool.and", (a, b) => a && b),
  "bool.or": connective("Bool.or", (a, b) => a || b),
  "nat.add": arithmetic(NAT, "Nat.add", (a, b) => a + b),
  "nat.sub": arithmetic(NAT, "Nat.sub", (a, b) => a - b),
  "nat.mul": arithmetic(NAT, "Nat.mul", (a, b) => a * b),
  "nat.div": arithmetic(NAT, "Nat.div", (a, b) => Math.floor(a / b)),
  "nat.div_ceil": arithmetic(NAT, `${TRANSLATION_ALIASES.lemmas}.Nat.div_ceil`, (a, b) => Math.ceil(a / b)),
  "nat.mod": arithmetic(NAT, "Nat.mod", (a, b) => a % b),
  "nat.min": arithmetic(NAT, "Nat.min", Math.min),
  "nat.max": arithmetic(NAT, "Nat.max", Math.max),
  "nat.eq": comparison(NAT, "Nat.is_eq", eq),
  "nat.ne": comparison(NAT, "Nat.is_ne", ne),
  "nat.lt": comparison(NAT, "Nat.is_lt", lt),
  "nat.le": comparison(NAT, "Nat.is_le", le),
  "nat.gt": comparison(NAT, "Nat.is_gt", gt),
  "nat.ge": comparison(NAT, "Nat.is_ge", ge),
  "u32.eq": comparison(U32, "U32.is_eq", eq),
  "u32.ne": comparison(U32, "U32.is_ne", ne),
  "u32.lt": comparison(U32, "U32.is_lt", lt),
  "u32.le": comparison(U32, "U32.is_le", le),
  "u32.gt": comparison(U32, "U32.is_gt", gt),
  "u32.ge": comparison(U32, "U32.is_ge", ge),
  "int.add": arithmetic(INT, `${INT_ALIAS}.Int.add`, (a, b) => a + b),
  "int.sub": arithmetic(INT, `${INT_ALIAS}.Int.sub`, (a, b) => a - b),
  "int.mul": arithmetic(INT, `${INT_ALIAS}.Int.mul`, (a, b) => a * b),
  // A 0 with a negative side is -0 in JavaScript, which `===`, `<` and `String` all tell as 0.
  "int.div_trunc": arithmetic(INT, `${INT_ALIAS}.Int.div_trunc`, (a, b) => Math.trunc(a / b)),
  "int.div_floor": arithmetic(INT, `${INT_ALIAS}.Int.div_floor`, (a, b) => Math.floor(a / b)),
  "int.rem": arithmetic(INT, `${INT_ALIAS}.Int.rem`, (a, b) => a % b),
  "int.neg": { args: [INT], ret: INT, bend: `${INT_ALIAS}.Int.neg`, js: (a) => -Number(a) },
  "int.abs": { args: [INT], ret: INT, bend: `${INT_ALIAS}.Int.abs`, js: (a) => Math.abs(Number(a)) },
  "int.from_nat": { args: [NAT], ret: INT, bend: `${INT_ALIAS}.Int.from_nat`, js: (a) => Number(a) },
  "int.eq": comparison(INT, `${INT_ALIAS}.Int.is_eq`, eq),
  "int.ne": comparison(INT, `${INT_ALIAS}.Int.is_ne`, ne),
  "int.lt": comparison(INT, `${INT_ALIAS}.Int.is_lt`, lt),
  "int.le": comparison(INT, `${INT_ALIAS}.Int.is_le`, le),
  "int.gt": comparison(INT, `${INT_ALIAS}.Int.is_gt`, gt),
  "int.ge": comparison(INT, `${INT_ALIAS}.Int.is_ge`, ge),
  "nat.show": show(NAT, "Nat.show"),
  "u32.show": show(U32, "U32.show"),
  "int.show": show(INT, `${INT_ALIAS}.Int.show`),
  "string.eq": { args: [STRING, STRING], ret: BOOL, bend: "String.eq", js: (a, b) => a === b },
  // By UTF-16 units in both, where Base's String.is_lt goes by characters: the two orders differ past U+FFFF.
  "string.lt": { args: [STRING, STRING], ret: BOOL, bend: `${TRANSLATION_ALIASES.strings}.String.unit_lt`, js: (a, b) => String(a) < String(b) },
  "string.concat": { args: [STRING, STRING], ret: STRING, bend: "String.append", js: (a, b) => String(a) + String(b) },
  "string.join": { args: [{ k: "array", item: STRING }, STRING], ret: STRING, bend: "String.join", js: (items, between) => (Array.isArray(items) ? items : []).join(String(between)) },
  // A count that makes a string longer than JavaScript holds throws there.
  "string.repeat": { args: [STRING, NAT], ret: STRING, bend: "String.repeat", js: (s, n) => String(s).repeat(Number(n)) },
  "string.starts_with": stringTest("String.starts_with", (s, sought) => s.startsWith(sought)),
  "string.ends_with": stringTest("String.ends_with", (s, sought) => s.endsWith(sought)),
  "string.includes": stringTest("String.contains", (s, sought) => s.includes(sought)),
  "string.trim": trimming("String.strip", (s) => s.trim()),
  "string.trim_start": trimming("String.strip_start", (s) => s.trimStart()),
  "string.trim_end": trimming("String.strip_end", (s) => s.trimEnd()),
  "string.drop_start": dropping("String.drop_start", (s, p) => (s.startsWith(p) ? s.slice(p.length) : s)),
  "string.drop_end": dropping("String.drop_end", (s, p) => (s.endsWith(p) ? s.slice(0, s.length - p.length) : s)),
  // An empty separator is the frontend's to refuse: JavaScript splits at every UTF-16 unit, and the def nowhere.
  "string.split": { args: [STRING, STRING], ret: { k: "array", item: STRING }, bend: `${TRANSLATION_ALIASES.strings}.String.split_by`, js: (s, by) => String(s).split(String(by)) },
  // Both count UTF-16 units, where Base's String.length counts characters.
  "string.length": { args: [STRING], ret: NAT, bend: `${TRANSLATION_ALIASES.strings}.String.units`, js: (s) => String(s).length },
  // An empty text to replace is the frontend's to refuse: JavaScript finds one beside every UTF-16 unit, and the def none.
  "string.replace_all": replacing("String.replace_all", (s, from, to) => s.replaceAll(from, to)),
  "string.replace_first": replacing("String.replace_first", (s, from, to) => s.replace(from, to)),
  // Both go by characters, and never leave half of one.
  "string.chars": { args: [STRING], ret: { k: "array", item: STRING }, bend: `${TRANSLATION_ALIASES.strings}.String.chars`, js: (s) => Array.from(String(s)) },
};
