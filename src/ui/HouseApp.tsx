import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { duplicate, removeItems, reshapeWall, setPlace, splitWall } from '../house/edit';
import { SLACK, VIA_NAMES, circuitsCsv, conduitsCsv, cutsCsv, designProject, materialsCsv, type Project } from '../house/electrical';
import { addFloor, onFloor, removeFloor, withFloor } from '../house/floors';
import { detach } from '../house/feed';
import { ITEMS, nearestPlug, newItem, usage } from '../house/items';
import { APPLIANCES, LINKS, ROOM_USES, connectionOf, devicePoint, emptyHouse, inGround, offWall, onCeiling, readHouse, wallLength, type Device, type HouseDoc, type HouseSettings, type Link, type RoomUse } from '../house/model';
import { maxPull } from '../house/norm';
import { findProblems, type ProblemKind } from '../house/problems';
import { assign, hiddenIds, lockedIds, stamp } from '../house/sheets';
import { sampleHouse, sampleStudio, sampleThreeFloors, sampleTwoFloors } from '../house/samples';
import { suggestDevices } from '../house/suggest';
import { ModuleTabs } from './App';
import { Architecture, ArchPanel, ArchTools, ColorField } from './Architecture';
import type { ArchTool } from './archScene';
import { Board } from './Board';
import { carry } from './carry';
import { Elevation } from './Elevation';
import { Feeding, LightSwitches } from './Feeding';
import { Icon, ModelIcon, type IconName } from './Icons';
import { House3D, type House3DHandle } from './House3D';
import { KIND_COLORS, KIND_NAMES, Plan, decimal, gauge, lightLetters, planBounds, wireMetres, type FloorStore, type HouseTool, type Layer } from './Plan';
import { PROBLEMS } from './Marks';
import { SheetList } from './Sheets';
import { SizingSheet } from './Sizing';
import { Wiring } from './Wiring';
import { DocStore, download, pickFile, restore, slug, useStore } from './store';
import { MenuFilter, matches, CheckField, Dialog, ExportDialog, KeyBar, SelectField, TextField, ValueField, typing, type ExportRow, type KeyRow } from './widgets';

const KEY = 'bancada.casa';
const store = new DocStore<HouseDoc>(restore(KEY, readHouse, sampleHouse), KEY);

type View = 'planta' | 'parede' | '3d' | 'arquitetura' | 'quadro' | 'normas';
const VIEWS: [View, string, string][] = [['planta', 'Planta', 'Desenhe a casa e coloque os pontos.'], ['parede', 'Onde quebrar', 'Cada parede de frente, com as medidas dos rasgos.'], ['3d', '3D', 'A casa em pé, com tubos, fios e aparelhos.'], ['arquitetura', 'Arquitetura', 'A casa inteira com telhado, cores, móveis, sol e sombras.'], ['quadro', 'Quadro e materiais', 'Cargas, metragem dos fios, unifilar e lista de compra.'], ['normas', 'Dimensionar e normas', 'Escolha bitola, disjuntor e eletroduto, veja a ocupação e quais regras valem.']];
const LAYERS: [Layer, string][] = [['dims', 'Medidas'], ['points', 'Pontos'], ['conduits', 'Eletrodutos'], ['wires', 'Circuitos no traço'], ['lengths', 'Metragem'], ['cuts', 'Onde quebrar'], ['items', 'Aparelhos e móveis']];

interface ToolItem {
  label: string;
  icon?: IconName;
  /** Name of the 3D model that illustrates it. */
  model?: string;
  tool: HouseTool;
  hot?: string;
  tip?: string;
}

const STRUCTURE: ToolItem[] = [
  { label: 'Selecionar', icon: 'select', tool: { kind: 'select' }, hot: 'V', tip: 'Clique seleciona, arrastar move.' },
  { label: 'Parede', icon: 'wall', tool: { kind: 'wall' }, hot: 'P', tip: 'Clique em cada canto. Fechando o contorno, vira cômodo.' },
  { label: 'Porta', icon: 'door', tool: { kind: 'opening', opening: 'door' }, hot: '1', tip: 'Clique na parede.' },
  { label: 'Janela', icon: 'window', tool: { kind: 'opening', opening: 'window' }, hot: '2', tip: 'Clique na parede.' },
  { label: 'Vão livre', icon: 'gap', tool: { kind: 'opening', opening: 'gap' }, hot: '3', tip: 'Passagem sem porta.' },
  { label: 'Nome do cômodo', icon: 'room', tool: { kind: 'room' }, hot: 'C', tip: 'O uso do cômodo define os mínimos da norma.' },
  { label: 'Trena', icon: 'measure', tool: { kind: 'measure' }, hot: 'M', tip: 'Clique em dois pontos para medir a distância em linha reta.' },
];
const ELECTRIC: ToolItem[] = [
  { label: 'Ligar pontos', icon: 'link', tool: { kind: 'link' }, hot: 'W', tip: 'Arraste de quem tem energia até quem vai receber: do quadro para a tomada, de uma tomada para outra, do interruptor para a lâmpada. Repetir a mesma ligação desfaz.' },
  { label: 'Desligar', icon: 'unlink', tool: { kind: 'unlink' }, hot: 'X', tip: 'Clique numa linha para cortar o trecho, clique num ponto para soltar ele, ou arraste entre dois pontos ligados.' },
  { label: 'Quadro', icon: 'board', tool: { kind: 'device', device: 'board', extra: {} }, hot: 'Q', tip: 'De onde saem todos os circuitos.' },
  { label: 'Lâmpada no teto', icon: 'light', tool: { kind: 'device', device: 'light', extra: {} }, hot: 'L', tip: 'Ponto de luz no teto.' },
  { label: 'Arandela', icon: 'sconce', tool: { kind: 'device', device: 'sconce', extra: {} } },
  { label: 'Interruptor', icon: 'switch', tool: { kind: 'device', device: 'switch', extra: {} }, hot: 'I', tip: 'Para acender de dois lugares, ponha dois e ligue os dois na mesma lâmpada com Ligar pontos.' },
  { label: 'Tomada baixa (30 cm)', icon: 'low', tool: { kind: 'device', device: 'outlet', extra: { height: 30 } }, hot: 'T', tip: 'Tomada de uso geral.' },
  { label: 'Tomada média (110 cm)', icon: 'middle', tool: { kind: 'device', device: 'outlet', extra: { height: 110 } } },
  { label: 'Tomada alta (220 cm)', icon: 'high', tool: { kind: 'device', device: 'outlet', extra: { height: 220 } } },
  { label: 'Tomada no teto', icon: 'ceiling', tool: { kind: 'device', device: 'outlet', extra: { place: 'ceiling' } }, tip: 'Para projetor, luminária ou trilho.' },
  { label: 'Tomada no piso', icon: 'floor', tool: { kind: 'device', device: 'outlet', extra: { place: 'floor' } }, tip: 'Caixa de piso, para ilha ou mesa no meio da sala.' },
];
const MACHINES: ToolItem[] = APPLIANCES.map((a) => ({ label: a.name, model: a.name, tool: { kind: 'device', device: 'appliance', extra: a } }));

