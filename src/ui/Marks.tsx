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
export function ProblemMarks({ spots, frame, picked, k: scale }: { spots: Spot[]; frame: [number, number, number, number]; picked: Set<string>; k: number }): React.ReactNode {
  const [x, y, span, height] = frame;
  const radius = Math.max(30, 15 * scale);
  /** Signs of a room stay in its corner, clear of the lamp in the middle. */
  const badge = (spot: Spot): Point => (spot.corner ? [spot.corner[0] + 14 * Math.max(scale, 0.8), spot.corner[1] + 14 * Math.max(scale, 0.8)] : spot.shape ? spot.at : [spot.at[0] + radius * 0.75, spot.at[1] - radius * 0.75]);
  const path = (spot: Spot): string => spot.shape!.map((point) => point.join(',')).join(' ');

  return (
    <g pointerEvents="none" className="problems">
      <mask id="spots" maskUnits="userSpaceOnUse" x={x} y={y} width={span} height={height}>
        <rect x={x} y={y} width={span} height={height} fill="#fff" />
        {spots.map((spot) => (spot.shape ? <polygon key={spot.id} points={path(spot)} fill="#000" /> : <circle key={spot.id} cx={spot.at[0]} cy={spot.at[1]} r={radius} fill="#000" />))}
      </mask>
      <rect x={x} y={y} width={span} height={height} fill="#eef0ea" opacity=".62" mask="url(#spots)" />
      {spots.map((spot) => {
        const color = PROBLEMS[spot.problems[0].kind].color;
        const width = (picked.has(spot.id) ? 5 : 2.5) * Math.max(scale, 0.6);
        const kinds = [...new Set(spot.problems.map((problem) => problem.kind))];

        return (
          <g key={spot.id} data-problem={spot.id}>
            {spot.shape ? <polygon points={path(spot)} fill="none" stroke={color} strokeWidth={width} strokeDasharray="10 6" /> : <circle cx={spot.at[0]} cy={spot.at[1]} r={radius} fill="none" stroke={color} strokeWidth={width} />}
            {kinds.map((problemKind, index) => (
              <g key={problemKind} transform={`translate(${badge(spot)[0] + index * 19 * Math.max(scale, 0.8)} ${badge(spot)[1]}) scale(${Math.max(scale, 0.8)})`}>
                <circle r="9" fill={PROBLEMS[problemKind].color} />
                <text y="4.6" textAnchor="middle" fontSize="13" fill="#fff" fontWeight="600">{PROBLEMS[problemKind].sign}</text>
              </g>
            ))}
          </g>
        );
      })}
    </g>
  );
}
