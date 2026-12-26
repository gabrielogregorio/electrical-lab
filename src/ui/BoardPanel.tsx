import { useSyncExternalStore } from 'react';
import { CATALOG } from '../circuit/catalog';
import type { CircuitDoc, Part } from '../circuit/document';
import { formatValue } from '../circuit/units';
import { defaultBoard, JOINTS, MASKS, traceAmps, TRACES, type Board, type JointState } from '../board/model';
import { jointKey, neighbour } from '../board/solder';
import type { BoardClient } from './boardClient';
import type { SimClient } from './simClient';
import type { DocStore } from './store';
import { CheckField, SelectField, ValueField } from './widgets';

const mm = (v: number): string => (v * 2.54).toFixed(0);

/** Settings of the whole board, shown when nothing is selected. */
export function BoardPanel({ store, board: client, sim }: { store: DocStore<CircuitDoc>; board: BoardClient; sim: SimClient }): React.ReactNode {
  useSyncExternalStore(client.subscribe, () => client.version);
  useSyncExternalStore(sim.subscribe, () => Math.floor(sim.version / 12));
  const { doc } = store;
  const { board } = doc;
  const l = client.layout;
  const set = (change: Partial<Board>, quiet = false): void => store.commit({ ...doc, board: { ...store.doc.board, ...change } }, quiet);
  const most = sim.frame ? sim.extraction.net.parts.reduce((n, p) => {
    const at = sim.pinOffset.get(p.id) ?? 0;

    return Math.max(n, ...p.nodes.map((_, k) => Math.abs(sim.frame!.currents[at + k] ?? 0)));
  }, 0) : 0;
  const holds = traceAmps(board.trace, board.copper);
  const bad = Object.entries(board.joints).filter(([key]) => doc.parts.some((p) => key.startsWith(`${p.id}.`)));
  const moved = Object.keys(board.place).filter((id) => doc.parts.some((p) => p.id === id)).length;

  return (
    <aside className="inspector" aria-label="Propriedades da placa">
      <h2>Placa</h2>
      {client.tooBig && <p className="alert" role="alert">Este circuito tem peças demais para uma placa só (o limite é 150).</p>}
      {l && (
        <dl className="stats">
          <div><dt>Tamanho</dt><dd>{mm(l.edge[2] - l.edge[0])} × {mm(l.edge[3] - l.edge[1])} mm</dd></div>
          <div data-tip="Furos metalizados que passam a trilha de uma face para a outra."><dt>Vias</dt><dd>{l.vias.length}</dd></div>
          <div data-tip="Ligações que não couberam no cobre e viraram fio por cima das peças. Mais espaço entre peças ou placa de duas faces diminui isso."><dt>Fios de ponte</dt><dd>{l.jumpers.length}</dd></div>
          <div data-tip="Corrente que esquenta a trilha em 10 °C, pela fórmula da IPC-2221 para trilha externa."><dt>Trilha aguenta</dt><dd>{formatValue(holds, 'A', 3)}</dd></div>
          <div data-tip="Maior corrente num terminal neste instante."><dt>Maior corrente</dt><dd>{formatValue(most, 'A', 3)}</dd></div>
        </dl>
      )}
      {most > holds && <p className="alert" role="alert">A corrente passa do que a trilha aguenta. Use trilha mais larga ou cobre de 70 µm.</p>}
      {l && l.overlaps.length > 0 && <p className="alert" role="alert">Peças sobrepostas: {l.overlaps.slice(0, 4).map(([a, b]) => `${a} e ${b}`).join(', ')}.</p>}
      <SelectField label="Tipo de placa" value={board.kind} tip="Fibra de vidro é a placa de fábrica, com cobre nas duas faces. Fenolite é a caseira, com cobre só embaixo. Ilhada vem furada e se liga com fio e solda." options={[['fr4', 'Fibra de vidro, 2 faces'], ['fenolite', 'Fenolite caseira, 1 face'], ['ilhada', 'Ilhada (padrão furada)']]} onChange={(v) => set({ kind: v as Board['kind'] })} />
      {board.kind === 'fr4' && <SelectField label="Cor do verniz" value={board.color} options={Object.entries(MASKS).map(([k, m]) => [k, m.label])} onChange={(color) => set({ color })} />}
      {board.kind === 'fr4' && <SelectField label="Acabamento das ilhas" value={board.finish} tip="HASL é estanho, prateado. ENIG é ouro sobre níquel, mais plano e mais caro." options={[['hasl', 'Estanho (HASL)'], ['enig', 'Ouro (ENIG)']]} onChange={(v) => set({ finish: v as Board['finish'] })} />}
      <SelectField label="Largura da trilha" value={String(board.trace)} tip="Mais larga aguenta mais corrente, mas não passa entre dois pinos vizinhos acima de 0,5 mm." options={TRACES.map((t) => [String(t), `${String(t).replace('.', ',')} mm`])} onChange={(v) => set({ trace: Number(v) })} />
      <SelectField label="Cobre" value={String(board.copper)} tip="Espessura do cobre. 35 µm é o comum (1 oz)." options={[['35', '35 µm (1 oz)'], ['70', '70 µm (2 oz)']]} onChange={(v) => set({ copper: Number(v) })} />
      <SelectField label="Espessura da placa" value={String(board.thickness)} options={['0.8', '1.2', '1.6', '2'].map((t) => [t, `${t.replace('.', ',')} mm`])} onChange={(v) => set({ thickness: Number(v) })} />
      <label className="field" data-tip="Aproxima ou afasta as peças em relação ao desenho. Não muda as que você arrastou."><span>Espaço entre peças: {Math.round(board.spread * 100)}%</span><input type="range" aria-label="Espaço entre peças" min={0.4} max={1.6} step={0.05} value={board.spread} onChange={(e) => set({ spread: Number(e.target.value) }, true)} /></label>
      <label className="field"><span>Cantos arredondados: {String(board.corner).replace('.', ',')} mm</span><input type="range" aria-label="Cantos arredondados" min={0} max={6} step={0.5} value={board.corner} onChange={(e) => set({ corner: Number(e.target.value) }, true)} /></label>
      <CheckField label="Furos de fixação" value={board.holes} onChange={(holes) => set({ holes })} />
      <CheckField label="Textos impressos" tip="Serigrafia: contorno, nome e valor de cada peça." value={board.silk} onChange={(silk) => set({ silk })} />
      {board.kind !== 'ilhada' && <CheckField label="Plano de terra" tip="Preenche o espaço livre com cobre ligado ao terra. Diminui ruído." value={board.pour} onChange={(pour) => set({ pour })} />}
      <h3>Solda</h3>
      <SelectField label="Liga" value={board.alloy} tip="Com chumbo fica brilhante. Sem chumbo fica mais fosca mesmo quando está boa." options={[['snpb', 'Estanho e chumbo 63/37'], ['sac', 'Sem chumbo (SAC305)']]} onChange={(v) => set({ alloy: v as Board['alloy'] })} />
      <label className="field"><span>Quantidade: {Math.round(board.amount * 100)}%</span><input type="range" aria-label="Quantidade de solda" min={0.5} max={1.6} step={0.05} value={board.amount} onChange={(e) => set({ amount: Number(e.target.value) }, true)} /></label>
      <ValueField label="Resistência da solda fria" unit="Ω" min={0.1} max={1e7} value={board.coldOhms} tip="Na vida real varia muito e pode ir e voltar. Aqui é um valor fixo, que você escolhe." onChange={(coldOhms) => set({ coldOhms })} />
      {bad.length > 0 && <p className="hint">Com defeito: {bad.slice(0, 8).map(([key, s]) => `${key.slice(0, key.lastIndexOf('.'))} (${JOINTS.find(([q]) => q === s)![1].toLowerCase()})`).join(', ')}{bad.length > 8 ? '…' : ''}.</p>}
      <div className="row">
        <button type="button" disabled={bad.length === 0} onClick={() => set({ joints: {} })}>Refazer soldas</button>
        <button type="button" disabled={moved === 0} data-tip="Desfaz o que você arrastou e volta à posição automática." onClick={() => set({ place: {} })}>Arrumar peças</button>
        <button type="button" onClick={() => set({ ...defaultBoard(), on: true, joints: board.joints, place: board.place })}>Placa padrão</button>
      </div>
      <p className="hint">Clique numa peça ou numa solda para mudar só ela. Nos chips lógicos, alimentação e terra entram sozinhos. O amp-op fica sem alimentação ligada, porque o desenho não a mostra.</p>
    </aside>
  );
}

