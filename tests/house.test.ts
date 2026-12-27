import { describe, expect, it } from 'vitest';
import { circuitsCsv, conduitsCsv, designProject, dropPosition, wireTotals, wiringNets, type Project } from '../src/house/electrical';
import { devicePoint, emptyHouse, newDevice, nextHouseId, readHouse, type HouseDoc } from '../src/house/model';
import { CONDUITS, ampacity, conduitFor, earthSection, groupingFactor, lightingLoad, maxFill, maxPull, minimumOutlets, outletLoad, sizeCircuit, temperatureFactor, voltageDrop } from '../src/house/norm';
import { RULES } from '../src/house/rules';
import { detectRooms, inside } from '../src/house/rooms';
import { addFloor, onFloor, removeFloor, withFloor } from '../src/house/floors';
import { ITEMS, usage } from '../src/house/items';
import { sampleHouse, sampleStudio, sampleThreeFloors, sampleTwoFloors } from '../src/house/samples';
import { suggestDevices } from '../src/house/suggest';

/** One 4 x 3 m kitchen (inner measures) with the board on the left wall. */
function kitchen(): HouseDoc {
  const doc = emptyHouse();
  doc.walls = [[0, 0, 420, 0], [420, 0, 420, 320], [420, 320, 0, 320], [0, 320, 0, 0]].map(([x1, y1, x2, y2], k) => ({ id: `P${k + 1}`, x1, y1, x2, y2, thick: 20, structural: false, floor: 0 }));
  doc.rooms = [{ id: 'C1', name: 'Cozinha', use: 'kitchen', x: 200, y: 150, floor: 0 }];

  return doc;
}

function wires(p: Project, a: string, b: string): Record<string, number> {
  const e = p.conduits.filter((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a));

  return Object.fromEntries(e.flatMap((c) => c.wires.map((w) => [w.role, w.count])));
}

describe('NBR 5410 tables', () => {
  it('ampacity with corrections', () => {
    expect(ampacity(2.5)).toBe(24);
    expect(ampacity(6)).toBe(41);
    expect(ampacity(2.5, 30, 3)).toBeCloseTo(16.8, 6);
    expect(ampacity(6, 40)).toBeCloseTo(41 * 0.87, 6);
    expect(ampacity(10, 30, 1, 3)).toBe(50);
    expect(temperatureFactor(32)).toBe(0.94);
    expect([1, 2, 3, 4, 9, 14, 30].map(groupingFactor)).toEqual([1, 0.8, 0.7, 0.65, 0.5, 0.45, 0.38]);
  });

  it('load forecast of a 12 m² kitchen: 160 VA of light and 1900 VA of outlets', () => {
    expect(lightingLoad(12)).toBe(160);
    expect(lightingLoad(6)).toBe(100);
    expect(lightingLoad(9.9)).toBe(100);
    expect(lightingLoad(10)).toBe(160);
    expect(minimumOutlets('kitchen', 12, 14)).toBe(4);
    expect([0, 1, 2, 3].reduce((s, k) => s + outletLoad('kitchen', k), 0)).toBe(1900);
    expect(minimumOutlets('living', 13, 14.5)).toBe(3);
    expect(minimumOutlets('bathroom', 4, 8)).toBe(1);
  });

  it('6500 W shower at 220 V, 25 m: 4 mm² and 32 A is the exact minimum, 10 mm² when grouped with three others', () => {
    const o = { va: 6500, volts: 220, minSection: 2.5 as const, minBreaker: 16, temperature: 30, ampMetres: 25 * (6500 / 220) };
    const alone = sizeCircuit({ ...o, grouped: 1 })!;
    expect([alone.section, alone.breaker]).toEqual([4, 32]);
    expect(alone.dropShare).toBeCloseTo(0.0354, 3);
    expect(sizeCircuit({ ...o, grouped: 4 })!.section).toBe(10);
  });

  it('long runs are decided by voltage drop', () => {
    const s = sizeCircuit({ va: 1270, volts: 127, minSection: 2.5, minBreaker: 16, temperature: 30, grouped: 1, ampMetres: 10 * 50 })!;
    expect(s.section).toBe(6);
    expect(s.reason).toBe('queda de tensão');
    expect(voltageDrop(4, 500) / 127).toBeGreaterThan(0.04);
  });

  it('conduit fill, pull length and earth section', () => {
    expect([1, 2, 3].map(maxFill)).toEqual([0.53, 0.31, 0.4]);
    expect(conduitFor([3.7, 3.7, 3.7]).dn).toBe(20);
    expect(conduitFor(new Array(9).fill(3.7)).dn).toBe(25);
    expect(conduitFor(new Array(40).fill(6.1)).fits).toBe(false);
    expect([0, 1, 2, 3, 4].map(maxPull)).toEqual([15, 12, 9, 6, 0]);
    expect([2.5, 16, 25, 35, 50].map((s) => earthSection(s as 16))).toEqual([2.5, 16, 16, 16, 25]);
  });
});

