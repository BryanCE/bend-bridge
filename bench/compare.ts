// Compares two files bench/run.ts wrote and exits 1 when the second is worse:
// a law is no longer proven, a verdict changed, a build now fails, or a build got slower.
//   bun bench/compare.ts before.json after.json [--slower 0.25]
// --slower   how much longer a build may take, as a part of its time before; the first second is never counted
// A law that was open and is now proven is listed as better, and is no failure.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { parseFigures, type BuildFigures, type Figures } from "./results.ts";

/** Times this close say nothing: starting the programs varies by about as much. */
const NOISE_MS = 1000;
const KINDS = ["cold", "unchanged"] as const;

type Change = { readonly kind: "worse" | "better" | "note"; readonly text: string };

const { values: asked, positionals } = parseArgs({ allowPositionals: true, options: { slower: { type: "string", default: "0.25" } } });
const slower = Number(asked.slower);
const [beforePath, afterPath, ...rest] = positionals;
if (beforePath === undefined || afterPath === undefined || rest.length || !(slower >= 0)) {
  console.error("usage: bun bench/compare.ts before.json after.json [--slower 0.25]");
  process.exit(2);
}

function lawChanges(before: BuildFigures["laws"], after: BuildFigures["laws"], where: string): Change[] {
  const gone = Object.entries(before).flatMap(([law, was]): Change[] => {
    const now = after[law];
    if (now === was) return [];
    if (now === undefined) return [{ kind: "worse", text: `${where}: ${law} was ${was} and is gone` }];
    return [{ kind: was === "open" && now === "proven" ? "better" : "worse", text: `${where}: ${law} was ${was} and is ${now}` }];
  });
  const added = Object.entries(after).flatMap(([law, now]): Change[] => (law in before ? [] : [{ kind: "note", text: `${where}: ${law} is new, ${now}` }]));
  return [...gone, ...added];
}

function buildChanges(before: BuildFigures, after: BuildFigures, where: string): Change[] {
  const time = `${(before.ms / 1000).toFixed(1)} s to ${(after.ms / 1000).toFixed(1)} s`;
  return [
    ...lawChanges(before.laws, after.laws, where),
    ...(before.code === 0 && after.code !== 0 ? [{ kind: "worse", text: `${where}: the build passed and now exits ${after.code}` } as const] : []),
    ...(after.ms > before.ms * (1 + slower) + NOISE_MS ? [{ kind: "worse", text: `${where}: slower, ${time}` } as const] : []),
  ];
}

function changesBetween(before: Figures, after: Figures): Change[] {
  const compared = Object.entries(before.examples).flatMap(([example, was]): Change[] => {
    const now = after.examples[example];
    if (!now) return [{ kind: "note", text: `${example}: not in the second file` }];
    return KINDS.flatMap((kind) => buildChanges(was[kind], now[kind], `${example}, ${kind}`));
  });
  const load: Change[] = before.atOnce === after.atOnce ? [] : [{ kind: "note", text: `builds side by side: ${before.atOnce} before, ${after.atOnce} after, so the times do not compare well` }];
  return [...load, ...compared];
}

const before = parseFigures(readFileSync(beforePath, "utf8"));
const after = parseFigures(readFileSync(afterPath, "utf8"));
const secondsOf = (b: BuildFigures | undefined): string => (b ? (b.ms / 1000).toFixed(1) : "-");
console.table(Object.entries(before.examples).flatMap(([example, was]) =>
  KINDS.map((kind) => {
    const [a, b] = [was[kind], after.examples[example]?.[kind]];
    return { example, build: kind, "seconds before": secondsOf(a), "seconds after": secondsOf(b), "bend starts before": a.bendStarts, "bend starts after": b?.bendStarts ?? "-" };
  })));
const changes = changesBetween(before, after);
for (const { kind, text } of changes) console.log(`${kind}: ${text}`);
const worse = changes.filter(({ kind }) => kind === "worse").length;
console.log(worse ? `${worse} change(s) for the worse` : "nothing got worse");
process.exitCode = worse ? 1 : 0;
