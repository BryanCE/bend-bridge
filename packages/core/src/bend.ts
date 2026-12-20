/**
 * Running the `bend` binary.
 *
 * Found via the BEND_BIN environment variable, then `bend` on PATH, then the
 * installer's default location (~/.bend/bin/bend).
 *
 * @module
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Thrown when no usable `bend` binary is found. */
export class BendNotFoundError extends Error {
  override readonly name = "BendNotFoundError";
}

let cached: string | undefined;

/** The path (or command name) of the bend binary to run. */
export function findBend(): string {
  if (cached) return cached;
  const candidates = [process.env["BEND_BIN"], "bend", join(homedir(), ".bend", "bin", "bend")].filter((x): x is string => !!x);
  for (const c of candidates) {
    if (c !== "bend" && !existsSync(c)) continue;
    const r = spawnSync(c, ["version"], { encoding: "utf8" });
    if (!r.error && r.status === 0) return (cached = c);
  }
  throw new BendNotFoundError(
    "bend-bridge: the `bend` command was not found. Install Bend 2 (https://github.com/bendlang/bend), " +
      "put it on PATH, or set BEND_BIN to its path.",
  );
}

/** Run bend with `args` in `cwd`. The "a newer bend is available" notice is dropped. */
export function runBend(args: readonly string[], cwd: string): { ok: boolean; out: string } {
  const r = spawnSync(findBend(), args, { cwd, encoding: "utf8" });
  if (r.error) throw new BendNotFoundError(`bend-bridge: could not run bend: ${r.error.message}`);
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`
    .split("\n")
    .filter((l) => !/is available: run bend update/.test(l))
    .join("\n")
    .trim();
  return { ok: r.status === 0, out };
}

/** The installed Bend version, e.g. "2.0.40". */
export function bendVersion(cwd = process.cwd()): string {
  const out = runBend(["version"], cwd).out;
  return /(\d+\.\d+\.\d+)/.exec(out)?.[1] ?? out;
}

/** Names Bend's Base library already uses, so generated names never collide with them. */
export function bendBaseNames(cwd = process.cwd()): Set<string> {
  const names = new Set<string>();
  for (const line of runBend(["base", "--types"], cwd).out.split("\n")) {
    const t = /^type ([\w.]+)/.exec(line) ?? /^\s+([A-Z][\w.]*)\{/.exec(line);
    if (t) names.add(t[1]!);
  }
  return names;
}
