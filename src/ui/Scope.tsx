import { tr } from '../i18n';
import { useEffect, useRef } from 'react';
import type { CircuitDoc } from '../circuit/document';
import { formatValue } from '../circuit/units';
import { scopeLabel, type SimClient, type TraceData } from './simClient';
import type { DocStore } from './store';

/** Validated for color-blind separation on the dark surface. */
export const TRACE_COLORS = ['#3987e5', '#d95926', '#199e70', '#c98500'];

export interface Measures {
  min: number;
  max: number;
  mean: number;
  rms: number;
  frequency: number;
}

/** Measures over the visible window; frequency comes from rising crossings of the midpoint, with hysteresis. */
export function measure(samples: number[], from: number): Measures | null {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let square = 0;
  let count = 0;

  for (let index = 0; index < samples.length; index += 3) {
    if (samples[index] < from) {
      continue;
    }

    const mid = (samples[index + 1] + samples[index + 2]) / 2;
    min = Math.min(min, samples[index + 1]);
    max = Math.max(max, samples[index + 2]);
    sum += mid;
    square += mid * mid;
    count += 1;
  }

  if (count < 2) {
    return null;
  }

  const center = (min + max) / 2;
  const band = (max - min) * 0.1;
  const rises: number[] = [];
  let high = true;

  for (let index = 0; index < samples.length; index += 3) {
    if (samples[index] < from) {
      continue;
    }

    if (high && samples[index + 1] < center - band) {
      high = false;
    } else if (!high && samples[index + 2] > center + band) {
      high = true;
      rises.push(samples[index]);
    }
  }

  return { min, max, mean: sum / count, rms: Math.sqrt(square / count), frequency: max - min > 1e-9 && rises.length > 2 ? (rises.length - 1) / (rises[rises.length - 1] - rises[0]) : NaN };
}

function draw(canvas: HTMLCanvasElement, traces: TraceData[], time: number, window_: number, pointer: { x: number; y: number } | null): void {
  const ratio = window.devicePixelRatio || 1;
  const clientWidth = canvas.clientWidth;
  const clientHeight = canvas.clientHeight;

  if (canvas.width !== Math.round(clientWidth * ratio) || canvas.height !== Math.round(clientHeight * ratio)) {
    canvas.width = Math.round(clientWidth * ratio);
    canvas.height = Math.round(clientHeight * ratio);
  }

  const otherCanvas = canvas.getContext('2d')!;
  otherCanvas.setTransform(ratio, 0, 0, ratio, 0, 0);
  otherCanvas.fillStyle = '#000000';
  otherCanvas.fillRect(0, 0, clientWidth, clientHeight);
  const left = 8;
  const right = clientWidth - 190;
  const from = time - window_;
  const lane = clientHeight / Math.max(traces.length, 1);
  const toX = (moment: number): number => left + ((moment - from) / window_) * (right - left);
  otherCanvas.strokeStyle = '#1a1a1a';
  otherCanvas.lineWidth = 1;

  for (let index = 0; index <= 10; index += 1) {
    const x = Math.round(left + ((right - left) * index) / 10) + 0.5;
    otherCanvas.beginPath();
    otherCanvas.moveTo(x, 0);
    otherCanvas.lineTo(x, clientHeight);
    otherCanvas.stroke();
  }

  traces.forEach((trace, position) => {
    const y0 = lane * position + 8;
    const y1 = lane * (position + 1) - 8;
    const measures = measure(trace.samples, from);
    const color = TRACE_COLORS[position % TRACE_COLORS.length];

    if (position > 0) {
      otherCanvas.strokeStyle = '#333333';
      otherCanvas.beginPath();
      otherCanvas.moveTo(0, Math.round(lane * position) + 0.5);
      otherCanvas.lineTo(clientWidth, Math.round(lane * position) + 0.5);
      otherCanvas.stroke();
    }

    otherCanvas.font = '600 12px "Instrument Sans Variable", sans-serif';
    otherCanvas.textBaseline = 'top';
    otherCanvas.fillStyle = color;
    otherCanvas.fillRect(right + 14, y0 + 2, 10, 10);
    otherCanvas.fillStyle = '#e6e6e6';
    otherCanvas.fillText(trace.label, right + 30, y0);

    if (!measures) {
      return;
    }

    let lo = Math.min(measures.min, 0);
    let hi = Math.max(measures.max, 0);

    // Far from zero, a small ripple deserves the whole lane.
    if (measures.max - measures.min < 0.25 * (hi - lo) && measures.max - measures.min > 1e-3 * (hi - lo)) {
      lo = measures.min;
      hi = measures.max;
    }

    const span = hi - lo || 1;
    const toY = (value: number): number => y1 - ((value - lo) / span) * (y1 - y0);

    if (lo <= 0 && hi >= 0) {
      otherCanvas.strokeStyle = '#404040';
      otherCanvas.beginPath();
      otherCanvas.moveTo(left, toY(0));
      otherCanvas.lineTo(right, toY(0));
      otherCanvas.stroke();
    }

    otherCanvas.save();
    otherCanvas.beginPath();
    otherCanvas.rect(left, y0 - 4, right - left, y1 - y0 + 8);
    otherCanvas.clip();
    otherCanvas.strokeStyle = color;
    otherCanvas.lineWidth = 2;
    otherCanvas.lineJoin = 'round';
    otherCanvas.beginPath();

    for (let index = 0; index < trace.samples.length; index += 3) {
      const x = toX(trace.samples[index]);
      const up = toY(trace.samples[index + 2]);
      const down = toY(trace.samples[index + 1]);

      if (index === 0) {
        otherCanvas.moveTo(x, up);
      } else {
        otherCanvas.lineTo(x, up);
      }

      if (down - up > 0.5) {
        otherCanvas.lineTo(x, down);
      }
    }

    otherCanvas.stroke();
    otherCanvas.restore();
    otherCanvas.font = '11px "IBM Plex Mono", monospace';
    otherCanvas.fillStyle = '#b7b7b7';
    const rows = [tr('max {0}', formatValue(measures.max, trace.unit)), tr('min {0}', formatValue(measures.min, trace.unit)), `rms ${formatValue(measures.rms, trace.unit)}`, tr('avg {0}', formatValue(measures.mean, trace.unit)), Number.isFinite(measures.frequency) ? `${formatValue(measures.frequency, 'Hz')}` : ''].filter(Boolean);
    const perColumn = Math.max(Math.floor((lane - 24) / 14), 1);
    rows.slice(0, perColumn * 2).forEach((row, index) => otherCanvas.fillText(row, right + 14 + Math.floor(index / perColumn) * 88, y0 + 18 + (index % perColumn) * 14));

    if (pointer && pointer.x > left && pointer.x < right) {
      const at = from + ((pointer.x - left) / (right - left)) * window_;
      let best = 0;

      for (let index = 0; index < trace.samples.length; index += 3) {
        if (Math.abs(trace.samples[index] - at) < Math.abs(trace.samples[best] - at)) {
          best = index;
        }
      }

      const value = (trace.samples[best + 1] + trace.samples[best + 2]) / 2;
      otherCanvas.fillStyle = '#000000';
      otherCanvas.beginPath();
      otherCanvas.arc(pointer.x, toY(value), 6, 0, 7);
      otherCanvas.fill();
      otherCanvas.fillStyle = color;
      otherCanvas.beginPath();
      otherCanvas.arc(pointer.x, toY(value), 4, 0, 7);
      otherCanvas.fill();
      const text = formatValue(value, trace.unit, 4);
      const wide = otherCanvas.measureText(text).width + 10;
      const x = pointer.x + wide + 12 > right ? pointer.x - wide - 10 : pointer.x + 10;
      otherCanvas.fillStyle = '#262626';
      otherCanvas.fillRect(x, Math.min(Math.max(toY(value) - 9, y0), y1 - 18), wide, 18);
      otherCanvas.fillStyle = '#f3f3f3';
      otherCanvas.fillText(text, x + 5, Math.min(Math.max(toY(value) - 9, y0), y1 - 18) + 4);
    }
  });

  if (pointer && pointer.x > left && pointer.x < right) {
    otherCanvas.strokeStyle = '#9e9e9e';
    otherCanvas.lineWidth = 1;
    otherCanvas.beginPath();
    otherCanvas.moveTo(Math.round(pointer.x) + 0.5, 0);
    otherCanvas.lineTo(Math.round(pointer.x) + 0.5, clientHeight);
    otherCanvas.stroke();
    otherCanvas.fillStyle = '#b7b7b7';
    otherCanvas.fillText(`t = ${formatValue(from + ((pointer.x - left) / (right - left)) * window_, 's', 5)}`, left + 4, clientHeight - 16);
  }
}

