// A aparência da janela: as vistas, as regiões, as barras, os layouts com
// nome, o zoom, o tema, o zen, os grupos do editor e as abas de ajuda.

import type { Page } from '@playwright/test';

import { type Engine, PROJECT } from './engine';
import { expect, test } from './interface';

const region = (page: Page, name: 'left' | 'right' | 'panel') => page.locator(`[data-region="${name}"]`);
const tab = (page: Page, name: string) => page.getByRole('tab', { name });
const groups = (page: Page) => page.locator('[data-editor-group]');
const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;

/** Roda um comando pela paleta. */
async function command(page: Page, name: string): Promise<void> {
  await page.keyboard.press('Control+Shift+P');
  const palette = page.getByRole('dialog');
  await palette.getByRole('textbox').fill(name);
  await palette.getByRole('button').filter({ has: page.getByText(name, { exact: true }) }).click();
}

/** Escolhe um item da lista aberta. */
async function pick(page: Page, name: string): Promise<void> {
  await page.locator('.palette__item').filter({ has: page.getByText(name, { exact: true }) }).click();
}

async function openFile(page: Page, file: string): Promise<void> {
  await page.locator(`[role="treeitem"][data-path="${PROJECT}/${file}"]`).dblclick();
  await expect(tab(page, file.split('/').at(-1)!)).toHaveAttribute('aria-selected', 'true');
}

/** A IDE terminou de abrir: antes disso, o layout inicial desfaz o que se
 * pede. */
async function opened(page: Page, engine: Engine, times = 1): Promise<void> {
  await expect(page.locator('.welcome')).toBeVisible();
  await expect.poll(() => engine.asked('plugin:window|show').length).toBe(times);
}

test.beforeEach(({ page, engine }) => opened(page, engine));

test('cada vista aparece no lugar dela', { tag: ['@viewExplorer', '@viewFlow', '@viewSearch', '@viewReports', '@showProblems', '@viewConsoleInfo', '@viewConsoleCmm', '@viewConsoleAsm', '@viewConsoleVerilog', '@viewConsoleWave', '@viewConsoleRTLViewer'] }, async ({ page }) => {
  for (const [name, id, where] of [
    ['Flow navigator', 'flow', 'left'],
    ['Search', 'search', 'left'],
    ['Reports', 'reports', 'left'],
    ['Explorer', 'explorer', 'left'],
    ['Problems', 'problems', 'panel'],
    ['C± console', 'cmm', 'panel'],
    ['ASM console', 'asm', 'panel'],
    ['Verilog console', 'verilog', 'panel'],
    ['Wave console', 'wave', 'panel'],
    ['RTLViewer console', 'rtlViewer', 'panel'],
    ['INFO console', 'info', 'panel'],
  ] as const) {
    await command(page, name);
    await expect(region(page, where).locator(`[data-view="${id}"]`), name).toBeVisible();
  }
});

test('as regiões somem e voltam, e o painel muda de lado e cresce', { tag: ['@toggleSidebar', '@toggleRightSidebar', '@togglePanel', '@togglePanelPosition', '@maximizePanel'] }, async ({ page, engine }) => {
  for (const [keys, name, shown] of [
    ['Control+b', 'left', true],
    ['Control+Alt+b', 'right', false],
    ['Control+j', 'panel', true],
  ] as const) {
    await expect(region(page, name)).toBeVisible({ visible: shown });
    await page.keyboard.press(keys);
    await expect(region(page, name)).toBeVisible({ visible: !shown });
    await page.keyboard.press(keys);
    await expect(region(page, name)).toBeVisible({ visible: shown });
  }

  const beside = async () => {
    const [panel, editor] = [await box(page, '[data-region="panel"]'), await box(page, '[data-editor-group]')];
    return panel.x >= editor.x + editor.width - 1;
  };
  expect(await beside()).toBe(false);
  await command(page, 'Put the panel below or to the right of the editor');
  await expect.poll(beside).toBe(true);
  await page.reload();
  await opened(page, engine, 2);
  await expect.poll(beside).toBe(true);
  await command(page, 'Put the panel below or to the right of the editor');
  await expect.poll(beside).toBe(false);

  await command(page, 'Maximize the panel or restore its size');
  await expect(groups(page)).toBeHidden();
  await command(page, 'Maximize the panel or restore its size');
  await expect(groups(page)).toBeVisible();
});

