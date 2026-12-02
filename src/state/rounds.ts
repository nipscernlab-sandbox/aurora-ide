// A escrita de uma rodada num console: as fases, os passos das ferramentas,
// o resumo de cada build e o resultado do fluxo, com o marcador e o texto de
// cada linha (console/format.ts). Para onde cada linha vai é de quem escreve
// (`Sink`): nas operações (jobs.ts), o INFO e o terminal da etapa, e as
// secundárias só o terminal da etapa; no modo watch (watch.ts), o console
// dele, sem as secundárias.
//
// Cada escritor guarda o estado da rodada dele (quem escreveu as últimas
// linhas, se a rodada é calada), então uma rodada do watch no meio de uma
// operação não bagunça o INFO.

import { noteStepDir } from '../console/consoles';
import * as fmt from '../console/format';
import { simulatorLabel } from '../hdl';
import { formatDuration, t, type Key } from '../i18n';
import type { BuildResult, Diagnostic, Event, Invocation, Status, Step, StepReport } from '../ipc/aurora-types';
import type { FlowName, FlowOutcome, Phase } from '../ipc/types';
import { relativeTo } from '../util/paths';
import { useApp } from './app';
import type { ConsoleChannel } from './layout';
import { useProject } from './project';

/** A etapa de cada passo: além do INFO, o terminal dela mostra a linha. */
const STEP_CHANNEL: Record<Step, ConsoleChannel> = {
  preprocess: 'cmm',
  compile: 'cmm',
  pre_assemble: 'asm',
  assemble: 'asm',
  check_syntax: 'verilog',
  lint: 'verilog',
  // O `ghdl -i` do VHDL abre a simulação, como a elaboração do Icarus.
  analyze: 'wave',
  elaborate: 'wave',
  verilate: 'wave',
  simulate: 'wave',
  synthesize: 'rtlViewer',
  graph: 'rtlViewer',
  render: 'rtlViewer',
  // Os passos do Quartus (`aurora fpga build` e `program`). O `synthesize`
  // dele vai para o mesmo console pela ferramenta (`channelOf`).
  fit: 'fpga',
  bitstream: 'fpga',
  timing: 'fpga',
  program: 'fpga',
};

/** A etapa de um passo: o do Quartus vai todo para a da placa, inclusive o
 * `synthesize`, que na síntese do Yosys é do RTLViewer. */
export function channelOf(step: Step, tool: string): ConsoleChannel {
  return tool === 'quartus' ? 'fpga' : STEP_CHANNEL[step];
}

/** A etapa do título de cada fase. */
export const PHASE_CHANNEL: Record<Phase, ConsoleChannel> = {
  build: 'cmm',
  check: 'verilog',
  hierarchy: 'verilog',
  simulate: 'wave',
  synthesize: 'rtlViewer',
  schematic: 'rtlViewer',
  rtl_viewer: 'rtlViewer',
  wave: 'wave',
  learn: 'verilog',
  fpga: 'fpga',
  program: 'fpga',
};

/** A etapa onde cada operação começa: o comando dela e os avisos (falha ao
 * iniciar, pedido de cancelamento) também vão para o terminal dela. */
export const START_CHANNEL: Record<FlowName, ConsoleChannel> = {
  build: 'cmm',
  check: 'verilog',
  simulate: 'wave',
  synthesize: 'rtlViewer',
  schematic: 'rtlViewer',
  learn: 'verilog',
  fpga_build: 'fpga',
  fpga_program: 'fpga',
};

/** A etapa do resumo de cada fluxo. */
const FLOW_CHANNEL: Record<FlowName, ConsoleChannel> = {
  build: 'asm',
  check: 'verilog',
  simulate: 'wave',
  synthesize: 'rtlViewer',
  schematic: 'rtlViewer',
  learn: 'verilog',
  fpga_build: 'fpga',
  fpga_program: 'fpga',
};

/** Quantas linhas, no máximo, a etapa que falhou numa rodada calada mostra:
 * as últimas, onde ficam o erro e o `$finish`. */
const QUIET_FAILURE_LINES = 200;

function verbose(): boolean {
  return useApp.getState().settings?.verbose ?? false;
}

