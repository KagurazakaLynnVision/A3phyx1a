import { loadView } from './components/ui/loadView';
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { GlassSurfaceProvider } from './components/liquid-glass/glass-surface';
import { GlassButton } from './components/liquid-glass/glass-button';
import { Sidebar, NavTab } from './components/Sidebar';
import { LiquidGlassDock } from './components/LiquidGlassDock';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OnboardingGuide } from './components/OnboardingGuide';
import { UpdateBanner } from './components/UpdateBanner';
import { TitleBar } from './components/TitleBar';
import { ConfirmActionModal } from './components/ConfirmActionModal';
import type { ChangelogEntry } from './components/ChangelogModal';
import rawChangelog from '../presets/changelog.json';
import { APP_VERSION, buildChannelEndpoints } from './config/endpoints';
import { InGameManualChecklist } from './components/InGameManualChecklist';
import { AppToaster, ToastTone, showToast } from './components/ui/Toast';
import type { GraphicsSection } from './pages/GraphicsHubPage';
import { HomePage } from './pages/HomePage';

const GraphicsHubPage = loadView(async () => (await import('./pages/GraphicsHubPage')).GraphicsHubPage);
const LaunchOptionsPage = loadView(async () => (await import('./pages/LaunchOptionsPage')).LaunchOptionsPage);
const SettingsModal = lazy(() => import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })));
const FeedbackModal = lazy(() => import('./components/FeedbackModal').then((m) => ({ default: m.FeedbackModal })));
const ChangelogModal = lazy(() => import('./components/ChangelogModal').then((m) => ({ default: m.ChangelogModal })));
const CommandPalette = lazy(() => import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette })));

const KeybindsPage = loadView(async () => (await import('./pages/KeybindsPage')).KeybindsPage);
const ProDatabasePage = loadView(async () => (await import('./pages/ProDatabasePage')).ProDatabasePage);
const MatchesPage = loadView(async () => (await import('./pages/MatchesPage')).MatchesPage);
const NewsMetaPage = loadView(async () => (await import('./pages/NewsMetaPage')).NewsMetaPage);
const R5CommunityPage = loadView(async () => (await import('./pages/R5CommunityPage')).R5CommunityPage);
import type { CalcSourcePlayer } from './components/SensitivityCalculator';
import type { MysteryToolTab } from './pages/MysteryToolsPage';
import { initDeathDouyinGlobal } from './lib/deathDouyin';
import { ensureSoundboardListeners } from './lib/eventSoundBoard';
import { getSummarySessionState, subscribeSummarySession } from './lib/summarySession';
import { getBolinSessionState, subscribeBolinSession } from './lib/bolinSession';
import { getAudioElimSessionState, subscribeAudioElimSession } from './lib/audioElimSession';
const MysteryToolsPage = loadView(async () => (await import('./pages/MysteryToolsPage')).MysteryToolsPage);
const MapServerPage = loadView(async () => (await import('./pages/MapServerPage')).MapServerPage);
const StatsTrackerPage = loadView(async () => (await import('./pages/StatsTrackerPage')).StatsTrackerPage);

const SystemTweaksPage = loadView(async () => (await import('./pages/SystemTweaksPage')).SystemTweaksPage);
import { useGlassPreference } from './hooks/useGlassPreference';
import { useTheme } from './hooks/useTheme';
import {
  AppSettings,
  AppUpdateInfo,
  RecoveryReport,
  RemotePresetInfo,
  bridge,
  isTauri,
  loadCachedHotJson,
  isValidChangelog,
  loadLastDbRefreshAt,
  loadSettings,
  saveLastDbRefreshAt,
  saveSettings,
  UpdateProgressEvent,
} from './lib/tauriBridge';
import { buildInstallerCandidates, canAutoInstall } from './lib/appUpdate';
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

