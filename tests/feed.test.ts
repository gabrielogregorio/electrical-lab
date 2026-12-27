import { describe, expect, it } from 'vitest';
import { duplicate, moveMany, removeItems, reshapeWall, setPlace, splitWall } from '../src/house/edit';
import { designProject, wiringNets, type Project } from '../src/house/electrical';
import { join, loops, unjoin } from '../src/house/feed';
import { withFloor, onFloor } from '../src/house/floors';
import { newItem, usage } from '../src/house/items';
import { devicePoint, newDevice, readHouse, wallLength, type Device, type HouseDoc } from '../src/house/model';
import { findProblems } from '../src/house/problems';
import { detectRooms } from '../src/house/rooms';
import { sampleHouse, sampleTwoFloors } from '../src/house/samples';
import { addSheet, assign, hiddenIds, lockedIds, removeSheet, sheetsByKind, stamp } from '../src/house/sheets';

const change = (doc: HouseDoc, id: string, next: Partial<Device>): HouseDoc => ({ ...doc, devices: doc.devices.map((device) => (device.id === id ? { ...device, ...next } : device)) });
const circuitOf = (project: Project, id: string): Project['circuits'][number] | undefined => project.circuits.find((circuit) => circuit.devices.includes(id));

/** Every point of every net has to be joined by conduits that carry it. */
function connected(doc: HouseDoc, project: Project): void {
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

      net.points.forEach((id) => expect(seen.has(id), `${circuit.id} ${net.role} ${id}`).toBe(true));
    }
  }
}

const base = sampleHouse();
const plain = designProject(base);
const outlets = base.devices.filter((device) => device.kind === 'outlet').map((device) => device.id);
const lights = base.devices.filter((device) => device.kind === 'light').map((device) => device.id);
const shower = base.devices.find((device) => device.kind === 'appliance' && /Chuveiro/.test(device.name))!.id;
const dry = outlets.filter((id) => circuitOf(plain, id)!.kind === 'outlets');

describe('where a point takes its power from', () => {
  it('any outlet can be pulled from any other point, and the conduit really comes from there', () => {
    for (const from of [...outlets.slice(1), ...lights, ...base.devices.filter((device) => device.kind === 'board' || device.kind === 'switch').map((device) => device.id)]) {
      const doc = change(base, outlets[0], { feed: 'path', from });
      const project = designProject(doc);
      const into = project.conduits.filter((conduit) => conduit.a === from && conduit.b === outlets[0]);
      expect(into.length, from).toBeGreaterThan(0);
      expect(project.lost).toEqual([]);
      expect(circuitOf(project, outlets[0])!.kind).toBe(circuitOf(plain, outlets[0])!.kind);
      connected(doc, project);
    }
  });

  it('a loose point leaves the calculation, the cuts and the shopping list', () => {
    const otherProject = designProject(change(base, dry[0], { feed: 'off' }));
    expect(circuitOf(otherProject, dry[0])).toBeUndefined();
    expect(otherProject.conduits.some((conduit) => conduit.a === dry[0] || conduit.b === dry[0])).toBe(false);
    expect(otherProject.cuts.some((cut) => cut.device === dry[0])).toBe(false);
    const boxes = (project: Project): number => project.materials.find((material) => material.item === 'Caixa 4x2 de embutir')!.quantity;
    expect(boxes(otherProject)).toBe(boxes(plain) - 1);
    expect(otherProject.checks.some((check) => check.target === dry[0] && check.level === 'warning')).toBe(true);
  });

  it('a chain dies with its source, and a loop never reaches the board', () => {
    let doc = change(change(base, dry[0], { feed: 'off' }), dry[1], { feed: 'splice', from: dry[0] });
    expect([...designProject(doc).dead.keys()].sort()).toEqual([dry[0], dry[1]].sort());
    doc = change(change(base, dry[0], { feed: 'path', from: dry[1] }), dry[1], { feed: 'path', from: dry[0] });
    const project = designProject(doc);
    expect(project.dead.size).toBe(2);
    expect(project.checks.filter((check) => check.level === 'error' && /sem energia/.test(check.text))).toHaveLength(2);
    expect(loops(change(base, dry[0], { feed: 'path', from: dry[1] }).devices, dry[1], dry[0])).toBe(true);
    expect(loops(base.devices, dry[1], dry[0])).toBe(false);
  });

  it('a lamp hung on its own switch keeps its own circuit, through that switch', () => {
    const lamp = lights.find((light) => base.devices.some((device) => device.kind === 'switch' && device.controls.length === 1 && device.controls[0] === light))!;
    const sw = base.devices.find((device) => device.kind === 'switch' && device.controls[0] === lamp)!;
    const doc = change(base, lamp, { feed: 'splice', from: sw.id });
    const project = designProject(doc);
    expect(project.dead.size).toBe(0);
    expect(circuitOf(project, lamp)!.kind).toBe('lighting');
    connected(doc, project);
  });
});

