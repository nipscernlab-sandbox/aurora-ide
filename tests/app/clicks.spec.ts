// O caminho de um aluno, só com o mouse: os botões, os menus e a árvore do
// projeto. O teclado entra para escrever o programa e os nomes. Os atalhos e a
// paleta de comandos ficam em essentials.spec.ts.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { copyExample, expect, test, type Ide } from './ide';

/** O botão da barra de ferramentas, pelo começo da dica: numa janela
 * estreita, a barra fica só com os ícones. */
const tool = (ide: Ide, hint: string) => ide.page.locator('.toolbar').getByTitle(hint);
/** A linha da árvore do projeto de um arquivo, pelo caminho no disco. */
const fileRow = (ide: Ide, file: string) => ide.page.locator(`[role="treeitem"][data-path=${JSON.stringify(file)}]`);
const title = (ide: Ide) => ide.page.locator('.titlebar__title');
const tab = (ide: Ide, name: string) => ide.page.getByRole('tab', { name });
const target = (ide: Ide) => ide.page.locator('.toolbar').getByRole('combobox');

async function save(ide: Ide, file: string): Promise<void> {
  await expect(tab(ide, file)).toHaveClass(/is-dirty/);
  await tool(ide, 'Save').click();
  await expect(tab(ide, file)).not.toHaveClass(/is-dirty/);
}

test('do projeto novo à onda', { tag: ['@save', '@build', '@simulate'] }, async ({ ide }) => {
  const { page } = ide;
  await page.locator('.welcome').getByRole('button', { name: 'New project...' }).click();
  const newProject = page.getByRole('dialog', { name: 'New project' });
  await newProject.getByLabel('Name').fill('aula1');
  await ide.answerDialog('open', ide.projects, () => newProject.getByRole('button', { name: 'Browse...' }).click());
  await newProject.getByRole('button', { name: 'Create' }).click();
  await expect(title(ide)).toHaveText('aula1 - AURORA IDE');

  await page.getByRole('button', { name: 'New SAPHO processor...' }).click();
  const newProcessor = page.getByRole('dialog', { name: 'New SAPHO processor' });
  await newProcessor.getByLabel('Name').fill('soma');
  await newProcessor.getByRole('button', { name: 'Create' }).click();
  await expect(tab(ide, 'soma.cmm')).toBeVisible();

  // Mantém as diretivas que a IDE escreveu e troca só o programa.
  const folder = path.join(ide.projects, 'aula1', 'soma');
  const directives = readFileSync(path.join(folder, 'soma.cmm'), 'utf8').match(/^#.*$/gm)!.join('\n');
  await ide.write(`${directives}\nvoid main() { int acc = 0; int k; for (k = 1; k <= 10; k++) acc = acc + k; out(0, acc); }\n`);
  await save(ide, 'soma.cmm');

  await tool(ide, 'Build processors').click();
  await ide.succeeded('build');
  await tool(ide, 'Simulate and open the waveform').click();
  await ide.succeeded('simulation');
  await expect(page.frameLocator('.wave-view__frame').locator('canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.wave-view__veil')).toBeHidden();

  // O programa soma de 1 a 10: o resultado está no arquivo da porta 0.
  await page.getByRole('treeitem').filter({ hasText: 'Output 0' }).dblclick();
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('55');
});

test('abre um projeto e compila só o processador escolhido', { tag: ['@openProject', '@build'] }, async ({ ide }) => {
  const spf = await copyExample('soma', ide.projects);
  const built = (name: string) =>
    readdirSync(path.join(ide.projects, 'soma'), { recursive: true }).some((f) => path.basename(String(f)) === `${name}.v`);

  await ide.answerDialog('open', spf, () => tool(ide, 'Open project...').click());
  await expect(title(ide)).toHaveText('soma - AURORA IDE');
  await target(ide).selectOption('soma');
  await tool(ide, 'Build processors').click();
  await ide.succeeded('build');

  expect(built('soma')).toBe(true);
  expect(built('filtro')).toBe(false);
  await expect(ide.page.getByRole('treeitem').filter({ hasText: /^somaC±Built$/ })).toBeVisible();
  await expect(ide.page.getByRole('treeitem').filter({ hasText: /^filtroCNot built$/ })).toBeVisible();
});

test.describe('com um erro no programa', () => {
  test.use({ example: 'com_erro' });

  test('corrigir e compilar de novo tira o erro', { tag: ['@build'] }, async ({ ide }) => {
    const { page } = ide;
    await target(ide).selectOption('conta');
    await tool(ide, 'Build processors').click();
    await expect(page.locator('.statusbar')).toContainText('Last: build failed', { timeout: 60_000 });

    await page.getByRole('tab', { name: 'Problems' }).click();
    await page.getByRole('row').filter({ hasText: 'conta.cmm:15' }).click();
    await expect(tab(ide, 'conta.cmm')).toHaveAttribute('aria-selected', 'true');
    const source = path.join(ide.projects, 'com_erro', 'conta', 'conta.cmm');
    await ide.write(readFileSync(source, 'utf8').replace('acc + total', 'acc + k'));
    await save(ide, 'conta.cmm');

    await tool(ide, 'Build processors').click();
    await ide.succeeded('build');
    // Compilar trouxe o console para a frente.
    await page.getByRole('tab', { name: 'Problems' }).click();
    await expect(page.locator('.problems')).toContainText('No problems in the last operation.');
    await expect(page.getByRole('row').filter({ hasText: 'conta.cmm' })).toHaveCount(0);
  });
});

test.describe('com o projeto aberto', () => {
  test.use({ example: 'soma' });

  test('fechar e abrir de novo traz tudo como estava', async ({ ide }) => {
    const source = (name: string) => path.join(ide.projects, 'soma', name);
    await fileRow(ide, source('soma\\soma.cmm')).dblclick();
    await expect(tab(ide, 'soma.cmm')).toBeVisible();
    await ide.write('// guardado\n');
    await save(ide, 'soma.cmm');
    await fileRow(ide, source('filtro\\filtro.cpp')).dblclick();
    await expect(tab(ide, 'filtro.cpp')).toBeVisible();
    await tab(ide, 'soma.cmm').click();
    await target(ide).selectOption('filtro');

    await ide.page.locator('.window-controls').getByRole('button', { name: 'Close' }).click();
    await ide.reopen();

    await expect(title(ide)).toHaveText('soma - AURORA IDE');
    await expect(tab(ide, 'filtro.cpp')).toHaveAttribute('aria-selected', 'false');
    await expect(tab(ide, 'soma.cmm')).toHaveAttribute('aria-selected', 'true');
    await expect(ide.page.locator('.monaco-editor .view-lines').first()).toHaveText('// guardado');
    await expect(target(ide)).toHaveValue('filtro');
  });
});
