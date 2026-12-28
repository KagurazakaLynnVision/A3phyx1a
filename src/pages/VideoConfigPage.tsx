import { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Lock,
  Unlock,
  RotateCcw,
  Save,
  ChevronDown,
  ChevronUp,
  Cpu,
  Monitor,
  Check,
  Info,
  Archive,
  ShieldCheck,
} from 'lucide-react';
import {
  HardwareInfo,
  VIDEO_CONFIG_SCHEMA,
  VIDEO_PRESETS,
  VideoConfigMap,
  VideoPresetId,
  recommendVideoPreset,
} from '../data/videoPresets';
import { VideoConfigState, bridge } from '../lib/tauriBridge';
import { GlassTooltip } from '../components/ui/GlassTooltip';
import { InfoTip } from '../components/ui/InfoTip';
import { Switch } from '../components/ui/Switch';
import { ConfigHealthCheck } from '../components/ConfigHealthCheck';
import { useMotionDisabled } from '../hooks/useMotionDisabled';

interface VideoConfigPageProps {
  syncVersion?: number;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const GROUPS = ['纹理与模型', '光影与雾效', '粒子与物理', '显示与同步', '高级与基础'] as const;

export function VideoConfigPage({ syncVersion = 0, onToast }: VideoConfigPageProps) {
  const noMotion = useMotionDisabled();
  const [hw, setHw] = useState<HardwareInfo | null>(null);
  const [cfgState, setCfgState] = useState<VideoConfigState | null>(null);
  const [draft, setDraft] = useState<VideoConfigMap>({});
  const [setReadOnly, setSetReadOnly] = useState(true);
  const [preserveAudioGamma, setPreserveAudioGamma] = useState(true);
  const [editorOpen, setEditorOpen] = useState(false);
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
    <div className="space-y-6">
      {cfgState?.backupWarning && (
        <div role="status" className="rounded-xl px-4 py-2 text-xs" style={{ background: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
          {cfgState.backupWarning}
        </div>
      )}
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            画质与调色
          </h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            应用前自动备份
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleBackupNow}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-card)' }}
          >
            <Archive className="h-3.5 w-3.5" />
            备份当前画质
          </button>
          {cfgState?.hasInitialBackup && (
            <button
              type="button"
              onClick={handleRestore}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-card)' }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              还原初始备份
            </button>
          )}
          <button
            type="button"
            onClick={handleApply}
            disabled={saving || !Object.keys(draft).length}
            className="inline-flex cursor-pointer items-center gap-2 rounded-2xl px-4 py-2 text-xs font-semibold shadow-sm transition-opacity hover:opacity-92 disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? '写入中…' : setReadOnly ? '应用并锁定只读' : '应用配置'}
          </button>
        </div>
      </div>

      <section aria-label="画质预设" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {VIDEO_PRESETS.map((preset, index) => {
          const active = Object.entries(preset.config).every(([key, value]) =>
            key === 'setting.sound_volume' || key === 'setting.gamma' || draft[key] === value
          );
          return (
            <GlassTooltip key={preset.id} delay={300} placement={index < 2 ? 'top' : 'bottom'}
              content={<div className="space-y-1.5 text-xs leading-relaxed">
                <strong className="text-sm">{preset.subtitle}</strong>
                <div>{preset.description}</div>
              </div>}>
              <button type="button" aria-pressed={active} onClick={() => handleSelectPreset(preset.id)}
                className="gemini-surface gemini-surface-interactive flex min-h-24 cursor-pointer items-center justify-between gap-3 rounded-3xl px-6 py-5 text-left"
                style={{ borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                  boxShadow: active ? '0 0 0 1px var(--accent)' : undefined }}>
                <span className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">{preset.name}</span>
                <span className="flex shrink-0 items-center gap-3">
                  {rec?.presetId === preset.id && <span className="text-xs text-[var(--accent-text)]">推荐</span>}
                  <span className="grid size-5 place-items-center rounded-full border"
                    style={{borderColor: active ? 'var(--accent)' : 'var(--border-strong)',
                      background: active ? 'var(--accent)' : 'transparent', color: 'var(--accent-fg)'}}>
                    {active && <Check size={14}/>}
                  </span>
                </span>
              </button>
            </GlassTooltip>
          );
        })}
      </section>

