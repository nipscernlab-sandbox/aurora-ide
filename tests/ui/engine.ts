// O motor simulado: responde no lugar do backend da IDE e do `aurora serve`,
// com um projeto na memória. É o único lugar com respostas inventadas.
//
// O que é do motor vem de `answers/`, gravado do motor de verdade
// (record.mjs), e é conferido contra os schemas dele a cada resposta. O que é
// da IDE (preferências, arquivos, janela) está aqui, com os tipos da
// interface.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { ExperimentalReport, Feature, FlowOutcome as EngineOutcome, GitStatus, UpdateReport } from '../../src/ipc/aurora-types';
import type {
  AgentEvent,
  AppInfo,
  AssistantInfo,
  DirEntry,
  FileStat,
  FlowOutcome,
  IpcError,
  JobMessage,
  ProjectSnapshot,
  RecentStatus,
  Settings,
  TextFile,
  ToolchainInfo,
} from '../../src/ipc/types';
import { checkNotification, checkResult } from './schemas';

/** O que uma chamada recebe: a resposta, com o que sai depois pelo canal, ou
 * o erro. */
export type Reply = { value: unknown; messages?: unknown[] } | { error: IpcError };

type Args = Record<string, any>;

const answer = <T>(name: string): T =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, 'answers', `${name}.json`), 'utf8')) as T;

const EXAMPLES = path.resolve(import.meta.dirname, '../../vendor/aurora/examples');

/** O projeto dos testes: um dos exemplos do motor, com um erro no C±. */
export const PROJECT = '/projects/com_erro';

const SETTINGS: Settings = {
  language: 'en',
  theme: 'boreal',
  theme_mode: 'dark',
  look: 'classic',
  toolchain_dir: null,
  compiler_dir: null,
  quartus_dir: null,
  learn_dir: null,
  aurora_path: null,
  simulator: 'icarus',
  open_wave_after_sim: true,
  wave_viewer: 'tab',
  sim_timeout_s: null,
  verbose: false,
  restore_last_project: false,
  check_updates: false,
  terminal_shell: 'powershell',
  editor: { font_size: 13, tab_size: 4, word_wrap: false, minimap: true, auto_save: false, vim_mode: false },
  zen: { fullscreen: true, center_layout: true, show_tabs: false, hide_line_numbers: false },
  layouts: { active: 'default', saved: [] },
  tour_done: true,
  assistant_claude: null,
  assistant_aurora: null,
  assistant_model: null,
  assistant_allow_edits: false,
  recent_projects: [{ spf: `${PROJECT}/com_erro.spf`, name: 'com_erro', opened_at_ms: 1 }],
};

const INFO: AppInfo = {
  name: 'AURORA IDE',
  version: '0.0.0',
  os: 'linux-x86_64',
  aurora_platform: 'linux-x64',
  config_dir: '/home/user/.config/aurora-ide',
  tauri_version: '2.0.0',
  webview_version: null,
  debug: false,
};

const TOOLCHAIN: ToolchainInfo = {
  found: true,
  error: null,
  origin: 'installation',
  root: '/opt/aurora/toolchain',
  bundle: '2026-01-01',
  platform: 'linux-x64',
  components: [],
  not_installed: ['verilator', 'yosys'],
  tools: [],
  system_compiler: null,
  compiler_error: null,
  quartus: null,
  quartus_error: null,
  aurora_cli: '/opt/aurora/bin/aurora',
  surfer_web: null,
};

const UPDATES: UpdateReport = {
  aurora: { installed: '1.0.0', latest: '1.0.0', newer: false },
  bundle: { installed: '2026-01-01', latest: '2026-01-01', newer: false },
  components: [],
  prefix: null,
  action: 'checked',
  method: null,
  changes: null,
};

