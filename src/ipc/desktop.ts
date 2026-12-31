// A janela e o sistema: o que a interface pede ao Tauri fora dos comandos da
// IDE (api.ts). Só `src/ipc` importa o Tauri (scripts/check-tauri-layer.mjs);
// o resto da interface usa estas funções, que não mostram os tipos dele.
//
// Fora do Tauri (o Vite no navegador), cada função assíncrona rejeita.

import { isTauri } from '@tauri-apps/api/core';
import { emitTo } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open, save } from '@tauri-apps/plugin-dialog';
import * as opener from '@tauri-apps/plugin-opener';

/** Para de ouvir um evento. */
export type Unlisten = () => void;

/** Um ponto da janela, em pixels físicos. */
export interface Point {
  x: number;
  y: number;
}

/** Um tipo de arquivo num diálogo; as extensões, sem o ponto. */
export interface FileFilter {
  name: string;
  extensions: string[];
}

/** Arquivos do sistema arrastados sobre a janela. */
export type FileDrag =
  | { type: 'over'; position: Point }
  | { type: 'leave' }
  | { type: 'drop'; paths: string[]; position: Point };

/** A interface está na janela da IDE, e não num navegador. */
export const isDesktop = (): boolean => isTauri();

/** A janela da IDE. */
export const appWindow = {
  show: async () => getCurrentWindow().show(),
  minimize: async () => getCurrentWindow().minimize(),
  toggleMaximize: async () => getCurrentWindow().toggleMaximize(),
  /** Pede para fechar, como o botão do sistema: passa pelo `onCloseRequested`. */
  close: async () => getCurrentWindow().close(),
  setTitle: async (title: string) => getCurrentWindow().setTitle(title),
  /** Tira a moldura do sistema. */
  removeFrame: async () => getCurrentWindow().setDecorations(false),
  isMaximized: async () => getCurrentWindow().isMaximized(),
  isFullscreen: async () => getCurrentWindow().isFullscreen(),
  setFullscreen: async (on: boolean) => getCurrentWindow().setFullscreen(on),
  setZoom: async (zoom: number) => getCurrentWebview().setZoom(zoom),

  onResized: async (handler: () => void): Promise<Unlisten> => getCurrentWindow().onResized(() => handler()),
  onFocusChanged: async (handler: (focused: boolean) => void): Promise<Unlisten> =>
    getCurrentWindow().onFocusChanged(({ payload }) => handler(payload)),
  /** `mayClose` decide, a cada pedido de fechar, se a janela fecha. */
  onCloseRequested: async (mayClose: () => Promise<boolean>): Promise<Unlisten> =>
    getCurrentWindow().onCloseRequested(async (event) => {
      if (!(await mayClose())) event.preventDefault();
    }),
  onFileDrag: async (handler: (drag: FileDrag) => void): Promise<Unlisten> =>
    getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type !== 'enter') handler(payload);
    }),
};

/** Os diálogos de arquivo do sistema. `null`: a pessoa cancelou. */
export const pick = {
  file: (options: { defaultPath?: string; filters?: FileFilter[] } = {}): Promise<string | null> =>
    open({ ...options, multiple: false, directory: false }),
  files: (options: { defaultPath?: string; filters?: FileFilter[] } = {}): Promise<string[] | null> =>
    open({ ...options, multiple: true, directory: false }),
  folder: (options: { defaultPath?: string } = {}): Promise<string | null> =>
    open({ ...options, multiple: false, directory: true }),
  /** Onde gravar um arquivo. */
  saveAs: (options: { defaultPath?: string; filters?: FileFilter[] } = {}): Promise<string | null> => save(options),
};

/** Abre um endereço no navegador do sistema. */
export const openUrl = (url: string): Promise<void> => opener.openUrl(url);

/** Mostra um arquivo ou pasta no gerenciador de arquivos do sistema. */
export const revealInFolder = (path: string): Promise<void> => opener.revealItemInDir(path);

/** Só para o roteiro de fumaça (dev/smoke.ts): os eventos que o Tauri manda
 * quando arquivos do sistema passam por cima de um ponto da janela e, `ms`
 * depois, são soltos nele. */
export async function simulateFileDrop(paths: string[], position: Point, ms: number): Promise<void> {
  const target = { kind: 'Webview' as const, label: 'main' };
  await emitTo(target, 'tauri://drag-over', { position });
  await new Promise((resolve) => setTimeout(resolve, ms));
  await emitTo(target, 'tauri://drag-drop', { paths, position });
}
