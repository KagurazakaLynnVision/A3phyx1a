import { GlassRange } from './liquid-glass/glass-slider';
import { useEffect, useMemo, useRef, useState } from 'react';
import { copyTextSafe } from '../lib/clipboard';
import { motion } from 'framer-motion';
import { MOTION_SPRINGS } from '../lib/motion';
import {
  Calculator,
  Copy,
  Check,
  RotateCcw,
  ExternalLink,
  AlertCircle,
  Sparkles,
  Download,
  RefreshCw,
} from 'lucide-react';
import {
  ASPECT_RATIO_PRESETS,
  CROSS_GAME_PRESETS,
  FOV_SCALE_TABLE,
  ZER0_REFERENCE,
  type AdsMatchMethod,
  type CrossGamePreset,
  CM_PER_INCH,
  MAX_FOV_SCALE,
  MIN_FOV_SCALE,
  buildAdsPatchEntries,
  buildSettingsCfgAdsSnippet,
  calcCm360,
  calcSensFromCm360,
  parseDecimal,
  calcApexAdsScalars,
  calcCrossGameConversion,
  fovSliderToScale,
  scaleToFovSlider,
} from '../data/adsSensitivity';
import { bridge, isTauri } from '../lib/tauriBridge';
import { ConfirmActionModal } from './ConfirmActionModal';

export { calcCm360, calcSensFromCm360 } from '../data/adsSensitivity';

const DPI_QUICK_OPTIONS = [400, 800, 1600, 4000] as const;

export type CalcMode = 'cm' | 'ads' | 'cross';

export interface CalcSourcePlayer {
  name: string;
  dpi: number;
  sens: number;
}

