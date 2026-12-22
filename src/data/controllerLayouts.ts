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
};

export function formatPadToken(token: string, brand: PadBrand): string {
  return TOKEN_LABELS[token]?.[brand] ?? token;
}

export const CONTROLLER_LAYOUT_PRESETS: ControllerLayoutPreset[] = [
  {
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
];
