// The loaded checker must answer as the installed Bend does, word for word: on checks two apps' searches once made, whole and hostile files, and goals.
import { afterAll, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { ATTEMPT_FILE } from "../../src/checker/attempt.ts";
import { loadBook } from "../../src/checker/loaded-book.ts";
import { sourcesOf } from "../../src/checker/sources.ts";
import { openBendChecker, openLoadedChecker, type BendLaw, type FoundProof, type ProofChecker } from "../../src/index.ts";
import { startThread } from "../../src/host.ts";
import { files, inputFor, installed, moduleFolder } from "./checkers.ts";
import recorded from "./recorded.json" with { type: "json" };
import { askedBy, lawOf, readLaw, type Asked } from "./recorded.ts";

const TIMEOUT = 600_000;

/** An app's checks, and its loaded checker, which must need no other. */
const appOf = (app: keyof typeof recorded.checks) => {
  const input = inputFor(moduleFolder(app));
  const checks = recorded.checks[app].map((ids): Asked => askedBy(ids.map((id) => recorded.laws[id] ?? "")));
  const loaded = openLoadedChecker({ ...input, bend: () => Promise.reject(new Error("the loaded checker asked the installed Bend")) }, startThread);
  return { app, checks, loaded, real: openBendChecker(input) };
};
const APPS = [appOf("flags"), appOf("history")];
afterAll(() => Promise.all(APPS.map(({ loaded }) => loaded.close())));

for (const { app, checks, loaded, real } of APPS) {
  const ask = (checker: ProofChecker) => ({ law, body, proven }: Asked) => checker.check(law, body, proven);
  test(`${app}: both checkers give the same answer, whatever was asked before`, async () => {
    const answers = await Promise.all(checks.map(ask(real)));
    expect(new Set<string>(answers.map((answer) => (answer.kind === "accepted" ? "accepted" : answer.outcome.kind)))).toEqual(new Set(["accepted", "mismatch", "wrong-proof"]));
    expect(await Promise.all(checks.map(ask(loaded)))).toEqual(answers);
    expect(await Promise.all(checks.toReversed().map(ask(loaded)))).toEqual(answers.toReversed());
  }, TIMEOUT);
}

// --- whole files -----------------------------------------------------------------

/** What the loaded checker says of a whole Bend file, as Bend's command prints it; undefined where only the installed Bend can read its imports. */
function printedFor(folder: string, text: string): string | undefined {
  const lines = text.split("\n");
  const head = lines.findLastIndex((line) => line.startsWith("import ")) + 1;
  const sources = sourcesOf(files, join(folder, ATTEMPT_FILE), text);
  if (!sources) return undefined;
  const book = loadBook(sources);
  const answer = "kind" in book ? book : book.check({ head, proven: [], tried: lines.slice(head).join("\n") });
  return answer.kind === "accepted" ? "ALL PROOFS CHECK" : answer.output;
}

/** The files with an import the loaded checker leaves to the installed Bend. */
const LEFT = ["20-missing-import.bend", "21-self-import.bend"];

test("a hostile file gets Bend's own answer, or none", async () => {
  const folder = moduleFolder("flags", "hostile");
  const hostile = readdirSync(join(import.meta.dir, "hostile")).filter((file) => /^\d/.test(file)).toSorted();
  for (const file of hostile) {
    const text = readFileSync(join(folder, file), "utf8");
    const printed = printedFor(folder, text);
    if (LEFT.includes(file)) {
      expect({ file, printed }).toEqual({ file, printed: undefined });
      continue;
    }
    const at = join(folder, ATTEMPT_FILE);
    files.write(at, text);
    const run = await installed([basename(at), "--check-only"], folder);
    files.remove(at);
    expect({ file, printed }).toEqual({ file, printed: run.out.replace(/^(ALL PROOFS CHECK)\n.*/s, "$1") });
  }
}, TIMEOUT);

// --- goals and types -------------------------------------------------------------

const proofOf = (text: string): FoundProof => ({ ...readLaw(text), how: { method: "computation", on: [], uses: [] } });

const DISABLED = proofOf(`law L.disabled:
  for +flag: T.Flag
  for +user: T.User
  for +env: T.Env
  {P.law.a_disabled_flag_is_off.left(flag, user, env) == False{} : Bool}

def L.disabled(flag, user, env):
  match flag:
    case T.Flag{flag_key, flag_enabled, flag_envs, flag_rule, flag_fallback}: {==}`);
const COMMUTES = lawOf("law L.commutes:\n  for +n: Nat\n  for +m: Nat\n  {Nat.add(n, m) == Nat.add(m, n) : Nat}");
const GIVEN = lawOf("law L.given:\n  for +b: Bool\n  for +xs: List<&2, Nat>\n  for h1: {b == True{} : Bool}\n  {b == Bool.not(b) : Bool}");
const LISTS = lawOf("law L.lists:\n  for +xs: List<&2, List<&2, Nat>>\n  for +s: String\n  {String.append(s, \"a == b : c}\") == s : String}");

const both = <Answer>(ask: (checker: ProofChecker) => Promise<Answer>) => Promise.all([APPS[0]!.loaded, APPS[0]!.real].map(ask));

const HOLED: readonly { readonly what: string; readonly law: BendLaw; readonly body: string; readonly goals: number | "refused" }[] = [
  { what: "every arm of nested splits", law: COMMUTES, body: "  match n:\n    case 0n: ?TODO\n    case 1n+k:\n      match m:\n        case 0n: ?TODO\n        case 1n+j: ?TODO", goals: 3 },
  { what: "one arm, the others proven", law: COMMUTES, body: "  match n:\n    case 0n:\n      match m:\n        case 0n: {==}\n        case 1n+j: ?TODO\n    case 1n+k: ?TODO", goals: 2 },
  { what: "one arm, another refused", law: COMMUTES, body: "  match n:\n    case 0n: ?TODO\n    case 1n+k: {==}", goals: "refused" },
  { what: "names that hide others", law: COMMUTES, body: "  match n:\n    case 0n: ?TODO\n    case 1n+m: ?TODO", goals: 2 },
  { what: "an arm after a rewrite", law: COMMUTES, body: "  match n:\n    case 0n: ?TODO\n    case 1n+k:\n      %Equal.sym(Nat, Nat.add(k, m), Nat.add(m, k), L.commutes(k, m)) : {1n+_ == Nat.add(m, 1n+k) : Nat}\n      ?TODO", goals: 2 },
  { what: "a condition in scope", law: GIVEN, body: "  match b:\n    case True{}: ?TODO\n    case False{}: ?TODO", goals: 2 },
  { what: "a side with the marks of an equality in a string", law: LISTS, body: "  ?TODO", goals: 1 },
  { what: "no hole", law: { ...DISABLED.law, name: "still_disabled" }, body: DISABLED.body.join("\n"), goals: 0 },
  { what: "a hole that isn't an equality", law: COMMUTES, body: "  L.commutes(?TODO, m)", goals: "refused" },
  { what: "a name that isn't there", law: COMMUTES, body: "  nope(?TODO)", goals: "refused" },
];

for (const { what, law, body, goals } of HOLED) {
  test(`goals of ${what}`, async () => {
    const [loaded, real] = await both((checker) => checker.goals(law, body.split("\n"), [DISABLED]));
    expect(loaded).toEqual(real);
    expect(loaded?.kind === "refused" && goals !== "refused" ? loaded.output : loaded?.kind === "goals" ? loaded.goals.length : loaded?.kind).toBe(goals);
    if (goals === "refused" || goals === 0) return;
    // As a proof a body with a hole is unfinished.
    const [answer, same] = await both((checker) => checker.check(law, body.split("\n"), [DISABLED]));
    expect(answer).toEqual(same);
    expect(answer).toMatchObject({ kind: "refused", outcome: { kind: "todo", count: goals } });
  }, TIMEOUT);
}

test("a variable that a later one hides is in no context", async () => {
  const body = (proof: string) => `  match n:\n    case 0n: ?TODO\n    case 1n+m: ${proof}`.split("\n");
  const [loaded, real] = await both(async (checker) => {
    const [goals, refused] = [await checker.goals(COMMUTES, body("?TODO"), []), await checker.check(COMMUTES, body("{==}"), [])];
    const contexts = [goals.kind === "goals" ? goals.goals[1]?.context : undefined, refused.kind === "refused" && refused.outcome.kind === "mismatch" ? refused.outcome.context : undefined];
    return contexts.map((context) => context?.filter(({ name }) => name === "m"));
  });
  expect(loaded).toEqual(real);
  expect(loaded).toEqual([[{ name: "m", type: "Nat" }], [{ name: "m", type: "Nat" }]]);
}, TIMEOUT);

test("a hole that stands for several cases has a goal for each, on one line", async () => {
  const law = lawOf("law L.pairs:\n  for +a: Bool\n  for +b: Bool\n  {Bool.and(a, b) == Bool.and(b, a) : Bool}");
  const answer = await APPS[0]!.loaded.goals(law, "  match a b:\n    case True{} True{}: {==}\n    case _ _: ?TODO".split("\n"), []);
  expect(answer).toMatchObject({ kind: "goals", goals: [{ line: 2 }, { line: 2 }] });
}, TIMEOUT);

test("a refusal in a proven law counts its line from that law's body", async () => {
  const wrong = { ...DISABLED, body: ["  {==}"] };
  const [loaded, real] = await both((checker) => checker.check(COMMUTES, ["  match n:", "    case 0n: {==}", "    case 1n+k: {==}"], [wrong]));
  expect(loaded).toEqual(real);
  expect(loaded).toMatchObject({ outcome: { kind: "mismatch", def: "L.disabled", line: 0 } });
}, TIMEOUT);

test("both checkers print the same types of terms over what is in scope", async () => {
  const scope = [{ name: "flag", type: "T.Flag" }, { name: "user", type: "T.User" }, { name: "env", type: "T.Env" }, { name: "term", type: "Nat" }, { name: "at", type: "@i:Nat -> T.Flag" }];
  const typed: Readonly<Record<string, string>> = { flag: "T.Flag", "P.decide(flag, user, env)": "T.Decision", "P.decide(at(term), user, env)": "T.Decision", "Nat.add(term, 1n)": "Nat", "List.length(&2, T.Env, Con{env, Nil{}})": "Nat" };
  const same = ["P.decide(flag, user)", "L.disabled(flag, user, env)", "Equal.sym(Nat, term, term, {==})", "1n"];
  const untyped = ["nothing", "P.nothing(flag)", "P.decide(user, flag, env)", "Nil{}", "{==}", "x => x"];
  const terms = [...Object.keys(typed), ...same, ...untyped];
  const [loaded, real] = await both(async (checker) => new Map(await Promise.all(terms.map(async (term) => [term, await checker.typeOf(term, scope, [DISABLED])] as const))));
  expect(loaded).toEqual(real);
  for (const [term, type] of Object.entries(typed)) expect({ term, type: loaded?.get(term) }).toEqual({ term, type });
  for (const term of untyped) expect({ term, type: loaded?.get(term) }).toEqual({ term, type: undefined });
}, TIMEOUT);

test("both checkers print the same types", async () => {
  const names = ["P.decide", "P.isOn", "P.if_x", "N.nothing", "L.disabled", "L.nothing", "Nat.add", "List.map", "T.Flag", "T.Env", "Nat", "List", "T.Nothing", "nothing"];
  const [loaded, real] = await both((checker) => Promise.all(names.map((name) => checker.typeOf(name, [], [DISABLED]))));
  expect(loaded).toEqual(real);
  expect(loaded!.slice(0, 1)).toEqual(["@flag:T.Flag -> @user:T.User -> @env:T.Env -> T.Decision"]);
}, TIMEOUT);
