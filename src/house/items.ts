import type { Project } from './electrical';
import { devicePoint, nextHouseId, voltages, type Device, type HouseDoc, type Item } from './model';
import type { Room } from './rooms';
import { inside } from './rooms';

export interface ItemKind {
  label: string;
  group: 'Jogos e telas' | 'Ventilação' | 'Cozinha e serviço' | 'Uso geral' | 'Móveis e estrutura' | 'Decoração' | 'Jardim e lazer';
  /** Footprint and height, cm. */
  w: number;
  d: number;
  h: number;
  /** Typical power; zero for furniture. */
  watts: number;
  color: string;
  /** Hangs from the ceiling and takes power from a light point. */
  ceiling?: boolean;
  /** Bottom of the object above the floor, cm. */
  lift?: number;
  /** Hangs on a wall. */
  onWall?: boolean;
}

/** Marks for trying the house out. Power figures are typical values, not from any label. */
export const ITEMS: Record<string, ItemKind> = {
  pcgamer: { label: 'PC gamer', group: 'Jogos e telas', w: 130, d: 65, h: 120, watts: 650, color: '#39434a' },
  notebook: { label: 'Notebook', group: 'Jogos e telas', w: 100, d: 55, h: 95, watts: 90, color: '#5d6a70' },
  videogame: { label: 'Videogame', group: 'Jogos e telas', w: 40, d: 30, h: 55, watts: 200, color: '#2f3b46', lift: 40 },
  tv: { label: 'TV', group: 'Jogos e telas', w: 145, d: 35, h: 130, watts: 150, color: '#2c3438' },
  som: { label: 'Caixa de som', group: 'Jogos e telas', w: 30, d: 30, h: 90, watts: 100, color: '#4a4f52' },
  monitor: { label: 'Monitor extra', group: 'Jogos e telas', w: 60, d: 25, h: 120, watts: 45, color: '#39434a', lift: 75 },
  fliperama: { label: 'Fliperama', group: 'Jogos e telas', w: 65, d: 80, h: 175, watts: 250, color: '#3b4f86' },
  cockpit: { label: 'Cockpit de corrida', group: 'Jogos e telas', w: 75, d: 160, h: 125, watts: 450, color: '#a8382f' },
  retro: { label: 'Videogame retrô com TV de tubo', group: 'Jogos e telas', w: 90, d: 50, h: 100, watts: 120, color: '#5a4a3c' },
  roteador: { label: 'Roteador', group: 'Jogos e telas', w: 25, d: 18, h: 20, watts: 15, color: '#6b7780' },
  ventilador: { label: 'Ventilador de chão', group: 'Ventilação', w: 45, d: 40, h: 125, watts: 130, color: '#7f8f96' },
  ventiladorteto: { label: 'Ventilador de teto', group: 'Ventilação', w: 120, d: 120, h: 35, watts: 130, color: '#a37a55', ceiling: true },
  aquecedor: { label: 'Aquecedor', group: 'Ventilação', w: 50, d: 25, h: 45, watts: 1500, color: '#b8643f' },
  climatizador: { label: 'Climatizador', group: 'Ventilação', w: 40, d: 35, h: 85, watts: 180, color: '#c3ccce' },
  geladeira: { label: 'Geladeira', group: 'Cozinha e serviço', w: 70, d: 70, h: 180, watts: 200, color: '#d5dad8' },
  fogao: { label: 'Fogão a gás', group: 'Cozinha e serviço', w: 60, d: 60, h: 90, watts: 10, color: '#b9c0be' },
  airfryer: { label: 'Fritadeira elétrica', group: 'Cozinha e serviço', w: 35, d: 35, h: 125, watts: 1500, color: '#3f474a', lift: 90 },
  cafeteira: { label: 'Cafeteira', group: 'Cozinha e serviço', w: 25, d: 25, h: 125, watts: 800, color: '#54433a', lift: 90 },
  ferro: { label: 'Ferro de passar', group: 'Cozinha e serviço', w: 110, d: 35, h: 90, watts: 1200, color: '#8d9fb0' },
  secador: { label: 'Secador de cabelo', group: 'Uso geral', w: 25, d: 20, h: 95, watts: 1900, color: '#8c4f66', lift: 75 },
  carregador: { label: 'Carregador de celular', group: 'Uso geral', w: 15, d: 10, h: 40, watts: 20, color: '#dfe2e0' },
  abajur: { label: 'Abajur', group: 'Uso geral', w: 30, d: 30, h: 100, watts: 9, color: '#d8b46a' },
  aspirador: { label: 'Aspirador de pó', group: 'Uso geral', w: 35, d: 35, h: 50, watts: 1400, color: '#a34a3c' },
  cama: { label: 'Cama de casal', group: 'Móveis e estrutura', w: 140, d: 190, h: 55, watts: 0, color: '#8fa3b0' },
  camasolteiro: { label: 'Cama de solteiro', group: 'Móveis e estrutura', w: 90, d: 190, h: 55, watts: 0, color: '#8fa3b0' },
  sofa: { label: 'Sofá', group: 'Móveis e estrutura', w: 200, d: 90, h: 80, watts: 0, color: '#8a7b6c' },
  mesa: { label: 'Mesa', group: 'Móveis e estrutura', w: 140, d: 85, h: 75, watts: 0, color: '#a37a55' },
  armario: { label: 'Armário', group: 'Móveis e estrutura', w: 160, d: 55, h: 210, watts: 0, color: '#9b8064' },
  pia: { label: 'Pia', group: 'Móveis e estrutura', w: 120, d: 55, h: 90, watts: 0, color: '#c9cdc9' },
  vaso: { label: 'Vaso sanitário', group: 'Móveis e estrutura', w: 38, d: 65, h: 75, watts: 0, color: '#e4e6e2' },
  box: { label: 'Boxe', group: 'Móveis e estrutura', w: 90, d: 90, h: 190, watts: 0, color: '#a8c8d2' },
  escada: { label: 'Escada', group: 'Móveis e estrutura', w: 90, d: 280, h: 280, watts: 0, color: '#b3a48e' },
  guardaroupa: { label: 'Guarda-roupa', group: 'Móveis e estrutura', w: 220, d: 60, h: 230, watts: 0, color: '#d8cfc0' },
  criado: { label: 'Criado-mudo', group: 'Móveis e estrutura', w: 45, d: 40, h: 50, watts: 0, color: '#a37a55' },
  cadeira: { label: 'Cadeira', group: 'Móveis e estrutura', w: 45, d: 48, h: 90, watts: 0, color: '#a37a55' },
  poltrona: { label: 'Poltrona', group: 'Móveis e estrutura', w: 85, d: 85, h: 90, watts: 0, color: '#b06a4a' },
  mesacentro: { label: 'Mesa de centro', group: 'Móveis e estrutura', w: 100, d: 55, h: 38, watts: 0, color: '#8a6a4c' },
  estante: { label: 'Estante de livros', group: 'Móveis e estrutura', w: 100, d: 32, h: 190, watts: 0, color: '#9b7a58' },
  tapete: { label: 'Tapete', group: 'Decoração', w: 200, d: 140, h: 2, watts: 0, color: '#a5564a' },
  planta: { label: 'Vaso com planta', group: 'Decoração', w: 50, d: 50, h: 130, watts: 0, color: '#c98a63' },
  quadro: { label: 'Quadro', group: 'Decoração', w: 90, d: 4, h: 175, watts: 0, color: '#4f7f96', lift: 115, onWall: true },
  espelho: { label: 'Espelho', group: 'Decoração', w: 60, d: 4, h: 185, watts: 0, color: '#c9d6da', lift: 100, onWall: true },
  sinuca: { label: 'Mesa de sinuca', group: 'Jardim e lazer', w: 220, d: 125, h: 82, watts: 0, color: '#2f7a55' },
  piscina: { label: 'Piscina', group: 'Jardim e lazer', w: 300, d: 600, h: 12, watts: 0, color: '#5fb4cf' },
  churrasqueira: { label: 'Churrasqueira', group: 'Jardim e lazer', w: 100, d: 70, h: 220, watts: 0, color: '#b5644a' },
  banco: { label: 'Banco de jardim', group: 'Jardim e lazer', w: 150, d: 55, h: 80, watts: 0, color: '#8a6a4c' },
  arvore: { label: 'Árvore', group: 'Jardim e lazer', w: 280, d: 280, h: 480, watts: 0, color: '#6d9450' },
  arbusto: { label: 'Arbusto', group: 'Jardim e lazer', w: 80, d: 80, h: 75, watts: 0, color: '#6a8f4e' },
  carro: { label: 'Carro', group: 'Móveis e estrutura', w: 180, d: 430, h: 150, watts: 0, color: '#6d7f8c' },
};

