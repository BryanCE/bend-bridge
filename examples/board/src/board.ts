import type { Nat } from "@bend-bridge/ts";

export type Status = "todo" | "doing" | "done";
export type Card = { id: string; title: string; status: Status; points: Nat; owner: string | null };
export type Board = { cards: Card[]; limits: Record<string, Nat> };
export type Action =
  | { type: "add"; card: Card }
  | { type: "move"; id: string; to: Status }
  | { type: "assign"; id: string; owner: string }
  | { type: "remove"; id: string };

const ORDER = { todo: 0, doing: 1, done: 2 } as const;
const NEXT: Readonly<Record<Status, Status>> = { todo: "doing", doing: "done", done: "done" };

/** @bend-ts */
export function reduce(board: Board, action: Action): Board {
  switch (action.type) {
    case "add":
      return { ...board, cards: [...board.cards, action.card] };
    case "move":
      return { ...board, cards: board.cards.map((card) => (card.id === action.id ? { ...card, status: action.to } : card)) };
    case "assign":
      return { ...board, cards: board.cards.map((card) => (card.id === action.id ? { ...card, owner: action.owner } : card)) };
    case "remove":
      return { ...board, cards: board.cards.filter((card) => card.id !== action.id) };
  }
}

/** @bend-ts */
export function advance(card: Card): Card {
  return { ...card, status: NEXT[card.status] };
}

/** @bend-ts */
export function isAhead(a: Card, b: Card): boolean {
  return ORDER[a.status] > ORDER[b.status];
}

/** @bend-ts */
export function overLimit(board: Board, status: Status): boolean {
  const limit = board.limits[status];
  if (limit === undefined) return false;
  return board.cards.filter((card) => card.status === status).length > limit;
}

/** @bend-ts */
export function unowned(board: Board): Card[] {
  return board.cards.filter((card) => card.owner === null);
}

/** @bend-ts */
export function ownerOf(board: Board, id: string): string {
  const card = board.cards.find((c) => c.id === id);
  return card?.owner ?? "nobody";
}

/** @bend-ts */
export function describe(value: string | Nat): string {
  if (typeof value === "string") return value;
  return `#${value}`;
}

/** @bend-ts */
export function hasTitle(card: Card): boolean {
  return card.title !== "" && card.title.length <= 80;
}

/** @bend-ts */
export function doneCount(board: Board): Nat {
  let count = 0;
  for (const card of board.cards) {
    if (card.status !== "done") continue;
    count++;
  }
  return count;
}
