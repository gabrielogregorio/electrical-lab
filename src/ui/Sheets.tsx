import type { HouseDoc } from '../house/model';
import { addSheet, removeSheet, sheetsByKind, type Sheet } from '../house/sheets';
import { CheckField, TextField } from './widgets';

/** Layers made by the user: which one receives new things, which show and which cannot be touched. */
export function SheetList({ doc, active, onActive, commit }: { doc: HouseDoc; active: string; onActive: (id: string) => void; commit: (d: HouseDoc) => void }): React.ReactNode {
  const set = (id: string, change: Partial<Sheet>): void => commit({ ...doc, sheets: doc.sheets.map((s) => (s.id === id ? { ...s, ...change } : s)) });
  const count = (id: string): number => [doc.walls, doc.openings, doc.rooms, doc.devices, doc.items].flat().filter((q) => (q.sheet ?? '') === id).length;

  return (
    <section className="sheetlist" aria-label="Camadas">
      <h3>Camadas</h3>
      {doc.sheets.map((s) => (
        <div key={s.id} className={s.id === active ? 'sheet on' : 'sheet'}>
          <TextField label={`${count(s.id)} ${count(s.id) === 1 ? 'item' : 'itens'}`} value={s.name} onChange={(name) => set(s.id, { name: name.trim() || s.name })} />
          <div className="row">
            <button type="button" aria-pressed={s.id === active} data-tip="O que você colocar na planta entra nela." onClick={() => onActive(s.id)}>{s.id === active ? 'Em uso' : 'Usar'}</button>
            <CheckField label="Mostrar" value={!s.hidden} onChange={(on) => set(s.id, { hidden: !on })} />
            <CheckField label="Travar" tip="Não deixa mover nem apagar na planta." value={s.locked} onChange={(locked) => set(s.id, { locked })} />
            {s.id && <button type="button" className="danger" data-tip="Os itens dela voltam para a principal." onClick={() => {
              commit(removeSheet(doc, s.id));
              onActive('');
            }}>Remover</button>}
          </div>
        </div>
      ))}
      <div className="row">
        <button type="button" onClick={() => {
          const made = addSheet(doc);
          commit(made.doc);
          onActive(made.id);
        }}>Nova camada</button>
        <button type="button" data-tip="Paredes na principal, pontos elétricos em uma e móveis em outra." onClick={() => commit(sheetsByKind(doc))}>Separar por tipo</button>
      </div>
      <p className="hint">Para mudar algo de camada, selecione e use o campo Camada. Esconder vale só para o desenho da planta: o cálculo e o 3D continuam com tudo.</p>
    </section>
  );
}