interface SensitivityCalculatorProps {
  myDpi: number;
  onChangeMyDpi: (dpi: number) => void;
  sourcePlayer?: CalcSourcePlayer | null;
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const ADS_METHODS: { id: AdsMatchMethod; label: string; desc: string }[] = [
  { id: 'mdh100', label: 'MDH 100%', desc: '匹配准星到画面边缘的鼠标距离' },
  { id: 'viewspeed', label: 'Viewspeed 近似', desc: '按 MDH 75% 计算' },
  { id: 'mdh0', label: 'MDH 0%', desc: '匹配准星附近的画面移动速度' },
  { id: '360', label: '360° 距离', desc: '所有倍镜转一圈的鼠标距离相同' },
  { id: 'custom', label: '自定义 MDH', desc: '选择从中心到画面边缘的百分比' },
];

type PairInput = { sens: string | number } | { cm: string | number };

function displayNumber(value: number, digits = 6) {
  return value > 0 && Number.isFinite(value) ? String(Number(value.toFixed(digits))) : '';
}

// Keep the last edited field verbatim and derive its counterpart without rounding the calculation.
function sensitivityPair(input: PairInput, dpi: number, yaw = 0.022) {
  const fromCm = 'cm' in input;
  const raw = fromCm ? input.cm : input.sens;
  const value = typeof raw === 'number' ? raw : parseDecimal(raw, 0.000001, Number.MAX_SAFE_INTEGER) ?? 0;
  const cm = fromCm ? value : calcCm360(dpi, value, yaw);
  const sens = fromCm ? calcSensFromCm360(dpi, value, yaw) : value;
  return {
    sens, cm,
    sensInput: !fromCm && typeof raw === 'string' ? raw : displayNumber(sens),
    cmInput: fromCm && typeof raw === 'string' ? raw : displayNumber(cm, 4),
  };
}

function isValidDpi(text: string) {
  return /^\d+$/.test(text) && Number(text) >= 50 && Number(text) <= 32000;
}

function DpiInput({ label, dpi, onChange }: { label: string; dpi: number; onChange: (dpi: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? String(dpi);
  const valid = isValidDpi(value);
  return (
    <label className="block space-y-1 text-xs">
      <span style={{ color: 'var(--text-secondary)' }}>{label}（50–32000）</span>
      <input
        inputMode="numeric"
        value={value}
        aria-invalid={!valid}
        onChange={(e) => {
          const raw = e.target.value;
          setDraft(raw);
          if (isValidDpi(raw) && Number(raw) !== dpi) onChange(Number(raw));
        }}
        onBlur={() => setDraft(null)}
        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1.5 font-mono text-sm font-semibold focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      />
      {!valid && <span role="status">暂按 {dpi} DPI 计算</span>}
    </label>
  );
}

const QUICK_FOVS = [
  { fov: 104, label: '104' },
  { fov: 106, label: '106' },
  { fov: 108, label: '108' },
  { fov: 110, label: '110' },
  { fov: 116, label: '116（无名）' },
  { fov: 120, label: '120' },
];

export function SensitivityCalculator({
  myDpi,
  onChangeMyDpi,
  sourcePlayer,
  onToast,
}: SensitivityCalculatorProps) {
  const [mode, setMode] = useState<CalcMode>('ads');

  // === Shared CM / hipfire state ===
  const [hip, setHip] = useState<PairInput>({ sens: 0.82 });
  const { sens, cm: cm360, sensInput, cmInput } = sensitivityPair(hip, myDpi);
  const hipValid = sens >= 0.000001 && sens <= 20 && cm360 > 0;
  const desktop = isTauri();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  // === ADS consistency (BV1NUaTeKEcf) state ===
  const [adsMethod, setAdsMethod] = useState<AdsMatchMethod>('mdh100');
  const [mdhPercent, setMdhPercent] = useState<number>(100);
  const [fovScaleInput, setFovScaleInput] = useState<string>('1.55');
  const [aspectId, setAspectId] = useState<string>('16:9');
  const [matchAimlabsRounding, setMatchAimlabsRounding] = useState<boolean>(true);
  const [seerScalar, setSeerScalar] = useState<string>('');
  const [includeHipSens, setIncludeHipSens] = useState<boolean>(false);
  const [applyModalOpen, setApplyModalOpen] = useState<boolean>(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [gameStateNote, setGameStateNote] = useState<string | null>(null);

  // === Cross-game HFOV converter state ===
  const [srcGameId, setSrcGameId] = useState<CrossGamePreset['id']>('ow2');
  const [srcGameDpi, setSrcGameDpi] = useState<number>(800);
  const [source, setSource] = useState<PairInput>({ sens: CROSS_GAME_PRESETS[0].defaultSens });
  const [srcGameHfov, setSrcGameHfov] = useState('103');

  useEffect(() => {
    if (sourcePlayer && sourcePlayer.dpi > 0 && sourcePlayer.sens > 0) {
      setHip({ cm: calcCm360(sourcePlayer.dpi, sourcePlayer.sens) });
    }
  }, [sourcePlayer]);

  useEffect(() => {
    const modal = dialog.current;
    if (!applyModalOpen || !modal) return;
    modal.showModal();
    return () => modal.close();
  }, [applyModalOpen]);

  const handleMyDpiChange = (nextDpi: number) => {
    if (cm360 > 0 && 'sens' in hip) setHip({ cm: cm360 });
    onChangeMyDpi(nextDpi);
  };

  const handleSetFovPreset = (fov: number) => setFovScaleInput(String(fovSliderToScale(fov)));
  const fovScale = parseDecimal(fovScaleInput, MIN_FOV_SCALE, MAX_FOV_SCALE);
  const fovValid = fovScale !== null;
  const seer = parseDecimal(seerScalar, 0, 20);
  const seerValid = !seerScalar.trim() || (seer !== null && (seer === 0 || seer >= 0.000001));

  const copyValue = async (text: string, key: string, label: string) => {
    const ok = await copyTextSafe(text);
    if (ok) {
      setCopiedKey(key);
      onToast?.(`已复制 ${label}`, 'success');
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopiedKey(null), 1500);
    } else {
      onToast?.('复制失败', 'warning');
    }
  };

  const edpi = myDpi * sens;
  const cm180 = cm360 / 2;
  const inch360 = cm360 / CM_PER_INCH;

  const activeAspect = useMemo(
    () => ASPECT_RATIO_PRESETS.find((a) => a.id === aspectId) ?? ASPECT_RATIO_PRESETS[0],
    [aspectId],
  );

  const adsResult = useMemo(
    () =>
      calcApexAdsScalars({
        fovScale: fovScale ?? MIN_FOV_SCALE,
        aspectW: activeAspect.w,
        aspectH: activeAspect.h,
        method: adsMethod,
        mdhPercent,
        hipCm360: hipValid ? cm360 : 0,
        matchAimlabsRounding,
      }),
    [fovScale, activeAspect, adsMethod, mdhPercent, hipValid, cm360, matchAimlabsRounding],
  );

  const currentFovSlider = fovValid ? scaleToFovSlider(fovScale) : null;
  const options = { seerScalar, hipSens: includeHipSens ? String(sens) : undefined };
  const patchEntries = fovValid && (!includeHipSens || hipValid)
    ? buildAdsPatchEntries(adsResult.scopes, options) : [];
  const canExport = patchEntries.length > 0 && !busy;

  const handleReadFromGame = async () => {
    setBusy(true);
    try {
      const cur = await bridge.readMouseFovSettings();
      if (!cur.settingsExists && !cur.profileExists) {
        setGameStateNote('未找到本地 Apex 配置文件。请确认已启动过游戏。');
        onToast?.('未检测到本地 settings.cfg / profile.cfg', 'info');
        return;
      }
      const notes: string[] = [];
      if (cur.fovScale) {
        setFovScaleInput(cur.fovScale);
        notes.push(`cl_fovScale ${cur.fovScale}`);
      } else {
        notes.push('未找到范围内的 cl_fovScale，保留当前视野');
      }
      if (cur.mouseSensitivity) {
        setHip({ sens: cur.mouseSensitivity });
        notes.push(`腰射 ${cur.mouseSensitivity}`);
      }
      setSeerScalar(cur.zoomedScalars[7] ?? '');
      if (cur.perScopeEnabled === false) notes.push('游戏内未开启独立倍镜');
      const summary = notes.join(' · ');
      setGameStateNote(summary);
      onToast?.(summary, cur.fovScale ? 'success' : 'info');
    } catch (err) {
      setGameStateNote(`读取失败：${String(err)}`);
      onToast?.(`读取失败：${String(err)}`, 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmApply = async () => {
    if (!canExport || !desktop) return;
    setBusy(true);
    try {
      const state = await bridge.applyAdsScalars(patchEntries);
      onToast?.(state.backupWarning || 'settings.cfg 已应用倍镜参数，重启游戏生效', state.backupWarning ? 'warning' : 'success');
    } catch (err) {
      onToast?.(`写入失败：${String(err)}`, 'warning');
    } finally {
      setApplyModalOpen(false);
      setBusy(false);
    }
  };

  // Cross-game conversion
  const activeCrossPreset =
    CROSS_GAME_PRESETS.find((g) => g.id === srcGameId) ?? CROSS_GAME_PRESETS[0];

  const src = sensitivityPair(source, srcGameDpi, activeCrossPreset.mYaw);
  const sourceHfov = parseDecimal(srcGameHfov, 10, 170);
  const handleCrossPresetSelect = (preset: CrossGamePreset) => {
    if (preset.id === srcGameId) return;
    setSrcGameId(preset.id);
    if (preset.id === 'custom') {
      setSource({ cm: src.cm || '' });
    } else {
      setSrcGameHfov(String(preset.hfov));
      setSource({ sens: preset.defaultSens });
    }
  };

  const crossOut = fovValid && sourceHfov !== null && src.cm > 0 && src.sens > 0
    ? calcCrossGameConversion({
        srcCm360: src.cm,
        srcHfovDeg: sourceHfov,
        targetApexFovScale: fovScale,
        targetAspectW: activeAspect.w,
        targetAspectH: activeAspect.h,
        targetDpi: myDpi,
      })
    : null;

  return (
    <div className="gemini-surface rounded-3xl p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Calculator className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              灵敏度换算与开镜手感一致
            </h2>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
              style={{ backgroundColor: 'var(--success-soft)', color: desktop ? 'var(--success)' : 'var(--text-primary)' }}
            >
              {desktop ? '支持备份并写入 settings.cfg' : '网页预览 · 可复制配置片段'}
            </span>
            {sourcePlayer && (
              <span
                className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
              >
                已载入：{sourcePlayer.name} ({sourcePlayer.dpi} × {sourcePlayer.sens})
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            按{' '}
            <a
              href="https://www.bilibili.com/video/BV1NUaTeKEcf/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 hover:underline"
              style={{ color: 'var(--accent-text)' }}
            >
              BV1NUaTeKEcf
              <ExternalLink className="h-2.5 w-2.5" />
            </a>{' '}
            与{' '}
            <a
              href="https://www.bilibili.com/read/cv15218452"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 hover:underline"
              style={{ color: 'var(--accent-text)' }}
            >
              灰機Harukidayo cv15218452
              <ExternalLink className="h-2.5 w-2.5" />
            </a>{' '}
            换算。16:9 下 MDH 100% 开启取整时已核对 Aimlabs 的 35 组参考值。
          </p>
        </div>

        {/* Mode switch pills */}
        <div
          role="group"
          aria-label="换算模式"
          className="inline-flex flex-wrap rounded-2xl p-1"
          style={{ backgroundColor: 'var(--bg-card-subtle)' }}
        >
          {(
            [
              { id: 'ads', label: '开镜一致' },
              { id: 'cm', label: '厘米制 · cm/360°' },
              { id: 'cross', label: '跨游戏换算' },
            ] as const
          ).map((t) => {
            const active = mode === t.id;
            return (
              <button
                key={t.id}
                aria-pressed={active}
                type="button"
                onClick={() => setMode(t.id)}
                className="relative cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors"
                style={{ color: active ? 'var(--accent-text)' : 'var(--text-secondary)' }}
              >
                {active && (
                  <motion.span
                    layoutId="sens-calc-tab"
                    transition={MOTION_SPRINGS.slide}
                    className="absolute inset-0 rounded-xl shadow-xs"
                    style={{ backgroundColor: 'var(--bg-card)' }}
                  />
                )}
                <span className="relative z-10">{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ===== TAB 1: ADS CONSISTENCY (MDH / Viewspeed / MDH 0% / 360°) ===== */}
      {mode === 'ads' && (
        <div className="space-y-4">
          {/* Zer0 vs MDH 100% clarity banner */}
          <div
            className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-xs"
            style={{
              backgroundColor: 'var(--bg-card-subtle)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
              <span>
                以 110 FOV、16:9 和启用取整为例，<strong>MDH 100%</strong> 的 1x 为 1.1777。
                <strong>Zer0</strong> 仅对 1x 使用 360° 匹配（{ZER0_REFERENCE.oneXScalar}），其余为 1.0。
                此处的 360° 模式会计算全部倍镜。
              </span>
            </div>
            <button
              type="button"
              onClick={handleReadFromGame}
              disabled={busy || !desktop}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)] disabled:opacity-60"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-primary)',
              }}
            >
              <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} />
              读取当前游戏设置
            </button>
          </div>

          {gameStateNote && (
            <div
              role="status"
              className="rounded-xl px-3 py-1.5 text-[11px]"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              {gameStateNote}
            </div>
          )}

          {/* Method picker */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {ADS_METHODS.map((m) => {
              const active = adsMethod === m.id;
              return (
                <button
                  key={m.id}
                  aria-pressed={active}
                  type="button"
                  onClick={() => setAdsMethod(m.id)}
                  className="cursor-pointer rounded-2xl border px-3 py-2 text-left transition-colors"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                  }}
                >
                  <div
                    className="text-xs font-semibold"
                    style={{ color: active ? 'var(--accent-text)' : 'var(--text-primary)' }}
                  >
                    {m.label}
                  </div>
                  <div
                    className="mt-0.5 text-[11px]"
                    style={{ color: active ? 'var(--accent-text)' : 'var(--text-muted)' }}
                  >
                    {m.desc}
                  </div>
                </button>
              );
            })}
          </div>

          {/* FOV / Aspect / Custom MDH Controls */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div
              className="rounded-2xl border p-3.5 md:col-span-2"
              style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                  视野设置（FOV / cl_fovScale）
                </span>
                <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {fovValid && `腰射 H ${adsResult.hipHfovDeg.toFixed(2)}° · V ${adsResult.hipVfovDeg.toFixed(2)}°`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_FOVS.map((item) => {
                  const targetScale = fovSliderToScale(item.fov);
                  const active = fovScale === targetScale;
                  return (
                    <button
                      key={item.fov}
                      aria-pressed={active}
                      type="button"
                      onClick={() => handleSetFovPreset(item.fov)}
                      className="cursor-pointer rounded-xl px-2.5 py-1 font-mono text-[11px] font-medium transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--action-bg)' : 'var(--bg-card)',
                        color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs">
                <label className="flex items-center gap-2">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    cl_fovScale
                  </span>
                  <input
                    inputMode="decimal"
                    aria-invalid={!fovValid}
                    value={fovScaleInput}
                    onChange={(e) => setFovScaleInput(e.target.value)}
                    className="w-24 rounded-xl border px-2.5 py-1 font-mono text-xs font-semibold focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </label>
                <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {currentFovSlider !== null
                    ? `≈ FOV ${currentFovSlider}${currentFovSlider > 110 ? '（超出游戏滑条）' : ''}`
                    : <span role="alert">请输入 {MIN_FOV_SCALE}–{MAX_FOV_SCALE}（FOV 70–120）</span>}
                </span>
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  <input
                    type="checkbox"
                    checked={matchAimlabsRounding}
                    onChange={(e) => setMatchAimlabsRounding(e.target.checked)}
                  />
                  对齐 Aimlabs 取整{fovValid && `（${Number(adsResult.hipBaseIntDeg.toFixed(4))}°）`}
                </label>
              </div>
            </div>

            <div
              className="space-y-2.5 rounded-2xl border p-3.5"
              style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <label className="block space-y-1 text-xs">
                <span className="text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  画面比例（影响 MDH 水平视角）
                </span>
                <select
                  value={aspectId}
                  onChange={(e) => setAspectId(e.target.value)}
                  className="w-full rounded-xl border px-2.5 py-1.5 text-xs focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {ASPECT_RATIO_PRESETS.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </label>

              <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                按游戏渲染比例选择。4:3 或 16:10 拉伸到宽屏时仍选原比例。黑边不计入画面宽度。
              </p>

              {adsMethod === 'custom' && (
                <label className="block space-y-1 text-xs">
                  <div className="flex justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    <span>自定义 MDH 比例</span>
                    <span className="font-mono font-semibold" style={{ color: 'var(--accent-text)' }}>
                      {mdhPercent}%
                    </span>
                  </div>
                  <GlassRange aria-label="匹配距离百分比"
                    min={0}
                    max={100}
                    step={1}
                    value={mdhPercent}
                    onChange={(e) => setMdhPercent(Number(e.target.value))}
                    className="w-full"
                  />
                </label>
              )}

              <label className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                <span>希尔被动（留空保留原值）</span>
                <input
                  inputMode="decimal"
                  placeholder="0–20"
                  aria-invalid={!seerValid}
                  value={seerScalar}
                  onChange={(e) => setSeerScalar(e.target.value)}
                  className="w-24 rounded-lg border px-2 py-0.5 text-center font-mono text-xs focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>
              {!seerValid && <p role="alert" className="text-xs">希尔系数须为 0–20 的普通小数，最小正值为 0.000001。</p>}
            </div>
          </div>

          {/* 1x–10x Results Grid */}
          {fovValid && <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                1x–10x 倍镜独立灵敏度（点击卡片单独复制）
              </span>
              <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {hipValid ? `腰射 ${myDpi} DPI × ${displayNumber(sens)} ≈ ${cm360.toFixed(2)} cm/360°` : '请在厘米制页补全腰射参数'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              {adsResult.scopes.map((s) => {
                const valStr = s.scalar.toFixed(4);
                const cmText = s.cm360 > 0 ? `${s.cm360.toFixed(1)} cm` : '—';
                const statusText = copiedKey === `ads-${s.scope}` ? '已复制' : `H ${s.hfovDeg.toFixed(0)}°`;
                const k = `ads-${s.scope}`;
                return (
                  <button
                    key={s.scope}
                    aria-label={`复制 ${s.scope} _${s.index} ${valStr} ${cmText} ${statusText}`}
                    type="button"
                    onClick={() => copyValue(valStr, k, `${s.scope} 倍镜系数 (${valStr})`)}
                    className="flex cursor-pointer flex-col items-center rounded-2xl border px-2.5 py-2.5 transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      backgroundColor: 'var(--bg-card-subtle)',
                      borderColor: 'var(--border-subtle)',
                    }}
                    title={`mouse_zoomed_sensitivity_scalar_${s.index} "${valStr}"`}
                  >
                    <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                      {s.scope} <span className="font-mono">_{s.index}</span>
                    </span>{' '}
                    <span className="mt-0.5 font-mono text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {valStr}
                    </span>{' '}
                    <span className="mt-0.5 font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {cmText}
                    </span>{' '}
                    <span
                      className="mt-0.5 text-[11px] font-medium"
                      style={{ color: copiedKey === k ? 'var(--success)' : 'var(--accent-text)' }}
                    >
                      {statusText}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>}

          {/* Action bar: copy cfg or one-click write settings.cfg */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5"
            style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent)' }}
          >
            <div className="space-y-1 text-xs">
              <div className="break-all font-semibold" style={{ color: 'var(--accent-text)' }}>
                默认路径：%USERPROFILE%\Saved Games\Respawn\Apex\local\settings.cfg
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px]" style={{ color: 'var(--accent-text)' }}>
                <input
                  type="checkbox"
                  checked={includeHipSens}
                  onChange={(e) => setIncludeHipSens(e.target.checked)}
                />
                同时写入腰射灵敏度 {hipValid ? sens.toFixed(6) : '（请先在厘米制页修正）'}
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!canExport}
                onClick={() => copyValue(buildSettingsCfgAdsSnippet(adsResult.scopes, options), 'ads-cfg', 'settings.cfg 倍镜片段')}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-60"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-primary)',
                }}
              >
                {copiedKey === 'ads-cfg' ? <Check className="h-3.5 w-3.5" style={{ color: 'var(--success)' }} /> : <Copy className="h-3.5 w-3.5" />}
                复制 cfg 片段
              </button>
              <button
                type="button"
                onClick={() => setApplyModalOpen(true)}
                disabled={!desktop || !canExport}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-xs transition-opacity hover:opacity-92 disabled:opacity-60"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg, #fff)' }}
              >
                <Download className="h-3.5 w-3.5" />
                {desktop ? '写入 settings.cfg' : '写入需桌面端'}
              </button>
            </div>
          </div>

          {/* Bottom two reference cards: Zer0 & cl_fovScale table */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div
              className="rounded-2xl border p-3.5 text-xs"
              style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                  <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                  Zer0 开镜参数对照（视频实拍指令）
                </span>
                <button
                  type="button"
                  onClick={() => {
                    handleSetFovPreset(110);
                    setAspectId('16:9');
                    setAdsMethod('360');
                    setMatchAimlabsRounding(true);
                    onToast?.('已切换为 110 FOV · 360° 距离模式（1x = 1.3304）', 'info');
                  }}
                  className="cursor-pointer rounded-lg px-2 py-0.5 text-[11px] font-medium hover:underline"
                  style={{ color: 'var(--accent-text)' }}
                >
                  验证 1x（仅切换视野与模式）
                </button>
              </div>
              <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {ZER0_REFERENCE.note}
              </p>
              <div className="mt-2 flex flex-wrap gap-2 font-mono text-[11px]" style={{ color: 'var(--text-primary)' }}>
                <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card)' }}>
                  DPI {ZER0_REFERENCE.dpi}
                </span>
                <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card)' }}>
                  腰射 {ZER0_REFERENCE.hipSens}
                </span>
                <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card)' }}>
                  1x {ZER0_REFERENCE.oneXScalar}
                </span>
                <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card)' }}>
                  其余 {ZER0_REFERENCE.otherScalars.toFixed(1)}
                </span>
              </div>
            </div>

            <div
              className="rounded-2xl border p-3.5 text-xs"
              style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                  cl_fovScale 速查 · profile.cfg
                </span>
                <button
                  type="button"
                  disabled={!fovValid}
                  onClick={() => copyValue(`cl_fovScale "${fovScale}"`, 'fov-line', 'cl_fovScale')}
                  className="cursor-pointer rounded-lg px-2 py-0.5 font-mono text-[11px] font-medium hover:underline"
                  style={{ color: 'var(--accent-text)' }}
                >
                  {copiedKey === 'fov-line' ? '已复制' : fovValid ? `复制 "${fovScale}"` : '视野无效'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {FOV_SCALE_TABLE.slice(0, 6).map((row) => (
                  <button
                    key={row.fov}
                    type="button"
                    onClick={() => setFovScaleInput(row.scale)}
                    className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1 text-[11px] hover:bg-[var(--bg-hover)]"
                    style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                    title={row.note}
                  >
                    <span>{row.fov} FOV</span>
                    <span className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {row.scale}
                    </span>
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                路径：<code className="font-mono">Saved Games\Respawn\Apex\profile\profile.cfg</code>。本页不会写入 FOV，也可在「Steam 启动项」页使用 <code className="font-mono">+cl_fovScale</code>。
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ===== TAB 2: CM / 360° ===== */}
      {mode === 'cm' && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="rounded-2xl border p-3.5" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}>
            <DpiInput label="我的鼠标 DPI" dpi={myDpi} onChange={handleMyDpiChange} />
            <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">修改 DPI 时保持转身距离不变。</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {DPI_QUICK_OPTIONS.map((d) => (
                <button
                  key={d}
                  aria-pressed={myDpi === d}
                  type="button"
                  onClick={() => handleMyDpiChange(d)}
                  className="cursor-pointer rounded-lg px-2 py-0.5 font-mono text-[11px] font-medium"
                  style={{
                    backgroundColor: myDpi === d ? 'var(--accent)' : 'var(--bg-card)',
                    color: myDpi === d ? 'var(--accent-fg)' : 'var(--text-secondary)',
                  }}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border p-3.5" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}>
            <div className="mb-1.5 flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <span>Apex 游戏内灵敏度</span>
              <span className="rounded px-1.5 py-0.5 text-[11px]" style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}>
                可在开镜页勾选写入
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                inputMode="decimal"
                aria-label="Apex 游戏内灵敏度"
                aria-invalid={!hipValid}
                value={sensInput}
                onChange={(e) => setHip({ sens: e.target.value })}
                className="w-full rounded-xl border px-3 py-1.5 font-mono text-sm font-semibold focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              />
              <button
                type="button"
                aria-label="复制腰射灵敏度"
                disabled={!hipValid}
                onClick={() => copyValue(sens.toFixed(6), 'cm-sens', '灵敏度')}
                className="shrink-0 cursor-pointer rounded-xl border p-2 hover:bg-[var(--bg-hover)] disabled:opacity-60"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              >
                {copiedKey === 'cm-sens' ? <Check className="h-4 w-4" style={{ color: 'var(--success)' }} /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <span className="font-mono">eDPI = {hipValid ? Math.round(edpi) : '—'}</span>
              <button
                type="button"
                onClick={() => setHip({ cm: calcCm360(1600, 0.82) })}
                className="inline-flex cursor-pointer items-center gap-1 hover:underline"
                style={{ color: 'var(--accent-text)' }}
              >
                <RotateCcw className="h-3 w-3" /> 无名手感
              </button>
            </div>
          </div>

          <div className="rounded-2xl border p-3.5" style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent)' }}>
            <div className="mb-1.5 flex items-center justify-between text-[11px]" style={{ color: 'var(--accent-text)' }}>
              <span className="font-semibold">转一圈距离 (cm/360°)</span>
              <span className="font-mono">双向联动</span>
            </div>
            <input
              inputMode="decimal"
              aria-label="Apex 转一圈距离（厘米）"
              aria-invalid={!hipValid}
              value={cmInput}
              onChange={(e) => setHip({ cm: e.target.value })}
              className="w-full rounded-xl border px-3 py-1.5 font-mono text-sm font-semibold focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
            <div className="mt-2 flex flex-wrap justify-between gap-2 font-mono text-[11px]" style={{ color: 'var(--accent-text)' }}>
              {hipValid ? (
                <>
                  <span>180° ≈ {cm180.toFixed(1)} cm</span>
                  <span>{inch360.toFixed(2)} in/360°</span>
                </>
              ) : <span role="status">距离须大于 0，腰射灵敏度须在 0.000001–20 之间。</span>}
            </div>
          </div>
        </div>
      )}

      {/* ===== TAB 3: CROSS-GAME HFOV CONVERSION (DLC 2) ===== */}
      {mode === 'cross' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {CROSS_GAME_PRESETS.map((p) => {
              const active = p.id === srcGameId;
              return (
                <button
                  key={p.id}
                  aria-pressed={active}
                  type="button"
                  onClick={() => handleCrossPresetSelect(p)}
                  className="cursor-pointer rounded-xl px-3 py-1.5 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--action-bg)' : 'var(--bg-card-subtle)',
                    color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                  }}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div
              className="space-y-2.5 rounded-2xl border p-3.5 text-xs"
              style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                源游戏参数（{activeCrossPreset.note}）
              </div>
              <div className="grid grid-cols-2 gap-2">
                {activeCrossPreset.id !== 'custom' && (
                  <>
                    <DpiInput
                      label="源 DPI"
                      dpi={srcGameDpi}
                      onChange={(next) => {
                        if ('cm' in source && src.sens > 0) setSource({ sens: src.sens });
                        setSrcGameDpi(next);
                      }}
                    />
                    <label className="space-y-1">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>源游戏灵敏度</span>
                      <input
                        inputMode="decimal"
                        aria-invalid={!(src.sens > 0)}
                        value={src.sensInput}
                        onChange={(e) => setSource({ sens: e.target.value })}
                        className="w-full rounded-xl border px-2.5 py-1 font-mono text-xs focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                      />
                    </label>
                  </>
                )}
                <label className="space-y-1">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>源 360° 距离 (cm)</span>
                  <input
                    inputMode="decimal"
                    aria-invalid={!(src.cm > 0)}
                    value={src.cmInput}
                    onChange={(e) => setSource({ cm: e.target.value })}
                    className="w-full rounded-xl border px-2.5 py-1 font-mono text-xs focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>源 HFOV (°)</span>
                  <input
                    inputMode="decimal"
                    aria-invalid={sourceHfov === null}
                    value={srcGameHfov}
                    onChange={(e) => setSrcGameHfov(e.target.value)}
                    className="w-full rounded-xl border px-2.5 py-1 font-mono text-xs focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                  />
                </label>
              </div>
            </div>

            <div
              className="space-y-2.5 rounded-2xl border p-3.5 text-xs"
              style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <DpiInput label="Apex 目标 DPI" dpi={myDpi} onChange={handleMyDpiChange} />
                <button
                  type="button"
                  onClick={() => setMode('ads')}
                  className="cursor-pointer font-medium text-[var(--accent-text)] hover:underline"
                >
                  {fovValid ? `FOV ${currentFovSlider} · ${activeAspect.id}` : '视野无效'} · 调整视野
                </button>
              </div>
              {crossOut ? (
                <>
                  <p className="font-semibold">Apex 腰射灵敏度 · 水平视角 {crossOut.apexHfovDeg.toFixed(2)}°</p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {[
                      { label: 'MDH 100% · 匹配画面边缘', cm: crossOut.exactMdh100Cm360, value: crossOut.exactMdh100Sens },
                      { label: '视频算法 · HFOV 比', cm: crossOut.linearCm360, value: crossOut.linearSens },
                    ].map(({ label, cm, value }) => {
                      const valid = value >= 0.000001 && value <= 20;
                      return (
                        <div key={label} className="rounded-xl bg-[var(--bg-card)] p-2.5">
                          <div className="text-[11px] text-[var(--text-secondary)]">{label}</div>
                          <div className="metric-value mt-0.5 font-mono text-base font-semibold">{valid ? value.toFixed(6) : '超出范围'}</div>
                          <div className="font-mono text-[11px] text-[var(--text-muted)]">{cm.toFixed(4)} cm/360°</div>
                          {valid ? (
                            <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] font-medium text-[var(--accent-text)]">
                              <button
                                type="button"
                                aria-label={`将${label}的腰射灵敏度带入开镜页`}
                                onClick={() => {
                                  setHip({ cm });
                                  setMode('ads');
                                  onToast?.(`已载入腰射灵敏度 ${value.toFixed(6)}`, 'success');
                                }}
                                className="cursor-pointer hover:underline"
                              >
                                带入开镜页
                              </button>
                              <button
                                type="button"
                                aria-label={`复制${label}的腰射灵敏度`}
                                onClick={() => copyValue(value.toFixed(6), label, '腰射灵敏度')}
                                className="cursor-pointer hover:underline"
                              >
                                {copiedKey === label ? '已复制' : '复制'}
                              </button>
                            </div>
                          ) : <p className="text-[11px]">请调整目标 DPI 或源参数。</p>}
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-[11px] leading-relaxed text-[var(--accent-text)]">
                    MDH 100% 用源距离 × 源 HFOV ÷ Apex HFOV，保持从中心转到画面边缘的鼠标距离。
                    视频算法采用相反的视角比，OW 103°、30.48 cm 换到 16:9 的 Apex 110 FOV 约为 36.4780 cm。
                  </p>
                </>
              ) : (
                <p role="status">{fovValid ? '请填写正数距离和灵敏度，源 HFOV 范围为 10°–170°。' : '请先在开镜页修正 cl_fovScale。'}</p>
              )}
            </div>
          </div>
        </div>
      )}

      <dialog
        ref={dialog}
        aria-label="确认写入 settings.cfg"
        onCancel={(event) => {
          event.preventDefault();
          if (!busy) setApplyModalOpen(false);
        }}
        className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none border-0 bg-transparent p-0 backdrop:bg-transparent [&_.liquid-glass]:max-h-[90dvh] [&_.liquid-glass]:overflow-y-auto"
      >
        <ConfirmActionModal
          open={applyModalOpen}
          title="确认写入 settings.cfg？"
          description={`${ADS_METHODS.find((m) => m.id === adsMethod)?.label}${adsMethod === 'custom' ? ` ${mdhPercent}%` : ''} · ${activeAspect.id} · cl_fovScale ${fovScale} · ${matchAimlabsRounding ? '取整' : '不取整'}`}
          warning={`请先退出 Apex。此次会启用独立倍镜，${includeHipSens ? '覆盖腰射灵敏度' : '保留腰射灵敏度'}，不会修改 FOV。`}
          changes={patchEntries.map((e) => `${e.key} "${e.value}"`)}
          backupNote="修改已有文件前会自动备份，可在键位备份历史中还原。文件不存在时将新建。重启 Apex 后生效。"
          confirmLabel="确认写入"
          loading={busy}
          onCancel={() => setApplyModalOpen(false)}
          onConfirm={() => void handleConfirmApply()}
        />
      </dialog>
    </div>
  );
}
