import { PressableButton } from './fx/PressableButton';
import { useMotionDisabled } from '../hooks/useMotionDisabled';
import { AnimatePresence, motion } from 'framer-motion';
import { useModalEscape } from '../hooks/useModalEscape';
import {
  X,
  RefreshCw,
  Sun,
  Moon,
  Monitor,
  Clock,
  ExternalLink,
  Heart,
  Download,
  Upload,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  ClipboardPaste,
  Copy,
  Sparkles,
  ChevronDown,
  Palette,
  KeyRound,
  FileJson2,
} from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AccentTheme, ThemeMode } from '../hooks/useTheme';
import { setGlassModePreference, useGlassPreference, useStoredGlassMode, type GlassMode } from '../hooks/useGlassPreference';
import { AppSettings, AppUpdateInfo, RemotePresetInfo, UpdateProgressEvent, bridge } from '../lib/tauriBridge';
import { APP_VERSION, UpdateChannel, buildChannelEndpoints } from '../config/endpoints';
import { PlayerPresetProfile, exportPresetJson, parseImportedPresetJson } from '../data/playerPresets';
import { canAutoInstall } from '../lib/appUpdate';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  accent: AccentTheme;
  onChangeAccent: (accent: AccentTheme) => void;
  themeMode: ThemeMode;
  onChangeThemeMode: (mode: ThemeMode) => void;
  settings: AppSettings;
  onSaveSettings: (next: AppSettings) => void;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
  appUpdate: AppUpdateInfo | null;
  onAppUpdateChange: (info: AppUpdateInfo) => void;
  onStartAppUpdate: (info: AppUpdateInfo, workerUrl: string, channel?: UpdateChannel) => void;
  checkingUpdate: boolean;
  updateBusy: boolean;
  updateProgress: UpdateProgressEvent | null;
  remotePreset: RemotePresetInfo | null;
  onRemotePresetChange: (info: RemotePresetInfo) => void;
  activePlayer: PlayerPresetProfile;
  onImportPlayerPreset: (profile: PlayerPresetProfile) => void;
  isGameMode?: boolean;
}

const UPDATE_CHANNELS: { id: UpdateChannel; label: string }[] = [
  { id: 'github', label: 'GitHub 官方' },
  { id: 'jsdelivr', label: 'jsDelivr 国内镜像' },
  { id: 'worker', label: 'Worker 代理' },
  { id: 'custom', label: '自定义端口' },
];

const ACCENT_OPTIONS: { id: AccentTheme; label: string; color: string; swatch?: string }[] = [
  { id: 'mono', label: 'Apple 石墨黑白', color: '#1d1d1f' },
  {
    id: 'cobalt',
    label: '深空钴蓝 · Cobalt Eclipse',
    color: '#4338ca',
    swatch: 'radial-gradient(circle at 30% 28%, #eef2ff 0%, #818cf8 36%, #4338ca 70%, #070918 100%)',
  },
  { id: 'blue', label: 'Apple 系统蓝 · 默认', color: '#0071e3' },
  { id: 'vkg', label: 'VKG 翡翠绿', color: '#04ec90' },
  { id: 'crimson', label: 'Apex 绯红', color: '#fa2d48' },
  { id: 'amber', label: '暖琥珀金', color: '#d97706' },
  { id: 'emerald', label: '翡翠松绿', color: '#10b981' },
];

const COBALT_TOKENS = [
  { label: '主高光', hex: '#EEF2FF' },
  { label: '氛围光', hex: '#818CF8' },
  { label: '层次色', hex: '#4338CA' },
  { label: '深底色', hex: '#070918' },
] as const;

const THEME_OPTIONS: { id: ThemeMode; label: string; desc: string; icon: typeof Sun }[] = [
  { id: 'auto', label: '自动日夜', desc: '07:00–19:00 白天，其余黑夜', icon: Clock },
  { id: 'system', label: '跟随系统', desc: '随 Windows 外观切换', icon: Monitor },
  { id: 'light', label: '白天', desc: '云雾白柔和界面', icon: Sun },
  { id: 'dark', label: '黑夜', desc: '深色背景', icon: Moon },
];

