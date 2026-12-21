#!/usr/bin/env bash
# 构建并部署到 Cloudflare Pages
# 用法：
#   bash tools/deploy.sh            # 生成 dist/ 并自检（不发布）
#   bash tools/deploy.sh --upload   # 生成 dist/、自检，并发布到 Cloudflare Pages
set -e
cd "$(dirname "$0")/.."
export PATH="$PATH:/c/Users/Administrator/.workbuddy/binaries/node/versions/22.23.4-6"
unset HTTP_PROXY HTTPS_PROXY http_proxy https_proxy

mkdir -p worker/src functions/_lib
cp cloud/core.js worker/src/core.js
cp cloud/core.js functions/_lib/core.js
echo "== 1/3 生成部署目录 dist/ =="
rm -rf dist && mkdir -p dist
cp -r css js index.html summary.html _headers dist/
find dist -type f | sed 's/^/   /'
echo "   体积: $(du -sh dist | cut -f1)"

echo "== 2/3 部署包自检 =="
node tools/verify-dist.js

if [ "$1" != "--upload" ]; then
  echo "== 3/3 已就绪（未发布）=="
  echo "   加 --upload 参数可直接发布到 Cloudflare Pages。"
  exit 0
fi

PROJECT="${CF_PROJECT:-crypto-desk}"
echo "== 3/3 发布到 Cloudflare Pages：$PROJECT =="
npx wrangler pages deploy dist --project-name="$PROJECT" --commit-dirty=true
