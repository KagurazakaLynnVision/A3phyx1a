export type PadBrand = 'xbox' | 'ps';

export interface ControllerBindingRow {
  action: string;
  key: string; // canonical key token mapped per brand
  note?: string;
  changed?: boolean;
}

export interface ControllerLayoutPreset {
  id: string;
  name: string;
  enName: string;
  tag: string;
  group?: 'generic' | 'pro';
  region?: string;
  screenshotImages?: { file: string; caption: string }[];
  sourceLabel?: string;
  sourceUrl?: string;
  verifiedDate?: string;
  recommendedFor: string;
  summary: string;
  gripTip: string;
  paddleHint?: string;
  inGameExtras: string[];
  bindings: ControllerBindingRow[];
}

const TOKEN_LABELS: Record<string, { xbox: string; ps: string }> = {
  A: { xbox: 'A', ps: '×' },
  B: { xbox: 'B', ps: '○' },
  X: { xbox: 'X', ps: '□' },
  Y: { xbox: 'Y', ps: '△' },
  LB: { xbox: 'LB', ps: 'L1' },
  RB: { xbox: 'RB', ps: 'R1' },
  LT: { xbox: 'LT', ps: 'L2' },
  RT: { xbox: 'RT', ps: 'R2' },
  LS: { xbox: 'LS (左摇杆下压)', ps: 'L3 (左摇杆下压)' },
  RS: { xbox: 'RS (右摇杆下压)', ps: 'R3 (右摇杆下压)' },
  UP: { xbox: '十字键 ↑', ps: '十字键 ↑' },
  DOWN: { xbox: '十字键 ↓', ps: '十字键 ↓' },
  LEFT: { xbox: '十字键 ←', ps: '十字键 ←' },
  RIGHT: { xbox: '十字键 →', ps: '十字键 →' },
  'LB+RB': { xbox: 'LB + RB', ps: 'L1 + R1' },
  'A+RB': { xbox: 'A + RB', ps: '× + R1' },
  'A+X': { xbox: 'A + X', ps: '× + □' },
  'X+RB': { xbox: 'X + RB', ps: '□ + R1' },
  'P1': { xbox: '左背键 → A', ps: '左背键 → ×' },
  'P2': { xbox: '右背键 → B', ps: '右背键 → ○' },
  'P3': { xbox: '左上背键 → X', ps: '左上背键 → □' },
  'P4': { xbox: '右上背键 → Y', ps: '右上背键 → △' },
  'MAP': { xbox: 'View (地图)', ps: 'Touchpad (触摸板)' },
  'NONE': { xbox: '未绑定', ps: '未绑定' },
};

export interface ControllerSlotDef {
  action: string;
  column: 'left' | 'right';
  defaultKey: string;
}

/**
 * 16 canonical Apex Legends controller actions laid out to mirror the in-game
 * two-column "控制器预设" screen.
 */
export const APEX_CONTROLLER_SLOTS: ControllerSlotDef[] = [
  // Left column (8)
  { action: '跳跃 / 攀爬', column: 'left', defaultKey: 'A' },
  { action: '蹲 / 滑铲', column: 'left', defaultKey: 'B' },
  { action: '互动 / 换弹', column: 'left', defaultKey: 'X' },
  { action: '切枪 / 收枪', column: 'left', defaultKey: 'Y' },
  { action: '开镜 (ADS)', column: 'left', defaultKey: 'LT' },
  { action: '开火', column: 'left', defaultKey: 'RT' },
  { action: '战术技能 (Q)', column: 'left', defaultKey: 'LB' },
  { action: '标点 / 沟通', column: 'left', defaultKey: 'RB' },
  // Right column (8)
  { action: '奔跑 / 切换缩放', column: 'right', defaultKey: 'LS' },
  { action: '近战 / 挥拳', column: 'right', defaultKey: 'RS' },
  { action: '治疗轮盘', column: 'right', defaultKey: 'UP' },
  { action: '额外角色动作', column: 'right', defaultKey: 'DOWN' },
  { action: '切换开镜模式', column: 'right', defaultKey: 'LEFT' },
  { action: '手雷', column: 'right', defaultKey: 'RIGHT' },
  { action: '地图 (切换)', column: 'right', defaultKey: 'MAP' },
  { action: '终极技能 (大招)', column: 'right', defaultKey: 'LB+RB' },
];

