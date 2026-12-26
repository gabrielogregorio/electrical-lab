import { baseSheet } from './sheets';
import { newItem } from './items';
import { devicePoint, emptyHouse, nextHouseId, type HouseDoc } from './model';
import { onFloor } from './floors';
import { defaultLook } from './look';
import { detectRooms, inside } from './rooms';
import { suggestDevices, wallBehind } from './suggest';

type Placed = [string, number, number, number?];

/** Short way of writing down a house: walls return their id so doors and windows can use it. */
function sketch(name: string, floors: string[]) {
  const doc = emptyHouse();
  doc.name = name;
  doc.floors = floors;
  const wall = (floor: number, x1: number, y1: number, x2: number, y2: number, thick = 15): string => {
    const id = nextHouseId(doc, 'P');
    doc.walls.push({ id, x1, y1, x2, y2, thick, structural: false, floor });

    return id;
  };
  const open = (w: string, kind: 'door' | 'window' | 'gap', at: number, width: number): void => {
    doc.openings.push({ id: nextHouseId(doc, 'A'), wall: w, kind, at, width, height: kind === 'window' ? 110 : 210, sill: kind === 'window' ? 100 : 0 });
  };
  const room = (floor: number, label: string, use: HouseDoc['rooms'][number]['use'], x: number, y: number): void => {
    doc.rooms.push({ id: nextHouseId(doc, 'C'), name: label, use, x, y, floor });
  };
  /** Outer walls in the order top, right, bottom, left. */
  const outline = (floor: number, w: number, h: number): string[] => [wall(floor, 0, 0, w, 0, 20), wall(floor, w, 0, w, h, 20), wall(floor, w, h, 0, h, 20), wall(floor, 0, h, 0, 0, 20)];

  return { doc, wall, open, room, outline };
}

function furnish(doc: HouseDoc, floor: number, list: Placed[]): void {
  const here = onFloor(doc, floor);
  const rooms = detectRooms(here);
  list.forEach(([type, x, y, turn]) => here.items.push({ ...newItem(here, rooms, type, x, y, turn ?? 0), floor }));
  doc.items = [...doc.items.filter((i) => i.floor !== floor), ...here.items];
}

export function sampleHouse(): HouseDoc {
  const walls: [string, number, number, number, number, number][] = [
    ['P1', 0, 0, 900, 0, 20], ['P2', 900, 0, 900, 700, 20], ['P3', 900, 700, 0, 700, 20], ['P4', 0, 700, 0, 0, 20], ['P5', 0, 320, 900, 320, 15],
    ['P6', 350, 0, 350, 320, 15], ['P7', 530, 0, 530, 320, 15], ['P8', 350, 220, 530, 220, 15], ['P9', 520, 320, 520, 700, 15], ['P10', 780, 320, 780, 700, 15],
  ];
  const openings: [string, 'door' | 'window' | 'gap', number, number, number, number][] = [
    ['P6', 'door', 270, 70, 210, 0], ['P7', 'door', 270, 70, 210, 0], ['P8', 'door', 90, 70, 210, 0], ['P5', 'gap', 440, 90, 210, 0], ['P3', 'door', 800, 90, 210, 0],
    ['P9', 'door', 70, 80, 210, 0], ['P10', 'door', 70, 80, 210, 0], ['P2', 'door', 620, 80, 210, 0], ['P4', 'window', 540, 150, 110, 100], ['P1', 'window', 715, 150, 110, 100],
    ['P1', 'window', 440, 60, 60, 160], ['P4', 'window', 190, 200, 110, 100], ['P3', 'window', 250, 120, 100, 115],
  ];
  const rooms: [string, HouseDoc['rooms'][number]['use'], number, number][] = [['Quarto 1', 'quarto', 170, 160], ['Quarto 2', 'quarto', 715, 160], ['Banheiro', 'banheiro', 440, 110], ['Corredor', 'corredor', 440, 270], ['Sala', 'sala', 260, 510], ['Cozinha', 'cozinha', 650, 510], ['Serviço', 'servico', 840, 510]];

  return suggestDevices({
    kind: 'house',
    version: 1,
    name: 'Casa de 63 m²',
    walls: walls.map(([id, x1, y1, x2, y2, thick]) => ({ id, x1, y1, x2, y2, thick, structural: false, floor: 0 })),
    openings: openings.map(([wall, kind, at, width, height, sill], k) => ({ id: `A${k + 1}`, wall, kind, at, width, height, sill })),
    rooms: rooms.map(([name, use, x, y], k) => ({ id: `C${k + 1}`, name, use, x, y, floor: 0 })),
    devices: [],
    items: [],
    floors: ['Térreo'],
    overrides: { circuits: {}, conduits: {} },
    look: defaultLook(),
    sheets: [baseSheet()],
    settings: { earth: 'all', newPoints: 'auto', ceiling: 280, slab: 15, supply: '127/220-2', temperature: 30, maxCircuitsPerConduit: 3, cabling: 'single' },
  });
}

