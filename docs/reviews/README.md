# Release reviews

Independent reviews of the whole repo before the first publish. Each `R<n>-brief.md` is the exact
brief the reviewer got; `R<n>-report.md` is what it found. Every finding is fixed in a later commit,
or listed in the next brief as known.

| Review | Findings | Fixed in |
|---|---|---|
| R1 | 9 | f078875 |
| R2 | 10 | ea7ef56 |
| R3 | 25 | 8008a14 and the next commit (how, by cause: R3-fixes/) |
| R4 | 30 | open: R4-fixes/PLAN.md (by cause) |
| P1 | 23 (product) | open: R4-fixes/PLAN.md and ../PROVE-TS.md |

To run the next one: copy the latest brief to `R<n+1>-brief.md`, point it at every earlier report,
and have it write `R<n+1>-report.md` here. No cap on findings.

`P<n>` files are product reviews: can a TypeScript developer actually prove their existing code
with this? P1 reviews the plan in ../PROVE-TS.md before it is built.
