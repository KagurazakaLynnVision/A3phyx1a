// Global singleton manager for the Windows OCR summary/pack/currency watcher.
// Survives React tab switches so users never silently lose capture when navigating away.
import { Channel, invoke } from '@tauri-apps/api/core';
import { parseSummary, recognizeCards, type SummaryRecord, type TextBox } from './summary';
import { appendPackToHeirloomStorage, isPackScreenLines } from './packParser';
import { applyCurrencySnapshot } from './currencySync';

type OcrEvent = {
  boxes?: TextBox[];
  retry?: TextBox[];
  summary?: boolean;
  pack?: boolean;
  dead?: boolean;
  currency?: boolean;
  metals?: number;
  tokens?: number;
  coins?: number;
  exotics?: number | null;
  source?: 'lobby' | 'pack';
  keyword?: string;
  ready?: boolean;
  hotkey?: boolean;
  langs?: string[];
  ended?: boolean;
  error?: string;
  path?: string;
  lines?: string[];
  manual?: boolean;
  audioAnchored?: boolean;
  anchorMissed?: boolean;
};

export interface SummarySessionState {
  active: boolean;
  stopping: boolean;
  automatic: boolean;
  account: string;
  slot: number;
  status: string;
  langs: string[];
  lastCaptureAt: number | null;
}

type Listener = (state: SummarySessionState) => void;

const listeners = new Set<Listener>();
let generation = 0;
let starting = false;
let state: SummarySessionState = {
  active: false,
  stopping: false,
  automatic: true,
  account: '',
  slot: 1,
  status: '',
  langs: [],
  lastCaptureAt: null,
};

function emit() {
  listeners.forEach((fn) => fn(state));
}

function storageKey(account: string) {
  return 'apex-summary:v1:' + account;
}

export function loadSummaryRecords(account: string): SummaryRecord[] {
  try {
    return JSON.parse(localStorage.getItem(storageKey(account)) || '[]');
  } catch {
    return [];
  }
}

export function saveSummaryRecords(account: string, records: SummaryRecord[]): boolean {
  try {
    localStorage.setItem(storageKey(account), JSON.stringify(records));
    return true;
  } catch {
    return false;
  }
}

function appendSummaryRecord(account: string, rec: SummaryRecord): boolean {
  const prev = loadSummaryRecords(account);
  const next = [rec, ...prev].slice(0, 500);
  const ok = saveSummaryRecords(account, next);
  window.dispatchEvent(new CustomEvent('apex-summary-records-updated', { detail: { account, records: next } }));
  return ok;
}

export function getSummarySessionState(): SummarySessionState {
  return state;
}

export function subscribeSummarySession(fn: Listener): () => void {
  listeners.add(fn);
  fn(state);
  return () => {
    listeners.delete(fn);
  };
}

export function updateSummarySessionOptions(patch: Partial<Pick<SummarySessionState, 'automatic' | 'slot' | 'account'>>): void {
  state = { ...state, ...patch };
  emit();
}

export async function stopSummarySession(): Promise<void> {
  state = { ...state, stopping: true };
  emit();
  try {
    await invoke('stop_summary');
    generation++;
    state = { ...state, active: false, stopping: false, status: '已停止' };
    emit();
  } catch (err) {
    state = { ...state, stopping: false, status: '停止失败，请重试或退出软件。' + String(err) };
    emit();
  }
}

