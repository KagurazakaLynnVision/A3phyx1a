import { Channel, invoke } from '@tauri-apps/api/core';
import { bridge, isTauri } from './tauriBridge';
import { applyCurrencySnapshot } from './currencySync';
import { getSummarySessionState } from './summarySession';

export type DeathTargetPresetId =
  | 'douyin_rec'
  | 'douyin_jingxuan'
  | 'douyin_live'
  | 'bilibili_hot'
  | 'custom';

export interface DeathTargetPreset {
  id: DeathTargetPresetId;
  label: string;
  url: string;
  shortName: string;
}

export const DEATH_TARGET_PRESETS: DeathTargetPreset[] = [
  { id: 'douyin_rec', label: '抖音推荐流', shortName: '抖音推荐', url: 'https://www.douyin.com/?recommend=1' },
  { id: 'douyin_jingxuan', label: '抖音精选', shortName: '抖音精选', url: 'https://www.douyin.com/jingxuan' },
  { id: 'douyin_live', label: '抖音直播', shortName: '抖音直播', url: 'https://live.douyin.com/' },
  { id: 'bilibili_hot', label: 'B 站热门', shortName: 'B 站热门', url: 'https://www.bilibili.com/v/popular/all' },
  { id: 'custom', label: '自定义网址', shortName: '自定义', url: '' },
];

export interface DeathDouyinStats {
  totalCount: number;
  todayCount: number;
  todayDate: string;
  lastTriggeredAt: string;
  lastReason: string;
}

export interface DeathDouyinConfig {
  enabled: boolean;
  triggerOnEliminated: boolean;
  triggerOnSummary: boolean;
  waitForSummaryScreenshot: boolean;
  countdownSec: number;
  cooldownSec: number;
  presetId: DeathTargetPresetId;
  customUrl: string;
  stats: DeathDouyinStats;
}

export interface DeathDouyinRuntime {
  watching: boolean;
  sharedWithSummary: boolean;
  waitingForSummary: boolean;
  statusText: string;
  countdownRemaining: number | null;
  pendingReason: string;
  lastCooldownUntil: number;
}

const STORAGE_KEY = 'apex-studio-death-douyin-v1';
const SUMMARY_WAIT_TIMEOUT_MS = 12_000;

function todayKey() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function nowLabel() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function getDefaultDeathDouyinConfig(): DeathDouyinConfig {
  return {
    enabled: false,
    triggerOnEliminated: true,
    triggerOnSummary: true,
    waitForSummaryScreenshot: true,
    countdownSec: 3,
    cooldownSec: 60,
    presetId: 'douyin_rec',
    customUrl: '',
    stats: {
      totalCount: 0,
      todayCount: 0,
      todayDate: todayKey(),
      lastTriggeredAt: '',
      lastReason: '',
    },
  };
}

export function loadDeathDouyinConfig(): DeathDouyinConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return getDefaultDeathDouyinConfig();
    const p = JSON.parse(raw) as Partial<DeathDouyinConfig>;
    const def = getDefaultDeathDouyinConfig();
    const t = todayKey();
    const savedStats = p.stats ?? def.stats;
    return {
      enabled: Boolean(p.enabled),
      triggerOnEliminated: p.triggerOnEliminated !== false,
      triggerOnSummary: p.triggerOnSummary !== false,
      waitForSummaryScreenshot: p.waitForSummaryScreenshot !== false,
      countdownSec: [0, 3, 5, 8].includes(Number(p.countdownSec)) ? Number(p.countdownSec) : 3,
      cooldownSec: [30, 60, 120, 180].includes(Number(p.cooldownSec)) ? Number(p.cooldownSec) : 60,
      presetId: DEATH_TARGET_PRESETS.some((x) => x.id === p.presetId) ? (p.presetId as DeathTargetPresetId) : 'douyin_rec',
      customUrl: typeof p.customUrl === 'string' ? p.customUrl : '',
      stats: {
        totalCount: Math.max(0, Number(savedStats.totalCount) || 0),
        todayCount: savedStats.todayDate === t ? Math.max(0, Number(savedStats.todayCount) || 0) : 0,
        todayDate: t,
        lastTriggeredAt: typeof savedStats.lastTriggeredAt === 'string' ? savedStats.lastTriggeredAt : '',
        lastReason: typeof savedStats.lastReason === 'string' ? savedStats.lastReason : '',
      },
    };
  } catch {
    return getDefaultDeathDouyinConfig();
  }
}