describe('splices', () => {
  it('a lamp on an outlet circuit keeps its switch working', () => {
    const doc = change(base, lights[0], { feed: 'splice', from: dry[0] });
    const project = designProject(doc);
    const circuit = circuitOf(project, lights[0])!;
    expect(circuit).toBe(circuitOf(project, dry[0]));
    expect(circuit.spliced).toEqual([lights[0]]);
    expect(wiringNets(doc, circuit).some((net) => net.role === 'switched' && net.points.includes(lights[0]))).toBe(true);
    expect(project.checks.some((check) => check.target === lights[0] && /luz e tomada/.test(check.text))).toBe(true);
    connected(doc, project);
  });

  it('a shower on an outlet keeps the thin cable, is reported and gets 127 V', () => {
    const doc = change(base, shower, { feed: 'splice', from: dry[0] });
    const project = designProject(doc);
    const [before, after] = [circuitOf(plain, dry[0])!, circuitOf(project, dry[0])!];
    expect(after.sizing!.breaker).toBe(before.sizing!.breaker);
    expect(after.sizing!.current).toBeGreaterThan(after.sizing!.breaker);
    expect(after.faults.some((fault) => /precisaria de cabo/.test(fault))).toBe(true);
    expect(after.given[shower]).toBe(127);
    // A third of the power: (127 / 220)².
    expect(project.loads.get(shower)! / base.devices.find((device) => device.id === shower)!.watts).toBeCloseTo(1 / 3, 2);
    expect(project.checks.filter((check) => check.target === shower && check.level === 'error').length).toBeGreaterThanOrEqual(2);
    expect(usage(doc, project).alerts.some((alert) => /Ele desarma/.test(alert.text))).toBe(true);
  });

  it('an outlet on the shower circuit would get 220 V', () => {
    const project = designProject(change(base, dry[0], { feed: 'splice', from: shower }));
    expect(project.checks.some((check) => check.level === 'error' && check.target === dry[0] && /220 V e é de 127 V/.test(check.text))).toBe(true);
  });

  it('erasing the source leaves a path automatic and a splice loose', () => {
    const doc = change(change(base, dry[1], { feed: 'splice', from: dry[0] }), lights[0], { feed: 'path', from: dry[0] });
    const left = removeItems(doc, new Set([dry[0]]));
    expect(left.devices.find((device) => device.id === dry[1])).toMatchObject({ feed: 'off', from: '' });
    expect(left.devices.find((device) => device.id === lights[0])).toMatchObject({ feed: 'auto', from: '' });
  });

  it('a source on another floor survives edits and dies when it is erased', () => {
    const two = sampleTwoFloors();
    const up = two.devices.find((device) => device.floor === 1 && device.kind === 'outlet')!.id;
    const down = two.devices.find((device) => device.floor === 0 && device.kind === 'outlet')!.id;
    const doc = change(two, up, { feed: 'path', from: down });
    expect(withFloor(doc, 1, onFloor(doc, 1)).devices.find((device) => device.id === up)!.from).toBe(down);
    expect(withFloor(doc, 0, removeItems(onFloor(doc, 0), new Set([down]))).devices.find((device) => device.id === up)!.feed).toBe('auto');
    expect(designProject(doc).conduits.some((conduit) => conduit.via === 'riser' && [conduit.a, conduit.b].sort().join() === [up, down].sort().join())).toBe(true);
  });
});

