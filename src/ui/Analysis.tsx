import { localMark, tr } from '../i18n';
import { useMemo, useState } from 'react';
import { CATALOG } from '../circuit/catalog';
import { extract, pointKey, type CircuitDoc } from '../circuit/document';
import { formatValue } from '../circuit/units';
import { acSweep, dcSweep, truthTable, type BodePoint } from '../engine/analysis';
import { TRACE_COLORS } from './Scope';
import { SelectField, ValueField } from './widgets';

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
  doc.scopes.filter((scope) => scope.kind === 'point').forEach((scope) => add(tr('Oscilloscope point ({0}, {1})', scope.x, scope.y), ex.pointNet.get(pointKey(scope.x!, scope.y!))));
  doc.parts.filter((part) => part.type === 'label').forEach((part) => add(tr('Label {0}', String(part.props.name)), ex.pins.get(part.id)![0]));
  doc.scopes.filter((scope) => scope.kind === 'voltage').reverse().forEach((scope) => add(`${scope.part}, terminal 1`, ex.pins.get(scope.part!)?.[0]));
  doc.parts.filter((part) => !['ground', 'label', 'text', 'rail'].includes(part.type)).slice(0, 300).forEach((part) => {
    const pins = CATALOG[part.type].pins(part.props);
    ex.pins.get(part.id)!.forEach((node, index) => add(`${part.id}, terminal ${pins[index].name || index + 1}`, node));
  });

  return list;
}

interface Series {
  points: [number, number][];
  color: string;
  label: string;
  unit: string;
}

function Plot({ series, log, xUnit, height = 190 }: { series: Series; log: boolean; xUnit: string; height?: number }): React.ReactNode {
  const [at, setAt] = useState<number | null>(null);
  const [width, left, top, bottom] = [760, 64, 14, 26];
  const xs = series.points.map((point) => (log ? Math.log10(point[0]) : point[0]));
  const ys = series.points.map((point) => point[1]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  let [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const pad = (y1 - y0) * 0.08 || Math.abs(y1) * 0.1 || 1;
  y0 -= pad;
  y1 += pad;
  const toX = (value: number): number => left + ((value - x0) / (x1 - x0 || 1)) * (width - left - 34);
  const toY = (value: number): number => top + ((y1 - value) / (y1 - y0)) * (height - top - bottom);
  const raw = (y1 - y0) / 5;
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((multiple) => multiple * base).find((multiple) => multiple >= raw)!;
  const yTicks = Array.from({ length: 8 }, (_, index) => (Math.ceil(y0 / step) + index) * step).filter((value) => value <= y1);
  const xTicks = log ? Array.from({ length: Math.floor(x1 + 1e-9) - Math.ceil(x0 - 1e-9) + 1 }, (_, index) => Math.ceil(x0 - 1e-9) + index) : Array.from({ length: 6 }, (_, index) => x0 + ((x1 - x0) * index) / 5);
  const line = xs.map((x, index) => `${index === 0 ? 'M' : 'L'}${toX(x).toFixed(1)} ${toY(ys[index]).toFixed(1)}`).join('');

  return (
    <figure className="plot">
      <figcaption>{series.label}</figcaption>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={series.label}
        onPointerMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          const value = x0 + ((((event.clientX - bounds.left) / bounds.width) * width - left) / (width - left - 34)) * (x1 - x0);
          setAt(xs.reduce((total, x, index) => (Math.abs(x - value) < Math.abs(xs[total] - value) ? index : total), 0));
        }}
        onPointerLeave={() => setAt(null)}
      >
        {yTicks.map((yTick) => <g key={yTick}><line x1={left} x2={width - 34} y1={toY(yTick)} y2={toY(yTick)} className="grid" /><text x={left - 8} y={toY(yTick) + 4} textAnchor="end">{formatValue(yTick, series.unit)}</text></g>)}
        {xTicks.map((xTick) => <g key={xTick}><line x1={toX(xTick)} x2={toX(xTick)} y1={top} y2={height - bottom} className="grid" /><text x={toX(xTick)} y={height - 8} textAnchor="middle">{formatValue(log ? 10 ** xTick : xTick, xUnit)}</text></g>)}
        <path d={line} fill="none" stroke={series.color} strokeWidth="2" strokeLinejoin="round" />
        {at !== null && (
          <g>
            <line x1={toX(xs[at])} x2={toX(xs[at])} y1={top} y2={height - bottom} className="cursor" />
            <circle cx={toX(xs[at])} cy={toY(ys[at])} r="5" fill={series.color} stroke="#0c0c0c" strokeWidth="2" />
            <text x={toX(xs[at]) + (toX(xs[at]) > width - 200 ? -10 : 10)} y={top + 12} textAnchor={toX(xs[at]) > width - 200 ? 'end' : 'start'} className="read">{formatValue(series.points[at][0], xUnit, 4)}: {formatValue(ys[at], series.unit, 4)}</text>
          </g>
        )}
      </svg>
    </figure>
  );
}

