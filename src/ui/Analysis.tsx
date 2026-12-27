import { localMark, tr } from '../i18n';
import { useMemo, useState } from 'react';
import { CATALOG } from '../circuit/catalog';
import { extract, pointKey, type CircuitDoc } from '../circuit/document';
import { formatValue } from '../circuit/units';
import { acSweep, dcSweep, truthTable, type BodePoint } from '../engine/analysis';
import { TRACE_COLORS } from './Scope';
import { SelectField, ValueField } from './widgets';

/** Nodes a person can name: labels, scope points and pins of parts. */
function outputs(doc: CircuitDoc): { key: string; label: string; node: number }[] {
  const ex = extract(doc);
  const list: { key: string; label: string; node: number }[] = [];
  const seen = new Set<number>();
  const add = (label: string, node: number | undefined): void => {
    if (node !== undefined && !(ex.net.hasGround && node === 0) && !seen.has(node)) {
      seen.add(node);
      list.push({ key: String(node), label, node });
    }
  };
  doc.scopes.filter((s) => s.kind === 'point').forEach((s) => add(tr('Oscilloscope point ({0}, {1})', s.x, s.y), ex.pointNet.get(pointKey(s.x!, s.y!))));
  doc.parts.filter((p) => p.type === 'label').forEach((p) => add(tr('Label {0}', String(p.props.name)), ex.pins.get(p.id)![0]));
  doc.scopes.filter((s) => s.kind === 'voltage').reverse().forEach((s) => add(`${s.part}, terminal 1`, ex.pins.get(s.part!)?.[0]));
  doc.parts.filter((p) => !['ground', 'label', 'text', 'rail'].includes(p.type)).slice(0, 300).forEach((p) => {
    const pins = CATALOG[p.type].pins(p.props);
    ex.pins.get(p.id)!.forEach((n, k) => add(`${p.id}, terminal ${pins[k].name || k + 1}`, n));
  });

  return list;
}

interface Series {
  points: [number, number][];
  color: string;
  label: string;
  unit: string;
}

/** One measure per plot: gain and phase get their own axes, stacked. */
function Plot({ series, log, xUnit, height = 190 }: { series: Series; log: boolean; xUnit: string; height?: number }): React.ReactNode {
  const [at, setAt] = useState<number | null>(null);
  const [w, left, top, bottom] = [760, 64, 14, 26];
  const xs = series.points.map((p) => (log ? Math.log10(p[0]) : p[0]));
  const ys = series.points.map((p) => p[1]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  let [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const pad = (y1 - y0) * 0.08 || Math.abs(y1) * 0.1 || 1;
  y0 -= pad;
  y1 += pad;
  const X = (v: number): number => left + ((v - x0) / (x1 - x0 || 1)) * (w - left - 34);
  const Y = (v: number): number => top + ((y1 - v) / (y1 - y0)) * (height - top - bottom);
  const raw = (y1 - y0) / 5;
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * base).find((k) => k >= raw)!;
  const yTicks = Array.from({ length: 8 }, (_, k) => (Math.ceil(y0 / step) + k) * step).filter((v) => v <= y1);
  const xTicks = log ? Array.from({ length: Math.floor(x1 + 1e-9) - Math.ceil(x0 - 1e-9) + 1 }, (_, k) => Math.ceil(x0 - 1e-9) + k) : Array.from({ length: 6 }, (_, k) => x0 + ((x1 - x0) * k) / 5);
  const line = xs.map((x, k) => `${k === 0 ? 'M' : 'L'}${X(x).toFixed(1)} ${Y(ys[k]).toFixed(1)}`).join('');

  return (
    <figure className="plot">
      <figcaption>{series.label}</figcaption>
      <svg
        viewBox={`0 0 ${w} ${height}`}
        role="img"
        aria-label={series.label}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const v = x0 + ((((e.clientX - r.left) / r.width) * w - left) / (w - left - 34)) * (x1 - x0);
          setAt(xs.reduce((b, x, k) => (Math.abs(x - v) < Math.abs(xs[b] - v) ? k : b), 0));
        }}
        onPointerLeave={() => setAt(null)}
      >
        {yTicks.map((v) => <g key={v}><line x1={left} x2={w - 34} y1={Y(v)} y2={Y(v)} className="grid" /><text x={left - 8} y={Y(v) + 4} textAnchor="end">{formatValue(v, series.unit)}</text></g>)}
        {xTicks.map((v) => <g key={v}><line x1={X(v)} x2={X(v)} y1={top} y2={height - bottom} className="grid" /><text x={X(v)} y={height - 8} textAnchor="middle">{formatValue(log ? 10 ** v : v, xUnit)}</text></g>)}
        <path d={line} fill="none" stroke={series.color} strokeWidth="2" strokeLinejoin="round" />
        {at !== null && (
          <g>
            <line x1={X(xs[at])} x2={X(xs[at])} y1={top} y2={height - bottom} className="cursor" />
            <circle cx={X(xs[at])} cy={Y(ys[at])} r="5" fill={series.color} stroke="#0c0c0c" strokeWidth="2" />
            <text x={X(xs[at]) + (X(xs[at]) > w - 200 ? -10 : 10)} y={top + 12} textAnchor={X(xs[at]) > w - 200 ? 'end' : 'start'} className="read">{formatValue(series.points[at][0], xUnit, 4)}: {formatValue(ys[at], series.unit, 4)}</text>
          </g>
        )}
      </svg>
    </figure>
  );
}

