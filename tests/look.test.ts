import { describe, expect, it } from 'vitest';
import { removeItems } from '../src/house/edit';
import { designProject } from '../src/house/electrical';
import { removeFloor } from '../src/house/floors';
import { daylight, defaultLook, faceKey, readLook, sunAt, sunHours, sunVector } from '../src/house/look';
import { readHouse, wallLength } from '../src/house/model';
import { sampleHouse, sampleStudio, sampleThreeFloors, sampleTwoFloors } from '../src/house/samples';
import { footprint, itemRect, largestRects, lean, makeGrid, outline, roofHeight, slopes, tiles, wallFaces, type Rect } from '../src/house/shell';

const samples = { sampleHouse, sampleTwoFloors, sampleStudio, sampleThreeFloors };
const area = (rect: Rect): number => (rect[2] - rect[0]) * (rect[3] - rect[1]);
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
    const point = sunAt({ ...sun, month: 6, day: 21, hour: 12 });
    expect(point.altitude).toBeCloseTo(43.1, 0);
    expect(Math.min(point.azimuth, 360 - point.azimuth)).toBeLessThan(0.5);
  });

  it('rises in the east and sets in the west, twelve hours apart at the equinox', () => {
    const entry = { ...sun, month: 3, day: 21 };
    const [rise, set] = daylight(entry);
    expect(set - rise).toBeCloseTo(12, 1);
    expect(sunAt(entry, 6.2).azimuth).toBeCloseTo(90, -1);
    expect(sunAt(entry, 17.8).azimuth).toBeCloseTo(270, -1);
  });

  it('turns with the north of the plan', () => {
    const [x, y] = sunVector({ ...sun, month: 6, day: 21, hour: 12, north: 90 });
    expect(x).toBeGreaterThan(0.7);
    expect(Math.abs(y)).toBeLessThan(0.01);
  });

  it('gives the north wall far more winter sun than the south one', () => {
    const word = { ...sun, month: 6, day: 21 };
    expect(sunHours(word, 0, -1)).toBeGreaterThan(9);
    expect(sunHours(word, 0, 1)).toBe(0);
  });
});

describe('shell', () => {
  it.each(Object.entries(samples))('%s: the covered area holds every room and fits the walls', (_n, make) => {
    const doc = make();
    const { rooms } = designProject(doc);

    doc.floors.forEach((_, floor) => {
      const cover = footprint(doc, rooms, floor);
      const grid = makeGrid([cover], cover.has);
      const covered = tiles(grid).reduce((total, rect) => total + area(rect), 0) / 1e4;
      const inner = rooms.filter((room) => room.floor === floor && room.use !== 'outdoor').reduce((total, room) => total + room.area, 0);
      expect(covered).toBeGreaterThan(inner);
      expect(covered).toBeLessThan(inner * 1.45);
      // Every point of the roof is under one of its rectangles.
      const big = largestRects(grid);
      tiles(grid).filter((rect) => Math.min(rect[2] - rect[0], rect[3] - rect[1]) > 20).forEach((otherRect) => {
        const [x, y] = [(otherRect[0] + otherRect[2]) / 2, (otherRect[1] + otherRect[3]) / 2];
        expect(big.some((rect) => x > rect[0] && x < rect[2] && y > rect[1] && y < rect[3])).toBe(true);
      });
    });
  });

  it.each(Object.entries(samples))('%s: wall faces do not overlap and stay on their wall', (_n, make) => {
    const doc = make();
    const faces = wallFaces(doc, designProject(doc).rooms);
    const outdoors = faces.filter((face) => !face.room);
    expect(outdoors.length).toBeGreaterThan(3);

    for (const otherFace of faces) {
      expect(otherFace.from).toBeGreaterThan(-1);
      expect(otherFace.to).toBeLessThan(wallLength(otherFace.wall) + 1);
      const others = faces.filter((face) => face !== otherFace && face.wall === otherFace.wall && face.side === otherFace.side);
      expect(others.every((face) => face.to <= otherFace.from + 1 || face.from >= otherFace.to - 1), otherFace.key).toBe(true);
    }
  });

  it('an L has two largest rectangles, six sides and the right area', () => {
    const grid = el();
    expect(largestRects(grid)).toHaveLength(2);
    expect(outline(grid)).toHaveLength(6);
    expect(tiles(grid).reduce((total, rect) => total + area(rect), 0)).toBe(1000 * 400 + 600 * 500);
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
    for (const kind of ['hip', 'gable', 'shed'] as const) {
      const roof = { ...defaultLook().roof, kind, eave: 60, pitch: 40 };
      const rect: Rect = [0, 0, 1000, 600];
      const points = slopes(rect, [rect], roof).flat();
      expect(Math.min(...points.map((vertex) => vertex[2]))).toBeCloseTo(-24);
      expect(Math.max(...points.map((vertex) => vertex[2]))).toBeCloseTo(kind === 'shed' ? 424 : 120);
      points.filter(([x, y]) => x >= 0 && x <= 1000 && y >= 0 && y <= 600).forEach(([x, y, height]) => expect(roofHeight([rect], roof, x, y)).toBeCloseTo(height));
    }
  });
});

