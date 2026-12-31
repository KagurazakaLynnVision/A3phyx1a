import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  Gift,
  Plus,
  Radio,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { type PackRarity } from '../lib/packParser';
import { TickRing } from './MetricVisuals';
import { bridge, isTauri } from '../lib/tauriBridge';
import {
  PACK_LEDGER_UPDATED_EVENT,
  PACK_PITY_THRESHOLD,
  PackLedgerAccountController,
  normalizeAccountId,
  readLegacyDefaultPreviewCount,
  type PackCaptureRuntimeStatus,
  type PackLedgerControllerState,
  type PackOpeningRecord,
} from '../lib/packLedgerClient';
import {
  PACK_RULE_VERSION,
  type CaptureMachinePhase,
  type HeirloomRewardKind,
  type PackKind,
  type PackSlotRarity,
  type PackSource,
  type SlotItemKind,
} from '../lib/packCapturePipeline';

const SOURCE_OPTIONS: { id: Exclude<PackSource, 'unknown'>; label: string }[] = [
  { id: 'level', label: '等级' },
  { id: 'battlePass', label: '通行证' },
  { id: 'event', label: '活动' },
  { id: 'purchased', label: '商店' },
];

const MANUAL_PACK_KIND_OPTIONS: { id: PackKind; label: string; hint: string }[] = [
  { id: 'standardApex', label: '普通 Apex 组合包', hint: '计入 500 保底' },
  { id: 'collectionEvent', label: '收藏活动包', hint: '不计保底' },
  { id: 'thematicEvent', label: '主题活动包', hint: '不计保底' },
  { id: 'milestoneEvent', label: '里程碑活动包', hint: '不计保底' },
];

const RARITY_META: Record<PackSlotRarity, { label: string; color: string; bg: string }> = {
  common: { label: '白 · 普通', color: '#64748b', bg: 'rgba(100,116,139,0.14)' },
  rare: { label: '蓝 · 稀有', color: 'var(--pack-rare)', bg: 'rgba(37,99,235,0.14)' },
  epic: { label: '紫 · 史诗', color: '#9333ea', bg: 'rgba(147,51,234,0.14)' },
  legendary: { label: '金 · 传说', color: '#d97706', bg: 'rgba(217,119,6,0.16)' },
  heirloom: { label: '红 · 传家宝', color: '#dc2626', bg: 'rgba(220,38,38,0.16)' },
  unknown: { label: '未知稀有度', color: '#64748b', bg: 'rgba(100,116,139,0.12)' },
};

const PACK_KIND_LABEL: Record<PackKind, string> = {
  standardApex: '普通包（计保底）',
  collectionEvent: '收藏活动包（不计保底）',
  thematicEvent: '主题活动包（不计保底）',
  milestoneEvent: '里程碑活动包（不计保底）',
  retroCollection: '复古收藏包（不计保底）',
  alternateReward: '其他奖励包（不计保底）',
  bonusReveal: '附加展示（不计箱）',
  unknown: '未知包型（待核）',
};

const PHASE_BADGE: Record<CaptureMachinePhase, { label: string; color: string; bg: string }> = {
  unavailable: { label: '自动监听不可用', color: '#64748b', bg: 'rgba(100,116,139,0.14)' },
  idle: { label: '已停止', color: '#475569', bg: 'rgba(100,116,139,0.12)' },
  armed: { label: '进程音频监听中', color: '#059669', bg: 'rgba(16,185,129,0.16)' },
  capturing: { label: '游戏窗口采集中', color: '#2563eb', bg: 'rgba(37,99,235,0.16)' },
  paused: { label: '已自动暂停', color: '#d97706', bg: 'rgba(217,119,6,0.16)' },
};

