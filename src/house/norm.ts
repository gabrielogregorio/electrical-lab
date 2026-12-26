import type { RoomUse } from './model';

/**
 * Numbers from ABNT NBR 5410:2004 (version corrected in 2008). Item and table numbers are from that edition.
 * Unit voltage drop: Prysmian low-voltage guide, table 19, PVC copper, power factor 0.95.
 */
export const SECTIONS = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50] as const;
export type Section = (typeof SECTIONS)[number];

/** Table 36, method B1, PVC 70 °C, copper, 30 °C: [2 loaded conductors, 3 loaded conductors]. */
const AMPACITY: Record<Section, [number, number]> = { 1.5: [17.5, 15.5], 2.5: [24, 21], 4: [32, 28], 6: [41, 36], 10: [57, 50], 16: [76, 68], 25: [101, 89], 35: [125, 110], 50: [151, 134] };
/** Table 36, method B2: one sheathed cable inside the conduit. */
const AMPACITY_CABLE: Record<Section, [number, number]> = { 1.5: [16.5, 15], 2.5: [23, 20], 4: [30, 27], 6: [38, 34], 10: [52, 46], 16: [69, 62], 25: [90, 80], 35: [111, 99], 50: [133, 118] };
/** V/(A·km): [single-phase, three-phase]. */
const DROP: Record<Section, [number, number]> = { 1.5: [27.62, 23.89], 2.5: [16.93, 14.64], 4: [10.56, 9.13], 6: [7.07, 6.12], 10: [4.23, 3.66], 16: [2.68, 2.32], 25: [1.71, 1.48], 35: [1.25, 1.08], 50: [0.94, 0.81] };
/** Table 40, PVC. */
const TEMPERATURE: [number, number][] = [[10, 1.22], [15, 1.17], [20, 1.12], [25, 1.06], [30, 1], [35, 0.94], [40, 0.87], [45, 0.79], [50, 0.71]];
/** Table 42, reference 1. */
const GROUPING = [1, 1, 0.8, 0.7, 0.65, 0.6, 0.57, 0.54, 0.52, 0.5, 0.5, 0.5];

export const BREAKERS = [10, 16, 20, 25, 32, 40, 50, 63, 70, 80, 100, 125];
export const MAX_DROP_TERMINAL = 0.04;

/** Typical outer diameter of a 750 V insulated conductor, mm. Varies a little by maker. */
export const WIRE_DIAMETER: Record<Section, number> = { 1.5: 3, 2.5: 3.7, 4: 4.2, 6: 4.8, 10: 6.1, 16: 7.1, 25: 8.8, 35: 9.9, 50: 11.7 };
/** Typical outer diameter of a sheathed cable with 3 cores, mm. */
const CABLE_DIAMETER: Record<Section, number> = { 1.5: 8.4, 2.5: 9.8, 4: 11.4, 6: 12.8, 10: 16.2, 16: 19, 25: 23, 35: 26, 50: 31 };

export function cableDiameter(section: Section, cores: number): number {
  return CABLE_DIAMETER[section] * (cores <= 2 ? 0.94 : cores === 3 ? 1 : cores === 4 ? 1.1 : 1.21);
}

/** Flexible PVC conduit: nominal size and typical inner diameter, mm. */
export const CONDUITS: [number, number][] = [[20, 15.4], [25, 19], [32, 25], [40, 32]];

export function temperatureFactor(t: number): number {
  const k = TEMPERATURE.findIndex(([limit]) => t <= limit);

  // Always the next hotter row of the table: rounding against the cable.
  return k < 0 ? TEMPERATURE[TEMPERATURE.length - 1][1] : TEMPERATURE[k][1];
}

export function groupingFactor(circuits: number): number {
  if (circuits < GROUPING.length) {
    return GROUPING[Math.max(circuits, 1)];
  }

  return circuits <= 15 ? 0.45 : circuits <= 19 ? 0.41 : 0.38;
}

export function ampacity(section: Section, temperature = 30, circuits = 1, loaded: 2 | 3 = 2, sheathed = false): number {
  return (sheathed ? AMPACITY_CABLE : AMPACITY)[section][loaded - 2] * temperatureFactor(temperature) * groupingFactor(circuits);
}

/** Volts lost for `ampMetres` = Σ current × one-way length. */
export function voltageDrop(section: Section, ampMetres: number, threePhase = false): number {
  return (DROP[section][threePhase ? 1 : 0] * ampMetres) / 1000;
}

/** Table 58. */
export function earthSection(s: Section): Section {
  return s <= 16 ? s : s <= 35 ? 16 : 25;
}

/** Item 6.2.11.1.6: share of the bore that may be filled. */
export function maxFill(wires: number): number {
  return wires <= 1 ? 0.53 : wires === 2 ? 0.31 : 0.4;
}

export const fillOf = (diameters: number[], dn: number): number => diameters.reduce((s, d) => s + d * d, 0) / CONDUITS.find(([n]) => n === dn)![1] ** 2;

export function conduitFor(diameters: number[]): { dn: number; fill: number; fits: boolean } {
  const area = diameters.reduce((s, d) => s + (Math.PI * d * d) / 4, 0);

  for (const [dn, bore] of CONDUITS) {
    const fill = area / ((Math.PI * bore * bore) / 4);

    if (fill <= maxFill(diameters.length)) {
      return { dn, fill, fits: true };
    }
  }

  const [dn, bore] = CONDUITS[CONDUITS.length - 1];

  return { dn, fill: area / ((Math.PI * bore * bore) / 4), fits: false };
}

