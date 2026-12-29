/* ------------------------------------------------------------------
   cloud-core：云端定时快照构建器（纯 fetch，无 Node 依赖）
   运行位置：Cloudflare Worker（Cron 每小时 UTC 整点 = 北京整点）与 Pages Function（过期按需重建）
   职责：只抓「公开接口可验证的确定性数据」，不生成任何研判文字、不编造数字。
     - stocks：10 个交易对价格与 24h 涨跌幅（Binance → Gate → CoinGecko → OKX 逐级补齐）
     - trade.h24：BTC 24h 高低（随行情源一并取得）
     - trade.micro.funding：Binance 永续资金费率（回退 Gate / OKX 永续）
     - trade.micro.fearGreed：Alternative.me 恐惧贪婪指数
     - candlesLast：Binance BTCUSDT 当日日线（00:00 UTC 起算的进行中 K 线）
     - news：Odaily 星球日报快讯 RSS（只保留标题/事实摘要，ai 为固定的“未附研判”说明）
   取不到的字段一律省略，由页面沿用上一期静态快照并在合并时标记 stale。
   源码位置：cloud/core.js（由 tools/deploy-cloud.sh 同步到 worker/src/core.js 与 functions/_lib/core.js）
------------------------------------------------------------------- */

export const TICKERS = [
  // [工作台代码, Binance 符号, OKX instId, Gate 交易对, CoinGecko id]
  ['BTC', 'BTCUSDT', 'BTC-USDT', 'BTC_USDT', 'bitcoin'],
  ['ETH', 'ETHUSDT', 'ETH-USDT', 'ETH_USDT', 'ethereum'],
  ['SOL', 'SOLUSDT', 'SOL-USDT', 'SOL_USDT', 'solana'],
  ['XRP', 'XRPUSDT', 'XRP-USDT', 'XRP_USDT', 'ripple'],
  ['BNB', 'BNBUSDT', 'BNB-USDT', 'BNB_USDT', 'binancecoin'],
  ['DOGE', 'DOGEUSDT', 'DOGE-USDT', 'DOGE_USDT', 'dogecoin'],
  ['ZEC', 'ZECUSDT', 'ZEC-USDT', 'ZEC_USDT', 'zcash'],
  ['HYPE', 'HYPEUSDT', 'HYPE-USDT', 'HYPE_USDT', 'hyperliquid'],
  ['UNI', 'UNIUSDT', 'UNI-USDT', 'UNI_USDT', 'uniswap'],
  ['OKB', 'OKBUSDT', 'OKB-USDT', 'OKB_USDT', 'okb']
];

const UA = 'Mozilla/5.0 (compatible; crypto-desk-cloud/1.0; +https://crypto-desk-5od.pages.dev)';
const RSS_URL = 'https://rss.odaily.news/rss/newsflash';

/* ---------------- 基础工具 ---------------- */

function pad(n) { return String(n).padStart(2, '0'); }

export function shanghai(now) {
  const t = new Date(now + 8 * 3600e3);
  const y = t.getUTCFullYear(), m = t.getUTCMonth() + 1, d = t.getUTCDate();
  const hh = pad(t.getUTCHours()), mm = pad(t.getUTCMinutes());
  return {
    y: y, m: m, d: d, hh: hh, mm: mm,
    md: m + '/' + d,
    date: y + '-' + pad(m) + '-' + pad(d),
    stamp: y + '-' + pad(m) + '-' + pad(d) + ' ' + hh + ':' + mm,
    cn: m + '月' + d + '日 ' + hh + ':' + mm
  };
}

/** 解析 'YYYY-MM-DD HH:mm (UTC+8)' 为毫秒时间戳；失败返回 0 */
export function parseGeneratedAt(s) {
  const m = /(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/.exec(String(s || ''));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 8, +m[5]) : 0;
}

/** 当前快照是否已落后于最近的整点更新（北京每小时 00 分，4 分钟宽限） */
export function isDueForRefresh(snap, now) {
  if (!snap || !snap.generatedAt) return true;
  const gen = parseGeneratedAt(snap.generatedAt);
  if (!gen) return true;
  // 整点过 4 分钟后，若快照早于该整点，就需要重建（每小时一次）
  const hourStart = Math.floor((now - 4 * 60000) / 3600000) * 3600000;
  return gen < hourStart;
}

