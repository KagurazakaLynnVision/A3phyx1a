export interface WeaponTtkItem {
  name: string;
  class: string;
  category: string;
  ammo: string;
  body: number | string;
  shots: number | null;
  rpm: number | null;
  dps: number | null;
  ttk: number | null;
  s31Note?: string;
}

export interface WeaponTtkData {
  sourceName: string;
  sourceUrl: string;
  patchCovered: string;
  sourceUpdatedAt: string;
  updatedAt?: string;
  healthBaseline: number;
  note: string;
  weapons: WeaponTtkItem[];
}

export const ARMOR_BASELINES = [
  { hp: 150, label: '白甲 150' },
  { hp: 175, label: '蓝甲 175' },
  { hp: 200, label: '紫甲 200' },
  { hp: 225, label: '红甲 225' },
] as const;

export function parseBodyDamage(body: number | string): number {
  if (typeof body === 'number') return Number.isFinite(body) ? body : 0;
  const parts = body.split(/[×x*]/i).map((n) => Number(n.trim()));
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    return parts[0] * parts[1];
  }
  const single = Number(body);
  return Number.isFinite(single) ? single : 0;
}

export function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

export function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Dynamically recomputes body total damage, DPS, shots-to-kill, and TTK
 * from base (body, rpm) and the selected armor HP baseline.
 * This guarantees every hotfix damage/RPM change updates DPS/TTK everywhere.
 */
export function computeWeaponMetrics(w: WeaponTtkItem, healthBaseline: number) {
  const bodyTotal = parseBodyDamage(w.body);
  const validBody = bodyTotal > 0;
  const validRpm = typeof w.rpm === 'number' && Number.isFinite(w.rpm) && w.rpm > 0;

  const shots = validBody ? Math.ceil(healthBaseline / bodyTotal) : w.shots;
  const dps = validBody && validRpm ? round1((bodyTotal * (w.rpm as number)) / 60) : w.dps;
  const ttk = validBody && validRpm && shots !== null ? round2(((shots - 1) * 60) / (w.rpm as number)) : w.ttk;

  return {
    ...w,
    bodyTotal,
    shots,
    dps,
    ttk,
  };
}

const AMMO_ZH_MAP: Record<string, string> = {
  light: '轻型',
  heavy: '重型',
  energy: '能量',
  shotgun: '霰弹',
  sniper: '狙击',
  arrows: '箭矢',
};

export function ammoToZh(ammo?: string | null): string {
  if (!ammo) return '—';
  return ammo
    .split(',')
    .map((part) => {
      const clean = part.trim();
      return AMMO_ZH_MAP[clean.toLowerCase()] ?? clean;
    })
    .join('/');
}

const CLASS_ZH_MAP: Record<string, string> = {
  smg: '冲锋枪',
  ar: '突击步枪',
  lmg: '轻机枪',
  pistol: '手枪',
  shotgun: '霰弹枪',
  marksman: '射手步枪',
  sniper: '狙击步枪',
  sr: '狙击步枪',
};

export function classToZh(cls?: string | null): string {
  if (!cls) return '—';
  return CLASS_ZH_MAP[cls.trim().toLowerCase()] ?? cls;
}

export function isValidWeaponTtk(d: unknown): boolean {
  if (!d || typeof d !== 'object') return false;
  const obj = d as Partial<WeaponTtkData>;
  return (
    typeof obj.sourceUrl === 'string' &&
    typeof obj.sourceUpdatedAt === 'string' &&
    typeof obj.healthBaseline === 'number' &&
    Number.isFinite(obj.healthBaseline) &&
    obj.healthBaseline > 0 &&
    Array.isArray(obj.weapons) &&
    obj.weapons.length > 0 &&
    obj.weapons.every(
      (w) =>
        w &&
        typeof w === 'object' &&
        typeof w.name === 'string' &&
        typeof w.category === 'string' &&
        (typeof w.body === 'number' || typeof w.body === 'string'),
    )
  );
}
