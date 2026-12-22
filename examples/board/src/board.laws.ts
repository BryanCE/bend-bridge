import { eq, law } from "@bend-bridge/ts";
import { advance, describe, doneCount, hasTitle, isAhead, overLimit, ownerOf, reduce, unowned, type Card } from "./board.ts";

export const adding_to_empty = law((card: Card) => eq(reduce({ cards: [], limits: {} }, { type: "add", card }).cards, [card]));
export const removing_from_empty = law((id: string) => eq(reduce({ cards: [], limits: {} }, { type: "remove", id }).cards, []));
export const done_stays_done = law((card: Card) => eq(advance({ ...card, status: "done" }).status, "done"));
export const a_card_is_not_ahead_of_itself = law((card: Card) => eq(isAhead(card, card), false));
export const no_limit_is_never_over = law((cards: Card[]) => eq(overLimit({ cards, limits: {} }, "doing"), false));
export const empty_board_has_none_unowned = law(() => eq(unowned({ cards: [], limits: {} }), []));
export const nobody_owns_a_missing_card = law((id: string) => eq(ownerOf({ cards: [], limits: {} }, id), "nobody"));
export const text_describes_itself = law((text: string) => eq(describe(text), text));
export const no_title_fails = law((card: Card) => eq(hasTitle({ ...card, title: "" }), false));
export const empty_board_has_none_done = law(() => eq(doneCount({ cards: [], limits: {} }), 0));