/** Item 6.2.11.1.6: 15 m between boxes, less 3 m per 90° bend, and at most three bends. */
export function maxPull(bends: number): number {
  return bends > 3 ? 0 : 15 - 3 * bends;
}

/** Item 9.5.2.1.2. */
export function lightingLoad(area: number): number {
  return area <= 6 ? 100 : 100 + 60 * Math.floor((area - 6) / 4 + 1e-9);
}

export const isWet = (use: RoomUse): boolean => use === 'cozinha' || use === 'servico' || use === 'banheiro';
/** Item 5.1.3.2.2. */
export const needsResidual = (use: RoomUse): boolean => isWet(use) || use === 'garagem' || use === 'externo' || use === 'varanda';

/** Item 9.5.2.2.1. */
export function minimumOutlets(use: RoomUse, area: number, perimeter: number): number {
  if (use === 'cozinha' || use === 'servico') {
    return Math.max(Math.ceil(perimeter / 3.5 - 1e-9), use === 'cozinha' ? 2 : 1);
  }

  if (use === 'banheiro' || use === 'varanda' || use === 'garagem' || use === 'corredor' || use === 'externo') {
    return 1;
  }

  return area <= 6 ? 1 : Math.ceil(perimeter / 5 - 1e-9);
}

/** Item 9.5.2.2.2: load of the k-th general outlet of a room (from zero). */
export function outletLoad(use: RoomUse, k: number): number {
  return isWet(use) && k < 3 ? 600 : 100;
}

export interface Sizing {
  current: number;
  section: Section;
  breaker: number;
  /** Corrected ampacity. */
  iz: number;
  dropVolts: number;
  dropShare: number;
  /** Which criterion decided the section. */
  reason: 'seção mínima' | 'capacidade de corrente' | 'queda de tensão' | 'escolha manual';
}

export interface LoadCase {
  va: number;
  volts: number;
  minSection: Section;
  minBreaker: number;
  temperature: number;
  grouped: number;
  ampMetres: number;
  threePhase?: boolean;
  sheathed?: boolean;
}

/** Checks a section and a breaker chosen by hand against the same rules. */
export function judge(o: LoadCase, section: Section, breaker: number): { sizing: Sizing; faults: string[] } {
  const current = o.va / o.volts / (o.threePhase ? Math.sqrt(3) : 1);
  const iz = ampacity(section, o.temperature, o.grouped, o.threePhase ? 3 : 2, o.sheathed);
  const dropVolts = voltageDrop(section, o.ampMetres, o.threePhase);
  const dropShare = dropVolts / o.volts;
  const show = (v: number): string => v.toFixed(1).replace('.', ',');
  const faults = [
    section < o.minSection && `${show(section)} mm² é menos que o mínimo de ${show(o.minSection)} mm² (tabela 47)`,
    current > breaker + 1e-9 && `a corrente de ${show(current)} A passa do disjuntor de ${breaker} A (5.3.4.1)`,
    breaker > iz + 1e-9 && `o disjuntor de ${breaker} A não protege o cabo, que aguenta ${show(iz)} A (5.3.4.1)`,
    dropShare > MAX_DROP_TERMINAL && `a queda de ${show(dropShare * 100)}% passa de 4% (6.2.7.2)`,
  ].filter((f): f is string => typeof f === 'string');

  return { sizing: { current, section, breaker, iz, dropVolts, dropShare, reason: 'escolha manual' }, faults };
}

/** Smallest section and breaker with IB ≤ In ≤ Iz (item 5.3.4.1) and voltage drop within 4% (item 6.2.7.2). */
export function sizeCircuit(o: LoadCase): Sizing | null {
  const current = o.va / o.volts / (o.threePhase ? Math.sqrt(3) : 1);
  const breaker = BREAKERS.find((b) => b >= Math.max(current, o.minBreaker) - 1e-9);

  if (!breaker) {
    return null;
  }

  let reason: Sizing['reason'] = 'seção mínima';

  for (const section of SECTIONS) {
    if (section < o.minSection) {
      continue;
    }

    const iz = ampacity(section, o.temperature, o.grouped, o.threePhase ? 3 : 2, o.sheathed);

    if (iz + 1e-9 < breaker) {
      reason = 'capacidade de corrente';
      continue;
    }

    const dropVolts = voltageDrop(section, o.ampMetres, o.threePhase);

    if (dropVolts / o.volts > MAX_DROP_TERMINAL) {
      reason = 'queda de tensão';
      continue;
    }

    return { current, section, breaker, iz, dropVolts, dropShare: dropVolts / o.volts, reason };
  }

  return null;
}

/** Demand factor for lighting and general outlets by installed kVA (utility table, CPFL GED-13 style). */
export function generalDemand(kva: number): number {
  const steps = [0.86, 0.75, 0.66, 0.59, 0.52, 0.45, 0.4, 0.35, 0.31, 0.27];

  return kva <= 0 ? 0 : kva > 10 ? 0.24 : steps[Math.min(Math.ceil(kva) - 1, 9)];
}

/** Demand factor for dedicated circuits by quantity, usual in residential design guides. */
export function dedicatedDemand(count: number): number {
  const steps = [1, 1, 1, 0.84, 0.76, 0.7, 0.65, 0.6, 0.57, 0.54, 0.52];

  return count < steps.length ? steps[count] : 0.49;
}
