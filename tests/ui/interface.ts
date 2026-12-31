// Abre a interface no navegador para um teste, com um motor simulado só dele.

import { expect, test as base } from '@playwright/test';

import { Engine } from './engine';

export const test = base.extend<{ engine: Engine }>({
  engine: [
    async ({ page }, use) => {
      const engine = new Engine();
      const errors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      page.on('pageerror', (error) => errors.push(String(error)));
      await page.exposeFunction('simulatedEngine', (command: string, args: Record<string, unknown>) =>
        engine.reply(command, args),
      );
      await page.goto('/tests/ui/index.html');

      await use(engine);

      // Vale para todo teste: nada pedido fora do simulado, nenhuma resposta
      // fora do schema e nenhum erro na interface.
      expect(engine.problems).toEqual([]);
      expect([...errors, ...engine.errors]).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