/** Two floors: living areas below, bedrooms above, with furniture and gadgets plugged in. */
export function sampleTwoFloors(): HouseDoc {
  const { doc, wall, open, room, outline } = sketch('Sobrado de 126 m²', ['Térreo', '1º andar']);
  const g = outline(0, 900, 700);
  const g1 = wall(0, 540, 0, 540, 700);
  const g2 = wall(0, 540, 380, 900, 380);
  wall(0, 740, 380, 740, 700);
  open(g[3], 'door', 560, 90);
  open(g[0], 'window', 250, 200);
  open(g[1], 'window', 190, 150);
  open(g1, 'gap', 200, 100);
  open(g2, 'door', 90, 80);
  open(g2, 'door', 290, 70);
  open(g[2], 'window', 260, 120);
  room(0, 'Sala', 'sala', 200, 300);
  room(0, 'Cozinha', 'cozinha', 720, 190);
  room(0, 'Serviço', 'servico', 640, 540);
  room(0, 'Lavabo', 'banheiro', 820, 540);
  const u = outline(1, 900, 700);
  const u1 = wall(1, 0, 340, 900, 340);
  const u2 = wall(1, 0, 460, 640, 460);
  wall(1, 460, 0, 460, 340);
  const u4 = wall(1, 640, 340, 640, 700);
  wall(1, 320, 460, 320, 700);
  open(u1, 'door', 390, 80);
  open(u1, 'door', 530, 80);
  open(u2, 'gap', 160, 120);
  open(u2, 'door', 560, 80);
  open(u4, 'door', 60, 70);
  open(u[0], 'window', 230, 150);
  open(u[0], 'window', 680, 150);
  open(u[2], 'window', 420, 120);
  open(u[1], 'window', 560, 60);
  open(u[2], 'window', 740, 100);
  room(1, 'Quarto gamer', 'quarto', 230, 170);
  room(1, 'Suíte', 'quarto', 680, 170);
  room(1, 'Corredor', 'corredor', 400, 400);
  room(1, 'Escada', 'corredor', 160, 580);
  room(1, 'Escritório', 'quarto', 480, 580);
  room(1, 'Banheiro', 'banheiro', 770, 540);
  const full = suggestDevices(doc);
  // The ground floor bathroom is only a toilet.
  full.devices = full.devices.filter((d) => !(d.floor === 0 && d.name === 'Chuveiro'));
  fitBathroom(full, 1, [880, 640], [655, 660]);
  furnish(full, 0, [['escada', 75, 540, 0], ['sofa', 330, 480, 180], ['tv', 330, 40, 0], ['videogame', 430, 35, 0], ['som', 230, 35, 0], ['geladeira', 850, 60, 90], ['fogao', 850, 300, 90], ['airfryer', 700, 40, 0], ['mesa', 690, 210, 0], ['vaso', 850, 640, 90], ['roteador', 500, 420, 90]]);
  furnish(full, 1, [['camasolteiro', 70, 120, 0], ['pcgamer', 340, 50, 0], ['ventilador', 410, 270, 0], ['videogame', 180, 35, 0], ['cama', 780, 120, 0], ['ventiladorteto', 680, 170, 0], ['notebook', 480, 660, 180], ['box', 840, 630, 0], ['vaso', 850, 420, 90], ['secador', 700, 660, 0]]);

  return full;
}

/** Puts the shower inside the box and the bathroom outlet away from it. */
function fitBathroom(doc: HouseDoc, floor: number, shower: [number, number], outlet: [number, number]): void {
  const here = onFloor(doc, floor);
  const room = detectRooms(here).find((r) => inside(r.polygon, ...shower))!;
  const place = (id: string | undefined, [x, y]: [number, number]): void => {
    const spot = wallBehind(here, x, y, room)!;
    doc.devices = doc.devices.map((d) => (d.id === id ? { ...d, wall: spot.wall.id, at: spot.at, side: spot.side } : d));
  };
  const own = here.devices.filter((d) => inside(room.polygon, ...devicePoint(here, d, 12)));
  place(own.find((d) => d.name === 'Chuveiro')?.id, shower);
  place(own.find((d) => d.kind === 'outlet')?.id, outlet);
}