const GLASS_MODE_OPTIONS: { id: GlassMode; label: string; desc: string }[] = [
  { id: 'auto', label: '自动玻璃', desc: '桌面端优先系统材质，网页版使用 Clear 2.0' },
  { id: 'css', label: '轻量毛玻璃', desc: '仅在应用内模糊，不透出桌面' },
  { id: 'off', label: '关闭透明（减透明）', desc: '使用实色背景，关闭玻璃效果' },
];

function subscribeReducedTransparency(onChange: () => void) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mq = window.matchMedia('(prefers-reduced-transparency: reduce)');
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}

function getReducedTransparency() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
}

function SettingsDrawer({ icon: Icon, title, summary, children }: {
  icon: typeof Palette;
  title: string;
  summary?: string;
  children: React.ReactNode;
}) {
  return (
    <details
      name="settings"
      className="group rounded-2xl bg-[var(--bg-card)]"
      onToggle={(event) => {
        const drawer = event.currentTarget;
        if (drawer.open) drawer.querySelector('summary')?.scrollIntoView({ block: 'nearest' });
      }}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-2xl px-4 py-3.5 hover:bg-[var(--bg-hover)] [&::-webkit-details-marker]:hidden">
        <Icon className="h-4 w-4 shrink-0 text-[var(--accent-text)]" />
        <span className="type-body shrink-0 font-semibold text-[var(--text-primary)]">{title}</span>
        <span className="ml-auto type-caption text-right text-[var(--text-muted)]">{summary}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-180" />
      </summary>
      <div className="form-groups px-4 pb-4">
        {children}
      </div>
    </details>
  );
}

