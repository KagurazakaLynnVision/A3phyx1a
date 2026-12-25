import React, { useEffect, useMemo, useState } from 'react';
import { Music, Play, Search, Square, Upload, Volume2, X, Zap } from 'lucide-react';
import {
  BUILTIN_PRESET_LABELS,
  LEGEND_SKILL_DEFS,
  attachCustomAudioFile,
  attachCustomSkillAudioFile,
  clearCustomAudioFile,
  clearCustomSkillAudioFile,
  ensureSoundboardListeners,
  getSkillRule,
  getSoundboardSnapshot,
  setSoundboardMasterEnabled,
  stopAllSounds,
  subscribeSoundboard,
  triggerLegendSkillSound,
  triggerSoundEvent,
  updateSkillRule,
  updateSoundRule,
  type SkillSlot,
  type SoundPresetId,
  type SoundRule,
} from '../lib/eventSoundBoard';

interface EventSoundboardCardProps {
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

type SoundboardTab = 'events' | 'legends';

const ALL_PRESET_IDS = Object.keys(BUILTIN_PRESET_LABELS) as SoundPresetId[];

function legendIconSrc(slug: string): string {
  return `${import.meta.env.BASE_URL}legends/${slug}.webp`;
}

export const EventSoundboardCard: React.FC<EventSoundboardCardProps> = ({ onToast }) => {
  const [snap, setSnap] = useState(getSoundboardSnapshot);
  const [subTab, setSubTab] = useState<SoundboardTab>('legends');
  const [selectedSlug, setSelectedSlug] = useState<string>('revenant');
  const [legendQuery, setLegendQuery] = useState<string>('');

  useEffect(() => {
    ensureSoundboardListeners();
    return subscribeSoundboard(() => setSnap(getSoundboardSnapshot()));
  }, []);

  const filteredLegends = useMemo(() => {
    const q = legendQuery.trim().toLowerCase();
    if (!q) return LEGEND_SKILL_DEFS;
    return LEGEND_SKILL_DEFS.filter(
      (l) =>
        l.nameZh.toLowerCase().includes(q) ||
        l.nameEn.toLowerCase().includes(q) ||
        l.qName.toLowerCase().includes(q) ||
        l.ultName.toLowerCase().includes(q),
    );
  }, [legendQuery]);

  const activeLegend = useMemo(
    () => LEGEND_SKILL_DEFS.find((l) => l.slug === selectedSlug) ?? LEGEND_SKILL_DEFS[0],
    [selectedSlug],
  );

  const configuredSkills = useMemo(() => {
    return Object.values(snap.skillRules).filter((r) => r.enabled || r.customName || r.hotkey);
  }, [snap.skillRules]);

  const handleUploadEvent = (eventId: SoundRule['eventId'], file: File | undefined) => {
    if (!file) return;
    attachCustomAudioFile(eventId, file);
    onToast?.(`已绑定本地音效：${file.name}`, 'success');
  };

  const handleUploadSkill = (slug: string, slot: SkillSlot, file: File | undefined) => {
    if (!file) return;
    attachCustomSkillAudioFile(slug, slot, file);
    const def = LEGEND_SKILL_DEFS.find((l) => l.slug === slug);
    onToast?.(`已绑定「${def?.nameZh ?? slug} ${slot === 'q' ? 'Q' : '大招'}」：${file.name}`, 'success');
  };

  const renderSkillCard = (slug: string, slot: SkillSlot, title: string, abilityName: string) => {
    const rule = snap.skillRules[`${slug}:${slot}`] ?? getSkillRule(slug, slot);
    const isUlt = slot === 'ult';

    return (
      <div
        key={`${slug}:${slot}`}
        className="gemini-surface flex flex-col gap-3 rounded-3xl border p-4"
        style={{
          borderColor: rule.enabled ? (isUlt ? 'var(--danger)' : 'var(--accent)') : 'var(--border-subtle)',
          backgroundImage: rule.enabled && isUlt ? 'radial-gradient(280px 120px at 100% 0%, var(--danger-soft), transparent 70%)' : undefined,
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-bold">
              <input
                type="checkbox"
                checked={rule.enabled}
                onChange={(e) => updateSkillRule(slug, slot, { enabled: e.target.checked })}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span
                className="rounded-md px-1.5 py-0.5 font-mono text-[10px] font-extrabold"
                style={{
                  backgroundColor: isUlt ? 'var(--danger-soft)' : 'var(--accent-soft)',
                  color: isUlt ? 'var(--danger)' : 'var(--accent-text)',
                }}
              >
                {isUlt ? '大招 / Ult' : 'Q / 战术'}
              </span>
              <span className="truncate">{title}</span>
            </label>
            <div className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              技能名：{abilityName}
            </div>
          </div>

          <button
            type="button"
            onClick={() => triggerLegendSkillSound(slug, slot, '手动试听', true)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition-colors hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
          >
            <Play className="h-3 w-3" />
            试听
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={rule.presetId}
            onChange={(e) => updateSkillRule(slug, slot, { presetId: e.target.value as SoundPresetId })}
            aria-label={`${title} 绑定音效`}
            className="min-w-[160px] flex-1 cursor-pointer rounded-xl border px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          >
            {ALL_PRESET_IDS.map((k) => (
              <option key={k} value={k} disabled={k === 'custom' && !rule.customName}>
                {k === 'custom' && rule.customName ? `本地歌曲：${rule.customName}` : BUILTIN_PRESET_LABELS[k]}
              </option>
            ))}
          </select>

          <label
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
          >
            <Upload className="h-3 w-3" />
            换本地歌
            <input
              type="file"
              accept="audio/*"
              className="sr-only"
              onChange={(e) => {
                handleUploadSkill(slug, slot, e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>

          {rule.customName && (
            <button
              type="button"
              onClick={() => clearCustomSkillAudioFile(slug, slot)}
              className="inline-flex cursor-pointer items-center justify-center rounded-xl border p-1.5 hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
              title="移除自定义歌曲"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          <label className="flex min-w-[130px] flex-1 items-center gap-2">
            <Volume2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={rule.volume}
              onChange={(e) => updateSkillRule(slug, slot, { volume: Number(e.target.value) })}
              className="w-full accent-[var(--accent)]"
            />
            <span className="w-8 text-right font-mono tabular-nums">{Math.round(rule.volume * 100)}%</span>
          </label>

          <label className="flex items-center gap-1.5">
            <span style={{ color: 'var(--text-muted)' }}>热键</span>
            <input
              type="text"
              maxLength={6}
              placeholder="如 Q / Z"
              value={rule.hotkey}
              onChange={(e) => updateSkillRule(slug, slot, { hotkey: e.target.value.toUpperCase() })}
              className="w-16 rounded-lg border px-1.5 py-0.5 text-center font-mono text-[11px] outline-none focus:border-[var(--accent)]"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
          </label>

          <label className="flex items-center gap-1">
            <span style={{ color: 'var(--text-muted)' }}>冷却</span>
            <input
              type="number"
              min={0}
              max={180}
              step={0.5}
              value={rule.cooldownSec}
              onChange={(e) => updateSkillRule(slug, slot, { cooldownSec: Math.max(0, Number(e.target.value) || 0) })}
              className="w-13 rounded-lg border px-1 py-0.5 text-center font-mono tabular-nums outline-none"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
            <span style={{ color: 'var(--text-muted)' }}>秒</span>
          </label>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header + Master toggle (defaults OFF) */}
      <div className="gemini-surface flex flex-wrap items-center justify-between gap-3 rounded-3xl p-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Music className="h-5 w-5" style={{ color: 'var(--accent)' }} />
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              事件触发放歌 / 整活音效
            </h2>
          </div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            总开关默认<strong>关闭</strong>。开启后可区分通用对局事件与<strong>各角色 Q / 大招技能</strong>分别播放内置音效或本地歌曲（mp3 / wav / ogg，零内存读取）。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => stopAllSounds()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-2 text-xs font-medium hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            <Square className="h-3.5 w-3.5" />
            停止播放
          </button>
          <button
            type="button"
            aria-pressed={snap.masterEnabled}
            onClick={() => setSoundboardMasterEnabled(!snap.masterEnabled)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-4 py-2 text-xs font-semibold transition-colors"
            style={{
              borderColor: snap.masterEnabled ? 'var(--accent)' : 'var(--border-strong)',
              backgroundColor: snap.masterEnabled ? 'var(--accent)' : 'var(--bg-card-subtle)',
              color: snap.masterEnabled ? 'var(--accent-fg)' : 'var(--text-secondary)',
            }}
          >
            {snap.masterEnabled ? '总开关：已开启' : '总开关：已关闭'}
          </button>
        </div>
      </div>

      {/* Sub-tabs: Legend Skills vs General Events */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex rounded-2xl border p-1"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}
        >
          <button
            type="button"
            onClick={() => setSubTab('legends')}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors"
            style={{
              backgroundColor: subTab === 'legends' ? 'var(--accent)' : 'transparent',
              color: subTab === 'legends' ? 'var(--accent-fg)' : 'var(--text-secondary)',
            }}
          >
            <Zap className="h-3.5 w-3.5" />
            角色技能 Q / 大招（{configuredSkills.length} 条已配）
          </button>
          <button
            type="button"
            onClick={() => setSubTab('events')}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors"
            style={{
              backgroundColor: subTab === 'events' ? 'var(--accent)' : 'transparent',
              color: subTab === 'events' ? 'var(--accent-fg)' : 'var(--text-secondary)',
            }}
          >
            <Music className="h-3.5 w-3.5" />
            通用事件（{snap.rules.length}）
          </button>
        </div>
      </div>

      {subTab === 'legends' ? (
        <div className="space-y-4">
          {/* Legend picker */}
          <div className="gemini-surface space-y-3 rounded-3xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 opacity-50" />
                <input
                  type="text"
                  value={legendQuery}
                  onChange={(e) => setLegendQuery(e.target.value)}
                  placeholder="搜索传奇或技能（如 亡灵、暗影扑击、锻造暗影、恶灵…）"
                  className="w-full rounded-2xl border py-1.5 pl-9 pr-3 text-xs outline-none focus:border-[var(--accent)]"
                  style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                />
              </div>
              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                点选传奇后分别设置 Q 与大招音效（红点 = 已配置）
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {filteredLegends.map((leg) => {
                const active = leg.slug === activeLegend.slug;
                const qR = snap.skillRules[`${leg.slug}:q`];
                const uR = snap.skillRules[`${leg.slug}:ult`];
                const hasCfg = Boolean(qR?.enabled || uR?.enabled || qR?.customName || uR?.customName);
                return (
                  <button
                    key={leg.slug}
                    type="button"
                    onClick={() => setSelectedSlug(leg.slug)}
                    className="relative inline-flex cursor-pointer items-center gap-1.5 rounded-full border py-1 pl-1 pr-2.5 text-[11px] font-medium transition-colors"
                    style={{
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                      color: active ? 'var(--accent-text)' : 'var(--text-primary)',
                    }}
                  >
                    <img
                      src={legendIconSrc(leg.slug)}
                      alt=""
                      className="h-5 w-5 rounded-full object-cover object-top"
                      loading="lazy"
                    />
                    <span>{leg.nameZh}</span>
                    {hasCfg && (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: 'var(--danger)' }}
                        aria-label="已配置技能音效"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active legend Q & Ultimate cards */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {renderSkillCard(activeLegend.slug, 'q', `${activeLegend.nameZh} · Q`, activeLegend.qName)}
            {renderSkillCard(activeLegend.slug, 'ult', `${activeLegend.nameZh} · 大招`, activeLegend.ultName)}
          </div>

          <div
            role="note"
            className="rounded-2xl border px-4 py-2.5 text-[11px] leading-relaxed"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-card-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <strong>触发说明：</strong>为确保零外挂风险与零内存读取，各角色 Q 与大招当前默认通过你绑定的<strong>快捷键（如 Q / Z）</strong>或手动「试听」区分触发；不同角色可独立保存不同的歌曲、音量与冷却时间，互不覆盖。
          </div>

          {/* Configured skills overview */}
          {configuredSkills.length > 0 && (
            <div className="gemini-surface space-y-2 rounded-3xl p-4">
              <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                已配置的角色技能规则（{configuredSkills.length}）
              </div>
              <div className="flex flex-wrap gap-2">
                {configuredSkills.map((sr) => {
                  const def = LEGEND_SKILL_DEFS.find((l) => l.slug === sr.slug);
                  return (
                    <div
                      key={sr.key}
                      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px]"
                      style={{
                        borderColor: sr.enabled ? 'var(--border-strong)' : 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-card)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedSlug(sr.slug)}
                        className="cursor-pointer font-semibold hover:underline"
                      >
                        {def?.nameZh ?? sr.slug} {sr.slot === 'q' ? 'Q' : '大招'}
                      </button>
                      {sr.hotkey && (
                        <span className="rounded bg-[var(--bg-input)] px-1 font-mono text-[10px]">
                          {sr.hotkey}
                        </span>
                      )}
                      <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        {sr.customName || BUILTIN_PRESET_LABELS[sr.presetId]}
                      </span>
                      <button
                        type="button"
                        onClick={() => triggerLegendSkillSound(sr.slug, sr.slot, '快捷试听', true)}
                        className="cursor-pointer text-[var(--accent-text)] hover:opacity-80"
                        title="试听"
                      >
                        <Play className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {snap.rules.map((rule) => (
            <div
              key={rule.eventId}
              className="gemini-surface flex flex-col gap-3 rounded-3xl border p-4"
              style={{
                borderColor: rule.enabled ? 'var(--border-strong)' : 'var(--border-subtle)',
                opacity: rule.enabled ? 1 : 0.72,
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={(e) => updateSoundRule(rule.eventId, { enabled: e.target.checked })}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                      <span>{rule.label}</span>
                    </label>
                    {rule.hotkey && (
                      <span
                        className="rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold"
                        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
                      >
                        {rule.hotkey}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {rule.desc}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => triggerSoundEvent(rule.eventId, '手动试听', true)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
                >
                  <Play className="h-3 w-3" />
                  试听
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={rule.presetId}
                  onChange={(e) => updateSoundRule(rule.eventId, { presetId: e.target.value as SoundPresetId })}
                  aria-label={`${rule.label} 绑定音效`}
                  className="min-w-[160px] flex-1 cursor-pointer rounded-xl border px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
                  style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                >
                  {ALL_PRESET_IDS.map((k) => (
                    <option key={k} value={k} disabled={k === 'custom' && !rule.customName}>
                      {k === 'custom' && rule.customName ? `本地歌曲：${rule.customName}` : BUILTIN_PRESET_LABELS[k]}
                    </option>
                  ))}
                </select>

                <label
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                >
                  <Upload className="h-3 w-3" />
                  换本地歌
                  <input
                    type="file"
                    accept="audio/*"
                    className="sr-only"
                    onChange={(e) => {
                      handleUploadEvent(rule.eventId, e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>

                {rule.customName && (
                  <button
                    type="button"
                    onClick={() => clearCustomAudioFile(rule.eventId)}
                    className="inline-flex cursor-pointer items-center justify-center rounded-xl border p-1.5 hover:bg-[var(--bg-hover)]"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                    title="移除自定义歌曲"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-4 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                <label className="flex flex-1 items-center gap-2">
                  <Volume2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={rule.volume}
                    onChange={(e) => updateSoundRule(rule.eventId, { volume: Number(e.target.value) })}
                    className="w-full accent-[var(--accent)]"
                  />
                  <span className="w-9 text-right font-mono tabular-nums">{Math.round(rule.volume * 100)}%</span>
                </label>
                <label className="flex items-center gap-1.5">
                  <span style={{ color: 'var(--text-muted)' }}>冷却</span>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    step={0.5}
                    value={rule.cooldownSec}
                    onChange={(e) => updateSoundRule(rule.eventId, { cooldownSec: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-14 rounded-lg border px-1.5 py-0.5 text-center font-mono tabular-nums outline-none"
                    style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                  />
                  <span style={{ color: 'var(--text-muted)' }}>秒</span>
                </label>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Recent trigger log */}
      <div className="gemini-surface rounded-3xl p-4">
        <div className="mb-2 flex items-center justify-between text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
          <span>最近触发记录</span>
          <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            {snap.logs.length} 条
          </span>
        </div>
        {snap.logs.length === 0 ? (
          <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            暂无记录。总开关默认关闭；点击「试听」或开启总开关后按下绑定热键/触发事件即可记录。
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {snap.logs.slice(0, 12).map((l) => (
              <span
                key={l.id}
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10.5px] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              >
                <span style={{ color: 'var(--text-muted)' }}>{l.time}</span>
                <span className="font-sans font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {l.label}
                </span>
                <span className="font-sans opacity-70">{l.source}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
