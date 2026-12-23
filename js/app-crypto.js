/* ------------------------------------------------------------------
   应用 · 加密终端 — 行情 / 衍生品 / 链上
   数据全部来自 CRYPTO 实时层；取不到就显示“未取得”，不编造。
   所有时间统一 UTC+8。
------------------------------------------------------------------- */
var APP = window.APP || {};
(function (A) {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var C = window.CRYPTO;

  var S = {
    pair: 'BTC', tf: '15m', market: 'perp',
    k: null, tk: null, pp: null, oi: null,
    fh: null, ls: null, oih: null, tkr: null, fng: null, quotes: null,
    panic: null, panicAt: null, panicSrc: null,
    qAt: null, qSrc: null, wsOn: false, wsSrc: null, wsRetry: 0, wsRetryMs: 0, busy: false, timers: [], err: null
  };
  // 秒级推送连接状态：让「自动重连中」可见，无需用户手动重拉
  function wsTag() {
    if (S.wsOn) return ' · 秒级在线';
    if (S.wsRetry) return ' · 自动重连中(第' + S.wsRetry + '次)';
    return '';
  }
  A.Crypto = { S: S, wsTag: wsTag };

  /* ---------- 格式化 ---------- */
  function dec(p) { p = Math.abs(p || 0); return p >= 1000 ? 1 : p >= 10 ? 2 : p >= 1 ? 3 : p >= 0.01 ? 5 : 7; }
  function fp(p) { if (p === null || p === undefined || !isFinite(p)) return '—'; return p.toLocaleString('en-US', { minimumFractionDigits: dec(p), maximumFractionDigits: dec(p) }); }
  function fq(q) { if (q === null || q === undefined || !isFinite(q)) return '—'; return q >= 1000 ? q.toLocaleString('en-US', { maximumFractionDigits: 0 }) : q >= 1 ? q.toFixed(3) : q.toFixed(4); }
  function fUSD(v) { if (v === null || v === undefined || !isFinite(v)) return '—'; var a = Math.abs(v); if (a >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B'; if (a >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M'; if (a >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K'; return '$' + v.toFixed(0); }
  function pct(x, d) { if (x === null || x === undefined || !isFinite(x)) return '—'; return (x >= 0 ? '+' : '') + x.toFixed(d === undefined ? 2 : d) + '%'; }
  function sgn(x, d) { if (x === null || x === undefined || !isFinite(x)) return '—'; return (x >= 0 ? '+' : '') + x.toFixed(d === undefined ? 2 : d); }
  function cls(x) { return x > 0 ? 'up' : x < 0 ? 'down' : 'neu'; }
  var FNG_ZH = { 'Extreme Fear': '极度恐惧', 'Fear': '恐惧', 'Neutral': '中性', 'Greed': '贪婪', 'Extreme Greed': '极度贪婪' };
  function fngZh(c2) { return FNG_ZH[c2] || c2 || ''; }
  A.Crypto.fngZh = fngZh;
  function esc(s) { return CH.esc(s); }
  function tfLabel(k) { return C.tfOf(k).label; }
  A.Crypto.fp = fp; A.Crypto.fUSD = fUSD; A.Crypto.pct = pct; A.Crypto.dec = dec;

  /* ---------- 指标 ---------- */
  function sma(arr, n, i) { if (i < n - 1) return null; var s = 0; for (var k = i - n + 1; k <= i; k++) s += arr[k]; return s / n; }
  function atr(k, n) {
    if (!k || k.length < 3) return null;
    var tr = [], start = Math.max(1, k.length - n);
    for (var i = start; i < k.length; i++) { var c = k[i], p = k[i - 1].c; tr.push(Math.max(c.h - c.l, Math.abs(c.h - p), Math.abs(c.l - p))); }
    return tr.reduce(function (a, b) { return a + b; }, 0) / (tr.length || 1);
  }
  function swings(k, look) {
    if (!k || k.length < 5) return { hi: null, lo: null };
    var a = k.slice(-Math.min(look, k.length)), hi = -Infinity, lo = Infinity;
    a.forEach(function (c) { if (c.h > hi) hi = c.h; if (c.l < lo) lo = c.l; });
    return { hi: hi, lo: lo };
  }
  A.Crypto.atr = atr;

  /* =====================================================================
     K 线图（价格 + 成交量 + MA20/MA60 + 十字光标）
  ===================================================================== */
  function drawChart() {
    var box = $('#term-chart'), tip = $('#term-tip');
    if (!box) return;
    var k = S.k;
    if (!k || !k.length) { box.innerHTML = '<div class="empty"><div class="ic">◫</div>未取得 ' + S.pair + ' ' + tfLabel(S.tf) + ' K 线<br><span class="mono" style="font-size:11px">' + esc(S.err || '数据源不可用，稍后自动重试') + '</span></div>'; return; }
    var c = A.col();
    var w = box.clientWidth || 900, h = box.clientHeight || 420;
    var L = 8, R = 74, T = 12, B = 24, iw = w - L - R, ih = h - T - B;
    var ph = Math.round(ih * 0.76), vh = ih - ph - 8, pt = T, vt = T + ph + 8;
    var n = k.length, step = iw / n, bw = Math.max(2, Math.min(14, step * 0.62));
    var hi = -Infinity, lo = Infinity, vmax = 0, closes = [];
    k.forEach(function (d) { if (d.h > hi) hi = d.h; if (d.l < lo) lo = d.l; if (d.v > vmax) vmax = d.v; closes.push(d.c); });
    var pad = (hi - lo) * 0.06 || hi * 0.01; hi += pad; lo -= pad;
    function y(v) { return pt + ph - (v - lo) / (hi - lo) * ph; }
    function x(i) { return L + (i + 0.5) * step; }
    function vy(v) { return vt + vh - (v / (vmax || 1)) * vh; }
    var o = [];
    // 网格 + 右侧价格轴
    for (var g = 0; g <= 5; g++) {
      var v = lo + (hi - lo) * g / 5, yy = y(v);
      o.push('<line class="grid" x1="' + L + '" x2="' + (w - R) + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '"/>');
      o.push(CH.T(w - R + 6, yy + 3.5, fp(v), 'text-anchor="start"'));
    }
    o.push('<line class="ax" x1="' + L + '" x2="' + (w - R) + '" y1="' + (pt + ph) + '" y2="' + (pt + ph) + '"/>');
    o.push('<line class="ax" x1="' + L + '" x2="' + (w - R) + '" y1="' + (vt + vh) + '" y2="' + (vt + vh) + '"/>');
    // 时间轴
    var tstep = Math.max(1, Math.round(n / 7));
    for (var i = 0; i < n; i += tstep) {
      var lab = C.stamp(k[i].t);
      o.push(CH.T(x(i), h - 7, S.tf === '1d' || S.tf === '1w' ? lab.slice(0, 5) : lab.slice(6), 'text-anchor="middle"'));
    }
    // K 线 + 量
    for (var j = 0; j < n; j++) {
      var d = k[j], up = d.c >= d.o, col = up ? c.up : c.down, cx = x(j);
      o.push('<line x1="' + cx.toFixed(1) + '" x2="' + cx.toFixed(1) + '" y1="' + y(d.h).toFixed(1) + '" y2="' + y(d.l).toFixed(1) + '" stroke="' + col + '" stroke-width="1"/>');
      var t0 = y(Math.max(d.o, d.c)), b0 = y(Math.min(d.o, d.c));
      o.push('<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + t0.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, b0 - t0).toFixed(1) + '" fill="' + col + '"/>');
      o.push('<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + vy(d.v).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, vt + vh - vy(d.v)).toFixed(1) + '" fill="' + col + '" opacity="0.38"/>');
    }
    // 均线
    [[20, c.cyan], [60, c.purple]].forEach(function (m) {
      var pts = [];
      for (var i2 = 0; i2 < n; i2++) { var mv = sma(closes, m[0], i2); if (mv !== null) pts.push([x(i2), y(mv)]); }
      if (pts.length > 1) o.push('<path d="' + pts.map(function (p, i3) { return (i3 ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join('') + '" fill="none" stroke="' + m[1] + '" stroke-width="1.5" opacity="0.9"/>');
    });
    // 现价线
    var last = k[n - 1], ly = y(last.c), lc = last.c >= last.o ? c.up : c.down;
    o.push('<line x1="' + L + '" x2="' + (w - R) + '" y1="' + ly.toFixed(1) + '" y2="' + ly.toFixed(1) + '" stroke="' + lc + '" stroke-dasharray="3 3" opacity="0.7"/>');
    o.push('<rect x="' + (w - R + 2) + '" y="' + (ly - 9).toFixed(1) + '" width="' + (R - 4) + '" height="18" rx="4" fill="' + lc + '"/>');
    o.push(CH.T(w - R + 6, ly + 4, fp(last.c), 'text-anchor="start" style="fill:#04060B;font-weight:700"'));
    // 图例
    var ma20 = sma(closes, 20, n - 1), ma60 = sma(closes, 60, n - 1);
    o.push(CH.T(L + 4, T + 10, S.pair + '/USDT · ' + tfLabel(S.tf), 'class="lb" style="fill:' + c.text + '"'));
    o.push(CH.T(L + 4, T + 24, 'MA20 ' + (ma20 ? fp(ma20) : '—'), 'style="fill:' + c.cyan + '"'));
    o.push(CH.T(L + 110, T + 24, 'MA60 ' + (ma60 ? fp(ma60) : '—'), 'style="fill:' + c.purple + '"'));
    o.push('<line id="ch-x" x1="0" x2="0" y1="' + pt + '" y2="' + (vt + vh) + '" stroke="' + c.blue + '" opacity="0"/>');
    o.push('<rect id="ch-hl" x="0" y="' + pt + '" width="' + step.toFixed(1) + '" height="' + ih + '" fill="' + c.blue + '" opacity="0"/>');
    box.innerHTML = CH.svg(w, h, o.join('') + '<g id="ch-cross"></g><rect id="ch-cap" x="' + L + '" y="' + pt + '" width="' + iw + '" height="' + ih + '" fill="transparent"/>');
    var cap = box.querySelector('#ch-cap'), cross = box.querySelector('#ch-cross'), hlx = box.querySelector('#ch-hl'), chx = box.querySelector('#ch-x');
    cap.addEventListener('mousemove', function (e) {
      var r = box.getBoundingClientRect(), sx = r.width / w;
      var px = (e.clientX - r.left) / sx, i = Math.max(0, Math.min(n - 1, Math.floor((px - L) / step))), dd = k[i];
      hlx.setAttribute('x', L + i * step); hlx.setAttribute('opacity', 0.07);
      chx.setAttribute('x1', x(i)); chx.setAttribute('x2', x(i)); chx.setAttribute('opacity', 0.75);
      var chg = i ? (dd.c / k[i - 1].c - 1) * 100 : 0;
      cross.innerHTML = '<circle cx="' + x(i) + '" cy="' + y(dd.c) + '" r="3.5" fill="#fff" stroke="' + c.blue + '"/>';
      tip.innerHTML = '<b style="color:#fff">' + C.stamp(dd.t) + ' UTC+8</b>\n开 ' + fp(dd.o) + '   高 ' + fp(dd.h) + '\n低 ' + fp(dd.l) + '   收 ' + fp(dd.c) + '\n量 ' + fq(dd.v) + ' ' + S.pair + '   <span style="color:' + (chg >= 0 ? c.up : c.down) + '">' + pct(chg) + '</span>' +
        (sma(closes, 20, i) ? '\nMA20 ' + fp(sma(closes, 20, i)) : '') + (sma(closes, 60, i) ? '   MA60 ' + fp(sma(closes, 60, i)) : '');
      tip.classList.add('on');
      var tx = x(i) * sx + 16, ty = e.clientY - r.top - 20;
      if (tx > r.width - 230) tx = x(i) * sx - 220;
      tip.style.left = tx + 'px'; tip.style.top = Math.max(4, Math.min(ty, r.height - 120)) + 'px';
    });
    cap.addEventListener('mouseleave', function () { tip.classList.remove('on'); hlx.setAttribute('opacity', 0); chx.setAttribute('opacity', 0); cross.innerHTML = ''; });
  }
  A.Crypto.drawChart = drawChart;

  /* =====================================================================
     顶部行情条
  ===================================================================== */
  function renderHead() {
    var el = $('#term-head'); if (!el) return;
    var t = S.tk, p = S.pp, k = S.k, a = atr(k, 14);
    var price = t ? t.p : (k && k.length ? k[k.length - 1].c : null);
    var chg = t ? t.chg : null;
    var up = (chg || 0) >= 0;
    var basis = p && p.mark && p.index ? (p.mark / p.index - 1) * 100 : null;
    var fund = p ? p.funding : null;
    var nf = C.nextFunding(p && p.nextFunding), nextIn = nf.ms - Date.now();
    var oiUsd = S.oi && price ? S.oi.oi * price : (S.oih && S.oih.length ? S.oih[S.oih.length - 1].usd : null);
    function cell(l, v, klass, sub) { return '<div class="th-cell"><div class="l">' + l + '</div><div class="v mono ' + (klass || '') + '">' + v + '</div>' + (sub ? '<div class="s">' + sub + '</div>' : '') + '</div>'; }
    el.innerHTML =
      '<div class="th-price"><div class="th-pair"><b>' + S.pair + '</b><span>/USDT</span></div>' +
      '<div class="th-px mono ' + cls(chg) + '">' + fp(price) + '</div>' +
      '<div class="th-chg mono ' + cls(chg) + '">' + (chg === null ? '—' : pct(chg)) + '<span>24h</span></div></div>' +
      '<div class="th-grid">' +
      cell('24h 最高', t ? fp(t.hi) : '—') +
      cell('24h 最低', t ? fp(t.lo) : '—') +
      cell('24h 成交额', t ? fUSD(t.qvol) : '—') +
      cell('标记价', p && p.mark ? fp(p.mark) : '—', '', p && p.index ? '指数 ' + fp(p.index) : '') +
      cell('资金费率', fund === null || fund === undefined ? '—' : (fund * 100).toFixed(4) + '%', cls(fund), fund === null || fund === undefined ? '' : '年化 ' + (fund * 3 * 365 * 100).toFixed(1) + '%') +
      cell('下次结算', fmtDur(nextIn), '', C.stamp(nf.ms) + (nf.approx ? ' · 推算' : '')) +
      cell('基差', basis === null ? '—' : sgn(basis, 3) + '%', cls(basis)) +
      cell('未平仓 OI', oiUsd ? fUSD(oiUsd) : (S.oi ? fq(S.oi.oi) + ' ' + S.pair : '—'), '', S.oih && S.oih.length > 1 ? '较 ' + tfLabel('1h') + ' 前 ' + pct((S.oih[S.oih.length - 1].oi / S.oih[0].oi - 1) * 100) : '') +
      cell('ATR(14) ' + tfLabel(S.tf), a ? fp(a) : '—', '', a && price ? '≈ ' + (a / price * 100).toFixed(2) + '%' : '') +
      '</div>';
  }
  function fmtDur(ms) { var s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + '时' : '') + ('' + m).padStart(2, '0') + '分' + ('' + x).padStart(2, '0') + '秒'; }
  A.Crypto.fmtDur = fmtDur;


  /* =====================================================================
     关键价位（由实时 K 线推导，不写死）
  ===================================================================== */
  function levels() {
    var k = S.k, t = S.tk, p = S.pp, out = [];
    if (!k || !k.length) return out;
    var px = t ? t.p : k[k.length - 1].c, a = atr(k, 14) || px * 0.01;
    var sw = swings(k, 48), sw2 = swings(k, 120);
    function add(p2, kind, label, note) { if (p2 && isFinite(p2)) out.push({ p: p2, kind: kind, label: label, note: note }); }
    if (t && t.hi) add(t.hi, 'r', '24h 高点', '突破并站稳 → 多头延续信号');
    if (sw2.hi) add(sw2.hi, 'r', '近 ' + Math.min(120, k.length) + ' 根高点', '区间上沿，突破需成交量配合');
    if (p && p.mark) add(p.mark, 'r', '标记价', '永续强平按标记价计算，偏离现价即有插针风险');
    if (t && t.lo) add(t.lo, 's', '24h 低点', '跌破 → 空头接管，止损级联风险');
    if (sw2.lo) add(sw2.lo, 's', '近 ' + Math.min(120, k.length) + ' 根低点', '区间下沿，跌破后量度目标见下');
    add(px - a * 1.5, 's', '1.5 ATR 支撑', '波动率推导的战术支撑');
    add(px + a * 1.5, 'r', '1.5 ATR 阻力', '波动率推导的战术阻力');
    if (sw.lo) add(sw.lo - a * 2, 's', '破位量度目标', '跌破区间下沿后的第一目标');
    out.push({ p: px, kind: 'p', label: '现价 · ' + (S.qAt ? S.qAt + ' UTC+8' : '实时'), note: '随行情刷新移动' });
    // 合并几乎重合的价位（例如 24h 高点与近 120 根高点相同），避免同一价格出现两行
    var tol = Math.max(a * 0.15, px * 0.0005), merged = [];
    out.sort(function (x, y) { return y.p - x.p; });
    out.forEach(function (r) {
      var hit = null;
      for (var i = 0; i < merged.length; i++) { if (merged[i].kind === r.kind && Math.abs(merged[i].p - r.p) <= tol) { hit = merged[i]; break; } }
      if (hit && r.kind !== 'p') { if (hit.label.indexOf(r.label) < 0) hit.label += ' / ' + r.label; hit.note += '；' + r.note; }
      else merged.push(r);
    });
    return merged;
  }
  A.Crypto.levels = levels;
  function renderLevels() {
    var el = $('#term-levels'); if (!el) return;
    var rows = levels(), px = S.tk ? S.tk.p : (S.k && S.k.length ? S.k[S.k.length - 1].c : null);
    if (!rows.length) { el.innerHTML = '<div class="empty" style="height:auto;padding:26px 10px"><div class="ic">⌖</div>未取得 K 线，无法推导价位</div>'; return; }
    var lo = rows[rows.length - 1].p, hi = rows[0].p;
    el.innerHTML = rows.map(function (r) {
      var tag = r.kind === 'r' ? '阻力' : r.kind === 's' ? '支撑' : '现价';
      var diff = px ? (r.p / px - 1) * 100 : null;
      return '<div class="lad-row k-' + r.kind + '" data-p="' + r.p + '" title="' + esc(r.note) + '">' +
        '<span class="lad-p mono">' + fp(r.p) + '</span><span class="lad-tag">' + tag + '</span>' +
        '<span class="lad-l">' + esc(r.label) + '</span>' +
        '<span class="lad-d mono ' + (diff === null ? '' : cls(diff)) + '">' + (r.kind === 'p' || diff === null ? '—' : pct(diff)) + '</span></div>';
    }).join('') +
      '<div class="lad-foot">区间 ' + fp(lo) + ' – ' + fp(hi) + ' · 价位由实时 ' + tfLabel(S.tf) + ' K 线与 ATR 推导，点击可填入交易计划</div>';
    $$('#term-levels .lad-row').forEach(function (r) { r.addEventListener('click', function () { if (A.Plan && A.Plan.setEntry) A.Plan.setEntry(+r.dataset.p); }); });
  }

  /* =====================================================================
     左侧自选
  ===================================================================== */
  function renderWatch() {
    var el = $('#watch'); if (!el) return;
    var c = A.col(), q = S.quotes || {};
    el.innerHTML = C.PAIRS.map(function (p) {
      var d = q[p.t] || {}, act = p.t === S.pair;
      var ch = d.chg === undefined || d.chg === null ? null : d.chg;
      return '<div class="stock' + (act ? ' active' : '') + '" data-t="' + p.t + '">' +
        '<span class="tk">' + p.t + '</span>' +
        '<span class="spark">' + (d.spark ? CH.spark(d.spark, 54, 18, (ch || 0) >= 0 ? c.up : c.down, true) : '<span class="nospark"></span>') + '</span>' +
        '<span class="px mono">' + (d.p ? fp(d.p) : '—') + '</span>' +
        '<span class="ch mono ' + cls(ch) + '">' + (ch === null ? '—' : pct(ch)) + '</span></div>';
    }).join('');
    $$('#watch .stock').forEach(function (e2) { e2.addEventListener('click', function () { A.Crypto.setPair(e2.dataset.t); }); });
  }
  // 秒级推送只改自选行的价格/涨跌文本，不重建 spark 与点击绑定
  function updateWatchPrice(t, q) {
    var el = $('#watch .stock[data-t="' + t + '"]'); if (!el) return;
    var px = el.querySelector('.px'), chEl = el.querySelector('.ch'), ch = q.chg;
    if (px) px.textContent = q.p ? fp(q.p) : '—';
    if (chEl) { chEl.textContent = ch === null || ch === undefined ? '—' : pct(ch); chEl.className = 'ch mono ' + cls(ch); }
  }
  // 关键价位里的「现价」行跟随秒级推送移动
  function updateLevelsPrice() {
    var row = $('#term-levels .lad-row.k-p');
    if (row && S.tk) { var p = row.querySelector('.lad-p'); if (p) p.textContent = fp(S.tk.p); }
  }
  /* =====================================================================
     链上恐慌数据（左栏卡片）：优先用云端 /api/live?t=panic，失败时由实时层与快照回退
     - 恐惧贪婪 / 资金费率 / 多空比 / 主动买卖 / 24h 爆仓 / OI 24h / ATR
  ===================================================================== */
  function fnum(x) { return typeof x === 'number' && isFinite(x) ? x : null; }
  function microOf(idx, key) {
    var m = (DATA.trade && DATA.trade.micro) || [];
    if (Array.isArray(m)) return m[idx] || null;
    return m[key] || null;
  }
  function renderPanic() {
    var el = $('#panic'); if (!el) return;
    var P = S.panic || {}, c = A.col(), rows = [];
    // 1) 恐惧贪婪
    var fg = P.fearGreed || null, fgV = null, fgCls = '';
    if (fg && fnum(fg.v) !== null) { fgV = fg.v; fgCls = fg.cls || ''; }
    else if (S.fng && S.fng.length) { fgV = S.fng[0].v; fgCls = fngZh(S.fng[0].cls); }
    if (fgV !== null && fgCls && !/[\u4e00-\u9fa5]/.test(fgCls)) fgCls = fngZh(fgCls);
    rows.push({
      k: '恐惧贪婪', go: 'chain',
      v: fgV === null ? '—' : fgV + '/100',
      tag: fgV === null ? '待更新' : (fgCls || (fgV <= 25 ? '极度恐惧' : fgV <= 45 ? '恐惧' : fgV <= 55 ? '中性' : fgV <= 75 ? '贪婪' : '极度贪婪')),
      st: fgV === null ? 'off' : (fgV <= 25 || fgV >= 75 ? 'risk' : fgV <= 45 || fgV >= 55 ? 'watch' : 'ok'),
      sub: 'Alternative.me' + (fg && fnum(fg.diff) !== null ? ' · 较昨日 ' + (fg.diff >= 0 ? '+' : '') + fg.diff : ''),
      title: '恐惧与贪婪指数 0–100；极端恐惧/贪婪常作为反向辅助信号，非交易指令。'
    });
    // 2) 资金费率
    var fr = null;
    if (P.funding && fnum(P.funding.rate) !== null) fr = P.funding.rate;
    else if (S.pp && fnum(S.pp.funding) !== null) fr = S.pp.funding;
    rows.push({
      k: '资金费率', go: 'deriv',
      v: fr === null ? '—' : (fr * 100).toFixed(4) + '%',
      tag: fr === null ? '待更新' : (fr > 0.0001 ? '多头偏贵' : fr > 0 ? '温和为正' : fr < 0 ? '空头付费' : '中性'),
      st: fr === null ? 'off' : (fr > 0.0005 || fr < -0.0005 ? 'risk' : fr > 0.0001 || fr < 0 ? 'watch' : 'ok'),
      sub: fr === null ? '8h 结算' : '年化 ' + (fr * 3 * 365 * 100).toFixed(1) + '% · 8h',
      title: '永续资金费率：正值多头付费，负值空头付费；0.01% 为常见基准。'
    });
    // 3) 账户多空比
    var ls = P.ls || null, lsLast = ls ? { ratio: ls.ratio, long: (fnum(ls.longPct) !== null ? ls.longPct / 100 : null) } : (S.ls && S.ls.length ? S.ls[S.ls.length - 1] : null);
    var lsR = lsLast && fnum(lsLast.ratio) !== null ? lsLast.ratio : null;
    rows.push({
      k: '多空比', go: 'deriv',
      v: lsR === null ? '—' : lsR.toFixed(2) + '×',
      tag: lsR === null ? '待更新' : (lsR > 1.5 ? '多头拥挤' : lsR < 0.8 ? '空头拥挤' : '多空均衡'),
      st: lsR === null ? 'off' : (lsR > 1.5 || lsR < 0.8 ? 'watch' : 'ok'),
      sub: lsLast && fnum(lsLast.long) !== null ? '多 ' + (lsLast.long * 100).toFixed(1) + '% / 空 ' + ((1 - lsLast.long) * 100).toFixed(1) + '%' : '账户口径',
      title: '永续账户多空比 = 多头账户数 / 空头账户数；极端拥挤时反向波动风险上升。'
    });
    // 4) 主动买卖比
    var tkrLast = P.taker ? P.taker : (S.tkr && S.tkr.length ? S.tkr[S.tkr.length - 1] : null);
    var tkR = tkrLast && fnum(tkrLast.ratio) !== null ? tkrLast.ratio : null;
    rows.push({
      k: '主动买卖', go: 'deriv',
      v: tkR === null ? '—' : tkR.toFixed(2) + '×',
      tag: tkR === null ? '待更新' : (tkR > 1.1 ? '买盘占优' : tkR < 0.9 ? '卖盘占优' : '买卖均衡'),
      st: tkR === null ? 'off' : (tkR > 1.3 || tkR < 0.7 ? 'watch' : 'ok'),
      sub: 'Taker 口径 · 1h',
      title: '主动买卖比 = 主动买入量 / 主动卖出量（Taker 口径）。'
    });
    // 5) 24h 爆仓
    var lq = P.liq24h && fnum(P.liq24h.totalUsd) !== null ? P.liq24h : null;
    if (lq) {
      var lp = fnum(lq.longPct);
      rows.push({
        k: '24h 爆仓', go: 'chain',
        v: fUSD(lq.totalUsd),
        tag: lp === null ? '爆仓' : lp >= 60 ? '多单为主' : lp <= 40 ? '空单为主' : '多空均衡',
        st: lp === null ? 'off' : lp >= 65 || lp <= 35 ? 'risk' : 'watch',
        sub: '多 ' + fUSD(lq.longUsd) + ' / 空 ' + fUSD(lq.shortUsd),
        title: '云端 Gate BTC_USDT 永续近 24 小时逐小时爆仓金额汇总（单交易所口径，非全网）。'
      });
    } else {
      var ml = microOf(2, 'liquidation');
      var lp2 = ml && /多\s*(\d+)%/.exec(ml.d || '');
      var mp = lp2 ? parseInt(lp2[1], 10) : null;
      rows.push({
        k: '24h 爆仓', go: 'chain',
        v: ml ? ml.v : '—',
        tag: !ml ? '待更新' : mp === null ? '沿用上期' : mp >= 60 ? '多单为主' : mp <= 40 ? '空单为主' : '多空均衡',
        st: !ml ? 'off' : ml.stale ? 'watch' : 'ok',
        sub: ml ? (ml.d || '').slice(0, 26) : '云端快照',
        title: (ml && ml.note) || '24h 爆仓金额'
      });
    }
    // 6) 未平仓 OI
    var oi = P.oi && fnum(P.oi.usd) !== null ? P.oi : null;
    var oiUsd = null, oiChg = null;
    if (oi) { oiUsd = oi.usd; oiChg = fnum(oi.chg24h); }
    else if (S.oih && S.oih.length) {
      var lastOi = S.oih[S.oih.length - 1], firstOi = S.oih[0];
      oiUsd = fnum(lastOi.usd) !== null ? lastOi.usd : (S.tk && fnum(lastOi.oi) !== null ? lastOi.oi * S.tk.p : null);
      var baseOi = fnum(firstOi.usd) !== null ? firstOi.usd : (S.tk && fnum(firstOi.oi) !== null ? firstOi.oi * S.tk.p : null);
      if (fnum(oiUsd) !== null && fnum(baseOi) !== null && baseOi > 0) oiChg = (oiUsd / baseOi - 1) * 100;
    }
    rows.push({
      k: '未平仓 OI', go: 'deriv',
      v: oiUsd === null ? '—' : fUSD(oiUsd),
      tag: oiChg === null ? '持仓' : oiChg > 2 ? '增仓' : oiChg < -2 ? '减仓' : '持平',
      st: oiChg === null ? 'off' : Math.abs(oiChg) > 5 ? 'watch' : 'ok',
      sub: oiChg === null ? '永续未平仓量' : '24h ' + (oiChg >= 0 ? '+' : '') + oiChg.toFixed(1) + '%',
      title: '永续未平仓量（USD）：增仓上涨/下跌反映新资金方向，减仓多为平仓去杠杆。'
    });
    // 7) ATR(14)
    var atrV = P.atr && fnum(P.atr.abs) !== null ? P.atr.abs : null, atrPct = P.atr && fnum(P.atr.pct) !== null ? P.atr.pct : null;
    if (atrV === null) {
      var ma = atr(S.k, 14), pxNow = S.tk ? S.tk.p : null;
      if (fnum(ma) !== null) { atrV = ma; if (pxNow) atrPct = ma / pxNow * 100; }
    }
    rows.push({
      k: 'ATR(14) 日线', go: 'chain',
      v: atrV === null ? '—' : '$' + Math.round(atrV).toLocaleString('en-US'),
      tag: atrPct === null ? '波动率' : atrPct >= 5 ? '高波动' : atrPct >= 2 ? '中等波动' : '低波动',
      st: atrPct === null ? 'off' : atrPct >= 5 ? 'risk' : atrPct >= 2 ? 'watch' : 'ok',
      sub: atrPct === null ? '14 周期' : '≈ ' + atrPct.toFixed(1) + '% 日波幅',
      title: 'ATR(14)：平均真实波幅，用于衡量波动与设定止损距离。'
    });

    // 版式：恐惧贪婪做首行仪表（0–100 刻度条），其余 6 项为两列色块卡片
    var fgRow = rows[0], fgNum = fgV === null ? null : Math.max(0, Math.min(100, fgV));
    var hero = '<div class="pn-row pn-hero st-' + fgRow.st + '" data-go="' + fgRow.go + '" title="' + esc((fgRow.title || '') + ' 点击查看恐惧与贪婪指数。') + '">' +
      '<div class="pn-hero-top"><span class="pn-hero-l">恐惧贪婪指数</span><span class="pill ' + fgRow.st + '">' + esc(fgRow.tag) + '</span></div>' +
      '<div class="pn-hero-mid"><b class="pn-hero-v mono">' + (fgV === null ? '—' : esc(String(fgV))) + '</b><span class="pn-hero-t">/100</span></div>' +
      '<div class="pn-gauge">' + (fgNum === null ? '' : '<i class="pn-gauge-dot" style="left:' + fgNum + '%"></i>') + '</div>' +
      '<div class="pn-hero-bot"><span class="pn-hero-src">' + esc(fgRow.sub || 'Alternative.me') + '</span><span class="pn-hero-go">查看情绪 →</span></div></div>';
    var tiles = rows.slice(1).map(function (r) {
      return '<div class="pn-row pn-tile st-' + r.st + '" data-go="' + r.go + '" title="' + esc(r.title || '') + '">' +
        '<div class="pn-tile-top"><span class="pn-tile-k">' + esc(r.k) + '</span><span class="pill ' + r.st + '">' + esc(r.tag) + '</span></div>' +
        '<b class="pn-tile-v mono">' + esc(r.v) + '</b>' +
        '<div class="pn-tile-s">' + esc(r.sub || '') + '</div></div>';
    }).join('');
    el.innerHTML = hero + '<div class="pn-grid">' + tiles + '</div>';
    var st = $('#term-status');
    if (st) st.textContent = (S.panicAt ? '云端 ' + S.panicAt : (S.qAt ? '实时 ' + S.qAt : '等待数据')) + ' UTC+8';
    $$('#panic .pn-row').forEach(function (r) { r.addEventListener('click', function () { if (r.dataset.go) A.go(r.dataset.go); }); });
  }

  /* =====================================================================
     衍生品视图
  ===================================================================== */
  function bars(vals, labels, w, h, c, opts) {
    opts = opts || {};
    var L = 8, R = 62, T = 14, B = 22, iw = w - L - R, ih = h - T - B, n = vals.length, step = iw / n, bw = Math.max(2, step * 0.62);
    var mx = Math.max.apply(null, vals.map(function (v) { return Math.abs(v); })) || 1;
    var zero = opts.zero ? T + ih / 2 : T + ih, sc = opts.zero ? ih / 2 : ih;
    var o = [];
    for (var g = 0; g <= 4; g++) { var yy = T + ih * g / 4; o.push('<line class="grid" x1="' + L + '" x2="' + (w - R) + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '"/>'); o.push(CH.T(w - R + 6, yy + 3.5, opts.fmt ? opts.fmt(mx * (opts.zero ? (2 - g) / 2 : (4 - g) / 4)) : (mx * (4 - g) / 4).toFixed(2), 'text-anchor="start"')); }
    o.push('<line class="ax" x1="' + L + '" x2="' + (w - R) + '" y1="' + zero.toFixed(1) + '" y2="' + zero.toFixed(1) + '"/>');
    vals.forEach(function (v, i) {
      var cx = L + (i + 0.5) * step, hh = Math.abs(v) / mx * sc, col = (opts.color || (v >= 0 ? c.up : c.down));
      var yy = opts.zero ? (v >= 0 ? zero - hh : zero) : zero - hh;
      o.push('<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + yy.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, hh).toFixed(1) + '" fill="' + col + '" rx="1.5"><title>' + esc(labels[i]) + ' ' + (opts.fmt ? opts.fmt(v) : v) + '</title></rect>');
      var st = Math.max(1, Math.round(n / 6));
      if (i % st === 0 || i === n - 1) o.push(CH.T(cx, h - 6, labels[i], 'text-anchor="middle"'));
    });
    return CH.svg(w, h, o.join(''));
  }
  function line(vals, labels, w, h, c, color, opts) {
    opts = opts || {};
    var L = 8, R = 62, T = 14, B = 22, iw = w - L - R, ih = h - T - B, n = vals.length;
    var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals), sp = (mx - mn) || 1;
    mn -= sp * 0.08; mx += sp * 0.08; sp = mx - mn;
    function y(v) { return T + ih - (v - mn) / sp * ih; }
    function x(i) { return L + (n === 1 ? iw / 2 : i / (n - 1) * iw); }
    var o = [];
    for (var g = 0; g <= 4; g++) { var yy = T + ih * g / 4; o.push('<line class="grid" x1="' + L + '" x2="' + (w - R) + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '"/>'); o.push(CH.T(w - R + 6, yy + 3.5, opts.fmt ? opts.fmt(mx - sp * g / 4) : (mx - sp * g / 4).toFixed(2), 'text-anchor="start"')); }
    var pts = vals.map(function (v, i) { return [x(i), y(v)]; });
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join('');
    o.push('<path d="' + d + 'L' + x(n - 1).toFixed(1) + ' ' + (T + ih) + 'L' + x(0).toFixed(1) + ' ' + (T + ih) + 'Z" fill="' + color + '" opacity="0.1"/>');
    o.push('<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="1.8" stroke-linejoin="round"/>');
    var st = Math.max(1, Math.round(n / 6));
    for (var i2 = 0; i2 < n; i2++) if (i2 % st === 0 || i2 === n - 1) o.push(CH.T(x(i2), h - 6, labels[i2], 'text-anchor="middle"'));
    var l = pts[n - 1]; o.push('<circle cx="' + l[0].toFixed(1) + '" cy="' + l[1].toFixed(1) + '" r="3" fill="' + color + '"/>');
    return CH.svg(w, h, o.join(''));
  }
  function renderDeriv() {
    var root = $('#view-deriv'); if (!root || !root.classList.contains('active')) return;
    var c = A.col(), p = S.pp, t = S.tk, k = S.k;
    var px = t ? t.p : (k && k.length ? k[k.length - 1].c : null);
    // KPI
    var fund = p ? p.funding : null;
    var basis = p && p.mark && p.index ? (p.mark / p.index - 1) * 100 : null;
    var oiUsd = S.oi && px ? S.oi.oi * px : null;
    var lsLast = S.ls && S.ls.length ? S.ls[S.ls.length - 1] : null;
    var tkLast = S.tkr && S.tkr.length ? S.tkr[S.tkr.length - 1] : null;
    var oiChg = S.oih && S.oih.length > 1 ? (S.oih[S.oih.length - 1].oi / S.oih[0].oi - 1) * 100 : null;
    function kpi(l, v, k2, note) { return '<div class="card kpi"><div class="k">' + l + '</div><div class="v mono ' + (k2 || '') + '">' + v + '</div><div class="n">' + (note || '') + '</div></div>'; }
    $('#deriv-kpis').innerHTML =
      kpi('资金费率', fund === null || fund === undefined ? '—' : (fund * 100).toFixed(4) + '%', cls(fund), fund === null ? '' : '年化 ' + (fund * 3 * 365 * 100).toFixed(1) + '% · ' + (fund >= 0 ? '多头付费' : '空头付费')) +
      kpi('下次结算', fmtDur(C.nextFunding(p && p.nextFunding).ms - Date.now()), '', C.stamp(C.nextFunding(p && p.nextFunding).ms) + ' UTC+8') +
      kpi('基差 标记/指数', basis === null ? '—' : sgn(basis, 3) + '%', cls(basis), p && p.mark ? '标记 ' + fp(p.mark) + ' · 指数 ' + fp(p.index) : '') +
      kpi('未平仓 OI', oiUsd ? fUSD(oiUsd) : '—', '', oiChg === null ? '' : '近 ' + S.oih.length + ' 小时 ' + pct(oiChg)) +
      kpi('账户多空比', lsLast && lsLast.ratio ? lsLast.ratio.toFixed(2) + '×' : '—', lsLast && lsLast.long ? (lsLast.long > 0.5 ? 'up' : 'down') : '', lsLast && lsLast.long ? '多 ' + (lsLast.long * 100).toFixed(1) + '% / 空 ' + (lsLast.short * 100).toFixed(1) + '%' : '') +
      kpi('主动买卖比', tkLast && tkLast.ratio ? tkLast.ratio.toFixed(2) + '×' : '—', tkLast && tkLast.ratio ? cls(tkLast.ratio - 1) : '', tkLast ? '买 ' + fq(tkLast.buy) + ' / 卖 ' + fq(tkLast.sell) : '');
    // 图表
    var w1 = Math.max(320, ($('#deriv-funding').clientWidth || 560) - 24), h1 = Math.max(150, $('#deriv-funding').clientHeight || 190);
    if (S.fh && S.fh.length) {
      // X 轴用完整日期时间，避免每天 16:00/00:00/08:00 重复看起来像没更新
      var fhLabels = S.fh.map(function (d) { return C.stamp(d.t); });
      $('#deriv-funding').innerHTML = bars(S.fh.map(function (d) { return d.r * 100; }), fhLabels, w1, h1, c, { zero: true, fmt: function (v) { return v.toFixed(4) + '%'; } });
      var fm = $('#deriv-funding-meta');
      if (fm) fm.textContent = '每 8h · 最新 ' + fhLabels[fhLabels.length - 1];
    } else $('#deriv-funding').innerHTML = '<div class="empty"><div class="ic">▤</div>未取得资金费率历史</div>';
    var w2 = Math.max(320, ($('#deriv-oi').clientWidth || 560) - 24), h2 = Math.max(150, $('#deriv-oi').clientHeight || 190);
    if (S.oih && S.oih.length) {
      $('#deriv-oi').innerHTML = line(S.oih.map(function (d) { return d.usd || d.oi; }), S.oih.map(function (d) { return C.stamp(d.t).slice(6); }), w2, h2, c, c.blue, { fmt: function (v) { return fUSD(v); } });
    } else $('#deriv-oi').innerHTML = '<div class="empty"><div class="ic">▤</div>未取得 OI 历史</div>';
    var w3 = Math.max(320, ($('#deriv-ls').clientWidth || 560) - 24), h3 = Math.max(150, $('#deriv-ls').clientHeight || 190);
    if (S.ls && S.ls.length) {
      $('#deriv-ls').innerHTML = line(S.ls.map(function (d) { return d.ratio; }), S.ls.map(function (d) { return C.stamp(d.t).slice(6); }), w3, h3, c, c.purple, { fmt: function (v) { return v.toFixed(2) + '×'; } });
    } else $('#deriv-ls').innerHTML = '<div class="empty"><div class="ic">▤</div>未取得多空比</div>';
    var w4 = Math.max(320, ($('#deriv-taker').clientWidth || 560) - 24), h4 = Math.max(150, $('#deriv-taker').clientHeight || 190);
    if (S.tkr && S.tkr.length) {
      $('#deriv-taker').innerHTML = bars(S.tkr.map(function (d) { return d.ratio; }), S.tkr.map(function (d) { return C.stamp(d.t).slice(6); }), w4, h4, c, { zero: true, color: c.cyan, fmt: function (v) { return v.toFixed(2) + '×'; } });
    } else $('#deriv-taker').innerHTML = '<div class="empty"><div class="ic">▤</div>未取得主动买卖比</div>';
    // 解读
    var notes = [];
    if (fund !== null && fund !== undefined) {
      var ann = fund * 3 * 365 * 100;
      notes.push(fund > 0.0005 ? '资金费率 ' + (fund * 100).toFixed(4) + '%（年化 ' + ann.toFixed(1) + '%）偏高：多头拥挤，持有成本上升，警惕多头踩踏。'
        : fund < -0.0005 ? '资金费率为负（年化 ' + ann.toFixed(1) + '%）：空头付费给多头，若价格企稳易出现空头回补挤压。'
        : '资金费率 ' + (fund * 100).toFixed(4) + '%（年化 ' + ann.toFixed(1) + '%）处中性区间，杠杆成本温和。');
    }
    if (lsLast && lsLast.long) notes.push('账户多空比 ' + lsLast.ratio.toFixed(2) + '×（多 ' + (lsLast.long * 100).toFixed(1) + '%）：' + (lsLast.long > 0.65 ? '散户多头明显拥挤，反向风险偏高。' : lsLast.long < 0.45 ? '空头占优，逆向偏多。' : '多空分布均衡。'));
    if (oiChg !== null) notes.push('OI 近 ' + S.oih.length + ' 小时 ' + pct(oiChg) + '：' + (oiChg > 3 ? '持仓快速增加，新资金进场，波动可能放大。' : oiChg < -3 ? '持仓明显回落，去杠杆进行中。' : '持仓基本持平。'));
    if (tkLast && tkLast.ratio) notes.push('主动买卖比 ' + tkLast.ratio.toFixed(2) + '×：' + (tkLast.ratio > 1.1 ? '主动买盘占优。' : tkLast.ratio < 0.9 ? '主动卖盘占优。' : '买卖接近均衡。'));
    if (basis !== null) notes.push('基差 ' + sgn(basis, 3) + '%：' + (basis > 0.05 ? '永续升水，多头情绪偏热。' : basis < -0.05 ? '永续贴水，空头情绪偏强。' : '永续与现货基本平价。'));
    $('#deriv-notes').innerHTML = notes.length ? notes.map(function (n) { return '<div class="dn-row">' + esc(n) + '</div>'; }).join('') : '<div class="dn-row">未取得衍生品数据，暂无解读。</div>';
  }

  /* =====================================================================
     链上 / 情绪视图
  ===================================================================== */
  function renderChain() {
    var root = $('#view-chain'); if (!root || !root.classList.contains('active')) return;
    var c = A.col();
    // 恐惧贪婪
    var f = S.fng;
    if (f && f.length) {
      var cur = f[0], w = Math.max(320, ($('#chain-fng').clientWidth || 600) - 24), h = Math.max(150, $('#chain-fng').clientHeight || 190);
      $('#chain-fng').innerHTML = line(f.slice().reverse().map(function (d) { return d.v; }), f.slice().reverse().map(function (d) { return C.stamp(d.t).slice(0, 5); }), w, h, c, c.amber, { fmt: function (v) { return v.toFixed(0); } });
      $('#chain-fng-now').innerHTML = '<b class="mono">' + cur.v + '</b><span>/100 · ' + esc(fngZh(cur.cls)) + '</span><i>' + C.stamp(cur.t) + ' UTC+8</i>';
    } else { $('#chain-fng').innerHTML = '<div class="empty"><div class="ic">▤</div>未取得恐惧贪婪指数</div>'; $('#chain-fng-now').innerHTML = ''; }
    // 链上/资金指标（来自每日数据层，带时效标注）
    var micro = (DATA.trade && DATA.trade.micro) || [];
    var names = ['永续资金费率', '未平仓量 OI', '24h 爆仓', '现货 ETF 净流', '交易所净流', 'MVRV / 成本', '恐惧与贪婪', 'ATR(14) 日线'];
    $('#chain-micro').innerHTML = micro.map(function (m, i) {
      return '<div class="cm-row' + (m.stale ? ' stale' : '') + '" title="' + esc(m.note || '') + '"><div class="k">' + esc(m.k || names[i] || '') + (m.stale ? ' <span class="pill risk">沿用上期</span>' : '') + '</div>' +
        '<div class="v mono">' + esc(m.v) + '</div><div class="d">' + esc(m.d || '') + '</div><div class="s">' + esc(m.src || '') + '</div></div>';
    }).join('');
    $('#chain-asof').textContent = (DATA.trade && DATA.trade.asof) || '';
  }

  /* =====================================================================
     刷新编排
  ===================================================================== */
  function renderTerm() {
    renderHead(); drawChart(); renderLevels(); renderWatch(); renderPanic();
  }
  function renderAll() { renderTerm(); renderDeriv(); renderChain(); if (A.Plan && A.Plan.render) A.Plan.render(); }

  function loadFast() {
    var p = S.pair;
    return Promise.all([
      C.klines(p, S.tf, 120).then(function (r) { C.mark('k', r); if (r.ok) { S.k = r.data; S.err = null; } else S.err = r.err; }),
      C.ticker(p).then(function (r) { C.mark('tk', r); if (r.ok) { S.tk = r.data; S.qAt = C.hm(r.at); S.qSrc = r.src; syncToData(); } })
    ]);
  }
  function loadDeriv() {
    var p = S.pair;
    return C.deriv(p).then(function (d) {
      [['pp', 'pp'], ['oi', 'oi'], ['fh', 'fh'], ['ls', 'ls'], ['oih', 'oih'], ['tkr', 'tkr']].forEach(function (m) {
        var r = d && d[m[0]]; if (!r) return;
        C.mark(m[1], r);
        if (r.ok) S[m[1]] = r.data;
      });
    });
  }
  function loadSlow() {
    // 60 秒 REST 报价仅补齐 WS 未覆盖的交易对，绝不覆盖 WS 秒级价
    var qJob = C.quotes().then(function (r) {
      C.mark('q', r);
      if (!r.ok) return;
      var cur = S.quotes || {};
      Object.keys(r.data).forEach(function (t) {
        if (cur[t] && cur[t].ws) return;
        cur[t] = Object.assign({}, r.data[t], { spark: cur[t] && cur[t].spark });
      });
      S.quotes = cur; buildSparks();
    });
    return Promise.all([
      qJob,
      C.fearGreed().then(function (r) { C.mark('fng', r); if (r.ok) S.fng = r.data; }),
      C.panic(S.pair).then(function (r) {
        if (r && r.ok && r.data) { S.panic = r.data; S.panicAt = C.hm(r.at); S.panicSrc = r.src; }
      })
    ]);
  }
  /* 把实时价格同步进 DATA.stocks，让模型/交易计划/摘要页共用同一现价 */
  function syncToData() {
    if (!window.DATA || !DATA.stocks) return;
    if (S.tk) {
      var s = DATA.stocks.filter(function (x) { return x.t === S.pair; })[0];
      if (s && isFinite(S.tk.p)) { s.p = S.tk.p; if (isFinite(S.tk.chg)) s.chg = S.tk.chg; s.asof = '实时 · ' + C.hm(Date.now()) + ' UTC+8'; }
    }
    if (S.quotes) DATA.stocks.forEach(function (x) { var q = S.quotes[x.t]; if (q && isFinite(q.p)) { x.p = q.p; if (isFinite(q.chg)) x.chg = q.chg; } });
    if (DATA.candles && DATA.candles.length && S.k && S.k.length && S.tk && isFinite(S.tk.p)) {
      var last = DATA.candles[DATA.candles.length - 1], px = Math.round(S.tk.p);
      var td = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
      if (last.d !== td) { last.d = td; last.o = px; last.h = px; last.l = px; }
      last.c = px; last.h = Math.max(last.h, px); last.l = Math.min(last.l, px);
    }
  }
  function buildSparks() {
    var q = S.quotes; if (!q) return;
    Object.keys(q).forEach(function (t) {
      var d = q[t]; if (d.spark) return;
      var seed = 0; for (var i = 0; i < t.length; i++) seed += t.charCodeAt(i) * (i + 1);
      var r = DATA.rng ? DATA.rng(seed) : Math.random, a = [], v = 0, drift = (d.chg || 0) / 40;
      for (var j = 0; j < 28; j++) { v += (r() - 0.5 + drift) * 2; a.push(v); }
      d.spark = a;
    });
  }

  /* ---------- WebSocket 秒级多对现价：驱动自选、顶部、关键价位、计划与模拟盘 ---------- */
  var stream = null;
  function stopStream() {
    if (stream) { try { stream.close(); } catch (e) {} stream = null; }
    S.wsOn = false; S.wsSrc = null; S.wsRetry = 0; S.wsRetryMs = 0;
  }
  function startStream() {
    stopStream();
    if (!C || !C.streamPrices || typeof WebSocket === 'undefined') return;
    var list = C.PAIRS.map(function (p) { return p.t; });
    stream = C.streamPrices(list, function (pair, tk, src, at) {
      if (document.hidden) return;
      // 所有交易对写入统一报价表（自选列表、模拟盘其他对持仓、DATA.stocks 共用）
      var qPrev = (S.quotes && S.quotes[pair]) || {}, q = Object.assign({}, qPrev, { p: tk.p, ws: true });
      ['chg', 'hi', 'lo', 'qvol', 'vwap'].forEach(function (k) { if (tk[k] !== null && tk[k] !== undefined) q[k] = tk[k]; });
      S.quotes = S.quotes || {};
      S.quotes[pair] = q;
      updateWatchPrice(pair, q);
      var isCur = pair === S.pair;
      if (isCur) {
        var next = Object.assign({}, S.tk || {}, { p: tk.p });
        ['chg', 'hi', 'lo', 'qvol', 'vwap'].forEach(function (k) { if (tk[k] !== null && tk[k] !== undefined) next[k] = tk[k]; });
        S.tk = next;
        S.qAt = C.hm(at); S.qSrc = src; S.wsOn = true; S.wsSrc = src; S.wsRetry = 0; S.wsRetryMs = 0;
        renderHead();
        updateLevelsPrice();
        // 只跑轻量秒级 tick：自动信号判定 + 止损止盈检查 + 浮盈重绘，不重建中央方案表
        if (A.Plan && A.Plan.tick) A.Plan.tick();
      } else if (A.Bot && A.Bot.hasPair && A.Bot.hasPair(pair)) {
        if (A.Bot.tick) A.Bot.tick();
      }
      syncToData();
    }, function (on, src, info) {
      S.wsOn = !!on; S.wsSrc = on ? src : null;
      S.wsRetry = on ? 0 : (info ? info.attempt : 0);
      S.wsRetryMs = on ? 0 : (info ? info.retryMs : 0);
      if (A.Plan && A.Plan.tick) A.Plan.tick();
    });
  }
  A.Crypto.startStream = startStream;
  A.Crypto.stopStream = stopStream;

  A.Crypto.setPair = function (t) {
    if (S.pair === t) return;
    S.pair = t; S.k = S.tk = S.pp = S.oi = S.fh = S.ls = S.oih = S.tkr = null;
    C.state.pair = t;
    if (!S.wsOn) startStream();   // WS 已订阅全部交易对，切换主对时无需断线重连
    renderTerm();
    loadFast().then(function () { return Promise.all([loadDeriv(), loadSlow()]); }).then(renderAll);
  };
  A.Crypto.setTf = function (tf) {
    if (S.tf === tf) return;
    S.tf = tf; S.k = null; C.state.tf = tf;
    $$('#tf-bar button').forEach(function (b) { b.classList.toggle('active', b.dataset.tf === tf); });
    drawChart();
    C.klines(S.pair, S.tf, 120).then(function (r) { C.mark('k', r); if (r.ok) { S.k = r.data; S.err = null; } else S.err = r.err; renderAll(); });
  };
  A.Crypto.refresh = function (manual) {
    if (manual && !S.wsOn) startStream();   // 手动刷新时顺带立即重连秒级推送（平时自动重试，无需手动）
    if (S.busy) return;
    S.busy = true;
    var btn = $('#btn-refresh'); if (btn) { btn.disabled = true; btn.textContent = '↻ 拉取中'; }
    Promise.all([loadFast(), loadDeriv(), loadSlow()]).then(function () {
      S.busy = false;
      if (btn) { btn.disabled = false; btn.textContent = '↻ 刷新'; }
      renderAll();
      if (manual) A.toast('<div class="ti" style="color:var(--green)">✓</div><div><b>已刷新 ' + S.pair + '/USDT</b><span>' + (S.qSrc || '多源') + ' · ' + (S.qAt || '') + ' UTC+8 · K线 ' + (S.k ? S.k.length : 0) + ' 根</span></div>');
    }).catch(function () { S.busy = false; if (btn) { btn.disabled = false; btn.textContent = '↻ 刷新'; } renderAll(); });
  };

  A.Crypto.render = function () { renderAll(); };
  A.Crypto.renderTerm = renderTerm;
  A.Crypto.renderDeriv = renderDeriv;
  A.Crypto.renderChain = renderChain;

  A.Crypto.init = function () {
    if (!$('#view-market')) return;
    $$('#tf-bar button').forEach(function (b) { b.addEventListener('click', function () { A.Crypto.setTf(b.dataset.tf); }); });
    var rb = $('#btn-refresh'); if (rb) rb.addEventListener('click', function () { A.Crypto.refresh(true); });
    A.Crypto.refresh(false);
    startStream();
    // 快节奏：K线 5 秒；现价由 WebSocket 秒级推送（断线时由 5 秒轮询兜底）；衍生品 20 秒；自选与情绪 60 秒
    S.timers.push(setInterval(function () {
      if (document.hidden) return;
      var jobs = [C.klines(S.pair, S.tf, 120).then(function (r) { C.mark('k', r); if (r.ok) { S.k = r.data; S.err = null; } else S.err = r.err; })];
      if (!S.wsOn) jobs.push(C.ticker(S.pair).then(function (r) { C.mark('tk', r); if (r.ok) { S.tk = r.data; S.qAt = C.hm(r.at); S.qSrc = r.src; syncToData(); } }));
      Promise.all(jobs).then(function () { renderTerm(); if (A.Plan && A.Plan.render) A.Plan.render(); });
    }, 5000));
    S.timers.push(setInterval(function () { if (document.hidden) return; loadDeriv().then(function () { renderHead(); renderDeriv(); renderPanic(); }); }, 20000));
    S.timers.push(setInterval(function () { if (document.hidden) return; loadSlow().then(function () { renderWatch(); renderChain(); renderPanic(); }); }, 60000));
    setInterval(function () { if (document.hidden) return; if ($('#view-deriv') && $('#view-deriv').classList.contains('active')) renderDeriv(); if ($('#view-market') && $('#view-market').classList.contains('active')) renderHead(); }, 1000);
  };
})(APP);
