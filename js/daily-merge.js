/* ------------------------------------------------------------------
   把云端快照（window.DAILY_CLOUD）合并进静态研究快照（window.DAILY）
   约定：
   - 仅当云端快照的 generatedAt 晚于静态快照时才生效（静态更新则保持 daily.js 原样）；
   - 云端只覆盖它真实抓到的字段：generatedAt / source / stocks / news（若有）/
     trade.asof / trade.h24 / trade.micro 中的 funding、oi、liquidation、fearGreed、atr /
     candlesLast / call、transcript、seedNotes（云端规则引擎生成的纪要）；
   - 静态快照独有的其余链上指标（etfFlow、exchangeFlow、mvrv）保留原值并标记 stale=true，
     避免旧读数冒充当日快照；
   - 合并结果直接替换 window.DAILY，data.js / summary.js 无需改动即可读取。
------------------------------------------------------------------- */
(function () {
  var S = window.DAILY, C = window.DAILY_CLOUD;
  if (!S || !C || !C.generatedAt) return;
  function ts(g) {
    var m = /(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/.exec(String(g || ''));
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 8, +m[5]) : 0;
  }
  if (ts(C.generatedAt) <= ts(S.generatedAt)) return;

  var M;
  try { M = JSON.parse(JSON.stringify(S)); } catch (e) { return; }

  M.generatedAt = C.generatedAt;
  M.source = (C.source || 'Cloudflare 云端定时刷新')
    + (C.call && C.call.title ? ' ｜ 云端纪要由规则引擎自动整理' : ' ｜ 观点摘要沿用 ' + (S.generatedAt || '上一期'));
  M.cloud = { slot: C.slot || '', updatedAt: C.updatedAt || '', trigger: C.trigger || '' };

  if (C.stocks) {
    M.stocks = M.stocks || {};
    Object.keys(C.stocks).forEach(function (t) {
      var q = C.stocks[t], b = M.stocks[t] || {};
      if (!q || typeof q.p !== 'number' || !isFinite(q.p)) return;
      M.stocks[t] = {
        p: q.p,
        chg: (typeof q.chg === 'number' && isFinite(q.chg)) ? q.chg : (b.chg || 0),
        src: q.src || b.src || '云端',
        asof: q.asof || b.asof || ''
      };
    });
  }

  if (C.news && C.news.length) M.news = C.news.slice();

  M.trade = M.trade || {};
  if (C.trade) {
    if (C.trade.asof) M.trade.asof = C.trade.asof;
    if (C.trade.h24 && isFinite(C.trade.h24.hi) && isFinite(C.trade.h24.lo)) M.trade.h24 = { hi: C.trade.h24.hi, lo: C.trade.h24.lo };
    if (C.trade.micro) {
      var base = M.trade.micro || (M.trade.micro = {});
      var fresh = {};
      Object.keys(C.trade.micro).forEach(function (k) {
        var x = C.trade.micro[k];
        if (!x || x.v === undefined || x.v === null || x.v === '') return;
        fresh[k] = 1;
        base[k] = { v: x.v, d: x.d || '', note: x.note || '', src: x.src || '', stale: !!x.stale };
      });
      Object.keys(base).forEach(function (k) {
        if (!fresh[k] && base[k] && typeof base[k] === 'object') base[k].stale = true;
      });
    }
  }

  if (C.candlesLast && C.candlesLast.d) M.candlesLast = C.candlesLast;

  // 云端规则引擎生成的纪要 / 转写 / 要点（v2 快照起）：整体替换静态内容，日期随快照推进
  if (C.call && C.call.title) M.call = C.call;
  if (C.transcript && C.transcript.length) M.transcript = C.transcript;
  if (C.seedNotes && C.seedNotes.length) M.seedNotes = C.seedNotes;

  window.DAILY = M;
  window.DAILY_MERGED_FROM = 'cloud:' + C.generatedAt;
})();