function attempt<T>(f: () => T): { value?: T; error?: string } {
  try {
    return { value: f() };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export function Bode({ doc }: { doc: CircuitDoc }): React.ReactNode {
  const nodes = useMemo(() => outputs(doc), [doc]);
  const [node, setNode] = useState(nodes[0]?.key ?? '');
  const [from, setFrom] = useState(10);
  const [to, setTo] = useState(1e6);
  const result = useMemo(() => attempt(() => {
    if (from <= 0 || to <= from) {
      throw new Error(tr('The end frequency must be higher than the start one.'));
    }

    return acSweep(extract(doc).net, Number(node), from, to, 40, doc);
  }), [doc, node, from, to]);
  const p: BodePoint[] = result.value ?? [];
  const peak = p.reduce((b, q) => (q.db > b.db ? q : b), p[0]);
  const cut = peak && p.filter((q) => q.db >= peak.db - 3.0103);

  return (
    <>
      <p>{tr('Small-signal response, with the AC source worth 1 V. The gain reads directly in dB.')}</p>
      <div className="row">
        <SelectField label={tr('Output')} value={node} options={nodes.map((n) => [n.key, n.label])} onChange={setNode} />
        <ValueField label={tr('From')} unit="Hz" value={from} onChange={setFrom} />
        <ValueField label={tr('To')} unit="Hz" value={to} onChange={setTo} />
      </div>
      {result.error && <p className="alert">{result.error}</p>}
      {p.length > 0 && (
        <>
          <dl className="stats">
            <div><dt>{tr('Maximum gain')}</dt><dd>{formatValue(peak.db, 'dB')}{tr(' at ')}{formatValue(peak.f, 'Hz')}</dd></div>
            <div><dt>{tr('Band at −3 dB')}</dt><dd>{cut[0].f <= from * 1.001 ? tr('below the start') : formatValue(cut[0].f, 'Hz')}{tr(' to ')}{cut[cut.length - 1].f >= to * 0.999 ? tr('above the end') : formatValue(cut[cut.length - 1].f, 'Hz')}</dd></div>
          </dl>
          <Plot log xUnit="Hz" series={{ label: tr('Gain'), unit: 'dB', color: TRACE_COLORS[0], points: p.map((q) => [q.f, q.db]) }} />
          <Plot log xUnit="Hz" height={160} series={{ label: tr('Phase'), unit: '°', color: TRACE_COLORS[1], points: p.map((q) => [q.f, q.phase]) }} />
          <details>
            <summary>{tr('See as a table')}</summary>
            <table><thead><tr><th>{tr('Frequency')}</th><th>{tr('Gain')}</th><th>{tr('Phase')}</th></tr></thead><tbody>{p.filter((_, k) => k % 10 === 0).map((q) => <tr key={q.f}><td>{formatValue(q.f, 'Hz')}</td><td>{formatValue(q.db, 'dB')}</td><td>{localMark(q.phase.toFixed(1))}°</td></tr>)}</tbody></table>
          </details>
        </>
      )}
    </>
  );
}

export function Sweep({ doc }: { doc: CircuitDoc }): React.ReactNode {
  const parts = doc.parts.filter((p) => CATALOG[p.type].props.some((q) => q.kind === 'num' && q.key === CATALOG[p.type].show) && p.type !== 'rail');
  const two = doc.parts.filter((p) => CATALOG[p.type].pins(p.props).length === 2);
  const [source, setSource] = useState(parts.find((p) => /vdc|battery/.test(p.type))?.id ?? parts[0]?.id ?? '');
  const [target, setTarget] = useState(two.find((p) => /led|diode|lamp/.test(p.type))?.id ?? two[0]?.id ?? '');
  const [kind, setKind] = useState('current');
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(10);
  const part = parts.find((p) => p.id === source);
  const def = part && CATALOG[part.type].props.find((q) => q.key === CATALOG[part.type].show);
  const result = useMemo(() => attempt(() => {
    if (!part || !def || !target) {
      return [];
    }

    const ex = extract(doc);
    const nodes = ex.pins.get(target)!;

    return dcSweep(ex.net, source, def.key, from, to, 120, (s) => (kind === 'current' ? s.current(target) : s.voltage(nodes[0]) - s.voltage(nodes[1])), doc);
  }), [doc, source, target, kind, from, to]);

  return (
    <>
      <p>{tr('Repeats the operating point while a value changes. Good for diode, transistor and regulator curves.')}</p>
      <div className="row">
        <SelectField label={tr('Vary')} value={source} options={parts.map((p) => [p.id, `${p.id} (${CATALOG[p.type].label})`])} onChange={setSource} />
        <ValueField label={tr('From')} unit={def?.unit} value={from} onChange={setFrom} />
        <ValueField label={tr('To')} unit={def?.unit} value={to} onChange={setTo} />
        <SelectField label={tr('Read')} value={kind} options={[['current', tr('Current')], ['voltage', tr('Voltage')]]} onChange={setKind} />
        <SelectField label={tr('At')} value={target} options={two.map((p) => [p.id, `${p.id} (${CATALOG[p.type].label})`])} onChange={setTarget} />
      </div>
      {result.error && <p className="alert">{result.error}</p>}
      {result.value && result.value.length > 1 && <Plot log={false} xUnit={def?.unit ?? ''} height={300} series={{ label: tr('{0}({1}) against {2} of {3}', kind === 'current' ? 'I' : 'V', target, def?.label.toLowerCase(), source), unit: kind === 'current' ? 'A' : 'V', color: TRACE_COLORS[0], points: result.value.map((q) => [q.x, q.y]) }} />}
    </>
  );
}

export function Truth({ doc }: { doc: CircuitDoc }): React.ReactNode {
  const result = useMemo(() => attempt(() => truthTable(extract(doc).net, doc)), [doc]);
  const t = result.value;

  return (
    <>
      <p>{tr('Applies every combination of the logic inputs and reads the probes. In a circuit with memory, the order of the rows affects the result.')}</p>
      {result.error && <p className="alert">{result.error}</p>}
      {t && (
        <div className="scroll">
          <table className="truth">
            <thead><tr>{t.inputs.map((n) => <th key={n}>{n}</th>)}{t.outputs.map((n) => <th key={n} className="out">{n}</th>)}</tr></thead>
            <tbody>{t.rows.map((r) => <tr key={r.in}>{[...r.in].map((b, k) => <td key={k}>{b}</td>)}{[...r.out].map((b, k) => <td key={k} className={`out l${b}`}>{b}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </>
  );
}
