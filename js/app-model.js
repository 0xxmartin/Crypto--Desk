/* ------------------------------------------------------------------
   应用 第 2 部分 — 模型视图、内嵌 Excel
------------------------------------------------------------------- */
var APP = window.APP || {};
(function (A) {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var K = MODEL.K, R = MODEL.R, F = XL.fmtValue;
  var RATING_CLS = { '买入': 'BUY', '持有': 'HOLD', '卖出': 'SELL' };
  function col() {
    var w = A.state.settings.redup, light = document.getElementById('stage').classList.contains('light');
    if (light) {
      return { up: w ? 'rgb(200,30,59)' : 'rgb(8,116,67)', down: w ? 'rgb(8,116,67)' : 'rgb(200,30,59)', green: '#087443', red: '#c81e3b', amber: '#946200', blue: '#1d4ed8', cyan: '#0b7285', purple: '#6d28d9', text: '#101828', muted: '#475467', dim: '#6b7688' };
    }
    return { up: w ? 'rgb(255,84,112)' : 'rgb(34,211,154)', down: w ? 'rgb(34,211,154)' : 'rgb(255,84,112)', green: '#22D39A', red: '#FF5470', amber: '#FFB547', blue: '#5B8CFF', cyan: '#38E1FF', purple: '#9B6BFF', text: '#E6ECF7', muted: '#8B94A8', dim: '#5C6478' };
  }
  A.col = col;
  A.ratingCls = function (r) { return RATING_CLS[r] || r; };
  function v(ctx, key) { var p = key.split('!'); return ctx.get(p[0], p[1]); }
  function rowV(ctx, arr) { return arr.map(function (k) { return v(ctx, k); }); }
  A.getVal = v; A.rowVal = rowV;
  function sgn(x, d) { return (x >= 0 ? '+' : '') + x.toFixed(d === undefined ? 1 : d); }
  function cls(x) { return x > 0 ? 'up' : x < 0 ? 'down' : 'neu'; }

  /* ================= 状态辅助 ================= */
  A.clockStr = function (sec) { sec = Math.round(sec); var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60; return ('' + h).padStart(2, '0') + ':' + ('' + m).padStart(2, '0') + ':' + ('' + s).padStart(2, '0'); };
  A.hhmm = function (sec) { return A.clockStr(sec).slice(0, 5); };

  /* ================= 模型视图 ================= */
  var M = A.Model = {};
  M.outputs = function (ctx) {
    var o = {};
    ['price', 'supply', 'realCap', 'mcap', 'ath', 'dd', 'mvrv', 'wacc', 'exitNvt', 'sumPV', 'pvTV', 'tv', 'dcfEV', 'tpDcf', 'tvShare', 'impEV', 'impPVTV', 'impTV', 'impNvt', 'impRet', 'impMult', 'volCagr', 'curNvt', 'tpSotp', 'tpNvt', 'tp', 'upside', 'rel', 'pool', 'bearTP', 'baseTP', 'bullTP', 'settle27', 'nvtMult', 'prem', 'beta'].forEach(function (k) { o[k] = v(ctx, K[k]); });
    o.rating = String(v(ctx, K.rating));
    o.weights = [v(ctx, K.wSotp), v(ctx, K.wNvt), v(ctx, K.wDcf)];
    o.sotp = MODEL.SOTP.map(function (s, i) { return { name: s[0], v: v(ctx, K[s[1]]), ps: v(ctx, 'Valuation!C' + (69 + i)) }; });
    o.sotpEV = v(ctx, K.sotpEV);
    o.scen = ['B', 'C', 'D'].map(function (L, i) { return { name: ['bear', 'base', 'bull'][i], label: ['熊市', '基准', '牛市'][i], sotp: v(ctx, 'Valuation!' + L + '106'), nvt: v(ctx, 'Valuation!' + L + '107'), dcf: v(ctx, 'Valuation!' + L + '108'), tp: v(ctx, 'Valuation!' + L + '109'), up: v(ctx, 'Valuation!' + L + '110') }; });
    o.sens = { rows: [], cols: [], rowHdr: [] };
    for (var r = 0; r < 7; r++) { var rw = []; for (var c = 0; c < 7; c++) rw.push(v(ctx, 'Valuation!' + 'BCDEFGH'[c] + (114 + r))); o.sens.rows.push(rw); o.sens.cols.push(v(ctx, 'Valuation!' + 'BCDEFGH'[r] + '113')); o.sens.rowHdr.push(v(ctx, 'Valuation!A' + (114 + r))); }
    o.chkWeights = String(v(ctx, K.chkWeights)); o.chkBS = String(v(ctx, K.chkBS)); o.chkCash = String(v(ctx, K.chkCash));
    o.rows = {}; Object.keys(R).forEach(function (k) { if (Array.isArray(R[k])) o.rows[k] = rowV(ctx, R[k]); });
    o.formulas = A.state.wb ? MODEL.formulaCount(A.state.wb) : 0;
    return o;
  };
  M.driverValues = function (ctx) {
    var d = {};
    DATA.drivers.forEach(function (dr) { d[dr.id] = v(ctx, R[dr.drvRow][dr.yr]); });
    return d;
  };
  M.saved = function () { var s = A.state; return s.versions[s.versions.length - 1]; };
  M.isDirty = function () { return A.state.dirty; };
  function rateOf(up, pool) { var r = up - pool; return r > 0.05 ? '买入' : r < -0.05 ? '卖出' : '持有'; }
  M.rateOf = rateOf;

  /* ================= 版本记录与本地持久化 =================
     模型每次保存 / 每日数据滚动都会生成新版本（v2、v3…）并写入 localStorage，
     刷新页面后版本历史、封面“模型版本 / 更新日期”、导出时间线都会恢复。 */
  var STORE_KEY = 'crypto-desk-model-v2';
  var BASE_DATE = '2026-12-18'; // 版本纪元起点：2026-12-18 定为 V1，此前版本全部清空
  var EPOCH_KEY = 'crypto-desk-model-epoch'; // 一次性纪元标记，值 = BASE_DATE；不一致时清空旧版本并重建 V1
  M.storeKey = STORE_KEY;
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  // 当前每日数据日期（来自 daily.js 的 generatedAt，UTC+8）；取不到时用当天日期
  M.dataDate = function () {
    var g = String(DATA.dailyAt || '').match(/\d{4}-\d{2}-\d{2}/);
    return g ? g[0] : A.nowUTC8().iso;
  };
  M.nextLabel = function () {
    var s = A.state, n = 1; s.versions.forEach(function (v) { if (v.id >= n) n = v.id + 1; });
    return 'v' + n;
  };
  function sanitizeVer(v) {
    return { id: v.id, label: v.label, time: v.time, clock: v.clock, date: v.date || '', updatedAt: v.updatedAt || null, note: v.note || '', auto: !!v.auto, inputs: v.inputs, out: v.out, drivers: v.drivers };
  }
  function sanitizeEx(e) {
    return { id: e.id, name: e.name, time: e.time, clock: e.clock, versionLabel: e.versionLabel, updated: e.updated || '', tp: e.tp, rating: e.rating, out: e.out, inputs: e.inputs, formulas: e.formulas, createdOn: e.createdOn || '' };
  }
  M.loadStore = function () {
    try {
      var raw = localStorage.getItem(STORE_KEY); if (!raw) return null;
      var o = JSON.parse(raw); if (!o || !Array.isArray(o.versions) || !o.versions.length) return null;
      return o;
    } catch (e) { return null; }
  };
  M.persist = function () {
    var s = A.state; if (!s.wb) return false;
    var payload = {
      v: 2, savedAt: new Date().toISOString(), dataDate: M.dataDate(),
      current: { label: String(MODEL.get(s.wb, K.version)), updated: String(MODEL.get(s.wb, K.updated)), note: s.saveNote || '', dirty: !!s.dirty, inputs: MODEL.snapshotInputs(s.wb) },
      versions: s.versions.map(sanitizeVer),
      exports: s.exports.map(sanitizeEx),
      nextExport: s.nextExport,
      files: s.files
    };
    function put(p) { try { localStorage.setItem(STORE_KEY, JSON.stringify(p)); return true; } catch (e) { return false; } }
    if (put(payload)) return true;
    // 容量不足：先只保留最近 2 个导出、最近 6 个版本，再试一次
    payload.exports = payload.exports.slice(-2);
    if (put(payload)) return true;
    payload.versions = payload.versions.slice(-6);
    return put(payload);
  };
  var persistTimer = null;
  M.persistSoon = function () {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(function () { persistTimer = null; M.persist(); }, 350);
  };
  // 启动时构建工作簿：恢复本地记录 → 刷新当日现价 → 数据日期滚动则自动生成新版本
  M.boot = function (spot) {
    var z = A.nowUTC8(), dataDate = M.dataDate(), store = M.loadStore();
    var cur = store && store.current ? store.current : null;
    // 版本纪元：纪元标记与 BASE_DATE 不一致时（含首次加载），清空全部历史版本与导出记录，
    // 把今天定为 V1；保留当前输入参数作为 V1 的输入。标记只写一次，之后正常从 V2 往上编号。
    var epoch = null; try { epoch = localStorage.getItem(EPOCH_KEY); } catch (e) {}
    if (epoch !== BASE_DATE) {
      if (cur) { cur.label = 'v1'; cur.updated = BASE_DATE; cur.dirty = false; cur.note = ''; }
      if (store) { store.versions = []; store.exports = []; store.nextExport = 1; }
      try { localStorage.setItem(EPOCH_KEY, BASE_DATE); } catch (e) {}
    }
    var meta = cur ? { version: cur.label || 'v1', updated: cur.updated || BASE_DATE } : { version: 'v1', updated: BASE_DATE };
    var wb = MODEL.build(spot, meta);
    A.state.wb = wb; // M.outputs 会读取 A.state.wb 统计公式数
    var baselineInputs = MODEL.snapshotInputs(wb);
    var bctx = wb.recalc(); wb.commit(bctx);
    var baseOut = M.outputs(bctx), baseDrv = M.driverValues(bctx);
    if (cur && cur.inputs) {
      MODEL.restoreInputs(wb, cur.inputs);
      // 2026-12-18 估值校准：旧版倍数按当前行情重定；仅当保存值仍是旧默认值时替换，手动改过的保留
      [[K.goldShare, 0.025, 0.0225], [K.m2Share, 0.0025, 0.001], [K.aumShare, 0.0015, 0.001], [K.settleMult, 25, 12], [K.nvtMult, 40, 28], [K.exitNvt, 60, 45]].forEach(function (m) {
        var curV = MODEL.get(wb, m[0]);
        if (Math.abs(curV - m[1]) < 1e-9) MODEL.set(wb, m[0], m[2]);
      });
    }
    // 现价永远跟随当日 daily.js 的 BTC 快照，避免旧输入把价格锁在上一天
    if (typeof spot === 'number' && isFinite(spot) && spot > 0) MODEL.set(wb, K.price, spot);
    var versions = (store && Array.isArray(store.versions) && store.versions.length) ? store.versions.map(sanitizeVer) : [];
    var madeBase = !versions.length;
    if (madeBase) versions.push({ id: 1, label: 'v1', time: z.hm, clock: z.sec, date: BASE_DATE, updatedAt: new Date().toISOString(), inputs: baselineInputs, out: clone(baseOut), drivers: baseDrv, note: '版本纪元起点 · V1（2026-12-18）', auto: false });
    var latest = versions[versions.length - 1];
    var curLabel = (cur && cur.label) || latest.label;
    var curDate = (cur && cur.updated) || latest.date || BASE_DATE;
    MODEL.set(wb, K.version, curLabel); MODEL.set(wb, K.updated, curDate);
    var ctx = wb.recalc(); wb.commit(ctx);
    var live = M.outputs(ctx);
    // 纪元起点 V1 以当前恢复后的输入与实时输出为准，并回填工作簿历史表起点行
    if (madeBase) {
      versions[0].inputs = MODEL.snapshotInputs(wb); versions[0].out = clone(live); versions[0].drivers = M.driverValues(ctx);
    }
    if (wb.index['Estimate Changes'] && wb.index['Estimate Changes'].cells['A43']) {
      var v1 = versions.filter(function (v) { return v.label === 'v1'; })[0];
      if (v1) {
        MODEL.set(wb, 'Estimate Changes!C43', Math.round(v1.out.tp));
        MODEL.set(wb, 'Estimate Changes!D43', v1.out.rating);
        MODEL.set(wb, 'Estimate Changes!E43', '版本纪元起点 · V1（2026-12-18）');
        ctx = wb.recalc(); wb.commit(ctx); live = M.outputs(ctx);
      }
    }
    var dirty = !!(cur && cur.dirty), saveNote = cur && cur.note ? cur.note : null;
    // 每日滚动：daily.js 的数据日期晚于最新已保存版本 → 自动生成并记录一个新版本
    if (String(latest.date || '') < dataDate) {
      var n = 1; versions.forEach(function (v) { if (v.id >= n) n = v.id + 1; });
      var label = 'v' + n, note = '每日自动更新（数据 ' + dataDate + '）';
      MODEL.set(wb, K.version, label); MODEL.set(wb, K.updated, dataDate);
      MODEL.appendHistory(wb, [label, dataDate, Math.round(live.tp), live.rating, note]);
      ctx = wb.recalc(); wb.commit(ctx); live = M.outputs(ctx);
      versions.push({ id: n, label: label, time: z.hm, clock: z.sec, date: dataDate, updatedAt: new Date().toISOString(), inputs: MODEL.snapshotInputs(wb), out: clone(live), drivers: M.driverValues(ctx), note: note, auto: true });
      dirty = false; saveNote = null;
    }
    latest = versions[versions.length - 1];
    MODEL.set(wb, K.version, latest.label); MODEL.set(wb, K.updated, latest.date || dataDate);
    ctx = wb.recalc(); wb.commit(ctx); live = M.outputs(ctx);
    var files = store && Array.isArray(store.files) && store.files.length ? clone(store.files) : clone(DATA.files);
    var exports = store && Array.isArray(store.exports) ? store.exports.map(function (e) { return Object.assign({}, e, { url: null, values: null, stale: !!e.stale, staleWhy: e.staleWhy || '' }); }) : [];
    var nextExport = 1; exports.forEach(function (e) { if (e.id >= nextExport) nextExport = e.id + 1; });
    if (store && store.nextExport && store.nextExport > nextExport) nextExport = store.nextExport;
    return { wb: wb, ctx: ctx, live: live, versions: versions, exports: exports, nextExport: nextExport, selExport: exports.length ? exports[exports.length - 1].id : null, files: files, dirty: dirty, saveNote: saveNote };
  };

  M.renderVer = function () {
    var s = A.state, b = $('#ver-badge'), ver = M.saved(); if (!b || !ver) return;
    b.textContent = ver.label + (ver.date ? ' · ' + ver.date : '') + (s.dirty ? ' · 有未保存改动' : ' · 已保存');
    b.title = '模型更新日期 ' + (ver.date || '—') + (ver.auto ? ' · 每日自动更新' : ' · 已保存版本') + (s.dirty ? '（当前有未保存改动）' : '');
    b.classList.toggle('dirty', !!s.dirty);
    var ts = $('#thesis-src'); if (ts) ts.textContent = '数值跟随已保存的 ' + ver.label + (ver.date ? '（' + ver.date + '）' : '');
  };

  M.renderTp = function () {
    var s = A.state, L = s.live, rt = L.rating, el = $('#tp-card');
    var poolDiff = (L.rel * 100);
    // 评级是动态的：相对基准池平均上行（默认 6%）超过 +5pp 买入、低于 −5pp 卖出；按当前目标价换算成现价区间
    var poolR = (L.pool || 0.06), buyPx = L.tp / (1 + poolR + 0.05), sellPx = L.tp / (1 + poolR - 0.05);
    var ruleTxt = '评级随现价实时重算：现价 ≤ ' + F(buyPx, 'usd0') + ' 买入 · ' + F(buyPx, 'usd0') + '–' + F(sellPx, 'usd0') + ' 持有 · ≥ ' + F(sellPx, 'usd0') + ' 卖出';
    el.innerHTML = '<div class="tp-head"><div class="tp-l">目标价 · 上行空间 ' + F(L.upside, 'p1') + '</div><div class="tp">' + F(L.tp, 'usd0') + '</div><div class="tp-rule">' + ruleTxt + '</div></div>' +
      '<div class="rating ' + A.ratingCls(rt) + '" title="评级规则：相对基准池平均上行（' + (poolR * 100).toFixed(1) + '%）>+5pp 为买入、<−5pp 为卖出，其余为持有；随现价与目标价实时重算。">' + rt + '</div>' +
      '<div class="kv"><div><div class="l">现价</div><div class="v">' + F(L.price, 'usd0') + '</div></div><div><div class="l">相对基准池</div><div class="v ' + cls(poolDiff) + '">' + sgn(poolDiff, 1) + 'pp</div></div><div><div class="l">分部 · NVT · 折现</div><div class="v">' + F(L.tpSotp, 'n0') + ' · ' + F(L.tpNvt, 'n0') + ' · ' + F(L.tpDcf, 'n0') + '</div></div></div>';
  };

  M.renderTie = function () {
    var s = A.state, L = s.live, ex = A.Outputs.latest(), el = $('#tie-card');
    var head = '<div class="card-h"><span class="t">与最近一次 Excel 导出逐项对账</span><span class="s">' + (ex ? ex.name + ' · ' + ex.time : '尚无导出') + (ex && ex.stale ? ' · <span class="stale-note">已过期</span>' : '') + '</span></div>';
    if (!ex) { el.innerHTML = head + '<div class="card-b"><table class="tie"><tr><td class="empty">尚无导出 — 在 HY4 运行“导出 Excel”，或在模型视图点击“导出 .xlsx”。</td></tr></table></div>'; return; }
    var rows = [
      ['目标价 (USD)', L.tp, ex.tp, 0, 'usd0'], ['评级', L.rating, ex.rating, 't', 'txt'], ['分部价值 / BTC', L.tpSotp, ex.out.tpSotp, 0, 'usd0'], ['NVT 价值 / BTC', L.tpNvt, ex.out.tpNvt, 0, 'usd0'], ['折现价值 / BTC', L.tpDcf, ex.out.tpDcf, 0, 'usd0'],
      ['权重 分部 / NVT / 折现', L.weights.map(function (w) { return F(w, 'p0'); }).join(' / '), ex.out.weights.map(function (w) { return F(w, 'p0'); }).join(' / '), 't', 'txt'],
      ['日均结算量 FY2027E ($B)', L.settle27, ex.out.settle27, 1, 'n1'], ['要求回报率', L.wacc, ex.out.wacc, 4, 'p2'], ['流通供应 (BTC)', L.supply, ex.out.supply, 0, 'n0']
    ];
    var h = '<table class="tie"><tr><th>项目</th><th>模型（实时）</th><th>导出</th><th>差异</th><th></th></tr>';
    rows.forEach(function (r) {
      var same, diff;
      if (r[3] === 't') { same = String(r[1]) === String(r[2]); diff = same ? '—' : '已变化'; }
      else { var d = r[1] - r[2]; same = Math.abs(d) < Math.pow(10, -r[3] - 1) / 2; diff = same ? '—' : sgn(d, r[3] === 4 ? 4 : 2); }
      h += '<tr><td>' + r[0] + '</td><td>' + (r[3] === 't' ? r[1] : F(r[1], r[5])) + '</td><td>' + (r[3] === 't' ? r[2] : F(r[2], r[5])) + '</td><td class="' + (same ? 'neu' : 'diff') + '">' + diff + '</td><td class="st ' + (same ? 'ok' : 'diff') + '">' + (same ? '✓ 一致' : 'Δ 差异') + '</td></tr>';
    });
    el.innerHTML = head + '<div class="card-b" style="padding:6px 0 8px">' + h + '</table></div>';
  };

  M.renderInputs = function () {
    var s = A.state, groups = {}, el = $('#inputs');
    MODEL.INPUTS.forEach(function (i) { (groups[i.group] = groups[i.group] || []).push(i); });
    var h = '<div class="card-h"><span class="t">估值输入</span><span class="s">与工作簿双向绑定</span></div>';
    Object.keys(groups).forEach(function (g) {
      h += '<div class="ig"><div class="gl">' + g + '</div>';
      groups[g].forEach(function (i) {
        var val = v(s.ctx, K[i.key]), dec = (String(i.step).split('.')[1] || '').length;
        h += '<div class="inp" data-key="' + i.key + '"><label>' + i.label + '</label><div class="nv"><input type="number" step="' + i.step + '" value="' + Number(val.toFixed(dec + 1)) + '" data-key="' + i.key + '"></div>' +
          (i.slider ? '<input type="range" min="' + i.slider[0] + '" max="' + i.slider[1] + '" step="' + i.slider[2] + '" value="' + val + '" data-key="' + i.key + '">' : '') + '</div>';
      });
      h += '</div>';
    });
    el.innerHTML = h;
    el.querySelectorAll('input[type=number]').forEach(function (inp) { inp.addEventListener('change', function () { M.setInput(inp.dataset.key, parseFloat(inp.value)); }); });
    el.querySelectorAll('input[type=range]').forEach(function (inp) { inp.addEventListener('input', function () { M.setInput(inp.dataset.key, parseFloat(inp.value), inp); }); });
  };
  M.setInput = function (key, val, fromEl) {
    if (isNaN(val)) { M.renderInputs(); return; }
    var s = A.state, cell = s.wb.index[K[key].split('!')[0]].cells[K[key].split('!')[1]], inp = MODEL.INPUTS.filter(function (i) { return i.key === key; })[0];
    var dec = (String(inp.step).split('.')[1] || '').length; val = Math.round(val * Math.pow(10, dec + 2)) / Math.pow(10, dec + 2);
    if (cell.v === val) return;
    cell.v = val; s.dirty = true; s.saveNote = '面板调整：' + inp.label;
    A.recalc({ source: 'inputs' });
    var box = $('#inputs input[type=number][data-key="' + key + '"]'); if (box && fromEl !== box) box.value = Number(val.toFixed(dec + 1));
    var rg = $('#inputs input[type=range][data-key="' + key + '"]'); if (rg && fromEl !== rg) rg.value = val;
  };

  M.renderCharts = function () {
    var s = A.state, L = s.live, c = col(), el = $('#charts'), W = Math.max(300, el.clientWidth);
    var colW = (W - 24) / 3, h = '', r = L.rows;
    // 1 分部估值
    var segCols = ['#5B8CFF', '#38E1FF', '#9B6BFF', '#FFB547'];
    h += '<div class="card"><div class="card-h"><span class="t">分部估值拆分</span><span class="s">总市值 $' + F(L.sotpEV / 1000, 'n0') + 'B</span></div><div class="card-b">' + CH.stackBar(L.sotp.map(function (p, i) { return { v: p.v, color: segCols[i] }; }), colW - 28, 30) +
      '<table class="mini-table" style="margin-top:8px">' + L.sotp.map(function (p, i) { return '<tr><td><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:' + segCols[i] + ';margin-right:6px"></span>' + p.name + '</td><td>' + F(p.v / 1000, 'n0') + 'B</td><td>' + F(p.v / L.sotpEV, 'p0') + '</td><td>' + F(p.ps, 'usd0') + '</td></tr>'; }).join('') +
      '<tr class="tot"><td>分部估值合计 → 每 BTC</td><td>' + F(L.sotpEV / 1000, 'n0') + 'B</td><td></td><td>' + F(L.tpSotp, 'usd0') + '</td></tr></table></div></div>';
    // 2 情景（色块卡片，铺满整张卡）
    h += '<div class="card scen-card"><div class="card-h"><span class="t">情景</span><span class="s">熊 / 基准 / 牛 · 加权目标价</span></div><div class="card-b"><div class="scen">' + L.scen.map(function (sc) {
      var rt = rateOf(sc.up, L.pool), rc = rt === '买入' ? 'buy' : rt === '卖出' ? 'sell' : 'hold';
      return '<div class="sc ' + sc.name + '"><div class="sc-hd"><span class="l">' + sc.label + '</span><span class="sc-rate ' + rc + '">' + rt + '</span></div>' +
        '<div class="v">' + F(sc.tp, 'usd0') + '</div><div class="sc-up">' + F(sc.up, 'p1') + ' <small>vs 现价</small></div>' +
        '<div class="sc-rows"><div><span>分部</span><b class="mono">' + F(sc.sotp, 'n0') + '</b></div><div><span>NVT</span><b class="mono">' + F(sc.nvt, 'n0') + '</b></div><div><span>折现</span><b class="mono">' + F(sc.dcf, 'n0') + '</b></div></div></div>';
    }).join('') + '</div></div></div>';
    // 3 折现模型与反向折现
    var pv = r.pvCF, pvTV = L.pvTV;
    h += '<div class="card"><div class="card-h"><span class="t">折现模型与反向折现</span><span class="s">要求回报率 ' + F(L.wacc, 'p2') + ' · 退出 NVT ' + F(L.exitNvt, 'mult') + '</span></div><div class="card-b"><div class="stat-row">' +
      '<div class="stat"><div class="l">每 BTC 折现价值</div><div class="v">' + F(L.tpDcf, 'usd0') + '</div></div><div class="stat"><div class="l">终值现值</div><div class="v">$' + F(pvTV / 1000, 'n0') + 'B</div></div><div class="stat"><div class="l">终值占比</div><div class="v">' + F(L.tvShare, 'p0') + '</div></div>' +
      '<div class="stat"><div class="l">现价隐含退出 NVT</div><div class="v" style="color:var(--purple)">' + F(L.impNvt, 'mult') + '</div></div><div class="stat"><div class="l">按模型 NVT 的隐含年化回报</div><div class="v" style="color:var(--purple)">' + F(L.impRet, 'p1') + '</div></div></div>' +
      '<div style="height:120px">' + CH.dcfBars(pv, pvTV, colW * 2 - 28, 120, c) + '</div>' +
      '<div class="kvlist" style="margin-top:6px"><span class="l">手续费现值合计</span><span class="v">$' + F(L.sumPV / 1000, 'n1') + 'B</span><span class="l">隐含终值 / 当前市值</span><span class="v">' + F(L.impMult, 'mult') + '</span><span class="l">结算量 CAGR FY25A–FY32E</span><span class="v">' + F(L.volCagr, 'p1') + '</span><span class="l">现价 NVT (FY2027E)</span><span class="v">' + F(L.curNvt, 'mult') + '</span></div></div></div>';
    // 4 目标价构建：三法加权（填补删表后的空位，解释目标价来源）
    var mNames = ['分部估值', 'NVT 倍数', '折现模型'], mVals = [L.tpSotp, L.tpNvt, L.tpDcf];
    var mCols = ['#5B8CFF', '#38E1FF', '#9B6BFF'];
    var mixRows = mNames.map(function (nm, i) {
      var wgt = L.weights[i] || 0;
      return '<div class="mix-row"><span class="mix-dot" style="background:' + mCols[i] + '"></span><span class="mix-n">' + nm + '</span>' +
        '<span class="mix-v mono">' + F(mVals[i], 'usd0') + '</span><span class="mix-w mono">' + F(wgt, 'p0') + '</span>' +
        '<span class="mix-c mono">' + F(mVals[i] * wgt, 'usd0') + '</span></div>';
    }).join('');
    h += '<div class="card"><div class="card-h"><span class="t">目标价构建 · 三法加权</span><span class="s">权重来自估值输入</span></div><div class="card-b">' +
      '<div class="mix-hd"><span>估值方法</span><span>价值/BTC</span><span>权重</span><span>加权贡献</span></div>' + mixRows +
      '<div style="margin-top:8px">' + CH.stackBar(mVals.map(function (val, i) { return { v: (L.weights[i] || 0), color: mCols[i] }; }), colW - 28, 26) + '</div>' +
      '<div class="kvlist" style="margin-top:6px"><span class="l">加权目标价</span><span class="v">' + F(L.tp, 'usd0') + '</span><span class="l">相对现价</span><span class="v ' + cls(L.upside) + '">' + sgn(L.upside * 100, 1) + '%</span><span class="l">评级</span><span class="v">' + L.rating + '</span></div>' +
      '</div></div>';
    // 5 敏感性
    h += '<div class="card w2"><div class="card-h"><span class="t">敏感性 — 折现价值 $/BTC</span><span class="s">要求回报率 × 退出 NVT</span></div><div class="card-b">' + CH.sensTable(L.sens.rowHdr.map(function (x) { return F(x, 'p2'); }), L.sens.cols.map(function (x) { return F(x, 'n0') + 'x'; }), L.sens.rows, c) + '</div></div>';
    el.innerHTML = h;
  };

  M.render = function () { M.renderTp(); M.renderTie(); M.renderVer(); };
  M.checkFlip = function () {
    var s = A.state, L = s.live, saved = M.saved();
    if (L.rating !== saved.out.rating && s.flipKey !== saved.label + L.rating) {
      s.flipKey = saved.label + L.rating;
      A.Outputs.refreshStale();
      A.alert('检测到评级翻转', '<div class="kvlist"><span class="l">已保存的 ' + saved.label + '</span><span class="v">' + saved.out.rating + ' · ' + F(saved.out.tp, 'usd0') + '</span><span class="l">实时模型</span><span class="v" style="color:var(--cyan)">' + L.rating + ' · ' + F(L.tp, 'usd0') + '</span></div><p style="margin-top:10px">实时工作簿现在对 BTC 的评级为 <b>' + L.rating + '</b>。在 <b>' + saved.out.rating + '</b> 评级下生成的导出会被标记为 <span class="stale-note">已过期</span>，直到你保存新版本并重新导出。</p>', [{ label: '保存版本', cls: 'primary', fn: function () { M.save(); } }, { label: '暂不保存', cls: '' }]);
    }
    if (L.rating === saved.out.rating) s.flipKey = null;
  };

  M.save = function (silent, opts) {
    opts = opts || {};
    var s = A.state, L = s.live, z = A.nowUTC8(), n = 1;
    s.versions.forEach(function (v) { if (v.id >= n) n = v.id + 1; });
    var label = 'v' + n, date = opts.date || z.iso;
    MODEL.set(s.wb, K.version, label); MODEL.set(s.wb, K.updated, date);
    MODEL.appendHistory(s.wb, [label, date, Math.round(L.tp), L.rating, s.saveNote || '手动保存']);
    var ctx = s.wb.recalc(); s.wb.commit(ctx); s.ctx = ctx; L = s.live = M.outputs(ctx);
    s.versions.push({ id: n, label: label, time: z.hm, clock: s.clock, date: date, updatedAt: new Date().toISOString(), inputs: MODEL.snapshotInputs(s.wb), out: JSON.parse(JSON.stringify(L)), drivers: M.driverValues(ctx), note: s.saveNote || '手动保存', auto: !!opts.auto });
    s.saveNote = null; s.dirty = false; s.flipKey = null;
    M.persist();
    A.Excel.render(); A.renderThesis(); A.Outputs.refreshStale(); M.render();
    if (!silent) A.toast('<div class="ti" style="color:var(--green)">✓</div><div><b>已保存版本 ' + label + ' · ' + date + '</b><span>目标价 ' + F(L.tp, 'usd0') + ' · ' + L.rating + ' · 驱动因子数值现在跟随 ' + label + '</span></div>');
    return s.versions[s.versions.length - 1];
  };
  M.restore = function (ver) {
    var s = A.state; MODEL.restoreInputs(s.wb, ver.inputs);
    MODEL.set(s.wb, K.version, ver.label); MODEL.set(s.wb, K.updated, ver.date || M.dataDate());
    s.dirty = true; s.saveNote = '从 ' + ver.label + ' 恢复'; A.recalc(); A.closeModal(); A.toast('<div class="ti">↺</div><div><b>输入已恢复到 ' + ver.label + '（' + (ver.date || '—') + '）</b><span>按“保存版本”前均为未保存状态；保存后会生成新版本</span></div>');
  };
  M.history = function () {
    var s = A.state, h = '<p style="margin-bottom:8px">共 <b>' + s.versions.length + '</b> 个版本，最新 <b>' + M.saved().label + '</b> · 更新日期 <b>' + (M.saved().date || '—') + '</b>' + (s.dirty ? ' · <span style="color:var(--amber)">当前有未保存改动</span>' : '') + '</p>' +
      '<table class="mini-table" style="font-family:var(--font)"><tr><th>版本</th><th>日期</th><th>时间</th><th>目标价</th><th>评级</th><th>备注</th><th></th></tr>' + s.versions.slice().reverse().map(function (vr) { return '<tr><td>' + vr.label + (vr.auto ? ' <span class="pill ok">自动</span>' : '') + '</td><td>' + (vr.date || '—') + '</td><td>' + vr.time + '</td><td>' + F(vr.out.tp, 'usd0') + '</td><td>' + vr.out.rating + '</td><td style="text-align:left">' + CH.esc(vr.note) + '</td><td><button class="btn sm" data-restore="' + vr.id + '">恢复</button></td></tr>'; }).join('') + '</table>' +
      '<p style="margin-top:8px;color:var(--muted);font-size:11px">版本纪元自 2026-12-18 起算，当天定为 V1，此前的历史版本已全部清空；之后每次数据更新或手动保存依次生成 V2、V3…。记录保存在当前浏览器。</p>';
    A.modal('模型版本历史', h, [{ label: '关闭', cls: '' }]);
    $('#modal-body').querySelectorAll('[data-restore]').forEach(function (b) { b.addEventListener('click', function () { M.restore(s.versions.filter(function (x) { return x.id === +b.dataset.restore; })[0]); }); });
  };

  /* ================= 内嵌 EXCEL ================= */
  var DRAFT_SHEETS = { Drivers: 1, IS: 1, CF: 1, BS: 1 };
  var MAIN_SHEETS = ['Cover', 'Valuation', 'Estimate Changes'];
  var X = A.Excel = { sheet: 'Cover', sel: null, editing: null, chainTimers: [], chainSel: null, showDraft: false };
  X.widths = function (sh) { var m = { Cover: [220, 200, 120, 460], Valuation: [330, 110, 130, 220, 14, 92, 92, 92, 92, 92, 92, 92] }; return (m[sh.name] || [330].concat(new Array(12).fill(104))); };
  X.renderTabs = function () {
    var h = '';
    var inDraft = !!DRAFT_SHEETS[X.sheet];
    var open = X.showDraft || inDraft;
    // 常用表常驻
    MAIN_SHEETS.forEach(function (name) {
      var sh = A.state.wb.index[name]; if (!sh) return;
      h += '<button class="tab' + (sh.name === X.sheet ? ' active' : '') + '" data-sh="' + sh.name + '">' + MODEL.sheetZh(sh.name) + '</button>';
    });
    // 底稿表折叠入口：追溯链跳到底稿表时自动展开，保证可见
    h += '<button class="tab tab-draft' + (open ? ' open' : '') + '" data-draft="1">底稿 ▾</button>';
    if (open) {
      A.state.wb.sheets.forEach(function (sh) { if (!DRAFT_SHEETS[sh.name]) return; h += '<button class="tab tab-draft-sheet' + (sh.name === X.sheet ? ' active' : '') + '" data-sh="' + sh.name + '">' + MODEL.sheetZh(sh.name) + '</button>'; });
    }
    h += '<div class="legend"><span><i style="background:#0000ff"></i>输入</span><span><i style="background:#000"></i>公式</span><span><i style="background:#008000"></i>跨表引用</span><span style="font-family:var(--font)">Enter = 重算 · 点击公式单元格可追溯引用链</span></div>';
    $('#xl-tabs').innerHTML = h;
    var tabs = $('#xl-tabs');
    tabs.querySelectorAll('.tab[data-sh]').forEach(function (b) { b.addEventListener('click', function () { X.sheet = b.dataset.sh; X.chainSel = null; X.render(); }); });
    var d = tabs.querySelector('.tab-draft');
    if (d) d.addEventListener('click', function () { X.showDraft = !X.showDraft; X.render(); });
  };
  X.cellHtml = function (sh, a, c, changedSet) {
    var kind = XL.kindOf(c), val = c.f ? A.state.ctx.get(sh.name, a) : c.v, txt = F(val, c.fmt);
    var cl = [kind === 'input' ? 'in' : kind === 'xref' ? 'xref' : kind === 'formula' ? 'calc' : 'lbl'];
    if (typeof val === 'number' && c.fmt !== 'txt') cl.push('num');
    if (c.s) cl.push(c.s); if (c.b) cl.push('b'); if (c.i) cl.push('i'); if (c.align) cl.push(c.align); if (XL.isErr(val)) cl.push('err');
    if (changedSet && changedSet.has(sh.name + '!' + a)) cl.push('flash');
    if (X.chainSel) { var idx = X.chainSel.index[sh.name + '!' + a]; if (idx !== undefined) cl.push(idx === X.chainSel.on ? 'chain on' : 'chain'); }
    if (X.hl === sh.name + '!' + a) cl.push('hl');
    return '<td class="' + cl.join(' ') + '" data-a="' + a + '">' + (txt === '-' ? '<span style="color:#999">-</span>' : CH.esc(txt)) + '</td>';
  };
  X.render = function (keepScroll) {
    var s = A.state, wb = s.wb, sh = wb.index[X.sheet], sc = $('#xl-scroll'), st = keepScroll ? { l: sc.scrollLeft, t: sc.scrollTop } : null;
    X.renderTabs();
    var widths = X.widths(sh), maxC = Math.max(sh.maxCol, 7), h = '<table class="xl"><thead><tr><th class="rowh" style="width:46px"></th>';
    for (var c = 0; c <= maxC; c++) h += '<th style="width:' + (widths[c] || 104) + 'px">' + XL.colToLetters(c) + '</th>';
    h += '</tr></thead><tbody>';
    var maxR = Math.min(sh.maxRow, 70);
    for (var r = 0; r <= maxR; r++) {
      h += '<tr' + (r < 4 ? ' class="fz f' + (r + 1) + '"' : '') + '><th class="rowh">' + (r + 1) + '</th>';
      for (var c2 = 0; c2 <= maxC; c2++) { var a = XL.colToLetters(c2) + (r + 1), cell = sh.cells[a]; h += cell ? X.cellHtml(sh, a, cell, X.flashSet) : '<td></td>'; }
      h += '</tr>';
    }
    h += '</tbody></table>';
    sc.innerHTML = h; if (st) { sc.scrollLeft = st.l; sc.scrollTop = st.t; }
    X.flashSet = null;
    X.updateChecks();
    X.renderSide();
    $('#xl-fcount').textContent = s.live.formulas + ' 个公式';
    if (X.chainSel && X.chainSel.on > 0) { var el = sc.querySelector('td.chain.on'); if (el) el.scrollIntoView({ block: 'center', inline: 'center' }); }
  };
  X.updateChecks = function (changed) {
    var s = A.state, L = s.live, el = $('#xl-checks'), ok = function (b) { return b ? '' : ' bad'; };
    var bs = L.chkBS === 'OK', cash = L.chkCash === 'OK', tpTie = Math.abs(v(s.ctx, K.tp) - L.tp) < 0.005;
    el.innerHTML = '<div class="chk' + ok(bs) + '">供需平衡 ' + (bs ? '✓ 11/11 年' : '✗') + '</div><div class="chk' + ok(cash) + '">余额一致 ' + (cash ? '✓' : '✗') + '</div><div class="chk' + ok(tpTie) + '">目标价 = 模型视图 ✓ ' + F(L.tp, 'usd0') + '</div><div class="chk' + ok(L.chkWeights === 'OK') + '">权重 ' + F(L.weights[0] + L.weights[1] + L.weights[2], 'p0') + '</div>';
  };
  X.renderSide = function () {
    var el = $('#xl-side');
    if (!X.chainSel) { el.innerHTML = '<div class="sh">引用链</div><div class="sd">点击任一公式单元格，按顺序高亮从输入到它的引用链，并在此列出每一步的数值。<br><br>数字遵循 Excel 格式：<b>#,##0</b>，负数用<b>括号</b>表示，百分比以及 <b>0.0x</b> 倍数。<br><br>只有蓝色单元格可编辑。按 <b>Enter</b> 重算整本工作簿。</div>'; return; }
    el.innerHTML = '<div class="sh">引用链 · ' + X.chainSel.target + '</div><div class="sd">从输入到目标的最深依赖路径。悬停某一步可定位其单元格。</div>' + X.chainSel.steps.map(function (st, i) { return '<div class="step ' + st.kind + (i === X.chainSel.on ? ' on' : '') + '" data-i="' + i + '"><div class="n">' + (i + 1) + '</div><div><div class="l">' + CH.esc(st.label) + '</div><div class="a">' + MODEL.sheetZh(st.sheet) + ' ' + st.sheet + '!' + st.addr + (st.f ? ' · ' + CH.esc(st.f) : ' · 输入') + '</div></div><div class="v">' + F(st.v, st.fmt) + '</div></div>'; }).join('');
    el.querySelectorAll('.step').forEach(function (d) { d.addEventListener('mouseenter', function () { var st = X.chainSel.steps[+d.dataset.i]; A.Excel.spotlight(st.sheet, st.addr); }); d.addEventListener('mouseleave', function () { A.Excel.spotlight(null); }); });
  };
  X.spotlight = function (sheet, addr) {
    var sc = $('#xl-scroll'); sc.querySelectorAll('td.hl').forEach(function (t) { t.classList.remove('hl'); });
    if (!sheet) return;
    if (sheet !== X.sheet) { X.sheet = sheet; X.render(true); }
    var td = sc.querySelector('td[data-a="' + addr + '"]'); if (td) { td.classList.add('hl'); td.scrollIntoView({ block: 'center', inline: 'center' }); }
  };
  X.clearChain = function () { X.chainTimers.forEach(clearTimeout); X.chainTimers = []; };
  X.select = function (sh, a) {
    var s = A.state, c = sh.cells[a]; if (!c) { $('#xl-fx').textContent = ''; return; }
    X.clearChain(); X.chainSel = null;
    $('#xl-name').textContent = a;
    $('#xl-fx').innerHTML = c.f ? CH.esc(c.f).replace(/([A-Za-z][A-Za-z0-9 ]*!)?(\$?[A-Z]{1,3}\$?\d+(:\$?[A-Z]{1,3}\$?\d+)?)/g, '<span class="ref-part">$&</span>') : (typeof c.v === 'number' ? String(c.v) : CH.esc(c.v || ''));
    if (c.f) {
      var steps = XL.chain(s.wb, s.ctx, sh.name, a, 12);
      X.chainSel = { target: sh.name + '!' + a, steps: steps, on: -1, index: {} };
      steps.forEach(function (st, i) { X.chainSel.index[st.sheet + '!' + st.addr] = i; });
      steps.forEach(function (st, i) { X.chainTimers.push(setTimeout(function () { X.chainSel.on = i; if (st.sheet !== X.sheet) { X.sheet = st.sheet; } X.render(true); var td = $('#xl-scroll').querySelector('td[data-a="' + st.addr + '"]'); if (td) td.scrollIntoView({ block: 'center', inline: 'center' }); }, 380 * (i + 1))); });
      X.renderSide();
    } else X.renderSide();
  };
  X.beginEdit = function (td) {
    var s = A.state, sh = s.wb.index[X.sheet], a = td.dataset.a, c = sh.cells[a];
    if (!c || !c.ed || X.editing) return;
    X.editing = { a: a, td: td, done: false };
    var inp = document.createElement('input'); inp.className = 'xle'; inp.value = c.v; td.appendChild(inp); td.classList.add('editing'); inp.focus(); inp.select();
    inp.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); X.commit(inp.value); }
      else if (e.key === 'Escape') { e.preventDefault(); X.cancel(); }
    });
    inp.addEventListener('blur', function () { if (X.editing && !X.editing.done) X.commit(inp.value); });
    inp.addEventListener('click', function (e) { e.stopPropagation(); });
  };
  X.endEdit = function () { var td = X.editing.td, i = td.querySelector('.xle'); if (i) i.remove(); td.classList.remove('editing'); X.editing = null; };
  X.cancel = function () { if (X.editing) { X.editing.done = true; X.endEdit(); } };
  X.commit = function (raw0) {
    if (!X.editing || X.editing.done) return;
    X.editing.done = true;
    var s = A.state, sh = s.wb.index[X.sheet], a = X.editing.a, c = sh.cells[a];
    var raw = parseFloat(String(raw0).replace(/[, $x%]/g, '')), val = isNaN(raw) ? c.v : raw;
    if (!isNaN(raw) && /^p/.test(c.fmt) && Math.abs(raw) > 1) val = raw / 100;
    if (val !== c.v) {
      c.v = val; s.dirty = true; s.saveNote = '编辑 ' + MODEL.sheetZh(X.sheet) + '!' + a;
      var ctx = s.wb.recalc(), changed = s.wb.commit(ctx); s.ctx = ctx; s.live = M.outputs(ctx);
      X.flashSet = new Set(changed);
      M.render(); M.renderCharts(); M.renderInputs(); A.Outputs.refreshStale(); M.checkFlip();
    }
    X.endEdit(); X.render(true);
  };
  X.bind = function () {
    var sc = $('#xl-scroll');
    sc.addEventListener('click', function (e) {
      var td = e.target.closest('td'); if (!td || !td.dataset.a || e.target.classList.contains('xle')) return;
      var s = A.state, sh = s.wb.index[X.sheet], c = sh.cells[td.dataset.a];
      var same = X.sel === X.sheet + '!' + td.dataset.a;
      X.sel = X.sheet + '!' + td.dataset.a;
      if (c && c.ed && same) { X.beginEdit(td); return; }
      X.select(sh, td.dataset.a);
    });
    sc.addEventListener('dblclick', function (e) { var td = e.target.closest('td.in'); if (td) X.beginEdit(td); });
    document.addEventListener('keydown', function (e) {
      if (X.editing || !X.active()) return;
      if (e.key === 'Enter' && X.sel) { var p = X.sel.split('!'), sh = A.state.wb.index[p[0]], td = sc.querySelector('td[data-a="' + p[1] + '"]'); if (td && td.classList.contains('in')) { X.beginEdit(td); e.preventDefault(); } }
    });
  };
  X.active = function () { return A.state.view === 'model' && A.state.modelTab === 'workbook'; };
  X.download = function () {
    var s = A.state, bytes = XL.buildXlsx(s.wb), blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'BTC_Model_' + M.saved().label + (s.dirty ? '_unsaved' : '') + '.xlsx'; document.body.appendChild(a); a.click(); a.remove();
    A.toast('<div class="ti" style="color:var(--green)">✓</div><div><b>工作簿已导出</b><span>7 张表 · ' + s.live.formulas + ' 个公式 · 保留冻结窗格与格式</span></div>');
  };

})(APP);
