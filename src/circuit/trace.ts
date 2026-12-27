/** Each sample is a triple: time, minimum, maximum. */
const FIELDS = 3;
const MOST_SAMPLES = 2600;

/** Adds what arrived to a trace of the oscilloscope. Time going back means another run: a late frame of the previous one would be joined to it by a straight line. */
export function addSamples(trace: number[], arrived: number[]): void {
  if (trace.length > 0 && arrived.length > 0 && arrived[0] < trace[trace.length - FIELDS]) {
    trace.splice(0);
  }

  trace.push(...arrived);
  const extra = trace.length - FIELDS * MOST_SAMPLES;

  if (extra > 0) {
    trace.splice(0, extra);
  }
}
