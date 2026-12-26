import type { Props, PropValue } from '../engine/types';
import { num } from '../engine/types';

export interface Pin {
  x: number;
  y: number;
  name: string;
}

export interface PropDef {
  key: string;
  label: string;
  unit?: string;
  def: PropValue;
  kind?: 'num' | 'bool' | 'select' | 'text' | 'memory';
  options?: [string, string][];
  /** Shows a slider next to the field. */
  range?: [number, number];
  /** Listed apart, as what the part withstands. */
  limit?: boolean;
}

export interface PartDef {
  type: string;
  label: string;
  category: Category;
  prefix: string;
  pins: (p: Props) => Pin[];
  /** Body box: x0, y0, x1, y1 in grid units. */
  box: (p: Props) => [number, number, number, number];
  props: PropDef[];
  /** Property printed next to the symbol. */
  show?: string;
  /** Chips are drawn as a labelled rectangle. */
  chip?: boolean;
  words?: string;
  /** Ready-made specifications, with typical datasheet values. */
  models?: [string, Props][];
}

export const CATEGORIES = ['Ligação', 'Fontes', 'Passivos', 'Chaves e proteção', 'LEDs', 'Semicondutores', 'Integrados', 'Saídas', 'Medição', 'Entrada e saída lógica', 'Portas lógicas', 'Flip-flops e memória', 'Blocos lógicos'] as const;
export type Category = (typeof CATEGORIES)[number];

const two = (a = '1', b = '2'): (() => Pin[]) => () => [{ x: -2, y: 0, name: a }, { x: 2, y: 0, name: b }];
const box2 = (): [number, number, number, number] => [-2, -1, 2, 1];
const n = (key: string, label: string, unit: string, def: number, range?: [number, number]): PropDef => ({ key, label, unit, def, kind: 'num', range });
const max = (key: string, label: string, unit: string, def: number): PropDef => ({ key, label, unit, def, kind: 'num', limit: true });
const life = (hours: number): PropDef => max('life', 'Vida útil no limite', 'h', hours);
const delay = n('delay', 'Atraso (ns)', '', 10);

export const CATALOG: Record<string, PartDef> = {};

function def(type: string, category: Category, label: string, prefix: string, pins: (p: Props) => Pin[], box: (p: Props) => [number, number, number, number], props: PropDef[], extra: Partial<PartDef> = {}): void {
  CATALOG[type] = { type, category, label, prefix, pins, box, props, ...extra };
}

function chip(type: string, category: Category, label: string, prefix: string, left: string[], right: string[], props: PropDef[] = [], half = 2): void {
  const rows = Math.max(left.length, right.length);
  const top = -Math.floor((rows - 1) / 2);
  const pins = [
    ...left.map((name, k) => ({ x: -half - 1, y: top + k, name })),
    ...right.map((name, k) => ({ x: half + 1, y: top + k, name })),
  ];
  def(type, category, label, prefix, () => pins, () => [-half, top - 1, half, top + rows], [...props, delay], { chip: true });
}

const word = (letter: string, count: number): string[] => Array.from({ length: count }, (_, k) => `${letter}${k}`);

// Wiring
def('ground', 'Ligação', 'Terra', 'GND', () => [{ x: 0, y: 0, name: 'GND' }], () => [-1, 0, 1, 1.5], [], { words: 'gnd negativo zero' });
def('rail', 'Ligação', 'Alimentação', 'VCC', () => [{ x: 0, y: 0, name: '+' }], () => [-1, -1.5, 1, 0], [n('v', 'Tensão', 'V', 5)], { show: 'v', words: 'vcc vdd fonte' });
def('label', 'Ligação', 'Rótulo de nó', 'N', () => [{ x: 0, y: 0, name: '' }], () => [0, -0.7, 3, 0.7], [{ key: 'name', label: 'Nome', def: 'A', kind: 'text' }], { words: 'net etiqueta' });
def('text', 'Ligação', 'Texto', 'T', () => [], (p) => [0, -0.7, Math.max(String(p.text ?? '').length * 0.58, 2), 0.7], [{ key: 'text', label: 'Texto', def: 'Anotação', kind: 'text' }], { words: 'nota comentário' });

