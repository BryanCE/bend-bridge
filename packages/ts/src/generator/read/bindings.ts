/**
 * What a `const` or `let` statement binds: one name, or each name of an object or array pattern.
 *
 * @module
 */
import type { VariableDeclaration, VariableStatement } from "typescript/ast";
import { isArrowFunction, isIdentifier } from "typescript/ast/is";
import type { Stmt } from "@bend-bridge/core";
import { unassigned } from "./assignments.ts";
import { bind, type Context, type Local, type Operand, refuseForm, type Run, type Scope } from "./context.ts";
import { asLocals, takenApart } from "./patterns.ts";
import { newSetIn, setNamed, setStarted } from "./sets.ts";
import { bare, declaredBy } from "./syntax.ts";

/** What declaration `d` binds to `of`: its name, or each name of its pattern. */
const boundTo = async (cx: Context, d: VariableDeclaration, of: Operand & Pick<Local, "setOf">, by: Local["by"], scope: Scope): Promise<Run | undefined> => {
  if (!isIdentifier(d.name)) return takenApart(cx, d.name, of, asLocals(by), scope);
  const symbol = await cx.checker.getSymbolAtLocation(d.name);
  if (!symbol) return undefined;
  const bound = bind(scope, symbol, d.name.text, { k: of.k, by, ...(of.setOf && { setOf: of.setOf }) });
  return { stmts: [{ s: "let", name: bound.name, k: of.k, value: of.value, at: cx.where(d) }], scope: bound.scope };
};

/** What declaration `d` gives its name or pattern: the value it is set to, as the type it declares, the items of a new `Set`, or what stands for the value it has yet to be given. */
const givenIn = async (cx: Context, d: VariableDeclaration, by: "const" | "let", scope: Scope): Promise<(Operand & Pick<Local, "setOf">) | undefined> => {
  const written = d.name.getText();
  const { initializer: from } = d;
  if (!from) return unassigned(cx, d);
  const made = isIdentifier(d.name) ? await newSetIn(cx, from) : undefined;
  if (made) return setStarted(cx, d, made, scope);
  if (isIdentifier(d.name) && (await setNamed(cx, from, scope))) return cx.refuse(d, `\`${written}\` is a second name for the Set that \`${from.getText()}\` holds`, `use the first name, or start a new Set from its items: \`new Set([...${from.getText()}])\``);
  const declared = d.type ? await cx.kindAt(d.name, `${by} ${written}`) : undefined;
  if (d.type && !declared) return undefined;
  const value = await cx.read.value(cx, from, declared, scope);
  const k = declared ?? (value && (await cx.read.kindOf(cx, value, from, scope)));
  return value && k && { value, k };
};

/** What declaration `d` does, which sets its name to an arrow function: nothing runs, and the name stands for the arrow from here on. Undefined, and no promise, when it sets it to anything else. */
const functionHeld = (cx: Context, d: VariableDeclaration, by: "const" | "let", scope: Scope): Promise<Run | undefined> | undefined => {
  const arrow = isIdentifier(d.name) && d.initializer ? bare(d.initializer) : undefined;
  if (!arrow || !isArrowFunction(arrow)) return undefined;
  const name = d.name.getText();
  if (by === "let") return Promise.resolve(refuseForm(cx, d, { what: "a function value", fix: `\`${name}\` can be given another function: declare it with const` }));
  return cx.checker.getSymbolAtLocation(d.name).then((symbol) => symbol && { stmts: [], scope: { ...scope, functions: new Map(scope.functions).set(symbol.id, { arrow, declared: d, given: new Map(scope.given), isRunning: false }) } });
};

/** What declaration `d` binds. */
const declaredIn = async (cx: Context, d: VariableDeclaration, by: "const" | "let", scope: Scope): Promise<Run | undefined> => {
  const held = functionHeld(cx, d, by, scope);
  if (held) return held;
  const given = await givenIn(cx, d, by, scope);
  return given && boundTo(cx, d, given, by, scope);
};

/** A `const` or `let` statement's bindings, and the scope after them. */
export const lets = async (cx: Context, st: VariableStatement, scope: Scope): Promise<Run | undefined> => {
  const by = declaredBy(st.declarationList);
  if (!by) return cx.refuse(st, "a `var` or `using` local isn't translated yet", "declare it with const, or with let when it is assigned again");
  const out: Stmt[] = [];
  let here = scope;
  for (const d of st.declarationList.declarations) {
    const bound = await declaredIn(cx, d, by, here);
    if (!bound) return undefined;
    out.push(...bound.stmts);
    here = bound.scope;
  }
  return { stmts: out, scope: here };
};
