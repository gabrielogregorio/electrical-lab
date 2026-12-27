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
      <svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="8" fill="#dbe0d6" /><rect width={Math.min(share * 100, 100)} height="8" fill={share > limit ? '#b4402a' : '#178a5f'} /><path d={`M${limit * 100} 0V8`} stroke="#1c2a24" strokeWidth="1" vectorEffect="non-scaling-stroke" /></svg>
      {Math.round(share * 100)}{tr('% of ')}{Math.round(limit * 100)}%
    </span>
  );
}

const mm = (s: number): string => `${gauge(s)} mm²`;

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
  const v = Number(volts);
  const current = watts / v / (three ? Math.sqrt(3) : 1);
  const load: LoadCase = { va: watts, volts: v, minSection: use === 'light' ? 1.5 : 2.5, minBreaker: use === 'light' ? 10 : 16, temperature, grouped, ampMetres: current * length, threePhase: three, sheathed };
  const best = sizeCircuit(load);
  const breaker = BREAKERS.find((b) => b >= Math.max(current, load.minBreaker)) ?? BREAKERS[BREAKERS.length - 1];
  const chosen = section === 'auto' ? best && { sizing: best, faults: [] as string[] } : judge(load, Number(section) as Section, breaker);
  const s = chosen?.sizing;
  const cores = (three ? 3 : 2) + 1;
  // Every grouped circuit is taken as equal to this one.
  const diameters = s ? (sheathed ? new Array<number>(grouped).fill(cableDiameter(s.section, cores)) : new Array<number[]>(grouped).fill([...new Array<number>(cores - 1).fill(WIRE_DIAMETER[s.section]), WIRE_DIAMETER[earthSection(s.section)]]).flat()) : [];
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
        <ValueField label={tr('Circuits in the same conduit')} tip={tr('They heat each other: the ampacity falls by table 42.')} value={grouped} min={1} max={9} onChange={(n) => setGrouped(Math.round(n))} />
        <SelectField label={tr('Cable')} value={section} options={[['auto', tr('The smallest that is enough')], ...SECTIONS.map((q): [string, string] => [String(q), mm(q)])]} onChange={setSection} />
        <CheckField label={tr('Sheathed cable')} tip={tr('One multicore cable per circuit. It sheds heat worse than loose wires: method B2.')} value={sheathed} onChange={setSheathed} />
      </div>
      {!s ? <p className="fail">{tr('No section up to 50 mm² is enough.')}</p> : (
        <>
          <dl className="totals">
            <div><dt>{tr('Current (IB)')}</dt><dd>{decimal(s.current)} A</dd></div>
            <div><dt>{tr('Cable')}</dt><dd>{mm(s.section)}</dd></div>
            <div><dt>{tr('Breaker (In)')}</dt><dd>{s.breaker} A</dd></div>
            <div><dt>{tr('The cable takes (Iz)')}</dt><dd>{decimal(s.iz)} A</dd></div>
            <div><dt>{tr('Drop')}</dt><dd>{decimal(s.dropShare * 100)}%, {decimal(s.dropVolts)} V</dd></div>
            <div><dt>{tr('Ground')}</dt><dd>{mm(earthSection(s.section))}</dd></div>
            <div><dt>{tr('Conduit')}</dt><dd>{tube.fits ? `DN ${tube.dn}` : tr('split')}</dd></div>
            <div><dt>{tr('Fill')}</dt><dd><Fill share={tube.fill} limit={maxFill(diameters.length)} /></dd></div>
          </dl>
          {chosen!.faults.map((f) => <p key={f} className="fail">{tr('Not enough: ')}{f}.</p>)}
          <p className="hint">{section === 'auto' ? tr('What decided the section: {0}. ', s.reason) : ''}{decimal(length * cores)}{tr(' m of wire, adding the ')}{cores}{tr(' conductors.')}</p>
        </>
      )}
    </section>
  );
}