const FIXED = [{ group: 'Construção', items: STRUCTURE }, { group: 'Elétrica', items: ELECTRIC }, { group: 'Uso exclusivo', items: MACHINES }];
const GADGETS = [...new Set(Object.values(ITEMS).map((i) => i.group))].map((group) => ({ group, items: Object.entries(ITEMS).filter(([, i]) => i.group === group).map(([type, i]): ToolItem => ({ label: i.label, model: type, tip: i.watts ? `${i.watts} W, valor típico. Entra na tomada mais próxima do cômodo.` : `${i.w} por ${i.d} cm. Só marcação.`, tool: { kind: 'item', item: type, turn: 0 } })) }));

const SUPPLIES: [HouseSettings['supply'], string][] = [['127/220-2', 'Bifásico 127/220 V'], ['127/220-3', 'Trifásico 127/220 V'], ['220-1', 'Monofásico 220 V'], ['220/380-3', 'Trifásico 220/380 V']];
const KIND_LABEL: Record<Device['kind'], string> = { light: 'Lâmpada no teto', sconce: 'Arandela', switch: 'Interruptor', outlet: 'Tomada', appliance: 'Equipamento', board: 'Quadro de distribuição' };

function Tools({ tool, onPick }: { tool: HouseTool; onPick: (t: HouseTool) => void }): React.ReactNode {
  const same = (t: HouseTool): boolean => JSON.stringify(t) === JSON.stringify(tool.kind === 'item' ? { ...tool, turn: 0 } : tool);
  const [query, setQuery] = useState('');
  const found = (title: string, items: ToolItem[]): ToolItem[] => items.filter((i) => matches(query, `${i.label} ${title}`));
  const none = [...FIXED, ...GADGETS].every((g) => found(g.group, g.items).length === 0);
  const group = (title: string, items: ToolItem[]): React.ReactNode => found(title, items).length > 0 && (
    <details key={title} open>
      <summary>{title}</summary>
      {found(title, items).map((i) => <button key={i.label} type="button" aria-pressed={same(i.tool)} data-tip={i.tip} onClick={() => onPick(i.tool)} onPointerDown={(e) => !['select', 'wall', 'measure', 'link', 'unlink'].includes(i.tool.kind) && carry(e, () => onPick(i.tool), () => onPick({ kind: 'select' }))}>{i.icon ? <Icon name={i.icon} /> : <ModelIcon name={i.model!} />}{i.label}{i.hot && <kbd aria-hidden="true">{i.hot}</kbd>}</button>)}
    </details>
  );

  return (
    <aside className="palette plain" aria-label="Ferramentas">
      <MenuFilter label="Buscar no menu" value={query} onChange={setQuery} />
      <div className="list">
        {!query.trim() && <p className="hint">Arraste para a planta, ou clique aqui e depois lá para colocar vários.</p>}
        {FIXED.map((g) => group(g.group, g.items))}
        {!query.trim() && <p className="hint">Abaixo, marcações para testar a casa. Não mudam o dimensionamento.</p>}
        {GADGETS.map((g) => group(g.group, g.items))}
        {none && <p className="empty">Nada com “{query}”.</p>}
      </div>
    </aside>
  );
}

function DeviceForm({ doc, d, project }: { doc: HouseDoc; d: Device; project: Project }): React.ReactNode {
  const set = (change: Partial<Device>): void => store.commit({ ...doc, devices: doc.devices.map((q) => (q.id === d.id ? { ...q, ...change } : q)) });
  const letters = lightLetters(doc);
  const circuit = project.circuits.find((c) => c.devices.includes(d.id));
  const load = project.loads.get(d.id);
  const use = usage(doc, project).points.find((u) => u.device.id === d.id);
  const spot = d.place !== 'wall' ? d.place : [30, 110, 220].includes(d.height) ? String(d.height) : 'free';
  const fits = Object.entries(ITEMS).filter(([, i]) => i.watts > 0 && Boolean(i.ceiling) === (d.kind === 'light'));

  return (
    <>
      <h2>{KIND_LABEL[d.kind]} <code>{d.id}</code></h2>
      <dl className="stats">
        <div><dt>Cômodo</dt><dd>{project.roomOf.get(d.id)?.name ?? 'fora'}</dd></div>
        {load ? <div><dt>Carga</dt><dd>{Math.round(load)} VA</dd></div> : null}
        {circuit && <div><dt>Circuito</dt><dd>{circuit.id}{circuit.sizing ? `, ${gauge(circuit.sizing.section)} mm², ${circuit.sizing.breaker} A` : ''}</dd></div>}
      </dl>
      <TextField label="Nome" value={d.name} onChange={(name) => set({ name })} />
      {(d.kind === 'light' || d.kind === 'sconce') && <LightSwitches doc={doc} d={d} project={project} commit={(next) => store.commit(next)} />}
      <Feeding doc={doc} d={d} project={project} circuit={circuit} set={set} commit={(next) => store.commit(next)} />
      {d.kind === 'outlet' && <SelectField label="Posição" value={spot} options={[['30', 'Baixa, 30 cm'], ['110', 'Média, 110 cm'], ['220', 'Alta, 220 cm'], ['floor', 'No piso'], ['ceiling', 'No teto'], ...(spot === 'free' ? [['free', `Outra altura, ${d.height} cm`] as [string, string]] : [])]} onChange={(v) => v !== 'free' && set(v === 'floor' || v === 'ceiling' ? setPlace(doc, d, v) : setPlace(doc, d, 'wall', Number(v)))} />}
      {!offWall(d) && <ValueField label="Altura do piso" unit="cm" value={d.height} min={5} max={doc.settings.ceiling - 10} onChange={(height) => set({ height })} />}
      {!offWall(d) && <ValueField label="Distância do início da parede" unit="cm" value={d.at} min={5} max={wallLength(doc.walls.find((w) => w.id === d.wall)!) - 5} onChange={(at) => set({ at })} />}
      {d.kind === 'appliance' && (
        <>
          <ValueField label="Potência" unit="W" value={d.watts} min={1} max={30000} onChange={(watts) => set({ watts })} />
          <SelectField label="Tensão" value={d.volts} options={[['phase', 'Fase e neutro'], ['line', '220 V']]} onChange={(v) => set({ volts: v as Device['volts'] })} />
          <SelectField label="Ligação" tip="Quais condutores chegam no equipamento. Sem terra a conferência acusa erro." value={d.link} options={LINKS} onChange={(v) => set({ link: v as Link })} />
        </>
      )}
      {d.kind === 'outlet' && <SelectField label="Corrente da tomada" tip="A de 20 A tem furos mais largos e pede fio de 2,5 mm² ou mais." value={String(d.rating)} options={[['10', '10 A (pino de 4 mm)'], ['20', '20 A (pino de 4,8 mm)']]} onChange={(v) => set({ rating: v === '20' ? 20 : 10 })} />}
      {(d.kind === 'outlet' || d.kind === 'light') && (
        <fieldset>
          <legend>{d.kind === 'outlet' ? 'Ligado nesta tomada' : 'Junto desta lâmpada'}</legend>
          {use?.items.map((i) => <CheckField key={i.id} label={`${i.name || ITEMS[i.type].label}, ${i.watts} W`} value={i.on} onChange={(on) => store.commit({ ...doc, items: doc.items.map((q) => (q === i ? { ...q, on } : q)) })} />)}
          {use && <p className={use.limit !== null && use.amps > use.limit ? 'alert' : 'hint'}>{Math.round(use.watts)} W, {decimal(use.amps)} A{use.limit === null ? '' : ` de ${use.limit} A`}{use.limit !== null && use.amps > use.limit ? '. Passou do limite: a tomada esquenta.' : ''}</p>}
          <SelectField label="Ligar mais um" value="" options={[['', 'Escolha o aparelho'], ...fits.map(([type, i]): [string, string] => [type, `${i.label}, ${i.watts} W`])]} onChange={(type) => {
            if (type) {
              const [x, y] = devicePoint(doc, d, 30);
              const near = doc.items.filter((i) => i.plug === d.id).length;
              const item = { ...newItem(doc, [], type, x + (d.kind === 'light' ? 0 : 25 * near), y), plug: d.id, floor: d.floor };
              store.commit({ ...doc, items: [...doc.items, item] });
            }
          }} />
        </fieldset>
      )}
      <Wiring doc={doc} d={d} circuit={circuit} />
      {d.kind === 'switch' && (
        <fieldset>
          <legend>Comanda</legend>
          {doc.devices.filter((q) => letters.has(q.id)).map((q) => <CheckField key={q.id} label={`${letters.get(q.id)}: ${q.name || q.id}, ${project.roomOf.get(q.id)?.name ?? 'fora'}`} value={d.controls.includes(q.id)} onChange={(on) => set({ controls: on ? [...d.controls, q.id] : d.controls.filter((c) => c !== q.id) })} />)}
          <p className="hint">Dois interruptores na mesma lâmpada viram paralelo (three-way), com os fios viajantes já contados.</p>
        </fieldset>
      )}
    </>
  );
}

