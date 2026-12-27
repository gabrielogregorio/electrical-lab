# Contributing

1. Set up as in the README and work on a branch from `dev`.
2. A change in a calculation needs a unit test in `tests/` with the expected number. A change on the screen needs a case in `e2e/`, found by role or label.
3. Every bug fixed brings a test that fails without the fix.
4. The lint refuses one-letter names (`x`, `y` and `z` are fine), loose numbers, `var`, needless `this`, long or tangled functions and comments that repeat the code. What was there before the rules is counted in `eslint-suppressions.json`, and that count only goes down: after cleaning a file run `pnpm run lint:debt`. Never add to it.
5. Run `pnpm run check:all` before opening the pull request against `main`.

A release leaves from a branch named `release/X.Y.Z`, with the same number in `package.json`. Merging it creates the tag and the release.
