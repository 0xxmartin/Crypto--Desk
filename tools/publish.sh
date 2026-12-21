#!/usr/bin/env bash
# 每日数据更新后重新发布到 Cloudflare Pages
# 用法：bash tools/publish.sh [项目名]
# 依赖：已执行过 `wrangler login --device`（凭证保存在本机
#       C:\Users\Administrator\AppData\Roaming\xdg.config\.wrangler\config\default.toml）
set -e
cd "$(dirname "$0")/.."
export PATH="$PATH:/c/Users/Administrator/.workbuddy/binaries/node/versions/22.23.4-6"
unset HTTP_PROXY HTTPS_PROXY http_proxy https_proxy

PROJECT="${1:-${CF_PROJECT:-crypto-desk}}"

mkdir -p worker/src functions/_lib
cp cloud/core.js worker/src/core.js
cp cloud/core.js functions/_lib/core.js
echo "== 1/2 重建部署目录 dist/ =="
rm -rf dist && mkdir -p dist
cp -r css js index.html summary.html _headers dist/
echo "   体积: $(du -sh dist | cut -f1)"

echo "== 2/2 发布到 Cloudflare Pages：$PROJECT =="
npx wrangler pages deploy dist --project-name="$PROJECT" --commit-dirty=true
