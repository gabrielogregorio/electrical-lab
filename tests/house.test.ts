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

function kitchen(): HouseDoc {
  const doc = emptyHouse();
  doc.walls = [[0, 0, 420, 0], [420, 0, 420, 320], [420, 320, 0, 320], [0, 320, 0, 0]].map(([x1, y1, x2, y2], index) => ({ id: `P${index + 1}`, x1, y1, x2, y2, thick: 20, structural: false, floor: 0 }));
  doc.rooms = [{ id: 'C1', name: 'Cozinha', use: 'kitchen', x: 200, y: 150, floor: 0 }];

  return doc;
}

function wires(project: Project, first: string, second: string): Record<string, number> {
  const conduits = project.conduits.filter((conduit) => (conduit.a === first && conduit.b === second) || (conduit.a === second && conduit.b === first));

  return Object.fromEntries(conduits.flatMap((conduit) => conduit.wires.map((run) => [run.role, run.count])));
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
    expect([0, 1, 2, 3].reduce((total, index) => total + outletLoad('kitchen', index), 0)).toBe(1900);
    expect(minimumOutlets('living', 13, 14.5)).toBe(3);
    expect(minimumOutlets('bathroom', 4, 8)).toBe(1);
  });

  it('6500 W shower at 220 V, 25 m: 4 mm² and 32 A is the exact minimum, 10 mm² when grouped with three others', () => {
    const output = { va: 6500, volts: 220, minSection: 2.5 as const, minBreaker: 16, temperature: 30, ampMetres: 25 * (6500 / 220) };
    const alone = sizeCircuit({ ...output, grouped: 1 })!;
    expect([alone.section, alone.breaker]).toEqual([4, 32]);
    expect(alone.dropShare).toBeCloseTo(0.0354, 3);
    expect(sizeCircuit({ ...output, grouped: 4 })!.section).toBe(10);
  });

  it('long runs are decided by voltage drop', () => {
    const sizing = sizeCircuit({ va: 1270, volts: 127, minSection: 2.5, minBreaker: 16, temperature: 30, grouped: 1, ampMetres: 10 * 50 })!;
    expect(sizing.section).toBe(6);
    expect(sizing.reason).toBe('queda de tensão');
    expect(voltageDrop(4, 500) / 127).toBeGreaterThan(0.04);
  });

  it('conduit fill, pull length and earth section', () => {
    expect([1, 2, 3].map(maxFill)).toEqual([0.53, 0.31, 0.4]);
    expect(conduitFor([3.7, 3.7, 3.7]).dn).toBe(20);
    expect(conduitFor(new Array(9).fill(3.7)).dn).toBe(25);
    expect(conduitFor(new Array(40).fill(6.1)).fits).toBe(false);
    expect([0, 1, 2, 3, 4].map(maxPull)).toEqual([15, 12, 9, 6, 0]);
    expect([2.5, 16, 25, 35, 50].map((step) => earthSection(step as 16))).toEqual([2.5, 16, 16, 16, 25]);
  });
});

