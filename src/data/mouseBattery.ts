export type PollingRateHz = 500 | 1000 | 2000 | 4000 | 8000;

export const POLLING_RATES: PollingRateHz[] = [500, 1000, 2000, 4000, 8000];

export interface MouseBatteryProfile {
  id: string;
  name: string;
  brand: string;
  /** Official or widely measured continuous battery life (hours) at 1000Hz, default mode */
  baseHoursAt1000Hz: number;
  capacityMah?: number;
  maxPollingHz: PollingRateHz;
  hasRgb: boolean;
  /** Typical extra wireless radio draw multipliers relative to 1000Hz (1.0x) */
  pollingMultipliers: Record<PollingRateHz, number>;
  note: string;
  driverName: string;
  driverUrl?: string;
}

// Wireless reference hours, lighting off. When a vendor only publishes endurance
// at 1 kHz, other rates use a shared estimate, not a claimed device measurement.
function series(brand: string, models: string[], hours: number, max: PollingRateHz, rgb = false,
  rates: Partial<Record<PollingRateHz, number>> = {}): MouseBatteryProfile[] {
  return models.map(model => ({
    id: (brand + '_' + model).toLowerCase().replace(/[^a-z0-9]+/g, '_'),
    name: brand + ' ' + model, brand, baseHoursAt1000Hz: hours, maxPollingHz: max,
    hasRgb: rgb, driverName: brand, note: '无线续航参考值，高回报率可能需要额外接收器。',
    pollingMultipliers: { 500: 0.88, 1000: 1, 2000: 1.45, 4000: 2.5, 8000: 4.5, ...rates },
  }));
}