test('as barras somem, voltam e mudam de lugar', { tag: ['@toggleMenuBar', '@toggleToolbar', '@toggleActivityBar', '@activityBarRight', '@toggleStatusBar', '@toolbarClassic', '@toolbarTitlebar', '@toolbarEditor'] }, async ({ page }) => {
  for (const [name, bar] of [
    ['Toggle the menu bar', '.menubar__item'],
    ['Toggle the toolbar', '.toolbar'],
    ['Toggle the activity bar', '.activitybar'],
    ['Toggle the status bar', '.statusbar'],
  ]) {
    await command(page, name);
    await expect(page.locator(bar), name).toHaveCount(0);
    await command(page, name);
    await expect(page.locator(bar).first(), name).toBeVisible();
  }

  const side = 'Put the activity bar on the left or on the right';
  await command(page, side);
  await expect(page.locator('.activitybar--right')).toBeVisible();
  await command(page, side);
  await expect(page.locator('.activitybar--left')).toBeVisible();

  const run = (where: string) => page.locator(where).getByTitle(/^Simulate and open the waveform/);
  await command(page, 'Run in the title bar');
  await expect(run('.titlebar')).toBeVisible();
  await expect(page.locator('.toolbar')).toHaveCount(0);
  await command(page, 'Run in the editor');
  await page.keyboard.press('Control+,');
  await expect(run('[data-editor-group]')).toBeVisible();
  await expect(run('.titlebar')).toHaveCount(0);
  await command(page, 'Classic toolbar');
  await expect(run('.toolbar')).toBeVisible();
  await expect(run('[data-editor-group]')).toHaveCount(0);
});

test('um layout com nome guarda a janela, e ela volta a ele', { tag: ['@saveLayout', '@saveLayoutAs', '@selectLayout', '@restoreLayout', '@resetLayout', '@customizeLayout'] }, async ({ page, engine }) => {
  const status = page.locator('.statusbar');
  const left = region(page, 'left');
  await command(page, 'Toggle the status bar');
  await command(page, 'Save layout as...');
  await page.getByRole('dialog').getByLabel('Name').fill('Aula');
  await page.keyboard.press('Enter');
  await expect.poll(() => engine.settings.layouts.saved).toMatchObject([{ name: 'Aula', bars: { statusbar: false } }]);

  // Mexer na janela não muda o layout: restaurar desfaz.
  await page.keyboard.press('Control+b');
  await expect(left).toBeHidden();
  await command(page, 'Restore layout');
  await expect(left).toBeVisible();
  await expect(status).toHaveCount(0);

  // Salvar, sim.
  await page.keyboard.press('Control+b');
  await command(page, 'Save layout');
  await expect.poll(() => engine.settings.layouts.saved).toMatchObject([{ name: 'Aula', regions: { left: { visible: false } } }]);
  expect(engine.settings.layouts.saved).toHaveLength(1);

  await command(page, 'Back to the default layout');
  await expect(status).toBeVisible();
  await expect(left).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.keyboard.press('l');
  await pick(page, 'Aula');
  await expect(status).toHaveCount(0);
  await expect(left).toBeHidden();

  await command(page, 'Customize layout...');
  await expect(page.getByRole('radiogroup', { name: 'Toolbar model' })).toBeVisible();
});

test('o zoom e o tema', { tag: ['@zoomIn', '@zoomOut', '@zoomReset', '@toggleTheme', '@selectTheme'] }, async ({ page, engine }) => {
  const zoom = () => engine.asked('plugin:webview|set_webview_zoom').at(-1)?.value;
  await page.keyboard.press('Control+=');
  await expect.poll(zoom).toBeCloseTo(1.1);
  await page.keyboard.press('Control+0');
  await expect.poll(zoom).toBe(1);
  await page.keyboard.press('Control+-');
  await expect.poll(zoom).toBeCloseTo(0.9);

  const html = page.locator('html');
  const color = () => page.evaluate(() => getComputedStyle(document.querySelector('.statusbar')!).backgroundColor);
  await command(page, 'Toggle light and dark theme');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await command(page, 'Toggle light and dark theme');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  const before = await color();
  await page.keyboard.press('Control+k');
  await page.keyboard.press('t');
  await pick(page, 'Dracula');
  await expect.poll(() => engine.settings.theme).toBe('dracula');
  await expect.poll(color).not.toBe(before);
});

test('o zen deixa só o editor, e sair devolve a janela', { tag: ['@toggleZen', '@toggleTerminal'] }, async ({ page }) => {
  const shell = page.locator('.shell-terminal');
  const bars = page.locator('.titlebar, .menubar__item, .toolbar, .statusbar, .activitybar, [data-region]');
  await page.keyboard.press('Control+`');
  await expect(region(page, 'panel').locator('[data-view="terminal"]')).toBeVisible();
  await expect(shell).toBeVisible();
  const before = await bars.count();

  await command(page, 'Zen mode');
  await expect(page.locator('.menubar__item, .toolbar, .statusbar, .activitybar, [data-region]')).toHaveCount(0);
  await expect(groups(page)).toBeVisible();
  await command(page, 'Terminal');
  await expect(page.locator('.zen-shell')).toBeVisible();
  await command(page, 'Terminal');
  await expect(page.locator('.zen-shell')).toHaveCount(0);

  await command(page, 'Zen mode');
  await expect(bars).toHaveCount(before);
  await expect(shell).toBeVisible();
  await command(page, 'Terminal');
  await expect(region(page, 'panel')).toBeHidden();
});

