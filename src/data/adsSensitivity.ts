/**
 * Apex Legends ADS optic sensitivity math (MDH 100%, Viewspeed / MDH 75%, MDH 0%, 360°).
 *
 * Verified against Aimlabs v1.19.2.1-3813 table from Bilibili BV1NUaTeKEcf
 * (max abs error 0.00005 across all 35 entries: 104/106/108/110/120 FOV × 1x–10x)
 * and Zer0's !sens / !ads command (`1x = 1.330399` at 110 FOV, 360°-matched).
 *
 * Engine detail:
 * - Source base 4:3 hipfire FOV is `70 * cl_fovScale` (`cl_fovScale = 1.55` at FOV 110).
 * - Optic base 4:3 FOVs (at `cl_fovScale = 1.0`): 1x = 60°, Nx = 2·atan(tan(35°)/N).
 * - Apex's `mouse_zoomed_sensitivity_scalar` uses `round(70 * cl_fovScale)` for the
 *   internal hipfire denominator (`104→103`, `106→105`, `108→107`, `110→109`, `120→118`).
 */

export const APEX_SCOPES = ['1x', '2x', '3x', '4x', '6x', '8x', '10x'] as const;
export type ApexScope = (typeof APEX_SCOPES)[number];

export const APEX_SCOPE_INDEX: Record<ApexScope, number> = {
  '1x': 0,
  '2x': 1,
  '3x': 2,
  '4x': 3,
  '6x': 4,
  '8x': 5,
  '10x': 6,
};

/** Base 4:3 horizontal optic FOV (degrees) at cl_fovScale = 1.0 (hipfire = 70°). */
export const APEX_BASE_OPTIC_FOV43: Record<ApexScope, number> = {
  '1x': 60,
  '2x': (2 * 180 * Math.atan(Math.tan((35 * Math.PI) / 180) / 2)) / Math.PI,
  '3x': (2 * 180 * Math.atan(Math.tan((35 * Math.PI) / 180) / 3)) / Math.PI,
  '4x': (2 * 180 * Math.atan(Math.tan((35 * Math.PI) / 180) / 4)) / Math.PI,
  '6x': (2 * 180 * Math.atan(Math.tan((35 * Math.PI) / 180) / 6)) / Math.PI,
  '8x': (2 * 180 * Math.atan(Math.tan((35 * Math.PI) / 180) / 8)) / Math.PI,
  '10x': (2 * 180 * Math.atan(Math.tan((35 * Math.PI) / 180) / 10)) / Math.PI,
};

export type AdsMatchMethod = 'mdh100' | 'viewspeed' | 'mdh0' | '360' | 'custom';

export interface AspectRatioPreset {
  id: string;
  label: string;
  w: number;
  h: number;
}

export const ASPECT_RATIO_PRESETS: AspectRatioPreset[] = [
  { id: '16:9', label: '16:9（原生宽屏）', w: 16, h: 9 },
  { id: '16:10', label: '16:10', w: 16, h: 10 },
  { id: '4:3', label: '4:3', w: 4, h: 3 },
  { id: '21:9', label: '21:9（带鱼屏）', w: 21, h: 9 },
];

export interface FovScaleRow {
  fov: string;
  scale: string;
  note: string;
}

export const FOV_SCALE_TABLE: FovScaleRow[] = [
  { fov: '120', scale: '1.6875', note: '计算器支持的最大 FOV' },
  { fov: '116', scale: '1.6325', note: '无名常用超广视野' },
  { fov: '110', scale: '1.55', note: '游戏内滑条最大值' },
  { fov: '108', scale: '1.5225', note: '微收视野' },
  { fov: '106', scale: '1.495', note: '平衡视野' },
  { fov: '104', scale: '1.4675', note: '中远距更易锁定' },
  { fov: '102.28', scale: '1.4439', note: '视频备注：开镜 HFOV 接近 OW 103' },
];

export const ZER0_REFERENCE = {
  dpi: 1600,
  hipSens: 0.6,
  oneXScalar: 1.330399,
  otherScalars: 1.0,
  note: '视频截取 Zer0 直播指令（!sens / !ads）：1600 DPI / 0.6 / 1x 1.330399（按 110 FOV 360° 距离匹配），其余倍镜 1.0。',
};

export interface CrossGamePreset {
  id: 'ow2' | 'valorant' | 'cs2_169' | 'cs2_43' | 'custom';
  label: string;
  hfov: number;
  mYaw: number;
  defaultSens: number;
  note: string;
}

export const CM_PER_INCH = 2.54;