describe('rooms', () => {
  it('measures a room by its inner faces', () => {
    const [r] = detectRooms(kitchen());
    expect(r.area).toBeCloseTo(12, 6);
    expect(r.perimeter).toBeCloseTo(14, 6);
    expect(r.name).toBe('Cozinha');
  });

  it('finds the seven rooms of the sample house, with T junctions', () => {
    const rooms = detectRooms(sampleHouse());
    expect(rooms.map((r) => r.name).sort()).toEqual(['Banheiro', 'Corredor', 'Cozinha', 'Quarto 1', 'Quarto 2', 'Sala', 'Serviço']);
    // Gross area minus walls.
    expect(rooms.reduce((s, r) => s + r.area, 0)).toBeGreaterThan(53);
    expect(rooms.reduce((s, r) => s + r.area, 0)).toBeLessThan(63);
  });

  it('ignores a loose wall and reads walls drawn in any direction', () => {
    const doc = kitchen();
    doc.walls.push({ id: 'X', x1: 200, y1: 0, x2: 200, y2: 100, thick: 15, structural: false, floor: 0 });
    doc.walls[1] = { ...doc.walls[1], x1: 420, y1: 320, x2: 420, y2: 0 };
    const rooms = detectRooms(doc);
    expect(rooms).toHaveLength(1);
    expect(rooms[0].area).toBeCloseTo(12, 6);
  });

  it('crossing walls make four rooms', () => {
    const doc = kitchen();
    doc.walls.push({ id: 'X', x1: 210, y1: 0, x2: 210, y2: 320, thick: 10, structural: false, floor: 0 }, { id: 'Y', x1: 0, y1: 160, x2: 420, y2: 160, thick: 10, structural: false, floor: 0 });
    expect(detectRooms(doc)).toHaveLength(4);
  });
});

describe('wiring', () => {
  const lit = (switches: number): HouseDoc => {
    const doc = kitchen();
    doc.devices = [newDevice('board', { id: 'QD1', wall: 'P4', at: 160, side: 1 }), newDevice('light', { id: 'L1', x: 210, y: 160 })];
    const places: [string, number][] = [['P1', 210], ['P3', 210], ['P2', 160]];
    places.slice(0, switches).forEach(([wall, at], k) => doc.devices.push(newDevice('switch', { id: `S${k + 1}`, wall, at, side: 1, controls: ['L1'] })));

    return doc;
  };

  it('simple switch: phase goes down, return comes up, neutral and earth stop at the lamp', () => {
    const p = designProject(lit(1));
    expect(wires(p, 'QD1', 'L1')).toEqual({ phase: 1, neutral: 1, earth: 1 });
    expect(wires(p, 'L1', 'S1')).toEqual({ phase: 1, switched: 1 });
  });

  it('three-way pair: two travellers on both sides', () => {
    const p = designProject(lit(2));
    expect(wires(p, 'L1', 'S1')).toEqual({ phase: 1, traveler: 2 });
    expect(wires(p, 'L1', 'S2')).toEqual({ traveler: 2, switched: 1 });
  });

  it('three points of command: the middle one carries four travellers', () => {
    const p = designProject(lit(3));
    expect(wires(p, 'L1', 'S2')).toEqual({ traveler: 4 });
  });

  it('220 V appliance takes two phases and earth, with no neutral', () => {
    const doc = kitchen();
    doc.devices = [newDevice('board', { id: 'QD1', wall: 'P4', at: 160 }), newDevice('appliance', { id: 'E1', name: 'Forno', watts: 5500, volts: 'line', wall: 'P2', at: 160 })];
    const p = designProject(doc);
    expect(wires(p, 'QD1', 'E1')).toEqual({ phase: 2, earth: 1 });
    expect(p.circuits[0]).toMatchObject({ volts: 220, phases: 'AB', residual: true });
    expect(p.circuits[0].sizing).toMatchObject({ section: 4, breaker: 25 });
  });
});

