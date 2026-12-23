export type KeybindSection =
  | '基础鼠标 (MOUSE SETTINGS)'
  | '移动 (MOVEMENT)'
  | '武器与技能 (WEAPONS & ABILITIES)'
  | '沟通 (COMMUNICATION)';

export interface KeybindItem {
  id: string;
  section: KeybindSection;
  labelEn: string;
  labelCn: string;
  key1: string;
  key2?: string;
  /** Optional Apex settings.cfg action name for safe partial patching */
  cfgCommand?: string;
  cfgKey1?: string;
  cfgKey2?: string;
  note?: string;
  highlight?: boolean;
}

export interface KeybindMouseSetting {
  labelEn: string;
  labelCn: string;
  value: string;
  note?: string;
}

export interface KeybindAudioItem {
  label: string;
  value: string;
}

export interface KeybindPresetProfile {
  id: string;
  name: string;
  tag: string;
  sourceLabel: string;
  sourceUrl?: string;
  verifiedDate: string;
  region?: string;
  updatedAt?: string;
  isReferenceOnly?: boolean;
  verifiedNote?: string;
  note?: string;
  mouseSettings: KeybindMouseSetting[];
  keybinds: KeybindItem[];
  referenceImage?: string;
  referenceImageCaption?: string;
  audioReference?: KeybindAudioItem[];
}

export const NONAME_MOUSE_SETTINGS: KeybindMouseSetting[] = [
  {
    labelEn: 'Mouse Sensitivity',
    labelCn: '鼠标灵敏度',
    value: '0.89',
    note: 'BV1Ch4B6SEA2 视频当时值；置顶动态后更新为 1600 DPI / 0.82',
  },
  { labelEn: 'Mouse Acceleration', labelCn: '鼠标加速', value: 'Off' },
  { labelEn: 'Mouse Invert', labelCn: '鼠标反转', value: 'Off' },
  { labelEn: 'Clamp Mouse Cursor to Game Window', labelCn: '锁定光标到游戏窗口', value: 'Off' },
  { labelEn: 'Lighting Effects', labelCn: '外设灯光联动', value: 'Off' },
];

