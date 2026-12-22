# ApexStudio

调画质、配键位、查赛果，在游戏外就能搞定。

[![Release](https://img.shields.io/badge/Release-v0.1.4--beta-c92842)](https://github.com/KagurazakaLynnVision/A3phyx1a/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-238636)](LICENSE)
![Platform](https://img.shields.io/badge/Platform-Windows%20%2F%20Web%20Preview-2563eb)
![Stack](https://img.shields.io/badge/Stack-Tauri%202%20%C2%B7%20React%2019-374151)

ApexStudio 是一款轻量、开源的 Apex Legends 游戏外工具，采用 MIT 协议。你可以管理画质 CFG、Steam 启动项和键位，调整 N 卡配置，也能查选手参数和社区数据。全程不注入游戏进程。

> [!WARNING]
> **安全提示｜请仅从官方仓库下载**
>
> ApexStudio 唯一官方发布渠道为 [KagurazakaLynnVision/A3phyx1a — GitHub Releases](https://github.com/KagurazakaLynnVision/A3phyx1a/releases)。
> 请勿运行来自第三方镜像、网盘、非官方 Fork 或群聊转发的重打包安装包；下载后建议对照 Release 附带的 `SHA256SUMS.txt` 核对文件校验值。

**[下载最新版 Windows 安装包](https://github.com/KagurazakaLynnVision/A3phyx1a/releases/latest)**

装好就能离线用 CFG、启动项、键位和灵敏度换算器，也能浏览内置的选手百科、赛果和资讯。实时 RP 查询和地图轮换需要联网，可在设置里填入自己申请的免费 Apex Legends Status（ALS）API Key。项目不内置个人密钥。

## 当前版本（v0.1.3-beta）主要更新

- 换上绯红液态玻璃界面，新增 5 套配色。选手百科加入 ALGS 荣誉、来源时间和一键引用。
- 补齐 2026 ALGS 赛果和近 3 个月资讯，支持按分类筛选。修正蛋蛋鼠和 14 位海外选手的资料。
- 启动项扩充到 41 项，新增手柄适配参考和 6 套键位预设。
- 移除模拟战绩和占位账号，支持按账号清空历史。修复缓存校验、UID 绑定、地图倒计时刷新及备份和驱动提示问题。

[查看完整更新日志](CHANGELOG.md)

## 核心功能

1. **画质 CFG 管理**。自动定位 `videoconfig.txt`，可选无名、极低橡皮泥、极低清晰皮肤、无光影。按 UTF-8 无 BOM + CRLF 写入，支持**自动只读锁定、按日期备份和备份清单损坏保护**。
2. **Steam 启动项、分辨率与 FOV 联动**。可查 41 项启动项的审计说明，按 16:9 / 16:10 / 4:3 选分辨率，用 `+fps_max` 滑条限帧。内含 279–300 FPS 兔子跳提示、纯黑准星机瞄提示、`-nojoy` 手柄冲突提醒和手柄适配参考。
3. **键位与灵敏度换算**。提供多位主播的键鼠配置和 6 套手柄预设，可切换 Xbox / PS 按键显示。支持 cm/360° 和角度制换算。改到 116 FOV 后，只需调整开镜灵敏度，腰射灵敏度无需因 FOV 改动。
4. **选手百科、赛场与资讯**。收录 25 位海内外主播与选手，支持 B 站实时开播检测和 Liquipedia 选手查询。双栏百科展示 ALGS 荣誉与 MVP，提供 3 种一键引用格式。另有 2026 ALGS 官方赛果、本地积分表、S31 武器分级参考和近 3 个月可按分类筛选的 Apex 资讯。
5. **地图轮换、服务器状态与战绩追分**。可按 Steam OpenID 指引查 EA UID。桌面端用本地 SQLite 按账号分开记录战绩，不混入模拟数据，可单独清空当前账号历史。
6. **NVIDIA 独立配置**。对比 Apex 专属的 14 项默认设置与无名方案，读取本机驱动版本。可通过 `nvidiaProfileInspector` 静默导入，或导出 `.nip` 文件。
7. **主题与低占用模式**。默认采用 Apple Music Liquid Glass × Apex 绯红风格，提供绯红、极简、琥珀、翡翠、冰蓝 5 套配色，支持跟随系统明暗切换。游戏运行时自动进入低占用省帧模式。

## 安全与零注入声明

不注入游戏进程，不读写游戏内存，不篡改 EAC 或 EA Javelin 反作弊文件。应用画质、启动项或键位配置前须二次确认，并按日期备份原文件。详见[安全说明](SECURITY.md)。

## 开源追溯与反馈

在 [GitHub Issues](https://github.com/KagurazakaLynnVision/A3phyx1a/issues/new/choose) 反馈 Bug、提功能建议或投稿主播资料。提交前请看[贡献指南](CONTRIBUTING.md)。也可以查看[更新日志](CHANGELOG.md)和 [GitHub Actions 构建记录](https://github.com/KagurazakaLynnVision/A3phyx1a/actions)。

## AI 协作声明

**Gemini** 与 **Astra（`gpt-6.3-astra`）** 参与了项目的架构设计、功能开发、代码审查和文档整理。版本变更、数据修正与问题排查可通过 [Git 提交记录](https://github.com/KagurazakaLynnVision/A3phyx1a/commits/main/)、[GitHub Actions 构建日志](https://github.com/KagurazakaLynnVision/A3phyx1a/actions)和 [Release 记录](https://github.com/KagurazakaLynnVision/A3phyx1a/releases)公开追溯。

## 本地开发与云端构建

macOS / Windows 安装 Node.js 22 后，在项目根目录运行以下命令。浏览器预览不会写入本机游戏配置。

```sh
npm install
npm run dev
```

运行 `npm run build` 构建前端。安装 Rust 和 Tauri 2 所需的系统依赖后，用 `npx tauri build` 打包桌面端。推送 `v*` 标签会触发 [Windows 构建](.github/workflows/build-windows.yml)，自动打包并发布 `.exe` 和 `.msi` 安装包。

## 致谢与来源

- 无名参数原出处为 B 站 [**iHateTheWorld**](https://space.bilibili.com/2059735707)（UID `2059735707`）的[置顶动态 `1048231075476668425`](https://t.bilibili.com/1048231075476668425)。
- 数据与组件来自 [Apex Legends Status](https://apexlegendsstatus.com/)、[ApexLens](https://apexlens.gg/weapons/)、[Apex Legends Wiki (`wiki.gg`)](https://apexlegends.wiki.gg/)、[Liquipedia](https://liquipedia.net/apexlegends/) 和 [nvidiaProfileInspector](https://github.com/Orbmu2k/nvidiaProfileInspector)（MIT）。
- 第三方素材版权归属与安全审查详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与 [安全审查报告](docs/SECURITY_AUDIT_2026-12-23.md)。
- ApexStudio 自有源码采用 [MIT 协议](LICENSE)。
