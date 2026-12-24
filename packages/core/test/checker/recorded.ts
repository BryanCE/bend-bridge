// Attempt files the proof search once checked, read back into what it asked: the law, its proof, and the proven laws above it.
import type { BendLaw, FoundProof, Param } from "../../src/index.ts";

/** One question the search asked. */
export type Asked = { readonly law: BendLaw; readonly body: readonly string[]; readonly proven: readonly FoundProof[] };

const lit = (text: string) => ({ t: "lit", text }) as const;

/** A law and its proof, from their part of an attempt file. */
export function readLaw(text: string): Pick<FoundProof, "law" | "body"> {
  const lines = text.trimEnd().split("\n");
  const blank = lines.indexOf("");
  const statement = lines.slice(1, blank);
  const params: Param[] = [];
  const given: string[] = [];
  for (const line of statement.slice(0, -1)) {
    const condition = /^  for h\d+: \{(.*) == True\{\} : Bool\}$/.exec(line)?.[1];
    if (condition !== undefined) {
      given.push(condition);
      continue;
    }
    const [, name, type] = /^  for \+?(\w+): (.*)$/.exec(line) ?? [];
    if (name === undefined || type === undefined) throw new Error(`not a law's variable: ${line}`);
    params.push({ name, type });
  }
  const [name, sides] = [/^law L\.(.*):$/.exec(lines[0] ?? "")?.[1], statement.at(-1) ?? ""];
  if (name === undefined) throw new Error(`not a law: ${text}`);
  const [equals, colon] = [sides.indexOf(" == "), sides.lastIndexOf(" : ")];
  return {
    law: { doc: [], name, params, given: given.map(lit), lhs: lit(sides.slice(3, equals)), rhs: lit(sides.slice(equals + 4, colon)), type: sides.slice(colon + 3, -1) },
    body: lines.slice(blank + 2),
  };
}

/** The law `text` states. */
export const lawOf = (text: string): BendLaw => readLaw(`${text}\n\ndef x():\n  {==}`).law;

/** The parts of an attempt file: its import lines, and each law with its proof. */
export function partsOf(file: string): { readonly imports: string; readonly laws: readonly string[] } {
  const cut = file.indexOf("\nlaw ") + 1;
  return { imports: file.slice(0, cut), laws: file.slice(cut).split(/(?=^law )/m) };
}

/** The question an attempt file with these laws answers: its last law, after the others. */
export function askedBy(laws: readonly string[]): Asked {
  const read = laws.map(readLaw);
  const last = read.at(-1);
  if (!last) throw new Error("an attempt has a law");
  return { ...last, proven: read.slice(0, -1).map((proof) => ({ ...proof, how: { method: "computation", on: [], uses: [] } })) };
}
