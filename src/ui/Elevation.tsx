import type { Project } from '../house/electrical';
import { onFloor } from '../house/floors';
import { wallBays } from '../house/elevation';
import { inside } from '../house/rooms';
import { wallLength, wallPoint, type HouseDoc } from '../house/model';
import { metres } from './Plan';

const CUT_NAMES = { vertical: 'Rasgo vertical', horizontal: 'Rasgo horizontal', caixa: 'Caixa 4x2', quadro: 'Quadro' };

/** One wall seen from the room, with every cut measured from its left end and from the floor. */
export function Elevation({ doc: house, project, wall: id, side, onWall, onSide }: { doc: HouseDoc; project: Project; wall: string; side: 1 | -1; onWall: (id: string) => void; onSide: (s: 1 | -1) => void }): React.ReactNode {
  const wall = house.walls.find((w) => w.id === id) ?? house.walls[0];

  if (!wall) {
    return <p className="empty">Desenhe as paredes na aba Planta para ver onde quebrar.</p>;
  }

  const doc = onFloor(house, wall.floor);
  const len = wallLength(wall);
  const H = doc.settings.ceiling;
  const mine = project.cuts.filter((c) => c.wall === wall.id);
  const cuts = mine.filter((c) => c.side === side);
  const other = mine.length - cuts.length;
  // Side +1 looks back along the wall normal, so its left end is the end of the wall.
  const X = (at: number): number => (side === 1 ? len - at : at);
  const xs = (from: number, to: number): [number, number] => [Math.min(X(from), X(to)), Math.abs(to - from)];
  const openings = doc.openings.filter((o) => o.wall === wall.id);
  const devices = doc.devices.filter((d) => d.wall === wall.id && d.side === side && d.kind !== 'light');
  const count = (w: string): number => project.cuts.filter((c) => c.wall === w).length;
  const bays = wallBays(doc, wall, side).map((b) => {
    const [px, py] = wallPoint(wall, (b.from + b.to) / 2, side * (wall.thick / 2 + 5));
    const [left, width] = xs(b.from, b.to);

    return { left, width, right: left + width, name: project.rooms.find((r) => r.floor === wall.floor && inside(r.polygon, px, py))?.name ?? 'Lado de fora' };
  }).sort((a, b) => a.left - b.left);
  const bayAt = (x: number): (typeof bays)[number] | undefined => bays.find((b) => x >= b.left - 0.5 && x <= b.right + 0.5);
  // Positions along the floor, merged when they would print on top of each other.
  const marks = [...new Set(cuts.filter((c) => c.kind !== 'horizontal').map((c) => Math.round(X((c.from + c.to) / 2))))].sort((a, b) => a - b);

  return (
    <div className="elevation">
      <div className="run">
        <label>Parede
          <select value={wall.id} onChange={(e) => onWall(e.target.value)}>
            {house.walls.map((w) => <option key={w.id} value={w.id}>{w.id}, {house.floors.length > 1 ? `${house.floors[w.floor]}, ` : ''}{metres(wallLength(w))} m, {count(w.id)} {count(w.id) === 1 ? 'corte' : 'cortes'}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => onSide(side === 1 ? -1 : 1)}>Ver o outro lado{other > 0 ? ` (${other} ${other === 1 ? 'corte' : 'cortes'})` : ''}</button>
        <span className="hint">Medidas em cm, a partir do canto esquerdo do cômodo e do piso acabado.</span>
      </div>
      {wall.structural && <p className="notice">Parede estrutural: não rasgue. Use canaleta aparente ou mude os pontos.</p>}
      <svg viewBox={`-60 -40 ${len + 110} ${H + 110}`} role="img" aria-label={`Elevação da parede ${wall.id}`}>
        <defs><pattern id="ehatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="#f6d9cd" /><path d="M0 0V5" stroke="#b4402a" strokeWidth="2" /></pattern></defs>
        <rect x="0" y="0" width={len} height={H} fill="#8d9a92" stroke="#33413a" strokeWidth="2" />
        {bays.map((b) => <g key={b.left}><rect x={b.left} y="0" width={b.width} height={H} fill="#f7f8f4" stroke="#33413a" strokeWidth="1" /><path d={`M${b.left} -14H${b.right}M${b.left} -19V-9M${b.right} -19V-9`} stroke="#5d6b63" /><text x={b.left + b.width / 2} y="-20" textAnchor="middle" className="dim">{b.name} {Math.round(b.width)}</text></g>)}
        {openings.map((o) => {
          const [x, w] = xs(o.at - o.width / 2, o.at + o.width / 2);

          return <g key={o.id}><rect x={x} y={H - o.sill - o.height} width={w} height={o.height} fill="#dde3da" stroke="#33413a" strokeWidth="1.5" /><text x={x + w / 2} y={H - o.sill - o.height * 0.25} textAnchor="middle" className="dim">{o.kind === 'window' ? 'janela' : o.kind === 'door' ? 'porta' : 'vão'}</text></g>;
        })}
        {cuts.map((c, k) => {
          const [x, w] = xs(c.from, c.to);

          return <rect key={k} x={x} y={H - c.high} width={w} height={c.high - c.low} fill="url(#ehatch)" stroke="#b4402a" strokeWidth="1" />;
        })}
        {devices.map((d) => <g key={d.id}><rect x={X(d.at) - 4} y={H - d.height - 6} width="8" height="12" fill="#fff" stroke="#1c2a24" strokeWidth="1.2" /><text x={X(d.at) + 9} y={H - d.height + 4} className="tag" fontSize="10.5">{d.name || d.id} h {d.height}</text></g>)}
        {marks.map((m, k) => <g key={m}><path d={`M${m} ${H}V${H + 14 + (k % 3) * 13}`} stroke="#8a988f" strokeWidth=".8" /><text x={m} y={H + 24 + (k % 3) * 13} textAnchor="middle" fontSize="10.5" className="tag">{Math.round(m - (bayAt(m)?.left ?? 0))}</text></g>)}
        <path d={`M-22 0V${H}M-27 0H-17M-27 ${H}H-17`} stroke="#5d6b63" />
        <text transform={`translate(-29 ${H / 2}) rotate(-90)`} textAnchor="middle" className="dim">pé-direito {H}</text>
      </svg>
      {cuts.length === 0 ? <p className="empty">Nada para quebrar deste lado da parede.</p> : (
        <table>
          <thead><tr><th>Corte</th><th>Ponto</th><th>Cômodo</th><th>Do canto esquerdo</th><th>Altura do piso</th><th>Largura</th><th>Profundidade</th></tr></thead>
          <tbody>{cuts.map((c, k) => {
            const [left, w] = xs(c.from, c.to);
            const bay = bayAt(left + w / 2);
            const x = left - (bay?.left ?? 0);

            return <tr key={k}><td>{CUT_NAMES[c.kind]}</td><td>{devices.find((d) => d.id === c.device)?.name || c.device}</td><td>{bay?.name}</td><td>{Math.round(x)} a {Math.round(x + w)} cm</td><td>{Math.round(c.low)} a {Math.round(c.high)} cm</td><td>{c.width.toFixed(1).replace('.', ',')} cm</td><td>{c.depth.toFixed(1).replace('.', ',')} cm</td></tr>;
          })}</tbody>
        </table>
      )}
    </div>
  );
}
