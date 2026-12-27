import { useEffect, useMemo, useState } from 'react';
import { Copy, Download, ExternalLink, FileCode, HelpCircle, Terminal, BookOpen, RefreshCw, RotateCcw, Sparkles, Play, FolderOpen, Radio, Activity, Search, Trash2 } from 'lucide-react';
import {
  R5_DOWNLOAD_URL, R5_LAUNCH_OPTIONS, R5_LOW_SHADOW_SNIPPET,
  R5_REFERENCES, getR5LowShadowSnippet,
} from '../data/r5Community';
import { ConfirmActionModal } from '../components/ConfirmActionModal';
import { type R5EndpointPing, type R5ScanResult, type R5ServersResult, bridge } from '../lib/tauriBridge';

const SAVED_HOSTS_KEY = 'apex-studio-r5-saved-hosts-v1';

interface SavedHostEntry {
  host: string;
  latencyMs: number | null;
  ok: boolean;
  error?: string | null;
  checkedAt?: string;
}

function loadSavedHosts(): SavedHostEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_HOSTS_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is SavedHostEntry => !!item && typeof item.host === 'string' && item.host.trim().length > 0).slice(0, 20);
  } catch {
    return [];
  }
}

function saveSavedHosts(list: SavedHostEntry[]) {
  try {
    localStorage.setItem(SAVED_HOSTS_KEY, JSON.stringify(list.slice(0, 20)));
  } catch {
    /* ignore restricted storage */
  }
}

type ModeFilter = 'ALL' | '1V1' | 'FLOWSTATE' | 'TDM' | 'RANGE' | 'BR';

function matchMode(mode: ModeFilter, playlist: string, name: string, desc: string): boolean {
  if (mode === 'ALL') return true;
  const hay = `${playlist} ${name} ${desc}`.toLowerCase();
  if (mode === '1V1') return /\b1v1\b|duel|single/.test(hay);
  if (mode === 'FLOWSTATE') return /flowstate|aim ?train|fs_/.test(hay);
  if (mode === 'TDM') return /tdm|deathmatch|control|gun ?run|mixtape|arena|dm\b|混战/.test(hay);
  if (mode === 'RANGE') return /firing|range|survival|靶场|练枪/.test(hay);
  if (mode === 'BR') return /br\b|battle ?royale|trios|duos|rank|pubs|大逃杀|排位/.test(hay);
  return true;
}

function pingColor(ok: boolean, ms: number | null): string {
  if (!ok || ms === null) return 'var(--text-muted)';
  if (ms < 60) return 'var(--success)';
  if (ms <= 140) return 'var(--warning)';
  return 'var(--danger)';
}

const external = { target: '_blank', rel: 'noopener noreferrer' };
const panel = 'gemini-surface space-y-4 rounded-3xl p-5';
const heading = 'flex items-center gap-2 text-base font-semibold text-[var(--text-primary)] [&>svg]:text-[var(--accent)]';
const action = 'inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent-soft)] px-4 py-2 text-sm font-medium text-[var(--accent-text)] hover:brightness-95 disabled:cursor-default disabled:opacity-50';
const field = 'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-[var(--text-primary)]';
const preview = 'select-text overflow-x-auto rounded-2xl bg-[var(--bg-card-subtle)] p-4 font-mono text-xs leading-6 text-[var(--text-primary)]';
const check = 'size-4 shrink-0 cursor-pointer accent-[var(--accent)]';