describe('outlets off the wall', () => {
  it('floor and ceiling outlets get power, cuts reach the floor and the file keeps the place', () => {
    for (const place of ['floor', 'ceiling'] as const) {
      const doc = { ...base, devices: base.devices.map((device) => (device.id === dry[0] ? setPlace(base, device, place) : device)) };
      const project = designProject(doc);
      const otherDevice = doc.devices.find((device) => device.id === dry[0])!;
      expect(otherDevice.height).toBe(place === 'floor' ? 0 : base.settings.ceiling);
      expect(project.lost).toEqual([]);
      expect(project.roomOf.get(otherDevice.id)).toEqual(plain.roomOf.get(otherDevice.id));
      const mine = project.conduits.filter((conduit) => conduit.a === otherDevice.id || conduit.b === otherDevice.id);
      expect(mine.length).toBeGreaterThan(0);
      expect(mine.every((conduit) => conduit.via === place)).toBe(true);
      connected(doc, project);

      if (place === 'floor') {
        const other = mine.map((conduit) => (conduit.a === otherDevice.id ? conduit.b : conduit.a)).find((id) => doc.devices.find((device) => device.id === id)!.wall)!;
        expect(project.cuts.some((cut) => cut.device === other && cut.kind === 'vertical' && cut.low === 0)).toBe(true);
      }

      expect(project.materials.some((material) => material.item.includes(place === 'floor' ? 'Caixa de piso' : 'octogonal'))).toBe(true);
      expect(designProject(readHouse(JSON.parse(JSON.stringify(doc)))).materials).toEqual(project.materials);
      const back = setPlace(doc, otherDevice, 'wall', 110);
      expect(back).toMatchObject({ place: 'wall', height: 110 });
      expect(back.wall).not.toBe('');
    }
  });
});

describe('free editing', () => {
  it('moving everything changes no measure and no calculation', () => {
    const all = new Set([base.walls, base.openings, base.rooms, base.devices, base.items].flat().map((entity) => entity.id));
    const doc = moveMany(base, all, 135, -40);
    const project = designProject(doc);
    expect(project.rooms.map((room) => room.area.toFixed(4))).toEqual(plain.rooms.map((room) => room.area.toFixed(4)));
    expect(project.materials).toEqual(plain.materials);
  });

  it('duplicating the whole floor copies all but the board, with links between the copies', () => {
    const all = new Set([base.walls, base.openings, base.rooms, base.devices, base.items].flat().map((entity) => entity.id));
    const { doc, ids } = duplicate(base, all, 2000, 0);
    expect(doc.walls).toHaveLength(base.walls.length * 2);
    expect(doc.devices).toHaveLength(base.devices.length * 2 - 1);
    expect(new Set([doc.walls, doc.openings, doc.rooms, doc.devices, doc.items].flat().map((entity) => entity.id)).size).toBe([doc.walls, doc.openings, doc.rooms, doc.devices, doc.items].flat().length);
    expect(detectRooms(doc)).toHaveLength(detectRooms(base).length * 2);
    doc.devices.filter((device) => ids.has(device.id) && device.kind === 'switch').forEach((device) => expect(device.controls.every((control) => ids.has(control))).toBe(true));
  });

  it('splitting any wall keeps rooms, points and openings where they were', () => {
    for (const wall of base.walls) {
      const doc = splitWall(base, wall.id);
      expect(doc.walls.length, wall.id).toBe(base.walls.length + 1);
      expect(detectRooms(doc).map((room) => room.area.toFixed(1)).sort()).toEqual(detectRooms(base).map((room) => room.area.toFixed(1)).sort());

      for (const otherDevice of base.devices) {
        const [first, second] = [devicePoint(base, otherDevice), devicePoint(doc, doc.devices.find((device) => device.id === otherDevice.id)!)];
        expect(Math.hypot(first[0] - second[0], first[1] - second[1]), otherDevice.id).toBeLessThan(2);
      }
    }
  });

  it('length typed by hand holds the start and drags the corner', () => {
    const otherWall = base.walls[0];
    const angle = (Math.atan2(otherWall.y2 - otherWall.y1, otherWall.x2 - otherWall.x1) * 180) / Math.PI;
    const doc = reshapeWall(base, otherWall.id, wallLength(otherWall) + 80, angle);
    const next = doc.walls.find((wall) => wall.id === otherWall.id)!;
    expect(wallLength(next)).toBeCloseTo(wallLength(otherWall) + 80, 0);
    expect([next.x1, next.y1]).toEqual([otherWall.x1, otherWall.y1]);
    expect(designProject(doc).rooms.length).toBeGreaterThan(0);
  });
});

