# 参与 ApexStudio

## 反馈问题或提建议

先搜索[已有 Issues](https://github.com/KagurazakaLynnVision/A3phyx1a/issues)，再选[对应表单](https://github.com/KagurazakaLynnVision/A3phyx1a/issues/new/choose)。报错时请写明应用版本、操作系统版本、使用平台、复现步骤、预期和实际结果。**切勿粘贴个人 ALS API Key！** 请遮住截图和日志里的账号、路径及密钥。安全漏洞请按[安全说明](SECURITY.md)私下报告。

## 投稿主播或职业选手配置

用主播投稿表单填写选手名、设备和参数，附公开来源链接与日期。视频请标出时间点。无法核实的值留空，不猜测、不编造。

## 提交 PR

说明改了什么、为什么改和怎么验证。涉及数据时附来源和日期。若 Gemini、Astra 或其他 AI 参与代码、审查或文档，请注明工具和参与范围，未使用则填“无”。

- [ ] 运行 `npx tsc --noEmit` 和 `npm run build`。
- [ ] 用 `python3 -m json.tool 文件路径` 逐个检查修改过的 JSON。
- [ ] 运行 `git diff --check`，确认没有个人密钥或隐私信息。
- [ ] 涉及 Rust 时运行 `cargo check --manifest-path src-tauri/Cargo.toml`。核对 CI 结果，Windows 打包流程会编译 Rust，轻量 CI 不单独运行 `cargo check`。
