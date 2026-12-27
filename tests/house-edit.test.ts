import { describe, expect, it } from 'vitest';
import { addWall, moveCorner, moveWall, nearestWall, placeDevice, placeOpening, removeItems, snapCorner } from '../src/house/edit';
import { designProject } from '../src/house/electrical';
import { devicePoint, emptyHouse, newDevice, wallLength, type HouseDoc } from '../src/house/model';
import { wallBays } from '../src/house/elevation';
import { detectRooms } from '../src/house/rooms';
import { sampleHouse } from '../src/house/samples';

function box(): HouseDoc {
  let doc = emptyHouse();
  doc = addWall(doc, 0, 0, 400, 0);
  doc = addWall(doc, 400, 0, 400, 300);
  doc = addWall(doc, 400, 300, 0, 300);

  return addWall(doc, 0, 300, 0, 0);
}

describe('plan editing', () => {
  it('a drawn rectangle is one room with the inner area', () => {
    const rooms = detectRooms(box());
    expect(rooms).toHaveLength(1);
    expect(rooms[0].area).toBeCloseTo(3.85 * 2.85, 3);
  });

  it('moving a corner keeps the room closed', () => {
    const doc = moveCorner(box(), 400, 300, 500, 300);
    expect(detectRooms(doc)).toHaveLength(1);
    expect(detectRooms(doc)[0].area).toBeGreaterThan(11.5);
  });

  it('pushing a wall drags its neighbours and keeps every room of the sample', () => {
    const doc = moveWall(box(), 'P2', 100, 37);
    expect(detectRooms(doc)[0].area).toBeCloseTo(4.85 * 2.85, 3);
    const sample = sampleHouse();
    const count = detectRooms(sample).length;

    for (const wall of sample.walls) {
      expect(detectRooms(moveWall(sample, wall.id, 20, 20)), wall.id).toHaveLength(count);
    }
  });

  it('refuses to collapse a wall', () => {
    const doc = box();
    expect(moveCorner(doc, 400, 0, 0, 0)).toBe(doc);
  });

  it('snaps to corners, to right angles and to the axis of a wall', () => {
    const doc = box();
    expect(snapCorner(doc, 396, 5, 15)).toEqual([400, 0]);
    expect(snapCorner(emptyHouse(), 303, 12, 15, [0, 0])).toEqual([305, 0]);
    expect(snapCorner(doc, 201, 9, 15)).toEqual([200, 0]);
  });

  it('puts the device on the face where the pointer is', () => {
    const doc = box();
    const above = placeDevice(doc, newDevice('outlet', { id: 'T1' }), 200, 20)!;
    const below = placeDevice(doc, newDevice('outlet', { id: 'T1' }), 200, -20)!;
    expect(devicePoint(doc, above)[1]).toBeCloseTo(7.5);
    expect(devicePoint(doc, below)[1]).toBeCloseTo(-7.5);
    expect(nearestWall(doc.walls, 200, 20)!.distance).toBeCloseTo(20);
    expect(placeDevice(doc, newDevice('outlet', { id: 'T1' }), 200, 150)).toBeNull();
  });

  it('keeps openings inside the wall', () => {
    const doc = box();
    const opening = placeOpening(doc, { id: 'A1', wall: '', kind: 'door', at: 0, width: 80, height: 210, sill: 0 }, 5, 3)!;
    expect(opening.at).toBeGreaterThanOrEqual(opening.width / 2);
    const shorter = moveCorner({ ...doc, openings: [{ ...opening, wall: 'P1', at: 350 }] }, 400, 0, 200, 0);
    expect(shorter.openings[0].at + 40).toBeLessThanOrEqual(wallLength(shorter.walls[0]));
  });

  it('removing a wall takes its points along and the project still builds', () => {
    const doc = sampleHouse();

    for (const wall of doc.walls) {
      const after = removeItems(doc, new Set([wall.id]));
      expect(after.devices.some((device) => device.wall === wall.id)).toBe(false);
      expect(() => designProject(after)).not.toThrow();
    }

    const light = doc.devices.find((device) => device.kind === 'light')!;
    expect(removeItems(doc, new Set([light.id])).devices.some((device) => device.controls.includes(light.id))).toBe(false);
  });
});

describe('wall seen from the room', () => {
  it('starts and ends at the inner corners', () => {
    const doc = box();
    const inner = placeDevice(doc, newDevice('outlet', { id: 'T1' }), 200, 20)!.side;
    expect(wallBays(doc, doc.walls[0], inner)).toEqual([{ from: 7.5, to: 392.5 }]);
    expect(wallBays(doc, doc.walls[0], inner === 1 ? -1 : 1)).toEqual([{ from: 0, to: 400 }]);
  });

  it('a wall shared by two rooms has two stretches on one side only', () => {
    const doc = addWall(box(), 150, 0, 150, 300);
    const inner = placeDevice(doc, newDevice('outlet', { id: 'T1' }), 200, 20)!.side;
    expect(wallBays(doc, doc.walls[0], inner)).toEqual([{ from: 7.5, to: 142.5 }, { from: 157.5, to: 392.5 }]);
  });

  it('every cut of the sample falls inside a stretch', () => {
    const doc = sampleHouse();

    for (const cut of designProject(doc).cuts) {
      const at = (cut.from + cut.to) / 2;
      const bays = wallBays(doc, doc.walls.find((wall) => wall.id === cut.wall)!, cut.side);
      expect(bays.some((bay) => at >= bay.from && at <= bay.to), `${cut.device} ${cut.wall} ${at}`).toBe(true);
    }
  });
});
