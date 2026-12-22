import { eq, implies, law } from "@bend-bridge/ts";
import type { Nat } from "@bend-bridge/ts";
import { cell, clampPage, clock, isSquare, pad, pageCount, toDuration, widest, type Grid } from "./pages.ts";

export const no_items_no_pages = law((size: Nat) => eq(pageCount(0, size), 0));
export const one_page_holds_a_page_of_items = law((size: Nat) => implies(size > 0, () => eq(pageCount(size, size), 1)));
export const a_clamped_page_is_inside = law((index: Nat, pages: Nat) => implies(pages > 0, () => eq(clampPage(index, pages) < pages, true)));
export const clamping_twice_is_clamping_once = law((index: Nat, pages: Nat) => eq(clampPage(clampPage(index, pages), pages), clampPage(index, pages)));
export const minutes_stay_under_an_hour = law((minutes: Nat) => eq(toDuration(minutes).minutes < 60, true));
export const ninety_minutes = law(() => eq(clock(toDuration(90)), "01:30"));
export const pad_keeps_two_digits = law(() => eq(pad(7), "07"));
export const a_cell_outside_is_zero = law((y: Nat, x: Nat) => eq(cell([], y, x), 0));
export const no_row_is_wider_than_the_widest = law((grid: Grid, y: Nat) => eq((grid[y]?.length ?? 0) <= widest(grid), true));
export const an_empty_grid_is_square = law(() => eq(isSquare([]), true));
export const an_empty_grid_has_no_width = law(() => eq(widest([]), 0));
