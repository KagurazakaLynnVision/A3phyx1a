# Third-Party Notices & Attributions

ApexStudio 自有源代码采用 [MIT License](LICENSE) 开源发布。**MIT 协议仅适用于 ApexStudio 原创代码，不覆盖以下第三方游戏素材、商标、公开照片、视频截图、数据集或独立开源组件。**

## 随包字体

- **Adobe Source Sans 3 3.052R**（upright variable WOFF2），Copyright 2010–2022 Adobe。保留字体名称为 “Source”。[Adobe 官方版本](https://github.com/adobe-fonts/source-sans/releases/tag/3.052R) · [字体文件](public/fonts/source-sans-3-variable-upright.woff2) · [SIL Open Font License 1.1 全文](public/fonts/Source-Sans-3-LICENSE.txt)
- **Source Serif 4**（Latin standard normal WOFF2），Copyright 2014 The Source Serif 4 Project Authors。[Adobe 官方项目](https://github.com/adobe-fonts/source-serif) · [字体文件](public/fonts/source-serif-4-latin-standard-normal.woff2) · [SIL Open Font License 1.1 全文](public/fonts/Source-Serif-4-LICENSE.txt)

以上字体按各自的 OFL 1.1 条款随应用分发，保留版权声明及许可全文。Anthropic Serif 仅通过 CSS `local()` 查询用户本机已合法安装的字体，使用权取决于本机授权。应用随包提供的字体均为上述 Adobe 字体。

## 游戏资源与商标

- **Apex Legends 武器侧边轮廓图标**（`public/weapons/*.svg`）
  - 整理来源：[Apex Legends Wiki (`wiki.gg`)](https://apexlegends.wiki.gg/)
  - 版权归属：**Electronic Arts Inc. / Respawn Entertainment**
  - 说明：仅用于非商业开源参考与界面识别，不构成 EA / Respawn 官方背书或合作关系。

- **Apex Legends 传奇立绘**（`public/legends/*.webp`）
  - 整理来源：[Apex Legends Status](https://apexlegendsstatus.com/game-stats/legends-pick-rates)
  - 版权归属：**Electronic Arts Inc. / Respawn Entertainment**

- **EA / PlayApex 官方新闻配图**（`public/news/*.webp`）
  - 整理来源：Steam News API (`ISteamNews/GetNewsForApp/v2`, appid `1172470`) 与官方公开公告页面
  - 版权归属：**Electronic Arts Inc. / Respawn Entertainment**

## 赛事照片、队标与选手素材

- **选手比赛照片与头像**（`public/player_photos/*.webp`、`public/avatars/*.webp`）
  - 整理来源：Liquipedia Apex Legends Wiki 公开词条缩略图及各平台公开头像
  - 版权归属：原摄影师、赛事主办方、战队或选手本人

- **战队夺冠/赛场合照与队标**（`public/team_photos/*.webp`、`public/team_logos/*.webp`）
  - 整理来源：Liquipedia Apex Legends Wiki
  - 版权归属：各俱乐部、赛事主办方及原摄影师

## 公开数据、社区参数与教程截图

- **ApexLens（Practice Mode Labs LLC）** — `presets/weapon_ttk.json` 武器 200 HP TTK / DPS 基准数据（标注版本：`S30 Marked Midseason · 2026-09-28`）
  - 来源：[https://apexlens.gg/weapons/](https://apexlens.gg/weapons/)
- **Apex Legends Status** — 传奇分赛区/段位选取率（`presets/legend_meta.json`）、地图轮换、服务器健康度及可选战绩查询接口
  - 来源：[https://apexlegendsstatus.com/](https://apexlegendsstatus.com/)
- **Liquipedia Apex Legends Wiki** — 职业选手档案、战队履历、历史荣誉及 2026 ALGS 官方赛果
  - 来源：[https://liquipedia.net/apexlegends/](https://liquipedia.net/apexlegends/)
  - 许可：按 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) 署名并共享文字数据；照片与队标版权归原权利人。
- **无名参数原出处** — B 站 UP 主 **`iHateTheWorld`**（UID `2059735707`，置顶动态 `1048231075476668425`）
- **键位/手柄/电脑优化对照截图**（`public/keybinds/`、`public/controller/`、`public/guides/`）
  - 整理自对应 UP 主与选手的公开视频/动态（各卡片均标注原出处链接与采集日期）
- **R5Reloaded 社区服引导** — 仅为第三方开源社区项目（非 EA 官方）的公开教程索引，本软件**不包含**亦不分发任何 R5Reloaded 游戏本体文件。

## 关联外部工具与安全说明

- **[nvidiaProfileInspector](https://github.com/Orbmu2k/nvidiaProfileInspector)**（MIT License，`v3.0.2.1`）—— Windows 正式发布包构建时自官方 GitHub Releases 拉取并附带至 `tools/` 目录（仓库本身不提交二进制文件），亦支持在软件内「画质 → N 卡 3D 优化」按需一键下载或导出 `.nip` 手动导入。
- **海外直播跳转声明**：仅提供平台官方外链直达，不代理、不缓存、不转播任何海外直播视频流。
- **反作弊与签名说明**：ApexStudio 仅调用 Windows 官方用户级 API（注册表备份写入、GDI Gamma、WinRT OCR），不注入游戏进程、不读写内存；但任何第三方辅助工具仍无法保证 100% 零反作弊误判。未购买商业 EV 代码签名证书前，Windows SmartScreen 或杀毒软件可能弹出“未知发布者”或误报提示，请认准官方 GitHub Releases 并核对源码/校验值。
- 前端与桌面端 npm / Cargo 依赖各自遵循其原始开源协议（详见 `package-lock.json` 与 `src-tauri/Cargo.toml`）。

## 本地离线面捕引擎与模型（MediaPipe Tasks Vision）

- **MediaPipe Tasks Vision (`@mediapipe/tasks-vision`, `v0.10.35`)**
  - 来源：已安装官方 npm 包 `node_modules/@mediapipe/tasks-vision`（`vision_bundle.mjs` 及 `wasm/vision_wasm_{internal,nosimd_internal,module_internal}.{js,wasm}`），构建时以本地散列静态资源打包，运行时不调用 CDN。
  - 声明许可：`package.json` 声明 `Apache-2.0`（`author: mediapipe@google.com` / Google LLC）。
  - **缺失记录**：已安装的 `@mediapipe/tasks-vision@0.10.35` npm 包内**不包含独立 `LICENSE` 或 `NOTICE` 文件**。
- **MediaPipe Face Landmarker 模型（`float16/1`）**
  - 本地路径：`src/lib/avatar/tracking/vendor/float16/1/face_landmarker.task`（`3,758,596` bytes）
  - 校验值（SHA256）：`64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`
  - 声明许可：上游 MediaPipe 维护者说明源码与官方模型通常采用 `Apache-2.0`（Google LLC）。
  - **缺失记录**：已批准的 `face_landmarker.task` 独立文件**未随附 `LICENSE`、`NOTICE` 文本及 WASM/TFLite/Emscripten 子组件第三方声明**；对外发布包含该模型或 WASM 二进制的安装包前，需补充官方 Apache-2.0 完整许可正文并核补上游 `NOTICE` 声明。

- **Release audit update (2026-12-31):** [MediaPipe license](public/licenses/MediaPipe-APACHE-2.0.txt), [model provenance record and remaining WASM obligations](public/licenses/MediaPipe-PROVENANCE.txt).

## Mesh Avatar Studio 运行时引擎（`mesh-avatar@0.11.1`）

- **[shinshin86/mesh-avatar-studio](https://github.com/shinshin86/mesh-avatar-studio)**（`packages/runtime`，`mesh-avatar@0.11.1`，commit `9612f5d69886b728890de14fa06c359124922a14`）
  - 许可：MIT License · Copyright (c) 2026 Yuki Shindo
  - 本地路径：`src/lib/avatar/mesh/runtime/`（完整 MIT 许可正文见 `src/lib/avatar/mesh/runtime/LICENSE`，逐文件 SHA-256 与 Git Blob SHA 来源清单见 `src/lib/avatar/mesh/runtime/UPSTREAM-MANIFEST.json`）
  - 边界说明：仅引入官方纯运行时内核（WebGL2 渲染器、Rig 校验、Manifest/目录校验、光照法线、物理与动作驱动，零外部依赖）；**不包含**上游示例角色素材，**不包含**依赖 `fflate` 的 `.mavatar` ZIP 归档模块（`format/zip.ts`、`format/open.ts`、`format/project-archive.ts`），**不包含**独立音频采集模块（`engine/audio-lip-sync.ts`）。

```text
MIT License

Copyright (c) 2026 Yuki Shindo

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Live2D 准备流程与外部工具边界（`shino369/live2d-from-image`）

- **[shino369/live2d-from-image](https://github.com/shino369/live2d-from-image)**（commit `257ec422a364940b49818238b90725b924375ba3`）
  - 许可：MIT License · Copyright (c) 2026 shino369（仅覆盖仓库脚本与技能文档；上游 `gh-pages` 演示角色 E-chan 的立绘与模型受单独排除声明，**本仓库不包含任何上游角色素材或二进制模型**）
  - 使用范围：仅以只读方式参考其 `psd2live-layout` v1 格式规范、语义标签集合、`.moc3`/`.model3.json`/`.physics3.json` 校验逻辑与 Cubism 参数映射约定，在 `src/lib/avatar/live2d/`、`scripts/live2d_preflight.mjs` 与 `scripts/prepare_live2d_fixture.py` 中独立实现离线预检、合成几何中间层生成与校验流程。
- **未捆绑、需用户自行核对许可并独立下载的外部工具与组件**：
  - **PSD2Live**（[tsunehimatoi/psd2live](https://github.com/tsunehimatoi/psd2live/releases)，建议 `>=3.8.4` / `3.10.0`）：无头 MCP 自动绑定与 `.moc3` 导出器，本仓库不捆绑其二进制程序。
  - **See-through**（[shitagaki-lab/see-through](https://github.com/shitagaki-lab/see-through) 及 HuggingFace 权重 `layerdifforg/seethroughv0.0.2_layerdiff3d`、`24yearsold/seethroughv0.0.1_marigold`、`24yearsold/l2d_sam_iter2`）：单图 23 层 AI 拆层工具（CUDA 12.8 依赖），本仓库不捆绑代码或模型权重。
  - **Live2D Cubism SDK for Web / Cubism Editor 5**（Live2D Inc. 专有许可）：本仓库**不包含** `live2dcubismcore.min.js` 或任何 Live2D 专有二进制，亦不代用户接受许可协议。

```text
MIT License

Copyright (c) 2026 shino369

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 权利人 / 选手 / UP 主可联系修正或移除

本仓库官方原版为**永久免费、非商业开源**学习与玩家工具项目（原创代码遵循 MIT 协议，MIT 协议允许在保留版权声明前提下修改与再分发）。**若有人将官方原版冒充付费渠道出售给您，请立即退款！**

若任何权利人、赛事方、俱乐部、职业选手本人或视频 UP 主发现资料有误、署名不全或不希望被收录，**均可联系修正或移除**：

- 邮箱：`A3phyx1a@gmail.com`
- GitHub Issues：[https://github.com/KagurazakaLynnVision/A3phyx1a/issues](https://github.com/KagurazakaLynnVision/A3phyx1a/issues)
- 收到核实请求后将在后续提交中尽快修正或删除对应素材/词条。

### 选手目录快照（2026-12-23）

- [ALGS 官方赛季](https://algs.ea.com/en/season-overview)、[挑战者巡回赛与预选赛榜单](https://algs.ea.com/en/leaderboards?tab=players)及[冠军积分](https://algs.ea.com/en/championship-points?tab=players)提供 Year 4–6 的公开参赛记录。赛事阵容仅纳入队长和选手。缺少官方 ID 的名称单列，同名不证明身份相同。照片链接来自官方公开资料。
- [Liquipedia Players](https://liquipedia.net/apexlegends/Category:Players) 和 [Staffs](https://liquipedia.net/apexlegends/Category:Staffs) 提供选手及转岗人员信息。档案、硬件和队史经筛选、字段转换和地区名称规范化，按 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) 署名并共享。各词条可从详情页回溯。照片使用来源站点缩略图链接，版权归原权利人。

## 界面动效参考与许可

- [Liquid Glass (`bilalgursen/liquid-glass`)](https://github.com/bilalgursen/liquid-glass)（MIT） · Copyright (c) 2026 Bilal Abdullah Gürşen。`src/components/liquid-glass/` WebGL2 折射引擎与交互玻璃控件（完整 MIT 许可正文见 `src/components/liquid-glass/LICENSE`）。
- [Magic UI 免费组件](https://github.com/magicuidesign/magicui/blob/main/LICENSE.md)（MIT） · Copyright (c) Magic UI。参考 BorderBeam、AnimatedShinyText。
- [Motion Primitives](https://github.com/ibelick/motion-primitives/blob/main/LICENCE.md)（MIT） · Copyright (c) 2024 ibelick。参考 TextEffect、AnimatedBackground、Spotlight。
- [Cult UI 核心](https://github.com/nolly-studio/cult-ui/blob/main/LICENSE.md)（MIT） · Copyright (c) 2023 Jordan-Gilliam。仅评估展开交互，未引入其组件或源码。

以上项目的 MIT 许可正文如下。

```text
MIT License

Copyright (c) Magic UI
Copyright (c) 2024 ibelick
Copyright (c) 2023 Jordan-Gilliam

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
