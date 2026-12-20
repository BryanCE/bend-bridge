# Changesets

Every change that should ship adds a changeset: `bun changeset`, pick the packages, pick
patch / minor / major, write one line for the changelog. `bun run version` then bumps each
package's version and writes its CHANGELOG.md when the maintainer cuts a release.