describe('look in the file', () => {
  it('old files get the default and bad values are replaced', () => {
    const { look: _, ...old } = sampleHouse();
    expect(readHouse(JSON.parse(JSON.stringify(old))).look).toEqual(defaultLook());
    const odd = readLook({ facade: { kind: 'ouro', color: 'red' }, roof: { kind: 'hip', pitch: 9e9, tile: 1 }, sun: { month: 2, day: 31, hour: 'x' }, walls: { 'P1|1|': { kind: 'brick', color: '#112233' } } });
    expect(odd.facade).toEqual(defaultLook().facade);
    expect(odd.roof.pitch).toBe(100);
    expect(odd.sun.day).toBe(28);
    expect(odd.sun.hour).toBe(defaultLook().sun.hour);
    expect(odd.walls['P1|1|'].kind).toBe('brick');
  });

  it('survives saving and loading', () => {
    const doc = sampleTwoFloors();
    const next = { ...doc, look: { ...doc.look, walls: { [faceKey('P1', 1, '')]: { kind: 'stone', color: '#a59c8c' } } }, items: doc.items.map((item) => ({ ...item, color: '#112233' })) };
    const back = readHouse(JSON.parse(JSON.stringify(next)));
    expect(back.look).toEqual(next.look);
    expect(back.items[0].color).toBe('#112233');
  });

  it('erasing a wall or a floor forgets its paint and keeps the rest', () => {
    const doc = sampleTwoFloors();
    const up = doc.walls.find((wall) => wall.floor === 1)!;
    const down = doc.walls.find((wall) => wall.floor === 0)!;
    const file = { kind: 'paint', color: '#112233' };
    const painted = { ...doc, look: { ...doc.look, walls: { [faceKey(up.id, 1, '')]: file, [faceKey(down.id, 1, '')]: file } } };
    expect(Object.keys(removeItems(painted, new Set([up.id])).look.walls)).toEqual([faceKey(down.id, 1, '')]);
    expect(Object.keys(removeFloor(painted, 1).look.walls)).toEqual([faceKey(down.id, 1, '')]);
  });

  it('paint, sun and furniture colour never change the electrical project', () => {
    const doc = sampleTwoFloors();
    const next = { ...doc, look: { ...doc.look, sun: { ...doc.look.sun, hour: 3 }, facade: { kind: 'brick', color: '#b5644a' } } };
    expect(designProject(next)).toEqual(designProject(doc));
  });
});

describe('furniture against the wall', () => {
  it('closes a small gap and turns a picture away from the wall', () => {
    const doc = sampleHouse();
    const otherWall = doc.walls.find((wall) => wall.y1 === wall.y2)!;
    const x = (otherWall.x1 + otherWall.x2) / 2;
    const sofa = lean({ type: 'sofa', x, y: otherWall.y1 + otherWall.thick / 2 + 45 + 10, turn: 0 }, [otherWall]);
    expect(itemRect(sofa)[1]).toBeCloseTo(otherWall.y1 + otherWall.thick / 2);
    const far = { type: 'sofa', x, y: otherWall.y1 + 250, turn: 0 };
    expect(lean(far, [otherWall])).toEqual(far);
    expect(lean({ type: 'picture', x, y: otherWall.y1 + 20, turn: 90 }, [otherWall]).turn).toBe(0);
    expect(lean({ type: 'picture', x, y: otherWall.y1 - 20, turn: 90 }, [otherWall]).turn).toBe(180);
  });
});
