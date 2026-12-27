import { localMark, tr } from '../i18n';
import type { Project } from '../house/electrical';
import { onFloor } from '../house/floors';
import { wallBays } from '../house/elevation';
import { inside } from '../house/rooms';
import { wallLength, wallPoint, type HouseDoc } from '../house/model';
import { metres } from './Plan';

const CUT_NAMES = { vertical: tr('Vertical groove'), horizontal: tr('Horizontal groove'), box: tr('4x2 box'), board: tr('Panel') };

export function Elevation({ doc: house, project, wall: id, side, onWall, onSide }: { doc: HouseDoc; project: Project; wall: string; side: 1 | -1; onWall: (id: string) => void; onSide: (sign: 1 | -1) => void }): React.ReactNode {
  const wall = house.walls.find((otherWall) => otherWall.id === id) ?? house.walls[0];

  if (!wall) {
    return <p className="empty">{tr('Draw the walls on the Plan tab to see where to cut.')}</p>;
  }

  const doc = onFloor(house, wall.floor);
  const len = wallLength(wall);
  const ceiling = doc.settings.ceiling;
  const mine = project.cuts.filter((cut) => cut.wall === wall.id);
  const cuts = mine.filter((cut) => cut.side === side);
  const other = mine.length - cuts.length;
  // Side +1 looks back along the wall normal, so its left end is the end of the wall.
  const toX = (at: number): number => (side === 1 ? len - at : at);
  const xs = (from: number, to: number): [number, number] => [Math.min(toX(from), toX(to)), Math.abs(to - from)];
  const openings = doc.openings.filter((opening) => opening.wall === wall.id);
  const devices = doc.devices.filter((device) => device.wall === wall.id && device.side === side && device.kind !== 'light');
  const count = (wallId: string): number => project.cuts.filter((cut) => cut.wall === wallId).length;
  const bays = wallBays(doc, wall, side).map((bay) => {
    const [px, py] = wallPoint(wall, (bay.from + bay.to) / 2, side * (wall.thick / 2 + 5));
    const [left, width] = xs(bay.from, bay.to);

    return { left, width, right: left + width, name: project.rooms.find((room) => room.floor === wall.floor && inside(room.polygon, px, py))?.name ?? tr('Outer side') };
  }).sort((left, right) => left.left - right.left);
  const bayAt = (x: number): (typeof bays)[number] | undefined => bays.find((bay) => x >= bay.left - 0.5 && x <= bay.right + 0.5);
  // Positions along the floor, merged when they would print on top of each other.
  const marks = [...new Set(cuts.filter((cut) => cut.kind !== 'horizontal').map((cut) => Math.round(toX((cut.from + cut.to) / 2))))].sort((left, right) => left - right);

  return (
    <div className="elevation">
      <div className="run">
        <label>{tr('Wall')}
          <select value={wall.id} onChange={(event) => onWall(event.target.value)}>
            {house.walls.map((otherWall) => <option key={otherWall.id} value={otherWall.id}>{otherWall.id}, {house.floors.length > 1 ? `${house.floors[otherWall.floor]}, ` : ''}{metres(wallLength(otherWall))} m, {count(otherWall.id)} {count(otherWall.id) === 1 ? tr('cut') : tr('cuts')}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => onSide(side === 1 ? -1 : 1)}>{tr('See the other side')}{other > 0 ? ` (${other} ${other === 1 ? tr('cut') : tr('cuts')})` : ''}</button>
        <span className="hint">{tr('Measures in cm, from the left corner of the room and from the finished floor.')}</span>
      </div>
      {wall.structural && <p className="notice">{tr('Structural wall: don\'t cut it. Use surface trunking or move the points.')}</p>}
      <svg viewBox={`-60 -40 ${len + 110} ${ceiling + 110}`} role="img" aria-label={tr('Elevation of wall {0}', wall.id)}>
        <defs><pattern id="ehatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="#f6d9cd" /><path d="M0 0V5" stroke="#b4402a" strokeWidth="2" /></pattern></defs>
        <rect x="0" y="0" width={len} height={ceiling} fill="#979797" stroke="#3e3e3e" strokeWidth="2" />
        {bays.map((bay) => <g key={bay.left}><rect x={bay.left} y="0" width={bay.width} height={ceiling} fill="#f7f7f7" stroke="#3e3e3e" strokeWidth="1" /><path d={`M${bay.left} -14H${bay.right}M${bay.left} -19V-9M${bay.right} -19V-9`} stroke="#676767" /><text x={bay.left + bay.width / 2} y="-20" textAnchor="middle" className="dim">{bay.name} {Math.round(bay.width)}</text></g>)}
        {openings.map((opening) => {
          const [x, width] = xs(opening.at - opening.width / 2, opening.at + opening.width / 2);

          return <g key={opening.id}><rect x={x} y={ceiling - opening.sill - opening.height} width={width} height={opening.height} fill="#e1e1e1" stroke="#3e3e3e" strokeWidth="1.5" /><text x={x + width / 2} y={ceiling - opening.sill - opening.height * 0.25} textAnchor="middle" className="dim">{opening.kind === 'window' ? tr('window') : opening.kind === 'door' ? tr('door') : tr('gap')}</text></g>;
        })}
        {cuts.map((cut, index) => {
          const [x, width] = xs(cut.from, cut.to);

          return <rect key={index} x={x} y={ceiling - cut.high} width={width} height={cut.high - cut.low} fill="url(#ehatch)" stroke="#b4402a" strokeWidth="1" />;
        })}
        {devices.map((device) => <g key={device.id}><rect x={toX(device.at) - 4} y={ceiling - device.height - 6} width="8" height="12" fill="#fff" stroke="#161616" strokeWidth="1.2" /><text x={toX(device.at) + 9} y={ceiling - device.height + 4} className="tag" fontSize="10.5">{device.name || device.id} h {device.height}</text></g>)}
        {marks.map((mark, index) => <g key={mark}><path d={`M${mark} ${ceiling}V${ceiling + 14 + (index % 3) * 13}`} stroke="#949494" strokeWidth=".8" /><text x={mark} y={ceiling + 24 + (index % 3) * 13} textAnchor="middle" fontSize="10.5" className="tag">{Math.round(mark - (bayAt(mark)?.left ?? 0))}</text></g>)}
        <path d={`M-22 0V${ceiling}M-27 0H-17M-27 ${ceiling}H-17`} stroke="#676767" />
        <text transform={`translate(-29 ${ceiling / 2}) rotate(-90)`} textAnchor="middle" className="dim">{tr('ceiling height ')}{ceiling}</text>
      </svg>
      {cuts.length === 0 ? <p className="empty">{tr('Nothing to cut on this side of the wall.')}</p> : (
        <table>
          <thead><tr><th>{tr('Cut')}</th><th>{tr('Point')}</th><th>{tr('Room')}</th><th>{tr('From the left corner')}</th><th>{tr('Height above the floor')}</th><th>{tr('Width')}</th><th>{tr('Depth')}</th></tr></thead>
          <tbody>{cuts.map((cut, index) => {
            const [left, width] = xs(cut.from, cut.to);
            const bay = bayAt(left + width / 2);
            const x = left - (bay?.left ?? 0);

            return <tr key={index}><td>{CUT_NAMES[cut.kind]}</td><td>{devices.find((device) => device.id === cut.device)?.name || cut.device}</td><td>{bay?.name}</td><td>{tr('{0} to {1} cm', Math.round(x), Math.round(x + width))}</td><td>{tr('{0} to {1} cm', Math.round(cut.low), Math.round(cut.high))}</td><td>{localMark(cut.width.toFixed(1))} cm</td><td>{localMark(cut.depth.toFixed(1))} cm</td></tr>;
          })}</tbody>
        </table>
      )}
    </div>
  );
}