/** Exact in-game Apex Legends MOUSE/KEYBOARD order from BV1Ch4B6SEA2 */
export const NONAME_KEYBINDS: KeybindItem[] = [
  // MOVEMENT
  { id: 'forward', section: '移动 (MOVEMENT)', labelEn: 'Move Forward', labelCn: '前进', key1: 'W', key2: '滚轮上', cfgCommand: '+forward', cfgKey1: 'w', cfgKey2: 'MWHEELUP', highlight: true, note: 'TS 核心绑定' },
  { id: 'backward', section: '移动 (MOVEMENT)', labelEn: 'Move Back', labelCn: '后退', key1: 'S', cfgCommand: '+backward', cfgKey1: 's' },
  { id: 'moveleft', section: '移动 (MOVEMENT)', labelEn: 'Move Left', labelCn: '左移', key1: 'A', cfgCommand: '+moveleft', cfgKey1: 'a' },
  { id: 'moveright', section: '移动 (MOVEMENT)', labelEn: 'Move Right', labelCn: '右移', key1: 'D', cfgCommand: '+moveright', cfgKey1: 'd' },
  { id: 'speed', section: '移动 (MOVEMENT)', labelEn: 'Sprint / Toggle Zoom', labelCn: '疾跑 / 切换倍镜', key1: 'LSHIFT', cfgCommand: '+speed', cfgKey1: 'LSHIFT' },
  { id: 'jump', section: '移动 (MOVEMENT)', labelEn: 'Jump', labelCn: '跳跃', key1: 'SPACE', key2: '滚轮下', cfgCommand: '+jump', cfgKey1: 'SPACE', cfgKey2: 'MWHEELDOWN', highlight: true, note: 'BHOP / SG 常用' },
  { id: 'toggle_duck', section: '移动 (MOVEMENT)', labelEn: 'Crouch (Toggle)', labelCn: '蹲（切换）', key1: 'C', cfgCommand: '+toggle_duck', cfgKey1: 'c' },
  { id: 'duck', section: '移动 (MOVEMENT)', labelEn: 'Crouch (Hold)', labelCn: '蹲（长按）', key1: 'LCTRL', cfgCommand: '+duck', cfgKey1: 'LCTRL' },

  // WEAPONS & ABILITIES
  { id: 'offhand1', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Tactical Ability', labelCn: '战术技能 (Q)', key1: 'Q', cfgCommand: '+offhand1', cfgKey1: 'q' },
  { id: 'offhand4', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Ultimate Ability', labelCn: '终极技能 (大招)', key1: 'Z', cfgCommand: '+offhand4', cfgKey1: 'z' },
  { id: 'use', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Interact / Pickup', labelCn: '互动 / 拾取', key1: 'E', cfgCommand: '+use; +use_long', cfgKey1: 'e' },
  { id: 'use_alt', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Alternate Interact', labelCn: '备用互动', key1: 'N', cfgCommand: '+use_alt', cfgKey1: 'n', note: '按不到 N 可自改鼠标侧键' },
  { id: 'inventory', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Inventory (Toggle)', labelCn: '背包（切换）', key1: 'TAB', cfgCommand: 'toggle_inventory', cfgKey1: 'TAB' },
  { id: 'map', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Map (Toggle)', labelCn: '地图（切换）', key1: 'M', cfgCommand: 'toggle_map', cfgKey1: 'm' },
  { id: 'attack', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Attack', labelCn: '开火', key1: '鼠标左键', cfgCommand: '+attack', cfgKey1: 'MOUSE1' },
  { id: 'firemode', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Toggle Fire Mode', labelCn: '切换开火模式', key1: 'B', cfgCommand: '+scriptCommand3', cfgKey1: 'b' },
  { id: 'zoom_toggle', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Aim Down Sight (Toggle)', labelCn: '开镜（切换）', key1: '' },
  { id: 'zoom', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Aim Down Sight (Hold)', labelCn: '开镜（长按）', key1: '鼠标右键', cfgCommand: '+zoom', cfgKey1: 'MOUSE2' },
  { id: 'melee', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Melee', labelCn: '近战', key1: 'V', cfgCommand: '+melee', cfgKey1: 'v' },
  { id: 'reload', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Reload', labelCn: '换弹', key1: 'R', cfgCommand: '+reload', cfgKey1: 'r' },
  { id: 'cycle_weapon', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Cycle Weapon', labelCn: '循环切换武器', key1: '' },
  { id: 'weapon1', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Equip Weapon 1', labelCn: '武器 1', key1: '1', cfgCommand: 'weaponSelectPrimary0', cfgKey1: '1' },
  { id: 'weapon2', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Equip Weapon 2', labelCn: '武器 2', key1: '2', cfgCommand: 'weaponSelectPrimary1', cfgKey1: '2' },
  { id: 'holster', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Holster Weapons', labelCn: '收枪', key1: '3', cfgCommand: 'weaponSelectPrimary2', cfgKey1: '3' },
  { id: 'grenade', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Equip Grenade', labelCn: '手雷', key1: 'G', cfgCommand: '+strafe', cfgKey1: 'g' },
  { id: 'survival', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Equip Survival Item', labelCn: '生存物品', key1: 'CAPS', cfgCommand: '+scriptCommand6', cfgKey1: 'CAPSLOCK', highlight: true },
  { id: 'heal_selected', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Selected Health Item', labelCn: '使用当前选中治疗品', key1: '4', cfgCommand: '+scriptCommand4', cfgKey1: '4' },
  { id: 'syringe', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Syringe', labelCn: '小血 (注射器)', key1: '' },
  { id: 'medkit', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Med Kit', labelCn: '大血 (医疗箱)', key1: '6', cfgCommand: 'use_consumable HEALTH_LARGE', cfgKey1: '6' },
  { id: 'shield_cell', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Shield Cell', labelCn: '小电 (护盾电池)', key1: '7', cfgCommand: 'use_consumable SHIELD_SMALL', cfgKey1: '7' },
  { id: 'shield_battery', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Shield Battery', labelCn: '大电 (护盾充电器)', key1: 'X', cfgCommand: 'use_consumable SHIELD_LARGE', cfgKey1: 'x', highlight: true, note: '一键秒拉大电' },
  { id: 'phoenix', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Phoenix Kit', labelCn: '凤凰治疗包', key1: '9', cfgCommand: 'use_consumable PHOENIX_KIT', cfgKey1: '9' },
  { id: 'utility', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Character Utility Action', labelCn: '角色额外功能', key1: 'H', cfgCommand: '+scriptCommand5', cfgKey1: 'h' },
  { id: 'inspect', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Inspect Weapon', labelCn: '检视武器', key1: 'Y', cfgCommand: 'weapon_inspect', cfgKey1: 'y', highlight: true },

  // COMMUNICATION
  { id: 'emote', section: '沟通 (COMMUNICATION)', labelEn: 'Legend Upgrade / Emote Wheel / Thank You', labelCn: '传奇升级 / 表情轮盘 / 感谢', key1: '5', cfgCommand: '+scriptCommand7', cfgKey1: '5', highlight: true, note: '复制器标点同样是 5' },
  { id: 'ping', section: '沟通 (COMMUNICATION)', labelEn: 'Ping', labelCn: '标点', key1: '鼠标中键', cfgCommand: '+ping', cfgKey1: 'MOUSE3' },
  { id: 'ping_enemy', section: '沟通 (COMMUNICATION)', labelEn: 'Ping (Enemy Here)', labelCn: '标点（敌人在这里）', key1: 'F', cfgCommand: 'ping_specific_type ENEMY', cfgKey1: 'f', highlight: true },
  { id: 'ping_going', section: '沟通 (COMMUNICATION)', labelEn: 'Ping (Going Here)', labelCn: '标点（前往这里）', key1: '' },
  { id: 'ping_looting', section: '沟通 (COMMUNICATION)', labelEn: 'Ping (Looting Here)', labelCn: '标点（搜刮这里）', key1: '' },
];

export const NONAME_AUDIO_REFERENCE: KeybindAudioItem[] = [
  { label: '主音量 (Master Volume)', value: '6%' },
  { label: '混音模式 (Audio Mix)', value: 'Focused' },
  { label: '声道配置 (Output Config)', value: 'Stereo' },
  { label: '麦克风模式', value: 'Toggle Mic' },
  { label: '接收语音音量', value: '48%' },
];

/** Extracted directly from BV1gx421k7iz frames (note: movement top rows scrolled off-screen, marked as default/unverified) */
const JR_KEYBINDS: KeybindItem[] = [
  { id: 'forward', section: '移动 (MOVEMENT)', labelEn: 'Move Forward', labelCn: '前进', key1: 'W', cfgCommand: '+forward', cfgKey1: 'w', note: '视频未展示顶部，默认 W' },
  { id: 'backward', section: '移动 (MOVEMENT)', labelEn: 'Move Back', labelCn: '后退', key1: 'S', cfgCommand: '+backward', cfgKey1: 's' },
  { id: 'moveleft', section: '移动 (MOVEMENT)', labelEn: 'Move Left', labelCn: '左移', key1: 'A', cfgCommand: '+moveleft', cfgKey1: 'a' },
  { id: 'moveright', section: '移动 (MOVEMENT)', labelEn: 'Move Right', labelCn: '右移', key1: 'D', cfgCommand: '+moveright', cfgKey1: 'd' },
  { id: 'speed', section: '移动 (MOVEMENT)', labelEn: 'Sprint / Toggle Zoom', labelCn: '疾跑 / 切换倍镜', key1: 'LSHIFT', cfgCommand: '+speed', cfgKey1: 'LSHIFT' },
  { id: 'jump', section: '移动 (MOVEMENT)', labelEn: 'Jump', labelCn: '跳跃', key1: 'SPACE', cfgCommand: '+jump', cfgKey1: 'SPACE' },
  { id: 'offhand1', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Tactical Ability', labelCn: '战术技能', key1: 'Q', cfgCommand: '+offhand1', cfgKey1: 'q' },
  { id: 'offhand4', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Ultimate Ability', labelCn: '终极技能', key1: 'Z', cfgCommand: '+offhand4', cfgKey1: 'z' },
  { id: 'use', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Interact / Pickup', labelCn: '互动 / 拾取', key1: 'E', cfgCommand: '+use; +use_long', cfgKey1: 'e' },
  { id: 'use_alt', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Alternate Interact', labelCn: '备用互动', key1: 'X', cfgCommand: '+use_alt', cfgKey1: 'x', highlight: true },
  { id: 'inventory', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Inventory (Toggle)', labelCn: '背包（切换）', key1: 'TAB', cfgCommand: 'toggle_inventory', cfgKey1: 'TAB' },
  { id: 'map', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Map (Toggle)', labelCn: '地图（切换）', key1: 'M', cfgCommand: 'toggle_map', cfgKey1: 'm' },
  { id: 'attack', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Attack', labelCn: '开火', key1: '鼠标左键', cfgCommand: '+attack', cfgKey1: 'MOUSE1' },
  { id: 'firemode', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Toggle Fire Mode', labelCn: '切换开火模式', key1: 'N', cfgCommand: '+scriptCommand3', cfgKey1: 'n', highlight: true },
  { id: 'zoom', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Aim Down Sight (Hold)', labelCn: '开镜（长按）', key1: '鼠标右键', cfgCommand: '+zoom', cfgKey1: 'MOUSE2' },
  { id: 'melee', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Melee', labelCn: '近战', key1: 'V', cfgCommand: '+melee', cfgKey1: 'v' },
  { id: 'reload', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Reload', labelCn: '换弹', key1: 'R', cfgCommand: '+reload', cfgKey1: 'r' },
  { id: 'grenade', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Equip Grenade', labelCn: '手雷', key1: '4', cfgCommand: '+strafe', cfgKey1: '4', highlight: true },
  { id: 'survival', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Equip Survival Item', labelCn: '生存物品', key1: 'LALT', cfgCommand: '+scriptCommand6', cfgKey1: 'LALT', highlight: true },
  { id: 'heal_selected', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Selected Health Item', labelCn: '使用当前选中治疗品', key1: '' },
  { id: 'syringe', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Syringe', labelCn: '小血 (注射器)', key1: '5', cfgCommand: 'use_consumable HEALTH_SMALL', cfgKey1: '5', highlight: true },
  { id: 'medkit', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Med Kit', labelCn: '大血 (医疗箱)', key1: 'T', cfgCommand: 'use_consumable HEALTH_LARGE', cfgKey1: 't', highlight: true },
  { id: 'shield_cell', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Shield Cell', labelCn: '小电 (护盾电池)', key1: 'C', cfgCommand: 'use_consumable SHIELD_SMALL', cfgKey1: 'c', highlight: true },
  { id: 'shield_battery', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Shield Battery', labelCn: '大电 (护盾充电器)', key1: 'F', cfgCommand: 'use_consumable SHIELD_LARGE', cfgKey1: 'f', highlight: true, note: '一键 F 秒拉大电' },
  { id: 'phoenix', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Phoenix Kit', labelCn: '凤凰治疗包', key1: 'MOUSE4', cfgCommand: 'use_consumable PHOENIX_KIT', cfgKey1: 'MOUSE4', highlight: true },
  { id: 'utility', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Character Utility Action', labelCn: '角色额外功能', key1: 'H', cfgCommand: '+scriptCommand5', cfgKey1: 'h' },
  { id: 'inspect', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Inspect Weapon', labelCn: '检视武器', key1: 'G', cfgCommand: 'weapon_inspect', cfgKey1: 'g', highlight: true },
  { id: 'emote', section: '沟通 (COMMUNICATION)', labelEn: 'Emote Wheel / Thank You', labelCn: '表情轮盘 / 感谢', key1: 'F1', cfgCommand: '+scriptCommand7', cfgKey1: 'F1', highlight: true },
  { id: 'ping', section: '沟通 (COMMUNICATION)', labelEn: 'Ping', labelCn: '标点', key1: 'MOUSE5', cfgCommand: '+ping', cfgKey1: 'MOUSE5', highlight: true },
];

const FAIDE_KEYBINDS: KeybindItem[] = [
  { id: 'duck', section: '移动 (MOVEMENT)', labelEn: 'Crouch (Hold)', labelCn: '蹲（长按）', key1: 'LCTRL', key2: '滚轮下', cfgCommand: '+duck', cfgKey1: 'LCTRL', cfgKey2: 'MWHEELDOWN', highlight: true, note: '身法高频蹲跳' },
  { id: 'offhand1', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Tactical Ability', labelCn: '战术技能', key1: 'Q', cfgCommand: '+offhand1', cfgKey1: 'q' },
  { id: 'offhand4', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Ultimate Ability', labelCn: '终极技能', key1: 'Z', cfgCommand: '+offhand4', cfgKey1: 'z' },
  { id: 'use', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Interact / Pickup', labelCn: '互动 / 拾取', key1: 'E', cfgCommand: '+use; +use_long', cfgKey1: 'e' },
  { id: 'use_alt', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Alternate Interact', labelCn: '备用互动', key1: 'X', cfgCommand: '+use_alt', cfgKey1: 'x', highlight: true },
  { id: 'heal_selected', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Selected Health Item', labelCn: '当前选中治疗品', key1: '4', cfgCommand: '+scriptCommand4', cfgKey1: '4' },
  { id: 'syringe', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Syringe', labelCn: '小血 (注射器)', key1: '5', cfgCommand: 'use_consumable HEALTH_SMALL', cfgKey1: '5' },
  { id: 'medkit', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Med Kit', labelCn: '大血 (医疗箱)', key1: '6', cfgCommand: 'use_consumable HEALTH_LARGE', cfgKey1: '6' },
  { id: 'shield_cell', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Shield Cell', labelCn: '小电 (护盾电池)', key1: '7', cfgCommand: 'use_consumable SHIELD_SMALL', cfgKey1: '7' },
  { id: 'shield_battery', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Shield Battery', labelCn: '大电 (护盾充电器)', key1: '8', cfgCommand: 'use_consumable SHIELD_LARGE', cfgKey1: '8' },
  { id: 'phoenix', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Phoenix Kit', labelCn: '凤凰治疗包', key1: '9', cfgCommand: 'use_consumable PHOENIX_KIT', cfgKey1: '9' },
];

const YUKAF_KEYBINDS: KeybindItem[] = [
  { id: 'duck', section: '移动 (MOVEMENT)', labelEn: 'Crouch (Hold)', labelCn: '蹲（长按）', key1: 'LCTRL', cfgCommand: '+duck', cfgKey1: 'LCTRL' },
  { id: 'offhand1', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Tactical Ability', labelCn: '战术技能', key1: 'Q', cfgCommand: '+offhand1', cfgKey1: 'q' },
  { id: 'offhand4', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Ultimate Ability', labelCn: '终极技能', key1: 'Z', cfgCommand: '+offhand4', cfgKey1: 'z' },
  { id: 'use', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Interact / Pickup', labelCn: '互动 / 拾取', key1: 'F', cfgCommand: '+use; +use_long', cfgKey1: 'f', highlight: true, note: 'ProSettings 公开项' },
  { id: 'use_alt', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Alternate Interact', labelCn: '备用互动', key1: 'MOUSE5', cfgCommand: '+use_alt', cfgKey1: 'MOUSE5', highlight: true },
  { id: 'syringe', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Syringe', labelCn: '小血 (注射器)', key1: '1', cfgCommand: 'use_consumable HEALTH_SMALL', cfgKey1: '1' },
  { id: 'medkit', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Med Kit', labelCn: '大血 (医疗箱)', key1: '2', cfgCommand: 'use_consumable HEALTH_LARGE', cfgKey1: '2' },
  { id: 'shield_cell', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Shield Cell', labelCn: '小电 (护盾电池)', key1: 'MOUSE4', cfgCommand: 'use_consumable SHIELD_SMALL', cfgKey1: 'MOUSE4', highlight: true },
  { id: 'shield_battery', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Shield Battery', labelCn: '大电 (护盾充电器)', key1: 'LALT', cfgCommand: 'use_consumable SHIELD_LARGE', cfgKey1: 'LALT', highlight: true },
  { id: 'phoenix', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Phoenix Kit', labelCn: '凤凰治疗包', key1: 'Y', cfgCommand: 'use_consumable PHOENIX_KIT', cfgKey1: 'y', highlight: true },
];

export const BUILTIN_KEYBIND_PRESETS: KeybindPresetProfile[] = [
  {
    id: 'noname',
    referenceImage: 'keybinds/noname_202609.webp',
    referenceImageCaption: '无名游戏内键位原图拼接长图（BV1Ch4B6SEA2 · 720P 逐帧去重 · 对照手调）',
    name: '无名 · iHateTheWorld',
    tag: '完整逐帧核对',
    sourceLabel: 'B站 BV1Ch4B6SEA2 · 720P',
    sourceUrl: 'https://www.bilibili.com/video/BV1Ch4B6SEA2',
    verifiedDate: '2026-09',
    mouseSettings: NONAME_MOUSE_SETTINGS,
    keybinds: NONAME_KEYBINDS,
    audioReference: NONAME_AUDIO_REFERENCE,
  },
  {
    id: 'apex_jr',
    name: 'Apex-JR · JonnyR',
    tag: 'B站视频实拍',
    sourceLabel: 'B站 BV1gx421k7iz（顶部移动栏未滚动到，仅列出视频已展示项）',
    sourceUrl: 'https://www.bilibili.com/video/BV1gx421k7iz',
    verifiedDate: '2024-03',
    note: '亮色高亮键为 JR 区别于默认的标志性改键（F 大电 / C 小电 / T 大血 / 5 小血 / LALT 生存 / 4 手雷）。',
    mouseSettings: [
      { labelEn: 'Mouse Sensitivity', labelCn: '鼠标灵敏度', value: '1.20', note: '视频期值；2026-12 直播间已更新为 1600 DPI / 0.65' },
      { labelEn: 'Mouse Acceleration', labelCn: '鼠标加速', value: 'Off' },
      { labelEn: 'Mouse Invert', labelCn: '鼠标反转', value: 'Off' },
      { labelEn: 'Clamp Mouse Cursor', labelCn: '锁定光标', value: 'Off' },
      { labelEn: 'Lighting Effects', labelCn: '外设灯光', value: 'On' },
    ],
    keybinds: JR_KEYBINDS,
  },
  {
    id: 'faide',
    name: 'Faide',
    tag: '海外身法 · 公开核心键',
    sourceLabel: 'Dot Esports / 公开资料汇总',
    sourceUrl: 'https://prosettings.net/players/faide/',
    verifiedDate: '2026-12',
    note: '仅收录公开确认的核心改键（其余未公开项不强行覆盖）。',
    mouseSettings: [
      { labelEn: 'DPI / Sensitivity', labelCn: 'DPI / 灵敏度参考', value: '1600 / 1.5' },
    ],
    keybinds: FAIDE_KEYBINDS,
  },
  {
    id: 'yukaf',
    name: 'YukaF',
    tag: 'APAC-N · 公开核心键',
    sourceLabel: 'ProSettings 公开键位',
    sourceUrl: 'https://prosettings.net/players/yukaf/',
    verifiedDate: '2026-09',
    note: '仅收录 ProSettings 公开的核心改键（F 互动 / 侧键小电 / LALT 大电）。',
    mouseSettings: [
      { labelEn: 'DPI / Sensitivity', labelCn: 'DPI / 灵敏度参考', value: '1600 / 0.7' },
    ],
    keybinds: YUKAF_KEYBINDS,
  },
  {
    id: 'kasssa',
    name: 'Kasssa · 卡莎（部分已知）',
    region: 'APAC-S',
    updatedAt: '2023-05-27',
    tag: '手型参考',
    verifiedDate: '2023-05-27',
    sourceLabel: 'B站录播 BV15M4y1e7N4',
    sourceUrl: 'https://www.bilibili.com/video/BV15M4y1e7N4',
    isReferenceOnly: true,
    verifiedNote: '标题明确记录独特手型习惯：大拇指按 Shift、小拇指按 Tab；其余完整键位暂未逐帧整理，请点击原视频查看。为避免误覆盖你的按键，本条仅供浏览参考，不直接写入 settings.cfg。',
    mouseSettings: [],
    keybinds: [],
  },
  {
    id: 'apex_qq_2410',
    name: 'Apex-QQ（2410版 · 实拍长图）',
    region: 'APAC-S',
    updatedAt: '2024-10-17',
    verifiedDate: '2024-10-17',
    tag: 'B站视频实拍',
    sourceLabel: 'B站 BV1zvyTYMEFW · 720P 逐帧核对',
    sourceUrl: 'https://www.bilibili.com/video/BV1zvyTYMEFW',
    referenceImage: 'keybinds/apex_qq_202410.webp',
    referenceImageCaption: 'Apex-QQ 游戏内键位原图拼接长图（BV1zvyTYMEFW · 含未注入项直观对照）',
    note: '高亮项为 QQ 标志性改键（C 长按蹲 / I 副背包 / 鼠标侧键4近战 / 鼠标侧键5检视 / F1 表情轮盘 / 解绑切换武器与求生物品及 4 往下治疗快捷）。2026-12 直播间已改 800 DPI / 1.3。',
    mouseSettings: [
      { labelEn: 'Mouse Sensitivity', labelCn: '鼠标灵敏度', value: '2.45', note: '2024-10 视频期值；2026-12-19 直播间最新为 800 DPI / 1.3 / ADS 1.1' },
      { labelEn: 'ADS Mouse Sensitivity Multiplier', labelCn: '开镜灵敏度倍率', value: '1.1', note: '每个光学变焦等级自定义 ADS：关闭' },
      { labelEn: 'Mouse Acceleration', labelCn: '鼠标加速', value: 'Off' },
      { labelEn: 'Mouse Invert', labelCn: '鼠标反转', value: 'Off' },
      { labelEn: 'Clamp Mouse Cursor to Game Window', labelCn: '锁定光标到游戏窗口', value: 'Off' },
      { labelEn: 'Lighting Effects', labelCn: '外设灯光联动', value: 'Off' },
    ],
    keybinds: [
      { id: 'forward', section: '移动 (MOVEMENT)', labelEn: 'Move Forward', labelCn: '前进', key1: 'W', key2: '滚轮上', cfgCommand: '+forward', cfgKey1: 'w', cfgKey2: 'MWHEELUP', highlight: true },
      { id: 'backward', section: '移动 (MOVEMENT)', labelEn: 'Move Back', labelCn: '后退', key1: 'S', cfgCommand: '+backward', cfgKey1: 's' },
      { id: 'moveleft', section: '移动 (MOVEMENT)', labelEn: 'Move Left', labelCn: '左移', key1: 'A', cfgCommand: '+moveleft', cfgKey1: 'a' },
      { id: 'moveright', section: '移动 (MOVEMENT)', labelEn: 'Move Right', labelCn: '右移', key1: 'D', cfgCommand: '+moveright', cfgKey1: 'd' },
      { id: 'speed', section: '移动 (MOVEMENT)', labelEn: 'Sprint / Toggle Zoom', labelCn: '疾跑 / 切换倍镜', key1: 'LSHIFT', cfgCommand: '+speed', cfgKey1: 'LSHIFT' },
      { id: 'jump', section: '移动 (MOVEMENT)', labelEn: 'Jump', labelCn: '跳跃', key1: 'SPACE', key2: '滚轮下', cfgCommand: '+jump', cfgKey1: 'SPACE', cfgKey2: 'MWHEELDOWN', highlight: true },
      { id: 'toggle_duck', section: '移动 (MOVEMENT)', labelEn: 'Crouch (Toggle)', labelCn: '蹲（切换）', key1: '' },
      { id: 'duck', section: '移动 (MOVEMENT)', labelEn: 'Crouch (Hold)', labelCn: '蹲（长按）', key1: 'LCTRL', key2: 'C', cfgCommand: '+duck', cfgKey1: 'LCTRL', cfgKey2: 'c', highlight: true },
      { id: 'offhand1', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Tactical Ability', labelCn: '战术技能 (Q)', key1: 'Q', cfgCommand: '+offhand1', cfgKey1: 'q' },
      { id: 'offhand4', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Ultimate Ability', labelCn: '终极技能 (大招)', key1: 'Z', cfgCommand: '+offhand4', cfgKey1: 'z' },
      { id: 'use', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Interact / Pickup', labelCn: '互动 / 拾取', key1: 'E', cfgCommand: '+use; +use_long', cfgKey1: 'e' },
      { id: 'use_alt', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Alternate Interact', labelCn: '备用互动', key1: 'X', cfgCommand: '+use_alt', cfgKey1: 'x', highlight: true },
      { id: 'inventory', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Inventory (Toggle)', labelCn: '背包（切换）', key1: 'TAB', key2: 'I', cfgCommand: 'toggle_inventory', cfgKey1: 'TAB', cfgKey2: 'i', highlight: true },
      { id: 'map', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Map (Toggle)', labelCn: '地图（切换）', key1: 'M', cfgCommand: 'toggle_map', cfgKey1: 'm' },
      { id: 'attack', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Attack', labelCn: '开火', key1: '鼠标左键', cfgCommand: '+attack', cfgKey1: 'MOUSE1' },
      { id: 'firemode', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Toggle Fire Mode', labelCn: '切换开火模式', key1: 'B', cfgCommand: '+scriptCommand3', cfgKey1: 'b' },
      { id: 'zoom_toggle', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Aim Down Sight (Toggle)', labelCn: '开镜（切换）', key1: '' },
      { id: 'zoom', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Aim Down Sight (Hold)', labelCn: '开镜（长按）', key1: '鼠标右键', cfgCommand: '+zoom', cfgKey1: 'MOUSE2' },
      { id: 'melee', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Melee', labelCn: '近战', key1: 'MOUSE4', cfgCommand: '+melee', cfgKey1: 'MOUSE4', highlight: true },
      { id: 'reload', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Reload', labelCn: '换弹', key1: 'R', cfgCommand: '+reload', cfgKey1: 'r' },
      { id: 'cycle_weapon', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Cycle Weapon', labelCn: '循环切换武器', key1: '', note: '视频中明确解除绑定' },
      { id: 'weapon1', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Equip Weapon 1', labelCn: '武器 1', key1: '1', cfgCommand: 'weaponSelectPrimary0', cfgKey1: '1' },
      { id: 'weapon2', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Equip Weapon 2', labelCn: '武器 2', key1: '2', cfgCommand: 'weaponSelectPrimary1', cfgKey1: '2' },
      { id: 'holster', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Holster Weapons', labelCn: '收枪', key1: '3', cfgCommand: 'weaponSelectPrimary2', cfgKey1: '3' },
      { id: 'grenade', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Equip Grenade', labelCn: '手雷', key1: 'G', cfgCommand: '+strafe', cfgKey1: 'g' },
      { id: 'survival', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Equip Survival Item', labelCn: '生存物品', key1: '', note: '视频中明确解除绑定' },
      { id: 'heal_selected', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Selected Health Item', labelCn: '使用当前选中治疗品', key1: '4', cfgCommand: '+scriptCommand4', cfgKey1: '4' },
      { id: 'syringe', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Syringe', labelCn: '小血 (注射器)', key1: '', note: '4 往下治疗快捷全部解除绑定' },
      { id: 'medkit', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Med Kit', labelCn: '大血 (医疗箱)', key1: '' },
      { id: 'shield_cell', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Shield Cell', labelCn: '小电 (护盾电池)', key1: '' },
      { id: 'shield_battery', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Shield Battery', labelCn: '大电 (护盾充电器)', key1: '' },
      { id: 'phoenix', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Phoenix Kit', labelCn: '凤凰治疗包', key1: '' },
      { id: 'utility', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Character Utility Action', labelCn: '角色额外功能', key1: 'H', cfgCommand: '+scriptCommand5', cfgKey1: 'h' },
      { id: 'inspect', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Inspect Weapon', labelCn: '检视武器', key1: 'MOUSE5', cfgCommand: 'weapon_inspect', cfgKey1: 'MOUSE5', highlight: true },
      { id: 'emote', section: '沟通 (COMMUNICATION)', labelEn: 'Legend Upgrade / Emote Wheel / Thank You', labelCn: '传奇升级 / 表情轮盘 / 感谢', key1: 'F1', cfgCommand: '+scriptCommand7', cfgKey1: 'F1', highlight: true },
    ],
  },
  {
    id: 'apex_qq_2507',
    name: 'Apex-QQ（2507版 · 待补全）',
    region: 'APAC-S',
    updatedAt: '2025-07-24',
    tag: '直播参考',
    verifiedDate: '2025-07-24',
    sourceLabel: 'B站录播 BV1utbfzgEhV（0721直播）',
    sourceUrl: 'https://www.bilibili.com/video/BV1utbfzgEhV',
    isReferenceOnly: true,
    verifiedNote: '对应 2025-07-21 直播推荐版画面/灵敏度/键位（16分33秒），完整键位暂未逐帧整理，请点击原视频对照。为避免误覆盖你的按键，本条仅供浏览参考，不直接写入 settings.cfg。',
    mouseSettings: [],
    keybinds: [],
  },
  {
    id: 'pite174_2302',
    name: 'Pite · 皮特174（2302版 · 实拍长图）',
    region: 'APAC-S',
    updatedAt: '2023-02-14',
    verifiedDate: '2023-02-14',
    tag: 'B站录播实拍',
    sourceLabel: 'B站 BV1Zv4y1s7SJ · 720P 逐帧核对',
    sourceUrl: 'https://www.bilibili.com/video/BV1Zv4y1s7SJ',
    referenceImage: 'keybinds/pite174_202302.webp',
    referenceImageCaption: 'Pite · 皮特174 游戏内键位原图拼接长图（BV1Zv4y1s7SJ · 2023-02 录播对照）',
    note: '高亮项为皮特174 标志性改键：鼠标中键互动 / E 标点 / G 大招 / 2 收枪 / 3 副武器 / 4 手雷 / LALT 生存 / MOUSE4 治疗 / MOUSE5 近战 / X 表情 / N 检视。',
    mouseSettings: [
      { labelEn: 'Mouse Sensitivity', labelCn: '鼠标灵敏度', value: '2.3', note: '与 Liquipedia 400 DPI / 2.3 一致' },
      { labelEn: 'Mouse Acceleration', labelCn: '鼠标加速', value: 'Off' },
      { labelEn: 'Mouse Invert', labelCn: '鼠标反转', value: 'Off' },
      { labelEn: 'Clamp Mouse Cursor to Game Window', labelCn: '锁定光标到游戏窗口', value: 'On' },
    ],
    keybinds: [
      // MOVEMENT
      { id: 'forward', section: '移动 (MOVEMENT)', labelEn: 'Move Forward', labelCn: '前进', key1: 'W', key2: '滚轮上', cfgCommand: '+forward', cfgKey1: 'w', cfgKey2: 'MWHEELUP', highlight: true },
      { id: 'backward', section: '移动 (MOVEMENT)', labelEn: 'Move Back', labelCn: '后退', key1: 'S', cfgCommand: '+backward', cfgKey1: 's' },
      { id: 'moveleft', section: '移动 (MOVEMENT)', labelEn: 'Move Left', labelCn: '左移', key1: 'A', cfgCommand: '+moveleft', cfgKey1: 'a' },
      { id: 'moveright', section: '移动 (MOVEMENT)', labelEn: 'Move Right', labelCn: '右移', key1: 'D', cfgCommand: '+moveright', cfgKey1: 'd' },
      { id: 'speed', section: '移动 (MOVEMENT)', labelEn: 'Sprint / Toggle Zoom', labelCn: '疾跑 / 切换倍镜', key1: 'LSHIFT', cfgCommand: '+speed', cfgKey1: 'LSHIFT' },
      { id: 'jump', section: '移动 (MOVEMENT)', labelEn: 'Jump', labelCn: '跳跃', key1: 'SPACE', key2: '滚轮下', cfgCommand: '+jump', cfgKey1: 'SPACE', cfgKey2: 'MWHEELDOWN', highlight: true },
      { id: 'toggle_duck', section: '移动 (MOVEMENT)', labelEn: 'Crouch (Toggle)', labelCn: '蹲（切换）', key1: 'C', cfgCommand: '+toggle_duck', cfgKey1: 'c' },
      { id: 'duck', section: '移动 (MOVEMENT)', labelEn: 'Crouch (Hold)', labelCn: '蹲（长按）', key1: 'LCTRL', cfgCommand: '+duck', cfgKey1: 'LCTRL' },
      // WEAPONS & ABILITIES
      { id: 'offhand1', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Tactical Ability', labelCn: '战术技能 (Q)', key1: 'Q', cfgCommand: '+offhand1', cfgKey1: 'q' },
      { id: 'offhand4', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Ultimate Ability', labelCn: '终极技能 (大招)', key1: 'G', cfgCommand: '+offhand4', cfgKey1: 'g', highlight: true },
      { id: 'use', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Interact / Pickup', labelCn: '互动 / 拾取', key1: '鼠标中键', cfgCommand: '+use; +use_long', cfgKey1: 'MOUSE3', highlight: true },
      { id: 'use_alt', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Alternate Interact', labelCn: '备用互动', key1: '' },
      { id: 'inventory', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Inventory (Toggle)', labelCn: '背包（切换）', key1: 'TAB', key2: 'I', cfgCommand: 'toggle_inventory', cfgKey1: 'TAB', cfgKey2: 'i' },
      { id: 'map', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Map (Toggle)', labelCn: '地图（切换）', key1: 'M', cfgCommand: 'toggle_map', cfgKey1: 'm' },
      { id: 'attack', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Attack', labelCn: '开火', key1: '鼠标左键', cfgCommand: '+attack', cfgKey1: 'MOUSE1' },
      { id: 'firemode', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Toggle Fire Mode', labelCn: '切换开火模式', key1: 'B', cfgCommand: '+scriptCommand3', cfgKey1: 'b' },
      { id: 'zoom_toggle', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Aim Down Sight (Toggle)', labelCn: '开镜（切换）', key1: '' },
      { id: 'zoom', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Aim Down Sight (Hold)', labelCn: '开镜（长按）', key1: '鼠标右键', cfgCommand: '+zoom', cfgKey1: 'MOUSE2' },
      { id: 'melee', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Melee', labelCn: '近战', key1: 'MOUSE5', cfgCommand: '+melee', cfgKey1: 'MOUSE5', highlight: true },
      { id: 'reload', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Reload', labelCn: '换弹', key1: 'R', cfgCommand: '+reload', cfgKey1: 'r' },
      { id: 'cycle_weapon', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Cycle Weapon', labelCn: '循环切换武器', key1: '' },
      { id: 'weapon1', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Equip Weapon 1', labelCn: '武器 1', key1: '1', cfgCommand: 'weaponSelectPrimary0', cfgKey1: '1' },
      { id: 'weapon2', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Equip Weapon 2', labelCn: '武器 2', key1: '3', cfgCommand: 'weaponSelectPrimary1', cfgKey1: '3', highlight: true, note: '3 切副武器、2 收枪' },
      { id: 'holster', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Holster Weapons', labelCn: '收枪', key1: '2', cfgCommand: 'weaponSelectPrimary2', cfgKey1: '2', highlight: true, note: '2 收枪、3 切副武器' },
      { id: 'grenade', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Equip Grenade', labelCn: '手雷', key1: '4', cfgCommand: '+strafe', cfgKey1: '4', highlight: true },
      { id: 'survival', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Equip Survival Item', labelCn: '生存物品', key1: 'LALT', cfgCommand: '+scriptCommand6', cfgKey1: 'LALT', highlight: true },
      { id: 'heal_selected', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Selected Health Item', labelCn: '使用当前选中治疗品', key1: 'MOUSE4', cfgCommand: '+scriptCommand4', cfgKey1: 'MOUSE4', highlight: true },
      { id: 'syringe', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Syringe', labelCn: '小血 (注射器)', key1: '5', cfgCommand: 'use_consumable HEALTH_SMALL', cfgKey1: '5' },
      { id: 'medkit', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Med Kit', labelCn: '大血 (医疗箱)', key1: '6', cfgCommand: 'use_consumable HEALTH_LARGE', cfgKey1: '6' },
      { id: 'shield_cell', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Shield Cell', labelCn: '小电 (护盾电池)', key1: '7', cfgCommand: 'use_consumable SHIELD_SMALL', cfgKey1: '7' },
      { id: 'shield_battery', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Shield Battery', labelCn: '大电 (护盾充电器)', key1: '8', cfgCommand: 'use_consumable SHIELD_LARGE', cfgKey1: '8' },
      { id: 'phoenix', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Use Phoenix Kit', labelCn: '凤凰治疗包', key1: '9', cfgCommand: 'use_consumable PHOENIX_KIT', cfgKey1: '9' },
      { id: 'utility', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Character Utility Action', labelCn: '角色额外功能', key1: 'H', cfgCommand: '+scriptCommand5', cfgKey1: 'h' },
      { id: 'inspect', section: '武器与技能 (WEAPONS & ABILITIES)', labelEn: 'Inspect Weapon', labelCn: '检视武器', key1: 'N', cfgCommand: 'weapon_inspect', cfgKey1: 'n', highlight: true },
      // COMMUNICATION
      { id: 'emote', section: '沟通 (COMMUNICATION)', labelEn: 'Legend Upgrade / Emote Wheel / Thank You', labelCn: '传奇升级 / 表情轮盘 / 感谢', key1: 'X', cfgCommand: '+scriptCommand7', cfgKey1: 'x', highlight: true },
      { id: 'ping', section: '沟通 (COMMUNICATION)', labelEn: 'Ping', labelCn: '标点', key1: 'E', cfgCommand: '+ping', cfgKey1: 'e', highlight: true },
      { id: 'ping_enemy', section: '沟通 (COMMUNICATION)', labelEn: 'Ping (Enemy Here)', labelCn: '标点（敌人在这里）', key1: 'F', cfgCommand: 'ping_specific_type ENEMY', cfgKey1: 'f', highlight: true },
      { id: 'ping_going', section: '沟通 (COMMUNICATION)', labelEn: 'Ping (Going Here)', labelCn: '标点（前往这里）', key1: '' },
      { id: 'ping_looting', section: '沟通 (COMMUNICATION)', labelEn: 'Ping (Looting Here)', labelCn: '标点（搜刮这里）', key1: '' },
      { id: 'ping_defending', section: '沟通 (COMMUNICATION)', labelEn: 'Ping (Defending Here)', labelCn: '标点（防守这里）', key1: '' },
    ],
    audioReference: [
      { label: '主音量', value: '10%' },
      { label: '语音输入模式', value: '按键通话' },
      { label: '接收语音音量', value: '59%' },
      { label: '音效音量', value: '100%' },
      { label: '对话音量', value: '0%' },
      { label: '音乐音量', value: '0%' },
      { label: '大厅音乐音量', value: '0%' },
      { label: '背景声音', value: '开启' },
    ],
  },
];

const LS_CUSTOM_KEYBINDS = 'apex-studio-custom-keybind-presets';

export function loadCustomKeybindPresets(): KeybindPresetProfile[] {
  try {
    const raw = localStorage.getItem(LS_CUSTOM_KEYBINDS);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveCustomKeybindPresets(list: KeybindPresetProfile[]): void {
  localStorage.setItem(LS_CUSTOM_KEYBINDS, JSON.stringify(list));
}

export function loadAllKeybindPresets(): KeybindPresetProfile[] {
  return [...BUILTIN_KEYBIND_PRESETS, ...loadCustomKeybindPresets()];
}

export function buildSettingsCfgSnippet(
  items: KeybindItem[] = NONAME_KEYBINDS,
  sourceNote = 'iHateTheWorld / BV1Ch4B6SEA2',
): string {
  const lines: string[] = [`// ApexStudio generated keybinds (source: ${sourceNote})`];
  for (const item of items) {
    if (!item.cfgCommand || !item.cfgKey1) continue;
    lines.push(`bind_US_standard "${item.cfgKey1}" "${item.cfgCommand}" 0`);
    if (item.cfgKey2) {
      lines.push(`bind_US_standard "${item.cfgKey2}" "${item.cfgCommand}" 1`);
    }
  }
  return lines.join('\r\n') + '\r\n';
}

export interface KeybindPatchEntry {
  command: string;
  key1: string;
  key2?: string;
}

export function buildKeybindPatchEntries(items: KeybindItem[] = NONAME_KEYBINDS): KeybindPatchEntry[] {
  return items
    .filter((i) => Boolean(i.cfgCommand && i.cfgKey1))
    .map((i) => ({
      command: i.cfgCommand!,
      key1: i.cfgKey1!,
      key2: i.cfgKey2,
    }));
}