export function resolveDeathTargetUrl(cfg: DeathDouyinConfig): string {
  if (cfg.presetId === 'custom') {
    const raw = cfg.customUrl.trim();
    if (/^https?:\/\//i.test(raw)) return raw;
    return 'https://www.douyin.com/?recommend=1';
  }
  return DEATH_TARGET_PRESETS.find((p) => p.id === cfg.presetId)?.url ?? 'https://www.douyin.com/?recommend=1';
}

export function isValidTargetUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

type Listener = (cfg: DeathDouyinConfig, rt: DeathDouyinRuntime) => void;

let configState: DeathDouyinConfig = loadDeathDouyinConfig();
let runtimeState: DeathDouyinRuntime = {
  watching: false,
  sharedWithSummary: false,
  waitingForSummary: false,
  statusText: '未开启',
  countdownRemaining: null,
  pendingReason: '',
  lastCooldownUntil: 0,
};
let ownsOcr = false;
let watchEpoch = 0;
let countdownTimer: number | null = null;
let summaryWaitTimer: number | null = null;
const listeners = new Set<Listener>();
let initialized = false;

function persistConfig() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(configState));
  } catch {
    // ignore storage errors
  }
}

function emit() {
  listeners.forEach((fn) => fn(configState, runtimeState));
}

function isWindowsTauri() {
  return isTauri() && navigator.userAgent.includes('Windows');
}

function clearSummaryWait() {
  if (summaryWaitTimer !== null) {
    window.clearTimeout(summaryWaitTimer);
    summaryWaitTimer = null;
  }
  if (runtimeState.waitingForSummary) {
    runtimeState = { ...runtimeState, waitingForSummary: false };
  }
}

function clearCountdown() {
  clearSummaryWait();
  if (countdownTimer !== null) {
    window.clearInterval(countdownTimer);
    countdownTimer = null;
  }
  runtimeState = { ...runtimeState, countdownRemaining: null, waitingForSummary: false, pendingReason: '' };
}

export function cancelPendingJump() {
  clearCountdown();
  runtimeState = { ...runtimeState, statusText: runtimeState.watching ? '已取消本次跳转，继续监听中…' : '已取消本次跳转' };
  emit();
}

export async function executeJumpNow(reason?: string) {
  const usedReason = reason || runtimeState.pendingReason || '手动试跳';
  clearCountdown();
  const url = resolveDeathTargetUrl(configState);
  const t = todayKey();
  configState = {
    ...configState,
    stats: {
      totalCount: configState.stats.totalCount + 1,
      todayCount: (configState.stats.todayDate === t ? configState.stats.todayCount : 0) + 1,
      todayDate: t,
      lastTriggeredAt: nowLabel(),
      lastReason: usedReason,
    },
  };
  persistConfig();
  runtimeState = {
    ...runtimeState,
    lastCooldownUntil: Date.now() + configState.cooldownSec * 1000,
    statusText: `已跳转：${usedReason}（冷却 ${configState.cooldownSec}s）`,
  };
  emit();
  await bridge.openExternalUrl(url);
}