describe('layers', () => {
  it('new things are born in the layer in use, and removing it loses nothing', () => {
    const { doc, id } = addSheet(base, 'Reforma');
    const added = stamp(doc, { ...doc, devices: [...doc.devices, newDevice('light', { id: 'L99', x: 100, y: 100 })] }, id);
    expect(added.devices.filter((device) => device.sheet === id).map((device) => device.id)).toEqual(['L99']);
    const gone = removeSheet(added, id);
    expect(gone.devices).toHaveLength(added.devices.length);
    expect(gone.devices.every((device) => !device.sheet)).toBe(true);
  });

  it('hiding a wall hides what hangs on it, and neither hiding nor locking changes the project', () => {
    const { doc, id } = addSheet(base);
    const wall = base.devices.find((device) => device.wall)!.wall;
    const off = { ...assign(doc, new Set([wall]), id) };
    off.sheets = off.sheets.map((sheet) => (sheet.id === id ? { ...sheet, hidden: true, locked: true } : sheet));
    base.devices.filter((device) => device.wall === wall).forEach((device) => expect(hiddenIds(off).has(device.id)).toBe(true));
    expect([...lockedIds(off)]).toEqual([wall]);
    expect(designProject(off).materials).toEqual(plain.materials);
    expect(readHouse(JSON.parse(JSON.stringify(off))).sheets).toEqual(off.sheets);
  });

  it('splitting by kind twice makes the layers once', () => {
    const doc = sheetsByKind(sheetsByKind(base));
    expect(doc.sheets.map((sheet) => sheet.name)).toEqual(['Principal', 'Elétrica', 'Móveis e aparelhos']);
  });
});

it('problems point out loose points, splices and unplugged gadgets', () => {
  const tv = { ...newItem(base, [], Object.keys({ tv: 0 })[0], 200, 200), plug: '' };
  const doc = change(change({ ...base, items: [tv] }, dry[0], { feed: 'off' }), dry[1], { feed: 'splice', from: shower });
  const list = findProblems(doc, designProject(doc));
  expect(list.filter((problem) => problem.kind === 'orphan').map((problem) => problem.target).sort()).toEqual([dry[0], tv.id].sort());
  expect(list.filter((problem) => problem.kind === 'splice').map((problem) => problem.target)).toEqual([dry[1]]);
  expect(list.some((problem) => problem.kind === 'error' && problem.target === dry[1])).toBe(true);
  expect(findProblems(base, plain).filter((problem) => problem.kind !== 'warning')).toEqual([]);
});

