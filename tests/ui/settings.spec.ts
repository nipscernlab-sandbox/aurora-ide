// As preferências: o idioma, o tema e a pasta do bundle valem na hora, e
// continuam depois de abrir a IDE de novo.

import { expect, test } from './interface';

test('o idioma, o tema e a pasta valem na hora e ficam guardados', { tag: ['@settings'] }, async ({ page, engine }) => {
  const html = page.locator('html');
  await expect(page.locator('.welcome')).toBeVisible();
  await page.keyboard.press('Control+,');
  await expect(html).toHaveAttribute('data-theme', 'dark');

  await page.getByRole('tab', { name: 'Appearance' }).click();
  await page.getByRole('radio', { name: 'Light', exact: true }).click();
  await expect(html).toHaveAttribute('data-theme', 'light');

  await page.getByRole('tab', { name: 'AURORA bundle' }).click();
  engine.chosen = '/outro/bundle';
  await page.getByRole('button', { name: 'Browse...' }).first().click();
  await expect(page.getByLabel('Bundle folder')).toHaveValue('/outro/bundle');

  await page.getByRole('tab', { name: 'General' }).click();
  await page.getByLabel('Language').selectOption('pt');
  await expect(page.getByRole('tab', { name: 'Aparência' })).toBeVisible();

  await expect.poll(() => engine.settings).toMatchObject({ language: 'pt', theme_mode: 'light', toolchain_dir: '/outro/bundle' });
  await page.reload();
  await expect(page.locator('.menubar__item').first()).toHaveText('Arquivo');
  await expect(html).toHaveAttribute('data-theme', 'light');
});
