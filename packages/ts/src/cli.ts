#!/usr/bin/env node
/**
 * bend-ts: build proven Bend code into typed TypeScript.
 *
 *   bend-ts build [config]    default config: ./bend-ts.json, which may be missing
 *   bend-ts check [config]    fails when anything changed since the last build
 *   bend-ts --version
 *   bend-ts --help
 *
 * @module
 */
import { readFileSync } from "node:fs";
import { BendNotFoundError } from "@bend-bridge/core";
import { NO_TYPESCRIPT } from "./generator/project-typescript.ts";
import type * as Pipeline from "./generator/index.ts";

const HELP = `bend-ts: call formally proven Bend code from TypeScript, with your own types.

usage:
  bend-ts build [config]   read your TS types and @bend-ts functions, translate them to Bend,
                           prove the laws, compile, write typed bindings and proven entries
                           (config defaults to ./bend-ts.json, which may be missing; every field is optional)
  bend-ts check [config]   exit 1 when a source, law, proof or output changed since the last
                           build (run it in your app's build or CI)
  bend-ts --version
  bend-ts --help

docs: https://github.com/BryanCE/bend-bridge/tree/main/packages/ts#readme`;

const version = (): string =>
  (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;

/** The build pipeline reads your types with TypeScript (an optional peer), so it loads only for `build`. */
async function loadBuild(): Promise<typeof Pipeline | undefined> {
  try {
    return await import("./generator/index.ts");
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ERR_MODULE_NOT_FOUND" && e.message.includes("typescript")) return undefined;
    throw e;
  }
}

async function main(argv: string[]): Promise<number> {
  const [cmd, config, ...rest] = argv;
  if (cmd === "--version" || cmd === "-v") return console.log(version()), 0;
  if (!cmd || cmd === "--help" || cmd === "-h") return console.log(HELP), cmd ? 0 : 1;
  if ((cmd !== "build" && cmd !== "check") || rest.length) return console.error(`bend-ts: unknown arguments: ${argv.join(" ")}\n\n${HELP}`), 2;
  const pipeline = await loadBuild();
  if (!pipeline) return console.error(`bend-ts: ${NO_TYPESCRIPT}`), 1;
  const { buildProject, checkProject, BuildError } = pipeline;
  try {
    if (cmd === "check") {
      const changes = await checkProject(config);
      if (!changes.length) return console.log("bend-ts: the build is current."), 0;
      console.error(`${changes.map((c) => `  - ${c}`).join("\n")}\n\nbend-ts: ${changes.length} change(s) since the last build; run bend-ts build`);
      return 1;
    }
    const r = await buildProject(config, (l) => console.log(l));
    console.log(`\nbend-ts: done. ${r.proofStatus}.`);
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
