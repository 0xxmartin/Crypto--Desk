/* ------------------------------------------------------------------
   GET /api/daily —— 同源返回云端每日快照（KV: DAILY_KV / key: daily）
   - 正常情况下直接读 KV（由 crypto-desk-cron Worker 在北京时间每小时整点写入）；
   - 快照缺失或已落后于最近整点（如 Cron 未执行）时，在本 Function 内即时重建一次并写回 KV；
   - 重建失败则原样返回旧快照，前端继续回退到静态 daily.js。
   核心逻辑在 ../_lib/core.js（由 cloud/core.js 同步而来）。
------------------------------------------------------------------- */
import { buildSnapshot, isDueForRefresh } from '../_lib/core.js';

let inflight = null;

function rebuild(env) {
  if (!inflight) {
    inflight = (async function () {
      try {
        const snap = await buildSnapshot(Date.now(), { trigger: 'pages-ondemand' });
        await env.DAILY_KV.put('daily', JSON.stringify(snap));
        return snap;
      } finally {
        inflight = null;
      }
    })();
  }
  return inflight;
}

export async function onRequestGet(context) {
  const env = context.env || {};
  const url = new URL(context.request.url);
  const force = url.searchParams.get('refresh') === '1';
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*'
  };
  let snap = null;
  try {
    if (env.DAILY_KV) {
      const raw = await env.DAILY_KV.get('daily');
      if (raw) snap = JSON.parse(raw);
    }
  } catch (e) { snap = null; }

  let refreshed = false, error = null;
  if (force || isDueForRefresh(snap, Date.now())) {
    if (env.DAILY_KV) {
      try {
        const fresh = await rebuild(env);
        if (fresh && fresh.generatedAt) { snap = fresh; refreshed = true; }
      } catch (e) { error = String(e && e.message || e); }
    } else {
      error = 'DAILY_KV binding missing';
    }
  }
  return new Response(JSON.stringify({
    ok: !!(snap && snap.generatedAt),
    refreshed: refreshed,
    error: error,
    servedAt: new Date().toISOString(),
    data: snap
  }), { headers: headers });
}
