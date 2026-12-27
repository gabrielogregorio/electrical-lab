import { localMark, tr } from '../i18n';
import { join, loops, type Feed } from '../house/feed';
import type { Circuit, Project } from '../house/electrical';
import { carries, type Carried, type Device, type HouseDoc } from '../house/model';
import { BREAKERS, SECTIONS } from '../house/norm';
import { CheckField, SelectField } from './widgets';

const NAMES: Record<Device['kind'], string> = { light: tr('lamp'), sconce: tr('wall light'), switch: tr('toggle'), outlet: tr('outlet'), appliance: tr('equipment'), board: tr('panel') };
const mm = (v: number): string => `${localMark(v)} mm²`;

/** Where the point takes its power from and which wires it uses. */
export function Feeding({ doc, d, project, circuit: c, set, commit }: { doc: HouseDoc; d: Device; project: Project; circuit?: Circuit; set: (change: Partial<Device>) => void; commit: (d: HouseDoc) => void }): React.ReactNode {
  if (d.kind === 'board') {
    return null;
  }

  // Conduits only cross one slab at a time.
  const same = (q: Device): number => Number(q.floor === d.floor) * 2 + Number(project.roomOf.get(q.id) === project.roomOf.get(d.id));
  const near = doc.devices.filter((q) => q.id !== d.id && Math.abs(q.floor - d.floor) <= 1 && !loops(doc.devices, d.id, q.id)).sort((a, b) => same(b) - same(a));
  const source = doc.devices.find((q) => q.id === d.from);
  const why = project.dead.get(d.id);
  const mine = c && doc.overrides.circuits[c.key];
  const size = (change: { section?: number; breaker?: number }): void => {
    const next = { ...mine, ...change };
    const circuits = { ...doc.overrides.circuits, [c!.key]: next };

    if (next.section === undefined && next.breaker === undefined) {
      delete circuits[c!.key];
    }

    commit({ ...doc, overrides: { ...doc.overrides, circuits } });
  };
  const from = (v: string): void => {
    if (v === 'auto' || v === 'off') {
      set({ feed: v, from: '' });

      return;
    }

    if (d.kind === 'switch' && d.feed !== 'path') {
      commit(join(doc, v, d.id) ?? doc);

      return;
    }

    const own = doc.devices.find((q) => q.id === v)?.kind === 'board';
    set({ feed: own || d.feed !== 'splice' ? 'path' : 'splice', from: v });
  };

  const conductors: [Carried, string][] = d.kind === 'switch' ? [['neutral', tr('Neutral')], ['earth', tr('Ground')]] : [['phase', tr('Phase')], ['neutral', tr('Neutral')], ['earth', tr('Ground')]];

  return (
    <fieldset>
      <SelectField label={tr('Fed from')} tip={tr('Where the conduit of this point comes from. You can also pull it on the plan, with the Join points tool.')} value={source && d.feed !== 'off' ? d.from : d.feed === 'off' ? 'off' : 'auto'} options={[['auto', tr('The app chooses')], ['off', tr('Nothing, leave it loose')], ...near.map((q): [string, string] => [q.id, `${q.name || q.id}, ${NAMES[q.kind]}, ${project.roomOf.get(q.id)?.name ?? tr('outside')}${q.floor === d.floor ? '' : ` (${doc.floors[q.floor]})`}`])]} onChange={from} />
      {source && source.kind !== 'board' && <SelectField label={tr('Wires')} value={d.feed} options={[['splice', tr('The same as {0}', source.name || source.id)], ['path', tr('Its own, back to the panel')]]} onChange={(v) => (v === 'splice' && d.kind === 'switch' ? commit(join(doc, source.id, d.id) ?? doc) : set({ feed: v as Feed }))} />}
      {d.feed === 'off' ? <button type="button" onClick={() => set({ feed: 'auto', from: '' })}>{tr('Connect by the shortest way')}</button> : <button type="button" className="danger" onClick={() => set({ feed: 'off', from: '' })}>{tr('Disconnect this point')}</button>}
      {d.kind !== 'appliance' && d.feed !== 'off' && (
        <>
          <p className="hint">{tr('Wires that reach here')}</p>
          <div className="row">{conductors.map(([role, label]) => <CheckField key={role} label={label} value={carries(doc.settings, d, role)} onChange={(on) => set({ wires: { ...d.wires, [role]: on } })} />)}</div>
          {d.kind === 'switch' && <p className="hint">{tr('The phase comes in and the switched wire (white) goes out to the lamp. Neutral is only needed by a smart switch.')}</p>}
        </>
      )}
      {why && d.feed !== 'off' && <p className="alert">{tr('No power: ')}{why}.</p>}
      {c && (
        <>
          <div className="row">
            <SelectField label={tr('Cable of circuit {0}', c.id)} value={String(mine?.section ?? 'auto')} options={[['auto', tr('Automatic{0}', c.suggested ? `: ${mm(c.suggested.section)}` : '')], ...SECTIONS.map((s): [string, string] => [String(s), mm(s)])]} onChange={(v) => size({ section: v === 'auto' ? undefined : Number(v) })} />
            <SelectField label={tr('Breaker')} value={String(mine?.breaker ?? 'auto')} options={[['auto', tr('Automatic{0}', c.suggested ? `: ${c.suggested.breaker} A` : '')], ...BREAKERS.map((b): [string, string] => [String(b), `${b} A`])]} onChange={(v) => size({ breaker: v === 'auto' ? undefined : Number(v) })} />
          </div>
          {c.devices.length > 1 && <p className="hint">{tr('On this circuit: ')}{c.devices.map((id) => doc.devices.find((q) => q.id === id)?.name || id).join(', ')}.</p>}
          {c.faults.map((f) => <p key={f} className="alert">{tr('Not enough: ')}{f}.</p>)}
          {c.faults.length > 0 && c.needed && <button type="button" onClick={() => size({ section: c.needed!.section, breaker: c.needed!.breaker })}>{tr('Use ')}{tr('{0} and {1} A', mm(c.needed.section), c.needed.breaker)}</button>}
        </>
      )}
    </fieldset>
  );
}

