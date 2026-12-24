# Running a luna swarm in this repo

Luna agents are the first choice for reading, searching, checking claims and small exact edits. The lead
(you) writes the tasks, judges the reports, runs the tests and makes the decisions. The `orch` skill holds
the commands and the task format. A lookup takes 1 to 2.5 minutes and 1 to 2 cents, and eight run at once.

## Send a swarm

Send one before you read more than three files yourself:
- A spec, a diff or a doc against the code: what is done, missing or stale?
- One question about a flow: which code runs, in what order, and where does it stop?

Read-only agents need no lock, so send them while tests run.

## Write the lookups

1. One wave file. Shared rules go in a first section, "Rules for every section". Each agent gets one
   section, `## L<n>`, with the exact files, the line range of any spec, and one output file.
2. A read-only agent has no shell. Save what needs one to a file first: `git show`, `git diff`, `git log`.
3. Fix the answer's columns: item, DONE / PARTLY / MISSING, file:line. Then "Unwired", "Tests", "Left to do".
4. Ask for "not checked" where the agent did not look, and "read from code" or "inferred" on a cause.
5. Give one agent at most 10 items, and ask for every new name an item adds, not one of them.

```bash
orch spawn a-lookup b-lookup --tab lookups --read-only --out <dir> --with <dir>/L.md \
  --prompt "Do section L1 of <dir>/L.md, following its section 'Rules for every section'. Only that section." \
  --prompt "Do section L2 of <dir>/L.md, following its section 'Rules for every section'. Only that section."
```

A tab holds 4 agents: send `lookups` and `lookups-02` in one call. Pilot one section before the rest. Refill a
finished agent with `orch dispatch <agent> --rename <new-name>`.

## Write the edits

Give the exact new code and the exact line it goes on, one set of files for each agent. Read every diff.

## Judge the reports

- A file:line for code that exists is reliable. "Landed", "nothing left" and a cause are claims: check the
  names with `grep`, and run the test, before you act or tell Bryan.
- Where a decision rests on it, ask two agents in different words. Settle a disagreement from the code.

## Fleet events

An agent event is for you, not for Bryan. Act on it and write to him only for a finding, a failure or a
decision that is his. `EXITED` for an agent you closed, and the plugin's second copy of an event, need nothing.
Ask Bryan a question once.

## Tests

- One lock holder at a time. The lead runs the tests in one lock call. Agents run none.
- Six test files at once. Three once search files (`packages/core/test/search`) or real builds are among them.
- A failure at a round 60, 120 or 180 seconds is a timeout. Rerun that file alone before you call it red.

## Scratch

Tests, sample apps and anything the project depends on go in this repo and are committed. Sample apps go in
`examples/`; `packages/ts/test/examples.test.ts` builds every one. Only your own small scripts, task files and logs go in
`~/bend-bridge-scratch`, never in `/tmp`.

## Stop

Work from a list Bryan has seen. A gap a lookup finds goes in the report to him, never onto the list. Close
the agents when the list is done.

## Feedback for the orch developers

Bryan passes these on. Do not change orch from this project.
- **Each agent event arrives twice**, as an `orch monitor` line and as a prompt that orch's Claude plugin submits
  (`pollPushes` calls `$.prompt.submit` once for each line). The prompts look like messages from the user, arrive
  after the event is handled, and cost a turn each.
- **Wanted: the monitor owns events, and the plugin is the fallback.** While the caller holds an armed `orch monitor`,
  `await-pushes` leaves the monitor lines out. With none armed it sends them, several in one prompt, so nothing is
  lost when a monitor expires. `armedMonitor` in `packages/orch/src/daemon/server/rpc.ts` answers "is one armed?".
  The Go build needs the same change.
- **An agent closed by its own lead should not report `EXITED` to that lead.** `orch close` already answers.
- **Bug: the Claude hook refuses a shell call that has no `description`.** A Claude sub-agent calls Bash without that
  optional field and gets `orch could not rule on this tool call: orchd did not answer. Make the call again.` In one
  session 141 of 141 calls without it were refused and 101 of 101 with it ran, while orchd answered in about 1 ms.
  `gateRequest` in `extensions/claude/tool-gate.ts` runs `JSON_VALUE.parse(call)`, and that schema rejects a key whose
  value is `undefined`. Drop such keys before the parse, and test each gated tool with each optional field left out.
  Read from the hook's code and a copy of its schema; the live call was not logged. Until then, give every Bash call a
  short `description`.
- **Wanted: a refusal that names what failed.** `ruledByOrch` gives that one text when orchd is out of reach, when
  orchd returns an error, and when the hook itself throws. Agents then retry a call that can never pass. Say "Make the
  call again" only when orchd was out of reach, and log the refusals so `orch logs --level error` shows them.
- **Wanted: `orch doctor` tests the hook.** It prints `OK Command locks` while the hook refuses calls. Pass one sample
  call for each gated tool, with only its required fields, through the hook's own code.
