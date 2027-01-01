// Confere que tests/actions-without-test.json, a lista das ações sem teste, só
// diminui: nada nela que não estivesse na versão de antes.
//
//   node scripts/check-action-exceptions.mjs origin/main

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const LIST = 'tests/actions-without-test.json';
const ROOT = path.resolve(import.meta.dirname, '..');
const before = process.argv[2];
if (!before) {
  console.error('Uso: node scripts/check-action-exceptions.mjs <versão de antes>');
  process.exit(2);
}

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
// Uma versão que não existe para aqui, com o erro do git.
git('rev-parse', '--verify', '--quiet', `${before}^{commit}`);

const now = JSON.parse(readFileSync(path.join(ROOT, LIST), 'utf8'));
if (git('ls-tree', '--name-only', before, '--', LIST).trim() === '') {
  console.log(`${now.length} ações sem teste; a lista não existia em ${before}`);
} else {
  const old = JSON.parse(git('show', `${before}:${LIST}`));
  const added = now.filter((id) => !old.includes(id));
  if (added.length > 0) {
    console.error(`Uma ação nova chega com o teste dela. Estas entraram em ${LIST}:\n`);
    for (const id of added) console.error(`  ${id}`);
    process.exit(1);
  }
  console.log(`${now.length} ações sem teste; eram ${old.length}`);
}