function Inspector({ doc, project, openWall, sheet, onSheet }: { doc: HouseDoc; project: Project; openWall: (id: string) => void; sheet: string; onSheet: (id: string) => void }): React.ReactNode {
  const id = [...store.selection][0] ?? '';
  const wall = doc.walls.find((w) => w.id === id);
  const opening = doc.openings.find((o) => o.id === id);
  const tag = doc.rooms.find((r) => r.id === id);
  const device = doc.devices.find((d) => d.id === id);
  const conduit = project.conduits.find((c) => c.id === id);
  const item = doc.items.find((i) => i.id === id);
  const settings = (change: Partial<HouseSettings>): void => store.commit({ ...doc, settings: { ...doc.settings, ...change } });
  const placed = [doc.walls, doc.openings, doc.rooms, doc.devices, doc.items].flat().filter((q) => store.selection.has(q.id));
  const sheets = new Set(placed.map((q) => q.sheet ?? ''));
  const stuck = lockedIds(doc);
  const held = placed.length > 0 && placed.every((q) => stuck.has(q.id));
  const erase = (
    <>
      <SelectField label="Camada" value={sheets.size === 1 ? [...sheets][0] : '?'} options={[...(sheets.size > 1 ? [['?', 'Mais de uma'] as [string, string]] : []), ...doc.sheets.map((s): [string, string] => [s.id, s.name])]} onChange={(v) => v !== '?' && store.commit(assign(doc, store.selection, v))} />
      {held && <p className="hint">A camada está travada. Destrave no painel da casa para mover ou apagar.</p>}
      <div className="row">
        <button type="button" disabled={placed.every((q) => 'kind' in q && q.kind === 'board')} onClick={() => duplicateSelection()}>Duplicar <kbd>Ctrl+D</kbd></button>
        <button type="button" className="danger" disabled={held} onClick={() => eraseSelection()}>Apagar</button>
      </div>
    </>
  );

  if (placed.length > 1) {
    const count = (n: number, one: string, many: string): string | false => n > 0 && `${n} ${n === 1 ? one : many}`;
    const own = (list: { id: string }[]): number => list.filter((q) => store.selection.has(q.id)).length;

    return (
      <aside className="inspector" aria-label="Propriedades">
        <h2>{placed.length} itens selecionados</h2>
        <p>{[count(own(doc.walls), 'parede', 'paredes'), count(own(doc.openings), 'abertura', 'aberturas'), count(own(doc.rooms), 'cômodo', 'cômodos'), count(own(doc.devices), 'ponto elétrico', 'pontos elétricos'), count(own(doc.items), 'móvel ou aparelho', 'móveis e aparelhos')].filter(Boolean).join(', ')}</p>
        {own(doc.devices) > 0 && <SelectField label="Ligação dos pontos" value="" options={[['', 'Mudar todos para'], ['auto', 'O app escolhe'], ['off', 'Soltos, sem ligação']]} onChange={(v) => v && store.commit({ ...doc, devices: doc.devices.map((d) => (store.selection.has(d.id) && d.kind !== 'board' ? { ...d, feed: v as 'auto' | 'off', from: '' } : d)) })} />}
        {own(doc.devices) > 0 && <SelectField label="Terra nos pontos" value="" options={[['', 'Mudar todos para'], ['yes', 'Com terra'], ['no', 'Sem terra'], ['house', 'Seguir a regra da casa']]} onChange={(v) => v && store.commit({ ...doc, devices: doc.devices.map((d) => {
          if (!store.selection.has(d.id) || d.kind === 'board' || d.kind === 'switch') {
            return d;
          }

          if (d.kind === 'appliance') {
            const name = connectionOf(doc.settings, d);
            const link = `${name.poles === 3 ? '3F' : name.poles === 2 ? 'FF' : 'F'}${name.neutral ? 'N' : ''}${v === 'yes' ? 'T' : ''}` as Link;

            return { ...d, link: v === 'house' ? 'auto' : LINKS.some(([l]) => l === link) ? link : d.link };
          }

          const { terra: _, ...others } = d.wires ?? {};

          return { ...d, wires: v === 'house' ? others : { ...others, terra: v === 'yes' } };
        }) })} />}
        <p className="hint">Arraste qualquer um para mover todos juntos.</p>
        {erase}
      </aside>
    );
  }

  if (wall) {
    const set = (change: Partial<typeof wall>): void => store.commit({ ...doc, walls: doc.walls.map((w) => (w === wall ? { ...w, ...change } : w)) });
    const cuts = project.cuts.filter((c) => c.wall === wall.id).length;
    const degrees = Math.round((Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1) * 1800) / Math.PI) / 10;
    const reshape = (length: number, angle: number): void => store.commit(withFloor(doc, wall.floor, reshapeWall(onFloor(doc, wall.floor), wall.id, length, angle)));

    return (
      <aside className="inspector" aria-label="Propriedades">
        <h2>Parede <code>{wall.id}</code></h2>
        <dl className="stats"><div><dt>Cortes</dt><dd>{cuts}</dd></div></dl>
        <ValueField label="Comprimento no eixo" tip="O começo da parede fica parado e o fim anda. As paredes do canto acompanham." unit="cm" value={Math.round(wallLength(wall) * 10) / 10} min={5} max={10000} onChange={(v) => reshape(v, degrees)} />
        <ValueField label="Direção" tip="0 aponta para a direita e 90 para baixo." unit="°" value={degrees} min={-360} max={360} onChange={(v) => reshape(wallLength(wall), v)} />
        <ValueField label="Espessura" unit="cm" value={wall.thick} min={5} max={60} onChange={(thick) => set({ thick })} />
        <CheckField label="Estrutural (não pode rasgar)" value={wall.structural} onChange={(structural) => set({ structural })} />
        <button type="button" onClick={() => openWall(wall.id)}>Ver onde quebrar</button>
        <button type="button" data-tip="Vira duas paredes, para mover ou apagar só um pedaço." onClick={() => store.commit(withFloor(doc, wall.floor, splitWall(onFloor(doc, wall.floor), wall.id)))}>Dividir em duas</button>
        {erase}
      </aside>
    );
  }

  if (opening) {
    const set = (change: Partial<typeof opening>): void => store.commit({ ...doc, openings: doc.openings.map((o) => (o === opening ? { ...o, ...change } : o)) });
    const len = wallLength(doc.walls.find((w) => w.id === opening.wall)!);

    return (
      <aside className="inspector" aria-label="Propriedades">
        <h2>{{ door: 'Porta', window: 'Janela', gap: 'Vão livre' }[opening.kind]} <code>{opening.id}</code></h2>
        <ValueField label="Largura" unit="cm" value={opening.width} min={20} max={len - 10} onChange={(width) => set({ width })} />
        <ValueField label="Altura" unit="cm" value={opening.height} min={20} max={doc.settings.ceiling - opening.sill} onChange={(height) => set({ height })} />
        {opening.kind === 'window' && <ValueField label="Peitoril" unit="cm" value={opening.sill} min={0} max={doc.settings.ceiling - opening.height} onChange={(sill) => set({ sill })} />}
        {erase}
      </aside>
    );
  }

  if (tag) {
    const set = (change: Partial<typeof tag>): void => store.commit({ ...doc, rooms: doc.rooms.map((r) => (r === tag ? { ...r, ...change } : r)) });
    const room = project.rooms.find((r) => r.tag?.id === tag.id);

    return (
      <aside className="inspector" aria-label="Propriedades">
        <h2>Cômodo</h2>
        <TextField label="Nome" value={tag.name} onChange={(name) => set({ name })} />
        <SelectField label="Uso (define os mínimos da norma)" value={tag.use} options={ROOM_USES} onChange={(use) => set({ use: use as RoomUse })} />
        {room && <dl className="stats"><div><dt>Área</dt><dd>{decimal(room.area, 2)} m²</dd></div><div><dt>Perímetro</dt><dd>{decimal(room.perimeter, 2)} m</dd></div></dl>}
        {erase}
      </aside>
    );
  }

  if (item) {
    const set = (change: Partial<typeof item>): void => store.commit({ ...doc, items: doc.items.map((i) => (i === item ? { ...i, ...change } : i)) });
    const kind = ITEMS[item.type];

    return (
      <aside className="inspector" aria-label="Propriedades">
        <h2>{kind.label} <code>{item.id}</code></h2>
        <TextField label="Nome" value={item.name} onChange={(name) => set({ name })} />
        <ValueField label="Giro" unit="°" value={item.turn} min={-360} max={360} onChange={(turn) => set({ turn })} />
        <button type="button" onClick={() => set({ turn: (item.turn + 90) % 360 })}>Girar 90° <kbd>R</kbd></button>
        <ColorField label="Cor" value={item.color ?? kind.color} onChange={(color, quiet) => store.commit({ ...doc, items: doc.items.map((i) => (i === item ? { ...i, color } : i)) }, quiet)} />
        {kind.watts > 0 && (
          <>
            <ValueField label="Potência" tip="Valor típico. Use o da etiqueta do seu aparelho." unit="W" value={item.watts} min={1} max={10000} onChange={(watts) => set({ watts })} />
            <SelectField label="Ligado em" value={item.plug} options={[['', 'Fora da tomada'], ...doc.devices.filter((d) => d.kind === (kind.ceiling ? 'light' : 'outlet') && d.floor === item.floor).map((d): [string, string] => [d.id, `${d.name || d.id}, ${project.roomOf.get(d.id)?.name ?? 'fora'}`])]} onChange={(plug) => set({ plug })} />
            {item.plug ? <button type="button" className="danger" onClick={() => store.commit(detach(doc, item.id))}>Tirar da tomada</button> : <button type="button" onClick={() => set({ plug: nearestPlug(onFloor(doc, item.floor), project.rooms.filter((r) => r.floor === item.floor), item.type, item.x, item.y) })}>Ligar na tomada mais próxima</button>}
            <CheckField label="Ligado agora" value={item.on} onChange={(on) => set({ on })} />
            <p className="hint">Com ele selecionado, Shift + clique numa tomada também liga. Vários aparelhos podem dividir a mesma.</p>
          </>
        )}
        <p className="hint">Marcação para testar. Não entra no dimensionamento.</p>
        {erase}
      </aside>
    );
  }

  if (device) {
    return <aside className="inspector" aria-label="Propriedades"><DeviceForm doc={doc} d={device} project={project} />{erase}</aside>;
  }

  if (conduit) {
    return (
      <aside className="inspector" aria-label="Propriedades">
        <h2>Eletroduto <code>{conduit.id}</code></h2>
        <dl className="stats">
          <div><dt>Liga</dt><dd>{conduit.a} a {conduit.b}</dd></div>
          <div><dt>Caminho</dt><dd>{VIA_NAMES[conduit.via]}</dd></div>
          <div><dt>Comprimento</dt><dd>{decimal(conduit.length)} m</dd></div>
          <div><dt>Diâmetro</dt><dd>{conduit.dn} mm</dd></div>
          <div data-tip="Parte do furo tomada pelos fios. O limite é 53% com um cabo, 31% com dois e 40% com três ou mais."><dt>Ocupação</dt><dd>{Math.round(conduit.fill * 100)}% de {Math.round(conduit.limit * 100)}%</dd></div>
          <div><dt>Curvas</dt><dd>{conduit.bends}, até {maxPull(conduit.bends)} m</dd></div>
          <div data-tip="Soma de todos os condutores, com 30 cm de sobra em cada caixa."><dt>Fio neste trecho</dt><dd>{decimal(wireMetres(conduit))} m</dd></div>
        </dl>
        <table><thead><tr><th>Circuito</th><th>Fio</th><th className="n">mm²</th><th className="n">m</th></tr></thead><tbody>{conduit.wires.map((w) => <tr key={w.circuit + w.role}><td>{w.circuit}</td><td>{w.count} {w.role}</td><td className="n">{gauge(w.section)}</td><td className="n">{decimal(w.count * (conduit.length + SLACK))}</td></tr>)}</tbody></table>
        {conduit.cables.map((c) => <p key={c.circuit} className="hint">Circuito {c.circuit}: um cabo PP de {c.cores} vias, {gauge(c.section)} mm².</p>)}
        <button type="button" className="danger" data-tip={`Solta ${conduit.b}. O que vinha depois dele procura outro caminho.`} onClick={() => cutConduit(conduit)}>Cortar este trecho</button>
        <p className="hint">O traçado é calculado. Para mudar, corte e ligue de outro jeito, ou mova os pontos. O diâmetro se escolhe em Dimensionar e normas.</p>
      </aside>
    );
  }

  const area = project.rooms.reduce((s, r) => s + r.area, 0);
  const use = usage(doc, project);

  return (
    <aside className="inspector" aria-label="Propriedades">
      <h2>Casa</h2>
      <TextField label="Nome" value={doc.name} onChange={(name) => store.commit({ ...doc, name })} />
      <SelectField label="Entrada de energia" value={doc.settings.supply} options={SUPPLIES} onChange={(v) => settings({ supply: v as HouseSettings['supply'] })} />
      <SelectField label="Tipo de cabo" tip="Fios soltos: um condutor de cada cor. Cabo PP: todos dentro de uma capa só, um cabo por circuito. A iluminação usa sempre fios soltos." value={doc.settings.cabling} options={[['single', 'Fios soltos, um por condutor'], ['multi', 'Um cabo PP por circuito']]} onChange={(v) => settings({ cabling: v as HouseSettings['cabling'] })} />
      <SelectField label="Fio terra" tip="Regra da casa. Em cada ponto dá para pôr ou tirar o terra só dele." value={doc.settings.earth} options={[['all', 'Em todos os pontos'], ['power', 'Só em tomadas e equipamentos'], ['none', 'Em nenhum, a não ser onde eu marcar']]} onChange={(v) => settings({ earth: v as HouseSettings['earth'] })} />
      <SelectField label="Ponto novo entra" tip="Vale para lâmpada, interruptor, tomada e equipamento que você colocar na planta." value={doc.settings.newPoints} options={[['auto', 'Já ligado, no automático'], ['off', 'Sem ligação, para eu escolher']]} onChange={(v) => settings({ newPoints: v as HouseSettings['newPoints'] })} />
      <SheetList doc={doc} active={sheet} onActive={onSheet} commit={(d) => store.commit(d)} />
      <h3>Andares</h3>
      {doc.floors.map((f, k) => (
        <div key={k} className="floor">
          <TextField label={k === 0 ? 'Embaixo' : `Andar ${k}`} value={f} onChange={(name) => store.commit({ ...doc, floors: doc.floors.map((q, n) => (n === k ? name.trim() || q : q)) })} />
          {doc.floors.length > 1 && <button type="button" className="danger" data-tip="Apaga o andar com tudo que há nele. Desfazer traz de volta." onClick={() => store.load(removeFloor(doc, k))}>Remover</button>}
        </div>
      ))}
      <div className="row">
        <button type="button" data-tip="Copia paredes, portas, janelas e nomes do último andar." onClick={() => store.commit(addFloor(doc, true))}>Novo andar igual</button>
        <button type="button" onClick={() => store.commit(addFloor(doc, false))}>Novo andar vazio</button>
      </div>
      {doc.floors.length > 1 && <ValueField label="Espessura da laje" unit="cm" value={doc.settings.slab} min={5} max={60} onChange={(slab) => settings({ slab })} />}
      <ValueField label="Pé-direito" unit="cm" value={doc.settings.ceiling} min={210} max={600} onChange={(ceiling) => store.commit({ ...doc, settings: { ...doc.settings, ceiling }, devices: doc.devices.map((d) => (inGround(d) ? d : onCeiling(d) ? { ...d, height: ceiling } : { ...d, height: Math.min(d.height, ceiling - 10) })) })} />
      <ValueField label="Temperatura ambiente" unit="°C" value={doc.settings.temperature} min={10} max={60} onChange={(temperature) => settings({ temperature })} />
      <ValueField label="Circuitos por eletroduto, no máximo" value={doc.settings.maxCircuitsPerConduit} min={1} max={9} onChange={(n) => settings({ maxCircuitsPerConduit: Math.round(n) })} />
      <dl className="stats">
        <div><dt>Área interna</dt><dd>{decimal(area)} m²</dd></div>
        <div><dt>Circuitos</dt><dd>{project.circuits.length}</dd></div>
        <div><dt>Demanda</dt><dd>{decimal(project.demand / 1000)} kVA</dd></div>
        <div><dt>Disjuntor geral</dt><dd>{project.mainBreaker} A</dd></div>
      </dl>
      {use.points.length > 0 && (
        <>
          <h3 data-tip="Soma dos aparelhos marcados como ligados e dos equipamentos de uso exclusivo.">Ligado agora: {decimal(use.watts / 1000)} kW</h3>
          {use.alerts.length === 0 ? <p className="ok">Nenhuma tomada ou disjuntor acima do limite.</p> : <ul className="checks">{use.alerts.map((a) => <li key={a.text} className="aviso"><button type="button" onClick={() => store.select([a.target])}><strong>Uso</strong> {a.text}</button></li>)}</ul>}
        </>
      )}
      <h3>Conferência pela NBR 5410</h3>
      {project.checks.length === 0 ? <p className="ok">Nenhuma pendência encontrada.</p> : (
        <ul className="checks">
          {project.checks.map((c, k) => <li key={k} className={c.level}><button type="button" disabled={!c.target} onClick={() => c.target && store.select([c.target])}><strong>{c.level === 'erro' ? 'Erro' : 'Aviso'}</strong> {c.text}{c.ref && <small> Item {c.ref}</small>}</button></li>)}
        </ul>
      )}
    </aside>
  );
}

