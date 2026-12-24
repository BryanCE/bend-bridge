// What a build may skip: all of it when nothing it could have looked at changed, a step when its own Bend didn't, and never more.
// And what a build that stops leaves for the next one.
import { describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { build, buildBeside, cli, copyOf, edit, generated, REPO, workCopy } from "./helpers.ts";

const T = { timeout: 600_000 };
const NOTHING_CHANGED = "nothing changed since the last build";
const DONE = "bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).";
/** What a build says first when it does its work. */
const READS = "[1] reading TS from";
const CURRENT = { code: 0, out: "bend-ts: the build is current.\n" };

/** Write `text` to `path`, with the folders on the way. */
function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/**
 * A copy of the payments app with what an app can reach its files through, none of which its proven function uses: packages of its own,
 * two of them links to a folder beside `src`, one with a tsconfig the app's own extends; `paths` with a place that has no file; and a
 * law about a Bend file that is a link and has a space before its import.
 */
const ownCopy = (name: string): string => {
  const dir = workCopy(name);
  const at = (...path: string[]): string => join(dir, ...path);
  // The example's packages, in a folder of the copy's own.
  const installed = realpathSync(at("node_modules"));
  rmSync(at("node_modules"));
  mkdirSync(at("node_modules"));
  for (const pkg of readdirSync(installed)) if (!pkg.startsWith(".")) symlinkSync(join(installed, pkg), at("node_modules", pkg), "junction");

  writeFileSync(at("tsconfig.base.json"), readFileSync(join(REPO, "tsconfig.base.json"), "utf8"));
  writeFileSync(at("tsconfig.json"), readFileSync(at("tsconfig.json"), "utf8").replace(/"extends": "[^"]*"/, '"extends": ["./tsconfig.base.json", "kit"]').replace('"noEmit": true,', '"noEmit": true, "paths": { "@near": ["./.generated/near.ts", "./src/deep/near.ts"] },'));
  put(at("packages", "kit", "package.json"), '{ "name": "kit", "version": "1.0.0", "tsconfig": "shared.json" }\n');
  put(at("packages", "kit", "tsconfig.json"), "{}\n");
  put(at("packages", "kit", "shared.json"), '{ "extends": "../base/more.json" }\n');
  put(at("packages", "base", "more.json"), '{ "compilerOptions": { "noUnusedLocals": false } }\n');
  symlinkSync(join("..", "packages", "kit"), at("node_modules", "kit"), "junction");
  for (const version of ["1", "2"]) {
    put(at("packages", `sizes-${version}`, "package.json"), `{ "name": "sizes", "version": "${version}.0.0", "types": "index.d.ts" }\n`);
    put(at("packages", `sizes-${version}`, "index.d.ts"), 'export type Size = "small" | "large";\n');
  }
  symlinkSync(join("..", "packages", "sizes-1"), at("node_modules", "sizes"), "junction");
  put(at("src", "node_modules", "kinds", "package.json"), '{ "name": "kinds", "version": "1.0.0", "types": "index.d.ts" }\n');
  put(at("src", "node_modules", "kinds", "index.d.ts"), 'export type Kind = "a" | "b";\n');
  put(at("src", "deep", "near.ts"), 'import type { Size } from "sizes";\n\nexport const near: Size = "small";\n');
  put(at("src", "kinds.ts"), 'import type { Kind } from "kinds";\nimport { near } from "@near";\n\nexport const first: Kind = "a";\nexport const size = near;\n');

  put(at("lib", "bend", "shared.bend"), "import Base\n  import ./deep.bend as Deep  # one more\n\ndef one() -> Nat:\n  Deep.one()\n");
  put(at("lib", "bend", "deep.bend"), "import Base\n\ndef one() -> Nat:\n  1n\n");
  symlinkSync(join("..", "lib", "bend", "shared.bend"), at("bend", "shared.bend"));
  edit(at("bend", "LAWS.bend"), "import ./payment.bend as P\n", "import ./payment.bend as P\n  import ./shared.bend as Shared\n");
  appendFileSync(at("bend", "LAWS.bend"), "\nlaw one_is_one:\n  {Shared.one() == 1n : Nat}\n\ndef one_is_one():\n  {==}\n");
  return dir;
};

/** The copy every case starts from, built once, and what its build printed. */
let first: { readonly dir: string; readonly out: string } | undefined;
function firstBuild(): { readonly dir: string; readonly out: string } {
  if (!first) {
    const dir = ownCopy("unchanged");
    first = { dir, out: build(dir).out };
  }
  return first;
}
/** A copy of its own of the built app, named after the case. */
const builtCopy = (name: string): string => copyOf(firstBuild().dir, `unchanged-${name.replaceAll(/[^a-z]+/gi, "-")}`);

/** A change to the app in `dir` that the next build has to see, and what must hold after that build. */
type Change = { readonly what: string; readonly change: (dir: string) => void; readonly after?: (dir: string) => void };

describe("a build after a good one", () => {
  test("ends at once when nothing changed, and writes nothing", () => {
    const { dir, out } = firstBuild();
    expect(out).toContain(DONE);
    const before = generated(dir);
    const again = build(dir);
    expect(again.out).toContain(NOTHING_CHANGED);
    expect(again.out).toContain(DONE);
    expect(again.out).not.toContain(READS);
    expect(again.code).toBe(0);
    expect(generated(dir)).toEqual(before);
    expect(cli(["check"], dir)).toEqual(CURRENT);
  }, T);

  test("reads no file a second time once the build has settled, and sees an edit that keeps a file's size and time", async () => {
    const dir = builtCopy("settled");
    // A file written in the last two seconds is always read.
    await Bun.sleep(2500);
    expect(build(dir).out).toContain(NOTHING_CHANGED);
    process.env.BEND_TS_TRACE = "1";
    const traced = build(dir);
    delete process.env.BEND_TS_TRACE;
    expect(traced.out).toContain(NOTHING_CHANGED);
    // The config, the lock and the hashes.
    expect(traced.out).toContain("bend-ts trace: 3 text(s) read,");
    expect(traced.out).toContain(" 0 file(s) written or removed");
    const kinds = join(dir, "src", "kinds.ts");
    const { atime, mtime } = statSync(kinds);
    edit(kinds, 'Kind = "a"', 'Kind = "b"');
    utimesSync(kinds, atime, mtime);
    expect(build(dir).out).toContain(READS);
  }, T);

  const changes: readonly Change[] = [
    {
      what: "a new file with a law",
      change: (dir) => { writeFileSync(join(dir, "src", "kinds.laws.ts"), 'import { eq, law } from "@bend-bridge/ts";\nimport { step } from "./payments.ts";\n\nexport const a_decline_fails = law(() => eq(step({ status: "pending" }, { type: "decline" }), { status: "failed" }));\n'); },
      after: (dir) => { expect(readFileSync(join(dir, "bend-ts.report.json"), "utf8")).toContain("a_decline_fails"); },
    },
    { what: "the tsconfig the app's own extends", change: (dir) => { edit(join(dir, "tsconfig.base.json"), '"noImplicitOverride": true', '"noImplicitOverride": false'); } },
    { what: "a type in a package", change: (dir) => { edit(join(dir, "src", "node_modules", "kinds", "index.d.ts"), '"a" | "b"', '"a" | "b" | "c"'); } },
    { what: "the package.json that says which file has a package's types", change: (dir) => { edit(join(dir, "src", "node_modules", "kinds", "package.json"), "1.0.0", "1.0.1"); } },
    {
      what: "a package's link that leads to another version",
      change: (dir) => {
        rmSync(join(dir, "node_modules", "sizes"));
        symlinkSync(join("..", "packages", "sizes-2"), join(dir, "node_modules", "sizes"), "junction");
      },
    },
    {
      what: "a nearer copy of a package",
      change: (dir) => {
        put(join(dir, "src", "deep", "node_modules", "sizes", "package.json"), '{ "name": "sizes", "version": "3.0.0", "types": "index.d.ts" }\n');
        put(join(dir, "src", "deep", "node_modules", "sizes", "index.d.ts"), 'export type Size = "small";\n');
      },
    },
    { what: "a new package.json between the config and a source", change: (dir) => { writeFileSync(join(dir, "src", "package.json"), '{ "type": "module" }\n'); } },
    { what: "a new file at the first place `paths` names", change: (dir) => { put(join(dir, ".generated", "near.ts"), 'export const near = "large";\n'); } },
    { what: "a tsconfig that a linked package extends", change: (dir) => { edit(join(dir, "packages", "base", "more.json"), "false", "true"); } },
    { what: "a Bend file behind a link and an import with space before it", change: (dir) => { appendFileSync(join(dir, "lib", "bend", "deep.bend"), "# a change\n"); } },
    {
      what: "a file the build wrote",
      change: (dir) => { appendFileSync(join(dir, "src", "bend", "payment.gen.ts"), "// by hand\n"); },
      after: (dir) => { expect(readFileSync(join(dir, "src", "bend", "payment.gen.ts"), "utf8")).not.toContain("// by hand"); },
    },
    { what: "a file the build wrote that is gone", change: (dir) => { rmSync(join(dir, "bend", "types.bend")); } },
    { what: "a source no proof is about", change: (dir) => { appendFileSync(join(dir, "src", "kinds.ts"), "// a change\n"); } },
  ];
  test.each(changes.map((c) => [c.what, c] as const))("runs for %s", (what, { change, after }) => {
    const dir = builtCopy(what);
    change(dir);
    const b = build(dir);
    expect(b.out).toContain(READS);
    expect(b.out).not.toContain(NOTHING_CHANGED);
    expect(b.out).toContain(DONE);
    expect(b.code).toBe(0);
    after?.(dir);
    expect(build(dir).out).toContain(NOTHING_CHANGED);
  }, T);

  test("doesn't keep a proof when a Bend file behind it makes the law false", () => {
    const dir = builtCopy("false-behind");
    edit(join(dir, "lib", "bend", "deep.bend"), "1n", "2n");
    const { code, out } = build(dir);
    expect(out).toContain("one_is_one");
    expect(out).not.toContain(DONE);
    expect(code).toBe(1);
  }, T);

  test("goes on from outputs that a stopped build left empty", () => {
    const dir = builtCopy("emptied");
    const before = generated(dir);
    for (const f of Object.keys(before)) writeFileSync(join(dir, f), "");
    const { code, out } = build(dir);
    expect(out).toContain(READS);
    expect(out).toContain(DONE);
    expect(code).toBe(0);
    expect(Object.keys(generated(dir))).toEqual(Object.keys(before));
    for (const [f, text] of Object.entries(generated(dir))) if (f !== "bend-ts.lock.json") expect([f, text]).toEqual([f, before[f] ?? ""]);
  }, T);

  test("of the same app at the same time waits for the other, and both leave one good build", async () => {
    const dir = builtCopy("side-by-side");
    appendFileSync(join(dir, "src", "kinds.ts"), "// a change\n");
    writeFileSync(join(dir, ".bend-ts-999999999-1-check.ts"), "// a killed build left this\n");
    for (const { code, out } of await Promise.all([buildBeside(dir), buildBeside(dir)])) {
      expect(out).toContain(DONE);
      expect(code).toBe(0);
    }
    expect(build(dir).out).toContain(NOTHING_CHANGED);
    for (const folder of [dir, join(dir, "bend"), join(dir, "src", "bend")]) expect(readdirSync(folder).filter((f) => f.startsWith(".bend-ts-"))).toEqual([]);
  }, T);

  test("removes the report and the proven module once there is nothing to prove, and keeps one that was edited", () => {
    const dir = builtCopy("nothing-left");
    edit(join(dir, "src", "payments.ts"), " * @bend-ts\n", "");
    rmSync(join(dir, "src", "payments.laws.ts"));
    appendFileSync(join(dir, "bend", "proofs-ts.bend"), "# by hand\n");
    const { code, out } = build(dir);
    expect(out).toContain("removed bend-ts.report.json: this build no longer writes it");
    expect(out).toContain("bend/proofs-ts.bend is from an earlier build, and stays as it was edited since");
    expect(code).toBe(0);
    for (const f of ["bend-ts.report.json", "src/bend/proven.gen.ts", "src/bend/proven.mjs", "bend/proven-ts.bend"]) expect([f, existsSync(join(dir, f))]).toEqual([f, false]);
    expect(existsSync(join(dir, "src", "bend", "payment.gen.ts"))).toBe(true);
    expect(cli(["check"], dir)).toEqual(CURRENT);
  }, T);

  test("of another config in the same folder has a lock and a report of its own", () => {
    const dir = builtCopy("two-configs");
    writeFileSync(join(dir, "fast.json"), '{ "types": "src/types.ts", "bendTypes": "gen-fast/types.bend", "codecs": "gen-fast/types.gen.ts", "verdict": false }\n');
    // The second build of the first config sees the files that the other one wrote.
    for (const config of ["fast.json", "bend-ts.json"]) expect(cli(["build", config], dir).code).toBe(0);
    for (const config of ["fast.json", "bend-ts.json"]) {
      expect(cli(["check", config], dir)).toEqual(CURRENT);
      expect(cli(["build", config], dir).out).toContain(NOTHING_CHANGED);
    }
    for (const f of ["fast.lock.json", "fast.report.json", "bend-ts.lock.json", "bend-ts.report.json"]) expect([f, existsSync(join(dir, f))]).toEqual([f, true]);
  }, T);

  test("keeps what Bend said of files that are as they were, and --force asks again", () => {
    const dir = builtCopy("forced");
    appendFileSync(join(dir, "src", "kinds.ts"), "// a change\n");
    expect(build(dir).out).toContain("as in the last build");
    const forced = cli(["build", "--force"], dir);
    expect(forced.out).toContain(READS);
    expect(forced.out).not.toContain("as in the last build");
    expect(forced.out).toContain(DONE);
    expect(forced.code).toBe(0);
  }, T);
});

describe("check", () => {
  test("names a changed tsconfig, also one the app's own extends, and no file that no proof is about", () => {
    const dir = builtCopy("check-tsconfig");
    appendFileSync(join(dir, "src", "kinds.ts"), "// a change\n");
    expect(cli(["check"], dir)).toEqual(CURRENT);
    edit(join(dir, "tsconfig.base.json"), '"noImplicitOverride": true', '"noImplicitOverride": false');
    const { code, out } = cli(["check"], dir);
    expect(out).toContain("input changed: tsconfig.base.json");
    expect(out).toContain("1 change(s) since the last build");
    expect(code).toBe(1);
    edit(join(dir, "tsconfig.base.json"), '"noImplicitOverride": false', '"noImplicitOverride": true');
    edit(join(dir, "packages", "base", "more.json"), "false", "true");
    expect(cli(["check"], dir).out).toContain("input changed: packages/base/more.json");
  }, T);

  const stops: readonly (readonly [string, (dir: string) => void])[] = [
    ["a tag on a function that isn't exported", (dir) => { appendFileSync(join(dir, "src", "kinds.ts"), "\n/** @bend-ts */\nfunction hidden(): boolean {\n  return true;\n}\nhidden();\n"); }],
    ["a laws file that the tsconfig leaves out", (dir) => { put(join(dir, "scripts", "late.laws.ts"), "export {};\n"); }],
  ];
  test.each(stops)("names what a build stops at: %s", (what, change) => {
    const dir = builtCopy(`stops ${what}`);
    change(dir);
    const { code, out } = cli(["check"], dir);
    expect(out).toContain("a build stops at ");
    expect(code).toBe(1);
    expect(build(dir).code).toBe(1);
  }, T);

  test("says that a UTF-16 source is as it was, also where no hash is kept from the build", () => {
    const dir = builtCopy("utf-16");
    const types = join(dir, "src", "types.ts");
    writeFileSync(types, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(readFileSync(types, "utf8"), "utf16le")]));
    expect(build(dir).code).toBe(0);
    rmSync(join(dir, "node_modules", ".cache"), { recursive: true });
    expect(cli(["check"], dir)).toEqual(CURRENT);
    expect(build(dir).out).toContain(NOTHING_CHANGED);
  }, T);
});

