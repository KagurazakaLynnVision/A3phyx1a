import { loadView } from './components/ui/loadView';
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { restorePaletteFocus } from './lib/modalFocus';
import { MotionConfig } from 'framer-motion';
import { GlassSurfaceProvider } from './components/liquid-glass/glass-surface';
import { GlassButton } from './components/liquid-glass/glass-button';
import { Sidebar } from './components/Sidebar';
import { SubNav } from './components/SubNav';
import {
  groupOf, initialHistory, push, step, subPages, tabOf,
  type HistoryKey, type NavHistory, type NavTab, type NavTarget,
} from './config/navigation';
import { LiquidGlassDock } from './components/LiquidGlassDock';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OnboardingGuide } from './components/OnboardingGuide';
import { UpdateBanner } from './components/UpdateBanner';
import { TitleBar } from './components/TitleBar';
import { ApexLauncherProvider } from './components/ApexLauncher';
import { ConfirmActionModal } from './components/ConfirmActionModal';
import type { ChangelogEntry } from './components/ChangelogModal';
import rawChangelog from '../presets/changelog.json';
import { APP_VERSION, buildChannelEndpoints } from './config/endpoints';
import { InGameManualChecklist } from './components/InGameManualChecklist';
import { AppToaster, ToastTone, showToast } from './components/ui/Toast';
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
import { bindBolinEscape } from './hooks/useBolinEscape';
import { getAudioElimSessionState, subscribeAudioElimSession } from './lib/audioElimSession';
const MysteryToolsPage = loadView(async () => (await import('./pages/MysteryToolsPage')).MysteryToolsPage);
const MapServerPage = loadView(async () => (await import('./pages/MapServerPage')).MapServerPage);
const StatsTrackerPage = loadView(async () => (await import('./pages/StatsTrackerPage')).StatsTrackerPage);

const SystemTweaksPage = loadView(async () => (await import('./pages/SystemTweaksPage')).SystemTweaksPage);
import { ProductHostControls } from './components/ProductHostControls';
import { bindHostBackdrop, watchBackdropGame } from './lib/hostBackdrop';
import { bindProductHost, type HostPreset } from './lib/productHost';
import { syncNativeGlass } from './lib/nativeGlass';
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
import {
  AUTO_INSTALL_DISABLED_REASON,
  buildInstallerCandidates,
  canAutoInstall,
  getManualDownloadTarget,
} from './lib/appUpdate';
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

function bolinStatus() {
  const s = getBolinSessionState();
  if (s.restoreStalled) return '等待原生结束';
  if (s.restorePending) return '待还原';
  if (s.busy) return '切换中';
  if (!s.active) return '';
  if (s.bypassed) return '原声旁路';
  return s.resolvedRoute === 'local' ? '仅本机预览' : '运行中';
}