/** Cable, breaker and conduit chosen by hand, checked against the standard, and the list of rules in use. */
export function SizingSheet({ doc, project: p, commit, show }: { doc: HouseDoc; project: Project; commit: (doc: HouseDoc) => void; show: (id: string) => void }): React.ReactNode {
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
      {p.circuits.length === 0 ? <p className="empty">{tr('Place the points and the panel on the Plan tab to size the circuits. The calculator and the standards already work.')}</p> : (
        <>
          <section>
            <h2>{tr('Wiring by circuit ')}{changed > 0 && <button type="button" onClick={() => set({ circuits: {}, conduits: {} })}>{tr('Back to automatic')}</button>}</h2>
            <p className="hint">{tr('Choose any cable and breaker. The rule is current ≤ breaker ≤ cable ampacity, with a drop of up to 4%.')}</p>
            <div className="wide">
              <table>
                <thead><tr><th>{tr('Circuit')}</th><th className="n">{tr('Current (IB)')}</th><th>{tr('Cable')}</th><th>{tr('Breaker (In)')}</th><th className="n">{tr('Cable takes (Iz)')}</th><th className="n">{tr('Drop')}</th><th className="n">{tr('Farthest')}</th><th className="n">{tr('Together')}</th><th>{tr('Status')}</th></tr></thead>
                <tbody>{p.circuits.map((c) => {
                  const mine = doc.overrides.circuits[c.key];

                  return (
                    <tr key={c.id} className={c.faults.length > 0 || !c.sizing ? 'bad' : undefined}>
                      <td>{c.id} {c.name}</td>
                      <td className="n">{c.sizing ? `${decimal(c.sizing.current)} A` : ''}</td>
                      <td><select aria-label={tr('Cable of circuit {0}', c.id)} value={mine?.section ?? 'auto'} onChange={(e) => circuit(c.key, 'section', e.target.value)}><option value="auto">{tr('Automatic')}{c.suggested ? `: ${mm(c.suggested.section)}` : ''}</option>{SECTIONS.map((s) => <option key={s} value={s}>{mm(s)}</option>)}</select></td>
                      <td><select aria-label={tr('Breaker of circuit {0}', c.id)} value={mine?.breaker ?? 'auto'} onChange={(e) => circuit(c.key, 'breaker', e.target.value)}><option value="auto">{tr('Automatic')}{c.suggested ? `: ${c.suggested.breaker} A` : ''}</option>{BREAKERS.map((b) => <option key={b} value={b}>{b} A</option>)}</select></td>
                      <td className="n">{c.sizing ? `${decimal(c.sizing.iz)} A` : ''}</td>
                      <td className="n">{c.sizing ? `${decimal(c.sizing.dropShare * 100)}%` : ''}</td>
                      <td className="n">{decimal(c.length)} m</td>
                      <td className="n">{c.grouped}</td>
                      <td>{!c.sizing ? <strong className="fail">{tr('No solution up to 50 mm²')}</strong> : c.faults.length > 0 ? c.faults.map((f) => <div key={f} className="fail">{tr('Not enough: ')}{f}.</div>) : tr('Enough ({0})', c.sizing.reason)}</td>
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
                <tbody>{p.conduits.map((e) => {
                  const wires = e.wires.reduce((n, w) => n + w.count, 0);

                  return (
                    <tr key={e.id} className={!e.fits || e.length > maxPull(e.bends) ? 'bad' : undefined}>
                      <td><button type="button" className="link" onClick={() => show(e.id)}>{e.id}</button></td>
                      <td>{e.a}, {e.b}</td>
                      <td>{wires}{tr(' wires')}{e.cables.length > 0 ? tr(' in {0} {1}', e.cables.length, e.cables.length === 1 ? tr('sheathed cable') : tr('sheathed cables')) : ''}, {e.circuits.length} {e.circuits.length === 1 ? tr('circuit') : tr('circuits')}</td>
                      <td><select aria-label={tr('Diameter of run {0}', e.id)} value={doc.overrides.conduits[e.key] ?? 'auto'} onChange={(q) => conduit(e.key, q.target.value)}><option value="auto">{tr('Automatic: DN ')}{e.suggested}</option>{CONDUITS.map(([dn, bore]) => <option key={dn} value={dn}>DN {dn}{tr(' (bore ')}{decimal(bore)} mm)</option>)}</select></td>
                      <td><Fill share={e.fill} limit={e.limit} /></td>
                      <td className="n">{metres(e.length * 100, 1)} m</td>
                      <td className="n">{e.bends}</td>
                      <td className="n">{maxPull(e.bends)} m</td>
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
            <tbody>{RULES.map((r) => {
              const now = r.now(doc, p);

              return <tr key={r.title}><td className="item-no">{r.item}</td><td>{r.title}</td><td>{r.defines}</td><td className={now.ok === false ? 'fail' : undefined}>{now.ok === true ? tr('Enough: ') : now.ok === false ? tr('Not enough: ') : ''}{now.text}</td></tr>;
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
            <tbody>{EDITIONS.map((e) => <tr key={e.code}><td><strong>{e.code}</strong><br />{e.title}</td><td>{e.date}</td><td>{e.status}{e.link && <> <a href={e.link} target="_blank" rel="noreferrer">{tr('Source')}</a></>}</td><td>{e.defines}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="hint">{tr('The numbers of the tables come from the 2004 edition. Cable ampacity was checked against the Prysmian guide; the limits of fill and length and the number of each item were not checked against the text of the standard, which is paid. The bore of the conduits is a typical catalogue value (')}{decimal(fillOf([WIRE_DIAMETER[2.5], WIRE_DIAMETER[2.5], WIRE_DIAMETER[2.5]], 20) * 100, 0)}{tr('% is the fill of three 2.5 mm² wires in DN 20, ampacity of ')}{decimal(ampacity(2.5))} A).</p>
      </section>
    </div>
  );
}
