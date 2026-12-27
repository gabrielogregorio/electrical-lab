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

const change = (doc: HouseDoc, id: string, next: Partial<Device>): HouseDoc => ({ ...doc, devices: doc.devices.map((d) => (d.id === id ? { ...d, ...next } : d)) });
const circuitOf = (p: Project, id: string): Project['circuits'][number] | undefined => p.circuits.find((c) => c.devices.includes(id));

/** Every point of every net has to be joined by conduits that carry it. */
function connected(doc: HouseDoc, p: Project): void {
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

      net.points.forEach((id) => expect(seen.has(id), `${c.id} ${net.role} ${id}`).toBe(true));
    }
  }
}

const base = sampleHouse();
const plain = designProject(base);
const outlets = base.devices.filter((d) => d.kind === 'outlet').map((d) => d.id);
const lights = base.devices.filter((d) => d.kind === 'light').map((d) => d.id);
const shower = base.devices.find((d) => d.kind === 'appliance' && /Chuveiro/.test(d.name))!.id;
const dry = outlets.filter((id) => circuitOf(plain, id)!.kind === 'outlets');

describe('where a point takes its power from', () => {
  it('any outlet can be pulled from any other point, and the conduit really comes from there', () => {
    for (const from of [...outlets.slice(1), ...lights, ...base.devices.filter((d) => d.kind === 'board' || d.kind === 'switch').map((d) => d.id)]) {
      const doc = change(base, outlets[0], { feed: 'path', from });
      const p = designProject(doc);
      const into = p.conduits.filter((e) => e.a === from && e.b === outlets[0]);
      expect(into.length, from).toBeGreaterThan(0);
      expect(p.lost).toEqual([]);
      expect(circuitOf(p, outlets[0])!.kind).toBe(circuitOf(plain, outlets[0])!.kind);
      connected(doc, p);
    }
  });

  it('a loose point leaves the calculation, the cuts and the shopping list', () => {
    const p = designProject(change(base, dry[0], { feed: 'off' }));
    expect(circuitOf(p, dry[0])).toBeUndefined();
    expect(p.conduits.some((e) => e.a === dry[0] || e.b === dry[0])).toBe(false);
    expect(p.cuts.some((c) => c.device === dry[0])).toBe(false);
    const boxes = (q: Project): number => q.materials.find((m) => m.item === 'Caixa 4x2 de embutir')!.quantity;
    expect(boxes(p)).toBe(boxes(plain) - 1);
    expect(p.checks.some((c) => c.target === dry[0] && c.level === 'warning')).toBe(true);
  });

  it('a chain dies with its source, and a loop never reaches the board', () => {
    let doc = change(change(base, dry[0], { feed: 'off' }), dry[1], { feed: 'splice', from: dry[0] });
    expect([...designProject(doc).dead.keys()].sort()).toEqual([dry[0], dry[1]].sort());
    doc = change(change(base, dry[0], { feed: 'path', from: dry[1] }), dry[1], { feed: 'path', from: dry[0] });
    const p = designProject(doc);
    expect(p.dead.size).toBe(2);
    expect(p.checks.filter((c) => c.level === 'error' && /sem energia/.test(c.text))).toHaveLength(2);
    expect(loops(change(base, dry[0], { feed: 'path', from: dry[1] }).devices, dry[1], dry[0])).toBe(true);
    expect(loops(base.devices, dry[1], dry[0])).toBe(false);
  });

  it('a lamp hung on its own switch keeps its own circuit, through that switch', () => {
    const lamp = lights.find((l) => base.devices.some((d) => d.kind === 'switch' && d.controls.length === 1 && d.controls[0] === l))!;
    const sw = base.devices.find((d) => d.kind === 'switch' && d.controls[0] === lamp)!;
    const doc = change(base, lamp, { feed: 'splice', from: sw.id });
    const p = designProject(doc);
    expect(p.dead.size).toBe(0);
    expect(circuitOf(p, lamp)!.kind).toBe('lighting');
    connected(doc, p);
  });
});

