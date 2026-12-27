import { tr } from '../i18n';
import type { Circuit } from '../house/electrical';
import { carries, type Device, type HouseDoc } from '../house/model';

/** Usual colours: blue and green are fixed by the standard, the others are only habit. */
export const WIRE_COLORS = { phase: '#c2402e', neutral: '#5aa7de', earth: '#2f9a55', switched: '#e9e6dc', traveler: '#e3b341' } as const;

type Line = [role: keyof typeof WIRE_COLORS, d: string];

/** How the wires of the selected point join: simple, three-way and four-way switches, or the pins of an outlet. */
export function Wiring({ doc, d: otherDevice, circuit }: { doc: HouseDoc; d: Device; circuit?: Circuit }): React.ReactNode {
  const lines: Line[] = [];
  const boxes: [x: number, y: number, w: number, h: number, name: string][] = [];
  let title: string;
  const light = otherDevice.kind === 'light' || otherDevice.kind === 'sconce' ? otherDevice.id : otherDevice.kind === 'switch' ? otherDevice.controls[0] : '';

  if (light) {
    const switches = doc.devices.filter((device) => device.kind === 'switch' && device.controls.includes(light)).map((device) => device.id);
    const length = switches.length;
    title = length === 0 ? tr('Direct light, no switch') : length === 1 ? tr('Single-pole switch') : length === 2 ? tr('Three-way: two switches') : tr('Four-way: {0} switches', length);
    const step = 170 / (length + 1);
    const at = (column: number): number => 50 + step * (column + 1);
    switches.slice(0, 4).forEach((id, index) => boxes.push([at(index) - 14, 70, 28, 26, id]));
    boxes.push([232, 58, 34, 34, light]);
    const lamp = doc.devices.find((device) => device.id === light)!;
    const live = carries(doc.settings, lamp, 'phase');

    if (carries(doc.settings, lamp, 'neutral')) {
      lines.push(['neutral', 'M8 22H249V58']);
    }

    if (carries(doc.settings, lamp, 'earth')) {
      lines.push(['earth', 'M8 128H258V92']);
    }

    if (!live) {
      title += tr(', no phase');
    } else if (length === 0) {
      lines.push(['phase', 'M8 75H232']);
    } else {
      lines.push(['phase', `M8 83H${at(0) - 14}`], ['switched', `M${at(Math.min(length, 4) - 1) + 14} 83H232`]);

      for (let index = 0; index + 1 < Math.min(length, 4); index += 1) {
        lines.push(['traveler', `M${at(index) + 14} 77H${at(index + 1) - 14}`], ['traveler', `M${at(index) + 14} 90H${at(index + 1) - 14}`]);
      }
    }
  } else if (circuit) {
    const live = carries(doc.settings, otherDevice, 'phase') ? circuit.poles : 0;
    const neutral = circuit.neutral && carries(doc.settings, otherDevice, 'neutral');
    const earth = circuit.earth && carries(doc.settings, otherDevice, 'earth');
    title = `${live === 3 ? tr('3 phases') : live === 2 ? tr('Phase + phase') : live === 1 ? tr('Phase') : tr('No phase')}${neutral ? tr(' + neutral') : ''}${earth ? tr(' + ground') : ''}, ${circuit.volts} V`;
    boxes.push([190, 20, 76, 110, otherDevice.id]);
    let y = 34;
    const add = (role: Line[0]): void => {
      lines.push([role, `M8 ${y}H190`]);
      y += 21;
    };

    for (let index = 0; index < live; index += 1) {
      add('phase');
    }

    if (neutral) {
      add('neutral');
    }

    if (earth) {
      add('earth');
    }
  } else {
    return null;
  }

  return (
    <figure className="wiring">
      <figcaption>{title}</figcaption>
      <svg viewBox="0 0 274 146" role="img" aria-label={title}>
        {lines.map(([role, path], index) => <path key={index} d={path} fill="none" stroke={WIRE_COLORS[role]} strokeWidth="3.5" />)}
        {boxes.map(([x, y, width, height, name]) => <g key={name}><rect x={x} y={y} width={width} height={height} rx="2" fill="#1f1f1f" stroke="#9e9e9e" /><text x={x + width / 2} y={y + height / 2 + 4} textAnchor="middle" fontSize="11" fill="#eaeaea">{name}</text></g>)}
      </svg>
      <p className="keysof">{[...new Set(lines.map(([role]) => role))].map((role) => <span key={role}><i style={{ background: WIRE_COLORS[role] }} />{role}</span>)}</p>
    </figure>
  );
}
