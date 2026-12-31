export interface NvidiaSettingItem {
  id: string;
  settingIdHex: string;
  name: string;
  description: string;
  defaultLabel: string;
  defaultValueHex: string;
  nonameLabel: string;
  nonameValueHex: string;
  valueType: 'Dword' | 'Binary';
}

export const NVIDIA_NONAME_SETTINGS: NvidiaSettingItem[] = [
  {
    id: 'triple_buffering',
    settingIdHex: '0x208469F1',
    name: '三重缓冲',
    description: '关闭可避免额外缓冲帧带来的输入延迟。',
    defaultLabel: '关',
    defaultValueHex: '0x00000000',
    nonameLabel: '关',
    nonameValueHex: '0x00000000',
    valueType: 'Dword',
  },
  {
    id: 'low_latency',
    settingIdHex: '0x0005F543',
    name: '低延迟模式',
    description: '开启（On）可减少 CPU 渲染队列积压，搭配游戏内 Reflex 效果更佳。',
    defaultLabel: '关',
    defaultValueHex: '0x00000000',
    nonameLabel: '开',
    nonameValueHex: '0x00000001',
    valueType: 'Dword',
  },
  {
    id: 'anisotropic_filtering',
    settingIdHex: '0x101E61A9',
    name: '各向异性过滤',
    description: '设为关闭以降低纹理采样开销，保持竞技响应速度。',
    defaultLabel: '应用程序控制',
    defaultValueHex: '0x00000000',
    nonameLabel: '关',
    nonameValueHex: '0x00000000',
    valueType: 'Dword',
  },
  {
    id: 'background_max_fps',
    settingIdHex: '0x10835007',
    name: '后台应用最大帧速率',
    description: '关闭以避免切屏回游戏时的限帧波动。',
    defaultLabel: '关',
    defaultValueHex: '0x00000000',
    nonameLabel: '关',
    nonameValueHex: '0x00000000',
    valueType: 'Dword',
  },
  {
    id: 'vsync',
    settingIdHex: '0x00A879CF',
    name: '垂直同步',
    description: '强制关闭垂直同步，彻底消除同步延迟。',
    defaultLabel: '使用 3D 应用程序设置',
    defaultValueHex: '0x60925292',
    nonameLabel: '关',
    nonameValueHex: '0x08416747',
    valueType: 'Dword',
  },
  {
    id: 'antialias_fxaa',
    settingIdHex: '0x1074C972',
    name: '平滑处理 - FXAA',
    description: '关闭避免画面模糊及额外着色器开销。',
    defaultLabel: '关',
    defaultValueHex: '0x00000000',
    nonameLabel: '关',
    nonameValueHex: '0x00000000',
    valueType: 'Dword',
  },
  {
    id: 'antialias_gamma',
    settingIdHex: '0x107AFC5B',
    name: '平滑处理 - 灰度纠正',
    description: '关闭配合平滑处理关闭使用。',
    defaultLabel: '开',
    defaultValueHex: '0x00000001',
    nonameLabel: '关',
    nonameValueHex: '0x00000000',
    valueType: 'Dword',
  },
  {
    id: 'max_frame_rate',
    settingIdHex: '0x10835002',
    name: '最大帧速率',
    description: '驱动层不限帧，交给游戏启动项 +fps_max 统一管理。',
    defaultLabel: '关',
    defaultValueHex: '0x00000000',
    nonameLabel: '关',
    nonameValueHex: '0x00000000',
    valueType: 'Dword',
  },
  {
    id: 'power_management',
    settingIdHex: '0x1057EB71',
    name: '电源管理模式',
    description: 'Apex 专属配置设为「最高性能优先」，防止战斗时显卡降频掉帧。',
    defaultLabel: '正常',
    defaultValueHex: '0x00000000',
    nonameLabel: '最高性能优先',
    nonameValueHex: '0x00000001',
    valueType: 'Dword',
  },
  {
    id: 'trilinear_opt',
    settingIdHex: '0x0084CD70',
    name: '纹理过滤 - 三线性优化',
    description: '开启以提升远近贴图过渡效率。',
    defaultLabel: '关',
    defaultValueHex: '0x00000000',
    nonameLabel: '开',
    nonameValueHex: '0x00000001',
    valueType: 'Dword',
  },
  {
    id: 'aniso_sample_opt',
    settingIdHex: '0x00E73211',
    name: '纹理过滤 - 各向异性采样优化',
    description: '开启降低采样负担，提高平均帧与 1% Low 帧。',
    defaultLabel: '关',
    defaultValueHex: '0x00000000',
    nonameLabel: '开',
    nonameValueHex: '0x00000001',
    valueType: 'Dword',
  },
  {
    id: 'negative_lod_bias',
    settingIdHex: '0x0019BB68',
    name: '纹理过滤 - 负 LOD 偏移',
    description: '设置为「允许」以配合高性能纹理过滤。',
    defaultLabel: '锁定',
    defaultValueHex: '0x00000001',
    nonameLabel: '允许',
    nonameValueHex: '0x00000000',
    valueType: 'Dword',
  },
  {
    id: 'texture_quality',
    settingIdHex: '0x00CE2691',
    name: '纹理过滤 - 质量',
    description: '改为「高性能」，优先保障帧率与响应速度。',
    defaultLabel: '质量',
    defaultValueHex: '0x00000000',
    nonameLabel: '高性能',
    nonameValueHex: '0x00000014',
    valueType: 'Dword',
  },
  {
    id: 'threaded_opt',
    settingIdHex: '0x20C1221E',
    name: '线程优化',
    description: '开启以更好地利用多核 CPU 分担驱动渲染线程。',
    defaultLabel: '自动',
    defaultValueHex: '0x00000000',
    nonameLabel: '开',
    nonameValueHex: '0x00000001',
    valueType: 'Dword',
  },
];