export const MOUSE_BATTERY_PROFILES: MouseBatteryProfile[] = [
  {
    id: 'finalmouse_ulx',
    name: 'Finalmouse UltralightX (ULX)',
    brand: 'Finalmouse',
    baseHoursAt1000Hz: 80,
    capacityMah: 250,
    maxPollingHz: 8000,
    hasRgb: false,
    pollingMultipliers: { 500: 0.87, 1000: 1.0, 2000: 1.45, 4000: 2.5, 8000: 4.45 },
    note: '碳纤维超轻无线，无 RGB；开启 4K/8K 时耗电明显上升，可在 XPANEL 实时查看电压与电量。',
    driverName: 'Finalmouse XPANEL',
    driverUrl: 'https://xpanel.finalmouse.com',
  },
  {
    id: 'gpx_superlight_2',
    name: 'Logitech GPX Superlight 2 / 2c',
    brand: 'Logitech G',
    baseHoursAt1000Hz: 95,
    capacityMah: 300,
    maxPollingHz: 8000,
    hasRgb: false,
    pollingMultipliers: { 500: 0.88, 1000: 1.0, 2000: 1.42, 4000: 2.35, 8000: 4.1 },
    note: 'HERO 2 传感器能效优秀，1000Hz 标称约 95h，开启 4K/8K 会显著缩短续航。',
    driverName: 'Logitech G HUB',
    driverUrl: 'https://www.logitechg.com/innovation/g-hub.html',
  },
  {
    id: 'razer_viper_v3_pro',
    name: 'Razer Viper V3 Pro',
    brand: 'Razer',
    baseHoursAt1000Hz: 95,
    capacityMah: 300,
    maxPollingHz: 8000,
    hasRgb: false,
    pollingMultipliers: { 500: 0.88, 1000: 1.0, 2000: 1.4, 4000: 2.4, 8000: 4.75 },
    note: '官方标称 1K 约 95h / 2K 约 62h / 4K 约 40h / 8K 约 17h。',
    driverName: 'Razer Synapse 4',
    driverUrl: 'https://www.razer.com/synapse-4',
  },
  {
    id: 'razer_dav3_pro',
    name: 'Razer DeathAdder V3 Pro',
    brand: 'Razer',
    baseHoursAt1000Hz: 90,
    capacityMah: 300,
    maxPollingHz: 8000,
    hasRgb: false,
    pollingMultipliers: { 500: 0.88, 1000: 1.0, 2000: 1.45, 4000: 2.55, 8000: 4.6 },
    note: '搭配 HyperPolling 无线接收器支持 4K / 8K；常规 1K 续航约 90h。',
    driverName: 'Razer Synapse 4',
    driverUrl: 'https://www.razer.com/synapse-4',
  },
  {
    id: 'gpx_superlight_1',
    name: 'Logitech GPX Superlight (一代)',
    brand: 'Logitech G',
    baseHoursAt1000Hz: 70,
    capacityMah: 240,
    maxPollingHz: 1000,
    hasRgb: false,
    pollingMultipliers: { 500: 0.86, 1000: 1.0, 2000: 1.4, 4000: 2.4, 8000: 4.2 },
    note: '一代最高 1000Hz，标称约 70h；若使用超过 1–2 年建议将电池健康调至 80–90%。',
    driverName: 'Logitech G HUB',
    driverUrl: 'https://www.logitechg.com/innovation/g-hub.html',
  },
  {
    id: 'pulsar_x2',
    name: 'Pulsar X2V2 / X2H (含 4K/8K 接收器)',
    brand: 'Pulsar',
    baseHoursAt1000Hz: 75,
    capacityMah: 300,
    maxPollingHz: 8000,
    hasRgb: false,
    pollingMultipliers: { 500: 0.88, 1000: 1.0, 2000: 1.5, 4000: 2.65, 8000: 4.8 },
    note: '300mAh 电池在 1K 下表现稳定，4K/8K 建议随手插线补电。',
    driverName: 'Pulsar Software',
    driverUrl: 'https://www.pulsar.gg/pages/download',
  },
  {
    id: 'gwolves_warg_8k',
    name: 'G-Wolves Warg 8K / LYCAN 8K (游狼)',
    brand: 'G-Wolves (游狼)',
    baseHoursAt1000Hz: 75,
    capacityMah: 250,
    maxPollingHz: 8000,
    hasRgb: false,
    pollingMultipliers: { 500: 0.87, 1000: 1.0, 2000: 1.45, 4000: 2.5, 8000: 4.5 },
    note: 'PAW3955 + Nordic 54L 超轻 8K 无线方案；充电请接电脑 USB 口且保持底部开关开启，勿用手机快充头。',
    driverName: 'G-Wolves Web Driver',
    driverUrl: 'https://mouse.xyz/',
  },
  {
    id: 'gwolves_htx_ultra_8k',
    name: 'G-Wolves HTX Ultra 8K / HTX Mini 8K / 4K',
    brand: 'G-Wolves (游狼)',
    baseHoursAt1000Hz: 80,
    capacityMah: 250,
    maxPollingHz: 8000,
    hasRgb: false,
    pollingMultipliers: { 500: 0.87, 1000: 1.0, 2000: 1.45, 4000: 2.55, 8000: 4.6 },
    note: '250mAh 电池在 1K 下约 80h，开启 4K/8K 与竞技模式后耗电显著加快。',
    driverName: 'G-Wolves Web Driver',
    driverUrl: 'https://mouse.xyz/',
  },
  {
    id: 'gwolves_hts_plus_8k',
    name: 'G-Wolves HTS Plus Pro 8K / HTS Ultra / HT-S2 8K',
    brand: 'G-Wolves (游狼)',
    baseHoursAt1000Hz: 75,
    capacityMah: 250,
    maxPollingHz: 8000,
    hasRgb: false,
    pollingMultipliers: { 500: 0.87, 1000: 1.0, 2000: 1.45, 4000: 2.55, 8000: 4.65 },
    note: 'HTS Plus Pro / HTS Ultra / HT-S2 8K 系列；驱动电量百分比仅供参考，建议低电及时用电脑 USB 补电。',
    driverName: 'G-Wolves Web Driver',
    driverUrl: 'https://mouse.xyz/',
  },
  {
    id: 'gwolves_htm_vuk_8k',
    name: 'G-Wolves HTM Plus 8K / VUK 8K (游狼)',
    brand: 'G-Wolves (游狼)',
    baseHoursAt1000Hz: 70,
    capacityMah: 220,
    maxPollingHz: 8000,
    hasRgb: true,
    pollingMultipliers: { 500: 0.88, 1000: 1.0, 2000: 1.48, 4000: 2.6, 8000: 4.7 },
    note: '约 220mAh 轻量化电池，VUK 双传感器或 8K 竞技模式会进一步加快耗电。',
    driverName: 'G-Wolves Web Driver',
    driverUrl: 'https://mouse.xyz/',
  },
  {
    id: 'gwolves_hsk_fenrir_8k',
    name: 'G-Wolves HSK Pro v2.0 8K / HTR / Fenrir 8K',
    brand: 'G-Wolves (游狼)',
    baseHoursAt1000Hz: 55,
    capacityMah: 180,
    maxPollingHz: 8000,
    hasRgb: false,
    pollingMultipliers: { 500: 0.87, 1000: 1.0, 2000: 1.48, 4000: 2.6, 8000: 4.7 },
    note: '极轻指握与超短机身电池容量更小，8K 回报率建议日常训练后随手补电。',
    driverName: 'G-Wolves Web Driver',
    driverUrl: 'https://mouse.xyz/',
  },
  // https://zowie.benq.com/en-us/support/faq/0223013.html
  ...series('ZOWIE', ['EC1-CW','EC2-CW','EC3-CW','U2'], 70, 1000),
  ...series('ZOWIE', ['EC1-DW','EC2-DW','EC3-DW','FK1-DW','FK2-DW','S2-DW','U2-DW','ZA12-DW','ZA13-DW'],
    80, 4000, false, { 2000: 80 / 30, 4000: 80 / 24 }),
  ...series('Logitech G', ['G305 LIGHTSPEED','G304 LIGHTSPEED'], 250, 1000),
  ...series('Logitech G', ['G502 X PLUS'], 130, 1000, true),
  ...series('Logitech G', ['G502 X LIGHTSPEED'], 140, 1000),
  ...series('Logitech G', ['G903 HERO'], 140, 1000, true),
  ...series('Logitech G', ['G PRO Wireless','G703 HERO','G502 LIGHTSPEED'], 60, 1000, true),
  ...series('Razer', ['DeathAdder V4 Pro'], 150, 8000),
  ...series('Razer', ['DeathAdder V3 HyperSpeed'], 100, 8000),
  ...series('Razer', ['Viper V4 Pro'], 180, 8000),
  ...series('Razer', ['Viper V3 HyperSpeed'], 280, 8000),
  ...series('Razer', ['Viper V2 Pro'], 90, 8000),
  ...series('Razer', ['Viper Ultimate'], 70, 1000, true),
  ...series('Razer', ['Orochi V2'], 425, 1000),
  ...series('Razer', ['Cobra Pro'], 100, 8000, true),
  ...series('Razer', ['Basilisk V3 Pro 35K'], 140, 8000, true),
  ...series('Razer', ['Naga V2 Pro'], 150, 1000, true),
  ...series('HyperX', ['Pulsefire Haste Wireless','Pulsefire Haste 2 Wireless'], 100, 1000, true),
  ...series('Pulsar', ['Xlite V3 Mini','Xlite V3 Medium','Xlite V3 Large'], 100, 4000),
  ...series('LAMZU', ['Fnatic THORN 4K'], 80, 4000),
  ...series('ATK', ['X1 Pro Max','X1 Ultra','X1 Ultimate'], 150, 8000),
  ...series('VXE', ['R1 Pro'], 75, 4000),
  ...series('VXE', ['R1 Pro Max'], 150, 4000),
  ...series('VXE', ['MAD R','MAD R Major'], 60, 8000),
  ...series('VXE', ['MAD R+','MAD R Major+'], 150, 8000),
  {
    id: 'custom',
    name: '自定义鼠标参数',
    brand: '自定义',
    baseHoursAt1000Hz: 70,
    capacityMah: 280,
    maxPollingHz: 8000,
    hasRgb: true,
    pollingMultipliers: { 500: 0.87, 1000: 1.0, 2000: 1.45, 4000: 2.5, 8000: 4.5 },
    note: '按你鼠标标称 1000Hz 续航手动填入，系统按无线回报率与功能开关估算剩余时间。',
    driverName: '官方驱动',
  },
];

