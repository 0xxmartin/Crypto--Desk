// 部署包自检：在 file:// 下打开 dist/index.html 与 dist/summary.html，确认无缺失资源、无运行时报错
// usage: node tools/verify-dist.js
const fs = require('fs'); const path = require('path'); const os = require('os');
const { spawnSync } = require('child_process');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const DIST = path.resolve(__dirname, '..', 'dist').replace(/\\/g, '/');

// 1) 静态检查：HTML 引用的资源是否都在 dist 里
let missing = [];
for (const html of ['index.html', 'summary.html']) {
  const src = fs.readFileSync(path.join(DIST, html), 'utf8');
  const refs = [...src.matchAll(/(?:src|href)="([^"#][^"]*)"/g)].map(m => m[1]);
  for (const r of refs) {
    if (/^(https?:)?\/\//.test(r)) continue;
    const fp = path.join(DIST, r);
    if (!fs.existsSync(fp)) missing.push(html + ' -> ' + r);
  }
}
console.log('== 资源完整性 ==');
console.log('  missing=' + (missing.length ? JSON.stringify(missing) : 'none'));

// 2) 运行时检查
const VERIFY = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>PENDING</title></head>
<body style="margin:0;background:#000"><iframe id="f" src="index.html" style="width:1920px;height:1080px;border:0;display:block"></iframe>
<script>
var out = [], f = document.getElementById('f');
function q(s){ try { return f.contentDocument.querySelector(s); } catch(e){ return null; } }
function txt(s){ var e = q(s); return e ? (e.textContent||'').replace(/\\s+/g,' ').trim().slice(0,80) : 'MISSING'; }
setTimeout(function () {
  var w = f.contentWindow;
  out.push('errs=' + JSON.stringify((w.__errs||[]).slice(0,6)));
  out.push('price=' + txt('.th-price'));
  out.push('panic=' + txt('#panic'));
  out.push('book=' + txt('#term-book'));
  out.push('fund=' + txt('#fund-count'));
  out.push('overflow=' + (function(){ var d = f.contentDocument.documentElement; return d.scrollWidth + 'x' + d.scrollHeight; })());
  document.title = out.join(' ; ');
}, 26000);
</script></body></html>`;

const vf = path.join(DIST, '__verify.html');
fs.writeFileSync(vf, VERIFY);
const r = spawnSync(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--allow-file-access-from-files',
  '--window-size=1920,1080', '--virtual-time-budget=40000',
  '--user-data-dir=' + path.join(os.tmpdir(), 'cdesk-dist-' + Date.now()),
  '--dump-dom', 'file:///' + DIST + '/__verify.html'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 240000 });
const m = /<title>([\s\S]*?)<\/title>/.exec(r.stdout || '');
const t = m ? m[1] : '';
console.log('== index.html 运行时 ==');
console.log(!t || t === 'PENDING' ? '  NO REPORT (exit ' + r.status + ') ' + (r.stderr || '').slice(-400) : '  ' + t.replace(/ ; /g, '\n  '));

const r2 = spawnSync(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--allow-file-access-from-files',
  '--window-size=1200,1700', '--virtual-time-budget=8000',
  '--user-data-dir=' + path.join(os.tmpdir(), 'cdesk-dist2-' + Date.now()),
  '--dump-dom', 'file:///' + DIST + '/summary.html'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 120000 });
console.log('== summary.html ==');
console.log('  ' + (/class="sheet"/.test(r2.stdout || '') ? 'rendered' : 'FAILED') + ' (exit ' + r2.status + ')');
try { fs.unlinkSync(vf); } catch (e) {}
