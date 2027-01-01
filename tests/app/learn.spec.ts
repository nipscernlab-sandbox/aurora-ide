// Os exercícios do aurora learn, com a trilha instalada e a correção do motor.

import { existsSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from './ide';

test('resolve um exercício e passa ao próximo', { tag: ['@viewLearn', '@learnCheck', '@learnHint', '@learnWave', '@learnNext'] }, async ({ ide }) => {
  const { page } = ide;
  await ide.command('Exercises');
  const asked = await ide.answerDialog('open', ide.projects, () =>
    page.getByRole('button', { name: 'Create the exercise folder...' }).click(),
  );
  expect(asked.directory).toBe(true);

  const root = path.join(ide.projects, 'aurora-learn');
  const exercise = page.locator('.learn-view');
  await expect(exercise).toContainText('exercise 1 of', { timeout: 30_000 });
  await expect(page.getByRole('tab', { name: 'um.v' })).toBeVisible();

  // Uma dica por vez.
  await expect(exercise.locator('.learn-hint')).toHaveCount(0);
  await ide.command('Show a hint for the exercise');
  await expect(exercise.locator('.learn-hint')).toHaveCount(1);

  // O ponto de partida não liga a saída: está errado, e não há próximo.
  await ide.command('Check the exercise');
  await expect(exercise.locator('.learn-result__headline')).toContainText(/Wrong in \d+ of \d+ samples\./, { timeout: 60_000 });
  await expect(exercise.getByRole('button', { name: 'Next' })).toHaveCount(0);

  await ide.command('Open the exercise waveform');
  await expect(page.frameLocator('.wave-view__frame').locator('canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.wave-view__veil')).toBeHidden();
  // A onda abre por cima do enunciado.
  await page.getByRole('tab', { name: /^Exercise\b/ }).click();

  await ide.write("module um(output saida); assign saida = 1'b1; endmodule");
  await ide.command('Check the exercise');
  await expect(exercise.locator('.learn-result__headline')).toHaveText('Solved.', { timeout: 60_000 });
  expect(existsSync(path.join(root, 'solutions'))).toBe(true);

  // A lista é relida logo depois do veredito, e só então há próximo.
  await expect(exercise.getByRole('button', { name: 'Next' })).toBeVisible();
  await ide.command('Next exercise');
  await expect(exercise).toContainText('exercise 2 of');
  await expect(page.getByRole('tab', { name: 'fio.v' })).toBeVisible();
});
