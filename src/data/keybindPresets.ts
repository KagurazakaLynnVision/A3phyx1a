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

export const NONAME_AUDIO_REFERENCE = [
  { label: '主音量 (Master Volume)', value: '6%' },
  { label: '混音模式 (Audio Mix)', value: 'Focused' },
  { label: '声道配置 (Output Config)', value: 'Stereo' },
  { label: '麦克风模式', value: 'Toggle Mic' },
  { label: '接收语音音量', value: '48%' },
];

export function buildSettingsCfgSnippet(items: KeybindItem[] = NONAME_KEYBINDS): string {
  const lines: string[] = ['// ApexStudio generated keybinds (source: iHateTheWorld / BV1Ch4B6SEA2)'];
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
