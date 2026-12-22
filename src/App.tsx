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

export function App() {
  const { mode: themeMode, setMode: setThemeMode, resolved: resolvedTheme, cycleQuick } = useTheme();
  const [activeTab, setActiveTab] = useState<NavTab>('video');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [remotePreset, setRemotePreset] = useState<RemotePresetInfo | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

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

  return (
    <div className="gemini-ambient flex h-screen w-screen overflow-hidden">
      <Sidebar
        active={activeTab}
        onSelect={setActiveTab}
        onOpenSettings={() => setSettingsOpen(true)}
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
              {activeTab === 'video' && <VideoConfigPage onToast={pushToast} />}
              {activeTab === 'launch' && <LaunchOptionsPage onToast={pushToast} />}
              {activeTab === 'maps' && <MapServerPage settings={settings} onToast={pushToast} />}
              {activeTab === 'stats' && (
                <StatsTrackerPage settings={settings} resolvedTheme={resolvedTheme} onToast={pushToast} />
              )}
              {activeTab === 'nvidia' && <NvidiaPage onToast={pushToast} />}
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
