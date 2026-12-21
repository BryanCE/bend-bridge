/**
 * Running the `bend` binary.
 *
 * Found via the BEND_BIN environment variable, then `bend` on PATH, then the
 * installer's default location (~/.bend/bin/bend). Bend runs on Linux and macOS
 * only, so on Windows it is always the `bend` installed in WSL, run through wsl.exe (BEND_BIN, if set, is its Linux path).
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

/** How to start bend: the program to spawn, and the arguments that go before bend's own. */
export type BendCommand = { readonly exe: string; readonly prefix: readonly string[] };

let cached: BendCommand | undefined;

const works = (c: BendCommand): boolean => {
  const r = spawnSync(c.exe, [...c.prefix, "version"], { encoding: "utf8" });
  return !r.error && r.status === 0;
};

/** The `bend` installed in WSL, run through wsl.exe (WSL starts in the Linux path of the Windows cwd). */
function wslBend(): BendCommand | undefined {
  const r = spawnSync("wsl.exe", ["-e", "sh", "-c", 'command -v bend || echo "$HOME/.bend/bin/bend"'], { encoding: "utf8" });
  const path = r.error || r.status !== 0 ? "" : r.stdout.trim();
  return path ? { exe: "wsl.exe", prefix: ["-e", path] } : undefined;
}

/** BEND_BIN, then `bend` on PATH, then the installer's default location. */
const localBends = (): BendCommand[] =>
  [process.env.BEND_BIN, "bend", join(homedir(), ".bend", "bin", "bend")]
    .filter((x): x is string => !!x && (x === "bend" || existsSync(x)))
    .map((exe) => ({ exe, prefix: [] }));

/** How to run the bend binary. */
export function findBend(): BendCommand {
  if (cached) return cached;
  const candidates = process.platform === "win32"
    ? [...(process.env.BEND_BIN ? [{ exe: "wsl.exe", prefix: ["-e", process.env.BEND_BIN] }] : []), wslBend()].filter((c): c is BendCommand => !!c)
    : localBends();
  for (const c of candidates) if (works(c)) return (cached = c);
  throw new BendNotFoundError(
    "bend-bridge: the `bend` command was not found. Install Bend 2 (https://github.com/bendlang/bend), " +
      "put it on PATH, or set BEND_BIN to its path. On Windows, install it in WSL: bend-bridge runs it through wsl.exe.",
  );
}

/** Run bend with `args` in `cwd`. The "a newer bend is available" notice is dropped. */
export function runBend(args: readonly string[], cwd: string): { ok: boolean; out: string } {
  const bend = findBend();
  // Through wsl.exe, a relative path from path.relative() needs forward slashes.
  const own = bend.exe === "wsl.exe" ? args.map((a) => a.replace(/\\/g, "/")) : args;
  const r = spawnSync(bend.exe, [...bend.prefix, ...own], { cwd, encoding: "utf8" });
  if (r.error) throw new BendNotFoundError(`bend-bridge: could not run bend: ${r.error.message}`);
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`
    .split("\n")
    .filter((l) => !l.includes("is available: run bend update"))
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
