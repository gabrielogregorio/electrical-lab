import js from '@eslint/js';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import sonarjs from 'eslint-plugin-sonarjs';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import local from './eslint.rules.mjs';

const BUTTON_WITHOUT_TYPE = 'JSXOpeningElement[name.name="button"]:not(:has(> JSXAttribute[name.name="type"]))';
const COUNTED = { skipBlankLines: true, skipComments: true };
// The solver's matrix and buffers, and the surfaces of canvas and three.js, exist to be written on.
const WRITTEN_IN_PLACE = ['context', 'matrix', 'out', 're', 'canvas', 'otherCanvas', 'paint', 'material', 'mesh', 'object'];
// Shapes, drawings and catalogues are tables of measures: a name for each one would say nothing.
const TABLES = [
  'src/i18n/pt-BR.ts',
  'src/circuit/{catalog,examples}.ts',
  'src/board/footprints.ts',
  'src/house/{items,look,norm,samples,suggest}.ts',
  'src/ui/{archScene,board3d,boardArt,finishes,items3d,packages3d,parts3d,stage3d,symbols,thumbs}.ts',
  'src/ui/*.tsx',
];

export default tseslint.config(
  { ignores: ['dist', 'coverage', 'node_modules', 'trash', 'temp', 'test-results', 'playwright-report'] },
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    plugins: { sonarjs, local },
    languageOptions: { globals: { ...globals.browser, ...globals.node }, parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      curly: ['error', 'all'],
      eqeqeq: 'error',
      'no-plusplus': 'error',
      'padding-line-between-statements': ['error', { blankLine: 'always', prev: '*', next: 'return' }],
      'no-restricted-syntax': ['error', { selector: BUTTON_WITHOUT_TYPE, message: 'Every button declares its type.' }],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
      '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^_', argsIgnorePattern: '^_' }],
      // Array indexes and lookups already checked by the reader of the file are asserted on purpose.
      '@typescript-eslint/no-non-null-assertion': 'off',

      // Names. Coordinates keep the name they have in mathematics.
      'id-length': ['error', { min: 2, properties: 'never', exceptions: ['x', 'y', 'z', '_', 'T'] }],
      '@typescript-eslint/no-shadow': 'error',

      // Variables and objects.
      'no-var': 'error',
      'prefer-const': 'error',
      'no-param-reassign': ['error', { props: true, ignorePropertyModificationsFor: WRITTEN_IN_PLACE }],
      'object-shorthand': 'error',
      'prefer-object-spread': 'error',
      'no-implicit-coercion': 'error',

      // `this` only where the object is really used.
      '@typescript-eslint/class-methods-use-this': ['error', { ignoreOverrideMethods: true, enforceForClassFields: false, exceptMethods: ['groups', 'reserve'] }],
      '@typescript-eslint/no-this-alias': 'error',
      'no-invalid-this': 'error',

      // Size and tangle.
      'max-lines': ['error', { max: 400, ...COUNTED }],
      'max-lines-per-function': ['error', { max: 80, ...COUNTED }],
      'max-statements': ['error', 30],
      'max-params': ['error', 5],
      'max-depth': ['error', 4],
      complexity: ['error', 15],
      'sonarjs/cognitive-complexity': ['error', 20],
      'no-nested-ternary': 'error',
      'no-else-return': 'error',

      // Repeated or dead code.
      'sonarjs/no-identical-functions': 'error',
      'sonarjs/no-identical-conditions': 'error',
      'sonarjs/no-duplicated-branches': 'error',
      'sonarjs/no-collapsible-if': 'error',
      'sonarjs/no-commented-code': 'error',
      'no-warning-comments': 'error',
      'local/no-obvious-comment': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: TABLES,
    rules: { 'local/no-magic-numbers': ['error', { ignore: [-1, 0, 1, 2], ignoreArrayIndexes: true, enforceConst: true }] },
  },
  {
    files: ['tests/**/*.ts', 'e2e/**/*.ts'],
    rules: { 'max-lines': 'off', 'max-lines-per-function': 'off', 'max-statements': 'off' },
  },
  { files: ['src/i18n/pt-BR.ts'], rules: { 'max-lines': 'off' } },
  { files: ['src/**/*.tsx'], ...jsxA11y.flatConfigs.recommended },
);
