// Removes build output, packed tarballs, test scratch copies and the example's generated files.
import { rmSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
for (const p of [
  ".pack",
  "packages/core/dist", "packages/core/tsconfig.tsbuildinfo",
  "packages/ts/dist", "packages/ts/tsconfig.tsbuildinfo", "packages/ts/test/.work",
  "examples/payments/src/bend", "examples/payments/bend/types.bend", "examples/payments/bend/int.bend",
]) rmSync(join(ROOT, p), { recursive: true, force: true });