const VIEW_PRELOADERS: Partial<Record<NavTab, () => Promise<void>>> = {
  video: GraphicsHubPage.preload,
  launch: LaunchOptionsPage.preload,
  keybinds: KeybindsPage.preload,
  prodb: ProDatabasePage.preload,
  matches: MatchesPage.preload,
  news: NewsMetaPage.preload,
  r5: R5CommunityPage.preload,
  tools: MysteryToolsPage.preload,
  warmup: MysteryToolsPage.preload,
  maps: MapServerPage.preload,
  stats: StatsTrackerPage.preload,
  system: SystemTweaksPage.preload,
};

function preloadTab(tab: NavTab) {
  void VIEW_PRELOADERS[tab]?.();
}

export function App() {
  const { mode: themeMode, setMode: setThemeMode, resolved: resolvedTheme, cycleQuick, accent, setAccent } = useTheme();
  const [section, setSection] = useState<GraphicsSection>('cfg');
  const [toolSection, setToolSection] = useState<MysteryToolTab>('heirloom');
  const [calcSource, setCalcSource] = useState<CalcSourcePlayer | null>(null);
  const [navHistory, setNavHistory] = useState<{ stack: NavTab[]; idx: number }>({ stack: ['home'], idx: 0 });
  const activeTab = navHistory.stack[navHistory.idx];

  function navigate(tab: NavTab | 'nvidia') {
    if (tab === 'nvidia') setSection('nvidia');
    if (tab === 'warmup') setToolSection('schulte');
    const next = tab === 'nvidia' ? 'video' : tab === 'warmup' ? 'tools' : tab;
    setNavHistory((prev) => {
      if (prev.stack[prev.idx] === next) return prev;
      const stack = prev.stack.slice(0, prev.idx + 1).concat(next).slice(-30);
      return { stack, idx: stack.length - 1 };
    });
  }

  const [showGuide, setShowGuide] = useState(() => {
    try { return localStorage.getItem('apex-studio-onboarding-v1') !== 'hidden'; }
    catch { return true; }
  });
  const dismissGuide = () => {
    setShowGuide(false);
    try { localStorage.setItem('apex-studio-onboarding-v1', 'hidden'); }
    catch { /* ignore storage errors */ }
  };
  const [betaBannerDismissed, setBetaBannerDismissed] = useState(() => {
    try { return localStorage.getItem('apex-studio-beta-banner-v1') === 'hidden'; }
    catch { return false; }
  });
  const dismissBetaBanner = () => {
    setBetaBannerDismissed(true);
    try { localStorage.setItem('apex-studio-beta-banner-v1', 'hidden'); }
    catch { /* ignore storage errors */ }
  };
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [changelogEntries, setChangelogEntries] = useState<ChangelogEntry[]>(() =>
    loadCachedHotJson<ChangelogEntry[]>('changelog', rawChangelog as ChangelogEntry[], isValidChangelog),
  );

  useEffect(() => {
    const key = 'apex-studio-last-seen-version';
    try {
      const seen = localStorage.getItem(key);
      if (seen !== APP_VERSION) {
        setChangelogOpen(true);
        localStorage.setItem(key, APP_VERSION);
      }
    } catch {
      /* ignore restricted storage */
    }
  }, []);
  const updateEpoch = useRef(0);
  const installing = useRef(false);
  const installWorker = useRef('');
  const mainRef = useRef<HTMLElement>(null);
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const [restoreReport, setRestoreReport] = useState<RecoveryReport | null>(null);
  const [restoreBannerDismissed, setRestoreBannerDismissed] = useState(false);
  const [checkingAppUpdate, setCheckingAppUpdate] = useState(false);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [windowMaximized, setWindowMaximized] = useState(false);

  const useRoundedFrame = isTauri() && settings.transparentRoundedCorners !== false;

  useEffect(() => {
    if (useRoundedFrame) {
      document.documentElement.classList.add('tauri-frameless');
      return () => document.documentElement.classList.remove('tauri-frameless');
    }
    document.documentElement.classList.remove('tauri-frameless');
  }, [useRoundedFrame]);
  const [remotePreset, setRemotePreset] = useState<RemotePresetInfo | null>(null);
  const [applyingVisuals, setApplyingVisuals] = useState(false);
  const [confirmVisuals, setConfirmVisuals] = useState(false);
  const [visualSyncVersion, setVisualSyncVersion] = useState(0);
  const [playerPresets, setPlayerPresets] = useState<PlayerPresetProfile[]>(() => loadAllPlayerPresets());
  const [activePlayerId, setActivePlayerId] = useState<string>(() => loadActivePlayerId());
  const [dbRefreshVersion, setDbRefreshVersion] = useState(0);
  const [lastDbRefreshAt, setLastDbRefreshAt] = useState<number>(() => loadLastDbRefreshAt());
  const [refreshingAllDb, setRefreshingAllDb] = useState(false);
  const [gameRunning, setGameRunning] = useState(false);
  const [manualGameMode, setManualGameMode] = useState(false);
  const [ocrActive, setOcrActive] = useState(() => getSummarySessionState().active);
  const [bolinActive, setBolinActive] = useState(() => getBolinSessionState().active);
  const [audioElimActive, setAudioElimActive] = useState(() => getAudioElimSessionState().listening);
  const [pendingPlayerJump, setPendingPlayerJump] = useState<string | null>(null);
  const [sidebarFocusMode, setSidebarFocusMode] = useState(() => {
    try {
      return localStorage.getItem('apex-studio-sidebar-focus-mode') === '1';
    } catch {
      return false;
    }
  });
  const toggleSidebarFocusMode = () => {
    setSidebarFocusMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('apex-studio-sidebar-focus-mode', next ? '1' : '0');
      } catch {
        /* ignore restricted storage */
      }
      return next;
    });
  };
  const isGameMode = gameRunning || manualGameMode;
  const glassMode = useGlassPreference(isGameMode);

  useEffect(() => subscribeSummarySession((s) => setOcrActive(s.active)), []);
  useEffect(() => subscribeBolinSession((s) => setBolinActive(s.active)), []);
  useEffect(() => subscribeAudioElimSession((s) => setAudioElimActive(s.listening)), []);

  useEffect(() => {
    document.documentElement.classList.toggle('game-mode', isGameMode);
  }, [isGameMode]);

  useEffect(() => {
    document.documentElement.dataset.glassMode = glassMode;
  }, [glassMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || settingsOpen || feedbackOpen || changelogOpen || confirmVisuals) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!e.repeat) setPaletteOpen((prev) => !prev);
        return;
      }
      if (paletteOpen || e.defaultPrevented || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const target = e.target;
      if (target instanceof HTMLElement && (target.isContentEditable ||
        target.closest('input, textarea, select, [role="textbox"], [role="combobox"]'))) return;

      e.preventDefault();
      const step = e.key === 'ArrowLeft' ? -1 : 1;
      setNavHistory((prev) => {
        const idx = prev.idx + step;
        return idx < 0 || idx >= prev.stack.length ? prev : { stack: prev.stack, idx };
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, settingsOpen, feedbackOpen, changelogOpen, confirmVisuals]);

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
  const { shortName, available, missing, backups } = plan;
  const empty = !available.length;

  const pushToast = useCallback((message: string, tone: ToastTone = 'info') => {
    showToast(message, tone);
  }, []);

  const handleRefreshAllDb = useCallback(
    async (silent = false) => {
      setRefreshingAllDb(true);
      try {
        const [presetInfo, streamersRes, wikiRes, txRes] = await Promise.all([
          bridge.checkRemoteNonamePreset(settings.presetSyncUrl),
          bridge.syncStreamersRemote(settings.streamersSyncUrl),
          bridge.syncLiquipediaRemote(settings.liquipediaSyncUrl),
          import('./data/algsTransactions').then((m) =>
            m.refreshAlgsTransactionsWithMeta(settings.updateChannel, settings.workerUrl),
          ),
        ]);
        setRemotePreset(presetInfo);
        const now = Date.now();
        if (streamersRes.updated || wikiRes.updated || txRes.updated || !silent) {
          if (streamersRes.updated) {
            setPlayerPresets(loadAllPlayerPresets());
          }
          if (wikiRes.updated || txRes.updated) {
            setDbRefreshVersion((v) => v + 1);
          }
          if (streamersRes.updated || wikiRes.updated || txRes.updated) {
            saveLastDbRefreshAt(now);
            setLastDbRefreshAt(now);
          }
        }
        if (!silent) {
          if (streamersRes.updated || wikiRes.updated || txRes.updated) {
            pushToast(
              `资料库已刷新：${[
                streamersRes.updated ? `主播 ${streamersRes.total} 位` : '',
                wikiRes.updated ? `百科 ${wikiRes.total} 位` : '',
                txRes.updated ? 'ALGS 官方转会已更新' : '',
              ].filter(Boolean).join(' · ')}`,
              'success',
            );
          } else {
            pushToast(
              '当前已是最新资料（网络恢复后会自动增量同步，也可在选手详情页单人实时刷新百科）。',
              'info',
            );
          }
        }
      } finally {
        setRefreshingAllDb(false);
      }
    },
    [settings.presetSyncUrl, settings.streamersSyncUrl, settings.liquipediaSyncUrl, settings.updateChannel, settings.workerUrl, pushToast],
  );

  useEffect(() => {
    if (settings.autoCheckUpdatesOnLaunch) {
      bridge.checkRemoteNonamePreset(settings.presetSyncUrl).then(setRemotePreset).catch(() => {});
      const epoch = ++updateEpoch.current;
      bridge.checkAppUpdate(settings.appUpdateUrl, settings.workerUrl).then((info) => {
        if (epoch === updateEpoch.current) setAppUpdate(info);
      }).catch(() => {});
      import('./data/algsTransactions')
        .then((m) => m.refreshAlgsTransactionsWithMeta(settings.updateChannel, settings.workerUrl))
        .then((res) => {
          if (res.updated) setDbRefreshVersion((v) => v + 1);
        })
        .catch(() => {});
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

  const acceptCheck = (info: AppUpdateInfo | null) => {
    updateEpoch.current++;
    setAppUpdate(info);
    setCheckingAppUpdate(false);
    setUpdateBannerDismissed(false);
  };

  const handleSaveSettings = (next: AppSettings) => {
    if (next.appUpdateUrl !== settings.appUpdateUrl || next.workerUrl !== settings.workerUrl) {
      acceptCheck(null);
    }
    setSettings(next);
    saveSettings(next);
  };

  const handleStartAppUpdate = useCallback(async (info: AppUpdateInfo, workerUrl = settings.workerUrl) => {
    if (installing.current) return;
    if (!canAutoInstall(info)) {
      try {
        await bridge.openExternalUrl(info.downloadUrl);
      } catch (e) {
        pushToast(`打开下载地址失败：${String(e)}`, 'warning');
      }
      return;
    }
    installing.current = true;
    installWorker.current = workerUrl;
    const epoch = ++updateEpoch.current;
    setCheckingAppUpdate(false);
    setAppUpdate(info);
    mainRef.current?.scrollTo({ top: 0 });
    setUpdateBannerDismissed(false);
    setUpdateError(null);
    setUpdateBusy(true);
    setUpdateProgress({ phase: 'connecting', percent: 0, message: '正在连接更新源…' });
    const { primary, fallbacks } = buildInstallerCandidates(
      info.downloadUrl,
      workerUrl,
      info.fallbackUrls ?? [],
    );
    try {
      const msg = await bridge.installAppUpdate(
        primary,
        info.sha256 ?? '',
        (ev) => {
          if (epoch === updateEpoch.current && ev.phase !== 'error') setUpdateProgress(ev);
        },
        fallbacks,
      );
      if (isTauri()) {
        // Native launch succeeded. Keep the UI locked until the scheduled exit.
        try {
          localStorage.setItem('apex-studio-pending-update-version', info.latestVersion);
        } catch {
          /* ignore restricted storage */
        }
      } else {
        installing.current = false;
        setUpdateBusy(false);
      }
      pushToast(msg, 'info');
    } catch (e) {
      updateEpoch.current++;
      installing.current = false;
      setUpdateBusy(false);
      const errMsg = String(e);
      setUpdateError(errMsg);
      pushToast(`自动更新失败：${errMsg}`, 'warning');
    }
  }, [settings.workerUrl, pushToast]);

  const handleCheckAndDownloadUpdate = useCallback(async () => {
    if (installing.current || checkingAppUpdate) return;
    const epoch = ++updateEpoch.current;
    setCheckingAppUpdate(true);
    try {
      const info = await bridge.checkAppUpdate(settings.appUpdateUrl, settings.workerUrl);
      if (epoch !== updateEpoch.current) return;
      setAppUpdate(info);
      setUpdateProgress(null);
      setUpdateError(null);
      if (info.hasUpdate) {
        setUpdateBannerDismissed(false);
        mainRef.current?.scrollTo({ top: 0 });
        if (canAutoInstall(info)) {
          pushToast(`发现新版本 v${info.latestVersion}，正在自动下载并静默更新…`, 'info');
          void handleStartAppUpdate(info);
        } else {
          pushToast(info.downloadUrl ? `发现新版本 v${info.latestVersion}，请点击顶部「前往下载」` : '更新清单未提供下载地址', 'info');
        }
      } else if (info.status === 'up_to_date') {
        pushToast(`当前已是最新版本 v${info.currentVersion}`, 'success');
      } else {
        pushToast(info.error ?? '暂时无法连接到更新源，请稍后重试', 'warning');
      }
    } catch (e) {
      if (epoch === updateEpoch.current) pushToast(`检查更新失败：${String(e)}`, 'warning');
    } finally {
      if (epoch === updateEpoch.current) setCheckingAppUpdate(false);
    }
  }, [settings.appUpdateUrl, settings.workerUrl, checkingAppUpdate, handleStartAppUpdate, pushToast]);

  useEffect(() => {
    initDeathDouyinGlobal();
    ensureSoundboardListeners();
    bridge.getSystemRestoreReport().then((r) => {
      if (r?.hasIssues) setRestoreReport(r);
    }).catch(() => {});
  }, []);

  // Route chunks preload on demand via Sidebar / LiquidGlassDock hover & focus (onPreload).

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
    setConfirmVisuals(false);

    if (done.length > 0) {
      pushToast(
        `已切换「${activePlayer.name}」画面设置：${done.join(' / ')}${notes.length ? `（${notes.join('，')}）` : ''}`,
        notes.length ? 'info' : 'success'
      );
    } else {
      pushToast(`切换失败：${notes.join('，')}`, 'warning');
    }
  };


  return (
    <MotionConfig reducedMotion={isGameMode ? "always" : "user"}>
    <GlassSurfaceProvider surface="hybrid" disabled={glassMode !== 'auto'}>
    <div
      data-glass-mode={glassMode}
      className={`gemini-ambient flex h-screen w-full flex-col overflow-hidden ${
        useRoundedFrame && !windowMaximized
          ? 'rounded-[28px] border border-black/10 dark:border-white/15'
          : ''
      }`}
    >
      <TitleBar onMaximizedChange={setWindowMaximized} />
      <div className="app-shell relative isolate flex min-h-0 flex-1 overflow-hidden">
      <Sidebar
        active={activeTab}
        focusMode={sidebarFocusMode}
        onToggleFocusMode={toggleSidebarFocusMode}
        onSelect={navigate}
        onPreload={preloadTab}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenChangelog={() => setChangelogOpen(true)}
        onOpenGuide={() => setShowGuide(true)}
        onOpenFeedback={() => setFeedbackOpen(true)}
        onOpenCommandPalette={() => setPaletteOpen(true)}
        onCheckAndDownloadUpdate={() => void handleCheckAndDownloadUpdate()}
        checkingAppUpdate={checkingAppUpdate}
        latestAvailableVersion={appUpdate?.hasUpdate ? appUpdate.latestVersion : null}
        playerPresets={playerPresets}
        plan={plan}
        activePlayerId={activePlayerId}
        onSelectPlayer={handleSelectPlayer}
        onApplyVisuals={() => setConfirmVisuals(true)}
        applyingVisuals={applyingVisuals}
        resolvedTheme={resolvedTheme}
        themeMode={themeMode}
        onToggleTheme={cycleQuick}
        hasPresetUpdate={Boolean(remotePreset?.hasUpdate || appUpdate?.hasUpdate)}
      />

      <main
        ref={mainRef}
        className="app-scroll relative min-w-0 w-full flex-1 overflow-y-auto px-5 py-7 pb-28 lg:pr-10 lg:py-8 lg:pb-28"
      >
        <div className="mx-auto max-w-5xl space-y-6">
          <div
            className={
              betaBannerDismissed
                ? 'flex flex-wrap items-center justify-end gap-2 text-[11.5px]'
                : 'gemini-surface flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5 text-[11.5px]'
            }
            style={{
              borderColor: betaBannerDismissed ? undefined : 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            {!betaBannerDismissed && (
              <div className="flex items-center gap-2">
                <span
                  className="type-label shrink-0 rounded-full px-2 py-0.5 font-mono font-semibold"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--text-primary)' }}
                >
                  BETA
                </span>
                <span className="reading-width type-caption">
                  测试版 · 本软件免费开源，请勿付费购买
                </span>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {bolinActive && (
                <GlassButton
                  onClick={() => {
                    setToolSection('bolin');
                    navigate('tools');
                  }}
                  className="min-h-[28px] rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors"
                  style={{
                    borderColor: 'rgba(239,68,68,0.55)',
                    backgroundColor: 'rgba(239,68,68,0.12)',
                    color: '#ef4444',
                  }}
                  title="bolin之声 正在后台运行（切页不中断），点击返回控制或急停"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                  bolin之声 运行中
                </GlassButton>
              )}
              {audioElimActive && (
                <GlassButton
                  onClick={() => navigate('stats')}
                  className="min-h-[28px] rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors"
                  style={{
                    borderColor: 'var(--accent)',
                    backgroundColor: 'var(--accent-soft)',
                    color: 'var(--accent-text)',
                  }}
                  title="全队阵亡音效锚点正在后台监听（切页不中断），点击前往战绩与追分管理"
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: 'var(--accent)' }} />
                  灭队音效锚点监听中
                </GlassButton>
              )}
              {ocrActive && (
                <GlassButton
                  onClick={() => navigate('stats')}
                  className="min-h-[28px] rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors"
                  style={{
                    borderColor: 'var(--success)',
                    backgroundColor: 'var(--success-soft)',
                    color: 'var(--success)',
                  }}
                  title="全语言 OCR 哨兵正在后台运行（切页不中断），点击前往战绩与追分管理"
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: 'var(--success)' }} />
                  OCR 哨兵运行中
                </GlassButton>
              )}
              <GlassButton
                onClick={() => setManualGameMode((v) => !v)}
                className="min-h-[28px] rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors"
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
              </GlassButton>
              {!betaBannerDismissed && (
                <button
                  type="button"
                  onClick={dismissBetaBanner}
                  className="min-h-[28px] rounded-full px-2 py-1 text-[11px] transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                  title="收起测试版声明横幅"
                >
                  收起
                </button>
              )}
            </div>
          </div>
          {restoreReport?.hasIssues && !restoreBannerDismissed && (
            <div
              role="alert"
              className="gemini-surface rounded-2xl border px-4 py-3 text-xs space-y-2"
              style={{
                borderColor: 'rgba(245, 158, 11, 0.45)',
                backgroundColor: 'rgba(245, 158, 11, 0.08)',
                color: 'var(--text-primary)',
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="font-semibold" style={{ color: '#f59e0b' }}>
                  {restoreReport.corruptedStateError
                    ? '系统还原记录文件已损坏（已保留原文件，未覆盖）'
                    : `启动自动还原有 ${restoreReport.remainingCount} 项未完成（已保留记录，请按指引手动还原）`}
                </div>
                <button
                  type="button"
                  onClick={() => setRestoreBannerDismissed(true)}
                  className="shrink-0 rounded-full px-2 py-0.5 text-[11px] hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  关闭
                </button>
              </div>
              {restoreReport.corruptedStateError && (
                <p className="whitespace-pre-line text-[11.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {restoreReport.corruptedStateError}
                </p>
              )}
              {restoreReport.failures.length > 0 && (
                <ul className="list-disc pl-4 space-y-1 text-[11.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {restoreReport.failures.map((f, idx) => (
                    <li key={`${f.kind}-${f.target}-${idx}`}>
                      <span className="font-medium" style={{ color: 'var(--text-primary)' }}>{f.target}</span>：{f.reason}。{f.manualSteps}
                    </li>
                  ))}
                </ul>
              )}
              {restoreReport.stateFilePath && (
                <p className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  记录文件：{restoreReport.stateFilePath}
                </p>
              )}
            </div>
          )}
          {appUpdate?.hasUpdate && !updateBannerDismissed && (
            <UpdateBanner
              update={appUpdate}
              busy={updateBusy}
              progress={updateProgress}
              error={updateError}
              onStartUpdate={(info) => void handleStartAppUpdate(info, updateError ? installWorker.current : settings.workerUrl)}
              onDismiss={() => setUpdateBannerDismissed(true)}
            />
          )}
          {showGuide && activeTab !== 'home' && (
            <OnboardingGuide onNavigate={navigate} onDismiss={dismissGuide} />
          )}
          {(activeTab === 'video' || activeTab === 'launch' || activeTab === 'keybinds') && (
            <InGameManualChecklist profile={activePlayer} onToast={pushToast} />
          )}
          <ErrorBoundary resetKey={activeTab} onGoHome={() => navigate('home')}>
          <div key={activeTab} className="page-view">
            {activeTab === 'home' && <HomePage onNavigate={navigate} onPreload={preloadTab} />}
            {activeTab === 'video' && <GraphicsHubPage section={section} onChange={setSection} syncVersion={visualSyncVersion} onToast={pushToast} />}
            {activeTab === 'launch' && <LaunchOptionsPage syncVersion={visualSyncVersion} onToast={pushToast} />}
            {activeTab === 'keybinds' && <KeybindsPage onToast={pushToast} />}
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
                onOpenSensitivityCalc={(src) => {
                  setCalcSource(src);
                  setToolSection('sensitivity');
                  navigate('tools');
                }}
              />
            )}
            {activeTab === 'matches' && (
              <MatchesPage
                onOpenPlayerProfile={(name) => {
                  setPendingPlayerJump(name);
                  navigate('prodb');
                }}
              />
            )}
            {activeTab === 'news' && <NewsMetaPage settings={settings} onToast={pushToast} />}
            {activeTab === 'maps' && <MapServerPage settings={settings} onToast={pushToast} />}
            {activeTab === 'r5' && <R5CommunityPage onToast={pushToast} />}
            {activeTab === 'tools' && (
              <MysteryToolsPage
                section={toolSection}
                onChangeSection={setToolSection}
                calcSource={calcSource}
                onToast={pushToast}
              />
            )}
            {activeTab === 'stats' && (
              <StatsTrackerPage
                accent={accent}
                settings={settings}
                onSaveSettings={handleSaveSettings}
                resolvedTheme={resolvedTheme}
                onToast={pushToast}
              />
            )}
            {activeTab === 'system' && <SystemTweaksPage onToast={pushToast} />}
          </div>
          </ErrorBoundary>
        </div>
      </main>

      <LiquidGlassDock
        disabled={glassMode !== 'auto'}
        isGameMode={isGameMode}
        onOpenPalette={() => setPaletteOpen(true)}
        active={activeTab}
        onSelect={navigate}
        onPreload={preloadTab}
        resolvedTheme={resolvedTheme}
        onToggleTheme={cycleQuick}
        onOpenSettings={() => setSettingsOpen(true)}
        hasUpdate={Boolean(remotePreset?.hasUpdate || appUpdate?.hasUpdate)}
      />
      </div>

      <Suspense fallback={null}>
        {feedbackOpen && (
          <FeedbackModal
            open={feedbackOpen}
            onClose={() => setFeedbackOpen(false)}
            activeTab={activeTab}
            resolvedTheme={resolvedTheme}
            onToast={pushToast}
          />
        )}
        {settingsOpen && (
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
            onAppUpdateChange={acceptCheck}
            onStartAppUpdate={(info, workerUrl) => void handleStartAppUpdate(info, workerUrl)}
            updateBusy={updateBusy}
            updateProgress={updateProgress}
            checkingUpdate={checkingAppUpdate}
            remotePreset={remotePreset}
            onRemotePresetChange={setRemotePreset}
            activePlayer={activePlayer}
            onImportPlayerPreset={handleImportPlayerPreset}
            isGameMode={isGameMode}
          />
        )}
        {changelogOpen && (
          <ChangelogModal
            open={changelogOpen}
            onClose={() => setChangelogOpen(false)}
            entries={changelogEntries}
            currentVersion={APP_VERSION}
          />
        )}
        {paletteOpen && (
          <CommandPalette
            open={paletteOpen}
            onOpenChange={setPaletteOpen}
            onNavigate={navigate}
            onNavigateGraphics={(sec) => {
              setSection(sec);
              navigate('video');
            }}
            onNavigateTool={(tool) => {
              setToolSection(tool);
              navigate('tools');
            }}
            onCheckUpdate={() => void handleCheckAndDownloadUpdate()}
            onToggleTheme={cycleQuick}
            resolvedTheme={resolvedTheme}
            onToggleGameMode={() => setManualGameMode((v) => !v)}
            manualGameMode={manualGameMode}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenChangelog={() => setChangelogOpen(true)}
            onOpenFeedback={() => setFeedbackOpen(true)}
            playerPresets={playerPresets}
            onSelectPlayer={handleSelectPlayer}
          />
        )}
      </Suspense>

      <ConfirmActionModal
        open={confirmVisuals}
        title={empty
          ? `${shortName} 的画面配置缺失（尚未收录）`
          : `确认一键切换「${shortName}」画面设置？`}
        description={empty ? '未修改任何设置，也未写入文件。' : '请核对以下内容，确认后才会写入。'}
        warning={[
          missing.length
            ? `缺失项：${missing.join('、')}${empty ? '。' : '。将跳过这些项并保留当前设置。'}`
            : null,
          plan.freshnessWarning && `时间提示：${plan.freshnessWarning}`,
        ].filter(Boolean).join('　')}
        changes={available}
        backupNote={empty ? '' : backups.length ? `写入前自动按日期备份：${backups.join('、')}` : '仅应用 N 卡配置，不涉及游戏文件备份。'}
        confirmLabel={empty ? '查看选手资料' : undefined}
        loading={applyingVisuals}
        onCancel={() => setConfirmVisuals(false)}
        onConfirm={() => {
          if (empty) {
            setConfirmVisuals(false);
            setPendingPlayerJump(activePlayerId);
            navigate('prodb');
          } else {
            void executeApplyVisuals();
          }
        }}
      />

      <AppToaster theme={resolvedTheme} />
    </div>
    </GlassSurfaceProvider>
    </MotionConfig>
  );
}
