$ bun scripts/check.ts
note: tsconfig.json has no files of its own. Checked the projects it references, like tsc -b.
ok: No type errors in 274 files across 6 projects [340.32ms]
23 |   if (!held || seen.has(held.id)) return [];
24 |   seen.add(held.id);
25 |   const found = await Promise.all(held.entries.map(({ name, kind }) => {
                                       ^
error: Unexpected iterable of non-Promise (non-"Thenable") values passed to promise aggregator.  @typescript-eslint/await-thenable
    at packages/ts/src/generator/read/left-out.ts:25:35

note: This expression is not Promise-like
note: Pass an iterable of Promise-like values, or wrap each synchronous value in `Promise.resolve(...)` before calling the aggregator.

33 | export const leftOutFiles = async (disk: Pick<Disk, "list" | "read">, { appFiles, prove, targets, show }: Meant): Promise<readonly Problem[]> => {
34 |   const known = new Set(appFiles.map(({ fileName }) => show(fileName)));
35 |   const listed = await Promise.all(prove.map((entry) => (entry.kind === "folder" ? sourcesIn(disk, entry.path) : [])));
                                        ^
error: Unexpected iterable of non-Promise (non-"Thenable") values passed to promise aggregator.  @typescript-eslint/await-thenable
    at packages/ts/src/generator/read/left-out.ts:35:36

note: This expression is not Promise-like
note: Pass an iterable of Promise-like values, or wrap each synchronous value in `Promise.resolve(...)` before calling the aggregator.

Linted 341 files [534.76ms]
error: script "check" exited with code 1