async function getText(url, opts, ms) {
  const o = opts || {};
  const ctl = new AbortController();
  const timer = setTimeout(function () { ctl.abort(); }, ms || 9000);
  try {
    const r = await fetch(url, {
      signal: ctl.signal,
      headers: Object.assign({ 'user-agent': UA, accept: '*/*' }, o.headers || {})
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

async function getJSON(url, opts, ms) {
  const txt = await getText(url, opts, ms);
  return JSON.parse(txt);
}

function sig(p) { return Number(Number(p).toPrecision(7)); }
function r2(x) { return Math.round(x * 100) / 100; }
function isNum(x) { return typeof x === 'number' && isFinite(x); }

/* ---------------- 行情：10 个交易对 ---------------- */

async function fetchStocks(notes) {
  const out = {};
  const count = function () { return Object.keys(out).length; };
  const missing = function () { return TICKERS.filter(function (t) { return !out[t[0]]; }); };

  // 1) Gate 现货全量列表（一次请求；Cloudflare 边缘可直连，10 个自选对全部覆盖）
  try {
    const arr = await getJSON('https://api.gateio.ws/api/v4/spot/tickers', {}, 9000);
    let n = 0;
    if (Array.isArray(arr)) {
      arr.forEach(function (r) {
        const t = TICKERS.find(function (x) { return x[3] === r.currency_pair; });
        if (!t || out[t[0]]) return;
        const p = parseFloat(r.last), c = parseFloat(r.change_percentage);
        if (!isNum(p) || p <= 0) return;
        out[t[0]] = { p: sig(p), chg: isNum(c) ? r2(c) : 0, src: 'Gate', hi: parseFloat(r.high_24h), lo: parseFloat(r.low_24h) };
        n++;
      });
    }
    notes.push('gate:+' + n);
  } catch (e) { notes.push('gate:ERR ' + (e && e.message || e)); }

  // 2) HTX（火币）逐币补齐：边缘节点可直连，Gate 未覆盖的币种在这里取到
  if (count() < TICKERS.length) {
    let n = 0;
    await Promise.all(missing().map(async function (t) {
      try {
        const j = await getJSON('https://api.huobi.pro/market/detail/merged?symbol=' + t[1].toLowerCase(), {}, 7000);
        const q = j && j.status === 'ok' && j.tick;
        if (!q) return;
        const p = parseFloat(q.close), o = parseFloat(q.open);
        if (!isNum(p) || p <= 0) return;
        out[t[0]] = { p: sig(p), chg: isNum(o) && o > 0 ? r2((p / o - 1) * 100) : 0, src: 'HTX', hi: parseFloat(q.high), lo: parseFloat(q.low) };
        n++;
      } catch (e) { /* 忽略单币种失败 */ }
    }));
    notes.push('htx:+' + n);
  }

  // 3) Bybit 现货逐币补齐
  if (count() < TICKERS.length) {
    let n = 0;
    await Promise.all(missing().map(async function (t) {
      try {
        const j = await getJSON('https://api.bybit.com/v5/market/tickers?category=spot&symbol=' + t[1], {}, 7000);
        const q = j && j.retCode === 0 && j.result && j.result.list && j.result.list[0];
        if (!q) return;
        const p = parseFloat(q.lastPrice), pc = parseFloat(q.price24hPcnt);
        if (!isNum(p) || p <= 0) return;
        out[t[0]] = { p: sig(p), chg: isNum(pc) ? r2(pc * 100) : 0, src: 'Bybit', hi: parseFloat(q.highPrice24h), lo: parseFloat(q.lowPrice24h) };
        n++;
      } catch (e) { /* 忽略单币种失败 */ }
    }));
    notes.push('bybit:+' + n);
  }

  // 4) Binance 现货 24h（非受限网络首选；Cloudflare 边缘会 403，放兜底）
  if (count() < TICKERS.length) {
    try {
      const syms = JSON.stringify(missing().map(function (t) { return t[1]; }));
      const arr = await getJSON('https://api.binance.com/api/v3/ticker/24hr?symbols=' + encodeURIComponent(syms), {}, 8000);
      let n = 0;
      if (Array.isArray(arr)) {
        arr.forEach(function (r) {
          const t = TICKERS.find(function (x) { return x[1] === r.symbol; });
          const p = parseFloat(r.lastPrice), c = parseFloat(r.priceChangePercent);
          if (!t || out[t[0]] || !isNum(p) || p <= 0) return;
          out[t[0]] = { p: sig(p), chg: isNum(c) ? r2(c) : 0, src: 'Binance', hi: parseFloat(r.highPrice), lo: parseFloat(r.lowPrice) };
          n++;
        });
      }
      if (n) notes.push('binance:+' + n);
    } catch (e) { notes.push('binance:ERR ' + (e && e.message || e)); }
  }

  // 5) CoinGecko simple/price
  if (count() < TICKERS.length) {
    try {
      const ids = TICKERS.map(function (t) { return t[4]; }).join(',');
      const j = await getJSON('https://api.coingecko.com/api/v3/simple/price?ids=' + ids + '&vs_currencies=usd&include_24hr_change=true', {}, 8000);
      let n = 0;
      TICKERS.forEach(function (t) {
        if (out[t[0]]) return;
        const q = j && j[t[4]];
        if (!q || !isNum(q.usd) || q.usd <= 0) return;
        const c = parseFloat(q.usd_24h_change);
        out[t[0]] = { p: sig(q.usd), chg: isNum(c) ? r2(c) : 0, src: 'CoinGecko', hi: null, lo: null };
        n++;
      });
      notes.push('coingecko:+' + n);
    } catch (e) { notes.push('coingecko:ERR ' + (e && e.message || e)); }
  }

  // 6) OKX 逐币种补齐
  if (count() < TICKERS.length) {
    let n = 0;
    await Promise.all(missing().map(async function (t) {
      try {
        const j = await getJSON('https://www.okx.com/api/v5/market/ticker?instId=' + t[2], {}, 6500);
        const q = j && j.data && j.data[0];
        if (!q) return;
        const p = parseFloat(q.last), o = parseFloat(q.open24h);
        if (!isNum(p) || p <= 0) return;
        out[t[0]] = { p: sig(p), chg: isNum(o) && o > 0 ? r2((p / o - 1) * 100) : 0, src: 'OKX', hi: parseFloat(q.high24h), lo: parseFloat(q.low24h) };
        n++;
      } catch (e) { /* 忽略单币种失败 */ }
    }));
    notes.push('okx:+' + n);
  }

  return out;
}

/* ---------------- 资金费率 ---------------- */

async function fetchFunding(notes) {
  // 1) Gate 永续（Cloudflare 边缘可直连，优先）
  try {
    const arr = await getJSON('https://api.gateio.ws/api/v4/futures/usdt/tickers?contract=BTC_USDT', {}, 9000);
    const q = Array.isArray(arr) ? arr[0] : arr;
    const rate = parseFloat(q && q.funding_rate);
    if (isNum(rate)) { notes.push('funding:gate'); return { rate: rate, src: 'Gate 永续 BTC_USDT' }; }
  } catch (e) { notes.push('funding.gate:ERR ' + (e && e.message || e)); }
  // 2) Binance USDⓈ-M 永续
  try {
    const j = await getJSON('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT', {}, 8000);
    const rate = parseFloat(j.lastFundingRate);
    if (isNum(rate)) { notes.push('funding:binance'); return { rate: rate, src: 'Binance 永续 BTCUSDT' }; }
  } catch (e) { notes.push('funding.binance:ERR ' + (e && e.message || e)); }
  // 3) Bybit 线性永续
  try {
    const j = await getJSON('https://api.bybit.com/v5/market/tickers?category=linear&symbol=BTCUSDT', {}, 8000);
    const q = j && j.retCode === 0 && j.result && j.result.list && j.result.list[0];
    const rate = parseFloat(q && q.fundingRate);
    if (isNum(rate)) { notes.push('funding:bybit'); return { rate: rate, src: 'Bybit 永续 BTCUSDT' }; }
  } catch (e) { notes.push('funding.bybit:ERR ' + (e && e.message || e)); }
  // 4) OKX 永续
  try {
    const j = await getJSON('https://www.okx.com/api/v5/public/funding-rate?instId=BTC-USDT-SWAP', {}, 6500);
    const q = j && j.data && j.data[0];
    const rate = parseFloat(q && q.fundingRate);
    if (isNum(rate)) { notes.push('funding:okx'); return { rate: rate, src: 'OKX 永续 BTC-USDT-SWAP' }; }
  } catch (e) { notes.push('funding.okx:ERR ' + (e && e.message || e)); }
  return null;
}

function fundingItem(f, z) {
  const rate = f.rate;
  const v = (rate < 0 ? '−' : '') + Math.abs(rate * 100).toFixed(4) + '%';
  const dir = rate > 0 ? '多头付费' : rate < 0 ? '空头付费' : '费率中性';
  const ann = (rate * 3 * 365 * 100).toFixed(1);
  let note;
  if (rate > 0.0001) note = '资金费高于 0.01% 基准，多头持仓成本偏贵，追多需留意拥挤度。';
  else if (rate >= 0.0001) note = '资金费处于 0.01% 基准附近，杠杆多头成本接近常态。';
  else if (rate > 0) note = '资金费为正但低于 0.01% 基准，杠杆多头成本温和。';
  else if (rate < 0) note = '资金费为负：空头向多头付费，空头拥挤或对冲需求偏强。';
  else note = '资金费为零，多空杠杆需求均衡。';
  return {
    v: v,
    d: '每 8 小时 · ' + dir + ' · 年化约 ' + ann + '%',
    note: '云端定时快照（' + f.src + ' 单交易所口径，非全网加权）：' + note,
    src: f.src + ' · 云端抓取 ' + z.md + ' ' + z.hh + ':' + z.mm + ' UTC+8',
    stale: false
  };
}

/* ---------------- 恐惧贪婪指数 ---------------- */

async function fetchFG(notes) {
  try {
    const j = await getJSON('https://api.alternative.me/fng/?limit=2', {}, 9000);
    const a = (j && j.data) || [];
    const v = parseInt(a[0] && a[0].value, 10);
    if (!isFinite(v)) return null;
    const y = a[1] ? parseInt(a[1].value, 10) : null;
    const map = { 'Extreme Fear': '极度恐惧', 'Fear': '恐惧', 'Neutral': '中性', 'Greed': '贪婪', 'Extreme Greed': '极度贪婪' };
    const cls = map[a[0].value_classification] || String(a[0].value_classification || '');
    notes.push('fng:' + v);
    return { v: v, cls: cls, diff: isFinite(y) ? v - y : null };
  } catch (e) { notes.push('fng:ERR ' + (e && e.message || e)); return null; }
}

function fgItem(f, z) {
  const note = f.v < 20
    ? '处于极度恐惧区间：情绪极端低位常作为反向辅助信号，需结合资金费率与链上数据确认。'
    : f.v < 40 ? '处于恐惧区间：风险偏好偏低。'
    : f.v <= 60 ? '处于中性区间：多空情绪均衡。'
    : f.v <= 80 ? '处于贪婪区间：风险偏好偏高。' : '处于极度贪婪区间：追高需谨慎。';
  return {
    v: f.v + ' / 100',
    d: f.cls + (f.diff !== null ? ' · 较昨日 ' + (f.diff > 0 ? '+' : '') + f.diff : ''),
    note: '云端定时快照（Alternative.me 恐惧贪婪指数官方接口）：' + note,
    src: 'Alternative.me 恐惧贪婪指数 · 云端抓取 ' + z.md + ' ' + z.hh + ':' + z.mm + ' UTC+8',
    stale: false
  };
}

/* ---------------- 当日日线 ---------------- */

async function fetchCandle(notes) {
  // 1) Bybit 现货日线（UTC 00:00 起算，Cloudflare 边缘可直连）
  try {
    const j = await getJSON('https://api.bybit.com/v5/market/kline?category=spot&symbol=BTCUSDT&interval=D&limit=1', {}, 8000);
    const k = j && j.retCode === 0 && j.result && j.result.list && j.result.list[0];
    if (k) {
      const o = parseFloat(k[1]), h = parseFloat(k[2]), l = parseFloat(k[3]), c = parseFloat(k[4]);
      if ([o, h, l, c].every(isNum)) {
        const d = new Date(parseFloat(k[0])).toISOString().slice(0, 10);
        notes.push('kline:bybit');
        return { d: d, o: o, h: h, l: l, c: c, src: 'Bybit', basis: 'UTC 00:00' };
      }
    }
  } catch (e) { notes.push('kline.bybit:ERR ' + (e && e.message || e)); }
  // 2) Gate 现货日线（UTC 00:00 起算）：[ts, quoteVol, close, high, low, open, baseVol, ...]
  try {
    const arr = await getJSON('https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=BTC_USDT&interval=1d&limit=1', {}, 8000);
    const k = Array.isArray(arr) && arr[0];
    if (k && k.length >= 6) {
      const c = parseFloat(k[2]), h = parseFloat(k[3]), l = parseFloat(k[4]), o = parseFloat(k[5]);
      if ([o, h, l, c].every(isNum)) {
        const d = new Date(parseFloat(k[0]) * 1000).toISOString().slice(0, 10);
        notes.push('kline:gate');
        return { d: d, o: o, h: h, l: l, c: c, src: 'Gate', basis: 'UTC 00:00' };
      }
    }
  } catch (e) { notes.push('kline.gate:ERR ' + (e && e.message || e)); }
  // 3) Binance 现货日线（UTC 00:00 起算；边缘会 403）
  try {
    const arr = await getJSON('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1', {}, 8000);
    const k = arr && arr[0];
    if (k) {
      const o = parseFloat(k[1]), h = parseFloat(k[2]), l = parseFloat(k[3]), c = parseFloat(k[4]);
      if ([o, h, l, c].every(isNum)) {
        const d = new Date(k[0]).toISOString().slice(0, 10);
        notes.push('kline:binance');
        return { d: d, o: o, h: h, l: l, c: c, src: 'Binance', basis: 'UTC 00:00' };
      }
    }
  } catch (e) { notes.push('kline.binance:ERR ' + (e && e.message || e)); }
  // 4) HTX 现货日线（UTC+8 00:00 起算，仅作兜底）
  try {
    const j = await getJSON('https://api.huobi.pro/market/history/kline?symbol=btcusdt&period=1day&size=1', {}, 8000);
    const k = j && j.data && j.data[0];
    if (k) {
      const o = parseFloat(k.open), h = parseFloat(k.high), l = parseFloat(k.low), c = parseFloat(k.close);
      if ([o, h, l, c].every(isNum)) {
        const d = new Date(parseFloat(k.id) * 1000 + 8 * 3600e3).toISOString().slice(0, 10);
        notes.push('kline:htx');
        return { d: d, o: o, h: h, l: l, c: c, src: 'HTX', basis: 'UTC+8 00:00' };
      }
    }
  } catch (e) { notes.push('kline.htx:ERR ' + (e && e.message || e)); }
  return null;
}

/* ---------------- 快讯：Odaily RSS ---------------- */

function decodeEnt(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, function (m, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(+d); })
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, '&');
}
function plain(s) { return decodeEnt(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }

const NEWS_RULES = [
  // 强相关（加密本体）
  { re: /比特币|BTC|以太坊|ETH|加密|数字货币|数字资产|稳定币|USDT|USDC|币安|Coinbase|OKX|Bybit|SEC|ETF|链上|巨鲸|爆仓|清算|矿工|挖矿|Strategy|MicroStrategy|Solana|SOL|XRP|山寨币|Web3|DeFi|NFT|RWA|代币|空投|主网|减半|哈希率|质押/ },
  // 宏观/传统资金面（对加密有传导）
  { re: /美联储|降息|加息|利率|CPI|PCE|非农|通胀|缩表|国债|美元指数|纳指|标普|黄金|关税|特朗普|白宫|国会|监管|香港|日本央行|日元|英镑|欧元/ }
];
const NEWS_JUNK = /24小时上涨|24小时下跌|涨幅榜|跌幅榜|奖池|积分活动|交易大赛|AMA|直播预告|报名|空投领取|理财|年化收益|新币上线|上线 ?[A-Za-z0-9]+ ?交易对|充值开放|提现开放/;

function newsScore(text) {
  let sc = 0;
  if (NEWS_RULES[0].re.test(text)) sc += 2;
  if (NEWS_RULES[1].re.test(text)) sc += 1;
  if (/比特币|BTC/.test(text)) sc += 1;
  if (/ETF|美联储|降息|加息|CPI|非农|爆仓|清算|黑客|攻击|监管|SEC/.test(text)) sc += 1;
  if (NEWS_JUNK.test(text)) sc -= 2;
  return sc;
}

function toneOf(text) {
  const pos = (text.match(/上涨|涨|突破|新高|流入|批准|利好|反弹|增持|买入|看涨|拉升|回升|净流入|通过|获批/g) || []).length;
  const neg = (text.match(/下跌|跌|跌破|新低|流出|拒绝|利空|抛售|减持|清算|爆仓|黑客|攻击|亏损|净流出|推迟|调查|处罚|下调/g) || []).length;
  return pos > neg ? 1 : neg > pos ? -1 : 0;
}

function tagOf(text) {
  const tags = [];
  if (/ETF|稳定币|USDT|USDC|资金|流入|流出|融资|美联储|降息|加息|CPI|非农|通胀/.test(text)) tags.push('资金');
  else if (BTC_OR_ETH(text) || /价格|涨|跌|行情|反弹|新高|新低|美元/.test(text)) tags.push('行情');
  if (/链上|巨鲸|转账|钱包|持仓|交易所余额|矿工|挖矿|爆仓|清算|流入|流出/.test(text)) tags.push('链上');
  if (/美联储|降息|加息|CPI|非农|通胀|关税|特朗普|白宫|国会|监管|SEC|纳指|黄金|美元/.test(text)) tags.push('宏观');
  if (!tags.length) tags.push('行情');
  return tags.slice(0, 2);
}
function BTC_OR_ETH(t) { return /比特币|BTC|以太坊|ETH|加密|稳定币/.test(t); }

function drvOf(text) {
  if (/ETF|美联储|降息|加息|CPI|非农|通胀|关税|宏观|纳指|美元|黄金|资金|流入|流出|融资/.test(text)) return ['#1'];
  if (/黑客|攻击|漏洞|安全|量子|钓鱼|盗|泄露|制裁/.test(text)) return ['#2'];
  if (/巨鲸|矿工|挖矿|长期持有|交易所余额|转入|转出|钱包|减持|增持|Strategy|MicroStrategy/.test(text)) return ['#3'];
  return ['#4'];
}

const EN_JUNK = /price prediction|forecast|sponsored|promo|airdrop guide|how to buy|top \d+ |best crypto wallet|casino|gambling/i;
const EN_POS = /\b(rise|rises|rising|gain|gains|soar|soars|surge|surges|rally|rallies|jump|jumps|bullish|approve|approves|approved|inflow|inflows|buy|buys|accumulat\w*|record high|all-time high|partnership|launch\w*|adopt\w*)\b/gi;
const EN_NEG = /\b(fall|falls|falling|drop|drops|plunge|plunges|slump|slumps|crash|crashes|bearish|reject\w*|outflow|outflows|sell|sells|hack|hacked|exploit|breach|liquidat\w*|lawsuit|sue|sues|fine|fined|ban|bans|probe|investigat\w*|warn\w*|delay\w*)\b/gi;

function enScore(text) {
  let sc = 0;
  if (/bitcoin|btc|ethereum|eth|crypto|stablecoin|usdt|usdc|solana|xrp|binance|coinbase|defi|blockchain|digital asset|spot etf/i.test(text)) sc += 2;
  if (/etf|fed|federal reserve|rate cut|rate hike|inflation|cpi|jobs report|treasury|sec\b|regulation|hack|liquidat|whale|exchange/i.test(text)) sc += 1;
  if (/bitcoin|btc/i.test(text)) sc += 1;
  if (EN_JUNK.test(text)) sc -= 2;
  return sc;
}
function enTags(text) {
  const tags = [];
  if (/etf|inflow|outflow|fund|raise|financ|treasury|fed|rate cut|rate hike|cpi|inflation|jobs/i.test(text)) tags.push('资金');
  else if (/bitcoin|btc|ethereum|eth|price|rally|surge|drop|plunge|high|low|market/i.test(text)) tags.push('行情');
  if (/onchain|on-chain|whale|wallet|exchange|miner|liquidat|hack|exploit|transfer/i.test(text)) tags.push('链上');
  if (/fed|rate cut|rate hike|cpi|inflation|jobs|tariff|trump|white house|congress|regulation|sec\b|treasury/i.test(text)) tags.push('宏观');
  if (/hack|exploit|breach|security|quantum|phishing/i.test(text)) tags.push('安全');
  if (!tags.length) tags.push('行情');
  return tags.slice(0, 2);
}
function enDrv(text) {
  if (/etf|fed|rate cut|rate hike|cpi|inflation|jobs|treasury|inflow|outflow|fund|raise|financ/i.test(text)) return ['#1'];
  if (/hack|exploit|breach|security|quantum|phishing/i.test(text)) return ['#2'];
  if (/whale|miner|wallet|exchange|transfer|accumulat|liquidat|long-term|holder/i.test(text)) return ['#3'];
  return ['#4'];
}
function enTone(text) {
  const pos = (text.match(EN_POS) || []).length, neg = (text.match(EN_NEG) || []).length;
  return pos > neg ? 1 : neg > pos ? -1 : 0;
}

const NEWS_FEEDS = [
  { id: 'odaily', url: 'https://rss.odaily.news/rss/newsflash', lang: 'zh', cap: 10, name: 'Odaily 星球日报 · 快讯 RSS（云端自动抓取）' },
  { id: 'panews', url: 'https://www.panewslab.com/zh/rss/newsflash.xml', lang: 'zh', cap: 45, name: 'PANews · 快讯 RSS（云端自动抓取）' },
  { id: 'cointelegraph', url: 'https://cointelegraph.com/rss', lang: 'en', cap: 12, name: 'Cointelegraph · 英文 RSS（云端自动抓取，未翻译）' },
  { id: 'decrypt', url: 'https://decrypt.co/feed', lang: 'en', cap: 12, name: 'Decrypt · 英文 RSS（云端自动抓取，未翻译）' },
  { id: 'theblock', url: 'https://www.theblock.co/rss.xml', lang: 'en', cap: 10, name: 'The Block · 英文 RSS（云端自动抓取，未翻译）' },
  { id: 'utoday', url: 'https://u.today/rss', lang: 'en', cap: 10, name: 'U.Today · 英文 RSS（云端自动抓取，未翻译）' },
  { id: 'blockworks', url: 'https://blockworks.co/feed', lang: 'en', cap: 10, name: 'Blockworks · 英文 RSS（云端自动抓取，未翻译）' },
  { id: 'cryptobriefing', url: 'https://cryptobriefing.com/feed/', lang: 'en', cap: 8, name: 'Crypto Briefing · 英文 RSS（云端自动抓取，未翻译）' },
  { id: 'cryptonews', url: 'https://crypto.news/feed/', lang: 'en', cap: 8, name: 'crypto.news · 英文 RSS（云端自动抓取，未翻译）' },
  { id: 'ambcrypto', url: 'https://ambcrypto.com/feed/', lang: 'en', cap: 8, name: 'AMBCrypto · 英文 RSS（云端自动抓取，未翻译）' },
  { id: 'beincrypto', url: 'https://beincrypto.com/feed/', lang: 'en', cap: 6, name: 'BeInCrypto · 英文 RSS（云端自动抓取，未翻译）' },
  { id: 'coinjournal', url: 'https://coinjournal.net/feed/', lang: 'en', cap: 6, name: 'CoinJournal · 英文 RSS（云端自动抓取，未翻译）' },
  { id: 'bitcoinmagazine', url: 'https://bitcoinmagazine.com/feed', lang: 'en', cap: 6, name: 'Bitcoin Magazine · 英文 RSS（云端自动抓取，未翻译）' },
  { id: 'bitcoincom', url: 'https://news.bitcoin.com/feed/', lang: 'en', cap: 6, name: 'Bitcoin.com · 英文 RSS（云端自动抓取，未翻译）' }
];
const NEWS_FEED_NAME = {};
NEWS_FEEDS.forEach(function (f) { NEWS_FEED_NAME[f.id] = f.name; });
const NEWS_MAX = 80;      // 资讯流上限（50–100 条区间，取 80）
const NEWS_ZH_MAX = 45;   // 中文快讯优先保留上限，其余用英文源补足
const NEWS_MAX_AGE_H = 36; // 只保留最近 36 小时

function newsKey(title) {
  return String(title || '').toLowerCase()
    .replace(/^(odaily星球日报讯|panews\s*\d+月\d+日消息|快讯[:：]?)\s*/, '')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .slice(0, 32);
}

async function parseRssFeed(url, now, lang, notes, tag, cap) {
  try {
    const xml = await getText(url, {}, 9000);
    const items = [];
    const re = /<item>([\s\S]*?)<\/item>/g;
    let m;
    while ((m = re.exec(xml))) {
      const blk = m[1];
      const get = function (tagName) { const x = new RegExp('<' + tagName + '>([\\s\\S]*?)<\\/' + tagName + '>').exec(blk); return x ? x[1] : ''; };
      const title = plain(get('title')).trim();
      let desc = plain(get('description')).trim();
      if (lang === 'zh') desc = desc.replace(/^Odaily星球日报讯\s*/, '').replace(/^Odaily 星球日报讯\s*/, '').replace(/^PANews\s*\d+月\d+日消息[，,]?\s*/, '');
      const pub = Date.parse(get('pubDate'));
      if (!title || !isFinite(pub)) continue;
      if (now - pub > NEWS_MAX_AGE_H * 3600e3 || pub - now > 10 * 60000) continue;
      const text = title + ' ' + desc;
      const sc = lang === 'zh' ? newsScore(text) : enScore(text);
      if (sc < 2) continue;
      const tz = shanghai(pub);
      items.push({ pub: pub, sc: sc, title: title, desc: desc, t: tz.md + ' ' + tz.hh + ':' + tz.mm, text: text, lang: lang, feed: tag });
    }
    if (!items.length) { notes.push(tag + ':0'); return []; }
    items.sort(function (a, b) { return b.pub - a.pub; });
    notes.push(tag + ':' + items.length);
    return items.slice(0, cap || 30);
  } catch (e) { notes.push(tag + ':ERR ' + (e && e.message || e)); return []; }
}

async function fetchNews(now, z, notes) {
  try {
    const lists = await Promise.all(NEWS_FEEDS.map(function (fd) {
      return parseRssFeed(fd.url, now, fd.lang, notes, fd.id, fd.cap);
    }));
    const zh = [], byFeed = {};
    lists.forEach(function (items, i) {
      const fd = NEWS_FEEDS[i];
      items.forEach(function (x) { x.feed = fd.id; x.lang = fd.lang; if (fd.lang === 'zh') zh.push(x); else (byFeed[fd.id] = byFeed[fd.id] || []).push(x); });
    });
    zh.sort(function (a, b) { return b.pub - a.pub; });
    // 英文源按轮询交错合并，避免单一来源占满列表
    const en = [];
    let round = 0, more = true;
    while (more) {
      more = false;
      NEWS_FEEDS.forEach(function (fd) {
        if (fd.lang !== 'en') return;
        const arr = byFeed[fd.id];
        if (arr && arr[round]) { en.push(arr[round]); more = true; }
      });
      round++;
    }
    const seen = {};
    function pick(arr, limit) {
      const out = [];
      for (let i = 0; i < arr.length && out.length < limit; i++) {
        const x = arr[i], k = newsKey(x.title);
        if (!k || seen[k]) continue;
        seen[k] = 1; out.push(x);
      }
      return out;
    }
    const picked = pick(zh, Math.min(NEWS_ZH_MAX, NEWS_MAX));
    if (picked.length < NEWS_MAX) {
      pick(en, NEWS_MAX - picked.length).forEach(function (x) { picked.push(x); });
    }
    if (!picked.length) { notes.push('news:0'); return null; }
    picked.sort(function (a, b) { return b.pub - a.pub; });
    const out = picked.map(function (x, i) {
      let h = x.title;
      if (x.desc && x.desc !== x.title) {
        const d = x.desc.length > 150 ? x.desc.slice(0, 150) + '…' : x.desc;
        h = x.title + ' — ' + d;
      }
      const zhItem = x.lang === 'zh';
      return {
        id: 'd' + (i + 1),
        t: x.t,
        src: NEWS_FEED_NAME[x.feed] || (zhItem ? '中文 RSS（云端自动抓取）' : '英文 RSS（云端自动抓取，未翻译）'),
        h: h,
        tags: zhItem ? tagOf(x.text) : enTags(x.text),
        drv: zhItem ? drvOf(x.text) : enDrv(x.text),
        tone: zhItem ? toneOf(x.text) : enTone(x.text),
        ai: zhItem
          ? '云端快讯自动抓取，仅保留标题与事实摘要，未附模型研判；机构观点见云端纪要。'
          : '云端英文快讯自动抓取（保留原文未翻译），仅保留标题与摘要，未附模型研判；机构观点见云端纪要。'
      };
    });
    notes.push('news:' + out.length + ' zh:' + picked.filter(function (x) { return x.lang === 'zh'; }).length + ' en:' + picked.filter(function (x) { return x.lang === 'en'; }).length);
    return out;
  } catch (e) { notes.push('news:ERR ' + (e && e.message || e)); return null; }
}

/* ==================================================================
   云端实时接口（供 Pages Function /api/live 调用）
   只用 Cloudflare 边缘可直连的公开源：Gate 现货/永续 → Bybit → HTX → Alternative.me
================================================================== */

const TF_GATE_SPOT = { '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1h', '4h': '4h', '1d': '1d', '1w': '7d' };
const TF_BYBIT = { '1m': '1', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D', '1w': 'W' };
const TF_HTX = { '1m': '1min', '5m': '5min', '15m': '15min', '1h': '60min', '4h': '4hour', '1d': '1day', '1w': '1week' };
const BY_CODE = {};
TICKERS.forEach(function (t) { BY_CODE[t[0]] = t; });
function tk(pair) { return BY_CODE[String(pair || 'BTC').toUpperCase()] || TICKERS[0]; }
function toNum(v) { const x = parseFloat(v); return isNum(x) ? x : null; }
function cleanPair(p) { return String(p || 'BTC').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8) || 'BTC'; }

function calcAtr(k, n) {
  if (!Array.isArray(k) || k.length < 3) return null;
  const tr = [], start = Math.max(1, k.length - (n || 14));
  for (let i = start; i < k.length; i++) {
    const c = k[i], p = k[i - 1].c;
    if (!isNum(c.h) || !isNum(c.l) || !isNum(p)) continue;
    tr.push(Math.max(c.h - c.l, Math.abs(c.h - p), Math.abs(c.l - p)));
  }
  return tr.length ? tr.reduce(function (a, b) { return a + b; }, 0) / tr.length : null;
}

export async function liveKlines(pair, tf, limit) {
  const t = tk(pair), n = Math.max(2, Math.min(500, parseInt(limit, 10) || 120)), key = TF_GATE_SPOT[tf] ? tf : '15m';
  try {
    const arr = await getJSON('https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=' + t[3] + '&interval=' + TF_GATE_SPOT[key] + '&limit=' + n, {}, 8000);
    if (Array.isArray(arr) && arr.length) {
      const data = arr.map(function (r) { return { t: +r[0] * 1000, o: toNum(r[5]), h: toNum(r[3]), l: toNum(r[4]), c: toNum(r[2]), v: toNum(r[6]) }; })
        .filter(function (x) { return isNum(x.t) && isNum(x.o) && isNum(x.h) && isNum(x.l) && isNum(x.c); })
        .sort(function (a, b) { return a.t - b.t; });
      if (data.length) return { src: 'Gate 现货 · 云端', data: data };
    }
  } catch (e) { /* next */ }
  try {
    const j = await getJSON('https://api.bybit.com/v5/market/kline?category=spot&symbol=' + t[1] + '&interval=' + TF_BYBIT[key] + '&limit=' + n, {}, 8000);
    const list = j && j.retCode === 0 && j.result && j.result.list;
    if (Array.isArray(list) && list.length) {
      const data = list.map(function (r) { return { t: +r[0], o: toNum(r[1]), h: toNum(r[2]), l: toNum(r[3]), c: toNum(r[4]), v: toNum(r[5]) }; })
        .filter(function (x) { return isNum(x.t) && isNum(x.o) && isNum(x.h) && isNum(x.l) && isNum(x.c); })
        .sort(function (a, b) { return a.t - b.t; });
      if (data.length) return { src: 'Bybit 现货 · 云端', data: data };
    }
  } catch (e) { /* next */ }
  try {
    const j = await getJSON('https://api.huobi.pro/market/history/kline?symbol=' + t[1].toLowerCase() + '&period=' + TF_HTX[key] + '&size=' + n, {}, 8000);
    const list = j && j.status === 'ok' && j.data;
    if (Array.isArray(list) && list.length) {
      const data = list.map(function (r) { return { t: +r.id * 1000, o: toNum(r.open), h: toNum(r.high), l: toNum(r.low), c: toNum(r.close), v: toNum(r.amount) }; })
        .filter(function (x) { return isNum(x.t) && isNum(x.o) && isNum(x.h) && isNum(x.l) && isNum(x.c); })
        .sort(function (a, b) { return a.t - b.t; });
      if (data.length) return { src: 'HTX 现货 · 云端', data: data };
    }
  } catch (e) { /* next */ }
  throw new Error('klines unavailable');
}

export async function liveTicker(pair) {
  const t = tk(pair);
  try {
    const arr = await getJSON('https://api.gateio.ws/api/v4/spot/tickers?currency_pair=' + t[3], {}, 8000);
    const q = Array.isArray(arr) ? arr[0] : arr, p = q && toNum(q.last);
    if (isNum(p) && p > 0) {
      return { src: 'Gate 现货 · 云端', data: { p: p, chg: toNum(q.change_percentage), hi: toNum(q.high_24h), lo: toNum(q.low_24h), vol: toNum(q.base_volume), qvol: toNum(q.quote_volume), vwap: null } };
    }
  } catch (e) { /* next */ }
  try {
    const j = await getJSON('https://api.bybit.com/v5/market/tickers?category=spot&symbol=' + t[1], {}, 8000);
    const q = j && j.retCode === 0 && j.result && j.result.list && j.result.list[0], p = q && toNum(q.lastPrice);
    if (isNum(p) && p > 0) {
      const pc = toNum(q.price24hPcnt);
      return { src: 'Bybit 现货 · 云端', data: { p: p, chg: pc !== null ? r2(pc * 100) : null, hi: toNum(q.highPrice24h), lo: toNum(q.lowPrice24h), vol: toNum(q.volume24h), qvol: toNum(q.turnover24h), vwap: null } };
    }
  } catch (e) { /* next */ }
  try {
    const j = await getJSON('https://api.huobi.pro/market/detail/merged?symbol=' + t[1].toLowerCase(), {}, 8000);
    const q = j && j.status === 'ok' && j.tick, p = q && toNum(q.close), o = q && toNum(q.open);
    if (isNum(p) && p > 0) {
      return { src: 'HTX 现货 · 云端', data: { p: p, chg: isNum(o) && o > 0 ? r2((p / o - 1) * 100) : null, hi: toNum(q.high), lo: toNum(q.low), vol: toNum(q.vol), qvol: toNum(q.amount), vwap: null } };
    }
  } catch (e) { /* next */ }
  throw new Error('ticker unavailable');
}

export async function liveQuotes() {
  const out = {};
  const missing = function () { return TICKERS.filter(function (t) { return !out[t[0]]; }); };
  try {
    const arr = await getJSON('https://api.gateio.ws/api/v4/spot/tickers', {}, 9000);
    if (Array.isArray(arr)) {
      const map = {};
      arr.forEach(function (r) { map[r.currency_pair] = r; });
      TICKERS.forEach(function (t) {
        const q = map[t[3]], p = q && toNum(q.last);
        if (isNum(p) && p > 0) out[t[0]] = { p: p, chg: toNum(q.change_percentage) };
      });
    }
  } catch (e) { /* next */ }
  await Promise.all(missing().map(async function (t) {
    try {
      const j = await getJSON('https://api.huobi.pro/market/detail/merged?symbol=' + t[1].toLowerCase(), {}, 7000);
      const q = j && j.status === 'ok' && j.tick, p = q && toNum(q.close), o = q && toNum(q.open);
      if (isNum(p) && p > 0) out[t[0]] = { p: p, chg: isNum(o) && o > 0 ? r2((p / o - 1) * 100) : 0 };
    } catch (e) { /* skip */ }
  }));
  await Promise.all(missing().map(async function (t) {
    try {
      const j = await getJSON('https://api.bybit.com/v5/market/tickers?category=spot&symbol=' + t[1], {}, 7000);
      const q = j && j.retCode === 0 && j.result && j.result.list && j.result.list[0], p = q && toNum(q.lastPrice);
      if (isNum(p) && p > 0) {
        const pc = toNum(q.price24hPcnt);
        out[t[0]] = { p: p, chg: pc !== null ? r2(pc * 100) : 0 };
      }
    } catch (e) { /* skip */ }
  }));
  if (Object.keys(out).length < 5) throw new Error('quotes unavailable');
  return { src: 'Gate/HTX/Bybit 现货 · 云端', data: out };
}

export async function livePerp(pair) {
  const t = tk(pair);
  try {
    const c = await getJSON('https://api.gateio.ws/api/v4/futures/usdt/contracts/' + t[3], {}, 8000);
    if (c && toNum(c.mark_price) !== null) {
      return { src: 'Gate 永续 · 云端', data: { mark: toNum(c.mark_price), index: toNum(c.index_price), funding: toNum(c.funding_rate), nextFunding: c.funding_next_apply ? +c.funding_next_apply * 1000 : null, interest: null } };
    }
  } catch (e) { /* next */ }
  try {
    const j = await getJSON('https://api.bybit.com/v5/market/tickers?category=linear&symbol=' + t[1], {}, 8000);
    const q = j && j.retCode === 0 && j.result && j.result.list && j.result.list[0];
    if (q && toNum(q.markPrice) !== null) {
      return { src: 'Bybit 永续 · 云端', data: { mark: toNum(q.markPrice), index: toNum(q.indexPrice), funding: toNum(q.fundingRate), nextFunding: toNum(q.nextFundingTime), interest: null } };
    }
  } catch (e) { /* next */ }
  throw new Error('perp unavailable');
}

async function gateStats(pair, period, limit) {
  const t = tk(pair), per = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'].indexOf(period) >= 0 ? period : '1h';
  const n = Math.max(2, Math.min(200, parseInt(limit, 10) || 24));
  const arr = await getJSON('https://api.gateio.ws/api/v4/futures/usdt/contract_stats?contract=' + t[3] + '&interval=' + per + '&limit=' + n, {}, 8000);
  if (!Array.isArray(arr) || !arr.length) throw new Error('stats empty');
  return arr.map(function (x) {
    const lsr = toNum(x.lsr_account);
    return {
      t: +x.time * 1000,
      oi: toNum(x.open_interest), usd: toNum(x.open_interest_usd),
      ratioAccount: lsr, longPct: isNum(lsr) && lsr > 0 ? lsr / (1 + lsr) : null,
      taker: toNum(x.lsr_taker), buy: toNum(x.long_taker_size), sell: toNum(x.short_taker_size),
      longLiq: toNum(x.long_liq_usd), shortLiq: toNum(x.short_liq_usd),
      mark: toNum(x.mark_price), lastFunding: toNum(x.last_funding_rate)
    };
  }).sort(function (a, b) { return a.t - b.t; });
}

export async function liveOpenInterest(pair) {
  const t = tk(pair);
  try {
    const j = await getJSON('https://api.bybit.com/v5/market/tickers?category=linear&symbol=' + t[1], {}, 8000);
    const q = j && j.retCode === 0 && j.result && j.result.list && j.result.list[0];
    const oi = q && toNum(q.openInterest);
    if (isNum(oi) && oi > 0) {
      return { src: 'Bybit 永续 · 云端', data: { oi: oi, unit: t[0], usd: toNum(q.openInterestValue) } };
    }
  } catch (e) { /* next */ }
  const st = await gateStats(pair, '1h', 2), last = st[st.length - 1];
  const c = await getJSON('https://api.gateio.ws/api/v4/futures/usdt/contracts/' + t[3], {}, 8000);
  const mult = toNum(c && c.quanto_multiplier) || 1;
  if (isNum(last.oi) && last.oi > 0) {
    return { src: 'Gate 永续 · 云端', data: { oi: last.oi * mult, unit: t[0], usd: last.usd } };
  }
  throw new Error('oi unavailable');
}

export async function liveFundingHistory(pair, limit) {
  const t = tk(pair), n = Math.max(2, Math.min(200, parseInt(limit, 10) || 24));
  try {
    const arr = await getJSON('https://api.gateio.ws/api/v4/futures/usdt/funding_rate?contract=' + t[3] + '&limit=' + n, {}, 8000);
    if (Array.isArray(arr) && arr.length) {
      const data = arr.map(function (d) { return { t: +d.t * 1000, r: toNum(d.r) }; }).filter(function (x) { return isNum(x.t) && isNum(x.r); }).sort(function (a, b) { return a.t - b.t; });
      if (data.length) return { src: 'Gate 永续 · 云端', data: data };
    }
  } catch (e) { /* next */ }
  try {
    const j = await getJSON('https://api.bybit.com/v5/market/funding/history?category=linear&symbol=' + t[1] + '&limit=' + n, {}, 8000);
    const list = j && j.retCode === 0 && j.result && j.result.list;
    if (Array.isArray(list) && list.length) {
      const data = list.map(function (d) { return { t: +d.fundingRateTimestamp, r: toNum(d.fundingRate) }; }).filter(function (x) { return isNum(x.t) && isNum(x.r); }).sort(function (a, b) { return a.t - b.t; });
      if (data.length) return { src: 'Bybit 永续 · 云端', data: data };
    }
  } catch (e) { /* next */ }
  throw new Error('funding history unavailable');
}

export async function liveLongShort(pair, period, limit) {
  const t = tk(pair);
  try {
    const st = await gateStats(pair, period, limit);
    const data = st.filter(function (x) { return isNum(x.ratioAccount) && x.ratioAccount > 0; })
      .map(function (x) { return { t: x.t, long: x.longPct, short: x.longPct !== null ? 1 - x.longPct : null, ratio: x.ratioAccount }; });
    if (data.length) return { src: 'Gate 永续 · 云端', data: data };
  } catch (e) { /* next */ }
  try {
    const j = await getJSON('https://api.bybit.com/v5/market/account-ratio?category=linear&symbol=' + t[1] + '&period=' + (period || '1h') + '&limit=' + (parseInt(limit, 10) || 24), {}, 8000);
    const list = j && j.retCode === 0 && j.result && j.result.list;
    if (Array.isArray(list) && list.length) {
      const data = list.map(function (d) {
        const b = toNum(d.buyRatio), s = toNum(d.sellRatio);
        return { t: +d.timestamp, long: b, short: s, ratio: s > 0 ? b / s : null };
      }).filter(function (x) { return isNum(x.t) && isNum(x.ratio); }).sort(function (a, b) { return a.t - b.t; });
      if (data.length) return { src: 'Bybit 永续 · 云端', data: data };
    }
  } catch (e) { /* next */ }
  throw new Error('long/short unavailable');
}

export async function liveOiHistory(pair, period, limit) {
  const t = tk(pair);
  try {
    const st = await gateStats(pair, period, limit);
    const data = st.filter(function (x) { return isNum(x.usd) || isNum(x.oi); }).map(function (x) { return { t: x.t, oi: x.oi, usd: x.usd }; });
    if (data.length) return { src: 'Gate 永续 · 云端', data: data };
  } catch (e) { /* next */ }
  try {
    const j = await getJSON('https://api.bybit.com/v5/market/open-interest?category=linear&symbol=' + t[1] + '&intervalTime=' + (period || '1h') + '&limit=' + (parseInt(limit, 10) || 24), {}, 8000);
    const list = j && j.retCode === 0 && j.result && j.result.list;
    if (Array.isArray(list) && list.length) {
      const data = list.map(function (d) { return { t: +d.timestamp, oi: toNum(d.openInterest), usd: null }; }).filter(function (x) { return isNum(x.t) && isNum(x.oi); }).sort(function (a, b) { return a.t - b.t; });
      if (data.length) return { src: 'Bybit 永续 · 云端', data: data };
    }
  } catch (e) { /* next */ }
  throw new Error('oi history unavailable');
}

export async function liveTakerRatio(pair, period, limit) {
  try {
    const st = await gateStats(pair, period, limit);
    const data = st.filter(function (x) { return isNum(x.taker); }).map(function (x) { return { t: x.t, ratio: x.taker, buy: x.buy, sell: x.sell }; });
    if (data.length) return { src: 'Gate 永续 · 云端', data: data };
  } catch (e) { /* next */ }
  throw new Error('taker ratio unavailable');
}

export async function liveFearGreed(limit) {
  const n = Math.max(2, Math.min(60, parseInt(limit, 10) || 30));
  const j = await getJSON('https://api.alternative.me/fng/?limit=' + n, {}, 8000);
  const a = j && j.data;
  if (!Array.isArray(a) || !a.length) throw new Error('fng unavailable');
  const data = a.map(function (d) { return { t: +d.timestamp * 1000, v: toNum(d.value), cls: d.value_classification }; }).filter(function (x) { return isNum(x.t) && isNum(x.v); });
  if (!data.length) throw new Error('fng empty');
  return { src: 'Alternative.me · 云端', data: data };
}

export async function liveDeriv(pair, period, limit) {
  const p = cleanPair(pair), pd = period || '1h', n = parseInt(limit, 10) || 24;
  const jobs = {
    pp: function () { return livePerp(p); },
    oi: function () { return liveOpenInterest(p); },
    fh: function () { return liveFundingHistory(p, n); },
    ls: function () { return liveLongShort(p, pd, n); },
    oih: function () { return liveOiHistory(p, pd, n); },
    tkr: function () { return liveTakerRatio(p, pd, n); }
  };
  const keys = Object.keys(jobs), out = {};
  await Promise.all(keys.map(async function (k) {
    try { const r = await jobs[k](); out[k] = { ok: true, src: r.src, data: r.data }; }
    catch (e) { out[k] = { ok: false, err: String((e && e.message) || e) }; }
  }));
  return out;
}

function fngZhOf(clsEn, v) {
  const map = { 'Extreme Fear': '极度恐惧', 'Fear': '恐惧', 'Neutral': '中性', 'Greed': '贪婪', 'Extreme Greed': '极度贪婪' };
  if (clsEn && map[clsEn]) return map[clsEn];
  if (v <= 24) return '极度恐惧';
  if (v <= 45) return '恐惧';
  if (v <= 55) return '中性';
  if (v <= 75) return '贪婪';
  return '极度贪婪';
}

export async function livePanic(pair) {
  const p = cleanPair(pair), t = tk(p);
  const [stats, contract, fngRaw, tkRes, kRes] = await Promise.all([
    gateStats(p, '1h', 25).catch(function () { return null; }),
    getJSON('https://api.gateio.ws/api/v4/futures/usdt/contracts/' + t[3], {}, 8000).catch(function () { return null; }),
    getJSON('https://api.alternative.me/fng/?limit=2', {}, 8000).catch(function () { return null; }),
    liveTicker(p).catch(function () { return null; }),
    liveKlines(p, '1d', 30).catch(function () { return null; })
  ]);
  if (!stats || !stats.length) throw new Error('panic stats unavailable');
  const last = stats[stats.length - 1];
  const win = stats.filter(function (x) { return x.t > last.t - 25 * 3600e3; });
  const liqLong = win.reduce(function (s, x) { return s + (isNum(x.longLiq) ? x.longLiq : 0); }, 0);
  const liqShort = win.reduce(function (s, x) { return s + (isNum(x.shortLiq) ? x.shortLiq : 0); }, 0);
  const liqTotal = liqLong + liqShort;
  const oiStart = win.length > 1 ? win[0].usd : null;
  const mult = contract ? (toNum(contract.quanto_multiplier) || null) : null;
  const fund = contract ? toNum(contract.funding_rate) : null;
  const fundRate = fund !== null ? fund : last.lastFunding;
  const fg = fngRaw && fngRaw.data && fngRaw.data[0];
  const fgV = fg ? parseInt(fg.value, 10) : null;
  const fgPrev = fngRaw && fngRaw.data && fngRaw.data[1] ? parseInt(fngRaw.data[1].value, 10) : null;
  const atr = kRes ? calcAtr(kRes.data, 14) : null;
  const price = tkRes ? tkRes.data.p : (isNum(last.mark) ? last.mark : null);
  return {
    src: 'Gate 永续统计 + Alternative.me · 云端',
    at: Date.now(),
    data: {
      pair: p,
      price: price,
      chg: tkRes ? tkRes.data.chg : null,
      hi: tkRes ? tkRes.data.hi : null,
      lo: tkRes ? tkRes.data.lo : null,
      qvol: tkRes ? tkRes.data.qvol : null,
      fearGreed: isNum(fgV) ? { v: fgV, cls: fngZhOf(fg.value_classification, fgV), clsEn: fg.value_classification, diff: isNum(fgPrev) ? fgV - fgPrev : null } : null,
      funding: isNum(fundRate) ? { rate: fundRate, pct: fundRate * 100, ann: fundRate * 3 * 365 * 100, nextFunding: contract && contract.funding_next_apply ? +contract.funding_next_apply * 1000 : null } : null,
      oi: { usd: last.usd, coins: isNum(last.oi) && mult ? last.oi * mult : null, chg24h: isNum(oiStart) && oiStart > 0 ? (last.usd / oiStart - 1) * 100 : null },
      ls: isNum(last.ratioAccount) && last.ratioAccount > 0 ? { ratio: last.ratioAccount, longPct: (last.longPct || 0) * 100, shortPct: (1 - (last.longPct || 0)) * 100 } : null,
      taker: isNum(last.taker) ? { ratio: last.taker, buy: last.buy, sell: last.sell } : null,
      liq24h: { totalUsd: liqTotal, longUsd: liqLong, shortUsd: liqShort, longPct: liqTotal > 0 ? liqLong / liqTotal * 100 : null },
      atr: isNum(atr) ? { abs: atr, pct: isNum(price) && price > 0 ? atr / price * 100 : null } : null
    }
  };
}

/* ---------------- 空投数据（活跃空投列表 + 空投相关资讯） ---------------- */

const AIRDROP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

function isoDay(ms) {
  if (!isNum(ms)) return null;
  const d = new Date(ms + 8 * 3600e3);
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
}

function parseVillageHtml(html) {
  const re = /<script>self\.__next_f\.push\((\[[\s\S]*?\])\)<\/script>/g;
  let m, payload = '';
  while ((m = re.exec(html))) {
    try {
      const arr = JSON.parse(m[1]);
      if (arr && typeof arr[1] === 'string') payload += arr[1];
    } catch (e) { /* 跳过无法解析的片段 */ }
  }
  const key = '"initialAirdrops":';
  const at = payload.indexOf(key);
  if (at < 0) throw new Error('no initialAirdrops');
  const start = payload.indexOf('[', at + key.length - 1);
  if (start < 0) throw new Error('no array');
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let k = start; k < payload.length; k++) {
    const c = payload[k];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) { end = k; break; } }
  }
  if (end < 0) throw new Error('array unclosed');
  return JSON.parse(payload.slice(start, end + 1));
}

