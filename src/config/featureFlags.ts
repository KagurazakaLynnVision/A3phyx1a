import rawFlags from '../../feature-flags.json' with { type: 'json' };

export interface FeatureFlags {
  /** 色彩滤镜（ICC/Gamma/NVAPI DVC 与 NIS 锐化应用） */
  displayColorFilter: boolean;
  /** 分辨率切换（立即切换与随游戏自动切换） */
  displayResolutionSwitch: boolean;
  /** 麦克风增益（系统拉满、Equalizer APO 与虚拟麦切换） */
  micGainAndApo: boolean;
  /** 系统优化和注册表修改（游戏设置、低延迟与降噪写入） */
  systemTweaksAndRegistry: boolean;
}

export type FeatureFlagKey = keyof FeatureFlags;

export const FEATURE_FLAG_LABELS: Record<FeatureFlagKey, string> = {
  displayColorFilter: '色彩滤镜',
  displayResolutionSwitch: '分辨率切换',
  micGainAndApo: '麦克风增益',
  systemTweaksAndRegistry: '系统优化与注册表修改',
};

export const FEATURE_FLAGS: Readonly<FeatureFlags> = Object.freeze({
  displayColorFilter: Boolean(rawFlags.displayColorFilter),
  displayResolutionSwitch: Boolean(rawFlags.displayResolutionSwitch),
  micGainAndApo: Boolean(rawFlags.micGainAndApo),
  systemTweaksAndRegistry: Boolean(rawFlags.systemTweaksAndRegistry),
});

export function isFeatureEnabled(key: FeatureFlagKey): boolean {
  return FEATURE_FLAGS[key];
}

export function featureDisabledMessage(key: FeatureFlagKey): string {
  return `「${FEATURE_FLAG_LABELS[key]}」当前已在集中开关（feature-flags.json）中默认关闭；如需还原先前修改的系统设置，还原按钮仍可正常使用。`;
}

export function assertFeatureEnabled(key: FeatureFlagKey): void {
  if (!FEATURE_FLAGS[key]) {
    throw new Error(featureDisabledMessage(key));
  }
}
