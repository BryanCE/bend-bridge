// Running the bend binary (shared by the CLI and the tests).
import { spawnSync } from "node:child_process";

export const BEND = process.env.BEND_BIN ?? `${process.env.HOME}/.bend/bin/bend`;

export const runBend = (args: string[], cwd: string): { ok: boolean; out: string } => {
  const r = spawnSync(BEND, args, { cwd, encoding: "utf8" });
  if (r.error) throw new Error(`bend-ts: could not run ${BEND} (set BEND_BIN): ${r.error.message}`);
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.split("\n").filter((l) => !/is available: run bend update/.test(l)).join("\n").trim();
  return { ok: r.status === 0, out };
};

/** Names Bend's Base library already uses, so generated names never collide. */
export const bendBaseNames = (cwd: string): Set<string> => {
  const names = new Set<string>();
  for (const line of runBend(["base", "--types"], cwd).out.split("\n")) {
    const t = /^type ([\w.]+)/.exec(line) ?? /^\s+([A-Z][\w.]*)\{/.exec(line);
    if (t) names.add(t[1]!);
  }
  return names;
};
