// Event-triggered BGM / stinger soundboard inspired by BV15P3t6eEbF.
// Supports both general match/loot events AND per-legend Q (Tactical) / Ultimate rules.
// Master switch defaults to OFF. 100% local WebAudio & Blob URLs; zero game memory reads.

export type SoundTriggerEventId =
  | 'eliminated'
  | 'champion'
  | 'pack_red'
  | 'pack_gold'
  | 'pack_open'
  | 'summary'
  | 'knockdown'
  | 'kill';

export type SkillSlot = 'q' | 'ult';

export type SoundPresetId =
  | 'airhorn'
  | 'sad_trombone'
  | 'victory_fanfare'
  | 'red_drop'
  | 'gold_chime'
  | 'vine_boom'
  | 'shadow_whoosh'
  | 'ult_charge'
  | 'custom';

export interface SoundRule {
  eventId: SoundTriggerEventId;
  label: string;
  desc: string;
  enabled: boolean;
  presetId: SoundPresetId;
  customName?: string;
  volume: number; // 0..1
  cooldownSec: number;
  hotkey?: string;
}

export interface LegendSkillDef {
  slug: string;
  nameZh: string;
  nameEn: string;
  qName: string;
  ultName: string;
}

export interface SkillSoundRule {
  key: string; // `${slug}:${slot}`
  slug: string;
  slot: SkillSlot;
  enabled: boolean;
  presetId: SoundPresetId;
  customName?: string;
  volume: number;
  cooldownSec: number;
  hotkey: string;
}

export interface SoundboardLogEntry {
  id: number;
  label: string;
  source: string;
  time: string;
}

const STORAGE_KEY = 'apex-studio-event-soundboard-v2';

export const LEGEND_SKILL_DEFS: LegendSkillDef[] = [
  { slug: 'revenant', nameZh: '亡灵', nameEn: 'Revenant', qName: '暗影扑击', ultName: '锻造暗影' },
  { slug: 'wraith', nameZh: '恶灵', nameEn: 'Wraith', qName: '踏入虚空', ultName: '维度裂缝' },
  { slug: 'ash', nameZh: '艾什', nameEn: 'Ash', qName: '电弧陷阱', ultName: '相位撕裂' },
  { slug: 'octane', nameZh: '动力小子', nameEn: 'Octane', qName: '兴奋剂', ultName: '跳板' },
  { slug: 'pathfinder', nameZh: '探路者', nameEn: 'Pathfinder', qName: '钩爪', ultName: '滑索枪' },
  { slug: 'horizon', nameZh: '地平线', nameEn: 'Horizon', qName: '重力电梯', ultName: '黑洞' },
  { slug: 'bangalore', nameZh: '班加罗尔', nameEn: 'Bangalore', qName: '烟雾发射器', ultName: '雷声滚滚' },
  { slug: 'bloodhound', nameZh: '寻血猎犬', nameEn: 'Bloodhound', qName: '上帝之眼', ultName: '狩猎野兽' },
  { slug: 'gibraltar', nameZh: '直布罗陀', nameEn: 'Gibraltar', qName: '保护圆顶', ultName: '防御性轰炸' },
  { slug: 'lifeline', nameZh: '命脉', nameEn: 'Lifeline', qName: 'D.O.C. 治疗无人机', ultName: '光环护盾' },
  { slug: 'mirage', nameZh: '幻象', nameEn: 'Mirage', qName: '疯猫诱饵', ultName: '派对开始' },
  { slug: 'caustic', nameZh: '侵蚀', nameEn: 'Caustic', qName: '夜神毒气罐', ultName: '夜神毒气手雷' },
  { slug: 'wattson', nameZh: '沃特森', nameEn: 'Wattson', qName: '边界安全', ultName: '拦截塔' },
  { slug: 'crypto', nameZh: '密客', nameEn: 'Crypto', qName: '监视无人机', ultName: '无人机 EMP' },
  { slug: 'loba', nameZh: '罗芭', nameEn: 'Loba', qName: '盗贼的挚友', ultName: '黑市精品店' },
  { slug: 'rampart', nameZh: '兰伯特', nameEn: 'Rampart', qName: '强化掩体', ultName: '希拉机枪' },
  { slug: 'fuse', nameZh: '暴雷', nameEn: 'Fuse', qName: '集束炸弹', ultName: '广域轰炸' },
  { slug: 'valkyrie', nameZh: '瓦尔基里', nameEn: 'Valkyrie', qName: '飞弹集群', ultName: '天际俯冲' },
  { slug: 'seer', nameZh: '希尔', nameEn: 'Seer', qName: '焦点关注', ultName: '展演' },
  { slug: 'mad-maggie', nameZh: '疯玛吉', nameEn: 'Mad Maggie', qName: '暴乱钻头', ultName: '破坏球' },
  { slug: 'newcastle', nameZh: '纽卡斯尔', nameEn: 'Newcastle', qName: '机动护盾', ultName: '城堡墙' },
  { slug: 'vantage', nameZh: '万蒂奇', nameEn: 'Vantage', qName: '回声定位', ultName: '狙击手印记' },
  { slug: 'catalyst', nameZh: '卡特莉丝', nameEn: 'Catalyst', qName: '刺钉带', ultName: '漆黑之幕' },
  { slug: 'ballistic', nameZh: '弹道', nameEn: 'Ballistic', qName: '吹哨者', ultName: '暴风雨' },
  { slug: 'conduit', nameZh: '导管', nameEn: 'Conduit', qName: '辐射传输', ultName: '能量路障' },
  { slug: 'alter', nameZh: '变幻', nameEn: 'Alter', qName: '虚空通道', ultName: '虚空枢纽' },
  { slug: 'sparrow', nameZh: '麻雀', nameEn: 'Sparrow', qName: '追踪箭', ultName: '毒刺箭矢' },
  { slug: 'axle', nameZh: 'Axle', nameEn: 'Axle', qName: '战术技能 (Q)', ultName: '终极技能 (大招)' },
];

