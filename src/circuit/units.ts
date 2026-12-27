import { localMark } from '../i18n';

const PREFIXES: [prefix: string, scale: number][] = [['T', 1e12], ['G', 1e9], ['M', 1e6], ['k', 1e3], ['', 1], ['m', 1e-3], ['µ', 1e-6], ['n', 1e-9], ['p', 1e-12], ['f', 1e-15]];
const SMALLEST = PREFIXES[PREFIXES.length - 1];
const SCALES: Record<string, number> = { ...Object.fromEntries(PREFIXES), K: 1e3, R: 1, r: 1, u: 1e-6, μ: 1e-6 };
const ROUNDING_SLACK = 1 - 1e-7;
const SIGNIFICANT_DIGITS = 3;

/** Reads "4k7", "10u", "2,2 M", "1e-3" and plain numbers. Returns NaN when it is not a number. */
export function parseValue(text: string): number {
  const compact = text.trim().replace(/\s+/g, '').replace(',', '.');
  const infix = /^(?<whole>[+-]?\d+)(?<prefix>[TGMkKRrmuµμnpf])(?<decimals>\d+)$/.exec(compact)?.groups;

  if (infix) {
    return parseFloat(`${infix.whole}.${infix.decimals}`) * SCALES[infix.prefix];
  }

  const plain = /^(?<number>[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(?<prefix>[TGMkKRrmuµμnpf]?)[a-zA-ZΩ%°²]*$/i.exec(compact)?.groups;

  return plain ? parseFloat(plain.number) * (SCALES[plain.prefix] ?? 1) : NaN;
}

export function formatValue(value: number, unit = '', digits = SIGNIFICANT_DIGITS): string {
  if (!Number.isFinite(value)) {
    return '--';
  }

  const magnitude = Math.abs(value);
  const [, smallestScale] = SMALLEST;

  if (magnitude < smallestScale) {
    return `0 ${unit}`.trim();
  }

  // Rounding first avoids "1000 m" instead of "1".
  const rounded = Number(magnitude.toPrecision(digits));
  const [prefix, scale] = PREFIXES.find(([, candidate]) => rounded >= candidate * ROUNDING_SLACK) ?? SMALLEST;

  return `${localMark(Number((value / scale).toPrecision(digits)))} ${prefix}${unit}`.trim();
}
