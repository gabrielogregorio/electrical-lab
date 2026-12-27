import { tr } from '../i18n';
import type { Props } from '../engine/types';
import { BOARDS, current } from '../house/legacy';

/** Board measures are in tenths of an inch (2.54 mm), the pitch of through-hole parts. */
export const MM = 1 / 2.54;

export type BoardKind = 'fr4' | 'phenolic' | 'perfboard';
export type JointState = 'ok' | 'excess' | 'little' | 'cold' | 'open' | 'bridge';

export const JOINTS: [JointState, string][] = [
  ['ok', tr('Good')],
  ['excess', tr('Too much solder')],
  ['little', tr('Too little solder')],
  ['cold', tr('Cold joint')],
  ['open', tr('No solder')],
  ['bridge', tr('Bridged to the neighbour')],
];

export interface Place {
  x: number;
  y: number;
  rot: number;
}

export interface Board {
  /** The 3D view shows the board instead of the loose parts. */
  on: boolean;
  kind: BoardKind;
  color: string;
  finish: 'hasl' | 'enig';
  /** Copper thickness, µm. */
  copper: number;
  /** Board thickness, mm. */
  thickness: number;
  /** Trace width, mm. */
  trace: number;
  /** Distance between parts compared with the drawing. */
  spread: number;
  /** Corner radius, mm. */
  corner: number;
  holes: boolean;
  silk: boolean;
  pour: boolean;
  alloy: 'snpb' | 'sac';
  /** Amount of solder; 1 is the right one. */
  amount: number;
  /** Resistance of a cold joint, ohms. */
  coldOhms: number;
  /** Joints that are not good, by `part.pin`. */
  joints: Record<string, JointState>;
  /** Parts moved by hand. */
  place: Record<string, Place>;
}

export const MASKS: Record<string, { label: string; mask: string; trace: string }> = {
  green: { label: tr('Green'), mask: '#12633d', trace: '#1f8354' },
  blue: { label: tr('Blue'), mask: '#164a8c', trace: '#2a66b0' },
  red: { label: tr('Red'), mask: '#a3221f', trace: '#c43c34' },
  black: { label: tr('Black'), mask: '#2b2f31', trace: '#3f4548' },
  white: { label: tr('White'), mask: '#e4e6e2', trace: '#d2d6d1' },
  purple: { label: tr('Purple'), mask: '#4d2a78', trace: '#683f9a' },
  yellow: { label: tr('Yellow'), mask: '#d0a21c', trace: '#e2ba42' },
};

export const TRACES = [0.3, 0.5, 0.8, 1.2];

export function defaultBoard(): Board {
  return { on: false, kind: 'fr4', color: 'green', finish: 'hasl', copper: 35, thickness: 1.6, trace: 0.5, spread: 0.8, corner: 2, holes: true, silk: true, pour: false, alloy: 'snpb', amount: 1, coldOhms: 100, joints: {}, place: {} };
}

/** Checks what comes from a file. */
export function readBoard(data: unknown): Board {
  const base = defaultBoard();
  const d = (data && typeof data === 'object' ? data : {}) as Partial<Board>;
  const among = <T>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);
  const within = (v: unknown, a: number, b: number, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(v, a), b) : fallback);
  const joints: Board['joints'] = {};
  const place: Board['place'] = {};

  for (const [key, state] of Object.entries(d.joints ?? {})) {
    if (state !== 'ok' && JOINTS.some(([s]) => s === state)) {
      joints[key] = state;
    }
  }

  for (const [id, p] of Object.entries(d.place ?? {})) {
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) < 1e4 && Math.abs(p.y) < 1e4) {
      place[id] = { x: Math.round(p.x), y: Math.round(p.y), rot: Math.round(Number(p.rot) || 0) & 3 };
    }
  }

  return {
    on: d.on === true,
    kind: among(current(BOARDS, d.kind), ['fr4', 'phenolic', 'perfboard'] as const, base.kind),
    color: among(d.color, Object.keys(MASKS), base.color),
    finish: among(d.finish, ['hasl', 'enig'] as const, base.finish),
    copper: among(d.copper, [35, 70], base.copper),
    thickness: among(d.thickness, [0.8, 1.2, 1.6, 2], base.thickness),
    trace: among(d.trace, TRACES, base.trace),
    spread: within(d.spread, 0.4, 1.6, base.spread),
    corner: within(d.corner, 0, 6, base.corner),
    holes: d.holes !== false,
    silk: d.silk !== false,
    pour: d.pour === true,
    alloy: among(d.alloy, ['snpb', 'sac'] as const, base.alloy),
    amount: within(d.amount, 0.5, 1.6, base.amount),
    coldOhms: within(d.coldOhms, 0.1, 1e7, base.coldOhms),
    joints,
    place,
  };
}

/** Current that heats an outer trace by 10 °C, from IPC-2221: I = 0.048 · ΔT^0.44 · A^0.725, area in square mils. */
export function traceAmps(width: number, copper: number): number {
  const area = (width / 0.0254) * (copper / 25.4);

  return 0.048 * 10 ** 0.44 * area ** 0.725;
}

export type FootKind = 'axial' | 'cement' | 'diode' | 'fuse' | 'disc' | 'film' | 'electrolytic' | 'radialcoil' | 'pot' | 'transformer' | 'led' | 'smdled' | 'powerled' | 'filament' | 'rgbled' | 'ledbar' | 'to92' | 'to220' | 'dip' | 'bridge' | 'relay' | 'slide' | 'tact' | 'terminal' | 'buzzer' | 'oscillator' | 'display';

export interface Pad {
  x: number;
  y: number;
  /** Pin of the drawing; -1 when the drawing does not show it. */
  pin: number;
  /** Connections the drawing takes for granted. */
  tie?: 'gnd' | 'vcc';
  name?: string;
}

export interface Foot {
  kind: FootKind;
  pads: Pad[];
  /** x0, y0, x1, y1 seen from above. */
  body: [number, number, number, number];
  /** Free number each package uses its own way: diameter, power, size. */
  size: number;
  /** Lives off the board and comes in through a terminal block. */
  remote?: boolean;
}

export type FootPart = { type: string; props: Props };
