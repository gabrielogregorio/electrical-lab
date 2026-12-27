import { localMark, tr } from '../i18n';
import { protectedLength, type Project } from './electrical';
import type { HouseDoc } from './model';
import { groupingFactor, maxPull, minimumOutlets, temperatureFactor } from './norm';

export interface Edition {
  code: string;
  title: string;
  date: string;
  /** Where the date came from; empty means it was not confirmed. */
  status: string;
  defines: string;
  link?: string;
}

/** Day the editions below were last looked up. */
export const CHECKED_ON = '26/12/2026';

export const EDITIONS: Edition[] = [
  { code: 'ABNT NBR 5410:2004', title: tr('Low-voltage electrical installations'), date: tr('2004, with a corrected version in 2008'), status: tr('In force. The revision went through its second national consultation, open until October 15, 2026, and was not listed as published in CBIC\'s bulletin of November/December 2026.'), defines: tr('Design, execution and verification of the installation: load estimate, division of circuits, cable sections, protection, grounding, RCD and conduit fill. It is the standard used in the calculations of this page.'), link: 'https://cbic.org.br/wp-content/uploads/2026/12/boletim-de-normas-tecnicas-setor-da-construcao-civil-nov-e-dez26.pdf' },
  { code: 'NR-10', title: tr('Safety in electrical installations and services'), date: tr('SEPRT Ordinance No. 915, of July 30, 2019'), status: tr('Valid until May 31, 2027. The new text, from MTE Ordinance No. 737 of May 29, 2026, takes effect on June 1, 2027.'), defines: tr('Safety of those who work on the installation: de-energise, lock out, test for absence of voltage, training and protection. It doesn\'t define wire sizes.'), link: 'https://www.gov.br/trabalho-e-emprego/pt-br/acesso-a-informacao/participacao-social/conselhos-e-orgaos-colegiados/comissao-tripartite-partitaria-permanente/normas-regulamentadora/normas-regulamentadoras-vigentes/norma-regulamentadora-no-10-nr-10' },
  { code: 'ABNT NBR 14136:2012', title: tr('Plugs and outlets up to 20 A, 250 V'), date: '2012', status: tr('Listed as current in third-party catalogues.'), defines: tr('The Brazilian outlet standard: 4 mm pins for 10 A and 4.8 mm pins for 20 A.') },
  { code: 'ABNT NBR 15465', title: tr('Plastic conduits'), date: tr('amendment published on December 8, 2025'), status: tr('The text of the amendment was not read.'), defines: tr('Diameters, strength and colours of PVC conduits. The real inner diameter comes from the manufacturer.') },
  { code: 'ABNT NBR NM 247-3', title: tr('PVC-insulated cables up to 450/750 V'), date: tr('date not confirmed'), status: tr('Check the ABNT catalogue.'), defines: tr('The common wire of home installations, in colours.') },
  { code: 'ABNT NBR NM 60898', title: tr('Circuit breakers for household use'), date: tr('date not confirmed'), status: tr('Check the ABNT catalogue.'), defines: tr('DIN breakers and the B, C and D curves.') },
];

export interface RuleResult {
  text: string;
  /** null when it is only information. */
  ok: boolean | null;
}

export interface Rule {
  item: string;
  title: string;
  defines: string;
  now: (doc: HouseDoc, project: Project) => RuleResult;
}

const percent = (share: number): string => `${localMark((share * 100).toFixed(1))}%`;
const tally = (bad: number, total: number, noun: string): RuleResult => (total === 0 ? { text: tr('nothing to check yet'), ok: null } : { text: bad === 0 ? tr('{0} {1}, all within', total, noun) : tr('{0} of {1} {2} out', bad, total, noun), ok: bad === 0 });

