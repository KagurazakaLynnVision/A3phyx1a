# ApexStudio 开源安全与防夺舍审查报告（2026-12-23）

> 本报告由 **Astra（`gpt-6.3-astra`）** 执行只读审查，并由 **Gemini** 复核与落地部分加固项。审查基于 `main`（`fafb1d7`），共扫描 155 个已跟踪文件与 52 条提交摘要。未修改前无源码凭据泄露，未输出任何敏感值。

## 总结

| 等级 | 数量 | 状态 |
|---|---:|---|
| 🔴 Critical（高危泄露/致命漏洞） | 0 | 仓库与代码树未发现 OpenAI / Gemini / DeepSeek / GitHub / ALS 密钥，也无 `dangerouslySetInnerHTML` / `eval` / `innerHTML` / `new Function` |
| 🟠 High（供应链与写权限） | 2 | 待仓库所有者按下方清单完成 SHA 固定与权限收紧 |
| 🟡 Medium（防冒充 / 归属 / 同步） | 4 | **本次已修复 3 项**（防冒充下载提示、`THIRD_PARTY_NOTICES.md`、`CODEOWNERS`）；自动同步改为 PR 制待后续按需启用 |
| 🟢 Low（隐私与模板） | 3 | **本次已加固 Issue 隐私提示**；公开 B 站 UID 属于选手档案正常展示数据 |

## 已立即落地的加固项

1. **防冒充 / 防木马下载提示**：在 [README.md](README.md) 顶部下载入口上方新增醒目警告，声明唯一官方发布渠道为 `https://github.com/KagurazakaLynnVision/A3phyx1a/releases`，提示勿运行第三方网盘/镜像重打包版本。
2. **第三方版权与归属清单**：新增 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)，明确区分 ApexStudio 自有 MIT 源码与 EA / Respawn 武器轮廓（`public/weapons/`）、传奇立绘（`public/legends/`）、ApexLens、Apex Legends Status、Liquipedia、`nvidiaProfileInspector`、`iHateTheWorld` 的版权归属。
3. **代码所有权保护文件**：新增 [.github/CODEOWNERS](.github/CODEOWNERS)（`* @KagurazakaLynnVision`），配合分支保护防止敏感文件（Release 工作流、Rust 原生代码、依赖清单）被未经审查修改。
4. **Release 校验和清单**：更新 [.github/workflows/build-windows.yml](.github/workflows/build-windows.yml)，每次打包自动生成并随安装包发布 **`SHA256SUMS.txt`**，供用户核验安装包完整性。
5. **Issue 隐私脱敏提醒**：扩展 [.github/ISSUE_TEMPLATE/bug_report.yml](.github/ISSUE_TEMPLATE/bug_report.yml)，明确提醒勿粘贴 API Key、请求头、个人路径、账号标识及未脱敏日志。

## 待你早起在 GitHub 网页手动勾选的防夺舍清单

> 以下选项位于 GitHub 仓库/账号设置，AI 无法代改，建议按优先级一次性勾选：

### P0 · 账号与防夺舍
- [ ] 开启账号 **2FA 双重验证**（优先绑定 Passkey / 硬件密钥，离线保存恢复码）。
- [ ] 检查 **Settings → Collaborators & teams**、**Deploy keys**、**GitHub Apps** 和个人 PAT，移除不再使用的授权。
- [ ] 在 **Settings → Rules → Rulesets** 为 **`main` 分支**开启保护：禁止强推（force push）、禁止删除、开启必要状态检查（`CI`）与 CODEOWNERS 审查（单人维护可保留管理员自身 bypass 方便发版）。
- [ ] 为 **`v*` 标签**创建 Tag Ruleset：限制仅自己可创建，禁止覆盖与删除。
- [ ] 开启 **Settings → Code security** 下的 **Secret scanning**、**Push protection**、**Dependabot alerts** 与 **Private vulnerability reporting**。

### P1 · 工作流供应链加固
- [ ] 将 5 个工作流中的 **15 处 Action 引用**从 `@v4` / `@v5` 固定到完整 Commit SHA（可在 Dependabot 里开启 `github-actions` 自动更新）。
- [ ] 在 **Settings → Actions → General** 将默认工作流权限设为 **Read-only**，外部 Fork PR 需手动批准执行。
- [ ] 后续如需进一步降低风险，可将 `sync-*.yml` 从直接 `git push` 改为自动开 PR 人工合并。

### P2 · 发布可信度进阶（可选）
- [ ] 启用 GitHub Immutable Releases（若账号套餐支持）与签名 annotated tag。
- [ ] 后续有条件时给 Windows 安装包补 Authenticode 代码签名（消除 SmartScreen 未知发布者提示）。

## 审查边界说明

- 本次已完成：凭据模式扫描（工作树 + 52 条提交摘要）、XSS/动态执行静态检查、GitHub Actions 权限与供应链审查、许可证/第三方归属审查。
- 尚未涵盖：云端实时 GitHub 设置核验、历史所有 blob 深度密钥扫描（建议配合 GitHub Secret Scanning / `gitleaks`）、Windows 实机动态渗透测试。
