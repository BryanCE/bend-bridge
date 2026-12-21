# R1 What did we miss before the first publish?

Repo: /mnt/c/dev/personal/bend-bridge (bun monorepo). Two packages go to npm at 0.1.0:
`@bend-bridge/core` (packages/core) and `@bend-bridge/ts` (packages/ts, ships the `bend-ts` CLI).
Release tooling is changesets (.changeset/config.json); `scripts/pack.ts` builds tarballs.
The example in examples/payments and everything under experiments/ do not publish.

Question: what would break or embarrass this release for someone who runs
`npm i @bend-bridge/ts` and follows the README? Read the package manifests, READMEs, src,
scripts/pack.ts, CONTRIBUTING.md, docs/DESIGN.md and the root config, and find the real gaps.

Counts as a finding:
- The published tarball misses a file the code or exports need, or ships one it should not.
- An `exports`, `bin`, `types`, `files`, `engines`, dependency or peer entry that resolves wrong
  once installed outside the workspace (e.g. `workspace:^` handling, a shebang, a missing dist path).
- README or CLI help that tells the user a command, flag, path or API that does not exist or
  behaves differently in src.
- A runtime path that throws on a clean install (a missing file read, a dev-only import).
- Release tooling that will publish the wrong thing or fail (changesets config, pack script).

Does NOT count, leave it out: style, naming, wording, comment quality, refactors, test coverage
ideas, "consider adding", features for later, anything under experiments/.

Rules:
- Every finding cites file:line and states the concrete failure: what the user runs, what happens.
- If you cannot point at the line that fails, drop it.
- At most 10 findings, worst first. Fewer is fine. Zero is a valid answer.
- Spend about 15 minutes. Stop when you have read the files above; do not chase every corner.

Write the report to docs/reviews/R1-report.md, one section
per finding: `## <n> <one-line claim>`, then `Where: file:line`, `Failure: ...`, `Fix: ...` (one line).

Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".