export const DEFAULT_SOUND_RULES: SoundRule[] = [
  {
    eventId: 'eliminated',
    label: '全队阵亡 / 白给',
    desc: '检测到小队淘汰音效或死亡状态时触发',
    enabled: true,
    presetId: 'sad_trombone',
    volume: 0.75,
    cooldownSec: 12,
  },
  {
    eventId: 'champion',
    label: '吃鸡 / 冠军结算',
    desc: '检测到结算界面为冠军 / #1 时触发',
    enabled: true,
    presetId: 'victory_fanfare',
    volume: 0.85,
    cooldownSec: 15,
  },
  {
    eventId: 'pack_red',
    label: '开箱出红（传家宝）',
    desc: '检测到传家宝碎片或红光音效触发',
    enabled: true,
    presetId: 'red_drop',
    volume: 0.9,
    cooldownSec: 6,
  },
  {
    eventId: 'pack_gold',
    label: '开箱出金',
    desc: '检测到传说级金色掉落时触发',
    enabled: true,
    presetId: 'gold_chime',
    volume: 0.75,
    cooldownSec: 4,
  },
  {
    eventId: 'knockdown',
    label: '击倒敌人（热键）',
    desc: '可绑定快捷键或手动试音触发',
    enabled: false,
    presetId: 'vine_boom',
    volume: 0.7,
    cooldownSec: 1.5,
    hotkey: 'F9',
  },
  {
    eventId: 'kill',
    label: '击杀确认（热键）',
    desc: '可绑定快捷键或手动试音触发',
    enabled: false,
    presetId: 'airhorn',
    volume: 0.65,
    cooldownSec: 1.5,
    hotkey: 'F10',
  },
  {
    eventId: 'pack_open',
    label: '打开补给箱',
    desc: 'OCR 检测到进入开箱界面时触发',
    enabled: false,
    presetId: 'gold_chime',
    volume: 0.5,
    cooldownSec: 5,
  },
  {
    eventId: 'summary',
    label: '战绩结算入库',
    desc: '每局结束结算截图识别完成时触发',
    enabled: false,
    presetId: 'airhorn',
    volume: 0.55,
    cooldownSec: 10,
  },
];

export const BUILTIN_PRESET_LABELS: Record<SoundPresetId, string> = {
  sad_trombone: '失落小号（白给）',
  victory_fanfare: '胜利凯旋号角',
  red_drop: '出红炸裂警报',
  gold_chime: '出金清脆钟声',
  vine_boom: '低音咚（Boom）',
  airhorn: '经典汽笛（MLG）',
  shadow_whoosh: '暗影突袭呼啸（Q）',
  ult_charge: '大招蓄力爆发（Ult）',
  custom: '自定义本地歌曲',
};

let audioCtx: AudioContext | null = null;
let currentAudio: HTMLAudioElement | null = null;
const customBlobUrls = new Map<string, string>();
const lastPlayedAt = new Map<string, number>();

