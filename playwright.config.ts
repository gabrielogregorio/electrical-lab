import { defineConfig } from '@playwright/test';

const ci = Boolean(process.env.CI);
const port = Number(process.env.BANCADA_PORT ?? 8960);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: ci,
  workers: 2,
  // The runner has no video card: WebGL is drawn by software there.
  timeout: ci ? 90_000 : 45_000,
  expect: { timeout: ci ? 15_000 : 7_000 },
  retries: ci ? 1 : 0,
  reporter: ci ? [['list'], ['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    channel: ci ? undefined : 'chrome',
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: ci ? 'on-first-retry' : 'retain-on-failure',
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  },
  webServer: { command: `pnpm exec vite preview --host 127.0.0.1 --port ${port} --strictPort`, url: baseURL, reuseExistingServer: !ci },
});
