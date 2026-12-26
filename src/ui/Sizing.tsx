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
      {Math.round(share * 100)}% de {Math.round(limit * 100)}%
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
  const [use, setUse] = useState('forca');
  const [sheathed, setSheathed] = useState(false);
  const [section, setSection] = useState('auto');
  const three = poles === '3';
  const v = Number(volts);
  const current = watts / v / (three ? Math.sqrt(3) : 1);
  const load: LoadCase = { va: watts, volts: v, minSection: use === 'luz' ? 1.5 : 2.5, minBreaker: use === 'luz' ? 10 : 16, temperature, grouped, ampMetres: current * length, threePhase: three, sheathed };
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
      <h2>Calculadora</h2>
      <p className="hint">Para uma conta solta, sem mexer no projeto.</p>
      <div className="calc">
        <ValueField label="Potência" unit="W" value={watts} min={1} max={100000} onChange={setWatts} />
        <SelectField label="Tensão" value={volts} options={[['127', '127 V'], ['220', '220 V'], ['380', '380 V']]} onChange={setVolts} />
        <SelectField label="Ligação" value={poles} options={[['2', 'Fase + neutro ou 2 fases, com terra'], ['3', '3 fases com terra']]} onChange={setPoles} />
        <ValueField label="Distância até o quadro" unit="m" value={length} min={0.5} max={500} onChange={setLength} />
        <SelectField label="Uso" value={use} options={[['forca', 'Tomadas ou equipamento'], ['luz', 'Iluminação']]} onChange={setUse} />
        <ValueField label="Temperatura" tip="Do ar em volta do eletroduto. Forro sem ventilação passa fácil de 40 °C." unit="°C" value={temperature} min={10} max={50} onChange={setTemperature} />
        <ValueField label="Circuitos no mesmo eletroduto" tip="Um esquenta o outro: a capacidade cai pela tabela 42." value={grouped} min={1} max={9} onChange={(n) => setGrouped(Math.round(n))} />
        <SelectField label="Cabo" value={section} options={[['auto', 'O menor que atende'], ...SECTIONS.map((q): [string, string] => [String(q), mm(q)])]} onChange={setSection} />
        <CheckField label="Cabo PP (com capa)" tip="Um cabo multipolar por circuito. Dissipa pior que fios soltos: método B2." value={sheathed} onChange={setSheathed} />
      </div>
      {!s ? <p className="fail">Nenhuma seção até 50 mm² atende.</p> : (
        <>
          <dl className="totals">
            <div><dt>Corrente (IB)</dt><dd>{decimal(s.current)} A</dd></div>
            <div><dt>Cabo</dt><dd>{mm(s.section)}</dd></div>
            <div><dt>Disjuntor (In)</dt><dd>{s.breaker} A</dd></div>
            <div><dt>O cabo aguenta (Iz)</dt><dd>{decimal(s.iz)} A</dd></div>
            <div><dt>Queda</dt><dd>{decimal(s.dropShare * 100)}%, {decimal(s.dropVolts)} V</dd></div>
            <div><dt>Terra</dt><dd>{mm(earthSection(s.section))}</dd></div>
            <div><dt>Eletroduto</dt><dd>{tube.fits ? `DN ${tube.dn}` : 'dividir'}</dd></div>
            <div><dt>Ocupação</dt><dd><Fill share={tube.fill} limit={maxFill(diameters.length)} /></dd></div>
          </dl>
          {chosen!.faults.map((f) => <p key={f} className="fail">Não atende: {f}.</p>)}
          <p className="hint">{section === 'auto' ? `Quem decidiu a seção: ${s.reason}. ` : ''}{decimal(length * cores)} m de fio, somando os {cores} condutores.</p>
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
      {p.circuits.length === 0 ? <p className="empty">Coloque os pontos e o quadro na aba Planta para dimensionar os circuitos. A calculadora e as normas já funcionam.</p> : (
        <>
          <section>
            <h2>Fiação por circuito {changed > 0 && <button type="button" onClick={() => set({ circuits: {}, conduits: {} })}>Voltar tudo ao automático</button>}</h2>
            <p className="hint">Escolha a bitola e o disjuntor que quiser. A regra é corrente ≤ disjuntor ≤ capacidade do cabo, com queda de até 4%.</p>
            <div className="wide">
              <table>
                <thead><tr><th>Circuito</th><th className="n">Corrente (IB)</th><th>Cabo</th><th>Disjuntor (In)</th><th className="n">Cabo aguenta (Iz)</th><th className="n">Queda</th><th className="n">Mais longe</th><th className="n">Juntos</th><th>Situação</th></tr></thead>
                <tbody>{p.circuits.map((c) => {
                  const mine = doc.overrides.circuits[c.key];

                  return (
                    <tr key={c.id} className={c.faults.length > 0 || !c.sizing ? 'bad' : undefined}>
                      <td>{c.id} {c.name}</td>
                      <td className="n">{c.sizing ? `${decimal(c.sizing.current)} A` : ''}</td>
                      <td><select aria-label={`Cabo do circuito ${c.id}`} value={mine?.section ?? 'auto'} onChange={(e) => circuit(c.key, 'section', e.target.value)}><option value="auto">Automático{c.suggested ? `: ${mm(c.suggested.section)}` : ''}</option>{SECTIONS.map((s) => <option key={s} value={s}>{mm(s)}</option>)}</select></td>
                      <td><select aria-label={`Disjuntor do circuito ${c.id}`} value={mine?.breaker ?? 'auto'} onChange={(e) => circuit(c.key, 'breaker', e.target.value)}><option value="auto">Automático{c.suggested ? `: ${c.suggested.breaker} A` : ''}</option>{BREAKERS.map((b) => <option key={b} value={b}>{b} A</option>)}</select></td>
                      <td className="n">{c.sizing ? `${decimal(c.sizing.iz)} A` : ''}</td>
                      <td className="n">{c.sizing ? `${decimal(c.sizing.dropShare * 100)}%` : ''}</td>
                      <td className="n">{decimal(c.length)} m</td>
                      <td className="n">{c.grouped}</td>
                      <td>{!c.sizing ? <strong className="fail">Sem solução até 50 mm²</strong> : c.faults.length > 0 ? c.faults.map((f) => <div key={f} className="fail">Não atende: {f}.</div>) : `Atende (${c.sizing.reason})`}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          </section>
          <section>
            <h2>Ocupação dos eletrodutos</h2>
            <p className="hint">O traço preto na barra é o limite: 53% com um cabo, 31% com dois, 40% com três ou mais.</p>
            <div className="wide">
              <table>
                <thead><tr><th>Trecho</th><th>De, até</th><th>Fios dentro</th><th>Diâmetro</th><th>Ocupação</th><th className="n">Comprimento</th><th className="n">Curvas</th><th className="n">Máximo sem caixa</th></tr></thead>
                <tbody>{p.conduits.map((e) => {
                  const wires = e.wires.reduce((n, w) => n + w.count, 0);

                  return (
                    <tr key={e.id} className={!e.fits || e.length > maxPull(e.bends) ? 'bad' : undefined}>
                      <td><button type="button" className="link" onClick={() => show(e.id)}>{e.id}</button></td>
                      <td>{e.a}, {e.b}</td>
                      <td>{wires} fios{e.cables.length > 0 ? ` em ${e.cables.length} ${e.cables.length === 1 ? 'cabo PP' : 'cabos PP'}` : ''}, {e.circuits.length} {e.circuits.length === 1 ? 'circuito' : 'circuitos'}</td>
                      <td><select aria-label={`Diâmetro do trecho ${e.id}`} value={doc.overrides.conduits[e.key] ?? 'auto'} onChange={(q) => conduit(e.key, q.target.value)}><option value="auto">Automático: DN {e.suggested}</option>{CONDUITS.map(([dn, bore]) => <option key={dn} value={dn}>DN {dn} (furo {decimal(bore)} mm)</option>)}</select></td>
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
        <h2>Regras aplicadas (NBR 5410:2004)</h2>
        <div className="wide">
          <table>
            <thead><tr><th>Item</th><th>Regra</th><th>O que define</th><th>Neste projeto</th></tr></thead>
            <tbody>{RULES.map((r) => {
              const now = r.now(doc, p);

              return <tr key={r.title}><td className="item-no">{r.item}</td><td>{r.title}</td><td>{r.defines}</td><td className={now.ok === false ? 'fail' : undefined}>{now.ok === true ? 'Atende: ' : now.ok === false ? 'Não atende: ' : ''}{now.text}</td></tr>;
            })}</tbody>
          </table>
        </div>
      </section>
      <section>
        <h2>Normas e datas</h2>
        <p className="hint">Situação conferida em {CHECKED_ON}. O texto completo é vendido pela ABNT; aqui há só o resumo do que cada uma define.</p>
        <div className="wide">
          <table>
            <thead><tr><th>Norma</th><th>Edição</th><th>Situação</th><th>O que define</th></tr></thead>
            <tbody>{EDITIONS.map((e) => <tr key={e.code}><td><strong>{e.code}</strong><br />{e.title}</td><td>{e.date}</td><td>{e.status}{e.link && <> <a href={e.link} target="_blank" rel="noreferrer">Fonte</a></>}</td><td>{e.defines}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="hint">Os números das tabelas vieram da edição de 2004. A capacidade dos cabos foi conferida com o guia da Prysmian; os limites de ocupação e de comprimento e o número de cada item não foram conferidos no texto da norma, que é pago. O furo dos eletrodutos é valor típico de catálogo ({decimal(fillOf([WIRE_DIAMETER[2.5], WIRE_DIAMETER[2.5], WIRE_DIAMETER[2.5]], 20) * 100, 0)}% é a ocupação de três fios de 2,5 mm² em DN 20, capacidade de {decimal(ampacity(2.5))} A).</p>
      </section>
    </div>
  );
}