export interface BatteryFeatureFlags {
  /** Motion Sync / High-performance sensor tracking (+12%) */
  motionSync: boolean;
  /** RGB lighting enabled (+18%, only counted if profile supports or custom) */
  rgbOn: boolean;
  /** Continuous intense FPS play without idle sleep (+15%) */
  continuousPlay: boolean;
  /** Weak RF / longer receiver distance retransmission (+10%) */
  weakSignal: boolean;
}

export interface BatteryEstimateInput {
  profile: MouseBatteryProfile;
  /** Custom 1000Hz baseline hours when profile.id === 'custom' */
  customBaseHours?: number;
  /** Remaining charge 0..100 */
  percent: number;
  pollingHz: PollingRateHz;
  /** Battery health 50..100 (aging factor) */
  healthPercent: number;
  /** Daily gaming hours for "days left" estimate */
  dailyHours: number;
  features: BatteryFeatureFlags;
}

export interface BatteryBreakdownItem {
  id: string;
  label: string;
  extraMultiplier: number;
  sharePct: number;
}

export interface BatteryEstimateResult {
  effectiveFullHours: number;
  remainingHours: number;
  remainingMinutes: number;
  fullSeconds: number;
  remainingSeconds: number;
  baseFullHoursAt1000Hz: number;
  totalDrainMultiplier: number;
  daysLeft: number;
  /** Estimated Apex matches remaining (assuming ~18 min avg match) */
  approxMatches: number;
  urgency: 'good' | 'warn' | 'critical';
  breakdown: BatteryBreakdownItem[];
  table: Array<{
    hz: PollingRateHz;
    supported: boolean;
    fullHours: number;
    remainingHours: number;
    multiplier: number;
    deltaVsCurrentHours: number;
  }>;
}

