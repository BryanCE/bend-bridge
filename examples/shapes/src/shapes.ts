import type { Nat } from "@bend-bridge/ts";

export type Shape = { kind: "circle"; radius: Nat } | { kind: "rect"; width: Nat; height: Nat };
export type Tree = { kind: "leaf" } | { kind: "node"; left: Tree; right: Tree; label: string };
export type Flag = { ok: boolean };
export type Status = "open" | "closed";

/** @bend-ts */
export function isSquare(shape: Shape): boolean {
  if (shape.kind !== "rect") return false;
  return shape.width === shape.height;
}

/** @bend-ts */
export function mirror(tree: Tree): Tree {
  if (tree.kind === "leaf") return tree;
  return { kind: "node", left: mirror(tree.right), right: mirror(tree.left), label: tree.label };
}

/** @bend-ts */
export function hasLabel(tree: Tree, label: string): boolean {
  switch (tree.kind) {
    case "leaf":
      return false;
    case "node":
      return tree.label === label || hasLabel(tree.left, label) || hasLabel(tree.right, label);
  }
}

/** @bend-ts */
export function greeting(name: string, formal: boolean): string {
  const title = formal ? "Dear " : "Hi ";
  return `${title}${name}`;
}

/** @bend-ts */
export function badge(status: "open" | "closed", count: Nat): string {
  return status === "open" ? (count === 0 ? "empty" : "open") : "closed";
}

/** @bend-ts */
export function both(a: Flag, b: Flag): boolean {
  const { ok: left } = a;
  const { ok: right } = b;
  return left && right;
}
