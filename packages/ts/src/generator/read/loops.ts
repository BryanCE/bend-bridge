/**
 * Loops to host statements: `for...of` over an array, and `for` with a count.
 *
 * @module
 */
import type { Expression, ForOfStatement, ForStatement, Identifier, Node } from "typescript/ast";
import { isExpressionStatement, isIdentifier, isVariableDeclaration, isVariableDeclarationList } from "typescript/ast/is";
import { readsOf } from "@bend-bridge/core";
import type { Stmt, Value } from "@bend-bridge/core";
import { itemsOf } from "./arrays.ts";
import { assignmentIn } from "./assignments.ts";
import { received } from "./bindings.ts";
import { bind, type Context, kindName, nameIn, NAT, refuseForm, type Run, type Scope } from "./context.ts";
import { belowNat, natIn, presentAfter } from "./optional.ts";
import { bare, countingIn, fieldPathIn, isConst } from "./syntax.ts";

/** How to write a `for` loop bend-ts refuses. */
const COUNT_UP = "write `for (let i = 0; i < n; i++)`, or loop over an array with for...of";

/** Each variable of `scope` that the body of loop `st` assigns to, or sets a field of, by its name in the IR, with a place that does. */
const assignedIn = async (cx: Context, st: ForOfStatement | ForStatement, scope: Scope): Promise<ReadonlyMap<string, Identifier>> => {
  const targets: Identifier[] = [];
  const visit = (n: Node): void => {
    const assignment = isExpressionStatement(n) ? assignmentIn(cx, bare(n.expression), scope) : undefined;
    const target = assignment && fieldPathIn(assignment.to).root;
    if (target && isIdentifier(target)) targets.push(target);
    n.forEachChild(visit);
  };
  visit(st.statement);
  const assigned = new Map<string, Identifier>();
  for (const target of targets) {
    const name = await nameIn(cx, target, scope);
    if (name !== undefined) assigned.set(name, target);
  }
  return assigned;
};

/** `scope` as each round of a loop finds it: a round starts with what the one before it set, which is known here only from the names the loop has `assigned`. */
const inRound = (cx: Context, assigned: ReadonlyMap<string, Identifier>, scope: Scope): Scope => {
  if (!scope.present.size) return scope;
  const sets = [...assigned].map(([name, target]): Stmt => { const at = cx.where(target); return { s: "set", name, value: { v: "var", name, at }, at }; });
  return { ...scope, present: presentAfter(cx, sets, scope) };
};

/** Reads a loop's body in the scope each round of it has. */
type BodyReader = (inside: Scope) => Promise<Run | undefined>;

/** `for (const x of xs) body`, over an array. */
export const eachOf = async (cx: Context, st: ForOfStatement, scope: Scope, readBody: BodyReader): Promise<Run | undefined> => {
  const head = st.initializer;
  if (st.awaitModifier) return cx.refuse(st, "a `for await` loop isn't translated yet", "await the items in TypeScript, and pass them in as an array");
  const d = isVariableDeclarationList(head) && isConst(head) ? head.declarations[0] : undefined;
  if (!d) return cx.refuse(head, "a `for...of` loop is translated only when it declares its item with const", "write `for (const x of xs)`");
  const items = await itemsOf(cx, st.expression, scope);
  if (!items) return undefined;
  const { list, item: k } = items;
  const item = await received(cx, d.name, k, "const", inRound(cx, await assignedIn(cx, st, scope), scope));
  const body = item && (await readBody(item.scope));
  return body && { stmts: [{ s: "each", item: item.name, k, list, body: [...item.stmts, ...body.stmts], at: cx.where(st) }], scope };
};

/** `e` read as a Nat, the only number a loop counts with. */
const countOf = (cx: Context, e: Expression, scope: Scope): Promise<Value | undefined> =>
  natIn(cx, e, scope, (text, k) => belowNat(text, k, NAT) ?? [`\`${text}\` is a ${kindName(k)}, and a loop counts only with Nat values`, "count with a Nat"]);

/** Whether the index of a counted loop is a Nat, as its declaration says or, with no type written, as the loop counts. */
const countsNats = async (cx: Context, index: Identifier): Promise<boolean> => {
  if (!isVariableDeclaration(index.parent) || !index.parent.type) return true;
  const k = await cx.kindAt(index, `let ${index.text}`);
  if (!k || kindName(k) === kindName(NAT)) return k !== undefined;
  cx.refuse(index, `\`${index.text}\` is a ${kindName(k)}, and a loop counts only with Nat values`, "count with a Nat");
  return false;
};

/** `for (let i = from; i < bound; i++) body`. JavaScript reads the bound again before every round and Bend computes it once, so nothing it reads may change in the loop. */
export const countedOf = async (cx: Context, st: ForStatement, scope: Scope, readBody: BodyReader): Promise<Run | undefined> => {
  const head = countingIn(st);
  if (typeof head === "string") return refuseForm(cx, st, { what: head, fix: COUNT_UP });
  const { index, bound, through } = head;
  if (!(await countsNats(cx, index))) return undefined;
  const from = await countOf(cx, head.from, scope);
  const declared = from && (await cx.checker.getSymbolAtLocation(index));
  if (!declared) return undefined;
  const { name, scope: inside } = bind(scope, declared, index.text, { k: NAT, by: "index" });
  const last = await countOf(cx, bound, inside);
  if (!last) return undefined;
  const reads = readsOf(last);
  if (reads.includes(name)) return refuseForm(cx, st, { what: `a \`for\` loop whose bound reads \`${index.text}\``, fix: COUNT_UP });
  const assigned = await assignedIn(cx, st, scope);
  const changed = reads.flatMap((read) => assigned.get(read) ?? [])[0];
  if (changed) return cx.refuse(bound, `the loop's bound reads \`${changed.text}\`, and the loop assigns to it`, "copy the bound into a const before the loop");
  const at = cx.where(bound);
  const to: Value = through ? { v: "op", op: "nat.add", args: [last, { v: "lit", k: NAT, value: 1, at }], at } : last;
  const body = await readBody(inRound(cx, assigned, inside));
  return body && { stmts: [{ s: "count", index: name, from, to, body: body.stmts, at: cx.where(st) }], scope };
};
