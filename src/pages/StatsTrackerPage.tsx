import { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts';
import { Search, UserPlus, Trash2, Activity, TrendingUp, TrendingDown, ShieldCheck, Plus } from 'lucide-react';
import {
  AppSettings,
  MatchRecord,
  PlayerSnapshot,
  SavedPlayer,
  bridge,
  loadSavedPlayers,
  saveSavedPlayers,
} from '../lib/tauriBridge';
import { TiltCard } from '../components/ui/TiltCard';
import { SlidingNumber } from '../components/ui/SlidingNumber';

interface StatsTrackerPageProps {
  settings: AppSettings;
  resolvedTheme: 'light' | 'dark';
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

export function StatsTrackerPage({ settings, resolvedTheme, onToast }: StatsTrackerPageProps) {
  const [query, setQuery] = useState('Kisssshot');
  const [platform, setPlatform] = useState<'PC' | 'PS4' | 'X1' | 'SWITCH'>('PC');
  const [player, setPlayer] = useState<PlayerSnapshot | null>(null);
  const [isLive, setIsLive] = useState(false);
  const [searching, setSearching] = useState(false);
  const [savedPlayers, setSavedPlayers] = useState<SavedPlayer[]>(() => loadSavedPlayers());
  const [history, setHistory] = useState<MatchRecord[]>([]);
  const [gameStatus, setGameStatus] = useState<{ running: boolean; exeName: string | null }>({ running: false, exeName: null });

  const chartRef = useRef<HTMLDivElement>(null);
  const chartInstance = useRef<echarts.ECharts | null>(null);

  const handleSearch = async (targetQuery = query, targetPlatform = platform) => {
    if (!targetQuery.trim()) return;
    setSearching(true);
    try {
      const res = await bridge.searchPlayer(targetQuery, targetPlatform, settings);
      setPlayer(res.player);
      setIsLive(res.live);
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    handleSearch('Kisssshot', 'PC');
    bridge.getMatchHistory().then(setHistory);
    bridge.getGameProcessStatus().then(setGameStatus);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      bridge.getGameProcessStatus().then(setGameStatus);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // Render ECharts RP trend chart
  useEffect(() => {
    if (!chartRef.current || history.length === 0) return;
    if (!chartInstance.current) {
      chartInstance.current = echarts.init(chartRef.current);
    }

    const isDark = resolvedTheme === 'dark';
    const textColor = isDark ? '#c4c7c5' : '#444746';
    const splitLineColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)';
    const lineColor = isDark ? '#8ab4f8' : '#1a73e8';

    chartInstance.current.setOption({
      backgroundColor: 'transparent',
      grid: { top: 24, left: 52, right: 20, bottom: 32 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: isDark ? '#28292a' : '#ffffff',
        borderColor: isDark ? '#3f4247' : '#e3e8ee',
        textStyle: { color: isDark ? '#e3e3e3' : '#1f1f1f', fontSize: 12 },
        formatter: (params: unknown) => {
          const arr = params as { dataIndex: number }[];
          const m = history[arr[0]?.dataIndex ?? 0];
          if (!m) return '';
          const sign = m.rpDelta >= 0 ? `+${m.rpDelta}` : `${m.rpDelta}`;
          const color = m.rpDelta >= 0 ? '#34a853' : '#ea4335';
          return `<div style="line-height:1.6">
            <strong>${m.timestamp} · ${m.mapName}</strong><br/>
            传奇：${m.legend}<br/>
            分数：<strong>${m.rpAfter}</strong> (<span style="color:${color};font-weight:600">${sign} RP</span>)<br/>
            击杀/伤害：${m.killsDelta ?? '--'} / ${m.damageDelta ?? '--'}
          </div>`;
        },
      },
      xAxis: {
        type: 'category',
        data: history.map((m) => m.timestamp.slice(6)),
        axisLabel: { color: textColor, fontSize: 11 },
        axisLine: { lineStyle: { color: splitLineColor } },
      },
      yAxis: {
        type: 'value',
        scale: true,
        axisLabel: { color: textColor, fontSize: 11 },
        splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
      },
      series: [
        {
          name: '排位 RP',
          type: 'line',
          smooth: 0.35,
          symbol: 'circle',
          symbolSize: 8,
          data: history.map((m) => m.rpAfter),
          lineStyle: { color: lineColor, width: 3 },
          itemStyle: {
            color: (p: { dataIndex: number }) => (history[p.dataIndex]?.rpDelta >= 0 ? '#34a853' : '#ea4335'),
            borderWidth: 2,
            borderColor: isDark ? '#1e1f20' : '#ffffff',
          },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: isDark ? 'rgba(138,180,248,0.28)' : 'rgba(26,115,232,0.22)' },
              { offset: 1, color: 'rgba(26,115,232,0.01)' },
            ]),
          },
        },
      ],
    });

    const onResize = () => chartInstance.current?.resize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, [history, resolvedTheme]);

  const handleSaveCurrent = () => {
    if (!player) return;
    if (savedPlayers.some((p) => p.uid === player.uid)) {
      onToast('该账号已在收藏列表中', 'info');
      return;
    }
    const next = [...savedPlayers, { uid: player.uid, name: player.name, platform: player.platform }];
    setSavedPlayers(next);
    saveSavedPlayers(next);
    onToast(`已收藏 ${player.name}`, 'success');
  };

  const handleRemoveSaved = (uid: string) => {
    const next = savedPlayers.filter((p) => p.uid !== uid);
    setSavedPlayers(next);
    saveSavedPlayers(next);
  };

  const handleSimulateMatch = async () => {
    const lastRp = history[history.length - 1]?.rpAfter ?? 10320;
    const delta = Math.random() > 0.35 ? Math.floor(Math.random() * 110) + 25 : -(Math.floor(Math.random() * 45) + 15);
    const now = new Date();
    const ts = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(
      now.getHours()
    ).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const next = await bridge.recordManualMatch({
      timestamp: ts,
      mapName: '世界尽头',
      legend: player?.selectedLegend.split(' ')[0] ?? '艾什',
      rpBefore: lastRp,
      rpAfter: lastRp + delta,
      rpDelta: delta,
      killsDelta: delta > 0 ? Math.floor(Math.random() * 4) + 1 : 0,
      damageDelta: delta > 0 ? Math.floor(Math.random() * 1200) + 500 : 280,
    });
    setHistory(next);
    onToast(`已记录一局战绩：${delta >= 0 ? `+${delta}` : delta} RP`, delta >= 0 ? 'success' : 'info');
  };

  const totalDelta = history.reduce((acc, m) => acc + m.rpDelta, 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            战绩查询与自动追分
          </h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            无需进游戏截屏：托盘监测 <code className="font-mono text-xs">r5apex.exe</code>，每局结束回到大厅自动计算 RP 涨跌并绘成折线图。
          </p>
        </div>

        <div
          className="inline-flex items-center gap-2 rounded-2xl border px-3.5 py-2 text-xs font-medium"
          style={{
            backgroundColor: gameStatus.running ? 'var(--success-soft)' : 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
            color: gameStatus.running ? 'var(--success)' : 'var(--text-secondary)',
          }}
        >
          <Activity className="h-3.5 w-3.5" />
          {gameStatus.running ? `监测到 ${gameStatus.exeName} 运行中` : '待机监测（启动游戏后自动轮询）'}
        </div>
      </div>

      {/* Search bar */}
      <div className="gemini-surface rounded-3xl p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={platform}
            onChange={(e) => setPlatform(e.target.value as 'PC' | 'PS4' | 'X1' | 'SWITCH')}
            className="rounded-2xl border px-3 py-2 text-xs font-medium outline-none focus:border-[var(--accent)]"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          >
            <option value="PC">PC (Origin/Steam)</option>
            <option value="PS4">PlayStation</option>
            <option value="X1">Xbox</option>
            <option value="SWITCH">Switch</option>
          </select>
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 opacity-50" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
              placeholder="输入玩家 ID 或 UID…"
              className="w-full rounded-2xl border py-2 pl-9 pr-3 text-xs outline-none focus:border-[var(--accent)]"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
          </div>
          <button
            type="button"
            onClick={() => handleSearch()}
            disabled={searching}
            className="cursor-pointer rounded-2xl px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            {searching ? '查询中…' : '搜索玩家'}
          </button>
        </div>

        {/* Saved chips */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>已绑定账号：</span>
          {savedPlayers.map((sp) => (
            <div
              key={sp.uid}
              className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px]"
              style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <button
                type="button"
                onClick={() => {
                  setQuery(sp.name);
                  setPlatform(sp.platform);
                  handleSearch(sp.name, sp.platform);
                }}
                className="cursor-pointer font-medium hover:underline"
              >
                {sp.name} {sp.label ? `(${sp.label})` : ''}
              </button>
              <button
                type="button"
                onClick={() => handleRemoveSaved(sp.uid)}
                className="cursor-pointer opacity-50 hover:opacity-100"
                title="移除"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Player card + Tracker status */}
      {player && (
        <TiltCard className="p-6" intensity={4}>
          <div className="flex flex-wrap items-center justify-between gap-6">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {player.name}
                </h2>
                <span className="rounded-full px-2 py-0.5 text-[10.5px] font-medium" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                  {player.platform} · LV.{player.level}
                </span>
                <span className="rounded-full px-2 py-0.5 text-[10.5px]" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}>
                  {isLive ? '实时数据' : '演示快照'}
                </span>
              </div>
              <div className="mt-1 font-mono text-xs" style={{ color: 'var(--text-muted)' }}>
                UID: {player.uid} · 当前传奇：{player.selectedLegend}
              </div>

              <div className="mt-4 flex flex-wrap items-baseline gap-4">
                <div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>当前段位</div>
                  <div className="text-2xl font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {player.rankName} {player.rankDiv > 0 ? player.rankDiv : ''}
                  </div>
                </div>
                <div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>排位分数 (RP)</div>
                  <div className="flex items-baseline gap-2">
                    <SlidingNumber value={player.rp} className="text-2xl font-semibold font-mono" />
                    {player.rpDelta !== 0 && (
                      <span
                        className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold"
                        style={{
                          backgroundColor: player.rpDelta >= 0 ? 'var(--success-soft)' : 'var(--danger-soft)',
                          color: player.rpDelta >= 0 ? 'var(--success)' : 'var(--danger)',
                        }}
                      >
                        {player.rpDelta >= 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                        {player.rpDelta >= 0 ? `+${player.rpDelta}` : player.rpDelta}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col items-end gap-3">
              <button
                type="button"
                onClick={handleSaveCurrent}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-card)' }}
              >
                <UserPlus className="h-3.5 w-3.5" />
                绑定 / 收藏
              </button>

              <div className="grid grid-cols-3 gap-2.5">
                {player.trackers.map((t) => (
                  <div key={t.name} className="rounded-2xl px-3.5 py-2 text-center" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                    <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{t.name}</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {t.value > 0 ? t.value.toLocaleString() : '未获取'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="mt-4 flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <ShieldCheck className="h-3.5 w-3.5" />
            提示：游戏接口仅返回当前大厅选定传奇已装备的 3 个追踪器；未装备时显示「未获取」。
          </div>
        </TiltCard>
      )}

      {/* ECharts RP Trend */}
      <div className="gemini-surface rounded-3xl p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              RP 变化折线统计（共 {history.length} 场 · 净变动 {totalDelta >= 0 ? `+${totalDelta}` : totalDelta} RP）
            </h2>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              本地 SQLite 持久化存储；绿点为加分，红点为扣分，悬浮查看每场详情。
            </p>
          </div>
          <button
            type="button"
            onClick={handleSimulateMatch}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            模拟记录一局
          </button>
        </div>
        <div ref={chartRef} className="h-64 w-full" />
      </div>

      {/* Match log table */}
      <div className="gemini-surface overflow-hidden rounded-3xl">
        <div className="border-b px-5 py-3 text-xs font-semibold" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}>
          最近对局记录
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}>
                <th className="px-5 py-2.5 font-medium">时间</th>
                <th className="px-4 py-2.5 font-medium">地图</th>
                <th className="px-4 py-2.5 font-medium">传奇</th>
                <th className="px-4 py-2.5 font-medium">变动</th>
                <th className="px-4 py-2.5 font-medium">结算 RP</th>
                <th className="px-5 py-2.5 font-medium">击杀 / 伤害增量</th>
              </tr>
            </thead>
            <tbody>
              {[...history].reverse().slice(0, 10).map((m) => (
                <tr key={m.id} className="border-t" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <td className="px-5 py-2.5 font-mono">{m.timestamp}</td>
                  <td className="px-4 py-2.5">{m.mapName}</td>
                  <td className="px-4 py-2.5">{m.legend}</td>
                  <td className="px-4 py-2.5 font-mono font-semibold" style={{ color: m.rpDelta >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                    {m.rpDelta >= 0 ? `+${m.rpDelta}` : m.rpDelta}
                  </td>
                  <td className="px-4 py-2.5 font-mono font-medium" style={{ color: 'var(--text-primary)' }}>
                    {m.rpAfter}
                  </td>
                  <td className="px-5 py-2.5 font-mono">
                    {m.killsDelta ?? '--'} / {m.damageDelta ?? '--'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
