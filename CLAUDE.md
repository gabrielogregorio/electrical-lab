# CLAUDE.md

Bancada is a static React app with two modules, circuits and house. Read the README first.

## Layout

- `src/engine`: analog and digital simulation, damage. `src/circuit`: document, catalog, examples. `src/board`: printed circuit board.
- `src/house`: plan, routes, sizing, checks. Pure functions over `HouseDoc`, no DOM.
- `src/ui`: screens. `tests/`: unit tests of everything that calculates. `e2e/`: Playwright against the production build.

## Rules

- Interface text in Brazilian Portuguese. Code, comments and docs in English.
- `if` always with braces, a blank line before `return`, `+= 1` instead of `++`. ESLint enforces it.
- The user is free to wire things wrongly. The app does what was asked and the checks tell what is out of the standard. Never block it and never resize a cable because of a splice made by hand.
- Files saved by older versions must keep opening: a new field gets a default in `readHouse` or `readCircuit`.
- Every control is visible on the screen, not only as a shortcut.

## Commands

`pnpm run check:all` runs lint, unit tests with coverage, build and E2E. To run the E2E as on CI, use a clean clone with `CI=1 BANCADA_PORT=8961`: Vite refuses a second server in the same folder.

## Traps already paid for

- The E2E runs on `dist/`. Build first, or it tests the previous version.
- The browser copy is written 400 ms after a change: poll it in tests.
- Placing something reads the position of the press, not the last drawn cursor. A tap has no hover before it.
- A focused `select` keeps the keyboard, so shortcuts do nothing until the focus leaves it.
- Conduits are named `EL1`, appliances `E1`. They once shared names and a click opened the wrong one.
