import { PT_BR } from './pt-BR';

export type Language = 'en' | 'pt-BR';

export const LANGUAGES: [Language, string][] = [['en', 'English'], ['pt-BR', 'Português']];

export const asLanguage = (value: unknown): Language | null => (value === 'en' || value === 'pt-BR' ? value : null);

/** A worker receives the language of the page as its name. */
let current: Language = asLanguage((globalThis as { name?: string }).name) ?? 'en';

export const language = (): Language => current;

/** Has to run before the other modules load: catalogues and menus read their texts once. */
export function setLanguage(next: Language): void {
  current = next;
}

/** Text in the language of the page. The English text is the key; `{0}`, `{1}`… take the values. */
export function tr(text: string, ...values: (string | number | null | undefined)[]): string {
  const said = current === 'pt-BR' ? PT_BR[text] ?? text : text;

  return values.length === 0 ? said : said.replace(/\{(\d)\}/g, (_, slot: string) => String(values[Number(slot)] ?? ''));
}

/** A number, or one already formatted, with the decimal mark of the language. */
export const localMark = (value: number | string): string => (current === 'pt-BR' ? String(value).replace('.', ',') : String(value));

/** Spreadsheets split columns by the mark that is not the decimal one. */
export const separator = (): string => (current === 'pt-BR' ? ';' : ',');
