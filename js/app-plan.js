/* ------------------------------------------------------------------
   应用 · 交易计划 — 加密原生仓位计算
   - 关键价位、触发信号、交易方案全部由实时数据推导，不写死价格
   - 仓位计算按永续合约口径：杠杆、保证金、强平价、资金费成本、手续费
   - 强平价与费用为估算，页面明确标注假设
------------------------------------------------------------------- */
var APP = window.APP || {};
(function (A) {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var C = window.CRYPTO;
  var fp = A.Crypto.fp, fUSD = A.Crypto.fUSD, pct = A.Crypto.pct, sgn = function (x, d) { return (x >= 0 ? '+' : '') + x.toFixed(d === undefined ? 2 : d); };

  var MMR = 0.004;        // 维持保证金率假设（BTC 档约 0.4%）
  var TAKER = 0.0005;     // 单边 taker 手续费假设 0.05%
  var st = {
    side: 'long', margin: 'isolated', equity: 100000, risk: 1, lev: 10,
    entry: null, stop: null, target: null, days: 3, sel: 'a',
    sig: '', manual: false   // sig = 交易对+周期+市场签名；manual = 用户手动改过价位
  };
  var setups = [], triggers = [];
  var trigSeen = {};   // 信号首次满足条件的时间与价格（同一次会话内保持）；切换交易对/周期时清空

  function cls(x) { return x > 0 ? 'up' : x < 0 ? 'down' : 'neu'; }
  function px() { var S = A.Crypto.S; return S.tk ? S.tk.p : (S.k && S.k.length ? S.k[S.k.length - 1].c : null); }
  function atr() { return A.Crypto.atr(A.Crypto.S.k, 14); }
  function fund() { var p = A.Crypto.S.pp; return p && p.funding !== null && p.funding !== undefined ? p.funding : null; }

  /* ---------- 交易方案（由实时价位生成） ---------- */
  function buildSetups() {
    var S = A.Crypto.S, p = px(), a = atr();
    setups = [];
    if (!p || !a) return;
    var tk = S.tk || {};
    var hi = tk.hi || p + a * 2, lo = tk.lo || p - a * 2;
    var sup = Math.min(lo + a * 0.3, p - a * 0.8), res = Math.max(hi - a * 0.3, p + a * 0.8);
    function mk(id, name, tag, side, entry, stop, t1, t2, logic, require, kill) {
      var rr1 = Math.abs(t1 - entry) / Math.abs(entry - stop), rr2 = Math.abs(t2 - entry) / Math.abs(entry - stop);
      setups.push({ id: id, name: name, tag: tag, side: side, entry: entry, stop: stop, t1: t1, t2: t2, rr1: rr1, rr2: rr2, logic: logic, require: require, kill: kill, far: Math.abs(entry / p - 1) > 0.03 });
    }
    mk('a', 'A · 回踩做多', '首选', 'long', sup, sup - a * 0.9, sup + a * 1.8, sup + a * 3.2,
      '在支撑区承接，止损放在支撑下方约 0.9 ATR，不依赖突破确认。',
      '价格回到入场区且出现止跌结构；分两笔建仓，第二笔等资金费率与盘口确认。',
      '收盘跌破止损位 → 计划作废，不留隔夜。');
    mk('b', 'B · 突破追多', '待确认', 'long', res, res - a * 1.0, res + a * 1.6, res + a * 2.8,
      '突破区间上沿后顺势，止损放在突破位下方 1 ATR。',
      '收盘站上阻力且成交量放大、OI 同步增加；缺一不可。',
      '跌回突破位下方 → 立即减仓。');
    mk('c', 'C · 破位做空', '备选', 'short', lo - a * 0.2, lo + a * 1.0, lo - a * 1.8, lo - a * 3.2,
      '跌破区间下沿后顺势做空，止损放在下沿上方 1 ATR。',
      '收盘跌破 24h 低点且 OI 未明显下降；只在确认后进场，不抢跑。',
      '站回止损位 → 离场，不平均成本。');
  }

  /* ---------- 触发信号（由实时读数判定） ---------- */
  function buildTriggers() {
    var S = A.Crypto.S, p = px(), a = atr(), tk = S.tk || {}, f = fund();
    var ls = S.ls && S.ls.length ? S.ls[S.ls.length - 1] : null;
    var oih = S.oih && S.oih.length > 1 ? S.oih : null;
    var fng = S.fng && S.fng.length ? S.fng[0] : null;
    var tkr = S.tkr && S.tkr.length ? S.tkr[S.tkr.length - 1] : null;
    triggers = [];
    // level = 固定触发值（价格类为触发价，指标类为阈值），右侧只显示它，不随实时价跳动
    function add(name, rule, state, desc, level, kind) { triggers.push({ name: name, rule: rule, state: state, desc: desc, level: level === undefined ? null : level, kind: kind || 'price' }); }
    var hi = tk.hi, lo = tk.lo;
    add('超卖反弹', '恐惧贪婪 ≤ 20 且现价高于 24h 低点 2%',
      fng && fng.v <= 20 && lo && p > lo * 1.02 ? 'live' : 'off',
      fng ? '恐惧贪婪 ' + fng.v + '/100' + (fng.v <= 20 ? '，处于极度恐惧区' : '') : '未取得情绪读数',
      lo ? lo * 1.02 : null, 'price');
    add('突破确认', '现价站上 24h 高点',
      hi && p >= hi ? 'live' : 'wait',
      hi ? '24h 高点 ' + fp(hi) + '，现价 ' + (p >= hi ? '已突破' : '差 ' + pct((p / hi - 1) * 100)) : '未取得 24h 区间',
      hi || null, 'price');
    add('破位下行', '现价跌破 24h 低点',
      lo && p <= lo ? 'live' : 'off',
      lo ? '24h 低点 ' + fp(lo) + '，现价 ' + (p <= lo ? '已跌破' : '高 ' + pct((p / lo - 1) * 100)) : '未取得 24h 区间',
      lo || null, 'price');
    add('资金费率极端', '|资金费率| ≥ 0.05%/8h',
      f !== null && Math.abs(f) >= 0.0005 ? 'live' : 'off',
      f === null ? '未取得资金费率' : '当前 ' + (f * 100).toFixed(4) + '% · 年化 ' + (f * 3 * 365 * 100).toFixed(1) + '%',
      0.0005, 'pct2');
    add('多头拥挤', '账户多头占比 ≥ 65%',
      ls && ls.long >= 0.65 ? 'live' : 'off',
      ls && ls.long ? '多头 ' + (ls.long * 100).toFixed(1) + '% · 多空比 ' + ls.ratio.toFixed(2) + '×' : '未取得多空比',
      0.65, 'pct0');
    add('持仓激增', 'OI 近 24 小时变动 ≥ +5%',
      oih && (oih[oih.length - 1].oi / oih[0].oi - 1) >= 0.05 ? 'live' : 'off',
      oih ? 'OI ' + pct((oih[oih.length - 1].oi / oih[0].oi - 1) * 100) : '未取得 OI 历史',
      0.05, 'spct');
    add('主动买盘主导', 'Taker 买卖比 ≥ 1.15',
      tkr && tkr.ratio >= 1.15 ? 'live' : 'off',
      tkr && tkr.ratio ? '买卖比 ' + tkr.ratio.toFixed(2) + '×（买 ' + (tkr.buy || 0).toFixed(0) + ' / 卖 ' + (tkr.sell || 0).toFixed(0) + '）' : '未取得主动买卖比',
      1.15, 'x');
    add('波动放大', 'ATR(14)/现价 ≥ 3%',
      a && p && a / p >= 0.03 ? 'live' : 'off',
      a && p ? 'ATR ' + fp(a) + ' ≈ ' + (a / p * 100).toFixed(2) + '%' : '未取得 K 线',
      0.03, 'pct0');
    // 右侧固定显示触发条件值（触发价 / 阈值）；时间仅作记录：已触发的记首次触发时刻与当时现价，未触发的记最近检测时刻
    var stamp = S.qAt || A.nowUTC8().hms;
    triggers.forEach(function (t) {
      var prev = trigSeen[t.name];
      if (t.state === 'live') {
        if (!prev || prev.state !== 'live') trigSeen[t.name] = { state: 'live', at: stamp, price: p };
        t.at = trigSeen[t.name].at; t.priceAt = trigSeen[t.name].price;
      } else {
        delete trigSeen[t.name];
        t.at = stamp;
      }
    });
  }

  /* ---------- 渲染 ---------- */
  function renderSetups() {
    var el = $('#plan-setups'); if (!el) return;
    if (!setups.length) { el.innerHTML = '<div class="empty" style="height:auto;padding:26px 10px"><div class="ic">⌖</div>未取得实时 K 线，无法生成方案</div>'; return; }
    el.innerHTML = '<div class="setup-hd"><span>方案</span><span>方向</span><span>入场</span><span>止损</span><span>目标 1 / 2</span><span>R:R</span></div>' +
      setups.map(function (s) {
        return '<div class="setup ' + s.side + (s.id === st.sel ? ' sel' : '') + '" data-id="' + s.id + '">' +
          '<span class="sn"><b>' + s.name + '</b><i>' + s.tag + (s.far ? ' · 待价位' : '') + '</i></span>' +
          '<span class="side ' + (s.side === 'long' ? 'up' : 'down') + '">' + (s.side === 'long' ? '多' : '空') + '</span>' +
          '<span class="mono">' + fp(s.entry) + '</span>' +
          '<span class="mono down">' + fp(s.stop) + '</span>' +
          '<span class="mono">' + fp(s.t1) + ' / ' + fp(s.t2) + '</span>' +
          '<span class="mono rr">' + s.rr1.toFixed(1) + ' / ' + s.rr2.toFixed(1) + '</span></div>';
      }).join('');
    $$('#plan-setups .setup').forEach(function (e) { e.addEventListener('click', function () { st.sel = e.dataset.id; applySetup(); renderSetups(); renderCalc(); }); });
  }
  function applySetup() {
    var s = setups.filter(function (x) { return x.id === st.sel; })[0];
    if (!s) return false;
    st.side = s.side; st.entry = s.entry; st.stop = s.stop; st.target = s.t2;
    syncInputs();
    return true;
  }
  /* 方向切换后，若止损/目标落在错误一侧，按入场价镜像距离，保证止损永远是亏损位 */
  function mirrorSide() {
    if (!st.entry || !st.stop || !st.target) return false;
    var long = st.side === 'long';
    if (long ? st.stop <= st.entry : st.stop >= st.entry) return false;
    var dS = Math.abs(st.entry - st.stop), dT = Math.abs(st.target - st.entry);
    st.stop = long ? st.entry - dS : st.entry + dS;
    st.target = long ? st.entry + dT : st.entry - dT;
    return true;
  }
  function deriveFromPx() {
    var p = px(), a = atr(); if (!p) return;
    st.entry = p;
    st.stop = a ? (st.side === 'long' ? p - a * 1.2 : p + a * 1.2) : null;
    st.target = a ? (st.side === 'long' ? p + a * 2.4 : p - a * 2.4) : null;
  }
  function lvTxt(t) {
    if (t.level === null || t.level === undefined || !isFinite(t.level)) return '—';
    if (t.kind === 'price') return fp(t.level);
    if (t.kind === 'pct2') return (t.level * 100).toFixed(2) + '%';
    if (t.kind === 'pct0') return (t.level * 100).toFixed(0) + '%';
    if (t.kind === 'spct') return '+' + (t.level * 100).toFixed(0) + '%';
    if (t.kind === 'x') return t.level.toFixed(2) + '×';
    return '—';
  }
  function renderTriggers() {
    var el = $('#plan-triggers'); if (!el) return;
    var ST = { live: ['已触发', 'ok'], wait: ['待确认', 'watch'], off: ['未触发', 'off'] };
    if (!triggers.length) { el.innerHTML = '<div class="empty" style="height:auto;padding:26px 10px"><div class="ic">⚑</div>未取得实时数据</div>'; return; }
    el.innerHTML = triggers.map(function (t) {
      var sd = ST[t.state];
      var lvName = t.kind === 'price' ? '触发价' : '阈值';
      var sub = t.state === 'live' ? ('触发 ' + t.at + (t.priceAt ? ' · 触发时 ' + fp(t.priceAt) : '')) : (lvName + ' · 检测 ' + t.at);
      return '<div class="trig s-' + t.state + '"><span class="pill ' + sd[1] + '">' + sd[0] + '</span>' +
        '<div class="tb"><div class="th"><b>' + t.name + '</b><span class="rule" title="' + CH.esc(t.rule) + '">' + CH.esc(t.rule) + '</span></div>' +
        '<span class="desc">' + CH.esc(t.desc) + '</span></div>' +
        '<div class="tmeta"><b class="mono">' + lvTxt(t) + '</b><span class="mono" title="' + (t.state === 'live' ? '首次满足条件的时刻与当时现价' : '最近一次检测时刻') + '">' + CH.esc(sub) + '</span></div></div>';
    }).join('');
  }
  function renderLevels() {
    var el = $('#plan-levels'); if (!el) return;
    var rows = A.Crypto.levels(), p = px();
    if (!rows.length) { el.innerHTML = '<div class="empty" style="height:auto;padding:26px 10px"><div class="ic">⌖</div>未取得 K 线</div>'; return; }
    el.innerHTML = rows.map(function (r) {
      var tag = r.kind === 'r' ? '阻力' : r.kind === 's' ? '支撑' : '现价';
      var diff = p ? (r.p / p - 1) * 100 : null;
      return '<div class="lad-row k-' + r.kind + '" data-p="' + r.p + '" title="' + CH.esc(r.note) + '"><span class="lad-p mono">' + fp(r.p) + '</span><span class="lad-tag">' + tag + '</span><span class="lad-l">' + CH.esc(r.label) + '</span><span class="lad-d mono ' + (diff === null ? '' : cls(diff)) + '">' + (r.kind === 'p' || diff === null ? '—' : pct(diff)) + '</span></div>';
    }).join('');
    $$('#plan-levels .lad-row').forEach(function (r) { r.addEventListener('click', function () { A.Plan.setEntry(+r.dataset.p); }); });
  }

  function renderCalcShell() {
    var el = $('#plan-calc'); if (!el) return;
    el.innerHTML =
      '<div class="calc-in">' +
      '<div class="seg" id="calc-side"><button data-v="long" class="' + (st.side === 'long' ? 'active' : '') + '">做多</button><button data-v="short" class="' + (st.side === 'short' ? 'active' : '') + '">做空</button></div>' +
      '<div class="seg" id="calc-margin"><button data-v="isolated" class="' + (st.margin === 'isolated' ? 'active' : '') + '">逐仓</button><button data-v="cross" class="' + (st.margin === 'cross' ? 'active' : '') + '">全仓</button></div>' +
      '<label>账户净值 <span>$</span><input id="c-equity" type="number" min="100" step="1000" value="' + st.equity + '"></label>' +
      '<label>单笔风险 <input id="c-risk" type="number" min="0.1" max="20" step="0.1" value="' + st.risk + '"><span>%</span></label>' +
      '<label>杠杆 <input id="c-lev" type="number" min="1" max="125" step="1" value="' + st.lev + '"><span>×</span></label>' +
      '<label>持仓天数 <input id="c-days" type="number" min="0" max="365" step="1" value="' + st.days + '"><span>天</span></label>' +
      '</div>' +
      '<div class="calc-in">' +
      '<label>入场价 <input id="c-entry" type="number" step="any" value="' + (st.entry || '') + '"></label>' +
      '<label>止损价 <input id="c-stop" type="number" step="any" value="' + (st.stop || '') + '"></label>' +
      '<label>目标价 <input id="c-target" type="number" step="any" value="' + (st.target || '') + '"></label>' +
      '<button class="btn sm" id="c-market">按现价入场</button>' +
      '<button class="btn sm primary" id="c-checklist">生成执行清单 →</button>' +
      '</div>' +
      '<div class="calc-note" id="c-note"></div>' +
      '<div class="size-out" id="c-out"></div>';
    $$('#calc-side button').forEach(function (b) { b.addEventListener('click', function () {
      st.side = b.dataset.v;
      $$('#calc-side button').forEach(function (x) { x.classList.toggle('active', x === b); });
      var m = mirrorSide(); st.manual = true;
      if (m) { syncInputs(); A.toast('<div class="ti" style="color:var(--cyan)">⇄</div><div><b>已按' + (st.side === 'long' ? '做多' : '做空') + '方向镜像止损与目标</b><span>原先的价位在错误一侧，已按入场价等距翻转</span></div>', '', 3600); }
      renderCalc();
    }); });
    $$('#calc-margin button').forEach(function (b) { b.addEventListener('click', function () { st.margin = b.dataset.v; $$('#calc-margin button').forEach(function (x) { x.classList.toggle('active', x === b); }); renderCalc(); }); });
    ['c-equity', 'c-risk', 'c-lev', 'c-days', 'c-entry', 'c-stop', 'c-target'].forEach(function (id) {
      var e = $('#' + id); if (e) e.addEventListener('input', function () { st.manual = true; readInputs(); renderCalc(); });
    });
    $('#c-market').addEventListener('click', function () { var p = px(); if (p) { st.entry = p; st.manual = true; syncInputs(); renderCalc(); } });
    $('#c-checklist').addEventListener('click', checklist);
  }
  function readInputs() {
    var g = function (id) { var e = $('#' + id); return e ? parseFloat(e.value) : NaN; };
    st.equity = Math.max(100, g('c-equity') || st.equity);
    st.risk = Math.max(0.1, Math.min(20, g('c-risk') || st.risk));
    st.lev = Math.max(1, Math.min(125, g('c-lev') || st.lev));
    st.days = Math.max(0, g('c-days') || 0);
    st.entry = isFinite(g('c-entry')) ? g('c-entry') : null;
    st.stop = isFinite(g('c-stop')) ? g('c-stop') : null;
    st.target = isFinite(g('c-target')) ? g('c-target') : null;
  }
  function syncInputs() {
    var set = function (id, v) { var e = $('#' + id); if (e && v !== null && v !== undefined) e.value = Number(v.toFixed(A.Crypto.dec(v))); };
    set('c-entry', st.entry); set('c-stop', st.stop); set('c-target', st.target);
    $$('#calc-side button').forEach(function (x) { x.classList.toggle('active', x.dataset.v === st.side); });
  }

  function calc() {
    var p = px(), a = atr(), f = fund();
    var entry = st.entry || p;
    if (!entry) return null;
    var stop = st.stop, target = st.target;
    var long = st.side === 'long';
    var dist = stop ? Math.abs(entry - stop) : (a ? a * 1.2 : entry * 0.02);
    var budget = st.equity * st.risk / 100;
    var qty = budget / (dist || 1);
    var notional = qty * entry;
    var margin = notional / st.lev;
    var liq = long ? entry * (1 - 1 / st.lev + MMR) : entry * (1 + 1 / st.lev - MMR);
    var liqDist = Math.abs(entry - liq);
    var safe = stop ? Math.abs(entry - stop) < liqDist : true;
    var fee = notional * TAKER * 2;
    var fundCost = f === null ? null : notional * f * 3 * st.days;
    var pnlStop = stop ? (long ? (stop - entry) : (entry - stop)) * qty : -budget;
    var pnlTarget = target ? (long ? (target - entry) : (entry - target)) * qty : null;
    var rr = target && stop ? Math.abs(target - entry) / Math.abs(entry - stop) : null;
    var roe = pnlTarget !== null && margin ? pnlTarget / margin * 100 : null;
    return {
      entry: entry, stop: stop, target: target, dist: dist, budget: budget, qty: qty, notional: notional, margin: margin,
      liq: liq, liqDist: liqDist, safe: safe, fee: fee, fundCost: fundCost, pnlStop: pnlStop, pnlTarget: pnlTarget, rr: rr, roe: roe,
      effLev: notional / st.equity, marginUse: margin / st.equity * 100, fund: f, a: a, p: p
    };
  }
  function renderCalc() {
    var out = $('#c-out'), note = $('#c-note'); if (!out) return;
    var r = calc();
    if (!r) { out.innerHTML = '<div class="empty" style="height:auto;padding:20px 10px"><div class="ic">⌗</div>未取得现价，无法计算</div>'; if (note) note.textContent = ''; return; }
    var unit = A.Crypto.S.pair;
    var warn = [];
    var longSide = st.side === 'long';
    if (r.stop && (longSide ? r.stop > r.entry : r.stop < r.entry)) warn.push('止损价在入场价的' + (longSide ? '上方' : '下方') + '：按当前方向，止损位实际是盈利位。请核对方向，或点"做多/做空"让系统镜像价位。');
    if (r.target && (longSide ? r.target < r.entry : r.target > r.entry)) warn.push('目标价在入场价的' + (longSide ? '下方' : '上方') + '：按当前方向，目标位实际是亏损位。');
    if (!r.safe) warn.push('止损位在强平价之外：价格未到止损就可能先被强平，请降低杠杆或收紧止损。');
    if (r.marginUse > 100) warn.push('所需保证金超过账户净值，仓位不可行。');
    if (r.effLev > st.lev) warn.push('名义敞口/净值 ' + r.effLev.toFixed(2) + '× 已超过设定杠杆，实际不可开。');
    if (r.fund !== null && st.days > 0) warn.push('资金费按当前 ' + (r.fund * 100).toFixed(4) + '%/8h × 3 次/天 × ' + st.days + ' 天估算，费率会变动。');
    if (note) note.innerHTML = warn.map(function (w) { return '<div class="w">' + w + '</div>'; }).join('') || '<div class="ok">假设：维持保证金率 ' + (MMR * 100).toFixed(2) + '%，单边 taker 手续费 ' + (TAKER * 100).toFixed(3) + '%，强平价与费用均为估算，实际以交易所为准。</div>';
    function cell(l, v, k, s, tone) { return '<div' + (tone ? ' class="tone-' + tone + '"' : '') + '><span class="l">' + l + '</span><b class="mono ' + (k || '') + '">' + v + '</b>' + (s ? '<span class="s">' + s + '</span>' : '') + '</div>'; }
    out.innerHTML = '<div class="size-cells">' +
      cell('仓位数量', r.qty.toFixed(4) + ' ' + unit, '', '名义 ' + fUSD(r.notional), 'blue') +
      cell('所需保证金', fUSD(r.margin), '', '占净值 ' + r.marginUse.toFixed(1) + '%', 'blue') +
      cell('实际杠杆', r.effLev.toFixed(2) + '×', r.effLev > st.lev ? 'down' : '', '设定 ' + st.lev + '× · ' + (st.margin === 'isolated' ? '逐仓' : '全仓')) +
      cell('预估强平价', fp(r.liq), 'down', '距入场 ' + pct((r.liq / r.entry - 1) * 100), 'red') +
      cell('止损位盈亏', (r.pnlStop >= 0 ? '+' : '−') + fUSD(Math.abs(r.pnlStop)), r.pnlStop >= 0 ? 'up' : 'down', '占净值 ' + (Math.abs(r.pnlStop) / st.equity * 100).toFixed(2) + '%', 'red') +
      cell('目标位盈亏', r.pnlTarget === null ? '—' : (r.pnlTarget >= 0 ? '+' : '−') + fUSD(Math.abs(r.pnlTarget)), r.pnlTarget === null ? '' : cls(r.pnlTarget), r.roe === null ? '' : 'ROE ' + sgn(r.roe, 1) + '%', 'green') +
      cell('风险回报 R:R', r.rr === null ? '—' : '1 : ' + r.rr.toFixed(2), r.rr === null ? '' : (r.rr >= 1.5 ? 'up' : 'down'), '', 'cyan') +
      cell('手续费(往返)', fUSD(r.fee), '', (TAKER * 100).toFixed(3) + '% × 2') +
      cell('资金费成本', r.fundCost === null ? '—' : fUSD(Math.abs(r.fundCost)), r.fundCost === null ? '' : (r.fundCost >= 0 ? 'down' : 'up'), r.fundCost === null ? '未取得费率' : (r.fundCost >= 0 ? '支出' : '收入') + ' · ' + st.days + ' 天', 'amber') +
      cell('止损距离', fp(r.dist), '', r.a ? (r.dist / r.a).toFixed(2) + ' ATR' : '') +
      '</div>';
    if (r.rr !== null) {
      var w = Math.max(8, Math.min(92, 100 / (1 + r.rr))), c = A.col(), pt = r.pnlTarget || 0;
      out.innerHTML += '<div class="rr-bar"><span style="width:' + w.toFixed(1) + '%;background:' + c.down + '"></span><span style="background:' + c.up + '"></span></div>' +
        '<div class="rr-l"><span>' + (r.pnlStop < 0 ? '亏损 ' : '盈利 ') + fUSD(Math.abs(r.pnlStop)) + '（1R）</span><span>目标 ' + (pt >= 0 ? '+' : '−') + fUSD(Math.abs(pt)) + '（' + r.rr.toFixed(2) + 'R）</span></div>';
    }
  }

  function checklist() {
    var r = calc(); if (!r) return;
    var unit = A.Crypto.S.pair, S = A.Crypto.S;
    var txt = [
      '**' + (st.side === 'long' ? '做多' : '做空') + ' ' + S.pair + '/USDT · 执行清单**',
      '',
      '| 项目 | 数值 |',
      '| --- | --- |',
      '| 方向 / 保证金 | ' + (st.side === 'long' ? '多' : '空') + ' · ' + (st.margin === 'isolated' ? '逐仓' : '全仓') + ' · ' + st.lev + '× |',
      '| 入场 | ' + fp(r.entry) + ' |',
      '| 止损 | ' + (r.stop ? fp(r.stop) + '（' + fp(r.dist) + (r.a ? '，' + (r.dist / r.a).toFixed(2) + ' ATR' : '') + '）' : '未设') + ' |',
      '| 目标 | ' + (r.target ? fp(r.target) + '（R:R 1:' + (r.rr || 0).toFixed(2) + '）' : '未设') + ' |',
      '| 仓位 | ' + r.qty.toFixed(4) + ' ' + unit + ' · 名义 ' + fUSD(r.notional) + ' |',
      '| 保证金 | ' + fUSD(r.margin) + '（占净值 ' + r.marginUse.toFixed(1) + '%） |',
      '| 预估强平价 | ' + fp(r.liq) + (r.safe ? '' : ' ⚠ 止损在强平价之外') + ' |',
      '| 最大亏损 | ' + fUSD(Math.abs(r.pnlStop)) + '（净值 ' + st.risk + '%） |',
      '| 手续费 / 资金费 | ' + fUSD(r.fee) + ' / ' + (r.fundCost === null ? '未取得费率' : fUSD(Math.abs(r.fundCost))) + ' |',
      '',
      '**当前读数** 资金费率 ' + (r.fund === null ? '—' : (r.fund * 100).toFixed(4) + '%') + ' · 现价 ' + fp(r.p) + ' · ' + (S.qAt ? '更新于 ' + S.qAt + ' UTC+8' : ''),
      '',
      '> 强平价、手续费与资金费均为估算（维持保证金率 ' + (MMR * 100).toFixed(2) + '%，taker ' + (TAKER * 100).toFixed(3) + '%），实际以交易所为准。本页不构成投资建议。'
    ].join('\n');
    A.modal('执行清单 · ' + S.pair + '/USDT', A.md(txt), [{ label: '关闭' }]);
  }

  A.Plan = {
    render: function () {
      if (!$('#view-plan')) return;
      var S = A.Crypto.S, sig = S.pair + '|' + S.tf + '|' + S.market;
      buildSetups(); buildTriggers();
      renderLevels(); renderSetups(); renderTriggers();
      // 交易对 / 周期 / 市场变了，旧价位必须作废（否则会把 BTC 的价位带进 ETH 的计划）
      var changed = st.sig !== sig; st.sig = sig;
      if (changed) { st.manual = false; trigSeen = {}; }
      if (!st.manual && (changed || st.entry === null)) { if (!applySetup()) deriveFromPx(); }
      if (!$('#c-out')) renderCalcShell(); else syncInputs();
      renderCalc();
      var asof = $('#plan-asof');
      if (asof) { asof.textContent = S.qAt ? '实时 ' + S.qAt + ' UTC+8 · ' + (S.qSrc || '') : '未取得实时数据'; }
    },
    setEntry: function (p) {
      if (!p || !isFinite(p)) return;
      st.entry = p; st.manual = true;
      var a = atr(), long = st.side === 'long';
      st.stop = a ? (long ? p - a * 1.2 : p + a * 1.2) : null;
      st.target = a ? (long ? p + a * 2.4 : p - a * 2.4) : null;
      A.go('plan');
      if (!$('#c-out')) renderCalcShell();
      syncInputs(); renderCalc();
      A.toast('<div class="ti" style="color:var(--cyan)">⌖</div><div><b>入场价已填入 ' + fp(p) + '</b><span>止损/目标按 1.2 / 2.4 ATR 自动给出，可再手动调整</span></div>', '', 3200);
    },
    state: st,
    calcNow: function () { return calc(); }
  };
})(APP);
