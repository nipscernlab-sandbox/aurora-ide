// O que entra no projeto, o topo, o testbench simulado, a verificação e os
// simuladores, pelas ações dos menus e da paleta.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { copyExample, expect, test, type Ide } from './ide';

const tab = (ide: Ide, name: string) => ide.page.getByRole('tab', { name });
const info = (ide: Ide) => ide.page.locator('.console .xterm-rows').first();

/** Escolhe um item numa lista da paleta. */
async function pickItem(ide: Ide, name: string): Promise<void> {
  await ide.page.getByRole('dialog').getByRole('textbox').fill(name);
  await expect(ide.page.locator('.palette__item').first()).toContainText(name);
  await ide.page.keyboard.press('Enter');
}

test.describe('com um contador e o testbench dele', () => {
  test.use({ example: 'contador' });

  const root = (ide: Ide) => path.join(ide.projects, 'contador');
  const rtl = (ide: Ide, name: string) => path.join(root(ide), 'rtl', name);
  const structure = (ide: Ide) => JSON.parse(readFileSync(path.join(root(ide), 'contador.spf'), 'utf8')).structure;

  test('acrescenta arquivos, e troca o topo e o testbench simulado', { tag: ['@addVerilog', '@newTestbench', '@chooseTop', '@chooseTestbench', '@viewHierarchy'] }, async ({ ide }) => {
    const { page } = ide;
    const added = ['par.v', 'dobro.v'].map((name) => rtl(ide, name));
    writeFileSync(added[0], 'module par(input a, output y); assign y = ~a; endmodule\n');
    writeFileSync(added[1], 'module dobro(input a, output y); par um(.a(a), .y(y)); endmodule\n');

    const asked = await ide.answerDialog('open', added, () => ide.command('Add Verilog or cocotb files...'));
    expect(asked.multiple).toBe(true);
    await expect.poll(() => structure(ide).synthesizableFiles.map((f: { name: string }) => f.name)).toEqual(['contador.v', 'par.v', 'dobro.v']);

    await ide.command('Choose the top module...');
    await page.getByRole('dialog', { name: 'Top module' }).getByRole('button', { name: 'dobro.v' }).click();
    await expect.poll(() => structure(ide).topLevelFile).toBe('rtl/dobro.v');

    await ide.command('New testbench...');
    const dialog = page.getByRole('dialog', { name: 'New testbench' });
    await dialog.getByLabel('File name').fill('dobro_tb.v');
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(tab(ide, 'dobro_tb.v')).toBeVisible();

    await ide.command('Choose the simulated testbench...');
    const choice = page.getByRole('dialog', { name: 'Simulated testbench' });
    await choice.getByRole('button', { name: 'contador_tb.v' }).click();
    await expect.poll(() => structure(ide).testbenchFile).toBe('rtl/contador_tb.v');
    await ide.command('Choose the simulated testbench...');
    await choice.getByRole('button', { name: 'dobro_tb.v' }).click();
    await expect.poll(() => path.basename(structure(ide).testbenchFile)).toBe('dobro_tb.v');

    // A hierarquia vem do Icarus: o topo novo tem o outro módulo dentro.
    await ide.command('Design hierarchy');
    const design = page.locator('.sidebar').getByRole('treeitem');
    await expect(design.filter({ hasText: 'dobro' }).first()).toBeVisible({ timeout: 30_000 });
    await expect(design.filter({ hasText: /^um/ }).first()).toBeVisible();
  });

  test('verificar acha o erro de sintaxe, e o lint acha o que só ele vê', { tag: ['@check', '@lint'] }, async ({ ide }) => {
    const { page } = ide;
    const file = rtl(ide, 'contador.v');
    const source = readFileSync(file, 'utf8');
    const width = page.getByRole('row').filter({ hasText: 'contador.v' }).filter({ hasText: 'WIDTH' });

    await page.keyboard.press('F7');
    await ide.succeeded('check');

    // Certo para o Icarus, mas perde bits.
    writeFileSync(file, source.replace("q + 4'd1", "q + 8'd1"));
    await page.keyboard.press('F7');
    await ide.succeeded('check');
    await page.getByRole('tab', { name: 'Problems' }).click();
    await expect(page.locator('.problems')).toBeVisible();
    await expect(width).toHaveCount(0);
    await page.keyboard.press('Shift+F7');
    await page.getByRole('tab', { name: 'Problems' }).click();
    await expect(width.first()).toBeVisible({ timeout: 60_000 });

    writeFileSync(file, source.replace('endmodule', ''));
    await page.keyboard.press('F7');
    await expect(page.locator('.statusbar')).toContainText('Last: check failed', { timeout: 60_000 });
  });

  test('a simulação rápida não grava onda, e o Verilator também simula com ela', { tag: ['@fastSim', '@useVerilator', '@useIcarus', '@openWave'] }, async ({ ide }) => {
    const { page } = ide;
    const wave = page.locator('.wave-view__frame');
    const dumps = () => readdirSync(root(ide), { recursive: true }).map(String).filter((file) => /\.(fst|vcd)$/.test(file));

    await page.keyboard.press('F9');
    await ide.succeeded('fast simulation');
    await expect(info(ide)).toContainText('(Verilator, no waveform)');
    expect(dumps()).toEqual([]);

    await ide.command('Verilator');
    await expect.poll(() => ide.settings().simulator).toBe('verilator');
    await page.keyboard.press('F8');
    await ide.succeeded('simulation');
    await expect(info(ide)).toContainText('(Verilator)');
    await expect(wave).toBeVisible();
    expect(dumps()).toHaveLength(1);

    await tab(ide, path.basename(dumps()[0])).click();
    await page.keyboard.press('Control+W');
    await expect(wave).toHaveCount(0);
    await page.keyboard.press('Control+F8');
    await expect(wave).toBeVisible();

    await ide.command('Icarus Verilog');
    await expect.poll(() => ide.settings().simulator).toBe('icarus');
  });

  test('simular ao salvar roda a cada mudança, e desliga', { tag: ['@toggleWatch', '@viewWatch'] }, async ({ ide }) => {
    const { page } = ide;
    const state = page.locator('.watch__state');
    await page.keyboard.press('Shift+F9');
    await ide.command('Watch');
    await expect(state).toHaveText('Passed', { timeout: 60_000 });

    const file = rtl(ide, 'contador.v');
    const source = readFileSync(file, 'utf8');
    writeFileSync(file, source.replace('endmodule', ''));
    await expect(state).toHaveText('Failed', { timeout: 60_000 });
    writeFileSync(file, source);
    await expect(state).toHaveText('Passed', { timeout: 60_000 });

    await page.keyboard.press('Shift+F9');
    await expect(state).toHaveText('Off', { timeout: 30_000 });
  });

  test('um testbench em Python roda os testes dele', { tag: '@newCocotb' }, async ({ ide }) => {
    const { page } = ide;
    await ide.command('New cocotb testbench (Python)...');
    const dialog = page.getByRole('dialog', { name: 'New cocotb testbench' });
    await dialog.getByLabel('File name').fill('test_contador.py');
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(tab(ide, 'test_contador.py')).toBeVisible();
    // Criar não troca o testbench simulado.
    await ide.command('Choose the simulated testbench...');
    await page.getByRole('dialog', { name: 'Simulated testbench' }).getByRole('button', { name: 'test_contador.py' }).click();
    await expect.poll(() => path.basename(structure(ide).testbenchFile)).toBe('test_contador.py');

    await page.keyboard.press('F8');
    await ide.succeeded('simulation');
    await expect(info(ide)).toContainText('PASS');
  });

  test('os relatórios: histórico, último, comparar, desligar e limpar', { tag: ['@history', '@lastReport', '@compareReports', '@toggleReports', '@cleanReports'] }, async ({ ide }) => {
    const { page } = ide;
    const count = page.locator('.sidebar__subtitle');
    const simulate = async (seen: number) => {
      await page.keyboard.press('F8');
      await expect(count).toHaveText(`${seen} reports`, { timeout: 60_000 });
      await ide.succeeded('simulation');
    };
    await page.keyboard.press('Control+Shift+H');
    await expect(count).toHaveText('0 reports');
    await simulate(1);
    await simulate(2);

    await ide.command('Latest report');
    await expect(page.locator('.report h1')).toHaveText('run-000002');
    await expect(page.locator('.report__text')).toContainText('contador_tb');
    await ide.command('Compare with the previous one');
    await expect(page.locator('.compare h1')).toHaveText('Comparison run-000002 vs run-000001');

    await ide.command('Turn report recording on or off');
    await expect(page.locator('.reports-off')).toBeVisible();
    await page.keyboard.press('F7');
    await ide.succeeded('check');
    await expect(count).toHaveText('2 reports');
    await ide.command('Turn report recording on or off');
    await expect(page.locator('.reports-off')).toHaveCount(0);

    await ide.command('Clean reports...');
    const dialog = page.getByRole('dialog', { name: 'Clean reports' });
    await dialog.getByRole('spinbutton').fill('1');
    await dialog.getByRole('button', { name: 'Delete (1)' }).click();
    await expect(count).toHaveText('1 reports');
    await expect(page.locator('.report-list__item')).toContainText('run-000002');
  });
});