      {/* Hardware & file status strip */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="gemini-surface col-span-2 rounded-3xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
              <Cpu className="h-4 w-4" style={{ color: 'var(--accent)' }} />
              本机硬件
            </span>
            {rec && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
              >
                推荐依据 <InfoTip label="查看硬件推荐依据" content={rec.reason}/>
              </span>
            )}
          </div>
          {hw && (
            <>
              <div className="grid grid-cols-2 gap-3 text-xs xl:grid-cols-4">
                <div className="rounded-2xl p-2.5" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                  <div style={{ color: 'var(--text-muted)' }}>显卡 / 显存</div>
                  <div className="mt-0.5 truncate font-semibold" style={{ color: 'var(--text-primary)' }} title={hw.gpu}>
                    {hw.gpu.replace('NVIDIA GeForce ', '')} · {hw.vramGb}G
                  </div>
                </div>
                <div className="rounded-2xl p-2.5" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                  <div style={{ color: 'var(--text-muted)' }}>处理器</div>
                  <div className="mt-0.5 truncate font-semibold" style={{ color: 'var(--text-primary)' }} title={hw.cpu}>
                    {hw.cpu.split(' (')[0]}
                  </div>
                </div>
                <div className="rounded-2xl p-2.5" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                  <div className="flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                    <Monitor className="h-3 w-3" /> 显示器
                  </div>
                  <div className="mt-0.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {hw.monitorWidth}×{hw.monitorHeight} @ {hw.refreshRate}Hz
                  </div>
                </div>
                <div className="rounded-2xl p-2.5" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                  <div style={{ color: 'var(--text-muted)' }}>内存</div>
                  <div className="mt-0.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {hw.ramGb} GB
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Read-only lock card */}
        <div className="gemini-surface flex flex-col justify-between rounded-3xl p-5">
          <div>
            <div className="flex items-center justify-between">
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold"
                style={{
                  backgroundColor: setReadOnly ? 'var(--success-soft)' : 'var(--warning-soft)',
                  color: setReadOnly ? 'var(--success)' : 'var(--warning)',
                }}
              >
                {setReadOnly ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                {setReadOnly ? '只读保护已开启' : '未锁定只读'}
              </span>
              <Switch checked={setReadOnly} onChange={handleToggleLockNow} label="保存后锁定只读" />
            </div>
            <details className="mt-3 text-xs text-[var(--text-muted)]">
              <summary className="cursor-pointer">配置文件位置</summary>
              <p className="break-all font-mono">{cfgState?.path ?? '定位中…'}</p>
              <p>Reflex、色盲模式和灵敏度需在游戏中设置。</p>
            </details>
          </div>
          <label className="mt-3 flex cursor-pointer items-center justify-between rounded-2xl px-3 py-2 text-xs" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
            <span>保留原音量与亮度 (gamma)</span>
            <Switch checked={preserveAudioGamma} onChange={setPreserveAudioGamma} />
          </label>
        </div>
      </div>

      {/* One-click Config Health Check */}
      <ConfigHealthCheck cfgState={cfgState} launchOptions={steamLaunch} />

      {/* Dated backup history */}
      <div className="gemini-surface rounded-3xl p-5">
        <div className="mb-3 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            <ShieldCheck className="h-4 w-4" style={{ color: 'var(--success)' }} />
            我的画质备份历史（按日期保留，防误删）
          </span>
          <span className="rounded-full px-2.5 py-0.5 font-mono text-[11px]" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}>
            {cfgState?.backups.length ?? 0} 份
          </span>
        </div>
        {cfgState && cfgState.backups.length > 0 ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {cfgState.backups.slice(0, 8).map((b) => (
              <div
                key={b.id}
                className="flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs"
                style={{
                  backgroundColor: 'var(--bg-card-subtle)',
                  borderColor: b.isInitial ? 'var(--success)' : 'var(--border-subtle)',
                }}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>{b.note}</span>
                    {b.isInitial && (
                      <span className="shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium" style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}>
                        受保护
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>{b.createdAt}</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRestoreById(b.id, b.createdAt)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-card)' }}
                >
                  <RotateCcw className="h-3 w-3" />
                  还原
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed p-4 text-center text-xs" style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}>
            暂无历史快照。点击「备份当前画质」或每次应用预设时都会自动生成带日期的备份。
          </div>
        )}
      </div>

      {/* Expandable parameter editor */}
      <div className="gemini-surface rounded-3xl">
        <button
          type="button"
          onClick={() => setEditorOpen((v) => !v)}
          className="flex w-full cursor-pointer items-center justify-between px-5 py-4 text-left"
        >
          <div>
            <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              参数逐项微调与中文注释
            </div>
            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
              展开后可自定义每一项 videoconfig 字段（共 {Object.keys(draft).length || 42} 项），悬浮问号查看中文说明。
            </div>
          </div>
          {editorOpen ? (
            <ChevronUp className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
          ) : (
            <ChevronDown className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
          )}
        </button>

        <AnimatePresence initial={false}>
          {editorOpen && (
            <motion.div
              initial={noMotion ? false : { opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={noMotion ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: noMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="border-t"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="space-y-6 p-5">
                {GROUPS.map((group) => {
                  const fields = VIDEO_CONFIG_SCHEMA.filter((f) => f.group === group);
                  return (
                    <div key={group}>
                      <h3 className="mb-3 text-xs font-semibold tracking-wide" style={{ color: 'var(--accent-text)' }}>
                        {group}
                      </h3>
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {fields.map((field) => (
                          <div
                            key={field.key}
                            className="flex flex-col gap-1.5 rounded-2xl border p-3"
                            style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                                {field.label}
                              </span>
                              <span title={field.description} className="cursor-help opacity-60 hover:opacity-100">
                                <Info className="h-3.5 w-3.5" style={{ color: 'var(--text-muted)' }} />
                              </span>
                            </div>
                            {field.type === 'select' && field.options ? (
                              <select
                                value={draft[field.key] ?? ''}
                                onChange={(e) => setDraft({ ...draft, [field.key]: e.target.value })}
                                className="rounded-xl border px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
                                style={{
                                  backgroundColor: 'var(--bg-card)',
                                  borderColor: 'var(--border-subtle)',
                                  color: 'var(--text-primary)',
                                }}
                              >
                                {field.options.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                                {!field.options.some((o) => o.value === (draft[field.key] ?? '')) && draft[field.key] !== undefined && (
                                  <option value={draft[field.key]}>{draft[field.key]}（当前值）</option>
                                )}
                              </select>
                            ) : (
                              <input
                                type="text"
                                value={draft[field.key] ?? ''}
                                onChange={(e) => setDraft({ ...draft, [field.key]: e.target.value })}
                                className="rounded-xl border px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[var(--accent)]"
                                style={{
                                  backgroundColor: 'var(--bg-card)',
                                  borderColor: 'var(--border-subtle)',
                                  color: 'var(--text-primary)',
                                }}
                              />
                            )}
                            <p className="text-[10.5px] leading-snug" style={{ color: 'var(--text-muted)' }}>
                              {field.description}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
