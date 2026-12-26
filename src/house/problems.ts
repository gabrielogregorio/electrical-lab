import type { Project } from './electrical';
import { ITEMS, usage } from './items';
import type { HouseDoc } from './model';

export type ProblemKind = 'erro' | 'aviso' | 'orfao' | 'emenda';

export interface Problem {
  kind: ProblemKind;
  target: string;
  text: string;
}

/** Everything worth pointing at in the plan. A point can show up in more than one kind, but only once in each. */
export function findProblems(doc: HouseDoc, p: Project): Problem[] {
  const list: Problem[] = [];
  const seen = new Set<string>();
  const add = (kind: ProblemKind, target: string, text: string): void => {
    if (!seen.has(`${kind}|${target}`)) {
      seen.add(`${kind}|${target}`);
      list.push({ kind, target, text });
    }
  };
  p.dead.forEach((why, id) => add('orfao', id, `${id}: ${why}`));
  p.lost.forEach((id) => add('orfao', id, `${id}: nenhum eletroduto chega nele`));
  doc.items.filter((i) => i.watts > 0 && (!i.plug || p.dead.has(i.plug))).forEach((i) => add('orfao', i.id, `${i.name || ITEMS[i.type].label}: ${i.plug ? 'a tomada dele está sem energia' : 'fora da tomada'}`));
  doc.devices.filter((d) => d.kind === 'switch' && !d.controls.some((c) => doc.devices.some((l) => l.id === c))).forEach((d) => add('orfao', d.id, `${d.id}: interruptor que não comanda nada`));
  p.circuits.forEach((c) => c.spliced.forEach((id) => add('emenda', id, `${id}: ligado à mão no circuito ${c.id}`)));
  p.checks.filter((c) => c.target && !p.dead.has(c.target)).forEach((c) => add(c.level, c.target!, c.text));
  usage(doc, p).alerts.filter((a) => !seen.has(`orfao|${a.target}`)).forEach((a) => add('aviso', a.target, a.text));

  return list;
}
