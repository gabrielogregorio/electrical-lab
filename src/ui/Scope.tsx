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

  for (let k = 0; k < samples.length; k += 3) {
    if (samples[k] < from) {
      continue;
    }

    const mid = (samples[k + 1] + samples[k + 2]) / 2;
    min = Math.min(min, samples[k + 1]);
    max = Math.max(max, samples[k + 2]);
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

  for (let k = 0; k < samples.length; k += 3) {
    if (samples[k] < from) {
      continue;
    }

    if (high && samples[k + 1] < center - band) {
      high = false;
    } else if (!high && samples[k + 2] > center + band) {
      high = true;
      rises.push(samples[k]);
    }
  }

  return { min, max, mean: sum / count, rms: Math.sqrt(square / count), frequency: max - min > 1e-9 && rises.length > 2 ? (rises.length - 1) / (rises[rises.length - 1] - rises[0]) : NaN };
}

function draw(canvas: HTMLCanvasElement, traces: TraceData[], time: number, window_: number, pointer: { x: number; y: number } | null): void {
  const ratio = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;

  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }

  const g = canvas.getContext('2d')!;
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.fillStyle = '#000000';
  g.fillRect(0, 0, w, h);
  const left = 8;
  const right = w - 190;
  const from = time - window_;
  const lane = h / Math.max(traces.length, 1);
  const X = (t: number): number => left + ((t - from) / window_) * (right - left);
  g.strokeStyle = '#1a1a1a';
  g.lineWidth = 1;

  for (let k = 0; k <= 10; k += 1) {
    const x = Math.round(left + ((right - left) * k) / 10) + 0.5;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, h);
    g.stroke();
  }

  traces.forEach((t, k) => {
    const y0 = lane * k + 8;
    const y1 = lane * (k + 1) - 8;
    const m = measure(t.samples, from);
    const color = TRACE_COLORS[k % TRACE_COLORS.length];

    if (k > 0) {
      g.strokeStyle = '#333333';
      g.beginPath();
      g.moveTo(0, Math.round(lane * k) + 0.5);
      g.lineTo(w, Math.round(lane * k) + 0.5);
      g.stroke();
    }

    g.font = '600 12px "Instrument Sans Variable", sans-serif';
    g.textBaseline = 'top';
    g.fillStyle = color;
    g.fillRect(right + 14, y0 + 2, 10, 10);
    g.fillStyle = '#e6e6e6';
    g.fillText(t.label, right + 30, y0);

    if (!m) {
      return;
    }

    let lo = Math.min(m.min, 0);
    let hi = Math.max(m.max, 0);

    // Far from zero, a small ripple deserves the whole lane.
    if (m.max - m.min < 0.25 * (hi - lo) && m.max - m.min > 1e-3 * (hi - lo)) {
      lo = m.min;
      hi = m.max;
    }

    const span = hi - lo || 1;
    const Y = (v: number): number => y1 - ((v - lo) / span) * (y1 - y0);

    if (lo <= 0 && hi >= 0) {
      g.strokeStyle = '#404040';
      g.beginPath();
      g.moveTo(left, Y(0));
      g.lineTo(right, Y(0));
      g.stroke();
    }

    g.save();
    g.beginPath();
    g.rect(left, y0 - 4, right - left, y1 - y0 + 8);
    g.clip();
    g.strokeStyle = color;
    g.lineWidth = 2;
    g.lineJoin = 'round';
    g.beginPath();

    for (let i = 0; i < t.samples.length; i += 3) {
      const x = X(t.samples[i]);
      const up = Y(t.samples[i + 2]);
      const down = Y(t.samples[i + 1]);

      if (i === 0) {
        g.moveTo(x, up);
      } else {
        g.lineTo(x, up);
      }

      if (down - up > 0.5) {
        g.lineTo(x, down);
      }
    }

    g.stroke();
    g.restore();
    g.font = '11px "IBM Plex Mono", monospace';
    g.fillStyle = '#b7b7b7';
    const rows = [tr('max {0}', formatValue(m.max, t.unit)), tr('min {0}', formatValue(m.min, t.unit)), `rms ${formatValue(m.rms, t.unit)}`, tr('avg {0}', formatValue(m.mean, t.unit)), Number.isFinite(m.frequency) ? `${formatValue(m.frequency, 'Hz')}` : ''].filter(Boolean);
    const perColumn = Math.max(Math.floor((lane - 24) / 14), 1);
    rows.slice(0, perColumn * 2).forEach((r, i) => g.fillText(r, right + 14 + Math.floor(i / perColumn) * 88, y0 + 18 + (i % perColumn) * 14));

    if (pointer && pointer.x > left && pointer.x < right) {
      const at = from + ((pointer.x - left) / (right - left)) * window_;
      let best = 0;

      for (let i = 0; i < t.samples.length; i += 3) {
        if (Math.abs(t.samples[i] - at) < Math.abs(t.samples[best] - at)) {
          best = i;
        }
      }

      const v = (t.samples[best + 1] + t.samples[best + 2]) / 2;
      g.fillStyle = '#000000';
      g.beginPath();
      g.arc(pointer.x, Y(v), 6, 0, 7);
      g.fill();
      g.fillStyle = color;
      g.beginPath();
      g.arc(pointer.x, Y(v), 4, 0, 7);
      g.fill();
      const text = formatValue(v, t.unit, 4);
      const wide = g.measureText(text).width + 10;
      const x = pointer.x + wide + 12 > right ? pointer.x - wide - 10 : pointer.x + 10;
      g.fillStyle = '#262626';
      g.fillRect(x, Math.min(Math.max(Y(v) - 9, y0), y1 - 18), wide, 18);
      g.fillStyle = '#f3f3f3';
      g.fillText(text, x + 5, Math.min(Math.max(Y(v) - 9, y0), y1 - 18) + 4);
    }
  });

  if (pointer && pointer.x > left && pointer.x < right) {
    g.strokeStyle = '#9e9e9e';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(Math.round(pointer.x) + 0.5, 0);
    g.lineTo(Math.round(pointer.x) + 0.5, h);
    g.stroke();
    g.fillStyle = '#b7b7b7';
    g.fillText(`t = ${formatValue(from + ((pointer.x - left) / (right - left)) * window_, 's', 5)}`, left + 4, h - 16);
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
    const at = steps.reduce((b, s, k) => (Math.abs(s - lead) < Math.abs(steps[b] - lead) ? k : b), 0) + factor;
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
          {doc.scopes.map((s, k) => (
            <button key={s.id} type="button" title={tr('Remove this channel')} onClick={() => store.commit({ ...doc, scopes: doc.scopes.filter((q) => q !== s) })}>
              <i style={{ background: TRACE_COLORS[k % 4] }} />
              {scopeLabel(s)} ×
            </button>
          ))}
        </span>
      </header>
      {doc.scopes.length === 0 ? (
        <p className="empty">{tr('Select a component or a wire and use “See voltage” or “See current” on the right panel. There is room for 4 channels.')}</p>
      ) : (
        <canvas
          ref={canvas}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            pointer.current = { x: e.clientX - r.left, y: e.clientY - r.top };
          }}
          onPointerLeave={() => {
            pointer.current = null;
          }}
        />
      )}
    </section>
  );
}
