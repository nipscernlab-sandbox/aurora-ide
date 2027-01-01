import type { Page } from '@playwright/test';

import { PROJECT } from './engine';
import { expect, test } from './interface';

const SOURCE = `${PROJECT}/conta/conta.cmm`;

const openProject = (page: Page) => page.getByRole('button', { name: /com_erro/ }).click();

test('a tela inicial abre com os projetos recentes', async ({ page }) => {
  await expect(page).toHaveTitle(/AURORA IDE/);
  await expect(page.getByRole('button', { name: /com_erro/ })).toBeVisible();
  await expect(page.locator('.statusbar')).toBeVisible();
});

test('edita um arquivo e salva', { tag: ['@quickOpen', '@save'] }, async ({ page, engine }) => {
  await openProject(page);
  await page.keyboard.press('Control+P');
  await page.getByRole('dialog').getByRole('textbox').fill('conta.cmm');
  // A lista chega depois do diálogo, e o Enter sem ela não faz nada.
  await expect(page.locator('.palette__item').first()).toContainText('conta.cmm');
  await page.keyboard.press('Enter');
  const tab = page.getByRole('tab', { name: 'conta.cmm' });
  await expect(tab).toBeVisible();

  await page.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText('void main() {}');
  await expect(tab).toHaveClass(/is-dirty/);
  await page.keyboard.press('Control+S');
  await expect(tab).not.toHaveClass(/is-dirty/);
  expect(engine.files.get(SOURCE)?.content).toBe('void main() {}');
});

test('apagar um arquivo pergunta antes, e fecha a aba dele', async ({ page, engine }) => {
  await openProject(page);
  await page.getByRole('tab', { name: 'Files' }).click();
  await page.locator(`[role="treeitem"][data-path="${PROJECT}/conta"]`).click();
  const row = page.locator(`[role="treeitem"][data-path="${SOURCE}"]`);
  await row.dblclick();
  const tab = page.getByRole('tab', { name: 'conta.cmm' });
  await expect(tab).toBeVisible();
  const others = [...engine.files.keys()].filter((file) => file !== SOURCE);

  const question = page.getByRole('dialog', { name: 'Move to trash' });
  await row.press('Delete');
  await expect(question).toContainText('Move "conta.cmm" to the trash?');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(question).toBeHidden();
  expect(engine.files.has(SOURCE)).toBe(true);
  await expect(tab).toBeVisible();

  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to trash' }).click();
  await question.getByRole('button', { name: 'Move to trash' }).click();
  await expect(row).toHaveCount(0);
  await expect(tab).toHaveCount(0);
  expect([...engine.files.keys()]).toEqual(others);
});

test('um erro de compilação aparece em Problems, e o clique leva à linha', { tag: ['@build'] }, async ({ page }) => {
  await openProject(page);
  await page.keyboard.press('F6');
  await expect(page.locator('.statusbar')).toContainText('Last: build failed');
  await page.getByRole('tab', { name: 'Problems' }).click();
  const problem = page.getByRole('row').filter({ hasText: 'conta.cmm:15' });
  await expect(problem).toContainText("declare the variable 'total'");

  await problem.click();
  await expect(page.getByRole('tab', { name: 'conta.cmm' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.statusbar')).toContainText('Ln 15');
});