export const REMAP_TOKEN_CHOICES: string[] = [
  'A', 'B', 'X', 'Y',
  'LB', 'RB', 'LT', 'RT',
  'LS', 'RS',
  'UP', 'DOWN', 'LEFT', 'RIGHT',
  'MAP',
  'LB+RB', 'A+RB', 'A+X',
  'P1', 'P2', 'P3', 'P4',
  'NONE',
];

export function getDefaultBindingMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const slot of APEX_CONTROLLER_SLOTS) {
    map[slot.action] = slot.defaultKey;
  }
  return map;
}

export function buildPresetBindingMap(preset: ControllerLayoutPreset): Record<string, string> {
  const map = getDefaultBindingMap();
  for (const row of preset.bindings) {
    map[row.action] = row.key;
  }
  return map;
}

export function formatPadToken(token: string, brand: PadBrand): string {
  return TOKEN_LABELS[token]?.[brand] ?? token;
}

export interface PerOpticValues {
  '1x': number;
  '2x': number;
  '3x': number;
  '4x': number;
  '6x': number;
  '8x': number;
  '10x': number;
  seer: number;
}

export interface ControllerSensProfile {
  id: string;
  name: string;
  shortLabel: string;
  sourceNote: string;
  isBugSens?: boolean;
  lookSens: number; // 1-8
  adsSens: number; // 1-8
  curve: 'linear' | 'classic' | 'steady' | 'fine_aim' | 'high_velocity';
  crouch: 'hold' | 'toggle';
  aim: 'hold' | 'toggle';
  survivalSlot: boolean;
  triggerDeadzone: 'none' | 'small' | 'default';
  perOpticEnabled: boolean;
  perOptic: PerOpticValues;
  note: string;
}

export const PER_OPTIC_ROWS: Array<{ key: keyof PerOpticValues; label: string }> = [
  { key: '1x', label: '1 倍镜瞄准镜' },
  { key: '2x', label: '2 倍镜瞄准镜' },
  { key: '3x', label: '3 倍镜瞄准镜' },
  { key: '4x', label: '4 倍镜瞄准镜' },
  { key: '6x', label: '6 倍镜瞄准镜' },
  { key: '8x', label: '8 倍镜瞄准镜' },
  { key: '10x', label: '10 倍镜瞄准镜' },
  { key: 'seer', label: '希尔被动技能' },
];

export const LOOK_SENS_LABELS: Record<number, string> = {
  1: '很低 (1)',
  2: '低 (2)',
  3: '默认 (3)',
  4: '高 (4)',
  5: '很高 (5)',
  6: '极高 (6)',
  7: '疯狂 (7)',
  8: '极速 (8)',
};

export const RESPONSE_CURVE_LABELS: Record<ControllerSensProfile['curve'], string> = {
  classic: '经典 (Classic)',
  steady: '稳定 (Steady)',
  fine_aim: '精瞄 (Fine Aim)',
  high_velocity: '高速 (High Velocity)',
  linear: '线性 (Linear)',
};

export const TRIGGER_DEADZONE_LABELS: Record<ControllerSensProfile['triggerDeadzone'], string> = {
  none: '无 (None)',
  small: '窄 (Small)',
  default: '默认 (Default)',
};

