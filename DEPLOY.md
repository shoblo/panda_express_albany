# 部署到 Cloudflare（Worker + GitHub 自动部署）

项目是一个 Cloudflare **Worker**（名字 `panda-express-albany`），已经连上 GitHub 仓库 `shoblo/panda_express_albany` 的 `main` 分支。每次往 `main` 推代码，Cloudflare 会自动重新部署。

KV、Workers AI、`SHEET_ID`、`SHEET_GIDS`、`LOG_DAYS` 都写在仓库的 `wrangler.jsonc` 里，**不要在后台手动加 Bindings 或普通变量**，每次部署都会按这个文件覆盖。

> 重要：Claude API 密钥只填在后台的"机密（Secret）"里，不要发给任何人，也不要写进 GitHub。

## 只需要在后台做一件事：填两个机密
Worker → **Settings → Runtime variables and secrets → Add variable**，类型选 **Secret**：

| 名称 | 值 |
|---|---|
| `ANTHROPIC_API_KEY` | 你的 Claude API 密钥（sk-ant-…） |
| `ADMIN_TOKEN` | 自己编一串长一点的随机字母数字，用来看日志、手动刷新菜单 |
| `STAFF_TOKEN` | 前台订单页的登录密码，给店员用（不要和 ADMIN_TOKEN 一样）。没设置时前台也可以用 ADMIN_TOKEN 登录 |

机密保存后立即生效，以后的部署也不会覆盖它们。

## 检查
网址：`https://panda-express-albany.<你的子域>.workers.dev`（Overview 页右下角 Domains and routes 里能看到完整地址）。

1. 打开 `网址/api/health`，应看到 `"ok":true,"ai":true,"stt":true`。
2. 打开 `网址/api/refresh?token=你的ADMIN_TOKEN`，会立刻读一次 Google 表格，返回菜品数量和 `warnings`（表格里哪几行有问题）。
3. 手机打开网址 → 右下角 AI 按钮 → 按住"按住 说话"说"两个人，预算80，不吃辣"→ 出现菜品卡片 → "全部加入购物车"。第一次会弹出麦克风权限，点允许（必须是 https 地址）。
4. 看日志：`网址/api/logs?token=你的ADMIN_TOKEN&day=2026-12-10`（日期用 UTC，新西兰时间有时会早一天）。
5. 出错时看后台 **Observability** 标签里的日志。

## 前台订单页
- 地址：`网址/staff.html`，用店里的平板或电脑打开，输入 `STAFF_TOKEN` 登录（这台设备会记住）。
- 每次打开都要点一下"开始接单"，浏览器才允许播放提示音。平板不要静音，页面保持开着（页面会尽量让屏幕不熄灭）。
- 新订单：响铃 + 语音"有新订单，X号" + 卡片闪红；没点"接单"之前每 15 秒提醒一次。
- 流程：新订单 →（接单）制作中 →（做好了）等取餐 →（已取餐/已付款）完成。取消要连点两次。顾客手机上的订单状态会跟着变。
- 取餐号每天新西兰时间 0 点从 1 重新开始。左上角可以切换日期，查看以前每天的单数和金额。
- 顾客的姓名和电话 30 天后自动清除，菜品和金额保留做统计。
- 订单存在 Cloudflare 的 Durable Object（自带数据库）里，第一次部署时自动创建，不需要在后台设置。

## 常见问题
- **老板改了表格，网站多久更新？** 最多约 10 分钟；想马上更新就打开第 2 个检查链接。
- **表格加了新标签页 / 标签页被删了又重建？** gid 会变，需要改 `wrangler.jsonc` 里的 `SHEET_GIDS` 并推送。标签页改名不影响。
- **"列名被改了"错误**：表格第一行的列名不要改，否则菜单不会更新（网站继续显示上一版）。
- **偶尔 Error 1102 / 超时**：免费版每次请求的 CPU 时间很短，读表格那一下可能超出。出现的话把账号升级到 Workers Paid（每月 5 美元）。
- **费用**：Whisper 语音识别每天有免费额度；Claude 按用量计费，在 console.anthropic.com 可以看，建议设一个每月上限。
