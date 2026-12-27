import { localMark, separator } from './i18n';

/** Spreadsheet text with the decimal mark and the column separator of the language. The first character marks it as UTF-8. */
export function csv(rows: (string | number)[][]): string {
  const cell = (content: string | number): string => {
    const text = typeof content === 'number' ? localMark(content) : content;

    return text.includes(separator()) || /["\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };

  return `\ufeff${rows.map((row) => row.map(cell).join(separator())).join('\r\n')}`;
}
