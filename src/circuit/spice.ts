import { tr } from '../i18n';
import { num, type Netlist, type NetPart } from '../engine/types';

const short = (value: number): string => Number(value.toPrecision(6)).toString();

/** SPICE3/ngspice netlist. Logic parts and behavioural blocks have no direct equivalent and leave as comments. */
export function toSpice(net: Netlist, title: string): string {
  const node = (index: number): string => (net.hasGround ? String(index) : String(index));
  const lines: string[] = [`* ${title.replace(/\s+/g, ' ')}`];
  const models: string[] = [];
  const named = (part: NetPart, letter: string): string => (part.id.toUpperCase().startsWith(letter) ? part.id : `${letter}${part.id}`);

  for (const part of net.parts) {
    const [first, second, third, fourth] = part.nodes.map(node);
    const value = (key: string, fallback = 0): number => num(part.props, key, fallback);
    const model = (kind: string, params: string): string => {
      models.push(`.model M_${part.id} ${kind}(${params})`);

      return `M_${part.id}`;
    };

    switch (part.type) {
      case 'resistor':
        lines.push(`${named(part, 'R')} ${first} ${second} ${short(value('r', 1e3))}`);
        break;
      case 'lamp':
        lines.push(`${named(part, 'R')} ${first} ${second} ${short(value('v', 12) ** 2 / value('w', 5))}`);
        break;
      case 'potentiometer':
        lines.push(`R${part.id}a ${first} ${second} ${short(Math.max(value('r') * value('pos'), 0.01))}`, `R${part.id}b ${second} ${third} ${short(Math.max(value('r') * (1 - value('pos')), 0.01))}`);
        break;
      case 'capacitor':
        lines.push(`${named(part, 'C')} ${first} ${second} ${short(value('c'))} IC=${short(value('v0'))}`);
        break;
      case 'inductor':
        lines.push(`${named(part, 'L')} ${first} ${second} ${short(value('l'))} IC=${short(value('i0'))}`);
        break;
      case 'vdc':
      case 'battery':
        lines.push(`${named(part, 'V')} ${first} ${second} DC ${short(value('v'))}`);
        break;
      case 'vac':
        lines.push(`${named(part, 'V')} ${first} ${second} DC ${short(value('offset'))} AC 1 SIN(${short(value('offset'))} ${short(value('amp'))} ${short(value('freq'))} 0 0 ${short(value('phase'))})`);
        break;
      case 'function': {
        const wave = String(part.props.wave);
        const [offset, amp, period] = [value('offset'), value('amp'), 1 / value('freq', 1)];

        if (wave === 'sine') {
          lines.push(`${named(part, 'V')} ${first} ${second} SIN(${short(offset)} ${short(amp)} ${short(1 / period)})`);
        } else if (wave === 'square' || wave === 'pulse') {
          lines.push(`${named(part, 'V')} ${first} ${second} PULSE(${short(offset + amp)} ${short(wave === 'pulse' ? offset : offset - amp)} ${short((period * value('duty', 50)) / 100)} ${short(period / 1e4)} ${short(period / 1e4)} ${short(period * (1 - value('duty', 50) / 100))} ${short(period)})`);
        } else {
          const rise = wave === 'saw' ? 0.999 : 0.5;
          lines.push(`${named(part, 'V')} ${first} ${second} PULSE(${short(offset - amp)} ${short(offset + amp)} ${wave === 'saw' ? 0 : short(-period / 4)} ${short(period * rise)} ${short(period * (1 - rise))} 0 ${short(period)})`);
        }

        break;
      }

      case 'idc':
        lines.push(`${named(part, 'I')} ${second} ${first} DC ${short(value('i'))}`);
        break;
      case 'diode':
      case 'schottky':
        lines.push(`${named(part, 'D')} ${first} ${second} ${model('D', `IS=${short(value('is'))} N=${short(value('n', 1))}`)}`);
        break;
      case 'zener':
        lines.push(`${named(part, 'D')} ${first} ${second} ${model('D', `IS=${short(value('is'))} BV=${short(value('vz'))} IBV=5m`)}`);
        break;
      case 'led':
        lines.push(`${named(part, 'D')} ${first} ${second} ${model('D', `IS=${short(value('inom', 0.02) / (Math.exp(value('vf', 2) / (0.025852 * Math.max(2, value('vf', 2) / 1.7))) - 1))} N=${short(Math.max(2, value('vf', 2) / 1.7))}`)}`);
        break;
      case 'npn':
      case 'pnp':
        lines.push(`${named(part, 'Q')} ${second} ${first} ${third} ${model(part.type.toUpperCase(), `IS=${short(value('is'))} BF=${short(value('beta'))} VAF=${short(value('va'))}`)}`);
        break;
      case 'nmos':
      case 'pmos':
        lines.push(`${named(part, 'M')} ${second} ${first} ${third} ${third} ${model(part.type.toUpperCase(), `VTO=${short(part.type === 'nmos' ? value('vth') : -value('vth'))} KP=${short(value('k'))} LAMBDA=${short(value('lambda'))}`)} L=1u W=1u`);
        break;
      case 'opamp':
        lines.push(`B${part.id} ${third} 0 V=max(${short(value('vmin'))}, min(${short(value('vmax'))}, ${short(value('gain'))}*V(${first},${second})))`);
        break;
      case 'vcvs':
        lines.push(`${named(part, 'E')} ${first} ${second} ${third} ${fourth} ${short(value('gain'))}`);
        break;
      case 'vccs':
        lines.push(`${named(part, 'G')} ${second} ${first} ${third} ${fourth} ${short(value('gain'))}`);
        break;
      case 'switch':
      case 'button':
        lines.push(`R${part.id} ${first} ${second} ${part.props.closed === true ? '1m' : '1T'}`);
        break;
      case 'ammeter':
        lines.push(`V${part.id} ${first} ${second} 0`);
        break;
      case 'voltmeter':
        lines.push(`R${part.id} ${first} ${second} 10Meg`);
        break;
      default:
        lines.push(tr('* {0} ({1}) has no direct equivalent: nodes {2}', part.id, part.type, part.nodes.map(node).join(' ')));
    }
  }

  return [...lines, ...models, '.tran 10u 20m UIC', '.end', ''].join('\n');
}
