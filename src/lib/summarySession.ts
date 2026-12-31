// Global singleton manager for the Windows OCR summary/pack/currency watcher.
// Survives React tab switches so users never silently lose capture when navigating away.
import { Channel, invoke } from '@tauri-apps/api/core';
import {
  parseDeathRecap,
  parseSummary,
  recognizeCards,
  type CaptureKind,
  type CaptureSource,
  type SummaryRecord,
  type TextBox,
} from './summary';
import { isPackScreenLines } from './packParser';
import {
  PACK_LEDGER_UPDATED_EVENT,
  getDefaultPackLedgerBackend,
  submitSummaryPackCandidate,
  type LegacyOcrPackDetail,
  type LegacyOcrSubmissionOutcome,
  type PackLedgerBackend,
} from './packLedgerClient';
import { applyCurrencySnapshot } from './currencySync';

type OcrEvent = {
  boxes?: TextBox[];
  retry?: TextBox[];
  summary?: boolean;
  pack?: boolean;
  dead?: boolean;
  captureKind?: CaptureKind | 'pack';
  captureSource?: CaptureSource;
  qualityScore?: number;
  stabilized?: boolean;
  upgrade?: boolean;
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

function completenessScore(rec: SummaryRecord): number {
  let s = rec.qualityScore ?? 0;
  if (rec.matchCode) s += 8;
  if (rec.rank) s += 3;
  if (rec.mode) s += 1;
  s += (rec.ids?.filter(Boolean).length ?? 0) * 3;
  for (const c of rec.cards ?? []) {
    if (c.combat) s += 2;
    if (c.damage) s += 3;
    if (c.survival) s += 2;
    if (c.name) s += 1;
  }
  return s;
}

function upsertSummaryRecord(
  account: string,
  rec: SummaryRecord,
  allowUpgrade: boolean,
): { ok: boolean; upgraded: boolean; skipped: boolean } {
  const prev = loadSummaryRecords(account);
  const now = rec.time;

  if (rec.captureKind === 'death') {
    const recentIdx = prev.findIndex(
      (old) => old.captureKind === 'death' && Math.abs(now - old.time) <= 25_000,
    );
    if (recentIdx >= 0) {
      if (!allowUpgrade) return { ok: true, upgraded: false, skipped: true };
      const next = [...prev];
      next[recentIdx] = {
        ...prev[recentIdx],
        ...rec,
        rank: rec.rank || prev[recentIdx].rank,
        mode: rec.mode || prev[recentIdx].mode,
        deathSummary: rec.deathSummary || prev[recentIdx].deathSummary,
      };
      const ok = saveSummaryRecords(account, next);
      window.dispatchEvent(new CustomEvent('apex-summary-records-updated', { detail: { account, records: next } }));
      return { ok, upgraded: true, skipped: false };
    }
  } else if (rec.summary && !rec.manual) {
    const matchIdx = prev.findIndex((old) => {
      if (old.captureKind === 'death' || !old.summary) return false;
      if (rec.matchCode && old.matchCode && old.matchCode.toLowerCase() === rec.matchCode.toLowerCase()) {
        return Math.abs(now - old.time) <= 180_000;
      }
      return allowUpgrade && Math.abs(now - old.time) <= 30_000;
    });
    if (matchIdx >= 0) {
      const old = prev[matchIdx];
      if (old.confirmed) return { ok: true, upgraded: false, skipped: true };
      const better = completenessScore(rec) >= completenessScore(old);
      if (!better && !allowUpgrade) return { ok: true, upgraded: false, skipped: true };
      const merged: SummaryRecord = {
        ...old,
        ...rec,
        matchCode: rec.matchCode || old.matchCode,
        rank: rec.rank || old.rank,
        mode: rec.mode || old.mode,
        ids: rec.ids.length >= old.ids.length ? rec.ids : old.ids,
        cards: (rec.cards?.length ?? 0) >= (old.cards?.length ?? 0) ? rec.cards : old.cards,
        stabilized: Boolean(rec.stabilized || old.stabilized),
        qualityScore: Math.max(rec.qualityScore ?? 0, old.qualityScore ?? 0),
      };
      const next = [...prev];
      next[matchIdx] = merged;
      const ok = saveSummaryRecords(account, next);
      window.dispatchEvent(new CustomEvent('apex-summary-records-updated', { detail: { account, records: next } }));
      return { ok, upgraded: true, skipped: false };
    }
  }

  const next = [rec, ...prev].slice(0, 500);
  const ok = saveSummaryRecords(account, next);
  window.dispatchEvent(new CustomEvent('apex-summary-records-updated', { detail: { account, records: next } }));
  return { ok, upgraded: false, skipped: false };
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
    // Notify shared consumers (e.g. deathDouyin) so they can seamlessly re-arm deathOnly OCR if still enabled.
    window.dispatchEvent(new CustomEvent('apex-summary-stopped'));
  } catch (err) {
    state = { ...state, stopping: false, status: '停止失败，请重试或退出软件。' + String(err) };
    emit();
  }
}