describe('cuts', () => {
  it('an outlet under a window goes around it', () => {
    const doc = kitchen();
    doc.openings = [{ id: 'A1', wall: 'P1', kind: 'window', at: 200, width: 120, height: 100, sill: 110 }];
    const d = newDevice('outlet', { id: 'T1', wall: 'P1', at: 180, height: 30 });
    expect(dropPosition(doc, d)).toEqual({ at: 130, detour: 50, blocked: false });
    expect(dropPosition(doc, { ...d, at: 60 }).detour).toBe(0);
  });

  it('warns about structural walls and lists the vertical cut up to the ceiling', () => {
    const doc = kitchen();
    doc.walls[1].structural = true;
    doc.devices = [newDevice('board', { id: 'QD1', wall: 'P4', at: 160 }), newDevice('outlet', { id: 'T1', wall: 'P2', at: 160, height: 30 })];
    const p = designProject(doc);
    const cut = p.cuts.find((c) => c.device === 'T1' && c.kind === 'vertical')!;
    expect([cut.low, cut.high]).toEqual([30, 280]);
    expect(p.checks.some((c) => c.level === 'error' && /estrutural/.test(c.text))).toBe(true);
  });
});

describe('whole house', () => {
  const doc = sampleHouse();
  const p = designProject(doc);

  it('the suggestion meets the standard with no errors', () => {
    expect(p.checks.filter((c) => c.level === 'error')).toEqual([]);
  });

  it('suggesting twice adds nothing', () => {
    expect(suggestDevices(doc).devices).toHaveLength(doc.devices.length);
  });

  it('every wall point faces the inside of a room and stays off doors and windows', () => {
    for (const d of doc.devices.filter((q) => q.kind !== 'light')) {
      const [x, y] = devicePoint(doc, d, 8);
      expect(p.rooms.some((r) => inside(r.polygon, x, y)), d.id).toBe(true);
      expect(doc.openings.some((o) => o.wall === d.wall && Math.abs(o.at - d.at) < o.width / 2 && d.height > o.sill && d.height < o.sill + o.height), d.id).toBe(false);
    }
  });

  it('every load is in exactly one circuit and lighting never mixes with outlets', () => {
    const loads = doc.devices.filter((d) => d.kind !== 'board' && d.kind !== 'switch').map((d) => d.id).sort();
    expect(p.circuits.flatMap((c) => c.devices).sort()).toEqual(loads);

    for (const c of p.circuits) {
      const kinds = new Set(c.devices.map((id) => (/light|sconce/.test(doc.devices.find((d) => d.id === id)!.kind) ? 'luz' : 'tomada')));
      expect(kinds.size).toBe(1);
    }
  });

  it('IB ≤ In ≤ Iz, drop ≤ 4%, minimum sections and fill hold everywhere', () => {
    for (const c of p.circuits) {
      const s = c.sizing!;
      expect(s.current).toBeLessThanOrEqual(s.breaker);
      expect(s.breaker).toBeLessThanOrEqual(s.iz + 1e-9);
      expect(s.dropShare).toBeLessThanOrEqual(0.04);
      expect(s.section).toBeGreaterThanOrEqual(c.kind === 'lighting' ? 1.5 : 2.5);
    }

    for (const e of p.conduits) {
      expect(e.fits).toBe(true);
      expect(e.circuits.length).toBeLessThanOrEqual(3);
      expect(e.wires.length).toBeGreaterThan(0);
    }
  });

  it('every point of every net is really connected through the conduits', () => {
    for (const c of p.circuits) {
      for (const net of wiringNets(doc, c)) {
        const seen = new Set([net.points[0]]);

        for (let changed = true; changed; ) {
          changed = false;

          for (const e of p.conduits.filter((q) => q.wires.some((w) => w.circuit === c.id && w.role === net.role))) {
            if (seen.has(e.a) !== seen.has(e.b)) {
              seen.add(e.a).add(e.b);
              changed = true;
            }
          }
        }

        net.points.forEach((id) => expect(seen.has(id), `${net.role} ${id}`).toBe(true));
      }
    }
  });

  it('wet areas are under the residual device and phases are balanced', () => {
    p.circuits.filter((c) => c.kind === 'wet').forEach((c) => expect(c.residual).toBe(true));
    const [a, b] = Object.values(p.phaseLoad);
    expect(Math.abs(a - b) / (a + b)).toBeLessThan(0.1);
  });

  it('materials match the drawing', () => {
    const q = (re: RegExp): number => p.materials.filter((m) => re.test(m.item)).reduce((s, m) => s + m.quantity, 0);
    expect(q(/octogonal/)).toBe(doc.devices.filter((d) => d.kind === 'light').length);
    expect(q(/Caixa 4x2/)).toBe(doc.devices.filter((d) => d.kind !== 'light' && d.kind !== 'board').length);
    expect(q(/^Disjuntor (mono|bi)polar/)).toBe(p.circuits.length);
    expect(q(/Eletroduto/)).toBeGreaterThan(50);
  });

  it('survives saving and rejects foreign files', () => {
    expect(designProject(readHouse(JSON.parse(JSON.stringify(doc)))).materials).toEqual(p.materials);
    expect(() => readHouse({ kind: 'circuit' })).toThrow();
  });

  it('works on 220 V single-phase and on three-phase supplies', () => {
    for (const supply of ['220-1', '127/220-3', '220/380-3'] as const) {
      const other = designProject({ ...doc, settings: { ...doc.settings, supply } });
      expect(other.checks.filter((c) => c.level === 'error'), supply).toEqual([]);
    }
  });
});

