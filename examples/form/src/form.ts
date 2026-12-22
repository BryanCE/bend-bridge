import type { Int } from "@bend-bridge/ts";

export type Field = { name: string; value: string; required: boolean };
export type Problem = { field: string; message: string };

/** @bend-ts */
export function isBlank(value: string): boolean {
  return value.length === 0;
}

/** @bend-ts */
export function problems(fields: Field[]): Problem[] {
  const out: Problem[] = [];
  for (const field of fields) {
    if (field.required && field.value === "") {
      out.push({ field: field.name, message: "is required" });
    }
  }
  return out;
}

/** @bend-ts */
export function names(fields: Field[]): string[] {
  const out: string[] = [];
  fields.forEach((field) => {
    out.push(field.name);
  });
  return out;
}

/** @bend-ts */
export function isValid(fields: Field[]): boolean {
  return problems(fields).length === 0;
}

/** @bend-ts */
export function distance(a: Int, b: Int): Int {
  return Math.abs(a - b);
}

/** @bend-ts */
export function lastName(fields: Field[]): string {
  const last = fields[fields.length - 1];
  return last === undefined ? "" : last.name;
}

/** @bend-ts */
export function backwards(fields: Field[]): Field[] {
  return [...fields].reverse();
}

/** @bend-ts */
export function position(fields: Field[], name: string): Int {
  return fields.findIndex((field) => field.name === name);
}
