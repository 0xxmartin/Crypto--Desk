# 加密资产监控台 · Crypto Desk

一个面向加密资产研究的中文工作台，聚焦行情、衍生品、链上数据、空投、交易计划与估值建模。前端为纯静态站点，部署在 Cloudflare Pages；数据由 Cloudflare Worker 定时任务与边缘函数自动抓取聚合，无需本地电脑常驻运行。

## 在线地址

- **主站**：https://btc.loc.cc/
- **Cloudflare Pages 默认域**：https://crypto-desk-5od.pages.dev/

## 仓库说明

- **仓库地址**：https://github.com/0xxmartin/crypto-desk-source
- **可见性**：公开（Public），任何人可查看源码
- **默认分支**：`main`
- **更新方式**：push 到 `main` 自动部署（见下方「自动部署」）

本仓库是项目源码的完整备份。代码中不含任何 API Token 或口令明文，所有凭据均以 GitHub Actions Secrets 加密保存。

## 功能视图

| 视图 | 说明 |
|---|---|
| 行情（market） | 现货行情、K 线、多交易所报价 |
| 衍生品（deriv） | 资金费率、未平仓量、多空比、基差及历史图表 |
| 链上（chain） | 链上恐慌数据、网络指标 |
| 空投（airdrop） | 活跃/潜在空投清单（AirdropVillage、DeFiLlama）与 7 路资讯源（每日更新，英文自动译中文） |
| 交易计划（plan） | 触发信号、目标价、情景与评级区间 |
| 观点（call） | 研究观点，引用实时资讯生成 |
| 模型（model） | Excel 估值模型：三法加权目标价、情景、敏感性 |
| 产出（outputs） | 每日快照与汇总 |
| 设置（settings） | 参数与偏好配置 |

## 技术架构

```
浏览器  ──►  Cloudflare Pages（静态前端 + Functions）
                    │
        ┌───────────┴───────────┐
        │                       │
   /api/live              /api/daily
  实时聚合行情            读取 KV 快照
  （边缘缓存）                │
        │                  KV: DAILY_KV
        │                       ▲
   交易所公开接口          Cron Worker（每小时整点写入）
  Gate / Bybit / HTX / OKX / CoinGecko / Alternative.me 等
```

- **前端**：原生 HTML / CSS / JavaScript，无框架构建步骤
- **Functions**：`functions/api/live.js`（实时行情）、`functions/api/daily.js`（每日快照）
- **Worker**：`worker/`，Cron `0 * * * *`（每小时整点），负责抓取并写入 KV
- **核心逻辑**：`cloud/core.js` 为唯一数据源，部署时同步到 `worker/src/core.js` 与 `functions/_lib/core.js`
- **KV 命名空间**：`DAILY_KV`，Pages 与 Worker 共用

## 自动部署

`push` 到 `main` 分支会触发 GitHub Actions（`.github/workflows/deploy.yml`），自动完成：

1. 同步 `cloud/core.js` 到 Worker 与 Functions
2. 部署 Cron Worker（`crypto-desk-cron`），注入 `RUN_KEY` secret
3. 重建 `dist/`，发布到 Cloudflare Pages（`crypto-desk`）

也可在仓库 Actions 页面手动点击 **Run workflow** 触发。

CI 使用的 Secrets（均已加密存储，不在源码中）：

| Secret | 用途 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | 部署 Pages 与 Worker 的凭据 |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 账号 ID |
| `RUN_KEY` | 手动刷新 `/run` 接口的口令 |

## 本地开发

> 日常使用无需本地运行；网站运行与数据更新完全在云端。以下仅供需要改代码时使用。

环境要求：Node.js 22、wrangler（CI 固定 4.175.0）。

```bash
# 本地起静态服务预览
python -m http.server 8080

# 只发布前端到 Pages
bash tools/publish.sh

# 完整部署（同步 core → Worker → Pages）
bash tools/deploy-cloud.sh

# 回归测试
VT_BUDGET=150000 node test/run-crypto.js
```

本地部署需先登录 Cloudflare：`wrangler login`。若需手动刷新快照，先注入口令：

```bash
cd worker && echo "你的RUN_KEY" | npx wrangler secret put RUN_KEY
```

## 目录结构

```
├── index.html / summary.html   页面入口
├── css/                        样式
├── js/                         前端逻辑与各视图
├── cloud/core.js               云端数据核心（唯一源）
├── functions/api/              Pages Functions（live / daily）
├── functions/_lib/core.js      core 的 Functions 副本
├── worker/                     Cron Worker 源码与配置
├── tools/                      部署与校验脚本
├── test/                       回归测试与截图
└── .github/workflows/deploy.yml 自动部署配置
```

## 数据说明

所有行情与链上数据来自公开接口，非投资建议。资金费率每 8 小时结算一次，部分衍生品指标每小时更新；空投每日抓取一次。页面前台定时轮询，数据随时间自动推进。

空投来源（均为免密钥公开源，云端自动抓取并按项目/标题去重）：
- 清单：AirdropVillage（活跃空投 + 编辑精选）、DeFiLlama（无代币 DeFi 协议，按 TVL 排序，标注「潜在空投」，非项目官宣）
- 资讯：PANews、Odaily 星球日报、crypto.news · Airdrop、Airdrops.io、AirdropAlert，以及 Google News 中/英文空投定向聚合（仅保留一线加密媒体白名单）

---

*本仓库公开仅供学习与研究交流。*
