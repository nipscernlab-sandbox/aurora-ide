// Os botões em janelas estreitas: nenhum some debaixo de outro. Na AURORA
// anterior, só medir mostrou o defeito.

import type { Page } from '@playwright/test';

import { expect, test } from './interface';

/** Os botões visíveis das barras de cima que saem da barra, que não recebem o
 * clique no meio deles ou que invadem um vizinho. */
const misplaced = (page: Page) =>
  page.evaluate(() =>
    ['.titlebar', '.toolbar'].flatMap((name) => {
      const bar = document.querySelector(name);
      if (!bar) return [`${name}: não existe`];
      const limits = bar.getBoundingClientRect();
      const items = [...bar.querySelectorAll('button, select')]
        .map((node) => ({ node, name: node.getAttribute('title') || node.textContent || '', box: node.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0);
      if (items.length < 3) return [`${name}: só ${items.length} botões`];
      return items.flatMap(({ node, name, box }, index) => {
        const wrong = [];
        if (box.left < limits.left - 1 || box.right > limits.right + 1) wrong.push(`${name}: fora da barra`);
        if (node.scrollWidth > node.clientWidth + 1) wrong.push(`${name}: o conteúdo não cabe`);
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        if (!hit || !node.contains(hit)) wrong.push(`${name}: coberto`);
        for (const other of items.slice(index + 1)) {
          if (Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left) > 1) wrong.push(`${name}: invade ${other.name}`);
        }
        return wrong;
      });
    }),
  );

for (const language of ['en', 'pt'] as const) {
  test(`nenhum botão das barras cobre outro, em ${language}`, async ({ page, engine }) => {
    engine.settings.language = language;
    // Com a placa, a barra tem mais dois botões, e numa janela estreita fica
    // só com os ícones.
    engine.features.add('fpga');
    await page.reload();
    await page.getByRole('button', { name: /com_erro/ }).click();
    await expect(page.locator('.titlebar__title')).toContainText('com_erro');
    // De uma tela comum à menor largura que a janela aceita (tauri.conf.json).
    for (let width = 1440; width >= 960; width -= 40) {
      await page.setViewportSize({ width, height: 700 });
      await expect.poll(() => misplaced(page), { message: `${width} px` }).toEqual([]);
    }
    await expect(page.locator('.toolbar')).toHaveClass(/toolbar--compact/);
  });
}
