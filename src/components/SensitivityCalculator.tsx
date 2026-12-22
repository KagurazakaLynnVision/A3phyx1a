import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Calculator, Copy, Check, RotateCcw } from 'lucide-react';

const M_YAW = 0.022; // Apex Legends / Source Engine yaw degrees per count at sens=1
const CM_PER_INCH = 2.54;
const DPI_QUICK_OPTIONS = [400, 800, 1600, 3200] as const;

export type CalcMode = 'cm' | 'deg';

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

export function calcDegPerCm(dpi: number, sens: number): number {
  return (dpi * sens * M_YAW) / CM_PER_INCH;
}

export function calcSensFromDegPerCm(dpi: number, degPerCm: number): number {
  if (dpi <= 0 || degPerCm <= 0) return 0;
  return (degPerCm * CM_PER_INCH) / (dpi * M_YAW);
}

export function SensitivityCalculator({
  myDpi,
  onChangeMyDpi,
  sourcePlayer,
  onToast,
}: SensitivityCalculatorProps) {
  const [mode, setMode] = useState<CalcMode>('cm');
  const [sens, setSens] = useState<number>(0.82); // Default 无名 @ 1600 DPI -> converted if myDpi differs
  const [cmInput, setCmInput] = useState<string>('31.68');
  const [degPerCmInput, setDegPerCmInput] = useState<string>('11.36');
  const [moveCm, setMoveCm] = useState<string>('10');
  const [turnDeg, setTurnDeg] = useState<string>('180');
  const [copied, setCopied] = useState(false);

  const syncDerivedFromSens = (dpiVal: number, sensVal: number) => {
    const cm = calcCm360(dpiVal, sensVal);
    const deg = calcDegPerCm(dpiVal, sensVal);
    setCmInput(cm > 0 ? cm.toFixed(2) : '');
    setDegPerCmInput(deg > 0 ? deg.toFixed(2) : '');
  };

  // When user clicks a pro player card, convert their eDPI into myDpi automatically
  useEffect(() => {
    if (!sourcePlayer || sourcePlayer.dpi <= 0 || sourcePlayer.sens <= 0) return;
    const targetEdpi = sourcePlayer.dpi * sourcePlayer.sens;
    const converted = targetEdpi / Math.max(1, myDpi);
    setSens(Number(converted.toFixed(3)));
    syncDerivedFromSens(myDpi, converted);
  }, [sourcePlayer]);

  const handleMyDpiChange = (nextDpi: number) => {
    const safeDpi = Math.max(50, Math.min(32000, Math.round(nextDpi) || 800));
    const currentEdpi = myDpi * sens;
    const preservedSens = currentEdpi / safeDpi;
    onChangeMyDpi(safeDpi);
    setSens(Number(preservedSens.toFixed(3)));
    syncDerivedFromSens(safeDpi, preservedSens);
  };

  const handleSensChange = (raw: string) => {
    const val = parseFloat(raw);
    if (isNaN(val) || val < 0) {
      setSens(0);
      return;
    }
    setSens(val);
    syncDerivedFromSens(myDpi, val);
  };

  const handleCm360Change = (raw: string) => {
    setCmInput(raw);
    const val = parseFloat(raw);
    if (!isNaN(val) && val > 0) {
      const nextSens = calcSensFromCm360(myDpi, val);
      setSens(Number(nextSens.toFixed(3)));
      const deg = calcDegPerCm(myDpi, nextSens);
      setDegPerCmInput(deg.toFixed(2));
    }
  };

  const handleDegPerCmChange = (raw: string) => {
    setDegPerCmInput(raw);
    const val = parseFloat(raw);
    if (!isNaN(val) && val > 0) {
      const nextSens = calcSensFromDegPerCm(myDpi, val);
      setSens(Number(nextSens.toFixed(3)));
      const cm = calcCm360(myDpi, nextSens);
      setCmInput(cm.toFixed(2));
    }
  };

  const applyMoveAnglePair = () => {
    const x = parseFloat(moveCm);
    const y = parseFloat(turnDeg);
    if (isNaN(x) || isNaN(y) || x <= 0 || y <= 0) {
      onToast?.('请输入大于 0 的移动距离 (cm) 和转动角度 (°)', 'warning');
      return;
    }
    const targetDegPerCm = y / x;
    const nextSens = calcSensFromDegPerCm(myDpi, targetDegPerCm);
    setSens(Number(nextSens.toFixed(3)));
    syncDerivedFromSens(myDpi, nextSens);
    onToast?.(`已按「移动 ${x}cm 转过 ${y}°」算出游戏内灵敏度 ${nextSens.toFixed(3)}`, 'success');
  };

  const handleCopySens = async () => {
    const text = sens.toFixed(3);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      onToast?.(`已复制游戏内灵敏度：${text}`, 'success');
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      onToast?.('复制失败', 'warning');
    }
  };

  const edpi = myDpi * sens;
  const cm360 = calcCm360(myDpi, sens);
  const degPerCm = calcDegPerCm(myDpi, sens);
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
            Apex Legends / Source 引擎系数 <code className="font-mono">m_yaw = 0.022°/count</code>；切换 DPI 自动保持实际手感（eDPI）不变。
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
              { id: 'deg', label: '角度制 (°/cm)' },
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
                    transition={{ type: 'spring', stiffness: 500, damping: 36 }}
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

      {/* Main inputs row */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {/* My DPI */}
        <div className="rounded-2xl border p-3.5" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}>
          <div className="mb-1.5 flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span>我的鼠标 DPI</span>
            <span className="font-mono">影响下方选手卡片换算</span>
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
                className="cursor-pointer rounded-lg px-2 py-0.5 font-mono text-[10.5px] font-medium transition-colors"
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

        {/* In-game Sensitivity */}
        <div className="rounded-2xl border p-3.5" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}>
          <div className="mb-1.5 flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span>Apex 游戏内灵敏度</span>
            <span className="rounded px-1.5 py-0.5 font-mono text-[10px]" style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}>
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
              onClick={handleCopySens}
              className="shrink-0 cursor-pointer rounded-xl border p-2 transition-colors hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              title="复制灵敏度数值"
            >
              {copied ? <Check className="h-4 w-4" style={{ color: 'var(--success)' }} /> : <Copy className="h-4 w-4" />}
            </button>
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span className="font-mono">eDPI = {Math.round(edpi)}</span>
            <button
              type="button"
              onClick={() => {
                const target = (1600 * 0.82) / myDpi;
                setSens(Number(target.toFixed(3)));
                syncDerivedFromSens(myDpi, target);
              }}
              className="inline-flex cursor-pointer items-center gap-1 hover:underline"
              style={{ color: 'var(--accent-text)' }}
            >
              <RotateCcw className="h-3 w-3" /> 无名手感
            </button>
          </div>
        </div>

        {/* Mode-specific target input */}
        {mode === 'cm' ? (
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
        ) : (
          <div className="rounded-2xl border p-3.5" style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent)' }}>
            <div className="mb-1.5 flex items-center justify-between text-[11px]" style={{ color: 'var(--accent-text)' }}>
              <span className="font-semibold">每厘米转向角度 (°/cm)</span>
              <span className="font-mono">双向联动</span>
            </div>
            <input
              type="number"
              min={0.5}
              max={180}
              step={0.1}
              value={degPerCmInput}
              onChange={(e) => handleDegPerCmChange(e.target.value)}
              className="w-full rounded-xl border px-3 py-1.5 font-mono text-sm font-semibold outline-none focus:border-[var(--accent)]"
              style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
            <div className="mt-2 flex flex-wrap justify-between gap-2 font-mono text-[10.5px]" style={{ color: 'var(--accent-text)' }}>
              <span>转 90° 需 {(90 / Math.max(0.01, degPerCm)).toFixed(1)} cm</span>
              <span>转 180° 需 {cm180.toFixed(1)} cm</span>
            </div>
          </div>
        )}
      </div>

      {/* Degree mode custom "move X cm to turn Y degrees" helper */}
      {mode === 'deg' && (
        <div
          className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border px-3.5 py-2.5 text-xs"
          style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
        >
          <span>自定义角度换算：鼠标平移</span>
          <input
            type="number"
            min={0.1}
            step={0.5}
            value={moveCm}
            onChange={(e) => setMoveCm(e.target.value)}
            className="w-16 rounded-lg border px-2 py-0.5 text-center font-mono text-xs outline-none focus:border-[var(--accent)]"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          />
          <span>cm，正好转身</span>
          <input
            type="number"
            min={1}
            step={5}
            value={turnDeg}
            onChange={(e) => setTurnDeg(e.target.value)}
            className="w-16 rounded-lg border px-2 py-0.5 text-center font-mono text-xs outline-none focus:border-[var(--accent)]"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          />
          <span>°</span>
          <button
            type="button"
            onClick={applyMoveAnglePair}
            className="ml-auto cursor-pointer rounded-xl px-3 py-1 text-xs font-semibold text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            反算灵敏度
          </button>
        </div>
      )}
    </div>
  );
}
