import type { VideoConfigFieldSchema } from '../data/videoPresets';

export const VIDEO_EDITOR_GROUP_NAMES = [
  { name: '纹理与模型', short: '纹理' },
  { name: '光影与雾效', short: '光影' },
  { name: '粒子与物理', short: '粒子' },
  { name: '显示与同步', short: '显示' },
  { name: '高级与基础', short: '高级' },
] as const;

export type ControlKind = 'text' | 'switch' | 'segmented' | 'select';

export function resolveControlKind(field: VideoConfigFieldSchema, value: string): ControlKind {
  if (field.type === 'text') return 'text';
  const options = field.options ?? [];
  const known = options.some(option => option.value === value);
  if (!known) return 'select';
  if (field.type === 'switch' && options.length === 2) return 'switch';
  if (options.length >= 2 && options.length <= 3) return 'segmented';
  return 'select';
}

export function isAudioGammaLocked(key: string, preserveAudioGamma: boolean): boolean {
  return preserveAudioGamma && (key === 'setting.gamma' || key === 'setting.sound_volume');
}