// Sources
const wave: PropDef = { key: 'wave', label: 'Forma de onda', def: 'square', kind: 'select', options: [['sine', 'Senoidal'], ['square', 'Quadrada'], ['triangle', 'Triangular'], ['saw', 'Dente de serra'], ['pulse', 'Pulso (0 a A)']] };
def('vdc', 'Fontes', 'Fonte de tensão DC', 'V', two('+', '-'), box2, [n('v', 'Tensão', 'V', 5, [0, 30]), n('rs', 'Resistência interna', 'Ω', 0)], { show: 'v' });
def('battery', 'Fontes', 'Bateria', 'B', two('+', '-'), box2, [n('v', 'Tensão', 'V', 9), n('rs', 'Resistência interna', 'Ω', 0.05), n('mah', 'Capacidade (mAh)', '', 500), max('imax', 'Corrente máxima', 'A', 2)], { show: 'v', words: 'pilha', models: [['9 V alcalina', { v: 9, rs: 1.5, mah: 500, imax: 1 }], ['AA alcalina 1,5 V', { v: 1.5, rs: 0.15, mah: 2500, imax: 3 }], ['AAA alcalina 1,5 V', { v: 1.5, rs: 0.25, mah: 1100, imax: 1.5 }], ['4 x AA (6 V)', { v: 6, rs: 0.6, mah: 2500, imax: 3 }], ['CR2032 3 V', { v: 3, rs: 15, mah: 220, imax: 0.02 }], ['Li-ion 18650 3,7 V', { v: 3.7, rs: 0.05, mah: 2500, imax: 10 }], ['Chumbo 12 V 7 Ah', { v: 12, rs: 0.03, mah: 7000, imax: 60 }]] });
def('vac', 'Fontes', 'Fonte AC', 'V', two('+', '-'), box2, [n('amp', 'Pico', 'V', 10), n('freq', 'Frequência', 'Hz', 60), n('offset', 'Nível DC', 'V', 0), n('phase', 'Fase', '°', 0), n('rs', 'Resistência interna', 'Ω', 0)], { show: 'freq', words: 'senoide alternada' });
def('function', 'Fontes', 'Gerador de funções', 'G', two('+', '-'), box2, [wave, n('amp', 'Amplitude', 'V', 5), n('freq', 'Frequência', 'Hz', 1000), n('duty', 'Ciclo ativo (%)', '', 50, [1, 99]), n('offset', 'Nível DC', 'V', 0), n('phase', 'Fase', '°', 0), n('rs', 'Resistência interna', 'Ω', 0)], { show: 'freq', words: 'quadrada triangular pwm' });
def('idc', 'Fontes', 'Fonte de corrente', 'I', two('+', '-'), box2, [n('i', 'Corrente', 'A', 1e-3)], { show: 'i' });
const control = (): Pin[] => [{ x: 3, y: -1, name: '+' }, { x: 3, y: 1, name: '-' }, { x: -3, y: -1, name: 'c+' }, { x: -3, y: 1, name: 'c-' }];
def('vcvs', 'Fontes', 'Tensão controlada por tensão', 'E', control, () => [-2, -2, 2, 2], [n('gain', 'Ganho (V/V)', '', 10)], { show: 'gain' });
def('vccs', 'Fontes', 'Corrente controlada por tensão', 'G', control, () => [-2, -2, 2, 2], [n('gain', 'Transcondutância', 'S', 1e-3)], { show: 'gain' });

// Passives
def('resistor', 'Passivos', 'Resistor', 'R', two(), box2, [n('r', 'Resistência', 'Ω', 1000), max('pmax', 'Potência máxima', 'W', 0.25)], { show: 'r', models: [['1/8 W', { pmax: 0.125 }], ['1/4 W', { pmax: 0.25 }], ['1/2 W', { pmax: 0.5 }], ['1 W', { pmax: 1 }], ['5 W cerâmico', { pmax: 5 }], ['10 W cerâmico', { pmax: 10 }]] });
def('capacitor', 'Passivos', 'Capacitor', 'C', two(), box2, [n('c', 'Capacitância', 'F', 1e-6), n('v0', 'Tensão inicial', 'V', 0), { key: 'polar', label: 'Eletrolítico (tem polaridade)', def: false, kind: 'bool' }, max('vmax', 'Tensão máxima', 'V', 50), life(2000)], { show: 'c', models: [['Cerâmico 50 V', { polar: false, vmax: 50 }], ['Poliéster 250 V', { polar: false, vmax: 250 }], ['Eletrolítico 16 V', { polar: true, vmax: 16, life: 2000 }], ['Eletrolítico 25 V', { polar: true, vmax: 25, life: 2000 }], ['Eletrolítico 50 V', { polar: true, vmax: 50, life: 2000 }], ['Eletrolítico 400 V', { polar: true, vmax: 400, life: 5000 }]] });
def('inductor', 'Passivos', 'Indutor', 'L', two(), box2, [n('l', 'Indutância', 'H', 1e-3), n('rs', 'Resistência do fio', 'Ω', 0), n('i0', 'Corrente inicial', 'A', 0), max('imax', 'Corrente máxima', 'A', 3)], { show: 'l', words: 'bobina' });
def('potentiometer', 'Passivos', 'Potenciômetro', 'P', () => [{ x: -2, y: 0, name: '1' }, { x: 0, y: 2, name: 'cursor' }, { x: 2, y: 0, name: '3' }], () => [-2, -1, 2, 2], [n('r', 'Resistência', 'Ω', 1e4), n('pos', 'Posição', '', 0.5, [0, 1]), max('pmax', 'Potência máxima', 'W', 0.5)], { show: 'r', words: 'trimpot' });
def('transformer', 'Passivos', 'Transformador', 'T', () => [{ x: -2, y: -2, name: 'P1' }, { x: -2, y: 2, name: 'P2' }, { x: 2, y: -2, name: 'S1' }, { x: 2, y: 2, name: 'S2' }], () => [-2, -2, 2, 2], [n('ratio', 'Relação N2/N1', '', 0.1), n('l', 'Indutância do primário', 'H', 1), n('k', 'Acoplamento', '', 0.999, [0, 1]), n('rw', 'Resistência dos enrolamentos', 'Ω', 0.01), max('smax', 'Potência máxima', 'VA', 100)], { show: 'ratio' });
def('ldr', 'Passivos', 'LDR (luz)', 'R', two(), box2, [n('lux', 'Luz (lux)', '', 10, [0.1, 1000]), n('r', 'Resistência a 10 lux', 'Ω', 1e4), n('gamma', 'Gama', '', 0.7), max('pmax', 'Potência máxima', 'W', 0.1)], { show: 'lux', words: 'fotoresistor' });
def('ntc', 'Passivos', 'Termistor NTC', 'R', two(), box2, [n('temp', 'Temperatura (°C)', '', 25, [-20, 120]), n('r', 'Resistência a 25 °C', 'Ω', 1e4), n('beta', 'Beta (K)', '', 3950), max('pmax', 'Potência máxima', 'W', 0.1)], { show: 'temp', words: 'temperatura' });

