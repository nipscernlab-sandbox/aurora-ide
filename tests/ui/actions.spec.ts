// Toda ação da IDE (`ACTIONS`, em src/actions.ts) tem um teste. Um teste diz
// quais ações confere com uma tag por ação: `{ tag: '@save' }`. As que ainda
// não têm teste estão em tests/actions-without-test.json, e essa lista só
// diminui (scripts/check-action-exceptions.mjs).

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import type { JSONReport, JSONReportSuite } from '@playwright/test/reporter';

import { expect, test } from './interface';

const ROOT = path.resolve(import.meta.dirname, '../..');
const PLAYWRIGHT = createRequire(import.meta.url).resolve('@playwright/test/cli');

/** As tags dos testes de uma configuração, sem os rodar. Um `test.skip` ou um
 * `test.fixme` não conta: o teste não roda em lugar nenhum. */
function tags(config: string): string[] {
  const report = JSON.parse(
    execFileSync(process.execPath, [PLAYWRIGHT, 'test', '--list', '--reporter=json', '-c', config], {
      cwd: ROOT,
      encoding: 'utf8',
    }),
  ) as JSONReport;
  const inSuite = (suite: JSONReportSuite): string[] => [
    ...suite.specs
      .filter((spec) => spec.tests.some((t) => t.expectedStatus !== 'skipped'))
      .flatMap((spec) => spec.tags.map((tag) => tag.replace(/^@/, ''))),
    ...(suite.suites ?? []).flatMap(inSuite),
  ];
  return report.suites.flatMap(inSuite);
}

test('toda ação tem um teste, ou está na lista das que faltam', async ({ page }) => {
  await expect(page.locator('.statusbar')).toBeVisible();
  const actions = new Set(await page.evaluate(() => window.actionIds));
  const tested = new Set([...tags('playwright.config.ts'), ...tags('playwright.ui.config.ts')]);
  const missing = new Set(
    JSON.parse(readFileSync(path.join(ROOT, 'tests/actions-without-test.json'), 'utf8')) as string[],
  );

  expect({
    'sem teste: escreva um, com a tag dela': [...actions].filter((id) => !tested.has(id) && !missing.has(id)),
    'já com teste: tire de tests/actions-without-test.json': [...missing].filter((id) => tested.has(id)),
    'na lista, mas não existe: tire de tests/actions-without-test.json': [...missing].filter((id) => !actions.has(id)),
    'tag de um teste sem ação com esse id': [...tested].filter((id) => !actions.has(id)),
  }).toEqual({
    'sem teste: escreva um, com a tag dela': [],
    'já com teste: tire de tests/actions-without-test.json': [],
    'na lista, mas não existe: tire de tests/actions-without-test.json': [],
    'tag de um teste sem ação com esse id': [],
  });
});
