// O terminal da IDE, com o PowerShell de verdade. Só comandos dele e programas
// que vêm com o Windows.

import { execFileSync } from 'node:child_process';

import { expect, test, type Ide } from './ide';

/** A tela do terminal sem os espaços: uma linha longa continua na de baixo. */
const screen = (ide: Ide) => async () =>
  (await ide.page.locator('.shell-terminal .xterm-rows').innerText()).replace(/\s/g, '');

test.describe('com um projeto aberto', () => {
  test.use({ example: 'contador' });

  test.beforeEach(async ({ ide }) => {
    await ide.page.getByRole('tab', { name: 'Terminal' }).click();
    await expect.poll(screen(ide), { timeout: 30_000 }).toContain('projetos\\contador>');
    await ide.page.locator('.shell-terminal').click();
  });

  test('o terminal abre na pasta do projeto, roda um programa e muda de pasta', async ({ ide }) => {
    const { keyboard } = ide.page;
    await keyboard.type('cmd /c echo sistema:%OS%');
    await keyboard.press('Enter');
    await expect.poll(screen(ide)).toContain('sistema:Windows_NT');

    await keyboard.type('cd rtl');
    await keyboard.press('Enter');
    await expect.poll(screen(ide)).toContain('contador\\rtl>');
    await keyboard.type('(Get-ChildItem).Count * 21');
    await keyboard.press('Enter');
    await expect.poll(screen(ide)).toContain('*2142PS');
  });

  test('Ctrl+V cola no terminal', async ({ ide }) => {
    test.skip(!process.env.CI, 'Trocaria a área de transferência de quem usa a máquina');
    execFileSync('clip', { input: 'echo colado' });
    await ide.page.keyboard.press('Control+V');
    await expect.poll(screen(ide)).toContain('contador>echocolado');
  });
});
