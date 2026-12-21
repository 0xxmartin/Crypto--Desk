#!/usr/bin/env bash
# 部署云端定时更新：同步 core → 部署 Cron Worker（10:00 / 15:00 UTC+8）→ 发布 Pages（含 /api/daily Function）
# 用法：bash tools/deploy-cloud.sh [--no-pages]
#   仅改云端抓取逻辑（cloud/core.js）或 Worker 时：bash tools/deploy-cloud.sh
#   只发布前端静态文件：bash tools/publish.sh
set -e
cd "$(dirname "$0")/.."
export PATH="$PATH:/c/Users/Administrator/.workbuddy/binaries/node/versions/22.23.4-6"
unset HTTP_PROXY HTTPS_PROXY http_proxy https_proxy

mkdir -p worker/src functions/_lib
cp cloud/core.js worker/src/core.js
cp cloud/core.js functions/_lib/core.js
echo "   core 已同步 → worker/src/core.js, functions/_lib/core.js"

echo "== 1/2 部署 Cron Worker：crypto-desk-cron =="
(cd worker && npx wrangler deploy)

if [ "$1" = "--no-pages" ]; then
  echo "== 2/2 已跳过 Pages 发布（--no-pages）=="
  exit 0
fi

echo "== 2/2 发布 Pages（含 /api/daily）=="
bash tools/publish.sh
