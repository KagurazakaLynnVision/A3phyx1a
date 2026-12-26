# 自有域名国内加速部署（Cloudflare Pages + Worker，免网盘 / 免服务器）

这套配置只转发本仓库 `KagurazakaLynnVision/A3phyx1a` 的 JSON 数据和安装包，不给其他仓库白嫖；免费版额度为 **10 万次请求 / 天**。

## 部署步骤（买好域名后约 3 分钟完成）

1. **把域名接入 Cloudflare**
   - 注册一个便宜域名（如 `.xyz` / `.top` / `.cc` / `.com`）；
   - 在 Cloudflare 添加站点，并按提示把域名注册商的 DNS 服务器（NS）改成 Cloudflare 提供的地址。

2. **用 Cloudflare Pages 托管 `site/` 下载页**
   - Cloudflare 控制台 → `Workers & Pages` → `Create` → `Pages` → `Connect to Git` 选择 `KagurazakaLynnVision/A3phyx1a`；
   - **Build command**：留空
   - **Build output directory**：`site`
   - 部署成功后，在 **Custom domains** 绑定你的域名（例如 `apex.example.com`）。

3. **部署本目录的 Worker 加速安装包与数据**
   - 编辑 `wrangler.toml`，取消 `routes` 注释并把 `apex.example.com` / `example.com` 换成你的域名；
   - 执行 `npx wrangler login && npx wrangler deploy`（在 `cloudflare-worker/` 目录下）。
   - 验证：浏览器打开 `https://你的域名/health` 应返回 `{"ok":true,...}`，`https://你的域名/update/latest.json` 中的 `download_url` 会自动重写为你的域名。

4. **效果**
   - 下载页 `site/index.html` 在自有域名上会自动检测同源 `/presets/latest.json`，把页面数据、`.exe` / `.msi` 下载全部切到你的域名直连，**不再跳转 GitHub、不用传网盘**；
   - 桌面端软件设置 → **更新通道** 选 `Worker` 并填入 `https://你的域名`，即可同步加速所有转会/百科/版本更新。
