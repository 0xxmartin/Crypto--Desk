/* ------------------------------------------------------------------
   GET /api/live —— 云端实时行情 / 衍生品 / 恐慌数据（Cloudflare 边缘聚合）
   查询参数：
     t=klines&pair=BTC&tf=15m&limit=120
     t=ticker&pair=BTC
     t=quotes
     t=deriv&pair=BTC&period=1h&limit=24
     t=fng&limit=30
     t=panic&pair=BTC
     t=airdrop（活跃空投列表 + 空投资讯）
   数据源：Gate 现货/永续 → Bybit → HTX → Alternative.me（全部公开接口）。
   边缘 Cache API 短缓存（行情/K线 8–12s、衍生品 15s、情绪 300s、恐慌 25s）；
   空投（t=airdrop）较慢，改为 KV 持久缓存 24 小时，一天只抓一次，force=1 可强制刷新。
   源不可用时返回 { ok:false }，由前端回退到浏览器直连多源链路。
------------------------------------------------------------------- */
import {
  liveKlines, liveTicker, liveQuotes, liveDeriv, liveFearGreed, livePanic, liveAirdrops
} from '../_lib/core.js';

const TTL = { klines: 12, ticker: 8, quotes: 12, deriv: 15, fng: 300, panic: 25, airdrop: 86400 };
const AIRDROP_KV = 'airdrop:live';
const AIRDROP_DAY = 24 * 3600e3;

function jsonResponse(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*'
    }
  });
}

export async function onRequestGet(context) {
  const request = context.request;
  const url = new URL(request.url);
  const type = (url.searchParams.get('t') || 'panic').toLowerCase();
  const pair = (url.searchParams.get('pair') || 'BTC').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8) || 'BTC';
  const tf = (url.searchParams.get('tf') || '15m').toLowerCase().replace(/[^0-9a-z]/g, '');
  const period = (url.searchParams.get('period') || '1h').toLowerCase().replace(/[^0-9a-z]/g, '');
  const defLimit = type === 'fng' ? 30 : type === 'deriv' ? 24 : 120;
  const limit = Math.max(2, Math.min(500, parseInt(url.searchParams.get('limit'), 10) || defLimit));
  const force = url.searchParams.get('force') === '1';
  const env = context.env || {};

  // 空投慢聚合：先查 KV 持久化缓存（24 小时内直接返回），force=1 跳过
  if (type === 'airdrop' && !force && env.DAILY_KV) {
    try {
      const raw = await env.DAILY_KV.get(AIRDROP_KV);
      if (raw) {
        const j = JSON.parse(raw);
        if (j && j.data && j.at && (Date.now() - j.at) < AIRDROP_DAY) {
          const body = Object.assign({}, j.out || {
            ok: true, src: j.src, at: j.at, data: j.data
          }, { cached: true, kv: true });
          return jsonResponse(body, 200);
        }
      }
    } catch (e) { /* KV 异常时回退到重新抓取 */ }
  }

  const cacheUrl = url.origin + '/__live_cache?v=9&t=' + type + '&pair=' + pair + '&tf=' + tf + '&period=' + period + '&limit=' + limit;
  const cacheKey = new Request(cacheUrl, { method: 'GET' });
  let cache = null;
  try { if (typeof caches !== 'undefined' && caches.default) cache = caches.default; } catch (e) { cache = null; }
  if (cache && !force) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const body = await hit.json();
        body.cached = true;
        return jsonResponse(body, 200);
      }
    } catch (e) { /* 缓存异常时忽略，直接重建 */ }
  }

  const started = Date.now();
  let out;
  try {
    if (type === 'klines') {
      const r = await liveKlines(pair, tf, limit);
      out = { ok: true, src: r.src, at: Date.now(), data: r.data };
    } else if (type === 'ticker') {
      const r = await liveTicker(pair);
      out = { ok: true, src: r.src, at: Date.now(), data: r.data };
    } else if (type === 'quotes') {
      const r = await liveQuotes();
      out = { ok: true, src: r.src, at: Date.now(), data: r.data };
    } else if (type === 'deriv') {
      const d = await liveDeriv(pair, period, limit);
      out = { ok: true, src: 'Gate/Bybit 永续 · 云端', at: Date.now(), data: d };
    } else if (type === 'fng') {
      const r = await liveFearGreed(limit);
      out = { ok: true, src: r.src, at: Date.now(), data: r.data };
    } else if (type === 'panic') {
      const r = await livePanic(pair);
      out = { ok: true, src: r.src, at: r.at || Date.now(), data: r.data };
    } else if (type === 'airdrop') {
      const r = await liveAirdrops(env);
      out = { ok: true, src: r.src, at: r.at || Date.now(), data: r.data };
      if (env.DAILY_KV && out.ok) {
        try {
          const p = env.DAILY_KV.put(AIRDROP_KV, JSON.stringify({ at: Date.now(), src: out.src, data: out.data, out: out }), { expirationTtl: 172800 });
          if (context.waitUntil) context.waitUntil(p); else await p;
        } catch (e) { /* KV 写失败不影响本次返回 */ }
      }
    } else {
      return jsonResponse({ ok: false, err: 'unknown type: ' + type }, 400);
    }
  } catch (e) {
    return jsonResponse({ ok: false, err: String((e && e.message) || e), ms: Date.now() - started, at: Date.now() }, 200);
  }
  out.ms = Date.now() - started;

  if (cache) {
    try {
      const ttl = TTL[type] || 12;
      const copy = new Response(JSON.stringify(out), {
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'public, max-age=' + ttl
        }
      });
      const p = cache.put(cacheKey, copy);
      if (context.waitUntil) context.waitUntil(p);
      else await p;
    } catch (e) { /* 缓存写失败不影响返回 */ }
  }
  return jsonResponse(out, 200);
}
