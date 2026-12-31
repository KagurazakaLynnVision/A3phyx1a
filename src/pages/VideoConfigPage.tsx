import { useEffect, useMemo, useState } from 'react';
import {
  Lock,
  Unlock,
  RotateCcw,
  Save,
  Cpu,
  Monitor,
  Check,
  Archive,
  ShieldCheck,
} from 'lucide-react';
import {
  HardwareInfo,
  VIDEO_PRESETS,
  VideoConfigMap,
  VideoPresetId,
  formatCpuDisplay,
  formatDisplaySpec,
  formatGpuDisplay,
  formatRamDisplay,
  recommendVideoPreset,
} from '../data/videoPresets';
import { VideoConfigState, bridge } from '../lib/tauriBridge';
import { SystemUtilizationGauges } from '../components/SystemUtilizationGauges';
import { GlassTooltip } from '../components/ui/GlassTooltip';
import { InfoTip } from '../components/ui/InfoTip';
import { Switch } from '../components/ui/Switch';
import { ConfigHealthCheck } from '../components/ConfigHealthCheck';
import { VideoSettingsEditor } from '../components/VideoSettingsEditor';
import './VideoConfigPage.css';

interface VideoConfigPageProps {
  syncVersion?: number;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

export function VideoConfigPage({ syncVersion = 0, onToast }: VideoConfigPageProps) {
  const [hw, setHw] = useState<HardwareInfo | null>(null);
  const [cfgState, setCfgState] = useState<VideoConfigState | null>(null);
  const [draft, setDraft] = useState<VideoConfigMap>({});
  const [setReadOnly, setSetReadOnly] = useState(true);
  const [preserveAudioGamma, setPreserveAudioGamma] = useState(true);
  const [saving, setSaving] = useState(false);
  const [steamLaunch, setSteamLaunch] = useState('');

  useEffect(() => {
    (async () => {
      const [h, s, st] = await Promise.all([
        bridge.getHardwareInfo(),
        bridge.getVideoConfigState(),
        bridge.listSteamAccounts(),
      ]);
      setHw(h);
      setCfgState(s);
      setDraft({ ...s.config });
      setSteamLaunch(st.accounts[0]?.launchOptions ?? '');
      setSetReadOnly(true);
    })();
  }, [syncVersion]);

  const rec = useMemo(() => (hw ? recommendVideoPreset(hw) : null), [hw]);

  const handleSelectPreset = (id: VideoPresetId) => {
    const preset = VIDEO_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    const next = { ...preset.config };
    if (preserveAudioGamma && cfgState?.config) {
      if (cfgState.config['setting.sound_volume']) next['setting.sound_volume'] = cfgState.config['setting.sound_volume'];
      if (cfgState.config['setting.gamma']) next['setting.gamma'] = cfgState.config['setting.gamma'];
    }
    setDraft(next);
    onToast(`已载入「${preset.name}」，尚未应用`, 'info');
  };

  const handleApply = async () => {
    setSaving(true);
    try {
      const next = await bridge.applyVideoConfig(draft, setReadOnly, preserveAudioGamma);
      setCfgState(next);
      setDraft({ ...next.config });
      onToast(
        setReadOnly ? '画质已应用，文件已设为只读' : '画质已应用，文件可编辑',
        'success'
      );
    } catch (e) {
      onToast(`写入失败：${String(e)}`, 'warning');
    } finally {
      setSaving(false);
    }
  };

  const handleRestore = async () => {
    const next = await bridge.restoreVideoConfigBackup();
    setCfgState(next);
    setDraft({ ...next.config });
    onToast('已恢复首次修改前的 videoconfig.txt 备份', 'success');
  };

  const handleBackupNow = async () => {
    const next = await bridge.backupVideoConfigNow('手动备份画质设置');
    setCfgState(next);
    onToast('已创建带日期的画质备份', 'success');
  };

  const handleRestoreById = async (id: string, createdAt: string) => {
    const next = await bridge.restoreVideoConfigById(id);
    setCfgState(next);
    setDraft({ ...next.config });
    onToast(`已还原至 ${createdAt} 的画质备份（并重新锁定只读）`, 'success');
  };

  const handleToggleLockNow = async (checked: boolean) => {
    setSetReadOnly(checked);
    await bridge.setVideoConfigReadOnly(checked);
    setCfgState((prev) => (prev ? { ...prev, readOnly: checked } : prev));
    onToast(checked ? '已为 videoconfig.txt 开启只读保护' : '已解除 videoconfig.txt 只读属性', 'info');
  };

  return (
    <div className="video-page">
      {cfgState?.backupWarning && (
        <div role="status" className="rounded-lg border border-[var(--border-subtle)] px-3.5 py-2 text-xs" style={{ background: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
          {cfgState.backupWarning}
        </div>
      )}

      {/* Compact Mingo Header */}
      <header className="video-page-head">
        <div>
          <h1 className="video-page-title">画质与调色</h1>
          <p className="video-page-sub">应用前自动备份，选择预设仅载入草稿</p>
        </div>

        <div className="video-actions">
          <button type="button" onClick={handleBackupNow} className="video-btn">
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
            备份当前画质
          </button>
          {cfgState?.hasInitialBackup && (
            <button type="button" onClick={handleRestore} className="video-btn">
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              还原初始备份
            </button>
          )}
          <button
            type="button"
            onClick={handleApply}
            disabled={saving || !Object.keys(draft).length}
            className="video-btn-primary primary-action"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            {saving ? '写入中…' : setReadOnly ? '应用并锁定只读' : '应用配置'}
          </button>
        </div>
      </header>

      {/* Compact 2-column preset selector */}
      <section aria-label="画质预设" className="video-preset-grid">
        {VIDEO_PRESETS.map((preset, index) => {
          const active = Object.entries(preset.config).every(([key, value]) =>
            key === 'setting.sound_volume' || key === 'setting.gamma' || draft[key] === value
          );
          return (
            <GlassTooltip
              key={preset.id}
              delay={300}
              placement={index < 2 ? 'top' : 'bottom'}
              content={
                <div className="space-y-1 text-xs leading-relaxed">
                  <strong className="text-sm">{preset.subtitle}</strong>
                  <div>{preset.description}</div>
                </div>
              }
            >
              <button
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectPreset(preset.id)}
                className="video-preset-row"
              >
                <span className="min-w-0">
                  <span className="video-preset-name">{preset.name}</span>
                  {active && (
                    <span className="preset-summary mt-0.5 text-xs text-[var(--text-secondary)]">
                      {preset.subtitle}
                    </span>
                  )}
                </span>
                <span className="video-preset-meta">
                  {rec?.presetId === preset.id && <span className="video-preset-rec">推荐</span>}
                  <span className="video-preset-check" aria-hidden="true">
                    {active && <Check size={12} />}
                  </span>
                </span>
              </button>
            </GlassTooltip>
          );
        })}
      </section>

      <VideoSettingsEditor
        draft={draft}
        preserveAudioGamma={preserveAudioGamma}
        onChange={(key, value) => setDraft(prev => ({ ...prev, [key]: value }))}
      />

      {/* Hardware & read-only status strip */}
      <section aria-label="本机硬件与文件保护" className="video-status-split">
        <div className="video-hw-pane">
          <div className="video-section-head">
            <h2 className="video-section-title">
              <Cpu className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
              本机硬件
            </h2>
            {rec && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-text)]">
                推荐依据 <InfoTip label="查看硬件推荐依据" content={rec.reason} />
              </span>
            )}
          </div>
          <SystemUtilizationGauges />
          {hw && (
            <div className="video-hw-specs">
              <div className="video-hw-spec">
                <div className="video-hw-spec-label">显卡 / 显存</div>
                <div className="video-hw-spec-val" title={formatGpuDisplay(hw)}>
                  {formatGpuDisplay(hw)}
                </div>
              </div>
              <div className="video-hw-spec">
                <div className="video-hw-spec-label">处理器</div>
                <div className="video-hw-spec-val" title={formatCpuDisplay(hw)}>
                  {formatCpuDisplay(hw)}
                </div>
              </div>
              <div className="video-hw-spec">
                <div className="video-hw-spec-label">
                  <Monitor className="h-3 w-3" aria-hidden="true" /> 显示器
                </div>
                <div className="video-hw-spec-val font-mono">
                  {formatDisplaySpec(hw)}
                </div>
              </div>
              <div className="video-hw-spec">
                <div className="video-hw-spec-label">内存</div>
                <div className="video-hw-spec-val font-mono">{formatRamDisplay(hw)}</div>
              </div>
            </div>
          )}
        </div>

