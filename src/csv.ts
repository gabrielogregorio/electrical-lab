import { localMark, separator } from './i18n';

/** Spreadsheet text with the decimal mark and the column separator of the language. The first character marks it as UTF-8. */
export function csv(rows: (string | number)[][]): string {
  const cell = (c: string | number): string => {
    const text = typeof c === 'number' ? localMark(c) : c;

    return text.includes(separator()) || /["\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };

  return `\ufeff${rows.map((r) => r.map(cell).join(separator())).join('\r\n')}`;
}
