import type { Nat } from "@bend-bridge/ts";

export type Page = { index: Nat; size: Nat };
export type Duration = { hours: Nat; minutes: Nat };
export type Grid = Nat[][];

/** @bend-ts */
export function pageCount(total: Nat, size: Nat): Nat {
  if (size === 0) return 0;
  return Math.ceil(total / size);
}

/** @bend-ts */
export function clampPage(index: Nat, pages: Nat): Nat {
  if (pages === 0) return 0;
  return Math.min(index, pages - 1);
}

/** @bend-ts */
export function toDuration(minutes: Nat): Duration {
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}

/** @bend-ts */
export function pad(n: Nat): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/** @bend-ts */
export function clock(d: Duration): string {
  return `${pad(d.hours)}:${pad(d.minutes)}`;
}

/** @bend-ts */
export function cell(grid: Grid, y: Nat, x: Nat): Nat {
  const row = grid[y];
  if (row === undefined) return 0;
  return row[x] ?? 0;
}

/** @bend-ts */
export function widest(grid: Grid): Nat {
  let width = 0;
  for (const row of grid) width = Math.max(width, row.length);
  return width;
}

/** @bend-ts */
export function isSquare(grid: Grid): boolean {
  return grid.every((row) => row.length === grid.length);
}