// Master switch explicitly defaults to OFF
let masterEnabled = false;
let rules: SoundRule[] = DEFAULT_SOUND_RULES.map((r) => ({ ...r }));
let skillRules: Record<string, SkillSoundRule> = {};
let logs: SoundboardLogEntry[] = [];
let logSeq = 1;
const listeners = new Set<() => void>();

export function skillKey(slug: string, slot: SkillSlot): string {
  return `${slug}:${slot}`;
}

export function getDefaultSkillRule(slug: string, slot: SkillSlot): SkillSoundRule {
  return {
    key: skillKey(slug, slot),
    slug,
    slot,
    enabled: false,
    presetId: slot === 'q' ? 'shadow_whoosh' : 'ult_charge',
    volume: slot === 'q' ? 0.7 : 0.85,
    cooldownSec: slot === 'q' ? 3 : 8,
    hotkey: '',
  };
}

function hydrateState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as {
      masterEnabled?: boolean;
      rules?: Partial<SoundRule>[];
      skillRules?: Record<string, Partial<SkillSoundRule>>;
    };
    if (typeof parsed.masterEnabled === 'boolean') masterEnabled = parsed.masterEnabled;
    if (Array.isArray(parsed.rules)) {
      rules = DEFAULT_SOUND_RULES.map((def) => {
        const saved = parsed.rules?.find((x) => x.eventId === def.eventId);
        if (!saved) return { ...def };
        const presetId =
          saved.presetId === 'custom' && !customBlobUrls.has(def.eventId)
            ? def.presetId
            : (saved.presetId ?? def.presetId);
        return {
          ...def,
          enabled: saved.enabled ?? def.enabled,
          presetId,
          customName: saved.customName,
          volume: typeof saved.volume === 'number' ? Math.min(1, Math.max(0, saved.volume)) : def.volume,
          cooldownSec: typeof saved.cooldownSec === 'number' ? Math.max(0, saved.cooldownSec) : def.cooldownSec,
          hotkey: saved.hotkey ?? def.hotkey,
        };
      });
    }
    if (parsed.skillRules && typeof parsed.skillRules === 'object') {
      const next: Record<string, SkillSoundRule> = {};
      for (const [k, v] of Object.entries(parsed.skillRules)) {
        const [slug, slotRaw] = k.split(':');
        if (!slug || (slotRaw !== 'q' && slotRaw !== 'ult')) continue;
        const def = getDefaultSkillRule(slug, slotRaw);
        const presetId =
          v.presetId === 'custom' && !customBlobUrls.has(k)
            ? def.presetId
            : (v.presetId ?? def.presetId);
        next[k] = {
          ...def,
          enabled: Boolean(v.enabled),
          presetId,
          customName: v.customName,
          volume: typeof v.volume === 'number' ? Math.min(1, Math.max(0, v.volume)) : def.volume,
          cooldownSec: typeof v.cooldownSec === 'number' ? Math.max(0, v.cooldownSec) : def.cooldownSec,
          hotkey: typeof v.hotkey === 'string' ? v.hotkey.trim() : '',
        };
      }
      skillRules = next;
    }
  } catch {
    // ignore storage errors
  }
}

hydrateState();

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ masterEnabled, rules, skillRules }));
  } catch {
    // ignore storage errors
  }
}

function notify() {
  for (const fn of listeners) fn();
}

