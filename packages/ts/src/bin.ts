#!/usr/bin/env node
/**
 * The `bend-ts` command: runs the bend-ts binary compiled for this platform (an optional
 * dependency, @bend-bridge/ts-<platform>-<arch>) when it is installed, else the JavaScript CLI.
 *
 * @module
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/** The compiled bend-ts for this platform, or undefined when its package isn't installed. */
function platformBinary(): string | undefined {
  try {
    const exe = join(dirname(createRequire(import.meta.url).resolve(`@bend-bridge/ts-${process.platform}-${process.arch}/package.json`)), "bend-ts");
    return existsSync(exe) ? exe : undefined;
  } catch {
    return undefined;
  }
}

const exe = platformBinary();
if (exe) process.exitCode = spawnSync(exe, process.argv.slice(2), { stdio: "inherit" }).status ?? 1;
else await import("./cli.ts");