describe('joining by hand', () => {
  it('from the board gets its own wires, from a point shares them, and a loop is refused', () => {
    const board = base.devices.find((device) => device.kind === 'board')!.id;
    let doc = join(base, dry[0], board)!;
    expect(doc.devices.find((device) => device.id === dry[0])).toMatchObject({ feed: 'path', from: board });
    doc = join(doc, dry[0], dry[1])!;
    const project = designProject(doc);
    expect(circuitOf(project, dry[1])).toBe(circuitOf(project, dry[0]));
    expect(join(doc, dry[1], dry[0])).toBeNull();
    expect(join(doc, dry[0], dry[0])).toBeNull();
  });

  it('two switches joined to one light make a three-way pair', () => {
    const lamp = lights.find((light) => base.devices.filter((device) => device.controls.includes(light)).length === 1)!;
    const other = base.devices.find((device) => device.kind === 'switch' && !device.controls.includes(lamp))!.id;
    const doc = join(base, lamp, other)!;
    const otherProject = designProject(doc);
    const travellers = (house: HouseDoc, project: Project): number => project.circuits.flatMap((circuit) => wiringNets(house, circuit)).filter((net) => net.role === 'traveler').length;
    expect(travellers(doc, otherProject)).toBe(travellers(base, plain) + 1);
    expect(otherProject.materials.some((material) => /paralelo/.test(material.item))).toBe(true);
    connected(doc, otherProject);
  });

  it('choosing what the circuit needs clears the faults', () => {
    const doc = change(base, shower, { feed: 'splice', from: dry[0] });
    const circuit = circuitOf(designProject(doc), shower)!;
    const fixed = { ...doc, overrides: { ...doc.overrides, circuits: { [circuit.key]: { section: circuit.needed!.section, breaker: circuit.needed!.breaker } } } };
    expect(circuitOf(designProject(fixed), shower)!.faults).toEqual([]);
  });

  it('every connection made by hand can be undone, and so can the runs the app chose', () => {
    const sw = base.devices.find((device) => device.kind === 'switch' && !device.controls.includes(lights[0]))!.id;

    for (const [first, second] of [[dry[0], dry[1]], [sw, lights[0]], [dry[0], shower]]) {
      const joined = join(base, first, second)!;
      expect(unjoin(joined, first, second)).not.toBeNull();
      expect(unjoin(joined, second, first)).toEqual(unjoin(joined, first, second));
    }

    expect(unjoin(base, dry[0], lights[1])).toBeNull();

    for (const conduit of plain.conduits) {
      const doc = unjoin(base, conduit.a, conduit.b, plain.conduits)!;
      const lost = base.devices.some((device, index) => device.controls.length > doc.devices[index].controls.length);
      expect(lost || designProject(doc).dead.has(conduit.b), conduit.id).toBe(true);
    }
  });

  it('outlet to switch to lamp: the lamp lives on the wires of the outlet', () => {
    const lamp = lights.find((light) => base.devices.filter((device) => device.controls.includes(light)).length === 1)!;
    const sw = base.devices.find((device) => device.controls.includes(lamp))!;
    const only = change(base, sw.id, { controls: [] });

    // Same result in either order: the switch may already command the lamp or not.
    for (const doc of [join(join(only, dry[0], sw.id)!, sw.id, lamp)!, join(change(base, sw.id, { controls: [lamp] }), dry[0], sw.id)!]) {
      const project = designProject(doc);
      expect(project.dead.size).toBe(0);
      expect(project.lost).toEqual([]);
      expect(circuitOf(project, lamp)).toBe(circuitOf(project, dry[0]));
      expect(project.conduits.some((conduit) => conduit.a === dry[0] && conduit.b === sw.id)).toBe(true);
      const last = project.conduits.find((conduit) => conduit.a === sw.id && conduit.b === lamp)!;
      expect(last.wires.map((run) => run.role).sort()).toEqual(['earth', 'neutral', 'switched']);
      connected(doc, project);
      const back = designProject(change(doc, sw.id, { feed: 'auto', from: '' }));
      expect(back.dead.size).toBe(0);
      expect(circuitOf(back, lamp)!.kind).toBe('lighting');
    }
  });

  it('every outlet gets phase, neutral and earth by default', () => {
    for (const id of outlets) {
      const into = plain.conduits.filter((conduit) => conduit.a === id || conduit.b === id).flatMap((conduit) => conduit.wires.filter((run) => run.circuit === circuitOf(plain, id)!.id).map((run) => run.role));
      expect(into, id).toEqual(expect.arrayContaining(['phase', 'neutral', 'earth']));
    }
  });

  it('earth can be left out of the house, of the lamps or of one point, and put back in one', () => {
    const roles = (doc: HouseDoc): (id: string) => boolean => {
      const project = designProject(doc);
      connected(doc, project);

      return (id) => wiringNets(doc, circuitOf(project, id)!).some((net) => net.role === 'earth' && net.points.includes(id));
    };
    const rule = (earth: HouseDoc['settings']['earth']): HouseDoc => ({ ...base, settings: { ...base.settings, earth } });
    const none = designProject(rule('none'));
    expect(none.conduits.flatMap((conduit) => conduit.wires).some((run) => run.role === 'earth')).toBe(false);
    expect(none.materials.some((material) => /verde/.test(material.item))).toBe(false);
    expect(none.checks.filter((check) => /sem terra/.test(check.text))).toHaveLength(1);
    const power = roles(rule('power'));
    expect([power(lights[0]), power(dry[0]), power(shower)]).toEqual([false, true, true]);
    const one = roles(change(base, dry[0], { wires: { earth: false } }));
    expect([one(dry[0]), one(dry[1])]).toEqual([false, true]);
    const back = roles(change(rule('none'), dry[0], { wires: { earth: true } }));
    expect([back(dry[0]), back(dry[1])]).toEqual([true, false]);
  });

  it('phase and neutral can be left out too, the check says so, and a switch can get a neutral', () => {
    const cut = designProject(change(base, dry[0], { wires: { neutral: false } }));
    expect(cut.checks.some((check) => check.target === dry[0] && /sem neutro/.test(check.text))).toBe(true);
    const sw = base.devices.find((device) => device.kind === 'switch')!.id;
    const smart = readHouse(JSON.parse(JSON.stringify(change(base, sw, { wires: { neutral: true } }))));
    const project = designProject(smart);
    expect(project.circuits.some((circuit) => wiringNets(smart, circuit).some((net) => net.role === 'neutral' && net.points.includes(sw)))).toBe(true);
    connected(smart, project);
  });

  it('conduits and appliances never share a name', () => {
    const ids = new Set(base.devices.map((device) => device.id));
    expect(plain.conduits.some((conduit) => ids.has(conduit.id))).toBe(false);
  });
});
