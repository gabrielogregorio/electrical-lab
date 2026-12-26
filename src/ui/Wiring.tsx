import type { Circuit } from '../house/electrical';
import { carries, type Device, type HouseDoc } from '../house/model';

/** Usual colours: blue and green are fixed by the standard, the others are only habit. */
export const WIRE_COLORS = { fase: '#c2402e', neutro: '#5aa7de', terra: '#2f9a55', retorno: '#e9e6dc', viajante: '#e3b341' } as const;

type Line = [role: keyof typeof WIRE_COLORS, d: string];

/** How the wires of the selected point join: simple, three-way and four-way switches, or the pins of an outlet. */
export function Wiring({ doc, d, circuit }: { doc: HouseDoc; d: Device; circuit?: Circuit }): React.ReactNode {
  const lines: Line[] = [];
  const boxes: [x: number, y: number, w: number, h: number, name: string][] = [];
  let title: string;
  const light = d.kind === 'light' || d.kind === 'sconce' ? d.id : d.kind === 'switch' ? d.controls[0] : '';

  if (light) {
    const switches = doc.devices.filter((q) => q.kind === 'switch' && q.controls.includes(light)).map((q) => q.id);
    const n = switches.length;
    title = n === 0 ? 'Luz direta, sem interruptor' : n === 1 ? 'Interruptor simples' : n === 2 ? 'Paralelo: dois interruptores (three-way)' : `Intermediário: ${n} interruptores (four-way)`;
    const step = 170 / (n + 1);
    const at = (k: number): number => 50 + step * (k + 1);
    switches.slice(0, 4).forEach((id, k) => boxes.push([at(k) - 14, 70, 28, 26, id]));
    boxes.push([232, 58, 34, 34, light]);
    const lamp = doc.devices.find((q) => q.id === light)!;
    const live = carries(doc.settings, lamp, 'fase');

    if (carries(doc.settings, lamp, 'neutro')) {
      lines.push(['neutro', 'M8 22H249V58']);
    }

    if (carries(doc.settings, lamp, 'terra')) {
      lines.push(['terra', 'M8 128H258V92']);
    }

    if (!live) {
      title += ', sem fase';
    } else if (n === 0) {
      lines.push(['fase', 'M8 75H232']);
    } else {
      lines.push(['fase', `M8 83H${at(0) - 14}`], ['retorno', `M${at(Math.min(n, 4) - 1) + 14} 83H232`]);

      for (let k = 0; k + 1 < Math.min(n, 4); k += 1) {
        lines.push(['viajante', `M${at(k) + 14} 77H${at(k + 1) - 14}`], ['viajante', `M${at(k) + 14} 90H${at(k + 1) - 14}`]);
      }
    }
  } else if (circuit) {
    const live = carries(doc.settings, d, 'fase') ? circuit.poles : 0;
    const neutral = circuit.neutral && carries(doc.settings, d, 'neutro');
    const earth = circuit.earth && carries(doc.settings, d, 'terra');
    title = `${live === 3 ? '3 fases' : live === 2 ? 'Fase + fase' : live === 1 ? 'Fase' : 'Sem fase'}${neutral ? ' + neutro' : ''}${earth ? ' + terra' : ''}, ${circuit.volts} V`;
    boxes.push([190, 20, 76, 110, d.id]);
    let y = 34;
    const add = (role: Line[0]): void => {
      lines.push([role, `M8 ${y}H190`]);
      y += 21;
    };

    for (let k = 0; k < live; k += 1) {
      add('fase');
    }

    if (neutral) {
      add('neutro');
    }

    if (earth) {
      add('terra');
    }
  } else {
    return null;
  }

  return (
    <figure className="wiring">
      <figcaption>{title}</figcaption>
      <svg viewBox="0 0 274 146" role="img" aria-label={title}>
        {lines.map(([role, path], k) => <path key={k} d={path} fill="none" stroke={WIRE_COLORS[role]} strokeWidth="3.5" />)}
        {boxes.map(([x, y, w, h, name]) => <g key={name}><rect x={x} y={y} width={w} height={h} rx="2" fill="#26312c" stroke="#8fa39a" /><text x={x + w / 2} y={y + h / 2 + 4} textAnchor="middle" fontSize="11" fill="#e4ece8">{name}</text></g>)}
      </svg>
      <p className="keysof">{[...new Set(lines.map(([r]) => r))].map((r) => <span key={r}><i style={{ background: WIRE_COLORS[r] }} />{r}</span>)}</p>
    </figure>
  );
}