describe('wiring types and lengths', () => {
  const heater = (change: Partial<ReturnType<typeof newDevice>>, settings = {}): Project => {
    const doc = kitchen();
    doc.settings = { ...doc.settings, ...settings };
    doc.devices = [newDevice('board', { id: 'QD1', wall: 'P4', at: 160, side: 1 }), newDevice('appliance', { id: 'E1', name: 'Forno', wall: 'P2', at: 160, side: 1, watts: 6000, ...change })];

    return designProject(doc);
  };

  it.each([['FN', 1, 1, undefined, 127], ['FNT', 1, 1, 1, 127], ['FF', 2, undefined, undefined, 220], ['FFT', 2, undefined, 1, 220], ['FFNT', 2, 1, 1, 220], ['3FT', 3, undefined, 1, 220], ['3FNT', 3, 1, 1, 220]] as const)('%s pulls the right conductors', (link, phase, neutral, earth, volts) => {
    const p = heater({ link }, { supply: '127/220-3' });
    expect(wires(p, 'QD1', 'E1')).toEqual({ phase, ...(neutral && { neutral }), ...(earth && { earth }) });
    expect(p.circuits[0].volts).toBe(volts);
    expect(p.checks.some((c) => c.text.includes('sem terra'))).toBe(!earth);
  });

  it('three phases divide the current by √3', () => {
    const p = heater({ link: '3FT' }, { supply: '127/220-3' });
    expect(p.circuits[0].sizing!.current).toBeCloseTo(6000 / 220 / Math.sqrt(3), 6);
    expect(p.circuits[0].phases).toBe('ABC');
    expect(heater({ link: '3FT' }).checks.some((c) => c.text.includes('pede 3 fases'))).toBe(true);
  });

  it('one sheathed cable carries all cores and changes the shopping list', () => {
    const p = heater({ link: 'FFT' }, { cabling: 'multi' });
    expect(p.conduits[0].cables).toEqual([{ circuit: '1', cores: 3, section: p.circuits[0].sizing!.section }]);
    expect(p.materials.filter((m) => m.group === 'Cabos').map((m) => m.item)).toEqual([expect.stringContaining('Cabo PP 3 vias')]);
    expect(ampacity(4, 30, 1, 2, true)).toBe(30);
  });

  it('metres of wire: every conductor times the run plus the slack', () => {
    const p = heater({ link: 'FFT' });
    const [t] = wireTotals(p);
    expect(t.total).toBeCloseTo(3 * (p.conduits[0].length + 0.6), 6);
    expect(t.roles.phase).toBeCloseTo((2 * t.total) / 3, 6);
    expect(conduitsCsv(p).split('\r\n')).toHaveLength(3);
    expect(circuitsCsv(p)).toContain('Forno');
  });
});

