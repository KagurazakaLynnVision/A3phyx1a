# Third-Party Notices & Attributions

ApexStudio 自有源代码采用 [MIT License](LICENSE) 开源发布。**MIT 协议仅适用于 ApexStudio 原创代码，不覆盖以下第三方游戏素材、商标、公开数据集或独立开源组件。**

## 游戏资源与商标

- **Apex Legends 武器侧边轮廓图标**（`public/weapons/*.svg`，共 25 个文件）
  - 整理来源：[Apex Legends Wiki (`wiki.gg`)](https://apexlegends.wiki.gg/)
  - 版权归属：**Electronic Arts Inc. / Respawn Entertainment**
  - 说明：仅用于非商业开源参考与界面识别，如有侵权或权利方异议请通过 GitHub Issues 联系移除。

- **Apex Legends 传奇立绘**（`public/legends/*.webp`，共 28 个文件）
  - 整理来源：[Apex Legends Status](https://apexlegendsstatus.com/game-stats/legends-pick-rates)
  - 版权归属：**Electronic Arts Inc. / Respawn Entertainment**
  - 说明：仅用于非商业开源展示，不构成 EA / Respawn 官方背书或合作关系。

## 公开数据与参数出处

- **ApexLens（Practice Mode Labs LLC）** — `presets/weapon_ttk.json` 武器 200 HP TTK / DPS 基准数据（标注版本：`S30 Marked Midseason · 2026-09-28`）
  - 来源：[https://apexlens.gg/weapons/](https://apexlens.gg/weapons/)
- **Apex Legends Status** — 传奇分赛区/段位选取率（`presets/legend_meta.json`）、地图轮换、服务器健康度及可选战绩查询接口
  - 来源：[https://apexlegendsstatus.com/](https://apexlegendsstatus.com/)
- **Liquipedia Apex Legends Wiki** — 职业选手档案、历史荣誉及 2026 ALGS 官方赛果
  - 来源：[https://liquipedia.net/apexlegends/](https://liquipedia.net/apexlegends/)
- **无名参数原出处** — B 站 UP 主 **`iHateTheWorld`**（UID `2059735707`，置顶动态 `1048231075476668425`）
- **其他选手与社区视频归档** — 各条记录均在 `presets/players.json`、`presets/keybindPresets.ts` 及界面中单独标注来源链接与日期，若本人或权利方需修正或移除请提交 GitHub Issue。

## 关联外部工具

- **[nvidiaProfileInspector](https://github.com/Orbmu2k/nvidiaProfileInspector)**（MIT License）—— 本仓库不内置其二进制文件，仅支持用户自行放置后调用静默导入 `.nip` 配置。
- 前端与桌面端 npm / Cargo 依赖各自遵循其原始开源协议（详见 `package-lock.json` 与 `src-tauri/Cargo.toml`）。

### 选手目录快照（2026-12-23）

- [ALGS 官方赛季](https://algs.ea.com/en/season-overview)、[挑战者巡回赛与预选赛榜单](https://algs.ea.com/en/leaderboards?tab=players)及[冠军积分](https://algs.ea.com/en/championship-points?tab=players)提供 Year 4–6 的公开参赛记录。赛事阵容仅纳入队长和选手。缺少官方 ID 的名称单列，同名不证明身份相同。照片链接来自官方公开资料。
- [Liquipedia Players](https://liquipedia.net/apexlegends/Category:Players) 和 [Staffs](https://liquipedia.net/apexlegends/Category:Staffs) 提供选手及转岗人员信息。档案、硬件和队史经筛选、字段转换和地区名称规范化，按 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) 署名并共享。各词条可从详情页回溯。照片使用来源站点缩略图链接，版权归原权利人。
