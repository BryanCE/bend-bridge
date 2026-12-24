/**
 * The {@link Bend} and {@link StartBend} a build uses: the real `bend` binary, and what bend-bridge asks it.
 *
 * Found via BEND_BIN, then `bend` on PATH, then the installer's default location
 * (~/.bend/bin/bend). Bend runs on Linux and macOS only, so on Windows it is always
 * the `bend` installed in WSL, run through wsl.exe (BEND_BIN, if set, is its Linux path).
 *
 * @module
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import type { Bend, BendRun, StartBend } from "./workspace.ts";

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

/** How long the Linux side of a run through wsl.exe may outlive the limit, in seconds: long enough that the limit here comes first. */
const WSL_GRACE = 2;

/** What to spawn for one run of bend with `args`, by the bend at a place, found on its first run. `limit` is the longest it may take, in milliseconds. Throws {@link BendNotFoundError} when there is none. */
function commandAt(place: BendPlace): (args: readonly string[], limit?: number) => { readonly exe: string; readonly args: readonly string[] } {
  let found: BendCommand | undefined;
  const find = (): BendCommand => {
    found ??= candidates(place).find(works);
    if (found) return found;
    throw new BendNotFoundError(
      "bend-bridge: the `bend` command was not found. Install Bend 2 (https://github.com/bendlang/bend), " +
        "put it on PATH, or set BEND_BIN to its path. On Windows, install it in WSL: bend-bridge runs it through wsl.exe.",
    );
  };
  return (args, limit) => {
    const { exe, prefix } = find();
    if (exe !== "wsl.exe") return { exe, args: [...prefix, ...args] };
    // Killing wsl.exe may leave the Linux process it started running, so that one has a limit of its own.
    const [run = "-e", ...bend] = prefix;
    const timed = limit === undefined ? [] : ["timeout", "-s", "KILL", String(Math.ceil(limit / 1000) + WSL_GRACE)];
    // Through wsl.exe, a relative path from path.relative() needs forward slashes.
    return { exe, args: [run, ...timed, ...bend, ...args.map((a) => a.replace(/\\/g, "/"))] };
  };
}

/** What a run of bend that ended with `status` gives. The "a newer bend is available" notice is dropped. */
const runOf = (status: number | null, stdout: string, stderr: string): BendRun => ({
  ok: status === 0,
  out: `${stdout}${stderr}`.split("\n").filter((l) => !l.includes("is available: run bend update")).join("\n").trim(),
});

/** Why bend could not be started. */
const notRun = (error: Error): BendNotFoundError => new BendNotFoundError(`bend-bridge: could not run bend: ${error.message}`);

/** The bend binary at `place`, found on its first run, run while the caller waits. Throws {@link BendNotFoundError} when there is none. */
export function nodeBend(place: BendPlace): Bend {
  const commandFor = commandAt(place);
  return (args, cwd) => {
    const command = commandFor(args);
    const r = spawnSync(command.exe, command.args, { cwd, encoding: "utf8" });
    if (r.error) throw notRun(r.error);
    return runOf(r.status, r.stdout ?? "", r.stderr ?? "");
  };
}

/** The bend binary at `place`, found on its first run, run without blocking the caller, and killed at its limit. Rejects with {@link BendNotFoundError} when there is none. */
export function startNodeBend(place: BendPlace): StartBend {
  const commandFor = commandAt(place);
  return async (args, cwd, limit) => {
    const command = commandFor(args, limit);
    return new Promise((resolve, reject) => {
      const child = spawn(command.exe, command.args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
      const printed = { stdout: "", stderr: "" };
      for (const stream of ["stdout", "stderr"] as const) child[stream].setEncoding("utf8").on("data", (text: string) => { printed[stream] += text; });
      const timer = limit === undefined ? undefined : setTimeout(() => {
        child.kill("SIGKILL");
        resolve({ ok: false, out: "", isStopped: true });
      }, limit);
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(notRun(error));
      });
      child.on("close", (status) => {
        clearTimeout(timer);
        resolve(runOf(status, printed.stdout, printed.stderr));
      });
    });
  };
}

/** The cores one run of Bend's checker keeps busy, about: it runs on several threads. */
const CORES_PER_CHECK = 3;

/** The most checks to run at once on this machine, at least one, so that together they ask for no more cores than it has. */
export const checksAtOnce = (): number => Math.max(1, Math.floor(availableParallelism() / CORES_PER_CHECK));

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
