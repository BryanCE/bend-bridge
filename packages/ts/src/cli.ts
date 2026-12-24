#!/usr/bin/env node
/**
 * bend-ts: build proven Bend code into typed TypeScript.
 *
 *   bend-ts build [config] [--force]    default config: ./bend-ts.json, which may be missing
 *   bend-ts check [config]    fails when anything changed since the last build
 *   bend-ts --version
 *   bend-ts --help
 *
 * @module
 */
import { BendNotFoundError } from "@bend-bridge/core/host";
import { BuildError } from "./generator/build-error.ts";
import { buildProject, checkProject, ownPackage } from "./generator/project.ts";

/** The flag that has a build run every step. */
const FORCE = "--force";

const HELP = `bend-ts: call formally proven Bend code from TypeScript, with your own types.

usage:
  bend-ts build [config]   read your TS types and @bend-ts functions, translate them to Bend,
                           prove the laws, compile, write typed bindings and proven entries
                           (config defaults to ./bend-ts.json, which may be missing; every field is optional).
                           With nothing changed since the last build it ends at once; --force runs every step
  bend-ts check [config]   exit 1 when a source, law, proof or output changed since the last
                           build (run it in your app's build or CI)
  bend-ts --version
  bend-ts --help

docs: https://github.com/BryanCE/bend-bridge/tree/main/packages/ts#readme`;

async function main(argv: string[]): Promise<number> {
  const [cmd, ...given] = argv;
  if (cmd === "--version" || cmd === "-v") return console.log(ownPackage().version), 0;
  if (!cmd || cmd === "--help" || cmd === "-h") return console.log(HELP), cmd ? 0 : 1;
  const isForced = cmd === "build" && given.includes(FORCE);
  const [config, ...rest] = isForced ? given.filter((arg) => arg !== FORCE) : given;
  if ((cmd !== "build" && cmd !== "check") || rest.length || config?.startsWith("--")) return console.error(`bend-ts: unknown arguments: ${argv.join(" ")}\n\n${HELP}`), 2;
  try {
    if (cmd === "check") {
      const changes = await checkProject(config);
      if (!changes.length) return console.log("bend-ts: the build is current."), 0;
      console.error(`${changes.map((c) => `  - ${c}`).join("\n")}\n\nbend-ts: ${changes.length} change(s) since the last build; run bend-ts build`);
      return 1;
    }
    const { proofStatus, isUnchanged } = await buildProject(config, { isForced, log: (line) => console.log(line) });
    console.log(`${isUnchanged ? "" : "\n"}bend-ts: done. ${proofStatus}.`);
    return 0;
  } catch (e) {
    if (e instanceof BuildError) {
      if (e.details) console.error(`\n${e.details}`);
      console.error(`\nbend-ts: ${e.message}`);
      return 1;
    }
    if (e instanceof BendNotFoundError) return console.error(e.message), 1;
    throw e;
  }
}

process.exitCode = await main(process.argv.slice(2));
