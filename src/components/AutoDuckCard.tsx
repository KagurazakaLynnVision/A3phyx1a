import { GlassRange } from './liquid-glass/glass-slider';
import { useSyncExternalStore } from 'react';
import { ShieldCheck, Volume2 } from 'lucide-react';
import { initialDuck, nextDuck, observeDuck } from '../lib/autoDuck';
import { bridge, isTauri, type DuckEvent } from '../lib/tauriBridge';

// One session per WebView, independent of the selected tool and React remounts.
let state = {
  enabled: false, ratio: 20, chime: true, ready: false, ducked: false,
  testing: false, busy: false, error: '', machine: initialDuck,
};
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
function update(patch: Partial<typeof state>) {
  state = { ...state, ...patch };
  listeners.forEach(fn => fn());
}
let generation = 0;
let timer: number | undefined;
let queue = Promise.resolve();
function serialize(action: () => Promise<void>) {
  queue = queue.then(action).catch(error => update({ error: String(error), busy: false }));
}

function volume(down: boolean, test = false) {
  window.clearTimeout(timer);
  update({ testing: test, busy: true, error: '' });
  serialize(async () => {
    try {
      await bridge.setAutoDuck(down ? state.ratio : null, state.chime);
      update({ ducked: down });
      if (test && state.testing) timer = window.setTimeout(() => volume(false), 5000);
    } catch (error) {
      update({ error: String(error), testing: false });
      if (down) await bridge.setAutoDuck(null, state.chime);
    } finally {
      update({ busy: false });
    }
  });
}

function toggle(enabled: boolean, error = '') {
  const id = ++generation;
  update({ enabled, ready: false, machine: initialDuck, error });
  if (!enabled) {
    volume(false);
    update({ error });
    serialize(() => bridge.stopAutoDuck());
    return;
  }
  serialize(async () => {
    if (id !== generation) return;
    try {
      await bridge.startAutoDuck((event: DuckEvent) => {
        if (id !== generation) return;
        if (event.error || event.ended) return toggle(false, event.error || 'OCR 已停止');
        if (event.ready) return update({ ready: true });
        if (!event.lines && !event.exited) return;
        if (state.testing && !event.exited) return;
        const previous = state.machine;
        const machine = nextDuck(previous, event.exited ? 'Exited' : observeDuck(event.lines ?? []));
        if (previous.phase !== machine.phase || previous.count !== machine.count || previous.candidate !== machine.candidate) {
          update({ machine });
        }
        if (machine.phase !== previous.phase && machine.phase === 'Knocked') volume(true);
        else if ((previous.phase === 'Knocked' && machine.phase !== 'Knocked') || (event.exited && state.testing)) volume(false);
      });
    } catch (err) {
      if (id === generation) toggle(false, String(err));
    }
  });
}

export function AutoDuckCard() {
  const s = useSyncExternalStore(subscribe, () => state);
  const status = s.busy ? '正在调整音量…' : s.ducked ? (s.testing ? '测试降音中' : '倒地已降音')
    : s.machine.phase === 'Ended' ? '结算已复原' : s.machine.phase === 'Knocked' ? '倒地 · 未降音' : '正常';
  return <div className="gemini-surface form-groups type-body rounded-[28px] p-5 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 type-title"><Volume2 size={21}/>倒地降音</h2>
      <button role="switch" aria-checked={s.enabled} onClick={() => toggle(!s.enabled)}
        disabled={!s.enabled && (s.testing || s.busy || s.ducked)}
        className="primary-action liquid-glass-btn-primary rounded-xl px-4 py-2 disabled:opacity-50">
        {s.enabled ? '关闭并复原' : '开启自动降音'}</button>
    </div>
    <div className="flex flex-col gap-1">
      <strong className="text-[var(--accent-text)]" role="status">{status}</strong>
      <span className="text-xs">{!isTauri() ? '网页模拟 · 不改系统音量' : !s.enabled ? '自动检测已关闭' : s.ready ? '仅识别前台 Apex 窗口' : '正在启动 Windows OCR…'}</span>
    </div>
    <label className="flex items-center gap-4">保留原音量
      <GlassRange aria-label="压低音量比例" className="min-w-0 flex-1" min="5" max="50" value={s.ratio}
        disabled={s.ducked || s.busy} onChange={e => update({ ratio: +e.target.value })}/>
      <b className="tabular-nums">{s.ratio}%</b>
    </label>
    <div className="flex flex-wrap items-center gap-3">
      <label className="mr-auto flex items-center gap-2"><input type="checkbox" checked={s.chime}
        onChange={e => update({ chime: e.target.checked })}/>降音和复原时播放提示音</label>
      <button className="liquid-glass-btn rounded-xl px-4 py-2 disabled:opacity-50" disabled={s.ducked || s.busy}
        onClick={() => volume(true, true)}>测试降音 · 5 秒</button>
      <button className="liquid-glass-btn rounded-xl px-4 py-2" onClick={() => volume(false)}>手动复原</button>
    </div>
    {s.error && <p role="alert" className="break-words text-[var(--warning)]">{s.error}</p>}
    <p className="flex items-start gap-2 type-caption reading-width text-[var(--text-muted)]"><ShieldCheck size={17} className="shrink-0"/>
      只调节未静音的 r5apex*.exe 会话，OOPZ、Discord 和音乐音量保持不变。无注入，不读写游戏内存，不拦截键鼠。Windows OCR 连续 3 次识别倒地后降音，拉起或结算连续 2 次后复原。切换工具不会停止检测。</p>
  </div>;
}
