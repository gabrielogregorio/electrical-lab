import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 900 },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    coverage: {
      provider: 'v8',
      // The screen is covered by the E2E suite; here goes everything that calculates.
      include: ['src/{board,circuit,engine,house}/**/*.ts'],
      exclude: ['src/**/*.worker.ts', 'src/circuit/help.ts'],
      thresholds: { statements: 93, branches: 84, functions: 91, lines: 93 },
    },
  },
});
