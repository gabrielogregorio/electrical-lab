import { language, tr } from '../i18n';
import { ROLE_NAMES, VIA_NAMES, materialsCsv, wireTotals, type Project, type Role } from '../house/electrical';
import { ITEMS, usage } from '../house/items';
import { voltages, type HouseDoc } from '../house/model';
import { KIND_COLORS, KIND_NAMES, decimal, gauge } from './Plan';
import { download, slug } from './store';

const integer = (value: number): string => Math.round(value).toLocaleString(language());

function OneLine({ doc, project }: { doc: HouseDoc; project: Project }): React.ReactNode {
  const row = 34;
  const height = project.circuits.length * row + 40;
  const phases = voltages(doc.settings).phases;
  const mid = 20 + (project.circuits.length * row) / 2;

  return (
    <svg className="oneline" viewBox={`0 0 1060 ${height}`} role="img" aria-label={tr('Single-line diagram')}>
      <g stroke="#3e3e3e" strokeWidth="1.6" fill="none">
        <path d={`M20 ${mid}H70M106 ${mid}H170`} />
        <path d={`M70 ${mid}A18 16 0 0 1 106 ${mid}`} />
        <path d={`M170 20V${Math.max(20 + (project.circuits.length - 1) * row + 14, 40)}`} strokeWidth="4" />
      </g>
      <text x="20" y={mid - 24} fontSize="12" className="tag">{tr('Main ')}{project.mainBreaker} A</text>
      <text x="20" y={mid + 20} fontSize="12" className="tag">{phases}F+N+T {project.mainSection} mm²</text>
      {project.circuits.map((circuit, index) => {
        const y = 28 + index * row;

        return (
          <g key={circuit.id}>
            <g stroke={KIND_COLORS[circuit.kind]} strokeWidth="2" fill="none">
              <path d={`M170 ${y}H${circuit.residual ? 205 : 270}`} />
              {circuit.residual && <><rect x="205" y={y - 9} width="34" height="18" /><path d={`M239 ${y}H270`} /></>}
              <path d={`M270 ${y}A15 13 0 0 1 300 ${y}M300 ${y}H400`} />
            </g>
            {circuit.residual && <text x="222" y={y + 4} fontSize="10" textAnchor="middle" className="tag">DR</text>}
            <text x="308" y={y - 5} fontSize="11.5" className="tag">{circuit.sizing ? `${circuit.sizing.breaker} A` : tr('no solution')}</text>
            <text x="350" y={y - 5} fontSize="11.5" className="tag">{circuit.sizing ? `${gauge(circuit.sizing.section)} mm²` : ''}</text>
            <text x="412" y={y + 4} fontSize="12.5" className="tag">{circuit.id}  {integer(circuit.va)} VA, {circuit.volts} V, {circuit.phases}  {circuit.name.length > 52 ? `${circuit.name.slice(0, 51)}…` : circuit.name}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function Board({ doc, project: project }: { doc: HouseDoc; project: Project }): React.ReactNode {
  if (project.circuits.length === 0) {
    return <p className="empty">{tr('There are no electrical points yet. Use “Suggest points” on the Plan tab or place lamps, outlets and the panel.')}</p>;
  }

  const totals = wireTotals(project);
  const roles: Role[] = ['phase', 'neutral', 'earth', 'switched', 'traveler'];
  const use = usage(doc, project);
  const groups = [...new Set(project.materials.map((material) => material.group))];

  return (
    <div className="sheets">
      <section>
        <h2>{tr('Load table')}</h2>
        <div className="wide">
          <table>
            <thead><tr><th>{tr('Circuit')}</th><th>{tr('Use')}</th><th className="n">{tr('Load')}</th><th className="n">{tr('Voltage')}</th><th>{tr('Phases')}</th><th className="n">{tr('Current')}</th><th className="n">{tr('Cable')}</th><th className="n">{tr('Breaker')}</th><th className="n">{tr('Drop')}</th><th>{tr('RCD 30 mA')}</th></tr></thead>
            <tbody>{project.circuits.map((circuit) => (
              <tr key={circuit.id}>
                <td><i style={{ background: KIND_COLORS[circuit.kind] }} />{circuit.id} {circuit.name}</td>
                <td>{KIND_NAMES[circuit.kind]}</td>
                <td className="n">{integer(circuit.va)} VA</td>
                <td className="n">{circuit.volts} V</td>
                <td>{circuit.phases}</td>
                <td className="n">{circuit.sizing ? `${decimal(circuit.sizing.current)} A` : ''}</td>
                <td className="n">{circuit.sizing ? `${gauge(circuit.sizing.section)} mm²` : tr('no solution')}</td>
                <td className="n">{circuit.sizing ? `${circuit.sizing.breaker} A` : ''}</td>
                <td className="n">{circuit.sizing ? `${decimal(circuit.sizing.dropShare * 100)} %` : ''}</td>
                <td>{circuit.residual ? tr('yes') : tr('no')}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <dl className="totals">
          <div><dt>{tr('Installed load')}</dt><dd>{integer(project.installed)} VA</dd></div>
          <div><dt>{tr('Demand')}</dt><dd>{integer(project.demand)} VA</dd></div>
          <div><dt>{tr('Main breaker')}</dt><dd>{project.mainBreaker} A</dd></div>
          <div><dt>{tr('Supply cable')}</dt><dd>{project.mainSection} mm²</dd></div>
          {Object.entries(project.phaseLoad).map(([phase, va]) => <div key={phase}><dt>{tr('Phase ')}{phase}</dt><dd>{integer(va)} VA</dd></div>)}
          <div><dt>{tr('Rubble')}</dt><dd>{decimal(project.debris, 2)} m³</dd></div>
        </dl>
      </section>
      <section>
        <h2>{tr('Single-line diagram')}</h2>
        <OneLine doc={doc} project={project} />
      </section>
      <section>
        <h2>{tr('Wire lengths')}</h2>
        <div className="wide">
          <table>
            <thead><tr><th>{tr('Circuit')}</th><th className="n">{tr('Cable')}</th><th className="n">{tr('Conduit covered')}</th>{roles.map((role) => <th key={role} className="n">{ROLE_NAMES[role]}</th>)}<th className="n">{tr('Total wire')}</th></tr></thead>
            <tbody>
              {totals.map((wireTotal) => <tr key={wireTotal.circuit.id}><td>{wireTotal.circuit.id} {wireTotal.circuit.name}</td><td className="n">{wireTotal.circuit.sizing ? `${gauge(wireTotal.circuit.sizing.section)} mm²` : ''}</td><td className="n">{decimal(wireTotal.path)} m</td>{roles.map((role) => <td key={role} className="n">{wireTotal.roles[role] ? `${decimal(wireTotal.roles[role])} m` : ''}</td>)}<td className="n">{decimal(wireTotal.total)} m</td></tr>)}
              <tr className="sum"><td>{tr('Sum')}</td><td /><td className="n">{decimal(project.conduits.reduce((total, conduit) => total + conduit.length, 0))}{tr(' m of conduit')}</td>{roles.map((role) => <td key={role} className="n">{decimal(totals.reduce((total, wireTotal) => total + (wireTotal.roles[role] ?? 0), 0))} m</td>)}<td className="n">{decimal(totals.reduce((total, wireTotal) => total + wireTotal.total, 0))} m</td></tr>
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
              <tbody>{use.points.map((otherUse) => <tr key={otherUse.device.id} className={otherUse.limit !== null && otherUse.amps > otherUse.limit ? 'fail' : undefined}><td>{otherUse.device.name || otherUse.device.id}</td><td>{otherUse.items.map((item) => `${item.name || ITEMS[item.type].label}${item.on ? '' : tr(' (off)')}`).join(', ')}</td><td className="n">{integer(otherUse.watts)} W</td><td className="n">{decimal(otherUse.amps)} A</td><td className="n">{otherUse.limit === null ? '' : `${otherUse.limit} A`}</td></tr>)}</tbody>
            </table>
          </div>
          {use.alerts.map((alert) => <p key={alert.text} className="fail">{alert.text}</p>)}
          <p className="hint">{tr('Usage test with the appliances on the plan. It doesn\'t change the sizing, which follows the load estimate of the standard.')}</p>
        </section>
      )}
      <section>
        <h2>{tr('Conduits')}</h2>
        <div className="wide">
          <table>
            <thead><tr><th>{tr('Conduit run')}</th><th>{tr('From')}</th><th>{tr('To')}</th><th>{tr('Path')}</th><th className="n">{tr('Length')}</th><th className="n">{tr('Diameter')}</th><th className="n">{tr('Fill')}</th><th>{tr('Wires')}</th></tr></thead>
            <tbody>{project.conduits.map((conduit) => <tr key={conduit.id}><td>{conduit.id}</td><td>{conduit.a}</td><td>{conduit.b}</td><td>{VIA_NAMES[conduit.via]}</td><td className="n">{decimal(conduit.length)} m</td><td className="n">{conduit.dn} mm</td><td className="n">{Math.round(conduit.fill * 100)} %</td><td>{conduit.wires.map((run) => `${run.circuit}: ${run.count} ${run.role} ${gauge(run.section)}`).join('; ')}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
      <section>
        <h2>{tr('Material list ')}<button type="button" onClick={() => download(`${slug(doc.name)}-${tr('materials')}.csv`, materialsCsv(project), 'text/csv')}>{tr('Download CSV')}</button></h2>
        <div className="materials">
          {groups.map((group) => (
            <table key={group}>
              <thead><tr><th>{group}</th><th className="n">{tr('Quantity')}</th></tr></thead>
              <tbody>{project.materials.filter((material) => material.group === group).map((material) => <tr key={material.item}><td>{material.item}</td><td className="n">{material.quantity.toLocaleString(language())} {material.unit}</td></tr>)}</tbody>
            </table>
          ))}
        </div>
      </section>
      <p className="hint">{tr('Calculated from the tables of NBR 5410:2004, the Brazilian standard. The outer diameter of cables and the inner diameter of conduits are typical catalogue values: check with the manufacturer. The project doesn\'t replace a professional in charge.')}</p>
    </div>
  );
}
