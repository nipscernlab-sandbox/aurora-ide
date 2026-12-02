// O modo watch na interface: o `flow.watch` do servidor (ipc/api.ts,
// `watch`), que roda a simulação rápida do alvo de novo a cada gravação dos
// arquivos que ela lê, e o que a vista Watch mostra. Quem percebe a
// gravação é o servidor, então uma gravação feita em outro editor também
// conta, e a interface não precisa ouvir o Salvar.
//
// O watch não ocupa a vaga das operações (jobs.ts): o F8 e os outros botões
// continuam valendo, e o servidor põe o pedido do usuário na frente da
// rodada, que roda de novo depois dele. As rodadas escrevem só no console do
// watch, nunca no INFO, sem as linhas secundárias (em cinza, rounds.ts), e
// não trazem nenhuma vista para a frente. O
// resultado de cada rodada vira os problemas e os marcadores do editor, como
// o de uma operação, e uma rodada que passou faz a aba do processador reler
// as portas (`passedAt`).
//
// O estado fica aqui, e não na vista: trocar de aba desmonta a vista, e o
// watch continua ligado.

import { create } from 'zustand';

import { beginWatchRound, revealWatchError, writeWatchLine } from '../console/consoles';
import * as fmt from '../console/format';
import { formatDuration, t, type Key } from '../i18n';
import { api } from '../ipc/api';
import type { Status } from '../ipc/aurora-types';
import type { FlowOutcome, FlowRequest, IpcError, Phase, WatchEventMessage, WatchMessage } from '../ipc/types';
import { relativeTo } from '../util/paths';
import { useApp } from './app';
import { useEditor } from './editor';
import { setProblems } from './jobs';
import { useLayout } from './layout';
import { useProject } from './project';
import { capitalized, collectDiagnostics, outcomeStatus, PHASE_CHANNEL, roundWriter, statusText } from './rounds';
import { showError } from './toasts';

/**
 * - `off`: desligado.
 * - `starting`: ligando, antes da primeira rodada.
 * - `waiting`: a rodada parou por uma gravação no meio e espera a próxima,
 *   ou espera um pedido do usuário no mesmo projeto (`blockedBy`).
 * - `running`: uma rodada rodando, na fase `phase`.
 * - `passed` e `failed`: como a última rodada terminou, até a próxima.
 * - `stopping`: desligando.
 */
export type WatchStatus = 'off' | 'starting' | 'waiting' | 'running' | 'passed' | 'failed' | 'stopping';

interface WatchState {
  status: WatchStatus;
  /** O id do pedido `flow.watch`, que o `stop` cita; nulo até o `started`. */
  request: number | null;
  /** O alvo das rodadas: o processador, ou nulo para o projeto. */
  target: string | null;
  /** A rodada em andamento, ou a última. */
  run: number;
  /** A fase da rodada em andamento. */
  phase: Phase | null;
  /** A trava que a rodada espera: um pedido do usuário no mesmo projeto. */
  blockedBy: string | null;
  /** Quando a última rodada terminou. */
  finishedAt: number | null;
  /** Quando terminou a última rodada que passou: a aba do processador relê
   * as portas. */
  passedAt: number | null;
  start: () => Promise<void>;
  stop: () => void;
  toggle: () => Promise<void>;
}

/** A simulação rápida do processador `processor` (ou do projeto, com nulo),
 * como o botão Rápida (F9) pede: o simulador e o prazo das preferências, e o
 * Core escolhe o Verilator quando pode. */
export function fastSimulationRequest(processor: string | null): FlowRequest {
  const settings = useApp.getState().settings;
  return {
    flow: 'simulate',
    processor,
    simulator: settings?.simulator ?? 'icarus',
    fast: true,
    timeout_s: settings?.sim_timeout_s ?? null,
  };
}

/** Uma linha já formatada (console/format.ts) no console do watch. */
function write(text: string, error = false): void {
  writeWatchLine(text, error);
}

/** O ponto de saída nova na aba da vista, se ela está fora da tela: só
 * quando uma rodada falha ou o watch para sozinho. Uma marca a cada
 * gravação não diria nada. */
function markUnread(): void {
  const layout = useLayout.getState();
  if (!layout.live.hidden.views.includes('watch')) layout.markUnread('watch');
}

