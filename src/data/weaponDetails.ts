interface PatchDelta {
  type: 'nerf' | 'buff' | 'rework';
  date: string;
  title: string;
  changes: string[];
}

// Keyed by silhouette slug so localized names share the same patch history.
export const weaponDetails: Partial<Record<string, PatchDelta>> = {
  car: {
    type: 'nerf', date: '2026-12-09', title: 'S31 12 月平衡补丁（削弱）',
    changes: ['基础身体伤害 14 → 13', '换弹时间增加', '腰射扩散增大（最小/最大与连射扩散）', '延长首次切枪开火延迟'],
  },
  nemesis: {
    type: 'nerf', date: '2026-12-09', title: 'S31 12 月平衡补丁（削弱）',
    changes: ['基础弹匣 20 → 16', '白/蓝/紫金弹匣：24→20 / 28→24 / 32→28', '腐化弹匣 36 → 32', '水平后坐力与垂直随机性增强'],
  },
  wingman: {
    type: 'rework', date: '2026-11-03', title: 'S31「Cipher」机制调整',
    changes: ['由狙击弹药改为重型弹药', '拾取第二把自动组成双持（Akimbo Wingman）', '双持爆头倍率下调（1.25×），弹容翻倍'],
  },
  mozambique: {
    type: 'buff', date: '2026-11-03', title: 'S31「Cipher」进入空投（增强）',
    changes: ['双持莫桑比克移入空投池', '弹丸伤害上调至 18，收束更紧', '自带处决回盾特性'],
  },
  hemlok: {
    type: 'rework', date: '2026-11-03', title: 'S31「Cipher」轮换',
    changes: ['标准版重返地面战利品', 'Elite 版本移入轮休'],
  },
  'l-star': {
    type: 'rework', date: '2026-11-03', title: 'S31「Cipher」出空投',
    changes: ['退出空投池，重返地面战利品'],
  },
  peacekeeper: {
    type: 'buff', date: '2026-11-03', title: 'S31「Cipher」手感加强',
    changes: ['射速有所上调，改善近战节奏'],
  },
  prowler: {
    type: 'nerf', date: '2026-11-03', title: 'S31「Cipher」削弱',
    changes: ['后坐力上调以限制中近距统治力'],
  },
  '30-30': {
    type: 'buff', date: '2026-08-04', title: 'S30「Marked」进入空投（增强）',
    changes: ['替代 G7 侦察枪进入空投池', '获得神话级伤害强化与自带粉碎帽机制'],
  },
};