/**
 * Stage C single-writer handoff for legacy summary/F9 pack OCR screens.
 * Never writes `apex-studio-heirloom-v1:*` localStorage; routes strictly through the
 * unified Stage A ledger with deterministic openingId deduplication.
 */
export async function routeSummaryPackCandidate(
  account: string | undefined,
  detail: LegacyOcrPackDetail,
  backend: PackLedgerBackend = getDefaultPackLedgerBackend(),
): Promise<LegacyOcrSubmissionOutcome> {
  const res = await submitSummaryPackCandidate(backend, account, detail);
  if (typeof window !== 'undefined' && res.accepted) {
    window.dispatchEvent(
      new CustomEvent(PACK_LEDGER_UPDATED_EVENT, {
        detail: {
          account: account?.trim() || undefined,
          openingId: res.openingId,
          outcome: res.outcome,
          status: res.status,
          projectionVersion: res.projectionVersion,
          rarity: res.rarity,
          time: detail.time ?? Date.now(),
        },
      }),
    );
    // Emit legacy soundboard notification only for newly inserted (non-replayed) openings.
    if (res.outcome === 'inserted') {
      window.dispatchEvent(
        new CustomEvent('apex-pack-opened', {
          detail: {
            account: account?.trim() || undefined,
            lines: detail.lines,
            path: detail.path,
            manual: !!detail.manual,
            time: detail.time ?? Date.now(),
            rarity: res.rarity,
            openingId: res.openingId,
            status: res.status,
          },
        }),
      );
    }
  }
  return res;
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
            ? '全语言通用几何 OCR 哨兵运行中（阵亡/击杀回放 + 结算页双抓拍 · 稳帧择优 · F9 手动抓拍）'
            : '全语言通用几何 OCR 哨兵运行中（阵亡/击杀回放 + 结算页双抓拍 · 稳帧择优）· F9 已被占用',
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
          status: '已回到大厅，未检测到结算页停留（阵亡图若已抓拍会保留；可在大厅按 F9 手动补抓）',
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
        const lines = e.lines ?? [];
        const now = Date.now();

        if (e.pack || (!e.summary && e.captureKind !== 'death' && isPackScreenLines(lines))) {
          const captureAccount = state.account || undefined;
          const isManual = !!e.manual;
          state = {
            ...state,
            lastCaptureAt: now,
            status: '检测到开箱画面，正在投递至统一传家宝账本…',
          };
          emit();
          void routeSummaryPackCandidate(captureAccount, {
            lines,
            path: e.path,
            manual: isManual,
            time: now,
          }).then((res) => {
            if (generation !== id) return;
            if (!res.accepted) {
              state = {
                ...state,
                status:
                  res.reason === 'account_id_unconfirmed'
                    ? '检测到开箱画面，但尚未绑定确认账号（禁止 default 落账），未计入保底'
                    : `开箱候选入账被拒绝（未修改计数）：${res.reason ?? '未知错误'}`,
              };
            } else if (res.outcome === 'idempotentReplay') {
              state = {
                ...state,
                status: '检测到重复开箱画面（已按 openingId 幂等去重，未重复计箱）',
              };
            } else if (res.status === 'pendingReview') {
              state = {
                ...state,
                status: `已将开箱候选记入「待核对队列」（${isManual ? 'F9 抓拍' : 'OCR 候选'}，未自动推高保底，请在传家宝卡片确认）`,
              };
            } else {
              state = {
                ...state,
                status: `已记入统一传家宝账本（${isManual ? 'F9 抓拍' : '自动'}，投影 v${res.projectionVersion ?? '-'}）`,
              };
            }
            emit();
          });
          return;
        }

        // Death / Kill Recap screenshot: save separately while continuing to watch for Match Summary.
        if (e.captureKind === 'death' || (e.dead && !e.summary && !e.manual)) {
          const deathInfo = parseDeathRecap(lines, e.keyword || '');
          const deathRec: SummaryRecord = {
            matchCode: '',
            ids: [],
            rank: deathInfo.rank,
            stats: [],
            ...(deathInfo.mode ? { mode: deathInfo.mode } : {}),
            summary: false,
            captureKind: 'death',
            captureSource: e.captureSource ?? (e.audioAnchored ? 'audio-anchor' : 'death-ocr'),
            qualityScore: e.qualityScore,
            stabilized: Boolean(e.stabilized),
            deathKeyword: deathInfo.deathKeyword,
            deathSummary: deathInfo.deathSummary,
            path: e.path,
            time: now,
            manual: false,
            confirmed: false,
          };
          const res = upsertSummaryRecord(state.account, deathRec, Boolean(e.upgrade));
          window.dispatchEvent(
            new CustomEvent('apex-player-dead', {
              detail: {
                summary: false,
                keyword: deathInfo.deathKeyword,
                hasDeathScreenshot: true,
                time: now,
              },
            }),
          );
          state = {
            ...state,
            lastCaptureAt: now,
            status: res.ok
              ? res.upgraded
                ? `已更新更清晰的击杀回放图（${deathInfo.deathSummary || deathInfo.deathKeyword}），继续监听结算页…`
                : `已保存阵亡 / 击杀回放图（${deathInfo.deathSummary || deathInfo.deathKeyword}），继续监听对局总结页…`
              : '本机存储已满，无法保存阵亡截图记录',
          };
          emit();
          return;
        }

        if (e.dead || e.summary) {
          window.dispatchEvent(
            new CustomEvent('apex-player-dead', {
              detail: { summary: !!e.summary, keyword: e.keyword || (e.summary ? '对局总结页' : '淘汰画面'), time: now },
            }),
          );
        }

        const parsed = parseSummary(lines);
        const cards = recognizeCards(e.boxes ?? [], e.retry ?? [], { allowPartial: true });
        if (cards.length > 0) parsed.stats = cards.map((c) => c.combat);
        // Resolve slot strictly by preserved column index (`col`) when cards are partial; never clamp into a compressed array.
        let effectiveSlot: number | undefined;
        if (cards.length === 3) {
          effectiveSlot = state.slot;
        } else if (cards.length > 0) {
          const colIdx = cards.findIndex((c) => c.col === state.slot);
          effectiveSlot = colIdx >= 0 ? colIdx : undefined;
        } else {
          effectiveSlot = state.slot;
        }
        const captureKind: CaptureKind = e.summary ? 'summary' : e.manual ? 'manual' : 'summary';
        const captureSource: CaptureSource =
          e.captureSource ?? (e.manual ? 'manual-f9' : e.audioAnchored ? 'audio-anchor' : 'auto-summary');
        const rec: SummaryRecord = {
          ...parsed,
          cards,
          ...(effectiveSlot !== undefined ? { slot: effectiveSlot } : {}),
          summary: !!e.summary,
          captureKind,
          captureSource,
          qualityScore: e.qualityScore,
          stabilized: Boolean(e.stabilized),
          path: e.path,
          time: now,
          manual: !!e.manual,
          confirmed: false,
        };
        const res = upsertSummaryRecord(state.account, rec, Boolean(e.upgrade));
        if (rec.summary && e.path) {
          window.dispatchEvent(
            new CustomEvent('apex-summary-captured', {
              detail: { account: state.account, path: e.path, time: now, upgraded: res.upgraded },
            }),
          );
        }
        const mine = effectiveSlot !== undefined ? cards[effectiveSlot] : undefined;
        const note = [
          rec.mode || '',
          rec.rank ? `第 ${rec.rank} 名` : '',
          mine?.combat ? `${mine.combat.split('/')[0]} 击杀` : '',
          mine?.damage ? `${mine.damage} 伤害` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        state = {
          ...state,
          lastCaptureAt: now,
          status: !res.ok
            ? '本机存储已满，无法保存识别记录'
            : res.upgraded
              ? `已自动择优更新同局高清结算图（${note || '数据更完整'}）`
              : `已保存结算截图（${note || '数据待核对'}）${rec.stabilized ? ' · 稳帧优选' : ''}`,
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
          status: '已从「死后刷抖音」轻量监听平滑升级为全功能哨兵（同时保留阵亡跳转与阵亡/结算双抓拍）',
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
    status: `命中全队阵亡音效锚点（${source} · ${score}%）→ 已锁定 90s 高频（250ms）阵亡与结算双抓拍窗口`,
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