describe('splices', () => {
  it('a lamp on an outlet circuit keeps its switch working', () => {
    const doc = change(base, lights[0], { feed: 'splice', from: dry[0] });
    const p = designProject(doc);
    const c = circuitOf(p, lights[0])!;
    expect(c).toBe(circuitOf(p, dry[0]));
    expect(c.spliced).toEqual([lights[0]]);
    expect(wiringNets(doc, c).some((n) => n.role === 'switched' && n.points.includes(lights[0]))).toBe(true);
    expect(p.checks.some((q) => q.target === lights[0] && /luz e tomada/.test(q.text))).toBe(true);
    connected(doc, p);
  });

  it('a shower on an outlet keeps the thin cable, is reported and gets 127 V', () => {
    const doc = change(base, shower, { feed: 'splice', from: dry[0] });
    const p = designProject(doc);
    const [before, after] = [circuitOf(plain, dry[0])!, circuitOf(p, dry[0])!];
    expect(after.sizing!.breaker).toBe(before.sizing!.breaker);
    expect(after.sizing!.current).toBeGreaterThan(after.sizing!.breaker);
    expect(after.faults.some((f) => /precisaria de cabo/.test(f))).toBe(true);
    expect(after.given[shower]).toBe(127);
    // A third of the power: (127 / 220)².
    expect(p.loads.get(shower)! / base.devices.find((d) => d.id === shower)!.watts).toBeCloseTo(1 / 3, 2);
    expect(p.checks.filter((c) => c.target === shower && c.level === 'error').length).toBeGreaterThanOrEqual(2);
    expect(usage(doc, p).alerts.some((a) => /Ele desarma/.test(a.text))).toBe(true);
  });

  it('an outlet on the shower circuit would get 220 V', () => {
    const p = designProject(change(base, dry[0], { feed: 'splice', from: shower }));
    expect(p.checks.some((c) => c.level === 'error' && c.target === dry[0] && /220 V e é de 127 V/.test(c.text))).toBe(true);
  });

  it('erasing the source leaves a path automatic and a splice loose', () => {
    const doc = change(change(base, dry[1], { feed: 'splice', from: dry[0] }), lights[0], { feed: 'path', from: dry[0] });
    const left = removeItems(doc, new Set([dry[0]]));
    expect(left.devices.find((d) => d.id === dry[1])).toMatchObject({ feed: 'off', from: '' });
    expect(left.devices.find((d) => d.id === lights[0])).toMatchObject({ feed: 'auto', from: '' });
  });

  it('a source on another floor survives edits and dies when it is erased', () => {
    const two = sampleTwoFloors();
    const up = two.devices.find((d) => d.floor === 1 && d.kind === 'outlet')!.id;
    const down = two.devices.find((d) => d.floor === 0 && d.kind === 'outlet')!.id;
    const doc = change(two, up, { feed: 'path', from: down });
    expect(withFloor(doc, 1, onFloor(doc, 1)).devices.find((d) => d.id === up)!.from).toBe(down);
    expect(withFloor(doc, 0, removeItems(onFloor(doc, 0), new Set([down]))).devices.find((d) => d.id === up)!.feed).toBe('auto');
    expect(designProject(doc).conduits.some((e) => e.via === 'riser' && [e.a, e.b].sort().join() === [up, down].sort().join())).toBe(true);
  });
});

describe('outlets off the wall', () => {
  it('floor and ceiling outlets get power, cuts reach the floor and the file keeps the place', () => {
    for (const place of ['floor', 'ceiling'] as const) {
      const doc = { ...base, devices: base.devices.map((d) => (d.id === dry[0] ? setPlace(base, d, place) : d)) };
      const p = designProject(doc);
      const d = doc.devices.find((q) => q.id === dry[0])!;
      expect(d.height).toBe(place === 'floor' ? 0 : base.settings.ceiling);
      expect(p.lost).toEqual([]);
      expect(p.roomOf.get(d.id)).toEqual(plain.roomOf.get(d.id));
      const mine = p.conduits.filter((e) => e.a === d.id || e.b === d.id);
      expect(mine.length).toBeGreaterThan(0);
      expect(mine.every((e) => e.via === place)).toBe(true);
      connected(doc, p);

      if (place === 'floor') {
        const other = mine.map((e) => (e.a === d.id ? e.b : e.a)).find((id) => doc.devices.find((q) => q.id === id)!.wall)!;
        expect(p.cuts.some((c) => c.device === other && c.kind === 'vertical' && c.low === 0)).toBe(true);
      }

      expect(p.materials.some((m) => m.item.includes(place === 'floor' ? 'Caixa de piso' : 'octogonal'))).toBe(true);
      expect(designProject(readHouse(JSON.parse(JSON.stringify(doc)))).materials).toEqual(p.materials);
      const back = setPlace(doc, d, 'wall', 110);
      expect(back).toMatchObject({ place: 'wall', height: 110 });
      expect(back.wall).not.toBe('');
    }
  });
});

