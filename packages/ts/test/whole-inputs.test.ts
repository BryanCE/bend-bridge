// The key of a whole build: what changes it, on a disk in memory.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { API } from "typescript/async";
import { digestOfText, type Disk, type Files, type FolderEntry } from "@bend-bridge/core/host";
import type { Asked } from "../src/generator/asked.ts";
import { BuildError } from "../src/generator/build-error.ts";
import { parseConfig } from "../src/generator/config.ts";
import { MISSING } from "../src/generator/file-hashes.ts";
import { filesUnder, sweep } from "../src/generator/files-under.ts";
import type { Whole } from "../src/generator/lock.ts";
import { planOf } from "../src/generator/plan.ts";
import { lawOf, lawPassedOnBy } from "../src/generator/read/law-calls.ts";
import { leftOutFiles } from "../src/generator/read/left-out.ts";
import { stepRecord } from "../src/generator/step-record.ts";
import { traceOf } from "../src/generator/trace.ts";
import type { TsProject } from "../src/generator/ts-project.ts";
import { takeTurn } from "../src/generator/turn.ts";
import { bendInputs, lookAt, toolsOf, wholeDigest, wholeOf, type Look } from "../src/generator/whole-inputs.ts";

const plan = planOf(parseConfig('{ "prove": ["src/pay/**", "../shared/**"] }', "bend-ts.json"), "/app/bend-ts.json");
/** A look at `files`, whose folders are those the paths name. `links` has where each link leads; no file is under a link's own path. A path in `changed` last changed at that time, any other at 0. */
function lookOf(files: ReadonlyMap<string, string>, links: Readonly<Record<string, string>> = {}, changed: Readonly<Record<string, number>> = {}): Look & Pick<Disk, "changedAt"> {
  const real = (path: string): string => {
    const link = Object.keys(links).find((from) => path === from || path.startsWith(`${from}/`));
    return link === undefined ? path : real(`${links[link]}${path.slice(link.length)}`);
  };
  const childrenOf = (paths: readonly string[], folder: string): readonly (readonly string[])[] =>
    paths.filter((f) => f.startsWith(folder === "/" ? "/" : `${folder}/`)).map((f) => f.slice(folder === "/" ? 1 : folder.length + 1).split("/"));
  const entriesOf = (path: string): readonly (FolderEntry & { readonly isLink: boolean })[] => {
    const folder = real(path);
    const own = childrenOf([...files.keys()], folder).map(([name = "", ...rest]) => ({ name, kind: rest.length ? "folder" : "file", isLink: false } as const));
    const linked = childrenOf(Object.keys(links), folder).map(([name = "", ...rest]) => ({ name, kind: "folder", isLink: rest.length === 0 } as const));
    return [...new Map([...linked, ...own].map((entry) => [entry.name, entry])).values()];
  };
  const isThere = (path: string): boolean => files.has(real(path)) || entriesOf(path).length > 0;
  return {
    hashOf: (path) => Promise.resolve(files.has(real(path)) ? digestOfText(files.get(real(path)) ?? "") : MISSING),
    list: (path) => {
      const entries = entriesOf(path);
      return Promise.resolve(entries.length ? { id: real(path), entries } : undefined);
    },
    named: (path, names) => Promise.resolve(new Map(entriesOf(path).filter(({ name }) => names.includes(name)).map(({ name, kind, isLink }) => [name, isLink ? "link" : kind] as const))),
    realOf: (path) => Promise.resolve(isThere(path) ? real(path) : undefined),
    changedAt: (path) => Promise.resolve(isThere(path) ? (changed[path] ?? 0) : undefined),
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
  // Two versions of a package, and the app's link to one of them.
  ["/store/kinds-1/package.json", "{}"],
  ["/store/kinds-1/index.d.ts", "export {};"],
  ["/store/kinds-2/package.json", "{}"],
  ["/store/kinds-2/index.d.ts", "export {};"],
]);
const LINKS = { "/app/node_modules/kinds": "/store/kinds-1" };
/** What TypeScript asks as it reads {@link APP}: `pay.ts` imports `kinds`, and `@sizes`, for which the tsconfig has two places. */
const ASKED: Asked = {
  read: ["/app/tsconfig.json", "/app/package.json", "/app/src/pay.ts", "/app/src/other.ts", "/store/kinds-1/package.json", "/store/kinds-1/index.d.ts"],
  listed: ["/app/src", "/app/node_modules/@types"],
  looked: ["/app/src/package.json", "/app/src/node_modules", "/app/src/node_modules/kinds", "/app/node_modules/kinds/index.d.ts", "/app/.generated/sizes.ts", "/app/src/other.ts"],
};
const PROGRAM = { files: ["/app/src/pay.ts", "/app/src/other.ts", "/store/kinds-1/index.d.ts", "bundled:///libs/lib.d.ts"], asked: ASKED, texts: new Map<string, string>() };
const INPUT = { bend: { version: () => Promise.resolve("2.0.41") }, pkg: { name: "@bend-bridge/ts", version: "0.1.0", digest: () => Promise.resolve("code") }, typescript: "7.1.2", seed: 1 };
/** What reading Bend files asks, of files with no links. */
const placeOf = (files: ReadonlyMap<string, string>): Pick<Files, "read" | "real"> => ({ read: (f) => files.get(f), real: (f) => f });

