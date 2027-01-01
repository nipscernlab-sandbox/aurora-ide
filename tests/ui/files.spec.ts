// O dia a dia com os arquivos: criar, abrir, salvar, fechar, desfazer, buscar
// e trocar, sem perder o que não foi salvo.

import type { Page } from '@playwright/test';

import { type Engine, PROJECT } from './engine';
import { expect, test } from './interface';

const CMM = `${PROJECT}/conta/conta.cmm`;
const CPP = `${PROJECT}/filtro/filtro.cpp`;

const tab = (page: Page, name: string) => page.getByRole('tab', { name });
const title = (page: Page) => page.locator('.titlebar__title');
const text = (page: Page) => page.locator('.monaco-editor .view-lines').first();
const saved = (engine: Engine, file: string) => engine.files.get(file)?.content;

async function openProject(page: Page): Promise<void> {
  await page.getByRole('button', { name: /com_erro/ }).click();
  await expect(title(page)).toHaveText('com_erro - AURORA IDE');
}

async function openFile(page: Page, file: string): Promise<void> {
  await page.locator(`[role="treeitem"][data-path="${file}"]`).dblclick();
  await expect(tab(page, file.split('/').at(-1)!)).toHaveAttribute('aria-selected', 'true');
}

/** Troca o texto do arquivo aberto, sem salvar. */
async function write(page: Page, name: string, content: string): Promise<void> {
  await text(page).click();
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText(content);
  await expect(tab(page, name)).toHaveClass(/is-dirty/);
}

async function menu(page: Page, name: string, item: string): Promise<void> {
  await page.locator('.menubar__item').getByText(name, { exact: true }).click();
  await page.getByRole('menuitem').filter({ has: page.getByText(item, { exact: true }) }).click();
}

test('Salvar tudo grava cada arquivo com o texto dele', { tag: '@saveAll' }, async ({ page, engine }) => {
  await openProject(page);
  await openFile(page, CMM);
  await write(page, 'conta.cmm', '// um');
  await openFile(page, CPP);
  await write(page, 'filtro.cpp', '// dois');
  expect(saved(engine, CMM)).not.toBe('// um');

  await page.keyboard.press('Control+Shift+S');
  await expect(tab(page, 'conta.cmm')).not.toHaveClass(/is-dirty/);
  await expect(tab(page, 'filtro.cpp')).not.toHaveClass(/is-dirty/);
  expect(saved(engine, CMM)).toBe('// um');
  expect(saved(engine, CPP)).toBe('// dois');
});

