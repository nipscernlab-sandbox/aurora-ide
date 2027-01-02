// Grava em tests/ui/answers/ as respostas do motor simulado: abre o `aurora`
// do submódulo, faz os pedidos dos testes sobre um exemplo e guarda o que ele
// responde, com as pastas desta máquina trocadas por pastas fixas.
//
// Uso, com o motor compilado (docs/DEVELOPMENT.md, seção 1):
//   AURORA_TEST_BUNDLE=/caminho/do/toolchain npm run record:engine
//
// Rode de novo quando o submódulo mudar uma resposta (o teste diz qual) e
// confira o diff.

import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

const root = path.resolve(import.meta.dirname, '../..');
const exe = process.platform === 'win32' ? 'aurora.exe' : 'aurora';
const engine = path.resolve(process.env.AURORA_IDE_CLI ?? path.join(root, 'vendor/aurora/target/debug', exe));
const bundle = process.env.AURORA_TEST_BUNDLE;
if (!bundle) throw new Error('Diga onde estão as ferramentas em AURORA_TEST_BUNDLE');

const EXAMPLE = 'com_erro';
const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'aurora-ide-record-')));
const project = path.join(work, EXAMPLE);
// A placa precisa de um projeto que compila.
const BOARD_EXAMPLE = 'contador';
const boardProject = path.join(work, BOARD_EXAMPLE);
const FPGA = {
  board: 'de10-nano',
  top: 'contador',
  connect: { clk: 'FPGA_CLK1_50', rst: '!KEY[0]', en: 'SW[0]', 'q[3:0]': 'LED[3:0]' },
};
cpSync(path.join(root, 'vendor/aurora/examples', EXAMPLE), project, { recursive: true });

// As pastas da máquina e o nome de cada uma nos testes, da mais específica
// para a mais geral.
const config = path.join(work, 'config');
const places = [
  [config, '/home/user/.config'],
  [work, '/projects'],
  [path.resolve(bundle), '/opt/aurora/toolchain'],
  [homedir(), '/home/user'],
];

/** O mesmo valor, com as pastas fixas e `/` nos caminhos delas. */
function portable(value) {
  if (Array.isArray(value)) return value.map(portable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, portable(item)]));
  }
  if (typeof value !== 'string') return value;
  let text = value;
  for (const [from, to] of places) {
    for (const form of [from, from.replaceAll('\\', '/')]) text = text.replaceAll(form, to);
  }
  if (text === value) return text;
  return text.replace(/\/(?:projects|opt\/aurora|home\/user)[^\s"']*/g, (found) => found.replaceAll('\\', '/'));
}

const server = spawn(engine, ['serve', '--toolchain', bundle], {
  stdio: ['pipe', 'pipe', 'inherit'],
  // O que se liga aqui fica na pasta temporária, e não nas preferências de
  // quem grava.
  env: { ...process.env, APPDATA: config, XDG_CONFIG_HOME: config },
});
const waiting = new Map();
let notifications = [];
createInterface({ input: server.stdout }).on('line', (line) => {
  const message = JSON.parse(line);
  const reply = waiting.get(message.id);
  if (!reply) {
    notifications.push({ type: message.method, ...message.params });
    return;
  }
  waiting.delete(message.id);
  if (message.error) reply.reject(new Error(JSON.stringify(message.error)));
  else reply.resolve(message.result);
});

let last = 0;
function ask(method, params = {}) {
  const id = ++last;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}

const answers = path.join(import.meta.dirname, 'answers');
mkdirSync(answers, { recursive: true });
function save(name, value) {
  const text = `${JSON.stringify(portable(value), null, 2)}\n`;
  writeFileSync(path.join(answers, `${name}.json`), text);
  console.log(`${name}.json`);
}

try {
  await ask('initialize', { client: 'aurora-ide record' });
  const spf = path.join(project, `${EXAMPLE}.spf`);
  save('experimental.list', await ask('experimental.list'));
  save('project.status', await ask('project.status', { project: spf }));
  save('processor.defaults', await ask('processor.defaults'));
  const request = { flow: 'build' };
  const command = await ask('flow.command', { request, program: 'aurora-ide' });
  notifications = [];
  const options = { command, wave: 'none', report: false };
  const outcome = await ask('flow.run', { project: spf, request, options, output: true });
  save('flow.run', { notifications, outcome });

  cpSync(path.join(root, 'vendor/aurora/examples', BOARD_EXAMPLE), boardProject, { recursive: true });
  writeFileSync(path.join(boardProject, 'fpga.json'), JSON.stringify(FPGA));
  await ask('experimental.set', { feature: 'fpga', enabled: true });
  const board = { project: path.join(boardProject, `${BOARD_EXAMPLE}.spf`) };
  // Só a placa do projeto, que é a que os testes mostram.
  save('fpga.boards', (await ask('fpga.boards')).filter((b) => b.id === FPGA.board));
  for (const method of ['fpga.config', 'fpga.modules', 'fpga.top', 'fpga.check', 'fpga.status', 'vboard.layout']) {
    save(method, await ask(method, board));
  }
  await ask('shutdown');
} finally {
  server.stdin.end();
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
