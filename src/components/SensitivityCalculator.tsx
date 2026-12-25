import { useEffect, useMemo, useState } from 'react';
import { copyTextSafe } from '../lib/clipboard';
import { motion } from 'framer-motion';
import { MOTION_SPRINGS } from '../lib/motion';
import { Calculator, Copy, Check, RotateCcw, ExternalLink, AlertCircle } from 'lucide-react';

const M_YAW = 0.022; // Apex Legends / Source Engine yaw degrees per count at sens=1
const CM_PER_INCH = 2.54;
const DPI_QUICK_OPTIONS = [400, 800, 1600, 4000] as const;

// ===== Exact FPS Helper (fpshelper.com/advanced) Apex Legends constants & math =====
const APEX_BASE_SPEED = 1 / 16363.6364;
const APEX_SCOPES = ['1x', '2x', '3x', '4x', '6x', '8x', '10x'] as const;
type ApexScope = (typeof APEX_SCOPES)[number];
type ApexMode = '腰射' | ApexScope;

const APEX_MODE_HFOV43: Record<ApexMode, number> = {
  腰射: 1,
  '1x': 0.7347,
  '2x': 0.3039,
  '3x': 0.2837,
  '4x': 0.1409,
  '6x': 0.0362,
  '8x': 0.0204,
  '10x': 0.0131,
};

interface AspectOption {
  id: string;
  label: string;
  w: number;
  h: number;
  stretch: boolean;
}

const ASPECT_OPTIONS: AspectOption[] = [
  { id: '16:9_s', label: '16:9 拉伸', w: 16, h: 9, stretch: true },
  { id: '16:10_s', label: '16:10 拉伸', w: 16, h: 10, stretch: true },
  { id: '4:3_s', label: '4:3 拉伸', w: 4, h: 3, stretch: true },
  { id: '4:3_b', label: '4:3 黑边', w: 4, h: 3, stretch: false },
  { id: '21:9_s', label: '21:9 拉伸', w: 21, h: 9, stretch: true },
];

const degToRad = (deg: number) => (Math.PI / 180) * deg;
const convertFovAspect = (rad: number, toW: number, toH: number) =>
  2 * Math.atan((toW / toH) * Math.tan(rad / 2));

const toApexRadFov43 = (fov: number) => degToRad(70 + (fov - 70) * 0.9625);
const toApexActualHfov = (rad43: number, gameW: number, gameH: number) =>
  convertFovAspect(convertFovAspect(rad43, 3, 4), gameW, gameH);

function getApexTanFov(fov: number, mode: ApexMode, gameW: number, gameH: number): number {
  const rad = toApexRadFov43(fov) * APEX_MODE_HFOV43[mode];
  return Math.tan(toApexActualHfov(rad, gameW, gameH) / 2);
}

function getApexScopeBaseSpeed(fov: number, mode: ApexMode, gameW: number, gameH: number): number {
  if (mode === '腰射') return APEX_BASE_SPEED;
  const radHip = toApexRadFov43(fov);
  const actualHip = toApexActualHfov(radHip, gameW, gameH);
  const actualScope = toApexActualHfov(radHip * APEX_MODE_HFOV43[mode], gameW, gameH);
  const denom = Math.atan(2 * Math.tan(actualHip / 2));
  return (Math.atan(2 * Math.tan(actualScope / 2)) / denom) * APEX_BASE_SPEED;
}

function monitorDistanceRatio(
  isEqualDist: boolean,
  distVal: number,
  screenInch: number,
  screenW: number,
  screenH: number,
  gameW: number,
  gameH: number,
  stretch: boolean
): number {
  if (!isEqualDist) return distVal / 100;
  const diagCm = screenInch * 2.54;
  const screenWidthCm = diagCm * Math.cos(Math.atan(screenH / screenW));
  const screenHeightCm = diagCm * Math.sin(Math.atan(screenH / screenW));
  if (screenW * gameH <= screenH * gameW) {
    return (distVal * 2) / screenWidthCm;
  }
  return stretch
    ? ((gameW / screenW) * distVal) / (((gameW / gameH) * screenHeightCm) / 2)
    : distVal / (((gameW / gameH) * screenHeightCm) / 2);
}

export type CalcMode = 'cm' | 'deg';
type AdvConvertMode = 'ratio' | 'distance';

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

export function calcCm360(dpi: number, sens: number): number {
  const edpi = dpi * sens;
  if (edpi <= 0) return 0;
  return (360 * CM_PER_INCH) / (edpi * M_YAW);
}

