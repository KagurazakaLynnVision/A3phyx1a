# ApexStudio

开源、轻量、无注入的 **Apex Legends** 游戏外优化与战绩追踪工具（Tauri 2 + React + TypeScript）。
采用简洁克制的 **Gemini App 极简风**，支持白天/黑夜自动切换。

## 核心功能

1. **画质 CFG 管理（`videoconfig.txt`）**
   - 自动通过 Windows `Shell Folders` 注册表定位 `Saved Games\Respawn\Apex\local\videoconfig.txt`
   - 内置 4 套预设：无名同款（`iHateTheWorld`）、极低·橡皮泥、极低·清晰皮肤、无光影
   - 按 **UTF-8 无 BOM + CRLF** 安全写入，**保存后默认自动重新锁上只读属性**，首次修改自动创建备份并支持一键还原
   - 读取硬件配置（GPU 显存 / 显示器分辨率 / 刷新率）给出针对性推荐
   - 展开即可逐项微调并查看中文参数注释

2. **Steam 启动项 & 分辨率 / FOV 联动**
   - 扫描 Steam 多账号 `localconfig.vdf`（AppID `1172470`），自由开关全部常用启动项或一键套用无名预设
   - 选 4:3 分辨率（如 `1920x1440`）自动联动 `+mat_letterbox_aspect_min 1.0`
   - FOV `110 ~ 120` 精确滑块，按 `1.55 + (FOV - 110) * 0.01375` 自动生成 `+cl_fovScale`
   - 准心 RGB 快捷配置（含无名青蓝 `28 234 255`）
   - 支持「安全重启 Steam 并写入」与「一键复制启动项」

3. **地图轮换 & 服务器状态**
   - 基于 `apexlegendsstatus.com`（`api.mozambiquehe.re`）拉取匹配、排位、外卡、混战实时轮换与区服健康度
   - 本地每秒平滑倒计时，内置 Cloudflare Worker 缓存代理方案（可选填个人 Key）

4. **战绩搜索 & 后台无截屏自动追分**
   - 按 ID / UID + 平台搜索玩家资料卡，收藏自己与队友
   - 托盘常驻时检测 `r5apex.exe` / `r5apex_dx12.exe`，每局回到大厅自动捕捉 RP 变动、地图、传奇与追踪器击杀/伤害增量，写入本地 SQLite 并绘制 ECharts 折线图

5. **N 卡设置（官方默认 vs 无名方案）**
   - 通过 `nvidiaProfileInspector.exe -silentImport` 仅修改 `Apex Legends` 独立 3D 配置文件（14 项对照表，不动全局）
   - 显示器缩放（覆盖缩放）与游戏内 NVIDIA Reflex 提供安全检测与图文引导，避免误改笔记本混合输出

6. **无名置顶动态自动同步**
   - 通过 `scripts/sync_noname_preset.py` + GitHub Actions 每日定时抓取 B 站 `iHateTheWorld` 置顶动态更新 `presets/noname.json`
   - 客户端检测云端更新并提示一键同步

## 本地开发与预览（Mac / Windows）

```bash
npm install
npm run dev      # 浏览器预览（内置 Mock 数据，可直接体验全部交互与日夜主题）
npm run build    # 构建前端静态资源
```

在 Windows 上安装 Rust 与 WebView2 后编译桌面端：

```bash
npx tauri build
```

> 也可以直接推送到 GitHub，通过自带的 `.github/workflows/build-windows.yml` 自动云端编译 Windows 安装包与便携版。

## 致谢与声明

- **无名参数原出处**：B 站 UP 主 **`iHateTheWorld`**（UID: `2059735707`，置顶动态 `1048231075476668425`）。
- 地图与战绩数据源：[Apex Legends Status](https://apexlegendsstatus.com/) / `api.mozambiquehe.re`。
- N 卡 `.nip` 静默导入组件：[nvidiaProfileInspector](https://github.com/Orbmu2k/nvidiaProfileInspector)（MIT License）。
- 本工具**不注入游戏进程、不读写游戏内存、不修改 EAC 文件**，开源协议：MIT。
