// Abre a interface sem o Tauri: cada chamada dela vai para o motor simulado
// (engine.ts), que roda no processo do teste.

import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';

import type { Reply } from './engine';

declare global {
  interface Window {
    simulatedEngine(command: string, args: Record<string, unknown>): Promise<Reply>;
    /** Avisa o teste de que a interface rodou uma ação. */
    actionRan(id: string): Promise<void>;
    /** Os ids de todas as ações, para actions.spec.ts. */
    actionIds: string[];
    __TAURI_INTERNALS__: {
      runCallback(id: number, data: unknown): void;
      invoke(command: string, args?: unknown): Promise<unknown>;
    };
  }
}

Object.assign(globalThis, { isTauri: true });
mockWindows('main');
mockIPC(
  async (command, payload) => {
    // Como no Tauri, um canal vai como texto: `__CHANNEL__:<id>`.
    const args = JSON.parse(JSON.stringify(payload ?? {})) as Record<string, unknown>;
    const reply = await window.simulatedEngine(command, args);
    if ('error' in reply) throw reply.error;
    const channel = Number(String(args.channel).replace('__CHANNEL__:', ''));
    // As mensagens saem depois da resposta, na ordem.
    setTimeout(() => {
      reply.messages?.forEach((message, index) => window.__TAURI_INTERNALS__.runCallback(channel, { message, index }));
    });
    return reply.value;
  },
  { shouldMockEvents: true },
);

const { ACTIONS } = await import('../../src/actions');
window.actionIds = ACTIONS.map((action) => action.id);
for (const action of ACTIONS) {
  const { run } = action;
  action.run = () => {
    void window.actionRan(action.id);
    return run();
  };
}

await import('../../src/main');
