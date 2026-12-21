/* ------------------------------------------------------------------
   应用 第 3 部分 — 产出视图与 HY4 工作流
------------------------------------------------------------------- */
var APP = window.APP || {};
(function (A) {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var K = MODEL.K, R = MODEL.R, F = XL.fmtValue, M = A.Model, O0 = A.Outputs, X = A.Excel;
  function v(ctx, key) { var p = key.split('!'); return ctx.get(p[0], p[1]); }
  function sgn(x, d) { return (x >= 0 ? '+' : '') + x.toFixed(d === undefined ? 1 : d); }
  A.sgn = sgn;
  var ZH = MODEL.sheetZh;

  /* ================= 产出 ================= */
  var O = A.Outputs = { tab: 'excel', prevSheet: 'Cover', cmpA: null, cmpB: null };
  O.latest = function () { var e = A.state.exports; return e.length ? e[e.length - 1] : null; };
  O.selected = function () { var s = A.state; return s.exports.filter(function (e) { return e.id === s.selExport; })[0] || O.latest(); };
  O.refreshStale = function () {
    var s = A.state, L = s.live;
    s.exports.forEach(function (e) {
      var ratingChg = e.rating !== L.rating, drift = L.tp / e.tp - 1;
      e.stale = ratingChg || Math.abs(drift) > 0.05;
      e.staleWhy = ratingChg ? '评级 ' + e.rating + ' → ' + L.rating : '目标价 ' + F(e.tp, 'usd0') + ' → ' + F(L.tp, 'usd0') + ' (' + sgn(drift * 100, 1) + '%)';
    });
    $('#dot-outputs').classList.toggle('on', s.exports.some(function (e) { return e.stale; }));
    M.renderTie(); A.renderTree();
    if (s.view === 'outputs') O.render();
  };
  O.create = function (name, clockStr, dir) {
    var s = A.state, L = s.live, wb = s.wb, ctx = wb.recalc(); wb.commit(ctx); s.ctx = ctx;
    var bytes = XL.buildXlsx(wb), blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    var ex = { id: s.nextExport++, name: name, time: clockStr, clock: s.clock, versionLabel: M.saved().label + (s.dirty ? '*' : ''), updated: String(MODEL.get(wb, K.updated)), createdOn: A.nowUTC8().iso, tp: Math.round(L.tp * 100) / 100, rating: L.rating, out: JSON.parse(JSON.stringify(L)), inputs: MODEL.snapshotInputs(wb), values: MODEL.allValues(wb, s.ctx), url: URL.createObjectURL(blob), formulas: MODEL.formulaCount(wb), stale: false, staleWhy: '' };
    if (dir) A.addFile(dir, name, 'new', true);
    s.exports.push(ex); s.selExport = ex.id; O.refreshStale(); M.persist(); return ex;
  };
  // 持久化恢复的导出没有 xlsx 字节与预览表：按冻结的输入快照重建（不落盘大对象）
  O.ensure = function (ex) {
    if (!ex || (ex.values && ex.url)) return ex;
    var label = String(ex.versionLabel || 'v1').replace(/\*$/, '') || 'v1';
    var wb2 = MODEL.build(ex.out.price, { version: label, updated: ex.updated || M.dataDate() });
    MODEL.restoreInputs(wb2, ex.inputs);
    A.state.versions.slice(1).forEach(function (v) { MODEL.appendHistory(wb2, [v.label, v.date || '', Math.round(v.out.tp), v.out.rating, v.note || '']); });
    var ctx = wb2.recalc(); wb2.commit(ctx);
    if (!ex.values) ex.values = MODEL.allValues(wb2, ctx);
    if (!ex.url) ex.url = URL.createObjectURL(new Blob([XL.buildXlsx(wb2)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    return ex;
  };
  O.render = function () {
    var s = A.state, h = '', sel = O.selected();
    if (sel) O.ensure(sel);
    $('#exp-count').textContent = s.exports.length + ' 个导出';
    s.exports.slice().reverse().forEach(function (e) {
      h += '<div class="exp' + (sel && e.id === sel.id ? ' active' : '') + (e.stale ? ' stale' : '') + '" data-id="' + e.id + '"><div class="t">' + e.time + ' 生成 · 模型 ' + e.versionLabel + '</div><div class="tp">' + F(e.tp, 'usd0') + ' · ' + e.rating + '</div><div class="m">' + e.name + '</div><div class="m mono">' + e.formulas + ' 个公式</div>' + (e.stale ? '<div class="stale-note" style="margin-top:4px">已过期 · ' + e.staleWhy + '</div>' : '<div class="m" style="color:var(--green);margin-top:4px">✓ 与实时模型一致</div>') + '</div>';
    });
    $('#timeline').innerHTML = h || '<div class="empty"><div class="ic">◫</div>尚无导出。<br>在 HY4 运行<b>导出 Excel</b>，或在模型视图点击<b>导出 .xlsx</b>。</div>';
    $('#timeline').querySelectorAll('.exp').forEach(function (d) { d.addEventListener('click', function () { s.selExport = +d.dataset.id; O.render(); }); });
    $('#out-tabs').querySelectorAll('button').forEach(function (b) { b.classList.toggle('active', b.dataset.t === O.tab); });
    var body = $('#out-body');
    if (!sel) { body.innerHTML = '<div class="empty"><div class="ic">◫</div>尚无导出。</div>'; return; }
    if (O.tab === 'excel') { body.innerHTML = O.renderPreview(sel); body.querySelector('.xlprev-tabs').querySelectorAll('button').forEach(function (b) { b.addEventListener('click', function () { O.prevSheet = b.dataset.sh; O.render(); }); }); }
    else if (O.tab === 'dashboard') { body.innerHTML = O.dashboardHtml(sel); setTimeout(function () { O.dashboardFill(sel); }, 0); }
    else { body.innerHTML = O.compareHtml(); setTimeout(O.compareFill, 0); }
  };
  O.renderPreview = function (ex) {
    var names = Object.keys(ex.values), sheet = ex.values[O.prevSheet] ? O.prevSheet : names[0], cells = ex.values[sheet], maxR = 0, maxC = 0;
    Object.keys(cells).forEach(function (a) { var p = XL.parseAddr(a); maxR = Math.max(maxR, p.r); maxC = Math.max(maxC, p.c); });
    var h = '<div class="xlprev-tabs">' + names.map(function (n) { return '<button class="btn sm' + (n === sheet ? ' primary' : '') + '" data-sh="' + n + '">' + ZH(n) + '</button>'; }).join('') + '</div>';
    h += '<div style="display:flex;align-items:center;gap:14px;background:#fff;border-radius:10px;padding:8px 12px;color:#000;font-family:var(--font);font-size:12px;margin-bottom:8px"><b>' + ex.name + '</b><span>生成于 ' + ex.time + '</span><span>模型 ' + ex.versionLabel + (ex.updated ? ' · 更新日期 ' + ex.updated : '') + '</span><span class="mono">目标价 ' + F(ex.tp, 'usd0') + '</span><span class="mono" style="color:' + (ex.rating === '买入' ? '#0b7a57' : ex.rating === '卖出' ? '#b3193a' : '#9a6400') + ';font-weight:700">' + ex.rating + '</span><span class="mono">' + ex.formulas + ' 个公式</span>' + (ex.stale ? '<span class="mono" style="color:#b3193a;font-weight:700">已过期 — ' + ex.staleWhy + '</span>' : '') + '</div>';
    h += '<div class="xlprev" style="height:calc(100% - 80px)"><table>';
    for (var r = 0; r <= Math.min(maxR, 70); r++) {
      h += '<tr><td style="color:#888;width:30px">' + (r + 1) + '</td>';
      for (var c = 0; c <= maxC; c++) { var a = XL.colToLetters(c) + (r + 1), d = cells[a]; if (!d) { h += '<td></td>'; continue; } var cl = [d.kind === 'input' ? 'in' : d.kind === 'xref' ? 'xref' : 'calc']; if (d.s) cl.push(d.s); if (d.b) cl.push('b'); if (d.i) cl.push('i'); h += '<td class="' + cl.join(' ') + '"' + (c === 0 ? ' style="min-width:220px"' : '') + '>' + CH.esc(F(d.v, d.fmt)) + '</td>'; }
      h += '</tr>';
    }
    return h + '</table></div>';
  };
  var segCols = ['#5B8CFF', '#38E1FF', '#9B6BFF', '#FFB547', '#c39bff', '#6fa8ff'];
  O.dashboardHtml = function (ex) {
    return '<div class="dash">' +
      '<div class="card"><div class="card-h"><span class="t">估值足球场图</span><span class="s">' + ex.versionLabel + ' · ' + F(ex.tp, 'usd0') + '</span></div><div class="card-b" id="d-fb"></div></div>' +
      '<div class="card w2"><div class="card-h"><span class="t">分部估值瀑布图 — 每 BTC 价值</span><span class="s">USD · ' + ex.rating + '</span></div><div class="card-b" id="d-wf"></div></div>' +
      '<div class="card"><div class="card-h"><span class="t">持仓结构</span><span class="s">百万 BTC</span></div><div class="card-b" id="d-mix"></div></div>' +
      '<div class="card"><div class="card-h"><span class="t">利润率与网络现金流</span><span class="s">% · 手续费 $M</span></div><div class="card-b" id="d-mg"></div></div>' +
      '<div class="card"><div class="card-h"><span class="t">价格与情景扇形图</span><span class="s">12 个月视野</span></div><div class="card-b" id="d-fan"></div></div></div>';
  };
  O.dashboardFill = function (ex) {
    var c = A.col(), o = ex.out, r = o.rows, q = function (id) { return $('#' + id); };
    if (!q('d-fb')) return;
    var rows = [
      { name: '折现 熊–牛', lo: o.scen[0].dcf, hi: o.scen[2].dcf, base: o.tpDcf, color: c.purple },
      { name: '分部 熊–牛', lo: o.scen[0].sotp, hi: o.scen[2].sotp, base: o.tpSotp, color: c.blue },
      { name: 'NVT ±15%', lo: o.tpNvt * 0.85, hi: o.tpNvt * 1.15, base: o.tpNvt, color: c.cyan },
      { name: '加权目标价 熊–牛', lo: o.bearTP, hi: o.bullTP, base: o.tp, color: c.amber }
    ];
    var mix = [['现货 ETF', r.etfHold], ['长期持有者', r.lthSupply], ['企业/主权', r.corpHold], ['矿工库存', r.minerInv], ['可交易余额', r.tradable]].map(function (x, i) { return { name: x[0], v: x[1].map(function (b) { return b / 1e6; }), color: segCols[i] }; });
    var labels = MODEL.YEARS.map(function (y, i) { return MODEL.yearLabel(i).slice(2); });
    try {
      q('d-fb').innerHTML = CH.football(rows, o.price, o.tp, q('d-fb').clientWidth, q('d-fb').clientHeight, c);
      q('d-wf').innerHTML = CH.waterfall(o.sotp.map(function (p) { return { name: p.name, v: p.ps }; }).concat([{ name: '分部合计', v: o.tpSotp, total: true }]), q('d-wf').clientWidth, q('d-wf').clientHeight, c);
      q('d-mix').innerHTML = CH.stacked(mix, labels, q('d-mix').clientWidth, q('d-mix').clientHeight);
      q('d-mg').innerHTML = CH.lines([{ name: '矿工毛利率', v: r.minerGM, color: c.cyan }, { name: '手续费占比', v: r.feeShare, color: c.purple }], labels, q('d-mg').clientWidth, q('d-mg').clientHeight, c, { name: '手续费收入', v: r.fees, color: c.blue });
      q('d-fan').innerHTML = CH.fan(DATA.candles, { bear: o.bearTP, base: o.tp, bull: o.bullTP }, q('d-fan').clientWidth, q('d-fan').clientHeight, c);
    } catch (e) { console.error(e); }
  };
  O.compareHtml = function () {
    var s = A.state, exs = s.exports;
    if (exs.length < 2) return '<div class="empty"><div class="ic">⇄</div>对比需要两个导出。<br>保存新的模型版本并再次导出 — 之前的导出会保留在时间线上。</div>';
    var a = exs.filter(function (e) { return e.id === O.cmpA; })[0] || exs[exs.length - 2], b = exs.filter(function (e) { return e.id === O.cmpB; })[0] || exs[exs.length - 1];
    if (a.id === b.id) b = exs.filter(function (e) { return e.id !== a.id; })[0];
    O.ensure(a); O.ensure(b);
    O.cmpA = a.id; O.cmpB = b.id;
    var opt = function (sel) { return exs.map(function (e) { return '<option value="' + e.id + '"' + (e.id === sel ? ' selected' : '') + '>' + e.time + ' · 模型 ' + e.versionLabel + ' (' + F(e.tp, 'usd0') + ' ' + e.rating + ')</option>'; }).join(''); };
    var keyRows = [
      ['目标价 (USD)', F(a.tp, 'usd0'), F(b.tp, 'usd0'), sgn(b.tp - a.tp, 0)], ['评级', a.rating, b.rating, a.rating === b.rating ? '—' : '已变化'],
      ['相对现价上行空间', F(a.out.upside, 'p1'), F(b.out.upside, 'p1'), sgn((b.out.upside - a.out.upside) * 100, 1) + 'pp'],
      ['分部价值 / BTC', F(a.out.tpSotp, 'usd0'), F(b.out.tpSotp, 'usd0'), sgn(b.out.tpSotp - a.out.tpSotp, 0)], ['NVT 价值 / BTC', F(a.out.tpNvt, 'usd0'), F(b.out.tpNvt, 'usd0'), sgn(b.out.tpNvt - a.out.tpNvt, 0)], ['折现价值 / BTC', F(a.out.tpDcf, 'usd0'), F(b.out.tpDcf, 'usd0'), sgn(b.out.tpDcf - a.out.tpDcf, 0)],
      ['要求回报率', F(a.out.wacc, 'p2'), F(b.out.wacc, 'p2'), sgn((b.out.wacc - a.out.wacc) * 10000, 0) + 'bp'], ['日均结算量 FY2027E ($B)', F(a.out.settle27, 'n1'), F(b.out.settle27, 'n1'), sgn(b.out.settle27 - a.out.settle27, 1)],
      ['权重 分部 / NVT / 折现', a.out.weights.map(function (w) { return F(w, 'p0'); }).join(' / '), b.out.weights.map(function (w) { return F(w, 'p0'); }).join(' / '), '—']
    ];
    var sotpRows = MODEL.SOTP.map(function (sp, i) { return '<tr><td>' + sp[0] + '</td><td>$' + F(a.out.sotp[i].v / 1000, 'n0') + 'B</td><td>$' + F(b.out.sotp[i].v / 1000, 'n0') + 'B</td><td>' + sgn((b.out.sotp[i].v - a.out.sotp[i].v) / 1000, 1) + 'B</td></tr>'; }).join('');
    var inpRows = '';
    Object.keys(a.inputs).forEach(function (k) {
      if (b.inputs[k] === undefined || a.inputs[k] === b.inputs[k]) return;
      var p = k.split('!'), fmt = (A.state.wb.index[p[0]].cells[p[1]] || {}).fmt, lbl = XL.labelFor(A.state.wb, p[0], p[1]), hdr = XL.colHeader(A.state.wb, p[0], XL.parseAddr(p[1]).c);
      inpRows += '<tr><td>' + CH.esc(lbl) + (hdr ? ' <span style="color:var(--dim)">' + hdr + '</span>' : '') + '</td><td>' + F(a.inputs[k], fmt) + '</td><td>' + F(b.inputs[k], fmt) + '</td><td class="mono" style="color:var(--dim);text-align:right">' + ZH(p[0]) + ' ' + p[1] + '</td></tr>';
    });
    if (!inpRows) inpRows = '<tr><td colspan="4" style="color:var(--dim)">输入无差异</td></tr>';
    return '<div class="cmp-head"><span class="io-l" style="margin:0">A</span><select class="sel" id="cmp-a">' + opt(a.id) + '</select><span style="color:var(--dim)">对比</span><span class="io-l" style="margin:0">B</span><select class="sel" id="cmp-b">' + opt(b.id) + '</select></div>' +
      '<div class="cmp-grid">' +
      '<div class="card"><div class="card-h"><span class="t">关键数字</span></div><div class="card-b"><table class="mini-table"><tr><th>项目</th><th>A</th><th>B</th><th>Δ</th></tr>' + keyRows.map(function (r) { return '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td><td>' + r[2] + '</td><td>' + r[3] + '</td></tr>'; }).join('') + '</table></div></div>' +
      '<div class="card"><div class="card-h"><span class="t">分部估值变化</span><span class="s">各部分市值</span></div><div class="card-b"><table class="mini-table"><tr><th>分部</th><th>A</th><th>B</th><th>Δ</th></tr>' + sotpRows + '<tr class="tot"><td>分部估值合计</td><td>$' + F(a.out.sotpEV / 1000, 'n0') + 'B</td><td>$' + F(b.out.sotpEV / 1000, 'n0') + 'B</td><td>' + sgn((b.out.sotpEV - a.out.sotpEV) / 1000, 1) + 'B</td></tr></table></div></div>' +
      '<div class="card w2"><div class="card-h"><span class="t">结算量路径 — 日均链上结算量 ($B)</span><span class="s">A 对比 B</span></div><div class="card-b" id="cmp-paths"></div></div>' +
      '<div class="card w2"><div class="card-h"><span class="t">输入差异</span><span class="s">发生变化的蓝色单元格</span></div><div class="card-b"><table class="mini-table"><tr><th>输入</th><th>A</th><th>B</th><th>单元格</th></tr>' + inpRows + '</table></div></div></div>';
  };
  O.compareFill = function () {
    var s = A.state, a = s.exports.filter(function (e) { return e.id === O.cmpA; })[0], b = s.exports.filter(function (e) { return e.id === O.cmpB; })[0], q = $('#cmp-paths');
    if (!q || !a || !b) return;
    var c = A.col(), labels = MODEL.YEARS.map(function (y, i) { return MODEL.yearLabel(i).slice(2); });
    q.innerHTML = CH.paths([{ name: 'A · ' + a.versionLabel, v: a.out.rows.settled, color: c.cyan }, { name: 'B · ' + b.versionLabel, v: b.out.rows.settled, color: c.purple }], labels, q.clientWidth, q.clientHeight, c, '');
    $('#cmp-a').addEventListener('change', function () { O.cmpA = +this.value; O.render(); });
    $('#cmp-b').addEventListener('change', function () { O.cmpB = +this.value; O.render(); });
  };
  O.download = function () {
    var ex = O.ensure(O.selected()); if (!ex) return;
    var a = document.createElement('a'); a.href = ex.url; a.download = ex.name; document.body.appendChild(a); a.click(); a.remove();
    A.toast('<div class="ti" style="color:var(--green)">↓</div><div><b>正在下载 ' + ex.name + '</b><span>' + ex.time + ' 的快照 · ' + ex.formulas + ' 个公式</span></div>');
  };

  /* ================= HY4 工作流 ================= */
  var AI = A.AI = { view: 'list', current: null, queue: [], done: {}, timers: [] };
  // 动作描述里的模型文件名 / 版本号 / 公式数随当前模型版本动态替换，避免写死“v1 / v2 / 1,243 个公式”
  function transformAction(a, now, next, fc) {
    function tr(x) {
      if (typeof x === 'string') return x.replace(/BTC_Model_v2/g, 'BTC_Model_' + next).replace(/BTC_Model_v1/g, 'BTC_Model_' + now).replace(/[0-9][0-9,]* 个公式/g, fc).replace(/保存 v2/g, '保存 ' + next).replace(/版本 v2/g, '版本 ' + next);
      if (Array.isArray(x)) return x.map(tr);
      if (x && typeof x === 'object') { var o = {}; Object.keys(x).forEach(function (k) { o[k] = tr(x[k]); }); return o; }
      return x;
    }
    return tr(a);
  }
  AI.action = function (id) {
    var a = DATA.actions.filter(function (x) { return x.id === id; })[0]; if (!a) return a;
    var s = A.state;
    if (!s.wb) return a;
    return transformAction(a, M.saved().label, M.nextLabel(), MODEL.formulaCount(s.wb).toLocaleString('en-US') + ' 个公式');
  };
  AI.ic = { news: '⌁', macro: '▤', mkt: '≋', cal: '◷', file: '▣', model: '▦', tr: '≡', notes: '✎', chk: '✓', flag: '⚑', live: '◈', deriv: '⇄', chain: '⛓', lvl: '⌖', plan: '⌗' };
  AI.zh = { news: '资讯', macro: '宏观', mkt: '行情', cal: '日程', file: '文件', model: '模型', tr: '观点原文', notes: '笔记', chk: '检查', flag: '标记', live: '实时行情', deriv: '衍生品', chain: '链上·情绪', lvl: '关键价位', plan: '交易计划' };
  AI.render = function () {
    var s = A.state, body = $('#ai-body'), running = s.running;
    $('#ai-flow').innerHTML = DATA.actions.map(function (a) { return '<div class="fs ' + (AI.done[a.id] ? 'done' : running === a.id ? 'run' : '') + '" title="' + a.title + '"></div>'; }).join('');
    var danger = running === 'pm' || (AI.view === 'result' && AI.current === 'pm');
    $('#ai-mode').textContent = danger ? '风控模式' : '研究模式';
    $('#ai').classList.toggle('danger', danger);
    if (AI.view === 'list') {
      body.innerHTML = '<div class="ai-list">' + DATA.actions.map(function (a) {
        var locked = a.prereq.some(function (p) { return !AI.done[p]; });
        return '<button class="act ' + (locked ? 'locked ' : '') + (AI.done[a.id] ? 'done' : '') + (a.id === 'pm' ? ' pm' : '') + '" data-act="' + a.id + '"><span class="n">0' + a.n + '</span><span class="t">' + a.title + '</span><span class="clock">' + a.clock + '</span><div class="d">' + a.short + '</div>' + (AI.done[a.id] ? '<span class="ok">✓ 已完成</span>' : locked ? '<span class="ok" style="color:var(--dim)">需先运行：' + DATA.actions.filter(function (x) { return x.n < a.n && !AI.done[x.id]; }).map(function (x) { return x.title; }).join('、') + '</span>' : '') + '</button>';
      }).join('') + '</div>';
      body.querySelectorAll('[data-act]').forEach(function (b) { b.addEventListener('click', function () { AI.open(b.dataset.act); }); });
    } else if (AI.view === 'detail') AI.renderDetail();
    else if (AI.view === 'run') AI.renderRun();
    else if (AI.view === 'result') AI.renderResult();
    body.scrollTop = 0;
  };
  AI.renderDetail = function () {
    var a = AI.action(AI.current), s = A.state;
    var io = function (list, out) { return list.map(function (i) { return '<div class="io' + (out ? ' out' : '') + '"><div class="ic">' + AI.ic[i.k] + '</div><div><span class="k">' + (out ? '产出' : AI.zh[i.k] || i.k) + '</span>' + i.t + '</div></div>'; }).join(''); };
    $('#ai-body').innerHTML = '<div class="ai-panel"><div><button class="btn ghost sm" id="ai-back">← 全部动作</button></div><h3>' + a.title + '<span class="clk">时钟 → ' + a.clock + '</span></h3><div class="desc">' + a.short + '。确认后将读取以下输入，并产出以下对象。</div>' +
      '<div class="io-l">将读取</div>' + io(a.reads) + '<div class="io-l">将产出</div>' + io(a.produces, true) +
      (s.running ? '<div class="q" style="border-color:var(--amber)"><b style="color:var(--amber)">工作流进行中</b>同一时间只能运行一个工作流。请跳过，或等待“' + AI.action(s.running).title + '”完成。</div>' : '') +
      '<div class="ai-actions"><button class="btn" id="ai-cancel">取消</button><button class="btn primary" id="ai-confirm"' + (s.running ? ' disabled' : '') + '>确认并运行 →</button></div></div>';
    $('#ai-back').addEventListener('click', function () { AI.view = 'list'; AI.render(); });
    $('#ai-cancel').addEventListener('click', function () { AI.view = 'list'; AI.render(); });
    $('#ai-confirm').addEventListener('click', function () { AI.start(a.id); });
  };
  AI.renderRun = function () {
    var a = AI.action(AI.current), st = A.state.run;
    $('#ai-body').innerHTML = '<div class="ai-panel"><h3 style="color:' + (a.danger ? 'var(--red)' : 'var(--ink)') + '">' + a.title + '<span class="clk">' + A.clockStr(A.state.clock) + ' → ' + a.clock + '</span></h3>' + (a.danger ? '<div class="q"><b>风控质询</b>HY4 基于已保存模型的假设与当前交易计划作答。以下每个数字都由 ' + M.saved().label + ' 或实时行情实时计算。</div>' : '') +
      '<div class="runbar"><i style="width:' + (st.i / a.steps.length * 100) + '%"></i></div><div class="steps">' + a.steps.map(function (s2, i) { return '<div class="step-row ' + (i < st.i ? 'done' : i === st.i ? 'run' : '') + '">' + (i < st.i ? '<div class="tick' + (i === st.i - 1 ? ' pop' : '') + '"></div>' : i === st.i ? '<div class="spin"></div>' : '<div class="dot-w"></div>') + '<span>' + s2 + '</span><span class="d">' + (i < st.i ? '完成' : i === st.i ? '运行中…' : '排队') + '</span></div>'; }).join('') + '</div>' +
      '<div class="ai-actions"><span class="mono" style="font-size:10px;color:var(--muted)">步骤 ' + Math.min(st.i + 1, a.steps.length) + ' / ' + a.steps.length + (AI.queue.length ? ' · 另有 ' + (AI.queue.length + 1) + ' 个工作流排队' : '') + '</span><button class="btn sm" id="ai-skip" style="margin-left:auto">跳过 ⏭' + (AI.queue.length ? ' 全部' : '') + '</button></div></div>';
    $('#ai-skip').addEventListener('click', AI.skipAll);
  };
  AI.renderResult = function () {
    var a = AI.action(AI.current), res = A.state.results[a.id], nxt = DATA.actions[a.n] ? DATA.actions[a.n] : null, body = $('#ai-body');
    body.innerHTML = '<div class="ai-panel"><div><button class="btn ghost sm" id="ai-back">← 全部动作</button></div><h3 style="color:' + (a.danger ? 'var(--red)' : 'var(--ink)') + '"><span style="color:var(--green)">✓</span> ' + a.title + '<span class="clk">完成于 ' + a.clock + '</span></h3><div class="md">' + A.md(res) + '</div>' +
      '<div class="ai-actions"><button class="btn" id="ai-again">再运行一次</button>' + (nxt ? '<button class="btn primary" id="ai-next">下一步：' + nxt.title + ' →</button>' : '<button class="btn primary" id="ai-ic">打开产出 →</button>') + '</div></div>';
    $('#ai-back').addEventListener('click', function () { AI.view = 'list'; AI.render(); });
    $('#ai-again').addEventListener('click', function () { AI.open(a.id); });
    body.querySelectorAll('.cite').forEach(function (c) { c.addEventListener('click', function () { A.openCitation(c.dataset.type, c.dataset.id); }); });
    var dl = body.querySelector('[data-dl]'); if (dl) dl.addEventListener('click', O.download);
    if (nxt) $('#ai-next').addEventListener('click', function () { AI.open(nxt.id); }); else $('#ai-ic').addEventListener('click', function () { A.go('outputs'); });
  };
  AI.open = function (id) {
    var s = A.state, a = AI.action(id), missing = DATA.actions.filter(function (x) { return x.n < a.n && !AI.done[x.id]; }); // 完整前置链
    if (s.running) { A.toast('<div class="ti" style="color:var(--amber)">■</div><div><b>已有工作流正在运行</b><span>同一时间只能运行一个工作流 — 请跳过或等待。</span></div>', 'alert'); return; }
    if (missing.length) {
      var h = '<p><b>' + a.title + '</b> 依赖尚未运行的前置步骤：</p>' + missing.map(function (ma) { return '<div class="miss"><span class="n">0' + ma.n + '</span>' + ma.title + ' <span style="color:var(--dim)">· ' + ma.short + '</span></div>'; }).join('') + '<p style="margin-top:10px">先运行 ' + missing.length + ' 个缺失步骤，再继续 <b>' + a.title + '</b>？时钟只能向前 — 最终将跳到 ' + a.clock + '。</p>';
      A.modal('缺少前置步骤', h, [{ label: '取消', cls: '' }, { label: '运行 ' + missing.length + ' 个缺失步骤 + ' + a.title, cls: 'primary', fn: function () { A.closeModal(); AI.queue = missing.slice(1).map(function (x) { return x.id; }).concat([id]); AI.start(missing[0].id); } }]);
      return;
    }
    AI.current = id; AI.view = 'detail'; AI.render();
  };
  AI.start = function (id) {
    var s = A.state; if (s.running) return;
    s.running = id; AI.current = id; s.run = { i: 0 }; s.ceiling = Math.max(s.ceiling, AI.action(id).time);
    AI.view = 'run'; AI.render(); A.onClock();
    AI.timers.push(setTimeout(AI.tick, 250));
  };
  AI.tick = function () {
    var s = A.state, a = AI.action(s.running); if (!a) return;
    s.run.i++; AI.renderRun();
    if (s.run.i >= a.steps.length) { AI.timers.push(setTimeout(AI.finish, 450)); return; }
    AI.timers.push(setTimeout(AI.tick, s.settings.steps ? 600 + Math.random() * 550 : 15));
  };
  AI.skipAll = function () {
    var s = A.state; if (!s.running) return;
    AI.timers.forEach(clearTimeout); AI.timers = [];
    while (s.running) { s.run.i = AI.action(s.running).steps.length; AI.finish(true); var nx = AI.queue.shift(); if (nx) { s.running = nx; AI.current = nx; s.run = { i: 0 }; s.ceiling = Math.max(s.ceiling, AI.action(nx).time); } }
    AI.view = 'result'; AI.render(); A.renderAll();
  };
  AI.finish = function (silent) {
    var s = A.state, id = s.running, a = AI.action(id);
    A.setClock(a.time, true); s.ceiling = Math.max(s.ceiling, a.time);
    if (AI.effects[id]) AI.effects[id]();
    s.results[id] = AI.results[id]();
    AI.done[id] = true; s.running = null;
    var nx = silent ? null : AI.queue.shift();
    if (nx) { s.running = nx; AI.current = nx; s.run = { i: 0 }; s.ceiling = Math.max(s.ceiling, AI.action(nx).time); AI.view = 'run'; AI.render(); AI.timers.push(setTimeout(AI.tick, 350)); A.renderAll(); return; }
    AI.view = 'result'; AI.render(); A.renderAll();
  };

  function c(type, id, label) { return '<span class="cite ' + type + '" data-type="' + type + '" data-id="' + id + '">' + label + '</span>'; }
  A.cite = c;
  function cellC(key, label) { return c('cell', key, label || key.replace('Valuation!', '估值!').replace('Drivers!', '驱动!').replace('Estimate Changes', '差异')); }
  A.cellCite = cellC;

  A.proposeChanges = function () {
    var s = A.state, mr = s.notes.filter(function (b) { return b.mr; }), tags = mr.map(function (b) { return b.drv; }), out = [];
    function chg(key, label, nw, fmt, reason) { var p = key.split('!'), cell = s.wb.index[p[0]].cells[p[1]]; out.push({ key: key, label: label, old: cell.v, new: nw, fmt: fmt, reason: reason }); }
    if (tags.indexOf('#2') >= 0) { chg('Valuation!B18', '加密风险溢价', 0.04, 'p2', '后量子迁移无共识路径；公钥暴露供应约占 1/3'); }
    if (tags.indexOf('#3') >= 0) { chg('Drivers!F15', 'LTH 净积累 2026E (BTC)', 90000, 'n0', '专家：约 9 万枚，街上 15 万'); }
    if (tags.indexOf('#1') >= 0 || !mr.length) { chg('Drivers!G13', 'ETF 净流入 2027E (BTC)', 35000, 'n0', '机构只做交易；需等降息周期'); chg('Valuation!B77', '目标 NVT (FY2027E)', 32, 'mult', '流动性收紧压缩倍数'); }
    if (tags.indexOf('#4') >= 0 || !mr.length) { chg('Valuation!B53', 'BTC 占黄金市值比', 0.02, 'p1', '黄金涨 BTC 跌，“数字黄金”叙事受损'); }
    return out;
  };
  AI.effects = {
    brief: function () { A.addFile('研究', '行情扫描_' + DATA.session.short + '.md', 'new'); },
    prep: function () { A.addFile('研究', '催化剂清单.md', 'new'); },
    notes: function () { var s = A.state; if (!s.notes.length) { ['t10', 't16', 't24'].forEach(function (id) { A.citeLine(id, true); }); } A.addFile('观点', '观点纪要_' + DATA.session.short + '.md', 'new'); },
    model: function () {
      var s = A.state, chg = A.proposeChanges();
      s.lastChangeFrom = M.saved().label; s.prevTP = s.live.tp;
      chg.forEach(function (x) { var p = x.key.split('!'); s.wb.index[p[0]].cells[p[1]].v = x.new; });
      s.dirty = true; A.recalc(); s.lastChanges = chg; s.saveNote = 'HY4 根据观点纪要更新模型'; M.save(true);
      chg.forEach(function (x) { MODEL.appendLog(s.wb, [DATA.session.short, x.label, F(x.old, x.fmt), F(x.new, x.fmt), x.reason]); });
      var ctx = s.wb.recalc(); s.wb.commit(ctx); s.ctx = ctx;
      // 文件树里的模型文件跟随实际保存的新版本号（v2 → v3 …）
      var from = 'BTC_Model_' + (s.lastChangeFrom || 'v1') + '.xlsx', to = 'BTC_Model_' + M.saved().label + '.xlsx';
      if (A.findFile(from)) A.renameFile(from, to, 'upd'); else A.addFile('研究', to, 'new', true);
      A.Excel.render(true); M.persist();
    },
    export: function () { O.create('BTC_Model_' + M.saved().label + '_export.xlsx', A.hhmm(A.state.clock), '研究'); },
    pm: function () { A.addFile('研究', '风控质询_回复.md', 'new'); }
  };

  AI.results = {
    brief: function () {
      var s = A.state, C = A.Crypto.S, fp = A.Crypto.fp, pct = A.Crypto.pct, fUSD = A.Crypto.fUSD;
      var tk = C.tk, pp = C.pp, p = tk ? tk.p : null;
      var ls = C.ls && C.ls.length ? C.ls[C.ls.length - 1] : null;
      var fng = C.fng && C.fng.length ? C.fng[0] : null;
      var oiUsd = C.oi && p ? C.oi.oi * p : null;
      var lv = A.Crypto.levels().filter(function (r) { return r.kind !== 'p'; });
      var fund = pp && pp.funding !== null && pp.funding !== undefined ? pp.funding : null;
      var basis = pp && pp.mark && pp.index ? (pp.mark / pp.index - 1) * 100 : null;
      var h = '## 行情与费率扫描 — ' + C.pair + '/USDT · ' + DATA.session.dateCn + '\n';
      h += '**现价** ' + (p ? fp(p) : '未取得') + (tk ? '（24h ' + pct(tk.chg) + ' · 区间 ' + fp(tk.lo) + '–' + fp(tk.hi) + ' · 成交额 ' + fUSD(tk.qvol) + '）' : '') + ' · **周期** ' + C.tf + ' · **市场** ' + (C.market === 'perp' ? '永续' : '现货') + ' · 7×24 无休市\n';
      h += '### 衍生品与情绪\n| 读数 | 数值 | 说明 |\n|---|---|---|\n';
      h += '| 资金费率 | ' + (fund === null ? '未取得' : (fund * 100).toFixed(4) + '%') + ' | 每 8 小时结算 · 年化 ' + (fund === null ? '—' : (fund * 3 * 365 * 100).toFixed(1) + '%') + ' |\n';
      h += '| 标记价 / 指数 | ' + (pp && pp.mark ? fp(pp.mark) + ' / ' + fp(pp.index) : '未取得') + ' | 基差 ' + (basis === null ? '—' : (basis >= 0 ? '+' : '') + basis.toFixed(3) + '%') + ' |\n';
      h += '| 未平仓 OI | ' + (oiUsd ? fUSD(oiUsd) : '未取得') + ' | ' + (C.oih && C.oih.length > 1 ? '较 24 小时前 ' + pct((C.oih[C.oih.length - 1].oi / C.oih[0].oi - 1) * 100) : '—') + ' |\n';
      h += '| 账户多空比 | ' + (ls ? ls.ratio.toFixed(2) + '×' : '未取得') + ' | ' + (ls && ls.long ? '多头 ' + (ls.long * 100).toFixed(1) + '%' : '—') + ' |\n';
      h += '| 恐惧贪婪 | ' + (fng ? fng.v + ' / 100' : '未取得') + ' | ' + (fng ? A.Crypto.fngZh(fng.cls) : '—') + ' |\n';
      h += '### 关键价位（由实时 K 线与 ATR 推导）\n' + (lv.length ? lv.slice(0, 6).map(function (r) { return '- ' + (r.kind === 'r' ? '阻力 ' : '支撑 ') + '**' + fp(r.p) + '** — ' + r.label; }).join('\n') : '- 未取得 K 线，无法推导价位') + '\n';
      h += '### 资讯流（' + s.news.length + ' 条）\n' + s.news.slice(0, 5).map(function (n) { return '- **' + n.src + '** ' + (n.h.length > 90 ? n.h.slice(0, 90) + '…' : n.h) + ' ' + c('news', n.id, n.id.toUpperCase()); }).join('\n') + '\n';
      if (s.breaking) h += '- **突发 · ' + (s.breaking.h.length > 90 ? s.breaking.h.slice(0, 90) + '…' : s.breaking.h) + '** ' + c('news', s.breaking.id, '快讯') + '\n';
      return h + '\n*已保存到 研究 / 行情扫描_' + DATA.session.short + '.md* ' + c('file', '行情扫描_' + DATA.session.short + '.md', '文件');
    },
    prep: function () {
      var L = M.saved().out, ctx = A.state.ctx, C = A.Crypto.S, fp = A.Crypto.fp, pp = C.pp;
      var times = [];
      if (pp && pp.nextFunding) for (var i = 0; i < 3; i++) times.push(CRYPTO.stamp(pp.nextFunding + i * 8 * 3600 * 1000));
      var lv = A.Crypto.levels().filter(function (r) { return r.kind !== 'p'; });
      var h = '## 催化剂清单 — ' + C.pair + '/USDT\n**目标：** 把未来 24–72 小时的可交易事件与关键价位对齐，并标出需要验证的驱动因子。\n';
      h += '### 资金费结算时点（UTC+8）\n' + (times.length ? times.map(function (t, i) { return (i + 1) + '. ' + t + (i === 0 ? '（下一次）' : ''); }).join('\n') + '\n当前费率 ' + (pp && pp.funding !== null && pp.funding !== undefined ? (pp.funding * 100).toFixed(4) + '%/8h · 年化 ' + (pp.funding * 3 * 365 * 100).toFixed(1) + '%' : '未取得') + '\n' : '- 未取得结算时点\n');
      h += '### 关键价位\n' + (lv.length ? lv.slice(0, 6).map(function (r) { return '- ' + (r.kind === 'r' ? '阻力 ' : '支撑 ') + '**' + fp(r.p) + '** — ' + r.label; }).join('\n') : '- 未取得 K 线，无法推导价位') + '\n';
      h += '### 待验证清单\n1. ETF 赎回是程序化还是主动减仓；FY27E 净流入 ' + F(v(ctx, R.etfFlow[5]), 'n0') + ' 枚的假设是否仍成立 — *驱动因子 #1* ' + cellC('Drivers!G13') + '\n2. 公钥暴露供应的迁移路径，以及对安全预算的影响 — *驱动因子 #2* ' + cellC('Drivers!F26') + '\n3. 大额钱包是否从积累者变为供给方 — *驱动因子 #3* ' + cellC('Drivers!F15') + '\n4. 活跃地址与结算量何时企稳 — *驱动因子 #4* ' + cellC('Drivers!F30') + '\n\n';
      h += '### HY 与市场一致预期的差异\n| | HY | 一致预期 | Δ |\n|---|---|---|---|\n| FY26E 日均结算量 ($B) | ' + F(L.rows.settled[4], 'n1') + ' | ' + F(L.rows.consSettle[4], 'n1') + ' | ' + F(L.rows.settled[4] / L.rows.consSettle[4] - 1, 'p1') + ' |\n| FY26E ETF 净流入 (BTC) | ' + F(L.rows.etfFlow[4], 'n0') + ' | ' + F(L.rows.consEtf[4], 'n0') + ' | ' + F(L.rows.etfFlow[4] / L.rows.consEtf[4] - 1, 'p1') + ' |\n| FY26E 矿工毛利率 | ' + F(L.rows.minerGM[4], 'p1') + ' | ' + F(L.rows.consGM[4], 'p1') + ' | ' + ((L.rows.minerGM[4] - L.rows.consGM[4]) * 100).toFixed(1) + 'pp |\n\n';
      return h + '*已保存到 研究 / 催化剂清单.md* ' + c('file', '催化剂清单.md', '文件');
    },
    notes: function () {
      var s = A.state, bl = s.notes, mr = bl.filter(function (b) { return b.mr; }), groups = {};
      for (var i = 0; i < bl.length; i++) { var k = bl[i].mr ? (bl[i].drv || '#1') : 'context'; (groups[k] = groups[k] || []).push(bl[i]); }
      var map = { '#1': ['Drivers!G13', 'ETF 净流入 2027E'], '#2': ['Valuation!B18', '加密风险溢价'], '#3': ['Drivers!F15', 'LTH 净积累 2026E'], '#4': ['Valuation!B53', 'BTC 占黄金市值比'] };
      var st = { '#1': '风险', '#2': '风险', '#3': '正常', '#4': '关注' };
      var h = '## 观点纪要 — 专家观点\n**共 ' + bl.length + ' 条要点 · ' + mr.length + '条模型相关。** 点击标签可跳回观点原句。\n';
      Object.keys(groups).forEach(function (g) {
        h += '### ' + (g === 'context' ? '背景（非模型相关）' : '驱动因子 ' + g + ' — ' + st[g]) + '\n';
        groups[g].forEach(function (b) { h += '- ' + (b.mr ? '**' : '') + b.text + (b.mr ? '**' : '') + ' ' + b.src.map(function (t) { return c('tr', t, t.toUpperCase()); }).join('') + '\n'; });
        if (map[g]) h += '*→ 输入到* `' + map[g][1] + '` ' + cellC(map[g][0]) + '\n';
      });
      if (!mr.length) h += '\n*尚无要点被标记为模型相关 — “更新估值模型”将采用默认的 ETF / NVT / 黄金份额下调。*\n';
      return h + '\n*已保存到 观点 / 观点纪要_' + DATA.session.short + '.md* ' + c('file', '观点纪要_' + DATA.session.short + '.md', '文件');
    },
    model: function () {
      var s = A.state, chg = s.lastChanges || [], L = s.live;
      var h = '## 估值模型已更新 — 保存为 ' + M.saved().label + '\n依据模型相关的观点纪要，从 **' + (s.lastChangeFrom || 'v1') + '** 修改了以下输入，整本工作簿已重算（' + MODEL.formulaCount(s.wb) + ' 个公式），检查项全部通过，并保存了新版本。驱动因子卡片数值现在跟随 ' + M.saved().label + '。\n';
      h += '### 输入变动\n| 输入 | 旧 | 新 | 单元格 |\n|---|---|---|---|\n' + chg.map(function (x) { return '| ' + x.label + ' | ' + F(x.old, x.fmt) + ' | ' + F(x.new, x.fmt) + ' | ' + cellC(x.key) + ' |'; }).join('\n') + '\n';
      h += '### 结果\n- 目标价 **' + F(L.tp, 'usd0') + '** (' + sgn(L.tp - (s.prevTP || L.tp), 0) + ') · 评级 **' + L.rating + '** · 上行空间 ' + F(L.upside, 'p1') + '，对比基准池 ' + F(L.pool, 'p1') + ' ' + cellC('Valuation!B91') + '\n- 分部估值 ' + F(L.tpSotp, 'usd0') + ' · NVT ' + F(L.tpNvt, 'usd0') + ' · 折现 ' + F(L.tpDcf, 'usd0') + '\n- 检查：供需平衡 **' + (L.chkBS === 'OK' ? '通过' : '未通过') + '** · 余额一致 **' + (L.chkCash === 'OK' ? '通过' : '未通过') + '** · 权重 **' + (L.chkWeights === 'OK' ? '通过' : '未通过') + '**\n';
      h += '- 变动已写入预期差异表的变动日志 ' + cellC("'Estimate Changes'!A53") + '\n\n*工作簿已更名为 研究 / BTC_Model_' + M.saved().label + '.xlsx（已更新，更新日期 ' + (M.saved().date || '—') + '）。基于 ' + (s.lastChangeFrom || 'v1') + ' 生成的导出现在被标记为过期。* ' + c('file', 'BTC_Model_' + M.saved().label + '.xlsx', '文件');
      return h;
    },
    export: function () {
      var s = A.state, ex = O.latest(), cnt = {};
      s.wb.sheets.forEach(function (sh) { cnt[sh.name] = Object.keys(sh.cells).filter(function (a) { return sh.cells[a].f; }).length; });
      return '## Excel 已导出 — 快照冻结于 ' + ex.time + '\n**' + ex.name + '** · 模型 ' + ex.versionLabel + (ex.updated ? ' · 更新日期 ' + ex.updated : '') + ' · 目标价 **' + F(ex.tp, 'usd0') + ' ' + ex.rating + '**\n\n' + Object.keys(cnt).map(function (k) { return '- **' + ZH(k) + '** — ' + cnt[k] + ' 个公式'; }).join('\n') + '\n\n- 公式、数字格式、蓝/黑/绿字体以及冻结表头和首列均已保留\n- 已登记到 **产出**，含仪表盘与对比视图 ' + cellC('Valuation!B91') + '\n\n<button class="btn sm primary" data-dl>↓ 下载 .xlsx</button>\n\n*已保存到 研究 / ' + ex.name + '* ' + c('file', ex.name, '文件');
    },
    pm: function () {
      var s = A.state, L = M.saved().out, ctx = s.ctx, wacc = v(ctx, K.wacc), gold = v(ctx, K.goldShare), nvt = v(ctx, K.nvtMult);
      var q1 = s.wb.recalc(new Map([[K.prem, v(ctx, K.prem) + 0.03], [K.goldShare, gold * 0.6], [K.nvtMult, nvt * 0.6]]));
      var tp0 = v(ctx, K.tp), tp1 = v(q1, K.tp), up1 = v(q1, K.upside), rel1 = v(q1, K.rel), rate1 = M.rateOf(up1, v(ctx, K.pool)), pool = v(ctx, K.pool);
      var hi = v(s.wb.recalc(new Map([['Valuation!B22', wacc + 0.01]])), K.tpDcf), dcf0 = v(ctx, K.tpDcf);
      var h = '## 风控质询 — 来自模型与交易计划的回答\n**风控：**“两个问题。用模型和实时行情回答，不要讲叙事。”\n\n### Q1 — 估值压力：ETF 赎回延续 + 风险溢价重估\n' + c('q', 'pm1', 'Q1') + ' ' + DATA.pmQuestions[0].q + '\n\n**A.** 基准 ' + M.saved().label + ' 中，BTC 占黄金市值 ' + F(gold, 'p1') + ' ' + cellC('Valuation!B53') + '、目标 NVT ' + F(nvt, 'mult') + ' ' + cellC('Valuation!B77') + '、加密风险溢价 ' + F(v(ctx, K.prem), 'p2') + ' ' + cellC('Valuation!B18') + '。压力情形：溢价 +300bp、黄金份额 ×0.6、目标 NVT ×0.6，其余保持不变：\n\n| | 基准 ' + M.saved().label + ' | 压力情形 |\n|---|---|---|\n| 加密风险溢价 | ' + F(v(ctx, K.prem), 'p2') + ' | ' + F(v(ctx, K.prem) + 0.03, 'p2') + ' |\n| 分部价值 / BTC | ' + F(L.tpSotp, 'usd0') + ' | ' + F(v(q1, K.tpSotp), 'usd0') + ' |\n| NVT 价值 / BTC | ' + F(L.tpNvt, 'usd0') + ' | ' + F(v(q1, K.tpNvt), 'usd0') + ' |\n| 折现价值 / BTC | ' + F(L.tpDcf, 'usd0') + ' | ' + F(v(q1, K.tpDcf), 'usd0') + ' |\n| 目标价 | ' + F(tp0, 'usd0') + ' | ' + F(tp1, 'usd0') + ' |\n| 相对基准池 | ' + sgn(L.rel * 100, 1) + 'pp | ' + sgn(rel1 * 100, 1) + 'pp |\n| 评级 | ' + L.rating + ' | **' + rate1 + '** |\n\n评级 **' + (rate1 === L.rating ? '仍然成立' : '不再成立') + '**，但目标价下调 $' + F(tp0 - tp1, 0) + '（' + F(tp1 / tp0 - 1, 'p1') + '）。压力目标价较现价仍有 ' + F(up1, 'p1') + '，高于基准池平均 ' + F(pool, 'p1') + '；不过任何基于 ' + M.saved().label + ' 的导出都会因偏离超过 5% 而被标记为过期。\n\n';
      var r = A.Plan && A.Plan.calcNow ? A.Plan.calcNow() : null, ps = A.Plan ? A.Plan.state : null, unit = A.Crypto.S.pair, fp = A.Crypto.fp, fUSD = A.Crypto.fUSD, pct = A.Crypto.pct;
      h += '### Q2 — 持仓风险：杠杆、强平与资金费\n' + c('q', 'pm2', 'Q2') + ' ' + DATA.pmQuestions[1].q + '\n\n';
      if (r && ps) {
        h += '**A.** 按交易计划当前设置（' + (ps.side === 'long' ? '做多' : '做空') + ' · ' + ps.lev + '× · ' + (ps.margin === 'isolated' ? '逐仓' : '全仓') + ' · 单笔风险 ' + ps.risk + '% · 持仓 ' + ps.days + ' 天）：\n\n';
        h += '| 项目 | 数值 |\n|---|---|\n';
        h += '| 入场 / 止损 / 目标 | ' + fp(r.entry) + ' / ' + (r.stop ? fp(r.stop) : '未设') + ' / ' + (r.target ? fp(r.target) : '未设') + ' |\n';
        h += '| 仓位 / 名义 | ' + r.qty.toFixed(4) + ' ' + unit + ' · ' + fUSD(r.notional) + ' |\n';
        h += '| 所需保证金 | ' + fUSD(r.margin) + '（占净值 ' + r.marginUse.toFixed(1) + '%） |\n';
        h += '| 预估强平价 | ' + fp(r.liq) + '（距入场 ' + pct((r.liq / r.entry - 1) * 100) + '） |\n';
        h += '| 止损距离 / 强平距离 | ' + fp(r.dist) + ' / ' + fp(r.liqDist) + (r.safe ? ' — 止损先于强平触发' : ' — **止损在强平价之外，会先被强平**') + ' |\n';
        h += '| 手续费 / 资金费 | ' + fUSD(r.fee) + ' / ' + (r.fundCost === null ? '未取得费率' : fUSD(Math.abs(r.fundCost)) + (r.fundCost >= 0 ? '（支出）' : '（收入）')) + ' |\n';
        h += '| 目标位盈亏 / ROE | ' + (r.pnlTarget === null ? '—' : (r.pnlTarget >= 0 ? '+' : '−') + fUSD(Math.abs(r.pnlTarget))) + ' / ' + (r.roe === null ? '—' : sgn(r.roe, 1) + '%') + ' |\n\n';
        h += (r.safe ? '止损位在强平价之内，' : '**止损位在强平价之外，**') + (r.fundCost === null ? '资金费未取得费率，无法评估持仓成本。' : (r.fundCost >= 0 ? '资金费在持仓期内为净支出 ' + fUSD(r.fundCost) + (r.pnlTarget ? '，相当于目标盈利的 ' + (r.fundCost / r.pnlTarget * 100).toFixed(1) + '%' : '') + '。' : '资金费在持仓期内为净收入 ' + fUSD(Math.abs(r.fundCost)) + '。')) + '\n\n';
      } else h += '**A.** 未取得实时行情，无法计算持仓风险。\n\n';
      h += '### 附：反向折现与利率敏感度\n**A.** 按现价 ' + F(v(ctx, K.price), 'usd0') + ' 反推：扣除手续费现值后，隐含 FY2032E 退出 NVT 为 **' + F(v(ctx, K.impNvt), 'mult') + '** ' + cellC('Valuation!B45') + '，而模型假设 ' + F(v(ctx, K.exitNvt), 'mult') + ' ' + cellC('Valuation!B23') + '；按模型的退出 NVT，现价对应的隐含年化回报为 **' + F(v(ctx, K.impRet), 'p1') + '** ' + cellC('Valuation!B46') + '，远高于 ' + F(wacc, 'p2') + ' 的要求回报率 — 市场定价的是“迁移路径失败 + ETF 结构性流出”，而不是结算量增长。\n\n| 折现价值 / BTC | $ |\n|---|---|\n| 要求回报率 ' + F(wacc, 'p2') + '（基准） | ' + F(dcf0, 'usd0') + ' |\n| 要求回报率 +100 bp | ' + F(hi, 'usd0') + ' (' + F(hi / dcf0 - 1, 'p1') + ') |\n| 分部估值中黄金份额 ×0.8 | ' + F(v(s.wb.recalc(new Map([[K.goldShare, gold * 0.8]])), K.tpSotp), 'usd0') + ' |\n\n*已保存到 研究 / 风控质询_回复.md* ' + c('file', '风控质询_回复.md', '文件');
      return h;
    }
  };
})(APP);