test('o foco vai ao grupo pedido, e fechar um grupo deixa os outros', { tag: ['@focusGroup1', '@focusGroup2', '@focusGroup3', '@closeEditorGroup'] }, async ({ page }) => {
  await page.getByRole('button', { name: /com_erro/ }).click();
  await openFile(page, 'conta/conta.cmm');
  await page.keyboard.press('Control+\\');
  await expect(groups(page)).toHaveCount(2);
  await page.keyboard.press('Control+\\');
  await expect(groups(page)).toHaveCount(3);

  // O texto digitado vai para o grupo com o foco.
  for (const [index, name] of ['Focus first editor group', 'Focus second editor group', 'Focus third editor group'].entries()) {
    await command(page, name);
    await expect(groups(page).nth(index).locator('.monaco-editor')).toHaveClass(/focused/);
  }
  await command(page, 'Focus second editor group');
  await openFile(page, 'filtro/filtro.cpp');
  await expect(groups(page).nth(1).getByRole('tab', { name: 'filtro.cpp' })).toBeVisible();
  await command(page, 'Close editor group');
  await expect(groups(page)).toHaveCount(2);
  await expect(page.getByRole('tab', { name: 'filtro.cpp' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'conta.cmm' })).toHaveCount(2);
});

test('o modo Vim liga e desliga, e um JSON é formatado', { tag: ['@toggleVim', '@formatDocument'] }, async ({ page, engine }) => {
  engine.files.set(`${PROJECT}/solto.json`, { content: '{"a":1}', modified: 1 });
  await page.getByRole('button', { name: /com_erro/ }).click();
  await tab(page, 'Files').click();
  await openFile(page, 'solto.json');
  const text = page.locator('.monaco-editor .view-lines');
  const lines = page.locator('.monaco-editor .view-line');
  await expect(lines).toHaveCount(1);
  await command(page, 'Format document');
  await expect(lines).toHaveCount(3);

  await text.click();
  await command(page, 'Toggle Vim mode');
  await expect(page.locator('.statusbar__vim')).toContainText('NORMAL');
  await expect.poll(() => engine.settings.editor.vim_mode).toBe(true);
  await text.click();
  await page.keyboard.press('d');
  await page.keyboard.press('d');
  await expect(lines).toHaveCount(2);
  await command(page, 'Toggle Vim mode');
  await expect(page.locator('.statusbar__vim')).toBeHidden();
  await text.click();
  await page.keyboard.type('dd');
  await expect(text).toContainText('dd');
});

test('as ferramentas, a instalação de componentes e a busca de versão nova', { tag: ['@toolchain', '@installComponents', '@checkUpdates'] }, async ({ page, engine }) => {
  const tools = page.locator('.toolchain');
  await command(page, 'AURORA tools');
  await expect(tools).toContainText('/opt/aurora/toolchain');
  expect(engine.updateChecks).toBe(0);
  // Com a aba já aberta, e também com ela fechada.
  await command(page, 'Check for updates');
  await expect(tools).toContainText('No newer AURORA published. Latest release: 1.0.0.');
  expect(engine.updateChecks).toBe(1);
  await page.keyboard.press('Control+w');
  await expect(tools).toHaveCount(0);
  await command(page, 'Check for updates');
  await expect(tools).toBeVisible();
  await expect.poll(() => engine.updateChecks).toBe(2);

  // Voltar à aba não procura de novo.
  await command(page, 'About AURORA IDE');
  await expect(tools).toHaveCount(0);
  await tab(page, 'AURORA tools').click();
  await expect(tools).toBeVisible();
  expect(engine.updateChecks).toBe(2);

  await command(page, 'Install components...');
  const dialog = page.getByRole('dialog', { name: 'Install bundle components' });
  await expect(dialog.getByRole('button', { name: 'Install' })).toBeDisabled();
  await dialog.getByText('yosys', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Install' }).click();
  await expect.poll(() => engine.installed).toEqual(['yosys']);
});

test('a ajuda: referência, atalhos, sobre e passeio', { tag: ['@auroraDocs', '@shortcuts', '@about', '@startTour'] }, async ({ page, engine }) => {
  await command(page, 'AURORA CLI reference');
  await expect.poll(() => engine.asked('plugin:opener|open_url').map(({ url }) => url)).toEqual([expect.stringMatching(/\/aurora\/.*CLI\.md$/)]);

  await command(page, 'Keyboard shortcuts');
  const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(shortcuts.getByRole('row').filter({ hasText: 'Command palette' })).toContainText('Ctrl');
  await shortcuts.getByRole('button', { name: 'Close' }).last().click();

  await command(page, 'About AURORA IDE');
  await expect(tab(page, 'About')).toBeVisible();
  await expect(page.getByText('Version 0.0.0')).toBeVisible();

  await command(page, 'Interface tour');
  const title = page.locator('.tour__title');
  const first = await title.textContent();
  await page.locator('.tour__actions').getByRole('button').last().click();
  await expect(title).not.toHaveText(first!);
  await page.locator('.tour__close').click();
  await expect(page.locator('.tour')).toHaveCount(0);
});
