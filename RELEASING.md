# Releasing

Packages are versioned independently with [changesets](https://github.com/changesets/changesets)
and follow semver. While a package is 0.x, a minor bump may break things; say so in the changeset.

1. Each PR adds a changeset (`bun changeset`).
2. To release: `bun run version`. This bumps each changed package, updates internal
   dependency ranges, and writes each CHANGELOG.md. Commit the result.
3. `bun run test` and `bun run pack`. `pack` writes the exact tarballs to `.pack/` and checks
   them: required files present, no tests or sources inside, no `workspace:` ranges left.
   Inspect them with `tar -tzf .pack/<file>.tgz`.
4. Publish each package from its folder with `bun publish` (it rewrites `workspace:` ranges the
   same way `bun pm pack` does), core first:
   ```sh
   (cd packages/core && bun publish --access public)
   (cd packages/ts && bun publish --access public)
   ```
5. Tag the release: `git tag @bend-bridge/ts@0.1.0` (one tag per published package).

Before the first publish:
- create the npm org for the scope (or rename the scope: `bun scripts/rename-scope.ts <scope>`),
- add `repository`, `homepage` and `bugs` to each package.json once the repo has a public URL,
- enable 2FA on the npm account and consider `--provenance` from CI.
