import { localMark, tr } from '../i18n';
import { join, loops, type Feed } from '../house/feed';
import type { Circuit, Project } from '../house/electrical';
import { carries, type Carried, type Device, type HouseDoc } from '../house/model';
import { BREAKERS, SECTIONS } from '../house/norm';
import { CheckField, SelectField } from './widgets';

const NAMES: Record<Device['kind'], string> = { light: tr('lamp'), sconce: tr('wall light'), switch: tr('toggle'), outlet: tr('outlet'), appliance: tr('equipment'), board: tr('panel') };
const mm = (value: number): string => `${localMark(value)} mm²`;

export function Feeding({ doc, d: otherDevice, project, circuit: circuit, set, commit }: { doc: HouseDoc; d: Device; project: Project; circuit?: Circuit; set: (change: Partial<Device>) => void; commit: (house: HouseDoc) => void }): React.ReactNode {
  if (otherDevice.kind === 'board') {
    return null;
  }

  // Conduits only cross one slab at a time.
  const same = (device: Device): number => Number(device.floor === otherDevice.floor) * 2 + Number(project.roomOf.get(device.id) === project.roomOf.get(otherDevice.id));
  const near = doc.devices.filter((device) => device.id !== otherDevice.id && Math.abs(device.floor - otherDevice.floor) <= 1 && !loops(doc.devices, otherDevice.id, device.id)).sort((left, right) => same(right) - same(left));
  const source = doc.devices.find((device) => device.id === otherDevice.from);
  const why = project.dead.get(otherDevice.id);
  const mine = circuit && doc.overrides.circuits[circuit.key];
  const size = (change: { section?: number; breaker?: number }): void => {
    const next = { ...mine, ...change };
    const circuits = { ...doc.overrides.circuits, [circuit!.key]: next };

    if (next.section === undefined && next.breaker === undefined) {
      delete circuits[circuit!.key];
    }

    commit({ ...doc, overrides: { ...doc.overrides, circuits } });
  };
  const from = (value: string): void => {
    if (value === 'auto' || value === 'off') {
      set({ feed: value, from: '' });

      return;
    }

    if (otherDevice.kind === 'switch' && otherDevice.feed !== 'path') {
      commit(join(doc, value, otherDevice.id) ?? doc);

      return;
    }

    const own = doc.devices.find((device) => device.id === value)?.kind === 'board';
    set({ feed: own || otherDevice.feed !== 'splice' ? 'path' : 'splice', from: value });
  };

  const conductors: [Carried, string][] = otherDevice.kind === 'switch' ? [['neutral', tr('Neutral')], ['earth', tr('Ground')]] : [['phase', tr('Phase')], ['neutral', tr('Neutral')], ['earth', tr('Ground')]];

  return (
    <fieldset>
      <SelectField label={tr('Fed from')} tip={tr('Where the conduit of this point comes from. You can also pull it on the plan, with the Join points tool.')} value={source && otherDevice.feed !== 'off' ? otherDevice.from : otherDevice.feed === 'off' ? 'off' : 'auto'} options={[['auto', tr('The app chooses')], ['off', tr('Nothing, leave it loose')], ...near.map((device): [string, string] => [device.id, `${device.name || device.id}, ${NAMES[device.kind]}, ${project.roomOf.get(device.id)?.name ?? tr('outside')}${device.floor === otherDevice.floor ? '' : ` (${doc.floors[device.floor]})`}`])]} onChange={from} />
      {source && source.kind !== 'board' && <SelectField label={tr('Wires')} value={otherDevice.feed} options={[['splice', tr('The same as {0}', source.name || source.id)], ['path', tr('Its own, back to the panel')]]} onChange={(value) => (value === 'splice' && otherDevice.kind === 'switch' ? commit(join(doc, source.id, otherDevice.id) ?? doc) : set({ feed: value as Feed }))} />}
      {otherDevice.feed === 'off' ? <button type="button" onClick={() => set({ feed: 'auto', from: '' })}>{tr('Connect by the shortest way')}</button> : <button type="button" className="danger" onClick={() => set({ feed: 'off', from: '' })}>{tr('Disconnect this point')}</button>}
      {otherDevice.kind !== 'appliance' && otherDevice.feed !== 'off' && (
        <>
          <p className="hint">{tr('Wires that reach here')}</p>
          <div className="row">{conductors.map(([role, label]) => <CheckField key={role} label={label} value={carries(doc.settings, otherDevice, role)} onChange={(on) => set({ wires: { ...otherDevice.wires, [role]: on } })} />)}</div>
          {otherDevice.kind === 'switch' && <p className="hint">{tr('The phase comes in and the switched wire (white) goes out to the lamp. Neutral is only needed by a smart switch.')}</p>}
        </>
      )}
      {why && otherDevice.feed !== 'off' && <p className="alert">{tr('No power: ')}{why}.</p>}
      {circuit && (
        <>
          <div className="row">
            <SelectField label={tr('Cable of circuit {0}', circuit.id)} value={String(mine?.section ?? 'auto')} options={[['auto', tr('Automatic{0}', circuit.suggested ? `: ${mm(circuit.suggested.section)}` : '')], ...SECTIONS.map((section): [string, string] => [String(section), mm(section)])]} onChange={(value) => size({ section: value === 'auto' ? undefined : Number(value) })} />
            <SelectField label={tr('Breaker')} value={String(mine?.breaker ?? 'auto')} options={[['auto', tr('Automatic{0}', circuit.suggested ? `: ${circuit.suggested.breaker} A` : '')], ...BREAKERS.map((breaker): [string, string] => [String(breaker), `${breaker} A`])]} onChange={(value) => size({ breaker: value === 'auto' ? undefined : Number(value) })} />
          </div>
          {circuit.devices.length > 1 && <p className="hint">{tr('On this circuit: ')}{circuit.devices.map((id) => doc.devices.find((device) => device.id === id)?.name || id).join(', ')}.</p>}
          {circuit.faults.map((fault) => <p key={fault} className="alert">{tr('Not enough: ')}{fault}.</p>)}
          {circuit.faults.length > 0 && circuit.needed && <button type="button" onClick={() => size({ section: circuit.needed!.section, breaker: circuit.needed!.breaker })}>{tr('Use ')}{tr('{0} and {1} A', mm(circuit.needed.section), circuit.needed.breaker)}</button>}
        </>
      )}
    </fieldset>
  );
}

