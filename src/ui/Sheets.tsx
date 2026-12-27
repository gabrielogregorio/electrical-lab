import { Eye, EyeOff, Layers, Lock, LockOpen, Plus, Split, Trash2 } from 'lucide-react';
import { tr } from '../i18n';
import type { HouseDoc } from '../house/model';
import { addSheet, removeSheet, sheetsByKind, type Sheet } from '../house/sheets';
import { CheckField, TextField } from './widgets';

/** Layers made by the user: which one receives new things, which show and which cannot be touched. */
export function SheetList({ doc, active, onActive, commit }: { doc: HouseDoc; active: string; onActive: (id: string) => void; commit: (d: HouseDoc) => void }): React.ReactNode {
  const set = (id: string, change: Partial<Sheet>): void => commit({ ...doc, sheets: doc.sheets.map((s) => (s.id === id ? { ...s, ...change } : s)) });
  const count = (id: string): number => [doc.walls, doc.openings, doc.rooms, doc.devices, doc.items].flat().filter((q) => (q.sheet ?? '') === id).length;

  return (
    <section className="sheetlist" aria-label={tr('Layers')}>
      <h3><Layers />{tr('Layers')}</h3>
      {doc.sheets.map((s) => (
        <div key={s.id} className={s.id === active ? 'sheet on' : 'sheet'}>
          <TextField label={`${count(s.id)} ${count(s.id) === 1 ? 'item' : tr('items')}`} value={s.name} onChange={(name) => set(s.id, { name: name.trim() || s.name })} />
          <div className="row">
            <button type="button" aria-pressed={s.id === active} data-tip={tr('Whatever you place on the plan goes into it.')} onClick={() => onActive(s.id)}>{s.id === active ? tr('In use') : tr('Use it')}</button>
            <CheckField icon={s.hidden ? EyeOff : Eye} label={tr('Show')} value={!s.hidden} onChange={(on) => set(s.id, { hidden: !on })} />
            <CheckField icon={s.locked ? Lock : LockOpen} label={tr('Lock')} tip={tr('Nothing in it can be moved or deleted on the plan.')} value={s.locked} onChange={(locked) => set(s.id, { locked })} />
            {s.id && <button type="button" className="danger" data-tip={tr('Its items go back to the main one.')} onClick={() => {
              commit(removeSheet(doc, s.id));
              onActive('');
            }}><Trash2 />{tr('Remove')}</button>}
          </div>
        </div>
      ))}
      <div className="row">
        <button type="button" onClick={() => {
          const made = addSheet(doc);
          commit(made.doc);
          onActive(made.id);
        }}><Plus />{tr('New layer')}</button>
        <button type="button" data-tip={tr('Walls in the main one, electrical points in another and furniture in a third.')} onClick={() => commit(sheetsByKind(doc))}><Split />{tr('Split by type')}</button>
      </div>
      <p className="hint">{tr('To move something to another layer, select it and use the Layer field. Hiding only affects the plan drawing: the calculation and the 3D keep everything.')}</p>
    </section>
  );
}
