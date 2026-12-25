/* ------------------------------------------------------------------
   CRYPTO：加密市场实时数据层（纯前端，无密钥）
   - 多源回退：币安 → OKX → Gate → CoinGecko，逐个尝试，成功即止
   - 每个请求带超时；成功结果写入 localStorage，失败时回退缓存并标注时效
   - 所有时间统一按 Asia/Shanghai（UTC+8）格式化
   - 只做取数与归一化，不做任何编造；拿不到就返回 ok:false
------------------------------------------------------------------- */
var CRYPTO = (function () {
  'use strict';

  var PAIRS = [
    { t: 'BTC', n: 'Bitcoin', cg: 'bitcoin' },
    { t: 'ETH', n: 'Ethereum', cg: 'ethereum' },
    { t: 'SOL', n: 'Solana', cg: 'solana' },
    { t: 'XRP', n: 'XRP', cg: 'ripple' },
    { t: 'BNB', n: 'BNB', cg: 'binancecoin' },
    { t: 'DOGE', n: 'Dogecoin', cg: 'dogecoin' },
    { t: 'ZEC', n: 'Zcash', cg: 'zcash' },
    { t: 'HYPE', n: 'Hyperliquid', cg: 'hyperliquid' },
    { t: 'UNI', n: 'Uniswap', cg: 'uniswap' },
    { t: 'OKB', n: 'OKB', cg: 'okb' }
  ];
  var TF = [
    { k: '1m', label: '1分', bin: '1m', okx: '1m', gate: '1m', sec: 60 },
    { k: '5m', label: '5分', bin: '5m', okx: '5m', gate: '5m', sec: 300 },
    { k: '15m', label: '15分', bin: '15m', okx: '15m', gate: '15m', sec: 900 },
    { k: '1h', label: '1小时', bin: '1h', okx: '1H', gate: '1h', sec: 3600 },
    { k: '4h', label: '4小时', bin: '4h', okx: '4H', gate: '4h', sec: 14400 },
    { k: '1d', label: '日线', bin: '1d', okx: '1Dutc', gate: '1d', sec: 86400 },
    { k: '1w', label: '周线', bin: '1w', okx: '1Wutc', gate: '7d', sec: 604800 }
  ];

  var state = { pair: 'BTC', tf: '15m', feeds: {} };
  var CACHE_KEY = 'crypto-desk-cache-v1';
  // 云端优先：http(s) 部署环境先走同源 /api/live（Cloudflare 边缘聚合 Gate/Bybit/HTX/Alternative.me）；
  // file:// 本地测试或云端失败时，回退到浏览器直连多源链路（币安 → OKX → Gate → CoinGecko）。
  var CLOUD = typeof location !== 'undefined' && /^https?:$/.test(location.protocol);

  /* ---------- 工具 ---------- */
  function now() { return Date.now(); }
  function tz() {
    try {
      var p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date());
      var o = {}; p.forEach(function (x) { o[x.type] = x.value; });
      return o;
    } catch (e) { var d = new Date(); return { month: '01', day: '01', hour: '00', minute: '00', second: '00' }; }
  }
  function stamp(ms) {
    var p;
    try {
      p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms));
    } catch (e) { return '--'; }
    var o = {}; p.forEach(function (x) { o[x.type] = x.value; });
    return o.month + '/' + o.day + ' ' + o.hour + ':' + o.minute;
  }
  function hm(ms) {
    var p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms));
    var o = {}; p.forEach(function (x) { o[x.type] = x.value; });
    return o.hour + ':' + o.minute + ':' + o.second;
  }
  function tfOf(k) { for (var i = 0; i < TF.length; i++) if (TF[i].k === k) return TF[i]; return TF[2]; }
  function pairOf(t) { for (var i = 0; i < PAIRS.length; i++) if (PAIRS[i].t === t) return PAIRS[i]; return PAIRS[0]; }
  function num(v) { var x = parseFloat(v); return isFinite(x) ? x : null; }

  /* ---------- 缓存 ---------- */
  function cacheAll() { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function cacheGet(key, maxAgeMs) {
    var c = cacheAll()[key];
    if (!c || !c.at) return null;
    if (maxAgeMs && now() - c.at > maxAgeMs) return null;
    return c;
  }
  function cacheSet(key, src, data) { try { var c = cacheAll(); c[key] = { at: now(), src: src, d: data }; localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch (e) {} }

  /* ---------- 取数 ---------- */
  function get(url, ms) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var tm = setTimeout(function () { if (ctrl) ctrl.abort(); }, ms || 6000);
    return fetch(url, ctrl ? { signal: ctrl.signal, cache: 'no-store' } : { cache: 'no-store' })
      .then(function (r) { clearTimeout(tm); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .catch(function (e) { clearTimeout(tm); throw e; });
  }

  /* 云端实时接口（同源 Pages Function /api/live）；失败抛错由调用方回退 */
  function cloudFetch(qs) {
    if (!CLOUD) return Promise.reject(new Error('local'));
    return get('/api/live?' + qs, 9000).then(function (j) {
      if (!j || !j.ok || j.data === undefined || j.data === null) throw new Error((j && j.err) || 'cloud empty');
      return { src: j.src || '云端', data: j.data, at: j.at || now() };
    });
  }
  function chainCloud(key, qs, sources) {
    var direct = function () { return chain(key, sources); };
    if (!CLOUD) return direct();
    return cloudFetch(qs).then(function (r) {
      cacheSet(key, r.src, r.data);
      return { ok: true, src: r.src, data: r.data, at: r.at, cached: false };
    }).catch(function () { return direct(); });
  }

  /* 依次尝试多个源；全部失败则回退缓存。返回 {ok, src, data, at, cached, err} */
  function chain(key, sources, maxAgeMs) {
    var i = 0;
    function attempt() {
      if (i >= sources.length) {
        var c = cacheGet(key, 0);
        if (c) return { ok: true, src: c.src, data: c.d, at: c.at, cached: true };
        return { ok: false, err: '所有数据源均不可用' };
      }
      var s = sources[i++];
      return get(s.u, s.ms).then(function (j) {
        var d = s.p(j);
        if (d === null || d === undefined || (Array.isArray(d) && !d.length)) throw new Error('empty');
        cacheSet(key, s.n, d);
        return { ok: true, src: s.n, data: d, at: now(), cached: false };
      }).catch(function () { return attempt(); });
    }
    return attempt();
  }

  /* ---------- K 线 ---------- */
  function klines(pair, tf, limit) {
    var P = pairOf(pair), T = tfOf(tf), n = limit || 120, key = 'k:' + pair + ':' + tf;
    return chainCloud(key, 't=klines&pair=' + pair + '&tf=' + tf + '&limit=' + n, [
      { n: '币安', ms: 6000, u: 'https://api.binance.com/api/v3/klines?symbol=' + P.t + 'USDT&interval=' + T.bin + '&limit=' + n,
        p: function (j) { if (!Array.isArray(j)) return null; return j.map(function (r) { return { t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] }; }); } },
      { n: 'OKX', ms: 6000, u: 'https://www.okx.com/api/v5/market/candles?instId=' + P.t + '-USDT&bar=' + T.okx + '&limit=' + Math.min(n, 300),
        p: function (j) { var a = j && j.data; if (!Array.isArray(a) || !a.length) return null; return a.map(function (r) { return { t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] }; }).sort(function (x, y) { return x.t - y.t; }); } },
      { n: 'Gate', ms: 6000, u: 'https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=' + P.t + '_USDT&interval=' + T.gate + '&limit=' + n,
        p: function (j) { if (!Array.isArray(j) || !j.length) return null; return j.map(function (r) { return { t: +r[0] * 1000, o: +r[5], h: +r[3], l: +r[4], c: +r[2], v: +r[6] }; }).sort(function (x, y) { return x.t - y.t; }); } }
    ]);
  }

  /* ---------- 24h 行情 ---------- */
  function ticker(pair) {
    var P = pairOf(pair), key = 't:' + pair;
    return chainCloud(key, 't=ticker&pair=' + pair, [
      { n: '币安', ms: 6000, u: 'https://api.binance.com/api/v3/ticker/24hr?symbol=' + P.t + 'USDT',
        p: function (j) { var p = num(j.lastPrice); if (!p) return null; return { p: p, chg: num(j.priceChangePercent), hi: num(j.highPrice), lo: num(j.lowPrice), vol: num(j.volume), qvol: num(j.quoteVolume), vwap: num(j.weightedAvgPrice) }; } },
      { n: 'OKX', ms: 6000, u: 'https://www.okx.com/api/v5/market/ticker?instId=' + P.t + '-USDT',
        p: function (j) { var d = j && j.data && j.data[0]; if (!d) return null; var p = num(d.last), o = num(d.open24h); if (!p) return null; return { p: p, chg: o ? (p / o - 1) * 100 : null, hi: num(d.high24h), lo: num(d.low24h), vol: num(d.vol24h), qvol: num(d.volCcy24h), vwap: null }; } },
      { n: 'Gate', ms: 6000, u: 'https://api.gateio.ws/api/v4/spot/tickers?currency_pair=' + P.t + '_USDT',
        p: function (j) { var d = Array.isArray(j) && j[0]; if (!d) return null; var p = num(d.last); if (!p) return null; return { p: p, chg: num(d.change_percentage), hi: num(d.high_24h), lo: num(d.low_24h), vol: num(d.base_volume), qvol: num(d.quote_volume), vwap: null }; } },
      { n: 'CoinGecko', ms: 6000, u: 'https://api.coingecko.com/api/v3/simple/price?ids=' + P.cg + '&vs_currencies=usd&include_24hr_change=true',
        p: function (j) { var d = j && j[P.cg]; if (!d || !num(d.usd)) return null; return { p: num(d.usd), chg: num(d.usd_24h_change), hi: null, lo: null, vol: null, qvol: null, vwap: null }; } }
    ]);
  }

  function quotes() {
    var ids = PAIRS.map(function (p) { return p.cg; }).join(',');
    return chainCloud('q:all', 't=quotes', [
      { n: 'CoinGecko', ms: 7000, u: 'https://api.coingecko.com/api/v3/simple/price?ids=' + ids + '&vs_currencies=usd&include_24hr_change=true',
        p: function (j) { var o = {}; PAIRS.forEach(function (p) { var d = j && j[p.cg]; if (d && num(d.usd)) o[p.t] = { p: num(d.usd), chg: num(d.usd_24h_change) }; }); return Object.keys(o).length >= 5 ? o : null; } },
      { n: '币安', ms: 7000, u: 'https://api.binance.com/api/v3/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(PAIRS.map(function (p) { return p.t + 'USDT'; }))),
        p: function (j) { if (!Array.isArray(j)) return null; var o = {}; j.forEach(function (d) { var t = String(d.symbol || '').replace(/USDT$/, ''); if (num(d.lastPrice)) o[t] = { p: num(d.lastPrice), chg: num(d.priceChangePercent) }; }); return Object.keys(o).length >= 5 ? o : null; } },
      { n: 'Gate', ms: 7000, u: 'https://api.gateio.ws/api/v4/spot/tickers',
        p: function (j) { if (!Array.isArray(j)) return null; var o = {}; j.forEach(function (d) { var t = String(d.currency_pair || '').replace(/_USDT$/, ''); if (num(d.last)) o[t] = { p: num(d.last), chg: num(d.change_percentage) }; }); var r = {}; PAIRS.forEach(function (p) { if (o[p.t]) r[p.t] = o[p.t]; }); return Object.keys(r).length >= 5 ? r : null; } }
    ]);
  }

  /* ---------- 订单簿 ---------- */
  function depth(pair, market, limit) {
    var P = pairOf(pair), n = limit || 14, perp = market === 'perp', key = 'd:' + pair + ':' + (perp ? 'f' : 's');
    var src = perp ? [
      { n: '币安永续', ms: 6000, u: 'https://fapi.binance.com/fapi/v1/depth?symbol=' + P.t + 'USDT&limit=' + (n + 6),
        p: function (j) { return normBook(j && j.bids, j && j.asks, n); } },
      { n: 'OKX永续', ms: 6000, u: 'https://www.okx.com/api/v5/market/books?instId=' + P.t + '-USDT-SWAP&sz=' + (n + 6),
        p: function (j) { var d = j && j.data && j.data[0]; return d ? normBook(d.bids, d.asks, n) : null; } },
      { n: 'Gate永续', ms: 6000, u: 'https://api.gateio.ws/api/v4/futures/usdt/order_book?contract=' + P.t + '_USDT&limit=' + (n + 6),
        p: function (j) { return j ? normBook(j.bids, j.asks, n) : null; } }
    ] : [
      { n: '币安现货', ms: 6000, u: 'https://api.binance.com/api/v3/depth?symbol=' + P.t + 'USDT&limit=' + (n + 6),
        p: function (j) { return normBook(j && j.bids, j && j.asks, n); } },
      { n: 'OKX现货', ms: 6000, u: 'https://www.okx.com/api/v5/market/books?instId=' + P.t + '-USDT&sz=' + (n + 6),
        p: function (j) { var d = j && j.data && j.data[0]; return d ? normBook(d.bids, d.asks, n) : null; } },
      { n: 'Gate现货', ms: 6000, u: 'https://api.gateio.ws/api/v4/spot/order_book?currency_pair=' + P.t + '_USDT&limit=' + (n + 6),
        p: function (j) { return j ? normBook(j.bids, j.asks, n) : null; } }
    ];
    return chain(key, src);
  }
  function normBook(bids, asks, n) {
    if (!Array.isArray(bids) || !Array.isArray(asks) || !bids.length || !asks.length) return null;
    var b = bids.slice(0, n).map(function (r) { return { p: +r[0], q: +r[1] }; }).filter(function (x) { return x.p > 0 && x.q >= 0; });
    var a = asks.slice(0, n).map(function (r) { return { p: +r[0], q: +r[1] }; }).filter(function (x) { return x.p > 0 && x.q >= 0; });
    if (!b.length || !a.length) return null;
    var bs = b.reduce(function (s, x) { return s + x.q; }, 0), as = a.reduce(function (s, x) { return s + x.q; }, 0);
    return { bids: b, asks: a, bidSum: bs, askSum: as, imb: (bs - as) / (bs + as || 1), spread: a[0].p - b[0].p, mid: (a[0].p + b[0].p) / 2 };
  }

  /* ---------- 最近成交 ---------- */
  function trades(pair, limit) {
    var P = pairOf(pair), n = limit || 24, key = 'tr:' + pair;
    return chain(key, [
      { n: '币安', ms: 6000, u: 'https://api.binance.com/api/v3/aggTrades?symbol=' + P.t + 'USDT&limit=' + n,
        p: function (j) { if (!Array.isArray(j) || !j.length) return null; return j.map(function (d) { return { t: +d.T, p: +d.p, q: +d.q, side: d.m ? 'sell' : 'buy' }; }).reverse(); } },
      { n: 'OKX', ms: 6000, u: 'https://www.okx.com/api/v5/market/trades?instId=' + P.t + '-USDT&limit=' + n,
        p: function (j) { var a = j && j.data; if (!Array.isArray(a) || !a.length) return null; return a.map(function (d) { return { t: +d.ts, p: +d.px, q: +d.sz, side: d.side === 'sell' ? 'sell' : 'buy' }; }); } },
      { n: 'Gate', ms: 6000, u: 'https://api.gateio.ws/api/v4/spot/trades?currency_pair=' + P.t + '_USDT&limit=' + n,
        p: function (j) { if (!Array.isArray(j) || !j.length) return null; return j.map(function (d) { return { t: +(d.create_time_ms || d.create_time * 1000), p: +d.price, q: +d.amount, side: d.side === 'sell' ? 'sell' : 'buy' }; }); } }
    ]);
  }

  /* ---------- 永续合约：标记价 / 资金费率 / OI ---------- */
  function perp(pair) {
    var P = pairOf(pair), key = 'p:' + pair;
    return chain(key, [
      { n: '币安永续', ms: 6000, u: 'https://fapi.binance.com/fapi/v1/premiumIndex?symbol=' + P.t + 'USDT',
        p: function (j) { var m = num(j.markPrice); if (!m) return null; return { mark: m, index: num(j.indexPrice), funding: num(j.lastFundingRate), nextFunding: +j.nextFundingTime || null, interest: num(j.interestRate) }; } },
      { n: 'OKX永续', ms: 6000, u: 'https://www.okx.com/api/v5/public/funding-rate?instId=' + P.t + '-USDT-SWAP',
        p: function (j) { var d = j && j.data && j.data[0]; if (!d) return null; return { mark: null, index: null, funding: num(d.fundingRate), nextFunding: +d.fundingTime || null, interest: null }; } },
      { n: 'Gate永续', ms: 6000, u: 'https://api.gateio.ws/api/v4/futures/usdt/contracts/' + P.t + '_USDT',
        p: function (j) { if (!j) return null; return { mark: num(j.mark_price), index: num(j.index_price), funding: num(j.funding_rate), nextFunding: j.funding_next_apply ? +j.funding_next_apply * 1000 : null, interest: null }; } }
    ]);
  }
  function openInterest(pair) {
    var P = pairOf(pair), key = 'oi:' + pair;
    return chain(key, [
      { n: '币安永续', ms: 6000, u: 'https://fapi.binance.com/fapi/v1/openInterest?symbol=' + P.t + 'USDT',
        p: function (j) { var v = num(j.openInterest); return v ? { oi: v, unit: P.t } : null; } },
      { n: 'OKX永续', ms: 6000, u: 'https://www.okx.com/api/v5/public/open-interest?instId=' + P.t + '-USDT-SWAP',
        p: function (j) { var d = j && j.data && j.data[0]; if (!d) return null; var v = num(d.oi); return v ? { oi: v, unit: P.t } : null; } }
    ]);
  }
  function fundingHistory(pair, limit) {
    var P = pairOf(pair), n = limit || 24, key = 'fh:' + pair;
    return chain(key, [
      { n: '币安永续', ms: 6000, u: 'https://fapi.binance.com/fapi/v1/fundingRate?symbol=' + P.t + 'USDT&limit=' + n,
        p: function (j) { if (!Array.isArray(j) || !j.length) return null; return j.map(function (d) { return { t: +d.fundingTime, r: num(d.fundingRate) }; }); } },
      { n: 'OKX永续', ms: 6000, u: 'https://www.okx.com/api/v5/public/funding-rate-history?instId=' + P.t + '-USDT-SWAP&limit=' + n,
        p: function (j) { var a = j && j.data; if (!Array.isArray(a) || !a.length) return null; return a.map(function (d) { return { t: +d.fundingTime, r: num(d.realizedRate !== undefined ? d.realizedRate : d.fundingRate) }; }).sort(function (x, y) { return x.t - y.t; }); } },
      { n: 'Gate永续', ms: 6000, u: 'https://api.gateio.ws/api/v4/futures/usdt/funding_rate?contract=' + P.t + '_USDT&limit=' + n,
        p: function (j) { if (!Array.isArray(j) || !j.length) return null; return j.map(function (d) { return { t: +d.t * 1000, r: num(d.r) }; }).sort(function (x, y) { return x.t - y.t; }); } }
    ]);
  }
  function longShort(pair, period, limit) {
    var P = pairOf(pair), per = period || '1h', n = limit || 24, key = 'ls:' + pair + ':' + per;
    return chain(key, [
      { n: '币安永续', ms: 6000, u: 'https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=' + P.t + 'USDT&period=' + per + '&limit=' + n,
        p: function (j) { if (!Array.isArray(j) || !j.length) return null; return j.map(function (d) { return { t: +d.timestamp, long: num(d.longAccount), short: num(d.shortAccount), ratio: num(d.longShortRatio) }; }); } },
      { n: 'OKX永续', ms: 6000, u: 'https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=' + P.t + '&period=' + (per === '1h' ? '1H' : per.toUpperCase()) + '&limit=' + n,
        p: function (j) { var a = j && j.data; if (!Array.isArray(a) || !a.length) return null; return a.map(function (d) { var r = num(d[1]); return { t: +d[0], long: r ? r / (1 + r) : null, short: r ? 1 / (1 + r) : null, ratio: r }; }).sort(function (x, y) { return x.t - y.t; }); } }
    ]);
  }
  function oiHistory(pair, period, limit) {
    var P = pairOf(pair), per = period || '1h', n = limit || 24, key = 'oih:' + pair + ':' + per;
    return chain(key, [
      { n: '币安永续', ms: 6000, u: 'https://fapi.binance.com/futures/data/openInterestHist?symbol=' + P.t + 'USDT&period=' + per + '&limit=' + n,
        p: function (j) { if (!Array.isArray(j) || !j.length) return null; return j.map(function (d) { return { t: +d.timestamp, oi: num(d.sumOpenInterest), usd: num(d.sumOpenInterestValue) }; }); } },
      { n: 'OKX永续', ms: 6000, u: 'https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-volume?ccy=' + P.t + '&period=' + (per === '1h' ? '1H' : per.toUpperCase()) + '&limit=' + n,
        p: function (j) { var a = j && j.data; if (!Array.isArray(a) || !a.length) return null; return a.map(function (d) { return { t: +d[0], oi: num(d[1]), usd: num(d[2]) }; }).sort(function (x, y) { return x.t - y.t; }); } }
    ]);
  }
  function takerRatio(pair, period, limit) {
    var P = pairOf(pair), per = period || '1h', n = limit || 24, key = 'tk:' + pair + ':' + per;
    return chain(key, [
      { n: '币安永续', ms: 6000, u: 'https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=' + P.t + 'USDT&period=' + per + '&limit=' + n,
        p: function (j) { if (!Array.isArray(j) || !j.length) return null; return j.map(function (d) { return { t: +d.timestamp, ratio: num(d.buySellRatio), buy: num(d.buyVol), sell: num(d.sellVol) }; }); } },
      { n: 'OKX永续', ms: 6000, u: 'https://www.okx.com/api/v5/rubik/stat/taker-volume?ccy=' + P.t + '&instType=SWAP&period=' + (per === '1h' ? '1H' : per.toUpperCase()) + '&limit=' + n,
        p: function (j) { var a = j && j.data; if (!Array.isArray(a) || !a.length) return null; return a.map(function (d) { var b = num(d[2]), s = num(d[3]); return { t: +d[0], buy: b, sell: s, ratio: b && s ? b / s : null }; }).sort(function (x, y) { return x.t - y.t; }); } }
    ]);
  }

  /* ---------- 情绪 ---------- */
  function fearGreed() {
    return chainCloud('fng', 't=fng&limit=30', [
      { n: 'Alternative.me', ms: 6000, u: 'https://api.alternative.me/fng/?limit=30',
        p: function (j) { var a = j && j.data; if (!Array.isArray(a) || !a.length) return null; return a.map(function (d) { return { t: +d.timestamp * 1000, v: num(d.value), cls: d.value_classification }; }); } }
    ]);
  }

  /* 衍生品整包：http(s) 下由云端一次返回（pp/oi/fh/ls/oih/tkr），失败逐个回退浏览器直连 */
  function deriv(pair) {
    var p = pair || 'BTC';
    var direct = function () {
      return Promise.all([
        perp(p).then(function (r) { return ['pp', r]; }),
        openInterest(p).then(function (r) { return ['oi', r]; }),
        fundingHistory(p, 24).then(function (r) { return ['fh', r]; }),
        longShort(p, '1h', 24).then(function (r) { return ['ls', r]; }),
        oiHistory(p, '1h', 24).then(function (r) { return ['oih', r]; }),
        takerRatio(p, '1h', 24).then(function (r) { return ['tkr', r]; })
      ]).then(function (arr) { var out = {}; arr.forEach(function (x) { out[x[0]] = x[1]; }); return out; });
    };
    if (!CLOUD) return direct();
    return cloudFetch('t=deriv&pair=' + p + '&period=1h&limit=24').then(function (r) {
      var d = r.data || {}, out = {};
      ['pp', 'oi', 'fh', 'ls', 'oih', 'tkr'].forEach(function (k) {
        var x = d[k];
        out[k] = x && x.ok
          ? { ok: true, src: x.src || r.src, data: x.data, at: r.at, cached: false }
          : { ok: false, err: (x && x.err) || '云端未返回' };
      });
      return out;
    }).catch(function () { return direct(); });
  }

  /* 链上恐慌数据（云端聚合：恐惧贪婪 / 资金费率 / 多空比 / 主动买卖 / OI / 24h 爆仓 / ATR） */
  function panic(pair) {
    var p = pair || 'BTC', key = 'panic:' + p;
    if (!CLOUD) return Promise.resolve({ ok: false, err: '本地模式' });
    return cloudFetch('t=panic&pair=' + p).then(function (r) {
      cacheSet(key, r.src, r.data);
      return { ok: true, src: r.src, data: r.data, at: r.at, cached: false };
    }).catch(function () {
      var c = cacheGet(key, 0);
      if (c) return { ok: true, src: c.src, data: c.d, at: c.at, cached: true };
      return { ok: false, err: '云端不可用' };
    });
  }

  /* 空投数据（活跃空投列表 + 空投资讯，云端每日聚合）
     本地缓存 24 小时优先命中；仅 force=true（手动刷新）才跳过缓存强制重抓。 */
  function airdrop(force) {
    var key = 'airdrop', DAY = 24 * 3600e3;
    if (!CLOUD) return Promise.resolve({ ok: false, err: '本地模式' });
    if (!force) {
      var hit = cacheGet(key, DAY);
      if (hit) return Promise.resolve({ ok: true, src: hit.src, data: hit.d, at: hit.at, cached: true });
    }
    return cloudFetch('t=airdrop' + (force ? '&force=1' : '')).then(function (r) {
      cacheSet(key, r.src, r.data);
      return { ok: true, src: r.src, data: r.data, at: r.at, cached: false };
    }).catch(function () {
      var c = cacheGet(key, 0);
      if (c) return { ok: true, src: c.src, data: c.d, at: c.at, cached: true };
      return { ok: false, err: '云端不可用' };
    });
  }

  /* ---------- WebSocket 秒级多交易对现价推送（多交易所回退、断线重连） ----------
     一条连接订阅全部自选交易对，只推现价/24h 概览，驱动自选、顶部、关键价位、
     交易计划与模拟盘；K 线与因子仍走 REST 分层，避免高频轮询公开 REST 触发 429。
     任何交易所 WS 不可用时静默降级回 5 秒轮询。 */
  var WS_SOURCES = [
    {
      n: 'Gate·秒级',
      url: function () { return 'wss://api.gateio.ws/ws/v4/'; },
      sub: function (LIST) { return JSON.stringify({ time: Math.floor(Date.now() / 1000), channel: 'spot.tickers', event: 'subscribe', payload: LIST.map(function (t) { return t + '_USDT'; }) }); },
      parse: function (j) {
        var d = j && j.result;
        if (!d || !d.currency_pair) return null;
        var pair = String(d.currency_pair).replace(/_USDT$/, ''), p = num(d.last);
        if (!p) return null;
        var o = num(d.open_24h);
        return { pair: pair, p: p, chg: o ? (p / o - 1) * 100 : num(d.change_percentage), hi: num(d.high_24h), lo: num(d.low_24h), qvol: num(d.quote_volume), vwap: null };
      }
    },
    {
      n: 'Bybit·秒级',
      skip: ['OKB', 'ZEC'],   // Bybit 现货无这两个 USDT 交易对，整条订阅会被拒
      url: function () { return 'wss://stream.bybit.com/v5/public/spot'; },
      sub: function (LIST) { return JSON.stringify({ op: 'subscribe', args: LIST.map(function (t) { return 'tickers.' + t + 'USDT'; }) }); },
      parse: function (j) {
        var d = j && j.data;
        if (!d || !j.topic) return null;
        var pair = String(j.topic).replace(/^tickers\./, '').replace(/USDT$/, ''), p = num(d.lastPrice);
        if (!p) return null;
        return { pair: pair, p: p, chg: num(d.priceChangePercent), hi: num(d.highPrice24h), lo: num(d.lowPrice24h), qvol: num(d.turnover24h), vwap: null };
      }
    },
    {
      n: 'OKX·秒级',
      url: function () { return 'wss://ws.okx.com:443/ws/v5/public'; },
      sub: function (LIST) { return JSON.stringify({ op: 'subscribe', args: LIST.map(function (t) { return { channel: 'tickers', instId: t + '-USDT' }; }) }); },
      parse: function (j) {
        var d = j && j.data && j.data[0], pair = j && j.arg && j.arg.instId;
        if (!d || !pair) return null;
        pair = String(pair).replace(/-USDT$/, '');
        var p = num(d.last), o = num(d.open24h); if (!p) return null;
        return { pair: pair, p: p, chg: o ? (p / o - 1) * 100 : null, hi: num(d.high24h), lo: num(d.low24h), qvol: num(d.volCcy24h), vwap: null };
      }
    },
    {
      n: '币安·秒级',
      skip: ['OKB'],          // 币安无 OKBUSDT
      url: function (LIST) { return 'wss://stream.binance.com:9443/stream?streams=' + LIST.map(function (t) { return t.toLowerCase() + 'usdt@ticker'; }).join('/'); },
      sub: null,
      parse: function (j) {
        var d = j && j.data; if (!d || !d.s) return null;
        var p = num(d.c); if (!p) return null;
        return { pair: String(d.s).replace(/USDT$/, ''), p: p, chg: num(d.P), hi: num(d.h), lo: num(d.l), qvol: num(d.q), vwap: null };
      }
    }
  ];

  // 全源失败后的指数退避自动重试，无需手动重拉；连上并收到有效行情后清零
  var WS_BACKOFF = [3000, 6000, 12000, 24000, 30000];
  var WS_IDLE_MS = 15000;      // 15 秒无有效行情视为断线，主动重连
  var WS_FAIL_GAP = 600;       // 单源失败到下一个源的间隔，避免瞬间打穿所有源

  function streamPrices(list, onTick, onState) {
    var stopped = false, ws = null, idx = 0, retry = null, openTm = null, idleTm = null, lastByPair = {}, activeSrc = null;
    var attempt = 0, retryMs = 0;
    var LIST = (list && list.length ? list : ['BTC']).map(function (x) { return String(x).toUpperCase(); });
    var WANT = {};
    LIST.forEach(function (t) { WANT[t] = true; });
    function clear() {
      if (retry) { clearTimeout(retry); retry = null; }
      if (openTm) { clearTimeout(openTm); openTm = null; }
      if (idleTm) { clearTimeout(idleTm); idleTm = null; }
      if (ws) { try { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; ws.close(); } catch (e) {} ws = null; }
    }
    function schedule(fn, ms) {
      if (retry) clearTimeout(retry);
      retry = setTimeout(fn, ms);
    }
    function emitState(on, src, wait) {
      if (onState) onState(on, src, { attempt: attempt, retryMs: wait || 0 });
    }
    function armIdle() {
      if (idleTm) clearTimeout(idleTm);
      idleTm = setTimeout(function () { next(); }, WS_IDLE_MS);
    }
    function next(delay) {
      if (stopped) return;
      if (delay) { schedule(function () { next(0); }, delay); return; }
      var wasActive = activeSrc;
      activeSrc = null;
      clear();
      if (wasActive) emitState(false, null, 0);
      if (typeof document !== 'undefined' && document.hidden) { schedule(function () { next(0); }, 5000); return; }
      if (idx >= WS_SOURCES.length) {
        idx = 0;
        attempt++;
        retryMs = WS_BACKOFF[Math.min(attempt - 1, WS_BACKOFF.length - 1)];
        emitState(false, null, retryMs);
        schedule(function () { next(0); }, retryMs);
        return;
      }
      var s = WS_SOURCES[idx++];
      var subList = s.skip ? LIST.filter(function (t) { return s.skip.indexOf(t) < 0; }) : LIST;
      try { ws = new WebSocket(s.url(subList)); }
      catch (e) { schedule(function () { next(0); }, WS_FAIL_GAP); return; }
      var cur = ws;
      openTm = setTimeout(function () { if (ws === cur) next(WS_FAIL_GAP); }, 8000);
      cur.onopen = function () {
        if (stopped || ws !== cur) return;
        if (openTm) { clearTimeout(openTm); openTm = null; }
        try { if (s.sub) cur.send(s.sub(subList)); } catch (e) { next(WS_FAIL_GAP); return; }
        armIdle();
      };
      cur.onmessage = function (ev) {
        if (stopped || ws !== cur) return;
        var j; try { j = JSON.parse(ev.data); } catch (e) { return; }
        var d = s.parse(j);
        if (!d || !WANT[d.pair]) return;
        var t = now();
        if (lastByPair[d.pair] && t - lastByPair[d.pair] < 400) return;  // 每对节流到最多约 2.5 次/秒
        lastByPair[d.pair] = t;
        var first = !activeSrc;
        activeSrc = s.n;
        attempt = 0; retryMs = 0;
        armIdle();
        if (first) emitState(true, s.n, 0);
        if (onTick) onTick(d.pair, d, s.n, t);
      };
      cur.onerror = function () { if (ws === cur) next(WS_FAIL_GAP); };
      cur.onclose = function () { if (ws === cur) next(WS_FAIL_GAP); };
    }
    // 切回页面立即重连，不等下一个轮询周期
    function onVis() {
      if (stopped || (typeof document !== 'undefined' && document.hidden) || activeSrc) return;
      if (retry) { clearTimeout(retry); retry = null; }
      next(0);
    }
    if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', onVis);
    next(0);
    return {
      close: function () {
        stopped = true; clear();
        if (typeof document !== 'undefined' && document.removeEventListener) document.removeEventListener('visibilitychange', onVis);
      },
      active: function () { return !!activeSrc; },
      src: function () { return activeSrc; },
      retryInfo: function () { return { attempt: attempt, retryMs: retryMs, active: !!activeSrc, src: activeSrc }; }
    };
  }
  // 单对兼容包装
  function streamPrice(pair, onTick, onState) {
    return streamPrices([pair], function (p, tk, src, at) { if (p === pair) onTick(tk, src, at); }, onState);
  }

  /* ---------- 套利监控快照（现货多所盘口 + 永续标记价/资金费率，纯只读公开接口） ---------- */
  function arbSnapshot(pair) {
    var P = pairOf(pair), T = P.t + '_USDT', sym = P.t + 'USDT', inst = P.t + '-USDT';
    var SPOT = [
      { n: 'Gate', u: 'https://api.gateio.ws/api/v4/spot/tickers?currency_pair=' + T,
        p: function (j) { var d = Array.isArray(j) && j[0]; if (!d) return null; var b = num(d.highest_bid), a = num(d.lowest_ask); return b && a ? { bid: b, ask: a, last: num(d.last) } : null; } },
      { n: 'OKX', u: 'https://www.okx.com/api/v5/market/ticker?instId=' + inst,
        p: function (j) { var d = j && j.data && j.data[0]; if (!d) return null; var b = num(d.bidPx), a = num(d.askPx); return b && a ? { bid: b, ask: a, last: num(d.last) } : null; } },
      { n: 'Bybit', u: 'https://api.bybit.com/v5/market/tickers?category=spot&symbol=' + sym,
        p: function (j) { var d = j && j.result && j.result.list && j.result.list[0]; if (!d) return null; var b = num(d.bid1Price), a = num(d.ask1Price); return b && a ? { bid: b, ask: a, last: num(d.lastPrice) } : null; } },
      { n: '币安', u: 'https://api.binance.com/api/v3/ticker/bookTicker?symbol=' + sym,
        p: function (j) { var b = num(j.bidPrice), a = num(j.askPrice); return b && a ? { bid: b, ask: a, last: null } : null; } }
    ];
    var PERP = [
      { n: 'Gate永续', u: 'https://api.gateio.ws/api/v4/futures/usdt/contracts/' + T,
        p: function (j) { var m = num(j.mark_price); if (!m) return null; return { mark: m, index: num(j.index_price), funding: num(j.funding_rate), nextFunding: j.funding_next_apply ? +j.funding_next_apply * 1000 : null }; } },
      { n: 'OKX永续', u: 'https://www.okx.com/api/v5/public/funding-rate?instId=' + inst + '-SWAP',
        p: function (j) { var d = j && j.data && j.data[0]; if (!d) return null; return { mark: null, index: null, funding: num(d.fundingRate), nextFunding: +d.fundingTime || null }; } }
    ];
    function one(s) {
      return get(s.u, 6000).then(function (j) { var d = s.p(j); return d ? { n: s.n, d: d } : null; }).catch(function () { return null; });
    }
    return Promise.all(SPOT.map(one).concat(PERP.map(one))).then(function (rs) {
      var spot = {}, perp = null;
      rs.forEach(function (r) {
        if (!r) return;
        if (r.n === 'Gate永续' || r.n === 'OKX永续') { if (!perp || (r.d.mark && !perp.mark)) perp = Object.assign({ n: r.n }, r.d); }
        else spot[r.n] = r.d;
      });
      var buy = null, sell = null;
      Object.keys(spot).forEach(function (n) {
        if (!buy || spot[n].ask < buy.ask) buy = { n: n, p: spot[n].ask };
        if (!sell || spot[n].bid > sell.bid) sell = { n: n, p: spot[n].bid };
      });
      var grossPct = buy && sell && buy.p > 0 ? (sell.p - buy.p) / buy.p * 100 : null;
      return { ok: true, at: now(), pair: pair, spot: spot, perp: perp, buy: buy, sell: sell, grossPct: grossPct };
    });
  }

  /* 全所永续合约快照（一次请求拿全部交易对的标记价/资金费率/下次结算时间） */
  function arbContracts() {
    return get('https://api.gateio.ws/api/v4/futures/usdt/contracts', 8000).then(function (j) {
      if (!Array.isArray(j)) return null;
      var out = {};
      j.forEach(function (x) {
        if (!x || !x.name || x.name.slice(-5) !== '_USDT') return;
        var m = num(x.mark_price), f = num(x.funding_rate);
        if (!m || f === null) return;
        out[x.name.slice(0, -5)] = {
          mark: m, index: num(x.index_price), funding: f,
          nextFunding: x.funding_next_apply ? +x.funding_next_apply * 1000 : null
        };
      });
      return out;
    }).catch(function () { return null; });
  }

  /* ---------- 状态登记（供 UI 显示时效） ---------- */
  function mark(name, res) {
    state.feeds[name] = { ok: !!(res && res.ok), src: res && res.src || null, at: res && res.at || null, cached: !!(res && res.cached), err: res && res.err || null };
    return res;
  }
  function feed(name) { return state.feeds[name] || null; }
  /* 下一次资金费结算时间：交易所给的时间已过期时，按 8 小时整点推算并标记 approx */
  function nextFunding(ms) {
    var t = Date.now();
    if (ms && ms > t) return { ms: ms, approx: false };
    var u = (t / 1000) % 28800;
    return { ms: t + (28800 - u) * 1000, approx: true };
  }

  return {
    PAIRS: PAIRS, TF: TF, state: state,
    stamp: stamp, hm: hm, tfOf: tfOf, pairOf: pairOf, num: num, nextFunding: nextFunding,
    klines: klines, ticker: ticker, quotes: quotes, depth: depth, trades: trades,
    perp: perp, openInterest: openInterest, fundingHistory: fundingHistory,
    longShort: longShort, oiHistory: oiHistory, takerRatio: takerRatio, fearGreed: fearGreed,
    deriv: deriv, panic: panic, airdrop: airdrop,
    mark: mark, feed: feed, cacheGet: cacheGet, streamPrices: streamPrices, streamPrice: streamPrice,
    arbSnapshot: arbSnapshot, arbContracts: arbContracts
  };
})();