// Switches and protection
const closed: PropDef = { key: 'closed', label: 'Fechada', def: false, kind: 'bool' };
def('switch', 'Chaves e proteção', 'Chave', 'S', two(), box2, [closed], { words: 'interruptor' });
def('button', 'Chaves e proteção', 'Botão (segure)', 'S', two(), box2, [{ ...closed, label: 'Apertado' }], { words: 'push button' });
def('spdt', 'Chaves e proteção', 'Chave de duas posições', 'S', () => [{ x: -2, y: 0, name: 'C' }, { x: 2, y: -1, name: 'A' }, { x: 2, y: 1, name: 'B' }], () => [-2, -1.5, 2, 1.5], [{ ...closed, label: 'Posição B' }], { words: 'spdt three way paralelo' });
def('relay', 'Chaves e proteção', 'Relé', 'K', () => [{ x: -3, y: -1, name: 'A1' }, { x: -3, y: 1, name: 'A2' }, { x: 3, y: 0, name: 'C' }, { x: 3, y: -2, name: 'NF' }, { x: 3, y: 2, name: 'NA' }], () => [-2.5, -2, 2.5, 2], [n('r', 'Resistência da bobina', 'Ω', 200), n('l', 'Indutância da bobina', 'H', 0.05), n('ion', 'Corrente de atração', 'A', 0.02), max('pmax', 'Potência máxima da bobina', 'W', 1.5)]);
def('fuse', 'Chaves e proteção', 'Fusível', 'F', two(), box2, [n('imax', 'Corrente nominal', 'A', 1), n('tau', 'Tempo térmico', 's', 0.02), n('r', 'Resistência', 'Ω', 0.01)], { show: 'imax' });