function formatUtcLocal(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function highestSlotRarity(rec: PackOpeningRecord): PackSlotRarity {
  const rank: Record<PackSlotRarity, number> = {
    unknown: 0,
    common: 1,
    rare: 2,
    epic: 3,
    legendary: 4,
    heirloom: 5,
  };
  let best: PackSlotRarity = 'unknown';
  for (const s of rec.slots) {
    if (rank[s.rarity] > rank[best]) best = s.rarity;
  }
  if (best === 'unknown' && rec.heirloomReward === 'confirmedNormalPackShards') {
    return 'heirloom';
  }
  return best;
}

function sourceLabel(src: PackSource): string {
  const found = SOURCE_OPTIONS.find((s) => s.id === src);
  return found ? found.label : '未分类';
}

export interface HeirloomAccountGateState {
  blocked: boolean;
  mode: 'ready' | 'no-bound-accounts' | 'account-unselected';
  title: string;
  description: string;
  actionLabel: string;
}

export function resolveHeirloomAccountGate(
  normalizedAccount: string | null,
  hasSavedAccounts: boolean,
): HeirloomAccountGateState {
  if (normalizedAccount) {
    return {
      blocked: false,
      mode: 'ready',
      title: '',
      description: '',
      actionLabel: '',
    };
  }
  if (!hasSavedAccounts) {
    return {
      blocked: true,
      mode: 'no-bound-accounts',
      title: '尚未绑定 Apex 账号 · 已暂停写入与自动监听',
      description:
        '为防止不同账号混算，账本严格按已绑定账号隔离存储，禁止写入空账号或 default。请先前往「战绩与追分」搜索并收藏你的账号，或直接绑定数字 EA UID。',
      actionLabel: '前往「战绩与追分」绑定账号',
    };
  }
  return {
    blocked: true,
    mode: 'account-unselected',
    title: '未选择记账账号 · 已暂停写入与自动监听',
    description:
      '为防止不同账号混算，账本严格按已绑定账号隔离存储，禁止写入空账号或 default。请在上方「记账账号」选择具体 Apex 账号后再迁移基线、记账或开启监听。',
    actionLabel: '前往「战绩与追分」管理账号',
  };
}

export interface HeirloomCounterCardProps {
  account?: string;
  hasSavedAccounts?: boolean;
  onGoBindAccount?: () => void;
}

export function HeirloomCounterCard({
  account,
  hasSavedAccounts = false,
  onGoBindAccount,
}: HeirloomCounterCardProps) {
  const fieldIdPrefix = useId();
  const packKindId = `${fieldIdPrefix}-pack-kind`;
  const manualNoteId = `${fieldIdPrefix}-manual-note`;
  const baselineInputId = `${fieldIdPrefix}-baseline-input`;
  const controllerRef = useRef<PackLedgerAccountController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new PackLedgerAccountController(bridge.getPackLedgerBackend());
  }

  const [ctrlState, setCtrlState] = useState<PackLedgerControllerState>(() =>
    controllerRef.current!.getState(),
  );
  const [expanded, setExpanded] = useState(true);
  const [source, setSource] = useState<Exclude<PackSource, 'unknown'>>('level');
  const [manualPackKind, setManualPackKind] = useState<PackKind>('standardApex');
  const [manualRarity, setManualRarity] = useState<PackRarity>('rare');
  const [manualConfirmedShards, setManualConfirmedShards] = useState(false);
  const [manualNote, setManualNote] = useState('');
  const [baselineInput, setBaselineInput] = useState('0');
  const [confirmReset, setConfirmReset] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const manualSeqRef = useRef(0);

  const normalizedAccount = useMemo(() => normalizeAccountId(account), [account]);
  const legacyDefaultCount = useMemo(
    () => (normalizedAccount ? null : readLegacyDefaultPreviewCount()),
    [normalizedAccount],
  );

  useEffect(() => {
    const ctrl = controllerRef.current!;
    return ctrl.subscribe(setCtrlState);
  }, []);

  useEffect(() => {
    setConfirmReset(false);
    setNotice('');
    void controllerRef.current!.switchAccount(account);
  }, [account]);

  useEffect(() => {
    const base = ctrlState.snapshot?.projection.baselinePityCount;
    if (typeof base === 'number') {
      setBaselineInput(String(base));
    }
  }, [ctrlState.snapshot?.projection.accountId, ctrlState.snapshot?.projection.baselinePityCount]);

  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          account?: string;
          status?: string;
          outcome?: string;
          rarity?: PackRarity;
        }>
      ).detail;
      if (!normalizedAccount) return;
      if (detail?.account && normalizeAccountId(detail.account) !== normalizedAccount) return;
      void controllerRef.current!.refresh();
      if (detail?.outcome === 'idempotentReplay') {
        setNotice('检测到重复开箱投递，已按 openingId 幂等去重，未重复计箱。');
      } else if (detail?.status === 'pendingReview') {
        setNotice('收到新的低置信/未知开箱候选，已放入下方「待核对队列」（未自动推高保底）。');
      } else if (detail?.outcome === 'inserted') {
        setNotice('账本已同步最新开箱记录。');
      }
    };
    window.addEventListener(PACK_LEDGER_UPDATED_EVENT, handler);
    return () => window.removeEventListener(PACK_LEDGER_UPDATED_EVENT, handler);
  }, [normalizedAccount]);

  // Poll capture runtime status only while native capture is actively running.
  useEffect(() => {
    if (!ctrlState.captureStatus?.running || !normalizedAccount) return;
    const timer = window.setInterval(() => {
      void controllerRef.current!.refresh();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [ctrlState.captureStatus?.running, normalizedAccount]);

  const projection = ctrlState.snapshot?.projection ?? null;
  const openings = ctrlState.snapshot?.openings ?? [];
  const pendingOpenings = useMemo(
    () => openings.filter((o) => o.status === 'pendingReview'),
    [openings],
  );
  const recentOpenings = useMemo(() => [...openings].reverse(), [openings]);
  const captureStatus: PackCaptureRuntimeStatus | null = ctrlState.captureStatus;
  const capturePhase: CaptureMachinePhase = captureStatus?.phase ?? 'unavailable';
  const phaseMeta = PHASE_BADGE[capturePhase];

  const pityCount = projection?.pityCount ?? 0;
  const remaining = projection?.pityRemaining ?? PACK_PITY_THRESHOLD;
  const pct = Math.min(100, Math.round((pityCount / PACK_PITY_THRESHOLD) * 1000) / 10);
  const breakdown = projection?.breakdown ?? {
    level: 0,
    battlePass: 0,
    event: 0,
    purchased: 0,
    unknown: 0,
  };
  const breakdownSum =
    breakdown.level +
    breakdown.battlePass +
    breakdown.event +
    breakdown.purchased +
    breakdown.unknown;
  const untrackedCount = Math.max(0, pityCount - breakdownSum);

  function nextManualOpeningId(prefix: string): { id: string; seq: number; nowIso: string; nowMs: number } {
    manualSeqRef.current += 1;
    const nowMs = Date.now();
    const seq = (openings.length > 0 ? Math.max(...openings.map((o) => o.sequenceInSession)) : 0) + 1;
    return {
      id: `${prefix}-${nowMs}-${manualSeqRef.current}`,
      seq,
      nowIso: new Date(nowMs).toISOString(),
      nowMs,
    };
  }

  async function recordQuickPacks(count: number) {
    if (!normalizedAccount || busy || count <= 0) return;
    setBusy(true);
    setConfirmReset(false);
    setNotice('');
    try {
      const { id, seq, nowIso, nowMs } = nextManualOpeningId('man-quick');
      const res = await controllerRef.current!.recordOpening({
        accountId: normalizedAccount,
        openingId: id,
        sessionId: `manual-${nowIso.slice(0, 10)}`,
        sequenceInSession: seq,
        openedAtUtc: nowIso,
        monotonicMs: nowMs,
        signalKind: 'manual',
        source,
        packKind: manualPackKind,
        actualOpened: count,
        heirloomReward: 'none',
        linkedOpeningId: null,
        audioAnchorIds: [],
        slots: [],
        confidence: 1,
        status: 'confirmed',
        ruleVersion: PACK_RULE_VERSION,
        evidenceSummary: `manual quick +${count} (${PACK_KIND_LABEL[manualPackKind]})`,
      });
      if (res) {
        setNotice(
          manualPackKind === 'standardApex'
            ? `已记入 +${count} 普通包（投影 v${res.projection.projectionVersion}）。`
            : `已记入 +${count} ${PACK_KIND_LABEL[manualPackKind]}（实际开箱 +${count}，不计入 500 保底）。`,
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function addManualDetailedLog() {
    if (!normalizedAccount || busy) return;
    setBusy(true);
    setConfirmReset(false);
    setNotice('');
    try {
      const { id, seq, nowIso, nowMs } = nextManualOpeningId('man-log');
      const items = manualNote
        .split(/[，,、/]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const isConfirmedShards =
        manualRarity === 'heirloom' &&
        manualConfirmedShards &&
        manualPackKind === 'standardApex';
      const reward: HeirloomRewardKind = isConfirmedShards
        ? 'confirmedNormalPackShards'
        : manualRarity === 'heirloom'
          ? 'redGlowUnverified'
          : 'none';
      const slotKind: SlotItemKind = isConfirmedShards ? 'heirloomShards' : 'cosmetic';
      const slots = (items.length > 0 ? items : [RARITY_META[manualRarity].label])
        .slice(0, 3)
        .map((itemName, idx) => ({
          slotIndex: idx,
          itemName,
          quantity: isConfirmedShards ? 50 : 1,
          rarity: manualRarity as PackSlotRarity,
          kind: slotKind,
          confidence: 1,
        }));

      const res = await controllerRef.current!.recordOpening({
        accountId: normalizedAccount,
        openingId: id,
        sessionId: `manual-${nowIso.slice(0, 10)}`,
        sequenceInSession: seq,
        openedAtUtc: nowIso,
        monotonicMs: nowMs,
        signalKind: 'manual',
        source,
        packKind: manualPackKind,
        actualOpened: 1,
        heirloomReward: reward,
        linkedOpeningId: null,
        audioAnchorIds: [],
        slots,
        confidence: 1,
        status: 'confirmed',
        ruleVersion: PACK_RULE_VERSION,
        evidenceSummary: items.length > 0 ? `manual: ${items.join(' / ')}` : `manual: ${RARITY_META[manualRarity].label}`,
      });
      if (res) {
        setManualNote('');
        setManualConfirmedShards(false);
        setNotice(
          isConfirmedShards
            ? `已确认第 ${res.event.hitPackNumber ?? '?'} 箱出红（普通包碎片），保底已按事务清零。`
            : `已记入 1 箱开箱记录（箱序 #${res.event.sequenceInSession} · 投影 v${res.projection.projectionVersion}）。`,
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function applyBaselineCalibration() {
    if (!normalizedAccount || busy) return;
    const parsed = Math.round(Number(baselineInput));
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 5000) {
      setNotice('初始基线需为 0–5000 的整数。');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const snap = await controllerRef.current!.setManualBaseline(parsed, null);
      if (snap) {
        setNotice(
          `已将账号基线校准为 ${parsed} 箱，并按事务重放全部后续事件（当前保底 ${snap.projection.pityCount} / 500）。`,
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmShardReset() {
    if (!normalizedAccount || busy) return;
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setBusy(true);
    setConfirmReset(false);
    setNotice('');
    try {
      const { id, seq, nowIso, nowMs } = nextManualOpeningId('man-shards');
      const res = await controllerRef.current!.recordOpening({
        accountId: normalizedAccount,
        openingId: id,
        sessionId: `manual-${nowIso.slice(0, 10)}`,
        sequenceInSession: seq,
        openedAtUtc: nowIso,
        monotonicMs: nowMs,
        signalKind: 'manual',
        source,
        packKind: 'standardApex',
        actualOpened: 1,
        heirloomReward: 'confirmedNormalPackShards',
        linkedOpeningId: null,
        audioAnchorIds: [],
        slots: [
          {
            slotIndex: 0,
            itemName: '传家宝碎片 x50',
            quantity: 50,
            rarity: 'heirloom',
            kind: 'heirloomShards',
            confidence: 1,
          },
          {
            slotIndex: 1,
            itemName: '传家宝碎片 x50',
            quantity: 50,
            rarity: 'heirloom',
            kind: 'heirloomShards',
            confidence: 1,
          },
          {
            slotIndex: 2,
            itemName: '传家宝碎片 x50',
            quantity: 50,
            rarity: 'heirloom',
            kind: 'heirloomShards',
            confidence: 1,
          },
        ],
        confidence: 1,
        status: 'confirmed',
        ruleVersion: PACK_RULE_VERSION,
        evidenceSummary: 'manual confirmed normal-pack heirloom shards reset',
      });
      if (res) {
        setNotice(
          `已记录普通包出红（第 ${res.event.hitPackNumber ?? '?'} 箱出红，出红前保底 ${res.event.pityBefore ?? 0}），保底计数已清零。`,
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function resolveOpening(
    rec: PackOpeningRecord,
    action: 'confirmStandard' | 'confirmExcluded' | 'confirmShards' | 'reject',
  ) {
    if (!normalizedAccount || busy) return;
    setBusy(true);
    setNotice('');
    try {
      const patch =
        action === 'confirmStandard'
          ? {
              expectedRevision: rec.revision,
              packKind: 'standardApex' as PackKind,
              heirloomReward: 'none' as HeirloomRewardKind,
              status: 'confirmed' as const,
            }
          : action === 'confirmExcluded'
            ? {
                expectedRevision: rec.revision,
                packKind: 'collectionEvent' as PackKind,
                heirloomReward: 'none' as HeirloomRewardKind,
                status: 'confirmed' as const,
              }
            : action === 'confirmShards'
              ? {
                  expectedRevision: rec.revision,
                  packKind: 'standardApex' as PackKind,
                  heirloomReward: 'confirmedNormalPackShards' as HeirloomRewardKind,
                  status: 'confirmed' as const,
                }
              : {
                  expectedRevision: rec.revision,
                  status: 'rejected' as const,
                };
      const res = await controllerRef.current!.correctOpening(rec.openingId, patch);
      if (res) {
        setNotice(
          action === 'reject'
            ? `已忽略/撤销记录 #${rec.sequenceInSession}，账本已按事务重放（v${res.projection.projectionVersion}）。`
            : `已完成人工核对 #${rec.sequenceInSession}，账本已更新至 v${res.projection.projectionVersion}。`,
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function toggleAutoCapture() {
    if (!normalizedAccount || busy) return;
    setBusy(true);
    setNotice('');
    try {
      if (captureStatus?.running) {
        await controllerRef.current!.stopCapture();
        setNotice('已停止游戏进程音频与窗口有界监听，句柄与缓存已释放。');
      } else {
        const next = await controllerRef.current!.startCapture();
        if (next?.running) {
          setNotice('已开启 Apex 游戏进程音频触发的有界监听（仅限游戏 PID/HWND，音频不直接计箱）。');
        }
      }
    } finally {
      setBusy(false);
    }
  }

  const canStartCapture =
    Boolean(normalizedAccount) &&
    Boolean(captureStatus?.capability.loopbackAvailable) &&
    !busy;

  return (
    <section className="gemini-surface rounded-3xl p-5 text-[var(--text-primary)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="flex flex-1 cursor-pointer items-center gap-2 text-left"
        >
          <Gift className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <h2 className="text-sm font-semibold">传家宝保底账本</h2>
          <span
            className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
          >
            {normalizedAccount ? `已开 ${pityCount} / ${PACK_PITY_THRESHOLD}` : '待确认账号'}
          </span>
          <span
            data-phase={capturePhase}
            className="heirloom-phase-badge inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
            style={{ backgroundColor: phaseMeta.bg, color: phaseMeta.color }}
          >
            <Radio className="h-3 w-3" /> {phaseMeta.label}
          </span>
          {pendingOpenings.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-amber-600 dark:text-amber-400">
              待核 {pendingOpenings.length}
            </span>
          )}
          <ChevronDown
            className={`ml-auto h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform ${
              expanded ? 'rotate-180' : ''
            }`}
          />
        </button>
      </div>

      {expanded && (
        <div className="mt-4 space-y-3.5">
          {/* Account gate: never write to empty/default account */}
          {(() => {
            const gate = resolveHeirloomAccountGate(normalizedAccount, hasSavedAccounts);
            if (!gate.blocked) return null;
            return (
              <div className="heirloom-gate-card rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs leading-relaxed">
                <div className="heirloom-gate-title flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  {gate.title}
                </div>
                <p className="mt-1 text-[var(--text-secondary)]">
                  {gate.description}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (onGoBindAccount) {
                        onGoBindAccount();
                        return;
                      }
                      const navButtons = Array.from(
                        document.querySelectorAll<HTMLButtonElement>(
                          'nav[aria-label="主导航"] button, nav[aria-label="液态玻璃快捷导航"] button',
                        ),
                      );
                      const target = navButtons.find((btn) =>
                        `${btn.textContent ?? ''} ${btn.getAttribute('aria-label') ?? ''} ${btn.getAttribute('title') ?? ''}`.includes('战绩与追分'),
                      );
                      if (target) {
                        target.click();
                      } else {
                        setNotice('请从左侧导航进入「战绩与追分」搜索并收藏你的账号，或直接绑定数字 EA UID。');
                      }
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    {gate.actionLabel}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
                {notice && (
                  <p role="status" className="mt-2 text-[11px] text-[var(--accent-text)]">
                    {notice}
                  </p>
                )}
                {legacyDefaultCount !== null && (
                  <p className="mt-2 font-mono text-[11px] text-[var(--text-muted)]">
                    只读提示：旧本地 <code>default</code> 键保留有 {legacyDefaultCount} 箱记录（未自动并入任何账号）。
                  </p>
                )}
              </div>
            );
          })()}
          {normalizedAccount && (
            <>
              {ctrlState.migrationNotice && (
                <div className="rounded-2xl bg-emerald-500/12 px-3.5 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                  {ctrlState.migrationNotice}
                </div>
              )}

              {notice && (
                <div className="rounded-2xl bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-medium text-[var(--accent-text)]">
                  {notice}
                </div>
              )}

              {ctrlState.error && (
                <div
                  role="alert"
                  className="rounded-2xl border border-red-500/35 bg-red-500/10 px-3.5 py-2 text-xs font-medium text-red-700 dark:text-red-300"
                >
                  {ctrlState.error}
                </div>
              )}

              {projection?.overPityAnomaly && (
                <div className="flex items-start gap-2 rounded-2xl border border-red-500/40 bg-red-500/10 px-3.5 py-2 text-xs text-red-700 dark:text-red-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    当前计入保底的普通包已超过 500 箱（{projection.pityCount} 箱），系统不会伪造出红清零。请核对初始基线、历史活动包或漏记的碎片出红记录。
                  </span>
                </div>
              )}

              {projection?.hasPendingBlockingSequence && (
                <div className="flex items-start gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    存在 {projection.pendingReviewCount} 条早先待核对记录，后续箱序与出红箱数可能受其影响；待核对记录在人工确认前不计入保底。
                  </span>
                </div>
              )}

              {/* Primary Pity Projection Summary */}
              <div className="flex flex-wrap items-center gap-5 [--ring-size:112px]">
                <TickRing percent={pct} label="保底进度" />
                <div className="min-w-[220px] flex-1 space-y-1">
                  <div className="flex flex-wrap items-baseline gap-2 text-sm">
                    <span>
                      还差 <strong className="text-2xl tabular-nums">{remaining}</strong> 箱
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      账号 {normalizedAccount} · {isTauri() ? 'SQLite 持久化' : '网页隔离预览'} · v
                      {projection?.projectionVersion ?? 0}
                    </span>
                  </div>
                  <div className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    等级 {breakdown.level} · 通行证 {breakdown.battlePass} · 活动 {breakdown.event} · 商店{' '}
                    {breakdown.purchased}
                    {breakdown.unknown + untrackedCount > 0
                      ? ` · 未分类 ${breakdown.unknown + untrackedCount}`
                      : ''}
                  </div>
                  {projection && (
                    <div className="font-mono text-[11px] text-[var(--text-muted)]">
                      初始基线 {projection.baselinePityCount} · 基线后实际 {projection.postBaselineActualOpened}{' '}
                      箱（计保底 {projection.postBaselineEligibleOpened} · 活动不计{' '}
                      {projection.postBaselineExcludedOpened} · 待核 {projection.pendingReviewCount}）
                    </div>
                  )}
                </div>
              </div>

              {/* Bounded Windows Process Audio + HWND Capture Status (Honest Fail-Closed Panel) */}
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/75 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">游戏进程有界监听</span>
                    <span
                      data-phase={capturePhase}
                      className="heirloom-phase-badge rounded-full px-2 py-0.5 font-mono text-[10.5px] font-semibold"
                      style={{ backgroundColor: phaseMeta.bg, color: phaseMeta.color }}
                    >
                      {phaseMeta.label}
                    </span>
                    {captureStatus?.targetPid && (
                      <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                        PID {captureStatus.targetPid}
                      </span>
                    )}
                    {captureStatus?.pausedReason && (
                      <span className="text-[11px] text-amber-600 dark:text-amber-400">
                        暂停原因：{captureStatus.pausedReason}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={!captureStatus?.running && !canStartCapture}
                    onClick={() => void toggleAutoCapture()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {captureStatus?.running ? (
                      <>
                        <Square className="h-3 w-3 text-red-500" /> 停止监听
                      </>
                    ) : (
                      <>
                        <Radio className="h-3 w-3 text-[var(--accent)]" /> 开启游戏进程监听
                      </>
                    )}
                  </button>
                </div>

                {captureStatus && !captureStatus.capability.loopbackAvailable && (
                  <div className="mt-2 space-y-1 text-[11px] text-[var(--text-muted)]">
                    <div className="font-medium text-[var(--text-secondary)]">
                      当前环境不满足自动采集前置条件（已 fail-closed 停用，不伪造识别结果）：
                    </div>
                    <ul className="list-disc space-y-0.5 pl-4">
                      {captureStatus.capability.missingRequirements.map((req, idx) => (
                        <li key={idx}>{req}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {captureStatus?.lastError && (
                  <div className="mt-1.5 font-mono text-[11px] text-amber-600 dark:text-amber-400">
                    最近运行状态：{captureStatus.lastError}
                  </div>
                )}
              </div>

              {/* Pending Review Queue (Low-confidence / Unknown pack / Unknown shard attribution) */}
              {pendingOpenings.length > 0 && (
                <div className="space-y-2 rounded-2xl border border-amber-500/35 bg-amber-500/8 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-amber-700 dark:text-amber-300">
                      待人工核对队列（{pendingOpenings.length} 条 · 未计入保底）
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      确认后按时间顺序重放整个账本投影
                    </span>
                  </div>
                  <div className="space-y-2">
                    {pendingOpenings.map((rec) => (
                      <div
                        key={rec.openingId}
                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
                              待核 · #{rec.sequenceInSession}
                            </span>
                            <span className="font-medium text-[var(--text-primary)]">
                              {PACK_KIND_LABEL[rec.packKind]}
                            </span>
                            <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                              置信度 {Math.round(rec.confidence * 100)}%
                            </span>
                          </div>
                          <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                            {formatUtcLocal(rec.openedAtUtc)}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                          {rec.slots.length > 0
                            ? rec.slots.map((s) => s.itemName || RARITY_META[s.rarity].label).join(' · ')
                            : rec.evidenceSummary || '无明确槽位文本'}
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void resolveOpening(rec, 'confirmStandard')}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" /> 确认普通包计入
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void resolveOpening(rec, 'confirmExcluded')}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--bg-card-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
                          >
                            标为活动包（不计保底）
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void resolveOpening(rec, 'confirmShards')}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-red-500/15 px-2.5 py-1 text-[11px] font-semibold text-red-700 dark:text-red-300 hover:bg-red-500/25 disabled:opacity-50"
                          >
                            确认普通包出红清零
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void resolveOpening(rec, 'reject')}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-50"
                          >
                            <X className="h-3 w-3" /> 忽略
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Quick Manual Pack Controls + Baseline Calibration */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="flex rounded-2xl bg-[var(--bg-card-subtle)] p-1">
                  {SOURCE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={source === opt.id}
                      onClick={() => setSource(opt.id)}
                      className="cursor-pointer rounded-xl px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--text-primary)]"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="inline-flex items-center gap-1.5">
                  <label htmlFor={packKindId} className="text-[11px] text-[var(--text-secondary)]">
                    组合包类型
                  </label>
                  <select
                    id={packKindId}
                    value={manualPackKind}
                    onChange={(e) => {
                      const next = e.target.value as PackKind;
                      setManualPackKind(next);
                      if (next !== 'standardApex') setManualConfirmedShards(false);
                    }}
                    className="liquid-glass-input h-8 rounded-xl px-2.5 text-[11px] outline-none"
                  >
                    {MANUAL_PACK_KIND_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}（{opt.hint}）
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  {([1, 5, 10] as const).map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      disabled={busy}
                      onClick={() => void recordQuickPacks(delta)}
                      className="cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-2.5 py-1.5 font-mono text-xs font-semibold transition-colors hover:border-[var(--accent)] hover:text-[var(--accent-text)] disabled:opacity-50"
                    >
                      +{delta}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirmShardReset()}
                  onBlur={() => setConfirmReset(false)}
                  className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-50"
                  style={{
                    borderColor: confirmReset ? 'var(--warning)' : 'var(--border-subtle)',
                    backgroundColor: confirmReset ? 'var(--warning-soft)' : 'var(--bg-card-subtle)',
                    color: confirmReset ? 'var(--warning)' : 'var(--text-secondary)',
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {confirmReset ? '再次点击确认：普通包出红清零' : '已出红 / 重置保底'}
                </button>
              </div>

              {/* Manual Drop Log with Explicit Normal-Pack Shard Option */}
              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/75 p-2.5 text-xs">
                <span className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)]">
                  <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
                  记一箱明细：
                </span>
                <div className="flex flex-wrap gap-1">
                  {(['common', 'rare', 'epic', 'legendary', 'heirloom'] as PackRarity[]).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setManualRarity(r);
                        if (r !== 'heirloom') setManualConfirmedShards(false);
                      }}
                      className="cursor-pointer rounded-full px-2 py-0.5 text-[11px] font-medium transition-[color,background-color,border-color]"
                      style={{
                        backgroundColor: manualRarity === r ? RARITY_META[r].bg : 'transparent',
                        color: manualRarity === r ? RARITY_META[r].color : 'var(--text-muted)',
                        border: `1px solid ${manualRarity === r ? RARITY_META[r].color : 'var(--border-subtle)'}`,
                      }}
                    >
                      {RARITY_META[r].label.split(' · ')[0]}
                    </button>
                  ))}
                </div>
                {manualRarity === 'heirloom' && manualPackKind === 'standardApex' && (
                  <label className="inline-flex items-center gap-1 text-[11px] text-red-600 dark:text-red-400">
                    <input
                      type="checkbox"
                      checked={manualConfirmedShards}
                      onChange={(e) => setManualConfirmedShards(e.target.checked)}
                    />
                    确认为普通包传家宝碎片（清零保底）
                  </label>
                )}
                <div className="flex min-w-[200px] flex-1 items-center gap-1.5">
                  <label htmlFor={manualNoteId} className="shrink-0 text-[11px] text-[var(--text-secondary)]">
                    出货备注
                  </label>
                  <input
                    id={manualNoteId}
                    type="text"
                    value={manualNote}
                    onChange={(e) => setManualNote(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void addManualDetailedLog();
                    }}
                    placeholder="可选，如：金色 R-99 皮肤、制造金属"
                    className="liquid-glass-input min-w-[160px] flex-1 rounded-xl px-2.5 py-1 text-xs outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void addManualDetailedLog()}
                  className="primary-action liquid-glass-btn-primary inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1 text-xs font-semibold disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" /> +1 记入账本
                </button>
              </div>

              {/* Baseline calibration row */}
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                <label htmlFor={baselineInputId}>初始历史基线：</label>
                <input
                  id={baselineInputId}
                  type="number"
                  min={0}
                  max={5000}
                  value={baselineInput}
                  onChange={(e) => setBaselineInput(e.target.value)}
                  className="w-20 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1 text-center font-mono text-xs font-semibold outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void applyBaselineCalibration()}
                  className="cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--accent)] hover:text-[var(--accent-text)] disabled:opacity-50"
                >
                  校准基线并重放
                </button>
                <span className="text-[11px] text-[var(--text-muted)]">
                  仅调整安装前的基线箱数，不覆盖安装后的审计事件。
                </span>
              </div>

              {/* Audited Opening History with Pack Sequence */}
              {recentOpenings.length > 0 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                    <span className="font-semibold text-[var(--text-secondary)]">
                      开箱审计记录（共 {recentOpenings.length} 条）
                    </span>
                    <span className="font-mono">
                      已确认 {recentOpenings.filter((o) => o.status === 'confirmed').length} · 待核{' '}
                      {pendingOpenings.length} · 已忽略{' '}
                      {recentOpenings.filter((o) => o.status === 'rejected').length}
                    </span>
                  </div>
                  <div className="max-h-60 space-y-1.5 overflow-y-auto pr-0.5">
                    {recentOpenings.slice(0, 40).map((rec) => {
                      const rarity = highestSlotRarity(rec);
                      const meta = RARITY_META[rarity];
                      const isRejected = rec.status === 'rejected';
                      const isPending = rec.status === 'pendingReview';
                      return (
                        <div
                          key={rec.openingId}
                          className={`rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-3 py-2 text-xs ${
                            isRejected ? 'opacity-55 line-through' : ''
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[10.5px] font-semibold text-[var(--text-muted)]">
                                #{rec.sequenceInSession}
                              </span>
                              <span
                                className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                                style={{ backgroundColor: meta.bg, color: meta.color }}
                              >
                                {meta.label}
                              </span>
                              <span className="rounded-full bg-[var(--bg-card)] px-2 py-0.5 text-[10px] text-[var(--text-secondary)]">
                                {PACK_KIND_LABEL[rec.packKind]}
                              </span>
                              {rec.hitPackNumber !== null && (
                                <span className="rounded-full bg-red-500/15 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-red-600 dark:text-red-400">
                                  第 {rec.hitPackNumber} 箱出红
                                </span>
                              )}
                              {isPending && (
                                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                  待核
                                </span>
                              )}
                              {isRejected && (
                                <span className="rounded-full bg-slate-500/15 px-2 py-0.5 text-[10px] text-[var(--text-muted)]">
                                  已忽略
                                </span>
                              )}
                              {rec.blockedByPriorPending && (
                                <span className="text-[10px] text-amber-600 dark:text-amber-400">
                                  (前序待核影响箱序)
                                </span>
                              )}
                              <span className="font-medium text-[var(--text-primary)]">
                                {rec.slots.length > 0
                                  ? rec.slots.map((s) => s.itemName || RARITY_META[s.rarity].label).join(' · ')
                                  : rec.evidenceSummary || `${sourceLabel(rec.source)} +${rec.actualOpened}`}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 font-mono text-[10.5px] text-[var(--text-muted)]">
                              <span>
                                {rec.signalKind === 'manual' ? sourceLabel(rec.source) : '视觉确认'} · +{rec.actualOpened}
                              </span>
                              <span>{formatUtcLocal(rec.openedAtUtc)}</span>
                              {!isRejected && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void resolveOpening(rec, 'reject')}
                                  className="cursor-pointer text-[10.5px] text-[var(--text-muted)] hover:text-red-500 disabled:opacity-50"
                                  title="撤销/忽略该条审计记录（按事务重放保底）"
                                >
                                  撤销
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Confirmed Heirloom Hits (with exact packNumberInCycle) */}
              {projection && projection.hits.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                  <span>历史出红：</span>
                  {projection.hits.map((h, i) => (
                    <span
                      key={`${h.openingId ?? h.hitAtUtc}-${i}`}
                      className="rounded-full bg-[var(--bg-card-subtle)] px-2.5 py-0.5 font-mono text-[var(--text-secondary)]"
                    >
                      {h.hitAtUtc.slice(0, 10)} · 第 {h.packNumberInCycle} 箱出红
                      {h.fromLegacy ? ' (旧基线)' : ''}
                      {h.affectedByPriorPending ? ' *前序待核' : ''}
                    </span>
                  ))}
                </div>
              )}

              <details className="text-xs leading-relaxed text-[var(--text-muted)]">
                <summary className="cursor-pointer">规则与隐私边界</summary>
                <p>
                  仅在手动开启后监听 Apex 游戏进程回环音频并短时采集游戏窗口；音频信号本身不计箱，不录全屏、不上传私人画面；
                  仅确认的普通 Apex 组合包传家宝碎片可清零 500 保底；原 <code>apex-studio-heirloom-v1</code> 仅作一次性只读迁移保留，不再双写。
                </p>
              </details>
            </>
          )}
        </div>
      )}
    </section>
  );
}
