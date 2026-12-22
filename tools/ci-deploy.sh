#!/usr/bin/env bash
# ============================================================
# CI 部署脚本 —— 由 GitHub Actions 在 Linux 环境自动执行
# 认证：环境变量 CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID
# 流程：同步 core → 部署 Cron Worker → 构建 dist → 发布 Pages
# 注意：functions/ 留在项目根目录，由 wrangler pages deploy 自动编译，
#       不要拷进 dist（否则会重复），这是线上 /api/live 正常的关键。
# ============================================================
set -e
cd "$(dirname "$0")/.."

WRANGLER_VER="4.175.0"
PROJECT="crypto-desk"

echo "== 1/4 同步 cloud/core.js =="
mkdir -p worker/src functions/_lib
cp cloud/core.js worker/src/core.js
cp cloud/core.js functions/_lib/core.js

echo "== 2/4 部署 Cron Worker (crypto-desk-cron) =="
(cd worker && npx --yes "wrangler@${WRANGLER_VER}" deploy)

# 注入手动刷新口令（从 GitHub Actions Secret 读取，源码里不留明文）
if [ -n "${RUN_KEY:-}" ]; then
  echo "   注入 RUN_KEY secret"
  (cd worker && printf '%s' "$RUN_KEY" | npx --yes "wrangler@${WRANGLER_VER}" secret put RUN_KEY)
fi

echo "== 3/4 构建 dist/ =="
rm -rf dist && mkdir -p dist
cp -r css js index.html summary.html _headers dist/

# 缓存穿透：给 HTML 里的 JS/CSS 引用注入版本号（?v=<git 短哈希>）。
# JS/CSS 允许浏览器长缓存，但 URL 每次部署都会变，保证用户立刻拿到新版。
VER="${GITHUB_SHA:-$(git rev-parse --short HEAD 2>/dev/null || date +%s)}"
VER="${VER:0:7}"
sed -i -E "s|css/([A-Za-z0-9._-]+\.css)|css/\1?v=${VER}|g; s|js/([A-Za-z0-9._-]+\.js)|js/\1?v=${VER}|g" dist/index.html dist/summary.html
echo "   资源版本号: ?v=${VER}"
echo "   dist 体积: $(du -sh dist | cut -f1)"

echo "== 4/4 发布 Pages ($PROJECT) =="
npx --yes "wrangler@${WRANGLER_VER}" pages deploy dist --project-name="$PROJECT" --commit-dirty=true

echo "== CI 部署完成 =="
