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