/** Closest point of the same room it can take power from. */
export function nearestPlug(doc: HouseDoc, rooms: Room[], type: string, x: number, y: number): string {
  const kind = ITEMS[type];

  if (!kind.watts) {
    return '';
  }

  const room = rooms.find((r) => inside(r.polygon, x, y));
  let best = '';
  let reach = Infinity;

  for (const d of doc.devices.filter((q) => q.kind === (kind.ceiling ? 'light' : 'outlet'))) {
    const [dx, dy] = devicePoint(doc, d, 8);
    const distance = Math.hypot(dx - x, dy - y);

    if (distance < reach && (!room || inside(room.polygon, dx, dy))) {
      best = d.id;
      reach = distance;
    }
  }

  return best;
}

export function newItem(doc: HouseDoc, rooms: Room[], type: string, x: number, y: number, turn = 0): Item {
  return { id: nextHouseId(doc, 'M'), type, name: '', x: Math.round(x), y: Math.round(y), turn, floor: 0, watts: ITEMS[type].watts, plug: nearestPlug(doc, rooms, type, x, y), on: true };
}

export interface PointUse {
  device: Device;
  items: Item[];
  watts: number;
  amps: number;
  /** What the socket takes; null for a ceiling point. */
  limit: number | null;
}

export interface CircuitUse {
  id: string;
  name: string;
  watts: number;
  amps: number;
  breaker: number;
}