test('fechar uma aba pergunta se há o que salvar, e reabrir a traz de volta', { tag: ['@closeTab', '@reopenTab'] }, async ({ page, engine }) => {
  await openProject(page);
  await openFile(page, CPP);
  await openFile(page, CMM);
  await write(page, 'conta.cmm', '// guardar');
  const question = page.getByRole('dialog', { name: 'Unsaved changes' });

  await page.keyboard.press('Control+W');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(tab(page, 'conta.cmm')).toHaveClass(/is-dirty/);

  await page.keyboard.press('Control+W');
  await question.getByRole('button', { name: 'Save' }).click();
  await expect(tab(page, 'conta.cmm')).toHaveCount(0);
  expect(saved(engine, CMM)).toBe('// guardar');

  // Sem nada por salvar, fecha sem perguntar.
  await expect(tab(page, 'filtro.cpp')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+W');
  await expect(tab(page, 'filtro.cpp')).toHaveCount(0);

  // A última fechada é a primeira que volta.
  await page.keyboard.press('Control+Shift+T');
  await expect(tab(page, 'filtro.cpp')).toBeVisible();
  await expect(tab(page, 'conta.cmm')).toHaveCount(0);
  await page.keyboard.press('Control+Shift+T');
  await expect(tab(page, 'conta.cmm')).toHaveAttribute('aria-selected', 'true');
  await expect(text(page)).toHaveText('// guardar');
});

test('desfazer, refazer, buscar, substituir e ir para uma linha', { tag: ['@undo', '@redo', '@find', '@replace', '@goToLine'] }, async ({ page, engine }) => {
  engine.files.set(CMM, { content: 'soma\nresto\nsoma\n', modified: 1 });
  await openProject(page);
  await openFile(page, CMM);
  const lines = page.locator('.monaco-editor .view-line');
  await expect(lines).toHaveText(['soma', 'resto', 'soma', '']);

  await write(page, 'conta.cmm', 'outro');
  await expect(lines).toHaveText(['outro']);
  await menu(page, 'Edit', 'Undo');
  await expect(lines).toHaveText(['soma', 'resto', 'soma', '']);
  await menu(page, 'Edit', 'Redo');
  await expect(lines).toHaveText(['outro']);
  await menu(page, 'Edit', 'Undo');
  await expect(lines).toHaveText(['soma', 'resto', 'soma', '']);

  await menu(page, 'Edit', 'Go to line...');
  await page.keyboard.insertText('3');
  await page.keyboard.press('Enter');
  await expect(page.locator('.statusbar')).toContainText('Ln 3');

  await menu(page, 'Edit', 'Find');
  const finder = page.locator('.find-widget');
  await finder.getByRole('textbox', { name: 'Find' }).fill('soma');
  await expect(finder.locator('.matchesCount')).toHaveText(/of 2$/);
  await page.keyboard.press('Escape');

  await menu(page, 'Edit', 'Replace');
  await finder.getByRole('textbox', { name: 'Find' }).fill('soma');
  await finder.getByRole('textbox', { name: 'Replace' }).fill('total');
  await finder.getByRole('button', { name: /^Replace All/ }).click();
  await page.keyboard.press('Control+S');
  await expect.poll(() => saved(engine, CMM)).toBe('total\nresto\ntotal\n');
});

test('criar arquivo e pasta, e abrir um arquivo de fora do projeto', { tag: ['@newFile', '@newFolder', '@openFile'] }, async ({ page, engine }) => {
  engine.files.set('/fora/nota.txt', { content: 'de fora', modified: 1 });
  await openProject(page);
  await page.getByRole('tab', { name: 'Files' }).click();
  const row = (file: string) => page.locator(`[role="treeitem"][data-path="${PROJECT}/${file}"]`);

  await page.keyboard.press('Control+N');
  const newFile = page.getByRole('dialog', { name: 'New file' });
  await newFile.getByRole('textbox').fill('rtl/novo.v');
  await page.keyboard.press('Enter');
  await expect(tab(page, 'novo.v')).toBeVisible();
  await expect(row('rtl')).toBeVisible();
  expect(saved(engine, `${PROJECT}/rtl/novo.v`)).toBe('');

  // Um nome que já existe não apaga o arquivo que está lá.
  const before = saved(engine, CMM);
  await page.keyboard.press('Control+N');
  await newFile.getByRole('textbox').fill('conta/conta.cmm');
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast__title')).toHaveText('A file or folder with that name already exists.');
  expect(saved(engine, CMM)).toBe(before);

  await menu(page, 'File', 'New folder...');
  await page.getByRole('dialog', { name: 'New folder' }).getByRole('textbox').fill('dados');
  await page.keyboard.press('Enter');
  await expect(row('dados')).toBeVisible();

  engine.chosen = '/fora/nota.txt';
  await page.keyboard.press('Control+O');
  await expect(tab(page, 'nota.txt')).toBeVisible();
  await expect(text(page)).toHaveText('de fora');
});

test('recarregar mostra o que mudou na pasta, e mostrar na pasta leva ao projeto', { tag: ['@refreshProject', '@revealProject'] }, async ({ page, engine }) => {
  await openProject(page);
  await page.getByRole('tab', { name: 'Files' }).click();
  const row = page.locator(`[role="treeitem"][data-path="${PROJECT}/de_fora.txt"]`);
  await expect(page.locator(`[role="treeitem"][data-path="${PROJECT}/conta"]`)).toBeVisible();
  engine.files.set(`${PROJECT}/de_fora.txt`, { content: '', modified: 1 });
  await expect(row).toHaveCount(0);
  await menu(page, 'Project', 'Reload the project');
  await expect(row).toBeVisible();

  await menu(page, 'File', 'Open the project folder');
  await expect.poll(() => engine.asked('plugin:opener|reveal_item_in_dir')).toEqual([{ paths: [`${PROJECT}/com_erro.spf`] }]);
});

test('fechar o projeto não perde o que falta salvar, e reabrir traz as abas', { tag: ['@closeProject', '@quit'] }, async ({ page, engine }) => {
  await openProject(page);
  await openFile(page, CPP);
  await write(page, 'filtro.cpp', '// dois');
  await openFile(page, CMM);
  await write(page, 'conta.cmm', '// um');

  await menu(page, 'File', 'Close project');
  const question = page.getByRole('dialog', { name: 'Unsaved changes' });
  await expect(question).toContainText('2 files have unsaved changes.');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(title(page)).toHaveText('com_erro - AURORA IDE');
  await expect(tab(page, 'conta.cmm')).toHaveClass(/is-dirty/);

  await menu(page, 'File', 'Close project');
  await question.getByRole('button', { name: 'Save all' }).click();
  await expect(title(page)).toHaveText('AURORA IDE');
  await expect(tab(page, 'conta.cmm')).toHaveCount(0);
  expect([saved(engine, CMM), saved(engine, CPP)]).toEqual(['// um', '// dois']);

  await openProject(page);
  await expect(tab(page, 'filtro.cpp')).toBeVisible();
  await expect(tab(page, 'conta.cmm')).toHaveAttribute('aria-selected', 'true');

  // O pedido de fechar é o mesmo do botão da janela, que já tem teste.
  await page.keyboard.press('Control+Q');
  await expect.poll(() => engine.asked('plugin:window|close')).toHaveLength(1);
});
