import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import local from '../eslint.rules.mjs';

const problems = (rule: string, code: string, options: unknown[] = []): string[] => new Linter()
  .verify(code, [{ plugins: { local }, rules: { [`local/${rule}`]: ['error', ...options] } }] as never)
  .map((problem) => problem.message);

describe('rules written for this project', () => {
  it('asks for a name on a loose number, but not on the default of a named property', () => {
    expect(problems('no-magic-numbers', 'const limit = reading * 37;')).toHaveLength(1);
    expect(problems('no-magic-numbers', "const gain = num(props, 'gain', 1e5);")).toEqual([]);
    expect(problems('no-magic-numbers', 'const current = this.across(context, 2, 3) + out[at + 3];')).toEqual([]);
    expect(problems('no-magic-numbers', 'const current = out[index] + 3;')).toHaveLength(1);
  });

  it('refuses a comment that only repeats the next line', () => {
    expect(problems('no-obvious-comment', '// Rotates the selection\nrotatesSelection();')).toHaveLength(1);
    expect(problems('no-obvious-comment', '// The filament is colder here\nrotateSelection();')).toEqual([]);
  });
});