/** Position and joints of the selected part. */
export function BoardPart({ store, part, joint, turn }: { store: DocStore<CircuitDoc>; part: Part; joint: string; turn: () => void }): React.ReactNode {
  const { doc } = store;
  const { board } = doc;
  const pins = CATALOG[part.type].pins(part.props);
  const setJoint = (keys: string[], state: string): void => {
    const joints = { ...board.joints };
    keys.forEach((key) => {
      if (state === 'ok') {
        delete joints[key];
      } else {
        joints[key] = state as JointState;
      }
    });
    store.commit({ ...doc, board: { ...board, joints } });
  };

  if (part.type === 'ground' || part.type === 'label' || part.type === 'text') {
    return <p className="hint">Esta marca só existe no desenho. Na placa ela é trilha.</p>;
  }

  return (
    <section className="stack joints" aria-label="Na placa">
      <h3>Na placa</h3>
      <div className="row">
        <button type="button" onClick={turn} data-tip="Gira 90° só na placa. O esquema não muda.">Girar na placa <kbd>R</kbd></button>
        <button type="button" disabled={!board.place[part.id]} onClick={() => {
          const place = { ...board.place };
          delete place[part.id];
          store.commit({ ...doc, board: { ...board, place } });
        }}>Posição automática</button>
      </div>
      {pins.map((p, k) => {
        const key = jointKey(part.id, k);

        return (
          <div key={key} className={joint === key ? 'picked' : undefined}>
            <SelectField label={`Solda do pino ${p.name || k + 1}`} value={board.joints[key] ?? 'ok'} options={JOINTS.filter(([s]) => s !== 'bridge' || neighbour(part, k) >= 0)} onChange={(v) => setJoint([key], v)} />
          </div>
        );
      })}
      {pins.length > 1 && <button type="button" onClick={() => setJoint(pins.map((_, k) => jointKey(part.id, k)), 'ok')}>Refazer soldas desta peça</button>}
      <p className="hint">Solda fria põe resistência no pino, sem solda abre o circuito e a ponte junta dois pinos. Demais ou de menos muda só a aparência.</p>
    </section>
  );
}