// Semiconductors
def('diode', 'Semicondutores', 'Diodo', 'D', two('A', 'K'), box2, [n('is', 'Corrente de saturação', 'A', 1e-14), n('n', 'Fator de idealidade', '', 1), max('imax', 'Corrente máxima', 'A', 1), max('vr', 'Tensão reversa máxima', 'V', 1000)], { words: '1n4148 1n4007', models: [['1N4148', { is: 2.5e-9, n: 1.75, imax: 0.3, vr: 100 }], ['1N4001', { is: 1e-9, n: 1.8, imax: 1, vr: 50 }], ['1N4007', { is: 1e-9, n: 1.8, imax: 1, vr: 1000 }], ['1N5408', { is: 3e-9, n: 1.8, imax: 3, vr: 1000 }], ['1N34A germânio', { is: 2e-7, n: 1.3, imax: 0.05, vr: 60 }]] });
def('schottky', 'Semicondutores', 'Diodo Schottky', 'D', two('A', 'K'), box2, [n('is', 'Corrente de saturação', 'A', 1e-7), n('n', 'Fator de idealidade', '', 1.05), max('imax', 'Corrente máxima', 'A', 1), max('vr', 'Tensão reversa máxima', 'V', 40)], { words: '1n5819', models: [['1N5819', { is: 1e-6, n: 1.05, imax: 1, vr: 40 }], ['1N5822', { is: 3e-6, n: 1.05, imax: 3, vr: 40 }], ['BAT85', { is: 2e-7, n: 1.05, imax: 0.2, vr: 30 }]] });
def('zener', 'Semicondutores', 'Diodo zener', 'D', two('A', 'K'), box2, [n('vz', 'Tensão zener', 'V', 5.1), n('is', 'Corrente de saturação', 'A', 1e-14), max('pmax', 'Potência máxima', 'W', 0.5)], { show: 'vz', models: [['3,3 V 1/2 W', { vz: 3.3, pmax: 0.5 }], ['5,1 V 1/2 W', { vz: 5.1, pmax: 0.5 }], ['1N4733 5,1 V 1 W', { vz: 5.1, pmax: 1 }], ['1N4742 12 V 1 W', { vz: 12, pmax: 1 }], ['1N4746 18 V 1 W', { vz: 18, pmax: 1 }]] });
const ledColor: PropDef = { key: 'color', label: 'Cor', def: 'red', kind: 'select', options: [['red', 'Vermelho'], ['orange', 'Laranja'], ['yellow', 'Amarelo'], ['green', 'Verde'], ['blue', 'Azul'], ['white', 'Branco frio'], ['warm', 'Branco quente'], ['pink', 'Rosa'], ['uv', 'Ultravioleta'], ['ir', 'Infravermelho (invisível)']] };
const ledBody: PropDef = { key: 'body', label: 'Formato', def: '5mm', kind: 'select', options: [['5mm', 'Redondo 5 mm'], ['3mm', 'Redondo 3 mm'], ['smd', 'SMD'], ['power', 'Potência (estrela)'], ['filament', 'Filamento']] };
const ledLimits = [n('inom', 'Corrente ideal', 'A', 0.02), max('imax', 'Corrente máxima', 'A', 0.03), max('vr', 'Tensão reversa máxima', 'V', 5), life(50000)];
const round = { body: '5mm', inom: 0.02, imax: 0.03, vr: 5, life: 50000 };
def('led', 'LEDs', 'LED', 'D', two('A', 'K'), box2, [ledColor, ledBody, n('vf', 'Tensão ideal', 'V', 2), ...ledLimits], {
  words: 'diodo luz infravermelho ultravioleta potencia smd filamento',
  models: [
    ['Vermelho 5 mm', { ...round, color: 'red', vf: 2 }],
    ['Laranja 5 mm', { ...round, color: 'orange', vf: 2.1 }],
    ['Amarelo 5 mm', { ...round, color: 'yellow', vf: 2.1 }],
    ['Verde 5 mm', { ...round, color: 'green', vf: 2.2 }],
    ['Azul 5 mm', { ...round, color: 'blue', vf: 3.2 }],
    ['Branco 5 mm alto brilho', { ...round, color: 'white', vf: 3.2 }],
    ['Rosa 5 mm', { ...round, color: 'pink', vf: 3.2 }],
    ['Vermelho 3 mm baixa corrente', { ...round, body: '3mm', color: 'red', vf: 1.8, inom: 0.002, imax: 0.007 }],
    ['Ultravioleta 5 mm', { ...round, color: 'uv', vf: 3.4 }],
    ['Infravermelho 5 mm', { ...round, color: 'ir', vf: 1.35, inom: 0.05, imax: 0.1 }],
    ['SMD 2835 branco 0,2 W', { ...round, body: 'smd', color: 'white', vf: 3.1, inom: 0.06, imax: 0.09 }],
    ['SMD 5730 branco 0,5 W', { ...round, body: 'smd', color: 'warm', vf: 3.2, inom: 0.15, imax: 0.18 }],
    ['Potência 1 W branco', { ...round, body: 'power', color: 'white', vf: 3.3, inom: 0.35, imax: 0.5 }],
    ['Potência 3 W vermelho', { ...round, body: 'power', color: 'red', vf: 2.4, inom: 0.7, imax: 1 }],
    ['Filamento branco quente 64 V', { ...round, body: 'filament', color: 'warm', vf: 64, inom: 0.01, imax: 0.015, vr: 100 }],
  ],
});
def('ledrgb', 'LEDs', 'LED RGB', 'D', () => [{ x: -3, y: -1, name: 'R' }, { x: -3, y: 0, name: 'G' }, { x: -3, y: 1, name: 'B' }, { x: 3, y: 0, name: 'COM' }], () => [-2, -2, 2, 2], [{ key: 'common', label: 'Terminal comum', def: 'cathode', kind: 'select', options: [['cathode', 'Catodo (-)'], ['anode', 'Anodo (+)']] }, n('vfr', 'Tensão ideal do vermelho', 'V', 2), n('vfg', 'Tensão ideal do verde', 'V', 3.1), n('vfb', 'Tensão ideal do azul', 'V', 3.2), ledLimits[0], ledLimits[1], life(50000)], { words: 'colorido tres cores' });
def('ledbi', 'LEDs', 'LED bicolor', 'D', two('1', '2'), box2, [{ ...ledColor, label: 'Cor no sentido direto', def: 'green' }, { ...ledColor, key: 'color2', label: 'Cor no sentido inverso' }, n('vf', 'Tensão ideal direta', 'V', 2.2), n('vf2', 'Tensão ideal inversa', 'V', 2), ledLimits[0], ledLimits[1], life(50000)], { words: 'duas cores antiparalelo' });
def('ledblink', 'LEDs', 'LED pisca-pisca', 'D', two('A', 'K'), box2, [ledColor, n('freq', 'Piscadas por segundo', '', 2, [0.5, 10]), n('vf', 'Tensão ideal', 'V', 3), ...ledLimits], { words: 'automatico' });
def('ledstrip', 'LEDs', 'Fita de LED (3 LEDs)', 'D', two('+', '-'), box2, [{ ...ledColor, def: 'white' }, n('v', 'Tensão ideal', 'V', 12), ledLimits[0], ledLimits[1], life(50000)], { show: 'v', words: '12v 5050', models: [['12 V branca', { color: 'white', v: 12, inom: 0.02, imax: 0.03 }], ['12 V branca quente', { color: 'warm', v: 12, inom: 0.02, imax: 0.03 }], ['24 V branca', { color: 'white', v: 24, inom: 0.02, imax: 0.03 }]] });
def('ledbar', 'LEDs', 'Barra de 10 LEDs', 'D', () => [...word('A', 10).map((name, k) => ({ x: -2, y: k - 4, name })), ...word('K', 10).map((name, k) => ({ x: 2, y: k - 4, name }))], () => [-1, -5, 1, 6], [ledColor, n('vf', 'Tensão ideal', 'V', 2), ledLimits[0], ledLimits[1], life(50000)], { words: 'bargraph vu' });
def('phototransistor', 'Semicondutores', 'Fototransistor', 'Q', two('C', 'E'), box2, [n('lux', 'Luz (lux)', '', 100, [0, 1000]), n('sens', 'Corrente por lux', 'A', 1e-5), max('vmax', 'Tensão máxima', 'V', 30), max('pmax', 'Potência máxima', 'W', 0.1)], { show: 'lux', words: 'til78 sensor' });
def('varistor', 'Chaves e proteção', 'Varistor ou TVS', 'RV', two(), box2, [n('vc', 'Tensão de atuação (1 mA)', 'V', 24), n('alpha', 'Dureza da curva', '', 25), max('pmax', 'Potência média máxima', 'W', 1)], { show: 'vc', words: 'mov surto transiente', models: [['Varistor 14D471K (470 V)', { vc: 470, alpha: 30, pmax: 0.6 }], ['Varistor 14D221K (220 V)', { vc: 220, alpha: 30, pmax: 0.6 }], ['TVS 5 V', { vc: 6.4, alpha: 60, pmax: 5 }], ['TVS 24 V', { vc: 27, alpha: 60, pmax: 5 }]] });
const gated = (a: string, k: string) => (): Pin[] => [{ x: -2, y: 0, name: a }, { x: 2, y: 0, name: k }, { x: 1, y: 2, name: 'G' }];
const gatedProps = [n('igt', 'Corrente de disparo', 'A', 5e-3), n('ih', 'Corrente de manutenção', 'A', 5e-3), max('imax', 'Corrente máxima', 'A', 4), max('vmax', 'Tensão bloqueada máxima', 'V', 600)];
def('scr', 'Semicondutores', 'SCR (tiristor)', 'Q', gated('A', 'K'), () => [-2, -1, 2, 2], gatedProps, { words: 'tic106 bt151', models: [['TIC106D', { igt: 2e-4, ih: 5e-3, imax: 5, vmax: 400 }], ['BT151', { igt: 2e-3, ih: 7e-3, imax: 7.5, vmax: 500 }]] });
def('triac', 'Semicondutores', 'TRIAC', 'Q', gated('A2', 'A1'), () => [-2, -1, 2, 2], gatedProps, { words: 'dimmer bt137 bta', models: [['BT136', { igt: 1e-2, ih: 5e-3, imax: 4, vmax: 600 }], ['BTA16', { igt: 2.5e-2, ih: 2.5e-2, imax: 16, vmax: 600 }]] });
def('optocoupler', 'Integrados', 'Optoacoplador', 'U', () => [{ x: -3, y: -1, name: 'A' }, { x: -3, y: 1, name: 'K' }, { x: 3, y: -1, name: 'C' }, { x: 3, y: 1, name: 'E' }], () => [-2, -2, 2, 2], [n('ctr', 'Transferência (CTR, %)', '', 100, [10, 600]), max('imax', 'Corrente máxima do LED', 'A', 0.05), max('vmax', 'Tensão coletor-emissor máxima', 'V', 35), max('pmax', 'Potência máxima na saída', 'W', 0.15)], { words: 'pc817 4n25 isolador', models: [['PC817', { ctr: 100, imax: 0.05, vmax: 35, pmax: 0.15 }], ['4N25', { ctr: 50, imax: 0.06, vmax: 30, pmax: 0.15 }]] });
def('bridge', 'Semicondutores', 'Ponte retificadora', 'BR', () => [{ x: -3, y: -1, name: '~' }, { x: -3, y: 1, name: '~' }, { x: 3, y: -1, name: '+' }, { x: 3, y: 1, name: '-' }], () => [-2, -2, 2, 2], [max('imax', 'Corrente máxima', 'A', 1), max('vr', 'Tensão de pico máxima', 'V', 1000)], { chip: true, words: 'w10 kbpc', models: [['W10 1 A', { imax: 1, vr: 1000 }], ['KBU4M 4 A', { imax: 4, vr: 1000 }], ['KBPC3510 35 A', { imax: 35, vr: 1000 }]] });
def('solar', 'Fontes', 'Painel solar', 'PV', two('+', '-'), box2, [n('sun', 'Sol (0 a 1)', '', 1, [0, 1]), n('voc', 'Tensão em aberto', 'V', 6), n('isc', 'Corrente de curto', 'A', 0.1)], { show: 'voc', words: 'fotovoltaico celula', models: [['6 V 0,6 W', { voc: 7.2, isc: 0.11 }], ['12 V 10 W', { voc: 21.6, isc: 0.6 }], ['550 W', { voc: 49.9, isc: 13.9 }]] });
const bjt = (): Pin[] => [{ x: -2, y: 0, name: 'B' }, { x: 1, y: -2, name: 'C' }, { x: 1, y: 2, name: 'E' }];
const bjtProps = [n('beta', 'Ganho β', '', 100, [10, 500]), n('is', 'Corrente de saturação', 'A', 1e-14), n('va', 'Tensão de Early', 'V', 100)];
def('npn', 'Semicondutores', 'Transistor NPN', 'Q', bjt, () => [-2, -2, 1.5, 2], [...bjtProps, max('imax', 'Corrente máxima', 'A', 0.1), max('vmax', 'Tensão coletor-emissor máxima', 'V', 45), max('pmax', 'Potência máxima', 'W', 0.5)], { words: 'bc547 bjt', models: [['BC547', { beta: 200, imax: 0.1, vmax: 45, pmax: 0.5 }], ['2N2222A', { beta: 150, imax: 0.6, vmax: 40, pmax: 0.5 }], ['BC337', { beta: 250, imax: 0.8, vmax: 45, pmax: 0.625 }], ['BD139', { beta: 100, imax: 1.5, vmax: 80, pmax: 1.25 }], ['TIP31C sem dissipador', { beta: 40, imax: 3, vmax: 100, pmax: 2 }], ['TIP31C com dissipador', { beta: 40, imax: 3, vmax: 100, pmax: 40 }], ['2N3055 com dissipador', { beta: 50, imax: 15, vmax: 60, pmax: 115 }]] });
def('pnp', 'Semicondutores', 'Transistor PNP', 'Q', () => [{ x: -2, y: 0, name: 'B' }, { x: 1, y: 2, name: 'C' }, { x: 1, y: -2, name: 'E' }], () => [-2, -2, 1.5, 2], [...bjtProps, max('imax', 'Corrente máxima', 'A', 0.1), max('vmax', 'Tensão coletor-emissor máxima', 'V', 45), max('pmax', 'Potência máxima', 'W', 0.5)], { words: 'bc557 bjt', models: [['BC557', { beta: 200, imax: 0.1, vmax: 45, pmax: 0.5 }], ['2N2907A', { beta: 150, imax: 0.6, vmax: 60, pmax: 0.4 }], ['BD140', { beta: 100, imax: 1.5, vmax: 80, pmax: 1.25 }], ['TIP32C sem dissipador', { beta: 40, imax: 3, vmax: 100, pmax: 2 }], ['TIP32C com dissipador', { beta: 40, imax: 3, vmax: 100, pmax: 40 }]] });
def('darlington', 'Semicondutores', 'Darlington NPN', 'Q', bjt, () => [-2, -2, 1.5, 2], [n('beta', 'Ganho β', '', 1000, [100, 10000]), max('imax', 'Corrente máxima', 'A', 5), max('vmax', 'Tensão coletor-emissor máxima', 'V', 100), max('pmax', 'Potência máxima', 'W', 2)], { words: 'tip120 tip122', models: [['TIP122 sem dissipador', { beta: 1000, imax: 5, vmax: 100, pmax: 2 }], ['TIP122 com dissipador', { beta: 1000, imax: 5, vmax: 100, pmax: 65 }]] });
const fetProps = [n('vth', 'Tensão de limiar', 'V', 2), n('k', 'K (A/V²)', '', 0.02), n('lambda', 'Lambda (1/V)', '', 0.01)];
def('nmos', 'Semicondutores', 'MOSFET canal N', 'M', () => [{ x: -2, y: 0, name: 'G' }, { x: 1, y: -2, name: 'D' }, { x: 1, y: 2, name: 'S' }], () => [-2, -2, 1.5, 2], [...fetProps, max('imax', 'Corrente máxima', 'A', 5), max('vmax', 'Tensão dreno-fonte máxima', 'V', 60), max('vgmax', 'Tensão porta-fonte máxima', 'V', 20), max('pmax', 'Potência máxima', 'W', 2)], { words: 'irf540 2n7000', models: [['2N7000', { vth: 2.1, k: 0.1, imax: 0.2, vmax: 60, vgmax: 20, pmax: 0.4 }], ['IRF540N sem dissipador', { vth: 3, k: 14, imax: 33, vmax: 100, vgmax: 20, pmax: 2 }], ['IRF540N com dissipador', { vth: 3, k: 14, imax: 33, vmax: 100, vgmax: 20, pmax: 130 }], ['IRLZ44N sem dissipador', { vth: 1.5, k: 9, imax: 47, vmax: 55, vgmax: 16, pmax: 2 }]] });
def('pmos', 'Semicondutores', 'MOSFET canal P', 'M', () => [{ x: -2, y: 0, name: 'G' }, { x: 1, y: 2, name: 'D' }, { x: 1, y: -2, name: 'S' }], () => [-2, -2, 1.5, 2], [...fetProps, max('imax', 'Corrente máxima', 'A', 5), max('vmax', 'Tensão dreno-fonte máxima', 'V', 60), max('vgmax', 'Tensão porta-fonte máxima', 'V', 20), max('pmax', 'Potência máxima', 'W', 2)], { models: [['BS250', { vth: 2, k: 0.1, imax: 0.23, vmax: 45, vgmax: 20, pmax: 0.8 }], ['IRF9540N sem dissipador', { vth: 3, k: 1.3, imax: 23, vmax: 100, vgmax: 20, pmax: 2 }]] });