describe('free editing', () => {
  it('moving everything changes no measure and no calculation', () => {
    const all = new Set([base.walls, base.openings, base.rooms, base.devices, base.items].flat().map((q) => q.id));
    const doc = moveMany(base, all, 135, -40);
    const p = designProject(doc);
    expect(p.rooms.map((r) => r.area.toFixed(4))).toEqual(plain.rooms.map((r) => r.area.toFixed(4)));
    expect(p.materials).toEqual(plain.materials);
  });

  it('duplicating the whole floor copies all but the board, with links between the copies', () => {
    const all = new Set([base.walls, base.openings, base.rooms, base.devices, base.items].flat().map((q) => q.id));
    const { doc, ids } = duplicate(base, all, 2000, 0);
    expect(doc.walls).toHaveLength(base.walls.length * 2);
    expect(doc.devices).toHaveLength(base.devices.length * 2 - 1);
    expect(new Set([doc.walls, doc.openings, doc.rooms, doc.devices, doc.items].flat().map((q) => q.id)).size).toBe([doc.walls, doc.openings, doc.rooms, doc.devices, doc.items].flat().length);
    expect(detectRooms(doc)).toHaveLength(detectRooms(base).length * 2);
    doc.devices.filter((d) => ids.has(d.id) && d.kind === 'switch').forEach((d) => expect(d.controls.every((c) => ids.has(c))).toBe(true));
  });

  it('splitting any wall keeps rooms, points and openings where they were', () => {
    for (const w of base.walls) {
      const doc = splitWall(base, w.id);
      expect(doc.walls.length, w.id).toBe(base.walls.length + 1);
      expect(detectRooms(doc).map((r) => r.area.toFixed(1)).sort()).toEqual(detectRooms(base).map((r) => r.area.toFixed(1)).sort());

      for (const d of base.devices) {
        const [a, b] = [devicePoint(base, d), devicePoint(doc, doc.devices.find((q) => q.id === d.id)!)];
        expect(Math.hypot(a[0] - b[0], a[1] - b[1]), d.id).toBeLessThan(2);
      }
    }
  });

  it('length typed by hand holds the start and drags the corner', () => {
    const w = base.walls[0];
    const angle = (Math.atan2(w.y2 - w.y1, w.x2 - w.x1) * 180) / Math.PI;
    const doc = reshapeWall(base, w.id, wallLength(w) + 80, angle);
    const next = doc.walls.find((q) => q.id === w.id)!;
    expect(wallLength(next)).toBeCloseTo(wallLength(w) + 80, 0);
    expect([next.x1, next.y1]).toEqual([w.x1, w.y1]);
    expect(designProject(doc).rooms.length).toBeGreaterThan(0);
  });
});

describe('layers', () => {
  it('new things are born in the layer in use, and removing it loses nothing', () => {
    const { doc, id } = addSheet(base, 'Reforma');
    const added = stamp(doc, { ...doc, devices: [...doc.devices, newDevice('light', { id: 'L99', x: 100, y: 100 })] }, id);
    expect(added.devices.filter((d) => d.sheet === id).map((d) => d.id)).toEqual(['L99']);
    const gone = removeSheet(added, id);
    expect(gone.devices).toHaveLength(added.devices.length);
    expect(gone.devices.every((d) => !d.sheet)).toBe(true);
  });

  it('hiding a wall hides what hangs on it, and neither hiding nor locking changes the project', () => {
    const { doc, id } = addSheet(base);
    const wall = base.devices.find((d) => d.wall)!.wall;
    const off = { ...assign(doc, new Set([wall]), id) };
    off.sheets = off.sheets.map((s) => (s.id === id ? { ...s, hidden: true, locked: true } : s));
    base.devices.filter((d) => d.wall === wall).forEach((d) => expect(hiddenIds(off).has(d.id)).toBe(true));
    expect([...lockedIds(off)]).toEqual([wall]);
    expect(designProject(off).materials).toEqual(plain.materials);
    expect(readHouse(JSON.parse(JSON.stringify(off))).sheets).toEqual(off.sheets);
  });

  it('splitting by kind twice makes the layers once', () => {
    const doc = sheetsByKind(sheetsByKind(base));
    expect(doc.sheets.map((s) => s.name)).toEqual(['Principal', 'Elétrica', 'Móveis e aparelhos']);
  });
});