test('o fluxo completo de um processador, e tirá-lo do projeto', { tag: ['@chooseTarget', '@fullFlow', '@removeProcessor'] }, async ({ ide }) => {
  const { page } = ide;
  const spf = await copyExample('soma', ide.projects);
  await ide.answerDialog('open', spf, () => ide.command('Open project...'));
  await ide.command('Choose the target...');
  await pickItem(ide, 'soma');
  await expect(page.locator('.toolbar').getByRole('combobox')).toHaveValue('soma');

  // Compila, verifica e simula, nessa ordem.
  await page.keyboard.press('F5');
  await ide.succeeded('simulation');
  await expect(page.locator('.wave-view__frame')).toBeVisible();
  const made = path.join(path.dirname(spf), 'soma', 'soma');
  expect(existsSync(path.join(made, 'soma.v'))).toBe(true);

  await ide.command('Remove processor...');
  await pickItem(ide, 'filtro');
  await page.getByRole('dialog', { name: 'Remove processor filtro?' }).getByRole('button', { name: 'Remove from the project', exact: true }).click();
  await expect
    .poll(() => JSON.parse(readFileSync(spf, 'utf8')).structure.processors.map((p: { name: string }) => p.name))
    .toEqual(['soma']);
  expect(existsSync(path.join(path.dirname(spf), 'filtro', 'filtro.cpp'))).toBe(true);
});