export const NVIDIA_EXTRA_GUIDES = [
  {
    id: 'display_scaling',
    title: '显示器缩放：选择「显示器」并勾选「覆盖缩放」',
    badge: '显示输出层（安全引导）',
    steps: [
      '打开 NVIDIA 控制面板 → 左侧选择「调整桌面尺寸和位置」。',
      '缩放模式选择「全屏」（4:3 拉伸去黑边）。',
      '「执行缩放的位置」选择「显示器」（仅台式机独显直连推荐；笔记本核显混合输出可能无此项）。',
      '勾选「覆盖由游戏和程序设置的缩放模式」，点击应用。',
    ],
    warning: '为避免误改笔记本核显/混合输出注册表导致黑屏，小水怪实验室不会强制修改显示输出层注册表，请按上方 4 步手动确认。',
  },
  {
    id: 'reflex',
    title: 'NVIDIA Reflex 低延迟（游戏内设置）',
    badge: 'Apex 游戏内',
    steps: [
      '进入 Apex Legends → 设置 → 视频。',
      '找到「NVIDIA Reflex 低延迟」。',
      '推荐设置为「已开启 + 增强（Enabled + Boost）」或「已开启」。',
      '说明：此选项为游戏内置开关，不在 N 卡控制面板 3D 设置列表里。',
    ],
  },
];

// A Blob made from a JS string always encodes UTF-8, irrespective of its MIME charset.
export function createNipBlob(xml: string): Blob {
  const bytes = new Uint8Array((xml.length + 1) * 2);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0xfeff, true);
  for (let i = 0; i < xml.length; i++) view.setUint16((i + 1) * 2, xml.charCodeAt(i), true);
  return new Blob([bytes], { type: 'application/xml;charset=utf-16' });
}

export function downloadNip(filename: string, xml: string): void {
  const url = URL.createObjectURL(createNipBlob(xml));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function generateNipXml(mode: 'noname' | 'default'): string {
  const settingsXml = NVIDIA_NONAME_SETTINGS.map((item) => {
    const val = mode === 'noname' ? item.nonameValueHex : item.defaultValueHex;
    const decSettingId = parseInt(item.settingIdHex, 16);
    const decValue = parseInt(val, 16);
    return `      <ProfileSetting>
        <SettingNameInfo>${item.name}</SettingNameInfo>
        <SettingID>${decSettingId}</SettingID>
        <SettingValue>${decValue}</SettingValue>
        <ValueType>${item.valueType}</ValueType>
      </ProfileSetting>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="utf-16"?>
<ArrayOfProfile>
  <Profile>
    <ProfileName>Apex Legends</ProfileName>
    <Executeables>
      <string>r5apex.exe</string>
      <string>r5apex_dx12.exe</string>
    </Executeables>
    <Settings>
${settingsXml}
    </Settings>
  </Profile>
</ArrayOfProfile>`;
}

/**
 * Generates an Apex-only NVIDIA Profile Inspector .nip configuring driver-level
 * NIS 2.0 Sharpening using official HexSettingIDs verified against Reference.xml (v3.0.2.1):
 * - 0x00598949: NIS Allow (0x0F allows GL/DX9/DX11/DX12)
 * - 0x00ABAC31: NIS V2 Enable
 * - 0x00ABAC21: NIS V2 Mode
 * - 0x00ABAB21: NIS V2 Value (0-100)
 */
export function generateSharpenNipXml(level: number): string {
  if (!Number.isInteger(level) || level < 0 || level > 100) {
    throw new RangeError('锐化值必须是 0 到 100 的整数');
  }
  const enable = level > 0 ? 1 : 0;
  const allow = level > 0 ? 0x0f : 0;
  const rows = [
    { name: 'NIS Allow', id: 0x00598949, val: allow },
    { name: 'NIS V2 Enable Nvapp Or Nvcp Required', id: 0x00abac31, val: enable },
    { name: 'NIS V2 Mode Nvapp Or Nvcp Required', id: 0x00abac21, val: enable },
    { name: 'NIS V2 Value Nvapp Or Nvcp Required', id: 0x00abab21, val: level },
  ];
  const settingsXml = rows
    .map(
      (r) => `      <ProfileSetting>
        <SettingNameInfo>${r.name}</SettingNameInfo>
        <SettingID>${r.id}</SettingID>
        <SettingValue>${r.val}</SettingValue>
        <ValueType>Dword</ValueType>
      </ProfileSetting>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="utf-16"?>
<ArrayOfProfile>
  <Profile>
    <ProfileName>Apex Legends</ProfileName>
    <Executeables>
      <string>r5apex.exe</string>
      <string>r5apex_dx12.exe</string>
    </Executeables>
    <Settings>
${settingsXml}
    </Settings>
  </Profile>
</ArrayOfProfile>`;
}
