// Makes many random TypeScript functions and looks for one bend-ts translates wrongly.
// Prints the smallest version of each it finds, and exits 1 when there is one.
//   bun bench/fuzz.ts [--functions 1000] [--seed 1]
import { parseArgs } from "node:util";
import { fuzz } from "../packages/ts/test/translation-fuzz.ts";

const { values: asked } = parseArgs({ options: { functions: { type: "string", default: "1000" }, seed: { type: "string", default: "1" } } });
const [functions, seed] = [Number(asked.functions), Number(asked.seed)];
if (!Number.isInteger(functions) || functions < 1 || !Number.isInteger(seed)) throw new Error("--functions and --seed are whole numbers, and --functions is 1 or more");

const { counted, wrong, refusals } = await fuzz(functions, seed, (least) => console.log(`differs: ${least}\n`));
console.log(`${functions} functions from seed ${seed}: ${counted.agrees} agree, ${counted.refused} refused, ${counted.differs} differ`);
console.log("refused most often:");
for (const [why, times] of [...refusals].sort(([, a], [, b]) => b - a).slice(0, 20)) console.log(`  ${times}  ${why.replace(/\n\s*/g, "; ")}`);
process.exitCode = wrong.length ? 1 : 0;