export const CONTROLLER_SENS_PROFILES: ControllerSensProfile[] = [
  {
    id: 'bug_4_1_linear',
    name: '4-1 线性 Bug（实拍对照）',
    shortLabel: '4-1 线性 Bug',
    sourceNote: '根据你提供的游戏内两张设置截图录入（主界面 4-1 线性 + 视镜设定已开启）',
    isBugSens: true,
    lookSens: 4,
    adsSens: 1,
    curve: 'linear',
    crouch: 'hold',
    aim: 'hold',
    survivalSlot: false,
    triggerDeadzone: 'none',
    perOpticEnabled: true,
    perOptic: {
      '1x': 2.9,
      '2x': 3.0,
      '3x': 3.0,
      '4x': 3.0,
      '6x': 3.0,
      '8x': 3.0,
      '10x': 3.0,
      seer: 2.9,
    },
    note: '⚠️ 主界面看起来只是很慢的「高(4) / 很低(1) / 线性」，但因为右侧「视镜设定」已开启且倍镜填了 2.9–3.0，实际就是俗称的 4-1 Bug 灵敏度；若不开启视镜设定直接抄 4-1 会慢到完全无法跟枪。',
  },
  {
    id: 'std_4_3_linear',
    name: '标准 4-3 线性（无 Bug）',
    shortLabel: '标准 4-3 线性',
    sourceNote: '主流职业通用基准（如 Koyful / Bubblegum 实拍）',
    isBugSens: false,
    lookSens: 4,
    adsSens: 3,
    curve: 'linear',
    crouch: 'hold',
    aim: 'hold',
    survivalSlot: false,
    triggerDeadzone: 'none',
    perOpticEnabled: false,
    perOptic: {
      '1x': 1.0,
      '2x': 1.0,
      '3x': 1.0,
      '4x': 1.0,
      '6x': 1.0,
      '8x': 1.0,
      '10x': 1.0,
      seer: 1.0,
    },
    note: '关闭「视镜设定」时各倍镜统一按基础瞄准灵敏度 3 运行，作为和 Bug 灵敏度对比的常规基准。',
  },
  {
    id: 'lily_3_3_linear',
    name: 'Lily · 3-3 线性 + 倍镜独立',
    shortLabel: 'Lily 3-3 独立',
    sourceNote: '已核验来源：BV1Z38Q6DErP (2026-08-26)',
    isBugSens: false,
    lookSens: 3,
    adsSens: 3,
    curve: 'linear',
    crouch: 'hold',
    aim: 'hold',
    survivalSlot: false,
    triggerDeadzone: 'none',
    perOpticEnabled: true,
    perOptic: {
      '1x': 1.1,
      '2x': 1.1,
      '3x': 1.2,
      '4x': 1.1,
      '6x': 1.1,
      '8x': 1.1,
      '10x': 1.1,
      seer: 3.2,
    },
    note: '同样开启了「视镜设定」，但基础 ADS 为 3 且倍镜只做小幅微调（1.1–1.2），属于常规倍镜独立微调而非低 ADS + 高倍率 Bug 灵敏度。',
  },
  {
    id: 'lykq_alc_2026',
    name: 'Lykq · ALC + 倍镜独立（2026-12）',
    shortLabel: 'Lykq ALC 2026',
    sourceNote: '已核验来源：X @apexbutclipped / Twitch lykq8don (2026-12-23)',
    isBugSens: false,
    lookSens: 4,
    adsSens: 3,
    curve: 'linear',
    crouch: 'hold',
    aim: 'hold',
    survivalSlot: true,
    triggerDeadzone: 'none',
    perOpticEnabled: true,
    perOptic: {
      '1x': 1.1,
      '2x': 0.88,
      '3x': 0.9,
      '4x': 0.8,
      '6x': 0.8,
      '8x': 0.8,
      '10x': 0.8,
      seer: 1.0,
    },
    note: '主界面虽显示 4-3 线性，但因下方 ALC（カスタムの視点操作）已开启（死区 15% / 外圈 2% / 曲线 10 / 偏航 160 / 俯仰 120 / 加速 220·0 / ADS 偏航 110*），实际按 ALC 生效。2 倍镜由 0.9 调整并在最终帧停留在 0.88。',
  },
];

