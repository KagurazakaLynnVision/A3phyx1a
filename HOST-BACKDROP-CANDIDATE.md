# 0.1.26 Windows HostBackdrop 候选构建

默认构建和发布工作流仍走原路径。候选版沿用 XiaoShuiGuaiLab、com.apexstudio.app、主窗口、单实例锁、数据目录和卸载还原。**它会读写正式数据**，测试时使用可恢复的 Windows 测试账户，先退出旧版并备份数据。内部 QA 仍使用独立身份和调试入口。

## 本地测试版

在已备好 Node 24、项目依赖、Rust 及离线依赖缓存、Windows SDK 10.0.26100 的 VS 2022 x64 Developer Command Prompt 中，从仓库根目录运行

```bat
scripts\build-windows-host-backdrop.cmd
```

脚本检查前端、构建独立的 dist-windows-host-backdrop、运行 Rust 测试并生成 release EXE 和 SHA-256。它不会启动程序或生成安装包。成功后在测试桌面正常打开以下文件，无需参数。

```text
src-tauri\target\windows-host-backdrop\x86_64-pc-windows-msvc\release\apex-studio.exe
```

- 生产候选必须显式选用 `windows-host-backdrop`。仅打开原有自动玻璃、透明圆角且系统允许时才请求材质。当前固定复用「1 轻透」，只向主窗口命令传入 enable 和 compact 两个布尔值。未完成实测选型。
- 原有 QA 仍用 `scripts\build-product-host.cmd` 和单独的 `--product-host`，仅支持 debug。两种 feature 互斥。
- 三份前端可分别用 `npm run build`、`npm run build -- --mode product-host`、`npm run build -- --mode windows-host-backdrop` 生成，再执行 `node scripts/check-host-backdrop.mjs --all` 检查隔离。
- 回滚时关闭候选版，用原命令 `npm run tauri -- build`，不传 feature 或配置补丁。保留原数据和设置。

## 单独验证 NSIS

仅在已准备好原发布流程要求的经校验 NPI 资源、匹配的 NPI_EXE_SHA256 和离线打包工具的测试环境中执行。缺少资源时，单独 EXE 无法验证静默导入。不要用缺资源的包做升级验收。

```bat
setlocal
set "CARGO_NET_OFFLINE=true"
set "npm_config_offline=true"
set "CARGO_TARGET_DIR=%CD%\src-tauri\target\backdrop-nsis"
npm run tauri -- build --features windows-host-backdrop --config src-tauri/host-backdrop/config.json --bundles nsis
endlocal
```

该命令尚未在 Windows 上验证。沿用原安装包名 XiaoShuiGuaiLab_0.1.26_x64-setup.exe。核对唯一产物、7z 完整性、主程序和工具资源哈希。验证旧版发现更新、官方手动下载、覆盖安装、设置保留、单实例、启动恢复和卸载前调用 `--restore`。签名验证仍未开启，自动安装应保持拒绝。不能据此宣称已能自动升级。

## 真桌面待验项

1. 固定候选窗口位置、大小和 DPI，确认主窗口始终在前台。后台画面按 A/B/A 变化，记录同一区域的透过变化、模糊和回到 A 的一致性，另留实底对照。失焦或被前台门禁拒绝的样本无效。和 Mingo 对照时检查光学表现，不按颜色相等判定。
2. 检查普通、最大化、跨 DPI、宽屏及折叠。1920 DIP 宽时旧 23.1% 约为 444 DIP，实际展开上限 304 DIP，折叠 64 DIP。候选沿用现有 CSS 尺寸规则和系统 DPI，另验缩放、切换过程、圆角与边缘。
3. 分别触发失焦、隐藏、最小化、系统关闭透明、高对比度、省帧、游戏启动、监测失败。确认立即回实底，无黑框、闪烁、残留或设置改写。游戏检测沿用 1.5 秒轮询和 1.2 秒进程缓存，按检测结果撤销，存在检测延迟。条件恢复后需重新获得原生确认。
4. 检查不支持材质的 Windows 版本、失败恢复、反复切换和退出。DWM 属性恢复失败后本进程应拒绝再次启用。实机与更新验收前保持发布工作流不变。
