/**
 * The installed Bend a build uses: the real `bend` binary, found once, and what bend-bridge asks it.
 *
 * Found via BEND_BIN, then `bend` on PATH, then the installer's default location
 * (~/.bend/bin/bend). Bend runs on Linux and macOS only, so on Windows it is always
 * the `bend` installed in WSL, run through wsl.exe (BEND_BIN, if set, is its Linux path).
 *
 * @module
 */
import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { delimiter, join, resolve as absolute } from "node:path";
import type { Readable } from "node:stream";
import type { BendRun, StartBend } from "./workspace.ts";

/** Thrown when no usable `bend` binary is found. */
export class BendNotFoundError extends Error {
  override readonly name = "BendNotFoundError";
}

/** Where to look for bend: the environment variables BEND_BIN and PATH, the home folder, and the platform. */
export type BendPlace = { readonly bendBin: string | undefined; readonly path: string | undefined; readonly home: string; readonly platform: NodeJS.Platform };

/** How to start bend: the program to spawn, and the arguments that go before bend's own. */
type BendCommand = { readonly exe: string; readonly prefix: readonly string[] };

/** How long `bend version` may take, in milliseconds. A program that gives no version by then is no bend. */
const PROBE_LIMIT = 10_000;

/** How long WSL may take to say where its bend is, in milliseconds: it may have to start first. */
const WSL_LIMIT = 60_000;

/** How long `bend base`, which prints the Base library, may take, in milliseconds. */
const BASE_LIMIT = 60_000;

/** The `bend` installed in WSL, run through wsl.exe (WSL starts in the Linux path of the Windows cwd). */
function wslBend(): BendCommand | undefined {
  const r = spawnSync("wsl.exe", ["-e", "sh", "-c", 'command -v bend || echo "$HOME/.bend/bin/bend"'], { encoding: "utf8", timeout: WSL_LIMIT });
  const path = r.error || r.status !== 0 ? "" : r.stdout.trim();
  return path ? { exe: "wsl.exe", prefix: ["-e", path] } : undefined;
}

/** The files that `program` names, best first: itself, or for a bare `bend` each one in a folder of `path`. */
const filesNamed = (program: string, path = ""): readonly string[] =>
  (program === "bend" ? path.split(delimiter).filter((folder) => folder !== "").map((folder) => join(folder, program)) : [program]).map((file) => absolute(file)).filter((file) => existsSync(file));

/** The ways to start bend at `place`, best first. */
const candidates = ({ bendBin, path, home, platform }: BendPlace): BendCommand[] =>
  platform === "win32"
    ? [...(bendBin ? [{ exe: "wsl.exe", prefix: ["-e", bendBin] }] : []), wslBend()].filter((c): c is BendCommand => !!c)
    : [...new Set([...(bendBin ? [bendBin] : []), "bend", join(home, ".bend", "bin", "bend")].flatMap((program) => filesNamed(program, path)))]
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

/** What a run that was stopped at its limit gives. */
const STOPPED: BendRun = { ok: false, out: "", isStopped: true };

/** The processes that `pid` started, at any depth. Where BEND_BIN is a script, Bend is one of them. */
function startedBy(pid: number): readonly number[] {
  const { stdout, error } = spawnSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" });
  const rows = error ? [] : stdout.trim().split("\n").map((row) => row.trim().split(/\s+/).map(Number));
  const under = (parent: number): readonly number[] => rows.flatMap(([id, by]) => (id !== undefined && by === parent ? [id, ...under(id)] : []));
  return under(pid);
}

/** Stops `child` and every process it started, at once. */
function stopAll(child: ChildProcessByStdio<null, Readable, Readable>): void {
  const started = child.pid === undefined ? [] : startedBy(child.pid);
  child.kill("SIGKILL");
  for (const id of started) {
    try {
      process.kill(id, "SIGKILL");
    } catch {
      // It ended by itself.
    }
  }
  // A process that still held these would keep this one alive.
  child.stdout.destroy();
  child.stderr.destroy();
}

