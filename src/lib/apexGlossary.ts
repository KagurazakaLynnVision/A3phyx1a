// Apex Legends community terminology sanitizer for machine-translated Chinese news & meta summaries.
// Runs both at sync time (scripts/sync_apex_news.py) and at UI render time so cached remote JSON is also cleaned.

const APEX_ZH_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  // "Akimbo" is literally "hands on hips" (双手叉腰) in general dictionaries; in Apex it means dual-wield (双持).
  [/双手叉腰的?\s*小帮手|双臂叉腰的?\s*小帮手|叉腰的?\s*小帮手/g, '双持小帮手'],
  [/双手叉腰的?|双臂叉腰的?|叉腰的?/g, '双持'],
  [/双持翼人|双翼人/g, '双持小帮手'],
  [/翼人|僚机/g, '小帮手'],
  [/Apex\s*传奇|顶点传奇|顶点英雄/gi, 'Apex 英雄'],
  [/RP\s*退[款还]/gi, 'RP 返分'],
  [/排位赛?退[款还]|排名退[款还]/g, '排位返分'],
  [/独奏排位赛?/g, '单排排位'],
  [/限时隆隆模式|隆隆模式/g, '限时乱斗模式'],
  [/全新?半程赛第\s*2\s*阶段|新赛季第\s*2\s*阶段/g, '下半赛季（Split 2）'],
  [/突击兵职业/g, '突击型传奇'],
  [/平线|平面线/g, '平行步枪'],
  [/和平卫士|维和者/g, '和平捍卫者'],
  [/复仇女神号/g, '复仇女神'],
  [/莫桑比克号/g, '莫桑比克'],
  [/护理包|关怀包|补给箱/g, '空投'],
  [/加密者|密码者|加密货币/g, '密客 (Crypto)'],
  [/暴风雨新传奇|新传奇角色暴风/g, '新传奇 Tempest'],
  [/传承武器|传家宝武器/g, '传家宝'],
  [/重新着色|重新上色/g, '换色'],
];

export function sanitizeApexZh(text: string): string {
  if (!text) return text;
  let out = text;
  for (const [pat, repl] of APEX_ZH_RULES) {
    out = out.replace(pat, repl);
  }
  return out.replace(/[ \t]{2,}/g, ' ').trim();
}
