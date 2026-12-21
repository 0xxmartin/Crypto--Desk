// 部署前验证：用本地 HTTP 服务托管 dist/，在 http:// 源下跑一遍页面（比 file:// 更接近 Cloudflare Pages）
// usage: node tools/verify-http.js
const http = require('http'); const fs = require('fs'); const path = require('path'); const os = require('os');
const { spawnSync } = require('child_process');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const DIST = path.resolve(__dirname, '..', 'dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png' };

const VERIFY = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>PENDING</title></head>
<body style="margin:0;background:#000"><iframe id="f" src="/index.html" style="width:1920px;height:1080px;border:0;display:block"></iframe>
<script>
var out = [], f = document.getElementById('f');
function q(s){ try { return f.contentDocument.querySelector(s); } catch(e){ return null; } }
function txt(s){ var e = q(s); return e ? (e.textContent||'').replace(/\\s+/g,' ').trim().slice(0,90) : 'MISSING'; }
setTimeout(function () {
  var w = f.contentWindow;
  out.push('errs=' + JSON.stringify((w.__errs||[]).slice(0,8)));
  out.push('origin=' + w.location.origin);
  out.push('ls=' + (function(){ try { w.localStorage.setItem('__t','1'); return 'ok'; } catch(e){ return 'BLOCKED ' + e.name; } })());
  out.push('price=' + txt('.th-price'));
  out.push('panic=' + txt('#panic'));
  out.push('book=' + txt('#term-book'));
  out.push('levels=' + txt('#term-levels'));
  out.push('fund=' + txt('#fund-count'));
  out.push('overflow=' + (function(){ var d = f.contentDocument.documentElement; return d.scrollWidth + 'x' + d.scrollHeight; })());
  out.push('cache=' + (function(){ try { return String(w.localStorage.getItem('crypto-desk-cache-v1')||'').length; } catch(e){ return 'n/a'; } })());
  document.title = out.join(' ; ');
}, 26000);
</script></body></html>`;

const srv = http.createServer(function (req, res) {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/__verify.html') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(VERIFY); }
  if (p === '/') p = '/index.html';
  const fp = path.join(DIST, p);
  if (!fp.startsWith(DIST) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); return res.end('404'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(fp).pipe(res);
});

srv.listen(0, '127.0.0.1', function () {
  const port = srv.address().port;
  const url = 'http://127.0.0.1:' + port + '/__verify.html';
  console.log('serving dist on ' + url);
  const r = spawnSync(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--window-size=1920,1080',
    '--virtual-time-budget=40000', '--user-data-dir=' + path.join(os.tmpdir(), 'cdesk-http-' + Date.now()),
    '--dump-dom', url], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 240000 });
  const m = /<title>([\s\S]*?)<\/title>/.exec(r.stdout || '');
  const t = m ? m[1] : '';
  console.log('== http verify ==');
  if (!t || t === 'PENDING') console.log('  NO REPORT (exit ' + r.status + ') ' + (r.stderr || '').slice(-500));
  else console.log('  ' + t.replace(/ ; /g, '\n  '));
  // 顺带检查 summary.html 可达
  const r2 = spawnSync(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--window-size=1200,1700',
    '--virtual-time-budget=8000', '--user-data-dir=' + path.join(os.tmpdir(), 'cdesk-http2-' + Date.now()),
    '--dump-dom', 'http://127.0.0.1:' + port + '/summary.html'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 120000 });
  const hasSheet = /class="sheet"/.test(r2.stdout || '');
  console.log('  summary.html=' + (hasSheet ? 'rendered' : 'FAILED') + ' (exit ' + r2.status + ')');
  srv.close();
});