// Integrated
def('opamp', 'Integrados', 'Amplificador operacional', 'U', () => [{ x: -3, y: 1, name: '+' }, { x: -3, y: -1, name: '-' }, { x: 3, y: 0, name: 'S' }], () => [-3, -2, 3, 2], [n('vmax', 'Saturação positiva', 'V', 12), n('vmin', 'Saturação negativa', 'V', -12), n('gain', 'Ganho em malha aberta', '', 1e5), n('gbw', 'Produto ganho-banda', 'Hz', 1e6)], { words: 'lm358 741 ampop comparador' });
def('timer555', 'Integrados', 'Timer 555', 'U', () => [{ x: 0, y: 4, name: 'GND' }, { x: -4, y: 1, name: 'TRIG' }, { x: 4, y: 0, name: 'OUT' }, { x: 2, y: -4, name: 'RST' }, { x: 4, y: 2, name: 'CTRL' }, { x: -4, y: 0, name: 'THR' }, { x: -4, y: -2, name: 'DIS' }, { x: 0, y: -4, name: 'VCC' }], () => [-3, -3, 3, 3], [max('vmax', 'Alimentação máxima', 'V', 16)], { chip: true, words: 'ne555 oscilador', models: [['NE555', { vmax: 16 }], ['TLC555 (CMOS)', { vmax: 15 }]] });
def('regulator', 'Integrados', 'Regulador linear', 'U', () => [{ x: -3, y: 0, name: 'IN' }, { x: 0, y: 2, name: 'GND' }, { x: 3, y: 0, name: 'OUT' }], () => [-2, -1, 2, 1], [n('vout', 'Saída', 'V', 5), n('drop', 'Queda mínima', 'V', 2), max('vmax', 'Tensão de entrada máxima', 'V', 35), max('imax', 'Corrente máxima', 'A', 1), max('pmax', 'Potência máxima', 'W', 2)], { show: 'vout', chip: true, words: '7805 lm317', models: [['7805 sem dissipador', { vout: 5, drop: 2, vmax: 35, imax: 1, pmax: 2 }], ['7805 com dissipador', { vout: 5, drop: 2, vmax: 35, imax: 1, pmax: 15 }], ['7809 sem dissipador', { vout: 9, drop: 2, vmax: 35, imax: 1, pmax: 2 }], ['7812 sem dissipador', { vout: 12, drop: 2, vmax: 35, imax: 1, pmax: 2 }], ['AMS1117 3,3 V', { vout: 3.3, drop: 1.1, vmax: 15, imax: 0.8, pmax: 1.2 }]] });

