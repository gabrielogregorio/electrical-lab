import { localMark } from '../i18n';

const PREFIX: [string, number][] = [['T', 1e12], ['G', 1e9], ['M', 1e6], ['k', 1e3], ['', 1], ['m', 1e-3], ['µ', 1e-6], ['n', 1e-9], ['p', 1e-12], ['f', 1e-15]];
const VALUE: Record<string, number> = { T: 1e12, G: 1e9, M: 1e6, k: 1e3, K: 1e3, R: 1, r: 1, m: 1e-3, u: 1e-6, µ: 1e-6, μ: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };

/** Reads "4k7", "10u", "2,2 M", "1e-3" and plain numbers. Returns NaN when it is not a number. */
export function parseValue(text: string): number {
  const t = text.trim().replace(/\s+/g, '').replace(',', '.');
  const infix = /^([+-]?\d+)([TGMkKRrmuµμnpf])(\d+)$/.exec(t);

  if (infix) {
    return parseFloat(`${infix[1]}.${infix[3]}`) * VALUE[infix[2]];
  }

  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([TGMkKRrmuµμnpf]?)[a-zA-ZΩ%°²]*$/i.exec(t);

  if (!m) {
    return NaN;
  }

  return parseFloat(m[1]) * (m[2] ? VALUE[m[2]] ?? 1 : 1);
}

export function formatValue(v: number, unit = '', digits = 3): string {
  if (!Number.isFinite(v)) {
    return '--';
  }

  const a = Math.abs(v);

  if (a < 1e-15) {
    return `0 ${unit}`.trim();
  }

  // Rounding first avoids "1000 m" instead of "1".
  const rounded = Number(a.toPrecision(digits));
  const [p, s] = PREFIX.find(([, k]) => rounded >= k * 0.9999999) ?? PREFIX[PREFIX.length - 1];
  const n = Number((v / s).toPrecision(digits));

  return `${localMark(n)} ${p}${unit}`.trim();
}
