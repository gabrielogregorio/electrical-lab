import { describe, expect, it } from 'vitest';
import { removeItems } from '../src/house/edit';
import { designProject } from '../src/house/electrical';
import { removeFloor } from '../src/house/floors';
import { daylight, defaultLook, faceKey, readLook, sunAt, sunHours, sunVector } from '../src/house/look';
import { readHouse, wallLength } from '../src/house/model';
import { sampleHouse, sampleStudio, sampleThreeFloors, sampleTwoFloors } from '../src/house/samples';
import { footprint, itemRect, largestRects, lean, makeGrid, outline, roofHeight, slopes, tiles, wallFaces, type Rect } from '../src/house/shell';

const samples = { sampleHouse, sampleTwoFloors, sampleStudio, sampleThreeFloors };
const area = (r: Rect): number => (r[2] - r[0]) * (r[3] - r[1]);
const el = (): ReturnType<typeof makeGrid> => {
  const has = (x: number, y: number): boolean => x > 0 && x < 1000 && y > 0 && y < 900 && !(x > 600 && y > 400);

  return makeGrid([{ xs: [0, 600, 1000], ys: [0, 400, 900] }], has);
};

describe('sun', () => {
  const sun = { ...defaultLook().sun, latitude: -23.44 };

  it('stands overhead at noon of the December solstice on the tropic', () => {
    expect(sunAt({ ...sun, month: 12, day: 21, hour: 12 }).altitude).toBeGreaterThan(89);
  });

  it('is 43 degrees high to the north at noon of the June solstice', () => {
    const p = sunAt({ ...sun, month: 6, day: 21, hour: 12 });
    expect(p.altitude).toBeCloseTo(43.1, 0);
    expect(Math.min(p.azimuth, 360 - p.azimuth)).toBeLessThan(0.5);
  });

  it('rises in the east and sets in the west, twelve hours apart at the equinox', () => {
    const e = { ...sun, month: 3, day: 21 };
    const [rise, set] = daylight(e);
    expect(set - rise).toBeCloseTo(12, 1);
    expect(sunAt(e, 6.2).azimuth).toBeCloseTo(90, -1);
    expect(sunAt(e, 17.8).azimuth).toBeCloseTo(270, -1);
  });

  it('turns with the north of the plan', () => {
    const [x, y] = sunVector({ ...sun, month: 6, day: 21, hour: 12, north: 90 });
    expect(x).toBeGreaterThan(0.7);
    expect(Math.abs(y)).toBeLessThan(0.01);
  });

  it('gives the north wall far more winter sun than the south one', () => {
    const w = { ...sun, month: 6, day: 21 };
    expect(sunHours(w, 0, -1)).toBeGreaterThan(9);
    expect(sunHours(w, 0, 1)).toBe(0);
  });
});