/** One room and a bathroom, with too much on a single outlet on purpose. */
export function sampleStudio(): HouseDoc {
  const { doc, wall, open, room, outline } = sketch('Kitnet de 30 m²', ['Térreo']);
  const o = outline(0, 640, 480);
  const a = wall(0, 420, 0, 420, 480);
  wall(0, 420, 220, 640, 220);
  open(o[3], 'door', 90, 80);
  open(o[0], 'window', 210, 160);
  open(a, 'door', 110, 70);
  open(a, 'gap', 350, 100);
  open(o[1], 'window', 110, 60);
  open(o[1], 'window', 350, 120);
  room(0, 'Quarto e sala', 'quarto', 210, 240);
  room(0, 'Banheiro', 'banheiro', 530, 110);
  room(0, 'Cozinha', 'cozinha', 530, 350);
  const full = suggestDevices(doc);
  fitBathroom(full, 0, [620, 180], [435, 185]);
  furnish(full, 0, [['cama', 90, 130, 0], ['armario', 330, 440, 180], ['pcgamer', 330, 50, 0], ['monitor', 330, 25, 0], ['videogame', 235, 35, 0], ['aquecedor', 380, 190, 0], ['ventiladorteto', 210, 240, 0], ['geladeira', 590, 270, 90], ['fogao', 590, 350, 90], ['airfryer', 500, 455, 0], ['cafeteira', 460, 455, 0], ['vaso', 600, 50, 90], ['box', 580, 160, 0], ['secador', 450, 40, 0]]);
  const pc = full.items.find((i) => i.type === 'pcgamer')!;
  full.items = full.items.map((i) => (['monitor', 'videogame', 'aquecedor'].includes(i.type) ? { ...i, plug: pc.plug } : i));

  return full;
}

/** Garage below, living areas in the middle, bedrooms on top. */
export function sampleThreeFloors(): HouseDoc {
  const { doc, wall, open, room, outline } = sketch('Casa de 3 andares, 168 m²', ['Garagem', '1º andar', '2º andar']);
  const g = outline(0, 800, 700);
  const g1 = wall(0, 560, 0, 560, 700);
  wall(0, 560, 330, 800, 330);
  open(g[2], 'gap', 520, 300);
  open(g1, 'door', 160, 80);
  open(g1, 'door', 520, 80);
  open(g[1], 'window', 160, 100);
  room(0, 'Garagem', 'garagem', 280, 350);
  room(0, 'Serviço', 'servico', 680, 160);
  room(0, 'Escada da garagem', 'corredor', 680, 510);
  const m = outline(1, 800, 700);
  const m1 = wall(1, 0, 330, 560, 330);
  const m2 = wall(1, 560, 0, 560, 700);
  wall(1, 560, 330, 800, 330);
  open(m1, 'gap', 300, 140);
  open(m2, 'door', 160, 70);
  open(m2, 'gap', 520, 100);
  open(m[0], 'window', 280, 180);
  open(m[2], 'window', 500, 220);
  open(m[1], 'window', 160, 60);
  room(1, 'Cozinha', 'cozinha', 280, 160);
  room(1, 'Sala', 'sala', 280, 510);
  room(1, 'Lavabo', 'banheiro', 680, 160);
  room(1, 'Escada', 'corredor', 680, 510);
  const t = outline(2, 800, 700);
  const t1 = wall(2, 0, 330, 560, 330);
  const t2 = wall(2, 560, 0, 560, 700);
  const t3 = wall(2, 560, 330, 800, 330);
  open(t1, 'door', 490, 80);
  open(t2, 'door', 520, 80);
  open(t3, 'door', 60, 70);
  open(t[0], 'window', 250, 160);
  open(t[2], 'window', 520, 160);
  open(t[1], 'window', 160, 60);
  room(2, 'Quarto de jogos', 'quarto', 280, 160);
  room(2, 'Suíte', 'quarto', 280, 510);
  room(2, 'Banheiro', 'banheiro', 680, 160);
  room(2, 'Escada de cima', 'corredor', 680, 510);
  const full = suggestDevices(doc);
  full.devices = full.devices.filter((d) => !(d.floor === 1 && d.name === 'Chuveiro'));
  fitBathroom(full, 2, [780, 60], [780, 215]);
  furnish(full, 0, [['carro', 200, 440, 0], ['aspirador', 500, 60, 0], ['ferro', 690, 60, 0], ['escada', 740, 510, 0]]);
  furnish(full, 1, [['geladeira', 55, 60, 0], ['fogao', 150, 50, 0], ['cafeteira', 420, 40, 0], ['mesa', 290, 200, 0], ['sofa', 280, 600, 180], ['tv', 200, 365, 0], ['som', 90, 365, 0], ['videogame', 320, 360, 0], ['roteador', 520, 670, 0], ['vaso', 740, 60, 90], ['escada', 740, 510, 0]]);
  furnish(full, 2, [['pcgamer', 120, 55, 0], ['pcgamer', 430, 55, 0], ['tv', 200, 295, 180], ['videogame', 330, 300, 0], ['ventilador', 510, 200, 0], ['cama', 100, 560, 0], ['armario', 460, 660, 180], ['ventiladorteto', 280, 510, 0], ['abajur', 200, 670, 0], ['box', 740, 60, 0], ['vaso', 740, 250, 90], ['secador', 600, 60, 0]]);

  return full;
}
