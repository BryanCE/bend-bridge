/**
 * The {@link Bend} a build uses: the real `bend` binary, and what bend-bridge asks it.
 *
 * Found via BEND_BIN, then `bend` on PATH, then the installer's default location
 * (~/.bend/bin/bend). Bend runs on Linux and macOS only, so on Windows it is always
 * the `bend` installed in WSL, run through wsl.exe (BEND_BIN, if set, is its Linux path).
 *
 * @module
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Bend } from "./workspace.ts";

/** Thrown when no usable `bend` binary is found. */
export class BendNotFoundError extends Error {
  override readonly name = "BendNotFoundError";
}

/** Where to look for bend: the environment variable and home folder it is found by, and the platform. */
export type BendPlace = { readonly bendBin: string | undefined; readonly home: string; readonly platform: NodeJS.Platform };

/** How to start bend: the program to spawn, and the arguments that go before bend's own. */
type BendCommand = { readonly exe: string; readonly prefix: readonly string[] };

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

/** The ways to start bend at `place`, best first. */
const candidates = ({ bendBin, home, platform }: BendPlace): BendCommand[] =>
  platform === "win32"
    ? [...(bendBin ? [{ exe: "wsl.exe", prefix: ["-e", bendBin] }] : []), wslBend()].filter((c): c is BendCommand => !!c)
    : [bendBin, "bend", join(home, ".bend", "bin", "bend")]
        .filter((x): x is string => !!x && (x === "bend" || existsSync(x)))
        .map((exe) => ({ exe, prefix: [] }));

/** The bend binary at `place`, found on its first run. Throws {@link BendNotFoundError} when there is none. */
export function nodeBend(place: BendPlace): Bend {
  let found: BendCommand | undefined;
  const find = (): BendCommand => {
    found ??= candidates(place).find(works);
    if (found) return found;
    throw new BendNotFoundError(
      "bend-bridge: the `bend` command was not found. Install Bend 2 (https://github.com/bendlang/bend), " +
        "put it on PATH, or set BEND_BIN to its path. On Windows, install it in WSL: bend-bridge runs it through wsl.exe.",
    );
  };
  return (args, cwd) => {
    const bend = find();
    // Through wsl.exe, a relative path from path.relative() needs forward slashes.
    const own = bend.exe === "wsl.exe" ? args.map((a) => a.replace(/\\/g, "/")) : args;
    const r = spawnSync(bend.exe, [...bend.prefix, ...own], { cwd, encoding: "utf8" });
    if (r.error) throw new BendNotFoundError(`bend-bridge: could not run bend: ${r.error.message}`);
    // The "a newer bend is available" notice is dropped.
    const out = `${r.stdout ?? ""}${r.stderr ?? ""}`
      .split("\n")
      .filter((l) => !l.includes("is available: run bend update"))
      .join("\n")
      .trim();
    return { ok: r.status === 0, out };
  };
}

/** The installed Bend version, e.g. "2.0.40". */
export function bendVersion(bend: Bend, cwd: string): string {
  const out = bend(["version"], cwd).out;
  return /(\d+\.\d+\.\d+)/.exec(out)?.[1] ?? out;
}

/**
 * Names Bend's Base library already uses, so generated names never collide with them: its types, their constructors, and the
 * types it defines with `def` (`Pair`, `Or`, `IO`), which `bend base --types` leaves out.
 */
export function bendBaseNames(bend: Bend, cwd: string): Set<string> {
  const names = new Set<string>();
  for (const line of bend(["base", "--types"], cwd).out.split("\n")) {
    const t = /^type ([\w.]+)/.exec(line) ?? /^\s+([A-Z][\w.]*)\{/.exec(line);
    if (t) names.add(t[1]!);
  }
  for (const line of bend(["base"], cwd).out.split("\n")) {
    const d = /^def ([A-Z]\w*)[(<:]/.exec(line);
    if (d) names.add(d[1]!);
  }
  return names;
}
