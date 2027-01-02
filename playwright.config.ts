// Os testes do programa inteiro: a IDE compilada, com o motor de verdade
// (docs/DEVELOPMENT.md, seção 3). Só no Windows, onde o Playwright fala com a
// WebView2.

import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/app',
  outputDir: 'test-results',
  // Cada teste abre a própria IDE; uma de cada vez, para uma não tirar o foco
  // da outra.
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  // Sem repetir: um teste que só passa na segunda vez tem um defeito, nele ou
  // na IDE.
  retries: 0,
  // A rodada noturna do CI repete cada teste, para achar os instáveis.
  repeatEach: Number(process.env.AURORA_TEST_REPEAT || 1),
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
});