export function calcSensFromCm360(dpi: number, cm360: number): number {
  if (dpi <= 0 || cm360 <= 0) return 0;
  return (360 * CM_PER_INCH) / (dpi * cm360 * M_YAW);
}

export function SensitivityCalculator({
  myDpi,
  onChangeMyDpi,
  sourcePlayer,
  onToast,
}: SensitivityCalculatorProps) {
  const [mode, setMode] = useState<CalcMode>('cm');

  // === CM mode state ===
  const [sens, setSens] = useState<number>(0.82);
  const [cmInput, setCmInput] = useState<string>('31.68');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // === Degree (FPS Helper advanced) mode state ===
  const [advMode, setAdvMode] = useState<AdvConvertMode>('ratio');
  const [distValue, setDistValue] = useState<number>(25); // 25% or 5cm
  const [srcDpi, setSrcDpi] = useState<number>(1600);
  const [srcSens, setSrcSens] = useState<number>(0.82);
  const [srcFov, setSrcFov] = useState<number>(110);
  const [srcAspectId, setSrcAspectId] = useState<string>('16:9_s');
  const [srcInch, setSrcInch] = useState<number>(27);
  const [tgtFov, setTgtFov] = useState<number>(116);
  const [tgtAspectId, setTgtAspectId] = useState<string>('4:3_s');
  const [tgtInch, setTgtInch] = useState<number>(27);

  // Load pro player into both CM and Degree calculators
  useEffect(() => {
    if (!sourcePlayer || sourcePlayer.dpi <= 0 || sourcePlayer.sens <= 0) return;
    setSrcDpi(sourcePlayer.dpi);
    setSrcSens(sourcePlayer.sens);
    const converted = (sourcePlayer.dpi * sourcePlayer.sens) / Math.max(1, myDpi);
    setSens(Number(converted.toFixed(3)));
    const cm = calcCm360(myDpi, converted);
    setCmInput(cm > 0 ? cm.toFixed(2) : '');
  }, [sourcePlayer]);

  const handleMyDpiChange = (nextDpi: number) => {
    const safeDpi = Math.max(50, Math.min(32000, Math.round(nextDpi) || 800));
    const currentEdpi = myDpi * sens;
    const preservedSens = currentEdpi / safeDpi;
    onChangeMyDpi(safeDpi);
    setSens(Number(preservedSens.toFixed(3)));
    const cm = calcCm360(safeDpi, preservedSens);
    setCmInput(cm > 0 ? cm.toFixed(2) : '');
  };

  const handleSensChange = (raw: string) => {
    const val = parseFloat(raw);
    if (isNaN(val) || val < 0) {
      setSens(0);
      return;
    }
    setSens(val);
    const cm = calcCm360(myDpi, val);
    setCmInput(cm > 0 ? cm.toFixed(2) : '');
  };

  const handleCm360Change = (raw: string) => {
    setCmInput(raw);
    const val = parseFloat(raw);
    if (!isNaN(val) && val > 0) {
      const nextSens = calcSensFromCm360(myDpi, val);
      setSens(Number(nextSens.toFixed(3)));
    }
  };

  const copyValue = async (text: string, key: string, label: string) => {
    const ok = await copyTextSafe(text);
    if (ok) {
      setCopiedKey(key);
      onToast?.(`已复制 ${label}：${text}`, 'success');
      window.setTimeout(() => setCopiedKey(null), 1500);
    } else {
      onToast?.('复制失败', 'warning');
    }
  };

  // Exact FPS Helper advanced calculation
  const advResults = useMemo(() => {
    const srcAsp = ASPECT_OPTIONS.find((a) => a.id === srcAspectId) ?? ASPECT_OPTIONS[0];
    const tgtAsp = ASPECT_OPTIONS.find((a) => a.id === tgtAspectId) ?? ASPECT_OPTIONS[2];
    const isEqualDist = advMode === 'distance';

    // Hipfire sensitivity rule: 116 FOV does NOT change hipfire sens (only scale by DPI)
    const hipfireSameFeel = (srcDpi * srcSens) / Math.max(1, myDpi);

    // Optional reference if someone actually forced monitor-distance on hipfire
    const srcRatioHip = monitorDistanceRatio(isEqualDist, distValue, srcInch, 16, 9, srcAsp.w, srcAsp.h, srcAsp.stretch);
    const tgtRatioHip = monitorDistanceRatio(isEqualDist, distValue, tgtInch, 16, 9, tgtAsp.w, tgtAsp.h, tgtAsp.stretch);
    const rHip = Math.atan(srcRatioHip * getApexTanFov(srcFov, '腰射', srcAsp.w, srcAsp.h));
    const iHip = Math.atan(tgtRatioHip * getApexTanFov(tgtFov, '腰射', tgtAsp.w, tgtAsp.h));
    const hipfireSpeed = APEX_BASE_SPEED * srcDpi * srcSens;
    const hipfireRatioRef = rHip > 0 ? (hipfireSpeed * (iHip / rHip)) / (APEX_BASE_SPEED * Math.max(1, myDpi)) : hipfireSameFeel;

    // 1x - 10x ADS scope multipliers (using hipfire as kept unchanged at hipfireSameFeel)
    const scopes = APEX_SCOPES.map((scope) => {
      const iScope = Math.atan(tgtRatioHip * getApexTanFov(tgtFov, scope, tgtAsp.w, tgtAsp.h));
      const targetSpeed = rHip > 0 ? hipfireSpeed * (iScope / rHip) : NaN;
      const scopeBase = getApexScopeBaseSpeed(tgtFov, scope, tgtAsp.w, tgtAsp.h);
      const scalar = scopeBase * myDpi * hipfireSameFeel > 0
        ? targetSpeed / (scopeBase * myDpi * hipfireSameFeel)
        : NaN;
      return {
        scope,
        scalar: Number.isFinite(scalar) ? scalar : 1,
      };
    });

    return {
      hipfireSameFeel,
      hipfireRatioRef,
      scopes,
      srcAsp,
      tgtAsp,
    };
  }, [advMode, distValue, srcDpi, srcSens, srcFov, srcAspectId, srcInch, myDpi, tgtFov, tgtAspectId, tgtInch]);

  const edpi = myDpi * sens;
  const cm360 = calcCm360(myDpi, sens);
  const cm180 = cm360 / 2;
  const inch360 = cm360 / CM_PER_INCH;

  return (
    <div className="gemini-surface rounded-3xl p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Calculator className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              灵敏度换算计算器（cm 制 / 角度制）
            </h2>
            {sourcePlayer && (
              <span
                className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
              >
                已载入：{sourcePlayer.name} ({sourcePlayer.dpi} × {sourcePlayer.sens})
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            厘米制按 <code className="font-mono">m_yaw = 0.022</code> 计算物理转圈距离；角度制完整复刻{' '}
            <a
              href="https://www.fpshelper.com/advanced"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 hover:underline"
              style={{ color: 'var(--accent-text)' }}
            >
              fpshelper.com/advanced
              <ExternalLink className="h-2.5 w-2.5" />
            </a>{' '}
            等比 / 等距算法。
          </p>
        </div>

        {/* Mode switch pills */}
        <div
          className="inline-flex rounded-2xl p-1"
          style={{ backgroundColor: 'var(--bg-card-subtle)' }}
        >
          {(
            [
              { id: 'cm', label: '厘米制 (cm/360°)' },
              { id: 'deg', label: '角度制 (FPS Helper)' },
            ] as const
          ).map((t) => {
            const active = mode === t.id;
            return (
              <button
                key={t.id}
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

      {/* ===== TAB 1: CM / 360° ===== */}
      {mode === 'cm' && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="rounded-2xl border p-3.5" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}>
            <div className="mb-1.5 flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <span>我的鼠标 DPI</span>
              <span className="font-mono">联动下方选手卡片</span>
            </div>
            <input
              type="number"
              min={50}
              max={32000}
              step={50}
              value={myDpi}
              onChange={(e) => handleMyDpiChange(Number(e.target.value))}
              className="w-full rounded-xl border px-3 py-1.5 font-mono text-sm font-semibold outline-none focus:border-[var(--accent)]"
              style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {DPI_QUICK_OPTIONS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => handleMyDpiChange(d)}
                  className="cursor-pointer rounded-lg px-2 py-0.5 font-mono text-[10.5px] font-medium"
                  style={{
                    backgroundColor: myDpi === d ? 'var(--accent)' : 'var(--bg-card)',
                    color: myDpi === d ? '#fff' : 'var(--text-secondary)',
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
              <span className="rounded px-1.5 py-0.5 text-[10px]" style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}>
                需游戏内手填
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0.01}
                max={20}
                step={0.01}
                value={sens}
                onChange={(e) => handleSensChange(e.target.value)}
                className="w-full rounded-xl border px-3 py-1.5 font-mono text-sm font-semibold outline-none focus:border-[var(--accent)]"
                style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              />
              <button
                type="button"
                onClick={() => copyValue(sens.toFixed(3), 'cm-sens', '灵敏度')}
                className="shrink-0 cursor-pointer rounded-xl border p-2 hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              >
                {copiedKey === 'cm-sens' ? <Check className="h-4 w-4" style={{ color: 'var(--success)' }} /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <span className="font-mono">eDPI = {Math.round(edpi)}</span>
              <button
                type="button"
                onClick={() => {
                  const target = (1600 * 0.82) / myDpi;
                  setSens(Number(target.toFixed(3)));
                  setCmInput(calcCm360(myDpi, target).toFixed(2));
                }}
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
              type="number"
              min={1}
              max={200}
              step={0.1}
              value={cmInput}
              onChange={(e) => handleCm360Change(e.target.value)}
              className="w-full rounded-xl border px-3 py-1.5 font-mono text-sm font-semibold outline-none focus:border-[var(--accent)]"
              style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
            <div className="mt-2 flex flex-wrap justify-between gap-2 font-mono text-[10.5px]" style={{ color: 'var(--accent-text)' }}>
              <span>180° ≈ {cm180.toFixed(1)} cm</span>
              <span>{inch360.toFixed(2)} in/360°</span>
            </div>
          </div>
        </div>
      )}

      {/* ===== TAB 2: DEGREE / FPS HELPER ADVANCED ===== */}
      {mode === 'deg' && (
        <div className="space-y-4">
          {/* Mandatory 116 FOV callout */}
          <div
            className="flex items-start gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs"
            style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <strong>重要说明：</strong>改到 <strong>116 FOV</strong>（及 111–120 超高 FOV）后，
              <strong>不改变腰射灵敏度，只改变开镜灵敏度（1x–10x）</strong>。下方已锁定保持腰射灵敏度不变，仅按目标 FOV 与画面比例换算各倍镜开镜系数。
            </span>
          </div>

          {/* Sub-mode: Monitor Distance % vs cm */}
          <div className="flex flex-wrap items-center gap-3 rounded-2xl px-3.5 py-2.5 text-xs" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setAdvMode('ratio');
                  setDistValue(25);
                }}
                className="cursor-pointer rounded-xl px-3 py-1 font-medium"
                style={{
                  backgroundColor: advMode === 'ratio' ? 'var(--accent)' : 'var(--bg-card)',
                  color: advMode === 'ratio' ? '#fff' : 'var(--text-secondary)',
                }}
              >
                等比转换（推荐 %）
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdvMode('distance');
                  setDistValue(5);
                }}
                className="cursor-pointer rounded-xl px-3 py-1 font-medium"
                style={{
                  backgroundColor: advMode === 'distance' ? 'var(--accent)' : 'var(--bg-card)',
                  color: advMode === 'distance' ? '#fff' : 'var(--text-secondary)',
                }}
              >
                等距转换（cm）
              </button>
            </div>
            <label className="flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              <span>{advMode === 'ratio' ? '舒适拉枪距离 (%)' : '舒适拉枪距离 (cm)'}</span>
              <input
                type="number"
                min={1}
                max={advMode === 'ratio' ? 100 : 60}
                value={distValue}
                onChange={(e) => setDistValue(Math.max(1, Number(e.target.value) || 25))}
                className="w-16 rounded-lg border px-2 py-1 text-center font-mono text-xs font-semibold outline-none focus:border-[var(--accent)]"
                style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              />
            </label>
          </div>

          {/* Source vs Target */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {/* Source */}
            <div className="space-y-2.5 rounded-2xl border p-3.5" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}>
              <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                源设置（原始习惯）
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>源 DPI</span>
                  <input type="number" value={srcDpi} onChange={(e) => setSrcDpi(Math.max(50, Number(e.target.value) || 800))} className="w-full rounded-xl border px-2.5 py-1 font-mono text-xs outline-none focus:border-[var(--accent)]" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }} />
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>源腰射灵敏度</span>
                  <input type="number" step={0.01} value={srcSens} onChange={(e) => setSrcSens(Math.max(0.01, Number(e.target.value) || 0.82))} className="w-full rounded-xl border px-2.5 py-1 font-mono text-xs outline-none focus:border-[var(--accent)]" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }} />
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>源 FOV</span>
                  <input type="number" min={70} max={120} value={srcFov} onChange={(e) => setSrcFov(Math.max(70, Math.min(120, Number(e.target.value) || 110)))} className="w-full rounded-xl border px-2.5 py-1 font-mono text-xs outline-none focus:border-[var(--accent)]" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }} />
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>显示器尺寸 (寸)</span>
                  <input type="number" min={13} max={50} value={srcInch} onChange={(e) => setSrcInch(Math.max(13, Number(e.target.value) || 27))} className="w-full rounded-xl border px-2.5 py-1 font-mono text-xs outline-none focus:border-[var(--accent)]" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }} />
                </label>
              </div>
              <label className="block space-y-1 text-xs">
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>源画面比例</span>
                <select value={srcAspectId} onChange={(e) => setSrcAspectId(e.target.value)} className="w-full rounded-xl border px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent)]" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}>
                  {ASPECT_OPTIONS.map((a) => (
                    <option key={a.id} value={a.id}>{a.label}</option>
                  ))}
                </select>
              </label>
            </div>

            {/* Target */}
            <div className="space-y-2.5 rounded-2xl border p-3.5" style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent)' }}>
              <div className="flex items-center justify-between text-xs font-semibold" style={{ color: 'var(--accent-text)' }}>
                <span>目标设置（切换后）</span>
                <div className="flex gap-1">
                  {[110, 116, 120].map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setTgtFov(f)}
                      className="cursor-pointer rounded-lg px-2 py-0.5 font-mono text-[10.5px]"
                      style={{
                        backgroundColor: tgtFov === f ? 'var(--accent)' : 'var(--bg-card)',
                        color: tgtFov === f ? '#fff' : 'var(--text-secondary)',
                      }}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--accent-text)' }}>我的 DPI</span>
                  <input type="number" value={myDpi} onChange={(e) => handleMyDpiChange(Number(e.target.value))} className="w-full rounded-xl border px-2.5 py-1 font-mono text-xs outline-none focus:border-[var(--accent)]" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }} />
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--accent-text)' }}>目标 FOV</span>
                  <input type="number" min={70} max={120} value={tgtFov} onChange={(e) => setTgtFov(Math.max(70, Math.min(120, Number(e.target.value) || 116)))} className="w-full rounded-xl border px-2.5 py-1 font-mono text-xs outline-none focus:border-[var(--accent)]" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }} />
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--accent-text)' }}>目标画面比例</span>
                  <select value={tgtAspectId} onChange={(e) => setTgtAspectId(e.target.value)} className="w-full rounded-xl border px-2.5 py-1 text-xs outline-none focus:border-[var(--accent)]" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}>
                    {ASPECT_OPTIONS.map((a) => (
                      <option key={a.id} value={a.id}>{a.label}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--accent-text)' }}>显示器尺寸 (寸)</span>
                  <input type="number" min={13} max={50} value={tgtInch} onChange={(e) => setTgtInch(Math.max(13, Number(e.target.value) || 27))} className="w-full rounded-xl border px-2.5 py-1 font-mono text-xs outline-none focus:border-[var(--accent)]" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }} />
                </label>
              </div>
              <div className="rounded-xl px-3 py-1.5 text-[11px]" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
                腰射灵敏度<strong>保持不变</strong>：
                <span className="ml-1 font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {advResults.hipfireSameFeel.toFixed(3)}
                </span>
                <span className="ml-1.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  (等比腰射参考: {advResults.hipfireRatioRef.toFixed(3)})
                </span>
              </div>
            </div>
          </div>

          {/* Scope results grid (1x - 10x) */}
          <div>
            <div className="mb-2 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              各倍镜开镜灵敏度换算结果（填入 Apex「设置 → 鼠标/键盘 → 自定义倍镜灵敏度」）
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              {advResults.scopes.map((s) => {
                const valStr = s.scalar.toFixed(3);
                const k = `scope-${s.scope}`;
                return (
                  <button
                    key={s.scope}
                    type="button"
                    onClick={() => copyValue(valStr, k, `${s.scope} 开镜灵敏度`)}
                    className="flex cursor-pointer flex-col items-center rounded-2xl border px-2.5 py-2 transition-colors hover:bg-[var(--bg-hover)]"
                    style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                    title="点击复制"
                  >
                    <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>{s.scope}</span>
                    <span className="mt-0.5 font-mono text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {valStr}
                    </span>
                    <span className="mt-0.5 text-[9.5px]" style={{ color: copiedKey === k ? 'var(--success)' : 'var(--accent-text)' }}>
                      {copiedKey === k ? '已复制' : '复制'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
