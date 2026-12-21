/* ------------------------------------------------------------------
   crypto-desk-cron：Cloudflare Worker（仅定时/手动触发，不服务页面）
   - scheduled：每小时 UTC 整点（北京时间整点）抓取公开数据，
     生成快照写入 KV 的 "daily" 键；电脑关机也照常运行。
   - fetch /run?key=...：手动立即刷新一次（部署后灌入首份快照 / 排查用）。
   - fetch /daily.json：查看当前 KV 快照。
   核心逻辑在 ./core.js（由 cloud/core.js 同步而来）。
------------------------------------------------------------------- */
import { buildSnapshot } from './core.js';

async function refresh(env, trigger) {
  const snap = await buildSnapshot(Date.now(), { trigger: trigger });
  await env.DAILY_KV.put('daily', JSON.stringify(snap));
  return snap;
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(refresh(env, 'cron').catch(function (e) {
      console.error('cron refresh failed: ' + (e && e.message || e));
    }));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/run') {
      const key = url.searchParams.get('key') || '';
      if (!env.RUN_KEY || key !== env.RUN_KEY) return new Response('forbidden', { status: 403 });
      try {
        const snap = await refresh(env, 'manual');
        return Response.json({ ok: true, snapshot: snap });
      } catch (e) {
        return Response.json({ ok: false, error: String(e && e.message || e) }, { status: 500 });
      }
    }
    if (url.pathname === '/daily.json') {
      const raw = await env.DAILY_KV.get('daily');
      return new Response(raw || '{}', { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
    }
    return new Response('crypto-desk-cron: 每小时整点刷新（UTC+8）', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
};
