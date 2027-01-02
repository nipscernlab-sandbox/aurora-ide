// A janela e os painéis em qualquer tamanho: nada sai da tela, fica debaixo
// de outro ou some sem volta. Medir é o único jeito de saber: na AURORA
// anterior, ler o CSS não mostrou os defeitos.

import type { Locator, Page } from '@playwright/test';

import { PROJECT } from './engine';
import { expect, test } from './interface';

/** De uma tela grande à menor janela que a IDE aceita (tauri.conf.json); as
 * três últimas são essa janela com o zoom em 120%, 150% e 200%. */
const SIZES = [
  [1920, 1080],
  [1440, 900],
  [1280, 720],
  [1100, 640],
  [960, 600],
  [800, 500],
  [640, 400],
  [480, 300],
] as const;
const [, NORMAL, , , SMALLEST] = SIZES;

const region = (page: Page, name: 'left' | 'right' | 'panel') => page.locator(`[data-region="${name}"]`);
const groups = (page: Page) => page.locator('[data-editor-group]');
const resize = (page: Page, [width, height]: readonly [number, number]) => page.setViewportSize({ width, height });

/** O que está fora do lugar na janela: uma parte fora da tela ou por cima de
 * outra, um botão que não recebe o clique, um editor ou um terminal que não
 * acompanhou o espaço dele. */
const misplaced = (page: Page) =>
  page.evaluate(() => {
    const wrong: string[] = [];
    const { scrollWidth, scrollHeight } = document.documentElement;
    if (scrollWidth > innerWidth || scrollHeight > innerHeight) wrong.push('a janela rola');

    const parts = [...document.querySelectorAll('.titlebar, .toolbar, .activitybar, [data-region], [data-editor-group], .statusbar')]
      .map((node) => ({ node, name: node.getAttribute('data-region') ?? node.className.split(' ')[0], box: node.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && box.height > 0);
    parts.forEach(({ node, name, box }, index) => {
      if (box.left < -1 || box.top < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1) wrong.push(`${name}: fora da janela`);
      for (const other of parts.slice(index + 1)) {
        const width = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
        const height = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
        if (width > 1 && height > 1) wrong.push(`${name}: por cima de ${other.name}`);
      }

      for (const button of node.querySelectorAll('button, select, [role="tab"]')) {
        const at = button.getBoundingClientRect();
        // O que está numa lista que rola aparece quando ela rola.
        let scrolls = false;
        for (let up = button.parentElement; up && up !== node.parentElement; up = up.parentElement) {
          const { overflowX, overflowY } = getComputedStyle(up);
          scrolls ||= /auto|scroll/.test(overflowX) && up.scrollWidth > up.clientWidth;
          scrolls ||= /auto|scroll/.test(overflowY) && up.scrollHeight > up.clientHeight;
        }
        if (scrolls || at.width === 0 || getComputedStyle(button).visibility === 'hidden') continue;
        const label = `${name}, ${button.getAttribute('aria-label') || button.getAttribute('title') || button.textContent}`;
        const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
        if (!hit || !(button.contains(hit) || hit.contains(button))) wrong.push(`${label}: coberto`);
        else if (at.left < box.left - 1 || at.right > box.right + 1) wrong.push(`${label}: fora do lugar`);
      }

      // Um texto que não cabe rola, em vez de sair por trás do vizinho.
      for (const text of node.querySelectorAll('.empty')) {
        const spills = text.scrollHeight > text.clientHeight + 1 && getComputedStyle(text).overflowY === 'visible';
        if (spills || (text.parentElement && text.getBoundingClientRect().bottom > text.parentElement.getBoundingClientRect().bottom + 1 && getComputedStyle(text.parentElement).overflowY === 'visible')) {
          wrong.push(`${name}: o texto sai do lugar`);
        }
      }

      // As abas podem rolar, mas pelo menos uma tem de estar à vista.
      for (const tabs of node.querySelectorAll('[role="tablist"]')) {
        if (tabs.getBoundingClientRect().width < 30) wrong.push(`${name}: sem lugar para as abas`);
      }

      for (const [inner, slack] of [['.monaco-editor', 2], ['.xterm-screen', 40]] as const) {
        for (const content of node.querySelectorAll(inner)) {
          const at = content.getBoundingClientRect();
          if (at.width === 0) continue;
          if (at.right > box.right + 1 || at.bottom > box.bottom + 1) wrong.push(`${name}: ${inner} não cabe`);
          if (box.right - at.right > slack) wrong.push(`${name}: ${inner} não preenche`);
        }
      }
    });
    return wrong;
  });

const fits = (page: Page, when: string) => expect.poll(() => misplaced(page), { message: when }).toEqual([]);

/** Roda um comando pela paleta. */
async function command(page: Page, name: string): Promise<void> {
  await page.keyboard.press('Control+Shift+P');
  const palette = page.getByRole('dialog');
  await palette.getByRole('textbox').fill(name);
  await palette.getByRole('button').filter({ has: page.getByText(name, { exact: true }) }).click();
}

/** Arrasta uma divisória até um ponto da janela. */
async function drag(page: Page, handle: Locator, x: number, y: number): Promise<void> {
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 5 });
  await page.mouse.up();
}

