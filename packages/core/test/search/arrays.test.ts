// The proof search on laws about array methods: a small task list whose functions map, filter and test
// their list, and the laws a developer would write about them, found with the lemmas the build uses.
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { lemmasOf } from "../../src/bend-read.ts";
import { printExpr } from "../../src/bend-term.ts";
import type { How } from "../../src/proof.ts";
import {
  atMost,
  bendLibrary,
  declsByName,
  emitBend,
  emitFoundProofs,
  emitLawStatements,
  emitProofsEntry,
  emitTranslatedModule,
  findProofs,
  lowerFunctions,
  lowerLaws,
  openLoadedChecker,
  proveLaws,
  rolesOf,
  shippedPath,
  TRANSLATION_ALIASES,
  type BendLaw,
  type FoundProof,
  type HostFn,
  type K,
  type OpName,
  type TranslationImports,
  type TypeSet,
  type Value,
} from "../../src/index.ts";
import { checksAtOnce, nodeBend, nodeFiles } from "../../src/host.ts";

const LIST_BEND_PATH = shippedPath(bendLibrary("lists"));
const NAT_BEND_PATH = shippedPath(bendLibrary("lemmas"));
const STRING_BEND_PATH = shippedPath(bendLibrary("strings"));

/** Catches a test that hangs. The tests of this file run side by side, so each has only a share of the machine. */
const T = { timeout: 600_000 };
/** As many attempts as the build gives a law. */
const LIMIT = 40;
const at = "tasks.ts";
const BOOL: K = { k: "bool" };
const NAT: K = { k: "num", bend: "Nat" };
const STRING: K = { k: "string" };
const PRIORITY: K = { k: "ref", name: "Priority" };
const TASK: K = { k: "ref", name: "Task" };
const TASKS: K = { k: "array", item: TASK };
const CHORE: K = { k: "ref", name: "Chore" };
const CHORES: K = { k: "array", item: CHORE };
const types: TypeSet = {
  decls: [
    { kind: "enum", name: "Priority", bendName: "Priority", tsExpr: "App.Priority", values: [{ value: "low", ctor: "Low" }, { value: "normal", ctor: "Normal" }, { value: "urgent", ctor: "Urgent" }] },
    { kind: "record", name: "Task", bendName: "Task", tsExpr: "App.Task", ctor: "Task", fields: [{ ts: "title", bend: "title", type: STRING }, { ts: "priority", bend: "priority", type: PRIORITY }, { ts: "done", bend: "done", type: BOOL }] },
    { kind: "record", name: "Chore", bendName: "Chore", tsExpr: "App.Chore", ctor: "Chore", fields: [{ ts: "name", bend: "name", type: STRING }, { ts: "effort", bend: "effort", type: NAT }] },
  ],
  problems: [], renames: [], maps: [], inline: [], aliases: [],
};
const decls = declsByName(types);

const v = (name: string): Value => ({ v: "var", name, at });
const field = (name: string): Value => ({ v: "field", of: v("task"), field: name, at });
const bool = (value: boolean): Value => ({ v: "lit", k: BOOL, value, at });
const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
const overTasks = (how: "some" | "every" | "filter" | "find", body: Value): Value => ({ v: "over", how, list: v("tasks"), item: "task", k: TASK, body, at });
/** `function <name>(<param>) { return <value>; }` */
const fn = (name: string, param: string, k: K, ret: K, value: Value): HostFn => ({ id: name, name, doc: [], at, params: [{ name: param, k }], ret, body: [{ s: "return", value, at }] });
const call = (f: HostFn, ...args: Value[]): Value => ({ v: "call", fn: f.id, args, at });

