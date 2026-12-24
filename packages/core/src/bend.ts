/**
 * The installed Bend a build uses: the real `bend` binary, found once, and what bend-bridge asks it.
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
import type { BendRun, StartBend } from "./workspace.ts";

/** Thrown when no usable `bend` binary is found. */
export class BendNotFoundError extends Error {
  override readonly name = "BendNotFoundError";
}

/** Where to look for bend: the environment variable and home folder it is found by, and the platform. */
export type BendPlace = { readonly bendBin: string | undefined; readonly home: string; readonly platform: NodeJS.Platform };

/** How to start bend: the program to spawn, and the arguments that go before bend's own. */
type BendCommand = { readonly exe: string; readonly prefix: readonly string[] };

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

/** What to spawn for a run of `command` with `args`, which may take `limit` milliseconds at most. */
function spawned({ exe, prefix }: BendCommand, args: readonly string[], limit: number | undefined): { readonly exe: string; readonly args: readonly string[] } {
  if (exe !== "wsl.exe") return { exe, args: [...prefix, ...args] };
  // Killing wsl.exe may leave the Linux process it started running, so that one has a limit of its own.
  const [run = "-e", ...bend] = prefix;
  const timed = limit === undefined ? [] : ["timeout", "-s", "KILL", String(Math.ceil(limit / 1000) + WSL_GRACE)];
  // Through wsl.exe, a relative path from path.relative() needs forward slashes.
  return { exe, args: [run, ...timed, ...bend, ...args.map((a) => a.replace(/\\/g, "/"))] };
}

/** What a run of bend that ended with `status` gives. The "a newer bend is available" notice is dropped. */
const runOf = (status: number | null, stdout: string, stderr: string): BendRun => ({
  ok: status === 0,
  out: `${stdout}${stderr}`.split("\n").filter((l) => !l.includes("is available: run bend update")).join("\n").trim(),
});

/** One run of `command`, killed at its limit. Rejects with {@link BendNotFoundError} when it can't be started. */
const runCommand = (command: BendCommand, args: readonly string[], cwd?: string, limit?: number): Promise<BendRun> =>
  new Promise((resolve, reject) => {
    const { exe, args: all } = spawned(command, args, limit);
    const child = spawn(exe, all, { ...(cwd !== undefined && { cwd }), stdio: ["ignore", "pipe", "pipe"] });
    const printed = { stdout: "", stderr: "" };
    for (const stream of ["stdout", "stderr"] as const) child[stream].setEncoding("utf8").on("data", (text: string) => { printed[stream] += text; });
    const timer = limit === undefined ? undefined : setTimeout(() => {
      child.kill("SIGKILL");
      resolve({ ok: false, out: "", isStopped: true });
    }, limit);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new BendNotFoundError(`bend-bridge: could not run bend: ${error.message}`));
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve(runOf(status, printed.stdout, printed.stderr));
    });
  });

/** The bend on this machine. It is looked for on the first thing asked of it, and each fact about it is asked for once. Everything rejects with {@link BendNotFoundError} when there is none. */
export type InstalledBend = {
  readonly run: StartBend;
  /** Its version, e.g. "2.0.40". */
  readonly version: () => Promise<string>;
  /**
   * Names its Base library already uses, so generated names never collide with them: its types, their constructors, and the
   * types it defines with `def` (`Pair`, `Or`, `IO`).
   */
  readonly baseNames: () => Promise<ReadonlySet<string>>;
};

/** What `ask` gives, asked for on the first call only. */
const once = <Fact>(ask: () => Promise<Fact>): (() => Promise<Fact>) => {
  let asked: Promise<Fact> | undefined;
  return () => (asked ??= ask());
};

/** The first of the ways to start bend that says its version, and that version. */
async function findBend(place: BendPlace): Promise<{ readonly command: BendCommand; readonly version: string }> {
  for (const command of candidates(place)) {
    const { ok, out } = await runCommand(command, ["version"]).catch((): BendRun => ({ ok: false, out: "" }));
    if (ok) return { command, version: /(\d+\.\d+\.\d+)/.exec(out)?.[1] ?? out };
  }
  throw new BendNotFoundError(
    "bend-bridge: the `bend` command was not found. Install Bend 2 (https://github.com/bendlang/bend), " +
      "put it on PATH, or set BEND_BIN to its path. On Windows, install it in WSL: bend-bridge runs it through wsl.exe.",
  );
}

/** The names in what `bend base` prints. */
const namesOfBase = (printed: string): ReadonlySet<string> =>
  new Set(printed.split("\n").flatMap((line) => (/^type ([\w.]+)/.exec(line) ?? /^\s+([A-Z][\w.]*)\{/.exec(line) ?? /^def ([A-Z]\w*)[(<:]/.exec(line))?.slice(1, 2) ?? []));

/** The bend binary at `place`. */
export function nodeBend(place: BendPlace): InstalledBend {
  const found = once(() => findBend(place));
  const run: StartBend = async (args, cwd, limit) => runCommand((await found()).command, args, cwd, limit);
  return {
    run,
    version: async () => (await found()).version,
    baseNames: once(async () => namesOfBase((await runCommand((await found()).command, ["base"])).out)),
  };
}

/** The cores one run of Bend's checker keeps busy, about: it runs on several threads. */
const CORES_PER_CHECK = 3;

/** The most checks to run at once on this machine, at least one, so that together they ask for no more cores than it has. */
export const checksAtOnce = (): number => Math.max(1, Math.floor(availableParallelism() / CORES_PER_CHECK));
