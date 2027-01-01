// Confere que só `src/ipc` fala com o Tauri: o resto da interface usa
// `src/ipc/api.ts` (os comandos da IDE) e `src/ipc/desktop.ts` (a janela, os
// diálogos e os links). Um repasse direto (`export ... from '@tauri-apps/...'`)
// também não vale: ele levaria o Tauri para fora com outro nome.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(import.meta.dirname, '../src');
const TAURI = /@tauri-apps\/|__TAURI|tauri:\/\//;
const REEXPORT = /\bexport\s[^;]*?\bfrom\s*['"]@tauri-apps\//g;

const problems = [];
let checked = 0;
for (const entry of readdirSync(SRC, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !/\.[cm]?[jt]sx?$/.test(entry.name)) continue;
  const file = path.join(entry.parentPath, entry.name);
  const name = path.relative(SRC, file).replaceAll('\\', '/');
  const text = readFileSync(file, 'utf8');
  checked += 1;
  if (name.startsWith('ipc/')) {
    for (const match of text.matchAll(REEXPORT)) {
      problems.push(`src/${name}:${text.slice(0, match.index).split('\n').length}: repassa o Tauri`);
    }
    continue;
  }
  text.split('\n').forEach((line, index) => {
    if (TAURI.test(line)) problems.push(`src/${name}:${index + 1}: ${line.trim()}`);
  });
}

if (checked === 0) problems.push(`nenhum arquivo em ${SRC}`);
if (problems.length > 0) {
  console.error('O Tauri só entra por src/ipc (api.ts e desktop.ts):\n');
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(`${checked} arquivos: só src/ipc fala com o Tauri`);