// Outputs
def('lamp', 'Saídas', 'Lâmpada', 'LA', two(), box2, [n('v', 'Tensão nominal', 'V', 12), n('w', 'Potência', 'W', 5), life(1000)], { show: 'w', models: [['12 V 5 W', { v: 12, w: 5 }], ['12 V 21 W', { v: 12, w: 21 }], ['6 V 3 W', { v: 6, w: 3 }], ['Lanterna 2,5 V 0,75 W', { v: 2.5, w: 0.75 }], ['127 V 60 W', { v: 127, w: 60 }], ['220 V 60 W', { v: 220, w: 60 }]] });
def('motor', 'Saídas', 'Motor DC', 'M', two('+', '-'), box2, [n('r', 'Resistência', 'Ω', 5), n('l', 'Indutância', 'H', 1e-3), n('ke', 'Constante Ke (V·s/rad)', '', 0.02), n('j', 'Inércia (kg·m²)', '', 1e-5), n('b', 'Atrito (N·m·s)', '', 1e-6), n('vnom', 'Tensão nominal', 'V', 12), max('imax', 'Corrente máxima', 'A', 2), life(3000)]);
def('buzzer', 'Saídas', 'Buzzer', 'BZ', two('+', '-'), box2, [n('r', 'Resistência', 'Ω', 100), max('vmax', 'Tensão máxima', 'V', 12)], { words: 'som campainha' });

