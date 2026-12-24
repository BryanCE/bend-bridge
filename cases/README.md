# Cases every version of the compiler must get right

One small app for each way the compiler could be wrong, by source language. A case says what the build has to do with it, never how the compiler works inside, so another
front end, another core or a core in another language runs the same ones.

`<language>/<case>/src` holds the app, and `expect.json` what its build must do:

| `expect` | The build |
|---|---|
| `pass` | ends well, with every law proven |
| `refuse` | fails, and says why; `says`, where it is given, is text the message holds |
| `false-law` | fails: a law of the app is false, most at one rare input that no sampling finds |

`why` says what is wrong where the build does something else.

`bun test packages/ts/test/cases.test.ts` builds the TypeScript ones.
