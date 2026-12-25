// usage: node test/run.js [--shots] step1 step2 ...
const { spawnSync } = require('child_process'); const path = require('path'); const os = require('os');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/');
const args0 = ['--headless=new', '--disable-gpu', '--no-sandbox', '--allow-file-access-from-files', '--window-size=1920,1080', '--virtual-time-budget=90000'];
const av = process.argv.slice(2), shots = av[0] === '--shots', steps = shots ? av.slice(1) : av;
for (const st of steps) {
  const base = args0.concat(['--user-data-dir=' + os.tmpdir() + '/hyws-' + st + '-' + Date.now()]);
  const r = spawnSync(CHROME, base.concat(['--dump-dom', 'file:///' + ROOT + '/test/harness.html#' + st]), { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 90000 });
  const m = /<title>([\s\S]*?)<\/title>/.exec(r.stdout || '');
  console.log('== ' + st + ': ' + (m ? m[1].slice(0, 1800) : 'NO TITLE (exit ' + r.status + ' ' + (r.stderr || '').slice(-200) + ')'));
  if (shots) { const s = spawnSync(CHROME, base.concat(['--screenshot=' + ROOT + '/test/' + st + '.png', 'file:///' + ROOT + '/test/harness.html#' + st]), { encoding: 'utf8', timeout: 90000 }); console.log('   shot ' + (s.status === 0 ? 'ok' : 'fail ' + s.status)); }
}