function rel(path: string): string {
  return relativeTo(path, useProject.getState().snapshot?.root ?? null);
}

function commandLine(command: Invocation): string {
  const quote = (s: string) => (/[\s"']/.test(s) || s === '' ? `"${s}"` : s);
  return [command.program, ...command.args].map(quote).join(' ');
}

export function statusText(status: Status): string {
  return t(`console.status.${status}` as Key);
}

export function capitalized(text: string): string {
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

type Termination = { kind: string; value?: number };

function exitedOk(termination: Termination): boolean {
  return termination.kind === 'exited' && termination.value === 0;
}

/** Todos os diagnósticos de um resultado. */
export function collectDiagnostics(outcome: FlowOutcome): Diagnostic[] {
  return [
    ...outcome.builds.flatMap((b) => b.diagnostics),
    ...(outcome.check?.diagnostics ?? []),
    ...(outcome.simulation?.diagnostics ?? []),
    ...(outcome.synthesis?.diagnostics ?? []),
    ...(outcome.schematic?.diagnostics ?? []),
    ...(outcome.learn?.diagnostics ?? []),
    ...(outcome.fpga?.diagnostics ?? []),
    ...(outcome.fpga_program?.diagnostics ?? []),
  ];
}

/** O status que resume um fluxo, para a barra de status. */
export function outcomeStatus(outcome: FlowOutcome): Status {
  const failedBuild = outcome.builds.find((b) => b.status !== 'succeeded');
  if (failedBuild) return failedBuild.status as Status;
  if (outcome.learn) return outcome.learn.verdict === 'cancelled' ? 'cancelled' : outcome.succeeded ? 'succeeded' : 'failed';
  return (outcome.fpga_program?.status ??
    outcome.fpga?.status ??
    outcome.schematic?.status ??
    outcome.synthesis?.status ??
    outcome.simulation?.status ??
    outcome.check?.status ??
    (outcome.succeeded ? 'succeeded' : 'failed')) as Status;
}

/** O fluxo gravaria um relatório se a chave do projeto estivesse ligada:
 * os que gravam (`build`, `check`, `simulate`, `synthesize`), quando rodaram
 * alguma ferramenta. */
function recordsReport(outcome: FlowOutcome): boolean {
  if (outcome.flow === 'build') return outcome.builds.length > 0;
  return outcome.flow === 'check' || outcome.flow === 'simulate' || outcome.flow === 'synthesize';
}

/** Para onde vai uma linha já formatada: a etapa que a escreveu, se ela é
 * um erro (o lugar onde o console para quando a rodada falha) e se é
 * secundária. A secundária, em cinza (console/format.ts), é o nome de quem
 * escreve as linhas seguintes, o comando de cada passo no modo detalhado, as
 * mensagens info e as notas de onde ficou um arquivo: vai só para o terminal
 * da etapa. O INFO e o console do watch ficam sem ela. */
export type Sink = (stage: ConsoleChannel | null, text: string, error: boolean, secondary: boolean) => void;

export interface RoundWriter {
  /** Começa uma rodada. `quiet`: a simulação rápida, que não mostra o que as
   * ferramentas escrevem, como o Fast Sim da AURORA antiga (um processador
   * simulado por 25 milhões de clocks enchia o console). O servidor nem
   * manda a saída ao vivo; ficam as fases e os resultados, e a etapa que
   * falhar mostra o fim do que escreveu. */
  begin(quiet: boolean): void;
  /** Uma linha já formatada, como o `Sink`. */
  write(stage: ConsoleChannel | null, text: string, error?: boolean): void;
  /** O título de uma fase. */
  phase(stage: ConsoleChannel, title: string): void;
  /** Um evento do Core: a linha vai recuada embaixo do nome de quem a
   * escreveu, a ferramenta ou, na simulação, o testbench. */
  event(event: Event): void;
  /** As linhas que a ferramenta escreveu rápido demais para o console. */
  outputOmitted(step: Step, tool: string, lines: number): void;
  /** O resumo de um build, como a linha de título da CLI. */
  build(result: BuildResult): void;
  /** O resumo final de um fluxo: o resultado de cada etapa com o marcador, e
   * embaixo dele o que ela produziu. */
  outcome(outcome: FlowOutcome): void;
}

/** Um escritor de rodadas para `sink`. Sem `reportNote`, o resumo não diz
 * que o relatório deixou de ser gravado por causa da chave do projeto: as
 * rodadas do watch nunca gravam. */
export function roundWriter(sink: Sink, options: { reportNote: boolean } = { reportNote: true }): RoundWriter {
  /** Quem escreveu as últimas linhas da rodada: uma linha de outro autor
   * (outra ferramenta, o testbench) vem depois do nome dele. */
  let lastBlock: string | null = null;
  let quiet = false;
  /** Numa rodada calada, os passos cuja linha de falha já saiu ao vivo: o
   * resultado mostra embaixo dela o que o passo escreveu, sem repeti-la. O
   * tempo é o mesmo nos dois (o Core mede uma vez), e distingue o mesmo
   * passo em dois processadores. */
  let failedLive: { step: string; tool: string; durationMs: number }[] = [];

  const write = (stage: ConsoleChannel | null, text: string, error = false) => sink(stage, text, error, false);
  /** Uma linha secundária (`Sink`). */
  const secondary = (stage: ConsoleChannel, text: string) => sink(stage, text, false, true);

  /** O nome do autor das próximas linhas, se ele mudou. */
  function writeBlock(stage: ConsoleChannel, key: string, title: string): void {
    if (lastBlock === key) return;
    lastBlock = key;
    secondary(stage, fmt.block(title));
  }

  /** O resultado de uma etapa: o marcador, e o erro marcado para o console. */
  function writeResult(stage: ConsoleChannel, status: Status, text: string): void {
    const outcome = fmt.outcomeOf(status);
    write(stage, fmt.result(outcome, text), outcome === 'error');
  }

  /** A linha de uma ferramenta que não terminou bem ("verilator falhou:
   * código 1 · 2,1 s"). Cancelar não é falha da ferramenta: marcador e
   * rótulo próprios. */
  function writeStepEnd(stage: ConsoleChannel, tool: string, termination: Termination, durationMs: number): void {
    const cancelled = termination.kind === 'cancelled';
    const how =
      termination.kind === 'exited'
        ? t('console.termination.code', { code: termination.value ?? '?' })
        : t(`console.termination.${termination.kind}` as Key);
    const label = cancelled ? t('console.step.cancelled') : t('console.step.failed');
    write(stage, fmt.attention(cancelled ? 'warning' : 'error', `${tool} ${label}: ${how} · ${formatDuration(durationMs)}`), !cancelled);
    lastBlock = null;
  }

  /** Numa rodada calada, o que a etapa `failed` escreveu, tirado do
   * resultado (o servidor guarda o fim de cada saída). Sem isso, um erro do
   * g++ ou um `$fatal` não apareceriam em lugar nenhum. A linha da falha vem
   * em cima, como o título do que o passo escreveu. No watch ela já saiu ao
   * vivo (`step_finished`) e não se repete; numa operação, a Rápida pede o
   * `flow.run` sem `output`, o servidor não manda os eventos dos passos, e
   * ela sai aqui. O passo que saiu com 0 e falhou pelos diagnósticos não tem
   * essa linha: o título é o nome da ferramenta, secundário. A etapa
   * cancelada não mostra nada. */
  function writeQuietFailure(steps: StepReport[], failed: string | null | undefined): void {
    if (!quiet || !failed) return;
    const step = steps.find((s) => s.step === failed);
    if (!step || step.termination.kind === 'cancelled') return;
    const stage = channelOf(step.step as Step, step.tool);
    noteStepDir(step.command.cwd);
    const live = failedLive.findIndex((f) => f.step === step.step && f.tool === step.tool && f.durationMs === step.duration_ms);
    if (live >= 0) failedLive.splice(live, 1);
    const termination = step.termination as Termination;
    const exited = exitedOk(termination);
    if (!exited && live < 0) writeStepEnd(stage, step.tool, termination, step.duration_ms);
    const lines = [step.stdout, step.stderr].flatMap((text) => text.split(/\r?\n/)).filter((line) => line.trim() !== '');
    const shown = lines.slice(-QUIET_FAILURE_LINES);
    if (shown.length > 0) {
      if (exited) writeBlock(stage, `${step.step}:${step.tool}`, step.tool);
      if (shown.length < lines.length) {
        secondary(stage, fmt.note(t('console.earlierLinesLeftOut', { count: (lines.length - shown.length).toLocaleString() })));
      }
      for (const line of shown) write(stage, fmt.toolMessage(line), fmt.isErrorMessage(line));
    }
    lastBlock = null;
  }

  function writeDiagnostics(stage: ConsoleChannel, diagnostics: Diagnostic[]): void {
    for (const d of diagnostics) {
      // As mensagens info (as do YANC a cada build) só no modo detalhado, e
      // nunca na Rápida, que fica calada. São secundárias: só no terminal
      // da etapa.
      if (d.severity === 'info' && (quiet || !verbose())) continue;
      const where = d.file ? `${rel(d.file)}${d.line ? `:${d.line}` : ''}${d.column ? `:${d.column}` : ''}: ` : '';
      const label = t(`panel.severity.${d.severity}` as Key);
      const line = fmt.diagnostic(where, d.severity, label, d.message);
      if (d.severity === 'info') secondary(stage, line);
      else write(stage, line, d.severity === 'error');
    }
  }

  return {
    begin(isQuiet) {
      lastBlock = null;
      quiet = isQuiet;
      failedLive = [];
    },

    write,

    phase(stage, title) {
      lastBlock = null;
      write(stage, fmt.phase(title));
    },

    event(event) {
      switch (event.event) {
        case 'step_started': {
          // Os caminhos relativos que a ferramenta escrever valem a partir do
          // CWD dela: o link do console os procura ali também.
          noteStepDir((event.command as Invocation).cwd);
          // Com o modo detalhado, o comando exato abre o bloco da ferramenta
          // no terminal da etapa.
          if (verbose()) {
            const stage = channelOf(event.step as Step, event.tool as string);
            lastBlock = `${event.step}:${event.tool}`;
            secondary(stage, fmt.block(`$ ${commandLine(event.command as Invocation)}`));
          }
          break;
        }
        case 'output': {
          if (quiet) break;
          const stage = channelOf(event.step as Step, event.tool as string);
          // Na simulação, o que não é mensagem da ferramenta é o testbench: o
          // $display, o log do cocotb.
          const program = event.step === 'simulate' && !event.diagnostic;
          if (program) writeBlock(stage, 'program', t('console.programOutput'));
          else writeBlock(stage, `${event.step}:${event.tool}`, event.tool as string);
          if (event.diagnostic) write(stage, fmt.toolMessage(event.line), fmt.isErrorMessage(event.line));
          else write(stage, fmt.output(event.line));
          break;
        }
        case 'step_finished': {
          const stage = channelOf(event.step as Step, event.tool as string);
          const termination = event.termination as Termination;
          if (exitedOk(termination)) {
            if (verbose()) secondary(stage, fmt.block(`${event.tool} ${t('console.step.done')} · ${formatDuration(event.duration_ms)}`));
            break;
          }
          writeStepEnd(stage, event.tool as string, termination, event.duration_ms);
          if (quiet && termination.kind !== 'cancelled') {
            failedLive.push({ step: event.step as string, tool: event.tool as string, durationMs: event.duration_ms });
          }
          break;
        }
      }
    },

    outputOmitted(step, tool, lines) {
      if (quiet) return;
      secondary(channelOf(step, tool), fmt.note(t('console.outputOmitted', { count: lines.toLocaleString() })));
    },

    // Os diagnósticos vão junto porque a mensagem do YANC não traz o arquivo
    // (`Error on line 16`); a AURORA o preenche, e a linha com `arquivo:linha`
    // vira link. Nas outras fases a ferramenta já escreveu o arquivo e a
    // linha ao vivo, e o resumo não repete.
    build(result) {
      const failedStep = result.failed_step as Step | null;
      const stage = failedStep ? STEP_CHANNEL[failedStep] : 'asm';
      writeQuietFailure(result.steps, failedStep);
      lastBlock = null;
      writeResult(
        stage,
        result.status,
        t('console.buildTitle', {
          name: result.processor,
          lang: result.language === 'cpp' ? 'C' : 'C±',
          mhz: result.frequency_mhz,
          clocks: result.clocks,
          status: statusText(result.status),
          time: formatDuration(result.duration_ms),
        }),
      );
      writeDiagnostics(stage, result.diagnostics);
    },

    outcome(outcome) {
      let stage = FLOW_CHANNEL[outcome.flow];
      lastBlock = null;
      const failedBuild = outcome.builds.find((b) => b.status !== 'succeeded');
      if (failedBuild && outcome.flow !== 'build') {
        const phase = {
          check: 'flowName.check',
          simulate: 'flowName.simulate',
          synthesize: 'flowName.synthesize',
          fpga_build: 'flowName.fpga_build',
        }[outcome.flow as 'check' | 'simulate' | 'synthesize' | 'fpga_build'];
        stage = failedBuild.failed_step ? STEP_CHANNEL[failedBuild.failed_step as Step] : 'cmm';
        if (phase) write(stage, fmt.attention('warning', t('console.notRun', { phase: t(phase as Key), name: failedBuild.processor })));
      }
      if (outcome.check) {
        const c = outcome.check;
        writeResult(
          stage,
          c.status,
          t('console.checkTitle', {
            targets: c.targets.join(', ') || '-',
            status: statusText(c.status),
            time: formatDuration(c.duration_ms),
          }),
        );
      }
      if (outcome.simulation) {
        const s = outcome.simulation;
        writeQuietFailure(s.steps, s.failed_step);
        writeResult(
          stage,
          s.status,
          t(s.fast ? 'console.fastSimTitle' : 'console.simTitle', {
            top: s.top,
            simulator: simulatorLabel(s.simulator),
            status: statusText(s.status),
            time: formatDuration(s.duration_ms),
          }),
        );
        // A simulação rápida não escreve os valores das portas, como o Fast
        // Sim da AURORA antiga: com 25 milhões de clocks, eram 4 milhões de
        // números numa linha só. Eles ficam no output_<n>.txt e na aba do
        // processador (o backend nem os repassa, flows.rs); aqui só sai a
        // porta ilegível.
        for (const port of outcome.outputs) {
          if (s.fast && !port.error) continue;
          const text = t('console.output', { port: port.port, values: port.error ? port.error.message : port.values.join(' ') });
          write(stage, port.error ? fmt.item('error', text) : fmt.detail(text), !!port.error);
        }
        // cocotb: um teste por linha e quantos passaram; a falha vem com a
        // linha do .py, que também está nos problemas.
        if (s.tests) {
          for (const c of s.tests.cases) {
            const where = c.status === 'failed' && c.file ? ` (${rel(c.file)}${c.line ? `:${c.line}` : ''})` : '';
            const [key, mark]: [Key, fmt.Outcome] =
              c.status === 'passed'
                ? ['console.testPassed', 'ok']
                : c.status === 'failed'
                  ? ['console.testFailed', 'error']
                  : ['console.testSkipped', 'skipped'];
            write(stage, fmt.item(mark, `${t(key, { name: c.name })}${where}`), mark === 'error');
          }
          const total = s.tests.passed + s.tests.failed + s.tests.skipped;
          write(stage, fmt.detail(t('console.testsSummary', { passed: s.tests.passed, total })));
        }
        for (const missing of s.missing_inputs) write(stage, fmt.attention('warning', t('console.missingInput', { path: rel(missing) })));
        if (s.status === 'timed_out') write(stage, fmt.attention('warning', t('console.timedOutHint')));
        if (s.waveform) secondary(stage, fmt.note(t('console.waveformAt', { path: rel(s.waveform.path) })));
      }
      if (outcome.synthesis) {
        const s = outcome.synthesis;
        writeResult(stage, s.status, t('console.synthTitle', { top: s.top, status: statusText(s.status), time: formatDuration(s.duration_ms) }));
      }
      if (outcome.schematic) {
        const s = outcome.schematic;
        writeResult(
          stage,
          s.status,
          t('console.schematicTitle', { module: s.module, status: statusText(s.status), time: formatDuration(s.duration_ms) }),
        );
      }
      if (outcome.fpga) {
        const f = outcome.fpga;
        writeResult(
          stage,
          f.status,
          t('console.fpgaTitle', { top: f.top, board: f.board, status: statusText(f.status), time: formatDuration(f.duration_ms) }),
        );
        for (const note of f.notes) write(stage, fmt.attention('warning', t('console.note', { note })));
        // Os erros e avisos do Quartus já passaram ao vivo; o tempo não
        // atendido não reprova a compilação, mas precisa ser visto.
        if (f.timing && !f.timing.met) write(stage, fmt.attention('warning', t('console.fpgaTimingNotMet')));
        if (f.bitstream) secondary(stage, fmt.note(t('console.fpgaBitstream', { path: rel(f.bitstream) })));
      }
      if (outcome.fpga_program) {
        const p = outcome.fpga_program;
        writeResult(
          stage,
          p.status,
          t('console.programTitle', { board: p.board, cable: p.cable, status: statusText(p.status), time: formatDuration(p.duration_ms) }),
        );
        // O aviso de .sof velho não vem das linhas ao vivo do Quartus.
        writeDiagnostics(stage, p.diagnostics.filter((d) => !d.raw));
      }
      if (outcome.wave) {
        secondary(stage, fmt.note(t('console.waveOpened', { pid: outcome.wave.pid, path: rel(outcome.wave.waveform) })));
        for (const processor of outcome.wave.outdated) {
          write(stage, fmt.attention('warning', `${processor}: ${t('wave.outdated')}`));
        }
      }
      if (outcome.wave_tab) {
        secondary(stage, fmt.note(t('console.waveTab', { path: rel(outcome.wave_tab) })));
      }
      if (outcome.wave_error) {
        write(stage, fmt.attention('error', t('console.waveError', { error: outcome.wave_error.message })), true);
      }
      if (outcome.flow === 'build' && outcome.builds.length === 0) {
        stage = 'cmm';
        write(stage, fmt.detail(t('console.noProcessors')));
      }
      if (outcome.learn) {
        const g = outcome.learn;
        const verdict: fmt.Outcome = g.verdict === 'solved' ? 'ok' : g.verdict === 'cancelled' ? 'warning' : 'error';
        write(
          stage,
          fmt.result(
            verdict,
            t('console.learnTitle', { exercise: g.exercise, verdict: t(`learn.short.${g.verdict}` as Key), time: formatDuration(g.duration_ms) }),
          ),
          verdict === 'error',
        );
        for (const o of g.outputs.filter((o) => o.mismatches > 0)) {
          const text = t('console.learnOutput', { output: o.name, wrong: o.mismatches, samples: g.samples, first: o.first_ns ?? '-' });
          write(stage, fmt.item('error', text.trim()), true);
        }
        // O contraexemplo: as entradas e as saídas que erraram na primeira
        // amostra errada.
        const first = g.counterexample;
        if (first) {
          const inputs = first.inputs.map((i) => `${i.name} = ${i.text}`).join(', ');
          write(stage, fmt.detail(t('console.learnFirst', { time: first.time_ns, inputs }).trim()), true);
          for (const o of first.outputs.filter((o) => o.wrong)) {
            const text = t('console.learnFirstOutput', { output: o.name, expected: o.expected, actual: o.actual });
            write(stage, fmt.item('error', text.trim()), true);
          }
        }
        writeDiagnostics(stage, g.diagnostics);
      }
      if (outcome.report) secondary(stage, fmt.note(t('console.report', { id: outcome.report })));
      else if (
        options.reportNote &&
        !outcome.report_error &&
        recordsReport(outcome) &&
        useProject.getState().snapshot?.reports_enabled === false
      ) {
        secondary(stage, fmt.note(t('console.reportsOff')));
      }
      if (outcome.report_error) write(stage, fmt.attention('warning', t('console.reportError', { error: outcome.report_error })));
    },
  };
}
