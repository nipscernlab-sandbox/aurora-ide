// Os arquivos do projeto no disco: mudados por outro programa, renomeados, da
// estrutura antiga de pastas, e um processador em C++. Casos que a AURORA
// anterior já testava.

import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { copyExample, expect, test, type Ide } from './ide';

const tab = (ide: Ide, name: string) => ide.page.getByRole('tab', { name });
const text = (ide: Ide) => ide.page.locator('.monaco-editor .view-lines').first();
const row = (ide: Ide, file: string) => ide.page.locator(`[role="treeitem"][data-path=${JSON.stringify(file)}]`);

test.describe('com um contador aberto', () => {
  test.use({ example: 'contador' });

  test('um arquivo mudado por outro programa não é sobrescrito sem perguntar', { tag: ['@save'] }, async ({ ide }) => {
    const file = path.join(ide.projects, 'contador', 'rtl', 'contador.v');
    const disk = () => readFileSync(file, 'utf8');
    await row(ide, file).dblclick();
    await expect(tab(ide, 'contador.v')).toBeVisible();

    // Sem nada por salvar, a aba acompanha o disco.
    writeFileSync(file, '// de fora 1');
    await expect(text(ide)).toHaveText('// de fora 1');

    const question = ide.page.getByRole('dialog', { name: 'The file changed on disk' });
    const answer = async (name: string) => {
      await ide.page.keyboard.press('Control+S');
      await question.getByRole('button', { name }).click();
      await expect(question).toBeHidden();
    };
    await ide.write('// meu');
    await expect(tab(ide, 'contador.v')).toHaveClass(/is-dirty/);
    writeFileSync(file, '// de fora 2');

    await answer('Cancel');
    expect(disk()).toBe('// de fora 2');
    await expect(text(ide)).toHaveText('// meu');

    await answer('Overwrite');
    await expect(tab(ide, 'contador.v')).not.toHaveClass(/is-dirty/);
    expect(disk()).toBe('// meu');

    await ide.write('// meu 2');
    await expect(tab(ide, 'contador.v')).toHaveClass(/is-dirty/);
    writeFileSync(file, '// de fora 3');
    await answer('Reload from disk');
    await expect(text(ide)).toHaveText('// de fora 3');
    expect(disk()).toBe('// de fora 3');
  });

  test('a busca acha o texto no disco, e um arquivo antigo passa a UTF-8', { tag: ['@findInFiles', '@convertToUtf8'] }, async ({ ide }) => {
    const { page } = ide;
    const file = path.join(ide.projects, 'contador', 'rtl', 'contador.v');
    // Como os editores antigos do Windows gravavam o acento.
    const source = 'module contador;\n// contagem rápida\nendmodule\n';
    writeFileSync(file, source, 'latin1');

    await page.keyboard.press('Control+Shift+F');
    await page.getByPlaceholder('Search the project').fill('contagem');
    await expect(page.locator('.search__status')).toContainText('1 matches in 1 files');
    await page.locator('.search__match').click();
    await expect(tab(ide, 'contador.v')).toBeVisible();
    await expect(page.locator('.statusbar')).toContainText('Ln 2');
    await expect(text(ide)).toContainText('rápida');

    await page.locator('.statusbar').getByRole('button', { name: 'Windows-1252' }).click();
    const question = page.getByRole('dialog', { name: 'Convert to UTF-8' });
    await question.getByRole('button', { name: 'Cancel' }).click();
    expect(readFileSync(file, 'latin1')).toBe(source);
    await page.locator('.statusbar').getByRole('button', { name: 'Windows-1252' }).click();
    await question.getByRole('button', { name: 'Convert and save' }).click();
    await expect(page.locator('.statusbar').getByText('UTF-8', { exact: true })).toBeVisible();
    expect(readFileSync(file, 'utf8')).toBe(source);
  });

  test('renomear leva junto o .spf e a aba, e não apaga outro arquivo', async ({ ide }) => {
    const { page } = ide;
    const root = path.join(ide.projects, 'contador');
    const file = (name: string) => path.join(root, 'rtl', name);
    const testbench = readFileSync(file('contador_tb.v'), 'utf8');
    const registered = () => {
      const { structure } = JSON.parse(readFileSync(path.join(root, 'contador.spf'), 'utf8'));
      return structure.synthesizableFiles.map((f: { path: string }) => path.basename(f.path));
    };
    const rename = async (from: string, to: string) => {
      await row(ide, file(from)).click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Rename' }).click();
      const dialog = page.getByRole('dialog', { name: 'Rename' });
      await dialog.getByRole('textbox').fill(to);
      await page.keyboard.press('Enter');
    };
    await page.getByRole('tab', { name: 'Files' }).click();
    await row(ide, path.join(root, 'rtl')).click();
    await row(ide, file('contador.v')).dblclick();
    await expect(tab(ide, 'contador.v')).toBeVisible();

    await rename('contador.v', 'conta.v');
    await expect(tab(ide, 'conta.v')).toBeVisible();
    await expect(tab(ide, 'contador.v')).toHaveCount(0);
    expect(existsSync(file('contador.v'))).toBe(false);
    expect(registered()).toEqual(['conta.v']);

    await rename('conta.v', 'contador_tb.v');
    const question = page.getByRole('dialog').filter({ hasText: 'contador_tb.v' });
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(tab(ide, 'conta.v')).toBeVisible();
    expect(readFileSync(file('contador_tb.v'), 'utf8')).toBe(testbench);
    expect(existsSync(file('conta.v'))).toBe(true);
    expect(registered()).toEqual(['conta.v']);
  });
});

