import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Sidebar, NavTab } from './components/Sidebar';
import { SettingsModal } from './components/SettingsModal';
import { ToastContainer, ToastItem } from './components/ui/Toast';
import { VideoConfigPage } from './pages/VideoConfigPage';
import { LaunchOptionsPage } from './pages/LaunchOptionsPage';
import { MapServerPage } from './pages/MapServerPage';
import { StatsTrackerPage } from './pages/StatsTrackerPage';
import { NvidiaPage } from './pages/NvidiaPage';
import { useTheme } from './hooks/useTheme';
import { AppSettings, RemotePresetInfo, bridge, loadSettings, saveSettings } from './lib/tauriBridge';
import { NONAME_BASE_CONFIG } from './data/videoPresets';
import { buildLaunchOptionsString, createNonameLaunchState } from './data/launchOptions';
import { generateNipXml } from './data/nvidiaPresets';

export function App() {
  const { mode: themeMode, setMode: setThemeMode, resolved: resolvedTheme, cycleQuick } = useTheme();
  const [activeTab, setActiveTab] = useState<NavTab>('video');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [remotePreset, setRemotePreset] = useState<RemotePresetInfo | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [applyingAllNoname, setApplyingAllNoname] = useState(false);
  const [globalSyncVersion, setGlobalSyncVersion] = useState(0);

  const pushToast = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  useEffect(() => {
    bridge.checkRemoteNonamePreset(settings.presetSyncUrl).then(setRemotePreset).catch(() => {});
  }, []);

  const handleSaveSettings = (next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  };

  const handleApplyAllNoname = useCallback(async () => {
    setApplyingAllNoname(true);
    const done: string[] = [];
    const notes: string[] = [];

    try {
      await bridge.applyVideoConfig(NONAME_BASE_CONFIG, true, true);
      done.push('画质 CFG（已锁只读）');
    } catch {
      notes.push('画质 CFG 写入失败');
    }

    try {
      const steamRes = await bridge.listSteamAccounts();
      const nonameCmd = buildLaunchOptionsString(createNonameLaunchState());
      const targetId = steamRes.accounts[0]?.steamId3 ?? 'demo';
      await bridge.applySteamLaunchOptions(targetId, nonameCmd, false);
      done.push('Steam 启动项');
    } catch {
      notes.push('Steam 启动项未写入');
    }

    try {
      await bridge.applyNvidiaPreset('noname', generateNipXml('noname'));
      done.push('N 卡 14 项');
    } catch {
      notes.push('N 卡需导出 .nip 手动导入');
    }

    setGlobalSyncVersion((v) => v + 1);
    setApplyingAllNoname(false);

    if (done.length > 0) {
      pushToast(
        `已一键同步无名同款：${done.join(' / ')}${notes.length ? `（${notes.join('，')}）` : ''}`,
        notes.length ? 'info' : 'success'
      );
    } else {
      pushToast(`同步失败：${notes.join('，')}`, 'warning');
    }
  }, [pushToast]);

  return (
    <div className="gemini-ambient flex h-screen w-screen overflow-hidden">
      <Sidebar
        active={activeTab}
        onSelect={setActiveTab}
        onOpenSettings={() => setSettingsOpen(true)}
        onApplyAllNoname={handleApplyAllNoname}
        applyingAllNoname={applyingAllNoname}
        resolvedTheme={resolvedTheme}
        themeMode={themeMode}
        onToggleTheme={cycleQuick}
        hasPresetUpdate={Boolean(remotePreset?.hasUpdate)}
      />

      <main className="flex-1 overflow-y-auto px-6 py-7 lg:px-10">
        <div className="mx-auto max-w-5xl">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              {activeTab === 'video' && <VideoConfigPage syncVersion={globalSyncVersion} onToast={pushToast} />}
              {activeTab === 'launch' && <LaunchOptionsPage syncVersion={globalSyncVersion} onToast={pushToast} />}
              {activeTab === 'maps' && <MapServerPage settings={settings} onToast={pushToast} />}
              {activeTab === 'stats' && (
                <StatsTrackerPage settings={settings} resolvedTheme={resolvedTheme} onToast={pushToast} />
              )}
              {activeTab === 'nvidia' && <NvidiaPage syncVersion={globalSyncVersion} onToast={pushToast} />}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        themeMode={themeMode}
        onChangeThemeMode={setThemeMode}
        settings={settings}
        onSaveSettings={handleSaveSettings}
        onToast={pushToast}
        remotePreset={remotePreset}
        onRemotePresetChange={setRemotePreset}
      />

      <ToastContainer toasts={toasts} />
    </div>
  );
}
