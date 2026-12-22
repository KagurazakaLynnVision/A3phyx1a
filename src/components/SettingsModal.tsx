import { AnimatePresence, motion } from 'framer-motion';
import { X, RefreshCw, Sun, Moon, Monitor, Clock, ExternalLink, Heart, Download, Upload } from 'lucide-react';
import { useState } from 'react';
import { ThemeMode } from '../hooks/useTheme';
import { AppSettings, RemotePresetInfo, bridge } from '../lib/tauriBridge';
import { PlayerPresetProfile, exportPresetJson, parseImportedPresetJson } from '../data/playerPresets';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  themeMode: ThemeMode;
  onChangeThemeMode: (mode: ThemeMode) => void;
  settings: AppSettings;
  onSaveSettings: (next: AppSettings) => void;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
  remotePreset: RemotePresetInfo | null;
  onRemotePresetChange: (info: RemotePresetInfo) => void;
  activePlayer: PlayerPresetProfile;
  onImportPlayerPreset: (profile: PlayerPresetProfile) => void;
}

const THEME_OPTIONS: { id: ThemeMode; label: string; desc: string; icon: typeof Sun }[] = [
  { id: 'auto', label: '自动日夜', desc: '07:00–19:00 白天，其余黑夜', icon: Clock },
  { id: 'system', label: '跟随系统', desc: '随 Windows 外观切换', icon: Monitor },
  { id: 'light', label: '白天', desc: '云雾白柔和界面', icon: Sun },
  { id: 'dark', label: '黑夜', desc: 'Gemini 深炭灰护眼', icon: Moon },
];

export function SettingsModal({
  open,
  onClose,
  themeMode,
  onChangeThemeMode,
  settings,
  onSaveSettings,
  onToast,
  remotePreset,
  onRemotePresetChange,
  activePlayer,
  onImportPlayerPreset,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [checking, setChecking] = useState(false);

  const handleExportPreset = () => {
    const json = exportPresetJson(activePlayer);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apex_preset_${activePlayer.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onToast(`已导出预设：${a.download}`, 'success');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const profile = parseImportedPresetJson(text);
      onImportPlayerPreset(profile);
      onToast(`已导入社区预设：${profile.name}`, 'success');
    } catch (err) {
      onToast(`导入失败：${String(err)}`, 'warning');
    } finally {
      e.target.value = '';
    }
  };

  const handleSave = () => {
    onSaveSettings(draft);
    onToast('设置已保存', 'success');
    onClose();
  };

  const handleSync = async () => {
    setChecking(true);
    try {
      const info = await bridge.checkRemoteNonamePreset(draft.presetSyncUrl);
      onRemotePresetChange(info);
      onToast(info.hasUpdate ? `发现新版本 ${info.version}！` : `已是最新无名动态快照 (${info.version})`, info.hasUpdate ? 'info' : 'success');
    } finally {
      setChecking(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/35 backdrop-blur-[2px]"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 max-h-[86vh] w-full max-w-xl overflow-y-auto rounded-3xl p-6 gemini-surface"
          >
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
                  设置与动态同步
                </h2>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  外观主题、ALS 接口、无名动态热更新与开源致谢
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer rounded-full p-2 transition-colors hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Theme mode */}
            <section className="mb-6">
              <h3 className="mb-2.5 text-xs font-semibold tracking-wide" style={{ color: 'var(--text-muted)' }}>
                外观模式
              </h3>
              <div className="grid grid-cols-2 gap-2.5">
                {THEME_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = themeMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeThemeMode(opt.id)}
                      className="flex cursor-pointer items-start gap-2.5 rounded-2xl border p-3 text-left transition-all"
                      style={{
                        borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                        backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                      }}
                    >
                      <Icon className="mt-0.5 h-4 w-4 shrink-0" style={{ color: active ? 'var(--accent-text)' : 'var(--text-secondary)' }} />
                      <div>
                        <div className="text-xs font-semibold" style={{ color: active ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                          {opt.label}
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {opt.desc}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* ALS API settings */}
            <section className="mb-6 space-y-3">
              <h3 className="text-xs font-semibold tracking-wide" style={{ color: 'var(--text-muted)' }}>
                Apex Legends Status API（可选填）
              </h3>
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  个人 ALS API Key（用于高频查战绩与后台自动追分）
                </label>
                <input
                  type="password"
                  value={draft.alsApiKey}
                  onChange={(e) => setDraft({ ...draft, alsApiKey: e.target.value })}
                  placeholder="在 api.mozambiquehe.re 免费申请（留空则使用演示数据）"
                  className="w-full rounded-xl border px-3 py-2 text-xs outline-none transition-colors focus:border-[var(--accent)]"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  公益缓存代理地址（Cloudflare Worker，推荐公开打包时填入）
                </label>
                <input
                  type="text"
                  value={draft.workerUrl}
                  onChange={(e) => setDraft({ ...draft, workerUrl: e.target.value })}
                  placeholder="https://apex-proxy.your-domain.workers.dev"
                  className="w-full rounded-xl border px-3 py-2 text-xs outline-none transition-colors focus:border-[var(--accent)]"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
            </section>

            {/* NoName preset sync */}
            <section className="mb-6 rounded-2xl border p-4" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}>
              <div className="mb-2 flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    无名（iHateTheWorld）置顶动态自动同步
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    当前快照：{remotePreset?.version ?? '2026-12-22'} · FOV {remotePreset?.fov ?? 116} · {remotePreset?.resolution ?? '1920x1440 (4:3)'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleSync}
                  disabled={checking}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                  检查更新
                </button>
              </div>
              <input
                type="text"
                value={draft.presetSyncUrl}
                onChange={(e) => setDraft({ ...draft, presetSyncUrl: e.target.value })}
                className="w-full rounded-xl border px-3 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              />
            </section>

            {/* Community Player Preset Import / Export */}
            <section className="mb-6 rounded-2xl border p-4" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}>
              <div className="mb-2 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                社区主播预设导入 / 导出（.json）
              </div>
              <p className="mb-3 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                针对直播间滚动文字、没有公开 API 的主播，社区玩家可手动整理成 <code className="font-mono">.json</code> 文件相互分享并一键导入侧边栏预设库。
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleExportPreset}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                >
                  <Download className="h-3.5 w-3.5" />
                  导出当前预设 ({activePlayer.id})
                </button>
                <label
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                >
                  <Upload className="h-3.5 w-3.5" />
                  导入 .json 预设
                  <input type="file" accept=".json,application/json" onChange={handleImportFile} className="hidden" />
                </label>
              </div>
            </section>

            {/* Attribution */}
            <section className="mb-5 rounded-2xl border p-3.5 text-[11.5px] leading-relaxed" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
              <div className="mb-1 flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                <Heart className="h-3.5 w-3.5 text-rose-500" />
                开源致谢
              </div>
              <p>
                无名同款画质 / 启动项 / FOV / N 卡参数来源：B 站 UP 主{' '}
                <strong style={{ color: 'var(--text-primary)' }}>iHateTheWorld</strong>（UID: 2059735707，置顶动态{' '}
                <span className="font-mono">1048231075476668425</span>）。
                <ExternalLink className="ml-1 inline h-3 w-3 opacity-60" />
              </p>
              <p className="mt-1 opacity-80">
                本工具开源遵循 MIT 协议，不注入游戏进程、不读写内存，完全安全。
              </p>
            </section>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer rounded-xl px-4 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-sm transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                保存设置
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
