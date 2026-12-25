import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Copy, RotateCcw, SlidersHorizontal } from 'lucide-react';
import {
  CONTROLLER_SENS_PROFILES,
  LOOK_SENS_LABELS,
  PER_OPTIC_ROWS,
  RESPONSE_CURVE_LABELS,
  TRIGGER_DEADZONE_LABELS,
  type ControllerSensProfile,
  type PerOpticValues,
} from '../data/controllerLayouts';
import { copyTextSafe } from '../lib/clipboard';

const LS_SENS_KEY = 'apex-studio-controller-sens-v1';

function loadSavedSens(): { selectedId: string; draft: ControllerSensProfile } {
  const fallback = {
    selectedId: CONTROLLER_SENS_PROFILES[0].id,
    draft: { ...CONTROLLER_SENS_PROFILES[0], perOptic: { ...CONTROLLER_SENS_PROFILES[0].perOptic } },
  };
  try {
    const raw = localStorage.getItem(LS_SENS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<{ selectedId: string; draft: ControllerSensProfile }>;
    if (parsed.draft && parsed.draft.perOptic && typeof parsed.draft.lookSens === 'number') {
      return {
        selectedId: parsed.selectedId || fallback.selectedId,
        draft: {
          ...fallback.draft,
          ...parsed.draft,
          perOptic: { ...fallback.draft.perOptic, ...parsed.draft.perOptic },
        },
      };
    }
  } catch {
    // Ignore storage errors
  }
  return fallback;
}

interface ControllerBugSensPanelProps {
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const CURVE_ORDER: ControllerSensProfile['curve'][] = [
  'classic',
  'steady',
  'fine_aim',
  'high_velocity',
  'linear',
];

const DEADZONE_ORDER: ControllerSensProfile['triggerDeadzone'][] = ['none', 'small', 'default'];

export function ControllerBugSensPanel({ onToast }: ControllerBugSensPanelProps) {
  const [state, setState] = useState<{ selectedId: string; draft: ControllerSensProfile }>(() => loadSavedSens());
  const { selectedId, draft } = state;
  const setSelectedId = (id: string) => setState((prev) => ({ ...prev, selectedId: id }));
  const setDraft = (updater: ControllerSensProfile | ((prev: ControllerSensProfile) => ControllerSensProfile)) =>
    setState((prev) => ({
      ...prev,
      draft: typeof updater === 'function' ? updater(prev.draft) : updater,
    }));

  useEffect(() => {
    try {
      localStorage.setItem(LS_SENS_KEY, JSON.stringify({ selectedId, draft }));
    } catch {
      // Ignore quota errors
    }
  }, [selectedId, draft]);

  const selectProfile = (profile: ControllerSensProfile) => {
    setSelectedId(profile.id);
    setDraft({ ...profile, perOptic: { ...profile.perOptic } });
  };

  const maxOptic = useMemo(
    () => Math.max(...PER_OPTIC_ROWS.slice(0, 7).map((r) => draft.perOptic[r.key])),
    [draft.perOptic],
  );
  const avgOptic = useMemo(() => {
    const vals = PER_OPTIC_ROWS.slice(0, 7).map((r) => draft.perOptic[r.key]);
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  }, [draft.perOptic]);

  const isBugDetected = draft.perOpticEnabled && draft.adsSens <= 2 && maxOptic >= 2.0;

  const updateField = <K extends keyof ControllerSensProfile>(key: K, val: ControllerSensProfile[K]) => {
    setDraft((prev) => ({ ...prev, [key]: val }));
  };

  const updateOptic = (key: keyof PerOpticValues, val: number) => {
    const clamped = Math.max(0.2, Math.min(10.0, Math.round(val * 10) / 10));
    setDraft((prev) => ({
      ...prev,
      perOpticEnabled: true,
      perOptic: { ...prev.perOptic, [key]: clamped },
    }));
  };

  const stepValue = <T,>(arr: T[], cur: T, delta: number): T => {
    const idx = arr.indexOf(cur);
    const next = (idx + delta + arr.length) % arr.length;
    return arr[next];
  };

  const handleCopy = async () => {
    const lines = [
      `Apex 控制器灵敏度：${draft.lookSens}-${draft.adsSens} ${RESPONSE_CURVE_LABELS[draft.curve]}${
        isBugDetected ? ' 【已开启 Bug 灵敏度】' : draft.perOpticEnabled ? ' 【倍镜独立开】' : ' 【标准】'
      }`,
      `蹲下：${draft.crouch === 'hold' ? '按住' : '切换'} | 瞄准：${draft.aim === 'hold' ? '按住' : '切换'} | 生存栏位：${draft.survivalSlot ? '开' : '关'} | LT/RT死角：${TRIGGER_DEADZONE_LABELS[draft.triggerDeadzone]}`,
      `视镜设定 (Per-Optic)：${draft.perOpticEnabled ? '开' : '关'}`,
      ...(draft.perOpticEnabled
        ? PER_OPTIC_ROWS.map((r) => `- ${r.label}: ${draft.perOptic[r.key].toFixed(1)}`)
        : []),
    ];
    const ok = await copyTextSafe(lines.join('\n'));
    onToast(ok ? '已复制灵敏度与倍镜设置参数' : '复制失败，请手动选中复制', ok ? 'success' : 'warning');
  };

  const activePreset = CONTROLLER_SENS_PROFILES.find((p) => p.id === selectedId);
  const isModified =
    !activePreset ||
    draft.lookSens !== activePreset.lookSens ||
    draft.adsSens !== activePreset.adsSens ||
    draft.curve !== activePreset.curve ||
    draft.crouch !== activePreset.crouch ||
    draft.aim !== activePreset.aim ||
    draft.survivalSlot !== activePreset.survivalSlot ||
    draft.triggerDeadzone !== activePreset.triggerDeadzone ||
    draft.perOpticEnabled !== activePreset.perOpticEnabled ||
    PER_OPTIC_ROWS.some((r) => draft.perOptic[r.key] !== activePreset.perOptic[r.key]);

  return (
    <section className="overflow-hidden rounded-[22px] border border-white/15 bg-[#26272b] text-white shadow-xl">
      {/* Top header */}
      <div className="relative flex flex-wrap items-center justify-between gap-3 border-b border-white/12 bg-[#1f2024] px-5 py-3.5">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-transparent via-[#f5a623]/80 to-transparent" />
        <div className="flex items-center gap-2.5">
          <SlidersHorizontal className="h-4.5 w-4.5 text-[#f5a623]" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[15px] font-bold tracking-wide text-white">
                灵敏度与视镜设定（Bug 灵敏度对照）
              </h3>
              {isBugDetected ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#f5a623]/60 bg-[#f5a623]/20 px-2.5 py-0.5 text-[10.5px] font-bold text-[#fbbf24]">
                  <AlertTriangle className="h-3 w-3" />
                  已开启 Bug 灵敏度（{draft.lookSens}-{draft.adsSens} · 倍镜均值 {avgOptic.toFixed(1)}）
                </span>
              ) : draft.perOpticEnabled ? (
                <span className="rounded-full border border-white/25 bg-white/10 px-2.5 py-0.5 text-[10.5px] font-semibold text-white/85">
                  倍镜独立 ADS 已开（均值 {avgOptic.toFixed(1)}）
                </span>
              ) : (
                <span className="rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-[10.5px] text-white/60">
                  标准模式（视镜设定已关）
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-white/55">
              主界面显示「{draft.lookSens}-{draft.adsSens}」时，务必同时确认右侧「视镜设定」是否开启——二者组合才是完整手感。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {CONTROLLER_SENS_PROFILES.map((p) => {
            const active = p.id === selectedId;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => selectProfile(p)}
                className={`cursor-pointer rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  active
                    ? 'border-[#f5a623] bg-[#f5a623]/20 text-[#fde68a]'
                    : 'border-white/15 bg-white/5 text-white/70 hover:border-white/35 hover:text-white'
                }`}
              >
                {p.shortLabel}
              </button>
            );
          })}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-white/20 bg-white/10 px-3 py-1 text-[11px] font-medium text-white hover:bg-white/20"
          >
            <Copy className="h-3.5 w-3.5" />
            复制参数
          </button>
        </div>
      </div>

      {/* Main split board echoing Apex Controller + Per-Optic screens */}
      <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-[1.05fr_1fr] lg:p-5">
        {/* Left: Apex Controller Main Settings (Image 2 style) */}
        <div className="rounded-xl border border-white/10 bg-[#17181b] p-3.5 sm:p-4">
          <div className="mb-2.5 flex items-center justify-between text-[11px] font-semibold text-white/60">
            <span>控制器主界面（動作 / 瞄準）</span>
            <span className="font-mono text-[#fbbf24]">
              {draft.lookSens}-{draft.adsSens} {RESPONSE_CURVE_LABELS[draft.curve].split(' ')[0]}
            </span>
          </div>

          <div className="divide-y divide-white/8 text-[12px]">
            {/* Crouch Hold/Toggle */}
            <div className="flex items-center justify-between gap-3 py-2">
              <span className="text-white/80">蹲下按键</span>
              <div className="grid w-44 grid-cols-2 gap-1">
                {(['hold', 'toggle'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => updateField('crouch', v)}
                    className={`cursor-pointer border-b-2 px-2 py-1 text-center text-[11px] font-semibold transition-colors ${
                      draft.crouch === v
                        ? 'border-[#f5a623] bg-white/12 text-white'
                        : 'border-white/15 bg-white/5 text-white/50 hover:text-white/80'
                    }`}
                  >
                    {v === 'hold' ? '按住' : '切换'}
                  </button>
                ))}
              </div>
            </div>

            {/* Aim Hold/Toggle */}
            <div className="flex items-center justify-between gap-3 py-2">
              <span className="text-white/80">瞄准按键</span>
              <div className="grid w-44 grid-cols-2 gap-1">
                {(['hold', 'toggle'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => updateField('aim', v)}
                    className={`cursor-pointer border-b-2 px-2 py-1 text-center text-[11px] font-semibold transition-colors ${
                      draft.aim === v
                        ? 'border-[#f5a623] bg-white/12 text-white'
                        : 'border-white/15 bg-white/5 text-white/50 hover:text-white/80'
                    }`}
                  >
                    {v === 'hold' ? '按住' : '切换'}
                  </button>
                ))}
              </div>
            </div>

            {/* Survival Slot */}
            <div className="flex items-center justify-between gap-3 py-2">
              <span className="text-white/80">生存栏位按键</span>
              <div className="grid w-44 grid-cols-2 gap-1">
                {[false, true].map((v) => (
                  <button
                    key={String(v)}
                    type="button"
                    onClick={() => updateField('survivalSlot', v)}
                    className={`cursor-pointer border-b-2 px-2 py-1 text-center text-[11px] font-semibold transition-colors ${
                      draft.survivalSlot === v
                        ? 'border-[#f5a623] bg-white/12 text-white'
                        : 'border-white/15 bg-white/5 text-white/50 hover:text-white/80'
                    }`}
                  >
                    {v ? '开' : '关'}
                  </button>
                ))}
              </div>
            </div>

            {/* Trigger Deadzone */}
            <div className="flex items-center justify-between gap-3 py-2">
              <span className="text-white/80">LT / RT 扳机死角</span>
              <div className="flex w-44 items-center justify-between gap-1 bg-white/5 px-1 py-0.5">
                <button
                  type="button"
                  aria-label="上一个扳机死角"
                  onClick={() => updateField('triggerDeadzone', stepValue(DEADZONE_ORDER, draft.triggerDeadzone, -1))}
                  className="cursor-pointer rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="text-[11px] font-semibold text-white">
                  {TRIGGER_DEADZONE_LABELS[draft.triggerDeadzone]}
                </span>
                <button
                  type="button"
                  aria-label="下一个扳机死角"
                  onClick={() => updateField('triggerDeadzone', stepValue(DEADZONE_ORDER, draft.triggerDeadzone, 1))}
                  className="cursor-pointer rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Look Sens */}
            <div className="flex items-center justify-between gap-3 py-2">
              <span className="text-white/85">视角灵敏度</span>
              <div className="flex w-44 flex-col gap-1">
                <div className="flex items-center justify-between bg-white/8 px-1 py-0.5">
                  <button
                    type="button"
                    aria-label="降低视角灵敏度"
                    onClick={() => updateField('lookSens', Math.max(1, draft.lookSens - 1))}
                    className="cursor-pointer rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="text-[11px] font-bold text-white tabular-nums">
                    {LOOK_SENS_LABELS[draft.lookSens]}
                  </span>
                  <button
                    type="button"
                    aria-label="提高视角灵敏度"
                    onClick={() => updateField('lookSens', Math.min(8, draft.lookSens + 1))}
                    className="cursor-pointer rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-8 gap-0.5">
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <span
                      key={n}
                      className="h-[3px] rounded-full"
                      style={{ backgroundColor: n === draft.lookSens ? '#f5a623' : 'rgba(255,255,255,0.22)' }}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* ADS Sens */}
            <div className="flex items-center justify-between gap-3 py-2">
              <span className={isBugDetected ? 'font-semibold text-[#fbbf24]' : 'text-white/85'}>
                视角灵敏度 (瞄准)
              </span>
              <div className="flex w-44 flex-col gap-1">
                <div className="flex items-center justify-between bg-white/8 px-1 py-0.5">
                  <button
                    type="button"
                    aria-label="降低瞄准灵敏度"
                    onClick={() => updateField('adsSens', Math.max(1, draft.adsSens - 1))}
                    className="cursor-pointer rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className={`text-[11px] font-bold tabular-nums ${isBugDetected ? 'text-[#fbbf24]' : 'text-white'}`}>
                    {LOOK_SENS_LABELS[draft.adsSens]}
                  </span>
                  <button
                    type="button"
                    aria-label="提高瞄准灵敏度"
                    onClick={() => updateField('adsSens', Math.min(8, draft.adsSens + 1))}
                    className="cursor-pointer rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-8 gap-0.5">
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <span
                      key={n}
                      className="h-[3px] rounded-full"
                      style={{ backgroundColor: n === draft.adsSens ? '#f5a623' : 'rgba(255,255,255,0.22)' }}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Response Curve */}
            <div className="flex items-center justify-between gap-3 py-2">
              <span className="text-white/85">回应曲线</span>
              <div className="flex w-44 items-center justify-between bg-white/8 px-1 py-0.5">
                <button
                  type="button"
                  aria-label="上一个回应曲线"
                  onClick={() => updateField('curve', stepValue(CURVE_ORDER, draft.curve, -1))}
                  className="cursor-pointer rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="text-[11px] font-semibold text-white">
                  {RESPONSE_CURVE_LABELS[draft.curve]}
                </span>
                <button
                  type="button"
                  aria-label="下一个回应曲线"
                  onClick={() => updateField('curve', stepValue(CURVE_ORDER, draft.curve, 1))}
                  className="cursor-pointer rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Per-Optic ADS Sliders (Image 1 style) */}
        <div className="flex flex-col rounded-xl border border-white/10 bg-[#17181b] p-3.5 sm:p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <span className="text-[12px] font-semibold text-white/85">视镜设定（Per-Optic ADS）</span>
            <div className="grid w-40 grid-cols-2 gap-1">
              {[false, true].map((enabled) => {
                const active = draft.perOpticEnabled === enabled;
                return (
                  <button
                    key={String(enabled)}
                    type="button"
                    onClick={() => updateField('perOpticEnabled', enabled)}
                    className={`cursor-pointer border-b-2 px-2 py-1 text-center text-[11px] font-bold transition-colors ${
                      active
                        ? 'border-[#f5a623] bg-white/12 text-white'
                        : 'border-white/15 bg-white/5 text-white/50 hover:text-white/80'
                    }`}
                  >
                    {enabled ? '开' : '关'}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={`space-y-2 transition-opacity ${draft.perOpticEnabled ? 'opacity-100' : 'opacity-35'}`}>
            {PER_OPTIC_ROWS.map((row) => {
              const val = draft.perOptic[row.key];
              const pct = Math.max(2, Math.min(100, (val / 10) * 100));
              const highlight = draft.perOpticEnabled && draft.adsSens <= 2 && val >= 2.0;

              return (
                <div key={row.key} className="grid grid-cols-[96px_1fr_36px] items-center gap-2.5 text-[11.5px]">
                  <span className={`truncate ${highlight ? 'font-semibold text-[#fbbf24]' : 'text-white/80'}`}>
                    {row.label}
                  </span>
                  <div className="relative flex h-5 items-center overflow-hidden bg-[#2c2d32] px-0.5">
                    <div
                      className="pointer-events-none h-3.5 w-full origin-left bg-[#a1a1aa]"
                      style={{ transform: `scaleX(${pct / 100})` }}
                    />
                    <span
                      className="pointer-events-none absolute top-0.5 bottom-0.5 w-[2px] bg-[#f5a623]"
                      style={{ left: `calc(${pct}% - 1px)` }}
                    />
                    <input
                      type="range"
                      min={0.2}
                      max={10.0}
                      step={0.1}
                      value={val}
                      aria-label={`${row.label} 灵敏度倍率`}
                      onChange={(e) => updateOptic(row.key, Number(e.target.value))}
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    />
                  </div>
                  <span className={`text-right font-mono text-[11.5px] font-bold tabular-nums ${highlight ? 'text-[#fbbf24]' : 'text-white/90'}`}>
                    {val.toFixed(1)}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="mt-auto pt-3 text-[11px] leading-relaxed text-white/60">
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5">
              <span>
                {draft.perOpticEnabled
                  ? `基础 ADS ${draft.adsSens} × 倍镜 ${draft.perOptic['1x'].toFixed(1)}–${maxOptic.toFixed(1)}`
                  : '视镜设定已关闭，所有倍镜统一跟随主界面 ADS 档位'}
              </span>
              {activePreset && isModified && (
                <button
                  type="button"
                  onClick={() => selectProfile(activePreset)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-0.5 text-white/75 hover:bg-white/15 hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  还原
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Honest explanation footer */}
      <div className="border-t border-white/10 bg-[#1f2024]/70 px-5 py-3 text-[11.5px] leading-relaxed text-white/75">
        <span className="font-semibold text-[#fbbf24]">说明：</span>
        {isModified
          ? '你已手动调整参数：当「视镜设定 = 开」、基础 ADS ≤ 2 且倍镜倍率 ≥ 2.0 时，上方会自动标注为 Bug 灵敏度组合。'
          : activePreset.note}
        {!isModified && activePreset.sourceNote && (
          <span className="ml-2 text-white/45">（{activePreset.sourceNote}）</span>
        )}
      </div>
    </section>
  );
}
