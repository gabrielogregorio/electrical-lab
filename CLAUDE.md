# CLAUDE.md

Electrical Lab is a static React app with two modules, circuits and house. Read the README first.

## Layout

- `src/engine`: analog and digital simulation, damage. `src/circuit`: document, catalog, examples. `src/board`: printed circuit board.
- `src/house`: plan, routes, sizing, checks. Pure functions over `HouseDoc`, no DOM.
- `src/ui`: screens. `tests/`: unit tests of everything that calculates. `e2e/`: Playwright against the production build.

## Rules

- Code, comments and docs in English. Every text of the interface goes through `tr('English text', values)`, with its Portuguese in `src/i18n/pt-BR.ts`. `tests/i18n.test.ts` fails when one is missing or left over.
- Never compare, store or use as a key a text that came from `tr`: it changes with the language.
- `if` always with braces, a blank line before `return`, `+= 1` instead of `++`. ESLint enforces it.
- The user is free to wire things wrongly. The app does what was asked and the checks tell what is out of the standard. Never block it and never resize a cable because of a splice made by hand.
- Files saved by older versions must keep opening: a new field gets a default in `readHouse` or `readCircuit`, and a renamed value goes in `src/house/legacy.ts`.
- Every control is visible on the screen, not only as a shortcut.

## Commands

`pnpm run check:all` runs lint, unit tests with coverage, build and E2E. To run the E2E as on CI, use a clean clone with `CI=1 PREVIEW_PORT=8961`: Vite refuses a second server in the same folder.

## Traps already paid for

- The E2E runs on `dist/`. Build first, or it tests the previous version.
- The browser copy, in IndexedDB, is written 400 ms after a change: poll it in tests with `stored`.
- `main.tsx` reads the database and sets the language before it imports the screens, because catalogues and menus read their texts while they load. A static import of a screen there breaks the translation.
- Placing something reads the position of the press, not the last drawn cursor. A tap has no hover before it.
- A focused `select` keeps the keyboard, so shortcuts do nothing until the focus leaves it.
- Conduits are named `EL1`, appliances `E1`. They once shared names and a click opened the wrong one.
