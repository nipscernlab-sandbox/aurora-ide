// Os testes da interface num navegador comum, com o motor simulado
// (docs/DEVELOPMENT.md, seção 3). Rodam em qualquer sistema, sem compilar o
// backend nem o motor.

import { defineConfig } from '@playwright/test';

const url = 'http://localhost:1430';

export default defineConfig({
  testDir: 'tests/ui',
  outputDir: 'test-results/ui',
  fullyParallel: true,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  // Sem repetir, como em playwright.config.ts.
  retries: 0,
  // A rodada noturna do CI repete cada teste, para achar os instáveis.
  repeatEach: Number(process.env.AURORA_TEST_REPEAT || 1),
  failOnFlakyTests: !!process.env.CI,
  reporter: 'list',
  use: {
    baseURL: url,
    browserName: 'chromium',
    // Um navegador já instalado (`msedge`, `chrome`) no lugar do que o
    // Playwright baixa.
    channel: process.env.AURORA_TEST_BROWSER || undefined,
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
  },
  webServer: {
    // Compilada: o servidor de desenvolvimento manda centenas de arquivos a
    // cada página, e a abertura passa do prazo.
    command: 'npx vite build -c vite.ui.config.ts && npx vite preview -c vite.ui.config.ts',
    timeout: 180_000,
    url: `${url}/tests/ui/index.html`,
    reuseExistingServer: false,
  },
});