describe('shell', () => {
  it.each(Object.entries(samples))('%s: the covered area holds every room and fits the walls', (_n, make) => {
    const doc = make();
    const { rooms } = designProject(doc);

    doc.floors.forEach((_, floor) => {
      const cover = footprint(doc, rooms, floor);
      const g = makeGrid([cover], cover.has);
      const covered = tiles(g).reduce((s, r) => s + area(r), 0) / 1e4;
      const inner = rooms.filter((r) => r.floor === floor && r.use !== 'externo').reduce((s, r) => s + r.area, 0);
      expect(covered).toBeGreaterThan(inner);
      expect(covered).toBeLessThan(inner * 1.45);
      // Every point of the roof is under one of its rectangles.
      const big = largestRects(g);
      tiles(g).filter((r) => Math.min(r[2] - r[0], r[3] - r[1]) > 20).forEach((r) => {
        const [x, y] = [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
        expect(big.some((q) => x > q[0] && x < q[2] && y > q[1] && y < q[3])).toBe(true);
      });
    });
  });

  it.each(Object.entries(samples))('%s: wall faces do not overlap and stay on their wall', (_n, make) => {
    const doc = make();
    const faces = wallFaces(doc, designProject(doc).rooms);
    const outdoors = faces.filter((f) => !f.room);
    expect(outdoors.length).toBeGreaterThan(3);

    for (const f of faces) {
      expect(f.from).toBeGreaterThan(-1);
      expect(f.to).toBeLessThan(wallLength(f.wall) + 1);
      const others = faces.filter((q) => q !== f && q.wall === f.wall && q.side === f.side);
      expect(others.every((q) => q.to <= f.from + 1 || q.from >= f.to - 1), f.key).toBe(true);
    }
  });

  it('an L has two largest rectangles, six sides and the right area', () => {
    const g = el();
    expect(largestRects(g)).toHaveLength(2);
    expect(outline(g)).toHaveLength(6);
    expect(tiles(g).reduce((s, r) => s + area(r), 0)).toBe(1000 * 400 + 600 * 500);
  });

  it('a hip roof is as high as the distance to the nearest wall', () => {
    const roof = { ...defaultLook().roof, pitch: 50 };
    const rects = largestRects(el());
    expect(roofHeight(rects, roof, 100, 300)).toBeCloseTo(50);
    expect(roofHeight(rects, roof, 0, 300)).toBeCloseTo(0);
    expect(roofHeight(rects, roof, 800, 200)).toBeCloseTo(100);
    // On the valley both wings agree.
    expect(roofHeight(rects, roof, 300, 600)).toBeCloseTo(150);
  });

  it('slopes agree with the height used for the gables, and the eaves hang below the wall', () => {
    for (const kind of ['quatro', 'duas', 'uma'] as const) {
      const roof = { ...defaultLook().roof, kind, eave: 60, pitch: 40 };
      const r: Rect = [0, 0, 1000, 600];
      const points = slopes(r, [r], roof).flat();
      expect(Math.min(...points.map((p) => p[2]))).toBeCloseTo(-24);
      expect(Math.max(...points.map((p) => p[2]))).toBeCloseTo(kind === 'uma' ? 424 : 120);
      points.filter(([x, y]) => x >= 0 && x <= 1000 && y >= 0 && y <= 600).forEach(([x, y, h]) => expect(roofHeight([r], roof, x, y)).toBeCloseTo(h));
    }
  });
});

describe('look in the file', () => {
  it('old files get the default and bad values are replaced', () => {
    const { look: _, ...old } = sampleHouse();
    expect(readHouse(JSON.parse(JSON.stringify(old))).look).toEqual(defaultLook());
    const odd = readLook({ facade: { kind: 'ouro', color: 'red' }, roof: { kind: 'quatro', pitch: 9e9, tile: 1 }, sun: { month: 2, day: 31, hour: 'x' }, walls: { 'P1|1|': { kind: 'tijolo', color: '#112233' } } });
    expect(odd.facade).toEqual(defaultLook().facade);
    expect(odd.roof.pitch).toBe(100);
    expect(odd.sun.day).toBe(28);
    expect(odd.sun.hour).toBe(defaultLook().sun.hour);
    expect(odd.walls['P1|1|'].kind).toBe('tijolo');
  });

  it('survives saving and loading', () => {
    const doc = sampleTwoFloors();
    const next = { ...doc, look: { ...doc.look, walls: { [faceKey('P1', 1, '')]: { kind: 'pedra', color: '#a59c8c' } } }, items: doc.items.map((i) => ({ ...i, color: '#112233' })) };
    const back = readHouse(JSON.parse(JSON.stringify(next)));
    expect(back.look).toEqual(next.look);
    expect(back.items[0].color).toBe('#112233');
  });

  it('erasing a wall or a floor forgets its paint and keeps the rest', () => {
    const doc = sampleTwoFloors();
    const up = doc.walls.find((w) => w.floor === 1)!;
    const down = doc.walls.find((w) => w.floor === 0)!;
    const f = { kind: 'tinta', color: '#112233' };
    const painted = { ...doc, look: { ...doc.look, walls: { [faceKey(up.id, 1, '')]: f, [faceKey(down.id, 1, '')]: f } } };
    expect(Object.keys(removeItems(painted, new Set([up.id])).look.walls)).toEqual([faceKey(down.id, 1, '')]);
    expect(Object.keys(removeFloor(painted, 1).look.walls)).toEqual([faceKey(down.id, 1, '')]);
  });

  it('paint, sun and furniture colour never change the electrical project', () => {
    const doc = sampleTwoFloors();
    const next = { ...doc, look: { ...doc.look, sun: { ...doc.look.sun, hour: 3 }, facade: { kind: 'tijolo', color: '#b5644a' } } };
    expect(designProject(next)).toEqual(designProject(doc));
  });
});

describe('furniture against the wall', () => {
  it('closes a small gap and turns a picture away from the wall', () => {
    const doc = sampleHouse();
    const w = doc.walls.find((q) => q.y1 === q.y2)!;
    const x = (w.x1 + w.x2) / 2;
    const sofa = lean({ type: 'sofa', x, y: w.y1 + w.thick / 2 + 45 + 10, turn: 0 }, [w]);
    expect(itemRect(sofa)[1]).toBeCloseTo(w.y1 + w.thick / 2);
    const far = { type: 'sofa', x, y: w.y1 + 250, turn: 0 };
    expect(lean(far, [w])).toEqual(far);
    expect(lean({ type: 'quadro', x, y: w.y1 + 20, turn: 90 }, [w]).turn).toBe(0);
    expect(lean({ type: 'quadro', x, y: w.y1 - 20, turn: 90 }, [w]).turn).toBe(180);
  });
});
