/**
 * A value as the host writes it, for the guards and messages of a finding.
 *
 * @module
 */
import { bodyVariables, fallsBack, sourceName, type Value } from "../host-ir.ts";
import { declOf, type K, tagLiteral } from "../ir.ts";
import { isShow, type OpName, type ShowOp } from "../ops.ts";
import { isOutcome, OUTCOME } from "../outcomes.ts";
import type { Division } from "./intervals.ts";
import { namedFor, naming, type Path, sameNumber, typeOf, type WalkCx } from "./path.ts";
import { NOTHING_OVER } from "./reach.ts";

type MethodOp = "string.starts_with" | "string.ends_with" | "string.includes" | "string.join" | "string.repeat" | "string.trim" | "string.trim_start" | "string.trim_end" | "string.split" | "string.replace_all" | "string.replace_first";

/** The method a guard spells each of these by, called on its first operand with any other. */
const METHODS: Readonly<Record<MethodOp, string>> = { "string.starts_with": "startsWith", "string.ends_with": "endsWith", "string.includes": "includes", "string.join": "join", "string.repeat": "repeat", "string.trim": "trim", "string.trim_start": "trimStart", "string.trim_end": "trimEnd", "string.split": "split", "string.replace_all": "replaceAll", "string.replace_first": "replace" };

const isMethodOp = (op: OpName): op is MethodOp => op in METHODS;

/** The operations that cut one string off an end of another. */
type CutOp = "string.drop_start" | "string.drop_end";

/** The arguments of the `slice` that a guard spells each of these by, where the string `of` has `units` to cut at that end. */
const CUTS: Readonly<Record<CutOp, (of: string, units: string) => string>> = { "string.drop_start": (_, units) => units, "string.drop_end": (of, units) => `0, ${of}.length - ${units}` };

const isCutOp = (op: OpName): op is CutOp => op in CUTS;

/** The method a guard rounds each division with. */
const ROUNDINGS: Readonly<Record<Division, string>> = { "nat.div": "Math.floor", "nat.div_ceil": "Math.ceil", "int.div_trunc": "Math.trunc", "int.div_floor": "Math.floor" };

const isDivision = (op: OpName): op is Division => op in ROUNDINGS;

/** How a guard spells each operation between its two operands. */
const SYMBOLS: Readonly<Record<Exclude<OpName, "bool.not" | Division | "int.neg" | "int.abs" | "int.from_nat" | "string.length" | "string.chars" | ShowOp | MethodOp | CutOp>, string>> = {
  "bool.and": "&&", "bool.or": "||", "string.eq": "===", "string.lt": "<",
  "nat.add": "+", "nat.sub": "-", "nat.mul": "*", "nat.mod": "%", "nat.min": "Math.min", "nat.max": "Math.max", "string.concat": "+",
  "nat.eq": "===", "nat.ne": "!==", "nat.lt": "<", "nat.le": "<=", "nat.gt": ">", "nat.ge": ">=",
  "u32.eq": "===", "u32.ne": "!==", "u32.lt": "<", "u32.le": "<=", "u32.gt": ">", "u32.ge": ">=",
  "int.add": "+", "int.sub": "-", "int.mul": "*", "int.rem": "%",
  "int.eq": "===", "int.ne": "!==", "int.lt": "<", "int.le": "<=", "int.gt": ">", "int.ge": ">=",
};

/** Whether `v` is spelled with a `?:` or a `??`, which bind looser than any operator around them. */
const isChoice = (v: Value): boolean => v.v === "pick" || v.v === "when" || v.v === "cases";

/** Whether `of`, of type `type`, is one of `tags`, as the host spells it: one comparison for each tag. */
const spelledTest = (cx: WalkCx, type: K, tags: readonly string[], of: string): string => {
  if (type.k === "maybe") {
    const { style } = type;
    // `== null` is true of both spellings of absent.
    const equals = style === "nullish" ? "=" : "==";
    const absent = style === "undefined" ? "undefined" : "null";
    return tags.map((t) => `${of} ${t === "none" ? "=" : "!"}${equals} ${absent}`).join(" || ");
  }
  const decl = declOf(type, cx.decls);
  if (decl?.kind === "either") return tags.map((t) => `typeof ${of} === ${JSON.stringify(t)}`).join(" || ");
  const tag = decl?.kind === "union" ? `${of}.${decl.tagKey}` : of;
  return tags.map((t) => `${tag} === ${type.k === "bool" ? t : JSON.stringify(decl?.kind === "union" ? tagLiteral(decl, t) : t)}`).join(" || ");
};

