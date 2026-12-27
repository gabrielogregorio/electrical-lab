import { tr } from '../i18n';
import { useState } from 'react';
import type { Project } from '../house/electrical';
import type { HouseDoc, Overrides } from '../house/model';
import { BREAKERS, CONDUITS, SECTIONS, WIRE_DIAMETER, ampacity, cableDiameter, conduitFor, earthSection, fillOf, judge, maxFill, maxPull, sizeCircuit, type LoadCase, type Section } from '../house/norm';
import { CHECKED_ON, EDITIONS, RULES } from '../house/rules';
import { decimal, gauge, metres } from './Plan';
import { CheckField, SelectField, ValueField } from './widgets';

function Fill({ share, limit }: { share: number; limit: number }): React.ReactNode {
  return (
    <span className={share > limit ? 'fill fail' : 'fill'}>
      <svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="8" fill="#dedede" /><rect width={Math.min(share * 100, 100)} height="8" fill={share > limit ? '#b4402a' : '#178a5f'} /><path d={`M${limit * 100} 0V8`} stroke="#161616" strokeWidth="1" vectorEffect="non-scaling-stroke" /></svg>
      {Math.round(share * 100)}{tr('% of ')}{Math.round(limit * 100)}%
    </span>
  );
}

const mm = (section: number): string => `${gauge(section)} mm²`;

function Calculator({ doc }: { doc: HouseDoc }): React.ReactNode {
  const [watts, setWatts] = useState(6500);
  const [volts, setVolts] = useState('220');
  const [length, setLength] = useState(20);
  const [temperature, setTemperature] = useState(doc.settings.temperature);
  const [grouped, setGrouped] = useState(1);
  const [poles, setPoles] = useState('2');
  const [use, setUse] = useState('power');
  const [sheathed, setSheathed] = useState(false);
  const [section, setSection] = useState('auto');
  const three = poles === '3';
  const voltage = Number(volts);
  const current = watts / voltage / (three ? Math.sqrt(3) : 1);
  const load: LoadCase = { va: watts, volts: voltage, minSection: use === 'light' ? 1.5 : 2.5, minBreaker: use === 'light' ? 10 : 16, temperature, grouped, ampMetres: current * length, threePhase: three, sheathed };
  const best = sizeCircuit(load);
  const breaker = BREAKERS.find((rating) => rating >= Math.max(current, load.minBreaker)) ?? BREAKERS[BREAKERS.length - 1];
  const chosen = section === 'auto' ? best && { sizing: best, faults: [] as string[] } : judge(load, Number(section) as Section, breaker);
  const sizing = chosen?.sizing;
  const cores = (three ? 3 : 2) + 1;
  // Every grouped circuit is taken as equal to this one.
  const diameters = sizing ? (sheathed ? new Array<number>(grouped).fill(cableDiameter(sizing.section, cores)) : new Array<number[]>(grouped).fill([...new Array<number>(cores - 1).fill(WIRE_DIAMETER[sizing.section]), WIRE_DIAMETER[earthSection(sizing.section)]]).flat()) : [];
  const tube = conduitFor(diameters);

  return (
    <section>
      <h2>{tr('Calculator')}</h2>
      <p className="hint">{tr('For a one-off calculation, without touching the project.')}</p>
      <div className="calc">
        <ValueField label={tr('Power')} unit="W" value={watts} min={1} max={100000} onChange={setWatts} />
        <SelectField label={tr('Voltage')} value={volts} options={[['127', '127 V'], ['220', '220 V'], ['380', '380 V']]} onChange={setVolts} />
        <SelectField label={tr('Connection')} value={poles} options={[['2', tr('Phase + neutral or 2 phases, with ground')], ['3', tr('3 phases with ground')]]} onChange={setPoles} />
        <ValueField label={tr('Distance to the panel')} unit="m" value={length} min={0.5} max={500} onChange={setLength} />
        <SelectField label={tr('Use')} value={use} options={[['power', tr('Outlets or equipment')], ['light', tr('Lighting')]]} onChange={setUse} />
        <ValueField label={tr('Temperature')} tip={tr('Of the air around the conduit. An unventilated ceiling easily passes 40 °C.')} unit="°C" value={temperature} min={10} max={50} onChange={setTemperature} />
        <ValueField label={tr('Circuits in the same conduit')} tip={tr('They heat each other: the ampacity falls by table 42.')} value={grouped} min={1} max={9} onChange={(count) => setGrouped(Math.round(count))} />
        <SelectField label={tr('Cable')} value={section} options={[['auto', tr('The smallest that is enough')], ...SECTIONS.map((size): [string, string] => [String(size), mm(size)])]} onChange={setSection} />
        <CheckField label={tr('Sheathed cable')} tip={tr('One multicore cable per circuit. It sheds heat worse than loose wires: method B2.')} value={sheathed} onChange={setSheathed} />
      </div>
      {!sizing ? <p className="fail">{tr('No section up to 50 mm² is enough.')}</p> : (
        <>
          <dl className="totals">
            <div><dt>{tr('Current (IB)')}</dt><dd>{decimal(sizing.current)} A</dd></div>
            <div><dt>{tr('Cable')}</dt><dd>{mm(sizing.section)}</dd></div>
            <div><dt>{tr('Breaker (In)')}</dt><dd>{sizing.breaker} A</dd></div>
            <div><dt>{tr('The cable takes (Iz)')}</dt><dd>{decimal(sizing.iz)} A</dd></div>
            <div><dt>{tr('Drop')}</dt><dd>{decimal(sizing.dropShare * 100)}%, {decimal(sizing.dropVolts)} V</dd></div>
            <div><dt>{tr('Ground')}</dt><dd>{mm(earthSection(sizing.section))}</dd></div>
            <div><dt>{tr('Conduit')}</dt><dd>{tube.fits ? `DN ${tube.dn}` : tr('split')}</dd></div>
            <div><dt>{tr('Fill')}</dt><dd><Fill share={tube.fill} limit={maxFill(diameters.length)} /></dd></div>
          </dl>
          {chosen!.faults.map((fault) => <p key={fault} className="fail">{tr('Not enough: ')}{fault}.</p>)}
          <p className="hint">{section === 'auto' ? tr('What decided the section: {0}. ', sizing.reason) : ''}{decimal(length * cores)}{tr(' m of wire, adding the ')}{cores}{tr(' conductors.')}</p>
        </>
      )}
    </section>
  );
}

