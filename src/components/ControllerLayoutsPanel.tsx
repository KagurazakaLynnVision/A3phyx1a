import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Gamepad2, RotateCcw, ShieldCheck, X } from 'lucide-react';
import {
  APEX_CONTROLLER_SLOTS,
  CONTROLLER_LAYOUT_PRESETS,
  REMAP_TOKEN_CHOICES,
  buildPresetBindingMap,
  formatPadToken,
  getDefaultBindingMap,
  type ControllerLayoutPreset,
  type PadBrand,
} from '../data/controllerLayouts';
import { PadButtonGlyph } from './PadButtonGlyph';
import { ControllerBugSensPanel } from './ControllerBugSensPanel';
import { copyTextSafe } from '../lib/clipboard';

const LS_CUSTOM_KEY = 'apex-studio-controller-custom-v1';
const CUSTOM_PRESET_ID = 'custom';

const isSafeControllerImage = (file: string) => /^[a-zA-Z0-9_-]+\.(webp|png|jpe?g)$/.test(file);
const controllerImageSrc = (file: string) => `${import.meta.env.BASE_URL}controller/${file}`;

const genericPresets = CONTROLLER_LAYOUT_PRESETS.filter((p) => p.group !== 'pro');
const proPresets = CONTROLLER_LAYOUT_PRESETS.filter((p) => p.group === 'pro');
const defaultMap = getDefaultBindingMap();

function loadCustomMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LS_CUSTOM_KEY);
    if (!raw) return getDefaultBindingMap();
    const parsed = JSON.parse(raw) as Record<string, string>;
    return { ...getDefaultBindingMap(), ...parsed };
  } catch {
    return getDefaultBindingMap();
  }
}

