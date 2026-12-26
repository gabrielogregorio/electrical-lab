# Contributing

1. Set up as in the README and work on a branch from `dev`.
2. A change in a calculation needs a unit test in `tests/` with the expected number. A change on the screen needs a case in `e2e/`, found by role or label.
3. Every bug fixed brings a test that fails without the fix.
4. Run `pnpm run check:all` before opening the pull request against `main`.

A release leaves from a branch named `release/X.Y.Z`, with the same number in `package.json`. Merging it creates the tag and the release.