/** O projeto aberto, um arquivo no editor e as três regiões à vista. */
async function start(page: Page): Promise<void> {
  await page.getByRole('button', { name: /com_erro/ }).click();
  await page.locator(`[role="treeitem"][data-path="${PROJECT}/conta/conta.cmm"]`).dblclick();
  await expect(page.locator('.monaco-editor .view-lines')).toBeVisible();
  await page.keyboard.press('Control+Alt+b');
  for (const name of ['left', 'right', 'panel'] as const) await expect(region(page, name)).toBeVisible();
}

test.beforeEach(async ({ page, engine }) => {
  // Com tudo ligado, as barras têm mais botões e a região da direita, uma
  // vista.
  for (const feature of ['assistant', 'fpga', 'git'] as const) engine.features.add(feature);
  await resize(page, NORMAL);
  await page.reload();
  await expect(page.locator('.welcome')).toBeVisible();
});

for (const beside of [false, true]) {
  test(`a janela encolhe e cresce sem perder nada, com o painel ${beside ? 'à direita' : 'embaixo'}`, async ({ page }) => {
    await start(page);
    await page.keyboard.press('Control+\\');
    await expect(groups(page)).toHaveCount(2);
    if (beside) await command(page, 'Put the panel below or to the right of the editor');
    for (const size of [...SIZES, ...[...SIZES].reverse()]) {
      await resize(page, size);
      await fits(page, size.join('x'));
      for (const part of [region(page, 'left'), region(page, 'panel'), groups(page).first()]) await expect(part).toBeVisible();
    }
  });
}

for (const beside of [false, true]) {
  test(`cada divisória arrastada de ponta a ponta deixa tudo no lugar, com o painel ${beside ? 'à direita' : 'embaixo'}`, async ({ page }) => {
    await start(page);
    await page.keyboard.press('Control+\\');
    await expect(groups(page)).toHaveCount(2);
    const separators = page.locator('.resize-handle');
    if (beside) await command(page, 'Put the panel below or to the right of the editor');
    await expect(separators).toHaveCount(4);
    for (const size of [NORMAL, SMALLEST]) {
      await resize(page, size);
      const [width, height] = size;
      for (let index = 0; index < (await separators.count()); index++) {
        const handle = separators.nth(index);
        const before = (await handle.boundingBox())!;
        const [x, y] = [before.x + before.width / 2, before.y + before.height / 2];
        const flat = before.width > before.height;
        for (const end of flat ? [[x, 0], [x, height - 1]] : [[0, y], [width - 1, y]]) {
          await drag(page, handle, end[0], end[1]);
          await fits(page, `${size.join('x')}, divisória ${index + 1} em ${end.map(Math.round).join(',')}`);
          // Uma região apertada até sumir não teria como ser puxada de volta.
          for (const part of [region(page, 'left'), region(page, 'panel'), groups(page).first(), groups(page).last()]) {
            const box = (await part.boundingBox())!;
            expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(80);
          }
        }
        await drag(page, handle, x, y);
      }
    }
  });
}