/** As rodadas no console do watch: caladas, como a Rápida, sem as linhas
 * secundárias, que não têm terminal de etapa para onde ir, e sem o aviso de
 * relatório desligado, porque uma rodada nunca grava. */
const writer = roundWriter(
  (_stage, text, error, secondary) => {
    if (!secondary) write(text, error);
  },
  { reportNote: false },
);

/** Os arquivos que dispararam a rodada, relativos à pasta do projeto: três
 * pelo nome e quantos mais. */
function changedFiles(paths: string[]): string {
  const root = useProject.getState().snapshot?.root ?? null;
  const names = paths.slice(0, 3).map((path) => relativeTo(path, root));
  const more = paths.length - names.length;
  return more > 0 ? t('watch.moreFiles', { files: names.join(', '), count: more }) : names.join(', ');
}

/** "Rodada 2 · 14:02:31 · soma/soma.cmm": o cabeçalho de uma rodada. */
function roundTitle(run: number, trigger: string[]): string {
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return trigger.length > 0 ? t('watch.roundFiles', { run, time, files: changedFiles(trigger) }) : t('watch.round', { run, time });
}

/** O fim da rodada, como o do INFO: o status, o tempo e os problemas. */
function roundFooter(status: Status, durationMs: number, problems?: { errors: number; warnings: number }): string {
  const end = capitalized(t('console.runEnd', { status: statusText(status), time: formatDuration(durationMs) }));
  return fmt.footer(fmt.outcomeOf(status), problems ? `${end} · ${t('console.runProblems', problems)}` : end);
}

/** O watch para de vez com `finished`; com o alvo trocado no meio, liga de
 * novo no alvo novo. */
let restartAfterStop = false;
/** Quando a rodada em andamento começou. */
let roundStartedAt = 0;

