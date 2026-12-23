# Contributing Guide

欢迎参与 ApexStudio（MIT 开源）改进！无论是修 Bug、补全职业选手参数、优化界面，还是完善文档，都非常欢迎提交 Issue 或 Pull Request。

## 基本原则

1. **零注入红线**：不接受任何读取游戏内存、注入进程、劫持渲染管线、代理海外直播画面或绕过反作弊的代码。
2. **诚实可溯源**：选手灵敏度、显示器 OSD、比赛战绩、活动价格等数据必须附带可核查的公开来源链接与日期，不编造数值。
3. **素材与版权**：请勿直接提交无来源或受限制的商业素材；如涉及权利人或选手异议，将在核实后修正或移除。
4. **合规表述**：面向中文社区发布时，国家/地区标注统一遵循国际奥委会规范（如 `Chinese Taipei`、`Hong Kong, China`、`Macau, China`）。
5. **安全隐私**：提交前请确保不包含 API Key、Token、私人路径或个人敏感信息。

## 本地开发

```bash
npm install
npm run dev
```

提交 PR 前请确认前端检查通过：

```bash
./node_modules/.bin/tsc --noEmit && npm run build
node scripts/test_summary.mjs
```

涉及 `src-tauri/` Rust 代码的改动会在 Push / PR 后由 GitHub Actions Windows Runner 自动编译校验。

## 联系方式

- GitHub Issues：[https://github.com/KagurazakaLynnVision/A3phyx1a/issues](https://github.com/KagurazakaLynnVision/A3phyx1a/issues)
- 邮箱：`A3phyx1a@gmail.com`