        <div className="video-lock-pane">
          <div>
            <div className="video-lock-row">
              <span
                className="inline-flex items-center gap-1.5 text-xs font-semibold"
                style={{ color: setReadOnly ? 'var(--success)' : 'var(--warning)' }}
              >
                {setReadOnly ? <Lock className="h-3.5 w-3.5" aria-hidden="true" /> : <Unlock className="h-3.5 w-3.5" aria-hidden="true" />}
                {setReadOnly ? '只读保护已开启' : '未锁定只读'}
              </span>
              <Switch checked={setReadOnly} onChange={handleToggleLockNow} label="保存后锁定只读" />
            </div>
            <details className="mt-2.5 text-xs text-[var(--text-muted)]">
              <summary className="cursor-pointer select-none hover:text-[var(--text-secondary)]">配置文件位置</summary>
              <p className="mt-1 break-all font-mono">{cfgState?.path ?? '定位中…'}</p>
              <p className="mt-1">Reflex、色盲模式和灵敏度需在游戏中设置。</p>
            </details>
          </div>
          <label className="video-lock-option">
            <span>保留原音量与亮度 (gamma)</span>
            <Switch checked={preserveAudioGamma} onChange={setPreserveAudioGamma} />
          </label>
        </div>
      </section>

      {/* One-click Config Health Check */}
      <ConfigHealthCheck cfgState={cfgState} launchOptions={steamLaunch} />

      {/* Single-hairline dated backup history */}
      <section aria-labelledby="video-backup-heading" className="video-section">
        <div className="video-section-head">
          <h2 id="video-backup-heading" className="video-section-title">
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--success)]" aria-hidden="true" />
            我的画质备份历史（按日期保留，防误删）
          </h2>
          <span className="font-mono text-xs text-[var(--text-muted)]">
            {cfgState?.backups.length ?? 0} 份
          </span>
        </div>
        {cfgState && cfgState.backups.length > 0 ? (
          <div className="video-backup-list">
            {cfgState.backups.slice(0, 8).map((b) => (
              <div key={b.id} className="video-backup-row">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-[var(--text-primary)]">{b.note}</span>
                    {b.isInitial && (
                      <span
                        className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium"
                        style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                      >
                        受保护
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[11px] text-[var(--text-muted)]">{b.createdAt}</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRestoreById(b.id, b.createdAt)}
                  className="video-btn shrink-0"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  还原
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="video-backup-empty">
            暂无历史快照。点击「备份当前画质」或每次应用预设时都会自动生成带日期的备份。
          </div>
        )}
      </section>
    </div>
  );
}
