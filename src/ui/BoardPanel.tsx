import { localMark, tr } from '../i18n';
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

const mm = (value: number): string => (value * 2.54).toFixed(0);

export function BoardPanel({ store, board: client, sim }: { store: DocStore<CircuitDoc>; board: BoardClient; sim: SimClient }): React.ReactNode {
  useSyncExternalStore(client.subscribe, () => client.version);
  useSyncExternalStore(sim.subscribe, () => Math.floor(sim.version / 12));
  const { doc } = store;
  const { board } = doc;
  const layout = client.layout;
  const set = (change: Partial<Board>, quiet = false): void => store.commit({ ...doc, board: { ...store.doc.board, ...change } }, quiet);
  const most = sim.frame ? sim.extraction.net.parts.reduce((total, part) => {
    const at = sim.pinOffset.get(part.id) ?? 0;

    return Math.max(total, ...part.nodes.map((_, index) => Math.abs(sim.frame!.currents[at + index] ?? 0)));
  }, 0) : 0;
  const holds = traceAmps(board.trace, board.copper);
  const bad = Object.entries(board.joints).filter(([key]) => doc.parts.some((part) => key.startsWith(`${part.id}.`)));
  const moved = Object.keys(board.place).filter((id) => doc.parts.some((part) => part.id === id)).length;

  return (
    <aside className="inspector" aria-label={tr('Board properties')}>
      <h2>{tr('Board')}</h2>
      {client.tooBig && <p className="alert" role="alert">{tr('This circuit has too many parts for a single board (the limit is 150).')}</p>}
      {layout && (
        <dl className="stats">
          <div><dt>{tr('Size')}</dt><dd>{mm(layout.edge[2] - layout.edge[0])} × {mm(layout.edge[3] - layout.edge[1])} mm</dd></div>
          <div data-tip={tr('Plated holes that take the track from one side to the other.')}><dt>Vias</dt><dd>{layout.vias.length}</dd></div>
          <div data-tip={tr('Connections that didn\'t fit in the copper and became wire over the parts. More space between parts or a two-sided board reduces them.')}><dt>{tr('Jumper wires')}</dt><dd>{layout.jumpers.length}</dd></div>
          <div data-tip={tr('Current that heats the track by 10 °C, by the IPC-2221 formula for an outer track.')}><dt>{tr('Track takes')}</dt><dd>{formatValue(holds, 'A', 3)}</dd></div>
          <div data-tip={tr('Largest current at a terminal right now.')}><dt>{tr('Largest current')}</dt><dd>{formatValue(most, 'A', 3)}</dd></div>
        </dl>
      )}
      {most > holds && <p className="alert" role="alert">{tr('The current is more than the track takes. Use a wider track or 70 µm copper.')}</p>}
      {layout && layout.overlaps.length > 0 && <p className="alert" role="alert">{tr('Overlapping parts: ')}{layout.overlaps.slice(0, 4).map(([first, second]) => `${first} e ${second}`).join(', ')}.</p>}
      <SelectField label={tr('Board type')} value={board.kind} tip={tr('Fibreglass is the factory board, with copper on both sides. Phenolic is the home-made one, with copper only underneath. Perfboard comes drilled and is joined with wire and solder.')} options={[['fr4', tr('Fibreglass, 2 sides')], ['phenolic', tr('Home-made phenolic, 1 side')], ['perfboard', tr('Perfboard (ready drilled)')]]} onChange={(value) => set({ kind: value as Board['kind'] })} />
      {board.kind === 'fr4' && <SelectField label={tr('Mask colour')} value={board.color} options={Object.entries(MASKS).map(([key, mask]) => [key, mask.label])} onChange={(color) => set({ color })} />}
      {board.kind === 'fr4' && <SelectField label={tr('Pad finish')} value={board.finish} tip={tr('HASL is tin, silvery. ENIG is gold over nickel, flatter and more expensive.')} options={[['hasl', tr('Tin (HASL)')], ['enig', tr('Gold (ENIG)')]]} onChange={(value) => set({ finish: value as Board['finish'] })} />}
      <SelectField label={tr('Track width')} value={String(board.trace)} tip={tr('Wider takes more current, but doesn\'t pass between two neighbouring pins above 0.5 mm.')} options={TRACES.map((text) => [String(text), `${localMark(text)} mm`])} onChange={(value) => set({ trace: Number(value) })} />
      <SelectField label={tr('Copper')} value={String(board.copper)} tip={tr('Copper thickness. 35 µm is the common one (1 oz).')} options={[['35', '35 µm (1 oz)'], ['70', '70 µm (2 oz)']]} onChange={(value) => set({ copper: Number(value) })} />
      <SelectField label={tr('Board thickness')} value={String(board.thickness)} options={['0.8', '1.2', '1.6', '2'].map((text) => [text, `${localMark(text)} mm`])} onChange={(value) => set({ thickness: Number(value) })} />
      <label className="field" data-tip={tr('Brings the parts closer or farther compared with the drawing. It doesn\'t move the ones you dragged.')}><span>{tr('Space between parts: ')}{Math.round(board.spread * 100)}%</span><input type="range" aria-label={tr('Space between parts')} min={0.4} max={1.6} step={0.05} value={board.spread} onChange={(event) => set({ spread: Number(event.target.value) }, true)} /></label>
      <label className="field"><span>{tr('Rounded corners: ')}{localMark(board.corner)} mm</span><input type="range" aria-label={tr('Rounded corners')} min={0} max={6} step={0.5} value={board.corner} onChange={(event) => set({ corner: Number(event.target.value) }, true)} /></label>
      <CheckField label={tr('Mounting holes')} value={board.holes} onChange={(holes) => set({ holes })} />
      <CheckField label={tr('Printed text')} tip={tr('Silkscreen: outline, name and value of each part.')} value={board.silk} onChange={(silk) => set({ silk })} />
      {board.kind !== 'perfboard' && <CheckField label={tr('Ground plane')} tip={tr('Fills the free space with copper tied to ground. Reduces noise.')} value={board.pour} onChange={(pour) => set({ pour })} />}
      <h3>{tr('Solder')}</h3>
      <SelectField label={tr('Alloy')} value={board.alloy} tip={tr('With lead it is shiny. Lead-free is duller even when the joint is good.')} options={[['snpb', tr('Tin and lead 63/37')], ['sac', tr('Lead-free (SAC305)')]]} onChange={(value) => set({ alloy: value as Board['alloy'] })} />
      <label className="field"><span>{tr('Amount: ')}{Math.round(board.amount * 100)}%</span><input type="range" aria-label={tr('Amount of solder')} min={0.5} max={1.6} step={0.05} value={board.amount} onChange={(event) => set({ amount: Number(event.target.value) }, true)} /></label>
      <ValueField label={tr('Cold joint resistance')} unit="Ω" min={0.1} max={1e7} value={board.coldOhms} tip={tr('In real life it varies a lot and may come and go. Here it is a fixed value you choose.')} onChange={(coldOhms) => set({ coldOhms })} />
      {bad.length > 0 && <p className="hint">{tr('Faulty: ')}{bad.slice(0, 8).map(([key, otherJointState]) => `${key.slice(0, key.lastIndexOf('.'))} (${JOINTS.find(([jointState]) => jointState === otherJointState)![1].toLowerCase()})`).join(', ')}{bad.length > 8 ? '…' : ''}.</p>}
      <div className="row">
        <button type="button" disabled={bad.length === 0} onClick={() => set({ joints: {} })}>{tr('Redo the joints')}</button>
        <button type="button" disabled={moved === 0} data-tip={tr('Undoes what you dragged and returns to the automatic position.')} onClick={() => set({ place: {} })}>{tr('Tidy the parts')}</button>
        <button type="button" onClick={() => set({ ...defaultBoard(), on: true, joints: board.joints, place: board.place })}>{tr('Default board')}</button>
      </div>
      <p className="hint">{tr('Click a part or a joint to change only that one. On logic chips, supply and ground come in by themselves. The op-amp gets no supply connected, because the drawing doesn\'t show it.')}</p>
    </aside>
  );
}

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
    return <p className="hint">{tr('This mark only exists on the drawing. On the board it is a track.')}</p>;
  }

  return (
    <section className="stack joints" aria-label={tr('On the board')}>
      <h3>{tr('On the board')}</h3>
      <div className="row">
        <button type="button" onClick={turn} data-tip={tr('Turns 90° only on the board. The schematic doesn\'t change.')}>{tr('Turn on the board ')}<kbd>R</kbd></button>
        <button type="button" disabled={!board.place[part.id]} onClick={() => {
          const place = { ...board.place };
          delete place[part.id];
          store.commit({ ...doc, board: { ...board, place } });
        }}>{tr('Automatic position')}</button>
      </div>
      {pins.map((pin, index) => {
        const key = jointKey(part.id, index);

        return (
          <div key={key} className={joint === key ? 'picked' : undefined}>
            <SelectField label={tr('Joint of pin {0}', pin.name || index + 1)} value={board.joints[key] ?? 'ok'} options={JOINTS.filter(([jointState]) => jointState !== 'bridge' || neighbour(part, index) >= 0)} onChange={(value) => setJoint([key], value)} />
          </div>
        );
      })}
      {pins.length > 1 && <button type="button" onClick={() => setJoint(pins.map((_, index) => jointKey(part.id, index)), 'ok')}>{tr('Redo the joints of this part')}</button>}
      <p className="hint">{tr('A cold joint adds resistance to the pin, no solder opens the circuit and a bridge joins two pins. Too much or too little only changes the look.')}</p>
    </section>
  );
}