function downloadSnippet(content: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  link.download = 'config_default_pc_r5_snippet.cfg';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

interface Props {
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

export function R5CommunityPage({ onToast }: Props) {
  const [enabled, setEnabled] = useState(() => R5_LAUNCH_OPTIONS.map(option => option.defaultOn));
  const [presetValues, setPresetValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const opt of R5_LAUNCH_OPTIONS) {
      if ('defaultPreset' in opt) init[opt.command] = opt.defaultPreset;
    }
    return init;
  });
  const [sensitivity, setSensitivity] = useState('');
  const [scanResult, setScanResult] = useState<R5ScanResult | null>(null);
  const [selectedCfgPath, setSelectedCfgPath] = useState('');
  const [copyOfficialBinds, setCopyOfficialBinds] = useState(true);
  const [copyOfficialFeel, setCopyOfficialFeel] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [writing, setWriting] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [conflictLaunchPath, setConflictLaunchPath] = useState<string | null>(null);
  const [serversData, setServersData] = useState<R5ServersResult | null>(null);
  const [loadingServers, setLoadingServers] = useState(false);
  const [regionFilter, setRegionFilter] = useState<'ALL' | 'CN' | 'APAC' | 'NA' | 'EU'>('ALL');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('ALL');
  const [serverQuery, setServerQuery] = useState('');
  const [onlyNonEmpty, setOnlyNonEmpty] = useState(false);
  const [sortByPlayers, setSortByPlayers] = useState(true);
  const [customHost, setCustomHost] = useState('');
  const [savedHosts, setSavedHosts] = useState<SavedHostEntry[]>(loadSavedHosts);
  const [probingHost, setProbingHost] = useState(false);
  const [probingAllSaved, setProbingAllSaved] = useState(false);
  const [probingSingleHost, setProbingSingleHost] = useState<string | null>(null);

  const loadServers = async () => {
    setLoadingServers(true);
    try {
      const res = await bridge.fetchR5ServersAndPing();
      setServersData(res);
    } finally {
      setLoadingServers(false);
    }
  };

  useEffect(() => {
    void loadServers();
  }, []);

  const doLaunchR5 = async (lp: string) => {
    setLaunching(true);
    try {
      const msg = await bridge.launchR5Launcher(lp);
      onToast(msg, 'success');
    } catch (e) {
      onToast(String(e), 'warning');
    } finally {
      setLaunching(false);
    }
  };

  const handleLaunchR5 = async () => {
    const lp = selectedInstall?.launcherPath || scanResult?.installs.find((i) => i.launcherPath)?.launcherPath;
    if (!lp) {
      onToast('未在本机检测到 R5R Launcher/launcher.exe，请先点击下载或确认安装目录。', 'warning');
      return;
    }
    try {
      const status = await bridge.getGameProcessStatus();
      if (status.running) {
        setConflictLaunchPath(lp);
        return;
      }
    } catch {
      // If process check fails, proceed with caution.
    }
    await doLaunchR5(lp);
  };

  const handleOpenCfgDir = async () => {
    if (!selectedCfgPath.trim()) return;
    try {
      const dir = await bridge.openR5CfgDir(selectedCfgPath);
      onToast(`已打开目录：${dir}`, 'info');
    } catch (e) {
      onToast(String(e), 'warning');
    }
  };

  const upsertSavedHost = (res: R5EndpointPing, fallbackHost?: string) => {
    const hostKey = (res.host || fallbackHost || '').trim();
    if (!hostKey) return;
    const entry: SavedHostEntry = {
      host: hostKey,
      latencyMs: res.latencyMs,
      ok: res.ok,
      error: res.error,
      checkedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    };
    setSavedHosts((prev) => {
      const next = [entry, ...prev.filter((item) => item.host.toLowerCase() !== hostKey.toLowerCase())].slice(0, 20);
      saveSavedHosts(next);
      return next;
    });
  };

  const handleProbeCustom = async () => {
    const target = customHost.trim();
    if (!target) return;
    setProbingHost(true);
    try {
      const res = await bridge.probeR5CustomHost(target);
      upsertSavedHost(res, target);
      setCustomHost('');
      if (res.ok) {
        onToast(`${res.host} 延迟 ${res.latencyMs} ms，已保存到常用测速列表`, 'success');
      } else {
        onToast(res.error || `无法连接 ${target}`, 'warning');
      }
    } finally {
      setProbingHost(false);
    }
  };

  const handleReprobeSingle = async (host: string) => {
    setProbingSingleHost(host);
    try {
      const res = await bridge.probeR5CustomHost(host);
      upsertSavedHost(res, host);
    } finally {
      setProbingSingleHost(null);
    }
  };

  const handleReprobeAllSaved = async () => {
    if (!savedHosts.length) return;
    setProbingAllSaved(true);
    try {
      const results = await Promise.all(
        savedHosts.map((item) => bridge.probeR5CustomHost(item.host).then((res) => ({ item, res }))),
      );
      const checkedAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      const next = results.map(({ item, res }) => ({
        host: res.host || item.host,
        latencyMs: res.latencyMs,
        ok: res.ok,
        error: res.error,
        checkedAt,
      }));
      setSavedHosts(next);
      saveSavedHosts(next);
      onToast(`已完成 ${next.length} 个常用地址测速`, 'info');
    } finally {
      setProbingAllSaved(false);
    }
  };

  const handleDeleteSavedHost = (host: string) => {
    setSavedHosts((prev) => {
      const next = prev.filter((item) => item.host !== host);
      saveSavedHosts(next);
      return next;
    });
  };

  const runScan = async () => {
    setScanning(true);
    try {
      const res = await bridge.scanR5Installs();
      setScanResult(res);
      if (!selectedCfgPath && res.installs[0]) {
        setSelectedCfgPath(res.installs[0].cfgPath);
      }
      if (!sensitivity && res.officialSensitivity) {
        setSensitivity(res.officialSensitivity);
      }
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    void runScan();
  }, []);

  const selectedInstall = scanResult?.installs.find((i) => i.cfgPath === selectedCfgPath);

  const handleWriteR5 = async () => {
    const target = selectedCfgPath.trim();
    if (!target) {
      onToast('请先选择或填入 R5Reloaded 的 config_default_pc.cfg 路径', 'warning');
      return;
    }
    setWriting(true);
    try {
      const msg = await bridge.applyR5LowShadow(target, sensitivity, copyOfficialBinds, copyOfficialFeel, snippet);
      onToast(msg, 'success');
      await runScan();
    } catch (e) {
      onToast(String(e), 'warning');
    } finally {
      setWriting(false);
    }
  };

  const handleRestoreR5 = async () => {
    const target = selectedCfgPath.trim();
    if (!target) return;
    setWriting(true);
    try {
      const msg = await bridge.restoreR5Cfg(target);
      onToast(msg, 'success');
      await runScan();
    } catch (e) {
      onToast(String(e), 'warning');
    } finally {
      setWriting(false);
    }
  };

  const handleSyncOfficialBindsOnly = async () => {
    const target = selectedCfgPath.trim();
    if (!target) {
      onToast('未检测到 R5 安装目录，请先在上方「重新扫描本机 R5」或填入 config_default_pc.cfg 路径', 'warning');
      return;
    }
    setWriting(true);
    try {
      const msg = await bridge.syncR5OfficialBinds(target);
      onToast(msg, 'success');
      await runScan();
    } catch (e) {
      onToast(String(e), 'warning');
    } finally {
      setWriting(false);
    }
  };

  const handleApplyLaunchOptions = async () => {
    const target = selectedCfgPath.trim();
    if (!target) {
      onToast('未检测到 R5 安装目录，请先在下方「重新扫描本机 R5」或填入 config_default_pc.cfg 路径', 'warning');
      return;
    }
    if (!command.trim()) {
      onToast('请先勾选至少一项启动参数', 'warning');
      return;
    }
    setWriting(true);
    try {
      const msg = await bridge.applyR5LaunchOptions(target, command);
      onToast(msg, 'success');
    } catch (e) {
      onToast(String(e), 'warning');
    } finally {
      setWriting(false);
    }
  };
  const command = R5_LAUNCH_OPTIONS.filter((_, i) => enabled[i])
    .map(option => 'presets' in option ? `${option.command} ${presetValues[option.command] ?? option.defaultPreset}` : option.command).join(' ');
  const snippet = getR5LowShadowSnippet(sensitivity);
  const invalid = !!sensitivity.trim() && snippet === R5_LOW_SHADOW_SNIPPET;

  const filteredServers = useMemo(() => {
    const q = serverQuery.trim().toLowerCase();
    const rows = (serversData?.servers ?? []).filter((s) => {
      if (regionFilter !== 'ALL' && s.region !== regionFilter) return false;
      if (onlyNonEmpty && s.playersCurrent <= 0) return false;
      if (!matchMode(modeFilter, s.playlist, s.name, s.description)) return false;
      if (q && !`${s.name} ${s.map} ${s.playlist} ${s.description}`.toLowerCase().includes(q)) return false;
      return true;
    });
    if (sortByPlayers) {
      return [...rows].sort((a, b) => b.playersCurrent - a.playersCurrent || b.playersMax - a.playersMax);
    }
    return rows;
  }, [serversData, regionFilter, onlyNonEmpty, modeFilter, serverQuery, sortByPlayers]);

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      onToast('已复制到剪贴板', 'success');
      return;
    } catch {
      // Fallback for WebView2 environments where Clipboard API rejects.
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      onToast(ok ? '已复制到剪贴板' : '复制失败，请选中预览内容手动复制', ok ? 'success' : 'warning');
    } catch {
      onToast('复制失败，请选中预览内容手动复制', 'warning');
    }
  }

  return (
    <div className="space-y-6 text-sm leading-6 text-[var(--text-secondary)]">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">R5 社区服</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={launching}
            onClick={() => void handleLaunchR5()}
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold shadow-sm transition-opacity hover:opacity-90 disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Play size={15} />
            {launching ? '启动中…' : '一键打开 R5 启动器'}
          </button>
          {selectedInstall && (
            <button
              type="button"
              onClick={() => void handleOpenCfgDir()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <FolderOpen size={15} />
              打开 cfg 目录
            </button>
          )}
          <a {...external} href={R5_DOWNLOAD_URL} className={action}>
            <Download size={16} />下载 R5Reloaded [1]
          </a>
        </div>
      </header>
      <aside className="rounded-2xl bg-[var(--warning-soft)] px-5 py-3 text-[var(--warning)]">
        <strong>第三方社区 Mod · 独立目录勿覆盖官服</strong>
        <p>R5Reloaded 为第三方开源社区项目（非 EA 官方，本软件不分发游戏本体）。进官服前请先完全退出 R5 客户端，避免与 <strong>EA Javelin Anticheat</strong> 冲突。</p>
      </aside>

      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={heading}><Radio size={18} />社区服实时大厅与测速</h2>
          <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
            {serversData?.fetchedAt && <span className="font-mono">更新于 {serversData.fetchedAt}</span>}
            <button
              type="button"
              disabled={loadingServers}
              onClick={() => void loadServers()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
            >
              <RefreshCw size={13} className={loadingServers ? 'animate-spin' : ''} />
              {loadingServers ? '测速中…' : '刷新并测速'}
            </button>
          </div>
        </div>

        {/* Real endpoint pings + custom host TCP probe */}
        <div className="grid gap-3 md:grid-cols-2">
          {(serversData?.pings ?? []).map((p) => (
            <div key={p.host} className="flex items-center justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-4 py-2.5 text-xs">
              <div>
                <div className="font-medium text-[var(--text-primary)]">{p.label}</div>
                <div className="font-mono text-[11px] text-[var(--text-muted)]">{p.host}</div>
              </div>
              <span
                className="rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold"
                style={{
                  backgroundColor: p.ok ? 'var(--success-soft)' : 'var(--bg-card)',
                  color: p.ok ? 'var(--success)' : 'var(--text-muted)',
                }}
              >
                {p.latencyMs !== null ? `${p.latencyMs} ms` : '超时'}
              </span>
            </div>
          ))}
        </div>

        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={customHost}
              onChange={(e) => setCustomHost(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleProbeCustom()}
              placeholder="自定义社区服测速并保存：IP:端口 或域名（如 example.com:37015）"
              className={field + ' min-w-[240px] flex-1 font-mono text-xs'}
            />
            <button
              type="button"
              disabled={probingHost || !customHost.trim()}
              onClick={() => void handleProbeCustom()}
              className={action + ' text-xs'}
            >
              <Activity size={14} />
              {probingHost ? '测速中…' : '测速并保存'}
            </button>
            {savedHosts.length > 0 && (
              <button
                type="button"
                disabled={probingAllSaved}
                onClick={() => void handleReprobeAllSaved()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-55"
              >
                <RefreshCw size={13} className={probingAllSaved ? 'animate-spin' : ''} />
                全部重测 ({savedHosts.length})
              </button>
            )}
          </div>

          {savedHosts.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              {savedHosts.map((item) => (
                <div
                  key={item.host}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-3.5 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono text-[11.5px] font-medium text-[var(--text-primary)]">{item.host}</div>
                    <div className="text-[10.5px] text-[var(--text-muted)]">
                      {item.checkedAt ? `测于 ${item.checkedAt}` : '未测速'}
                      {!item.ok && item.error ? ` · ${item.error}` : ''}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span
                      className="rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold"
                      style={{
                        backgroundColor: item.ok && item.latencyMs !== null && item.latencyMs < 60 ? 'var(--success-soft)' : 'var(--bg-card)',
                        color: pingColor(item.ok, item.latencyMs),
                      }}
                    >
                      {item.ok && item.latencyMs !== null ? `${item.latencyMs} ms` : '超时'}
                    </span>
                    <button
                      type="button"
                      disabled={probingSingleHost === item.host}
                      onClick={() => void handleReprobeSingle(item.host)}
                      title="重新测速"
                      aria-label={`重新测速 ${item.host}`}
                      className="cursor-pointer rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                    >
                      <RefreshCw size={12} className={probingSingleHost === item.host ? 'animate-spin' : ''} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSavedHost(item.host)}
                      title="移除"
                      aria-label={`移除 ${item.host}`}
                      className="cursor-pointer rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)]"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Region + mode filter pills + search */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex min-w-[220px] flex-1 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-xs focus-within:border-[var(--accent)]">
              <Search size={13} className="shrink-0 text-[var(--text-muted)]" />
              <input
                type="search"
                value={serverQuery}
                onChange={(e) => setServerQuery(e.target.value)}
                placeholder="搜索服名、地图、模式或简介…"
                className="min-w-0 flex-1 bg-transparent text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
              />
            </label>
            <button
              type="button"
              aria-pressed={onlyNonEmpty}
              onClick={() => setOnlyNonEmpty((v) => !v)}
              className="cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-colors"
              style={{
                borderColor: onlyNonEmpty ? 'var(--success)' : 'var(--border-subtle)',
                backgroundColor: onlyNonEmpty ? 'var(--success-soft)' : 'var(--bg-card)',
                color: onlyNonEmpty ? 'var(--success)' : 'var(--text-secondary)',
              }}
            >
              只看有人
            </button>
            <button
              type="button"
              aria-pressed={sortByPlayers}
              onClick={() => setSortByPlayers((v) => !v)}
              className="cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-colors"
              style={{
                borderColor: sortByPlayers ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: sortByPlayers ? 'var(--accent-soft)' : 'var(--bg-card)',
                color: sortByPlayers ? 'var(--accent-text)' : 'var(--text-secondary)',
              }}
            >
              {sortByPlayers ? '在线人数 ↓' : '默认排序'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['ALL', '全部'],
              ['CN', '国服 / 香港'],
              ['APAC', '亚太'],
              ['NA', '北美'],
              ['EU', '欧洲'],
            ] as const).map(([id, label]) => {
              const active = regionFilter === id;
              const count = (serversData?.servers ?? []).filter((s) => id === 'ALL' || s.region === id).length;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setRegionFilter(id)}
                  className="cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                    color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                  }}
                >
                  {label} ({count})
                </button>
              );
            })}
            <span className="mx-1 hidden h-4 w-px bg-[var(--border-subtle)] sm:inline-block" aria-hidden="true" />
            {([
              ['ALL', '全部模式'],
              ['1V1', '1v1'],
              ['FLOWSTATE', 'Flowstate'],
              ['TDM', '混战/TDM'],
              ['RANGE', '靶场'],
              ['BR', '大逃杀'],
            ] as const).map(([id, label]) => {
              const active = modeFilter === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setModeFilter(id)}
                  className="cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                    color: active ? 'var(--accent-text)' : 'var(--text-muted)',
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {serversData?.error && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
            {serversData.error}
          </div>
        )}

        <div className="max-h-72 overflow-y-auto overflow-x-auto rounded-2xl border border-[var(--border-subtle)]">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 bg-[var(--bg-card)]">
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[var(--text-muted)]">
                <th className="px-4 py-2.5 font-medium">服务器名称 / 简介</th>
                <th className="px-3 py-2.5 font-medium">地区</th>
                <th className="px-3 py-2.5 text-right font-medium">在线</th>
                <th className="px-3 py-2.5 font-medium">地图</th>
                <th className="px-4 py-2.5 font-medium">模式</th>
              </tr>
            </thead>
            <tbody>
              {filteredServers.map((s, idx) => (
                <tr key={`${s.name}-${idx}`} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                  <td className="px-4 py-2">
                    <div className="font-medium text-[var(--text-primary)]">{s.name}</div>
                    {s.description && (
                      <div className="mt-0.5 line-clamp-1 max-w-md text-[11px] text-[var(--text-muted)]" title={s.description}>
                        {s.description}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px]">{s.region}</td>
                  <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums" style={{ color: s.playersCurrent > 0 ? 'var(--success)' : 'var(--text-muted)' }}>
                    {s.online}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px]">{s.map}</td>
                  <td className="px-4 py-2 font-mono text-[11px]">{s.playlist}</td>
                </tr>
              ))}
              {serversData && filteredServers.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-[var(--text-muted)]">
                    当前筛选条件下暂无匹配社区服
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="space-y-1 text-[11px] text-[var(--text-muted)]">
          <p>
            注：<code>r5r.org/servers</code> 公开列表隐藏了单服 IP 以防 DDoS，上方实时延迟仅对主站、官网及你手动填写的社区服地址实测，不伪造单服 ping。
          </p>
          <p>
            提示：进美服时若提示「该账号被封禁」，通常实际封的是 IP 而非账号，挂加速器切到美国节点重试即可。
          </p>
        </div>
      </section>

      <section className={panel}>
        <h2 className={heading}><Terminal size={18} />R5 启动项生成器</h2>
        <div className="grid gap-3 xl:grid-cols-2">
          {R5_LAUNCH_OPTIONS.map((option, i) => (
            <div key={option.command} className="flex items-center gap-3 rounded-2xl border border-[var(--border-subtle)] p-3">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                <input type="checkbox" className={check} checked={enabled[i]}
                  onChange={() => setEnabled(prev => {
                    const next = prev.map((v, j) => i === j ? !v : v);
                    if (next[i] && option.command === '-fullscreen') {
                      const nb = R5_LAUNCH_OPTIONS.findIndex(o => o.command === '-noborder');
                      if (nb >= 0) next[nb] = false;
                    } else if (next[i] && option.command === '-noborder') {
                      const fs = R5_LAUNCH_OPTIONS.findIndex(o => o.command === '-fullscreen');
                      if (fs >= 0) next[fs] = false;
                    }
                    return next;
                  })} />
                <span className="min-w-0">
                  {option.label}
                  <code className="block break-all text-xs text-[var(--text-muted)]">{option.command}</code>
                </span>
              </label>
              {'presets' in option && (
                <select aria-label={option.label} className={field} value={presetValues[option.command] ?? option.defaultPreset} disabled={!enabled[i]}
                  onChange={e => setPresetValues(prev => ({ ...prev, [option.command]: e.target.value }))}>
                  {option.presets.map(value => <option key={value}>{value}</option>)}
                </select>
              )}
            </div>
          ))}
        </div>
        <pre className={preview + ' whitespace-pre-wrap break-all'}>{command || '请选择启动项'}</pre>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>小水怪可自动写入 R5 启动配置（<code>startup_retail.cfg</code> / 启动器设置，自动备份），无需手动粘贴到 Advanced Settings。[2]</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={writing || !command || !selectedCfgPath.trim()}
              onClick={() => void handleApplyLaunchOptions()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold shadow-sm transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-55"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              <Sparkles size={15} />
              {writing ? '写入中…' : '一键自动写入 R5 启动项'}
            </button>
            <button type="button" className={action} disabled={!command} onClick={() => copy(command)}><Copy size={15} />复制备用</button>
          </div>
        </div>
      </section>

      <section className={panel}>
        <h2 className={heading}><FileCode size={18} />R5 简洁低光影画面配置</h2>
        <p>仅收录视频画面中可核实的片段 [3]，请勿用它覆盖整个文件。{' '}
          <a {...external} className="text-[var(--accent-text)] hover:underline" href={R5_REFERENCES[3].url}>
            查看完整配置原文 [4] <ExternalLink className="inline" size={14} />
          </a>
        </p>
        <div className="space-y-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4 text-xs leading-relaxed">
          <div className="font-semibold text-[var(--text-primary)]">原理与必看说明（为什么必须填灵敏度 & 怎么开启橡皮泥画质）</div>
          <p>
            • <strong>为什么必须填自己的灵敏度：</strong>R5 启用「橡皮泥 / 简洁低光影画质」的原理，是把画质命令写进默认键鼠配置 <code>config_default_pc.cfg</code>，再通过游戏内重置键鼠重新加载。由于重置键鼠会同步覆盖你的灵敏度与按键，所以必须先在这里填入<strong>你自己的鼠标灵敏度</strong>（并把官服键位粘贴进该文件），否则一按重置手感就全乱了。
          </p>
          <p>
            • <strong>进社区服如何启用橡皮泥画质：</strong>进入 R5 社区服后，打开游戏内<strong>「设置 → 鼠标/键盘」</strong>并点击<strong>「重置键鼠设置（恢复默认）」</strong>即可立即生效低光影橡皮泥画质。
            <strong className="text-[var(--warning)]"> 注意：是重置「键鼠设置」，不是重置「画面/视频设置」！</strong>
          </p>
        </div>
        <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-[var(--text-primary)]">自动检测并一键写入 R5 社区服（零碰官服）</div>
              <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                首次写入会自动备份为 <code>config_default_pc.cfg.bak</code>，并只读从官服 <code>settings.cfg</code> 搬运键位与灵敏度。
              </div>
            </div>
            <button
              type="button"
              onClick={() => void runScan()}
              disabled={scanning}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
            >
              <RefreshCw size={12} className={scanning ? 'animate-spin' : ''} />
              {scanning ? '扫描中…' : '重新扫描本机 R5'}
            </button>
          </div>

          {scanResult && scanResult.installs.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedCfgPath}
                onChange={(e) => setSelectedCfgPath(e.target.value)}
                aria-label="选择 R5 安装目录"
                className="min-w-[260px] flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 font-mono text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              >
                {scanResult.installs.map((inst) => (
                  <option key={inst.cfgPath} value={inst.cfgPath}>
                    {inst.label} {inst.hasBackup ? '（已备份）' : ''}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <input
              type="text"
              value={selectedCfgPath}
              onChange={(e) => setSelectedCfgPath(e.target.value)}
              placeholder="未自动扫到，可手动粘贴 E:\R5Reloaded\R5R Library\LIVE\cfg\config_default_pc.cfg"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 font-mono text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={copyOfficialBinds}
                  onChange={(e) => setCopyOfficialBinds(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[var(--accent)]"
                />
                同步只读搬运官服键位
                {scanResult?.officialBindCount ? (
                  <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                    （检测到 {scanResult.officialBindCount} 条{scanResult.officialSensitivity ? ` · 灵敏度 ${scanResult.officialSensitivity}` : ''}）
                  </span>
                ) : null}
              </label>

              <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={copyOfficialFeel}
                  onChange={(e) => setCopyOfficialFeel(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[var(--accent)]"
                />
                同步官服 FOV 与倍镜灵敏度
                {(scanResult?.officialFovScale || (scanResult?.officialAdsCount ?? 0) > 0) ? (
                  <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                    （{[
                      scanResult?.officialFovScale ? `FOV ${scanResult.officialFovScale}` : '',
                      (scanResult?.officialAdsCount ?? 0) > 0 ? `${scanResult?.officialAdsCount} 档倍镜` : '',
                    ].filter(Boolean).join(' · ')}）
                  </span>
                ) : null}
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedInstall?.hasBackup && (
                <button
                  type="button"
                  disabled={writing}
                  onClick={() => void handleRestoreR5()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
                >
                  <RotateCcw size={13} /> 还原备份
                </button>
              )}
              <button
                type="button"
                disabled={writing || invalid || !selectedCfgPath.trim()}
                onClick={() => void handleWriteR5()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90 disabled:opacity-55"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Sparkles size={13} />
                {writing ? '写入中…' : '一键备份并写入 R5'}
              </button>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="mr-auto flex flex-wrap items-center gap-2">鼠标灵敏度
            <input className={field + ' w-40'} inputMode="decimal" placeholder="填入你的游戏内灵敏度" value={sensitivity}
              aria-invalid={invalid} onChange={e => setSensitivity(e.target.value)} />
          </label>
          <button className={action} disabled={invalid} onClick={() => copy(snippet)}><Copy size={15} />复制片段</button>
          <button className={action} disabled={invalid} onClick={() => downloadSnippet(snippet)}><Download size={15} />下载 .cfg</button>
        </div>
        {invalid && <p role="alert" className="text-[var(--warning)]">请输入整数或小数，留空可保留占位符。</p>}
        <pre className={preview}><code>{snippet}</code></pre>
        <ol className="list-decimal space-y-2 pl-5 break-words">
          <li>在 R5 启动器的右键菜单或设置中选择 Open Directory → 找到 <code>config_default_pc.cfg</code>。只编辑 R5 目录下的文件。</li>
          <li>在上方填入自己的鼠标灵敏度（替换片段中的「你的灵敏度」），并从官服 <code className="break-all">{String.raw`Saved Games\Respawn\Apex\local\settings.cfg`}</code> 复制键位绑定，粘贴到 R5 文件中注释标明的位置。请勿修改官服文件。</li>
          <li>进入 R5 社区服（及每回合/换图后若画质恢复默认）时，打开游戏设置 → <strong>鼠标/键盘</strong> → 点击<strong>重置键鼠设置</strong>（注意不是画面设置）即可重新加载 <code>config_default_pc.cfg</code> 并启用橡皮泥画质。</li>
        </ol>
        <p className="text-[var(--text-muted)]">Rn422 更推荐键鼠玩家使用低光影配置。[3]</p>
      </section>

      <section className={panel}>
        <h2 className={heading}><HelpCircle size={18} />R5 进服速查与常见报错排坑</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4 text-xs leading-relaxed">
            <div className="font-semibold text-[var(--text-primary)]">1. 独立英文目录 + EA App 准备</div>
            <p>把 R5Reloaded 装在<strong>纯英文路径</strong>的独立文件夹（切勿覆盖官服），后台挂着 EA App 即可启动；切回官服前务必先彻底退出 R5 客户端，避免与 EA Javelin 冲突。</p>
            <div className="pt-1 flex flex-wrap gap-2">
              <a {...external} href={R5_DOWNLOAD_URL} className="inline-flex items-center gap-1 rounded-xl bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-text)] hover:brightness-95">
                <Download size={12} /> 官网下载
              </a>
              <a {...external} href={R5_REFERENCES[1].url} className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent-text)]">
                B站安装视频 [2] <ExternalLink size={12} />
              </a>
            </div>
          </div>

          <div className="space-y-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4 text-xs leading-relaxed">
            <div className="font-semibold text-[var(--text-primary)]">2. 官服键位无损搬运到 R5（全自动）</div>
            <p>自动只读读取官服 <code>settings.cfg</code> 中的 <code>bind_US_standard</code> 按键行并合并到 R5 的 <code>config_default_pc.cfg</code>（自动备份 <code>.bak</code>，绝不覆盖灵敏度/画质等其他设置）。</p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={writing || !selectedCfgPath.trim()}
                onClick={() => void handleSyncOfficialBindsOnly()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-semibold shadow-sm transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-55"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Sparkles size={12} />
                {writing ? '搬运中…' : `一键自动搬运官服键位${scanResult?.officialBindCount ? `（${scanResult.officialBindCount} 条）` : ''}`}
              </button>
              <button
                type="button"
                onClick={() => copy(String.raw`%USERPROFILE%\Saved Games\Respawn\Apex\local\settings.cfg`)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <Copy size={12} /> 复制路径备用
              </button>
            </div>
          </div>

          <div className="space-y-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4 text-xs leading-relaxed">
            <div className="font-semibold text-[var(--text-primary)]">3. 4:3 黑边 / 窗口化 / 橡皮泥没生效</div>
            <p>黑边或窗口模式直接按 <code>Alt + Enter</code> 切全屏，并确认启动项已勾选 <code>+mat_letterbox_aspect_threshold 0</code>；橡皮泥画质未生效或切图还原时，去<strong>设置 → 鼠标/键盘</strong>点<strong>重置键鼠设置</strong>（不是画面设置）。</p>
          </div>

          <div className="space-y-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4 text-xs leading-relaxed">
            <div className="font-semibold text-[var(--text-primary)]">4. 下载慢 / 进服连不上 / 闪退</div>
            <p>启动器拉本体慢或进服超时，可在加速器搜索 <strong>R5Reloaded / Apex 社区服</strong> 节点，或切换直连重试；如闪退先检查安装路径是否含中文、并在启动器内校验文件完整性。</p>
          </div>
        </div>
      </section>

      <section className={panel}>
        <h2 className={heading}><BookOpen size={18} />参考资料</h2>
        <ol className="space-y-2">
          {R5_REFERENCES.map(({ label, url }, i) => (
            <li key={url}>
              <a {...external} href={url} className="text-[var(--accent-text)] hover:underline">
                [{i + 1}] {label} <ExternalLink className="inline" size={14} />
              </a>
            </li>
          ))}
        </ol>
      </section>

      <ConfirmActionModal
        open={Boolean(conflictLaunchPath)}
        title="检测到官服 Apex 正在运行"
        description="强烈建议先完全退出官服后再启动 R5Reloaded，避免与 EA Javelin 反作弊冲突。"
        warning="同时运行第三方社区客户端与官服存在反作弊误判或拦截风险。"
        changes={['将启动 R5Reloaded 独立客户端（不会修改官服文件）']}
        backupNote="建议先关闭 r5apex_dx12.exe，再重新点击「一键打开 R5 启动器」。"
        confirmLabel="已知晓风险，仍要启动"
        loading={launching}
        onCancel={() => setConflictLaunchPath(null)}
        onConfirm={() => {
          const lp = conflictLaunchPath;
          setConflictLaunchPath(null);
          if (lp) void doLaunchR5(lp);
        }}
      />
    </div>
  );
}
