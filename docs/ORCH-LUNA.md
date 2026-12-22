# Running a luna swarm in this repo

Luna agents are the first choice for reading, searching, checking claims and small exact edits. The lead
(you) writes the tasks, judges the reports and makes the decisions. The `orch` skill holds the commands
and the task format. This file holds what running it here taught.

Measured on 2026-12-22 with `gpt-6-luna:high`: 12 read-only lookups, 11 agents, each 1 to 2.5 minutes and
1 to 2 cents. Eight ran at once while the test sweep held the lock.

## Send a swarm

Send one before you read more than three files yourself. Cases that paid off:
- A spec against the code: is each item done, partly done or missing?
- A diff, a scratch copy or a doc against the code: what differs, what is stale?
- One question about a flow: which code runs, in what order, and where does it stop?

Read-only agents need no lock, so send them while tests run. Lookups cost so little that the limit is
your time to read the reports: ask for tables, one page each.

## Write the lookups

1. One wave file in your scratchpad. Shared rules go in a first section, "Rules for every section". Each
   agent gets one section, `## L<n>`, with the exact files, the line range of any spec, and one output file.
2. Agents have no shell. Save what needs one to a file first: `git show`, `git diff`, `git log`, `diff -ru`.
3. Fix the answer's columns. The set that worked: item, DONE / PARTLY / MISSING, file:line. Then "Unwired",
   "Tests" and "Left to do".
4. Ask for "not checked" where the agent did not look, and "read from code" or "inferred" on a cause.
5. Give one agent at most 10 items to check. One agent given about 55 tasks took the longest and called three
   tasks landed that were not, each on the strength of one matching name. Ask for every new name an item
   adds, or split the list.

```bash
orch spawn a-lookup b-lookup --tab lookups --read-only --out $D/out --with $D/tasks/L.md \
  --prompt "Do section L1 of $D/tasks/L.md, following its section 'Rules for every section'. Only that section." \
  --prompt "Do section L2 of $D/tasks/L.md, following its section 'Rules for every section'. Only that section."
```

A tab holds 4 agents, so 8 lookups are two spawns, `lookups` and `lookups-02`, sent in one call. Pilot one
section before the rest. Refill a finished agent with `orch dispatch <agent> --rename <new-name>`.

## Write the edits

Agents type small edits well when the task holds the exact new code: six such tasks landed on six sets of files in
about a minute. Read every diff. One split a doc comment from its function because the task said "after the function"
and not the exact line. Agents also read this repo's `CLAUDE.md`, so a rule there that is meant for the lead says so.

## Judge the reports

- `not run` is the state of anything a lookup calls done. One called recursion on a number finished, and its test
  file crashed on load.
- A file:line for code that exists has held up. "Landed", "nothing left" and a cause are claims: check with
  one `grep` over the names before you act or tell Bryan.
- Where a decision rests on it, give the same question to two agents worded differently. Where they disagree,
  settle it from the code yourself. That is how the three wrong "landed" rows showed up.
- A lookup says code exists. Only a test run says it works.

## Fleet events

An agent event is for you, not for Bryan. Act on it (read the report, refill or close the agent) and end the
turn with no text. Write to Bryan only for a finding, a failure or a decision that is his.
- `EXITED` for an agent you closed needs nothing.
- The same event can arrive twice, first as a monitor line and later as "The orch plugin sent a message". The
  second copy needs nothing.
- Ask Bryan a question once. Do not repeat it under each event.

## Tests

- One lock holder at a time. The lead runs the tests, in one lock call with every file needed; agents run
  none. Agents that queue for the lock burn hours.
- Run six test files at once, but only two once search files (`packages/core/test/search`) or real builds are
  among them: six of those took the load to 94 on 24 cores, and tests timed out. A failure at a round 60, 120 or
  180 seconds is a timeout. Rerun that file alone before you call it red.

## Stop

Work from a list Bryan has seen. A gap a lookup finds goes in the report to Bryan, never onto the list.
Close the agents when the list is done.

## Feedback for the orch developers

Bryan passes these on. Do not change orch from this project.
- **Each agent event arrives twice.** Once as an `orch monitor` line, and again as a prompt that orch's Claude
  plugin submits (`pollPushes` calls `$.prompt.submit` for each line). Seen on 2026-12-22: 14 agents gave more than
  20 extra turns, each one looking like a message from Bryan, and most after the event was already handled.
- **Wanted: the monitor owns events, and the plugin is the fallback.** While the caller holds an armed `orch monitor`,
  `await-pushes` leaves the monitor lines out. With none armed it sends them, so nothing is lost when a monitor
  expires after 30 minutes. `armedMonitor` in `packages/orch/src/daemon/server/rpc.ts` already answers "is one armed?".
  The Go build needs the same change.
- **An agent that its own lead closed should not report `EXITED` to that lead.** `orch close` already answers.
  An exit nobody asked for should still report. Not checked: whether the event records who closed the agent.
- **Several events at once should arrive as one prompt** where the plugin does send them.