/** Da janela: o que só muda a moldura, que o navegador não tem. */
const WINDOW: Record<string, unknown> = {
  'plugin:window|set_decorations': null,
  'plugin:window|set_title': null,
  'plugin:window|show': null,
  'plugin:window|is_maximized': false,
  'plugin:window|is_fullscreen': false,
  'plugin:window|set_fullscreen': null,
  'plugin:window|minimize': null,
  'plugin:window|toggle_maximize': null,
  'plugin:window|close': null,
  'plugin:window|destroy': null,
  'plugin:webview|set_webview_zoom': null,
  'plugin:opener|open_url': null,
  'plugin:opener|reveal_item_in_dir': null,
  splash_close: null,
  // O roteiro de fumaça da build de desenvolvimento: nenhum.
  dev_smoke_script: null,
};

/** Um repositório com um arquivo mudado. */
const GIT: GitStatus = {
  version: '2.50.0',
  repository: {
    top: PROJECT,
    git_dir: `${PROJECT}/.git`,
    prefix: '',
    branch: { name: 'main', commit: 'a1b2c3d', upstream: null, ahead: 0, behind: 0, remote: null },
    files: [{ path: 'conta/conta.cmm', original: null, change: 'modified', staged: false, unstaged: true, in_project: true }],
    truncated: false,
    identity: { name: 'Ana', email: 'ana@example.com' },
    remotes: [],
    operation: null,
  },
};

const ASSISTANT: AssistantInfo = { claude: '/usr/bin/claude', version: '2.0.0', aurora: '/opt/aurora/bin/aurora', project: null };

/** A resposta do assistente a qualquer mensagem. */
export const ASSISTANT_ANSWER = 'The counter has 4 bits.';
const CONVERSATION: AgentEvent[] = [
  { type: 'ready', session_id: 's1', model: 'simulated', tools: [], aurora_connected: true },
  { type: 'text', text: ASSISTANT_ANSWER },
  {
    type: 'done',
    is_error: false,
    text: ASSISTANT_ANSWER,
    cost_usd: null,
    duration_ms: 1,
    turns: 1,
    session_id: 's1',
    input_tokens: null,
    output_tokens: null,
  },
];

/** Os métodos do motor com resposta gravada (record.mjs). */
const RECORDED = new Set([
  'project.status',
  'processor.defaults',
  'experimental.list',
  'fpga.boards',
  'fpga.config',
  'fpga.modules',
  'fpga.top',
  'fpga.check',
  'fpga.status',
  'vboard.layout',
]);

/** Os que dependem da máquina: o cabo ligado, o git e a conta. */
const MACHINE: Record<string, unknown> = { 'fpga.cables': [], 'git.status': GIT, 'github.account': null };

export class Engine {
  /** Os arquivos do projeto, pelo caminho. */
  readonly files = new Map<string, { content: string; modified: number }>();
  /** As pastas vazias, criadas pela interface. */
  readonly folders = new Set<string>();
  /** O que o motor não soube responder, ou respondeu fora do schema. */
  readonly problems: string[] = [];
  /** Os erros que a interface mandou para o log do backend. */
  readonly errors: string[] = [];

  /** O que a interface pediu à janela e ao sistema, na ordem. */
  readonly desktop: { command: string; args: Args }[] = [];
  /** Quantas vezes a interface procurou versão nova. */
  updateChecks = 0;
  /** Os componentes que a interface mandou instalar. */
  readonly installed: string[] = [];
  /** Os fluxos da placa pedidos, na ordem. */
  readonly boardFlows: string[] = [];
  /** O fluxo da placa que falha; `null`, nenhum. */
  failingFlow: string | null = null;
  /** As mensagens mandadas ao assistente. */
  readonly asks: string[] = [];
  /** O que a pessoa escolhe no próximo diálogo de arquivo; `null` cancela. */
  chosen: string | null = null;

  /** Os recursos experimentais ligados. Mudados pelo teste, valem quando a
   * página recarrega. */
  readonly features = new Set<Feature>();
  /** As preferências. Mudadas pelo teste, valem quando a página recarrega. */
  settings = structuredClone(SETTINGS);
  private clock = 1000;

