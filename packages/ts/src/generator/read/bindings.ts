/**
 * What a declaration, a parameter or a loop's item binds: one name, or each name of an object or array pattern.
 *
 * @module
 */
import type { ArrayBindingPattern, BindingElement, BindingName, Identifier, ObjectBindingPattern, VariableDeclaration, VariableStatement } from "typescript/ast";
import { isArrayBindingPattern, isIdentifier, isStringLiteral } from "typescript/ast/is";
import type { K, Stmt, Value } from "@bend-bridge/core";
import { itemNamed } from "./arrays.ts";
import { bind, type Context, declOf, fieldsOfCase, hold, kindName, type Local, nameFor, NAT, type Operand, type Refusal, refuseForm, type Run, type Scope } from "./context.ts";
import { newSetIn, setNamed, setStarted } from "./sets.ts";
import { declaredBy } from "./syntax.ts";
import { tupleIn, tupleItem } from "./tuples.ts";

/** How to write a pattern bend-ts refuses. */
const NAME_THE_VALUE = "name the value and read its fields";

/** The field one element of an object pattern takes, and the name or the object pattern it takes it `to`; or what the element is called, when it does more than that. */
const takenBy = ({ name, propertyName, dotDotDotToken, initializer }: BindingElement): { readonly to: Identifier | ObjectBindingPattern; readonly field: string } | string => {
  if (dotDotDotToken) return "a rest pattern (`...others`)";
  if (initializer) return "a default in a pattern (`qty = 0`)";
  if (!name || isArrayBindingPattern(name)) return "an array pattern inside an object pattern";
  const key = propertyName ?? name;
  return (isIdentifier(key) || isStringLiteral(key)) ? { to: name, field: key.text } : "a computed name in a pattern";
};

/** A name a pattern binds, and what it binds it to. */
type Taken = Operand & { readonly name: Identifier };

/** What each name of an object pattern takes: a field of record `of`, or a field of one of its fields where the pattern holds another. */
const fieldsTaken = (cx: Context, pattern: ObjectBindingPattern, { value: of, k: whole }: Operand): readonly Taken[] | undefined => {
  if (declOf(cx, whole)?.kind !== "record") return cx.refuse(pattern, `a pattern takes apart a ${kindName(whole)} here, and only a record can be`, NAME_THE_VALUE);
  const fields = fieldsOfCase(cx, whole, undefined);
  const out: Taken[] = [];
  for (const element of pattern.elements) {
    const taken = takenBy(element);
    if (typeof taken === "string") return cx.refuse(element, `${taken} isn't translated yet`, NAME_THE_VALUE);
    const { to, field } = taken;
    const k = fields.get(field);
    if (!k) return cx.refuse(element, `${kindName(whole)} has no field ${field}`, "take a field the type declares");
    const value: Value = { v: "field", of, field, at: cx.where(element) };
    const inner = isIdentifier(to) ? [{ name: to, k, value }] : fieldsTaken(cx, to, { value, k });
    if (!inner) return undefined;
    out.push(...inner);
  }
  return out;
};

/** The name one element of an array pattern binds; or why the element is refused, when it does more than take an item or the rest of them. */
const itemNameIn = ({ name, initializer }: BindingElement): Identifier | Refusal => {
  if (!name) return { what: "a hole in an array pattern (`[, b]`)", fix: "read the item by its position, e.g. `const b = xs[1]`" };
  if (initializer) return { what: "a default in an array pattern (`[a = 1]`)", fix: "take the item, and write `??` with its default where you use it" };
  return isIdentifier(name) ? name : { what: "a nested pattern", fix: "name the item, test it for undefined if it can be that, and then read it" };
};

/** What `element`, which binds `name` at position `i` of an array pattern, takes; undefined when it was refused. */
type Take = (element: BindingElement, name: Identifier, i: number) => Operand | undefined | Promise<Operand | undefined>;

/** How an array pattern takes `of` apart: a tuple's item at each position, or an array's, or every item of an array from there on (`...rest`). Undefined for a value that is neither. */
const takeFrom = (cx: Context, { value: of, k }: Operand): Take | undefined => {
  const tuple = tupleIn(cx, k);
  if (tuple) return (element, name, i) => (element.dotDotDotToken ? refuseForm(cx, element, { what: "a rest in a tuple pattern (`[a, ...rest]`)", fix: "name each item of the tuple" }) : tupleItem(cx, name, of, tuple, i));
  if (k.k !== "array") return undefined;
  return (element, name, i) => {
    const at = cx.where(element);
    const from: Value = { v: "lit", k: NAT, value: i, at };
    return element.dotDotDotToken ? { value: { v: "slice", list: of, from, at }, k } : itemNamed(cx, name, { list: of, item: k.item }, from);
  };
};