/** The whole key of a build of {@link APP} that started reading at 100, or why there is none. */
const keyOfApp = async (look = lookOf(APP, LINKS)): Promise<Whole | string> =>
  wholeOf(look, plan, await toolsOf(INPUT), { program: PROGRAM }, { bend: bendInputs(placeOf(APP), plan), outputs: [], since: 100 });
const isKey = (whole: Whole | string): Whole => {
  if (typeof whole === "string") throw new Error(whole);
  return whole;
};
const wholeOfApp = async (): Promise<Whole> => isKey(await keyOfApp());
/** The digest the next build finds, with `input`, with `files` changed, where undefined removes one, and with `links`. */
async function digestLater(input: typeof INPUT, files: Readonly<Record<string, string | undefined>> = {}, links: Readonly<Record<string, string>> = LINKS): Promise<string> {
  const now = new Map(APP);
  for (const [path, text] of Object.entries(files)) {
    if (text === undefined) now.delete(path);
    else now.set(path, text);
  }
  return wholeDigest(await toolsOf(input), await lookAt(lookOf(now, links), plan, await wholeOfApp(), []));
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
    ["a type in a package", { "/store/kinds-1/index.d.ts": "export type K = 1;" }],
    ["a package's package.json", { "/store/kinds-1/package.json": '{ "types": "x.d.ts" }' }],
    ["a package.json between the project's folder and a source", { "/app/src/package.json": "{}" }],
    ["a nearer copy of a package", { "/app/src/node_modules/kinds/index.d.ts": "" }],
    ["a file at a place TypeScript looked at first", { "/app/.generated/sizes.ts": "" }],
    ["the tsconfig", { "/app/tsconfig.json": "{}" }],
    ["a lock file above the project", { "/bun.lock": "" }],
    ["a new package of ambient types", { "/app/node_modules/@types/node/index.d.ts": "" }],
    ["the config, when there was none", { "/app/bend-ts.json": "{}" }],
    ["the developer's proofs, when there were none", { "/app/bend/proofs.bend": "" }],
  ];
  test.each(files)("changes with %s", async (_, changed) => {
    expect(await digestLater(INPUT, changed)).not.toBe((await wholeOfApp()).digest);
  });

  test("changes when a package's link leads to another version, and when it is gone", async () => {
    const { digest } = await wholeOfApp();
    expect(await digestLater(INPUT, {}, { "/app/node_modules/kinds": "/store/kinds-2" })).not.toBe(digest);
    expect(await digestLater(INPUT, {}, {})).not.toBe(digest);
  });

  test("is the same when a source of another app below changed, or a file nothing looked for", async () => {
    expect(await digestLater(INPUT, { "/app/apps/two/run.ts": "export const run = 1;" })).toBe((await wholeOfApp()).digest);
    expect(await digestLater(INPUT, { "/app/src/notes.md": "", "/store/kinds-3/index.d.ts": "" })).toBe((await wholeOfApp()).digest);
  });

  test("a folder that the one above it hasn't got isn't asked about", async () => {
    const asked: string[] = [];
    const look = lookOf(APP, LINKS);
    await lookAt({ ...look, named: (path, names) => (asked.push(path), look.named(path, names)) }, plan, await wholeOfApp(), []);
    expect(asked).toContain("/app/src");
    expect(asked).not.toContain("/app/src/node_modules");
  });

  const during: readonly (readonly [string, string])[] = [
    ["a file it read", "/app/src/other.ts"],
    ["a folder it listed, where a file came or went", "/app/src"],
    ["the project's own folder", "/app"],
    ["a package's link", "/app/node_modules/kinds"],
  ];
  test.each(during)("there is none when %s changed while TypeScript read", async (_, path) => {
    expect(isKey(await keyOfApp(lookOf(APP, LINKS, { [path]: 100 }))).digest).toBe((await wholeOfApp()).digest);
    expect(await keyOfApp(lookOf(APP, LINKS, { [path]: 101 }))).toContain("changed while this build read your project");
  });

  test("there is none when the disk has no time, or TypeScript says nothing of what it asks", async () => {
    expect(await wholeOf(lookOf(APP, LINKS), plan, await toolsOf(INPUT), { program: PROGRAM }, { bend: [], outputs: [], since: undefined })).toBeString();
    const silent = { files: PROGRAM.files, asked: { read: [], listed: [], looked: [] }, texts: PROGRAM.texts };
    expect(await wholeOf(lookOf(APP, LINKS), plan, await toolsOf(INPUT), { program: silent }, { bend: [], outputs: [], since: 100 })).toBeString();
  });

  test("the folder a build makes for its files isn't a change, and a file the developer adds to it later is", async () => {
    const outputs = ["/app/out/types.gen.ts", "/app/out/types.bend"];
    const app = { program: { ...PROGRAM, asked: { ...ASKED, looked: [...ASKED.looked, "/app/out", "/app/out/types.gen.ts", "/app/out/types.gen.tsx"] } } };
    const tools = await toolsOf(INPUT);
    const whole = isKey(await wholeOf(lookOf(APP, LINKS), plan, tools, app, { bend: [], outputs, since: 100 }));
    const later = async (more: readonly string[]): Promise<string> =>
      wholeDigest(tools, await lookAt(lookOf(new Map([...APP, ...[...outputs, ...more].map((f) => [f, ""] as const)]), LINKS), plan, whole, outputs));
    expect(await later([])).toBe(whole.digest);
    expect(await later(["/app/out/types.gen.tsx"])).not.toBe(whole.digest);
  });
});

