# 加密资产监控台 · Crypto Desk

一个面向加密资产研究的中文工作台，聚焦实时行情、衍生品、链上恐慌数据、多源空投、短期交易参考、无风险套利监控与估值建模。前端为纯静态站点，部署在 Cloudflare Pages；数据由 Cloudflare Worker 定时任务与边缘函数自动抓取聚合，无需本地电脑常驻运行。

## 在线地址

- **主站（自定义域）**：https://btc.loc.cc/
- **Cloudflare Pages 默认域**：https://crypto-desk-5od.pages.dev/

## 仓库说明

- **仓库地址**：https://github.com/0xxmartin/Crypto--Desk
- **可见性**：公开（Public），任何人可查看源码
- **默认分支**：`main`（本地分支为 `master`，推送时用 `git push origin master:main`）
- **更新方式**：push 到 `main` 自动部署（见下方「自动部署」）

本仓库是项目源码的完整备份。代码中不含任何 API Token 或口令明文，所有凭据均以 GitHub Actions Secrets 加密保存。

## 功能视图

| 视图 | 说明 |
|---|---|
| 行情（market） | 现货行情、K 线、多交易所报价、盘口与成交；秒级 WebSocket 现价 |
| 衍生品（deriv） | 资金费率、未平仓量、多空比、基差、主动买卖比及 24 期历史图表 |
| 链上（chain） | 链上恐慌数据、网络指标与实时资讯 |
| 空投（airdrop） | 活跃/潜在空投清单（AirdropVillage、DeFiLlama）、代币销售监控（ICO Drops 活跃 + 即将 TGE）与 7 路资讯源（每日更新，英文自动译中文） |
| 交易计划（plan） | 短期交易参考（7 因子 + 事实建议 + A/B/C 方案）、关键价位、触发信号，以及手动盘 / 事件触发机器人盘 / 独立套利盘三本虚拟模拟盘 |
| 套利（arb） | 资金费率年化、期现基差、净 Carry、回本天数、跨所净价差、24 期费率历史、费率敏感度、全自选扫描与第三本模拟盘 |
| 观点（call） | 研究观点，引用实时资讯生成 |
| 模型（model） | Excel 估值模型：三法加权目标价、情景、敏感性 |
| 产出（outputs） | 每日快照与汇总 |
| 设置（settings） | 参数与偏好配置（含加密资产绿涨红跌 / A 股红涨绿跌切换） |

### 模拟盘与实时行情要点

- **秒级现价**：前端通过 WebSocket 一次性订阅全部自选交易对，按 Gate → Bybit → OKX(443) → 币安多源回退；断线按 `3/6/12/24/30s` 指数退避自动重连，页面隐藏时暂停，重连中降级为 5 秒 REST 报价。顶部行情条、自选价格与关键价位均接入实时价。
- **三本独立账本**：手动盘与事件触发机器人盘分账（持仓、历史、战绩各自独立），套利盘为第三本账，互不混算；状态保存在浏览器 `localStorage`。
- **默认开仓参数**：手动/机器人盘默认永续 `100U` 保证金、`10×` 杠杆，按所选 A/B/C 方案或 ATR 平移止损止盈；机器人支持触发事件自动开平仓与冷却时间设置，并记录事件日志。
- **套利计算**：计入双边 taker 手续费、滑点与跨所提币费，支持「费率反转压测」；按真实资金费率每 8 小时结算并拆解双腿损益、费率收益与成本。

## 技术架构

```
GitHub Actions（push main）──► 同步 core → 部署 Cron Worker → 发布 Pages（注入 ?v=<短哈希>）

浏览器
 ├─ 静态页面（Pages CDN）
 ├─ WebSocket 秒级现价 ───────► Gate / Bybit / OKX / 币安
 └─ /api/live、/api/daily ────► Pages Functions
                                 ├─ 实时抓取：交易所 / 空投公开接口（边缘缓存）
                                 └─ 读取快照：DAILY_KV ◄── Cron Worker（每小时整点写入）
```

- **前端**：原生 HTML / CSS / JavaScript，无框架构建步骤；`js/app-*.js` 按视图拆分
- **Functions**：`functions/api/live.js`（实时行情 / 空投聚合）、`functions/api/daily.js`（每日快照）
- **Worker**：`worker/`，Cron `0 * * * *`（每小时整点），负责抓取并写入 KV
- **核心逻辑**：`cloud/core.js` 为唯一数据源，部署时同步到 `worker/src/core.js` 与 `functions/_lib/core.js`
- **KV 命名空间**：`DAILY_KV`，Pages 与 Worker 共用；空投快讯翻译结果亦缓存其中
- **缓存策略**：`_headers` 控制静态资源缓存；CI 构建时为 HTML 中的 JS/CSS 注入 `?v=<git 短哈希>`，保证每次部署用户立即拿到新版

