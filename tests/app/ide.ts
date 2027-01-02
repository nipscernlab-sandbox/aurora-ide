// Abre a IDE compilada para um teste e a fecha no fim. Cada teste tem a sua
// pasta, com as preferências, os dados da WebView e os projetos: nada de quem
// usa a máquina é lido nem mudado.

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import path from 'node:path';

import { chromium, expect, test as base, type Browser, type Page, type TestInfo } from '@playwright/test';

import type { Settings } from '../../src/ipc/types';

const ROOT = path.resolve(import.meta.dirname, '../..');
const EXE = path.resolve(ROOT, process.env.AURORA_IDE_EXE ?? 'src-tauri/target/debug/aurora-ide.exe');
const EXAMPLES = path.join(ROOT, 'vendor/aurora/examples');

export interface Ide {
  page: Page;
  /** As preferências como estão no disco. */
  settings(): Settings;
  /** A pasta onde o teste cria os projetos. */
  projects: string;
  /** Roda uma ação pela paleta de comandos, pelo nome que a pessoa lê. */
  command(name: string): Promise<void>;
  /** Troca o texto do editor ativo. */
  write(text: string): Promise<void>;
  /** Faz `action`, que abre um diálogo de arquivo do sistema, e responde a ele
   * com `chosen` (`null` cancela; uma lista, quando ele aceita vários). O diálogo não chega a abrir. Devolve o que
   * a IDE pediu a ele. */
  answerDialog(kind: 'open' | 'save', chosen: string | string[] | null, action: () => Promise<void>): Promise<DialogOptions>;
  /** Espera a operação `flow` terminar bem, pela barra de status. */
  succeeded(flow: string): Promise<void>;
  /** Muda o tamanho da janela de verdade pelo Windows, em pixels CSS. O mínimo
   * da janela não vale aqui: o Windows só o aplica a quem arrasta a borda. */
  resize(width: number, height: number): Promise<void>;
  /** A IDE saiu sozinha. */
  closed(): Promise<void>;
  /** Abre de novo a IDE que acabou de sair, com as mesmas pastas. A `page`
   * passa a ser a da janela nova. */
  reopen(): Promise<void>;
}

/** O que a IDE pede a um diálogo de arquivo (os campos do plugin do Tauri). */
export interface DialogOptions {
  directory?: boolean;
  multiple?: boolean;
  defaultPath?: string;
  filters?: { name: string; extensions: string[] }[];
}

async function until<T>(what: string, ms: number, probe: () => T | undefined | Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Passaram ${ms} ms esperando ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** A porta que a WebView escreveu em `file`, ou nada enquanto ela não acabou
 * de escrever: o arquivo ainda não existe, está preso por ela (EBUSY) ou só
 * tem a primeira das duas linhas, e a porta pode estar pela metade. */
function debugPort(file: string): string | undefined {
  try {
    const [port, target] = readFileSync(file, 'utf8').split('\n');
    return target ? port.trim() : undefined;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'EBUSY') return undefined;
    throw error;
  }
}

const running = (ide?: ChildProcess) => !!ide && ide.exitCode === null && ide.signalCode === null;

/** Copia um projeto de `vendor/aurora/examples` para `projects`; devolve o .spf. */
export async function copyExample(example: string, projects: string): Promise<string> {
  // O cpSync do Node 22 erra o nome de uma pasta com acento no Windows.
  await cp(path.join(EXAMPLES, example), path.join(projects, example), { recursive: true });
  return path.join(projects, example, `${example}.spf`);
}

export const test = base.extend<{ example: string | null; ide: Ide; secondIde: Ide }>({
  /** Um projeto de `vendor/aurora/examples` que já abre com a IDE. */
  example: [null, { option: true }],
  ide: async ({ example }, use, testInfo) => openIde('ide', example, use, testInfo),
  /** Outra IDE, aberta ao mesmo tempo, com as pastas dela. */
  secondIde: async ({}, use, testInfo) => openIde('ide-2', null, use, testInfo),
});

