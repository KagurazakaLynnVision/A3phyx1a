import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Cpu,
  Flame,
  Gauge,
  Monitor,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  Trophy,
  UserCheck,
  Users,
  Wrench,
} from 'lucide-react';
import { GlassTooltip } from '../components/ui/GlassTooltip';
import { TextEffect } from '../components/fx/TextEffect';
import { ApexLauncher } from '../components/ApexLauncher';
import { PREDATOR_DATA, formatPeriodLabel } from '../data/predatorLeaders';
import { rankPath } from '../lib/rankWindow';
import {
  hashAlsKeyNonSecret,
  selectPredatorCutoffForPlatform,
  type PredatorCutoffFetchResult,
} from '../lib/predatorCutoffClient';
import {
  buildHomeAccountOptions,
  computePersonal24hSummary,
  computePersonalCutoffDelta,
  computePersonalRecentSummary,
  formatShortUpdatedAt,
  pickDefaultAccountKey,
  resolveAccountCurrentRp,
} from '../lib/personalHomeRp';
import {
  isBackgroundThrottled,
  isGameModeActive,
  subscribeThrottleState,
} from '../lib/gameModeRuntime';
import {
  formatUtilizationValue,
  getGaugeAriaLabel,
  hasUtilizationSample,
  normalizePercent,
  startUtilizationMonitor,
  type UtilizationState,
} from '../lib/utilizationMonitor';
import {
  bridge,
  isTauri,
  loadSavedPlayers,
  loadSettings,
  type MatchRecord,
  type RecoveryReport,
  type TrackerStatus,
  type VideoConfigState,
} from '../lib/tauriBridge';
import type { NavTab } from '../components/Sidebar';
import './HomePage.css';

interface HomeFeatureCard {
  tab: NavTab;
  title: string;
  desc: string;
  icon: typeof SlidersHorizontal;
}

const HOME_FEATURES: HomeFeatureCard[] = [
  {
    tab: 'video',
    title: '画质与调色',
    desc: '套用画质预设，调整鲜艳度和锐化',
    icon: SlidersHorizontal,
  },
  {
    tab: 'launch',
    title: '启动项设置',
    desc: '设置帧率上限、分辨率和视野',
    icon: Monitor,
  },
  {
    tab: 'prodb',
    title: '职业选手库',
    desc: '查选手参数、外设和直播间',
    icon: Users,
  },
  {
    tab: 'matches',
    title: '赛事积分榜',
    desc: '查看 ALGS 赛程和战队积分',
    icon: Trophy,
  },
  {
    tab: 'stats',
    title: '战绩与追分',
    desc: '查看 RP 走势和同排记录',
    icon: TrendingUp,
  },
  {
    tab: 'tools',
    title: '工具箱',
    desc: '直播工坊、鼠标续航、灵敏度换算',
    icon: Wrench,
  },
];

const nf = new Intl.NumberFormat('zh-CN');
const signed = (n: number) => (n > 0 ? '+' : '') + nf.format(n);

function utilStatusSummary(state: UtilizationState): string {
  const hasSample = hasUtilizationSample(state.reading);
  if (state.status === 'paused') {
    return isGameModeActive() ? '游戏模式已暂停采样' : '后台已暂停采样';
  }
  if (state.status === 'loading') return hasSample ? '刷新中' : '等待采样';
  if (state.status === 'error') return '读取失败';
  if (state.status === 'stale') return hasSample ? '数据过期' : '暂无样本';
  return state.reading?.simulated ? '网页模拟' : '实时';
}

interface HomePageProps {
  onNavigate: (tab: NavTab) => void;
  onPreload?: (tab: NavTab) => void;
}