export function App() {
  const { mode: themeMode, setMode: setThemeMode, resolved: resolvedTheme, cycleQuick, accent, setAccent } = useTheme();
  const [preview] = useState(() => isTauri() ? null : new URLSearchParams(location.search).get('view'));
  const [toolSection, setToolSection] = useState<MysteryToolTab>(
    preview === 'battery' || preview === 'stream' ? preview : 'heirloom'
  );
  const [calcSource, setCalcSource] = useState<CalcSourcePlayer | null>(null);
  const [navHistory, setNavHistory] = useState<NavHistory>(() => initialHistory(
    preview === 'battery' || preview === 'stream' ? 'tools' : preview === 'video' || preview === 'launch' || preview === 'prodb' ? preview : 'home',
  ));
  const currentKey = navHistory.stack[navHistory.idx];
  const activeTab = tabOf(currentKey);
  const activeGroup = groupOf(activeTab);
  const subItems = subPages(activeGroup);

  function navigate(tab: NavTarget | HistoryKey) {
    if (tab === 'warmup') setToolSection('schulte');
    setNavHistory((prev) => push(prev, tab));
  }

  const [showGuide, setShowGuide] = useState(false);
  const [noticeDismissed, setNoticeDismissed] = useState(() => {
    try { return localStorage.getItem('apex-studio-beta-banner-v1') === 'hidden'; }
    catch { return false; }
  });
  const dismissNotice = () => {
    setNoticeDismissed(true);
    try { localStorage.setItem('apex-studio-beta-banner-v1', 'hidden'); }
    catch { /* ignore storage errors */ }
  };
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const paletteTrigger = useRef<HTMLElement | null | undefined>(undefined);

  function openPalette(trigger: HTMLElement | null, query = '') {
    paletteTrigger.current = trigger;
    setPaletteQuery(query);
    setPaletteOpen(true);
  }
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [changelogEntries, setChangelogEntries] = useState<ChangelogEntry[]>(() =>
    loadCachedHotJson<ChangelogEntry[]>('changelog', rawChangelog as ChangelogEntry[], isValidChangelog),
  );

  // A cached changelog can predate the installed release.
  const bundledRelease = rawChangelog.find((entry) => entry.version === APP_VERSION);
  const updateEpoch = useRef(0);
  const installing = useRef(false);
  const installWorker = useRef('');
  const mainRef = useRef<HTMLElement>(null);
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const [restoreReport, setRestoreReport] = useState<RecoveryReport | null>(null);
  const [restoreBannerDismissed, setRestoreBannerDismissed] = useState(false);
  const [legacyAckChecked, setLegacyAckChecked] = useState<Record<string, boolean>>({});
  const [ackingLegacyKey, setAckingLegacyKey] = useState<string | null>(null);
  const [legacyAckError, setLegacyAckError] = useState<string | null>(null);
  const [checkingAppUpdate, setCheckingAppUpdate] = useState(false);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [windowMaximized, setWindowMaximized] = useState(false);

  const showNotice = activeTab === 'home' && !noticeDismissed;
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
  const [bolinLabel, setBolinLabel] = useState(bolinStatus);
  const bolinActive = Boolean(bolinLabel);
  const [audioElimActive, setAudioElimActive] = useState(() => getAudioElimSessionState().listening);
  const [pendingPlayerJump, setPendingPlayerJump] = useState<string | null>(null);
  const isGameMode = gameRunning || manualGameMode;
  const preference = useGlassPreference(isGameMode);
  const desktopApp = isTauri();
  const productHost = import.meta.env.MODE === 'product-host' && desktopApp && navigator.platform.startsWith('Win');
  const productionHost = import.meta.env.MODE === 'windows-host-backdrop';
  const [gameStatusKnown, setGameStatusKnown] = useState(false);
  const [hostPreset, setHostPreset] = useState<HostPreset>(0);
  // Older WebViews may not expose the OS preference at all. Fail closed.
  const requestGlass = desktopApp && settings.transparentRoundedCorners !== false && preference === 'auto'
    && window.matchMedia('(prefers-reduced-transparency: no-preference)').matches
    && (!productionHost || gameStatusKnown);
  const [effectsReady, setEffectsReady] = useState(false);
  const useRoundedFrame = requestGlass && effectsReady && (!productHost || hostPreset !== 0);
  // The DOM snapshot engine cannot sample the desktop. Keep the ordinary
  // canvas until IPC succeeds, then use CSS foregrounds over the OS material.
  const glassMode = desktopApp && preference === 'auto' ? (useRoundedFrame ? 'css' : 'off') : preference;

  useLayoutEffect(() => {
    if (!desktopApp) return;
    if (productionHost) {
      return bindHostBackdrop(requestGlass && navigator.platform.startsWith('Win'), setEffectsReady);
    }
    if (productHost) {
      return bindProductHost(requestGlass ? hostPreset : 0, setEffectsReady, failed => {
        setHostPreset(0);
        if (failed) showToast('桌面透视未启用，已恢复实底。请检查 Windows 透明效果和游戏状态。', 'warning');
      });
    }
    let active = true;
    const sync = () => {
      setEffectsReady(false);
      void syncNativeGlass(requestGlass && !document.hidden, navigator.platform).then(ready => {
        if (active && ready) setEffectsReady(true);
      });
    };
    sync();
    if (requestGlass) document.addEventListener('visibilitychange', sync);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', sync);
      if (requestGlass) void syncNativeGlass(false, navigator.platform);
    };
  }, [desktopApp, requestGlass, productionHost, productHost, hostPreset]);

  useEffect(() => subscribeSummarySession((s) => setOcrActive(s.active)), []);
  useEffect(() => subscribeBolinSession(() => setBolinLabel(bolinStatus())), []);
  // Lazy dialogs can be open before their first DOM commit.
  const modalOpen = settingsOpen || feedbackOpen || changelogOpen || paletteOpen || confirmVisuals;
  useLayoutEffect(() => bindBolinEscape(modalOpen), [modalOpen]);
  useEffect(() => subscribeAudioElimSession((s) => setAudioElimActive(s.listening)), []);

  const hostGlassActive = (productHost || productionHost) && useRoundedFrame;

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('game-mode', isGameMode);
    root.classList.toggle('tauri-frameless', useRoundedFrame);
    root.classList.toggle('window-maximized', windowMaximized);
    root.dataset.glassMode = glassMode;
    if (hostGlassActive) root.dataset.hostGlass = 'on';
    else delete root.dataset.hostGlass;
    return () => {
      root.classList.remove('tauri-frameless');
      delete root.dataset.hostGlass;
      root.classList.remove('window-maximized');
    };
  }, [glassMode, hostGlassActive, isGameMode, useRoundedFrame, windowMaximized]);

  // The lazy palette unmounts in this commit, so its own exit animation cannot restore focus.
  useLayoutEffect(() => {
    if (paletteOpen || paletteTrigger.current === undefined) return;
    const trigger = paletteTrigger.current;
    paletteTrigger.current = undefined;
    if (!settingsOpen && !feedbackOpen && !changelogOpen && !confirmVisuals) {
      restorePaletteFocus(trigger, mainRef.current);
    }
  }, [paletteOpen, settingsOpen, feedbackOpen, changelogOpen, confirmVisuals]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || settingsOpen || feedbackOpen || changelogOpen || confirmVisuals) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (e.repeat) return;
        if (paletteOpen) setPaletteOpen(false);
        else openPalette(document.activeElement instanceof HTMLElement ? document.activeElement : null);
        return;
      }
      if (paletteOpen || e.defaultPrevented || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (document.querySelector('[role="dialog"], dialog[open]')) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const target = e.target;
      if (target instanceof HTMLElement && (target.isContentEditable ||
        target.closest('input, textarea, select, [role="textbox"], [role="combobox"]'))) return;

      e.preventDefault();
      const delta = e.key === 'ArrowLeft' ? -1 : 1;
      setNavHistory((prev) => step(prev, delta));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, settingsOpen, feedbackOpen, changelogOpen, confirmVisuals]);

  const watchHost = productHost && hostPreset !== 0;
  useEffect(() => {
    if (productionHost && desktopApp) {
      return watchBackdropGame(() => bridge.getGameProcessStatus(), running => {
        setGameStatusKnown(running !== undefined);
        if (running !== undefined) setGameRunning(running);
      });
    }
    let active = true;
    const check = () => {
      bridge.getGameProcessStatus().then((s) => {
        if (active) setGameRunning(s.running);
      }).catch(() => {
        if (active && watchHost) setHostPreset(0);
      });
    };
    check();
    const timer = window.setInterval(check, watchHost ? 1500 : 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [watchHost, productionHost, desktopApp]);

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
      bridge.checkAppUpdate(settings.appUpdateUrl, settings.workerUrl, settings.updateChannel).then((info) => {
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
    if (
      next.updateChannel !== settings.updateChannel ||
      next.appUpdateUrl !== settings.appUpdateUrl ||
      next.workerUrl !== settings.workerUrl
    ) {
      acceptCheck(null);
    }
    setSettings(next);
    saveSettings(next);
  };

  const handleStartAppUpdate = useCallback(async (
    info: AppUpdateInfo,
    workerUrl = settings.workerUrl,
    channel = settings.updateChannel,
  ) => {
    if (installing.current) return;
    if (!canAutoInstall(info)) {
      const target = getManualDownloadTarget(info);
      try {
        await bridge.openExternalUrl(target.url);
        pushToast(target.reason, target.blockedUntrustedBinary ? 'warning' : 'info');
      } catch (e) {
        pushToast(`打开官方发布页失败：${String(e)}`, 'warning');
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
      channel,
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
  }, [settings.workerUrl, settings.updateChannel, pushToast]);

  const handleCheckAndDownloadUpdate = useCallback(async () => {
    if (installing.current || checkingAppUpdate) return;
    const epoch = ++updateEpoch.current;
    setCheckingAppUpdate(true);
    try {
      const info = await bridge.checkAppUpdate(settings.appUpdateUrl, settings.workerUrl, settings.updateChannel);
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
          pushToast(`发现新版本 v${info.latestVersion}。${AUTO_INSTALL_DISABLED_REASON}`, 'info');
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
  }, [settings.appUpdateUrl, settings.workerUrl, settings.updateChannel, checkingAppUpdate, handleStartAppUpdate, pushToast]);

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
    if (applyingVisuals) return;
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


  const gameToggle = (
    <GlassButton
      onClick={() => setManualGameMode((v) => !v)}
      className="min-h-[28px] rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors"
      style={{
        borderColor: isGameMode ? 'var(--success)' : 'var(--border-subtle)',
        backgroundColor: isGameMode ? 'var(--success-soft)' : 'var(--bg-card)',
        color: isGameMode ? 'var(--success)' : 'var(--text-secondary)',
      }}
      aria-pressed={isGameMode}
      title="游戏中自动关闭动效和背景模糊"
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: isGameMode ? 'var(--success)' : 'var(--text-muted)' }}
      />
      {gameRunning ? '游戏中 · 已省帧' : manualGameMode ? '省帧已开' : '省帧模式'}
    </GlassButton>
  );
  const showStatus = !desktopApp || showNotice || bolinActive || audioElimActive || ocrActive;

  return (
    <MotionConfig reducedMotion={isGameMode ? "always" : "user"}>
    <GlassSurfaceProvider surface="hybrid" disabled={glassMode !== 'auto'}>
    <ApexLauncherProvider gameRunning={gameRunning}>
    <div
      data-glass-mode={glassMode}
      className={`gemini-ambient flex h-screen w-full flex-col overflow-hidden ${
        useRoundedFrame && !windowMaximized
          ? 'rounded-[var(--shell-radius)] border border-[var(--shell-rim)]'
          : ''
      }`}
    >
      <TitleBar isHome={activeTab === 'home'} onMaximizedChange={setWindowMaximized}>
        {productHost && (
          <ProductHostControls allowed={requestGlass} active={useRoundedFrame ? hostPreset : 0}
            select={setHostPreset} />
        )}
        {gameToggle}
      </TitleBar>
      <div
        className="app-shell relative isolate flex min-h-0 flex-1 overflow-hidden"
        data-number-style={settings.numberStyle === 'default' ? 'default' : 'serif'}
      >
      <Sidebar
        active={activeTab}
        onSelect={navigate}
        onPreload={preloadTab}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenChangelog={() => setChangelogOpen(true)}
        onOpenGuide={() => { setShowGuide(true); mainRef.current?.scrollTo({ top: 0 }); }}
        onOpenFeedback={() => setFeedbackOpen(true)}
        onOpenCommandPalette={openPalette}
        onBrowsePresets={(trigger) => openPalette(trigger, '选手 预设')}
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
        tabIndex={-1}
        className="app-scroll relative min-w-0 w-full flex-1 overflow-y-auto px-4 py-3 sm:px-5 sm:pt-4 lg:pr-8 lg:py-3"
      >
        <div className="mx-auto max-w-5xl space-y-3 sm:space-y-5">
          {showStatus && (
          <div
            className={
              !showNotice
                ? 'app-status flex min-h-[32px] flex-wrap items-center justify-end gap-2 text-[11.5px]'
                : 'app-status app-status-bar flex min-h-[32px] flex-wrap items-center justify-between gap-2 rounded-[var(--field-radius)] px-3 py-1.5 text-[11.5px]'
            }
            style={{
              color: 'var(--shell-sub)',
            }}
          >
            {showNotice && (
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setChangelogOpen(true)} title="查看更新日志"
                  className="type-label shrink-0 rounded-full px-2 py-0.5 font-mono font-semibold"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--text-primary)' }}
                >
                  v{APP_VERSION}
                </button>
                <span className="reading-width type-caption">
                  免费开源，请勿付费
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
                  title="点击返回 bolin之声，应用内按 Esc 急停"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                  bolin之声 · {bolinLabel}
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
              {!desktopApp && gameToggle}
              {showNotice && (
                <button
                  type="button"
                  onClick={dismissNotice}
                  className="min-h-[28px] rounded-full px-2 py-1 text-[11px] transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                  title="收起开源声明"
                >
                  收起
                </button>
              )}
            </div>
          </div>
          )}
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
              {(restoreReport.legacyDvcRecords?.length ?? 0) > 0 && (
                <div className="space-y-2 pt-1">
                  <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    以下旧版 DVC 记录仅保存了历史显示器索引，不能识别真实物理设备。仅当你已亲自在 NVIDIA 控制面板完成恢复后，才可逐条勾选并归档移除；不存在批量忽略。
                  </p>
                  {restoreReport.legacyDvcRecords!.map((rec) => {
                    const checked = Boolean(legacyAckChecked[rec.recordKey]);
                    const busy = ackingLegacyKey === rec.recordKey;
                    return (
                      <div
                        key={rec.recordKey}
                        className="rounded-xl border px-3 py-2 space-y-1.5"
                        style={{ borderColor: 'rgba(245, 158, 11, 0.35)', backgroundColor: 'rgba(0, 0, 0, 0.12)' }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                          <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                            历史索引 #{rec.displayIndex}{rec.displayName ? ` · ${rec.displayName}` : ''}（原始值 {rec.originalLevel}）
                          </span>
                          <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            指纹 {rec.recordFingerprint.slice(0, 12)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-[11px] cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={ackingLegacyKey !== null}
                              onChange={(e) => {
                                const nextChecked = e.target.checked;
                                setLegacyAckChecked((prev) => ({ ...prev, [rec.recordKey]: nextChecked }));
                              }}
                            />
                            <span>我已亲自在 NVIDIA 控制面板手动恢复此记录对应设置，确认并归档移除</span>
                          </label>
                          <button
                            type="button"
                            disabled={!checked || ackingLegacyKey !== null}
                            onClick={async () => {
                              if (!checked || ackingLegacyKey !== null) return;
                              setAckingLegacyKey(rec.recordKey);
                              setLegacyAckError(null);
                              try {
                                const nextReport = await bridge.acknowledgeLegacyDvcRecord({
                                  recordKey: rec.recordKey,
                                  expectedStateFingerprint: rec.stateFingerprint,
                                  expectedRecordFingerprint: rec.recordFingerprint,
                                  expectedOriginalLevel: rec.originalLevel,
                                  userConfirmedManualRestore: true,
                                });
                                setRestoreReport(nextReport);
                                setLegacyAckChecked((prev) => {
                                  const next = { ...prev };
                                  delete next[rec.recordKey];
                                  return next;
                                });
                                pushToast(`已归档并移除旧版 DVC 记录 #${rec.displayIndex}`, 'success');
                              } catch (err) {
                                setLegacyAckError(String(err));
                                pushToast(`确认旧版记录失败：${String(err)}`, 'warning');
                              } finally {
                                setAckingLegacyKey(null);
                              }
                            }}
                            className="shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium disabled:opacity-45 disabled:cursor-not-allowed"
                            style={{
                              borderColor: 'rgba(245, 158, 11, 0.5)',
                              color: '#f59e0b',
                            }}
                          >
                            {busy ? '归档中…' : '确认并归档此旧记录'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {legacyAckError && (
                    <p className="text-[11px]" style={{ color: '#ef4444' }}>
                      {legacyAckError}
                    </p>
                  )}
                </div>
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
          {showGuide && (
            <OnboardingGuide onNavigate={tab => { setShowGuide(false); navigate(tab); }} onDismiss={() => setShowGuide(false)} />
          )}
          {subItems.length > 0 && (
            <SubNav label={activeGroup.label} items={subItems} current={currentKey} onSelect={navigate} onPreload={preloadTab} />
          )}
          {(activeTab === 'video' || activeTab === 'launch' || activeTab === 'keybinds') && (
            <InGameManualChecklist profile={activePlayer} onToast={pushToast} />
          )}
          <ErrorBoundary resetKey={activeTab} onGoHome={() => navigate('home')}>
          <div key={activeTab} className="page-view">
            {activeTab === 'home' && <HomePage onNavigate={navigate} onPreload={preloadTab} />}
            {activeTab === 'video' && <GraphicsHubPage section={navHistory.section} syncVersion={visualSyncVersion} onToast={pushToast} />}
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
        onOpenPalette={openPalette}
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
            onStartAppUpdate={(info, workerUrl, channel) => void handleStartAppUpdate(info, workerUrl, channel)}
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
            entries={bundledRelease && !changelogEntries.some((entry) => entry.version === APP_VERSION)
              ? [bundledRelease, ...changelogEntries] : changelogEntries}
            currentVersion={APP_VERSION}
          />
        )}
        {paletteOpen && (
          <CommandPalette
            open={paletteOpen}
            onOpenChange={setPaletteOpen}
            onNavigate={navigate}
            onNavigateGraphics={(sec) => navigate(`video:${sec}`)}
            initialQuery={paletteQuery}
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
    </ApexLauncherProvider>
    </GlassSurfaceProvider>
    </MotionConfig>
  );
}
