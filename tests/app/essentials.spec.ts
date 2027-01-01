// O caminho de quem usa a IDE: criar, salvar, compilar, ver o erro, simular,
// abrir a onda e fechar.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test, type Ide } from './ide';

async function createProject(ide: Ide, name: string): Promise<string> {
  await ide.command('New project...');
  const dialog = ide.page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByLabel('Parent folder').fill(ide.projects);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toBeHidden();
  const spf = path.join(ide.projects, name, `${name}.spf`);
  await expect.poll(() => existsSync(spf)).toBe(true);
  return path.dirname(spf);
}

/** Todos os arquivos de uma pasta, com `/`. */
const filesIn = (dir: string) => readdirSync(dir, { recursive: true }).map((f) => String(f).replaceAll('\\', '/'));

test('cria um projeto, edita um arquivo e salva no disco', { tag: ['@commandPalette', '@newProject', '@newVerilog', '@save'] }, async ({ ide }) => {
  const root = await createProject(ide, 'demo');

  await ide.command('New Verilog module...');
  const dialog = ide.page.getByRole('dialog');
  await dialog.getByLabel('File name').fill('porta.v');
  await dialog.getByRole('button', { name: 'Create' }).click();
  const tab = ide.page.getByRole('tab', { name: 'porta.v' });
  await expect(tab).toBeVisible();

  // Numa linha: o editor ajeita o recuo do que se cola.
  const source = 'module porta(input a, output y); assign y = ~a; endmodule';
  await ide.write(source);
  await expect(tab).toHaveClass(/is-dirty/);
  await ide.page.keyboard.press('Control+S');
  await expect(tab).not.toHaveClass(/is-dirty/);

  const file = filesIn(root).find((f) => f.endsWith('porta.v'));
  expect(readFileSync(path.join(root, file!), 'utf8')).toBe(source);
});

test('compila um processador novo em C±', { tag: ['@newProcessor', '@build'] }, async ({ ide }) => {
  const root = await createProject(ide, 'demo');

  await ide.command('New SAPHO processor...');
  const dialog = ide.page.getByRole('dialog', { name: 'New SAPHO processor' });
  await dialog.getByLabel('Name').fill('soma');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(ide.page.getByRole('tab', { name: 'soma.cmm' })).toBeVisible();

  await ide.page.keyboard.press('F6');
  await ide.succeeded('build');
  expect(filesIn(root).filter((f) => f.endsWith('soma.v'))).not.toEqual([]);
});

test.describe('com um erro no programa', () => {
  test.use({ example: 'com_erro' });

  test('mostra o erro em Problems, e o clique leva à linha', { tag: ['@build'] }, async ({ ide }) => {
    await ide.page.keyboard.press('F6');
    await expect(ide.page.locator('.statusbar')).toContainText('Last: build failed', { timeout: 60_000 });
    await ide.page.getByRole('tab', { name: 'Problems' }).click();
    const problem = ide.page.getByRole('row').filter({ hasText: 'conta.cmm:15' });
    await expect(problem).toContainText('total');

    await problem.click();
    await expect(ide.page.getByRole('tab', { name: 'conta.cmm' })).toHaveAttribute('aria-selected', 'true');
    await expect(ide.page.locator('.statusbar')).toContainText('Ln 15');
  });
});

test.describe('com um contador e o testbench dele', () => {
  test.use({ example: 'contador' });

  test('simula e abre a onda numa aba', { tag: ['@simulate'] }, async ({ ide }) => {
    await ide.page.keyboard.press('F8');
    await ide.succeeded('simulation');

    const wave = ide.page.frameLocator('.wave-view__frame');
    await expect(wave.locator('canvas')).toBeVisible({ timeout: 30_000 });
    await expect(ide.page.locator('.wave-view__veil')).toBeHidden();
  });

  test('fechar com um arquivo não salvo pergunta antes', { tag: ['@quickOpen'] }, async ({ ide }) => {
    await ide.command('Open project file...');
    await ide.page.getByRole('dialog').getByRole('textbox').fill('contador.v');
    // A lista chega depois do diálogo, e o Enter sem ela não faz nada.
    await expect(ide.page.locator('.palette__item').first()).toContainText('contador.v');
    await ide.page.keyboard.press('Enter');
    const tab = ide.page.getByRole('tab', { name: 'contador.v' });
    await expect(tab).toBeVisible();
    await ide.write('// mudou\n');
    await expect(tab).toHaveClass(/is-dirty/);
    const file = path.join(ide.projects, 'contador/rtl/contador.v');

    const closeWindow = ide.page.locator('.window-controls').getByRole('button', { name: 'Close' });
    await closeWindow.click();
    const question = ide.page.getByRole('dialog', { name: 'Unsaved changes' });
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(tab).toHaveClass(/is-dirty/);

    await closeWindow.click();
    await question.getByRole('button', { name: 'Discard' }).click();
    await ide.closed();
    expect(readFileSync(file, 'utf8')).toContain('module contador');
  });
});
