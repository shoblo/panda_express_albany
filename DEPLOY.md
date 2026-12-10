# 部署到 Cloudflare Pages（测试环境）

全部在 Cloudflare 网页后台操作，不需要装任何软件。大约 15 分钟。

> 重要：Claude API 密钥只填在第 5 步的"机密（Secret）"里，不要发给任何人，也不要写进 GitHub。

## 1. 建一个 KV 存储（放菜单缓存和对话日志）
Cloudflare 后台 → **Storage & Databases → KV** → **Create a namespace**，名字填 `panda-kv`。

## 2. 连接 GitHub 建站
**Workers & Pages → Create → Pages → Connect to Git**，选仓库 `shoblo/panda_express_albany`，分支 `main`。

- Framework preset：**None**
- Build command：**留空**
- Build output directory：**`site`**

点 **Save and Deploy**。第一次部署完会得到一个网址，比如 `panda-express-albany.pages.dev`。这时网站能打开，AI 还是演示模式（因为还没配密钥）。

## 3. 绑定 KV 和 Workers AI
进入这个 Pages 项目 → **Settings → Bindings → Add**：

| 类型 | Variable name | 选择 |
|---|---|---|
| KV namespace | `KV` | `panda-kv` |
| Workers AI | `AI` | （无需选择） |

## 4. 填普通变量
**Settings → Variables and Secrets → Add**（类型选 Text）：

| 名称 | 值 |
|---|---|
| `SHEET_ID` | `1BkPaTDIJx6c6xhyb5tTiQZhqYcZz9UfYXGivXBat8p0` |
| `SHEET_GIDS` | `dishes=544079956,allergens=1867648213,store=13062177,translations=659104` |
| `LOG_DAYS` | `7` |

## 5. 填机密（类型选 **Secret**）

| 名称 | 值 |
|---|---|
| `ANTHROPIC_API_KEY` | 你的 Claude API 密钥（sk-ant-…） |
| `ADMIN_TOKEN` | 自己编一串长一点的随机字母数字，用来看日志、手动刷新菜单 |

## 6. 重新部署
变量和绑定只对**新的部署**生效：**Deployments** → 最新一条右边 **⋯ → Retry deployment**。

## 7. 检查
1. 打开 `https://你的网址.pages.dev/api/health`，应看到 `"ok":true,"ai":true,"stt":true`。
2. 打开 `https://你的网址.pages.dev/api/refresh?token=你的ADMIN_TOKEN`，会立刻读一次 Google 表格，返回菜品数量和 `warnings`（表格里哪几行有问题，比如辣度写成 "0-3"）。
3. 手机打开网址 → 右下角 AI 按钮 → 按住"按住 说话"说一句"两个人，预算80，不吃辣"→ 出现菜品卡片 → 点"全部加入购物车"。第一次会弹出麦克风权限，点允许。
4. 看日志：`https://你的网址.pages.dev/api/logs?token=你的ADMIN_TOKEN&day=2026-12-10`（日期换成当天，新西兰时间与 UTC 可能差一天）。

## 常见问题
- **老板改了表格，网站多久更新？** 最多约 10 分钟；想马上更新就打开第 7 步第 2 个链接。
- **表格加了新标签页 / 标签页被删了又重建？** gid 会变，需要更新 `SHEET_GIDS` 后重新部署。标签页改名不影响（用的是 gid）。
- **"列名被改了"错误**：表格第一行的列名不要改，否则菜单不会更新（网站继续显示上一版）。
- **偶尔出现 Error 1102 / 超时**：免费版每次请求的 CPU 时间很短（10 毫秒），读表格那一下可能超出。如果出现，把账号升级到 Workers Paid（每月 5 美元）即可。
- **不要**在仓库里加 `wrangler.toml`，它会覆盖后台里填好的绑定和变量。
- **费用**：Whisper 语音识别每天有免费额度；Claude 按用量计费，在 console.anthropic.com 可以看，建议在那里设一个每月上限。