/** AirdropVillage：活跃列表（/airdrops）+ 编辑精选（/airdrops/top-picks），解析 Next.js RSC 载荷 */
async function fetchAirdropVillage(notes) {
  const urls = [
    ['https://www.airdropvillage.io/airdrops', false],
    ['https://www.airdropvillage.io/airdrops/top-picks', true]
  ];
  const res = await Promise.all(urls.map(async function (u) {
    try {
      const html = await getText(u[0], { headers: { 'user-agent': AIRDROP_UA, accept: 'text/html,application/xhtml+xml' } }, 12000);
      return { arr: parseVillageHtml(html), pick: u[1] };
    } catch (e) {
      notes.push('village' + (u[1] ? '-picks' : '') + ':ERR ' + ((e && e.message) || e));
      return null;
    }
  }));
  const diffMap = { easy: '简单', medium: '中等', hard: '困难' };
  const seen = {}, out = [];
  res.forEach(function (r) {
    if (!r) return;
    const arr = Array.isArray(r.arr) ? r.arr : [];
    arr.forEach(function (x) {
      if (!x || !x.name || !x.slug) return;
      const key = String(x.slug);
      if (seen[key]) return;
      seen[key] = 1;
      const endMs = Date.parse(x.endDate || '');
      out.push({
        name: String(x.name).slice(0, 80),
        slug: key,
        url: 'https://www.airdropvillage.io/airdrops/' + encodeURIComponent(key),
        difficulty: diffMap[x.difficulty] || '',
        status: x.status === 'active' ? '进行中' : (x.status === 'upcoming' ? '即将开始' : String(x.status || '')),
        rating: isNum(x.rating) ? Math.round(x.rating * 10) / 10 : null,
        hot: !!x.isHottest,
        pick: !!r.pick,
        end: isFinite(endMs) ? isoDay(endMs) : null,
        src: 'AirdropVillage',
        kind: 'live'
      });
    });
  });
  notes.push('village:' + out.length);
  return out.slice(0, 36);
}

