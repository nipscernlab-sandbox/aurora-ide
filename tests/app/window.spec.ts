// A janela de verdade mudando de tamanho: pelo Windows e pelos botões dela. O
// que não precisa da janela está em tests/ui/resize.spec.ts.

import { expect, test, type Ide } from './ide';

/** O menor tamanho da janela (tauri.conf.json). */
const SMALLEST = [960, 600] as const;

const size = (ide: Ide) => ide.page.evaluate(() => [innerWidth, innerHeight]);

test.describe('com um contador e o testbench dele', () => {
  test.use({ example: 'contador' });

  test('a janela encolhe até o mínimo, maximiza e volta, com a onda e o esquemático junto', async ({ ide }) => {
    const { page } = ide;
    await page.keyboard.press('F8');
    await ide.succeeded('simulation');
    await expect(page.locator('.wave-view__veil')).toBeHidden();
    await page.locator('.toolbar').getByTitle(/^Synthesize and draw the schematic/).click();
    await ide.succeeded('synthesis');
    const drawing = page.locator('.rtlViewer__stage svg').first();
    await expect(drawing).toBeVisible({ timeout: 30_000 });

    /** A vista aberta ocupa o espaço do editor, a onda por dentro também, e as
     * barras estão inteiras na janela. */
    const fits = async (when: string) => {
      for (const [tab, view] of [['contador_tb', '.wave-view__frame'], ['RTLViewer', '.rtlViewer']] as const) {
        await page.locator('[data-editor-group]').getByRole('tab', { name: tab }).first().click();
        await expect(page.locator(view)).toBeVisible();
        await expect
          .poll(
            () =>
              page.evaluate((selector) => {
                const group = document.querySelector('[data-editor-group]')!.getBoundingClientRect();
                const at = document.querySelector(selector)!.getBoundingClientRect();
                const bar = document.querySelector('.statusbar')!.getBoundingClientRect();
                const buttons = [...document.querySelectorAll('.titlebar button')].map((button) => button.getBoundingClientRect().right);
                return {
                  view: Math.abs(at.right - group.right) <= 2 && at.bottom <= group.bottom + 1 && at.height > 50,
                  bar: Math.abs(bar.bottom - innerHeight) <= 1 && Math.abs(bar.right - innerWidth) <= 1,
                  buttons: buttons.length > 0 && Math.max(...buttons) <= innerWidth + 1,
                };
              }, view),
            { message: `${tab}, ${when}` },
          )
          .toEqual({ view: true, bar: true, buttons: true });
      }
      const [stage, group] = await Promise.all([page.locator('.rtlViewer__stage').boundingBox(), page.locator('[data-editor-group]').first().boundingBox()]);
      expect(stage!.width, when).toBeGreaterThan(200);
      expect(stage!.height, when).toBeGreaterThan(50);
      expect(stage!.x + stage!.width, when).toBeLessThanOrEqual(group!.x + group!.width + 1);
      await expect(drawing, when).toBeInViewport();
      const canvas = page.frameLocator('.wave-view__frame').locator('canvas');
      await page.locator('[data-editor-group]').getByRole('tab', { name: 'contador_tb' }).first().click();
      const frame = (await page.locator('.wave-view__frame').boundingBox())!;
      await expect.poll(async () => Math.abs((await canvas.boundingBox())!.width - frame.width), { message: when }).toBeLessThanOrEqual(2);
    };

    const initial = await size(ide);
    await fits('ao abrir');

    await ide.resize(...SMALLEST);
    await expect.poll(async () => (await size(ide))[0]).toBeLessThan(initial[0]);
    const [width, height] = await size(ide);
    expect(Math.abs(width - SMALLEST[0])).toBeLessThanOrEqual(20);
    expect(Math.abs(height - SMALLEST[1])).toBeLessThanOrEqual(20);
    await fits('no mínimo');

    await page.locator('.titlebar').getByRole('button', { name: 'Maximize' }).click();
    await expect.poll(async () => (await size(ide))[0]).toBeGreaterThan(width);
    await fits('maximizada');

    await page.locator('.titlebar').getByRole('button', { name: 'Restore' }).click();
    await expect.poll(() => size(ide)).toEqual([width, height]);
    await fits('de volta');
  });
});