/** What each name of an array pattern takes. */
const itemsTaken = async (cx: Context, pattern: ArrayBindingPattern, of: Operand): Promise<readonly Taken[] | undefined> => {
  const take = takeFrom(cx, of);
  if (!take) return cx.refuse(pattern, `an array pattern takes apart a ${kindName(of.k)} here, and only an array or a tuple can be`, NAME_THE_VALUE);
  const out: Taken[] = [];
  for (const [i, element] of pattern.elements.entries()) {
    const name = itemNameIn(element);
    if ("what" in name) return refuseForm(cx, element, name);
    const taken = await take(element, name, i);
    if (!taken) return undefined;
    out.push({ name, ...taken });
  }
  return out;
};

/** One `let` for each name a pattern binds to a part of `of`. */
const takenApart = async (cx: Context, pattern: Exclude<BindingName, Identifier>, of: Operand, by: Local["by"], scope: Scope): Promise<Run | undefined> => {
  const taken = isArrayBindingPattern(pattern) ? await itemsTaken(cx, pattern, of) : fieldsTaken(cx, pattern, of);
  if (!taken) return undefined;
  const out: Stmt[] = [];
  let here = scope;
  for (const { name, k, value } of taken) {
    const symbol = await cx.checker.getSymbolAtLocation(name);
    if (!symbol) return undefined;
    const bound = bind(here, symbol, name.text, { k, by });
    out.push({ s: "let", name: bound.name, k, value, at: value.at });
    here = bound.scope;
  }
  return { stmts: out, scope: here };
};

/** A value that arrives under one name, as a parameter or a loop's item: that name, and what a pattern written in its place binds. */
export const received = async (cx: Context, to: BindingName, k: K, by: Local["by"], scope: Scope): Promise<(Run & { readonly name: string }) | undefined> => {
  if (isIdentifier(to)) {
    const symbol = await cx.checker.getSymbolAtLocation(to);
    return symbol && { ...bind(scope, symbol, to.text, { k, by }), stmts: [] };
  }
  const held = hold(scope, nameFor(k), { k, by });
  const taken = await takenApart(cx, to, { value: { v: "var", name: held.name, at: cx.where(to) }, k }, by, held.scope);
  return taken && { ...taken, name: held.name };
};

/** What declaration `d` binds to `of`: its name, or each name of its pattern. */
const boundTo = async (cx: Context, d: VariableDeclaration, of: Operand & Pick<Local, "setOf">, by: Local["by"], scope: Scope): Promise<Run | undefined> => {
  if (!isIdentifier(d.name)) return takenApart(cx, d.name, of, by, scope);
  const symbol = await cx.checker.getSymbolAtLocation(d.name);
  if (!symbol) return undefined;
  const bound = bind(scope, symbol, d.name.text, { k: of.k, by, ...(of.setOf && { setOf: of.setOf }) });
  return { stmts: [{ s: "let", name: bound.name, k: of.k, value: of.value, at: cx.where(d) }], scope: bound.scope };
};

/** What declaration `d` gives its name or pattern: the value it is set to, as the type it declares, or the items of a new `Set`. */
const givenIn = async (cx: Context, d: VariableDeclaration, by: "const" | "let", scope: Scope): Promise<(Operand & Pick<Local, "setOf">) | undefined> => {
  const written = d.name.getText();
  const { initializer: from } = d;
  if (!from) return cx.refuse(d, `\`${written}\` has no value`, "give the local its value where it is declared");
  const made = isIdentifier(d.name) ? await newSetIn(cx, from) : undefined;
  if (made) return setStarted(cx, d, made, scope);
  if (isIdentifier(d.name) && (await setNamed(cx, from, scope))) return cx.refuse(d, `\`${written}\` is a second name for the Set that \`${from.getText()}\` holds`, `use the first name, or start a new Set from its items: \`new Set([...${from.getText()}])\``);
  const declared = d.type ? await cx.kindAt(d.name, `${by} ${written}`) : undefined;
  if (d.type && !declared) return undefined;
  const value = await cx.read.value(cx, from, declared, scope);
  const k = declared ?? (value && (await cx.read.kindOf(cx, value, from, scope)));
  return value && k && { value, k };
};

/** A `const` or `let` statement's bindings, and the scope after them. */
export const lets = async (cx: Context, st: VariableStatement, scope: Scope): Promise<Run | undefined> => {
  const by = declaredBy(st.declarationList);
  if (!by) return cx.refuse(st, "a `var` or `using` local isn't translated yet", "declare it with const, or with let when it is assigned again");
  const out: Stmt[] = [];
  let here = scope;
  for (const d of st.declarationList.declarations) {
    const given = await givenIn(cx, d, by, here);
    const bound = given && (await boundTo(cx, d, given, by, here));
    if (!bound) return undefined;
    out.push(...bound.stmts);
    here = bound.scope;
  }
  return { stmts: out, scope: here };
};
