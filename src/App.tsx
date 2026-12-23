import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Sidebar, NavTab } from './components/Sidebar';
import { LiquidGlassDock } from './components/LiquidGlassDock';
import { SettingsModal } from './components/SettingsModal';
import { ConfirmActionModal } from './components/ConfirmActionModal';
import { ChangelogModal, ChangelogEntry } from './components/ChangelogModal';
import rawChangelog from '../presets/changelog.json';
import { APP_VERSION, buildChannelEndpoints } from './config/endpoints';
import { InGameManualChecklist } from './components/InGameManualChecklist';
import { ToastContainer, ToastItem } from './components/ui/Toast';
import { VideoConfigPage } from './pages/VideoConfigPage';
import { LaunchOptionsPage } from './pages/LaunchOptionsPage';

const KeybindsPage = lazy(() => import('./pages/KeybindsPage').then((m) => ({ default: m.KeybindsPage })));
const ProDatabasePage = lazy(() => import('./pages/ProDatabasePage').then((m) => ({ default: m.ProDatabasePage })));
const MatchesPage = lazy(() => import('./pages/MatchesPage').then((m) => ({ default: m.MatchesPage })));
const NewsMetaPage = lazy(() => import('./pages/NewsMetaPage').then((m) => ({ default: m.NewsMetaPage })));
const R5CommunityPage = lazy(() => import('./pages/R5CommunityPage').then((m) => ({ default: m.R5CommunityPage })));
const MapServerPage = lazy(() => import('./pages/MapServerPage').then((m) => ({ default: m.MapServerPage })));
const StatsTrackerPage = lazy(() => import('./pages/StatsTrackerPage').then((m) => ({ default: m.StatsTrackerPage })));
const NvidiaPage = lazy(() => import('./pages/NvidiaPage').then((m) => ({ default: m.NvidiaPage })));
const SystemTweaksPage = lazy(() => import('./pages/SystemTweaksPage').then((m) => ({ default: m.SystemTweaksPage })));
import { useTheme } from './hooks/useTheme';
import {
  AppSettings,
  AppUpdateInfo,
  RemotePresetInfo,
  bridge,
  loadCachedHotJson,
  isValidChangelog,
  loadLastDbRefreshAt,
  loadSettings,
  saveLastDbRefreshAt,
  saveSettings,
} from './lib/tauriBridge';
import { generateNipXml } from './data/nvidiaPresets';
import {
  getPlayerSwitchPlan,
  PlayerPresetProfile,
  loadActivePlayerId,
  loadAllPlayerPresets,
  loadCustomPlayerPresets,
  saveActivePlayerId,
  saveCustomPlayerPresets,
} from './data/playerPresets';