/** The exports by which the app of these tests passes `law` on. */
const PASSED_ON = [{ file: "/app/src/kit.ts", name: "claim" }, { file: "/app/src/rule.ts", name: "default" }] as const;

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
    const { files, problems } = await leftOutFiles(place, plan, { appFiles: project.map((fileName) => ({ fileName, text: "" })), parsedAlone }, { tag: "bend-ts", laws: [lawOf("@bend-bridge/ts"), ...PASSED_ON.map(lawPassedOnBy)] });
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

test("a tag, and a use of the runtime's `law`, from the package or from a file of the app's, in any file that the project leaves out is a problem at its line", async () => {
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
    "/app/lib/all-of-it.ts": ['export * from "@bend-bridge/ts";', 1, LAW],
    "/app/lib/all-by-name.ts": ['export * as bend from "@bend-bridge/ts";', 1, LAW],
    "/app/lib/all-of-kit.ts": ['export * from "../src/kit.ts";', 1, LAW],
    // The app's own file gives `law` by another name, as its default, whole, or by a name tsconfig.json gives the file.
    "/app/lib/kit.ts": ['import { eq } from "x";\nimport { claim } from "../src/kit.ts";', 2, LAW],
    "/app/lib/kit-by-default.ts": ['import told from "../src/rule";', 1, LAW],
    "/app/lib/kit-whole.ts": ['import * as kit from "../src/kit";\nexport const a = kit.claim(() => 1);', 2, LAW],
    "/app/lib/kit-by-path.ts": ['import { claim } from "@/kit";', 1, LAW],
    "/app/lib/plain-comment.ts": ["\n// @bend-ts\nexport function g() {}", 2, TAGGED],
  };
  const fine: Readonly<Record<string, string>> = {
    "/app/test/pay.test.ts": 'import { pay } from "../src/pay.ts";\ncheck(pay);',
    // A tag or an import in a string is only text, and so is another tag or another package's `law`.
    "/app/test/strings.test.ts": "const a = `\n/** @bend-ts */\nexport function f() {}\nimport { law } from \"@bend-bridge/ts\";\n`;",
    "/app/test/other-tag.ts": "/** @bend-ts-ignore */\nexport function f() {}",
    "/app/test/other-law.ts": 'import type { Nat } from "@bend-bridge/ts";\nimport { law } from "physics";\nlaw();',
    "/app/test/other-kit.ts": 'import { claim } from "./kit.ts";\nimport { eq } from "../src/kit.ts";\nimport { told } from "../src/rule.ts";',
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
  const tools = await toolsOf(INPUT);
  const whole = isKey(await wholeOf(lookOf(files, LINKS), proving, tools, { program: PROGRAM }, { bend: [], outputs: [], since: 100 }));
  const later = async (): Promise<string> => wholeDigest(tools, await lookAt(lookOf(files, LINKS), proving, whole, []));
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
  const files: Files = { read: (f) => texts.get(f), write: (f, text) => void texts.set(f, text), remove: (f) => void texts.delete(f), identity: (f) => f, real: (f) => f, passing: (f) => f };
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
  const disk = trace.disk({ read: later, stateOf: later, list: later, named: () => Promise.resolve(new Map()), realOf: later, changedAt: later });
  const asked = [disk.read("/a"), disk.stateOf("/a"), disk.stateOf("/b"), disk.list("/")];
  now = 30;
  for (const answer of answers) answer(undefined);
  await Promise.all(asked);
  now = 100;
  expect(trace.line()).toBe("bend-ts trace: 1 text(s) read, 2 question(s) of how a file stands, 1 folder(s) listed, 0 file(s) written or removed; waited 30 ms for them, of 100 ms");
});

