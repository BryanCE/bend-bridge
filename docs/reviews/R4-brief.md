# R4 What did we miss before the first publish? (fourth pass)

Repo: /mnt/c/dev/personal/bend-bridge (bun monorepo, Bun 1.5). These go to npm at 0.1.0:
`@bend-bridge/core` (packages/core), `@bend-bridge/ts` (packages/ts, the `bend-ts` CLI), and the
platform packages `@bend-bridge/ts-{linux-x64,linux-arm64,darwin-arm64,darwin-x64}`, which carry a
`bun compile` build of the CLI. packages/ts/src/bin.ts launches the platform binary if installed,
else the JS CLI. scripts/compile.ts builds the binary; .github/workflows/release.yml builds every
platform and publishes; scripts/pack.ts checks the tarballs; changesets config in .changeset/.
On Windows, packages/core/src/bend.ts runs the WSL `bend` through wsl.exe (Bend is Linux/macOS only).
The example in examples/payments and everything under experiments/ do not publish.

Three earlier reviews found 44 gaps, listed in docs/reviews/R1-report.md, docs/reviews/R2-report.md
and docs/reviews/R3-report.md; all are fixed (see docs/reviews/R3-fixes/ for how R3's were fixed, by cause).
Do not re-report them unless the fix itself is broken or incomplete (say so, with the line).
Look hardest for the same CLASS of bug in places the fix didn't reach: R3 showed fixes that
covered the named case but not its cause.
packages/ts/test/fuzz.test.ts now fuzzes the runtime codecs; a gap it can't reach is fair game.

Question: what would break or embarrass this release for someone who runs
`npm i @bend-bridge/ts` (on Linux, macOS, or Windows with Bend in WSL) and follows the README?
Read the package manifests, READMEs, src, scripts/, .github/workflows/release.yml, CONTRIBUTING.md,
docs/DESIGN.md and the root config, and find the real gaps. Weight what changed for R3: the Bend source reader (comments blanked once, packages/core/src/read-module.ts),
the generated names (packages/ts/src/generator/names.ts) and escaping in both emitters, the runtime's
decode checks, required vs optional keys, dates, cycle detection, tuple typing, the type reader's
cycle/readonly/strictNullChecks/name handling, and the build's path identity checks.

Counts as a finding:
- The published tarball misses a file the code or exports need, or ships one it should not.
- An `exports`, `bin`, `types`, `files`, `engines`, `os`/`cpu`, dependency or peer entry that
  resolves wrong once installed outside the workspace.
- README or CLI help that tells the user a command, flag, path or API that does not exist or
  behaves differently in src.
- A runtime path that throws or gives a wrong result on a clean install.
- Release tooling that will publish the wrong thing or fail (workflow, changesets, pack script).

Does NOT count, leave it out: style, naming, wording, comment quality, refactors, test coverage
ideas, "consider adding", features for later, anything under experiments/.

Rules:
- Every finding cites file:line and states the concrete failure: what the user runs, what happens.
- If you cannot point at the line that fails, drop it.
- Report every real finding, worst first. No cap. Zero is a valid answer.
- Spend about 20 minutes. Stop when you have read the files above.
- Read only. Do not edit any file in the repo. Do not run bun test.

Write the report to docs/reviews/R4-report.md, one section
per finding: `## <n> <one-line claim>`, then `Where: file:line`, `Failure: ...`, `Fix: ...` (one line).

Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".