async function openIde(
  name: string,
  example: string | null,
  use: (ide: Ide) => Promise<void>,
  testInfo: TestInfo,
): Promise<void> {
  if (!existsSync(EXE)) throw new Error(`Compile a IDE antes: ${EXE} não existe`);
  const home = testInfo.outputPath(name);
  const config = path.join(home, 'config');
  const webview = path.join(home, 'webview');
  const projects = path.join(home, 'projetos');
  for (const dir of [config, webview, projects]) mkdirSync(dir, { recursive: true });

  const recent = [];
  if (example) {
    recent.push({ spf: await copyExample(example, projects), name: example, opened_at_ms: 1 });
  }
  writeFileSync(
    path.join(config, 'settings.json'),
    JSON.stringify({
      language: 'en',
      tour_done: true,
      check_updates: false,
      restore_last_project: example !== null,
      recent_projects: recent,
    }),
  );

  const bundle = process.env.AURORA_TEST_BUNDLE;
  const portFile = path.join(webview, 'EBWebView', 'DevToolsActivePort');
  let log = '';
  let child!: ChildProcess;
  let browser: Browser | undefined;

  /** Inicia a IDE e devolve a janela principal, já desenhada. */
  const launch = async (): Promise<Page> => {
    const started = spawn(EXE, [], {
      cwd: home,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ...(bundle ? { AURORA_TOOLCHAIN: bundle } : {}),
        AURORA_IDE_CONFIG_DIR: config,
        WEBVIEW2_USER_DATA_FOLDER: webview,
        // Porta 0: a WebView escolhe uma livre e a escreve em
        // DevToolsActivePort.
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=0',
      },
    });
    child = started;
    for (const stream of [started.stdout, started.stderr]) stream.on('data', (data) => (log += data));

    const port = await until('a porta da WebView', 30_000, () => {
      if (!running(started)) throw new Error(`A IDE saiu ao abrir (código ${started.exitCode})`);
      return debugPort(portFile);
    });
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const context = browser.contexts()[0];

    // A IDE está pronta quando a interface está desenhada e o splash fechou.
    // Só o splash não basta: por um instante a janela principal existe e
    // ele ainda não.
    const page = await until('a janela principal', 30_000, async () => {
      const pages = context.pages();
      if (pages.some((p) => p.url().includes('splash.html'))) return undefined;
      const main = pages.find((p) => p.url().startsWith('http'));
      return main && (await main.locator('.statusbar').count()) > 0 ? main : undefined;
    });

    // Só agora: com a janela ainda carregando, ligar a gravação pode travar.
    await context.tracing.start({ screenshots: true, snapshots: true });
    // Um elemento que não aparece falha logo, com o nome dele no erro.
    page.setDefaultTimeout(15_000);
    return page;
  };

  try {
    const page = await launch();
    const ide: Ide = {
      page,
      projects,
      settings: () => JSON.parse(readFileSync(path.join(config, 'settings.json'), 'utf8')) as Settings,
      command: async (name) => {
        await ide.page.keyboard.press('Control+Shift+P');
        const palette = ide.page.getByRole('dialog');
        await palette.getByRole('textbox').fill(name);
        await palette.getByRole('button').filter({ has: ide.page.getByText(name, { exact: true }) }).click();
      },
      write: async (text) => {
        await ide.page.locator('.monaco-editor .view-lines').first().click();
        await ide.page.keyboard.press('Control+A');
        await ide.page.keyboard.insertText(text);
      },
      answerDialog: async (kind, chosen, action) => {
        // Um diálogo do sistema fica fora do alcance do Playwright. Mas a
        // interface pede cada comando ao Tauri com o `fetch` da página
        // (`ipc-protocol.js`, no crate `tauri`), e o teste responde a esse
        // pedido no lugar dele. O `route` do Playwright não serve: a WebView2
        // entrega o pedido ao programa antes de ele o ver. O resto da IDE é o
        // de verdade, e ela não tem nenhum caminho só para os testes.
        const dialog = await ide.page.evaluateHandle(
          ([command, answer]) => {
            const real = window.fetch;
            const state = { asked: undefined as DialogOptions | undefined, restore: () => void (window.fetch = real) };
            window.fetch = async (input, init) => {
              if (!String(input).endsWith(`/${encodeURIComponent(command)}`)) return real(input, init);
              state.restore();
              state.asked = (JSON.parse(String(init?.body)) as { options: DialogOptions }).options;
              return new Response(JSON.stringify(answer), {
                headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' },
              });
            };
            return state;
          },
          [`plugin:dialog|${kind}`, chosen] as const,
        );
        try {
          await action();
          return await until(`o diálogo ${kind}`, 15_000, () => dialog.evaluate((state) => state.asked));
        } finally {
          await dialog.evaluate((state) => state.restore());
          await dialog.dispose();
        }
      },
      succeeded: async (flow) => {
        const last = ide.page.locator('.statusbar').getByText(/^Last: /);
        await expect(last).toContainText(`Last: ${flow} ok`, { timeout: 60_000 });
      },
      resize: async (width, height) => {
        const scale = await ide.page.evaluate(() => devicePixelRatio);
        // 0x16 é SWP_NOMOVE, SWP_NOZORDER e SWP_NOACTIVATE.
        const script = `
          $type = Add-Type -PassThru -Name Window -Namespace Test -MemberDefinition '
            [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
            [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr w, IntPtr after, int x, int y, int cx, int cy, uint flags);'
          [void]$type::SetProcessDPIAware()
          $window = (Get-Process -Id ${child.pid}).MainWindowHandle
          if (-not $type::SetWindowPos($window, 0, 0, 0, ${Math.round(width * scale)}, ${Math.round(height * scale)}, 0x16)) { exit 1 }`;
        execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'pipe' });
      },
      closed: async () => {
        await until('a IDE sair', 15_000, () => (running(child) ? undefined : true));
      },
      reopen: async () => {
        await ide.closed();
        // A WebView sai um pouco depois da IDE. Abrir antes disso usaria a
        // dela, e a porta do arquivo seria a antiga.
        await until('a WebView sair', 15_000, () => (browser?.isConnected() ? undefined : true));
        rmSync(portFile, { force: true, maxRetries: 50, retryDelay: 100 });
        ide.page = await launch();
      },
    };
    await use(ide);
  } finally {
    const failed = testInfo.status !== testInfo.expectedStatus;
    if (browser && running(child)) {
      const trace = failed ? testInfo.outputPath(name, 'trace.zip') : undefined;
      await browser.contexts()[0]?.tracing.stop({ path: trace }).catch(() => undefined);
      if (trace && existsSync(trace)) await testInfo.attach(`trace-${name}`, { path: trace });
    }
    if (failed) await testInfo.attach(`${name}.log`, { body: log, contentType: 'text/plain' });
    await browser?.close().catch(() => undefined);
    // Só o processo aberto aqui, com o que ele iniciou.
    if (running(child)) {
      try {
        execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {
        // Já tinha saído.
      }
    }
  }
}

export { expect };