test('um projeto da estrutura antiga só é convertido com o sim, e depois compila', { tag: ['@convertLayout'] }, async ({ ide }) => {
  const spf = await copyExample('soma', ide.projects);
  const root = path.dirname(spf);
  const at = (...parts: string[]) => path.join(root, ...parts);
  // Como a AURORA deixava até o YANC 6.x.
  for (const [name, source, line] of [
    ['soma', 'soma.cmm', '#PRNAME soma\n'],
    ['filtro', 'filtro.cpp', '#pragma yanc prname filtro\n'],
  ]) {
    mkdirSync(at(name, 'Software'));
    renameSync(at(name, source), at(name, 'Software', source));
    writeFileSync(at(name, 'Software', source), line + readFileSync(at(name, 'Software', source), 'utf8'));
  }
  mkdirSync(at('soma', 'Hardware'));
  writeFileSync(at('soma', 'Hardware', 'soma.v'), 'module soma; endmodule\n');
  mkdirSync(at('soma', 'Simulation'));
  writeFileSync(at('soma', 'Simulation', 'input_0.txt'), '1\n');
  const before = path.join(ide.projects, 'antes');
  cpSync(root, before, { recursive: true });

  await ide.answerDialog('open', spf, () => ide.command('Open project...'));
  const question = ide.page.getByRole('dialog', { name: 'Convert to the folder layout of YANC 7.1?' });
  await question.getByRole('button', { name: 'Not now' }).click();
  expect(readFileSync(at('soma', 'Software', 'soma.cmm'), 'utf8')).toContain('#PRNAME soma');

  await ide.command('Convert project to YANC 7.1');
  await question.getByRole('button', { name: 'Convert' }).click();
  const done = ide.page.getByRole('dialog', { name: 'Project converted' });
  await expect(done).toContainText('4 files moved.');
  await done.getByRole('button', { name: 'OK' }).click();

  const source = readFileSync(at('soma', 'soma.cmm'), 'utf8');
  expect(source).not.toContain('#PRNAME');
  expect(readFileSync(path.join(before, 'soma', 'Software', 'soma.cmm'), 'utf8')).toContain(source);
  expect(readFileSync(at('soma', 'input_0.txt'), 'utf8')).toBe('1\n');
  expect(existsSync(at('soma', 'Software'))).toBe(false);

  await ide.page.keyboard.press('F6');
  await ide.succeeded('build');
  expect(readFileSync(at('soma', 'soma', 'soma.v'), 'utf8')).not.toBe('module soma; endmodule\n');
});

test('um processador novo em C++ não pede a arquitetura, e compila', { tag: ['@newProcessor', '@build'] }, async ({ ide }) => {
  const { page } = ide;
  const spf = await copyExample('contador', ide.projects);
  await ide.answerDialog('open', spf, () => ide.command('Open project...'));
  await ide.command('New SAPHO processor...');
  const dialog = page.getByRole('dialog', { name: 'New SAPHO processor' });
  await dialog.getByLabel('Name').fill('media');
  await expect(dialog.getByLabel('Data width (#NUBITS)')).toBeVisible();
  await dialog.getByLabel('Language').selectOption('cpp');
  await expect(dialog.getByLabel('Data width (#NUBITS)')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(tab(ide, 'media.cpp')).toBeVisible();

  await page.keyboard.press('F6');
  await ide.succeeded('build');
  const folder = path.join(path.dirname(spf), 'media');
  expect(existsSync(path.join(folder, 'media', 'media.v'))).toBe(true);
  expect(existsSync(path.join(folder, 'media.cmm'))).toBe(false);
  const { structure } = JSON.parse(readFileSync(spf, 'utf8'));
  expect(structure.processors).toEqual([expect.objectContaining({ name: 'media', language: 'cpp' })]);
});
