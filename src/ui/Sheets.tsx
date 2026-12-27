import { Eye, EyeOff, Layers, Lock, LockOpen, Plus, Split, Trash2 } from 'lucide-react';
import { tr } from '../i18n';
import type { HouseDoc } from '../house/model';
import { addSheet, removeSheet, sheetsByKind, type Sheet } from '../house/sheets';
import { CheckField, TextField } from './widgets';

export function SheetList({ doc, active, onActive, commit }: { doc: HouseDoc; active: string; onActive: (id: string) => void; commit: (house: HouseDoc) => void }): React.ReactNode {
  const set = (id: string, change: Partial<Sheet>): void => commit({ ...doc, sheets: doc.sheets.map((sheet) => (sheet.id === id ? { ...sheet, ...change } : sheet)) });
  const count = (id: string): number => [doc.walls, doc.openings, doc.rooms, doc.devices, doc.items].flat().filter((entity) => (entity.sheet ?? '') === id).length;

  return (
    <section className="sheetlist" aria-label={tr('Layers')}>
      <h3><Layers />{tr('Layers')}</h3>
      {doc.sheets.map((sheet) => (
        <div key={sheet.id} className={sheet.id === active ? 'sheet on' : 'sheet'}>
          <TextField label={`${count(sheet.id)} ${count(sheet.id) === 1 ? 'item' : tr('items')}`} value={sheet.name} onChange={(name) => set(sheet.id, { name: name.trim() || sheet.name })} />
          <div className="row">
            <button type="button" aria-pressed={sheet.id === active} data-tip={tr('Whatever you place on the plan goes into it.')} onClick={() => onActive(sheet.id)}>{sheet.id === active ? tr('In use') : tr('Use it')}</button>
            <CheckField icon={sheet.hidden ? EyeOff : Eye} label={tr('Show')} value={!sheet.hidden} onChange={(on) => set(sheet.id, { hidden: !on })} />
            <CheckField icon={sheet.locked ? Lock : LockOpen} label={tr('Lock')} tip={tr('Nothing in it can be moved or deleted on the plan.')} value={sheet.locked} onChange={(locked) => set(sheet.id, { locked })} />
            {sheet.id && <button type="button" className="danger" data-tip={tr('Its items go back to the main one.')} onClick={() => {
              commit(removeSheet(doc, sheet.id));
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