function fmtTvlShort(v) {
  if (!isNum(v) || v <= 0) return 'TVL —';
  if (v >= 1e9) return 'TVL $' + (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return 'TVL $' + (v / 1e6).toFixed(1) + 'M';
  return 'TVL $' + Math.round(v / 1e3) + 'K';
}

/** DeFiLlama：无代币 DeFi 协议（潜在空投）。主路读 /airdrops 精选页，API 兜底 */
const LLAMA_EXCL_CAT = /^(CEX|Bridge|Canonical Bridge|Wrapped|Stablecoin|Liquid Staking|Token Locker|Yield Aggregator)$/i;
function shapeLlama(x) {
  const nm = String(x.name);
  const chains = Array.isArray(x.chains) ? x.chains : [];
  return {
    name: nm.slice(0, 80),
    slug: 'llama:' + nm.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    url: /^https?:/.test(x.url || '') ? x.url : 'https://defillama.com/protocol/' + encodeURIComponent(nm.toLowerCase().replace(/\s+/g, '-')),
    sourceUrl: 'https://defillama.com/airdrops',
    difficulty: '',
    status: '潜在空投',
    rating: null,
    hot: false,
    pick: false,
    end: null,
    src: 'DeFiLlama',
    kind: 'potential',
    tvl: isNum(x.tvl) ? x.tvl : 0,
    tvlText: fmtTvlShort(x.tvl),
    category: String(x.category || 'DeFi').slice(0, 30),
    chains: chains.slice(0, 3)
  };
}
async function fetchDefiLlama(notes) {
  try {
    const html = await getText('https://defillama.com/airdrops', { headers: { 'user-agent': AIRDROP_UA, accept: 'text/html,application/xhtml+xml' } }, 14000);
    const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
    if (!m) throw new Error('no __NEXT_DATA__');
    const arr = JSON.parse(m[1]).props.pageProps.protocols;
    if (!Array.isArray(arr)) throw new Error('no protocols');
    const out = arr.filter(function (x) { return x && x.name && x.symbol === '-'; })
      .sort(function (a, b) { return (b.tvl || 0) - (a.tvl || 0); })
      .slice(0, 24).map(shapeLlama);
    notes.push('llama-page:' + out.length);
    return out;
  } catch (e1) {
    notes.push('llama-page:ERR ' + ((e1 && e1.message) || e1));
  }
  try {
    const arr = await getJSON('https://api.llama.fi/protocols', {}, 16000);
    if (!Array.isArray(arr)) throw new Error('no protocols');
    const cut = Date.now() / 1000 - 180 * 86400;
    const out = arr.filter(function (x) {
      return x && x.name && x.symbol === '-' && (x.tvl || 0) > 1e6 &&
        (x.listedAt || 0) > cut && !LLAMA_EXCL_CAT.test(x.category || '');
    }).sort(function (a, b) { return (b.tvl || 0) - (a.tvl || 0); })
      .slice(0, 24).map(shapeLlama);
    notes.push('llama-api:' + out.length);
    return out;
  } catch (e2) {
    notes.push('llama-api:ERR ' + ((e2 && e2.message) || e2));
    return [];
  }
}

/** ICO Drops：活跃代币销售/激励活动 + 即将 TGE 日历（CryptoRank upcoming-ico 的免密钥同类替代） */
function parseIcoDropsRows(html) {
  const chunks = String(html || '').split('<li class="Tbl-Row Tbl-Row--usual"').slice(1);
  return chunks.map(function (chunk) {
    const row = chunk.split('<li class="Tbl-Row')[0];
    const nm = /<p class="Cll-Project__name[^>]*>([\s\S]*?)<\/p>/.exec(row);
    const tk = /<p class="Cll-Project__ticker">([\s\S]*?)<\/p>/.exec(row);
    const lk = /<a class="Cll-Project__link" href="([^"]+)"/.exec(row);
    const name = nm ? plain(nm[1]) : '';
    if (!name) return null;
    const cell = function (key) {
      const re = new RegExp('Tbl-Row__item--' + key + '">([\\s\\S]*?)(?=<div class="Tbl-Row__item|$)');
      const m = re.exec(row);
      if (!m) return '';
      // 仅取标签之间的纯文本，避开 Alpine.js x-data/x-bind 表达式里的 < > 符号
      const parts = [];
      const rx = />([^<>]*)</g;
      let q;
      while ((q = rx.exec(m[1]))) {
        const t = decodeEnt(q[1]).replace(/&nbsp/g, ' ').replace(/&[a-z]+/gi, ' ').replace(/\s+/g, ' ').trim();
        if (!t || /[{};=<>]/.test(t) || /^(?:—|--|––)$/.test(t)) continue;
        if (parts.indexOf(t) < 0) parts.push(t);
      }
      return parts.join(' ').replace(/\s+\+\d+$/, '').trim();
    };
    const tooltips = function (key) {
      const re = new RegExp('Tbl-Row__item--' + key + '">([\\s\\S]*?)(?=<div class="Tbl-Row__item|$)');
      const m = re.exec(row);
      return m ? Array.from(m[1].matchAll(/data-tooltip-text="([^"]+)"/g))
        .map(function (q) { return decodeEnt(q[1]); })
        .filter(function (x, i, a) {
          return x && a.indexOf(x) === i && !/^(Calculated|More Details|The token is traded on the market)$/i.test(x);
        }) : [];
    };
    const investors = tooltips('investors');
    const chains = tooltips('ecosystem');
    const slug = lk ? lk[1].replace(/^\/+|\/+$/g, '') : '';
    return {
      name: name.slice(0, 80),
      ticker: tk ? plain(tk[1]).slice(0, 20) : '',
      url: /^https?:/.test(lk ? lk[1] : '') ? lk[1] : 'https://icodrops.com/' + encodeURIComponent(slug),
      sourceUrl: 'https://icodrops.com/category/upcoming-ico/',
      round: cell('round').slice(0, 60),
      raised: cell('raised').slice(0, 30),
      preValuation: cell('pre-valuation').slice(0, 30),
      category: cell('categories').slice(0, 40),
      date: cell('date').slice(0, 30),
      tvl: cell('tvl').slice(0, 30),
      days: cell('since-start').slice(0, 20),
      tge: cell('tge').slice(0, 30),
      investments: cell('investments').slice(0, 30),
      investors: investors.slice(0, 4),
      chains: chains.slice(0, 3),
      src: 'ICO Drops'
    };
  }).filter(Boolean);
}