export async function startSummarySession(opts: {
  account: string;
  slot: number;
  automatic: boolean;
}): Promise<void> {
  if (starting || state.active) return;
  starting = true;
  const id = ++generation;
  state = {
    ...state,
    active: true,
    stopping: false,
    account: opts.account,
    slot: opts.slot,
    automatic: opts.automatic,
    status: '正在启动低内存 Windows OCR 哨兵…',
  };
  emit();

  const buildChannel = () => {
    const events = new Channel<OcrEvent>();
    events.onmessage = (e) => {
      if (generation !== id) return;
      if (e.ended) {
        state = {
          ...state,
          active: false,
          stopping: false,
          status:
            state.status.startsWith('已停止') || state.status.startsWith('识别已结束')
              ? state.status
              : '识别已结束 · ' + state.status,
        };
        emit();
      } else if (e.error) {
        state = { ...state, status: e.error };
        emit();
      } else if (e.ready) {
        const langs = Array.isArray(e.langs) ? e.langs : [];
        state = {
          ...state,
          langs,
          status: e.hotkey
            ? '全语言通用几何 OCR 哨兵运行中（免装额外语言包 · 淘汰/音效锚点高频稳帧抓结算 · F9 可抓拍）'
            : '全语言通用几何 OCR 哨兵运行中（免装额外语言包 · 淘汰/音效锚点高频稳帧抓结算）· F9 已被占用',
        };
        emit();
      } else if (e.currency && typeof e.metals === 'number' && typeof e.tokens === 'number' && typeof e.coins === 'number') {
        applyCurrencySnapshot(
          {
            metals: e.metals,
            tokens: e.tokens,
            coins: e.coins,
            exotics: e.exotics ?? null,
            source: e.source ?? 'lobby',
          },
          state.account || undefined,
        );
      } else if (e.anchorMissed) {
        state = {
          ...state,
          status: '已回到大厅，但本次全队阵亡音效锚点后未检测到结算页停留（可能已跳过结算页；可在大厅按 F9 手动补抓或核对战绩）',
        };
        emit();
        window.dispatchEvent(new CustomEvent('apex-summary-anchor-missed', { detail: { account: state.account, time: Date.now() } }));
      } else if (e.dead && !e.path) {
        window.dispatchEvent(
          new CustomEvent('apex-player-dead', {
            detail: { summary: !!e.summary, keyword: e.keyword || '淘汰画面', time: Date.now() },
          }),
        );
      } else if (e.path) {
        if (e.dead || e.summary) {
          window.dispatchEvent(
            new CustomEvent('apex-player-dead', {
              detail: { summary: !!e.summary, keyword: e.keyword || (e.summary ? '对局总结页' : '淘汰画面'), time: Date.now() },
            }),
          );
        }
        const lines = e.lines ?? [];
        if (e.pack || (!e.summary && isPackScreenLines(lines))) {
          const time = Date.now();
          const { parsed } = appendPackToHeirloomStorage(state.account || undefined, {
            lines,
            path: e.path,
            manual: !!e.manual,
            time,
          });
          window.dispatchEvent(
            new CustomEvent('apex-pack-opened', {
              detail: { account: state.account || undefined, lines, path: e.path, manual: !!e.manual, time, rarity: parsed.rarity },
            }),
          );
          state = {
            ...state,
            lastCaptureAt: time,
            status: `已识别大厅开箱（${e.manual ? 'F9 抓拍' : '自动'}），已记入「神秘小工具 → 传家宝保底」`,
          };
          emit();
          return;
        }
        const parsed = parseSummary(lines);
        const cards = recognizeCards(e.boxes ?? [], e.retry ?? []);
        if (cards.length === 3) parsed.stats = cards.map((c) => c.combat);
        const now = Date.now();
        const rec: SummaryRecord = {
          ...parsed,
          cards,
          slot: state.slot,
          summary: !!e.summary,
          path: e.path,
          time: now,
          manual: !!e.manual,
          confirmed: false,
        };
        const savedOk = appendSummaryRecord(state.account, rec);
        if (rec.summary && e.path) {
          window.dispatchEvent(
            new CustomEvent('apex-summary-captured', {
              detail: { account: state.account, path: e.path, time: now },
            }),
          );
        }
        const mine = cards[state.slot];
        const note = [
          rec.rank ? `第 ${rec.rank} 名` : '',
          mine?.combat ? `${mine.combat.split('/')[0]} 击杀` : '',
          mine?.damage ? `${mine.damage} 伤害` : '',
        ]
          .filter(Boolean)
          .join('，');
        state = {
          ...state,
          lastCaptureAt: now,
          status: savedOk
            ? `已保存截图。${note || '数据待核对'}。可稍后核对。`
            : '本机存储已满，无法保存识别记录',
        };
        emit();
      }
    };
    return events;
  };

  try {
    await invoke('start_summary', { automatic: opts.automatic, deathOnly: false, events: buildChannel() });
  } catch (err) {
    const msg = String(err);
    if (msg.includes('OCR_ALREADY_RUNNING')) {
      // Upgrade seamlessly from deathOnly ("死后刷抖音") to full mode (which also emits apex-player-dead).
      try {
        await invoke('stop_summary');
        await new Promise((r) => window.setTimeout(r, 200));
        if (generation !== id) return;
        await invoke('start_summary', { automatic: opts.automatic, deathOnly: false, events: buildChannel() });
        window.dispatchEvent(new CustomEvent('apex-summary-upgraded'));
        state = {
          ...state,
          status: '已从「死后刷抖音」轻量监听平滑升级为全功能哨兵（同时保留阵亡跳转与开箱/结算抓图）',
        };
        emit();
        return;
      } catch (retryErr) {
        state = { ...state, active: false, status: '升级全功能 OCR 失败：' + String(retryErr) };
        emit();
        return;
      }
    }
    state = { ...state, active: false, status: msg };
    emit();
  } finally {
    starting = false;
  }
}

export function noteAudioAnchorHit(score: number, source: string): void {
  state = {
    ...state,
    status: `命中全队阵亡音效锚点（${source} · ${score}%）→ 已锁定 90s 高频（250ms）结算抓拍窗口`,
  };
  emit();
}

export async function triggerSummaryBurst(source: 'audio' | 'ocr' = 'audio'): Promise<void> {
  try {
    await invoke('trigger_summary_burst', { source });
  } catch {
    // ignore outside Windows Tauri runtime
  }
}