// `return { ...task, done: true };`
const complete = fn("complete", "task", TASK, TASK, { v: "make", type: TASK, tag: undefined, fields: new Map([["title", field("title")], ["priority", field("priority")], ["done", bool(true)]]), at });
// `return tasks.map((task) => complete(task));`
const completeAll = fn("completeAll", "tasks", TASKS, TASKS, { v: "over", how: "map", list: v("tasks"), item: "task", k: TASK, to: TASK, body: call(complete, v("task")), at });
// `return tasks.filter((task) => !task.done);`
const openTasks = fn("openTasks", "tasks", TASKS, TASKS, overTasks("filter", op("bool.not", field("done"))));
// `return tasks.every((task) => task.done);`
const allDone = fn("allDone", "tasks", TASKS, BOOL, overTasks("every", field("done")));
// `return tasks.some((task) => task.priority === "urgent" && !task.done);`
const hasUrgent = fn("hasUrgent", "tasks", TASKS, BOOL, overTasks("some", op("bool.and", { v: "is", of: field("priority"), type: PRIORITY, tags: ["urgent"], at }, op("bool.not", field("done")))));
// `return tasks.find((task) => !task.done);`
const nextTask = fn("nextTask", "tasks", TASKS, { k: "maybe", inner: TASK, style: "undefined" }, overTasks("find", op("bool.not", field("done"))));
// `return tasks.reduce((any, task) => any || task.done, start);`
const anyDone: HostFn = {
  id: "anyDone", name: "anyDone", doc: [], at, params: [{ name: "tasks", k: TASKS }, { name: "start", k: BOOL }], ret: BOOL,
  body: [{ s: "return", value: { v: "over", how: "fold", list: v("tasks"), item: "task", k: TASK, acc: "any", init: v("start"), to: BOOL, body: op("bool.or", v("any"), field("done")), at }, at }],
};
// `return tasks.some((task, index) => index === 0 && task.done);`
const isFirst = op("nat.eq", v("index"), { v: "lit", k: NAT, value: 0, at });
const startsDone = fn("startsDone", "tasks", TASKS, BOOL, { v: "over", how: "some", list: v("tasks"), item: "task", index: "index", k: TASK, body: op("bool.and", isFirst, field("done")), at });
// `return tasks.reduce((seen, task, index) => seen || (index === 0 && task.done), start);`
const seenDone: HostFn = {
  id: "seenDone", name: "seenDone", doc: [], at, params: [{ name: "tasks", k: TASKS }, { name: "start", k: BOOL }], ret: BOOL,
  body: [{ s: "return", value: { v: "over", how: "fold", list: v("tasks"), item: "task", index: "index", k: TASK, acc: "seen", init: v("start"), to: BOOL, body: op("bool.or", v("seen"), op("bool.and", isFirst, field("done"))), at }, at }],
};
// `return [...tasks].reverse();`
const newestFirst = fn("newestFirst", "tasks", TASKS, TASKS, { v: "reverse", list: v("tasks"), at });
// `return tasks.length;`
const howMany = fn("howMany", "tasks", TASKS, NAT, { v: "over", how: "count", list: v("tasks"), k: TASK, at });
// `return [...tasks, ...more];`
const addTasks: HostFn = {
  id: "addTasks", name: "addTasks", doc: [], at, params: [{ name: "tasks", k: TASKS }, { name: "more", k: TASKS }], ret: TASKS,
  body: [{ s: "return", value: { v: "join", k: TASK, parts: [v("tasks"), v("more")], at }, at }],
};
// `return [...chores].sort((a, b) => a.effort - b.effort);`
const effort = (of: string): Value => ({ v: "field", of: v(of), field: "effort", at });
const easiestFirst = fn("easiestFirst", "chores", CHORES, CHORES, { v: "sort", list: v("chores"), first: "a", second: "b", k: CHORE, body: op("nat.le", effort("a"), effort("b")), at });
const fns = [complete, completeAll, openTasks, allDone, hasUrgent, nextTask, anyDone, startsDone, seenDone, newestFirst, howMany, addTasks, easiestFirst];
const names = (id: string) => fns.find((f) => f.id === id)?.name;

/** The law `lhs`, a call of `f`, is `rhs` for every value of `params`. */
const lawOf = (name: string, f: HostFn, params: HostFn["params"], lhs: Value, rhs: Value): BendLaw => {
  const sigs = new Map(fns.map((g) => [g.id, { params: g.params.map((p) => p.k), ret: g.ret }]));
  const { laws: [law], problems } = lowerLaws([{ name, doc: [], at, k: f.ret, params, given: [], lhs, rhs }], sigs, decls, names);
  expect(problems).toEqual([]);
  return law!;
};
/** The law that `f` of a completed list is `rhs`, for every list. */
const onceCompleted = (name: string, f: HostFn, rhs: Value): BendLaw => lawOf(name, f, [{ name: "tasks", k: TASKS }], call(f, call(completeAll, v("tasks"))), rhs);
const noTasks: Value = { v: "list", k: TASK, items: [], at };

