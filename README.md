<div align="center">

# Electrical Lab

Circuit simulator and house wiring designer that run entirely in the browser.

[Open the app](https://gabrielogregorio.github.io/electrical-lab/)

![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![three.js](https://img.shields.io/badge/three.js-r188-000000?logo=threedotjs&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green)

</div>

## Demo

<img src="docs/demo-circuits.gif" alt="A 555 blinker running with its oscilloscope, then the same parts in 3D and soldered on a printed circuit board. Next, a switch is closed on an LED without a resistor and the LED burns" width="820">

<img src="docs/demo-house.gif" alt="Four walls and a door are drawn, and the app places the electrical points and the conduits. Then a two-storey house is shown as a plan, in 3D with its conduits, and from outside while the sun goes from morning to night" width="820">

## About

Two modules on the same page, in English or Brazilian Portuguese. The page starts in the language of the browser and has a selector at the top. There is no server: the calculation runs in the browser, the simulation in a Web Worker, and the drawings stay in IndexedDB and in JSON files.

**Circuits.** Draw, connect and watch it work: wire colour by voltage, moving current, 4-channel oscilloscope, Bode, DC sweep and truth table. Analog and digital parts mix in the same circuit. Parts heat up, wear out and burn. Everything can be seen in 3D, loose or soldered on a printed circuit board with real tracks.

**House.** Draw the plan with walls, doors, windows and rooms, on several floors. The app suggests the minimum points, splits the circuits, sizes cables, breakers and conduits, finds the way through ceiling and walls, and shows where to cut. Every connection can also be made, cut or left loose by hand. There is a 3D view with each wire, a load table, a material list and an architecture view with paint, furniture, roof and sun.

## Set up on a new PC

It needs Node 22 or newer (CI uses the version in `.nvmrc`) and pnpm through Corepack.

```bash
corepack enable
pnpm install --frozen-lockfile
./run.sh
```

Then open http://127.0.0.1:8960. `run.sh` also installs and builds when needed. `node_modules/`, `dist/` and the test reports stay out of the repository.

## Available scripts

| Command | What it does |
| --- | --- |
| `./run.sh` | Installs, builds if something changed and serves on port 8960 |
| `pnpm run dev` | Development server, also on 8960 |
| `pnpm run build` | Checks the types and writes `dist/` |
| `pnpm run lint` | ESLint, accessibility rules included |
| `pnpm run test` | Unit tests |
| `pnpm run test:coverage` | Unit tests with the coverage gate |
| `pnpm run e2e` | Playwright against the build in `dist/` |
| `pnpm run bench` | Measures the engine with large circuits |
| `pnpm run check:all` | Lint, unit tests, build and E2E |

## Tests

Unit tests cover everything that calculates: engine, circuits, board, house and sizing. The E2E suite covers the screens, runs axe on them, checks widths from 320 to 1440 px, and fails on any console error or request to another host. Locally it uses the installed Chrome; with `CI` set it uses the Chromium from Playwright.

## CI/CD

| Workflow | Runs on | What it does |
| --- | --- | --- |
| `tests.yml` | Pull request and `main` | Unit tests with coverage gate, E2E in three parallel parts. On `main`, publishes the site when all pass |
| `pages.yml` | Called by `tests.yml`, or by hand | Builds and deploys to GitHub Pages |
| `check-quality.yml` | Pull request and `main` | Lint, types, dependency audit, workflow rules |
| `codeql-analysis.yml` | Pull request, `main` and weekly | Security analysis |
| `auto-complete-fields.yml` | Pull request | Validates the version, assigns and labels |
| `create-tag-and-release.yml` | Merge of `release/X.Y.Z` | Creates the tag and the release |

## How it works

- **Analog:** modified nodal analysis with a sparse matrix, minimum degree ordering and LU factors reused between steps. Nonlinear parts use Newton-Raphson. The step is variable: trapezoidal rule, with implicit Euler right after each jump.
- **Digital:** event simulation with four levels and a delay for each gate.
- **Board:** packages in scale, A* router with negotiated congestion and track current by the IPC-2221 formula.
- **House:** tables of the Brazilian standard NBR 5410:2004 for minimum load, ampacity, grouping, temperature, voltage drop, residual current protection and conduit fill.

## Limits

- What each model solves and leaves out is in [docs/models.md](docs/models.md).
- Part limits are typical values and the burning model is an approximation. Check the datasheet.
- The item numbers of the standard were not checked one by one against its text, which is paid.
- One distribution board, the same ceiling height on every floor, and conduits only between neighbouring floors.
- Pitched roofs need walls at right angles. The sun ignores neighbours and terrain.
- The board holds up to 150 parts, logic chips use a generic pinout, and it is not meant for manufacturing.
- The SPICE export was not checked in an external simulator.
- Cable and conduit diameters are typical catalogue values.
- The house project helps to plan and to talk to the electrician. It does not replace the professional in charge.

## License

[MIT](LICENSE)