describe('rooms', () => {
  it('measures a room by its inner faces', () => {
    const [room] = detectRooms(kitchen());
    expect(room.area).toBeCloseTo(12, 6);
    expect(room.perimeter).toBeCloseTo(14, 6);
    expect(room.name).toBe('Cozinha');
  });

  it('finds the seven rooms of the sample house, with T junctions', () => {
    const rooms = detectRooms(sampleHouse());
    expect(rooms.map((room) => room.name).sort()).toEqual(['Banheiro', 'Corredor', 'Cozinha', 'Quarto 1', 'Quarto 2', 'Sala', 'Serviço']);
    // Gross area minus walls.
    expect(rooms.reduce((total, room) => total + room.area, 0)).toBeGreaterThan(53);
    expect(rooms.reduce((total, room) => total + room.area, 0)).toBeLessThan(63);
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
    places.slice(0, switches).forEach(([wall, at], index) => doc.devices.push(newDevice('switch', { id: `S${index + 1}`, wall, at, side: 1, controls: ['L1'] })));

    return doc;
  };

  it('simple switch: phase goes down, return comes up, neutral and earth stop at the lamp', () => {
    const project = designProject(lit(1));
    expect(wires(project, 'QD1', 'L1')).toEqual({ phase: 1, neutral: 1, earth: 1 });
    expect(wires(project, 'L1', 'S1')).toEqual({ phase: 1, switched: 1 });
  });

  it('three-way pair: two travellers on both sides', () => {
    const project = designProject(lit(2));
    expect(wires(project, 'L1', 'S1')).toEqual({ phase: 1, traveler: 2 });
    expect(wires(project, 'L1', 'S2')).toEqual({ traveler: 2, switched: 1 });
  });

  it('three points of command: the middle one carries four travellers', () => {
    const project = designProject(lit(3));
    expect(wires(project, 'L1', 'S2')).toEqual({ traveler: 4 });
  });

  it('220 V appliance takes two phases and earth, with no neutral', () => {
    const doc = kitchen();
    doc.devices = [newDevice('board', { id: 'QD1', wall: 'P4', at: 160 }), newDevice('appliance', { id: 'E1', name: 'Forno', watts: 5500, volts: 'line', wall: 'P2', at: 160 })];
    const project = designProject(doc);
    expect(wires(project, 'QD1', 'E1')).toEqual({ phase: 2, earth: 1 });
    expect(project.circuits[0]).toMatchObject({ volts: 220, phases: 'AB', residual: true });
    expect(project.circuits[0].sizing).toMatchObject({ section: 4, breaker: 25 });
  });
});

describe('cuts', () => {
  it('an outlet under a window goes around it', () => {
    const doc = kitchen();
    doc.openings = [{ id: 'A1', wall: 'P1', kind: 'window', at: 200, width: 120, height: 100, sill: 110 }];
    const device = newDevice('outlet', { id: 'T1', wall: 'P1', at: 180, height: 30 });
    expect(dropPosition(doc, device)).toEqual({ at: 130, detour: 50, blocked: false });
    expect(dropPosition(doc, { ...device, at: 60 }).detour).toBe(0);
  });

  it('warns about structural walls and lists the vertical cut up to the ceiling', () => {
    const doc = kitchen();
    doc.walls[1].structural = true;
    doc.devices = [newDevice('board', { id: 'QD1', wall: 'P4', at: 160 }), newDevice('outlet', { id: 'T1', wall: 'P2', at: 160, height: 30 })];
    const project = designProject(doc);
    const cut = project.cuts.find((otherCut) => otherCut.device === 'T1' && otherCut.kind === 'vertical')!;
    expect([cut.low, cut.high]).toEqual([30, 280]);
    expect(project.checks.some((check) => check.level === 'error' && /estrutural/.test(check.text))).toBe(true);
  });
});

describe('whole house', () => {
  const doc = sampleHouse();
  const project = designProject(doc);

  it('the suggestion meets the standard with no errors', () => {
    expect(project.checks.filter((check) => check.level === 'error')).toEqual([]);
  });

  it('suggesting twice adds nothing', () => {
    expect(suggestDevices(doc).devices).toHaveLength(doc.devices.length);
  });

  it('every wall point faces the inside of a room and stays off doors and windows', () => {
    for (const otherDevice of doc.devices.filter((device) => device.kind !== 'light')) {
      const [x, y] = devicePoint(doc, otherDevice, 8);
      expect(project.rooms.some((room) => inside(room.polygon, x, y)), otherDevice.id).toBe(true);
      expect(doc.openings.some((opening) => opening.wall === otherDevice.wall && Math.abs(opening.at - otherDevice.at) < opening.width / 2 && otherDevice.height > opening.sill && otherDevice.height < opening.sill + opening.height), otherDevice.id).toBe(false);
    }
  });

  it('every load is in exactly one circuit and lighting never mixes with outlets', () => {
    const loads = doc.devices.filter((device) => device.kind !== 'board' && device.kind !== 'switch').map((device) => device.id).sort();
    expect(project.circuits.flatMap((circuit) => circuit.devices).sort()).toEqual(loads);

    for (const circuit of project.circuits) {
      const kinds = new Set(circuit.devices.map((id) => (/light|sconce/.test(doc.devices.find((device) => device.id === id)!.kind) ? 'luz' : 'tomada')));
      expect(kinds.size).toBe(1);
    }
  });

  it('IB ≤ In ≤ Iz, drop ≤ 4%, minimum sections and fill hold everywhere', () => {
    for (const circuit of project.circuits) {
      const sizing = circuit.sizing!;
      expect(sizing.current).toBeLessThanOrEqual(sizing.breaker);
      expect(sizing.breaker).toBeLessThanOrEqual(sizing.iz + 1e-9);
      expect(sizing.dropShare).toBeLessThanOrEqual(0.04);
      expect(sizing.section).toBeGreaterThanOrEqual(circuit.kind === 'lighting' ? 1.5 : 2.5);
    }

    for (const conduit of project.conduits) {
      expect(conduit.fits).toBe(true);
      expect(conduit.circuits.length).toBeLessThanOrEqual(3);
      expect(conduit.wires.length).toBeGreaterThan(0);
    }
  });

  it('every point of every net is really connected through the conduits', () => {
    for (const circuit of project.circuits) {
      for (const net of wiringNets(doc, circuit)) {
        const seen = new Set([net.points[0]]);

        for (let changed = true; changed; ) {
          changed = false;

          for (const otherConduit of project.conduits.filter((conduit) => conduit.wires.some((run) => run.circuit === circuit.id && run.role === net.role))) {
            if (seen.has(otherConduit.a) !== seen.has(otherConduit.b)) {
              seen.add(otherConduit.a).add(otherConduit.b);
              changed = true;
            }
          }
        }

        net.points.forEach((id) => expect(seen.has(id), `${net.role} ${id}`).toBe(true));
      }
    }
  });

  it('wet areas are under the residual device and phases are balanced', () => {
    project.circuits.filter((circuit) => circuit.kind === 'wet').forEach((circuit) => expect(circuit.residual).toBe(true));
    const [first, second] = Object.values(project.phaseLoad);
    expect(Math.abs(first - second) / (first + second)).toBeLessThan(0.1);
  });

  it('materials match the drawing', () => {
    const entity = (re: RegExp): number => project.materials.filter((material) => re.test(material.item)).reduce((total, material) => total + material.quantity, 0);
    expect(entity(/octogonal/)).toBe(doc.devices.filter((device) => device.kind === 'light').length);
    expect(entity(/Caixa 4x2/)).toBe(doc.devices.filter((device) => device.kind !== 'light' && device.kind !== 'board').length);
    expect(entity(/^Disjuntor (mono|bi)polar/)).toBe(project.circuits.length);
    expect(entity(/Eletroduto/)).toBeGreaterThan(50);
  });

  it('survives saving and rejects foreign files', () => {
    expect(designProject(readHouse(JSON.parse(JSON.stringify(doc)))).materials).toEqual(project.materials);
    expect(() => readHouse({ kind: 'circuit' })).toThrow();
  });

  it('works on 220 V single-phase and on three-phase supplies', () => {
    for (const supply of ['220-1', '127/220-3', '220/380-3'] as const) {
      const other = designProject({ ...doc, settings: { ...doc.settings, supply } });
      expect(other.checks.filter((check) => check.level === 'error'), supply).toEqual([]);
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
    const project = heater({ link }, { supply: '127/220-3' });
    expect(wires(project, 'QD1', 'E1')).toEqual({ phase, ...(neutral && { neutral }), ...(earth && { earth }) });
    expect(project.circuits[0].volts).toBe(volts);
    expect(project.checks.some((check) => check.text.includes('sem terra'))).toBe(!earth);
  });

  it('three phases divide the current by √3', () => {
    const project = heater({ link: '3FT' }, { supply: '127/220-3' });
    expect(project.circuits[0].sizing!.current).toBeCloseTo(6000 / 220 / Math.sqrt(3), 6);
    expect(project.circuits[0].phases).toBe('ABC');
    expect(heater({ link: '3FT' }).checks.some((check) => check.text.includes('pede 3 fases'))).toBe(true);
  });

  it('one sheathed cable carries all cores and changes the shopping list', () => {
    const project = heater({ link: 'FFT' }, { cabling: 'multi' });
    expect(project.conduits[0].cables).toEqual([{ circuit: '1', cores: 3, section: project.circuits[0].sizing!.section }]);
    expect(project.materials.filter((material) => material.group === 'Cabos').map((material) => material.item)).toEqual([expect.stringContaining('Cabo PP 3 vias')]);
    expect(ampacity(4, 30, 1, 2, true)).toBe(30);
  });

  it('metres of wire: every conductor times the run plus the slack', () => {
    const project = heater({ link: 'FFT' });
    const [wireTotal] = wireTotals(project);
    expect(wireTotal.total).toBeCloseTo(3 * (project.conduits[0].length + 0.6), 6);
    expect(wireTotal.roles.phase).toBeCloseTo((2 * wireTotal.total) / 3, 6);
    expect(conduitsCsv(project).split('\r\n')).toHaveLength(3);
    expect(circuitsCsv(project)).toContain('Forno');
  });
});

describe('manual sizing', () => {
  it('a thin cable or a big breaker chosen by hand is accepted but denounced', () => {
    const doc = sampleHouse();
    const auto = designProject(doc);
    const shower = auto.circuits.find((circuit) => circuit.name.includes('Chuveiro'))!;
    const project = designProject({ ...doc, overrides: { circuits: { [shower.key]: { section: 2.5, breaker: 40 } }, conduits: {} } });
    const otherCircuit = project.circuits.find((circuit) => circuit.key === shower.key)!;
    expect([otherCircuit.sizing!.section, otherCircuit.sizing!.breaker]).toEqual([2.5, 40]);
    expect(otherCircuit.suggested).toEqual(shower.sizing);
    expect(otherCircuit.faults.some((fault) => fault.includes('não protege'))).toBe(true);
    expect(project.checks.filter((check) => check.level === 'error').length).toBeGreaterThan(auto.checks.filter((check) => check.level === 'error').length);
  });

  it('occupancy follows the chosen diameter, and the rules table reports it', () => {
    const doc = sampleHouse();
    const auto = designProject(doc);
    const otherConduit = auto.conduits.find((conduit) => conduit.suggested >= 25)!;
    const project = designProject({ ...doc, overrides: { circuits: {}, conduits: { [otherConduit.key]: 20 } } });
    const tight = project.conduits.find((conduit) => conduit.key === otherConduit.key)!;
    expect(tight.fill / otherConduit.fill).toBeCloseTo((CONDUITS.find((entity) => entity[0] === otherConduit.dn)![1] / 15.4) ** 2, 6);
    expect(tight.fits).toBe(false);
    const rule = RULES.find((otherRule) => otherRule.title === 'Ocupação do eletroduto')!;
    expect(rule.now(doc, auto).ok).toBe(true);
    expect(rule.now(doc, project).ok).toBe(false);
    RULES.forEach((otherRule) => expect(otherRule.now(doc, auto).text).not.toMatch(/NaN|undefined/));
  });
});

describe('several floors', () => {
  it.each([['two', sampleTwoFloors], ['three', sampleThreeFloors]])('everything upstairs is fed through the slab, with the cut from the floor up: %s floors', (_n, sample) => {
    const doc = sample();
    const project = designProject(doc);
    const floor = new Map(doc.devices.map((device) => [device.id, device.floor]));
    const risers = project.conduits.filter((conduit) => conduit.via === 'riser');
    expect(project.rooms.filter((room) => room.tag).length).toBe(doc.rooms.length);
    expect(risers.length).toBeGreaterThan(0);
    risers.forEach((conduit) => expect(Math.abs(floor.get(conduit.a)! - floor.get(conduit.b)!)).toBe(1));
    project.conduits.filter((conduit) => conduit.via !== 'riser').forEach((conduit) => expect(floor.get(conduit.a)).toBe(floor.get(conduit.b)));
    expect(project.cuts.some((cut) => cut.low === 0 && cut.kind === 'vertical')).toBe(true);
    expect(project.checks.filter((check) => check.text.includes('por onde levar'))).toEqual([]);
    // A circuit of points never spreads over two floors.
    project.circuits.forEach((circuit) => expect(new Set(circuit.devices.map((device) => floor.get(device))).size).toBe(1));
  });

  it('length of a riser: rise in the wall, plan distance, slab and height of the upper point', () => {
    const doc = kitchen();
    const two = addFloor(doc, true);
    two.devices = [newDevice('board', { id: 'QD1', wall: 'P4', at: 160, side: -1, height: 150 }), newDevice('outlet', { id: 'T1', wall: two.walls.find((wall) => wall.floor === 1 && wall.x1 === 0 && wall.x2 === 0)!.id, at: 160, side: -1, height: 30, floor: 1 })];
    const [conduit] = designProject(two).conduits;
    expect(conduit.via).toBe('riser');
    expect(conduit.length).toBeCloseTo((280 - 150 + 15 + 30) / 100, 6);
    expect(conduit.bends).toBe(2);
  });

  it('a floor can be edited alone, copied and removed without touching the others', () => {
    const doc = sampleHouse();
    const two = addFloor(doc, true);
    expect(two.walls.length).toBe(2 * doc.walls.length);
    expect(new Set(two.walls.map((wall) => wall.id)).size).toBe(two.walls.length);
    const up = onFloor(two, 1);
    expect(nextHouseId(up, 'T')).toBe(nextHouseId(two, 'T'));
    const back = withFloor(two, 1, { ...up, walls: up.walls.slice(1) });
    expect(onFloor(back, 0).walls).toEqual(onFloor(two, 0).walls);
    expect('reserved' in back).toBe(false);
    expect(removeFloor(two, 1).walls).toEqual(doc.walls);
    expect(removeFloor(two, 0).walls.every((wall) => wall.floor === 0)).toBe(true);
    expect(readHouse(JSON.parse(JSON.stringify(sampleTwoFloors())))).toEqual(sampleTwoFloors());
    expect(removeFloor(doc, 0)).toBe(doc);
  });
});

describe('gadgets on the outlets', () => {
  it.each([['studio', sampleStudio], ['two floors', sampleTwoFloors], ['three floors', sampleThreeFloors]])('example %s: rooms closed, sizing done and everything plugged in', (_n, sample) => {
    const doc = sample();
    const project = designProject(doc);
    expect(project.rooms.filter((room) => room.tag)).toHaveLength(doc.rooms.length);
    expect(doc.items.filter((item) => ITEMS[item.type].watts > 0 && !item.plug)).toEqual([]);
    expect(project.circuits.filter((circuit) => !circuit.sizing)).toEqual([]);
    expect(project.checks.filter((check) => check.level === 'error')).toEqual([]);
    expect(readHouse(JSON.parse(JSON.stringify(doc)))).toEqual(doc);

    for (const box of doc.items.filter((item) => item.type === 'showerbox')) {
      const gap = (device: HouseDoc['devices'][number]): number => {
        const [x, y] = devicePoint(doc, device, 0);

        return Math.hypot(Math.max(Math.abs(x - box.x) - 45, 0), Math.max(Math.abs(y - box.y) - 45, 0));
      };
      const near = doc.devices.filter((device) => device.floor === box.floor);
      expect(Math.min(...near.filter((device) => device.name === 'Chuveiro').map(gap))).toBeLessThan(25);
      expect(Math.min(...near.filter((device) => device.kind === 'outlet').map(gap))).toBeGreaterThanOrEqual(60);
    }
  });

  it('the studio example overloads one outlet on purpose', () => {
    const doc = sampleStudio();
    expect(usage(doc, designProject(doc)).alerts.some((alert) => alert.text.includes('tomada de 10 A'))).toBe(true);
  });

  it('adds what shares an outlet, warns above 10 A and leaves the sizing alone', () => {
    const doc = sampleTwoFloors();
    expect(doc.items.filter((item) => ITEMS[item.type].watts > 0 && !item.plug)).toEqual([]);
    const outlet = doc.items.find((item) => item.type === 'pcgamer')!.plug;
    const loaded: HouseDoc = { ...doc, items: ['pcgamer', 'heater', 'videogame'].map((type, index) => ({ id: `X${index}`, type, name: '', x: 0, y: 0, turn: 0, floor: 1, watts: ITEMS[type].watts, plug: outlet, on: true })) };
    const project = designProject(loaded);
    const otherUsage = usage(loaded, project);
    expect(otherUsage.points[0].watts).toBe(650 + 1500 + 200);
    expect(otherUsage.points[0].amps).toBeCloseTo(2350 / 127, 6);
    expect(otherUsage.alerts.some((alert) => alert.text.includes('tomada de 10 A'))).toBe(true);
    expect(otherUsage.alerts.some((alert) => alert.text.includes('desarma'))).toBe(true);
    const off = usage({ ...loaded, items: loaded.items.map((item) => ({ ...item, on: false })) }, project);
    expect(off.alerts).toEqual([]);
    expect(project.circuits.map((circuit) => circuit.sizing)).toEqual(designProject({ ...doc, items: [] }).circuits.map((circuit) => circuit.sizing));
  });
});