test("a build that stops with a law open keeps the proofs it found for the next one, and nothing else", async () => {
  const dir = workCopy("open-law");
  appendFileSync(join(dir, "src", "payments.ts"), "\n/** @bend-ts */\nexport function replay(events: PaymentEvent[], start: PaymentState): PaymentState {\n  let state = start;\n  for (const event of events) state = step(state, event);\n  return state;\n}\n");
  const laws = join(dir, "src", "payments.laws.ts");
  edit(laws, 'import { step } from "./payments.ts";\n', 'import { replay, step } from "./payments.ts";\nimport type { PaymentEvent, PaymentState } from "./types.ts";\n');
  appendFileSync(laws, "\nexport const replay_twice = law((events: PaymentEvent[], start: PaymentState) =>\n  eq(replay([...events, ...events], start), replay(events, replay(events, start))),\n);\n");

  const stopped = await buildBeside(dir);
  expect(stopped.out).toContain("couldn't find a proof for: replay_twice");
  expect(stopped.code).toBe(1);
  const left = Object.keys(generated(dir));
  expect(left).toContain("bend/proofs-ts.bend");
  expect(left.filter((f) => f.startsWith("src/") || f === "bend-ts.lock.json" || f === "bend-ts.report.json")).toEqual([]);
  expect(readFileSync(join(dir, "bend", "proofs-ts.bend"), "utf8")).toContain("def L.first_pay_wins(");
  expect(cli(["check"], dir).code).toBe(1);

  const again = await buildBeside(dir);
  expect(again.out).not.toContain(NOTHING_CHANGED);
  expect(again.out).toContain(": 2 found by bend-ts (2 from the last build), 0 from bend/proofs.bend");
  expect(again.code).toBe(1);
}, T);
