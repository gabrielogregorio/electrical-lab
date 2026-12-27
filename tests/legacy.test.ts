import { describe, expect, it } from 'vitest';
import { designProject } from '../src/house/electrical';
import { BOARDS, FINISHES, KINDS, ROLES, USES } from '../src/house/legacy';
import { readHouse } from '../src/house/model';
import { sampleHouse, sampleThreeFloors, sampleTwoFloors } from '../src/house/samples';

const back = (names: Record<string, string>): Map<string, string> => new Map(Object.entries(names).map(([old, now]) => [now, old]));
const [roles, uses, kinds, finishes] = [ROLES, USES, KINDS, FINISHES].map(back);

/** The same house as an older version wrote it. */
function aged(doc: ReturnType<typeof sampleHouse>): unknown {
  const old = JSON.parse(JSON.stringify(doc)) as ReturnType<typeof sampleHouse>;
  const rename = <T extends string>(names: Map<string, string>, value: T): T => (names.get(value) ?? value) as T;
  old.rooms.forEach((r) => {
    r.use = rename(uses, r.use);
  });
  old.items.forEach((i) => {
    i.type = rename(kinds, i.type);
  });
  old.devices.forEach((d) => {
    d.wires = d.wires && Object.fromEntries(Object.entries(d.wires).map(([role, on]) => [rename(roles, role), on]));
  });
  old.look.facade.kind = rename(finishes, old.look.facade.kind);
  old.look.roof.kind = rename(finishes, old.look.roof.kind);
  old.look.ground.kind = rename(finishes, old.look.ground.kind);

  return old;
}

describe('files from before the names moved to English', () => {
  it.each([['one floor', sampleHouse], ['two floors', sampleTwoFloors], ['three floors', sampleThreeFloors]])('open the same: %s', (_, build) => {
    const doc = build();
    doc.devices[1].wires = { phase: true, neutral: true, earth: false };
    const old = aged(doc);
    expect(old).not.toEqual(JSON.parse(JSON.stringify(doc)));
    const opened = readHouse(old);
    expect(JSON.parse(JSON.stringify(opened))).toEqual(JSON.parse(JSON.stringify(readHouse(JSON.parse(JSON.stringify(doc))))));
    expect(designProject(opened).materials).toEqual(designProject(doc).materials);
  });

  it('never maps two old names to one, nor touches a current name', () => {
    for (const names of [ROLES, USES, KINDS, FINISHES, BOARDS]) {
      expect(new Set(Object.values(names)).size).toBe(Object.keys(names).length);
      expect(Object.values(names).filter((now) => Object.hasOwn(names, now))).toEqual([]);
    }
  });
});