export const useWatch = create<WatchState>((set, get) => {
  function onEvent(event: WatchEventMessage): void {
    switch (event.event) {
      // A lista do que o watch vigia (`watching`) não aparece: o console fica
      // só com as rodadas.
      case 'watching':
      case 'changed':
        // A gravação no meio da rodada a interrompe (`run_cancelled`) ou, na
        // compilação do modelo do Verilator, fica para a próxima; o
        // cabeçalho da próxima rodada diz o que mudou.
        break;
      case 'run_started':
        roundStartedAt = Date.now();
        beginWatchRound(roundTitle(event.run, event.trigger));
        writer.begin(true);
        set({ status: get().status === 'stopping' ? 'stopping' : 'running', run: event.run, phase: null, blockedBy: null });
        break;
      case 'phase': {
        const key: Key = event.phase === 'simulate' ? 'console.phase.fastSimulate' : (`console.phase.${event.phase}` as Key);
        writer.phase(PHASE_CHANNEL[event.phase], t(key));
        if (get().status !== 'stopping') set({ status: 'running', phase: event.phase, blockedBy: null });
        break;
      }
      case 'built':
        writer.build(event.result);
        break;
      case 'blocked':
        write(fmt.attention('warning', t('watch.blocked', { operation: event.operation })));
        if (get().status !== 'stopping') set({ status: 'waiting', blockedBy: event.operation });
        break;
      case 'run_finished': {
        // O resultado do Core, sem a onda numa aba, que é das operações
        // (flows.rs): uma rodada não abre onda.
        const outcome: FlowOutcome = { ...event.outcome, wave_tab: null };
        writer.outcome(outcome);
        const diagnostics = collectDiagnostics(outcome);
        const errors = diagnostics.filter((d) => d.severity === 'error').length;
        const warnings = diagnostics.filter((d) => d.severity === 'warning').length;
        write(roundFooter(outcomeStatus(outcome), Date.now() - roundStartedAt, { errors, warnings }));
        if (!outcome.succeeded) revealWatchError();
        const now = Date.now();
        set({ phase: null, blockedBy: null, finishedAt: now });
        // Desligando (a pedido, ou o projeto que mudou): o resultado fica só
        // no console, sem mexer nos problemas de quem vem depois.
        if (get().status === 'stopping') break;
        set({ status: outcome.succeeded ? 'passed' : 'failed', passedAt: outcome.succeeded ? now : get().passedAt });
        setProblems(diagnostics);
        if (!outcome.succeeded) markUnread();
        // O snapshot é só leitura: o servidor o atende fora da fila do
        // projeto, sem tirar a vez de uma rodada nova.
        void useProject.getState().refresh();
        break;
      }
      case 'run_cancelled': {
        const stopping = get().status === 'stopping';
        write(fmt.footer('warning', t(stopping ? 'watch.cancelledStop' : 'watch.cancelledSave')));
        set({ status: stopping ? 'stopping' : 'waiting', phase: null, blockedBy: null });
        break;
      }
      case 'run_error':
        write(fmt.result('error', t('watch.runError', { message: event.error.message })), true);
        write(roundFooter('failed', Date.now() - roundStartedAt));
        revealWatchError();
        set({ phase: null, blockedBy: null, finishedAt: Date.now() });
        if (get().status === 'stopping') break;
        set({ status: 'failed' });
        markUnread();
        break;
      case 'stopped':
        // Só o projeto que sumiu encerra o watch sem ser pedido.
        if (event.error) {
          write(fmt.attention('error', t('watch.projectGone', { message: event.error.message })), true);
          markUnread();
        }
        break;
    }
  }

  /** O watch acabou: desligado, a pedido ou não. */
  function ended(): void {
    set({ status: 'off', request: null, phase: null, blockedBy: null });
    if (restartAfterStop) {
      restartAfterStop = false;
      void get().start();
    }
  }

  function onMessage(message: WatchMessage): void {
    switch (message.type) {
      case 'started':
        set({ request: message.run });
        // Desligado antes de o pedido começar: para agora.
        if (get().status === 'stopping') void api.watch.stop(message.run).catch(showError);
        break;
      case 'watch':
        onEvent(message.event);
        break;
      case 'events':
        for (const event of message.events) writer.event(event);
        break;
      case 'output_omitted':
        writer.outputOmitted(message.step, message.tool, message.lines);
        break;
      case 'finished':
        ended();
        break;
      case 'failed':
        write(fmt.result('error', t('console.failedToRun', { message: message.error.message })), true);
        restartAfterStop = false;
        ended();
        showError(message.error);
        break;
    }
  }

  return {
    status: 'off',
    request: null,
    target: null,
    run: 0,
    phase: null,
    blockedBy: null,
    finishedAt: null,
    passedAt: null,

    start: async () => {
      if (get().status !== 'off') return;
      const project = useProject.getState();
      if (!project.snapshot || project.spfMissing) return;
      // Os arquivos abertos são gravados antes, como nas operações
      // (jobs.ts): a primeira rodada roda o que está na tela. Quem cancela a
      // gravação não liga o watch.
      if (!(await useEditor.getState().saveAll())) return;
      if (get().status !== 'off') return;
      const target = useProject.getState().target;
      set({ status: 'starting', request: null, target, run: 0, phase: null, blockedBy: null, finishedAt: null });
      try {
        await api.watch.start(fastSimulationRequest(target), onMessage);
      } catch (error) {
        set({ status: 'off' });
        write(fmt.result('error', t('console.failedToRun', { message: (error as IpcError).message })), true);
        showError(error);
      }
    },

    stop: () => {
      const { request, status } = get();
      if (status === 'off' || status === 'stopping') return;
      set({ status: 'stopping' });
      // Sem o id ainda, o `started` para o pedido quando chegar.
      if (request !== null) void api.watch.stop(request).catch(showError);
    },

    toggle: () => (get().status === 'off' ? get().start() : Promise.resolve(get().stop())),
  };
});

// Outro projeto (ou nenhum): o watch era do anterior e para. O alvo trocado
// com o watch ligado: ele recomeça no alvo novo.
useProject.subscribe((state, previous) => {
  const watch = useWatch.getState();
  if (watch.status === 'off') return;
  if (state.snapshot?.spf !== previous.snapshot?.spf) {
    restartAfterStop = false;
    watch.stop();
    return;
  }
  if (state.target !== previous.target && state.target !== watch.target && watch.status !== 'stopping') {
    restartAfterStop = true;
    watch.stop();
  }
});
