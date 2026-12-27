import { tr } from '../i18n';
import type { Project } from './electrical';
import { ITEMS, usage } from './items';
import type { HouseDoc } from './model';

export type ProblemKind = 'error' | 'warning' | 'orphan' | 'splice';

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
  p.dead.forEach((why, id) => add('orphan', id, `${id}: ${why}`));
  p.lost.forEach((id) => add('orphan', id, tr('{0}: no conduit reaches it', id)));
  doc.items.filter((i) => i.watts > 0 && (!i.plug || p.dead.has(i.plug))).forEach((i) => add('orphan', i.id, `${i.name || ITEMS[i.type].label}: ${i.plug ? tr('its outlet has no power') : tr('unplugged')}`));
  doc.devices.filter((d) => d.kind === 'switch' && !d.controls.some((c) => doc.devices.some((l) => l.id === c))).forEach((d) => add('orphan', d.id, tr('{0}: switch that controls nothing', d.id)));
  p.circuits.forEach((c) => c.spliced.forEach((id) => add('splice', id, tr('{0}: connected by hand to circuit {1}', id, c.id))));
  p.checks.filter((c) => c.target && !p.dead.has(c.target)).forEach((c) => add(c.level, c.target!, c.text));
  usage(doc, p).alerts.filter((a) => !seen.has(`orphan|${a.target}`)).forEach((a) => add('warning', a.target, a.text));

  return list;
}
