---
"@bend-bridge/core": minor
"@bend-bridge/ts": minor
---

The proof search checks its guesses with Bend's own checker, loaded once, instead of starting `bend` for each. The `bend` you installed still decides what is proven. A check or a compile that never ends is now stopped.
