# Security Policy

ApexStudio 是一款开源、零注入的 Apex Legends 桌面辅助工具。我们非常重视用户电脑安全、隐私保护与反作弊合规。

## 安全边界声明

- **零注入 / 零内存读写**：不读写游戏内存、不挂接 DirectX/Vulkan、不注入 DLL，不修改游戏客户端本体文件。
- **仅使用系统公开接口**：仅涉及 `videoconfig.txt` / `settings.cfg` 备份写入、Steam 启动项、Windows 用户级注册表开关（先备份后写入）、GDI `SetDeviceGammaRamp` 与 WinRT OCR。
- **本地数据存储**：你的配置、战绩记录与可选 API Key 仅存储在本地，不会静默上传。
- **反作弊提示**：任何第三方辅助工具均无法向 EA Javelin Anticheat 提供 100% 零误判保证，请自行评估使用。

## 报告安全漏洞

如果你发现了安全漏洞（例如命令注入、路径穿越、XSS、意外提权或隐私泄露），请**不要**直接在公开 Issue 中贴出利用脚本，优先通过以下私密渠道联系：

- 邮箱：`A3phyx1a@gmail.com`
- 或在 GitHub 仓库开启 **Private Vulnerability Reporting** 提交：
  [https://github.com/KagurazakaLynnVision/A3phyx1a/security](https://github.com/KagurazakaLynnVision/A3phyx1a/security)

我们会尽快复现、修复并在 Release 说明中致谢（如需匿名请提前告知）。