// Piecewise 1S LiPo discharge curve (matches common wireless mouse ADC voltage readouts)
const LIPO_CURVE: Array<[number, number]> = [
  [4200, 100],
  [4120, 92],
  [4050, 84],
  [3980, 75],
  [3910, 65],
  [3850, 54],
  [3800, 44],
  [3750, 34],
  [3700, 24],
  [3640, 15],
  [3550, 8],
  [3450, 3],
  [3300, 0],
];

// Finalmouse ULX official XPANEL calibration curve (from OpenMouse / XPANEL)
const FINALMOUSE_CURVE: Array<[number, number]> = [
  [4380, 100],
  [4170, 75],
  [3880, 50],
  [3740, 25],
  [3660, 10],
  [3620, 5],
  [3000, 0.2],
];

export function voltageToPercent(millivolts: number, profileId?: string): number {
  if (!Number.isFinite(millivolts) || millivolts <= 0) return 0;
  if (profileId === 'finalmouse_ulx') {
    if (millivolts >= 4380) return 100;
    if (millivolts <= 3000) return 0;
    for (let i = 0; i < FINALMOUSE_CURVE.length - 1; i += 1) {
      const [hiV, hiP] = FINALMOUSE_CURVE[i];
      const [loV, loP] = FINALMOUSE_CURVE[i + 1];
      if (millivolts <= hiV && millivolts >= loV) {
        const ratio = (millivolts - loV) / (hiV - loV);
        return Math.round(loP + ratio * (hiP - loP));
      }
    }
  }
  const mv = Math.max(3300, Math.min(4200, millivolts));
  for (let i = 0; i < LIPO_CURVE.length - 1; i += 1) {
    const [hiV, hiP] = LIPO_CURVE[i];
    const [loV, loP] = LIPO_CURVE[i + 1];
    if (mv <= hiV && mv >= loV) {
      const ratio = (mv - loV) / (hiV - loV);
      return Math.round(loP + ratio * (hiP - loP));
    }
  }
  return mv >= 4200 ? 100 : 0;
}

export function nearestPollingRate(hz?: number | null): PollingRateHz | null {
  if (typeof hz !== 'number' || !Number.isFinite(hz) || hz <= 0 || hz > 16000) return null;
  if (hz >= 6000) return 8000;
  if (hz >= 3000) return 4000;
  if (hz >= 1500) return 2000;
  if (hz >= 750) return 1000;
  return 500;
}

export function sanitizeBatteryPercent(percent?: number | null): number | null {
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100) return null;
  return Math.round(percent);
}