export function Scope({ store, sim }: { store: DocStore<CircuitDoc>; sim: SimClient }): React.ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const doc = store.doc;

  useEffect(() => {
    let raf = 0;
    const loop = (): void => {
      raf = requestAnimationFrame(loop);

      if (canvas.current) {
        draw(canvas.current, sim.traces, sim.frame?.time ?? 0, store.doc.window, pointer.current);
      }
    };
    loop();

    return () => cancelAnimationFrame(raf);
  }, [sim, store]);

  const setWindow = (factor: number): void => {
    const steps = [1, 2, 5];
    const exp = Math.floor(Math.log10(doc.window) + 1e-9);
    const lead = doc.window / 10 ** exp;
    const at = steps.reduce((total, step, index) => (Math.abs(step - lead) < Math.abs(steps[total] - lead) ? index : total), 0) + factor;
    const window_ = Number((steps[((at % 3) + 3) % 3] * 10 ** (exp + Math.floor(at / 3))).toPrecision(3));

    if (window_ >= 1e-9 && window_ <= 1000) {
      store.commit({ ...doc, window: window_ }, true);
      sim.setWindow(window_);
    }
  };

  return (
    <section className="scope" aria-label={tr('Oscilloscope')}>
      <header>
        <strong>{tr('Oscilloscope')}</strong>
        <span className="group">
          <button type="button" onClick={() => setWindow(-1)} title={tr('Show less time')}>{tr('Window −')}</button>
          <output>{formatValue(doc.window, 's')}</output>
          <button type="button" onClick={() => setWindow(1)} title={tr('Show more time')}>{tr('Window +')}</button>
        </span>
        <span className="chips">
          {doc.scopes.map((otherScope, index) => (
            <button key={otherScope.id} type="button" title={tr('Remove this channel')} onClick={() => store.commit({ ...doc, scopes: doc.scopes.filter((scope) => scope !== otherScope) })}>
              <i style={{ background: TRACE_COLORS[index % 4] }} />
              {scopeLabel(otherScope)} ×
            </button>
          ))}
        </span>
      </header>
      {doc.scopes.length === 0 ? (
        <p className="empty">{tr('Select a component or a wire and use “See voltage” or “See current” on the right panel. There is room for 4 channels.')}</p>
      ) : (
        <canvas
          ref={canvas}
          onPointerMove={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            pointer.current = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
          }}
          onPointerLeave={() => {
            pointer.current = null;
          }}
        />
      )}
    </section>
  );
}
