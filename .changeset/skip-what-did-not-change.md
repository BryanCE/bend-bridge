---
"@bend-bridge/core": minor
"@bend-bridge/ts": minor
---

`bend-ts build` ends at once when nothing it could have looked at changed since the last build, and runs only the steps whose Bend changed when something did; `--force` runs every step. A build that stops with a law open keeps the proofs it found, so the next one starts from them. `bend-ts check` also sees a change to a tsconfig, one it extends, a type in a package, a Bend file yours import, and the version of TypeScript, and answers without opening TypeScript when nothing changed. The property runs use a fixed seed, so the same input gives the same build; `BEND_TS_SEED` still picks another. A build remembers how each file stood, so one with nothing changed reads none of them again, which matters most on a slow disk such as a Windows folder in WSL; `BEND_TS_TRACE=1` prints what it asked of the disk. A `bend` that never answers no longer hangs the build.

`@bend-bridge/core/host` is a new entry with the disk, the installed Bend and the keys of a build's inputs. Their names (`nodeFiles`, `nodeBend`, `Files`, `StartBend`, `bendFilesFrom` and the rest) are no longer in the main entry, so import them from there.
