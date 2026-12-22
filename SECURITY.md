# 安全与反作弊说明

## 工具会改什么

游戏配置只在文件层面修改。ApexStudio 不注入游戏进程，不读写游戏内存，不篡改 EAC 或 EA Javelin 文件。检测游戏是否运行用于切换低占用模式等功能。N 卡方案单独作用于驱动配置。

应用画质、键位或 Steam 启动项前须二次确认，原文件按日期备份。写入 `videoconfig.txt` 后默认重新锁定只读。遇到备份清单损坏提示，请保留原文件和备份目录，先核对备份再恢复。

## 保护个人密钥

个人 ALS API Key 保存在本机应用设置中，联网查询时用于 API 认证，不上传到项目仓库。请勿提交密钥、完整请求地址或未经脱敏的日志和截图。若已公开泄露，请及时撤销并更换密钥。

## 报告漏洞

优先通过 [GitHub Security Advisories](https://github.com/KagurazakaLynnVision/A3phyx1a/security/advisories) 的 “Report a vulnerability” 私下提交受影响版本、复现步骤和影响范围。若没有私密入口，请在 [Issues](https://github.com/KagurazakaLynnVision/A3phyx1a/issues/new/choose) 仅说明需要私下联系维护者。修复前请勿公开利用步骤、敏感文件或账号信息。