export function subscribeSoundboard(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getSoundboardSnapshot() {
  return { masterEnabled, rules, skillRules, logs };
}

export function getSkillRule(slug: string, slot: SkillSlot): SkillSoundRule {
  const k = skillKey(slug, slot);
  return skillRules[k] ?? getDefaultSkillRule(slug, slot);
}

export function setSoundboardMasterEnabled(next: boolean) {
  masterEnabled = next;
  saveState();
  notify();
}

export function updateSoundRule(eventId: SoundTriggerEventId, patch: Partial<SoundRule>) {
  rules = rules.map((r) => (r.eventId === eventId ? { ...r, ...patch } : r));
  saveState();
  notify();
}

export function updateSkillRule(slug: string, slot: SkillSlot, patch: Partial<SkillSoundRule>) {
  const k = skillKey(slug, slot);
  const base = skillRules[k] ?? getDefaultSkillRule(slug, slot);
  skillRules = { ...skillRules, [k]: { ...base, ...patch, key: k, slug, slot } };
  saveState();
  notify();
}

export function attachCustomAudioFile(eventId: SoundTriggerEventId, file: File) {
  const prev = customBlobUrls.get(eventId);
  if (prev) URL.revokeObjectURL(prev);
  customBlobUrls.set(eventId, URL.createObjectURL(file));
  updateSoundRule(eventId, { presetId: 'custom', customName: file.name, enabled: true });
}

export function clearCustomAudioFile(eventId: SoundTriggerEventId) {
  const prev = customBlobUrls.get(eventId);
  if (prev) URL.revokeObjectURL(prev);
  customBlobUrls.delete(eventId);
  const def = DEFAULT_SOUND_RULES.find((r) => r.eventId === eventId);
  updateSoundRule(eventId, { presetId: def?.presetId ?? 'gold_chime', customName: undefined });
}

export function attachCustomSkillAudioFile(slug: string, slot: SkillSlot, file: File) {
  const k = skillKey(slug, slot);
  const prev = customBlobUrls.get(k);
  if (prev) URL.revokeObjectURL(prev);
  customBlobUrls.set(k, URL.createObjectURL(file));
  updateSkillRule(slug, slot, { presetId: 'custom', customName: file.name, enabled: true });
}

export function clearCustomSkillAudioFile(slug: string, slot: SkillSlot) {
  const k = skillKey(slug, slot);
  const prev = customBlobUrls.get(k);
  if (prev) URL.revokeObjectURL(prev);
  customBlobUrls.delete(k);
  const def = getDefaultSkillRule(slug, slot);
  updateSkillRule(slug, slot, { presetId: def.presetId, customName: undefined });
}

export function stopAllSounds() {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.currentTime = 0;
    currentAudio = null;
  }
}

function getCtx(): AudioContext {
  if (!audioCtx) {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audioCtx = new Ctor();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  return audioCtx;
}

function playSynthPreset(presetId: SoundPresetId, volume: number) {
  const ctx = getCtx();
  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(Math.max(0.01, volume * 0.45), now);
  master.connect(ctx.destination);

  const tone = (freq: number, start: number, dur: number, type: OscillatorType, slideTo?: number, gainMul = 1) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now + start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + start + dur);
    g.gain.setValueAtTime(0.0001, now + start);
    g.gain.linearRampToValueAtTime(gainMul, now + start + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(now + start);
    osc.stop(now + start + dur + 0.02);
  };

  if (presetId === 'sad_trombone') {
    tone(311, 0, 0.34, 'sawtooth', 300, 0.55);
    tone(293, 0.36, 0.34, 'sawtooth', 284, 0.55);
    tone(277, 0.72, 0.34, 'sawtooth', 268, 0.55);
    tone(261, 1.08, 0.75, 'sawtooth', 218, 0.65);
  } else if (presetId === 'victory_fanfare') {
    tone(523.25, 0, 0.14, 'triangle', undefined, 0.7);
    tone(659.25, 0.14, 0.14, 'triangle', undefined, 0.75);
    tone(783.99, 0.28, 0.14, 'triangle', undefined, 0.8);
    tone(1046.5, 0.44, 0.65, 'triangle', undefined, 0.9);
    tone(783.99, 0.44, 0.65, 'sine', undefined, 0.45);
  } else if (presetId === 'red_drop') {
    tone(110, 0, 0.55, 'sawtooth', 52, 0.9);
    tone(880, 0.02, 0.2, 'square', 1320, 0.4);
    tone(660, 0.22, 0.45, 'sawtooth', 990, 0.5);
    tone(1320, 0.45, 0.4, 'triangle', 1760, 0.55);
  } else if (presetId === 'gold_chime') {
    tone(880, 0, 0.35, 'sine', undefined, 0.75);
    tone(1174.66, 0.09, 0.4, 'sine', undefined, 0.65);
    tone(1760, 0.18, 0.55, 'triangle', undefined, 0.4);
  } else if (presetId === 'vine_boom') {
    tone(115, 0, 0.58, 'sine', 34, 1.0);
    tone(58, 0, 0.48, 'triangle', 28, 0.7);
  } else if (presetId === 'shadow_whoosh') {
    tone(220, 0, 0.18, 'sawtooth', 620, 0.45);
    tone(480, 0.14, 0.36, 'triangle', 95, 0.75);
    tone(110, 0.1, 0.35, 'sine', 55, 0.6);
  } else if (presetId === 'ult_charge') {
    tone(98, 0, 0.48, 'sawtooth', 260, 0.6);
    tone(196, 0.28, 0.55, 'square', 520, 0.35);
    tone(65, 0.45, 0.65, 'sine', 38, 0.95);
  } else {
    // airhorn
    for (let i = 0; i < 3; i++) {
      const s = i * 0.18;
      tone(440, s, 0.15, 'sawtooth', 435, 0.4);
      tone(554, s, 0.15, 'sawtooth', 548, 0.35);
      tone(659, s, 0.15, 'square', 650, 0.25);
    }
    tone(440, 0.54, 0.42, 'sawtooth', 420, 0.45);
    tone(554, 0.54, 0.42, 'sawtooth', 530, 0.4);
  }
}

