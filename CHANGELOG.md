# Changelog

## Unreleased

- Closer to the real parts: lamps with a filament that heats up and draws an inrush, batteries with a real discharge curve, op amps with slew rate, LEDs and diodes with series resistance, regulators with quiescent current. The formulas and their sources are in `docs/models.md`.
- The house calculation warns when a circuit is too long for its breaker to trip at once on a fault at the far end.
- The SPICE export carries internal resistances, the same LED the simulator uses, and triangle, sawtooth and phase of the generator.
- The app is published on GitHub Pages after the tests pass on `main`.
- New look: black and white interface, where colour only means something of the circuit. Icons on the menus, tabs, layers and tools. The bottom bar splits mouse gestures from actions, and every action there can be clicked.
- The project is now called Electrical Lab.
- The interface is in English and Brazilian Portuguese, with a selector on the top bar. Numbers and spreadsheets follow the language.
- Drawings are kept in IndexedDB. The ones already in the browser are brought over, and older files still open.
- Names on the schematic and on the board no longer pile up or spread out in Chrome on Linux.
- Opening a circuit again no longer leaves a straight line across the oscilloscope.

## 0.1.0

- Circuits: analog and digital simulation, oscilloscope, Bode, DC sweep, truth table, parts that burn, 3D view and printed circuit board with solder joints.
- House: plan with floors and layers, automatic or hand-made wiring, sizing by the Brazilian standard, cuts in the walls, 3D view, architecture view and material list.
- Points can be joined, cut and left loose by hand, with phase, neutral and earth chosen point by point.
- The layout fits phones, and a tap or a quick click places things where it lands.