export function HomePage({ onNavigate, onPreload }: HomePageProps) {
  const [utilState, setUtilState] = useState<UtilizationState>({ status: 'loading', reading: null });
  const [videoState, setVideoState] = useState<VideoConfigState | null>(null);
  const [restoreReport, setRestoreReport] = useState<RecoveryReport | null>(null);
  const [gameMode, setGameMode] = useState<boolean>(() => isGameModeActive());

  const desktop = isTauri();
  const savedPlayers = useMemo(() => loadSavedPlayers(), []);
  const settings = useMemo(() => loadSettings(), []);

  const [trackerStatus, setTrackerStatus] = useState<TrackerStatus | null>(null);
  const [selectedAccountKey, setSelectedAccountKey] = useState<string>(() =>
    pickDefaultAccountKey(buildHomeAccountOptions(savedPlayers, null), null),
  );
  const userPickedAccountRef = useRef(false);
  const historyReqSeqRef = useRef(0);
  const predatorReqSeqRef = useRef(0);
  const [livePredatorState, setLivePredatorState] = useState<{
    keyTag: string;
    result: PredatorCutoffFetchResult;
  } | null>(null);
  const [historyState, setHistoryState] = useState<{
    accountKey: string;
    rows: MatchRecord[] | null;
    loading: boolean;
  }>({
    accountKey: '',
    rows: [],
    loading: false,
  });
  const [detailView, setDetailView] = useState<'none' | 'recent' | '24h'>('none');

  const accountOptions = useMemo(
    () => buildHomeAccountOptions(savedPlayers, trackerStatus),
    [savedPlayers, trackerStatus],
  );

  const selectedAccount = useMemo(
    () => accountOptions.find((opt) => opt.key === selectedAccountKey) ?? accountOptions[0] ?? null,
    [accountOptions, selectedAccountKey],
  );

  useEffect(() => {
    const stopUtil = startUtilizationMonitor({
      read: bridge.getSystemUtilization,
      isThrottled: isBackgroundThrottled,
      subscribe: subscribeThrottleState,
      onState: setUtilState,
    });
    const unsubThrottle = subscribeThrottleState(() => {
      setGameMode(isGameModeActive());
    });
    return () => {
      stopUtil();
      unsubThrottle();
    };
  }, []);

  useEffect(() => {
    let active = true;
    bridge.getVideoConfigState().then(v => {
      if (active) setVideoState(v);
    }).catch(() => {});
    bridge.getSystemRestoreReport().then(r => {
      if (active) setRestoreReport(r);
    }).catch(() => {});
    bridge.getTrackerStatus().then(st => {
      if (!active) return;
      setTrackerStatus(st);
      if (!userPickedAccountRef.current) {
        const nextOpts = buildHomeAccountOptions(savedPlayers, st);
        setSelectedAccountKey(pickDefaultAccountKey(nextOpts, st));
      }
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [savedPlayers]);

  useEffect(() => {
    if (!selectedAccount) {
      historyReqSeqRef.current += 1;
      setHistoryState({ accountKey: '', rows: [], loading: false });
      return;
    }
    const targetKey = selectedAccount.key;
    const reqSeq = ++historyReqSeqRef.current;
    setHistoryState((prev) =>
      prev.accountKey === targetKey ? prev : { accountKey: targetKey, rows: [], loading: true },
    );
    bridge.getMatchHistory(selectedAccount.platform, selectedAccount.uid)
      .then((rows) => {
        if (historyReqSeqRef.current !== reqSeq) return;
        setHistoryState({ accountKey: targetKey, rows, loading: false });
      })
      .catch(() => {
        if (historyReqSeqRef.current !== reqSeq) return;
        setHistoryState({ accountKey: targetKey, rows: null, loading: false });
      });
  }, [selectedAccount]);

  const hasSelectedAccount = selectedAccount !== null;
  const livePredatorEnabled = settings.livePredatorCutoffEnabled === true;
  const personalAlsKey = settings.alsApiKey.trim();
  const activePredatorKeyTag =
    livePredatorEnabled && personalAlsKey ? hashAlsKeyNonSecret(personalAlsKey) : '';

  useEffect(() => {
    if (!hasSelectedAccount || !livePredatorEnabled || !personalAlsKey) {
      predatorReqSeqRef.current += 1;
      setLivePredatorState(null);
      return;
    }
    const keyTag = hashAlsKeyNonSecret(personalAlsKey);
    const controller = new AbortController();
    const reqSeq = ++predatorReqSeqRef.current;
    bridge
      .getPredatorCutoff(
        {
          ...loadSettings(),
          livePredatorCutoffEnabled: livePredatorEnabled,
          alsApiKey: personalAlsKey,
        },
        { signal: controller.signal },
      )
      .then((res) => {
        if (predatorReqSeqRef.current !== reqSeq || controller.signal.aborted) return;
        setLivePredatorState({ keyTag, result: res });
      })
      .catch(() => {
        if (predatorReqSeqRef.current !== reqSeq || controller.signal.aborted) return;
        setLivePredatorState(null);
      });
    return () => {
      predatorReqSeqRef.current += 1;
      controller.abort();
    };
  }, [hasSelectedAccount, livePredatorEnabled, personalAlsKey]);

  const livePredatorResult =
    hasSelectedAccount && activePredatorKeyTag && livePredatorState?.keyTag === activePredatorKeyTag
      ? livePredatorState.result
      : null;

  const activeHistory = useMemo(() => {
    if (!selectedAccount) return [];
    if (historyState.accountKey !== selectedAccount.key) return [];
    return historyState.rows;
  }, [selectedAccount, historyState]);

  const nowMs = Date.now();

  // Historical Predator split cutoff sparkline (reference only; never mixed with personal stats)
  const cutoffSeries = useMemo(() => {
    const hist = (PREDATOR_DATA.splitCutoffs ?? []).map(s => s.cutoffRp);
    if (typeof PREDATOR_DATA.cutoffRp === 'number') {
      return [...hist, PREDATOR_DATA.cutoffRp];
    }
    return hist;
  }, []);
  const cutoffPath = useMemo(() => rankPath(cutoffSeries), [cutoffSeries]);

  const accountRp = useMemo(
    () => resolveAccountCurrentRp(selectedAccount, activeHistory ?? [], trackerStatus),
    [selectedAccount, activeHistory, trackerStatus],
  );

  const effectiveCutoff = useMemo(
    () =>
      selectPredatorCutoffForPlatform({
        accountPlatform: selectedAccount?.platform ?? 'PC',
        liveResult: livePredatorResult,
        staticFallback: {
          platform: 'PC',
          season: PREDATOR_DATA.currentSeason,
          split: PREDATOR_DATA.currentSplit ?? '',
          cutoffRp: PREDATOR_DATA.currentSplit ? (PREDATOR_DATA.cutoffRp ?? null) : null,
          updatedAt: PREDATOR_DATA.updatedAt ?? null,
          isBundledSnapshot: true,
          sourceKind: 'bundled-snapshot',
        },
      }),
    [selectedAccount?.platform, livePredatorResult],
  );

  const cutoffDelta = useMemo(
    () =>
      computePersonalCutoffDelta({
        account: selectedAccount,
        currentRp: accountRp.rp,
        cutoff: effectiveCutoff,
        nowMs,
      }),
    [selectedAccount, accountRp.rp, effectiveCutoff, nowMs],
  );

  const recentSummary = useMemo(
    () => computePersonalRecentSummary(selectedAccount ? activeHistory : [], 24),
    [selectedAccount, activeHistory],
  );

  const summary24h = useMemo(
    () => computePersonal24hSummary(selectedAccount ? activeHistory : [], nowMs, 12),
    [selectedAccount, activeHistory, nowMs],
  );

  // Honest pre-game status cards derived strictly from real local / runtime state
  const videoTone: 'ok' | 'warn' | 'neutral' = !desktop
    ? 'neutral'
    : videoState?.exists
      ? videoState.readOnly && videoState.hasInitialBackup
        ? 'ok'
        : 'warn'
      : 'neutral';
  const videoBadge = !desktop
    ? '网页预览'
    : !videoState
      ? '读取中'
      : !videoState.exists
        ? '未定位文件'
        : videoState.readOnly
          ? '只读保护中'
          : '可写 · 建议锁定';
  const videoDesc = !desktop
    ? '桌面端可自动检测 videoconfig 只读状态与初始备份。'
    : !videoState
      ? '正在检查本地 videoconfig.txt 与备份目录…'
      : !videoState.exists
        ? '尚未检测到本地 videoconfig.txt，可进入画质页定位。'
        : `${videoState.hasInitialBackup ? '已有初始备份' : '尚无初始备份'} · 共 ${videoState.backups.length} 份备份。`;

  const restoreTone: 'ok' | 'warn' | 'neutral' = restoreReport?.hasIssues
    ? 'warn'
    : desktop
      ? 'ok'
      : 'neutral';
  const restoreBadge = restoreReport?.hasIssues
    ? `${restoreReport.remainingCount || 1} 项待处理`
    : desktop
      ? '状态正常'
      : '桌面端可用';
  const restoreDesc = restoreReport?.hasIssues
    ? restoreReport.corruptedStateError
      ? '还原记录文件受损，已保留原文件等待手动核对。'
      : `有 ${restoreReport.remainingCount} 项系统项未完成自动还原，点击查看指引。`
    : '显示滤镜、分辨率与音频改动均带退出自动恢复保护。';

  const trackerTone: 'ok' | 'warn' | 'neutral' = selectedAccount
    ? settings.alsApiKey.trim()
      ? 'ok'
      : 'neutral'
    : 'warn';
  const trackerBadge = selectedAccount
    ? `${savedPlayers.length} 个已存账号`
    : '未添加账号';
  const trackerDesc = selectedAccount
    ? `当前账号 ${selectedAccount.name} (${selectedAccount.platform}) · ${settings.alsApiKey.trim() ? '已配置 ALS Key' : '未配置 ALS Key'}`
    : '添加自己的账号，前往战绩页绑定后可自动记录排位（左侧「无名」仅作画面预设，非追踪账号）。';

  const frameTone: 'ok' | 'neutral' = gameMode ? 'ok' : 'neutral';
  const frameBadge = gameMode ? '省帧已激活' : '就绪';
  const frameDesc = gameMode
    ? '已关闭装饰动效并暂停高频轮询，保障对局帧率稳定。'
    : '检测到 Apex 运行或手动开启时自动降载，也可直达小工具。';

  const utilReading = utilState.reading;
  const utilDim =
    utilState.status === 'paused' || utilState.status === 'stale' || utilState.status === 'error';

  const detailItems = useMemo(() => {
    if (detailView === 'recent') return [...recentSummary.items].reverse();
    if (detailView === '24h') return [...summary24h.items].reverse();
    return [];
  }, [detailView, recentSummary.items, summary24h.items]);

  function openCommandPalette() {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, metaKey: true, bubbles: true }),
    );
  }

  const searchShortcut = /Mac/.test(navigator.platform) ? '⌘K' : 'Ctrl K';

  return (
    <section className="home-features home-workspace" aria-labelledby="home-features-heading">
      <header className="home-head">
        <h1 id="home-features-heading" className="home-features-title type-display">
          <TextEffect page="home">首页</TextEffect>
        </h1>
        <button
          type="button"
          className="home-search-btn"
          onClick={openCommandPalette}
          aria-label={`快速检索 ${searchShortcut}`}
        >
          <Search size={14} aria-hidden="true" />
          <span>快速检索</span>{' '}
          <span className="home-search-kbd">{searchShortcut}</span>
        </button>
        <ApexLauncher />
      </header>

      {/* Band 1: Pre-game status tray (real local/runtime state only) */}
      <div className="home-tray" aria-label="开局前状态核对">
        <div className={desktop ? 'home-tray-head home-tray-connected' : 'home-tray-head'}>
          <h2 className="home-tray-title">开局前核对</h2>
          <span className="home-tray-meta">
            {desktop ? '已连接本机桌面状态' : '网页预览 · 本机状态不可用'}
          </span>
        </div>
        <div className="home-status-grid">
          <button
            type="button"
            className="home-status-card"
            onClick={() => onNavigate('video')}
            onPointerEnter={() => onPreload?.('video')}
            onFocus={() => onPreload?.('video')}
          >
            <div className="home-status-top">
              <span className="home-status-heading">
                <span className="home-status-icon" data-tone={videoTone} aria-hidden>
                  <SlidersHorizontal size={14} strokeWidth={1.8} />
                </span>
                <h3>画质配置与备份</h3>
              </span>
              <span className="home-status-badge" data-tone={videoTone}>{videoBadge}</span>
            </div>
            <p>{videoDesc}</p>
          </button>

          <button
            type="button"
            className="home-status-card"
            onClick={() => onNavigate('system')}
            onPointerEnter={() => onPreload?.('system')}
            onFocus={() => onPreload?.('system')}
          >
            <div className="home-status-top">
              <span className="home-status-heading">
                <span className="home-status-icon" data-tone={restoreTone} aria-hidden>
                  <ShieldCheck size={14} strokeWidth={1.8} />
                </span>
                <h3>系统还原保护</h3>
              </span>
              <span className="home-status-badge" data-tone={restoreTone}>{restoreBadge}</span>
            </div>
            <p>{restoreDesc}</p>
          </button>

          <button
            type="button"
            className="home-status-card"
            onClick={() => onNavigate('stats')}
            onPointerEnter={() => onPreload?.('stats')}
            onFocus={() => onPreload?.('stats')}
          >
            <div className="home-status-top">
              <span className="home-status-heading">
                <span className="home-status-icon" data-tone={trackerTone} aria-hidden>
                  <UserCheck size={14} strokeWidth={1.8} />
                </span>
                <h3>战绩追踪账号</h3>
              </span>
              <span className="home-status-badge" data-tone={trackerTone}>{trackerBadge}</span>
            </div>
            <p>{trackerDesc}</p>
          </button>

          <button
            type="button"
            className="home-status-card"
            onClick={() => onNavigate('tools')}
            onPointerEnter={() => onPreload?.('tools')}
            onFocus={() => onPreload?.('tools')}
          >
            <div className="home-status-top">
              <span className="home-status-heading">
                <span className="home-status-icon" data-tone={frameTone} aria-hidden>
                  <Gauge size={14} strokeWidth={1.8} />
                </span>
                <h3>省帧与工具箱</h3>
              </span>
              <span className="home-status-badge" data-tone={frameTone}>{frameBadge}</span>
            </div>
            <p>{frameDesc}</p>
          </button>
        </div>
      </div>

      {/* Preserved 6-shortcut strip */}
      <div className="home-feat-grid">
        {HOME_FEATURES.map(item => {
          const Icon = item.icon;
          return (
            <GlassTooltip key={item.tab} content={<span className="text-xs">{item.desc}</span>} delay={320}>
              <button
                type="button"
                className="home-feat-card"
                aria-label={item.title}
                onClick={() => onNavigate(item.tab)}
                onPointerEnter={() => onPreload?.(item.tab)}
                onFocus={() => onPreload?.(item.tab)}
              >
                <span className="home-feat-icon" aria-hidden="true">
                  <Icon size={17} strokeWidth={1.8} />
                </span>
                <span className="home-feat-title">{item.title}</span>
              </button>
            </GlassTooltip>
          );
        })}
      </div>

      {/* Band 2: Personal RP KPI strip + hardware utilization (zero leader fallback) */}
      <div className="home-kpi-section" aria-label="个人排位与硬件微视条">
        <div className="home-kpi-bar">
          <span className="home-kpi-bar-title">个人排位指标</span>
          <div className="home-kpi-bar-controls">
            {accountOptions.length > 0 ? (
              <>
                <label className="home-account-picker">
                  <span className="sr-only">切换个人账号</span>
                  <select
                    aria-label="切换个人账号"
                    className="home-account-select"
                    value={selectedAccount?.key ?? ''}
                    onChange={(e) => {
                      userPickedAccountRef.current = true;
                      setSelectedAccountKey(e.target.value);
                      setDetailView('none');
                    }}
                  >
                    {accountOptions.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.platform} · {opt.name}{opt.label ? ` (${opt.label})` : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="home-kpi-link"
                  onClick={() => onNavigate('stats')}
                  onPointerEnter={() => onPreload?.('stats')}
                  onFocus={() => onPreload?.('stats')}
                >
                  战绩与追分
                </button>
              </>
            ) : (
              <>
                <span className="home-kpi-preset-note">左侧「无名」仅为画面预设，非战绩账号</span>
                <button
                  type="button"
                  className="home-kpi-link"
                  onClick={() => onNavigate('stats')}
                  onPointerEnter={() => onPreload?.('stats')}
                  onFocus={() => onPreload?.('stats')}
                >
                  前往绑定账号
                </button>
              </>
            )}
          </div>
        </div>

        <div className="home-kpi-strip" aria-label="核心指标微视条">
          {/* KPI 1: Personal RP vs PC Predator #750 Cutoff Delta */}
          <div className="home-kpi-cell">
            <div className="home-kpi-top">
              <span className="home-kpi-ico" aria-hidden>
                <Flame size={14} />
              </span>
              <div className="home-kpi-meta">
                <div className="home-kpi-label">
                  <span>距 {selectedAccount?.platform ?? 'PC'} 猎杀 #750</span>
                  <span>
                    {effectiveCutoff.season
                      ? formatPeriodLabel(effectiveCutoff.season, effectiveCutoff.split)
                      : effectiveCutoff.sourceKind === 'live-api'
                        ? '赛段未验证'
                        : formatPeriodLabel(PREDATOR_DATA.currentSeason, PREDATOR_DATA.currentSplit)}
                  </span>
                </div>
                <div className="home-kpi-val-row">
                  <span
                    className="home-kpi-val"
                    data-loss={
                      cutoffDelta.status === 'below'
                        ? 'true'
                        : cutoffDelta.status === 'above'
                          ? 'false'
                          : undefined
                    }
                  >
                    {cutoffDelta.headline}
                  </span>
                  {(cutoffDelta.freshness.isStale || cutoffDelta.freshness.status === 'live') && (
                    <span className="home-kpi-pill" title={cutoffDelta.freshness.detail}>
                      {cutoffDelta.freshness.badge}
                    </span>
                  )}
                </div>
                <div className="home-kpi-foot">
                  <span className="home-kpi-sub">{cutoffDelta.subline}</span>
                  <span className="home-kpi-sub">
                    更新 {formatShortUpdatedAt(cutoffDelta.updatedAt)}
                  </span>
                </div>
              </div>
            </div>
            {selectedAccount ? (
              cutoffPath.points.length > 1 ? (
                <div className="home-kpi-spark-wrap">
                  <span className="home-kpi-spark-label">猎杀门槛历史</span>
                  <svg className="home-mini-svg" viewBox="0 -6 100 112" preserveAspectRatio="none" aria-hidden>
                    <polyline
                      points={cutoffPath.line}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.1"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                </div>
              ) : (
                <span className="home-kpi-sub">暂无历史赛段门槛曲线</span>
              )
            ) : (
              <p className="home-kpi-empty">未绑定账号 · 暂不绘制走势图</p>
            )}
          </div>

          {/* KPI 2: Live System Utilization triplet (CPU warm orange / RAM teal-green / GPU blue-violet) */}
          <div className="home-kpi-cell">
            <div className="home-kpi-top">
              <span className="home-kpi-ico" aria-hidden>
                <Cpu size={14} />
              </span>
              <div className="home-kpi-meta">
                <div className="home-kpi-label">
                  <span>硬件占用</span>
                  {utilReading?.simulated ? (
                    <span className="home-kpi-pill">网页模拟</span>
                  ) : (
                    <span>{utilStatusSummary(utilState)}</span>
                  )}
                </div>
              </div>
            </div>
            <div className="home-util-bars" data-dim={utilDim} role="status" aria-label={`硬件占用状态：${utilStatusSummary(utilState)}`}>
              {(
                [
                  ['CPU', utilReading?.cpuPercent ?? null, 'home-util-fill-cpu'],
                  ['内存', utilReading?.ramPercent ?? null, 'home-util-fill-ram'],
                  ['GPU', utilReading?.gpuPercent ?? null, 'home-util-fill-gpu'],
                ] as const
              ).map(([label, val, fillCls]) => {
                const normalized = normalizePercent(val);
                const shown = formatUtilizationValue(normalized);
                return (
                  <div className="home-util-line" key={label} aria-label={getGaugeAriaLabel(label, normalized, utilState)}>
                    <span>{label}</span>
                    <div className="home-util-track" data-unknown={normalized === null}>
                      {normalized !== null && (
                        <div
                          className={`home-util-fill ${fillCls}`}
                          style={{ transform: `scaleX(${normalized / 100})` }}
                        />
                      )}
                    </div>
                    <strong>{shown !== null ? `${shown}%` : '—'}</strong>
                  </div>
                );
              })}
            </div>
          </div>

          {/* KPI 3: Personal recent up-to-24 real match records */}
          <div className="home-kpi-cell">
            <div className="home-kpi-top">
              <span className="home-kpi-ico" aria-hidden>
                <Activity size={14} />
              </span>
              <div className="home-kpi-meta">
                <div className="home-kpi-label">
                  <span>
                    {recentSummary.count > 0 ? `个人近 ${recentSummary.count} 局正分` : '个人近期正分'}
                  </span>
                  <span>
                    {!selectedAccount
                      ? '未绑定'
                      : historyState.loading
                        ? '读取中'
                        : recentSummary.hasSnapshotRows
                          ? `${selectedAccount.name} · 含快照`
                          : selectedAccount.name}
                  </span>
                </div>
                <div className="home-kpi-val-row">
                  <span className="home-kpi-val">
                    {recentSummary.status === 'ready' && recentSummary.rate != null
                      ? `${recentSummary.rate}%`
                      : '—'}
                  </span>
                  <span className="home-kpi-sub">
                    {recentSummary.status === 'unavailable'
                      ? '战绩读取失败'
                      : recentSummary.status === 'ready'
                        ? `${recentSummary.positive}/${recentSummary.count} 正分 · ${signed(recentSummary.totalDelta)}`
                        : selectedAccount
                          ? '暂无真实对局记录'
                          : '绑定账号后显示'}
                  </span>
                </div>
              </div>
            </div>
            {selectedAccount && recentSummary.count > 0 ? (
              <div className="home-kpi-viz-row">
                <div className="home-dot-matrix" aria-hidden>
                  {Array.from({ length: 24 }, (_, idx) => {
                    const pt = recentSummary.items[idx];
                    return <i key={idx} data-r={pt?.state} />;
                  })}
                </div>
                <button
                  type="button"
                  className="home-kpi-detail-btn"
                  aria-expanded={detailView === 'recent'}
                  onClick={() => setDetailView((cur) => (cur === 'recent' ? 'none' : 'recent'))}
                >
                  <span>明细</span>
                  {detailView === 'recent' ? <ChevronUp size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
                </button>
              </div>
            ) : (
              <p className="home-kpi-empty">
                {selectedAccount ? '暂无真实对局记录 · 开始追分后显示' : '未绑定账号 · 无个人对局点阵'}
              </p>
            )}
          </div>

          {/* KPI 4: Personal 24h RP delta & current total RP */}
          <div className="home-kpi-cell">
            <div className="home-kpi-top">
              <span className="home-kpi-ico" aria-hidden>
                <TrendingUp size={14} />
              </span>
              <div className="home-kpi-meta">
                <div className="home-kpi-label">
                  <span>个人 24h 变动</span>
                  <span>
                    {!selectedAccount
                      ? '未绑定'
                      : summary24h.status === 'unavailable'
                        ? '读取失败'
                        : summary24h.status === 'ready'
                          ? `近 24h ${summary24h.matchCount24h} 局`
                          : summary24h.status === 'unknown'
                            ? '时间不完整'
                            : '近 24h 无记录'}
                  </span>
                </div>
                <div className="home-kpi-val-row">
                  <span
                    className="home-kpi-val"
                    data-loss={
                      summary24h.status === 'ready' && summary24h.delta24h != null
                        ? summary24h.delta24h < 0
                        : undefined
                    }
                  >
                    {summary24h.status === 'ready' && summary24h.delta24h != null
                      ? signed(summary24h.delta24h)
                      : '—'}
                  </span>
                  <span className="home-kpi-sub">
                    {accountRp.rp != null
                      ? `总分 ${nf.format(accountRp.rp)} RP`
                      : selectedAccount
                        ? '暂无总分'
                        : '未绑定账号'}
                  </span>
                </div>
              </div>
            </div>
            {selectedAccount && summary24h.matchCount24h > 0 ? (
              <div className="home-kpi-viz-row">
                <div className="home-bar-strip" aria-hidden>
                  {Array.from({ length: 12 }, (_, idx) => {
                    const pt = summary24h.bars[idx];
                    if (!pt) return <span key={idx} style={{ height: '14%' }} />;
                    const pct = Math.max(16, Math.round((Math.abs(pt.rpDelta) / summary24h.maxAbsDelta) * 100));
                    return (
                      <span
                        key={idx}
                        data-r={pt.state}
                        style={{ height: `${pct}%` }}
                      />
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="home-kpi-detail-btn"
                  aria-expanded={detailView === '24h'}
                  onClick={() => setDetailView((cur) => (cur === '24h' ? 'none' : '24h'))}
                >
                  <span>明细</span>
                  {detailView === '24h' ? <ChevronUp size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
                </button>
              </div>
            ) : (
              <p className="home-kpi-empty">
                {selectedAccount ? '近 24h 无真实对局记录' : '未绑定账号 · 无 24h 变动柱图'}
              </p>
            )}
          </div>
        </div>

        {/* Expandable concrete personal score list */}
        {detailView !== 'none' && detailItems.length > 0 && (
          <div className="home-kpi-drawer" role="region" aria-label={detailView === 'recent' ? '个人近期对局具体分数' : '个人近 24 小时具体分数'}>
            <div className="home-kpi-drawer-head">
              <span>
                {selectedAccount?.platform} · {selectedAccount?.name} ·{' '}
                {detailView === 'recent'
                  ? `最近 ${detailItems.length} 条真实记录`
                  : `近 24 小时 ${detailItems.length} 条真实记录`}
              </span>
              <button
                type="button"
                className="home-kpi-link"
                onClick={() => setDetailView('none')}
              >
                收起
              </button>
            </div>
            <ul className="home-kpi-score-list">
              {detailItems.map((item) => (
                <li key={item.id} className="home-kpi-score-row">
                  <span className="home-kpi-score-ts">{item.timestamp}</span>
                  <span className="home-kpi-score-map">
                    {item.mapName} · {item.legend}
                  </span>
                  <span
                    className="home-kpi-score-delta"
                    data-r={item.state}
                  >
                    {signed(item.rpDelta)} RP
                  </span>
                  <span className="home-kpi-score-after">
                    {nf.format(item.rpAfter)} RP
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
