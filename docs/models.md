# Models

What the simulator solves, where each formula comes from and what it leaves out. The tests are in `tests/analog.test.ts` and `tests/physics.test.ts`, against closed solutions and published values.

The circuit is solved by modified nodal analysis, with Newton-Raphson for the nonlinear parts, trapezoidal integration and a step chosen from the estimated error.

| Part | Model | Left out |
| --- | --- | --- |
| Diode, LED, zener | Shockley equation with series resistance; the LED takes its rated current at its rated voltage | Junction capacitance, reverse recovery, temperature |
| BJT | Ebers-Moll with Early effect | High-level injection, capacitances |
| MOSFET | Shichman-Hodges (SPICE level 1) with body diode | Gate capacitance |
| Lamp | Tungsten filament: resistance grows with T^1.2, heat leaves by radiation (Stefan-Boltzmann, T^4), so a cold lamp draws about 14 times the rated current | Conduction through the gas |
| Battery | Shepherd's discharge curve as written by Tremblay and Dessaint (World Electric Vehicle Journal, 2009), with internal resistance | Temperature, recovery at rest. One typical set of parameters serves every chemistry |
| Op amp | One pole from the gain-bandwidth product, slew rate and output limits | Offset, bias current, output resistance |
| Regulator | Fixed output, minimum drop and quiescent current | Current limit, ripple rejection |
| Transformer | Coupled inductors with copper resistance on both sides | Core saturation and losses |
| DC motor | Winding, back EMF, inertia and friction | Commutation |

In the house, cables and breakers follow the tables of ABNT NBR 5410. The longest circuit that still trips the breaker at once on a fault uses the conventional method of the Guia EM da NBR 5410: L = 0.8·U·S / (ρ·(1 + m)·Ia), with ρ of 0.027 Ω·mm²/m for a short circuit and 0.0225 Ω·mm²/m for a fault to earth, and Ia of 5 × In on curve B and 10 × In on curve C. The check that the cable stands the energy the breaker lets through (I²t ≤ k²S²) is not made, because it depends on the curve of each manufacturer.
