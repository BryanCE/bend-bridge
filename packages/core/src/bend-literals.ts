/**
 * Literals of the host as Bend writes them.
 *
 * @module
 */
import { type Expr, stringInBend } from "./bend-term.ts";
import { type K, NAT_MAX, type NumKind, U32_MAX } from "./ir.ts";
import { integer, natural, text } from "./lower/terms.ts";

/** For each number type whose literals are translated: its smallest and largest value, what it holds for messages, and a literal of it in Bend. */
const WHOLE: Readonly<Partial<Record<NumKind, { readonly min: number; readonly max: number; readonly holds: string; readonly write: (n: number) => Expr }>>> = {
  Nat: { min: 0, max: NAT_MAX, holds: "a Nat Bend can hold (a whole number from 0 to 2^48-1)", write: natural },
  U32: { min: 0, max: U32_MAX, holds: "a U32 Bend can hold (a whole number from 0 to 2^32-1)", write: (n) => text(`${n}`) },
  Int: { min: -NAT_MAX, max: NAT_MAX, holds: "an Int Bend can hold (a whole number from -(2^48-1) to 2^48-1)", write: integer },
};

/** `value`, a literal of type `k`, in Bend; or why it has none. */
export const literalOf = (k: K, value: string | number | boolean): { readonly ok: true; readonly expr: Expr } | { readonly ok: false; readonly problem: string; readonly fix: string } => {
  if (k.k === "bool" && typeof value === "boolean") return { ok: true, expr: text(value ? "True{}" : "False{}") };
  const whole = k.k === "num" ? WHOLE[k.bend] : undefined;
  if (whole && typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < whole.min || value > whole.max) return { ok: false, problem: `${value} isn't ${whole.holds}`, fix: "use a whole number in that range" };
    return { ok: true, expr: whole.write(value) };
  }
  if (k.k === "string" && typeof value === "string") {
    const written = stringInBend(value);
    if ("literal" in written) return { ok: true, expr: text(written.literal) };
    return { ok: false, problem: `this string literal has ${JSON.stringify(written.lone).slice(1, -1)}, half of a surrogate pair, and a Bend string holds whole characters`, fix: "write the whole character, e.g. \"\\u{1F600}\"" };
  }
  return { ok: false, problem: `a ${k.k === "num" ? k.bend : k.k} literal isn't translated yet`, fix: "pass the value in as a parameter" };
};
