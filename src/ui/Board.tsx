import { VIA_NAMES, materialsCsv, wireTotals, type Project, type Role } from '../house/electrical';
import { ITEMS, usage } from '../house/items';
import { voltages, type HouseDoc } from '../house/model';
import { KIND_COLORS, KIND_NAMES, decimal, gauge } from './Plan';
import { download, slug } from './store';

const integer = (v: number): string => Math.round(v).toLocaleString('pt-BR');

function OneLine({ doc, project }: { doc: HouseDoc; project: Project }): React.ReactNode {
  const row = 34;
  const H = project.circuits.length * row + 40;
  const phases = voltages(doc.settings).phases;
  const mid = 20 + (project.circuits.length * row) / 2;

  return (
    <svg className="oneline" viewBox={`0 0 1060 ${H}`} role="img" aria-label="Diagrama unifilar">
      <g stroke="#33413a" strokeWidth="1.6" fill="none">
        <path d={`M20 ${mid}H70M106 ${mid}H170`} />
        <path d={`M70 ${mid}A18 16 0 0 1 106 ${mid}`} />
        <path d={`M170 20V${Math.max(20 + (project.circuits.length - 1) * row + 14, 40)}`} strokeWidth="4" />
      </g>
      <text x="20" y={mid - 24} fontSize="12" className="tag">Geral {project.mainBreaker} A</text>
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
            <text x="308" y={y - 5} fontSize="11.5" className="tag">{c.sizing ? `${c.sizing.breaker} A` : 'sem solução'}</text>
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
    return <p className="empty">Ainda não há pontos elétricos. Use “Sugerir pontos” na aba Planta ou coloque lâmpadas, tomadas e o quadro.</p>;
  }

  const totals = wireTotals(p);
  const roles: Role[] = ['fase', 'neutro', 'terra', 'retorno', 'viajante'];
  const use = usage(doc, p);
  const groups = [...new Set(p.materials.map((m) => m.group))];

  return (
    <div className="sheets">
      <section>
        <h2>Quadro de cargas</h2>
        <div className="wide">
          <table>
            <thead><tr><th>Circuito</th><th>Uso</th><th className="n">Carga</th><th className="n">Tensão</th><th>Fases</th><th className="n">Corrente</th><th className="n">Cabo</th><th className="n">Disjuntor</th><th className="n">Queda</th><th>DR 30 mA</th></tr></thead>
            <tbody>{p.circuits.map((c) => (
              <tr key={c.id}>
                <td><i style={{ background: KIND_COLORS[c.kind] }} />{c.id} {c.name}</td>
                <td>{KIND_NAMES[c.kind]}</td>
                <td className="n">{integer(c.va)} VA</td>
                <td className="n">{c.volts} V</td>
                <td>{c.phases}</td>
                <td className="n">{c.sizing ? `${decimal(c.sizing.current)} A` : ''}</td>
                <td className="n">{c.sizing ? `${gauge(c.sizing.section)} mm²` : 'sem solução'}</td>
                <td className="n">{c.sizing ? `${c.sizing.breaker} A` : ''}</td>
                <td className="n">{c.sizing ? `${decimal(c.sizing.dropShare * 100)} %` : ''}</td>
                <td>{c.residual ? 'sim' : 'não'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <dl className="totals">
          <div><dt>Carga instalada</dt><dd>{integer(p.installed)} VA</dd></div>
          <div><dt>Demanda</dt><dd>{integer(p.demand)} VA</dd></div>
          <div><dt>Disjuntor geral</dt><dd>{p.mainBreaker} A</dd></div>
          <div><dt>Ramal</dt><dd>{p.mainSection} mm²</dd></div>
          {Object.entries(p.phaseLoad).map(([f, va]) => <div key={f}><dt>Fase {f}</dt><dd>{integer(va)} VA</dd></div>)}
          <div><dt>Entulho</dt><dd>{decimal(p.debris, 2)} m³</dd></div>
        </dl>
      </section>
      <section>
        <h2>Diagrama unifilar</h2>
        <OneLine doc={doc} project={p} />
      </section>
      <section>
        <h2>Metragem dos fios</h2>
        <div className="wide">
          <table>
            <thead><tr><th>Circuito</th><th className="n">Cabo</th><th className="n">Eletroduto percorrido</th>{roles.map((r) => <th key={r} className="n">{r}</th>)}<th className="n">Total de fio</th></tr></thead>
            <tbody>
              {totals.map((t) => <tr key={t.circuit.id}><td>{t.circuit.id} {t.circuit.name}</td><td className="n">{t.circuit.sizing ? `${gauge(t.circuit.sizing.section)} mm²` : ''}</td><td className="n">{decimal(t.path)} m</td>{roles.map((r) => <td key={r} className="n">{t.roles[r] ? `${decimal(t.roles[r])} m` : ''}</td>)}<td className="n">{decimal(t.total)} m</td></tr>)}
              <tr className="sum"><td>Soma</td><td /><td className="n">{decimal(p.conduits.reduce((n, c) => n + c.length, 0))} m de tubo</td>{roles.map((r) => <td key={r} className="n">{decimal(totals.reduce((n, t) => n + (t.roles[r] ?? 0), 0))} m</td>)}<td className="n">{decimal(totals.reduce((n, t) => n + t.total, 0))} m</td></tr>
            </tbody>
          </table>
        </div>
        <p className="hint">Inclui 30 cm de sobra em cada caixa. A lista de materiais ainda soma 10% de perda. O terra pode ter seção menor que a fase em cabos acima de 16 mm².</p>
      </section>
      {use.points.length > 0 && (
        <section>
          <h2>Ligado agora</h2>
          <div className="wide">
            <table>
              <thead><tr><th>Ponto</th><th>Aparelhos</th><th className="n">Potência</th><th className="n">Corrente</th><th className="n">Aguenta</th></tr></thead>
              <tbody>{use.points.map((u) => <tr key={u.device.id} className={u.limit !== null && u.amps > u.limit ? 'fail' : undefined}><td>{u.device.name || u.device.id}</td><td>{u.items.map((i) => `${i.name || ITEMS[i.type].label}${i.on ? '' : ' (desligado)'}`).join(', ')}</td><td className="n">{integer(u.watts)} W</td><td className="n">{decimal(u.amps)} A</td><td className="n">{u.limit === null ? '' : `${u.limit} A`}</td></tr>)}</tbody>
            </table>
          </div>
          {use.alerts.map((a) => <p key={a.text} className="fail">{a.text}</p>)}
          <p className="hint">Teste de uso com os aparelhos da planta. Não muda o dimensionamento, que segue a previsão da norma.</p>
        </section>
      )}
      <section>
        <h2>Eletrodutos</h2>
        <div className="wide">
          <table>
            <thead><tr><th>Trecho</th><th>De</th><th>Até</th><th>Caminho</th><th className="n">Comprimento</th><th className="n">Diâmetro</th><th className="n">Ocupação</th><th>Fios</th></tr></thead>
            <tbody>{p.conduits.map((c) => <tr key={c.id}><td>{c.id}</td><td>{c.a}</td><td>{c.b}</td><td>{VIA_NAMES[c.via]}</td><td className="n">{decimal(c.length)} m</td><td className="n">{c.dn} mm</td><td className="n">{Math.round(c.fill * 100)} %</td><td>{c.wires.map((w) => `${w.circuit}: ${w.count} ${w.role} ${gauge(w.section)}`).join('; ')}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
      <section>
        <h2>Lista de materiais <button type="button" onClick={() => download(`${slug(doc.name)}-materiais.csv`, `\ufeff${materialsCsv(p)}`, 'text/csv')}>Baixar CSV</button></h2>
        <div className="materials">
          {groups.map((g) => (
            <table key={g}>
              <thead><tr><th>{g}</th><th className="n">Quantidade</th></tr></thead>
              <tbody>{p.materials.filter((m) => m.group === g).map((m) => <tr key={m.item}><td>{m.item}</td><td className="n">{m.quantity.toLocaleString('pt-BR')} {m.unit}</td></tr>)}</tbody>
            </table>
          ))}
        </div>
      </section>
      <p className="hint">Cálculo pelas tabelas da NBR 5410:2004. Diâmetro externo dos cabos e interno dos eletrodutos são valores típicos de catálogo: confira com o fabricante. O projeto não substitui um responsável técnico.</p>
    </div>
  );
}
