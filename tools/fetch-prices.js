/*
 * fetch-prices.js — 抓取 10 个资产的当前价格，输出可直接粘进 daily.js 的 stocks 代码块。
 * 用法：node tools/fetch-prices.js
 * 原理：用无头 Chrome 打开本目录下 price.html，页面内走与工作台相同的回退链
 *       （CoinGecko → Binance → Gate → Coinbase）拉取行情，失败静默切换。
 *       本脚本只负责“取价”，不修改任何文件，由每日自动化任务把结果写入 daily.js。
 */
'use strict';
var cp = require('child_process');
var os = require('os');
var path = require('path');

var ROOT = path.resolve(__dirname, '..');
var CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
var PAGE = 'file:///' + (path.join(__dirname, 'price.html') + '').replace(/\\/g, '/');

var args = [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--window-size=800,600',
  '--user-data-dir=' + path.join(os.tmpdir(), 'hy-price-' + Date.now()),
  '--virtual-time-budget=40000', '--dump-dom', PAGE
];

var r = cp.spawnSync(CHROME, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 90000 });
var html = r.stdout || '';
var m = /<title>PRICE1 :: ([\s\S]*?)<\/title>/.exec(html);
if (!m) {
  console.error('FETCH_FAILED: 未取得价格数据（Chrome 退出码 ' + r.status + '）');
  console.error((r.stderr || '').slice(-400));
  process.exit(2);
}
var payload;
try { payload = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')); }
catch (e) { console.error('PARSE_FAILED: ' + e.message + '\nRAW: ' + m[1].slice(0, 400)); process.exit(3); }

if (!payload || !payload.stocks || !payload.stocks.length) {
  console.error('EMPTY: 所有数据源均未返回有效价格');
  process.exit(4);
}

var stamp = payload.time; // HH:mm UTC+8
var date = payload.date || '12/07';
var lines = [];
payload.stocks.forEach(function (s, i) {
  var key = s.t + (s.t.length === 3 ? '  ' : s.t.length === 4 ? ' ' : '');
  var p = Number(s.p.toPrecision(8));
  var chg = Math.round(s.chg * 100) / 100;
  lines.push("    " + key + "{ p: " + p + ", chg: " + chg + ", src: '" + payload.src + "', asof: '" + date + " " + stamp + " UTC+8 · 自动更新' }" + (i < payload.stocks.length - 1 ? ',' : ''));
});

console.log('/* 抓取时间：' + date + ' ' + stamp + ' (UTC+8) · 数据源：' + payload.src + ' */');
console.log('stocks: {');
console.log(lines.join('\n'));
console.log('},');
console.log('');
console.log('/* 机器可读原文（供自动化任务解析）：');
console.log(JSON.stringify(payload));
console.log('*/');