export interface Usage {
  points: PointUse[];
  circuits: CircuitUse[];
  watts: number;
  alerts: { text: string; target: string }[];
}

const amount = (v: number): string => v.toFixed(1).replace('.', ',');

/** What happens with everything that is switched on right now. It never changes the sizing, which follows the forecast of the standard. */
export function usage(doc: HouseDoc, p: Project): Usage {
  const volts = voltages(doc.settings).phase;
  const points: PointUse[] = [];
  const alerts: Usage['alerts'] = [];

  for (const device of doc.devices) {
    const items = doc.items.filter((i) => i.plug === device.id && i.watts > 0);

    if (items.length > 0) {
      const cold = p.dead.has(device.id);
      const watts = cold ? 0 : items.reduce((s, i) => s + (i.on ? i.watts : 0), 0);
      const use: PointUse = { device, items, watts, amps: watts / volts, limit: device.kind === 'outlet' ? device.rating : null };
      points.push(use);

      if (cold) {
        alerts.push({ text: `${items.map((i) => i.name || ITEMS[i.type].label).join(', ')}: ligado em ${device.name || device.id}, que está sem energia.`, target: device.id });
      }

      if (use.limit !== null && use.amps > use.limit) {
        alerts.push({ text: `${device.name || device.id}: ${amount(use.amps)} A numa tomada de ${use.limit} A. Ela esquenta e pode derreter. Divida os aparelhos ou crie um circuito exclusivo.`, target: device.id });
      }
    }
  }

  const circuits = p.circuits.map((c): CircuitUse => {
    const fixed = doc.devices.filter((d) => d.kind === 'appliance' && c.devices.includes(d.id)).reduce((s, d) => s + (p.loads.get(d.id) ?? 0), 0);
    const watts = fixed + points.filter((u) => c.devices.includes(u.device.id)).reduce((s, u) => s + u.watts, 0);

    return { id: c.id, name: c.name, watts, amps: watts / c.volts / (c.poles === 3 ? Math.sqrt(3) : 1), breaker: c.sizing?.breaker ?? 0 };
  });
  circuits.filter((c) => c.breaker > 0 && c.amps > c.breaker).forEach((c) => alerts.push({ text: `Circuito ${c.id} (${c.name}): ${amount(c.amps)} A num disjuntor de ${c.breaker} A. Ele desarma.`, target: p.circuits.find((q) => q.id === c.id)!.devices[0] }));
  doc.items.filter((i) => i.watts > 0 && !i.plug).forEach((i) => alerts.push({ text: `${i.name || ITEMS[i.type].label} (${i.id}) está fora da tomada.`, target: i.id }));

  return { points, circuits, watts: circuits.reduce((s, c) => s + c.watts, 0), alerts };
}