  constructor() {
    const example = path.join(EXAMPLES, path.basename(PROJECT));
    for (const entry of readdirSync(example, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const real = path.join(entry.parentPath, entry.name);
      const name = path.relative(example, real).replaceAll('\\', '/');
      // O git do Windows pode ter trocado o fim de linha.
      const content = readFileSync(real, 'utf8').replaceAll('\r\n', '\n');
      this.files.set(`${PROJECT}/${name}`, { content, modified: this.clock });
    }
  }

  reply(command: string, args: Args): Reply {
    if (command.startsWith('plugin:')) this.desktop.push({ command, args });
    if (command === 'plugin:dialog|open') return { value: this.chosen };
    if (command in WINDOW) return { value: WINDOW[command] };
    if (command in this.commands) return this.commands[command](args);
    if (command === 'aurora_call') return this.method(args.method);
    return this.unknown(command);
  }

  private unknown(what: string): Reply {
    this.problems.push(`O motor simulado não responde ${what}`);
    return { error: { code: 'not_simulated', message: `${what} is not simulated` } };
  }

  /** Um método do protocolo, com a resposta gravada. */
  private method(name: string): Reply {
    if (!RECORDED.has(name) && !(name in MACHINE)) return this.unknown(name);
    const value = name in MACHINE ? MACHINE[name] : answer<unknown>(name);
    if (name === 'experimental.list') {
      for (const c of (value as ExperimentalReport).components) c.enabled = this.features.has(c.feature);
    }
    this.problems.push(...checkResult(name, value));
    return { value };
  }

  /** Compilar para a placa ou gravar nela: sem o Quartus, só o resultado,
   * nos campos do de verdade. */
  private boardFlow(flow: string): Reply {
    this.boardFlows.push(flow);
    const succeeded = flow !== this.failingFlow;
    const outcome: EngineOutcome = {
      ...answer<{ outcome: EngineOutcome }>('flow.run').outcome,
      flow,
      command: `aurora-ide ${flow}`,
      status: succeeded ? 'succeeded' : 'failed',
      succeeded,
      builds: [],
    };
    this.problems.push(...checkResult('flow.run', outcome));
    const finished = { ...outcome, wave_tab: null } as unknown as FlowOutcome;
    return {
      value: 1,
      messages: [
        { type: 'started', job: 1, command: outcome.command },
        { type: 'finished', outcome: finished },
      ] satisfies JobMessage[],
    };
  }

  private missing(file: string): Reply {
    return { error: { code: 'io', message: `${file}: not found` } };
  }

  private folder(dir: string): DirEntry[] {
    const entries = new Map<string, DirEntry>();
    for (const file of this.files.keys()) {
      if (!file.startsWith(`${dir}/`)) continue;
      const [name, ...rest] = file.slice(dir.length + 1).split('/');
      entries.set(name, {
        name,
        path: `${dir}/${name}`,
        is_dir: rest.length > 0,
        hidden: name.startsWith('.'),
        testbench_name: false,
      });
    }
    for (const made of this.folders) {
      const name = made.slice(dir.length + 1);
      if (path.posix.dirname(made) !== dir || entries.has(name)) continue;
      entries.set(name, { name, path: made, is_dir: true, hidden: false, testbench_name: false });
    }
    return [...entries.values()];
  }

  /** Os pedidos de um comando da janela ou do sistema. */
  asked(command: string): Args[] {
    return this.desktop.filter((call) => call.command === command).map((call) => call.args);
  }

  /** Os comandos da IDE (docs/IPC.md). */
  private readonly commands: Record<string, (args: Args) => Reply> = {
    app_info: () => ({ value: INFO }),
    toolchain_info: () => ({ value: TOOLCHAIN }),
    settings_get: () => ({ value: this.settings }),
    settings_set: ({ settings }) => ({ value: (this.settings = settings) }),
    project_default_parent: () => ({ value: '/projects' }),
    recent_projects: () => ({
      value: this.settings.recent_projects.map((p): RecentStatus => ({ ...p, exists: this.files.has(p.spf) })),
    }),
    log_frontend: ({ level, message }) => {
      if (level === 'error') this.errors.push(message);
      return { value: null };
    },

    project_open: ({ path: spf }) => {
      if (!this.files.has(spf)) return this.missing(spf);
      const value = answer<ProjectSnapshot>('project.status');
      this.problems.push(...checkResult('project.status', value));
      return { value };
    },
    project_close: () => ({ value: null }),

    fs_read_dir: ({ path: dir }) => ({ value: this.folder(dir) }),
    fs_list_files: () => ({ value: [...this.files.keys()] }),
    fs_stat: ({ path: file }) => {
      const found = this.files.get(file);
      if (found) {
        const stat: FileStat = { is_dir: false, modified_ms: found.modified, size: found.content.length };
        return { value: stat };
      }
      const stat: FileStat | null = this.folder(file).length > 0 ? { is_dir: true, modified_ms: 1, size: 0 } : null;
      return { value: stat };
    },
    fs_read_text: ({ path: file }) => {
      const found = this.files.get(file);
      if (!found) return this.missing(file);
      const text: TextFile = {
        path: file,
        content: found.content,
        modified_ms: found.modified,
        binary: false,
        too_large: false,
        encoding: 'utf-8',
      };
      return { value: text };
    },
    fs_write_text: ({ path: file, content, expectedModifiedMs }) => {
      const found = this.files.get(file);
      if (expectedModifiedMs !== null && found && found.modified !== expectedModifiedMs) {
        return { error: { code: 'conflict', message: `${file} changed on disk` } };
      }
      this.files.set(file, { content, modified: ++this.clock });
      return { value: this.clock };
    },

    fs_create_file: ({ path: file, content }) => {
      if (this.files.has(file)) return { error: { code: 'exists', message: `${file} already exists` } };
      this.files.set(file, { content: content ?? '', modified: ++this.clock });
      return { value: null };
    },
    fs_create_dir: ({ path: dir }) => {
      if (this.folders.has(dir) || this.folder(dir).length > 0) {
        return { error: { code: 'exists', message: `${dir} already exists` } };
      }
      this.folders.add(dir);
      return { value: null };
    },
    fs_trash: ({ path: target }) => {
      const gone = [...this.files.keys()].filter((file) => file === target || file.startsWith(`${target}/`));
      if (gone.length === 0) return this.missing(target);
      for (const file of gone) this.files.delete(file);
      return { value: null };
    },

    // O shell: um terminal que abre e fica quieto.
    terminal_spawn: () => ({ value: 1 }),
    terminal_resize: () => ({ value: null }),

    aurora_update_check: () => {
      this.updateChecks += 1;
      return { value: UPDATES };
    },
    aurora_install: ({ components }) => {
      this.installed.push(...components);
      const outcome = { status: 'completed', succeeded: true, exit_code: 0, duration_ms: 1, result: null };
      return { value: 2, messages: [{ type: 'finished', outcome }] };
    },

    assistant_info: () => ({ value: ASSISTANT }),
    assistant_start: () => ({ value: 3, messages: CONVERSATION }),
    assistant_send: ({ text }) => {
      this.asks.push(text);
      return { value: null };
    },

    /** A compilação gravada, que falha no `conta.cmm` e no `filtro.cpp`. */
    flow_start: ({ request }) => {
      if (request.flow === 'fpga_build' || request.flow === 'fpga_program') return this.boardFlow(request.flow);
      if (request.flow !== 'build') return this.unknown(`o fluxo ${request.flow}`);
      const { notifications, outcome } = answer<{
        notifications: { type: string; id?: number }[];
        outcome: EngineOutcome;
      }>('flow.run');
      this.problems.push(...checkResult('flow.run', outcome));
      const messages = notifications.map(({ id: _, ...message }) => {
        this.problems.push(...checkNotification(message));
        return message as JobMessage;
      });
      // A aba da onda é da IDE, que a acrescenta ao resultado (flows.rs).
      const finished = { ...outcome, wave_tab: null } as unknown as FlowOutcome;
      return {
        value: 1,
        messages: [
          { type: 'started', job: 1, command: outcome.command },
          ...messages,
          { type: 'finished', outcome: finished },
        ] satisfies JobMessage[],
      };
    },
  };
}
