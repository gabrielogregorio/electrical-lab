import { tr } from '../i18n';
import type { Problem, ProblemKind } from '../house/problems';
import type { Point } from '../house/rooms';

/** Color and sign, so it does not depend on telling colors apart. */
export const PROBLEMS: Record<ProblemKind, { label: string; color: string; sign: string; tip: string }> = {
  error: { label: tr('Errors'), color: '#c8321f', sign: '!', tip: tr('What the check fails.') },
  warning: { label: tr('Warnings'), color: '#b87400', sign: '?', tip: tr('What is worth checking, including outlets and breakers above the limit.') },
  orphan: { label: tr('Orphans'), color: '#6d3fc4', sign: '×', tip: tr('Points without power, unplugged appliances and switches that control nothing.') },
  splice: { label: tr('Spliced by hand'), color: '#b8257c', sign: 'E', tip: tr('Points you connected to the wires of another.') },
};

export interface Spot {
  id: string;
  at: Point;
  /** Rooms and walls light up by their outline instead of a circle. */
  shape?: Point[];
  /** Where the signs of a room go. */
  corner?: Point;
  problems: Problem[];
}

/** Dims the plan and leaves a clear window over each problem. */
export function ProblemMarks({ spots, frame, picked, k }: { spots: Spot[]; frame: [number, number, number, number]; picked: Set<string>; k: number }): React.ReactNode {
  const [x, y, w, h] = frame;
  const r = Math.max(30, 15 * k);
  /** Signs of a room stay in its corner, clear of the lamp in the middle. */
  const badge = (s: Spot): Point => (s.corner ? [s.corner[0] + 14 * Math.max(k, 0.8), s.corner[1] + 14 * Math.max(k, 0.8)] : s.shape ? s.at : [s.at[0] + r * 0.75, s.at[1] - r * 0.75]);
  const path = (s: Spot): string => s.shape!.map((q) => q.join(',')).join(' ');

  return (
    <g pointerEvents="none" className="problems">
      <mask id="spots" maskUnits="userSpaceOnUse" x={x} y={y} width={w} height={h}>
        <rect x={x} y={y} width={w} height={h} fill="#fff" />
        {spots.map((s) => (s.shape ? <polygon key={s.id} points={path(s)} fill="#000" /> : <circle key={s.id} cx={s.at[0]} cy={s.at[1]} r={r} fill="#000" />))}
      </mask>
      <rect x={x} y={y} width={w} height={h} fill="#eef0ea" opacity=".62" mask="url(#spots)" />
      {spots.map((s) => {
        const color = PROBLEMS[s.problems[0].kind].color;
        const width = (picked.has(s.id) ? 5 : 2.5) * Math.max(k, 0.6);
        const kinds = [...new Set(s.problems.map((q) => q.kind))];

        return (
          <g key={s.id} data-problem={s.id}>
            {s.shape ? <polygon points={path(s)} fill="none" stroke={color} strokeWidth={width} strokeDasharray="10 6" /> : <circle cx={s.at[0]} cy={s.at[1]} r={r} fill="none" stroke={color} strokeWidth={width} />}
            {kinds.map((q, n) => (
              <g key={q} transform={`translate(${badge(s)[0] + n * 19 * Math.max(k, 0.8)} ${badge(s)[1]}) scale(${Math.max(k, 0.8)})`}>
                <circle r="9" fill={PROBLEMS[q].color} />
                <text y="4.6" textAnchor="middle" fontSize="13" fill="#fff" fontWeight="600">{PROBLEMS[q].sign}</text>
              </g>
            ))}
          </g>
        );
      })}
    </g>
  );
}
