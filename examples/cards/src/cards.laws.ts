import { eq, law } from "@bend-bridge/ts";
import { add, allDone, anyOpen, backwards, finish, finishAll, has, open, remove, titles, type Card } from "./cards.ts";

export const a_title_for_each_card = law((cards: Card[]) => eq(titles(cards).length, cards.length));
export const open_twice_is_open = law((cards: Card[]) => eq(open(open(cards)), open(cards)));
export const all_done_means_none_open = law((cards: Card[]) => eq(allDone(cards), !anyOpen(cards)));
export const finishing_twice_is_finishing = law((card: Card) => eq(finish(finish(card)), finish(card)));
export const finish_all_leaves_all_done = law((cards: Card[]) => eq(allDone(finishAll(cards)), true));
export const finish_all_leaves_none_open = law((cards: Card[]) => eq(open(finishAll(cards)), []));
export const finish_all_keeps_the_count = law((cards: Card[]) => eq(finishAll(cards).length, cards.length));
export const adding_grows_by_one = law((cards: Card[], card: Card) => eq(add(cards, card).length, cards.length + 1));
export const an_added_card_is_there = law((cards: Card[], card: Card) => eq(has(add(cards, card), card.id), true));
export const a_removed_card_is_gone = law((cards: Card[], id: string) => eq(has(remove(cards, id), id), false));
export const removing_twice_is_removing = law((cards: Card[], id: string) => eq(remove(remove(cards, id), id), remove(cards, id)));
export const backwards_twice_is_forwards = law((cards: Card[]) => eq(backwards(backwards(cards)), cards));
export const backwards_keeps_the_count = law((cards: Card[]) => eq(backwards(cards).length, cards.length));
export const open_never_grows = law((cards: Card[]) => eq(open(cards).length <= cards.length, true));
