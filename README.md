# 小水怪实验室（ApexStudio）

调画质、配键位、查赛果、算保底，在游戏外就能一站搞定。

[![Release](https://img.shields.io/badge/Release-v0.1.5--beta-00b86b)](https://github.com/KagurazakaLynnVision/A3phyx1a/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-238636)](LICENSE)
![Platform](https://img.shields.io/badge/Platform-Windows%20%2F%20Web%20Preview-2563eb)
![Stack](https://img.shields.io/badge/Stack-Tauri%202%20%C2%B7%20React%2019-374151)

ApexStudio 是一款轻量、开源的 **Apex Legends** 游戏外桌面工具（MIT 协议）。全程**不注入游戏进程、不读写游戏内存**，仅调用 Windows 官方用户级接口。

> [!IMPORTANT]
> **官方免费声明**
>
> **ApexStudio 官方原版永久免费开源（MIT 协议允许在保留版权声明前提下二次分发）。若有人将官方原版冒充付费渠道出售给您，请立即退款！**
> 反馈 / 修正 / 侵权下架请联系：邮箱 **`A3phyx1a@gmail.com`** · [GitHub Issues](https://github.com/KagurazakaLynnVision/A3phyx1a/issues)

---

## 下载与国内校验方式

- **官方主源**：[GitHub Releases 下载最新版 Windows 安装包（NSIS `.exe`）](https://github.com/KagurazakaLynnVision/A3phyx1a/releases/latest)
- **公测 / 旧版升级提醒**：现仅提供 NSIS `.exe` 安装包（卸载时可自动还原系统设置）。**用旧版 `.msi` 安装过的用户，请先在 Windows「已安装的应用」中卸载旧版，再安装新版 `.exe`。**
- **国内用户免折腾建议**：如果直连 GitHub 较慢，可从作者在 B 站发布视频/动态提供的 **国内网盘分流（如蓝奏云 / 夸克 / 百度网盘）** 下载。
- **防篡改必做：3 秒核对 SHA-256 校验值**（无论从哪里下载，在文件所在目录打开 PowerShell 运行）：

```powershell
Get-FileHash .\ApexStudio_*.exe -Algorithm SHA256
```

输出值与官方 Release 附带的 `SHA256SUMS.txt` 完全一致，即代表是 GitHub Actions 原版构建、未被任何人重打包篡改。

> 提示：由于暂未购买商业 EV 代码签名证书，Windows SmartScreen 或杀软可能提示「未知发布者」或误报。本项目完全开源，可随时对照源码自行构建。

---

## 核心功能

1. **统一「画质」栏（CFG · 显示器调色 · N 卡 3D）**
   - 自动定位 `videoconfig.txt`，按日期备份并锁定只读，支持无名、极低橡皮泥、清晰皮肤、无光影等预设。
   - **显示器调色与滤镜**：内置 **Sony INZONE M10S**（无名实测 FPS Pro+、FPS Pro TN 模拟、Game 1）与 **ZOWIE 卓威 XL**（Apex-QQ 玩家 2、FPS 1、FPS 2、Standard）两大品牌档位，支持 9 项自由调色滑块、实时左右拖拽对比图、以及零注入 Windows GDI 自动滤镜（开 Apex 自动切换，退出自动还原）。
   - **N 卡 3D 优化**：对比 14 项 Apex 专属设置，支持导出 `.nip` 或配合 `nvidiaProfileInspector` 导入。
2. **Steam 启动项与键位预设**
   - 41 项启动项逐条底线短注，支持 16:9 / 16:10 / 16:11 / 4:3 分辨率、显示器最高 Hz 检测与未开高刷提醒。
   - 多位主播键鼠对照长图与海内外选手手柄预设（标明无法游戏内修改项与自动备份）。
3. **系统与电源优化（大白话实操台）**
   - 顶部一键自动备份并应用 3 项零风险用户级开关（关 Xbox 后台录屏 / 关系统捕捉 / 开游戏模式），随时一键还原。
   - 6 大关键 Windows 设置一键直达 + 后台拖帧软件只读扫描；进阶避坑百科与一图流默认折叠。
4. **战绩与追分**
   - 托盘检测 `r5apex.exe` 自动追分并绘制 RP 折线与 GitHub 风热力图；
   - **好友带飞 / 坑比统计榜**：勾选车队自动归档加减分，统计谁最牛逼、谁最坑；
   - 零注入 **WinRT OCR** 对局结算截图识别（`F9` 手动抓拍 / 自动识别）。
5. **神秘小工具**
   - **传家宝 500 箱保底计数器**（支持大厅开箱自动 OCR 识别 + 出货记录与时间）；
   - **金属与活动保底计算器**（里程碑 36 箱阶梯价 / 收集 24 件 / 半价 / 最新神话自定义 + Steam 国区最优凑单动态规划）；
   - **灵敏度换算器**（cm/360° 与 °/cm，支持从选手库一键载入）；
   - **舒尔特方格**（3×3~6×6 视域热身小游戏 + 中心准星点 + 本地 PB 纪录）。
6. **选手数据库、赛场积分表、R5 社区服 & 资讯**
   - 世界冠军专属英雄卡片（夺冠现场图背景 + 品牌图标跳转栏）与一键「仅看世界冠军」筛选；
   - 选手履历可双向跳转战队档案，内置 **战队改名沿革 + X 轴时间 / Y 轴选手甘特变更时间轴 + 冠军全队夺冠大图**；
   - 实时开播栏默认隐藏未开播主播（海外平台仅提供纯外链，不代理转播画面）；
   - EA 官方公告双语对照 + 图片画廊、双层 EA 网关 / AWS 区域延迟探测、R5 社区服第三方引导。
7. **Apple Liquid Glass 视觉与省帧保护**
   - VKG 绿 × 苹果液态玻璃风格（浅色珠光 / 深色极光双主题）；检测到 Apex 运行时自动进入 **低占用省帧模式**，关闭模糊与动画。
   - 内置全局 `ErrorBoundary` 异常隔离与顶部 **3 步快速上手引导**。

---

## 安全、隐私与合规

- **零注入**：不读写游戏内存，不修改 EAC / EA Javelin 文件；但任何第三方辅助仍无法保证 100% 零反作弊误判。
- **本地存储**：战绩、偏好、保底账本及可选 ALS API Key 均仅保存在本地，不收集个人隐私。
- **合规表述**：国家/地区标注统一遵循国际奥委会规范（如 `Chinese Taipei`、`Hong Kong, China`、`Macau, China`）。
- 详见 [SECURITY.md](SECURITY.md) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 本地开发与构建

```sh
npm install
npm run dev
```

前端校验与打包：

```sh
./node_modules/.bin/tsc --noEmit && npm run build
node scripts/test_summary.mjs
```

安装 Rust 与 Tauri 2 依赖后可用 `npx tauri build` 本地打包；推送 `v*` 标签会自动触发 [Windows 云端构建](.github/workflows/build-windows.yml) 生成 NSIS `.exe` 与 `SHA256SUMS.txt`。

## 致谢与 AI 协作声明

- 无名参数原出处：B 站 [**iHateTheWorld**](https://space.bilibili.com/2059735707)（置顶动态 `1048231075476668425`）。
- 数据与组件：[Apex Legends Status](https://apexlegendsstatus.com/)、[ApexLens](https://apexlens.gg/weapons/)、[Apex Legends Wiki (`wiki.gg`)](https://apexlegends.wiki.gg/)、[Liquipedia](https://liquipedia.net/apexlegends/)（文字数据按 CC BY-SA 3.0）、[nvidiaProfileInspector](https://github.com/Orbmu2k/nvidiaProfileInspector)（MIT）。
- AI 协作致谢（模型名称按协作工具内实际显示的名称记录）：
  - **OpenAI Codex：GPT-6.3 Astra、GPT-6.2 Sol** — 架构与疑难问题分析、实现、补丁与回归测试。
  - **Google Gemini App：Neon** — 开发、设计、调研与离线测试。
  - **Google Antigravity：Neon、Carbon** — 项目实现、独立执行及早期任务接力。
  - **Anthropic Claude：Sonnet 5.6** — 独立代码审查、缺陷复现与补丁建议。
  - **Qwen3.5-35B-A3B（Q4_K_M，本地部署）** — 本地样本辅助筛选、定向分析及测试建议。
  - **ChatGPT Dot** — 任务协调、证据核对、回归验收及候选构建。
- AI 仅作协作辅助；项目维护者负责最终取舍、测试与发布。可核查的已发布变更见 Git 提交历史和构建记录，内部候选及模拟测试不等同正式发布或真实设备验收。
- 原创源码采用 [MIT 协议](LICENSE)。