// Instruments
def('voltmeter', 'Medição', 'Voltímetro', 'VM', two('+', '-'), box2, []);
def('ammeter', 'Medição', 'Amperímetro', 'AM', two('+', '-'), box2, []);

// Logic I/O
def('logicin', 'Entrada e saída lógica', 'Entrada lógica', 'I', () => [{ x: 2, y: 0, name: '' }], () => [-1, -1, 1, 1], [{ key: 'on', label: 'Nível alto', def: false, kind: 'bool' }], { words: 'chave bit' });
def('clock', 'Entrada e saída lógica', 'Clock', 'CK', () => [{ x: 2, y: 0, name: '' }], () => [-1, -1, 1, 1], [n('freq', 'Frequência', 'Hz', 1), n('duty', 'Ciclo ativo (%)', '', 50, [1, 99])], { show: 'freq' });
def('probe', 'Entrada e saída lógica', 'Sonda lógica', 'S', () => [{ x: -2, y: 0, name: '' }], () => [-1, -1, 1, 1], [], { words: 'saída led bit' });
def('hexdisplay', 'Entrada e saída lógica', 'Display hexadecimal', 'DS', () => word('D', 4).map((name, k) => ({ x: -3, y: k - 1, name })), () => [-2, -2, 2, 3], []);
def('display7', 'Entrada e saída lógica', 'Display de 7 segmentos', 'DS', () => ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'].map((name, k) => ({ x: -3, y: k - 3, name })), () => [-2, -4, 3, 5], []);

// Gates
export function gateRows(count: number): number[] {
  const half = Math.floor(count / 2);

  return Array.from({ length: count }, (_, k) => (count % 2 === 1 ? k - half : k < half ? k - half : k - half + 1));
}

const gateCount = (p: Props): number => Math.min(Math.max(Math.round(num(p, 'inputs', 2)), 2), 8);
const gatePins = (p: Props): Pin[] => [...gateRows(gateCount(p)).map((y, k) => ({ x: -3, y, name: String.fromCharCode(65 + k) })), { x: 3, y: 0, name: 'Y' }];
const gateBox = (p: Props): [number, number, number, number] => {
  const half = Math.max(1.5, Math.floor(gateCount(p) / 2) + 0.5);

  return [-2, -half, 2.2, half];
};

for (const [type, label] of [['and', 'E (AND)'], ['or', 'OU (OR)'], ['nand', 'NÃO-E (NAND)'], ['nor', 'NÃO-OU (NOR)'], ['xor', 'OU exclusivo (XOR)'], ['xnor', 'Coincidência (XNOR)']]) {
  def(type, 'Portas lógicas', label, 'U', gatePins, gateBox, [n('inputs', 'Entradas', '', 2), delay], { words: `porta ${type}` });
}

const single = (): Pin[] => [{ x: -3, y: 0, name: 'A' }, { x: 3, y: 0, name: 'Y' }];
def('not', 'Portas lógicas', 'Inversor (NOT)', 'U', single, () => [-2, -1.5, 2, 1.5], [delay], { words: 'schmitt 7414' });
def('buffer', 'Portas lógicas', 'Buffer', 'U', single, () => [-2, -1.5, 2, 1.5], [delay]);
def('tristate', 'Portas lógicas', 'Buffer de três estados', 'U', () => [{ x: -3, y: 0, name: 'A' }, { x: 0, y: 2, name: 'EN' }, { x: 3, y: 0, name: 'Y' }], () => [-2, -1.5, 2, 2], [delay], { words: 'tri-state' });

// Flip-flops and memory
const FF = 'Flip-flops e memória';
chip('dff', FF, 'Flip-flop D', 'FF', ['D', 'CLK', 'RST'], ['Q', 'Q̅']);
chip('tff', FF, 'Flip-flop T', 'FF', ['T', 'CLK', 'RST'], ['Q', 'Q̅']);
chip('jkff', FF, 'Flip-flop JK', 'FF', ['J', 'K', 'CLK', 'RST'], ['Q', 'Q̅']);
chip('srlatch', FF, 'Latch SR', 'FF', ['S', 'R'], ['Q', 'Q̅']);
chip('register8', FF, 'Registrador de 8 bits', 'RG', [...word('D', 8), 'CLK', 'EN'], word('Q', 8));
chip('shift8', FF, 'Registrador de deslocamento', 'SR', ['SER', 'CLK', 'RST'], word('Q', 8));
chip('ram16', FF, 'RAM 16x8', 'RAM', [...word('A', 4), ...word('D', 8), 'CLK', 'WE'], word('Q', 8), [], 3);
chip('rom256', FF, 'ROM 256x8', 'ROM', word('A', 8), word('D', 8), [{ key: 'data', label: 'Conteúdo (hex)', def: '00 01 02 03', kind: 'memory' }], 3);

// Blocks
const BL = 'Blocos lógicos';
chip('counter4', BL, 'Contador de 4 bits', 'CT', ['CLK', 'RST', 'EN'], [...word('Q', 4), 'CO'], [n('mod', 'Conta até (módulo)', '', 16, [2, 16])]);
chip('decoder3', BL, 'Decodificador 3 para 8', 'DC', ['A0', 'A1', 'A2', 'EN'], word('Y', 8));
chip('mux4', BL, 'Multiplexador 4:1', 'MX', ['D0', 'D1', 'D2', 'D3', 'S0', 'S1'], ['Y']);
chip('demux4', BL, 'Demultiplexador 1:4', 'DX', ['D', 'S0', 'S1'], word('Y', 4));
chip('fulladder', BL, 'Somador completo', 'FA', ['A', 'B', 'Cin'], ['S', 'Cout']);
chip('adder4', BL, 'Somador de 4 bits', 'AD', [...word('A', 4), ...word('B', 4), 'Cin'], [...word('S', 4), 'Cout']);
chip('comparator4', BL, 'Comparador de 4 bits', 'CP', [...word('A', 4), ...word('B', 4)], ['A>B', 'A=B', 'A<B']);
chip('bcd7seg', BL, 'Decodificador para 7 segmentos', 'DC', word('A', 4), ['a', 'b', 'c', 'd', 'e', 'f', 'g']);

export function defaults(type: string): Props {
  return Object.fromEntries(CATALOG[type].props.map((p) => [p.key, p.def]));
}
