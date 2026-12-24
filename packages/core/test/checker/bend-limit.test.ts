// The time limit of one run of the installed Bend: a proof that never ends is stopped, and every process of its with it.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { nodeBend } from "../../src/host.ts";
import { installed } from "./checkers.ts";

/** Bend checks this by counting down from four thousand million, one step at a time. */
const RUNAWAY = `import Base

def run(n: Nat, acc: Nat) -> Nat:
  match n:
    case 0n:
      acc
    case 1n+m:
      run(m, 1n+acc)

law long:
  {run(4000000000n, 0n) == 0n : Nat}

def long():
  {==}
`;

const TIMEOUT = 120_000;
const dir = mkdtempSync(join(tmpdir(), "bend-limit-"));

/** A script that starts the installed Bend and waits for it, so Bend is a process of the script's. */
function wrapped(): string {
  const at = join(dir, "bend-wrapper");
  writeFileSync(at, `#!/bin/sh\n"\${BEND_BIN:-$(command -v bend || echo "$HOME/.bend/bin/bend")}" "$@"\nexit $?\n`);
  chmodSync(at, 0o755);
  return at;
}

const STARTS = [
  { what: "bend", run: installed },
  { what: "a script that runs bend", run: nodeBend({ bendBin: wrapped(), home: homedir(), platform: process.platform }).run },
];

for (const [i, { what, run }] of STARTS.entries()) {
  test(`${what} over its limit is stopped, says so, and leaves no process`, async () => {
    const file = `runaway-${process.pid}-${i}.bend`;
    writeFileSync(join(dir, file), RUNAWAY);
    expect(await run([file, "--check-only"], dir, 2000)).toEqual({ ok: false, out: "", isStopped: true });
    await new Promise((done) => { setTimeout(done, 500); });
    expect(spawnSync("ps", ["-A", "-o", "args="], { encoding: "utf8" }).stdout).not.toContain(file);
  }, TIMEOUT);

  test(`${what} within its limit gives its answer`, async () => {
    writeFileSync(join(dir, "holds.bend"), "import Base\n\nlaw holds:\n  {1n == 1n : Nat}\n\ndef holds():\n  {==}\n");
    const { ok, out, isStopped } = await run(["holds.bend", "--check-only"], dir, 60_000);
    expect({ ok, isStopped }).toEqual({ ok: true, isStopped: undefined });
    expect(out).toContain("ALL PROOFS CHECK");
  }, TIMEOUT);
}