export const CROSS_GAME_PRESETS: CrossGamePreset[] = [
  { id: 'ow2', label: '守望先锋 2 (OW2)', hfov: 103, mYaw: 0.0066, defaultSens: calcSensFromCm360(800, 30.48, 0.0066), note: '默认 16:9 HFOV = 103°' },
  { id: 'valorant', label: '无畏契约 (VALORANT)', hfov: 103, mYaw: 0.07, defaultSens: 0.535, note: '默认 16:9 HFOV = 103°' },
  { id: 'cs2_169', label: 'CS2 / CS:GO (16:9)', hfov: 106.26, mYaw: 0.022, defaultSens: 1.705, note: 'VFOV 73.74° → 16:9 HFOV 106.26°' },
  { id: 'cs2_43', label: 'CS2 / CS:GO (4:3)', hfov: 90, mYaw: 0.022, defaultSens: 1.705, note: '4:3 HFOV = 90°' },
  { id: 'custom', label: '自定义 HFOV / cm', hfov: 103, mYaw: 0.022, defaultSens: 1.7, note: '手动输入源游戏 HFOV 与 360° 距离' },
];

const degToRad = (deg: number) => (deg * Math.PI) / 180;
const radToDeg = (rad: number) => (rad * 180) / Math.PI;

// Same extended range as the launch presets. The in-game slider stops at 110.
export const MIN_FOV_SCALE = 1;
export const MAX_FOV_SCALE = 1.6875;
const SCALE_STEP = 0.01375;

function clamp(value: number, min: number, max: number): number {
  return Number.isNaN(value) ? min : Math.max(min, Math.min(max, value));
}

function clampScale(scale: number): number {
  return clamp(scale, MIN_FOV_SCALE, MAX_FOV_SCALE);
}

export function fovSliderToScale(fov: number): number {
  return Number((1 + (clamp(fov, 70, 120) - 70) * SCALE_STEP).toFixed(6));
}

export function scaleToFovSlider(scale: number): number {
  return Number((70 + (clampScale(scale) - 1) / SCALE_STEP).toFixed(2));
}

/** Keep drafts like "." out of calculations. "1." and ".5" have unambiguous values. */
export function parseDecimal(raw: string, min = 0, max = Number.MAX_VALUE): number | null {
  const text = raw.trim();
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}

// Both conversions are reciprocal, with yaw in degrees per count at sensitivity 1.
export function calcCm360(dpi: number, sens: number, yaw = 0.022): number {
  if (!(dpi > 0 && sens > 0 && yaw > 0)) return 0;
  const cm = (360 * CM_PER_INCH) / (dpi * sens * yaw);
  return Number.isFinite(cm) ? cm : 0;
}

export function calcSensFromCm360(dpi: number, cm360: number, yaw = 0.022): number {
  return calcCm360(dpi, cm360, yaw);
}

function h43ToAspect(rad43: number, aspectW: number, aspectH: number): number {
  const aspect = aspectW / aspectH;
  const ratio = aspectW > 0 && aspectH > 0 && Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  return 2 * Math.atan(ratio * (3 / 4) * Math.tan(rad43 / 2));
}

function h43ToVertical(rad43: number): number {
  return 2 * Math.atan((3 / 4) * Math.tan(rad43 / 2));
}

export interface ScopeScalarResult {
  scope: ApexScope;
  index: number;
  scalar: number;
  hfovDeg: number;
  vfovDeg: number;
  cm360: number;
}

export interface AdsCalculationParams {
  fovScale: number;
  aspectW: number;
  aspectH: number;
  method: AdsMatchMethod;
  /** Used only when method === 'custom' (0..100). */
  mdhPercent?: number;
  /** Hipfire cm/360° used solely to display per-scope cm/360° equivalents. */
  hipCm360?: number;
  /** Matches Aimlabs / Apex internal rounded integer 4:3 hipfire base (`round(70 * cl_fovScale)`). */
  matchAimlabsRounding?: boolean;
}

export interface AdsCalculationOutput {
  fovScale: number;
  hipHfovDeg: number;
  hipVfovDeg: number;
  hipFov43Deg: number;
  hipBaseIntDeg: number;
  scopes: ScopeScalarResult[];
}

