import type { Nat } from "@bend-bridge/ts";

export type Row = { name: string; fields: string[] };
export type Table = { header: string[]; rows: Row[] };

/** @bend-ts */
export function fields(line: string): string[] {
  return line.split(",").map((field) => field.trim());
}

/** @bend-ts */
export function toLine(values: string[]): string {
  return values.join(",");
}

/** @bend-ts */
export function nonEmpty(lines: string[]): string[] {
  return lines.filter((line) => line.trim() !== "");
}

/** @bend-ts */
export function wordCount(text: string): Nat {
  return text.split(" ").filter((word) => word !== "").length;
}

/** @bend-ts */
export function longest(words: string[]): Nat {
  let best = 0;
  for (const word of words) {
    if (word.length > best) best = word.length;
  }
  return best;
}

/** @bend-ts */
export function isComment(line: string): boolean {
  return line.trimStart().startsWith("#");
}

/** @bend-ts */
export function withoutComments(lines: string[]): string[] {
  return lines.filter((line) => !isComment(line));
}

/** @bend-ts */
export function parse(lines: string[]): Table {
  const kept = withoutComments(nonEmpty(lines));
  const [first, ...rest] = kept;
  if (first === undefined) return { header: [], rows: [] };
  return { header: fields(first), rows: rest.map((line) => ({ name: fields(line)[0] ?? "", fields: fields(line) })) };
}

/** @bend-ts */
export function column(table: Table, index: Nat): string[] {
  return table.rows.map((row) => row.fields[index] ?? "");
}

/** @bend-ts */
export function render(table: Table): string {
  const lines: string[] = [toLine(table.header), ...table.rows.map((row) => toLine(row.fields))];
  return lines.join(";");
}

/** @bend-ts */
export function isRagged(table: Table): boolean {
  return table.rows.some((row) => row.fields.length !== table.header.length);
}