## 自动部署

`push` 到 `main` 分支会触发 GitHub Actions（`.github/workflows/deploy.yml` → `tools/ci-deploy.sh`），自动完成：

1. 同步 `cloud/core.js` 到 Worker 与 Functions
2. 部署 Cron Worker（`crypto-desk-cron`），按需注入 `RUN_KEY` secret
3. 构建 `dist/`，为 JS/CSS 引用注入 `?v=<git 短哈希>` 绕过浏览器缓存，发布到 Cloudflare Pages（`crypto-desk`）

也可在仓库 Actions 页面手动点击 **Run workflow** 触发。

CI 使用的 Secrets（均已加密存储，不在源码中）：

| Secret | 用途 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | 部署 Pages 与 Worker 的凭据 |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 账号 ID |
| `RUN_KEY` | 手动刷新 `/run` 接口的口令 |

## 本地开发

> 日常使用无需本地运行；网站运行与数据更新完全在云端。以下仅供需要改代码时使用。

环境要求：Node.js 22、wrangler（CI 固定 4.175.0）、Chrome（用于回归测试）。

```bash
# 本地起静态服务预览
python -m http.server 8080

# 只发布前端到 Pages
bash tools/publish.sh

# 完整部署（同步 core → Worker → Pages）
bash tools/deploy-cloud.sh

# 全量回归测试（ERRS:0 为通过）；加 --shots 可生成截图
node test/run.js errs
node test/run.js --shots airdrop

# 或指定更长的虚拟时间预算
VT_BUDGET=150000 node test/run-crypto.js errs
```

本地部署需先登录 Cloudflare：`wrangler login`。若需手动刷新快照，先注入口令：

```bash
cd worker && echo "你的RUN_KEY" | npx wrangler secret put RUN_KEY
```

## 目录结构

```
├── index.html / summary.html   页面入口（主工作台 / 汇总页）
├── css/                        样式（style.css / crypto.css / summary.css）
├── js/                         前端逻辑与各视图（app-*.js、crypto.js 等）
├── cloud/core.js               云端数据核心（唯一源）
├── functions/api/              Pages Functions（live / daily）
├── functions/_lib/core.js      core 的 Functions 副本
├── worker/                     Cron Worker 源码与配置
├── tools/                      CI 部署与校验脚本
├── test/                       回归测试驱动、断言与截图
├── _headers                    Cloudflare Pages 缓存头配置
└── .github/workflows/deploy.yml 自动部署配置
```

## 数据说明

所有行情、衍生品与链上数据来自公开接口，非投资建议。资金费率每 8 小时结算一次，部分衍生品指标每小时更新；空投每日抓取一次（云端 KV 缓存 24 小时，页面「强制更新」或 `/api/live?t=airdrop&force=1` 可跳过缓存）。页面前台定时轮询，现价由 WebSocket 秒级推送，数据随时间自动推进。

空投来源（均为免密钥公开源，云端自动抓取并按项目/标题去重）：

- **清单**：AirdropVillage（活跃空投 + 编辑精选）、DeFiLlama（无代币 DeFi 协议，按 TVL 排序，标注「潜在空投」，非项目官宣）
- **代币销售监控**：ICO Drops 的「Active」（含 Possible Retrodrop / Incentivized Activities / IDO / IEO）与「Upcoming ICO」（即将 TGE / 代币销售，含轮次、募集额、估值、分类、链与投资方），作为 CryptoRank `/zh/upcoming-ico` 的免密钥同类替代；页面顶部保留 CryptoRank 手动查看入口（其全站 Cloudflare 人机验证且 API v3 需付费密钥，无法自动抓取）
- **资讯**：PANews、Odaily 星球日报、crypto.news · Airdrop、Airdrops.io、AirdropAlert，以及 Google News 中/英文空投定向聚合（仅保留一线加密媒体白名单）；**只保留近 30 天内内容，总量上限 14 条**

空投页布局：左侧栏与其他页面一致；主体为「清单双列（左：活跃空投 + DeFiLlama 潜在；右：ICO Drops 活跃 + 即将 TGE）+ 右侧资讯窄栏」，该页隐藏 HY4 研究面板与安全提示卡。

模拟盘与套利盘均为**虚拟资金推演**，只读公开行情，不连接交易所下单，不涉及真实资产；空投信息为公开资讯聚合，不构成参与建议。

---

*本仓库公开仅供学习与研究交流。*