describe('manual sizing', () => {
  it('a thin cable or a big breaker chosen by hand is accepted but denounced', () => {
    const doc = sampleHouse();
    const auto = designProject(doc);
    const shower = auto.circuits.find((c) => c.name.includes('Chuveiro'))!;
    const p = designProject({ ...doc, overrides: { circuits: { [shower.key]: { section: 2.5, breaker: 40 } }, conduits: {} } });
    const c = p.circuits.find((q) => q.key === shower.key)!;
    expect([c.sizing!.section, c.sizing!.breaker]).toEqual([2.5, 40]);
    expect(c.suggested).toEqual(shower.sizing);
    expect(c.faults.some((f) => f.includes('não protege'))).toBe(true);
    expect(p.checks.filter((k) => k.level === 'error').length).toBeGreaterThan(auto.checks.filter((k) => k.level === 'error').length);
  });

  it('occupancy follows the chosen diameter, and the rules table reports it', () => {
    const doc = sampleHouse();
    const auto = designProject(doc);
    const e = auto.conduits.find((q) => q.suggested >= 25)!;
    const p = designProject({ ...doc, overrides: { circuits: {}, conduits: { [e.key]: 20 } } });
    const tight = p.conduits.find((q) => q.key === e.key)!;
    expect(tight.fill / e.fill).toBeCloseTo((CONDUITS.find((q) => q[0] === e.dn)![1] / 15.4) ** 2, 6);
    expect(tight.fits).toBe(false);
    const rule = RULES.find((r) => r.title === 'Ocupação do eletroduto')!;
    expect(rule.now(doc, auto).ok).toBe(true);
    expect(rule.now(doc, p).ok).toBe(false);
    RULES.forEach((r) => expect(r.now(doc, auto).text).not.toMatch(/NaN|undefined/));
  });
});

describe('several floors', () => {
  it.each([['two', sampleTwoFloors], ['three', sampleThreeFloors]])('everything upstairs is fed through the slab, with the cut from the floor up: %s floors', (_n, sample) => {
    const doc = sample();
    const p = designProject(doc);
    const floor = new Map(doc.devices.map((d) => [d.id, d.floor]));
    const risers = p.conduits.filter((c) => c.via === 'riser');
    expect(p.rooms.filter((r) => r.tag).length).toBe(doc.rooms.length);
    expect(risers.length).toBeGreaterThan(0);
    risers.forEach((r) => expect(Math.abs(floor.get(r.a)! - floor.get(r.b)!)).toBe(1));
    p.conduits.filter((c) => c.via !== 'riser').forEach((c) => expect(floor.get(c.a)).toBe(floor.get(c.b)));
    expect(p.cuts.some((c) => c.low === 0 && c.kind === 'vertical')).toBe(true);
    expect(p.checks.filter((c) => c.text.includes('por onde levar'))).toEqual([]);
    // A circuit of points never spreads over two floors.
    p.circuits.forEach((c) => expect(new Set(c.devices.map((d) => floor.get(d))).size).toBe(1));
  });

  it('length of a riser: rise in the wall, plan distance, slab and height of the upper point', () => {
    const doc = kitchen();
    const two = addFloor(doc, true);
    two.devices = [newDevice('board', { id: 'QD1', wall: 'P4', at: 160, side: -1, height: 150 }), newDevice('outlet', { id: 'T1', wall: two.walls.find((w) => w.floor === 1 && w.x1 === 0 && w.x2 === 0)!.id, at: 160, side: -1, height: 30, floor: 1 })];
    const [c] = designProject(two).conduits;
    expect(c.via).toBe('riser');
    expect(c.length).toBeCloseTo((280 - 150 + 15 + 30) / 100, 6);
    expect(c.bends).toBe(2);
  });

  it('a floor can be edited alone, copied and removed without touching the others', () => {
    const doc = sampleHouse();
    const two = addFloor(doc, true);
    expect(two.walls.length).toBe(2 * doc.walls.length);
    expect(new Set(two.walls.map((w) => w.id)).size).toBe(two.walls.length);
    const up = onFloor(two, 1);
    expect(nextHouseId(up, 'T')).toBe(nextHouseId(two, 'T'));
    const back = withFloor(two, 1, { ...up, walls: up.walls.slice(1) });
    expect(onFloor(back, 0).walls).toEqual(onFloor(two, 0).walls);
    expect('reserved' in back).toBe(false);
    expect(removeFloor(two, 1).walls).toEqual(doc.walls);
    expect(removeFloor(two, 0).walls.every((w) => w.floor === 0)).toBe(true);
    expect(readHouse(JSON.parse(JSON.stringify(sampleTwoFloors())))).toEqual(sampleTwoFloors());
    expect(removeFloor(doc, 0)).toBe(doc);
  });
});