export function triggerDeathJump(reason: string, force = false) {
  if (!force) {
    if (!configState.enabled) return;
    if (Date.now() < runtimeState.lastCooldownUntil) return;
    if (runtimeState.countdownRemaining !== null) return;
  }
  clearSummaryWait();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('apex-death-triggered', { detail: { reason, force } }));
  }
  const wait = configState.countdownSec;
  if (wait <= 0) {
    void executeJumpNow(reason);
    return;
  }
  clearCountdown();
  let left = wait;
  runtimeState = {
    ...runtimeState,
    countdownRemaining: left,
    pendingReason: reason,
    statusText: `检测到「${reason}」，${left} 秒后跳转`,
  };
  emit();
  countdownTimer = window.setInterval(() => {
    left -= 1;
    if (left <= 0) {
      void executeJumpNow(reason);
    } else {
      runtimeState = { ...runtimeState, countdownRemaining: left, statusText: `检测到「${reason}」，${left} 秒后跳转` };
      emit();
    }
  }, 1000);
}

function beginWaitForSummaryScreenshot(reason: string) {
  if (runtimeState.waitingForSummary || runtimeState.countdownRemaining !== null) return;
  if (Date.now() < runtimeState.lastCooldownUntil) return;
  clearSummaryWait();
  runtimeState = {
    ...runtimeState,
    waitingForSummary: true,
    pendingReason: reason,
    statusText: `已检测到「${reason}」，等待结算页自动截图完成再跳转（最多 12s，防抢前台漏图）`,
  };
  emit();
  summaryWaitTimer = window.setTimeout(() => {
    summaryWaitTimer = null;
    if (!runtimeState.waitingForSummary) return;
    const pending = runtimeState.pendingReason || reason;
    runtimeState = { ...runtimeState, waitingForSummary: false };
    triggerDeathJump(`${pending}（结算等待超时兜底）`);
  }, SUMMARY_WAIT_TIMEOUT_MS);
}

function releaseSummaryWait(suffix: string) {
  if (!runtimeState.waitingForSummary) return;
  const pending = runtimeState.pendingReason || '对局结算';
  clearSummaryWait();
  triggerDeathJump(`${pending} · ${suffix}`);
}

function handleExternalDeathEvent(ev: Event) {
  const detail = (ev as CustomEvent<{ summary?: boolean; keyword?: string }>).detail ?? {};
  const isSummary = Boolean(detail.summary);
  if (isSummary) {
    if (runtimeState.waitingForSummary) {
      releaseSummaryWait('结算页已就绪');
      return;
    }
    if (!configState.triggerOnSummary) return;
    triggerDeathJump(detail.keyword || '对局总结页');
    return;
  }
  if (!configState.triggerOnEliminated) return;
  const reason = detail.keyword || '淘汰画面';
  const summarySession = getSummarySessionState();
  if (configState.waitForSummaryScreenshot && summarySession.active && summarySession.automatic) {
    beginWaitForSummaryScreenshot(reason);
    return;
  }
  triggerDeathJump(reason);
}

export function initDeathDouyinGlobal() {
  if (initialized) return;
  initialized = true;
  window.addEventListener('apex-player-dead', handleExternalDeathEvent);
  window.addEventListener('apex-summary-captured', () => {
    if (runtimeState.waitingForSummary) {
      releaseSummaryWait('结算截图已完成');
    }
  });
  window.addEventListener('apex-summary-anchor-missed', () => {
    if (runtimeState.waitingForSummary) {
      releaseSummaryWait('已返回大厅');
    }
  });
  window.addEventListener('apex-summary-upgraded', () => {
    if (!configState.enabled) return;
    ownsOcr = false;
    runtimeState = {
      ...runtimeState,
      watching: true,
      sharedWithSummary: true,
      statusText: '已与全功能 OCR 哨兵共享侦测流（零冲突）',
    };
    emit();
  });
  window.addEventListener('apex-summary-stopped', () => {
    if (!configState.enabled || ownsOcr) return;
    // 共享的全功能结算 OCR 已手动停止，自动回退拉起独立 deathOnly 监听
    void startDeathWatcher();
  });
}