test('os tamanhos escolhidos voltam depois de encolher a janela e de reabrir', async ({ page }) => {
  await start(page);
  const sizes = async () => {
    const [left, right, panel] = await Promise.all((['left', 'right', 'panel'] as const).map((name) => region(page, name).boundingBox()));
    return [left!.width, right!.width, panel!.height].map(Math.round);
  };
  const initial = await sizes();
  const [left, panel, right] = [0, 1, 2].map((index) => page.locator('.resize-handle').nth(index));
  await drag(page, left, 400, 400);
  await drag(page, right, 1040, 400);
  await drag(page, panel, 720, 500);
  const chosen = await sizes();
  for (const index of [0, 1, 2]) expect(Math.abs(chosen[index] - initial[index])).toBeGreaterThan(20);
  const back = async () => {
    for (const [index, size] of (await sizes()).entries()) if (Math.abs(size - chosen[index]) > 2) return sizes();
    return chosen;
  };

  await resize(page, [480, 300]);
  await fits(page, 'menor janela');
  await resize(page, NORMAL);
  await expect.poll(back).toEqual(chosen);

  await page.reload();
  await expect.poll(back).toEqual(chosen);

  // O duplo clique numa divisória volta ao tamanho do layout.
  const at = (await left.boundingBox())!;
  await page.mouse.dblclick(at.x + at.width / 2, at.y + at.height / 2);
  await expect.poll(async () => Math.abs((await sizes())[0] - initial[0])).toBeLessThanOrEqual(2);
});

/** Os botões e os campos de `scope` que não dá para alcançar nem rolando, e
 * o próprio `scope` se sair da janela. */
const unreachable = (scope: Locator) =>
  scope.evaluate((root) => {
    const wrong: string[] = [];
    const box = root.getBoundingClientRect();
    if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) wrong.push('fora da janela');
    for (const node of root.querySelectorAll('button, select, input, textarea')) {
      // O que está numa seção fechada não conta.
      if (!node.checkVisibility({ visibilityProperty: true })) continue;
      // O campo de uma caixa de marcar é invisível: quem recebe o clique é o
      // rótulo em volta.
      const target = node.closest('label') ?? node;
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const at = target.getBoundingClientRect();
      const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
      if (!hit || !target.contains(hit)) {
        wrong.push(node.getAttribute('aria-label') || node.textContent || node.getAttribute('name') || node.outerHTML.slice(0, 80));
      }
    }
    return wrong;
  });

/** A ação que abre cada diálogo, e o título dele. */
const DIALOGS = [
  ['New project...', 'New project'],
  ['New SAPHO processor...', 'New SAPHO processor'],
  ['New Verilog module...', 'New Verilog or VHDL file'],
  ['New cocotb testbench (Python)...', 'New cocotb testbench'],
  ['Choose the top module...', 'Top module'],
  ['Choose the simulated testbench...', 'Simulated testbench'],
  ['Install components...', 'Install bundle components'],
  ['Keyboard shortcuts', 'Keyboard shortcuts'],
  ['Save layout as...', 'Save layout as'],
] as const;

test('na menor janela, todo botão de cada diálogo pode ser clicado', async ({ page }) => {
  await start(page);
  for (const [action, name] of DIALOGS) {
    const dialog = page.getByRole('dialog', { name, exact: true });
    await resize(page, NORMAL);
    await command(page, action);
    await expect(dialog, name).toBeVisible();
    for (const size of SIZES.slice(4)) {
      await resize(page, size);
      await expect.poll(() => unreachable(dialog), { message: `${name} ${size.join('x')}` }).toEqual([]);
    }
    await page.keyboard.press('Escape');
    await expect(dialog, name).toHaveCount(0);
  }
});

test('na menor janela, todo botão de cada página das Preferências pode ser clicado', async ({ page }) => {
  await start(page);
  await page.keyboard.press('Control+,');
  const pages = page.locator('.settings__nav').getByRole('tab');
  await expect(pages.first()).toBeVisible();
  for (let index = 0; index < (await pages.count()); index++) {
    for (const size of SIZES.slice(4)) {
      await resize(page, size);
      await pages.nth(index).click();
      await expect.poll(() => unreachable(groups(page).first()), { message: `página ${index + 1}, ${size.join('x')}` }).toEqual([]);
    }
  }
});
