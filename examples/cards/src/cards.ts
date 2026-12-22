import type { Nat } from "@bend-bridge/ts";

export type Status = "todo" | "doing" | "done";
export type Card = { id: string; title: string; status: Status; points: Nat };

/** @bend-ts */
export function titles(cards: Card[]): string[] {
  return cards.map((card) => card.title);
}

/** @bend-ts */
export function open(cards: Card[]): Card[] {
  return cards.filter((card) => card.status !== "done");
}

/** @bend-ts */
export function allDone(cards: Card[]): boolean {
  return cards.every((card) => card.status === "done");
}

/** @bend-ts */
export function anyOpen(cards: Card[]): boolean {
  return cards.some((card) => card.status !== "done");
}

/** @bend-ts */
export function finish(card: Card): Card {
  return { ...card, status: "done" };
}

/** @bend-ts */
export function finishAll(cards: Card[]): Card[] {
  return cards.map((card) => finish(card));
}

/** @bend-ts */
export function add(cards: Card[], card: Card): Card[] {
  return [...cards, card];
}

/** @bend-ts */
export function remove(cards: Card[], id: string): Card[] {
  return cards.filter((card) => card.id !== id);
}

/** @bend-ts */
export function has(cards: Card[], id: string): boolean {
  return cards.some((card) => card.id === id);
}

/** @bend-ts */
export function backwards(cards: Card[]): Card[] {
  return cards.toReversed();
}