function attempt<T>(work: () => T): { value?: T; error?: string } {
  try {
    return { value: work() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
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
  const points: BodePoint[] = result.value ?? [];
  const peak = points.reduce((point, otherPoint) => (otherPoint.db > point.db ? otherPoint : point), points[0]);
  const cut = peak && points.filter((point) => point.db >= peak.db - 3.0103);

  return (
    <>
      <p>{tr('Small-signal response, with the AC source worth 1 V. The gain reads directly in dB.')}</p>
      <div className="row">
        <SelectField label={tr('Output')} value={node} options={nodes.map((point) => [point.key, point.label])} onChange={setNode} />
        <ValueField label={tr('From')} unit="Hz" value={from} onChange={setFrom} />
        <ValueField label={tr('To')} unit="Hz" value={to} onChange={setTo} />
      </div>
      {result.error && <p className="alert">{result.error}</p>}
      {points.length > 0 && (
        <>
          <dl className="stats">
            <div><dt>{tr('Maximum gain')}</dt><dd>{formatValue(peak.db, 'dB')}{tr(' at ')}{formatValue(peak.f, 'Hz')}</dd></div>
            <div><dt>{tr('Band at −3 dB')}</dt><dd>{cut[0].f <= from * 1.001 ? tr('below the start') : formatValue(cut[0].f, 'Hz')}{tr(' to ')}{cut[cut.length - 1].f >= to * 0.999 ? tr('above the end') : formatValue(cut[cut.length - 1].f, 'Hz')}</dd></div>
          </dl>
          <Plot log xUnit="Hz" series={{ label: tr('Gain'), unit: 'dB', color: TRACE_COLORS[0], points: points.map((point) => [point.f, point.db]) }} />
          <Plot log xUnit="Hz" height={160} series={{ label: tr('Phase'), unit: '°', color: TRACE_COLORS[1], points: points.map((point) => [point.f, point.phase]) }} />
          <details>
            <summary>{tr('See as a table')}</summary>
            <table><thead><tr><th>{tr('Frequency')}</th><th>{tr('Gain')}</th><th>{tr('Phase')}</th></tr></thead><tbody>{points.filter((_, index) => index % 10 === 0).map((point) => <tr key={point.f}><td>{formatValue(point.f, 'Hz')}</td><td>{formatValue(point.db, 'dB')}</td><td>{localMark(point.phase.toFixed(1))}°</td></tr>)}</tbody></table>
          </details>
        </>
      )}
    </>
  );
}

export function Sweep({ doc }: { doc: CircuitDoc }): React.ReactNode {
  const parts = doc.parts.filter((otherPart) => CATALOG[otherPart.type].props.some((definition) => definition.kind === 'num' && definition.key === CATALOG[otherPart.type].show) && otherPart.type !== 'rail');
  const two = doc.parts.filter((otherPart) => CATALOG[otherPart.type].pins(otherPart.props).length === 2);
  const [source, setSource] = useState(parts.find((otherPart) => /vdc|battery/.test(otherPart.type))?.id ?? parts[0]?.id ?? '');
  const [target, setTarget] = useState(two.find((otherPart) => /led|diode|lamp/.test(otherPart.type))?.id ?? two[0]?.id ?? '');
  const [kind, setKind] = useState('current');
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(10);
  const part = parts.find((otherPart) => otherPart.id === source);
  const def = part && CATALOG[part.type].props.find((definition) => definition.key === CATALOG[part.type].show);
  const result = useMemo(() => attempt(() => {
    if (!part || !def || !target) {
      return [];
    }

    const ex = extract(doc);
    const nodes = ex.pins.get(target)!;

    return dcSweep(ex.net, source, def.key, from, to, 120, (simulator) => (kind === 'current' ? simulator.current(target) : simulator.voltage(nodes[0]) - simulator.voltage(nodes[1])), doc);
  }), [doc, source, target, kind, from, to]);

  return (
    <>
      <p>{tr('Repeats the operating point while a value changes. Good for diode, transistor and regulator curves.')}</p>
      <div className="row">
        <SelectField label={tr('Vary')} value={source} options={parts.map((otherPart) => [otherPart.id, `${otherPart.id} (${CATALOG[otherPart.type].label})`])} onChange={setSource} />
        <ValueField label={tr('From')} unit={def?.unit} value={from} onChange={setFrom} />
        <ValueField label={tr('To')} unit={def?.unit} value={to} onChange={setTo} />
        <SelectField label={tr('Read')} value={kind} options={[['current', tr('Current')], ['voltage', tr('Voltage')]]} onChange={setKind} />
        <SelectField label={tr('At')} value={target} options={two.map((otherPart) => [otherPart.id, `${otherPart.id} (${CATALOG[otherPart.type].label})`])} onChange={setTarget} />
      </div>
      {result.error && <p className="alert">{result.error}</p>}
      {result.value && result.value.length > 1 && <Plot log={false} xUnit={def?.unit ?? ''} height={300} series={{ label: tr('{0}({1}) against {2} of {3}', kind === 'current' ? 'I' : 'V', target, def?.label.toLowerCase(), source), unit: kind === 'current' ? 'A' : 'V', color: TRACE_COLORS[0], points: result.value.map((sample) => [sample.x, sample.y]) }} />}
    </>
  );
}

export function Truth({ doc }: { doc: CircuitDoc }): React.ReactNode {
  const result = useMemo(() => attempt(() => truthTable(extract(doc).net, doc)), [doc]);
  const otherTruthTable = result.value;

  return (
    <>
      <p>{tr('Applies every combination of the logic inputs and reads the probes. In a circuit with memory, the order of the rows affects the result.')}</p>
      {result.error && <p className="alert">{result.error}</p>}
      {otherTruthTable && (
        <div className="scroll">
          <table className="truth">
            <thead><tr>{otherTruthTable.inputs.map((input) => <th key={input}>{input}</th>)}{otherTruthTable.outputs.map((output) => <th key={output} className="out">{output}</th>)}</tr></thead>
            <tbody>{otherTruthTable.rows.map((row) => <tr key={row.in}>{[...row.in].map((bit, index) => <td key={index}>{bit}</td>)}{[...row.out].map((bit, index) => <td key={index} className={`out l${bit}`}>{bit}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </>
  );
}