async function fetchIcoDrops(notes) {
  const H = { 'user-agent': AIRDROP_UA, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };
  const urls = [
    ['active', 'https://icodrops.com/category/active-ico/'],
    ['ico', 'https://icodrops.com/category/upcoming-ico/']
  ];
  const res = await Promise.all(urls.map(async function (pair) {
    try {
      const html = await getText(pair[1], { headers: H }, 15000);
      const rows = parseIcoDropsRows(html);
      notes.push('icodrops-' + pair[0] + ':' + rows.length);
      return { key: pair[0], rows: rows };
    } catch (e) {
      notes.push('icodrops-' + pair[0] + ':ERR ' + ((e && e.message) || e));
      return { key: pair[0], rows: [] };
    }
  }));
  const out = { active: [], ico: [] };
  res.forEach(function (r) {
    const srcUrl = r.key === 'ico' ? 'https://icodrops.com/category/upcoming-ico/' : 'https://icodrops.com/category/active-ico/';
    out[r.key] = r.rows.slice(0, 30).map(function (x) {
      x.sourceUrl = srcUrl;
      return x;
    });
  });
  return out;
}

const AIRDROP_TITLE_KW = /空投|airdrop|白名单|whitelist|测试网|testnet|TGE|token generation|积分|points|claim|eligibility/i;
// 资讯只保留近 30 天内的内容，总量控制在 14 条以内（页面资讯区为窄栏）
const AIRDROP_NEWS_DAYS = 30;
const AIRDROP_NEWS_MAX = 14;
const AIRDROP_FEEDS = [
  { id: 'panews', name: 'PANews', url: 'https://www.panewslab.com/zh/rss/newsflash.xml', lang: 'zh', cap: 5, days: AIRDROP_NEWS_DAYS, filter: true, kind: '快讯' },
  { id: 'odaily', name: 'Odaily 星球日报', url: 'https://rss.odaily.news/rss/newsflash', lang: 'zh', cap: 3, days: AIRDROP_NEWS_DAYS, filter: true, kind: '快讯' },
  { id: 'cryptonews', name: 'crypto.news · Airdrop', url: 'https://crypto.news/tag/airdrop/feed/', lang: 'en', cap: 4, days: AIRDROP_NEWS_DAYS, filter: false, kind: '指南' },
  { id: 'airdropsio', name: 'Airdrops.io', url: 'https://airdrops.io/feed/', lang: 'en', cap: 3, days: AIRDROP_NEWS_DAYS, filter: false, kind: '指南' },
  { id: 'airdropalert', name: 'AirdropAlert', url: 'https://airdropalert.com/feed/', lang: 'en', cap: 3, days: AIRDROP_NEWS_DAYS, filter: true, titleOnly: true, kind: '指南' },
  { id: 'gnews_zh', name: 'Google News · 中文空投', url: 'https://news.google.com/rss/search?q=%E5%8A%A0%E5%AF%86%E7%A9%BA%E6%8A%95+when:30d&hl=zh-CN&gl=CN&ceid=CN:zh-Hans', lang: 'zh', cap: 4, days: AIRDROP_NEWS_DAYS, filter: true, kind: '快讯', google: true,
    whitelist: ['PANews', 'ForesightNews', 'Odaily', '深潮TechFlow', 'BlockBeats', '链捕手', '巴比特', '金色财经', '吴说区块链', 'Cointelegraph', 'The Block', 'CryptoRank', 'TradingView', 'Decrypt', 'CoinDesk'] },
  { id: 'gnews_en', name: 'Google News · 英文空投', url: 'https://news.google.com/rss/search?q=crypto+airdrop+when:30d&hl=en-US&gl=US&ceid=US:en', lang: 'en', cap: 4, days: AIRDROP_NEWS_DAYS, filter: true, kind: '快讯', google: true,
    whitelist: ['CoinDesk', 'Cointelegraph', 'The Block', 'Decrypt', 'Crypto.news', 'BeInCrypto', 'AirdropAlert', 'Airdrops.io', 'CryptoPotato', 'Blockworks', 'DL News', 'The Defiant', 'CryptoRank', 'PANews', 'Odaily', 'AMBCrypto', 'DailyCoin', 'Bitcoin.com', 'Bitcoinist'] }
];