export function sanitizeVoltageMv(millivolts?: number | null): number | null {
  if (typeof millivolts !== 'number' || !Number.isFinite(millivolts) || millivolts < 2500 || millivolts > 5000) {
    return null;
  }
  return millivolts;
}

export function sanitizeRssiDbm(rssi?: number | null): number | null {
  if (typeof rssi !== 'number' || !Number.isFinite(rssi) || rssi >= 0 || rssi < -127) return null;
  return rssi;
}

export interface BatteryLevelVisualState {
  known: boolean;
  fill: number | null;
  ariaValueNow: number | undefined;
  ariaValueText: string;
}

/**
 * Strictly distinguishes a real 0% battery reading from unknown/invalid inputs
 * (NaN, Infinity, negative, >100, null, undefined). Invalid values omit aria-valuenow.
 */
export function resolveBatteryLevelState(percent?: number | null): BatteryLevelVisualState {
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100) {
    return {
      known: false,
      fill: null,
      ariaValueNow: undefined,
      ariaValueText: '未知',
    };
  }
  const normalized = percent === 0 ? 0 : percent;
  const rounded = Math.round(normalized);
  return {
    known: true,
    fill: normalized,
    ariaValueNow: normalized === 0 ? 0 : rounded,
    ariaValueText: normalized > 0 && normalized < 1 ? '<1%' : `${rounded}%`,
  };
}

export function resolveLiveMouseBatteryPercent(
  batteryPercent?: number | null,
  batteryVoltageMv?: number | null,
  profileId = 'finalmouse_ulx',
): number | null {
  const pct = sanitizeBatteryPercent(batteryPercent);
  if (pct !== null) return pct;
  const mv = sanitizeVoltageMv(batteryVoltageMv);
  if (mv !== null) return voltageToPercent(mv, profileId);
  return null;
}

export interface BatteryReminderModeInput {
  liveConnected: boolean;
  batteryPercent?: number | null;
  batteryVoltageMv?: number | null;
  fullSeconds: number;
  remainingSeconds: number;
}

export interface BatteryReminderMode {
  automatic: boolean;
  seconds: number;
  voltageOnly: boolean;
}

export function resolveBatteryReminderMode(input: BatteryReminderModeInput): BatteryReminderMode {
  if (!input.liveConnected) {
    return { automatic: false, seconds: input.remainingSeconds, voltageOnly: false };
  }
  if (sanitizeBatteryPercent(input.batteryPercent) !== null) {
    return { automatic: true, seconds: input.fullSeconds, voltageOnly: false };
  }
  const hasVoltage = sanitizeVoltageMv(input.batteryVoltageMv) !== null;
  return { automatic: false, seconds: input.remainingSeconds, voltageOnly: hasVoltage };
}