describe("laws about array methods", () => {
  const place = { bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform };
  const bend = nodeBend(place);
  /** Lets as many searches run at once as a build runs checks: each has a checker of its own. */
  const inTurn = atMost(checksAtOnce());
  const files = nodeFiles(process.platform);
  const imports: TranslationImports = { types: "./types.bend", int: undefined, lemmas: "./nat.bend", strings: "./string.bend", lists: "./list.bend" };
  /** The files of lemmas every build ships, in the build's order. */
  const libraries = [[NAT_BEND_PATH, TRANSLATION_ALIASES.lemmas], [STRING_BEND_PATH, TRANSLATION_ALIASES.strings], [LIST_BEND_PATH, TRANSLATION_ALIASES.lists]] as const;
  const lemmas = libraries.flatMap(([path, alias]) => lemmasOf(readFileSync(path, "utf8"), alias));
  const lowered = lowerFunctions(fns, decls, names);

  /** A temp folder with the types, the lemmas and the translated functions, and a writer into it. */
  const workspace = () => {
    const dir = mkdtempSync(join(tmpdir(), "bend-bridge-arrays-"));
    const write = (name: string, text: string): string => {
      const path = join(dir, name);
      writeFileSync(path, text);
      return path;
    };
    write("types.bend", emitBend(types, "types.ts"));
    write("tasks-ts.bend", emitTranslatedModule(lowered.defs, at, imports));
    for (const [path] of libraries) copyFileSync(path, join(dir, basename(path)));
    return write;
  };

  const search = (law: BendLaw) => inTurn(async () => {
    const checker = openLoadedChecker({ files, bend: bend.run, folder: dirname(workspace()("tasks.txt", "")), module: "./tasks-ts.bend", imports, limit: 120_000 });
    try {
      return await findProofs({ laws: [law], decls, lemmas, earlier: new Map(), checker, roles: rolesOf(lowered.defs), limit: LIMIT });
    } finally {
      await checker.close();
    }
  });

  /** What the build's proof gate says of `found`, in the files it reads. */
  const gate = async (law: BendLaw, found: readonly FoundProof[]): Promise<string> => {
    const write = workspace();
    write("tasks-laws.bend", emitLawStatements([law, ...found.flatMap((f) => (f.helps ? [f.law] : []))], "tasks.laws.ts", "./tasks-ts.bend", imports));
    write("tasks-found.bend", emitFoundProofs(found, "./tasks-laws.bend", "./tasks-ts.bend", imports));
    const r = await proveLaws(files, bend.run, write("tasks-entry.bend", emitProofsEntry("./tasks-found.bend", undefined)), { verdict: true });
    return r.ok ? r.status : r.output;
  };

  test.concurrent("the task-list functions lower, each list method to a def that recurses on its list, with an item's position beside it where that is read", () => {
    expect(lowered.problems).toEqual([]);
    const methods = lowered.defs.filter((d) => /\.(?:map|filter|every|some|find|for|forIndex)_/.test(d.name)).map((d) => [d.name, d.params.map((p) => p.name)]);
    expect(methods).toEqual([["completeAll.map_task", ["tasks"]], ["openTasks.filter_task", ["tasks"]], ["allDone.every_task", ["tasks", "unit"]], ["hasUrgent.some_task", ["tasks", "unit"]], ["nextTask.find_task", ["tasks", "unit"]], ["anyDone.for_task", ["tasks", "any"]], ["startsDone.some_task", ["tasks", "index", "unit"]], ["seenDone.forIndex_task", ["tasks", "index", "seen"]]]);
  });

  test.concurrent.each([
    ["every task of a completed list is done", onceCompleted("all_done", allDone, bool(true))],
    ["a completed list has no open task", onceCompleted("none_open", openTasks, noTasks)],
    ["a completed list has nothing urgent", onceCompleted("none_urgent", hasUrgent, bool(false))],
  ])("%s: found by induction on the list", async (_, law) => {
    const { found, open, refuted } = await search(law);
    expect(open.map((o) => o.output)).toEqual([]);
    expect(refuted).toEqual([]);
    expect(found.map((f) => f.how.method)).toEqual(["induction"]);
    expect(await gate(law, found)).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");
  }, T);

  test.concurrent("reversing a list twice gives the list back: found with a lemma of list.bend", async () => {
    const law = lawOf("reversed_twice", newestFirst, [{ name: "tasks", k: TASKS }], call(newestFirst, call(newestFirst, v("tasks"))), v("tasks"));
    const { found, open, refuted } = await search(law);
    expect(open.map((o) => o.output)).toEqual([]);
    expect(refuted).toEqual([]);
    expect(found.map((f) => f.how.uses)).toEqual([["E.List.lemma.reverse_reverse"]]);
    expect(await gate(law, found)).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");
  }, T);

  test.each<[string, string, Pick<How, "method" | "uses">, BendLaw]>([
    ["a reversed list is as long as the list", "with a lemma of list.bend", { method: "computation", uses: ["E.List.lemma.length_reverse"] }, lawOf("reversed_length", howMany, [{ name: "tasks", k: TASKS }], call(howMany, call(newestFirst, v("tasks"))), call(howMany, v("tasks")))],
    ["two lists joined are as long as both together", "by induction, with no lemma", { method: "induction", uses: [] }, lawOf("joined_length", howMany, addTasks.params, call(howMany, call(addTasks, v("tasks"), v("more"))), op("nat.add", call(howMany, v("tasks")), call(howMany, v("more"))))],
  ])("%s: found %s", async (_, __, how, law) => {
    const { found, open, refuted } = await search(law);
    expect(open.map((o) => o.output)).toEqual([]);
    expect(refuted).toEqual([]);
    expect(found.map(({ how: { method, uses } }) => ({ method, uses }))).toEqual([how]);
    expect(await gate(law, found)).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");
  }, T);

  const chores = (...items: Value[]): Value => ({ v: "list", k: CHORE, items, at });
  test.concurrent.each([
    ["sorting no chores gives none", lawOf("sorts_none", easiestFirst, [], call(easiestFirst, chores()), chores())],
    ["sorting one chore gives that chore", lawOf("sorts_one", easiestFirst, [{ name: "chore", k: CHORE }], call(easiestFirst, chores(v("chore"))), chores(v("chore")))],
  ])("%s: found", async (_, law) => {
    const { found, open, refuted } = await search(law);
    expect(open.map((o) => o.output)).toEqual([]);
    expect(refuted).toEqual([]);
    expect(found.map((f) => f.law.name)).toEqual([law.name]);
    expect(await gate(law, found)).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");
  }, T);

  test.concurrent("a fold that reads each position keeps what it has seen: found with a helper law for every position", async () => {
    const law = lawOf("stays_seen", seenDone, [{ name: "tasks", k: TASKS }], call(seenDone, v("tasks"), bool(true)), bool(true));
    const { found, open, refuted } = await search(law);
    expect(open.map((o) => o.output)).toEqual([]);
    expect(refuted).toEqual([]);
    expect(found.map((f) => printExpr(f.law.lhs))).toEqual(["P.seenDone.forIndex_task(tasks, index, True{})", "P.seenDone(tasks, True{})"]);
    expect(await gate(law, found)).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");
  }, T);

  test.concurrent.each([
    ["a find over no tasks is absent", lawOf("no_next", nextTask, [], call(nextTask, noTasks), { v: "none", k: nextTask.ret, at })],
    ["no first task is done where there are no tasks", lawOf("no_first", startsDone, [], call(startsDone, noTasks), bool(false))],
    ["a fold over no tasks is its start value", lawOf("starts", anyDone, [{ name: "start", k: BOOL }], call(anyDone, noTasks, v("start")), v("start"))],
  ])("%s: found by computation", async (_, law) => {
    const { found, open, refuted } = await search(law);
    expect(open.map((o) => o.output)).toEqual([]);
    expect(refuted).toEqual([]);
    expect(found.map((f) => f.how.method)).toEqual(["computation"]);
    expect(await gate(law, found)).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");
  }, T);
});
