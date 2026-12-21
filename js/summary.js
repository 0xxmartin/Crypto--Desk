/* 每日观点摘要页渲染：只读 daily.js / data.js，不修改任何数据 */
(function () {
  var D = window.DAILY || {};
  var BASE = window.DATA || {};
  var call = D.call || BASE.call || {};
  var tr = (D.transcript && D.transcript.length ? D.transcript : BASE.transcript) || [];
  var notes = (D.seedNotes && D.seedNotes.length ? D.seedNotes : BASE.seedNotes) || [];
  var stocks = BASE.stocks || [];
  var micro = (D.trade && D.trade.micro) || {};
  var baseMicro = (BASE.trade && BASE.trade.micro) || [];
  var names = ['funding', 'oi', 'liquidation', 'etfFlow', 'exchangeFlow', 'mvrv', 'fearGreed', 'atr'];

  function m(k, i) { return micro[k] || baseMicro[i] || {}; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function num(n, d) { return typeof n === 'number' && isFinite(n) ? n.toFixed(d === undefined ? 2 : d) : '—'; }
  function usd(n, d) {
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 });
  }
  function ints(n) { return typeof n === 'number' && isFinite(n) ? Math.round(n).toLocaleString('en-US') : '—'; }
  function pct(n) { return (n >= 0 ? '+' : '') + num(n, 2) + '%'; }
  function sign(n) { return n > 0 ? 'pos' : n < 0 ? 'neg' : 'neu'; }
  function set(id, html) { var el = document.getElementById(id); if (el) el.innerHTML = html; }
  function text(id, s) { var el = document.getElementById(id); if (el) el.textContent = s || ''; }

  /* 页眉 */
  var date = call.date || (D.generatedAt || '').slice(0, 10) || '';
  text('ttl', call.title || '每日观点摘要');
  text('sub', (date ? date + ' · ' : '') + (call.speaker || ''));
  text('stamp', '数据生成 ' + (D.generatedAt || BASE.dailyAt || '—'));
  text('warn', call.source || '基于公开资料整理 · 非真实录音');

  /* 关键数字 */
  var btc = stocks.filter(function (s) { return s.t === 'BTC'; })[0] || stocks[0] || {};
  var h24 = (D.trade && D.trade.h24) || (BASE.trade && BASE.trade.h24) || {};
  var fg = m('fearGreed', 6), lq = m('liquidation', 2), fund = m('funding', 0), oi = m('oi', 1);
  var k = [
    { l: 'BTC 现价', v: usd(btc.p, 1), d: pct(btc.chg || 0), cls: sign(btc.chg || 0) },
    { l: '24h 区间', v: ints(h24.lo) + '–' + ints(h24.hi), d: '低 — 高' },
    { l: '恐惧贪婪', v: fg.v || '—', d: fg.d || '' },
    { l: '资金费率', v: fund.v || '—', d: '每 8 小时' },
    { l: '未平仓量', v: oi.v || '—', d: oi.d || '' },
    { l: '24h 爆仓', v: lq.v || '—', d: lq.d || '' }
  ];
  set('kpis', k.map(function (x) {
    return '<div class="kpi"><div class="l">' + esc(x.l) + '</div><div class="v mono ' + (x.cls || '') + '">' + esc(x.v) + '</div><div class="d">' + esc(x.d) + '</div></div>';
  }).join(''));

  /* 核心观点：每条带回引来源与驱动因子 */
  var srcMap = {};
  tr.forEach(function (l) { srcMap[l.id] = l.src || ''; });
  set('notes', notes.map(function (n, i) {
    var srcs = (n.src || []).map(function (id) { return srcMap[id] || id; }).filter(Boolean);
    var uniq = srcs.filter(function (x, j) { return srcs.indexOf(x) === j; });
    return '<div class="note"><div class="tx">' + (i + 1) + '. ' + esc(n.text) + '</div>' +
      '<div class="meta"><span class="drv">' + esc(n.drv || '#1') + '</span><span class="src">来源：' + esc(uniq.join(' / ') || '公开资料') + '</span></div></div>';
  }).join(''));
  text('notes-count', notes.length + ' 条 · 已按驱动因子标注');

  /* 关键价位与执行纪律优先取当日转写稿中的专家结论 */
  function expert(id) {
    var l = tr.filter(function (x) { return x.id === id; })[0];
    return l ? l.text : '';
  }
  var experts = tr.filter(function (x) { return x.sp === 'Expert'; });
  // 关键价位：在最近几位专家（除最后一句总结外）的发言里挑“价位词 + 价格数字”最密集的一句，不写死某一天的句子 id
  function levelScore(t) {
    t = String(t || '');
    var kw = (t.match(/区间|支撑|阻力|防线|关口|买单墙|破位|反弹|回踩|清算/g) || []).length;
    var px = (t.match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?\s*万/g) || []).length;
    return kw * 3 + px;
  }
  var pool = experts.length > 1 ? experts.slice(-5, -1) : experts;
  var bestLine = null, bestScore = 0;
  pool.forEach(function (l) { var sc = levelScore(l.text); if (sc > bestScore) { bestScore = sc; bestLine = l; } });
  var levels = bestLine && bestScore >= 3 ? bestLine.text : (expert('t20') || (experts.length > 2 ? experts[experts.length - 2].text : ''));
  var discipline = expert('t26') || (experts.length ? experts[experts.length - 1].text : '');
  set('levels', esc(levels || '—'));
  set('discipline', esc(discipline || '—'));

  /* 页脚来源与免责声明 */
  var used = [];
  notes.forEach(function (n) {
    (n.src || []).forEach(function (id) { if (srcMap[id]) used.push(srcMap[id]); });
  });
  var uniqUsed = used.filter(function (x, i) { return used.indexOf(x) === i; });
  text('sources', '观点来源：' + (uniqUsed.join(' / ') || D.source || '公开资料') +
    '　|　行情与微观数据：' + (D.source || 'CoinGecko / CoinGlass / Gate'));
  text('disclaimer', (call.disclaimer || '基于公开报道整理的模拟对话，不代表任何真实人物的发言') +
    '。本页为每日快照：实时行情、订单簿、资金费率与未平仓量请以监控台为准。本页仅供研究参考，不构成投资建议；实盘前请二次核实数据。');

  document.title = (call.title || '每日观点摘要') + ' · ' + date;
})();