export function estimateMouseBattery(input: BatteryEstimateInput): BatteryEstimateResult {
  const customHours =
    input.profile.id === 'custom' &&
    typeof input.customBaseHours === 'number' &&
    Number.isFinite(input.customBaseHours) &&
    input.customBaseHours > 0
      ? Math.min(500, input.customBaseHours)
      : input.profile.baseHoursAt1000Hz;
  const baseHours = Math.max(5, customHours);
  const safePercent = Number.isFinite(input.percent) ? input.percent : 0;
  const percent = Math.max(0, Math.min(100, safePercent));
  const safeHealth = Number.isFinite(input.healthPercent) ? input.healthPercent : 100;
  const health = Math.max(50, Math.min(100, safeHealth)) / 100;
  const safeDaily = Number.isFinite(input.dailyHours) ? input.dailyHours : 1;
  const dailyHours = Math.max(0.5, Math.min(24, safeDaily));

  const featureMultiplier =
    1 +
    (input.features.motionSync ? 0.12 : 0) +
    (input.features.rgbOn && input.profile.hasRgb ? 0.18 : 0) +
    (input.features.continuousPlay ? 0.15 : 0) +
    (input.features.weakSignal ? 0.1 : 0);

  const normalizedHz = nearestPollingRate(input.pollingHz) ?? 1000;
  const hz = normalizedHz > input.profile.maxPollingHz ? input.profile.maxPollingHz : normalizedHz;
  const pollingMult = input.profile.pollingMultipliers[hz] ?? 1;
  const totalDrainMultiplier = pollingMult * featureMultiplier;

  const effectiveFullHours = (baseHours * health) / totalDrainMultiplier;
  const remainingHours = effectiveFullHours * (percent / 100);
  const daysLeft = remainingHours / dailyHours;
  const approxMatches = Math.floor((remainingHours * 60) / 18);

  const urgency: 'good' | 'warn' | 'critical' =
    percent <= 15 || remainingHours < 3
      ? 'critical'
      : percent <= 30 || remainingHours < 8
        ? 'warn'
        : 'good';

  const rawParts: Array<{ id: string; label: string; extraMultiplier: number }> = [
    { id: 'base', label: pollingMult < 1 ? '传感器与待机基准 (500Hz)' : '传感器与待机基准 (1K)', extraMultiplier: Math.min(1, pollingMult) },
  ];
  if (pollingMult > 1) {
    rawParts.push({
      id: 'polling',
      label: `${hz}Hz 回报率开销`,
      extraMultiplier: pollingMult - 1,
    });
  }
  const featureBase = pollingMult;
  if (input.features.motionSync) {
    rawParts.push({ id: 'motion', label: 'Motion Sync / 竞技追踪', extraMultiplier: featureBase * 0.12 });
  }
  if (input.features.rgbOn && input.profile.hasRgb) {
    rawParts.push({ id: 'rgb', label: 'RGB 灯效常亮', extraMultiplier: featureBase * 0.18 });
  }
  if (input.features.continuousPlay) {
    rawParts.push({ id: 'play', label: '全时激战无休眠', extraMultiplier: featureBase * 0.15 });
  }
  if (input.features.weakSignal) {
    rawParts.push({ id: 'rf', label: '远距弱信号重传', extraMultiplier: featureBase * 0.1 });
  }

  const totalParts = rawParts.reduce((s, p) => s + p.extraMultiplier, 0) || 1;
  const breakdown: BatteryBreakdownItem[] = rawParts.map((p) => ({
    ...p,
    sharePct: Math.round((p.extraMultiplier / totalParts) * 100),
  }));

  const table = POLLING_RATES.map((hz) => {
    const m = input.profile.pollingMultipliers[hz] * featureMultiplier;
    const full = (baseHours * health) / m;
    const rem = full * (percent / 100);
    return {
      hz,
      supported: hz <= input.profile.maxPollingHz,
      fullHours: Number(full.toFixed(1)),
      remainingHours: Number(rem.toFixed(1)),
      multiplier: Number(m.toFixed(2)),
      deltaVsCurrentHours: Number((rem - remainingHours).toFixed(1)),
    };
  });

  return {
    effectiveFullHours: Number(effectiveFullHours.toFixed(1)),
    remainingHours: Number(remainingHours.toFixed(1)),
    fullSeconds: Math.round(effectiveFullHours * 3600),
    remainingSeconds: Math.round(remainingHours * 3600),
    remainingMinutes: remainingHours > 0 ? Math.max(1, Math.round(remainingHours * 60)) : 0,
    baseFullHoursAt1000Hz: baseHours,
    totalDrainMultiplier: Number(totalDrainMultiplier.toFixed(2)),
    daysLeft: Number(daysLeft.toFixed(1)),
    approxMatches,
    urgency,
    breakdown,
    table,
  };
}

export function batterySaverHint(result: BatteryEstimateResult, current: PollingRateHz) {
  if (current <= 1000 || !result.remainingMinutes) return null;
  const preferred = current >= 4000 ? 2000 : 1000;
  const row = result.table.find((r) => r.hz === preferred && r.supported);
  if (!row) return null;
  const gain = Number((row.remainingHours - result.remainingHours).toFixed(1));
  return gain > 0.5 ? { lowerHz: row.hz, targetRemaining: row.remainingHours, gain } : null;
}

export function formatHoursHuman(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) return '0 分钟';
  const minutes = Math.max(1, Math.round(hours * 60));
  const d = Math.floor(minutes / 1440);
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return [d && `${d} 天`, h && `${h} 小时`, m && `${m} 分钟`].filter(Boolean).join(' ');
}