describe("a build's turn", () => {
  /** The disk and the processes of a machine where 7 and 8 run; `onSleep` is what others do while this build waits. */
  const machine = (held: string | undefined, onSleep: (holder: Map<string, string>, slept: number) => void = () => undefined) => {
    const there = new Map(held === undefined ? [] : [["/turn", held]]);
    let slept = 0;
    return {
      there,
      tools: {
        path: "/turn",
        id: 7,
        create: (path: string, text: string) => !there.has(path) && there.set(path, text) !== undefined,
        files: { read: (path: string) => there.get(path), remove: (path: string) => void there.delete(path) },
        isRunning: (id: number) => id === 7 || id === 8,
        sleep: (ms: number) => Promise.resolve(onSleep(there, (slept += ms))),
      },
    };
  };

  test("starts at once when no other build runs, or one that was killed left its file, and leaves nothing", async () => {
    for (const held of [undefined, "9"]) {
      const { there, tools } = machine(held);
      const { hasWaited, end } = await takeTurn(tools, () => { throw new Error("it waited"); });
      expect(hasWaited).toBe(false);
      expect(there.get("/turn")).toBe("7");
      end();
      expect(there.size).toBe(0);
    }
  });

  test("waits for a build that runs, and says so once", async () => {
    const { tools } = machine("8", (there, slept) => { if (slept === 500) there.delete("/turn"); });
    const waited: number[] = [];
    expect((await takeTurn(tools, (id) => { waited.push(id); })).hasWaited).toBe(true);
    expect(waited).toEqual([8]);
  });

  test("a file that never says whose it is counts as left behind, and a build that never ends as a mistake", async () => {
    expect((await takeTurn(machine("").tools, () => undefined)).hasWaited).toBe(true);
    let error: unknown;
    await takeTurn(machine("8").tools, () => undefined).catch((e: unknown) => { error = e; });
    expect(error).toBeInstanceOf(BuildError);
    expect(String(error)).toContain("remove /turn and build again");
  });

  test("what a killed build left is removed, and nothing of one that runs or of the developer's", async () => {
    const names = [".bend-ts-9-1-check.ts", ".bend-ts-attempt.bend", ".bend-ts-8-2-check.ts", "bend-ts.json", ".env"];
    const removed: string[] = [];
    const list: Look["list"] = (path) => Promise.resolve({ id: path, entries: names.map((name) => ({ name, kind: "file" as const })) });
    await sweep(list, { remove: (path) => { removed.push(path); } }, ["/app"], (id) => id === 8);
    expect(removed).toEqual([join("/app", ".bend-ts-9-1-check.ts"), join("/app", ".bend-ts-attempt.bend")]);
  });
});