export function SizingSheet({ doc, project: project, commit, show }: { doc: HouseDoc; project: Project; commit: (doc: HouseDoc) => void; show: (id: string) => void }): React.ReactNode {
  const set = (change: Partial<Overrides>): void => commit({ ...doc, overrides: { ...doc.overrides, ...change } });
  const circuit = (key: string, field: 'section' | 'breaker', value: string): void => {
    const next = { ...doc.overrides.circuits[key], [field]: value === 'auto' ? undefined : Number(value) };
    const circuits = { ...doc.overrides.circuits, [key]: next };

    if (next.section === undefined && next.breaker === undefined) {
      delete circuits[key];
    }

    set({ circuits });
  };
  const conduit = (key: string, value: string): void => {
    const conduits = { ...doc.overrides.conduits };

    if (value === 'auto') {
      delete conduits[key];
    } else {
      conduits[key] = Number(value);
    }

    set({ conduits });
  };
  const changed = Object.keys(doc.overrides.circuits).length + Object.keys(doc.overrides.conduits).length;

  return (
    <div className="sheets sizing">
      {project.circuits.length === 0 ? <p className="empty">{tr('Place the points and the panel on the Plan tab to size the circuits. The calculator and the standards already work.')}</p> : (
        <>
          <section>
            <h2>{tr('Wiring by circuit ')}{changed > 0 && <button type="button" onClick={() => set({ circuits: {}, conduits: {} })}>{tr('Back to automatic')}</button>}</h2>
            <p className="hint">{tr('Choose any cable and breaker. The rule is current ≤ breaker ≤ cable ampacity, with a drop of up to 4%.')}</p>
            <div className="wide">
              <table>
                <thead><tr><th>{tr('Circuit')}</th><th className="n">{tr('Current (IB)')}</th><th>{tr('Cable')}</th><th>{tr('Breaker (In)')}</th><th className="n">{tr('Cable takes (Iz)')}</th><th className="n">{tr('Drop')}</th><th className="n">{tr('Farthest')}</th><th className="n">{tr('Together')}</th><th>{tr('Status')}</th></tr></thead>
                <tbody>{project.circuits.map((otherCircuit) => {
                  const mine = doc.overrides.circuits[otherCircuit.key];

                  return (
                    <tr key={otherCircuit.id} className={otherCircuit.faults.length > 0 || !otherCircuit.sizing ? 'bad' : undefined}>
                      <td>{otherCircuit.id} {otherCircuit.name}</td>
                      <td className="n">{otherCircuit.sizing ? `${decimal(otherCircuit.sizing.current)} A` : ''}</td>
                      <td><select aria-label={tr('Cable of circuit {0}', otherCircuit.id)} value={mine?.section ?? 'auto'} onChange={(event) => circuit(otherCircuit.key, 'section', event.target.value)}><option value="auto">{tr('Automatic')}{otherCircuit.suggested ? `: ${mm(otherCircuit.suggested.section)}` : ''}</option>{SECTIONS.map((section) => <option key={section} value={section}>{mm(section)}</option>)}</select></td>
                      <td><select aria-label={tr('Breaker of circuit {0}', otherCircuit.id)} value={mine?.breaker ?? 'auto'} onChange={(event) => circuit(otherCircuit.key, 'breaker', event.target.value)}><option value="auto">{tr('Automatic')}{otherCircuit.suggested ? `: ${otherCircuit.suggested.breaker} A` : ''}</option>{BREAKERS.map((rating) => <option key={rating} value={rating}>{rating} A</option>)}</select></td>
                      <td className="n">{otherCircuit.sizing ? `${decimal(otherCircuit.sizing.iz)} A` : ''}</td>
                      <td className="n">{otherCircuit.sizing ? `${decimal(otherCircuit.sizing.dropShare * 100)}%` : ''}</td>
                      <td className="n">{decimal(otherCircuit.length)} m</td>
                      <td className="n">{otherCircuit.grouped}</td>
                      <td>{!otherCircuit.sizing ? <strong className="fail">{tr('No solution up to 50 mm²')}</strong> : otherCircuit.faults.length > 0 ? otherCircuit.faults.map((fault) => <div key={fault} className="fail">{tr('Not enough: ')}{fault}.</div>) : tr('Enough ({0})', otherCircuit.sizing.reason)}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          </section>
          <section>
            <h2>{tr('Fill of the conduits')}</h2>
            <p className="hint">{tr('The black mark on the bar is the limit: 53% with one cable, 31% with two, 40% with three or more.')}</p>
            <div className="wide">
              <table>
                <thead><tr><th>{tr('Conduit run')}</th><th>{tr('From, to')}</th><th>{tr('Wires inside')}</th><th>{tr('Diameter')}</th><th>{tr('Fill')}</th><th className="n">{tr('Length')}</th><th className="n">{tr('Bends')}</th><th className="n">{tr('Maximum without a box')}</th></tr></thead>
                <tbody>{project.conduits.map((otherConduit) => {
                  const wires = otherConduit.wires.reduce((total, run) => total + run.count, 0);

                  return (
                    <tr key={otherConduit.id} className={!otherConduit.fits || otherConduit.length > maxPull(otherConduit.bends) ? 'bad' : undefined}>
                      <td><button type="button" className="link" onClick={() => show(otherConduit.id)}>{otherConduit.id}</button></td>
                      <td>{otherConduit.a}, {otherConduit.b}</td>
                      <td>{wires}{tr(' wires')}{otherConduit.cables.length > 0 ? tr(' in {0} {1}', otherConduit.cables.length, otherConduit.cables.length === 1 ? tr('sheathed cable') : tr('sheathed cables')) : ''}, {otherConduit.circuits.length} {otherConduit.circuits.length === 1 ? tr('circuit') : tr('circuits')}</td>
                      <td><select aria-label={tr('Diameter of run {0}', otherConduit.id)} value={doc.overrides.conduits[otherConduit.key] ?? 'auto'} onChange={(event) => conduit(otherConduit.key, event.target.value)}><option value="auto">{tr('Automatic: DN ')}{otherConduit.suggested}</option>{CONDUITS.map(([dn, bore]) => <option key={dn} value={dn}>DN {dn}{tr(' (bore ')}{decimal(bore)} mm)</option>)}</select></td>
                      <td><Fill share={otherConduit.fill} limit={otherConduit.limit} /></td>
                      <td className="n">{metres(otherConduit.length * 100, 1)} m</td>
                      <td className="n">{otherConduit.bends}</td>
                      <td className="n">{maxPull(otherConduit.bends)} m</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          </section>
        </>
      )}
      <Calculator doc={doc} />
      <section>
        <h2>{tr('Rules applied (NBR 5410:2004)')}</h2>
        <div className="wide">
          <table>
            <thead><tr><th>Item</th><th>{tr('Rule')}</th><th>{tr('What it defines')}</th><th>{tr('In this project')}</th></tr></thead>
            <tbody>{RULES.map((rule) => {
              const now = rule.now(doc, project);

              return <tr key={rule.title}><td className="item-no">{rule.item}</td><td>{rule.title}</td><td>{rule.defines}</td><td className={now.ok === false ? 'fail' : undefined}>{now.ok === true ? tr('Enough: ') : now.ok === false ? tr('Not enough: ') : ''}{now.text}</td></tr>;
            })}</tbody>
          </table>
        </div>
      </section>
      <section>
        <h2>{tr('Standards and dates')}</h2>
        <p className="hint">{tr('Status checked on ')}{CHECKED_ON}{tr('. The full text is sold by ABNT; here there is only a summary of what each one defines.')}</p>
        <div className="wide">
          <table>
            <thead><tr><th>{tr('Standard')}</th><th>{tr('Editing')}</th><th>{tr('Status')}</th><th>{tr('What it defines')}</th></tr></thead>
            <tbody>{EDITIONS.map((edition) => <tr key={edition.code}><td><strong>{edition.code}</strong><br />{edition.title}</td><td>{edition.date}</td><td>{edition.status}{edition.link && <> <a href={edition.link} target="_blank" rel="noreferrer">{tr('Source')}</a></>}</td><td>{edition.defines}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="hint">{tr('The numbers of the tables come from the 2004 edition. Cable ampacity was checked against the Prysmian guide; the limits of fill and length and the number of each item were not checked against the text of the standard, which is paid. The bore of the conduits is a typical catalogue value (')}{decimal(fillOf([WIRE_DIAMETER[2.5], WIRE_DIAMETER[2.5], WIRE_DIAMETER[2.5]], 20) * 100, 0)}{tr('% is the fill of three 2.5 mm² wires in DN 20, ampacity of ')}{decimal(ampacity(2.5))} A).</p>
      </section>
    </div>
  );
}
