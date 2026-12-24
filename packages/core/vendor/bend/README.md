# Bend's checker

`bend.mjs` and `base.bend` are from [Bend](https://github.com/bendlang/bend) 2.0.41, commit
`4196f030447ad669a56a6fefa061203d8d0c1d5b`, under the Apache License 2.0 in `LICENSE`.
bend-bridge's proof search checks its guesses with them. The `bend` you installed still decides what is proven.

- `base.bend` is Bend's `bend2/base.bend`, unchanged.
- `bend.mjs` is Bend's `bend2/bend.ts` with its types and comments removed, so Node can run it, and without two parts:
  - lines 240 to 243: the imports of `node:fs`, `node:os`, `node:path` and `node:url`
  - lines 910 to 1042: from `BEND_DIR` to `book_load`, which find, download and read files. bend-bridge gives
    `parse_book` the text itself. This part also looked for `base.bend` on import, which stopped a bundled program.
- `bend.d.mts` is bend-bridge's own: the types of what it uses.

Make these files again with `bun scripts/vendor-bend.ts <checkout of bend's source>`. It stops when Bend's source no longer has the text it cuts.
