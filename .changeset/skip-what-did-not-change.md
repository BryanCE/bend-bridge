---
"@bend-bridge/core": minor
"@bend-bridge/ts": minor
---

`bend-ts build` ends at once when nothing it could have looked at changed since the last build, and runs only the steps whose Bend changed when something did; `--force` runs every step. A build that stops with a law open keeps the proofs it found, so the next one starts from them. `bend-ts check` also sees a change to a tsconfig, one it extends, a type in a package, a Bend file yours import, and the version of TypeScript, and answers without opening TypeScript when nothing changed. The property runs use a fixed seed, so the same input gives the same build; `BEND_TS_SEED` still picks another. A build remembers how each file stood, so one with nothing changed reads none of them again, which matters most on a slow disk such as a Windows folder in WSL; `BEND_TS_TRACE=1` prints what it asked of the disk. A `bend` that never answers no longer hangs the build.

What a build depends on is now what TypeScript itself asked of the disk, so a relinked package, a nearer copy of one, a new `package.json`, an earlier `paths` candidate and a tsconfig found through a package are all seen. Bend imports are followed as Bend follows them: with space before them, by an absolute path, and from the folder a linked file is really in. `bend-ts check` also fails for something to prove that a build stops at. Two builds of one config take turns, a killed build leaves nothing the next one trips on, and a file the last build wrote and this one doesn't is removed. The lock and the report are named after the config: `fast.json` gets `fast.lock.json` and `fast.report.json`. So `LOCK_FILE` is no longer exported, and a `BuildInput` has `turn` and `isRunning`.

`@bend-bridge/core/host` is a new entry with the disk, the installed Bend and the keys of a build's inputs. Their names (`nodeFiles`, `nodeBend`, `Files`, `StartBend` and the rest) are no longer in the main entry, so import them from there.
