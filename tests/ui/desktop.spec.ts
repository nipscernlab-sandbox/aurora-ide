// O que a interface pede à janela e ao sistema (src/ipc/desktop.ts), e o que
// ela faz com os eventos que vêm de lá.

import type { Page } from '@playwright/test';

import { PROJECT } from './engine';
import { expect, test } from './interface';

const SOURCE = `${PROJECT}/conta/conta.cmm`;

const openProject = (page: Page) => page.getByRole('button', { name: /com_erro/ }).click();

/** Um evento da janela, como o Tauri o manda à interface. */
const emit = (page: Page, event: string, payload: unknown) =>
  page.evaluate(
    ([name, value]) => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: name, payload: value }),
    [event, payload] as const,
  );

/** Solta um arquivo do sistema no meio da janela. */
const drop = (page: Page, file: string) =>
  emit(page, 'tauri://drag-drop', { paths: [file], position: { x: 700, y: 300 } });

test('os botões da barra de título minimizam, maximizam e fecham', async ({ page, engine }) => {
  for (const [name, command] of [
    ['Minimize', 'minimize'],
    ['Maximize', 'toggle_maximize'],
    ['Close', 'close'],
  ]) {
    await page.locator('.window-controls').getByRole('button', { name }).click();
    await expect.poll(() => engine.asked(`plugin:window|${command}`)).toHaveLength(1);
  }
});

test('um arquivo solto na janela abre no editor', async ({ page }) => {
  await openProject(page);
  await expect(page.locator('.statusbar')).toContainText('com_erro');
  await drop(page, SOURCE);
  await expect(page.getByRole('tab', { name: 'conta.cmm' })).toBeVisible();
});

test('fechar sem nada por salvar fecha a janela', async ({ page, engine }) => {
  await openProject(page);
  await emit(page, 'tauri://close-requested', null);
  await expect.poll(() => engine.asked('plugin:window|destroy')).toHaveLength(1);
});

test('fechar com um arquivo não salvo pergunta antes', async ({ page, engine }) => {
  await openProject(page);
  await drop(page, SOURCE);
  await page.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.insertText('x');
  await expect(page.getByRole('tab', { name: 'conta.cmm' })).toHaveClass(/is-dirty/);

  await emit(page, 'tauri://close-requested', null);
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(engine.asked('plugin:window|destroy')).toHaveLength(0);

  await emit(page, 'tauri://close-requested', null);
  await page.getByRole('dialog').getByRole('button', { name: 'Discard' }).click();
  await expect.poll(() => engine.asked('plugin:window|destroy')).toHaveLength(1);
});

test('abrir um projeto pede só arquivos .spf e abre o escolhido', { tag: ['@openProject'] }, async ({ page, engine }) => {
  engine.chosen = `${PROJECT}/com_erro.spf`;
  await page.getByRole('button', { name: /^Open project/ }).first().click();
  await expect.poll(() => engine.asked('plugin:dialog|open')).toHaveLength(1);
  const [{ options }] = engine.asked('plugin:dialog|open');
  expect(options).toMatchObject({ multiple: false, directory: false, defaultPath: '/projects' });
  expect(options.filters).toEqual([{ name: 'AURORA (.spf)', extensions: ['spf'] }]);
  await expect(page.locator('.titlebar__title')).toHaveText('com_erro - AURORA IDE');
});

test('um link da ajuda abre no navegador do sistema', { tag: ['@saphoManual'] }, async ({ page, engine }) => {
  await page.getByRole('menuitem', { name: 'Help' }).or(page.getByRole('button', { name: 'Help' })).first().click();
  await page.getByRole('menuitem', { name: /SAPHO manual/i }).click();
  await expect.poll(() => engine.asked('plugin:opener|open_url')).toHaveLength(1);
  expect(engine.asked('plugin:opener|open_url')[0].url).toMatch(/^https:\/\//);
});