/** One run of `command`, killed at its limit. Rejects with {@link BendNotFoundError} when it can't be started. */
const runCommand = (command: BendCommand, args: readonly string[], cwd?: string, limit?: number): Promise<BendRun> =>
  new Promise((resolve, reject) => {
    const { exe, args: all } = spawned(command, args, limit);
    const start = performance.now();
    const child = spawn(exe, all, { ...(cwd !== undefined && { cwd }), stdio: ["ignore", "pipe", "pipe"] });
    const printed = { stdout: "", stderr: "" };
    for (const stream of ["stdout", "stderr"] as const) child[stream].setEncoding("utf8").on("data", (text: string) => { printed[stream] += text; });
    const timer = limit === undefined ? undefined : setTimeout(() => {
      stopAll(child);
      resolve(STOPPED);
    }, limit);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new BendNotFoundError(`bend-bridge: could not run bend: ${error.message}`));
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      // While this process was busy, the limit in WSL may have come before the one here.
      resolve(limit !== undefined && performance.now() - start >= limit ? STOPPED : runOf(status, printed.stdout, printed.stderr));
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

/** The program that `command` starts, as a message names it. */
const pathOf = ({ exe, prefix }: BendCommand): string => (exe === "wsl.exe" ? `${prefix.at(-1)} in WSL` : exe);

/** The first of the ways to start bend that says its version within `limit`, and that version. */
async function findBend(place: BendPlace, limit: number): Promise<{ readonly command: BendCommand; readonly version: string }> {
  const silent: string[] = [];
  for (const command of candidates(place)) {
    const { ok, out, isStopped } = await runCommand(command, ["version"], undefined, limit).catch((): BendRun => ({ ok: false, out: "" }));
    if (ok) return { command, version: /(\d+\.\d+\.\d+)/.exec(out)?.[1] ?? out };
    if (isStopped) silent.push(pathOf(command));
  }
  if (silent.length)
    throw new BendNotFoundError(`bend-bridge: no usable \`bend\` was found. \`bend version\` gave no answer in ${limit / 1000} s from ${silent.join(" or ")}. Set BEND_BIN to the path of a bend that works.`);
  throw new BendNotFoundError(
    "bend-bridge: the `bend` command was not found. Install Bend 2 (https://github.com/bendlang/bend), " +
      "put it on PATH, or set BEND_BIN to its path. On Windows, install it in WSL: bend-bridge runs it through wsl.exe.",
  );
}

/** The names in what `bend base` prints. */
const namesOfBase = (printed: string): ReadonlySet<string> =>
  new Set(printed.split("\n").flatMap((line) => (/^type ([\w.]+)/.exec(line) ?? /^\s+([A-Z][\w.]*)\{/.exec(line) ?? /^def ([A-Z]\w*)[(<:]/.exec(line))?.slice(1, 2) ?? []));

/** The bend binary at `place`. Each way to start it has `probeLimit` milliseconds to say its version. */
export function nodeBend(place: BendPlace, probeLimit = PROBE_LIMIT): InstalledBend {
  const found = once(() => findBend(place, probeLimit));
  const run: StartBend = async (args, cwd, limit) => runCommand((await found()).command, args, cwd, limit);
  return {
    run,
    version: async () => (await found()).version,
    baseNames: once(async () => {
      const { command } = await found();
      const { ok, out } = await runCommand(command, ["base"], undefined, BASE_LIMIT);
      // Without these names a generated one could take the place of one of Base's.
      if (!ok) throw new BendNotFoundError(`bend-bridge: \`bend base\` gave no list of names from ${pathOf(command)}${out ? `: ${out}` : ""}`);
      return namesOfBase(out);
    }),
  };
}

/** The cores one run of Bend's checker keeps busy, about: it runs on several threads. */
const CORES_PER_CHECK = 3;

/** The most checks to run at once on this machine, at least one, so that together they ask for no more cores than it has. */
export const checksAtOnce = (): number => Math.max(1, Math.floor(availableParallelism() / CORES_PER_CHECK));