function eraseSelection(): void {
  const stuck = lockedIds(store.doc);
  const ids = new Set([...store.selection].filter((id) => !stuck.has(id)));

  if (ids.size > 0) {
    const next = removeItems(store.doc, ids);
    store.selection = new Set();
    store.commit(next);
  }
}

/** Lets go of the point at the far end of a conduit; the ones after it find another way by themselves. */
function cutConduit(conduit: { b: string }): void {
  store.selection = new Set([conduit.b]);
  store.commit({ ...store.doc, devices: store.doc.devices.map((d) => (d.id === conduit.b ? { ...d, feed: 'off', from: '' } : d)) });
}

function duplicateSelection(): void {
  const floors = new Set([store.doc.walls, store.doc.rooms, store.doc.devices, store.doc.items].flat().filter((q) => store.selection.has(q.id)).map((q) => q.floor));
  const opening = store.doc.openings.find((o) => store.selection.has(o.id));
  const floor = [...floors][0] ?? store.doc.walls.find((w) => w.id === opening?.wall)?.floor;

  if (floor !== undefined) {
    const made = duplicate(onFloor(store.doc, floor), store.selection);

    if (made.ids.size > 0) {
      store.selection = made.ids;
      store.commit(withFloor(store.doc, floor, made.doc));
    }
  }
}