export async function startDeathWatcher(): Promise<void> {
  initDeathDouyinGlobal();
  const myEpoch = ++watchEpoch;
  if (!isWindowsTauri()) {
    runtimeState = {
      ...runtimeState,
      watching: true,
      sharedWithSummary: false,
      statusText: '预览模式已就绪（点「立即试一次」体验倒计时与跳转；自动 OCR 侦测仅限 Windows 桌面版）',
    };
    emit();
    return;
  }
  type OcrEvent = { ready?: boolean; ended?: boolean; error?: string; dead?: boolean; summary?: boolean; keyword?: string; currency?: boolean; metals?: number; tokens?: number; coins?: number; exotics?: number | null; source?: 'lobby' | 'pack' };
  const events = new Channel<OcrEvent>();
  events.onmessage = (e) => {
    if (myEpoch !== watchEpoch) return;
    if (e.ended) {
      ownsOcr = false;
      runtimeState = { ...runtimeState, watching: false, sharedWithSummary: false, statusText: 'OCR 监听已结束' };
      emit();
    } else if (e.error) {
      runtimeState = { ...runtimeState, statusText: e.error };
      emit();
    } else if (e.ready) {
      runtimeState = { ...runtimeState, watching: true, sharedWithSummary: false, statusText: '正在监听 Apex 阵亡 / 观战 / 结算 / 货币（零注入 OCR）' };
      emit();
    } else if (e.currency && typeof e.metals === 'number' && typeof e.tokens === 'number' && typeof e.coins === 'number') {
      applyCurrencySnapshot({
        metals: e.metals,
        tokens: e.tokens,
        coins: e.coins,
        exotics: e.exotics ?? null,
        source: e.source ?? 'lobby',
      });
    } else if (e.dead || e.summary) {
      window.dispatchEvent(
        new CustomEvent('apex-player-dead', {
          detail: { summary: Boolean(e.summary), keyword: e.keyword || (e.summary ? '对局总结页' : '淘汰画面') },
        }),
      );
    }
  };
  try {
    await invoke('start_summary', { automatic: true, deathOnly: true, events });
    if (myEpoch !== watchEpoch || !configState.enabled) {
      // Stopped while start_summary was in-flight: immediately clean up orphan OCR process
      try { await invoke('stop_summary'); } catch { /* ignore */ }
      return;
    }
    ownsOcr = true;
    runtimeState = { ...runtimeState, watching: true, sharedWithSummary: false, statusText: '正在启动 Windows OCR 侦测…' };
    emit();
  } catch (err) {
    if (myEpoch !== watchEpoch) return;
    const msg = String(err);
    if (msg.includes('OCR_ALREADY_RUNNING')) {
      ownsOcr = false;
      runtimeState = {
        ...runtimeState,
        watching: true,
        sharedWithSummary: true,
        statusText: '已与「战绩页 · 结算识别」共享 OCR 侦测流（零冲突）',
      };
      emit();
    } else {
      configState = { ...configState, enabled: false };
      persistConfig();
      runtimeState = { ...runtimeState, watching: false, statusText: msg };
      emit();
    }
  }
}

export async function stopDeathWatcher(): Promise<void> {
  watchEpoch++;
  clearCountdown();
  if (ownsOcr && isWindowsTauri()) {
    ownsOcr = false;
    try {
      await invoke('stop_summary');
    } catch {
      // ignore stop error
    }
  }
  runtimeState = { ...runtimeState, watching: false, sharedWithSummary: false, waitingForSummary: false, statusText: '已关闭' };
  emit();
}

export function updateDeathDouyinConfig(patch: Partial<DeathDouyinConfig>) {
  const prevEnabled = configState.enabled;
  configState = { ...configState, ...patch };
  persistConfig();
  emit();
  if (patch.enabled === true && !prevEnabled) {
    void startDeathWatcher();
  } else if (patch.enabled === false && prevEnabled) {
    void stopDeathWatcher();
  }
}

export function resetDeathDouyinStats() {
  configState = {
    ...configState,
    stats: { totalCount: 0, todayCount: 0, todayDate: todayKey(), lastTriggeredAt: '', lastReason: '' },
  };
  persistConfig();
  emit();
}

export function subscribeDeathDouyin(fn: Listener) {
  initDeathDouyinGlobal();
  listeners.add(fn);
  fn(configState, runtimeState);
  return () => {
    listeners.delete(fn);
  };
}