export function App() {
  const { mode: themeMode, setMode: setThemeMode, resolved: resolvedTheme, cycleQuick, accent, setAccent } = useTheme();
  const [activeTab, setActiveTab] = useState<NavTab>('video');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [changelogEntries, setChangelogEntries] = useState<ChangelogEntry[]>(() =>
    loadCachedHotJson<ChangelogEntry[]>('changelog', rawChangelog as ChangelogEntry[], isValidChangelog),
  );

  useEffect(() => {
    const key = 'apex-studio-last-seen-version';
    const seen = localStorage.getItem(key);
    if (seen !== APP_VERSION) {
      setChangelogOpen(true);
      localStorage.setItem(key, APP_VERSION);
    }
  }, []);
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null);
  const [remotePreset, setRemotePreset] = useState<RemotePresetInfo | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [applyingVisuals, setApplyingVisuals] = useState(false);
  const [applyingKeybinds, setApplyingKeybinds] = useState(false);
  const [confirmKind, setConfirmKind] = useState<'visuals' | 'keybinds' | null>(null);
  const [visualSyncVersion, setVisualSyncVersion] = useState(0);
  const [keybindSyncVersion, setKeybindSyncVersion] = useState(0);
  const [playerPresets, setPlayerPresets] = useState<PlayerPresetProfile[]>(() => loadAllPlayerPresets());
  const [activePlayerId, setActivePlayerId] = useState<string>(() => loadActivePlayerId());
  const [dbRefreshVersion, setDbRefreshVersion] = useState(0);
  const [lastDbRefreshAt, setLastDbRefreshAt] = useState<number>(() => loadLastDbRefreshAt());
  const [refreshingAllDb, setRefreshingAllDb] = useState(false);
  const [gameRunning, setGameRunning] = useState(false);
  const [manualGameMode, setManualGameMode] = useState(false);
  const [pendingPlayerJump, setPendingPlayerJump] = useState<string | null>(null);
  const isGameMode = gameRunning || manualGameMode;

  useEffect(() => {
    document.documentElement.classList.toggle('game-mode', isGameMode);
  }, [isGameMode]);

  useEffect(() => {
    const check = () => {
      bridge.getGameProcessStatus().then((s) => setGameRunning(s.running)).catch(() => {});
    };
    check();
    const timer = window.setInterval(check, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const selected = playerPresets.find((p) => p.id === activePlayerId);
  const activePlayer = selected ?? playerPresets[0];
  const plan = getPlayerSwitchPlan(selected);
  const { shortName, available, missing, entries, backups } = plan;
  const visuals = confirmKind === 'visuals';
  const empty = visuals ? !available.length : !entries.length;

  const pushToast = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const handleRefreshAllDb = useCallback(
    async (silent = false) => {
      setRefreshingAllDb(true);
      try {
        const [presetInfo, streamersRes, wikiRes] = await Promise.all([
          bridge.checkRemoteNonamePreset(settings.presetSyncUrl),
          bridge.syncStreamersRemote(settings.streamersSyncUrl),
          bridge.syncLiquipediaRemote(settings.liquipediaSyncUrl),
        ]);
        setRemotePreset(presetInfo);
        const now = Date.now();
        if (streamersRes.updated || wikiRes.updated || !silent) {
          if (streamersRes.updated) {
            setPlayerPresets(loadAllPlayerPresets());
          }
          if (wikiRes.updated) {
            setDbRefreshVersion((v) => v + 1);
          }
          if (streamersRes.updated || wikiRes.updated) {
            saveLastDbRefreshAt(now);
            setLastDbRefreshAt(now);
          }
        }
        if (!silent) {
          if (streamersRes.updated || wikiRes.updated) {
            pushToast(
              `选手库已刷新：${streamersRes.updated ? `主播 ${streamersRes.total} 位` : ''}${streamersRes.updated && wikiRes.updated ? ' · ' : ''}${wikiRes.updated ? `百科 ${wikiRes.total} 位` : ''}`,
              'success',
            );
          } else {
            pushToast(
              `远程全量端口暂未连接（待绑定真实仓库后生效）；百科选手可点开详情页「实时刷新百科」直连更新。`,
              'info',
            );
          }
        }
      } finally {
        setRefreshingAllDb(false);
      }
    },
    [settings.presetSyncUrl, settings.streamersSyncUrl, settings.liquipediaSyncUrl, pushToast],
  );

  useEffect(() => {
    if (settings.autoCheckUpdatesOnLaunch) {
      bridge.checkRemoteNonamePreset(settings.presetSyncUrl).then(setRemotePreset).catch(() => {});
      bridge.checkAppUpdate(settings.appUpdateUrl).then(setAppUpdate).catch(() => {});
      const endpoints = buildChannelEndpoints(settings.updateChannel, settings.workerUrl);
      bridge
        .fetchHotJson<ChangelogEntry[]>(
          endpoints.changelogUrl,
          'changelog',
          isValidChangelog,
          changelogEntries,
        )
        .then((res) => {
          if (res.data) setChangelogEntries(res.data);
        })
        .catch(() => {});
    }
    const intervalMs = settings.autoRefreshIntervalHours * 3600 * 1000;
    if (intervalMs > 0) {
      if (!gameRunning && Date.now() - lastDbRefreshAt >= intervalMs) {
        void handleRefreshAllDb(true);
      }
      const timer = window.setInterval(() => {
        if (!document.documentElement.classList.contains('game-mode') && Date.now() - loadLastDbRefreshAt() >= intervalMs) {
          void handleRefreshAllDb(true);
        }
      }, 60 * 60 * 1000);
      return () => window.clearInterval(timer);
    }
  }, []);

  const handleSaveSettings = (next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  };

  const handleSelectPlayer = (id: string) => {
    setActivePlayerId(id);
    saveActivePlayerId(id);
    const target = playerPresets.find((p) => p.id === id);
    if (target) {
      pushToast(`已切换参考预设：${target.name}（可展开顶部黄色清单查看需游戏内手调项）`, 'info');
    }
  };

  const handleImportPlayerPreset = (profile: PlayerPresetProfile) => {
    const custom = loadCustomPlayerPresets().filter((p) => p.id !== profile.id);
    const nextCustom = [profile, ...custom];
    saveCustomPlayerPresets(nextCustom);
    setPlayerPresets(loadAllPlayerPresets());
    setActivePlayerId(profile.id);
    saveActivePlayerId(profile.id);
  };

  const handleSelectReferenceProfile = (profile: PlayerPresetProfile) => {
    if (profile.id.startsWith('lp_')) {
      handleImportPlayerPreset(profile);
      return;
    }
    setActivePlayerId(profile.id);
    saveActivePlayerId(profile.id);
  };

  const executeApplyVisuals = async () => {
    setApplyingVisuals(true);
    const done: string[] = [];
    const notes: string[] = [];
    const { video, resolution, launch, scale, nvidia } = plan;
    if (video || resolution) {
      try {
        const current = await bridge.backupVideoConfigNow(`一键切换「${shortName}」前自动备份`);
        const config = { ...video?.config };
        // Shared presets contain their own dimensions. Never inherit those.
        delete config['setting.defaultres'];
        delete config['setting.defaultresheight'];
        if (resolution) {
          config['setting.defaultres'] = resolution[1];
          config['setting.defaultresheight'] = resolution[2];
        }
        await bridge.applyVideoConfig({ ...current.config, ...config }, true, true);
        done.push('videoconfig.txt（已按日期备份并锁定只读）');
      } catch {
        notes.push('videoconfig.txt 写入失败');
      }
    }

    if (launch) {
      try {
        const steamRes = await bridge.listSteamAccounts();
        const account = steamRes.accounts[0];
        if (!account) throw new Error('未找到 Steam 账号');
        const keep = account.launchOptions.match(/(?:^|\s)(?:\+cl_fovScale|-(?:w|width|h|height))\s+(?:"[^"]+"|\S+)/gi)
          ?.filter(flag => /cl_fovScale/i.test(flag) ? !scale : !resolution) ?? [];
        await bridge.applySteamLaunchOptions(account.steamId3, [launch, ...keep].join(' '), false);
        done.push('Steam 启动项（已自动备份 localconfig.vdf）');
      } catch {
        notes.push('Steam 启动项未写入');
      }
    }

    if (nvidia) {
      try {
        await bridge.applyNvidiaPreset('noname', generateNipXml('noname'));
        done.push('N 卡 14 项');
      } catch {
        notes.push('N 卡需导出 .nip 手动导入');
      }
    }

    setVisualSyncVersion((v) => v + 1);
    setApplyingVisuals(false);
    setConfirmKind(null);

    if (done.length > 0) {
      pushToast(
        `已切换「${activePlayer.name}」画面设置：${done.join(' / ')}${notes.length ? `（${notes.join('，')}）` : ''}`,
        notes.length ? 'info' : 'success'
      );
    } else {
      pushToast(`切换失败：${notes.join('，')}`, 'warning');
    }
  };

  const executeApplyKeybinds = async () => {
    if (!entries.length) return;
    setApplyingKeybinds(true);
    try {
      await bridge.backupKeybindsNow(`一键切换${shortName}键位前自动备份`);
      await bridge.applyKeybinds(entries);
      setKeybindSyncVersion((v) => v + 1);
      setConfirmKind(null);
      pushToast(`已按日期自动备份原键位，并应用${shortName}键位（settings.cfg）`, 'success');
    } catch (e) {
      pushToast(`切换键位失败：${String(e)}`, 'warning');
    } finally {
      setApplyingKeybinds(false);
    }
  };

  return (
    <div className="gemini-ambient flex h-screen w-screen overflow-hidden">
      <Sidebar
        active={activeTab}
        onSelect={setActiveTab}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenChangelog={() => setChangelogOpen(true)}
        playerPresets={playerPresets}
        plan={plan}
        activePlayerId={activePlayerId}
        onSelectPlayer={handleSelectPlayer}
        onApplyVisuals={() => setConfirmKind('visuals')}
        applyingVisuals={applyingVisuals}
        onApplyKeybinds={() => setConfirmKind('keybinds')}
        applyingKeybinds={applyingKeybinds}
        resolvedTheme={resolvedTheme}
        themeMode={themeMode}
        onToggleTheme={cycleQuick}
        hasPresetUpdate={Boolean(remotePreset?.hasUpdate || appUpdate?.hasUpdate)}
      />

      <main className="flex-1 overflow-y-auto px-5 py-7 pb-28 lg:px-10 lg:py-8 lg:pb-28">
        <div className="mx-auto max-w-5xl space-y-6">
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-2 text-[11.5px]"
            style={{
              backgroundColor: 'var(--warning-soft)',
              borderColor: 'rgba(245, 158, 11, 0.25)',
              color: 'var(--warning)',
            }}
          >
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-current/15 px-2 py-0.5 font-mono text-[10px] font-semibold">
                BETA
              </span>
              <span>
                当前为 <strong>v{APP_VERSION}-beta 测试版</strong>，界面与参数持续打磨中。每次修改游戏文件前均会弹出确认并按日期自动备份。
              </span>
            </div>
            <button
              type="button"
              onClick={() => setManualGameMode((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium transition-colors"
              style={{
                borderColor: isGameMode ? 'var(--success)' : 'var(--border-subtle)',
                backgroundColor: isGameMode ? 'var(--success-soft)' : 'var(--bg-card)',
                color: isGameMode ? 'var(--success)' : 'var(--text-secondary)',
              }}
              title="开启后关闭毛玻璃模糊与背景光晕，将打游戏时的 GPU/帧数影响降到最低"
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: isGameMode ? 'var(--success)' : 'var(--text-muted)' }}
              />
              {gameRunning ? '游戏运行中 · 低占用省帧' : manualGameMode ? '低占用省帧已开' : '省帧模式（游戏自动开）'}
            </button>
          </div>
          {(activeTab === 'video' || activeTab === 'launch' || activeTab === 'keybinds' || activeTab === 'nvidia') && (
            <InGameManualChecklist profile={activePlayer} onToast={pushToast} />
          )}
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              <Suspense
                fallback={
                  <div className="gemini-surface flex h-48 items-center justify-center rounded-3xl text-xs" style={{ color: 'var(--text-muted)' }}>
                    正在加载模块…
                  </div>
                }
              >
                {activeTab === 'video' && <VideoConfigPage syncVersion={visualSyncVersion} onToast={pushToast} />}
                {activeTab === 'launch' && <LaunchOptionsPage syncVersion={visualSyncVersion} onToast={pushToast} />}
                {activeTab === 'keybinds' && <KeybindsPage syncVersion={keybindSyncVersion} onToast={pushToast} />}
                {activeTab === 'prodb' && (
                  <ProDatabasePage
                    activePlayerId={activePlayer.id}
                    customStreamers={playerPresets}
                    settings={settings}
                    dbRefreshVersion={dbRefreshVersion}
                    lastDbRefreshAt={lastDbRefreshAt}
                    onRefreshAllDb={() => handleRefreshAllDb(false)}
                    refreshingAllDb={refreshingAllDb}
                    onPlayerDbMutated={() => setDbRefreshVersion((v) => v + 1)}
                    onSelectAsReference={handleSelectReferenceProfile}
                    onToast={pushToast}
                    initialPlayerJump={pendingPlayerJump}
                    onConsumeInitialPlayer={() => setPendingPlayerJump(null)}
                  />
                )}
                {activeTab === 'matches' && (
                  <MatchesPage
                    onOpenPlayerProfile={(name) => {
                      setPendingPlayerJump(name);
                      setActiveTab('prodb');
                    }}
                  />
                )}
                {activeTab === 'news' && <NewsMetaPage settings={settings} onToast={pushToast} />}
                {activeTab === 'maps' && <MapServerPage settings={settings} onToast={pushToast} />}
                {activeTab === 'r5' && <R5CommunityPage onToast={pushToast} />}
                {activeTab === 'stats' && (
                  <StatsTrackerPage accent={accent} settings={settings} resolvedTheme={resolvedTheme} onToast={pushToast} />
                )}
                {activeTab === 'nvidia' && <NvidiaPage syncVersion={visualSyncVersion} onToast={pushToast} />}
                {activeTab === 'system' && <SystemTweaksPage onToast={pushToast} />}
              </Suspense>
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      <LiquidGlassDock
        active={activeTab}
        onSelect={setActiveTab}
        resolvedTheme={resolvedTheme}
        onToggleTheme={cycleQuick}
        onOpenSettings={() => setSettingsOpen(true)}
        hasUpdate={Boolean(remotePreset?.hasUpdate || appUpdate?.hasUpdate)}
      />

      <SettingsModal
        accent={accent}
        onChangeAccent={setAccent}
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        themeMode={themeMode}
        onChangeThemeMode={setThemeMode}
        settings={settings}
        onSaveSettings={handleSaveSettings}
        onToast={pushToast}
        appUpdate={appUpdate}
        onAppUpdateChange={setAppUpdate}
        remotePreset={remotePreset}
        onRemotePresetChange={setRemotePreset}
        activePlayer={activePlayer}
        onImportPlayerPreset={handleImportPlayerPreset}
      />

      <ConfirmActionModal
        open={confirmKind !== null}
        title={empty
          ? `${shortName} 的${visuals ? '画面' : '键位'}配置缺失（尚未收录）`
          : `确认一键切换「${shortName}」${visuals ? '画面设置' : '键位'}？`}
        description={empty ? '未修改任何设置，也未写入文件。' : '请核对以下内容，确认后才会写入。'}
        warning={[
          visuals && missing.length
            ? `缺失项：${missing.join('、')}${empty ? '。' : '。将跳过这些项并保留当前设置。'}`
            : empty ? '缺失项：键位预设。settings.cfg 保持不变。' : null,
          plan.freshnessWarning && `时间提示：${plan.freshnessWarning}`,
        ].filter(Boolean).join('　')}
        changes={visuals ? available : empty ? [] : [`settings.cfg：应用${shortName}的 ${entries.length} 条键位映射`]}
        backupNote={empty ? '' : !visuals ? '写入前自动按日期备份 settings.cfg，可在键位预设页恢复。'
          : backups.length ? `写入前自动按日期备份：${backups.join('、')}` : '仅应用 N 卡配置，不涉及游戏文件备份。'}
        confirmLabel={empty ? (visuals ? '查看选手资料' : '打开键位预设') : undefined}
        loading={confirmKind === 'visuals' ? applyingVisuals : applyingKeybinds}
        onCancel={() => setConfirmKind(null)}
        onConfirm={() => {
          if (empty) {
            setConfirmKind(null);
            if (visuals) setPendingPlayerJump(activePlayerId);
            setActiveTab(visuals ? 'prodb' : 'keybinds');
          } else if (visuals) {
            void executeApplyVisuals();
          } else if (confirmKind === 'keybinds') {
            void executeApplyKeybinds();
          }
        }}
      />

      <ChangelogModal
        open={changelogOpen}
        onClose={() => setChangelogOpen(false)}
        entries={changelogEntries}
        currentVersion={APP_VERSION}
      />

      <ToastContainer toasts={toasts} />
    </div>
  );
}
