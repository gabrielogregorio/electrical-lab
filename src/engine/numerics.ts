/** Slack for comparing instants, as a share of the instant or of the cycle. */
export const TIME_SLACK = 1e-12;
export const CYCLE_SLACK = 1e-9;
/** Smallest value a frequency, an inductance or a mass may take before it is divided by. */
export const TINY = 1e-9;
export const VANISHING = 1e-12;
/** The solver needs some resistance in every branch, Ω. */
export const LEAST_OHMS = 1e-6;
/** e^200 still fits a double with room for the products around it. */
export const LARGEST_EXPONENT = 200;
export const SMALLEST_SATURATION = 1e-30;

/** Error a step may leave on a voltage, V, and on a current, A. */
export const VOLT_TOLERANCE = 1e-6;
export const AMP_TOLERANCE = 1e-9;
const RELATIVE_TOLERANCE = 1e-4;

/** Whether the limited voltage of a junction is still far from the one Newton asked for. */
export const stillMoving = (limited: number, wanted: number): boolean => Math.abs(limited - wanted) > VOLT_TOLERANCE + RELATIVE_TOLERANCE * Math.abs(wanted);