describe('gadgets on the outlets', () => {
  it.each([['studio', sampleStudio], ['two floors', sampleTwoFloors], ['three floors', sampleThreeFloors]])('example %s: rooms closed, sizing done and everything plugged in', (_n, sample) => {
    const doc = sample();
    const p = designProject(doc);
    expect(p.rooms.filter((r) => r.tag)).toHaveLength(doc.rooms.length);
    expect(doc.items.filter((i) => ITEMS[i.type].watts > 0 && !i.plug)).toEqual([]);
    expect(p.circuits.filter((c) => !c.sizing)).toEqual([]);
    expect(p.checks.filter((c) => c.level === 'error')).toEqual([]);
    expect(readHouse(JSON.parse(JSON.stringify(doc)))).toEqual(doc);

    // The shower is in the box and no outlet is closer than 60 cm to it.
    for (const box of doc.items.filter((i) => i.type === 'showerbox')) {
      const gap = (d: HouseDoc['devices'][number]): number => {
        const [x, y] = devicePoint(doc, d, 0);

        return Math.hypot(Math.max(Math.abs(x - box.x) - 45, 0), Math.max(Math.abs(y - box.y) - 45, 0));
      };
      const near = doc.devices.filter((d) => d.floor === box.floor);
      expect(Math.min(...near.filter((d) => d.name === 'Chuveiro').map(gap))).toBeLessThan(25);
      expect(Math.min(...near.filter((d) => d.kind === 'outlet').map(gap))).toBeGreaterThanOrEqual(60);
    }
  });

  it('the studio example overloads one outlet on purpose', () => {
    const doc = sampleStudio();
    expect(usage(doc, designProject(doc)).alerts.some((a) => a.text.includes('tomada de 10 A'))).toBe(true);
  });

  it('adds what shares an outlet, warns above 10 A and leaves the sizing alone', () => {
    const doc = sampleTwoFloors();
    expect(doc.items.filter((i) => ITEMS[i.type].watts > 0 && !i.plug)).toEqual([]);
    const outlet = doc.items.find((i) => i.type === 'pcgamer')!.plug;
    const loaded: HouseDoc = { ...doc, items: ['pcgamer', 'heater', 'videogame'].map((type, k) => ({ id: `X${k}`, type, name: '', x: 0, y: 0, turn: 0, floor: 1, watts: ITEMS[type].watts, plug: outlet, on: true })) };
    const p = designProject(loaded);
    const u = usage(loaded, p);
    expect(u.points[0].watts).toBe(650 + 1500 + 200);
    expect(u.points[0].amps).toBeCloseTo(2350 / 127, 6);
    expect(u.alerts.some((a) => a.text.includes('tomada de 10 A'))).toBe(true);
    expect(u.alerts.some((a) => a.text.includes('desarma'))).toBe(true);
    const off = usage({ ...loaded, items: loaded.items.map((i) => ({ ...i, on: false })) }, p);
    expect(off.alerts).toEqual([]);
    expect(p.circuits.map((c) => c.sizing)).toEqual(designProject({ ...doc, items: [] }).circuits.map((c) => c.sizing));
  });
});
