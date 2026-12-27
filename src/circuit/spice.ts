import { tr } from '../i18n';
import { num, type Netlist, type NetPart } from '../engine/types';

const g = (v: number): string => Number(v.toPrecision(6)).toString();

/** SPICE3/ngspice netlist. Logic parts and behavioural blocks have no direct equivalent and leave as comments. */
export function toSpice(net: Netlist, title: string): string {
  const node = (n: number): string => (net.hasGround ? String(n) : String(n));
  const lines: string[] = [`* ${title.replace(/\s+/g, ' ')}`];
  const models: string[] = [];
  const named = (p: NetPart, letter: string): string => (p.id.toUpperCase().startsWith(letter) ? p.id : `${letter}${p.id}`);

  for (const p of net.parts) {
    const [a, b, c, d] = p.nodes.map(node);
    const v = (key: string, fallback = 0): number => num(p.props, key, fallback);
    const model = (kind: string, params: string): string => {
      models.push(`.model M_${p.id} ${kind}(${params})`);

      return `M_${p.id}`;
    };

    switch (p.type) {
      case 'resistor':
        lines.push(`${named(p, 'R')} ${a} ${b} ${g(v('r', 1e3))}`);
        break;
      case 'lamp':
        lines.push(`${named(p, 'R')} ${a} ${b} ${g(v('v', 12) ** 2 / v('w', 5))}`);
        break;
      case 'potentiometer':
        lines.push(`R${p.id}a ${a} ${b} ${g(Math.max(v('r') * v('pos'), 0.01))}`, `R${p.id}b ${b} ${c} ${g(Math.max(v('r') * (1 - v('pos')), 0.01))}`);
        break;
      case 'capacitor':
        lines.push(`${named(p, 'C')} ${a} ${b} ${g(v('c'))} IC=${g(v('v0'))}`);
        break;
      case 'inductor':
        lines.push(`${named(p, 'L')} ${a} ${b} ${g(v('l'))} IC=${g(v('i0'))}`);
        break;
      case 'vdc':
      case 'battery':
        lines.push(`${named(p, 'V')} ${a} ${b} DC ${g(v('v'))}`);
        break;
      case 'vac':
        lines.push(`${named(p, 'V')} ${a} ${b} DC ${g(v('offset'))} AC 1 SIN(${g(v('offset'))} ${g(v('amp'))} ${g(v('freq'))} 0 0 ${g(v('phase'))})`);
        break;
      case 'function': {
        const wave = String(p.props.wave);
        const [o, amp, period] = [v('offset'), v('amp'), 1 / v('freq', 1)];

        if (wave === 'sine') {
          lines.push(`${named(p, 'V')} ${a} ${b} SIN(${g(o)} ${g(amp)} ${g(1 / period)})`);
        } else if (wave === 'square' || wave === 'pulse') {
          lines.push(`${named(p, 'V')} ${a} ${b} PULSE(${g(o + amp)} ${g(wave === 'pulse' ? o : o - amp)} ${g((period * v('duty', 50)) / 100)} ${g(period / 1e4)} ${g(period / 1e4)} ${g(period * (1 - v('duty', 50) / 100))} ${g(period)})`);
        } else {
          const rise = wave === 'saw' ? 0.999 : 0.5;
          lines.push(`${named(p, 'V')} ${a} ${b} PULSE(${g(o - amp)} ${g(o + amp)} ${wave === 'saw' ? 0 : g(-period / 4)} ${g(period * rise)} ${g(period * (1 - rise))} 0 ${g(period)})`);
        }

        break;
      }

      case 'idc':
        lines.push(`${named(p, 'I')} ${b} ${a} DC ${g(v('i'))}`);
        break;
      case 'diode':
      case 'schottky':
        lines.push(`${named(p, 'D')} ${a} ${b} ${model('D', `IS=${g(v('is'))} N=${g(v('n', 1))}`)}`);
        break;
      case 'zener':
        lines.push(`${named(p, 'D')} ${a} ${b} ${model('D', `IS=${g(v('is'))} BV=${g(v('vz'))} IBV=5m`)}`);
        break;
      case 'led':
        lines.push(`${named(p, 'D')} ${a} ${b} ${model('D', `IS=${g(v('inom', 0.02) / (Math.exp(v('vf', 2) / (0.025852 * Math.max(2, v('vf', 2) / 1.7))) - 1))} N=${g(Math.max(2, v('vf', 2) / 1.7))}`)}`);
        break;
      case 'npn':
      case 'pnp':
        lines.push(`${named(p, 'Q')} ${b} ${a} ${c} ${model(p.type.toUpperCase(), `IS=${g(v('is'))} BF=${g(v('beta'))} VAF=${g(v('va'))}`)}`);
        break;
      case 'nmos':
      case 'pmos':
        lines.push(`${named(p, 'M')} ${b} ${a} ${c} ${c} ${model(p.type.toUpperCase(), `VTO=${g(p.type === 'nmos' ? v('vth') : -v('vth'))} KP=${g(v('k'))} LAMBDA=${g(v('lambda'))}`)} L=1u W=1u`);
        break;
      case 'opamp':
        lines.push(`B${p.id} ${c} 0 V=max(${g(v('vmin'))}, min(${g(v('vmax'))}, ${g(v('gain'))}*V(${a},${b})))`);
        break;
      case 'vcvs':
        lines.push(`${named(p, 'E')} ${a} ${b} ${c} ${d} ${g(v('gain'))}`);
        break;
      case 'vccs':
        lines.push(`${named(p, 'G')} ${b} ${a} ${c} ${d} ${g(v('gain'))}`);
        break;
      case 'switch':
      case 'button':
        lines.push(`R${p.id} ${a} ${b} ${p.props.closed === true ? '1m' : '1T'}`);
        break;
      case 'ammeter':
        lines.push(`V${p.id} ${a} ${b} 0`);
        break;
      case 'voltmeter':
        lines.push(`R${p.id} ${a} ${b} 10Meg`);
        break;
      default:
        lines.push(tr('* {0} ({1}) has no direct equivalent: nodes {2}', p.id, p.type, p.nodes.map(node).join(' ')));
    }
  }

  return [...lines, ...models, '.tran 10u 20m UIC', '.end', ''].join('\n');
}
