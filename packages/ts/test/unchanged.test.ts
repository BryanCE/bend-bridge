// What a build may skip: all of it when nothing it could have looked at changed, a step when its own Bend didn't, and never more.
// And what a build that stops leaves for the next one.
import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, buildBeside, cli, copyOf, edit, generated, REPO, workCopy } from "./helpers.ts";

const T = { timeout: 600_000 };
const NOTHING_CHANGED = "nothing changed since the last build";
const DONE = "bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).";
/** What a build says first when it does its work. */
const READS = "[1] reading TS from";
const CURRENT = { code: 0, out: "bend-ts: the build is current.\n" };

/** A copy of the payments app with a base tsconfig and a package of its own, which no proven function uses. */
const ownCopy = (name: string): string => {
  const dir = workCopy(name);
  writeFileSync(join(dir, "tsconfig.base.json"), readFileSync(join(REPO, "tsconfig.base.json"), "utf8"));
  const config = join(dir, "tsconfig.json");
  writeFileSync(config, readFileSync(config, "utf8").replace(/"extends": "[^"]*"/, '"extends": "./tsconfig.base.json"'));
  const pkg = join(dir, "src", "node_modules", "kinds");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "package.json"), '{ "name": "kinds", "version": "1.0.0", "types": "index.d.ts" }\n');
  writeFileSync(join(pkg, "index.d.ts"), 'export type Kind = "a" | "b";\n');
  writeFileSync(join(dir, "src", "kinds.ts"), 'import type { Kind } from "kinds";\n\nexport const first: Kind = "a";\n');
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