export const RULES: Rule[] = [
  { item: '9.5.2.1', title: tr('Lighting points and load'), defines: tr('At least one ceiling light per room, controlled by a switch. Up to 6 m² it is 100 VA; above that, 60 VA more for every full 4 m².'), now: (doc, project) => {
    const rooms = project.rooms.filter((room) => room.tag && room.use !== 'outdoor');

    return tally(rooms.filter((room) => !doc.devices.some((device) => device.kind === 'light' && !project.dead.has(device.id) && project.roomOf.get(device.id) === room)).length, rooms.length, tr('rooms'));
  } },
  { item: '9.5.2.2', title: tr('Number and load of outlets'), defines: tr('Kitchen and laundry: one every 3.5 m of perimeter, 600 VA on the first three and 100 VA on the others. Living room and bedroom: one every 5 m, 100 VA each. Bathroom: at least one, 60 cm from the shower box.'), now: (doc, project) => {
    const rooms = project.rooms.filter((room) => room.tag);

    return tally(rooms.filter((room) => doc.devices.filter((device) => device.kind === 'outlet' && !project.dead.has(device.id) && project.roomOf.get(device.id) === room).length < minimumOutlets(room.use, room.area, room.perimeter)).length, rooms.length, tr('rooms'));
  } },
  { item: '9.5.3', title: tr('Division of circuits'), defines: tr('Equipment above 10 A has a circuit of its own. Lighting apart from outlets. Kitchen, laundry and similar have dedicated outlet circuits.'), now: (_d, project) => ({ text: tr('{0} circuits, {1} dedicated', project.circuits.length, project.circuits.filter((circuit) => circuit.kind === 'dedicated').length), ok: null }) },
  { item: tr('Table 47'), title: tr('Minimum copper section'), defines: tr('1.5 mm² for lighting and 2.5 mm² for outlets and power.'), now: (_d, project) => tally(project.circuits.filter((circuit) => (circuit.sizing?.section ?? 0) < (circuit.kind === 'lighting' ? 1.5 : 2.5)).length, project.circuits.length, tr('circuits')) },
  { item: tr('Tables 36, 40 and 42'), title: tr('Cable ampacity (Iz)'), defines: tr('Current the cable takes without passing 70 °C, corrected by the ambient temperature and by how many circuits share the conduit.'), now: (doc, project) => ({ text: tr('temperature {0} °C: × {1}; up to {2} circuits together: × {3}', doc.settings.temperature, localMark(temperatureFactor(doc.settings.temperature).toFixed(2)), Math.max(1, ...project.circuits.map((circuit) => circuit.grouped)), localMark(groupingFactor(Math.max(1, ...project.circuits.map((circuit) => circuit.grouped))).toFixed(2))), ok: null }) },
  { item: '5.3.4.1', title: tr('Breaker protects the cable'), defines: tr('Circuit current ≤ breaker current ≤ cable ampacity (IB ≤ In ≤ Iz).'), now: (_d, project) => tally(project.circuits.filter((circuit) => !circuit.sizing || circuit.sizing.current > circuit.sizing.breaker + 1e-9 || circuit.sizing.breaker > circuit.sizing.iz + 1e-9).length, project.circuits.length, tr('circuits')) },
  { item: '5.3.5', title: tr('Fault at the end of the circuit'), defines: tr('A short circuit or a fault to earth at the farthest point still has to trip the breaker at once: L ≤ 0.8·U·S / (ρ·(1 + m)·Ia), with Ia of 5 × In on curve B and 10 × In on curve C.'), now: (doc, project) => tally(project.circuits.filter((circuit) => circuit.length > (protectedLength(doc, circuit) ?? 0)).length, project.circuits.length, tr('circuits')) },
  { item: '6.2.7', title: tr('Voltage drop'), defines: tr('At most 4% on the circuits that reach the point of use, within a total of 5% from the low-voltage delivery point.'), now: (_d, project) => {
    const worst = Math.max(0, ...project.circuits.map((circuit) => circuit.sizing?.dropShare ?? 0));

    return project.circuits.length === 0 ? { text: tr('nothing to check yet'), ok: null } : { text: tr('worst case: {0}', percent(worst)), ok: worst <= 0.04 };
  } },
  { item: '6.2.11.1.6', title: tr('Conduit fill'), defines: tr('The cables take at most 53% of the bore with one cable, 31% with two and 40% with three or more.'), now: (_d, project) => tally(project.conduits.filter((conduit) => !conduit.fits).length, project.conduits.length, tr('runs')) },
  { item: '6.2.11.1.6', title: tr('Length and bends'), defines: tr('Up to 15 m between boxes, less 3 m per 90° bend, and at most three bends.'), now: (_d, project) => tally(project.conduits.filter((conduit) => conduit.length > maxPull(conduit.bends)).length, project.conduits.length, tr('runs')) },
  { item: '5.1.3.2', title: tr('30 mA RCD'), defines: tr('Mandatory in bathroom, kitchen, laundry, garage, outdoors and outlets that feed equipment outside.'), now: (_d, project) => ({ text: tr('{0} circuits behind the RCD', project.circuits.filter((circuit) => circuit.residual).length), ok: null }) },
  { item: tr('Table 58'), title: tr('Protective conductor'), defines: tr('Every circuit carries ground. Up to 16 mm² it has the same section as the phase; from 25 to 35 mm², 16 mm²; above that, half.'), now: (_d, project) => tally(project.circuits.filter((circuit) => !circuit.earth).length, project.circuits.length, tr('circuits')) },
  { item: '6.1.5.3', title: tr('Wire colours'), defines: tr('Neutral light blue. Protective green and yellow, or green. The phase uses any other colour.'), now: () => ({ text: tr('applied to the drawings and to the material list'), ok: null }) },
];

