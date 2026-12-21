// 线上验证：直接打开真实 https 域名，解析渲染后的 DOM
// usage: node tools/verify-live.js [url]
const path = require('path'); const os = require('os');
const { spawnSync } = require('child_process');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = (process.argv[2] || 'https://crypto-desk-5od.pages.dev').replace(/\/$/, '');

function run(url, budget, size) {
  return spawnSync(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--window-size=' + size,
    '--virtual-time-budget=' + budget, '--user-data-dir=' + path.join(os.tmpdir(), 'cdesk-live-' + Date.now() + Math.random()),
    '--dump-dom', url], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 240000 });
}
function pick(html, re, label) {
  const m = re.exec(html);
  return label + '=' + (m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 120) : 'MISSING');
}

const r = run(BASE + '/index.html', 45000, '1920,1080');
const h = r.stdout || '';
console.log('== 线上 index.html (' + BASE + ') ==');
console.log('  exit=' + r.status + ' bytes=' + h.length);
if (h.length < 2000) console.log('  STDERR: ' + (r.stderr || '').slice(-500));
console.log('  ' + pick(h, /class="th-price"[^>]*>([\s\S]*?)<\/div>/, 'price'));
const i0 = h.indexOf('id="panic"'), i1 = h.indexOf('<div class="card tree"', i0);
const pk = i0 >= 0 ? h.slice(i0, i1 > i0 ? i1 : i0 + 4000) : '';
console.log('  panic=hero:' + /pn-hero/.test(pk) + ' tiles:' + (pk.match(/class="pn-row pn-tile st-/g) || []).length + ' gauge:' + /pn-gauge-dot/.test(pk) + ' text:' + pk.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160));
console.log('  ' + pick(h, /id="ver-badge"[^>]*>([^<]*)</, 'verBadge'));
console.log('  ' + pick(h, /id="fund-count"[^>]*>([^<]*)</, 'fundCount'));
console.log('  ' + pick(h, /<title>([\s\S]*?)<\/title>/, 'title'));
console.log('  coverUpdated=' + (h.match(/更新日期/g) || []).length + ' dateCells=' + (h.match(/2026-\d{2}-\d{2}/g) || []).slice(0, 4).join(','));
console.log('  modelFiles=' + ((h.match(/BTC_Model_v\d+[^<\s]*/g) || []).slice(0, 4).join(',')));
console.log('  emptyPanels=' + (h.match(/未取得/g) || []).length);
console.log('  scriptErr=' + (/__errs/.test(h) ? 'hook-present' : 'no-hook'));
console.log('  realtimeHits=' + (h.match(/实时/g) || []).length);

console.log('  navAirdrop=' + (/data-view="airdrop"/.test(h) ? 'ok' : 'MISSING') + ' airdropSection=' + (/id="view-airdrop"/.test(h) ? 'ok' : 'MISSING'));
const w0 = h.indexOf('id="watch"'), w1 = h.indexOf('feeds-card', w0);
const wt = w0 >= 0 ? h.slice(w0, w1 > w0 ? w1 : w0 + 6000) : '';
console.log('  watch=' + (wt.match(/data-t="[A-Z]+"/g) || []).join(',') + ' UNI=' + /data-t="UNI"/.test(wt) + ' OKB=' + /data-t="OKB"/.test(wt) + ' old=' + (/data-t="LINK"|data-t="XMR"/.test(wt)));
console.log('  tpRule=' + (/class="tp-rule"/.test(h) ? 'ok' : 'MISSING') + ' rating=' + pick(h, /class="rating[^"]*"[^>]*>([\s\S]*?)<\/div>/, 'value'));

const rm = run(BASE + '/index.html#model', 14000, '1500,1600');
const hm = rm.stdout || '';
const chartSeg = (hm.slice(hm.indexOf('id="charts"'), hm.indexOf('id="charts"') + 80000));
console.log('  mixCard=' + (chartSeg.includes('目标价构建') ? 'ok' : 'MISSING') + ' mixRows=' + (chartSeg.match(/class="mix-row"/g) || []).length + ' sens=' + (chartSeg.includes('敏感性') ? 'ok' : 'MISSING'));
console.log('  versionBadge=' + pick(hm, /id="ver-badge"[^>]*>([^<]*)</, 'value') + ' epochMarker=' + (hm.includes('版本纪元起点') ? 'ok' : 'n/a'));

// 空投视图：哈希直达 #airdrop，等待云端数据渲染
const rA = run(BASE + '/index.html#airdrop', 60000, '1600,1100');
const hA = rA.stdout || '';
const adList = hA.slice(hA.indexOf('id="ad-list"'), hA.indexOf('id="ad-list"') + 20000);
const adNews = hA.slice(hA.indexOf('id="ad-news"'), hA.indexOf('id="ad-news"') + 20000);
console.log('== 线上 空投视图 (#airdrop) ==');
console.log('  active=' + (/id="view-airdrop"[^>]*class="view active"|class="view active"[^>]*id="view-airdrop"/.test(hA) ? 'ok' : 'check') +
  ' items=' + (adList.match(/class="ad-item"/g) || []).length +
  ' newsItems=' + (adNews.match(/class="ad-news-item"/g) || []).length +
  ' kpi=' + (hA.match(/class="ad-kpi"/g) || []).length);
const nm = /class="ad-nm">([^<]+)/.exec(adList);
const nt = /class="ad-n-title">([^<]+)/.exec(adNews);
console.log('  firstAirdrop=' + (nm ? nm[1] : 'NONE') + ' | firstNews=' + (nt ? nt[1].slice(0, 60) : 'NONE'));
console.log('  translated=' + (adNews.match(/class="ad-n-trans"/g) || []).length + ' enTitles=' + (adNews.match(/class="ad-n-src">crypto\.news|class="ad-n-src">Airdrops\.io/g) || []).length +
  ' latinTitle=' + (adNews.match(/class="ad-n-title">[A-Za-z][^<]{30,}/g) || []).length);
console.log('  scriptErr=' + (/__errs/.test(hA) ? 'hook-present' : 'no-hook'));

const r2 = run(BASE + '/summary.html', 10000, '1200,1700');
const h2 = r2.stdout || '';
const tm = /<title>([\s\S]*?)<\/title>/.exec(h2);
console.log('== 线上 summary.html ==');
console.log('  title=' + (tm ? tm[1].trim() : 'NONE') + ' · sheet=' + (/class="sheet"/.test(h2) ? 'ok' : 'MISSING') + ' · bytes=' + h2.length);
