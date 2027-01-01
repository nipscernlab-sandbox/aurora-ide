// Os diálogos de arquivo do sistema, respondidos pelo teste (`answerDialog`,
// em ide.ts), e as pastas de cada IDE.

import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { copyExample, expect, test, type Ide } from './ide';

const openProject = (ide: Ide, chosen: string | null) =>
  ide.answerDialog('open', chosen, () => ide.command('Open project...'));

test('abre o projeto escolhido no diálogo; cancelar não abre nada', { tag: ['@openProject'] }, async ({ ide }) => {
  const spf = await copyExample('contador', ide.projects);
  const title = ide.page.locator('.titlebar__title');

  const asked = await openProject(ide, null);
  expect(asked.filters).toEqual([{ name: 'AURORA (.spf)', extensions: ['spf'] }]);
  await expect(title).toHaveText('AURORA IDE');

  await openProject(ide, spf);
  await expect(title).toHaveText('contador - AURORA IDE');
  await expect.poll(() => ide.settings().recent_projects.map((p) => p.name)).toEqual(['contador']);
});

test('a pasta escolhida no diálogo de projeto novo recebe o projeto', { tag: ['@newProject'] }, async ({ ide }) => {
  const parent = path.join(ide.projects, 'aulas de verilog');
  mkdirSync(parent);
  await ide.command('New project...');
  const dialog = ide.page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel('Name').fill('demo');
  const asked = await ide.answerDialog('open', parent, () => dialog.getByRole('button', { name: 'Browse...' }).click());
  expect(asked.directory).toBe(true);
  await expect(dialog.getByLabel('Parent folder')).toHaveValue(parent);

  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(ide.page.locator('.titlebar__title')).toHaveText('demo - AURORA IDE');
  await expect.poll(() => ide.settings().recent_projects.map((p) => p.spf)).toEqual([path.join(parent, 'demo', 'demo.spf')]);
});

test('duas IDEs com pastas diferentes não mudam uma à outra', async ({ ide, secondIde }) => {
  await openProject(ide, await copyExample('contador', ide.projects));
  await openProject(secondIde, await copyExample('com_erro', secondIde.projects));

  for (const [one, name] of [
    [ide, 'contador'],
    [secondIde, 'com_erro'],
  ] as const) {
    await expect(one.page.locator('.titlebar__title')).toHaveText(`${name} - AURORA IDE`);
    await expect.poll(() => one.settings().recent_projects.map((p) => p.name)).toEqual([name]);
  }
});
