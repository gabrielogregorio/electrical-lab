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

export function readBoard(data: unknown): Board {
  const base = defaultBoard();
  const raw = (data && typeof data === 'object' ? data : {}) as Partial<Board>;
  const among = <T>(value: unknown, list: readonly T[], fallback: T): T => (list.includes(value as T) ? (value as T) : fallback);
  const within = (value: unknown, lowest: number, highest: number, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, lowest), highest) : fallback);
  const joints: Board['joints'] = {};
  const place: Board['place'] = {};

  for (const [key, state] of Object.entries(raw.joints ?? {})) {
    if (state !== 'ok' && JOINTS.some(([jointState]) => jointState === state)) {
      joints[key] = state;
    }
  }

  for (const [id, otherPlace] of Object.entries(raw.place ?? {})) {
    if (otherPlace && Number.isFinite(otherPlace.x) && Number.isFinite(otherPlace.y) && Math.abs(otherPlace.x) < 1e4 && Math.abs(otherPlace.y) < 1e4) {
      place[id] = { x: Math.round(otherPlace.x), y: Math.round(otherPlace.y), rot: Math.round(Number(otherPlace.rot) || 0) & 3 };
    }
  }

  return {
    on: raw.on === true,
    kind: among(current(BOARDS, raw.kind), ['fr4', 'phenolic', 'perfboard'] as const, base.kind),
    color: among(raw.color, Object.keys(MASKS), base.color),
    finish: among(raw.finish, ['hasl', 'enig'] as const, base.finish),
    copper: among(raw.copper, [35, 70], base.copper),
    thickness: among(raw.thickness, [0.8, 1.2, 1.6, 2], base.thickness),
    trace: among(raw.trace, TRACES, base.trace),
    spread: within(raw.spread, 0.4, 1.6, base.spread),
    corner: within(raw.corner, 0, 6, base.corner),
    holes: raw.holes !== false,
    silk: raw.silk !== false,
    pour: raw.pour === true,
    alloy: among(raw.alloy, ['snpb', 'sac'] as const, base.alloy),
    amount: within(raw.amount, 0.5, 1.6, base.amount),
    coldOhms: within(raw.coldOhms, 0.1, 1e7, base.coldOhms),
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