/** The drawing alone, framed and with its styles inside, so it opens in any program. */
function planSvg(doc: HouseDoc): string {
  const svg = document.querySelector<SVGSVGElement>('svg.plan')!.cloneNode(true) as SVGSVGElement;
  const [a, b, c, d] = planBounds(doc);
  const [w, h] = [c - a + 160, d - b + 160];
  svg.setAttribute('viewBox', `${a - 80} ${b - 80} ${w} ${h}`);
  svg.setAttribute('width', String(w * 2));
  svg.setAttribute('height', String(h * 2));
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.querySelectorAll(':scope > rect').forEach((q) => q.remove());
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent = 'svg{background:#fff}text{font-family:monospace;stroke:none}.dim{fill:#4d5c54;font-size:12.5px}.tag,.roomname{fill:#1c2a24}.roomname{font-family:sans-serif;font-weight:600}.handle{display:none}.tag,.dim,.roomname{paint-order:stroke;stroke:#fff;stroke-width:3px}';
  svg.prepend(style);

  return new XMLSerializer().serializeToString(svg);
}

async function rasterize(svg: string): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));

  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(image, 0, 0);

    return await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('o navegador não gerou a imagem.'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

const settle = (ms = 60): Promise<void> => new Promise((done) => window.setTimeout(done, ms));

export function HouseApp(): React.ReactNode {
  const doc = useStore(store);
  const [view, setView] = useState<View>('planta');
  const [tool, setTool] = useState<HouseTool>({ kind: 'select' });
  const [layers, setLayers] = useState<Set<Layer>>(new Set(['dims', 'points', 'conduits', 'items']));
  const [preview, setPreview] = useState<HouseDoc | null>(null);
  const [fit, setFit] = useState(0);
  const [marks, setMarks] = useState<Set<ProblemKind> | null>(null);
  const [focus, setFocus] = useState({ id: '', n: 0 });
  const [wantedSheet, setSheet] = useState('');
  const sheetId = doc.sheets.some((s) => s.id === wantedSheet) ? wantedSheet : '';
  const [face, setFace] = useState<{ wall: string; side: 1 | -1 }>({ wall: '', side: 1 });
  const [keys, setKeys] = useState(true);
  const [notice, setNotice] = useState('');
  const [panel, setPanel] = useState<'export' | 'examples' | null>(null);
  const [wantedFloor, setFloor] = useState(0);
  const floor = Math.min(wantedFloor, doc.floors.length - 1);
  const three = useRef<House3DHandle>(null);
  const shown = useMemo(() => (preview ? withFloor(doc, floor, preview) : doc), [preview, doc, floor]);
  const slice = useMemo(() => onFloor(shown, floor), [shown, floor]);
  const under = useMemo(() => (floor > 0 ? doc.walls.filter((w) => w.floor === floor - 1) : []), [doc, floor]);
  const plan = useMemo<FloorStore>(() => ({
    get doc() {
      return onFloor(store.doc, floor);
    },
    get selection() {
      return store.selection;
    },
    set selection(ids) {
      store.selection = ids;
    },
    commit: (next) => store.commit(withFloor(store.doc, floor, stamp(onFloor(store.doc, floor), next, sheetId))),
    select: (ids) => store.select(ids),
  }), [floor, sheetId]);
  const goTo = (k: number): void => {
    store.select([]);
    setFloor(k);
  };
  // Paint, sun and furniture never reach the electrical project, so they do not redo it.
  const project = useMemo(() => designProject(shown), [shown.walls, shown.openings, shown.rooms, shown.devices, shown.floors, shown.settings, shown.overrides]);
  const problems = useMemo(() => findProblems(shown, project), [shown, project]);
  const marked = marks && problems.filter((q) => marks.has(q.kind));
  const nextProblem = (step: 1 | -1): void => {
    const ids = [...new Set((marked ?? []).map((q) => q.target))];

    if (ids.length > 0) {
      const at = ids.indexOf(focus.id);
      const id = ids[at < 0 ? 0 : (at + step + ids.length) % ids.length];
      store.select([id]);
      setFocus({ id, n: focus.n + 1 });
    }
  };
  const highlight = (): void => setMarks(marks ? null : new Set(Object.keys(PROBLEMS) as ProblemKind[]));
  const [arch, setArch] = useState<ArchTool>({ kind: 'select' });
  const busiest = useRef('');
  const first = [...store.selection][0] ?? '';

  // Something picked in a list or in 3D brings its floor along.
  useEffect(() => {
    const own = doc.walls.find((w) => w.id === first) ?? doc.devices.find((d) => d.id === first) ?? doc.items.find((i) => i.id === first) ?? doc.rooms.find((q) => q.id === first);
    const c = project.conduits.find((q) => q.id === first);
    const ends = c ? [project.floorOf.get(c.a)!, project.floorOf.get(c.b)!] : own ? [own.floor] : [];

    if (ends.length > 0 && !ends.includes(floor)) {
      setFloor(ends[0]);
    }
  }, [first]);

  const commit = useCallback((d: HouseDoc, quiet?: boolean) => store.commit(d, quiet), []);
  const pick3d = useCallback((id: string) => store.select(id ? [id] : []), []);

  if (!face.wall || !doc.walls.some((w) => w.id === face.wall)) {
    const count = new Map<string, number>();
    project.cuts.forEach((c) => count.set(c.wall, (count.get(c.wall) ?? 0) + 1));
    busiest.current = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? doc.walls[0]?.id ?? '';
  } else {
    busiest.current = face.wall;
  }

  const openWall = (wall: string): void => {
    const cuts = project.cuts.filter((c) => c.wall === wall);
    setFace({ wall, side: cuts.filter((c) => c.side === 1).length >= cuts.length / 2 ? 1 : -1 });
    setView('parede');
  };
  const load = (next: HouseDoc): void => {
    store.load(next);
    setTool({ kind: 'select' });
    setView('planta');
    setFloor(0);
    setPanel(null);
    setFit((n) => n + 1);
  };
  const save = (): void => download(`${slug(doc.name)}.casa.json`, JSON.stringify(store.doc, null, 1));

  const open = async (): Promise<void> => {
    const text = await pickFile();

    if (text) {
      try {
        load(readHouse(JSON.parse(text)));
        setNotice('');
      } catch (e) {
        setNotice(e instanceof SyntaxError ? 'O arquivo não é um JSON válido.' : (e as Error).message);
      }
    }
  };

  const suggest = (): void => {
    if (project.rooms.length === 0) {
      setNotice('Feche pelo menos um cômodo com paredes antes de sugerir os pontos.');

      return;
    }

    const next = suggestDevices(doc);
    const added = next.devices.length - doc.devices.length;
    store.commit(next);
    setNotice(added > 0 ? `${added} pontos colocados. Os que já existiam ficaram onde estavam.` : 'Os pontos mínimos da norma já estão no lugar.');
  };

  const turn = (): void => {
    if (view === 'arquitetura' && arch.kind === 'item') {
      setArch({ ...arch, turn: (arch.turn + 90) % 360 });

      return;
    }

    if (tool.kind === 'item') {
      setTool({ ...tool, turn: (tool.turn + 90) % 360 });
    } else if (doc.items.some((i) => store.selection.has(i.id))) {
      store.commit({ ...doc, items: doc.items.map((i) => (store.selection.has(i.id) ? { ...i, turn: (i.turn + 90) % 360 } : i)) });
    }
  };
  const name = slug(doc.name);
  const inPlan = async (): Promise<string> => {
    setView('planta');
    store.select([]);
    await settle(200);

    return planSvg(onFloor(store.doc, floor));
  };
  const in3d = async (which: '3d' | 'arquitetura' = '3d'): Promise<House3DHandle> => {
    setView(which);
    await settle();

    for (let k = 0; k < 50 && !three.current; k += 1) {
      await settle(100);
    }

    await settle(300);

    if (!three.current) {
      throw new Error('a vista 3D não abriu.');
    }

    return three.current;
  };
  const sheet = (suffix: string, text: string) => (): void => download(`${name}-${suffix}.csv`, `\ufeff${text}`, 'text/csv');
  const suffix = doc.floors.length > 1 ? `-${slug(doc.floors[floor])}` : '';
  const exports: ExportRow[] = [
    { label: 'Projeto (JSON)', text: 'A casa completa, para abrir de novo aqui.', run: save },
    { label: 'Planta (SVG)', text: 'Desenho vetorial do andar atual, com as camadas ligadas agora.', run: async () => download(`${name}${suffix}-planta.svg`, await inPlan(), 'image/svg+xml') },
    { label: 'Planta (PNG)', text: 'O mesmo desenho em imagem.', run: async () => download(`${name}${suffix}-planta.png`, await rasterize(await inPlan())) },
    { label: 'Imagem 3D (PNG)', text: 'A vista 3D.', run: async () => download(`${name}-3d.png`, await (await in3d()).png()) },
    { label: 'Modelo 3D (GLB)', text: 'A casa em três dimensões, para Blender e outros visualizadores.', run: async () => download(`${name}.glb`, await (await in3d()).glb()) },
    { label: 'Arquitetura (PNG)', text: 'A casa com cores, telhado e sol, como está na aba Arquitetura.', run: async () => download(`${name}-arquitetura.png`, await (await in3d('arquitetura')).png()) },
    { label: 'Arquitetura (GLB)', text: 'O mesmo modelo com móveis e texturas, para Blender e outros.', run: async () => download(`${name}-arquitetura.glb`, await (await in3d('arquitetura')).glb()) },
    { label: 'Circuitos (CSV)', text: 'Quadro de cargas com cabo, disjuntor, queda e metros de fio.', run: sheet('circuitos', circuitsCsv(project)) },
    { label: 'Eletrodutos e fios (CSV)', text: 'Cada trecho com comprimento, ocupação e fios.', run: sheet('eletrodutos', conduitsCsv(project)) },
    { label: 'Onde quebrar (CSV)', text: 'Cada rasgo e caixa, com medidas.', run: sheet('cortes', cutsCsv(project)) },
    { label: 'Materiais (CSV)', text: 'A lista de compra.', run: sheet('materiais', materialsCsv(project)) },
    { label: 'Imprimir ou PDF', text: 'A aba aberta, pelo diálogo do navegador. Lá dá para salvar em PDF.', run: async () => {
      setPanel(null);
      await settle(200);
      window.print();
    } },
  ];
  const selectAll = (): void => {
    const here = onFloor(store.doc, floor);
    const out = new Set([...hiddenIds(here), ...lockedIds(here)]);
    store.select([here.walls, here.openings, here.rooms, here.devices, here.items].flat().map((q) => q.id).filter((id) => !out.has(id)));
  };
  const erase = (): void => {
    const conduit = project.conduits.find((c) => store.selection.has(c.id));

    if (conduit && store.selection.size === 1) {
      cutConduit(conduit);
    } else {
      eraseSelection();
    }
  };
  const archRows: KeyRow[] = [
    ['Clique', arch.kind === 'paint' ? 'pinta' : arch.kind === 'item' ? 'coloca o móvel' : 'seleciona o móvel'],
    ['Arrastar do menu', 'solta na casa e já coloca'],
    ['Arrastar móvel', 'muda de lugar e encosta na parede'],
    ['Arrastar no vazio', 'gira a vista'],
    ['Botão direito', 'desloca a vista'],
    ['Roda', 'aproxima e afasta'],
    ['V', 'selecionar', () => setArch({ kind: 'select' })],
    ['R', 'gira o móvel', turn],
    ['Delete', 'apaga o móvel', eraseSelection],
    ['Ctrl+Z', 'desfaz', () => store.undo()],
    ['Ctrl+Y', 'refaz', () => store.redo()],
    ['Ctrl+S', 'salva em arquivo', save],
    ['Esc', 'larga a ferramenta', () => (arch.kind === 'select' ? store.select([]) : setArch({ kind: 'select' }))],
  ];
  const rows: KeyRow[] = [
    ['Clique', 'seleciona'],
    ['Arrastar do menu', 'solta na planta e já coloca'],
    ['Arrastar', 'move ponto, aparelho, porta, janela ou parede; no vazio, move a vista'],
    ['Bolinha na ponta da parede', 'muda o canto'],
    ['Shift + clique na lâmpada', 'liga ou desliga do interruptor selecionado'],
    ['Shift + clique na tomada', 'liga o aparelho selecionado nela'],
    ['Shift + clique em outro ponto', 'puxa a energia dele para o ponto selecionado'],
    ['Shift + arrastar no vazio', 'seleciona tudo que estiver dentro'],
    ['Ctrl + clique', 'soma ou tira da seleção'],
    ['Ctrl+A', 'seleciona o andar inteiro', selectAll],
    ['Ctrl+D', 'duplica', duplicateSelection],
    ['D', 'destaca problemas', highlight],
    ['Roda', 'zoom'],
    ['R', 'gira o aparelho', turn],
    ['0', 'enquadra tudo', () => setFit((n) => n + 1)],
    ['W', 'liga um ponto no outro; de novo, desliga', () => setTool({ kind: 'link' })],
    ['X', 'desliga: clique na linha ou no ponto', () => setTool({ kind: 'unlink' })],
    ['Delete', 'apaga; num eletroduto, corta o trecho', erase],
    ['Ctrl+Z', 'desfaz', () => store.undo()],
    ['Ctrl+Y', 'refaz', () => store.redo()],
    ['Ctrl+S', 'salva em arquivo', save],
    ['Esc', 'cancela', () => (tool.kind === 'select' ? store.select([]) : setTool({ kind: 'select' }))],
  ];

  useEffect(() => {
    const press = (e: KeyboardEvent): void => {
      if (typing(e) || document.querySelector('dialog[open]')) {
        return;
      }

      const device = (kind: Device['kind'], extra: Partial<Device> = {}) => (): void => setTool({ kind: 'device', device: kind, extra });
      const table: Record<string, () => void> = e.ctrlKey || e.metaKey
        ? { z: () => (e.shiftKey ? store.redo() : store.undo()), y: () => store.redo(), s: save, ...(view === 'planta' ? { a: selectAll, d: duplicateSelection } : {}) }
        : { v: () => setTool({ kind: 'select' }), d: highlight, w: () => setTool({ kind: 'link' }), x: () => setTool({ kind: 'unlink' }), m: () => setTool({ kind: 'measure' }), c: () => setTool({ kind: 'room' }), r: turn, p: () => setTool({ kind: 'wall' }), 1: () => setTool({ kind: 'opening', opening: 'door' }), 2: () => setTool({ kind: 'opening', opening: 'window' }), 3: () => setTool({ kind: 'opening', opening: 'gap' }), l: device('light'), i: device('switch'), t: device('outlet', { height: 30 }), q: device('board'), delete: erase, backspace: erase, 0: () => setFit((n) => n + 1), h: () => setKeys((k) => !k), escape: () => (tool.kind === 'select' ? store.select([]) : setTool({ kind: 'select' })) };
      const own: Record<string, () => void> = { v: () => setArch({ kind: 'select' }), r: turn, delete: eraseSelection, backspace: eraseSelection, h: () => setKeys((k) => !k), escape: () => (arch.kind === 'select' ? store.select([]) : setArch({ kind: 'select' })) };
      const run = (view === 'arquitetura' && !e.ctrlKey && !e.metaKey ? own : table)[e.key.toLowerCase()];

      if (run) {
        e.preventDefault();
        run();
      }
    };
    window.addEventListener('keydown', press);

    return () => window.removeEventListener('keydown', press);
  });

  return (
    <div className={`app house view-${view}`}>
      <header className="top">
        <h1>Bancada</h1>
        <ModuleTabs current="casa" />
        <div className="views" role="tablist" aria-label="Vistas da casa">
          {VIEWS.map(([v, label, tip]) => <button key={v} type="button" role="tab" data-tip={tip} aria-selected={view === v} onClick={() => setView(v)}>{label}</button>)}
        </div>
        <div className="menu">
          <button type="button" data-tip="Começa uma casa vazia. Desfazer traz a atual de volta." onClick={() => load(emptyHouse())}>Novo</button>
          <button type="button" data-tip="Abre uma casa salva em arquivo .casa.json." onClick={() => void open()}>Abrir</button>
          <button type="button" data-tip="Baixa a casa em arquivo (Ctrl+S). O navegador também guarda sozinho o último estado." onClick={save}>Salvar</button>
          <button type="button" data-tip="Planta, 3D, planilhas e impressão." onClick={() => setPanel('export')}>Exportar</button>
          <button type="button" onClick={() => setPanel('examples')}>Exemplos</button>
          <span className="gap" />
          <button type="button" disabled={!store.canUndo} onClick={() => store.undo()}>Desfazer</button>
          <button type="button" disabled={!store.canRedo} onClick={() => store.redo()}>Refazer</button>
        </div>
      </header>
      {notice && <p className="notice info" role="status">{notice} <button type="button" onClick={() => setNotice('')}>Entendi</button></p>}
      {view === 'planta' && <Tools tool={tool} onPick={setTool} />}
      {view === 'arquitetura' && <ArchTools tool={arch} onPick={setArch} />}
      <main>
        {view === 'planta' && (
          <>
            <div className="run">
              <div className="switch" role="tablist" aria-label="Andar">{doc.floors.map((f, k) => <button key={k} type="button" role="tab" aria-selected={k === floor} onClick={() => goTo(k)}>{f}</button>)}</div>
              <button type="button" data-tip="Copia as paredes do último andar para um novo em cima dele. Há mais opções no painel da casa." onClick={() => {
                store.commit(addFloor(doc, true));
                goTo(doc.floors.length);
              }}>+ Andar</button>
              <button type="button" className="primary" data-tip="Coloca o mínimo de luz, interruptores, tomadas e quadro que a norma pede, sem mexer no que já existe." onClick={suggest}>Sugerir pontos</button>
              <button type="button" className="withicon" aria-pressed={tool.kind === 'link'} data-tip="Arraste de quem tem energia até quem vai receber (W). Clique de novo aqui para largar." onClick={() => setTool({ kind: tool.kind === 'link' ? 'select' : 'link' })}><Icon name="link" />Ligar</button>
              <button type="button" className="withicon" aria-pressed={tool.kind === 'unlink'} data-tip="Clique na linha ou no ponto que quer desligar (X). Clique de novo aqui para largar." onClick={() => setTool({ kind: tool.kind === 'unlink' ? 'select' : 'unlink' })}><Icon name="unlink" />Desligar</button>
              {LAYERS.map(([l, label]) => <CheckField key={l} label={label} value={layers.has(l)} onChange={(on) => setLayers(new Set(on ? [...layers, l] : [...layers].filter((q) => q !== l)))} />)}
              <button type="button" onClick={() => setFit((n) => n + 1)}>Enquadrar</button>
              <button type="button" aria-pressed={marks !== null} data-tip="Apaga o resto e marca o que tem erro, aviso, está órfão ou foi emendado à mão (D)." onClick={highlight}>Destacar problemas ({new Set(problems.map((q) => q.target)).size})</button>
            </div>
            {marks && (
              <div className="run marks" aria-label="Problemas destacados">
                {(Object.keys(PROBLEMS) as ProblemKind[]).map((k) => <span key={k} className="mark" style={{ '--mark': PROBLEMS[k].color } as React.CSSProperties}><b aria-hidden="true">{PROBLEMS[k].sign}</b><CheckField label={`${PROBLEMS[k].label} (${problems.filter((q) => q.kind === k).length})`} tip={PROBLEMS[k].tip} value={marks.has(k)} onChange={(on) => setMarks(new Set(on ? [...marks, k] : [...marks].filter((q) => q !== k)))} /></span>)}
                <button type="button" disabled={!marked?.length} onClick={() => nextProblem(-1)}>Anterior</button>
                <button type="button" disabled={!marked?.length} onClick={() => nextProblem(1)}>Próximo</button>
                <output>{marked?.length === 0 ? 'Nada para destacar.' : marked?.filter((q) => q.target === first).map((q) => q.text.replace(/\.?$/, '.')).join(' ') || 'Clique em Próximo para ir de um em um.'}</output>
              </div>
            )}
            <Plan onCut={cutConduit} problems={marked} focus={focus} store={plan} floor={floor} under={under} project={project} preview={preview && slice} setPreview={setPreview} tool={tool} setTool={setTool} layers={layers} fit={fit} />
            <p className="legend">{(Object.keys(KIND_COLORS) as (keyof typeof KIND_COLORS)[]).map((k) => <span key={k}><i style={{ background: KIND_COLORS[k] }} />{KIND_NAMES[k]}</span>)}<span><i style={{ background: '#3a4a42' }} />Mais de um uso</span><span><i className="dash" />Pela parede</span><span><i className="dash dots" />Pelo piso</span></p>
          </>
        )}
        {view === 'parede' && <Elevation doc={doc} project={project} wall={busiest.current} side={face.side} onWall={openWall} onSide={(side) => setFace({ wall: busiest.current, side })} />}
        {view === '3d' && <House3D ref={three} doc={doc} project={project} picked={first} select={pick3d} />}
        {view === 'arquitetura' && <Architecture ref={three} doc={doc} rooms={project.rooms} tool={arch} picked={first} select={pick3d} commit={commit} />}
        {view === 'normas' && <SizingSheet doc={doc} project={project} commit={(d) => store.commit(d)} show={(id) => {
          store.select([id]);
          setView('planta');
        }} />}
        {view === 'quadro' && <Board doc={doc} project={project} />}
      </main>
      {view === 'arquitetura' && !doc.items.some((i) => i.id === first) && <ArchPanel doc={doc} commit={commit} />}
      {(view === 'planta' || view === '3d' || (view === 'arquitetura' && doc.items.some((i) => i.id === first))) && <Inspector doc={doc} project={project} openWall={openWall} sheet={sheetId} onSheet={setSheet} />}
      {(view === 'planta' || view === 'arquitetura') && <KeyBar rows={view === 'planta' ? rows : archRows} open={keys} onToggle={() => setKeys(!keys)} />}
      {panel === 'export' && <ExportDialog rows={exports} onClose={() => setPanel(null)} />}
      {panel === 'examples' && (
        <Dialog title="Exemplos" onClose={() => setPanel(null)}>
          <section className="examples">
            <button type="button" onClick={() => load(sampleHouse())}>Casa térrea de 63 m²</button>
            <button type="button" onClick={() => load(sampleTwoFloors())}>Sobrado com móveis e aparelhos</button>
            <button type="button" onClick={() => load(sampleStudio())}>Kitnet com tomada sobrecarregada</button>
            <button type="button" onClick={() => load(sampleThreeFloors())}>Casa de três andares com garagem</button>
          </section>
          <p className="hint">Abrir um exemplo troca a casa atual. Dá para voltar com Desfazer.</p>
        </Dialog>
      )}
    </div>
  );
}

