/**
 * Names in generated Bend: whether Bend takes one, and a free one for a host name.
 *
 * @module
 */
import { answersHint } from "./child-calls.ts";
import { sourceName } from "./host-ir.ts";
import { BEND_KEYWORDS } from "./ir.ts";

/** Whether `name` is a plain Bend variable or def name, and no keyword. `_` alone is a place that nothing can read. */
export const isBendName = (name: string): boolean => name !== "_" && /^[a-z_][A-Za-z0-9_]*$/.test(name) && !BEND_KEYWORDS.has(name);

/** A host name as a Bend variable name. */
export const bendName = (host: string): string => {
  const name = answersHint(sourceName(host));
  return isBendName(name) ? name : `v_${name.replace(/[^A-Za-z0-9_]/g, "_")}`;
};

/** A Bend variable name for `hint` that isn't in `visible`. */
export const freshName = (hint: string, visible: ReadonlySet<string>): string => {
  const base = bendName(hint);
  let n = base;
  for (let i = 2; visible.has(n); i++) n = `${base}${i}`;
  return n;
};
