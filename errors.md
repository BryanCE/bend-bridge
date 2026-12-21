$ bun scripts/check.ts
packages/core/src/run-host.ts(106,87): error TS2339: Property 'yes' does not exist on type '{ readonly s: "if"; readonly cond: Value; readonly then: readonly Stmt[]; readonly otherwise: readonly Stmt[]; readonly at: string; }'.
packages/core/src/run-host.ts(106,95): error TS2339: Property 'no' does not exist on type '{ readonly s: "if"; readonly cond: Value; readonly then: readonly Stmt[]; readonly otherwise: readonly Stmt[]; readonly at: string; }'.
packages/core/test/run-host.test.ts(46,84): error TS2353: Object literal may only specify known properties, and 'yes' does not exist in type '{ readonly s: "if"; readonly cond: Value; readonly then: readonly Stmt[]; readonly otherwise: readonly Stmt[]; readonly at: string; }'.
note: tsconfig.json has no files of its own. Checked the projects it references, like tsc -b.
Found 3 errors in 2 files, checked 65 files across 5 projects [334.57ms]

  2  packages/core/src/run-host.ts:106
  1  packages/core/test/run-host.test.ts:46
163 |     const otherwise = walk(s.otherwise, side("false"));
164 |     const swapped: readonly Change<Stmt>[] =
165 |       codeOf(s.then) === codeOf(s.otherwise) ? [] : [{ to: { ...s, then: s.otherwise, otherwise: s.then }, at: s.at, change: "takes the other side of the if" }];
                                                                         ^
error: Do not add `then` to an object.  unicorn/no-thenable
    at packages/core/src/mutate.ts:165:68

note: If an object is defined as 'thenable', once it's accidentally used in an await expression, it may cause problems

165 |       codeOf(s.then) === codeOf(s.otherwise) ? [] : [{ to: { ...s, then: s.otherwise, otherwise: s.then }, at: s.at, change: "takes the other side of the if" }];
166 |     return {
167 |       changes: [...swapped, ...around(then.changes, (body): Stmt => ({ ...s, then: body })), ...around(otherwise.changes, (body): Stmt => ({ ...s, otherwise: body }))],
                                                                                   ^
error: Do not add `then` to an object.  unicorn/no-thenable
    at packages/core/src/mutate.ts:167:78

note: If an object is defined as 'thenable', once it's accidentally used in an await expression, it may cause problems

104 |       }
105 |       case "if":
106 |         flow = yield* block((yield* evaluate(s.cond, frame.vars, decls)) === true ? s.yes : s.no, frame, decls);
                                  ^
error: Unsafe argument of type error typed assigned to a parameter of type readonly Stmt[].  @typescript-eslint/no-unsafe-argument
    at packages/core/src/run-host.ts:106:29

109 | describe("mutants of the other shapes", () => {
110 |   const over: Value = { v: "op", op: "nat.gt", args: [v("amount"), v("limit")], at };
111 |   const iff = (cond: Value, then: Stmt[], otherwise: Stmt[] = []): Stmt => ({ s: "if", cond, then, otherwise, at });
                                                                                                   ^
error: Do not add `then` to an object.  unicorn/no-thenable
    at packages/core/test/mutate.test.ts:111:94

note: If an object is defined as 'thenable', once it's accidentally used in an await expression, it may cause problems

453 |     if (!then || !otherwise) return undefined;
454 |     if (test) return { s: "branch", on: test.on, arms: [{ tags: test.tags, body: test.when ? then : otherwise }], otherwise: test.when ? otherwise : then, at };
455 |     return cond && { s: "if", cond, then, otherwise, at };
                                          ^
error: Do not add `then` to an object.  unicorn/no-thenable
    at packages/ts/src/generator/read-functions.ts:455:37

note: If an object is defined as 'thenable', once it's accidentally used in an await expression, it may cause problems

30 | /** When `when` is true, `then()` must hold. `then` runs only when `when` is true. */
31 | export const implies = (when: boolean, then: () => Claim): Claim => ({ [CLAIM]: true, kind: "implies", when, then });
                                                                                                                  ^
error: Do not add `then` to an object.  unicorn/no-thenable
    at packages/ts/src/runtime/laws.ts:31:110

note: If an object is defined as 'thenable', once it's accidentally used in an await expression, it may cause problems

90 |     expect(plain(body("tier"))).toEqual([
91 |       { s: "let", name: "over", k: BOOL, value: op("nat.gt", v("amount"), v("limit")) },
92 |       { s: "if", cond: v("over"), then: [size("large")], otherwise: [] },
                                       ^
error: Do not add `then` to an object.  unicorn/no-thenable
    at packages/ts/test/locals.test.ts:92:35

note: If an object is defined as 'thenable', once it's accidentally used in an await expression, it may cause problems

97 |   test("comparisons and logic nest, and both sides of an if are read", () => {
98 |     expect(plain(body("nested"))).toEqual([
99 |       { s: "if", cond: op("bool.and", op("nat.lt", v("a"), v("b")), op("bool.not", op("nat.eq", v("a"), nat(0)))), then: [size("large")], otherwise: [size("small")] },
                                                                                                                        ^
error: Do not add `then` to an object.  unicorn/no-thenable
    at packages/ts/test/locals.test.ts:99:116

note: If an object is defined as 'thenable', once it's accidentally used in an await expression, it may cause problems

113 |       { s: "branch", on: "state", arms: [{ tags: ["paid"], body: [] }], otherwise: [{ s: "return", value: v("state") }] },
114 |       { s: "let", name: "amountCents", k: NAT, value: field("state", "amountCents") },
115 |       { s: "if", cond: field("flags", "on"), then: [state("paid", v("amountCents"))], otherwise: [] },
                                                   ^
error: Do not add `then` to an object.  unicorn/no-thenable
    at packages/ts/test/locals.test.ts:115:46

note: If an object is defined as 'thenable', once it's accidentally used in an await expression, it may cause problems

123 |         s: "if",
124 |         cond: op("nat.gt", v("x"), nat(1)),
125 |         then: [{ s: "let", name: "x2", k: NAT, value: nat(7) }, { s: "if", cond: op("nat.gt", v("x2"), nat(2)), then: [{ s: "return", value: v("x2") }], otherwise: [] }],
              ^
error: Do not add `then` to an object.  unicorn/no-thenable
    at packages/ts/test/locals.test.ts:125:9

note: If an object is defined as 'thenable', once it's accidentally used in an await expression, it may cause problems

123 |         s: "if",
124 |         cond: op("nat.gt", v("x"), nat(1)),
125 |         then: [{ s: "let", name: "x2", k: NAT, value: nat(7) }, { s: "if", cond: op("nat.gt", v("x2"), nat(2)), then: [{ s: "return", value: v("x2") }], otherwise: [] }],
                                                                                                                      ^
error: Do not add `then` to an object.  unicorn/no-thenable
    at packages/ts/test/locals.test.ts:125:113

note: If an object is defined as 'thenable', once it's accidentally used in an await expression, it may cause problems

Linted 78 files [311.25ms]
error: script "check" exited with code 1
