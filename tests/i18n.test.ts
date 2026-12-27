import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PT_BR } from '../src/i18n/pt-BR';

const SOURCES = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !f.startsWith('i18n'));
const PORTUGUESE = /[ãõçáéíóúâêô]|\b(de(?!-)|para|não|com|sem|uma|tomada|disjuntor|quadro)\b/i;

/** Every text given to `tr`, and how many values go with it. */
function texts(): { text: string; values: number; file: string }[] {
  return SOURCES.flatMap((file) => {
    const found: { text: string; values: number; file: string }[] = [];
    const source = ts.createSourceFile(file, readFileSync(`src/${file}`, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const walk = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && node.expression.getText() === 'tr') {
        const [first, ...values] = node.arguments;
        found.push({ text: ts.isStringLiteral(first) ? first.text : `NOT A LITERAL ${first.getText()}`, values: values.length, file });
      }

      ts.forEachChild(node, walk);
    };
    walk(source);

    return found;
  });
}

const holes = (text: string): string[] => [...new Set(text.match(/\{\d\}/g) ?? [])].sort();

describe('translations', () => {
  const used = texts();

  it('covers every text of the screens, and nothing is left over', () => {
    const same = ['vertical', 'horizontal', 'Item', 'Use DN {0}.', 'Mouse'];
    const keys = new Set(used.map((u) => u.text));
    expect(keys.size).toBeGreaterThan(1500);
    expect([...keys].filter((k) => !Object.hasOwn(PT_BR, k) && !same.includes(k))).toEqual([]);
    expect(Object.keys(PT_BR).filter((k) => !keys.has(k))).toEqual([]);
  });

  it('keeps the same values on both sides', () => {
    expect(Object.entries(PT_BR).filter(([en, pt]) => holes(en).join() !== holes(pt).join())).toEqual([]);
    expect(used.filter((u) => holes(u.text).length !== u.values)).toEqual([]);
  });

  it('has no Portuguese in the code', () => {
    expect(used.filter((u) => PORTUGUESE.test(u.text)).map((u) => u.text)).toEqual([]);
  });
});

describe('in English', () => {
  beforeEach(async () => {
    vi.resetModules();
    (await import('../src/i18n')).setLanguage('en');
  });

  it('builds catalogues, samples and checks without a word of Portuguese', async () => {
    const { CATALOG } = await import('../src/circuit/catalog');
    const { EXAMPLES } = await import('../src/circuit/examples');
    const { PART_HELP, PROP_HELP } = await import('../src/circuit/help');
    const { ITEMS } = await import('../src/house/items');
    const { APPLIANCES, ROOM_USES } = await import('../src/house/model');
    const { sampleHouse, sampleThreeFloors, sampleTwoFloors } = await import('../src/house/samples');
    const { designProject, materialsCsv, conduitsCsv, cutsCsv, circuitsCsv } = await import('../src/house/electrical');
    const { EDITIONS, RULES } = await import('../src/house/rules');
    const all: string[] = [JSON.stringify([CATALOG, EXAMPLES.map((e) => [e.title, e.group, e.build()]), PART_HELP, PROP_HELP, ITEMS, APPLIANCES, ROOM_USES, EDITIONS.map((e) => [e.title, e.date, e.status, e.defines])])];

    for (const build of [sampleHouse, sampleTwoFloors, sampleThreeFloors]) {
      const doc = build();
      const p = designProject(doc);
      all.push(JSON.stringify([doc, p.checks, p.materials]), materialsCsv(p), conduitsCsv(p), cutsCsv(p), circuitsCsv(p), ...RULES.map((r) => `${r.item} ${r.title} ${r.defines} ${r.now(doc, p).text}`));
    }

    expect(all.flatMap((t) => t.match(new RegExp(`.{0,30}(?:${PORTUGUESE.source}).{0,30}`, 'gi')) ?? [])).toEqual([]);
  });

  it('writes numbers and spreadsheets the English way', async () => {
    const { formatValue } = await import('../src/circuit/units');
    const { csv } = await import('../src/csv');
    expect(formatValue(2200, 'Ω')).toBe('2.2 kΩ');
    expect(csv([['a, b', 1.5, 'say "x"']])).toBe('\ufeff"a, b",1.5,"say ""x"""');
  });
});

it('writes spreadsheets the Brazilian way', async () => {
  const { csv } = await import('../src/csv');
  const { setLanguage } = await import('../src/i18n');
  setLanguage('pt-BR');
  expect(csv([['a; b', 1.5, 'c']])).toBe('\ufeff"a; b";1,5;c');
});