/** `v` as the host spells it. */
export const spelled = (cx: WalkCx, path: Path, v: Value): string => {
  const each = (x: Value): string => spelled(cx, path, x);
  const operand = (x: Value): string => {
    const same = sameNumber(x);
    if (same) return operand(same);
    const of = x.v === "var" ? namedFor(cx, x.name) : undefined;
    if (of) return operand(of);
    return isChoice(x) || x.v === "bind" || x.v === "is" || (x.v === "op" && !isDivision(x.op) && x.op !== "bool.not" && x.op !== "int.neg" && x.op !== "int.abs" && x.op !== "string.length" && x.op !== "string.chars" && !isShow(x.op)) ? `(${spelled(cx, path, x)})` : spelled(cx, path, x);
  };
  switch (v.v) {
    case "var": {
      const of = namedFor(cx, v.name);
      return of ? spelled(cx, path, of) : sourceName(v.name);
    }
    case "none": return v.k.k === "maybe" && v.k.style === "null" ? "null" : "undefined";
    case "wrap":
    case "some": return spelled(cx, path, v.value);
    // `== null` is true of both spellings of absent.
    case "when": return fallsBack(v) ? `${operand(v.of)} ?? ${operand(v.none)}` : `${operand(v.of)} == null ? ${operand(v.none)} : ${operand(v.some)}`;
    // What a call that can throw returned is written as the call.
    case "field": return v.field === OUTCOME.value && isOutcome(declOf(typeOf(cx, path, v.of), cx.decls)) ? spelled(cx, path, v.of) : `${operand(v.of)}.${v.field}`;
    case "item": return `${operand(v.of)}[${v.index}]`;
    case "bind": return spelled(cx, { ...path, names: naming(cx, path, v.name, v.value, v.k, NOTHING_OVER) }, v.body);
    case "pick": return `${operand(v.cond)} ? ${operand(v.yes)} : ${operand(v.no)}`;
    case "cases": return v.arms.reduceRight((rest, arm) => `${spelledTest(cx, v.type, arm.tags, operand(v.on))} ? ${operand(arm.value)} : ${rest}`, operand(v.otherwise));
    case "is": return spelledTest(cx, v.type, v.tags, operand(v.of));
    case "lit": return JSON.stringify(v.value);
    case "call": return `${cx.nameOf(v.fn)}(${v.args.map(each).join(", ")})`;
    case "make": return declOf(v.type, cx.decls)?.kind === "enum" ? JSON.stringify(v.tag) : "{ ... }";
    case "list":
    case "tuple": return `[${v.items.map(each).join(", ")}]`;
    case "join": return `[${v.parts.flatMap((part) => (part.v === "list" ? part.items.map(each) : [`...${spelled(cx, path, part)}`])).join(", ")}]`;
    case "over": {
      if (v.how === "count") return `${operand(v.list)}.length`;
      const given = bodyVariables(v).map((x) => x.name).join(", ");
      if (v.how === "fold") return `${operand(v.list)}.reduce((${given}) => ${spelled(cx, path, v.body)}, ${spelled(cx, path, v.init)})`;
      return `${operand(v.list)}.${v.how}((${given}) => ${spelled(cx, path, v.body)})`;
    }
    // The host compares by a number, and `body` is what that says.
    case "sort": return `[...${spelled(cx, path, v.list)}].sort(...)`;
    case "series": return `Array.from({ length: ${each(v.count)} }, (${v.index === undefined ? "" : `_, ${v.index}`}) => ${each(v.body)})`;
    case "reverse": return `[...${spelled(cx, path, v.list)}].reverse()`;
    case "flat": return `${operand(v.list)}.flat()`;
    case "at": return `${operand(v.list)}[${spelled(cx, path, v.index)}]`;
    case "slice": return `${operand(v.list)}.slice(${[v.from, ...(v.to ? [v.to] : [])].map(each).join(", ")})`;
    case "lookup": {
      const map = typeOf(cx, path, v.map);
      return map?.k === "map" && map.style === "map" ? `${operand(v.map)}.get(${each(v.key)})` : `${operand(v.map)}[${each(v.key)}]`;
    }
    case "listing": return `Object.${v.of}(${each(v.map)})`;
    case "entries":
      if (v.k.k === "map" && v.k.style === "map") return "new Map(...)";
      return v.base || v.entries.length ? "{ ... }" : "{}";
    case "op":
      if (v.op === "int.from_nat") return v.args.map(each).join("");
      if (v.op === "bool.not") return `!${v.args.map(operand).join("")}`;
      if (v.op === "int.neg") return `-${v.args.map(operand).map((x) => (x.startsWith("-") ? `(${x})` : x)).join("")}`;
      if (v.op === "int.abs") return `Math.abs(${v.args.map(each).join("")})`;
      if (v.op === "string.length") return `${v.args.map(operand).join("")}.length`;
      if (v.op === "string.chars") return `[...${v.args.map(operand).join("")}]`;
      if (isShow(v.op)) return `String(${v.args.map(each).join("")})`;
      if (isDivision(v.op)) return `${ROUNDINGS[v.op]}(${v.args.map(operand).join(" / ")})`;
      if (v.op === "nat.min" || v.op === "nat.max") return `Math.${v.op === "nat.min" ? "min" : "max"}(${v.args.map(each).join(", ")})`;
      if (isMethodOp(v.op)) return `${v.args.slice(0, 1).map(operand).join("")}.${METHODS[v.op]}(${v.args.slice(1).map(each).join(", ")})`;
      if (isCutOp(v.op)) {
        const [of = "", affix = ""] = v.args.map(operand);
        const cut = v.args[1];
        const units = cut?.v === "lit" && typeof cut.value === "string" ? `${cut.value.length}` : `${affix}.length`;
        return `${of}.slice(${CUTS[v.op](of, units)})`;
      }
      return v.args.map(operand).join(` ${SYMBOLS[v.op]} `);
  }
};

/** `v` as the host spells it beside a comparison, which binds tighter than `?:` and `??`. */
export const compared = (cx: WalkCx, path: Path, v: Value): string => {
  const same = sameNumber(v);
  if (same) return compared(cx, path, same);
  const of = v.v === "var" ? namedFor(cx, v.name) : undefined;
  if (of) return compared(cx, path, of);
  if (v.v === "bind") return compared(cx, { ...path, names: naming(cx, path, v.name, v.value, v.k, NOTHING_OVER) }, v.body);
  return isChoice(v) ? `(${spelled(cx, path, v)})` : spelled(cx, path, v);
};