export function calcApexAdsScalars({
  fovScale,
  aspectW,
  aspectH,
  method,
  mdhPercent = 100,
  hipCm360 = 0,
  matchAimlabsRounding = true,
}: AdsCalculationParams): AdsCalculationOutput {
  const safeScale = clampScale(fovScale);
  const hipFov43Deg = 70 * safeScale;
  const hipBaseIntDeg = matchAimlabsRounding ? Math.round(hipFov43Deg) : hipFov43Deg;

  const h43HipRad = degToRad(hipFov43Deg);
  const h43HipBaseRad = degToRad(hipBaseIntDeg);
  const hAspectHipRad = h43ToAspect(h43HipRad, aspectW, aspectH);
  const vHipRad = h43ToVertical(h43HipRad);

  const p =
    method === 'mdh100'
      ? 1.0
      : method === 'viewspeed'
        ? 0.75
        : method === 'mdh0'
          ? 0.0
          : method === 'custom'
            ? clamp(mdhPercent / 100, 0, 1)
            : null;

  const scopes: ScopeScalarResult[] = APEX_SCOPES.map((scope) => {
    const h43OpticRad = degToRad(APEX_BASE_OPTIC_FOV43[scope] * safeScale);
    const hAspectOpticRad = h43ToAspect(h43OpticRad, aspectW, aspectH);
    const vOpticRad = h43ToVertical(h43OpticRad);

    // Apex internal turn-rate multiplier when scalar = 1.0 (aspect factor cancels out).
    const apexBaseRatio = Math.tan(h43OpticRad / 2) / Math.tan(h43HipBaseRad / 2);

    let desiredTurnRatio: number;
    if (p === null) {
      // 360° distance matching (same physical mouse distance for full rotation).
      desiredTurnRatio = 1.0;
    } else if (p <= 0.0001) {
      // Limit as p → 0 (MDH 0%: tracking speed consistency).
      desiredTurnRatio = Math.tan(hAspectOpticRad / 2) / Math.tan(hAspectHipRad / 2);
    } else {
      desiredTurnRatio =
        Math.atan(p * Math.tan(hAspectOpticRad / 2)) /
        Math.atan(p * Math.tan(hAspectHipRad / 2));
    }

    const scalar = desiredTurnRatio / apexBaseRatio;
    const cm360 = Number.isFinite(hipCm360) && hipCm360 > 0 ? hipCm360 / desiredTurnRatio : 0;

    return {
      scope,
      index: APEX_SCOPE_INDEX[scope],
      scalar,
      hfovDeg: radToDeg(hAspectOpticRad),
      vfovDeg: radToDeg(vOpticRad),
      cm360,
    };
  });

  return {
    fovScale: safeScale,
    hipHfovDeg: radToDeg(hAspectHipRad),
    hipVfovDeg: radToDeg(vHipRad),
    hipFov43Deg,
    hipBaseIntDeg,
    scopes,
  };
}

interface AdsOptions {
  seerScalar?: string;
  hipSens?: string;
}

// Clipboard, confirmation and Tauri must all use the same validated values.
export function buildAdsPatchEntries(scopes: ScopeScalarResult[], options: AdsOptions = {}) {
  const entries: { key: string; value: string }[] = [];
  if (options.hipSens !== undefined) {
    const hip = parseDecimal(options.hipSens, 0.000001, 20);
    if (hip === null) return [];
    entries.push({ key: 'mouse_sensitivity', value: hip.toFixed(6) });
  }
  entries.push({ key: 'mouse_use_per_scope_sensitivity_scalars', value: '1' });
  for (const s of scopes) {
    if (APEX_SCOPE_INDEX[s.scope] !== s.index || !(s.scalar >= 0.0001 && s.scalar <= 20)) return [];
    entries.push({ key: `mouse_zoomed_sensitivity_scalar_${s.index}`, value: s.scalar.toFixed(4) });
  }
  if (options.seerScalar?.trim()) {
    const seer = parseDecimal(options.seerScalar, 0, 20);
    if (seer === null || (seer > 0 && seer < 0.000001)) return [];
    entries.push({ key: 'mouse_zoomed_sensitivity_scalar_7', value: seer.toFixed(6) });
  }
  return entries;
}

export function buildSettingsCfgAdsSnippet(scopes: ScopeScalarResult[], options?: AdsOptions): string {
  return buildAdsPatchEntries(scopes, options)
    .map(({ key, value }) => `${key} "${value}"`)
    .join('\r\n');
}

export function calcCrossGameConversion(params: {
  srcCm360: number;
  srcHfovDeg: number;
  targetApexFovScale: number;
  targetAspectW?: number;
  targetAspectH?: number;
  targetDpi: number;
}): {
  apexHfovDeg: number;
  linearCm360: number;
  linearSens: number;
  exactMdh100Cm360: number;
  exactMdh100Sens: number;
} {
  const {
    srcCm360,
    srcHfovDeg,
    targetApexFovScale,
    targetAspectW = 16,
    targetAspectH = 9,
    targetDpi,
  } = params;
  const h43HipRad = degToRad(70 * clampScale(targetApexFovScale));
  const apexHfovRad = h43ToAspect(h43HipRad, targetAspectW, targetAspectH);
  const apexHfovDeg = radToDeg(apexHfovRad);

  const safeSrcHfov = clamp(srcHfovDeg, 10, 170);
  const safeCm = Number.isFinite(srcCm360) && srcCm360 > 0 ? srcCm360 : 0;
  const safeDpi = clamp(targetDpi, 50, 32000);

  // Formula shown in BV1NUaTeKEcf DLC 2 (linear HFOV ratio).
  const linearCm360 = safeCm * (apexHfovDeg / safeSrcHfov);
  // At MDH 100%, cm to the horizontal edge = cm/360 × HFOV/720.
  // Equal edge travel therefore uses the inverse of the video's HFOV ratio.
  const exactMdh100Cm360 = safeCm * (safeSrcHfov / apexHfovDeg);

  return {
    apexHfovDeg,
    linearCm360,
    linearSens: calcSensFromCm360(safeDpi, linearCm360),
    exactMdh100Cm360,
    exactMdh100Sens: calcSensFromCm360(safeDpi, exactMdh100Cm360),
  };
}