it('problems point out loose points, splices and unplugged gadgets', () => {
  const tv = { ...newItem(base, [], Object.keys({ tv: 0 })[0], 200, 200), plug: '' };
  const doc = change(change({ ...base, items: [tv] }, dry[0], { feed: 'off' }), dry[1], { feed: 'splice', from: shower });
  const list = findProblems(doc, designProject(doc));
  expect(list.filter((q) => q.kind === 'orphan').map((q) => q.target).sort()).toEqual([dry[0], tv.id].sort());
  expect(list.filter((q) => q.kind === 'splice').map((q) => q.target)).toEqual([dry[1]]);
  expect(list.some((q) => q.kind === 'error' && q.target === dry[1])).toBe(true);
  expect(findProblems(base, plain).filter((q) => q.kind !== 'warning')).toEqual([]);
});

describe('joining by hand', () => {
  it('from the board gets its own wires, from a point shares them, and a loop is refused', () => {
    const board = base.devices.find((d) => d.kind === 'board')!.id;
    let doc = join(base, dry[0], board)!;
    expect(doc.devices.find((d) => d.id === dry[0])).toMatchObject({ feed: 'path', from: board });
    doc = join(doc, dry[0], dry[1])!;
    const p = designProject(doc);
    expect(circuitOf(p, dry[1])).toBe(circuitOf(p, dry[0]));
    expect(join(doc, dry[1], dry[0])).toBeNull();
    expect(join(doc, dry[0], dry[0])).toBeNull();
  });

  it('two switches joined to one light make a three-way pair', () => {
    const lamp = lights.find((l) => base.devices.filter((d) => d.controls.includes(l)).length === 1)!;
    const other = base.devices.find((d) => d.kind === 'switch' && !d.controls.includes(lamp))!.id;
    const doc = join(base, lamp, other)!;
    const p = designProject(doc);
    const travellers = (h: HouseDoc, q: Project): number => q.circuits.flatMap((c) => wiringNets(h, c)).filter((n) => n.role === 'traveler').length;
    expect(travellers(doc, p)).toBe(travellers(base, plain) + 1);
    expect(p.materials.some((m) => /paralelo/.test(m.item))).toBe(true);
    connected(doc, p);
  });

  it('choosing what the circuit needs clears the faults', () => {
    const doc = change(base, shower, { feed: 'splice', from: dry[0] });
    const c = circuitOf(designProject(doc), shower)!;
    const fixed = { ...doc, overrides: { ...doc.overrides, circuits: { [c.key]: { section: c.needed!.section, breaker: c.needed!.breaker } } } };
    expect(circuitOf(designProject(fixed), shower)!.faults).toEqual([]);
  });

  it('every connection made by hand can be undone, and so can the runs the app chose', () => {
    const sw = base.devices.find((d) => d.kind === 'switch' && !d.controls.includes(lights[0]))!.id;

    for (const [a, b] of [[dry[0], dry[1]], [sw, lights[0]], [dry[0], shower]]) {
      const joined = join(base, a, b)!;
      expect(unjoin(joined, a, b)).not.toBeNull();
      expect(unjoin(joined, b, a)).toEqual(unjoin(joined, a, b));
    }

    expect(unjoin(base, dry[0], lights[1])).toBeNull();

    for (const e of plain.conduits) {
      const doc = unjoin(base, e.a, e.b, plain.conduits)!;
      const lost = base.devices.some((d, k) => d.controls.length > doc.devices[k].controls.length);
      // Either a switch stops commanding that light, or the far end goes dark.
      expect(lost || designProject(doc).dead.has(e.b), e.id).toBe(true);
    }
  });

  it('outlet to switch to lamp: the lamp lives on the wires of the outlet', () => {
    const lamp = lights.find((l) => base.devices.filter((d) => d.controls.includes(l)).length === 1)!;
    const sw = base.devices.find((d) => d.controls.includes(lamp))!;
    const only = change(base, sw.id, { controls: [] });

    // Same result in either order: the switch may already command the lamp or not.
    for (const doc of [join(join(only, dry[0], sw.id)!, sw.id, lamp)!, join(change(base, sw.id, { controls: [lamp] }), dry[0], sw.id)!]) {
      const p = designProject(doc);
      expect(p.dead.size).toBe(0);
      expect(p.lost).toEqual([]);
      expect(circuitOf(p, lamp)).toBe(circuitOf(p, dry[0]));
      expect(p.conduits.some((e) => e.a === dry[0] && e.b === sw.id)).toBe(true);
      const last = p.conduits.find((e) => e.a === sw.id && e.b === lamp)!;
      expect(last.wires.map((w) => w.role).sort()).toEqual(['earth', 'neutral', 'switched']);
      connected(doc, p);
      // Back on the board, the lamp gets its own circuit again.
      const back = designProject(change(doc, sw.id, { feed: 'auto', from: '' }));
      expect(back.dead.size).toBe(0);
      expect(circuitOf(back, lamp)!.kind).toBe('lighting');
    }
  });

  it('every outlet gets phase, neutral and earth by default', () => {
    for (const id of outlets) {
      const into = plain.conduits.filter((e) => e.a === id || e.b === id).flatMap((e) => e.wires.filter((w) => w.circuit === circuitOf(plain, id)!.id).map((w) => w.role));
      expect(into, id).toEqual(expect.arrayContaining(['phase', 'neutral', 'earth']));
    }
  });

  it('earth can be left out of the house, of the lamps or of one point, and put back in one', () => {
    const roles = (doc: HouseDoc): (id: string) => boolean => {
      const p = designProject(doc);
      connected(doc, p);

      return (id) => wiringNets(doc, circuitOf(p, id)!).some((n) => n.role === 'earth' && n.points.includes(id));
    };
    const rule = (earth: HouseDoc['settings']['earth']): HouseDoc => ({ ...base, settings: { ...base.settings, earth } });
    const none = designProject(rule('none'));
    expect(none.conduits.flatMap((e) => e.wires).some((w) => w.role === 'earth')).toBe(false);
    expect(none.materials.some((m) => /verde/.test(m.item))).toBe(false);
    expect(none.checks.filter((c) => /sem terra/.test(c.text))).toHaveLength(1);
    const power = roles(rule('power'));
    expect([power(lights[0]), power(dry[0]), power(shower)]).toEqual([false, true, true]);
    const one = roles(change(base, dry[0], { wires: { earth: false } }));
    expect([one(dry[0]), one(dry[1])]).toEqual([false, true]);
    const back = roles(change(rule('none'), dry[0], { wires: { earth: true } }));
    expect([back(dry[0]), back(dry[1])]).toEqual([true, false]);
  });

  it('phase and neutral can be left out too, the check says so, and a switch can get a neutral', () => {
    const cut = designProject(change(base, dry[0], { wires: { neutral: false } }));
    expect(cut.checks.some((c) => c.target === dry[0] && /sem neutro/.test(c.text))).toBe(true);
    const sw = base.devices.find((d) => d.kind === 'switch')!.id;
    const smart = readHouse(JSON.parse(JSON.stringify(change(base, sw, { wires: { neutral: true } }))));
    const p = designProject(smart);
    expect(p.circuits.some((c) => wiringNets(smart, c).some((n) => n.role === 'neutral' && n.points.includes(sw)))).toBe(true);
    connected(smart, p);
  });

  it('conduits and appliances never share a name', () => {
    const ids = new Set(base.devices.map((d) => d.id));
    expect(plain.conduits.some((e) => ids.has(e.id))).toBe(false);
  });
});
