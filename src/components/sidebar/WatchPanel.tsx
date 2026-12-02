// A vista Watch: o modo watch (state/watch.ts). No topo, o estado, o alvo e
// o botão que liga e desliga; embaixo, o console das rodadas automáticas,
// um terminal somente leitura como o INFO (console/consoles.ts), que vive
// fora do React e entra na vista enquanto ela está montada.

import { Eraser, Eye, EyeOff } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { action, fastSimulator, hasComponent } from '../../actions';
import { attachConsole, clearConsole, detachConsole, fitConsole } from '../../console/consoles';
import { useT, type Key } from '../../i18n';
import type { Phase } from '../../ipc/types';
import { useProject } from '../../state/project';
import { useWatch, type WatchStatus } from '../../state/watch';
import { Button, IconButton, StatusDot } from '../common';
import { ViewActions } from '../layout/ViewActions';

/** O nome do estado: com uma rodada rodando, o da fase dela. */
function stateLabel(status: WatchStatus, phase: Phase | null): Key {
  if (status !== 'running') return `watch.state.${status}` as Key;
  if (phase === 'build') return 'watch.state.building';
  if (phase === 'simulate') return 'watch.state.simulating';
  return 'watch.state.running';
}

function dotOf(status: WatchStatus): 'ok' | 'failed' | 'running' | undefined {
  if (status === 'passed') return 'ok';
  if (status === 'failed') return 'failed';
  if (status === 'running' || status === 'starting') return 'running';
  return undefined;
}

export function WatchPanel() {
  const t = useT();
  const hasSpf = useProject((s) => s.snapshot !== null && !s.spfMissing);
  const projectTarget = useProject((s) => s.target);
  const status = useWatch((s) => s.status);
  const phase = useWatch((s) => s.phase);
  const run = useWatch((s) => s.run);
  const blockedBy = useWatch((s) => s.blockedBy);
  const finishedAt = useWatch((s) => s.finishedAt);
  const watchTarget = useWatch((s) => s.target);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    attachConsole('watch', node);
    const observer = new ResizeObserver(() => fitConsole('watch'));
    observer.observe(node);
    return () => {
      observer.disconnect();
      detachConsole('watch', node);
    };
  }, []);

  const on = status !== 'off';
  const target = on ? watchTarget : projectTarget;
  const toggle = action('toggleWatch');
  const canStart = hasSpf && hasComponent(fastSimulator());

  let detail: string;
  if (!on) detail = t('watch.hint');
  else if (status === 'waiting' && blockedBy) detail = t('watch.blockedShort', { operation: blockedBy });
  else if ((status === 'passed' || status === 'failed') && finishedAt) {
    const time = new Date(finishedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    detail = t('watch.lastRound', { run, time });
  } else detail = '';

  return (
    <>
      <ViewActions>
        <IconButton label={t('panel.clear')} onClick={() => clearConsole('watch')}>
          <Eraser size={14} />
        </IconButton>
      </ViewActions>
      <div className="watch">
        <div className="watch__header">
          <div className={`watch__state watch__state--${status}`} role="status">
            <StatusDot status={dotOf(status)} />
            <span className="watch__label">{t(stateLabel(status, phase))}</span>
          </div>
          <div className="watch__target" title={target ?? t('toolbar.targetProject')}>
            {t('watch.target', { target: target ?? t('toolbar.targetProject') })}
          </div>
          {detail && <p className="watch__detail">{detail}</p>}
          <Button
            small
            variant={on ? 'default' : 'primary'}
            icon={on ? <EyeOff size={14} /> : <Eye size={14} />}
            title={`${t(on ? 'watch.turnOff' : 'watch.turnOn')}${toggle.keys ? ` (${toggle.keys})` : ''}`}
            aria-pressed={on}
            disabled={on ? status === 'stopping' : !canStart}
            onClick={() => void useWatch.getState().toggle()}
          >
            {t(on ? 'watch.turnOff' : 'watch.turnOn')}
          </Button>
        </div>
        <div className="watch__console">
          <div ref={ref} className="console" />
        </div>
      </div>
    </>
  );
}