export function LightSwitches({ doc, d: otherDevice, project, commit }: { doc: HouseDoc; d: Device; project: Project; commit: (house: HouseDoc) => void }): React.ReactNode {
  const all = doc.devices.filter((device) => device.kind === 'switch');
  const mine = all.filter((device) => device.controls.includes(otherDevice.id));
  const name = (device: Device): string => `${device.name || device.id}, ${project.roomOf.get(device.id)?.name ?? tr('outside')}${doc.floors.length > 1 ? `, ${doc.floors[device.floor]}` : ''}`;
  const set = (id: string, on: boolean): void => commit({ ...doc, devices: doc.devices.map((device) => (device.id === id ? { ...device, controls: on ? [...device.controls, otherDevice.id] : device.controls.filter((control) => control !== otherDevice.id) } : device)) });

  return (
    <fieldset>
      <legend>{tr('Switches of this light')}</legend>
      {mine.length === 0 && <p className="hint">{tr('None. The light is always on.')}</p>}
      {mine.map((device) => <div key={device.id} className="linked"><span>{name(device)}</span><button type="button" onClick={() => set(device.id, false)}>{tr('Take off')}</button></div>)}
      {all.length > mine.length && <SelectField label={mine.length === 1 ? tr('Also switch it from another place (three-way)') : tr('Add a switch')} value="" options={[['', tr('Choose the switch')], ...all.filter((device) => !mine.includes(device)).sort((left, right) => Number(right.floor === otherDevice.floor) - Number(left.floor === otherDevice.floor)).map((device): [string, string] => [device.id, name(device)])]} onChange={(value) => value && set(value, true)} />}
    </fieldset>
  );
}