/** Every place a light can be turned on and off from. */
export function LightSwitches({ doc, d, project, commit }: { doc: HouseDoc; d: Device; project: Project; commit: (d: HouseDoc) => void }): React.ReactNode {
  const all = doc.devices.filter((q) => q.kind === 'switch');
  const mine = all.filter((q) => q.controls.includes(d.id));
  const name = (q: Device): string => `${q.name || q.id}, ${project.roomOf.get(q.id)?.name ?? tr('outside')}${doc.floors.length > 1 ? `, ${doc.floors[q.floor]}` : ''}`;
  const set = (id: string, on: boolean): void => commit({ ...doc, devices: doc.devices.map((q) => (q.id === id ? { ...q, controls: on ? [...q.controls, d.id] : q.controls.filter((c) => c !== d.id) } : q)) });

  return (
    <fieldset>
      <legend>{tr('Switches of this light')}</legend>
      {mine.length === 0 && <p className="hint">{tr('None. The light is always on.')}</p>}
      {mine.map((q) => <div key={q.id} className="linked"><span>{name(q)}</span><button type="button" onClick={() => set(q.id, false)}>{tr('Take off')}</button></div>)}
      {all.length > mine.length && <SelectField label={mine.length === 1 ? tr('Also switch it from another place (three-way)') : tr('Add a switch')} value="" options={[['', tr('Choose the switch')], ...all.filter((q) => !mine.includes(q)).sort((a, b) => Number(b.floor === d.floor) - Number(a.floor === d.floor)).map((q): [string, string] => [q.id, name(q)])]} onChange={(v) => v && set(v, true)} />}
    </fieldset>
  );
}
