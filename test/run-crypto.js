// usage: node test/run-crypto.js [--shots] [step]
// Drives test/harness.html#<step> in headless Chrome and prints the driver's report (document.title).
const { spawnSync } = require('child_process'); const path = require('path'); const os = require('os');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/');
const BUDGET = process.env.VT_BUDGET || '120000';
const av = process.argv.slice(2);
const shots = av[0] === '--shots';
const steps = shots ? av.slice(1) : (av.length ? av : ['errs']);
const base = ['--headless=new', '--disable-gpu', '--no-sandbox', '--allow-file-access-from-files',
  '--window-size=1920,1080', '--virtual-time-budget=' + BUDGET,
  '--user-data-dir=' + os.tmpdir() + '/cdesk-' + Date.now()];
for (const st of steps) {
  const url = 'file:///' + ROOT + '/test/harness.html#' + st;
  const r = spawnSync(CHROME, base.concat(['--dump-dom', url]), { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 240000 });
  const m = /<title>([\s\S]*?)<\/title>/.exec(r.stdout || '');
  const t = m ? m[1] : '';
  console.log('== ' + st + ' ==');
  if (!t || t === 'PENDING') console.log('  NO REPORT (exit ' + r.status + ') ' + (r.stderr || '').slice(-400));
  else console.log(t.replace(/ ; /g, '\n  '));
  if (shots) {
    const s = spawnSync(CHROME, base.concat(['--screenshot=' + ROOT + '/test/' + st + '.png', url]), { encoding: 'utf8', timeout: 240000 });
    console.log('  shot ' + (s.status === 0 ? 'ok' : 'fail ' + s.status));
  }
}