function playByKey(
  idKey: string,
  presetId: SoundPresetId,
  volume: number,
  cooldownSec: number,
  label: string,
  source: string,
  enabled: boolean,
  force: boolean,
): boolean {
  if (!force && (!masterEnabled || !enabled)) return false;
  const now = Date.now();
  const prev = lastPlayedAt.get(idKey) ?? 0;
  if (!force && now - prev < cooldownSec * 1000) return false;
  lastPlayedAt.set(idKey, now);

  try {
    const customUrl = customBlobUrls.get(idKey);
    if (presetId === 'custom' && customUrl) {
      stopAllSounds();
      const audio = new Audio(customUrl);
      audio.volume = volume;
      currentAudio = audio;
      void audio.play();
    } else {
      playSynthPreset(presetId === 'custom' ? 'gold_chime' : presetId, volume);
    }
  } catch {
    return false;
  }

  const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  logs = [{ id: logSeq++, label, source, time }, ...logs.slice(0, 19)];
  notify();
  return true;
}

export function triggerSoundEvent(eventId: SoundTriggerEventId, source = '自动检测', force = false): boolean {
  const rule = rules.find((r) => r.eventId === eventId);
  if (!rule) return false;
  return playByKey(rule.eventId, rule.presetId, rule.volume, rule.cooldownSec, rule.label, source, rule.enabled, force);
}

export function triggerLegendSkillSound(slug: string, slot: SkillSlot, source = '热键触发', force = false): boolean {
  const def = LEGEND_SKILL_DEFS.find((l) => l.slug === slug);
  const r = getSkillRule(slug, slot);
  const label = def
    ? `${def.nameZh} · ${slot === 'q' ? `Q ${def.qName}` : `大招 ${def.ultName}`}`
    : `${slug} · ${slot === 'q' ? 'Q' : '大招'}`;
  return playByKey(r.key, r.presetId, r.volume, r.cooldownSec, label, source, r.enabled, force);
}

let installed = false;
export function ensureSoundboardListeners() {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('apex-pack-opened', () => {
    triggerSoundEvent('pack_open', 'OCR 开箱检测');
  });
  window.addEventListener('apex-summary-upgraded', () => {
    triggerSoundEvent('summary', '战绩结算入库');
  });
  window.addEventListener('apex-summary-records-updated', (ev: Event) => {
    const detail = (ev as CustomEvent<{ records?: { placement?: number }[] }>).detail;
    const latest = detail?.records?.[0];
    if (latest?.placement === 1) {
      triggerSoundEvent('champion', '结算 #1 吃鸡');
    }
  });
  window.addEventListener('apex-death-triggered', () => {
    triggerSoundEvent('eliminated', '全队阵亡检测');
  });
  window.addEventListener('apex-pack-rarity', (ev: Event) => {
    const rarity = (ev as CustomEvent<{ rarity?: string }>).detail?.rarity;
    if (rarity === 'red' || rarity === 'heirloom') triggerSoundEvent('pack_red', '出红检测');
    else if (rarity === 'gold' || rarity === 'legendary') triggerSoundEvent('pack_gold', '出金检测');
  });
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (!masterEnabled) return;
    const key = e.key.toUpperCase();
    for (const r of rules) {
      if (r.enabled && r.hotkey && r.hotkey.toUpperCase() === key) {
        triggerSoundEvent(r.eventId, `快捷键 ${r.hotkey}`);
      }
    }
    for (const sr of Object.values(skillRules)) {
      if (sr.enabled && sr.hotkey && sr.hotkey.toUpperCase() === key) {
        triggerLegendSkillSound(sr.slug, sr.slot, `快捷键 ${sr.hotkey}`);
      }
    }
  });
}
