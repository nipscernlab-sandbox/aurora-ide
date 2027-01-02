// O editor dividido, arrastar abas e o realce do C±. Casos que já deram
// defeito na AURORA anterior.

import type { Locator, Page } from '@playwright/test';

import { PROJECT } from './engine';
import { expect, test } from './interface';

const openProject = (page: Page) => page.getByRole('button', { name: /com_erro/ }).click();
const group = (page: Page, index: number) => page.locator('[data-editor-group]').nth(index);
const tab = (where: Page | Locator, name: string) => where.getByRole('tab', { name });

async function openFile(page: Page, name: string): Promise<void> {
  await page.keyboard.press('Control+P');
  await page.getByRole('dialog').getByRole('textbox').fill(name);
  // A lista chega depois do diálogo, e o Enter sem ela não faz nada.
  await expect(page.locator('.palette__item').first()).toContainText(name);
  await page.keyboard.press('Enter');
}

async function drag(page: Page, from: Locator, to: Locator): Promise<void> {
  await from.hover();
  await page.mouse.down();
  await to.hover();
  await page.mouse.up();
}

test('com o editor dividido, a árvore abre no grupo em uso', { tag: ['@splitEditor'] }, async ({ page }) => {
  await openProject(page);
  await openFile(page, 'conta.cmm');
  await expect(tab(page, 'conta.cmm')).toBeVisible();
  await page.keyboard.press('Control+\\');
  await expect(page.locator('[data-editor-group]')).toHaveCount(2);

  const row = page.locator(`[role="treeitem"][data-path="${PROJECT}/filtro/filtro.cpp"]`);
  await row.dblclick();
  await expect(tab(group(page, 1), 'filtro.cpp')).toBeVisible();
  await expect(tab(group(page, 0), 'filtro.cpp')).toHaveCount(0);

  await tab(group(page, 0), 'conta.cmm').click();
  await row.dblclick();
  await expect(tab(group(page, 0), 'filtro.cpp')).toBeVisible();
});

test('uma aba arrastada muda de grupo, com o texto não salvo', async ({ page }) => {
  await openProject(page);
  await openFile(page, 'conta.cmm');
  await expect(tab(page, 'conta.cmm')).toBeVisible();
  await page.getByRole('button', { name: /^Split right/ }).click();
  await openFile(page, 'filtro.cpp');
  await expect(tab(group(page, 1), 'filtro.cpp')).toBeVisible();
  await group(page, 1).locator('.monaco-editor .view-lines').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText('// por salvar');

  await drag(page, tab(group(page, 1), 'filtro.cpp'), tab(group(page, 0), 'conta.cmm'));
  await expect(tab(group(page, 0), 'filtro.cpp')).toHaveClass(/is-dirty/);
  await expect(tab(group(page, 1), 'filtro.cpp')).toHaveCount(0);
  await expect(group(page, 0).locator('.monaco-editor .view-lines')).toHaveText('// por salvar');
});

test('o realce do C± aguenta a notação de Dirac', async ({ page, engine }) => {
  const dirac = [
    'P # 1000.0|I|;',
    'w # |0);',
    'x # fin(0) → |x);',
    'P # |v⟩⟨v|;',
    'P # | v ⟩⟨ v |;',
    'P # |a| - |b⟩⟨c|;',
    'y # ⟨w|x⟩;',
    'out(0, r|s⟩);',
  ];
  const source = `${PROJECT}/conta/conta.cmm`;
  engine.files.set(source, { content: ['#NUBITS 32', '#FROUND 2', 'float a;', ...dirac, 'float b;'].join('\n'), modified: 1 });
  await openProject(page);
  await openFile(page, 'conta.cmm');

  // A cor de cada pedaço está na classe dele. Um erro do realce também
  // aparece no console, e a fixture o recusa.
  const color = (line: number, text: string) =>
    page.locator('.monaco-editor .view-line').nth(line).locator('span > span').filter({ hasText: new RegExp(`^\\W*${text}\\W*$`) }).first().getAttribute('class');
  await expect(page.locator('.monaco-editor .view-line')).toHaveCount(dirac.length + 4);
  await expect.poll(() => color(2, 'float')).not.toBe(await color(2, 'a'));
  expect(await color(1, '#FROUND')).toBe(await color(0, '#NUBITS'));
  expect(await color(dirac.length + 3, 'float')).toBe(await color(2, 'float'));
});

// As sequências que o asmcomp monta: com outra quantidade de NOP, ele recusa o
// arquivo.
for (const [read, sequence] of [
  ['QUO', 'DIV x; NOP; NOP; NOP; QUO.'],
  ['REM', 'MOD x; NOP; NOP; NOP; REM.'],
  ['F_QUO', 'F_DIV x; NOP; NOP; F_QUO.'],
]) {
  test(`a sugestão de ${read} no assembly mostra a sequência da divisão`, async ({ page, engine }) => {
    engine.files.set(`${PROJECT}/divide.asm`, { content: '\n', modified: 1 });
    await openProject(page);
    await openFile(page, 'divide.asm');
    await expect(tab(page, 'divide.asm')).toBeVisible();
    await page.locator('.monaco-editor .view-lines').click();
    await page.keyboard.type(read);
    const suggestions = page.locator('.suggest-widget');
    await expect(suggestions.locator('.monaco-list-row.focused')).toContainText(read);
    // Com a lista aberta, abre a descrição.
    await page.keyboard.press('Control+Space');
    await expect(page.locator('.suggest-details')).toContainText(sequence);
  });
}
