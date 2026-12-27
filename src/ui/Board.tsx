import { language, tr } from '../i18n';
import { ROLE_NAMES, VIA_NAMES, materialsCsv, wireTotals, type Project, type Role } from '../house/electrical';
import { ITEMS, usage } from '../house/items';
import { voltages, type HouseDoc } from '../house/model';
import { KIND_COLORS, KIND_NAMES, decimal, gauge } from './Plan';
import { download, slug } from './store';

const integer = (v: number): string => Math.round(v).toLocaleString(language());

function OneLine({ doc, project }: { doc: HouseDoc; project: Project }): React.ReactNode {
  const row = 34;
  const H = project.circuits.length * row + 40;
  const phases = voltages(doc.settings).phases;
  const mid = 20 + (project.circuits.length * row) / 2;

  return (
    <svg className="oneline" viewBox={`0 0 1060 ${H}`} role="img" aria-label={tr('Single-line diagram')}>
      <g stroke="#33413a" strokeWidth="1.6" fill="none">
        <path d={`M20 ${mid}H70M106 ${mid}H170`} />
        <path d={`M70 ${mid}A18 16 0 0 1 106 ${mid}`} />
        <path d={`M170 20V${Math.max(20 + (project.circuits.length - 1) * row + 14, 40)}`} strokeWidth="4" />
      </g>
      <text x="20" y={mid - 24} fontSize="12" className="tag">{tr('Main ')}{project.mainBreaker} A</text>
      <text x="20" y={mid + 20} fontSize="12" className="tag">{phases}F+N+T {project.mainSection} mm²</text>
      {project.circuits.map((c, k) => {
        const y = 28 + k * row;

        return (
          <g key={c.id}>
            <g stroke={KIND_COLORS[c.kind]} strokeWidth="2" fill="none">
              <path d={`M170 ${y}H${c.residual ? 205 : 270}`} />
              {c.residual && <><rect x="205" y={y - 9} width="34" height="18" /><path d={`M239 ${y}H270`} /></>}
              <path d={`M270 ${y}A15 13 0 0 1 300 ${y}M300 ${y}H400`} />
            </g>
            {c.residual && <text x="222" y={y + 4} fontSize="10" textAnchor="middle" className="tag">DR</text>}
            <text x="308" y={y - 5} fontSize="11.5" className="tag">{c.sizing ? `${c.sizing.breaker} A` : tr('no solution')}</text>
            <text x="350" y={y - 5} fontSize="11.5" className="tag">{c.sizing ? `${gauge(c.sizing.section)} mm²` : ''}</text>
            <text x="412" y={y + 4} fontSize="12.5" className="tag">{c.id}  {integer(c.va)} VA, {c.volts} V, {c.phases}  {c.name.length > 52 ? `${c.name.slice(0, 51)}…` : c.name}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function Board({ doc, project: p }: { doc: HouseDoc; project: Project }): React.ReactNode {
  if (p.circuits.length === 0) {
    return <p className="empty">{tr('There are no electrical points yet. Use “Suggest points” on the Plan tab or place lamps, outlets and the panel.')}</p>;
  }

  const totals = wireTotals(p);
  const roles: Role[] = ['phase', 'neutral', 'earth', 'switched', 'traveler'];
  const use = usage(doc, p);
  const groups = [...new Set(p.materials.map((m) => m.group))];

  return (
    <div className="sheets">
      <section>
        <h2>{tr('Load table')}</h2>
        <div className="wide">
          <table>
            <thead><tr><th>{tr('Circuit')}</th><th>{tr('Use')}</th><th className="n">{tr('Load')}</th><th className="n">{tr('Voltage')}</th><th>{tr('Phases')}</th><th className="n">{tr('Current')}</th><th className="n">{tr('Cable')}</th><th className="n">{tr('Breaker')}</th><th className="n">{tr('Drop')}</th><th>{tr('RCD 30 mA')}</th></tr></thead>
            <tbody>{p.circuits.map((c) => (
              <tr key={c.id}>
                <td><i style={{ background: KIND_COLORS[c.kind] }} />{c.id} {c.name}</td>
                <td>{KIND_NAMES[c.kind]}</td>
                <td className="n">{integer(c.va)} VA</td>
                <td className="n">{c.volts} V</td>
                <td>{c.phases}</td>
                <td className="n">{c.sizing ? `${decimal(c.sizing.current)} A` : ''}</td>
                <td className="n">{c.sizing ? `${gauge(c.sizing.section)} mm²` : tr('no solution')}</td>
                <td className="n">{c.sizing ? `${c.sizing.breaker} A` : ''}</td>
                <td className="n">{c.sizing ? `${decimal(c.sizing.dropShare * 100)} %` : ''}</td>
                <td>{c.residual ? tr('yes') : tr('no')}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <dl className="totals">
          <div><dt>{tr('Installed load')}</dt><dd>{integer(p.installed)} VA</dd></div>
          <div><dt>{tr('Demand')}</dt><dd>{integer(p.demand)} VA</dd></div>
          <div><dt>{tr('Main breaker')}</dt><dd>{p.mainBreaker} A</dd></div>
          <div><dt>{tr('Supply cable')}</dt><dd>{p.mainSection} mm²</dd></div>
          {Object.entries(p.phaseLoad).map(([f, va]) => <div key={f}><dt>{tr('Phase ')}{f}</dt><dd>{integer(va)} VA</dd></div>)}
          <div><dt>{tr('Rubble')}</dt><dd>{decimal(p.debris, 2)} m³</dd></div>
        </dl>
      </section>
      <section>
        <h2>{tr('Single-line diagram')}</h2>
        <OneLine doc={doc} project={p} />
      </section>
      <section>
        <h2>{tr('Wire lengths')}</h2>
        <div className="wide">
          <table>
            <thead><tr><th>{tr('Circuit')}</th><th className="n">{tr('Cable')}</th><th className="n">{tr('Conduit covered')}</th>{roles.map((r) => <th key={r} className="n">{ROLE_NAMES[r]}</th>)}<th className="n">{tr('Total wire')}</th></tr></thead>
            <tbody>
              {totals.map((t) => <tr key={t.circuit.id}><td>{t.circuit.id} {t.circuit.name}</td><td className="n">{t.circuit.sizing ? `${gauge(t.circuit.sizing.section)} mm²` : ''}</td><td className="n">{decimal(t.path)} m</td>{roles.map((r) => <td key={r} className="n">{t.roles[r] ? `${decimal(t.roles[r])} m` : ''}</td>)}<td className="n">{decimal(t.total)} m</td></tr>)}
              <tr className="sum"><td>{tr('Sum')}</td><td /><td className="n">{decimal(p.conduits.reduce((n, c) => n + c.length, 0))}{tr(' m of conduit')}</td>{roles.map((r) => <td key={r} className="n">{decimal(totals.reduce((n, t) => n + (t.roles[r] ?? 0), 0))} m</td>)}<td className="n">{decimal(totals.reduce((n, t) => n + t.total, 0))} m</td></tr>
            </tbody>
          </table>
        </div>
        <p className="hint">{tr('Includes 30 cm of slack in each box. The material list adds 10% for waste. The ground may have a smaller section than the phase in cables above 16 mm².')}</p>
      </section>
      {use.points.length > 0 && (
        <section>
          <h2>{tr('On now')}</h2>
          <div className="wide">
            <table>
              <thead><tr><th>{tr('Point')}</th><th>{tr('Appliances')}</th><th className="n">{tr('Power')}</th><th className="n">{tr('Current')}</th><th className="n">{tr('Takes')}</th></tr></thead>
              <tbody>{use.points.map((u) => <tr key={u.device.id} className={u.limit !== null && u.amps > u.limit ? 'fail' : undefined}><td>{u.device.name || u.device.id}</td><td>{u.items.map((i) => `${i.name || ITEMS[i.type].label}${i.on ? '' : tr(' (off)')}`).join(', ')}</td><td className="n">{integer(u.watts)} W</td><td className="n">{decimal(u.amps)} A</td><td className="n">{u.limit === null ? '' : `${u.limit} A`}</td></tr>)}</tbody>
            </table>
          </div>
          {use.alerts.map((a) => <p key={a.text} className="fail">{a.text}</p>)}
          <p className="hint">{tr('Usage test with the appliances on the plan. It doesn\'t change the sizing, which follows the load estimate of the standard.')}</p>
        </section>
      )}
      <section>
        <h2>{tr('Conduits')}</h2>
        <div className="wide">
          <table>
            <thead><tr><th>{tr('Conduit run')}</th><th>{tr('From')}</th><th>{tr('To')}</th><th>{tr('Path')}</th><th className="n">{tr('Length')}</th><th className="n">{tr('Diameter')}</th><th className="n">{tr('Fill')}</th><th>{tr('Wires')}</th></tr></thead>
            <tbody>{p.conduits.map((c) => <tr key={c.id}><td>{c.id}</td><td>{c.a}</td><td>{c.b}</td><td>{VIA_NAMES[c.via]}</td><td className="n">{decimal(c.length)} m</td><td className="n">{c.dn} mm</td><td className="n">{Math.round(c.fill * 100)} %</td><td>{c.wires.map((w) => `${w.circuit}: ${w.count} ${w.role} ${gauge(w.section)}`).join('; ')}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
      <section>
        <h2>{tr('Material list ')}<button type="button" onClick={() => download(`${slug(doc.name)}-${tr('materials')}.csv`, materialsCsv(p), 'text/csv')}>{tr('Download CSV')}</button></h2>
        <div className="materials">
          {groups.map((g) => (
            <table key={g}>
              <thead><tr><th>{g}</th><th className="n">{tr('Quantity')}</th></tr></thead>
              <tbody>{p.materials.filter((m) => m.group === g).map((m) => <tr key={m.item}><td>{m.item}</td><td className="n">{m.quantity.toLocaleString(language())} {m.unit}</td></tr>)}</tbody>
            </table>
          ))}
        </div>
      </section>
      <p className="hint">{tr('Calculated from the tables of NBR 5410:2004, the Brazilian standard. The outer diameter of cables and the inner diameter of conduits are typical catalogue values: check with the manufacturer. The project doesn\'t replace a professional in charge.')}</p>
    </div>
  );
}
