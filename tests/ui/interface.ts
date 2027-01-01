// Abre a interface no navegador para um teste, com um motor simulado só dele.

import { expect, test as base } from '@playwright/test';

import { Engine } from './engine';

export const test = base.extend<{ engine: Engine }>({
  engine: [
    async ({ page }, use, testInfo) => {
      const engine = new Engine();
      const errors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      page.on('pageerror', (error) => errors.push(String(error)));
      await page.exposeFunction('simulatedEngine', (command: string, args: Record<string, unknown>) =>
        engine.reply(command, args),
      );
      const ran = new Set<string>();
      await page.exposeFunction('actionRan', (id: string) => void ran.add(id));
      await page.goto('/tests/ui/index.html');

      await use(engine);

      // Vale para todo teste: nada pedido fora do simulado, nenhuma resposta
      // fora do schema e nenhum erro na interface.
      expect(engine.problems).toEqual([]);
      expect([...errors, ...engine.errors]).toEqual([]);
      // Um teste que diz `@save` tem de ter rodado a ação `save`.
      if (testInfo.status === testInfo.expectedStatus) {
        expect(testInfo.tags.filter((tag) => !ran.has(tag.slice(1)))).toEqual([]);
      }
    },
    { auto: true },
  ],
});

export { expect };