export const CONTROLLER_LAYOUT_PRESETS: ControllerLayoutPreset[] = [
  {
    group: 'generic',
    id: 'default',
    name: '默认布局',
    enName: 'Default',
    tag: '游戏原始基准 · 对照用',
    recommendedFor: '对照改动项或使用原厂标准键位的玩家',
    summary: 'Apex Legends 游戏内初始默认按键配置。切换其它预设或手动改键后，与默认不同的项会自动高亮为橙色。',
    gripTip: '若你打算从零测试新键位，可先点「默认布局」再点击右侧任意行开始变更。',
    inGameExtras: ['互动/换弹：Tap to Use & Reload', '震动：关', '扳机死区：无'],
    bindings: [
      { action: '跳跃 / 攀爬', key: 'A' },
      { action: '蹲 / 滑铲', key: 'B' },
      { action: '互动 / 换弹', key: 'X' },
      { action: '切枪 / 收枪', key: 'Y' },
      { action: '开镜 (ADS)', key: 'LT' },
      { action: '开火', key: 'RT' },
      { action: '战术技能 (Q)', key: 'LB' },
      { action: '标点 / 沟通', key: 'RB' },
      { action: '奔跑 / 切换缩放', key: 'LS' },
      { action: '近战 / 挥拳', key: 'RS' },
      { action: '治疗轮盘', key: 'UP' },
      { action: '额外角色动作', key: 'DOWN' },
      { action: '切换开镜模式', key: 'LEFT' },
      { action: '手雷', key: 'RIGHT' },
      { action: '地图 (切换)', key: 'MAP' },
      { action: '终极技能 (大招)', key: 'LB+RB' },
    ],
  },
  {
    group: 'generic',
    id: 'button_puncher',
    name: '拳手布局',
    enName: 'Button Puncher',
    tag: '最经典 · 新手首选',
    recommendedFor: '无背键 / 常规握法玩家',
    summary: '仅将「蹲」与「近战」互换，右拇指无需离开右摇杆就能随时滑铲蹲起对枪。',
    gripTip: '普通握法即可，大幅提升中近距离蹲起拉扯能力。',
    inGameExtras: ['蹲：建议 Hold（长按）方便连滑', '互动/换弹：Tap to Use & Reload', '震动：关', '扳机死区：无'],
    bindings: [
      { action: '跳跃 / 攀爬', key: 'A' },
      { action: '蹲 / 滑铲', key: 'RS', changed: true, note: '与近战互换' },
      { action: '近战 / 挥拳', key: 'B', changed: true },
      { action: '战术技能 (Q)', key: 'LB' },
      { action: '终极技能 (大招)', key: 'LB+RB' },
      { action: '标点 / 沟通', key: 'RB' },
      { action: '互动 / 换弹', key: 'X' },
      { action: '切枪 / 收枪', key: 'Y' },
      { action: '开火', key: 'RT' },
      { action: '开镜 (ADS)', key: 'LT' },
      { action: '治疗轮盘', key: 'UP' },
      { action: '手雷', key: 'RIGHT' },
    ],
  },
  {
    group: 'generic',
    id: 'evolved',
    name: '进化布局',
    enName: 'Evolved',
    tag: '无背键身法推荐',
    recommendedFor: '想在不买背键、不练 C 手情况下兼顾跳+蹲+转视角',
    summary: 'LB/L1 跳跃 + 右摇杆下压蹲，把跳跃和蹲起同时脱离 ABXY/△○×□，对枪与身法最均衡。',
    gripTip: '左手食指常驻 LB/L1，中指按 LT/L2 或快速切换（需要 3–5 天肌肉记忆）。',
    inGameExtras: ['自动疾跑：按个人习惯可开', '蹲：Hold（长按）', '互动/换弹：Tap to Use & Reload', '扳机死区：无'],
    bindings: [
      { action: '跳跃 / 攀爬', key: 'LB', changed: true },
      { action: '蹲 / 滑铲', key: 'RS', changed: true },
      { action: '战术技能 (Q)', key: 'A', changed: true },
      { action: '近战 / 挥拳', key: 'B', changed: true },
      { action: '终极技能 (大招)', key: 'A+RB', changed: true },
      { action: '标点 / 沟通', key: 'RB' },
      { action: '互动 / 换弹', key: 'X' },
      { action: '切枪 / 收枪', key: 'Y' },
      { action: '开火', key: 'RT' },
      { action: '开镜 (ADS)', key: 'LT' },
      { action: '治疗轮盘', key: 'UP' },
      { action: '手雷', key: 'RIGHT' },
    ],
  },
  {
    group: 'generic',
    id: 'bumper_jumper',
    name: '肩键跳跃',
    enName: 'Bumper Jumper',
    tag: '经典 FPS 习惯',
    recommendedFor: '习惯 Halo / COD 肩键跳跃的手柄玩家',
    summary: 'LB/L1 跳跃、A/× 放战术技能，保持蹲在 B/○ 或搭配背键使用。',
    gripTip: '空中转向与跳拉枪更顺滑；想滑铲更顺可将左背键映射为蹲 (B/○)。',
    paddleHint: '若只有 1 对背键，推荐左背键=蹲 (B/○)。',
    inGameExtras: ['震动：关', '互动/换弹：Tap to Use & Reload', '扳机死区：无'],
    bindings: [
      { action: '跳跃 / 攀爬', key: 'LB', changed: true },
      { action: '蹲 / 滑铲', key: 'B' },
      { action: '战术技能 (Q)', key: 'A', changed: true },
      { action: '终极技能 (大招)', key: 'A+RB', changed: true },
      { action: '近战 / 挥拳', key: 'RS' },
      { action: '标点 / 沟通', key: 'RB' },
      { action: '互动 / 换弹', key: 'X' },
      { action: '切枪 / 收枪', key: 'Y' },
      { action: '开火', key: 'RT' },
      { action: '开镜 (ADS)', key: 'LT' },
      { action: '治疗轮盘', key: 'UP' },
      { action: '手雷', key: 'RIGHT' },
    ],
  },
  {
    group: 'generic',
    id: 'ninja',
    name: '忍者布局',
    enName: 'Ninja',
    tag: '极限身法党',
    recommendedFor: '专注滑铲跳/蹬墙跳，且不介意肩键标点位置调整的玩家',
    summary: 'LB/L1 跳、RB/R1 蹲，双手食指全覆盖跳跃和蹲起，拇指完全锁死在摇杆上。',
    gripTip: '注意：Apex 忍者布局中战利品箱标点/互动与普通布局略有不同，需花时间适应。',
    inGameExtras: ['注意检查舔包界面的标点与互动键冲突', '蹲：Hold（长按）', '震动：关'],
    bindings: [
      { action: '跳跃 / 攀爬', key: 'LB', changed: true },
      { action: '蹲 / 滑铲', key: 'RB', changed: true },
      { action: '战术技能 (Q)', key: 'X', changed: true },
      { action: '终极技能 (大招)', key: 'A+X', changed: true },
      { action: '标点 / 沟通', key: 'A', changed: true },
      { action: '互动 / 换弹', key: 'X', changed: true, note: '以游戏内 Ninja 页为准' },
      { action: '近战 / 挥拳', key: 'RS' },
      { action: '切枪 / 收枪', key: 'Y' },
      { action: '开火', key: 'RT' },
      { action: '开镜 (ADS)', key: 'LT' },
      { action: '治疗轮盘', key: 'UP' },
      { action: '手雷', key: 'RIGHT' },
    ],
  },
  {
    group: 'generic',
    id: 'default_claw',
    name: '默认 + C 手握法',
    enName: 'Default (Claw)',
    tag: '职业常见 · ImperialHal / Verhulst',
    recommendedFor: '右手习惯 C 手（食指按 ABXY/△○×□、中指按 RT/R2）的高阶玩家',
    summary: '游戏内保持默认按钮布局，靠右手食指直接操作跳/蹲/互动/切枪，右拇指永不离开摇杆。',
    gripTip: '⚠️ C 手对指关节压力较大，手指不适请立即改用背键方案，切勿硬撑。',
    inGameExtras: ['常见搭配：线性 4-3（无/小死区，ALC 关）', '互动/换弹：Tap to Use & Reload', '震动：关'],
    bindings: [
      { action: '跳跃 / 攀爬', key: 'A', note: '右手食指' },
      { action: '蹲 / 滑铲', key: 'B', note: '右手食指' },
      { action: '互动 / 换弹', key: 'X', note: '右手食指' },
      { action: '切枪 / 收枪', key: 'Y', note: '右手食指' },
      { action: '战术技能 (Q)', key: 'LB' },
      { action: '终极技能 (大招)', key: 'LB+RB' },
      { action: '标点 / 沟通', key: 'RB' },
      { action: '近战 / 挥拳', key: 'RS' },
      { action: '开火', key: 'RT', note: '右手中指' },
      { action: '开镜 (ADS)', key: 'LT' },
      { action: '治疗轮盘', key: 'UP' },
      { action: '手雷', key: 'RIGHT' },
    ],
  },
  {
    group: 'generic',
    id: 'paddles_pro',
    name: '背键通用方案',
    enName: 'Default + Back Paddles',
    tag: '2/4 背键最优解 · 护手推荐',
    recommendedFor: 'Xbox 精英 / DualSense Edge / 第三方带背键手柄玩家',
    summary: '游戏内保持默认键位，把高频动作直接映射到背面拨片，无需练 C 手即可实现全程不断视角。',
    gripTip: '最省手腕且最接近职业比赛容错率的方案。',
    paddleHint: '双背键：左=跳 (A/×)，右=蹲 (B/○)。四背键额外加：上左=互动/换弹 (X/□)，上右=切枪/收枪 (Y/△)。',
    inGameExtras: ['Steam Input 避坑：手柄自带驱动映射时，建议关闭 Steam Input 降延迟', '蹲：Hold（长按）', '互动/换弹：Tap to Use & Reload', '震动：关 / 扳机死区：无'],
    bindings: [
      { action: '跳跃 / 攀爬', key: 'P1', changed: true, note: '推荐左背键' },
      { action: '蹲 / 滑铲', key: 'P2', changed: true, note: '推荐右背键' },
      { action: '互动 / 换弹', key: 'X', note: '四背键建议上左' },
      { action: '切枪 / 收枪', key: 'Y', note: '四背键建议上右' },
      { action: '战术技能 (Q)', key: 'LB' },
      { action: '终极技能 (大招)', key: 'LB+RB' },
      { action: '标点 / 沟通', key: 'RB' },
      { action: '近战 / 挥拳', key: 'RS' },
      { action: '开火', key: 'RT' },
      { action: '开镜 (ADS)', key: 'LT' },
      { action: '治疗轮盘', key: 'UP' },
      { action: '手雷', key: 'RIGHT' },
    ],
  },
  {
    id: 'pro_dandanshu',
    group: 'pro',
    name: '蛋蛋鼠的BJ · BJJS_012',
    enName: '4-3 / 4-1 Bug 实拍',
    region: 'CN / APAC-S',
    tag: '中国 · 实拍截图 · 2026-12-16',
    verifiedDate: '2026-12-16',
    sourceLabel: 'B站 BV1JfUuzeEDH (2026-12-16)',
    sourceUrl: 'https://www.bilibili.com/video/BV1JfUuzeEDH',
    screenshotImages: [
      { file: 'dandanshu_202612_a.webp', caption: '控制器主界面（摇杆预设 / 蹲切换 / 震动进阶 / 视角 4 / 瞄準 1）' },
      { file: 'dandanshu_202612_b.webp', caption: '控制器下部（视角 4 / 瞄準 3 / 回应曲线经典 / 死角较窄）' },
    ],
    recommendedFor: '想对照国内职业手柄选手实拍设置与 4-3 / 4-1 Bug 演示的玩家',
    summary: '原视频标题为《鼠哥12.16日 43+41Bug设置 游戏设置》，画面未点开「按鍵配置」子页，仅公开控制器主界面与死区/灵敏度设置，直接对照截图手动调整即可。',
    gripTip: '视频未公开具体按键映射与背键配置，请结合自身握法搭配通用布局（如拳手/背键方案）使用。',
    inGameExtras: [
      '搖桿配置：預設 (Default)',
      '互動/裝填：輕按來使用與填裝',
      '蹲下按鍵：切換 (Toggle)',
      '瞄準按鍵：按住 (Hold)',
      '生存欄位按鍵：開',
      '震動：進階 / 自適應扳機：開',
      'LT/RT 死角：預設',
      '視角靈敏度：高 (4)；瞄準：1 或 3（畫面切換演示）',
      '回應曲線：經典 (Classic)',
      '看向死角 / 移動死角：較窄 (Small)',
    ],
    bindings: [],
  },
  {
    id: 'pro_koyful',
    group: 'pro',
    name: 'Koyful',
    enName: '4-3 Linear No Deadzone',
    region: 'NA',
    tag: '北美 · 实拍截图 · 2026-04-14',
    verifiedDate: '2026-04-14',
    sourceLabel: 'B站搬运 BV1s7QiBMEUZ (2026-04-14)',
    sourceUrl: 'https://www.bilibili.com/video/BV1s7QiBMEUZ',
    screenshotImages: [
      { file: 'koyful_202604_a.webp', caption: 'Controller 上半页（Stick Default / Crouch Hold / Trigger None / 4-3 Linear）' },
      { file: 'koyful_202604_b.webp', caption: 'Controller 下半页（Look Deadzone None / Movement Small / Vibration Off）' },
    ],
    recommendedFor: '标准 4-3 线性无死区竞技玩家',
    summary: '北美顶级手柄选手 Koyful 实拍控制器界面：经典 4-3 Linear 无死区、震动关闭、扳机死区无。原视频未点开 Button Layout 子页，以截图参数为准。',
    gripTip: '若右摇杆有明显漂移，可将 Look Deadzone 从 None 调回 Small。',
    inGameExtras: [
      'Stick Layout：Default',
      'Interact/Reload：Tap to Use and Reload',
      'Crouch / Aim：Hold',
      'Survival Slot：On',
      'Trigger Deadzones：None',
      'Look / ADS：High (4) / Default (3)',
      'Response Curve：Linear',
      'Look Deadzone：None / Movement Deadzone：Small',
      'Inverted Look：Off / Vibration：Off',
      '视频简介补充：FOV 116 · Sony INZONE M10S',
    ],
    bindings: [],
  },
  {
    id: 'pro_lily',
    group: 'pro',
    name: 'Lily',
    enName: 'Per-Optic ADS 1.1 / 1.2',
    region: 'APAC-N',
    tag: '职业手柄 · APAC-N · 实拍截图 · 2026-08-26',
    verifiedDate: '2026-08-26',
    sourceLabel: 'B站搬运 BV1Z38Q6DErP (2026-08-26)',
    sourceUrl: 'https://www.bilibili.com/video/BV1Z38Q6DErP',
    screenshotImages: [
      { file: 'lily_202608.webp', caption: '倍镜独立 ADS 灵敏度实拍（1x–10x 几乎全 1.1 / 3x 为 1.2 / 希尔被动 3.2）' },
    ],
    recommendedFor: '想参考日本手柄选手倍镜独立 ADS 微调的玩家',
    summary: '视频仅公开倍镜独立 ADS 灵敏度页面，未点开 Button Layout。简介标注主灵敏度为线性 3-3 / 1.1、无死区、1920×1440、FOV 116。',
    gripTip: '可先用自身主灵敏度（如 4-3 或 3-3 Linear），再按截图微调各倍镜倍率。',
    inGameExtras: [
      'スコープ倍率エイム感度：オン (On)',
      '1x / 2x / 4x / 6x / 8x / 10x：1.1',
      '3x 倍镜：1.2',
      '希尔被动 (Seer Passive)：3.2',
      '视频简介标注：线性 3-3 / 1.1 · 无死区 · 1920×1440 · FOV 116',
    ],
    bindings: [],
  },
  {
    id: 'pro_bubblegum',
    group: 'pro',
    name: 'Bubblegum',
    enName: '4-3 Linear + ALC Ref',
    region: 'NA',
    tag: '北美 · 实拍截图 · 2026-11-20',
    verifiedDate: '2026-11-20',
    sourceLabel: 'B站搬运 BV1VpyWzDEDa (2026-11-20)',
    sourceUrl: 'https://www.bilibili.com/video/BV1VpyWzDEDa',
    screenshotImages: [
      { file: 'bubblegum_202611_a.webp', caption: 'Controller 主界面实拍（4-3 Linear / Look Deadzone None / Vibration Off）' },
      { file: 'bubblegum_202611_b.webp', caption: 'ALC 自定义视角页面实拍（左侧 Yaw 数值被歌单弹窗遮挡，其余如画面所示）' },
    ],
    recommendedFor: '对照 S31 赛季 4-3 Linear 与 ALC 页面实拍的玩家',
    summary: '视频前半段展示 4-3 Linear 无死区主界面与 ALC 页面（未点开 Button Layout 子页）。注意 ALC 画面左侧 Yaw Speed 被播放器浮窗遮挡，请以截图可见数值为准。',
    gripTip: '若你使用默认 4-3 Linear，无需开启 ALC；ALC 截图仅作对照参考。',
    inGameExtras: [
      'Aim Button：Hold / Survival Slot：Off',
      'Vibration：Off / Trigger Deadzones：None',
      'Look / ADS：High (4) / Default (3)',
      'Response Curve：Linear / Look Deadzone：None',
      'Movement Deadzone：Small / Inverted Look：Off',
      'ALC 可见项：Deadzone 15% / Outer 2% / Curve 10 / Pitch 120 / Extra Yaw 220 / Extra Pitch 0 / Ramp-up Time 33% / Delay 0%',
    ],
    bindings: [],
  },
  {
    id: 'pro_lykq',
    group: 'pro',
    name: 'Lykq',
    enName: 'ALC 160/120 + Per-Optic 2x 0.88',
    region: 'APAC-N',
    tag: '日本 · 职业手柄 · WGR · 2026-12-23',
    verifiedDate: '2026-12-23',
    sourceLabel: 'X @apexbutclipped / Twitch lykq8don (2026-12-23)',
    sourceUrl: 'https://x.com/apexbutclipped/status/2136027941813244012',
    screenshotImages: [
      { file: 'lykq_202612_pad.webp', caption: 'コントローラー下部（主界面 4-3 线性呈暗色，因 ALC 已开启而被覆盖）' },
      { file: 'lykq_202612_alc.webp', caption: 'カスタムの視点操作（ALC：死区 15% / 外圈 2% / 曲线 10 / 偏航 160 / 俯仰 120 / 加速 220·0 / ADS 偏航 110*）' },
      { file: 'lykq_202612_optic.webp', caption: 'エイム時カスタム操作最终帧（2 倍镜由 0.9 调至 0.88，其余 1x=1.1 / 3x=0.9 / 4x-10x=0.8 / 希尔 1.0）' },
    ],
    recommendedFor: '想参考日本顶级手柄选手 Lykq 2026-12 实拍 ALC + 分倍镜微调的玩家',
    summary: '源自 Twitch lykq8don 剪辑（2026-12-23）。未点开按键配置子菜单；ALC 下半页（ADS 俯仰、辅助瞄准等）未滚出。2 倍镜在剪辑中从 0.9 改至最终帧 0.88。',
    gripTip: '主界面显示的 4-3 线性因 ALC 开启而失效，抄参数请以 ALC 数值和分倍镜表为准；ADS 偏航 110 位于画面底边裁切 2–3px，滑块长度与 110 吻合。',
    inGameExtras: [
      '摇杆预设：Default / 蹲与瞄准：Hold / 生存栏位：On',
      '震动：Off / 自适应扳机：Off / 扳机死区：None',
      '移动摇杆死区：Small / 反转视角：Off / 菜单光标速度：最左端',
      'ALC（已开）：Deadzone 15% / Outer 2% / Curve 10',
      'ALC 速度：Yaw 160 / Pitch 120 / Extra Yaw 220 / Extra Pitch 0',
      'ALC 加速：Ramp-up Time 33% / Delay 0% / ADS Yaw 110（底边略裁）',
      'Per-Optic（已开）：1x 1.1 / 2x 0.88（初值 0.9） / 3x 0.9 / 4x–10x 0.8 / 希尔 1.0',
    ],
    bindings: [],
  },
];