export function SettingsModal({
  open,
  onClose,
  accent,
  onChangeAccent,
  themeMode,
  onChangeThemeMode,
  settings,
  onSaveSettings,
  onToast,
  appUpdate: savedUpdate,
  checkingUpdate,
  onAppUpdateChange,
  onStartAppUpdate,
  updateBusy,
  updateProgress,
  remotePreset,
  onRemotePresetChange,
  activePlayer,
  onImportPlayerPreset,
  isGameMode = false,
}: SettingsModalProps) {
  const motionDisabled = useMotionDisabled();
  const storedGlassMode = useStoredGlassMode();
  const effectiveGlassMode = useGlassPreference(isGameMode);
  const systemReducedTransparency = useSyncExternalStore(
    subscribeReducedTransparency,
    getReducedTransparency,
    () => false,
  );
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [showAlsKey, setShowAlsKey] = useState(false);
  const [checkingApp, setCheckingApp] = useState(false);
  const [syncingData, setSyncingData] = useState(false);

  const checkId = useRef(0);
  const [draftUpdate, setDraftUpdate] = useState<AppUpdateInfo | null>(null);
  const savedSource =
    draft.updateChannel === settings.updateChannel &&
    draft.appUpdateUrl === settings.appUpdateUrl &&
    draft.workerUrl === settings.workerUrl;
  const appUpdate = savedSource || updateBusy ? savedUpdate : draftUpdate;

  useEffect(() => {
    checkId.current++;
    setCheckingApp(false);
    setDraftUpdate(null);
  }, [open, draft.updateChannel, draft.appUpdateUrl, draft.workerUrl, updateBusy, checkingUpdate]);

  const handleInstallUpdate = (info: AppUpdateInfo) => {
    if (canAutoInstall(info)) onClose();
    onStartAppUpdate(info, draft.workerUrl, draft.updateChannel);
  };

  useEffect(() => {
    if (open) setDraft(settings);
  }, [open, settings]);

  const dialog = useModalEscape(open, onClose);

  const handleSelectChannel = (channel: UpdateChannel, workerUrl = draft.workerUrl) => {
    if (channel === 'custom') {
      setDraft((prev) => ({ ...prev, workerUrl, updateChannel: 'custom' }));
      return;
    }
    const resolved = buildChannelEndpoints(channel, workerUrl);
    setDraft((prev) => ({
      ...prev,
      workerUrl,
      updateChannel: channel,
      appUpdateUrl: resolved.appManifestUrl,
      presetSyncUrl: resolved.nonamePresetUrl,
      streamersSyncUrl: resolved.streamersPresetUrl,
      liquipediaSyncUrl: resolved.liquipediaDbUrl,
    }));
  };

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
    if (!savedSource && draftUpdate) onAppUpdateChange(draftUpdate);
    onToast('设置已保存', 'success');
    onClose();
  };

  const handleCheckAppUpdate = async () => {
    const id = ++checkId.current;
    setCheckingApp(true);
    try {
      const info = await bridge.checkAppUpdate(draft.appUpdateUrl, draft.workerUrl, draft.updateChannel);
      if (checkId.current !== id) return;
      if (savedSource) onAppUpdateChange(info);
      else setDraftUpdate(info);
      if (info.hasUpdate) {
        onToast(`发现新版本 v${info.latestVersion}`, 'info');
      } else if (info.status === 'up_to_date') {
        onToast(`当前已是最新版本 v${info.currentVersion}`, 'success');
      } else {
        onToast(info.error ?? '更新端口已预留，暂未连接到真实仓库', 'info');
      }
    } catch (e) {
      if (checkId.current === id) onToast(`检查更新失败：${String(e)}`, 'warning');
    } finally {
      if (checkId.current === id) setCheckingApp(false);
    }
  };

  const handleSyncHotData = async () => {
    setSyncingData(true);
    try {
      const [presetInfo, streamersRes, wikiRes] = await Promise.all([
        bridge.checkRemoteNonamePreset(draft.presetSyncUrl),
        bridge.syncStreamersRemote(draft.streamersSyncUrl),
        bridge.syncLiquipediaRemote(draft.liquipediaSyncUrl),
      ]);
      onRemotePresetChange(presetInfo);
      if (wikiRes.updated || streamersRes.updated) {
        onToast(
          `数据已同步：无名 ${presetInfo.version}${streamersRes.updated ? ` · 主播 ${streamersRes.total} 位` : ''}${wikiRes.updated ? ` · 百科 ${wikiRes.total} 位` : ''}`,
          'success',
        );
      } else if (presetInfo.hasUpdate) {
        onToast(`发现无名动态新快照 ${presetInfo.version}（其余端口暂未连接）`, 'info');
      } else {
        onToast(`无名快照已是最新 (${presetInfo.version}) · ${wikiRes.error ?? '远程端口待发布后启用'}`, 'info');
      }
    } finally {
      setSyncingData(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div data-glass-skip="" className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={motionDisabled ? false : { opacity: 0 }}
            transition={{ duration: motionDisabled ? 0 : 0.18 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/35 backdrop-blur-md"
          />
          <motion.div
            ref={dialog}
            role="dialog"
            aria-modal="true"
            aria-label="设置与动态同步"
            initial={motionDisabled ? false : { opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: motionDisabled ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="liquid-glass settings-panel relative z-10 flex max-h-[86vh] w-full max-w-xl flex-col overflow-hidden rounded-[28px]"
          >
            <div className="flex shrink-0 items-center justify-between px-4 sm:px-6 pt-5 pb-3">
              <div>
                <h2 className="type-title" style={{ color: 'var(--text-primary)' }}>
                  设置与动态同步
                </h2>
                <p className="type-hint type-caption" style={{ color: 'var(--text-muted)' }}>
                  外观主题、ALS 接口、无名动态热更新与开源致谢
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭设置"
                className="cursor-pointer rounded-full p-2 hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain px-4 sm:px-6 py-1">
              <SettingsDrawer
                icon={Palette}
                title="外观与配色"
                summary={ACCENT_OPTIONS.find(opt => opt.id === accent)?.label}
              >
                <section>
                  <h3 className="mb-2.5 type-label font-semibold" style={{ color: 'var(--text-muted)' }}>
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
                          aria-pressed={active}
                          onClick={() => onChangeThemeMode(opt.id)}
                          className="flex min-w-0 cursor-pointer flex-col sm:flex-row items-start gap-2 rounded-2xl border p-3 text-left"
                          style={{
                            borderColor: active ? 'var(--accent-text)' : 'transparent',
                            backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                          }}
                        >
                          <Icon className="mt-0.5 h-4 w-4 shrink-0" style={{ color: active ? 'var(--accent-text)' : 'var(--text-secondary)' }} />
                          <div>
                            <div className="text-xs font-semibold" style={{ color: active ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                              {opt.label}
                            </div>
                            <div className="type-hint type-caption" style={{ color: 'var(--text-muted)' }}>
                              {opt.desc}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section>
                  <h3 className="mb-2.5 type-label font-semibold text-[var(--text-muted)]">大号数字字体</h3>
                  <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="大号数字字体">
                    {(['default', 'serif'] as const).map((style) => {
                      const selected = (draft.numberStyle ?? 'serif') === style;
                      return (
                        <button
                          key={style}
                          type="button"
                          aria-pressed={selected}
                          data-number-style={style}
                          onClick={() => setDraft({ ...draft, numberStyle: style })}
                          className="flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-xs"
                          style={{
                            borderColor: selected ? 'var(--accent-text)' : 'transparent',
                            backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                          }}
                        >
                          {style === 'default' ? '原有字体' : '衬线 · Claude 风格'}
                          <span aria-hidden="true" className="metric-value font-mono text-xl tabular-nums">34.64</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-2 type-caption text-[var(--text-muted)]">
                    用于战绩、续航和换算结果。衬线样式优先使用本机的 Anthropic Serif，未安装时使用 Source Serif 4。
                  </p>
                </section>

                <section className="space-y-3">
                  <h3 className="flex justify-between type-caption font-semibold text-[var(--text-muted)]">
                    主题强调色
                    <span className="text-[var(--accent-text)]">{ACCENT_OPTIONS.find(opt => opt.id === accent)?.label}</span>
                  </h3>
                  <div className="flex flex-wrap gap-2 sm:gap-3" role="group" aria-label="主题强调色">
                    {ACCENT_OPTIONS.map(({ id, label, color, swatch }) => (
                      <button
                        key={id}
                        type="button"
                        title={label}
                        aria-label={label}
                        aria-pressed={accent === id}
                        onClick={() => onChangeAccent(id)}
                        className="grid h-8 w-8 place-items-center rounded-full shadow-sm transition-transform aria-pressed:ring-2 aria-pressed:ring-[var(--accent-text)] aria-pressed:ring-offset-2 aria-pressed:ring-offset-[var(--bg-canvas)]"
                        style={{ background: swatch ?? color }}
                      >
                        {accent === id && <CheckCircle2 className="h-5 w-5 text-white drop-shadow" />}
                      </button>
                    ))}
                  </div>
                  {accent === 'cobalt' && (
                    <div className="flex flex-wrap items-center gap-2 rounded-2xl px-3 py-2 type-caption" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                      {COBALT_TOKENS.map((t) => (
                        <span key={t.hex} className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                          <span
                            className="h-3 w-3 rounded-full border border-black/15 dark:border-white/25"
                            style={{ backgroundColor: t.hex }}
                          />
                          <span>{t.label}</span>
                          <span className="font-mono text-[10.5px] text-[var(--text-muted)]">{t.hex}</span>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="pt-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
                        <Sparkles className="h-3.5 w-3.5" />
                        液态玻璃与减透明
                      </span>
                      {(isGameMode || systemReducedTransparency || (storedGlassMode !== 'off' && effectiveGlassMode === 'off')) && (
                        <span className="rounded-full px-2 py-0.5 text-[10.5px] font-medium" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                          {isGameMode ? '游戏模式中已自动降级为关闭' : systemReducedTransparency ? '系统已开启减少透明，当前自动降级' : '系统高对比模式下已关闭透明'}
                        </span>
                      )}
                    </div>
                    <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="液态玻璃材质">
                      {GLASS_MODE_OPTIONS.map((opt) => {
                        const active = storedGlassMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setGlassModePreference(opt.id)}
                            className="cursor-pointer rounded-2xl border px-2.5 py-2 text-left"
                            style={{
                              borderColor: active ? 'var(--accent-text)' : 'transparent',
                              backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                            }}
                          >
                            <div className="text-xs font-semibold" style={{ color: active ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                              {opt.label}
                            </div>
                            <div className="type-hint type-caption" style={{ color: 'var(--text-muted)' }}>
                              {opt.desc}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <label className="flex cursor-pointer items-center justify-between gap-3 pt-3 text-xs" style={{ color: 'var(--text-secondary)' }}>
                    <div>
                      <div className="font-medium" style={{ color: 'var(--text-primary)' }}>透明圆角窗口</div>
                      <div className="type-hint type-caption" style={{ color: 'var(--text-muted)' }}>关闭后切换为实色直角窗口，可略微降低部分双屏/老显卡的 dwm 合成开销</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={draft.transparentRoundedCorners !== false}
                      onChange={(e) => setDraft({ ...draft, transparentRoundedCorners: e.target.checked })}
                      className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />
                  </label>
                </section>
              </SettingsDrawer>

              <SettingsDrawer
                icon={KeyRound}
                title="ALS 接口与缓存代理"
                summary={
                  draft.workerUrl.trim()
                    ? '自定义代理'
                    : draft.alsApiKey.trim()
                      ? '已填写 Key'
                      : (draft.sharedAlsProxyUrl ?? '').trim()
                        ? '共享代理'
                        : '未配置'
                }
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="type-label font-semibold" style={{ color: 'var(--text-muted)' }}>
                    Apex Legends Status API（查战绩与自动追分必填）
                  </h3>
                  <button
                    type="button"
                    onClick={() => bridge.openExternalUrl('https://portal.apexlegendsapi.com/')}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--accent-text)' }}
                  >
                    免费获取 Key（portal.apexlegendsapi.com）
                    <ExternalLink className="h-3 w-3" />
                  </button>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    个人 ALS API Key（仅存本机；用 Discord 登录 My API Access 免费生成，勿填 Steam64 ID）
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative min-w-0 flex-auto basis-44">
                      <input
                        type={showAlsKey ? 'text' : 'password'}
                        value={draft.alsApiKey}
                        onChange={(e) => setDraft({ ...draft, alsApiKey: e.target.value })}
                        placeholder="粘贴 portal.apexlegendsapi.com 复制的免费 Key（留空无法查实时战绩）"
                        className="w-full rounded-xl border py-2 pl-3 pr-9 font-mono text-xs outline-none focus:border-[var(--accent)]"
                        style={{
                          backgroundColor: 'var(--bg-input)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowAlsKey((v) => !v)}
                        title={showAlsKey ? '隐藏 Key' : '显示 Key'}
                        aria-label={showAlsKey ? '隐藏 Key' : '显示 Key'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer rounded-lg p-1 hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {showAlsKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={!draft.alsApiKey.trim()}
                      onClick={() => {
                        const val = draft.alsApiKey.trim();
                        navigator.clipboard.writeText(val)
                          .then(() => onToast('已复制 API Key', 'success'))
                          .catch(() => {
                            try {
                              const ta = document.createElement('textarea');
                              ta.value = val;
                              ta.style.position = 'fixed';
                              ta.style.opacity = '0';
                              document.body.appendChild(ta);
                              ta.select();
                              const ok = document.execCommand('copy');
                              ta.remove();
                              onToast(ok ? '已复制 API Key' : '请先点「眼睛」显示明文后 Ctrl+C', ok ? 'success' : 'warning');
                            } catch {
                              onToast('请先点「眼睛」显示明文后 Ctrl+C', 'warning');
                            }
                          });
                      }}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-2 text-xs hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      复制
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.readText()
                          .then((txt) => {
                            const cleaned = txt.trim().replace(/^['"]|['"]$/g, '').trim();
                            if (cleaned) {
                              setDraft((prev) => ({ ...prev, alsApiKey: cleaned }));
                              onToast('已粘贴 Key（点「保存设置」生效）', 'info');
                            }
                          })
                          .catch(() => onToast('无法读取剪贴板，请手动 Ctrl+V 粘贴', 'info'));
                      }}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-2 text-xs hover:bg-[var(--bg-hover)]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                    >
                      <ClipboardPaste className="h-3.5 w-3.5" />
                      粘贴
                    </button>
                  </div>
                  <p className="type-hint type-caption" style={{ color: 'var(--text-muted)' }}>
                    想一键测试 Key 是否连通或查看 401/429 常见报错自查，可前往「战绩与追分」页面顶部直接测试。
                  </p>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    公益缓存代理地址（既有自定义 Worker，用于更新/预设及优先地图代理）
                  </label>
                  <input
                    type="text"
                    value={draft.workerUrl}
                    onChange={(e) => draft.updateChannel === 'worker'
                      ? handleSelectChannel('worker', e.target.value)
                      : setDraft({ ...draft, workerUrl: e.target.value })}
                    placeholder="https://apex-proxy.your-domain.workers.dev"
                    className="w-full rounded-xl border px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    共享 ALS 只读代理地址（可选，默认关闭；仅限地图轮换与服务器状态）
                  </label>
                  <input
                    type="text"
                    value={draft.sharedAlsProxyUrl ?? ''}
                    onChange={(e) => setDraft({ ...draft, sharedAlsProxyUrl: e.target.value })}
                    placeholder="留空即关闭（待正式域名部署后再填入，如 http://localhost:5173）"
                    className="w-full rounded-xl border px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  />
                  <p className="mt-1 type-hint type-caption" style={{ color: 'var(--text-muted)' }}>
                    优先级：既有自定义代理 &gt; 个人 ALS Key &gt; 共享 ALS 代理 &gt; 本地演示。仅请求 /maprotation 与 /servers，不影响软件更新、预设同步、资讯或战绩查询，且禁止在地址中携带 Key。
                  </p>
                </div>
              </SettingsDrawer>

              <SettingsDrawer
                icon={RefreshCw}
                title="软件更新与数据同步"
                summary={UPDATE_CHANNELS.find(ch => ch.id === draft.updateChannel)?.label}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                      软件与数据更新端口
                      <span
                        className="rounded-full px-2 py-0.5 font-mono text-[11px] font-medium"
                        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                      >
                        v{APP_VERSION}
                      </span>
                    </div>
                    <div className="type-hint type-caption" style={{ color: 'var(--text-muted)' }}>
                      无名快照：{remotePreset?.version ?? '2026-12-22'} · FOV {remotePreset?.fov ?? 116} · {remotePreset?.resolution ?? '1920x1440 (4:3)'}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={handleCheckAppUpdate}
                      disabled={checkingApp || checkingUpdate || updateBusy}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-medium"
                      style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                    >
                      <RefreshCw className={`h-3 w-3 ${checkingApp ? 'animate-spin' : ''}`} />
                      检查软件更新
                    </button>
                    <button
                      type="button"
                      onClick={handleSyncHotData}
                      disabled={syncingData}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                    >
                      <RefreshCw className={`h-3 w-3 ${syncingData ? 'animate-spin' : ''}`} />
                      同步热更数据
                    </button>
                  </div>
                </div>

                {/* Channel pills */}
                <div className="flex flex-wrap gap-1.5">
                  {UPDATE_CHANNELS.map((ch) => {
                    const active = draft.updateChannel === ch.id;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => handleSelectChannel(ch.id)}
                        className="cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium"
                        style={{
                          borderColor: active ? 'var(--accent-text)' : 'transparent',
                          backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                          color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                        }}
                      >
                        {ch.label}
                      </button>
                    );
                  })}
                </div>

                {/* 3 Reserved Endpoint URLs */}
                <div className="space-y-2">
                  <div>
                    <label className="mb-1 block type-caption" style={{ color: 'var(--text-muted)' }}>
                      1. 软件更新清单端口（latest.json / GitHub Releases API）
                    </label>
                    <input
                      type="text"
                      value={draft.appUpdateUrl}
                      onChange={(e) => setDraft({ ...draft, updateChannel: 'custom', appUpdateUrl: e.target.value })}
                      className="w-full rounded-xl border px-3 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
                      style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block type-caption" style={{ color: 'var(--text-muted)' }}>
                      2. 无名（iHateTheWorld）动态热更端口（presets/noname.json）
                    </label>
                    <input
                      type="text"
                      value={draft.presetSyncUrl}
                      onChange={(e) => setDraft({ ...draft, updateChannel: 'custom', presetSyncUrl: e.target.value })}
                      className="w-full rounded-xl border px-3 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
                      style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block type-caption" style={{ color: 'var(--text-muted)' }}>
                      3. 主播合集热更端口（presets/players.json）
                    </label>
                    <input
                      type="text"
                      value={draft.streamersSyncUrl}
                      onChange={(e) => setDraft({ ...draft, updateChannel: 'custom', streamersSyncUrl: e.target.value })}
                      className="w-full rounded-xl border px-3 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
                      style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block type-caption" style={{ color: 'var(--text-muted)' }}>
                      4. 液体百科选手库热更端口（presets/liquipedia_players.json）
                    </label>
                    <input
                      type="text"
                      value={draft.liquipediaSyncUrl}
                      onChange={(e) => setDraft({ ...draft, updateChannel: 'custom', liquipediaSyncUrl: e.target.value })}
                      className="w-full rounded-xl border px-3 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
                      style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                    />
                  </div>
                </div>

                {/* Auto-check toggle & refresh interval */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={draft.autoCheckUpdatesOnLaunch}
                      onChange={(e) => setDraft({ ...draft, autoCheckUpdatesOnLaunch: e.target.checked })}
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                    启动时自动静默检查软件与预设更新
                  </label>
                  <div className="flex items-center gap-1.5">
                    <span style={{ color: 'var(--text-muted)' }}>选手库自动刷新：</span>
                    <select
                      value={draft.autoRefreshIntervalHours}
                      onChange={(e) => setDraft({ ...draft, autoRefreshIntervalHours: Number(e.target.value) })}
                      className="cursor-pointer rounded-lg border px-2 py-1 text-[11px] outline-none focus:border-[var(--accent)]"
                      style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                    >
                      <option value={6}>每 6 小时</option>
                      <option value={12}>每 12 小时</option>
                      <option value={24}>每 24 小时</option>
                      <option value={0}>仅手动</option>
                    </select>
                  </div>
                </div>

                {/* Status banner */}
                {appUpdate && (
                  <div
                    className="mt-3 flex flex-wrap items-start justify-between gap-2 rounded-xl border px-3 py-2 text-[11px]"
                    style={{
                      borderColor: appUpdate.hasUpdate ? 'var(--accent)' : 'var(--border-subtle)',
                      backgroundColor: appUpdate.hasUpdate ? 'var(--accent-soft)' : 'var(--bg-card)',
                      color: appUpdate.hasUpdate ? 'var(--accent-text)' : 'var(--text-secondary)',
                    }}
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-2">
                      {appUpdate.hasUpdate ? (
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" />
                      )}
                      <div className="min-w-0">
                        {appUpdate.hasUpdate ? (
                          <>
                            <div className="font-semibold">发现新版本 v{appUpdate.latestVersion}</div>
                            {!canAutoInstall(appUpdate) && (
                              <p className="type-hint reading-width">
                                未启用签名验证，暂不支持一键静默更新；请前往官方发布页手动下载。
                              </p>
                            )}
                            {appUpdate.notes && (
                              <p className="type-hint reading-width line-clamp-2">{appUpdate.notes}</p>
                            )}
                          </>
                        ) : appUpdate.status === 'up_to_date' ? (
                          <span>当前已是最新版本 v{appUpdate.currentVersion}</span>
                        ) : (
                          <span>{appUpdate.error ?? '更新端口已预留，绑定正式 GitHub 仓库后即刻生效'}</span>
                        )}
                      </div>
                    </div>
                    {appUpdate.hasUpdate && (
                      <button
                        type="button"
                        disabled={updateBusy || checkingApp || checkingUpdate}
                        onClick={() => handleInstallUpdate(appUpdate)}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-65"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                      >
                        {updateBusy
                          ? updateProgress?.phase === 'installing' ? '正在重启…'
                            : updateProgress?.phase === 'verifying' ? '校验中…'
                            : updateProgress?.total ? `更新中 ${updateProgress.percent ?? 0}%` : '更新中…'
                          : canAutoInstall(appUpdate)
                            ? '一键更新并重启'
                            : '前往官方发布页'}
                        {!updateBusy && !canAutoInstall(appUpdate) && (
                          <ExternalLink className="h-3 w-3" />
                        )}
                      </button>
                    )}
                  </div>
                )}
              </SettingsDrawer>

              <SettingsDrawer icon={FileJson2} title="社区预设导入 / 导出" summary="开源致谢">
                <div className="mb-1 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  社区主播预设导入 / 导出（.json）
                </div>
                <p className="reading-width type-caption" style={{ color: 'var(--text-muted)' }}>
                  针对直播间滚动文字、没有公开 API 的主播，社区玩家可手动整理成 <code className="font-mono">.json</code> 文件相互分享并一键导入侧边栏预设库。
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleExportPreset}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                  >
                    <Download className="h-3.5 w-3.5" />
                    导出当前预设 ({activePlayer.id})
                  </button>
                  <label
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    导入 .json 预设
                    <input type="file" accept=".json,application/json" onChange={handleImportFile} className="hidden" />
                  </label>
                </div>
                <section className="reading-width type-caption" style={{ color: 'var(--text-secondary)' }}>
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
                  <p className="type-hint">
                    本工具开源遵循 MIT 协议，不注入游戏进程、不读写内存；但任何第三方辅助仍无法保证 100% 零反作弊误判，使用前请自行评估。
                  </p>
                  <p className="type-hint">
                    第三方素材、选手档案与参数出处见仓库 <span className="font-mono">THIRD_PARTY_NOTICES.md</span>。如权利人、选手本人或 UP 主认为内容有误或需下架，<strong>可联系修正或移除</strong>：
                    邮箱{' '}
                    <a href="mailto:A3phyx1a@gmail.com" className="font-mono underline hover:text-[var(--accent-text)]">
                      A3phyx1a@gmail.com
                    </a>{' '}
                    · GitHub Issues。
                  </p>
                  <p className="type-hint">
                    AI 协作致谢：<strong>OpenAI Codex（GPT-6.3 Astra、GPT-6.2 Sol）</strong>、<strong>Google Gemini App（Neon）</strong>、<strong>Google Antigravity（Neon、Carbon）</strong>、<strong>Claude Sonnet 5.6</strong>、<strong>Qwen3.5-35B-A3B（本地）</strong> 与 <strong>ChatGPT Dot</strong> 参与了开发、设计、独立审查与测试协作。
                  </p>
                  <p className="type-hint">
                    模型名称按协作工具内显示记录；AI 仅作辅助，最终验证与发布由项目维护者负责。已公开源码及发布记录可在 GitHub 核查。
                  </p>
                  <p className="mt-1 font-medium text-[var(--warning)]">
                    官方免费声明：本软件官方原版永久免费开源（MIT 协议允许在保留版权声明前提下二次分发），若有人将官方原版冒充付费渠道出售给您，请立即退款！
                  </p>
                </section>
              </SettingsDrawer>
            </div>

            <div className="flex shrink-0 justify-end gap-2 px-4 sm:px-6 py-4">
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer rounded-xl px-4 py-2 text-xs font-medium hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                取消
              </button>
              <PressableButton
                onClick={handleSave}
                className="cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold shadow-sm hover:opacity-95"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                保存设置
              </PressableButton>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
