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

export function findProblems(doc: HouseDoc, project: Project): Problem[] {
  const list: Problem[] = [];
  const seen = new Set<string>();
  const add = (kind: ProblemKind, target: string, text: string): void => {
    if (!seen.has(`${kind}|${target}`)) {
      seen.add(`${kind}|${target}`);
      list.push({ kind, target, text });
    }
  };
  project.dead.forEach((why, id) => add('orphan', id, `${id}: ${why}`));
  project.lost.forEach((id) => add('orphan', id, tr('{0}: no conduit reaches it', id)));
  doc.items.filter((item) => item.watts > 0 && (!item.plug || project.dead.has(item.plug))).forEach((item) => add('orphan', item.id, `${item.name || ITEMS[item.type].label}: ${item.plug ? tr('its outlet has no power') : tr('unplugged')}`));
  doc.devices.filter((otherDevice) => otherDevice.kind === 'switch' && !otherDevice.controls.some((control) => doc.devices.some((device) => device.id === control))).forEach((device) => add('orphan', device.id, tr('{0}: switch that controls nothing', device.id)));
  project.circuits.forEach((circuit) => circuit.spliced.forEach((id) => add('splice', id, tr('{0}: connected by hand to circuit {1}', id, circuit.id))));
  project.checks.filter((check) => check.target && !project.dead.has(check.target)).forEach((check) => add(check.level, check.target!, check.text));
  usage(doc, project).alerts.filter((alert) => !seen.has(`orphan|${alert.target}`)).forEach((alert) => add('warning', alert.target, alert.text));

  return list;
}
