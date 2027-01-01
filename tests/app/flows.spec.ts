// O projeto em Verilog, da criação ao esquemático, pelos botões; os sinais da
// onda, parar uma simulação e tirar um processador do projeto.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { copyExample, expect, test, type Ide } from './ide';

const tab = (ide: Ide, name: string) => ide.page.getByRole('tab', { name });
const tool = (ide: Ide, hint: string) => ide.page.locator('.toolbar').getByTitle(hint);

async function waveIsDrawn(ide: Ide): Promise<void> {
  await expect(ide.page.frameLocator('.wave-view__frame').locator('canvas')).toBeVisible({ timeout: 30_000 });
  await expect(ide.page.locator('.wave-view__veil')).toBeHidden();
}

test('módulo e testbench novos, do modelo à onda', { tag: ['@newProject', '@simulate'] }, async ({ ide }) => {
  const { page } = ide;
  await ide.command('New project...');
  const newProject = page.getByRole('dialog', { name: 'New project' });
  await newProject.getByLabel('Name').fill('portas');
  await newProject.getByLabel('Parent folder').fill(ide.projects);
  await newProject.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('.titlebar__title')).toHaveText('portas - AURORA IDE');

  const create = async (button: string, title: string, file: string) => {
    await page.getByRole('button', { name: button }).click();
    const dialog = page.getByRole('dialog', { name: title });
    await dialog.getByLabel('File name').fill(file);
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(tab(ide, file)).toBeVisible();
  };
  await create('New Verilog module...', 'New Verilog or VHDL file', 'inversor.v');
  await ide.write('module inversor(input a, output y); assign y = ~a; endmodule\n');
  await tool(ide, 'Save').click();
  await expect(tab(ide, 'inversor.v')).not.toHaveClass(/is-dirty/);

  // O testbench do modelo já instancia o módulo do nome dele.
  await create('New testbench...', 'New testbench', 'inversor_tb.v');
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('inversor');
  await tool(ide, 'Simulate and open the waveform').click();
  await ide.succeeded('simulation');
  await waveIsDrawn(ide);
});

test.describe('com um contador e o testbench dele', () => {
  test.use({ example: 'contador' });

  test('a onda grava só os sinais escolhidos', { tag: ['@waveSignals'] }, async ({ ide }) => {
    const { page } = ide;
    const root = path.join(ide.projects, 'contador');
    const recorded = () => statSync(path.join(root, 'contador_tb.fst')).size;
    /** Os sinais do layout que a AURORA gera para a onda abrir. */
    const shown = () =>
      [...readFileSync(path.join(root, 'wave', 'contador_tb.surf.ron'), 'utf8').matchAll(/display_name: "(\w+)"/g)].map((m) => m[1]).sort();
    await tool(ide, 'Simulate and open the waveform').click();
    await ide.succeeded('simulation');
    await waveIsDrawn(ide);
    expect(shown()).toEqual(['clk', 'en', 'q', 'rst']);
    const all = recorded();

    await tool(ide, 'Choose the waveform signals').click();
    const dialog = page.getByRole('dialog', { name: 'Waveform signals' });
    await dialog.getByRole('checkbox', { name: 'contador_tb.q' }).click();
    await dialog.getByRole('button', { name: 'Save and simulate' }).click();
    await expect(dialog).toBeHidden();
    await expect(tool(ide, 'Choose the waveform signals').locator('.tool-btn__badge')).toHaveText('1');
    await ide.succeeded('simulation');
    await waveIsDrawn(ide);
    expect(shown()).toEqual(['q']);
    expect(recorded()).toBeLessThan(all);
  });

  test('parar uma simulação que não acaba encerra o simulador', { tag: ['@cancel'] }, async ({ ide }) => {
    const testbench = path.join(ide.projects, 'contador', 'rtl', 'contador_tb.v');
    const original = readFileSync(testbench, 'utf8');
    writeFileSync(testbench, original.replace('$finish;', ''));
    // Só os simuladores deste teste: quem usa a máquina pode ter outros.
    const simulators = () =>
      Number(
        execFileSync('powershell', [
          '-NoProfile',
          '-Command',
          `@(Get-CimInstance Win32_Process -Filter "Name='vvp.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(path.dirname(path.dirname(ide.projects)))}*' }).Count`,
        ]),
      );

    await tool(ide, 'Simulate and open the waveform').click();
    await expect.poll(simulators, { timeout: 30_000 }).toBeGreaterThan(0);
    await tool(ide, 'Cancel the operation').click();
    await expect(ide.page.locator('.statusbar')).toContainText('Last: simulation cancelled');
    await expect.poll(simulators).toBe(0);

    writeFileSync(testbench, original);
    await tool(ide, 'Simulate and open the waveform').click();
    await ide.succeeded('simulation');
  });

  test('sintetiza, desenha o esquemático e o exporta', { tag: ['@synthesize', '@showStatistics', '@showSchematic'] }, async ({ ide }) => {
    const { page } = ide;
    await tool(ide, 'Synthesize and draw the schematic').click();
    await ide.succeeded('synthesis');
    await expect(page.locator('.rtlViewer__stage svg').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.rtlViewer__stage')).toContainText('clk');

    const file = path.join(ide.projects, 'contador.svg');
    await ide.answerDialog('save', file, () => page.locator('.rtlViewer').getByRole('button', { name: /SVG/ }).click());
    await expect.poll(() => (existsSync(file) ? readFileSync(file, 'utf8') : '')).toContain('<svg');

    await ide.command('Synthesis statistics');
    await expect(page.locator('.synthesis')).toContainText('Synthesis: contador');
    await expect(page.locator('.synthesis .table tr').first()).toBeVisible();
    await ide.command('Schematic');
    await expect(page.locator('.rtlViewer__stage')).toBeVisible();
  });
});

test.describe('tirar um processador do projeto', () => {
  const remove = async (ide: Ide, answer: string) => {
    const spf = await copyExample('soma', ide.projects);
    await ide.answerDialog('open', spf, () => tool(ide, 'Open project...').click());
    await ide.page.locator('[role="treeitem"][data-path$="filtro.cpp"]').dblclick();
    await expect(tab(ide, 'filtro.cpp')).toBeVisible();
    await ide.page.getByRole('treeitem').filter({ hasText: /^filtroC/ }).click({ button: 'right' });
    await ide.page.getByRole('menuitem', { name: 'Remove processor...' }).click();
    await ide.page.getByRole('dialog', { name: 'Remove processor filtro?' }).getByRole('button', { name: answer, exact: true }).click();
    await expect(ide.page.getByRole('treeitem').filter({ hasText: /^filtroC/ })).toHaveCount(0);
    const { structure } = JSON.parse(readFileSync(spf, 'utf8'));
    expect(structure.processors.map((p: { name: string }) => p.name)).toEqual(['soma']);
    return path.join(path.dirname(spf), 'filtro', 'filtro.cpp');
  };

  test('sem apagar, a pasta e a aba ficam', async ({ ide }) => {
    expect(existsSync(await remove(ide, 'Remove from the project'))).toBe(true);
    await expect(tab(ide, 'filtro.cpp')).toBeVisible();
  });

  test('apagando, a pasta sai do disco e a aba fecha', async ({ ide }) => {
    test.skip(!process.env.CI, 'Deixaria a pasta na lixeira de quem usa a máquina');
    expect(existsSync(await remove(ide, 'Remove and send the folder to the trash'))).toBe(false);
    await expect(tab(ide, 'filtro.cpp')).toHaveCount(0);
  });
});
