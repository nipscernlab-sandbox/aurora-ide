// Os recursos experimentais: a placa, o controle de versão e o assistente.
// Nada aqui grava numa placa, entra numa conta nem chama um modelo: os testes
// conferem o que a IDE mostra e o que ela pede ao motor.

import type { Page } from '@playwright/test';

import type { Feature } from '../../src/ipc/aurora-types';
import { ASSISTANT_ANSWER, type Engine } from './engine';
import { expect, test } from './interface';

const tab = (page: Page, name: string) => page.getByRole('tab', { name });
const view = (page: Page, id: string) => page.locator(`[data-view="${id}"]`);

/** Roda um comando pela paleta. */
async function command(page: Page, name: string): Promise<void> {
  await page.keyboard.press('Control+Shift+P');
  const palette = page.getByRole('dialog');
  await palette.getByRole('textbox').fill(name);
  await palette.getByRole('button').filter({ has: page.getByText(name, { exact: true }) }).click();
}

/** Abre a IDE com um recurso ligado e o projeto aberto. */
async function enable(page: Page, engine: Engine, feature: Feature): Promise<void> {
  engine.features.add(feature);
  const shown = engine.asked('plugin:window|show').length;
  await page.reload();
  await expect.poll(() => engine.asked('plugin:window|show').length).toBeGreaterThan(shown);
  await page.getByRole('button', { name: /com_erro/ }).click();
  await expect(page.locator('.titlebar__title')).toContainText('com_erro');
}

test('desligados, os recursos experimentais não estão na paleta', async ({ page, engine }) => {
  await expect.poll(() => engine.asked('plugin:window|show').length).toBe(1);
  await page.getByRole('button', { name: /com_erro/ }).click();
  await expect(page.locator('.titlebar__title')).toContainText('com_erro');
  await page.keyboard.press('Control+Shift+P');
  const palette = page.getByRole('dialog');
  for (const name of ['Program the board', 'Show the virtual board', 'Board console', 'Version control', 'GitHub profile', 'Assistant']) {
    await palette.getByRole('textbox').fill(name);
    await expect(palette.getByText(name, { exact: true }), name).toHaveCount(0);
  }
  // A paleta estava procurando: um comando comum aparece.
  await palette.getByRole('textbox').fill('Explorer');
  await expect(palette.getByText('Explorer', { exact: true })).toBeVisible();
});

test.describe('a placa', () => {
  test.beforeEach(({ page, engine }) => enable(page, engine, 'fpga'));

  test('a aba da placa, a placa virtual e o console dela abrem', { tag: ['@showBoard', '@showVirtualBoard', '@viewConsoleFpga'] }, async ({ page }) => {
    await command(page, 'Show the FPGA board');
    await expect(page.getByRole('heading', { name: 'FPGA board' })).toBeVisible();
    await expect(page.getByText('4 port(s) connected, checked against the board.')).toBeVisible();
    await expect(page.getByText('Not built for this board yet.')).toBeVisible();

    await command(page, 'Show the virtual board');
    await expect(page.getByRole('heading', { name: 'Virtual board' })).toBeVisible();
    await expect(page.locator('.vboard-status__meta')).toContainText('top contador');
    await expect(page.getByRole('button', { name: 'Turn the board on' })).toBeEnabled();

    await command(page, 'Board console');
    await expect(view(page, 'fpga')).toBeVisible();
  });

  test('compilar e gravar pedem só o que dizem', { tag: ['@fpgaBuild', '@fpgaProgram'] }, async ({ page, engine }) => {
    await command(page, 'Build for the board (Quartus)');
    await expect.poll(() => engine.boardFlows).toEqual(['fpga_build']);
    await expect(page.locator('.statusbar')).toContainText(/Last: .* ok/);
    await command(page, 'Program the board');
    await expect.poll(() => engine.boardFlows).toEqual(['fpga_build', 'fpga_program']);
  });

  test('compilar e gravar de uma vez só grava o que compilou', { tag: '@fpgaBuildProgram' }, async ({ page, engine }) => {
    engine.failingFlow = 'fpga_build';
    await command(page, 'Build and program the board');
    await expect(page.locator('.statusbar')).toContainText(/Last: .* failed/);
    expect(engine.boardFlows).toEqual(['fpga_build']);

    engine.failingFlow = null;
    await command(page, 'Build and program the board');
    await expect.poll(() => engine.boardFlows).toEqual(['fpga_build', 'fpga_build', 'fpga_program']);
  });
});

test('o controle de versão mostra o que mudou, e o perfil pede a conta', { tag: ['@viewGit', '@viewProfile'] }, async ({ page, engine }) => {
  await enable(page, engine, 'git');
  await command(page, 'Version control');
  await expect(view(page, 'git')).toContainText('main');
  await expect(view(page, 'git')).toContainText('conta.cmm');

  await command(page, 'GitHub profile');
  await expect(view(page, 'profile').getByRole('button', { name: 'Sign in with GitHub' })).toBeVisible();
  await expect(view(page, 'git')).toHaveCount(0);
});

test('a conversa com o assistente é a mesma na vista e na aba', { tag: ['@viewAssistant', '@assistantTab'] }, async ({ page, engine }) => {
  await enable(page, engine, 'assistant');
  await command(page, 'Assistant');
  const side = view(page, 'assistant');
  await side.getByRole('textbox').fill('How many bits?');
  await page.keyboard.press('Enter');
  await expect(side).toContainText(ASSISTANT_ANSWER);
  expect(engine.asks).toEqual(['How many bits?']);

  await command(page, 'Assistant in a tab');
  await expect(tab(page, 'Assistant').and(page.locator('[aria-selected="true"]')).first()).toBeVisible();
  const full = page.locator('.chat--tab');
  await expect(full).toContainText('How many bits?');
  await expect(full).toContainText(ASSISTANT_ANSWER);
});
