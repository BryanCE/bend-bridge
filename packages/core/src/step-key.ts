/**
 * Keys that say whether a build step's inputs are the ones it last ran on. A key is a hash of everything the step's result depends
 * on, so a step whose key is unchanged gives the same result, and may be skipped.
 *
 * @module
 */
import { createHash } from "node:crypto";
import { relative } from "node:path";
import { filesBehind } from "./bend-files.ts";
import type { Files } from "./workspace.ts";

/** The hash of these parts, which can't be read as any other list of parts. */
export const digestOf = (parts: readonly unknown[]): string => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

/** The hash of a file's text. A byte order mark at its start doesn't count: some readers drop it. */
export const digestOfText = (text: string): string => createHash("sha256").update(text.replace(/^\uFEFF/, "")).digest("hex");

/** The key of a step that runs Bend on `entry`: the text of every file behind it ({@link filesBehind}), each by its path from `root`, and `tools`, what else the result depends on (versions, options). */
export const bendStepKey = (files: Pick<Files, "read" | "real">, entry: string, root: string, tools: readonly (string | boolean)[]): string =>
  digestOf([tools, [...filesBehind(files, entry)].map(([path, source]) => [relative(root, path), digestOfText(source)])]);
