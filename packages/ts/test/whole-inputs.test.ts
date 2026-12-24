// The key of a whole build: what changes it, on a disk in memory.
import { describe, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { API } from "typescript/async";
import { digestOfText, type Files, type FolderEntry } from "@bend-bridge/core/host";
import { parseConfig } from "../src/generator/config.ts";
import { MISSING } from "../src/generator/file-hashes.ts";
import { filesUnder } from "../src/generator/files-under.ts";
import { planOf } from "../src/generator/plan.ts";
import { leftOutFiles } from "../src/generator/read/left-out.ts";
import { stepRecord } from "../src/generator/step-record.ts";
import { traceOf } from "../src/generator/trace.ts";
import type { TsProject } from "../src/generator/ts-project.ts";
import { foundBy, lookAt, toolsOf, wholeDigest, wholeOf, type Look } from "../src/generator/whole-inputs.ts";

const plan = planOf(parseConfig('{ "prove": ["src/pay/**", "../shared/**"] }', "bend-ts.json"), "/app/bend-ts.json");
/** A look at `files`, whose folders are those the paths name. */
function lookOf(files: ReadonlyMap<string, string>): Look {
  const entriesOf = (folder: string): readonly FolderEntry[] => {
    const inside = [...files.keys()].filter((f) => f.startsWith(`${folder}/`)).map((f) => f.slice(folder.length + 1).split("/"));
    return [...new Map(inside.map(([name = "", ...rest]) => [name, { name, kind: rest.length ? "folder" : "file" } as const])).values()];
  };
  return {
    hashOf: (path) => Promise.resolve(files.has(path) ? digestOfText(files.get(path) ?? "") : MISSING),
    list: (path) => {
      const entries = entriesOf(path);
      return Promise.resolve(entries.length ? { id: path, entries } : undefined);
    },
  };
}
const APP = new Map([
  ["/app/tsconfig.json", '{ "include": ["src"] }'],
  ["/app/package.json", "{}"],
  ["/app/src/pay.ts", "export const pay = 1;"],
  ["/app/src/other.ts", "export {};"],
  // The project leaves these out.
  ["/shared/fee.ts", "const fee = 1;"],
  ["/app/scripts/run.ts", "run();"],
  ["/app/apps/two/bend-ts.json", "{}"],
  ["/app/apps/two/run.ts", "run();"],
  ["/app/node_modules/kinds/package.json", "{}"],
  ["/app/node_modules/kinds/index.d.ts", "export {};"],
]);
const INPUT = { bend: { version: () => Promise.resolve("2.0.41") }, pkg: { name: "@bend-bridge/ts", version: "0.1.0", digest: () => Promise.resolve("code") }, typescript: "7.1.2", seed: 1 };

/** The whole key of a build of {@link APP}. */
async function wholeOfApp() {
  const app = { sources: ["/app/src/pay.ts"], program: { config: "/app/tsconfig.json", files: ["/app/src/pay.ts", "/app/src/other.ts", "/app/node_modules/kinds/index.d.ts"], texts: new Map<string, string>() } };
  const whole = await wholeOf(lookOf(APP), plan, await toolsOf(INPUT), app, foundBy({ read: (f) => APP.get(f) }, plan, app), []);
  if (!whole) throw new Error("no whole key");
  return whole;
}
/** The digest the next build finds, with `input` and with `files` changed; undefined removes one. */
async function digestLater(input: typeof INPUT, files: Readonly<Record<string, string | undefined>> = {}): Promise<string> {
  const now = new Map(APP);
  for (const [path, text] of Object.entries(files)) {
    if (text === undefined) now.delete(path);
    else now.set(path, text);
  }
  return wholeDigest(await toolsOf(input), await lookAt(lookOf(now), plan, await wholeOfApp(), []));
}

describe("the key of a whole build", () => {
  test("is the same when nothing changed", async () => {
    expect(await digestLater(INPUT)).toBe((await wholeOfApp()).digest);
  });

  const tools: readonly (readonly [string, typeof INPUT])[] = [
    ["the name generated files import bend-ts by", { ...INPUT, pkg: { ...INPUT.pkg, name: "@fork/ts" } }],
    ["bend-ts's version", { ...INPUT, pkg: { ...INPUT.pkg, version: "0.2.0" } }],
    ["bend-ts's code", { ...INPUT, pkg: { ...INPUT.pkg, digest: () => Promise.resolve("rebuilt") } }],
    ["Bend's version", { ...INPUT, bend: { version: () => Promise.resolve("2.0.42") } }],
    ["TypeScript's version", { ...INPUT, typescript: "7.1.3" }],
    ["the seed", { ...INPUT, seed: 2 }],
  ];
  test.each(tools)("changes with %s", async (_, input) => {
    expect(await digestLater(input)).not.toBe((await wholeOfApp()).digest);
  });

  const files: readonly (readonly [string, Readonly<Record<string, string | undefined>>])[] = [
    ["a source no proof is about", { "/app/src/other.ts": "export const x = 1;" }],
    ["a new source", { "/app/src/more.laws.ts": "" }],
    ["a new laws file outside the project's sources", { "/app/scripts/run.laws.ts": "" }],
    ["the first export of one in a listed folder beside the app", { "/shared/fee.ts": "export const fee = 1;" }],
    ["a tag in a source that the project leaves out", { "/app/scripts/run.ts": "/** @bend-ts */\nexport function run() {}" }],
    ["a folder below that is no longer another app", { "/app/apps/two/bend-ts.json": undefined }],
    ["a source that is gone", { "/app/src/other.ts": undefined }],
    ["a type in a package", { "/app/node_modules/kinds/index.d.ts": "export type K = 1;" }],
    ["a package's package.json", { "/app/node_modules/kinds/package.json": '{ "types": "x.d.ts" }' }],
    ["the tsconfig", { "/app/tsconfig.json": "{}" }],
    ["a lock file above the project", { "/bun.lock": "" }],
    ["a new package of ambient types", { "/app/node_modules/@types/node/index.d.ts": "" }],
    ["the config, when there was none", { "/app/bend-ts.json": "{}" }],
    ["the developer's proofs, when there were none", { "/app/bend/proofs.bend": "" }],
  ];
  test.each(files)("changes with %s", async (_, changed) => {
    expect(await digestLater(INPUT, changed)).not.toBe((await wholeOfApp()).digest);
  });

  test("is the same when a source of another app below changed", async () => {
    expect(await digestLater(INPUT, { "/app/apps/two/run.ts": "export const run = 1;" })).toBe((await wholeOfApp()).digest);
  });
});

/** What `leftOutFiles` says of an app whose project has `project`, and whose folders hold `out` too. */
async function leftOutOf(project: readonly string[], out: Readonly<Record<string, string>>): Promise<{ readonly problems: readonly (readonly string[])[]; readonly files: readonly string[]; readonly parsed: readonly string[] }> {
  const texts = new Map([...project.map((f) => [f, "export const x = 1;"] as const), ...Object.entries(out)]);
  const place = { list: lookOf(texts).list, read: (f: string) => Promise.resolve(texts.get(f)), identity: (f: string) => f.replace("/linked/", "/src/") };
  const api = new API({ cwd: import.meta.dir });
  const parsed: string[] = [];
  const parsedAlone: TsProject["parsedAlone"] = async ({ fileName, text }) => {
    parsed.push(fileName);
    return (await api.createSourceFile(fileName, text)).sourceFile;
  };
  try {
    const { files, problems } = await leftOutFiles(place, plan, { appFiles: project.map((fileName) => ({ fileName, text: "" })), parsedAlone }, { tag: "bend-ts", runtime: "@bend-bridge/ts" });
    return { problems: problems.map((p) => [p.where, p.problem, p.fix]), files: files.map(({ fileName }) => fileName), parsed };
  } finally {
    await api.close();
  }
}
const LEAVES_OUT = "your tsconfig.json leaves this file out,";

test("every laws file of the app, and every file with an export in a listed folder, that the project leaves out is a problem", async () => {
  const { problems, parsed } = await leftOutOf(["/app/src/pay.ts", "/app/src/pay.laws.ts", "/app/src/pay/fee.ts"], {
    "/app/src/old.laws.ts": "",
    "/app/scripts/deep/run.laws.ts": "",
    "/app/src/pay/late.ts": "export const late = 1;",
    "/app/src/pay/late.test.ts": "check();",
    "/app/src/pay/late.d.ts": "export const late: number;",
    "/shared/tax.ts": "export function tax() {}",
    // Another app, a package, a hidden folder, and a link to a file that the project has.
    "/app/apps/two/bend-ts.json": "{}",
    "/app/apps/two/src/two.laws.ts": "",
    "/app/node_modules/kinds/kinds.laws.ts": "",
    "/app/.cache/old.laws.ts": "",
    "/app/linked/pay.laws.ts": "",
  });
  const LAWS = ["so its laws aren't read", "include it in tsconfig.json, or remove the file"] as const;
  const LISTED = ['and "prove" in bend-ts.json lists its folder, so what it exports isn\'t read', 'include it in tsconfig.json, or list only the files to prove under "prove"'] as const;
  const expected = [["../shared/tax.ts", LISTED], ["scripts/deep/run.laws.ts", LAWS], ["src/old.laws.ts", LAWS], ["src/pay/late.ts", LISTED]] as const;
  expect(problems).toEqual(expected.map(([where, [lost, fix]]) => [where, `${LEAVES_OUT} ${lost}`, fix]));
  expect(parsed).toEqual([]);
});

test("a tag, and a use of the runtime's `law`, in any file that the project leaves out is a problem at its line", async () => {
  const TAGGED = ["so what it tags @bend-ts isn't proven", "include it in tsconfig.json, or remove the tag"] as const;
  const LAW = ["so the laws it makes aren't read", "include it in tsconfig.json, or don't use `law` in it"] as const;
  const lost: Readonly<Record<string, readonly [text: string, line: number, why: readonly [string, string]]>> = {
    "/app/lib/doc.ts": ["const a = 1;\n/**\n * Adds.\n * @bend-ts\n */\nexport function add() {}", 6, TAGGED],
    "/app/lib/method.ts": ["class A {\n  /** @bend-ts */\n  add() {}\n}", 3, TAGGED],
    "/app/lib/imported.ts": ['import { eq } from "x";\nimport { law } from "@bend-bridge/ts";', 2, LAW],
    "/app/lib/renamed.ts": ['import { eq, law as rule } from "@bend-bridge/ts";', 1, LAW],
    "/app/lib/namespace.ts": ['import * as bend from "@bend-bridge/ts";\nexport const a = bend.law(() => bend.eq(1, 1));', 2, LAW],
    "/app/lib/passed-on.ts": ['export { law } from "@bend-bridge/ts";', 1, LAW],
    "/app/lib/later.ts": ['const load = async () => {\n  const { law: rule } = await import("@bend-bridge/ts");\n};', 2, LAW],
  };
  const fine: Readonly<Record<string, string>> = {
    "/app/test/pay.test.ts": 'import { pay } from "../src/pay.ts";\ncheck(pay);',
    // A tag or an import in a string is only text, and so is another tag or another package's `law`.
    "/app/test/strings.test.ts": "const a = `\n/** @bend-ts */\nexport function f() {}\nimport { law } from \"@bend-bridge/ts\";\n`;",
    "/app/test/other-tag.ts": "/** @bend-ts-ignore */\nexport function f() {}",
    "/app/test/other-law.ts": 'import type { Nat } from "@bend-bridge/ts";\nimport { law } from "physics";\nlaw();',
    "/app/test/namespace.ts": 'import * as bend from "@bend-bridge/ts";\n// It makes no law.\nbend.eq(1, 1);',
  };
  const { problems, files, parsed } = await leftOutOf(["/app/src/pay.ts"], { ...Object.fromEntries(Object.entries(lost).map(([f, [text]]) => [f, text])), ...fine });
  expect(problems).toEqual(Object.entries(lost).map(([f, [, line, [why, fix]]]) => [`${f.slice("/app/".length)}:${line}`, `${LEAVES_OUT} ${why}`, fix]).sort(([a = ""], [b = ""]) => (a < b ? -1 : 1)));
  expect(files.toSorted()).toEqual([...Object.keys(lost), ...Object.keys(fine)].sort());
  expect(parsed).not.toContain("/app/test/pay.test.ts");
});

test("the key changes with a source in a proven folder that the tsconfig leaves out", async () => {
  const proving = planOf(parseConfig('{ "prove": ["lib/**"] }', "bend-ts.json"), "/app/bend-ts.json");
  const files = new Map([...APP, ["/app/lib/left-out.ts", "type Hidden = 1;"]]);
  const app = { sources: [], program: { config: "/app/tsconfig.json", files: [], texts: new Map<string, string>() } };
  const tools = await toolsOf(INPUT);
  const whole = await wholeOf(lookOf(files), proving, tools, app, foundBy({ read: (f) => files.get(f) }, proving, app), []);
  if (!whole) throw new Error("no whole key");
  const later = async (): Promise<string> => wholeDigest(tools, await lookAt(lookOf(files), proving, whole, []));
  expect(await later()).toBe(whole.digest);
  files.set("/app/lib/left-out.ts", "export const hidden = 1;");
  expect(await later()).not.toBe(whole.digest);
});

test("a walk lists a folder that a link leads back to once, by the shortest path and then by name", async () => {
  const folders: Readonly<Record<string, readonly FolderEntry[]>> = {
    "/src": [{ name: "z", kind: "folder" }, { name: "b", kind: "folder" }, { name: "a.ts", kind: "file" }, { name: "node_modules", kind: "folder" }],
    "/src/b": [{ name: "up", kind: "folder" }, { name: "in.ts", kind: "file" }],
    "/src/node_modules": [{ name: "left-out.ts", kind: "file" }],
  };
  // `z` is a link to `b`, and `b/up` one back to `src`.
  const real: Readonly<Record<string, string>> = { "/src/z": "/src/b", "/src/b/up": "/src", "/src/z/up": "/src" };
  const list: Look["list"] = (path) => {
    const id = real[path.replaceAll("\\", "/")] ?? path;
    const entries = folders[id];
    return Promise.resolve(entries && { id, entries });
  };
  expect(await filesUnder(list, "/src", (name) => name.endsWith(".ts"))).toEqual([join("/src", "a.ts"), join("/src", "b", "in.ts")]);
});

test("a step whose Bend file was edited while Bend ran isn't kept", () => {
  const texts = new Map([["/app/bend/m.bend", "def a() -> Nat:\n  1n\n"]]);
  const files: Files = { read: (f) => texts.get(f), write: (f, text) => void texts.set(f, text), remove: (f) => void texts.delete(f), identity: (f) => dirname(f) };
  const steps = stepRecord(files, plan, ["2.0.41"], {});
  expect(steps.isDone("compile", "/app/bend/m.bend")).toBe(false);
  files.write("/app/bend/m.bend", "def a() -> Nat:\n  2n\n");
  steps.passed("compile", "/app/bend/m.bend");
  expect(steps.keys()).toEqual({});
  expect(steps.isDone("compile", "/app/bend/m.bend")).toBe(false);
  steps.passed("compile", "/app/bend/m.bend");
  expect(stepRecord(files, plan, ["2.0.41"], steps.keys()).isDone("compile", "/app/bend/m.bend")).toBe(true);
});

test("a trace counts what is asked of the disk, and the wait for questions asked side by side once", async () => {
  let now = 0;
  const trace = traceOf(() => now);
  const answers: ((value: undefined) => void)[] = [];
  const later = (): Promise<undefined> => new Promise((answer) => { answers.push(answer); });
  const disk = trace.disk({ read: later, stateOf: later, list: later });
  const asked = [disk.read("/a"), disk.stateOf("/a"), disk.stateOf("/b"), disk.list("/")];
  now = 30;
  for (const answer of answers) answer(undefined);
  await Promise.all(asked);
  now = 100;
  expect(trace.line()).toBe("bend-ts trace: 1 text(s) read, 2 question(s) of how a file stands, 1 folder(s) listed, 0 file(s) written or removed; waited 30 ms for them, of 100 ms");
});