function airdropKey(title) {
  return String(title || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '').slice(0, 24);
}

async function parseAirdropFeed(fd, now, notes) {
  try {
    const xml = await getText(fd.url, {}, 10000);
    const items = [];
    const re = /<item>([\s\S]*?)<\/item>/g;
    let m;
    while ((m = re.exec(xml))) {
      const blk = m[1];
      const get = function (tagName) {
        const x = new RegExp('<' + tagName + '>([\\s\\S]*?)<\\/' + tagName + '>').exec(blk);
        return x ? x[1] : '';
      };
      let title = plain(get('title')).trim();
      let link = plain(get('link')).trim();
      if (!/^https?:/.test(link)) {
        const g = /<guid[^>]*>([\s\S]*?)<\/guid>/.exec(blk);
        link = g ? plain(g[1]).trim() : '';
      }
      let desc = plain(get('description')).trim().replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ');
      if (fd.lang === 'zh') desc = desc.replace(/^Odaily星球日报讯\s*/, '').replace(/^Odaily 星球日报讯\s*/, '').replace(/^PANews\s*\d+月\d+日消息[，,]?\s*/, '');
      const sm = /<source[^>]*>([\s\S]*?)<\/source>/.exec(blk);
      const gsrc = sm ? plain(sm[1]).trim() : '';
      let src = fd.name;
      if (fd.google) {
        if (!gsrc) continue;
        if (fd.whitelist && !fd.whitelist.some(function (w) { return gsrc.toLowerCase() === w.toLowerCase(); })) continue;
        src = gsrc;
        const tail = new RegExp('\\s*-\\s*' + gsrc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$');
        title = title.replace(tail, '').trim();
      }
      const pub = Date.parse(get('pubDate'));
      if (!title || !isFinite(pub) || pub - now > 30 * 60000) continue;
      if (now - pub > fd.days * 86400e3) continue;
      if (fd.filter && !(/空投|airdrop|白名单|测试网|测试币|领取|\bTGE\b/i.test(title) || (!fd.titleOnly && /空投|airdrop/i.test(title + ' ' + desc)))) continue;
      items.push({ pub: pub, title: title, desc: desc, link: link, src: src });
    }
    items.sort(function (a, b) { return b.pub - a.pub; });
    const cut = items.slice(0, fd.cap);
    notes.push(fd.id + ':' + cut.length);
    return cut.map(function (x) {
      const tz = shanghai(x.pub);
      return {
        t: tz.md + ' ' + tz.hh + ':' + tz.mm,
        pub: x.pub,
        title: x.title.slice(0, 140),
        desc: x.desc && x.desc !== x.title ? x.desc.slice(0, 140) : '',
        url: /^https?:/.test(x.link) ? x.link : '',
        src: x.src,
        lang: fd.lang,
        kind: fd.kind
      };
    });
  } catch (e) {
    notes.push(fd.id + ':ERR ' + ((e && e.message) || e));
    return [];
  }
}

/* 英译中：Google 两个公开端点互备批量翻译，译文写入 KV（30 天），
   正常刷新不再重复请求翻译接口。 */
function flatTranslations(v) {
  if (!Array.isArray(v)) return [];
  return v.map(function (x) {
    if (typeof x === 'string') return x;
    if (Array.isArray(x)) return x.map(function (y) { return typeof y === 'string' ? y : (y && y.t) || ''; }).join('');
    return (x && typeof x.t === 'string') ? x.t : '';
  });
}
function flatGoogleSingle(v) {
  if (!Array.isArray(v)) return [];
  return v.map(function (seg) {
    const t = Array.isArray(seg) && seg[0] && typeof seg[0][0] === 'string' ? seg[0][0] : '';
    return t;
  });
}
// 预置词典：部署时已用本地翻译端点译好的当期条目；新条目走 KV + 边缘翻译
const AIRDROP_ZH_DICT = {"airdrop-tr:1iarpcz":"全球第二大永续币 DEX 准备上线，Variational 开放 VAR 代币空投注册","airdrop-tr:1dx87me":"Variational 通过 Omni 开放 VAR 空投注册，其中 32% 的代币供应专门用于交易者，最终截止日期为 2 月 27 日，","airdrop-tr:1klndi1":"Cashmere Labs CSM 空投：如何获得资格以及何时领取代币","airdrop-tr:z3diht":"Cashmere Labs 已确认计划通过空投方式向早期用户和 NFT 持有者分发即将推出的 CSM 代币，该项目","airdrop-tr:1hm76gn":"Polymarket 首席执行官暗示可能推出加密代币","airdrop-tr:1b4k9wm":"Polymarket 首席执行官 Shayne Coplan 在讨论链上资产后再次引发代币猜测，但该公司尚未确认空投或 lau","airdrop-tr:mtpilj":"Quip Network 完整指南：节点和空投点","airdrop-tr:1vm96pg":"本 Quip Network 节点指南涵盖服务器选择、Termius 安装、自动更新、钱包设置以及当前积分与节点策略","airdrop-tr:168bi7z":"目前值得撸的加密货币空投","airdrop-tr:p3btmq":"目前值得参与的空投，按团队实际投入和参与成本排序；最佳项目将在正文中列出","airdrop-tr:1iangf7":"加密货币空投解释：类型、资格和安全性","airdrop-tr:1wq0r6l":"2020 年 9 月 16 日，Uniswap 向 9 月 1 日之前触及该协议的每个地址发送了 400 UNI。那是 251,534 个钱包，价值","airdrop-tr:apge57":"亨特·拜登将于周三推出模因币。他正在将其空投给所有因特朗普而赔钱的人。","airdrop-tr:1tgdzbg":"$LAPTOP 代币将在 Base 上上线，代币数量为 10 亿，创始人锁定期为 6 个月，并有与 2028 年大选相关的有条件销毁。时间","airdrop-tr:1jwwxt8":"xStocks 积分耕作：Pendle YT 策略","airdrop-tr:18verms":"了解如何获取 xStocks xPoints：这虽是最简单路径，但未必最省成本。多数 xStocks 用户只是购买代币并持有","airdrop-tr:1yp3cks":"Perp DEX 挖矿 2026：4 个行之有效的策略","airdrop-tr:1jo0df0":"Perp DEX 挖矿最昂贵的错误是把它当成交易量竞赛：我们在积分计划上跑了约 8 万美元交易量，且"};

function trKey(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return 'airdrop-tr:' + h.toString(36);
}

async function translateSegments(segs, notes, env) {
  const keys = segs.map(trKey);
  let cached = [];
  if (env && env.DAILY_KV) {
    try { cached = await Promise.all(keys.map(function (k) { return env.DAILY_KV.get(k).catch(function () { return null; }); })); }
    catch (e) { cached = []; }
  }
  const out = segs.map(function (s, i) { return cached[i] || AIRDROP_ZH_DICT[keys[i]] || ''; });
  const missIdx = segs.map(function (s, i) { return i; }).filter(function (i) { return !out[i]; });
  const baked = segs.filter(function (s, i) { return !cached[i] && AIRDROP_ZH_DICT[keys[i]]; }).length;
  if (baked) notes.push('tr:dictionary ' + baked);
  if (!missIdx.length) { notes.push('tr:cache ' + segs.length); return out; }
  notes.push('tr:cache ' + (segs.length - missIdx.length - baked));

  // Google 两个端点互备（单次最多 12 段）：clients5 数组 → translate_a/single 嵌套数组
  for (let start = 0; start < missIdx.length; start += 12) {
    const batch = missIdx.slice(start, start + 12);
    const qs = batch.map(function (i) { return '&q=' + encodeURIComponent(segs[i]); }).join('');
    const endpoints = [
      { u: 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=zh-CN' + qs, p: flatTranslations, n: 'c5' },
      { u: 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t' + qs, p: flatGoogleSingle, n: 'g1' }
    ];
    for (const ep of endpoints) {
      try {
        const got = ep.p(JSON.parse(await getText(ep.u, {}, 10000)));
        if (got.length === batch.length && got.every(function (t) { return !!t; })) {
          batch.forEach(function (i, j) { if (got[j] !== segs[i]) out[i] = decodeEnt(got[j]); });
          notes.push('tr:' + ep.n + ' ' + batch.length);
          break;
        }
        notes.push('tr:' + ep.n + ' short ' + got.length + '/' + batch.length);
      } catch (e) { notes.push('tr:' + ep.n + ' ERR ' + ((e && e.message) || e)); }
    }
  }
  const fall = missIdx.filter(function (i) { return !out[i]; });
  if (fall.length) notes.push('tr:miss ' + fall.length);

  if (env && env.DAILY_KV) {
    missIdx.forEach(function (i) {
      if (out[i] && out[i] !== segs[i]) env.DAILY_KV.put(keys[i], out[i], { expirationTtl: 2592000 }).catch(function () {});
    });
  }
  return out;
}

export async function liveAirdrops(env) {
  const now = Date.now(), z = shanghai(now), notes = [];
  const [village, llama, icoDrops, feedLists] = await Promise.all([
    fetchAirdropVillage(notes),
    fetchDefiLlama(notes),
    fetchIcoDrops(notes),
    Promise.all(AIRDROP_FEEDS.map(function (fd) { return parseAirdropFeed(fd, now, notes); }))
  ]);
  const merged = [];
  feedLists.forEach(function (arr) { arr.forEach(function (x) { merged.push(x); }); });
  merged.sort(function (a, b) { return b.pub - a.pub; });
  const seen = {}, news = [];
  merged.forEach(function (x) {
    const k = airdropKey(x.title);
    if (!k || seen[k] || news.length >= AIRDROP_NEWS_MAX) return;
    seen[k] = 1;
    news.push({ t: x.t, title: x.title, desc: x.desc, url: x.url, src: x.src, lang: x.lang, kind: x.kind });
  });
  notes.push('news:' + news.length);

  // 英文空投资讯统一译为简体中文，原文保留在 titleEn / descEn，供页面 title 提示查看。
  const enIdx = [], segs = [];
  news.forEach(function (x, i) {
    if (x.lang !== 'en' || !/[A-Za-z]{3}/.test(x.title)) return;
    enIdx.push(i);
    segs.push(x.title.slice(0, 180));
    if (x.desc) segs.push(x.desc.slice(0, 180));
  });
  if (segs.length) {
    const zh = await translateSegments(segs, notes, env);
    let p = 0, nTr = 0;
    enIdx.forEach(function (i) {
      const x = news[i];
      x.titleEn = x.title;
      const t = zh[p++] || x.title;
      if (t && t !== x.title) { x.translated = true; nTr++; }
      x.title = t;
      if (x.desc) {
        x.descEn = x.desc;
        const d = zh[p++] || x.desc;
        if (d && d !== x.desc) { x.translated = true; nTr++; }
        x.desc = d;
      }
    });
    notes.push('translated:' + nTr);
  }

  return {
    src: 'AirdropVillage · DeFiLlama · ICO Drops · AirdropAlert · 公开 RSS（云端聚合 · 英文已译中文）',
    at: now,
    data: {
      at: now,
      updatedAt: z.stamp + ' UTC+8',
      lists: { village: village, llama: llama, active: icoDrops.active, ico: icoDrops.ico },
      news: news,
      diag: notes.join(' · ')
    }
  };
}

/* ---------------- 汇总构建 ---------------- */

/* ---------------- 快照 micro / 云端纪要 ---------------- */

function fmtUsdCn(x) {
  if (!isNum(x)) return null;
  const a = Math.abs(x), sign = x < 0 ? '−' : '';
  if (a >= 1e8) return sign + '$' + (a / 1e8).toFixed(1) + ' 亿';
  if (a >= 1e4) return sign + '$' + (a / 1e4).toFixed(1) + ' 万';
  return sign + '$' + Math.round(a).toLocaleString('en-US');
}
function sgnN(x, d, suffix) {
  if (!isNum(x)) return '—';
  return (x >= 0 ? '+' : '') + x.toFixed(d === undefined ? 2 : d) + (suffix || '');
}

function oiMicro(panic, z) {
  const d = (panic && panic.data) || {}, oi = d.oi || {};
  return {
    v: fmtUsdCn(oi.usd) || '—',
    d: '24h ' + (isNum(oi.chg24h) ? sgnN(oi.chg24h, 2, '%') : '—') + (isNum(oi.coins) ? ' · ' + Math.round(oi.coins).toLocaleString('en-US') + ' BTC' : ''),
    note: '云端取 Gate BTC_USDT 永续逐小时持仓快照，按 24 小时首尾计算变动（单交易所口径，非全网聚合）。',
    src: 'Gate 永续 contract_stats · 云端抓取 ' + z.md + ' ' + z.hh + ':' + z.mm + ' UTC+8',
    stale: false
  };
}
function liqMicro(panic, z) {
  const d = (panic && panic.data) || {}, lq = d.liq24h || {};
  return {
    v: fmtUsdCn(lq.totalUsd) || '—',
    d: '多 ' + (fmtUsdCn(lq.longUsd) || '—') + ' / 空 ' + (fmtUsdCn(lq.shortUsd) || '—') + (isNum(lq.longPct) ? '（多占 ' + lq.longPct.toFixed(0) + '%）' : ''),
    note: '云端近 24 小时逐小时爆仓金额汇总，Gate BTC_USDT 永续单交易所口径，非全网爆仓。',
    src: 'Gate 永续 contract_stats · 云端抓取 ' + z.md + ' ' + z.hh + ':' + z.mm + ' UTC+8',
    stale: false
  };
}
function atrMicro(panic, z) {
  const d = (panic && panic.data) || {}, a = d.atr || {};
  return {
    v: isNum(a.abs) ? '$' + Math.round(a.abs).toLocaleString('en-US') : '—',
    d: isNum(a.pct) ? '≈ ' + a.pct.toFixed(1) + '% 日波幅 · 日线' : '日线 ATR',
    note: '云端由 Gate BTC 现货日线按 14 周期 ATR 计算。',
    src: 'Gate 日线 K 线 · 云端计算 ' + z.md + ' ' + z.hh + ':' + z.mm + ' UTC+8',
    stale: false
  };
}

function fmtPx(v) {
  if (!isNum(v)) return '—';
  const d = Math.abs(v) >= 1000 ? 1 : Math.abs(v) >= 100 ? 2 : Math.abs(v) >= 1 ? 3 : 5;
  return Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

function buildInsights(snap, raw, z) {
  const btc = (snap.stocks && snap.stocks.BTC) || {};
  const px = isNum(btc.p) ? btc.p : null;
  const chg = isNum(btc.chg) ? btc.chg : null;
  const h24 = (snap.trade && snap.trade.h24) || {};
  const hi = isNum(h24.hi) ? h24.hi : null, lo = isNum(h24.lo) ? h24.lo : null;
  const pd = raw && raw.panic && raw.panic.data ? raw.panic.data : null;
  const f = pd && pd.funding ? pd.funding : null;
  const fg = pd && pd.fearGreed ? pd.fearGreed : null;
  const oi = pd && pd.oi ? pd.oi : null;
  const ls = pd && pd.ls ? pd.ls : null;
  const tkd = pd && pd.taker ? pd.taker : null;
  const lq = pd && pd.liq24h ? pd.liq24h : null;
  const atr = pd && pd.atr ? pd.atr : null;
  const qvol = pd && isNum(pd.qvol) ? pd.qvol : null;
  const news = (snap.news && snap.news.length) ? snap.news : [];
  const stamp = z.hh + ':' + z.mm;
  const srcSpot = 'Gate/Bybit/HTX 现货 · 云端快照 ' + stamp + ' UTC+8';
  const srcDeriv = 'Gate 永续 · 云端快照 ' + stamp + ' UTC+8';
  const srcFng = 'Alternative.me 恐惧贪婪 · 云端快照 ' + stamp + ' UTC+8';

  const chgTxt = chg === null ? '—' : (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%';
  const rangePos = px !== null && hi !== null && lo !== null && hi > lo ? (px - lo) / (hi - lo) : null;
  const rangeTxt = rangePos === null ? '区间数据暂缺'
    : rangePos >= 0.7 ? '现价贴近 24h 区间上沿'
    : rangePos <= 0.3 ? '现价贴近 24h 区间下沿'
    : '现价处于 24h 区间中部';
  const fundTxt = !f ? '资金费率暂缺'
    : f.rate > 0.0001 ? '高于 0.01% 基准，多头持仓成本偏高'
    : f.rate >= 0.0001 ? '处于 0.01% 基准附近，杠杆成本接近常态'
    : f.rate > 0 ? '为正但低于 0.01% 基准，杠杆成本温和'
    : f.rate < 0 ? '为负，空头向多头付费'
    : '为零，杠杆需求均衡';
  const oiTxt = !oi || !isNum(oi.chg24h) ? '24h 变动暂缺'
    : oi.chg24h > 2 ? '明显增仓，新资金入场'
    : oi.chg24h < -2 ? '减仓，去杠杆进行中'
    : '持仓基本持平';
  const lsTxt = !ls ? '多空比暂缺'
    : ls.ratio > 1.5 ? '账户多头拥挤'
    : ls.ratio < 0.8 ? '账户空头拥挤'
    : '账户多空相对均衡';
  const tkTxt = !tkd ? '主动买卖暂缺'
    : tkd.ratio > 1.1 ? '主动买盘占优'
    : tkd.ratio < 0.9 ? '主动卖盘占优'
    : '主动买卖均衡';
  const lqTxt = !lq || !isNum(lq.longPct) ? '明细暂缺'
    : lq.longPct >= 60 ? '多单被集中清算'
    : lq.longPct <= 40 ? '空单被集中清算'
    : '多空爆仓接近均衡';
  const fgText = !fg ? '恐惧贪婪指数暂缺'
    : fg.cls + '（' + fg.v + '/100' + (isNum(fg.diff) ? '，较昨日 ' + (fg.diff >= 0 ? '+' : '') + fg.diff : '') + '）';
  const fgRead = !fg ? '情绪读数暂缺，暂不作方向判断。'
    : fg.v <= 25 ? '极端恐惧常伴短线反弹，但不等于趋势反转，需要资金面确认。'
    : fg.v >= 75 ? '极端贪婪下追高风险上升，注意获利回吐。'
    : '情绪处于常规区间，更多看资金与杠杆方向。';
  const liqTxtShort = lq && isNum(lq.totalUsd) ? fmtUsdCn(lq.totalUsd) : '—';
  function headline(n, max) {
    const s = String(n && n.h || '').split(' — ')[0].replace(/\s+/g, ' ').trim();
    return s.length > max ? s.slice(0, max) + '…' : s;
  }
  // 资讯面聚合：把 80 条快讯压缩为可引用的结构化结论（多空条数、主题、代表标题），避免整段堆标题
  const newsN = news.length;
  const nPos = news.filter(function (x) { return x.tone > 0; }).length;
  const nNeg = news.filter(function (x) { return x.tone < 0; }).length;
  const nNeu = newsN - nPos - nNeg;
  const tagCnt = {}, drvCnt = {};
  news.forEach(function (x) {
    (x.tags || []).forEach(function (k) { tagCnt[k] = (tagCnt[k] || 0) + 1; });
    (x.drv || []).forEach(function (d) { drvCnt[d] = (drvCnt[d] || 0) + 1; });
  });
  const topTags = Object.keys(tagCnt).sort(function (a, b) { return tagCnt[b] - tagCnt[a]; }).slice(0, 3);
  const topDrv = Object.keys(drvCnt).sort(function (a, b) { return drvCnt[b] - drvCnt[a]; })[0] || '#1';
  const newsLean = !newsN ? '快讯暂缺' : nPos > nNeg * 1.25 ? '整体偏多' : nNeg > nPos * 1.25 ? '整体偏空' : '多空大致均衡';
  const newsToneTxt = '偏多 ' + nPos + ' / 偏空 ' + nNeg + ' / 中性 ' + nNeu;
  const n1 = news[0] ? headline(news[0], 70) : null;
  const n2 = news[1] ? headline(news[1], 56) : null;
  const n3 = news[2] ? headline(news[2], 48) : null;
  const nH1 = newsN ? '① ' + n1 + (news[0].tone > 0 ? '（偏多）' : news[0].tone < 0 ? '（偏空）' : '') : '';
  const nH2 = news[1] ? '② ' + n2 + (news[1].tone > 0 ? '（偏多）' : news[1].tone < 0 ? '（偏空）' : '') : '';
  const nH3 = news[2] ? '③ ' + n3 + (news[2].tone > 0 ? '（偏多）' : news[2].tone < 0 ? '（偏空）' : '') : '';

  const call = {
    title: '云端行情纪要 · BTC ' + fmtPx(px) + '（' + chgTxt + '）',
    speaker: '云端规则引擎（自动整理）',
    date: z.date,
    source: 'Cloudflare 云端快照 · ' + z.stamp + ' UTC+8 自动生成；基于 Gate / Alternative.me 公开接口与 RSS，非真实专家发言',
    disclaimer: '由云端规则引擎基于公开行情、衍生品与快讯数据自动生成，不代表任何真实人物发言；仅供研究参考，不构成投资建议'
  };

  const transcript = [
    { id: 't01', sp: 'Analyst', spZh: '分析师', t: '00:00', src: 'HY 云端规则引擎', text: '今天 BTC 报 ' + fmtPx(px) + ' 美元，24h ' + chgTxt + '，24 小时区间 ' + fmtPx(lo) + '–' + fmtPx(hi) + '。' + rangeTxt + '。现在更像趋势延续还是情绪修复？' },
    { id: 't02', sp: 'Expert', spZh: '专家', t: '00:09', src: srcSpot, text: '先看盘面：' + rangeTxt + (qvol ? '，24h 成交额约 ' + fmtUsdCn(qvol) : '') + '。' + (chg === null ? '' : (chg >= 0 ? '日内收涨，' : '日内收跌，')) + '下一步要看杠杆与情绪能否配合。' },
    { id: 't03', sp: 'Analyst', spZh: '分析师', t: '00:38', src: 'HY 云端规则引擎', text: '杠杆端呢？资金费率和未平仓量有没有给出拥挤信号？' },
    { id: 't04', sp: 'Expert', spZh: '专家', t: '00:47', src: srcDeriv, text: '资金费率 ' + (f ? (f.rate * 100).toFixed(4) + '%' : '—') + '（每 8 小时，年化约 ' + (f ? f.ann.toFixed(1) + '%' : '—') + '），' + fundTxt + '；未平仓量 ' + (oi && isNum(oi.usd) ? fmtUsdCn(oi.usd) : '—') + (oi && isNum(oi.chg24h) ? '（24h ' + sgnN(oi.chg24h, 2, '%') + '）' : '') + '，' + oiTxt + '。' },
    { id: 't05', sp: 'Analyst', spZh: '分析师', t: '01:19', src: 'HY 云端规则引擎', text: '爆仓和多空结构呢？哪一边在被迫离场？' },
    { id: 't06', sp: 'Expert', spZh: '专家', t: '01:28', src: srcDeriv, text: '24h 爆仓约 ' + liqTxtShort + '（多 ' + (lq && isNum(lq.longUsd) ? fmtUsdCn(lq.longUsd) : '—') + ' / 空 ' + (lq && isNum(lq.shortUsd) ? fmtUsdCn(lq.shortUsd) : '—') + '，' + lqTxt + '）；账户多空比 ' + (ls ? ls.ratio.toFixed(2) + '×（多 ' + ls.longPct.toFixed(1) + '% / 空 ' + ls.shortPct.toFixed(1) + '%）' : '—') + '，' + lsTxt + '；主动买卖比 ' + (tkd ? tkd.ratio.toFixed(2) + '×' : '—') + '，' + tkTxt + '。' },
    { id: 't07', sp: 'Analyst', spZh: '分析师', t: '02:00', src: 'HY 云端规则引擎', text: '情绪面到极端了吗？恐惧贪婪指数怎么读？' },
    { id: 't08', sp: 'Expert', spZh: '专家', t: '02:10', src: srcFng, text: '恐惧贪婪指数 ' + fgText + '。' + fgRead },
    { id: 't09', sp: 'Analyst', spZh: '分析师', t: '02:42', src: 'HY 云端规则引擎', text: '消息面今天有哪些值得记录的？快讯整体偏多还是偏空？' },
    { id: 't10', sp: 'Expert', spZh: '专家', t: '02:51', src: '云端资讯流 · ' + stamp + ' UTC+8', text: newsN ? '云端资讯流每小时整点刷新，近 36 小时共 ' + newsN + ' 条：' + newsToneTxt + '，' + newsLean + '；主题集中在' + topTags.map(function (k) { return '「' + k + '」'; }).join('、') + '，驱动因子以 ' + topDrv + ' 覆盖最多。最新几条：' + [nH1, nH2, nH3].filter(Boolean).join('；') + '。以上来自公开 RSS 抓取，仅存标题与摘要，未附第三方研判。' : '云端暂未抓取到符合筛选条件的新快讯，资讯面按数据面跟踪。' },
    { id: 't11', sp: 'Analyst', spZh: '分析师', t: '03:23', src: 'HY 云端规则引擎', text: '关键价位怎么摆？波动率处于什么水平？' },
    { id: 't12', sp: 'Expert', spZh: '专家', t: '03:33', src: srcDeriv, text: '上方先看 24h 高点 ' + fmtPx(hi) + '，下方 24h 低点 ' + fmtPx(lo) + '；ATR(14) 日线约 ' + (atr && isNum(atr.abs) ? '$' + Math.round(atr.abs).toLocaleString('en-US') : '—') + (atr && isNum(atr.pct) ? '（约 ' + atr.pct.toFixed(1) + '% 日波幅）' : '') + '。' + (atr && atr.pct >= 5 ? '波动偏高，仓位与止损距离应按波动缩放。' : '按区间高低点与 ATR 设置触发位，避免追涨杀跌。') },
    { id: 't13', sp: 'Analyst', spZh: '分析师', t: '04:05', src: 'HY 云端规则引擎', text: '明天开盘前后重点盯什么？' },
    { id: 't14', sp: 'Expert', spZh: '专家', t: '04:15', src: srcDeriv, text: '四条：一看资金费率（当前 ' + (f ? (f.rate * 100).toFixed(4) + '%' : '—') + '）是否转向；二看 OI 24h ' + (oi && isNum(oi.chg24h) ? sgnN(oi.chg24h, 1, '%') : '—') + ' 后是否延续；三看恐惧贪婪 ' + (fg ? fg.v + '/100' : '—') + ' 是否回升；四看快讯面（' + (newsN ? newsLean + '，' + topTags.join('/') : '暂缺') + '）是否转空。若站稳 ' + fmtPx(hi) + ' 且费率不飙、消息面不转空，修复可延续；跌破 ' + fmtPx(lo) + ' 则防二次去杠杆。' },
    { id: 't15', sp: 'Analyst', spZh: '分析师', t: '04:47', src: 'HY 云端规则引擎', text: '一句话总结今天。' },
    { id: 't16', sp: 'Expert', spZh: '专家', t: '04:57', src: '云端规则引擎 · ' + z.stamp + ' UTC+8', text: 'BTC ' + fmtPx(px) + '（24h ' + chgTxt + '），' + fgText + '，资金费率 ' + (f ? (f.rate * 100).toFixed(4) + '%' : '—') + '，' + lsTxt + '、' + tkTxt + '；快讯 ' + newsN + ' 条' + (newsN ? '（' + newsToneTxt + '，' + newsLean + '）' : '') + '。以上由云端规则引擎基于公开行情、衍生品与快讯自动整理，不构成投资建议。' }
  ];

  const seedNotes = [
    { id: 'b1', text: '盘面：BTC ' + fmtPx(px) + '（24h ' + chgTxt + '），24h 区间 ' + fmtPx(lo) + '–' + fmtPx(hi) + (qvol ? '，成交额约 ' + fmtUsdCn(qvol) : '') + '。' + rangeTxt + '。', src: ['t02'], mr: true, drv: '#1' },
    { id: 'b2', text: '杠杆：资金费率 ' + (f ? (f.rate * 100).toFixed(4) + '%' : '—') + '（年化约 ' + (f ? f.ann.toFixed(1) + '%' : '—') + '），' + fundTxt + '；OI ' + (oi && isNum(oi.usd) ? fmtUsdCn(oi.usd) : '—') + (oi && isNum(oi.chg24h) ? '（24h ' + sgnN(oi.chg24h, 2, '%') + '）' : '') + '，' + oiTxt + '。', src: ['t04'], mr: true, drv: '#3' },
    { id: 'b3', text: '结构：24h 爆仓 ' + liqTxtShort + '（' + lqTxt + '）；多空比 ' + (ls ? ls.ratio.toFixed(2) + '×' : '—') + '（' + lsTxt + '）；主动买卖 ' + (tkd ? tkd.ratio.toFixed(2) + '×' : '—') + '（' + tkTxt + '）。', src: ['t06'], mr: true, drv: '#3' },
    { id: 'b4', text: '情绪：恐惧贪婪 ' + fgText + '。' + fgRead, src: ['t08'], mr: true, drv: '#4' },
    { id: 'b5', text: '价位：24h 高 ' + fmtPx(hi) + ' / 低 ' + fmtPx(lo) + '，ATR(14) 约 ' + (atr && isNum(atr.abs) ? '$' + Math.round(atr.abs).toLocaleString('en-US') : '—') + (atr && isNum(atr.pct) ? '（' + atr.pct.toFixed(1) + '%）' : '') + '；站稳高点看延续，跌破低点防二次去杠杆。', src: ['t12', 't14'], mr: true, drv: '#1' }
  ];
  if (n1) seedNotes.push({ id: 'b6', text: '消息面：资讯流 ' + newsN + ' 条（' + newsToneTxt + '，' + newsLean + '），主题集中在 ' + topTags.join('、') + '；最新：' + n1 + (n2 ? '；' + n2 : '') + '（公开 RSS，未附第三方研判）。', src: ['t10'], mr: false, drv: topDrv });

  return { call: call, transcript: transcript, seedNotes: seedNotes };
}

/* ---------------- 汇总构建 ---------------- */

export async function buildSnapshot(now, opts) {
  now = now || Date.now();
  opts = opts || {};
  const z = shanghai(now);
  const notes = [];
  const res = await Promise.all([
    fetchStocks(notes).catch(function (e) { notes.push('stocks:ERR ' + e); return {}; }),
    fetchFunding(notes).catch(function () { return null; }),
    fetchFG(notes).catch(function () { return null; }),
    fetchCandle(notes).catch(function () { return null; }),
    fetchNews(now, z, notes).catch(function () { return null; }),
    livePanic('BTC').catch(function (e) { notes.push('panic:ERR ' + ((e && e.message) || e)); return null; })
  ]);
  const stocksRaw = res[0] || {}, funding = res[1], fg = res[2], candle = res[3], news = res[4], panic = res[5];

  const stocks = {};
  Object.keys(stocksRaw).forEach(function (t) {
    const q = stocksRaw[t];
    stocks[t] = { p: q.p, chg: q.chg, src: q.src, asof: z.md + ' ' + z.hh + ':' + z.mm + ' UTC+8 · 云端更新' };
  });

  const btc = stocksRaw.BTC;
  let h24 = null;
  if (btc && isNum(btc.hi) && isNum(btc.lo) && btc.hi > 0 && btc.lo > 0) h24 = { hi: r2(btc.hi), lo: r2(btc.lo) };

  const micro = {};
  if (funding) micro.funding = fundingItem(funding, z);
  if (fg) micro.fearGreed = fgItem(fg, z);
  else if (panic && panic.data && panic.data.fearGreed) {
    const pf = panic.data.fearGreed;
    micro.fearGreed = fgItem({ v: pf.v, cls: pf.cls, diff: pf.diff }, z);
  }
  if (panic && panic.data) {
    if (panic.data.oi && isNum(panic.data.oi.usd)) micro.oi = oiMicro(panic, z);
    if (panic.data.liq24h && isNum(panic.data.liq24h.totalUsd)) micro.liquidation = liqMicro(panic, z);
    if (panic.data.atr && isNum(panic.data.atr.abs)) micro.atr = atrMicro(panic, z);
  }

  const snap = {
    generatedAt: z.stamp + ' (UTC+8)',
    updatedAt: new Date(now).toISOString(),
    trigger: opts.trigger || 'cron',
    slot: z.hh + ':' + z.mm,
    source: 'Cloudflare 云端定时刷新（每小时整点 UTC+8）· 行情 ' + uniq(Object.keys(stocksRaw).map(function (t) { return stocksRaw[t].src; })).join('/')
      + (funding ? ' · 资金费 ' + funding.src : '') + (fg ? ' · 情绪 Alternative.me' : '')
      + (panic ? ' · 衍生品/爆仓 Gate' : '') + (news ? ' · 快讯 RSS' : '') + ' · 纪要由云端规则引擎自动整理',
    stocks: stocks,
    trade: {
      asof: z.cn + ' (UTC+8) · 云端更新',
      h24: h24,
      micro: micro
    }
  };
  if (candle) {
    const chg = candle.o > 0 ? ((candle.c / candle.o - 1) * 100) : 0;
    snap.candlesLast = {
      d: candle.d, o: candle.o, h: candle.h, l: candle.l, c: candle.c,
      ev: (candle.src || '现货') + ' BTCUSDT 当日进行中日线（' + (candle.basis || 'UTC 00:00') + ' 起算），云端抓取于 ' + z.md + ' ' + z.hh + ':' + z.mm + ' UTC+8；日内 ' + (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%，收盘前为动态值，不代表最终收盘价。'
    };
  }
  if (news && news.length) snap.news = news;
  const ins = buildInsights(snap, { panic: panic }, z);
  snap.call = ins.call;
  snap.transcript = ins.transcript;
  snap.seedNotes = ins.seedNotes;
  snap.diag = { notes: notes, tickers: Object.keys(stocks).length, hasPanic: !!panic };
  return snap;
}

function uniq(a) { return a.filter(function (x, i) { return x && a.indexOf(x) === i; }); }