function saveCustomMap(map: Record<string, string>) {
  try {
    localStorage.setItem(LS_CUSTOM_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function countDiffs(map: Record<string, string>): number {
  let n = 0;
  for (const slot of APEX_CONTROLLER_SLOTS) {
    if ((map[slot.action] ?? slot.defaultKey) !== slot.defaultKey) n += 1;
  }
  return n;
}

function ScreenshotGallery({ preset }: { preset: ControllerLayoutPreset }) {
  const images = preset.screenshotImages?.filter(({ file }) => isSafeControllerImage(file));
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const [original, setOriginal] = useState(false);
  if (!images?.length) return null;
  const current = images[index];

  return (
    <section className="gemini-surface space-y-4 rounded-3xl p-5 text-xs text-[var(--text-primary)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">{preset.name}（{preset.enName}）</h3>
          <div className="mt-1 flex flex-wrap gap-x-4 text-[var(--text-muted)]">
            {preset.sourceLabel && <span>来源：{preset.sourceLabel}</span>}
            {preset.verifiedDate && <span>核验日期：{preset.verifiedDate}</span>}
          </div>
        </div>
        {preset.sourceUrl && (
          <a
            href={preset.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-xl bg-[var(--accent-soft)] px-3 py-2 font-medium text-[var(--accent-text)] hover:underline"
          >
            查看原视频
          </a>
        )}
      </div>
      <div className={`grid grid-cols-1 gap-4 ${images.length > 1 ? 'md:grid-cols-2' : ''}`}>
        {images.map(({ file, caption }, i) => (
          <figure key={file}>
            <button
              type="button"
              aria-label={`放大查看：${caption}`}
              aria-haspopup="dialog"
              className="block w-full cursor-zoom-in overflow-hidden rounded-2xl focus-visible:outline-[var(--accent)]"
              onClick={() => {
                setIndex(i);
                setOriginal(false);
                if (dialog.current && !dialog.current.open) dialog.current.showModal();
              }}
            >
              <img className="block w-full" src={controllerImageSrc(file)} alt={caption} />
            </button>
            <figcaption className="mt-2 text-[var(--text-secondary)]">{caption}</figcaption>
          </figure>
        ))}
      </div>
      <dialog
        ref={dialog}
        aria-label={`${preset.name} 实拍截图`}
        className="fixed inset-0 m-auto max-h-none w-full max-w-none bg-transparent p-0 text-white backdrop:bg-black/90"
        onClick={(event) => {
          if (event.target instanceof Element && event.target.hasAttribute('data-backdrop')) {
            event.currentTarget.close();
          }
        }}
      >
        <div data-backdrop className="flex h-dvh flex-col gap-3 p-4 md:p-8">
          <div className="flex flex-wrap items-center gap-3">
            <span className="mr-auto">{current.caption}</span>
            <button
              type="button"
              className="cursor-pointer rounded-xl bg-white/15 px-3 py-2 hover:bg-white/25"
              onClick={() => setOriginal((value) => !value)}
            >
              {original ? '适应宽度' : '原始比例'}
            </button>
            <button
              type="button"
              className="cursor-pointer rounded-xl bg-white/15 px-3 py-2 hover:bg-white/25"
              onClick={() => dialog.current?.close()}
            >
              关闭
            </button>
          </div>
          <div data-backdrop key={current.file} tabIndex={0} className="flex flex-1 overflow-auto overscroll-contain">
            <img
              className={`m-auto h-auto shrink-0 ${original ? 'w-auto max-w-none' : 'w-full'}`}
              src={controllerImageSrc(current.file)}
              alt={current.caption}
            />
          </div>
        </div>
      </dialog>
    </section>
  );
}

interface ControllerLayoutsPanelProps {
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

export function ControllerLayoutsPanel({ onToast }: ControllerLayoutsPanelProps) {
  const [selectedId, setSelectedId] = useState<string>('button_puncher');
  const [brand, setBrand] = useState<PadBrand>('ps');
  const [customMap, setCustomMap] = useState<Record<string, string>>(() => loadCustomMap());
  const [editingAction, setEditingAction] = useState<string | null>(null);

  useEffect(() => {
    saveCustomMap(customMap);
  }, [customMap]);

  const isCustom = selectedId === CUSTOM_PRESET_ID;
  const activeProPreset = proPresets.find((p) => p.id === selectedId) ?? null;
  const activeGenericPreset =
    genericPresets.find((p) => p.id === selectedId) ?? genericPresets[0];

  const activeMap = useMemo<Record<string, string>>(() => {
    if (isCustom) return customMap;
    return buildPresetBindingMap(activeGenericPreset);
  }, [isCustom, customMap, activeGenericPreset]);

  const changedActions = useMemo(
    () =>
      APEX_CONTROLLER_SLOTS.filter(
        (slot) => (activeMap[slot.action] ?? slot.defaultKey) !== slot.defaultKey,
      ),
    [activeMap],
  );

  // Detect duplicate physical buttons (ignoring NONE & back-paddle hints)
  const conflictTokens = useMemo(() => {
    const counts = new Map<string, number>();
    for (const slot of APEX_CONTROLLER_SLOTS) {
      const tok = activeMap[slot.action] ?? slot.defaultKey;
      if (tok === 'NONE') continue;
      counts.set(tok, (counts.get(tok) ?? 0) + 1);
    }
    const set = new Set<string>();
    counts.forEach((c, tok) => {
      if (c > 1) set.add(tok);
    });
    return set;
  }, [activeMap]);

  const leftSlots = useMemo(() => APEX_CONTROLLER_SLOTS.filter((s) => s.column === 'left'), []);
  const rightSlots = useMemo(() => APEX_CONTROLLER_SLOTS.filter((s) => s.column === 'right'), []);

  const handleAssignKey = (action: string, token: string) => {
    const base = isCustom ? customMap : { ...activeMap };
    const next = { ...base, [action]: token };
    setCustomMap(next);
    setSelectedId(CUSTOM_PRESET_ID);
    setEditingAction(null);
    onToast(
      `已将「${action}」设为 ${formatPadToken(token, brand)}（已切换为自定义对照）`,
      'info',
    );
  };

  const handleResetCustom = () => {
    setCustomMap(getDefaultBindingMap());
    setEditingAction(null);
    onToast('已重置自定义改键为默认布局', 'success');
  };

  const copyText = async (text: string, msg: string) => {
    const ok = await copyTextSafe(text);
    onToast(ok ? msg : '复制失败，请手动选中复制', ok ? 'success' : 'warning');
  };

  const handleCopy = () => {
    if (activeProPreset) {
      const lines = [
        `Apex 手柄设置参考：${activeProPreset.name} (${activeProPreset.enName})`,
        ...(activeProPreset.sourceLabel ? [`来源：${activeProPreset.sourceLabel}`] : []),
        ...(activeProPreset.sourceUrl ? [activeProPreset.sourceUrl] : []),
        activeProPreset.summary,
        '配套游戏内推荐项：',
        ...activeProPreset.inGameExtras.map((line) => `- ${line}`),
      ];
      void copyText(lines.join('\n'), `已复制「${activeProPreset.name}」手柄设置参考`);
      return;
    }

    const title = isCustom
      ? '自定义改键'
      : `${activeGenericPreset.name} (${activeGenericPreset.enName})`;
    const diffLines = changedActions.map(
      (s) =>
        `  * ${s.action}: ${formatPadToken(s.defaultKey, brand)} → ${formatPadToken(
          activeMap[s.action] ?? s.defaultKey,
          brand,
        )}`,
    );
    const lines = [
      `Apex 控制器预设：${title} [${brand === 'ps' ? 'PlayStation' : 'Xbox'}]`,
      `相比默认改动：${changedActions.length} 项`,
      ...(diffLines.length ? ['变更明细：', ...diffLines] : []),
      '完整键位：',
      ...APEX_CONTROLLER_SLOTS.map(
        (s) =>
          `- ${s.action}: ${formatPadToken(activeMap[s.action] ?? s.defaultKey, brand)}`,
      ),
    ];
    void copyText(lines.join('\n'), `已复制「${title}」手柄键位与变更明细`);
  };

  const renderSlotRow = (slot: (typeof APEX_CONTROLLER_SLOTS)[number], side: 'left' | 'right') => {
    const token = activeMap[slot.action] ?? slot.defaultKey;
    const isChanged = token !== slot.defaultKey;
    const isEditing = editingAction === slot.action;
    const hasConflict = conflictTokens.has(token);
    const labelColor = isChanged ? '#f5a623' : 'rgba(244, 244, 245, 0.88)';

    return (
      <button
        key={slot.action}
        type="button"
        onClick={() => setEditingAction(isEditing ? null : slot.action)}
        className={`group flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
          isEditing
            ? 'bg-white/15 ring-1 ring-[#f5a623]'
            : 'hover:bg-white/8'
        }`}
        title={`点击变更「${slot.action}」按键（默认：${formatPadToken(slot.defaultKey, brand)}）`}
      >
        {side === 'left' ? (
          <>
            <span className="flex min-w-0 items-center gap-1.5 truncate text-[12.5px] font-semibold" style={{ color: labelColor }}>
              <span className="truncate">{slot.action}</span>
              {hasConflict && (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#f87171]" aria-label="按键冲突" />
              )}
            </span>
            <PadButtonGlyph token={token} brand={brand} />
          </>
        ) : (
          <>
            <PadButtonGlyph token={token} brand={brand} />
            <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5 truncate text-right text-[12.5px] font-semibold" style={{ color: labelColor }}>
              {hasConflict && (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#f87171]" aria-label="按键冲突" />
              )}
              <span className="truncate">{slot.action}</span>
            </span>
          </>
        )}
      </button>
    );
  };

  return (
    <div className="space-y-5">
      <div
        role="note"
        className="gemini-surface flex items-start gap-3 rounded-2xl border px-4 py-3.5"
        style={{
          borderColor: 'rgba(217, 119, 6, 0.38)',
          backgroundColor: 'rgba(245, 158, 11, 0.08)',
          color: 'var(--text-secondary)',
        }}
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--warning)' }} />
        <div>
          <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            改不了 · 暂不支持自动写入手柄布局（需在游戏内手动修改）
          </h2>
          <p className="mt-1 text-xs leading-relaxed">
            手柄键位、灵敏度与视镜设定目前都无法由本软件一键写入游戏，仅作对照与改键清单导出。点击右侧任意按键行可模拟换键并保存为「自定义」对比清单，对照去游戏内「设置 → 手柄 → 按键配置」修改。
          </p>
        </div>
      </div>

      {/* Apex-style Controller Preset & Remap Console */}
      <section className="overflow-hidden rounded-[22px] border border-white/15 bg-[#26272b] text-white shadow-xl">
        {/* Top bar */}
        <div className="relative flex flex-wrap items-center justify-between gap-3 border-b border-white/12 bg-[#1f2024] px-5 py-3.5">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-transparent via-white/85 to-transparent" />
          <div className="flex items-center gap-2.5">
            <Gamepad2 className="h-4.5 w-4.5 text-[#f5a623]" />
            <div>
              <h3 className="text-[15px] font-bold tracking-wide text-white">控制器预设</h3>
              <p className="text-[11px] text-white/55">
                {activeProPreset
                  ? `当前浏览：${activeProPreset.name}（实拍截图）`
                  : isCustom
                    ? `自定义改键 · 相对默认改动 ${changedActions.length} 项`
                    : `${activeGenericPreset.name}（${activeGenericPreset.enName}）· 改动 ${changedActions.length} 项`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {changedActions.length > 0 && !activeProPreset && (
              <span className="rounded-full border border-[#f5a623]/45 bg-[#f5a623]/15 px-2.5 py-1 text-[11px] font-semibold text-[#fbbf24] tabular-nums">
                已改 {changedActions.length} 项
              </span>
            )}
            <div className="flex rounded-xl border border-white/15 bg-black/30 p-0.5">
              {(
                [
                  { id: 'ps', label: 'PS (×/○/□/△)' },
                  { id: 'xbox', label: 'Xbox (A/B/X/Y)' },
                ] as const
              ).map((item) => {
                const active = brand === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setBrand(item.id)}
                    className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      active ? 'bg-white text-[#151619]' : 'text-white/65 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-white/20 bg-white/10 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-white/20"
            >
              <Copy className="h-3.5 w-3.5" />
              {activeProPreset ? '复制设置' : '复制改键清单'}
            </button>
          </div>
        </div>

        {/* Main Split: Left preset list + Right 2-column mapping panel */}
        <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-[240px_1fr] lg:p-5">
          {/* Left Preset Rail: Pro players FIRST, then divider, then generic layouts & custom */}
          <div className="flex flex-col gap-1.5" role="listbox" aria-label="手柄布局预设列表">
            {/* Group 1: Pro Players */}
            <div className="px-1 pt-0.5 text-[10px] font-semibold tracking-wider text-white/45">
              职业选手（{proPresets.length}）
            </div>
            {proPresets.map((p) => {
              const active = p.id === selectedId;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    setSelectedId(p.id);
                    setEditingAction(null);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${
                    active
                      ? 'border-[#f5a623]/80 bg-[#261f14] text-white shadow-sm'
                      : 'border-white/15 bg-[#1b1c20]/90 text-white/80 hover:border-[#f5a623]/45 hover:text-white'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate text-[12.5px] font-semibold">{p.name}</div>
                    <div className="truncate font-mono text-[10px] text-white/50">
                      {p.region ? `${p.region} · ` : ''}
                      {p.enName}
                    </div>
                  </div>
                  {active && <Check className="h-4 w-4 shrink-0 text-[#f5a623]" strokeWidth={3} />}
                </button>
              );
            })}

            {/* Divider */}
            <div className="my-1.5 flex items-center gap-2 px-1" role="separator">
              <span className="h-px flex-1 bg-white/12" />
              <span className="shrink-0 text-[10px] font-medium tracking-wider text-white/40">
                其他预设
              </span>
              <span className="h-px flex-1 bg-white/12" />
            </div>

            {/* Group 2: Generic Presets */}
            {genericPresets.map((p) => {
              const active = p.id === selectedId;
              const diffs = countDiffs(buildPresetBindingMap(p));
              return (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    setSelectedId(p.id);
                    setEditingAction(null);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${
                    active
                      ? 'border-white/70 bg-[#141518] text-white shadow-sm'
                      : 'border-white/15 bg-[#1b1c20]/90 text-white/75 hover:border-white/35 hover:text-white'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate text-[12.5px] font-semibold">{p.name}</div>
                    <div className="truncate font-mono text-[10px] text-white/45">
                      {p.enName}
                      {diffs > 0 ? ` · 改${diffs}` : ''}
                    </div>
                  </div>
                  {active && <Check className="h-4 w-4 shrink-0 text-[#f5a623]" strokeWidth={3} />}
                </button>
              );
            })}

            <button
              type="button"
              role="option"
              aria-selected={isCustom}
              onClick={() => {
                setSelectedId(CUSTOM_PRESET_ID);
                setEditingAction(null);
              }}
              className={`mt-1 flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${
                isCustom
                  ? 'border-[#f5a623] bg-[#2a2216] text-[#fde68a]'
                  : 'border-dashed border-white/25 bg-[#1b1c20]/70 text-white/75 hover:border-[#f5a623]/60 hover:text-white'
              }`}
            >
              <div className="min-w-0">
                <div className="truncate text-[12.5px] font-semibold">自定义改键</div>
                <div className="truncate font-mono text-[10px] text-white/50">
                  Custom · 改{countDiffs(customMap)}
                </div>
              </div>
              {isCustom && <Check className="h-4 w-4 shrink-0 text-[#f5a623]" strokeWidth={3} />}
            </button>
          </div>

          {/* Right Panel: Pro screenshot summary when pro selected, else interactive 2-column remap board */}
          {activeProPreset ? (
            <div className="flex flex-col justify-between gap-4 rounded-xl border border-white/10 bg-[#17181b] p-4 sm:p-5">
              <div className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[15px] font-bold text-white">{activeProPreset.name}</span>
                      {activeProPreset.region && (
                        <span className="rounded-full border border-[#f5a623]/40 bg-[#f5a623]/15 px-2 py-0.5 text-[10px] font-semibold text-[#fbbf24]">
                          {activeProPreset.region}
                        </span>
                      )}
                      {activeProPreset.verifiedDate && (
                        <span className="font-mono text-[10.5px] text-white/45">
                          {activeProPreset.verifiedDate}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-white/70">
                      {activeProPreset.summary}
                    </p>
                  </div>
                  {activeProPreset.sourceUrl && (
                    <a
                      href={activeProPreset.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/20"
                    >
                      查看原视频
                    </a>
                  )}
                </div>

                {/* Inline screenshot thumbnails */}
                {activeProPreset.screenshotImages && activeProPreset.screenshotImages.length > 0 && (
                  <div
                    className={`grid grid-cols-1 gap-3 ${
                      activeProPreset.screenshotImages.length > 1 ? 'sm:grid-cols-2' : ''
                    }`}
                  >
                    {activeProPreset.screenshotImages
                      .filter(({ file }) => isSafeControllerImage(file))
                      .map(({ file, caption }) => (
                        <figure key={file} className="overflow-hidden rounded-xl border border-white/10 bg-black/40">
                          <img
                            src={controllerImageSrc(file)}
                            alt={caption}
                            className="block max-h-44 w-full object-contain"
                          />
                          <figcaption className="border-t border-white/10 px-2.5 py-1.5 text-[10.5px] text-white/60">
                            {caption}
                          </figcaption>
                        </figure>
                      ))}
                  </div>
                )}

                {/* Key extras grid */}
                <ul className="grid grid-cols-1 gap-1.5 text-[11.5px] text-white/80 sm:grid-cols-2">
                  {activeProPreset.inGameExtras.map((line) => (
                    <li
                      key={line}
                      className="rounded-lg border border-white/8 bg-white/4 px-2.5 py-1.5"
                    >
                      {line}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5 text-[11px] text-white/50">
                <span>原视频未公开完整按键映射子页，以上为已核验实拍画面参数</span>
                <button
                  type="button"
                  onClick={() => setSelectedId('button_puncher')}
                  className="cursor-pointer rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-white/80 hover:bg-white/15 hover:text-white"
                >
                  切回通用键位表
                </button>
              </div>
            </div>
          ) : (
          <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-[#17181b] p-3.5 sm:p-4">
            <div className="grid grid-cols-1 gap-x-6 gap-y-0.5 sm:grid-cols-2">
              <div className="space-y-0.5">{leftSlots.map((slot) => renderSlotRow(slot, 'left'))}</div>
              <div className="space-y-0.5">{rightSlots.map((slot) => renderSlotRow(slot, 'right'))}</div>
            </div>

            {/* Inline key remapper when a row is clicked */}
            {editingAction && (
              <div className="rounded-xl border border-[#f5a623]/45 bg-[#231f1a] p-3">
                <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#fbbf24]">
                    变更「{editingAction}」按键
                    <span className="ml-2 font-normal text-white/55">
                      默认：{formatPadToken(defaultMap[editingAction] ?? 'NONE', brand)}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditingAction(null)}
                    className="inline-flex cursor-pointer items-center gap-0.5 rounded-lg px-2 py-0.5 text-[11px] text-white/65 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" /> 取消
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {REMAP_TOKEN_CHOICES.map((tok) => {
                    const currentTok = activeMap[editingAction];
                    const selected = currentTok === tok;
                    return (
                      <button
                        key={tok}
                        type="button"
                        onClick={() => handleAssignKey(editingAction, tok)}
                        className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition-colors ${
                          selected
                            ? 'border-[#f5a623] bg-[#f5a623]/25 text-white'
                            : 'border-white/15 bg-white/5 text-white/80 hover:border-white/40 hover:bg-white/12'
                        }`}
                      >
                        <PadButtonGlyph token={tok} brand={brand} compact />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Status / Legend / Conflict footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5 text-[11px] text-white/55">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#f5a623]" />
                  橙色 = 相对默认已变更
                </span>
                {conflictTokens.size > 0 && (
                  <span className="inline-flex items-center gap-1 text-[#f87171]">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    检测到重复按键：{Array.from(conflictTokens).map((t) => formatPadToken(t, brand)).join('、')}
                  </span>
                )}
              </div>
              {isCustom && countDiffs(customMap) > 0 && (
                <button
                  type="button"
                  onClick={handleResetCustom}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-white/75 hover:bg-white/15 hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  重置自定义为默认
                </button>
              )}
            </div>
          </div>
          )}
        </div>
      </section>

      {/* Bug Sensitivity & Per-Optic ADS Comparison Console */}
      <ControllerBugSensPanel onToast={onToast} />

      {/* Pro Screenshot Presets */}
      <section className="gemini-surface rounded-3xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[var(--text-secondary)]">
            海内外职业选手实拍（{proPresets.length} 套 · 点击展开原图）
          </h3>
          {activeProPreset && (
            <button
              type="button"
              onClick={() => setSelectedId('button_puncher')}
              className="cursor-pointer text-[11px] text-[var(--accent-text)] hover:underline"
            >
              收起实拍
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {proPresets.map((p) => {
            const active = p.id === selectedId;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setSelectedId(active ? 'button_puncher' : p.id);
                  setEditingAction(null);
                }}
                className="cursor-pointer rounded-2xl border p-3 text-left transition-[color,background-color,border-color,box-shadow]"
                style={{
                  borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-xs font-semibold" style={{ color: active ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                    {p.name}
                  </span>
                  <span className="font-mono text-[10px]" style={{ color: active ? 'var(--accent-text)' : 'var(--text-muted)' }}>
                    {p.enName}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[10.5px] text-[var(--text-muted)]">
                  <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[var(--accent-text)]">{p.region}</span>
                  <span className="rounded-full border border-[var(--border-subtle)] px-2 py-0.5">实拍截图</span>
                  {p.verifiedDate}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {activeProPreset && <ScreenshotGallery key={activeProPreset.id} preset={activeProPreset} />}

      {/* Usage Tips & In-Game Extras */}
      {(() => {
        const tipPreset = activeProPreset ?? activeGenericPreset;
        return (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="gemini-surface rounded-3xl p-5 text-xs leading-relaxed">
              <div className="mb-2 font-semibold" style={{ color: 'var(--text-primary)' }}>
                适用人群与握法说明
              </div>
              <p className="mb-2 text-[var(--text-muted)]">
                适用：{isCustom ? '自行调整按键映射并保留变更记录的玩家' : tipPreset.recommendedFor}
              </p>
              <p style={{ color: 'var(--text-secondary)' }}>
                {isCustom
                  ? '你当前的自定义键位已自动保存在本地浏览器缓存中；可随时点击上方「复制改键清单」发给队友或对照进游戏内逐项设置。'
                  : tipPreset.summary}
              </p>
              {!isCustom && (
                <p className="mt-2.5 rounded-2xl p-3 text-[11.5px]" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
                  <strong>握法提示：</strong>{tipPreset.gripTip}
                </p>
              )}
              {!isCustom && tipPreset.paddleHint && (
                <p className="mt-2.5 rounded-2xl p-3 text-[11.5px]" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                  <strong>背键映射建议：</strong>{tipPreset.paddleHint}
                </p>
              )}
            </div>

            <div className="gemini-surface rounded-3xl p-5 text-xs">
              <div className="mb-2.5 flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                <ShieldCheck className="h-4 w-4" style={{ color: 'var(--success)' }} />
                配套游戏内推荐项
              </div>
              <ul className="space-y-1.5 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                {(isCustom
                  ? [
                      '互动/换弹：Tap to Use & Reload',
                      '蹲：建议 Hold（长按）方便连滑',
                      '震动：关 / 扳机死区：无',
                      '使用背键自带映射时，建议关闭 Steam Input 降延迟',
                    ]
                  : tipPreset.inGameExtras
                ).map((line) => (
                  <li key={line}>• {line}</li>
                ))}
              </ul>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
