/* ------------------------------------------------------------------
   应用 · 虚拟交易机器人 — 模拟盘，不涉及任何真实资金
   - 点击「买入 / 卖出」按当前实时价开仓，之后每 5 秒（跟随行情刷新）自动重算浮动盈亏
   - 两种口径：现货（无杠杆、无强平、无资金费）/ 永续（杠杆、保证金、强平价、资金费）
   - 触及止损 / 止盈自动平仓；也可手动平仓
   - 持仓、历史、累计统计持久化在 localStorage，刷新页面不丢
   - 盈亏颜色沿用加密资产惯例：.up = 绿（盈利） / .down = 红（亏损），与 A.Crypto.cls 一致
------------------------------------------------------------------- */
var APP = window.APP || {};
(function (A) {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var KEY = 'crypto-desk-bot-v1';
  var TAKER = 0.0005;      // 单边 taker 手续费假设 0.05%
  var MMR = 0.004;         // 维持保证金率假设
  var FUND_PER_DAY = 3;    // 永续每天结算 3 次资金费
  var MAX_HIST = 60;       // 历史最多保留条数

  var st = {
    mode: 'spot',          // spot | perp
    amount: 1000,          // 单笔投入（现货=买入金额；永续=保证金）
    lev: 10,               // 永续杠杆
    autoSLTP: true,        // 开仓即带止损止盈
    positions: [],         // 当前持仓
    history: [],           // 已平仓记录
    seq: 1
  };

  /* ---------- 持久化 ---------- */
  function load() {
    try {
      var raw = localStorage.getItem(KEY); if (!raw) return;
      var o = JSON.parse(raw);
      if (!o || typeof o !== 'object') return;
      ['mode', 'amount', 'lev', 'autoSLTP', 'positions', 'history', 'seq'].forEach(function (k) { if (o[k] !== undefined) st[k] = o[k]; });
      if (!Array.isArray(st.positions)) st.positions = [];
      if (!Array.isArray(st.history)) st.history = [];
    } catch (e) { /* 解析失败就用默认值 */ }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* 隐私模式等写入失败时忽略 */ } }

  /* ---------- 行情读取 ---------- */
  function S() { return A.Crypto.S; }
  function fp(p) { return A.Crypto.fp(p); }
  function fUSD(v) { return A.Crypto.fUSD(v); }
  function pct(x, d) { return A.Crypto.pct(x, d); }
  function cls(x) { return x > 0 ? 'up' : x < 0 ? 'down' : 'neu'; }

  // 当前交易对现价；其他交易对用自选报价（S.quotes），取不到返回 null
  function priceOf(pair) {
    var s = S();
    if (s.pair === pair && s.tk && s.tk.p) return s.tk.p;
    var q = s.quotes && s.quotes[pair];
    return q && isFinite(q.p) ? q.p : null;
  }
  function atrNow() { return A.Crypto.atr(S().k, 14); }
  function fundingNow() { var p = S().pp; return p && p.funding !== null && p.funding !== undefined ? p.funding : null; }

  /* ---------- 盈亏计算 ---------- */
  // 浮动盈亏（未扣平仓手续费）；dir: long=1 / short=-1
  function unrealized(pos, px) {
    if (!px || !isFinite(px)) return null;
    return (px - pos.entry) * pos.qty * (pos.side === 'long' ? 1 : -1);
  }
  // 资金费累计（永续）：按持仓时长 × 费率 × 名义，多头付、空头收
  function fundingCost(pos, nowMs) {
    if (pos.mode !== 'perp') return 0;
    var f = pos.fundRate;
    if (f === null || f === undefined) return 0;
    var days = Math.max(0, (nowMs - pos.openAt) / 864e5);
    var cost = pos.notional * f * FUND_PER_DAY * days;
    return pos.side === 'long' ? cost : -cost;
  }
  // 净盈亏 = 浮动 − 开仓手续费 − 预计平仓手续费 − 资金费
  function netPnl(pos, px, nowMs) {
    var u = unrealized(pos, px);
    if (u === null) return null;
    var feeOpen = pos.notional * TAKER, feeClose = pos.notional * TAKER;
    return u - feeOpen - feeClose - fundingCost(pos, nowMs);
  }

  /* ---------- 开仓 / 平仓 ---------- */
  function open(side) {
    var s = S(), pair = s.pair, px = priceOf(pair);
    if (!px) { A.toast('<div class="ti" style="color:var(--amber)">!</div><div><b>无法开仓</b><span>未取得 ' + pair + ' 实时价格</span></div>', '', 3200); return null; }
    var amt = Math.max(10, +st.amount || 1000);
    var perp = st.mode === 'perp';
    var lev = perp ? Math.max(1, Math.min(125, +st.lev || 10)) : 1;
    var notional = amt * lev, qty = notional / px;
    var a = atrNow();
    // 止损止盈按 ATR 自动给：止损 1.2 ATR、止盈 2.4 ATR（与交易计划口径一致）
    var stop = null, target = null;
    if (st.autoSLTP) {
      var dS = a ? a * 1.2 : px * 0.012, dT = a ? a * 2.4 : px * 0.024;
      stop = side === 'long' ? px - dS : px + dS;
      target = side === 'long' ? px + dT : px - dT;
    }
    var pos = {
      id: 'p' + (st.seq++), pair: pair, side: side, mode: st.mode, entry: px, qty: qty, notional: notional,
      margin: amt, lev: lev, stop: stop, target: target, openAt: Date.now(),
      fundRate: perp ? fundingNow() : null
    };
    st.positions.push(pos);
    save();
    A.toast('<div class="ti" style="color:' + (side === 'long' ? 'var(--green)' : 'var(--red)') + '">' + (side === 'long' ? '▲' : '▼') + '</div><div><b>机器人' + (side === 'long' ? '买入' : '卖出') + ' ' + pair + ' @ ' + fp(px) + '</b><span>' + (perp ? '永续 ' + lev + '× · 保证金 ' + fUSD(amt) : '现货 · 投入 ' + fUSD(amt)) + ' · 已开始自动跟踪盈亏</span></div>', '', 3600);
    return pos;
  }
  function close(pos, reason) {
    var px = priceOf(pos.pair), now = Date.now();
    if (!px) { A.toast('<div class="ti" style="color:var(--amber)">!</div><div><b>无法平仓</b><span>未取得 ' + pos.pair + ' 实时价格</span></div>', '', 3200); return; }
    var net = netPnl(pos, px, now);
    var rec = {
      id: pos.id, pair: pos.pair, side: pos.side, mode: pos.mode, entry: pos.entry, exit: px, qty: pos.qty,
      notional: pos.notional, margin: pos.margin, lev: pos.lev, openAt: pos.openAt, closeAt: now,
      pnl: net, roi: pos.margin ? net / pos.margin * 100 : null, reason: reason || 'manual',
      stop: pos.stop, target: pos.target
    };
    st.positions = st.positions.filter(function (x) { return x.id !== pos.id; });
    st.history.unshift(rec);
    if (st.history.length > MAX_HIST) st.history.length = MAX_HIST;
    save();
    var win = net >= 0;
    A.toast('<div class="ti" style="color:' + (win ? 'var(--green)' : 'var(--red)') + '">' + (win ? '✓' : '✕') + '</div><div><b>已平仓 ' + pos.pair + ' @ ' + fp(px) + '</b><span>' + (reason === 'stop' ? '触及止损' : reason === 'target' ? '触及止盈' : '手动平仓') + ' · 净盈亏 ' + (win ? '+' : '−') + fUSD(Math.abs(net)) + '</span></div>', '', 4200);
  }
  function closeAll() { st.positions.slice().forEach(function (p) { close(p, 'manual'); }); }
  function reset() {
    st.positions = []; st.history = []; st.seq = 1; save();
    A.toast('<div class="ti" style="color:var(--cyan)">↺</div><div><b>机器人已重置</b><span>持仓与历史已清空</span></div>', '', 2600);
  }

  // 每 5 秒跟随行情调用：检查止损止盈 + 重绘
  function tick() {
    var now = Date.now(), hit = [];
    st.positions.forEach(function (p) {
      var px = priceOf(p.pair); if (!px) return;
      if (p.stop !== null && ((p.side === 'long' && px <= p.stop) || (p.side === 'short' && px >= p.stop))) hit.push([p, 'stop']);
      else if (p.target !== null && ((p.side === 'long' && px >= p.target) || (p.side === 'short' && px <= p.target))) hit.push([p, 'target']);
    });
    hit.forEach(function (h) { close(h[0], h[1]); });
    render();
  }

  /* ---------- 统计 ---------- */
  function stats() {
    var now = Date.now(), openPnl = 0, openCnt = 0;
    st.positions.forEach(function (p) { var n = netPnl(p, priceOf(p.pair), now); if (n !== null) { openPnl += n; openCnt++; } });
    var realized = 0, wins = 0, cnt = st.history.length;
    st.history.forEach(function (h) { realized += h.pnl; if (h.pnl > 0) wins++; });
    return { openPnl: openPnl, openCnt: openCnt, realized: realized, cnt: cnt, wins: wins, winRate: cnt ? wins / cnt * 100 : null };
  }

  /* ---------- 渲染 ---------- */
  function holdStr(ms) {
    var s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60;
    if (h) return h + '时' + ('' + m).padStart(2, '0') + '分';
    return m + '分' + ('' + ss).padStart(2, '0') + '秒';
  }
  function reasonTxt(r) { return r === 'stop' ? '止损' : r === 'target' ? '止盈' : '手动'; }

  function renderShell() {
    var el = $('#plan-bot'); if (!el) return;
    el.innerHTML =
      '<div class="bot-head">' +
      '<div class="seg" id="bot-mode"><button data-v="spot">现货</button><button data-v="perp">永续</button></div>' +
      '<label>单笔投入 <span>$</span><input id="bot-amt" type="number" min="10" step="100" value="' + st.amount + '"></label>' +
      '<label id="bot-lev-wrap">杠杆 <input id="bot-lev" type="number" min="1" max="125" step="1" value="' + st.lev + '"><span>×</span></label>' +
      '<label class="bot-chk"><input id="bot-auto" type="checkbox"' + (st.autoSLTP ? ' checked' : '') + '>自动止损止盈</label>' +
      '</div>' +
      '<div class="bot-act">' +
      '<button class="btn bot-buy" id="bot-buy">▲ 买入</button>' +
      '<button class="btn bot-sell" id="bot-sell">▼ 卖出</button>' +
      '<button class="btn sm" id="bot-closeall">全部平仓</button>' +
      '<button class="btn sm" id="bot-reset">重置</button>' +
      '<span class="bot-pair" id="bot-pair"></span>' +
      '</div>' +
      '<div class="bot-kpi" id="bot-kpi"></div>' +
      '<div class="bot-sec"><span class="bot-t">当前持仓</span><span class="bot-n" id="bot-posn"></span></div>' +
      '<div class="bot-pos" id="bot-pos"></div>' +
      '<div class="bot-sec"><span class="bot-t">平仓记录</span><span class="bot-n" id="bot-histn"></span></div>' +
      '<div class="bot-hist" id="bot-hist"></div>' +
      '<div class="bot-note">模拟盘：按实时价成交，不涉及真实资金。' +
      '现货口径无杠杆、无资金费；永续口径含杠杆、保证金、强平价与资金费（按当前费率估算，会变动）。' +
      '手续费按单边 ' + (TAKER * 100).toFixed(3) + '% 估算。本页不构成投资建议。</div>';

    $$('#bot-mode button').forEach(function (b) { b.addEventListener('click', function () { st.mode = b.dataset.v; save(); syncControls(); render(); }); });
    $('#bot-amt').addEventListener('input', function () { var v = parseFloat(this.value); if (isFinite(v) && v > 0) { st.amount = v; save(); } });
    $('#bot-lev').addEventListener('input', function () { var v = parseFloat(this.value); if (isFinite(v) && v >= 1) { st.lev = Math.min(125, v); save(); } });
    $('#bot-auto').addEventListener('change', function () { st.autoSLTP = this.checked; save(); });
    $('#bot-buy').addEventListener('click', function () { if (open('long')) render(); });
    $('#bot-sell').addEventListener('click', function () { if (open('short')) render(); });
    $('#bot-closeall').addEventListener('click', function () { closeAll(); render(); });
    $('#bot-reset').addEventListener('click', function () { reset(); render(); });
    syncControls();
  }
  function syncControls() {
    $$('#bot-mode button').forEach(function (x) { x.classList.toggle('active', x.dataset.v === st.mode); });
    var lw = $('#bot-lev-wrap'); if (lw) lw.style.display = st.mode === 'perp' ? '' : 'none';
  }

  function render() {
    var el = $('#plan-bot'); if (!el) return;
    if (!$('#bot-kpi')) renderShell();
    var s = S(), now = Date.now(), stat = stats();
    var px = priceOf(s.pair);
    var bp = $('#bot-pair');
    if (bp) bp.innerHTML = s.pair + '/USDT · 现价 <b class="mono">' + (px ? fp(px) : '—') + '</b>' + (s.qAt ? ' · ' + s.qAt : '');

    // KPI
    var total = stat.openPnl + stat.realized;
    function kpi(l, v, k, sub) { return '<div><span class="l">' + l + '</span><b class="mono ' + (k || '') + '">' + v + '</b>' + (sub ? '<span class="s">' + sub + '</span>' : '') + '</div>'; }
    $('#bot-kpi').innerHTML =
      kpi('浮动盈亏', (stat.openCnt ? (stat.openPnl >= 0 ? '+' : '−') + fUSD(Math.abs(stat.openPnl)) : '—'), stat.openCnt ? cls(stat.openPnl) : '', stat.openCnt + ' 笔持仓') +
      kpi('已实现盈亏', (stat.cnt ? (stat.realized >= 0 ? '+' : '−') + fUSD(Math.abs(stat.realized)) : '—'), stat.cnt ? cls(stat.realized) : '', stat.cnt + ' 笔已平') +
      kpi('胜率', stat.winRate === null ? '—' : stat.winRate.toFixed(0) + '%', stat.winRate === null ? '' : (stat.winRate >= 50 ? 'up' : 'down'), stat.cnt ? stat.wins + ' 胜 / ' + (stat.cnt - stat.wins) + ' 负' : '') +
      kpi('合计', (total >= 0 ? '+' : '−') + fUSD(Math.abs(total)), cls(total), '浮动 + 已实现');

    // 持仓
    $('#bot-posn').textContent = st.positions.length ? st.positions.length + ' 笔' : '';
    if (!st.positions.length) {
      $('#bot-pos').innerHTML = '<div class="bot-empty">暂无持仓 · 点「买入」或「卖出」让机器人按实时价开仓</div>';
    } else {
      $('#bot-pos').innerHTML = st.positions.map(function (p) {
        var cur = priceOf(p.pair), u = unrealized(p, cur), n = netPnl(p, cur, now);
        var roi = p.margin && n !== null ? n / p.margin * 100 : null;
        var sideTxt = p.side === 'long' ? '多' : '空';
        var perp = p.mode === 'perp';
        var liqTxt = '—';
        if (perp) { var liq = p.side === 'long' ? p.entry * (1 - 1 / p.lev + MMR) : p.entry * (1 + 1 / p.lev - MMR); liqTxt = fp(liq); }
        // 止损止盈进度（现价在 stop→target 之间的位置）
        var prog = null;
        if (cur && p.stop !== null && p.target !== null && p.target !== p.stop) {
          prog = Math.max(0, Math.min(100, (cur - p.stop) / (p.target - p.stop) * 100));
          if (p.side === 'short') prog = 100 - prog;
        }
        return '<div class="bot-row ' + p.side + '" data-id="' + p.id + '">' +
          '<div class="b-main"><span class="b-side ' + (p.side === 'long' ? 'up' : 'down') + '">' + sideTxt + '</span>' +
          '<b>' + p.pair + '</b><i>' + (perp ? '永续 ' + p.lev + '×' : '现货') + '</i></div>' +
          '<div class="b-cell"><span class="l">入场 → 现价</span><b class="mono">' + fp(p.entry) + ' → ' + (cur ? fp(cur) : '—') + '</b></div>' +
          '<div class="b-cell"><span class="l">数量 / 名义</span><b class="mono">' + p.qty.toFixed(p.qty >= 1 ? 4 : 6) + ' · ' + fUSD(p.notional) + '</b></div>' +
          '<div class="b-cell"><span class="l">止损 / 止盈' + (perp ? ' / 强平' : '') + '</span><b class="mono">' + (p.stop === null ? '未设' : fp(p.stop)) + ' / ' + (p.target === null ? '未设' : fp(p.target)) + (perp ? ' / ' + liqTxt : '') + '</b></div>' +
          '<div class="b-cell"><span class="l">浮动盈亏</span><b class="mono ' + (n === null ? '' : cls(n)) + '">' + (n === null ? '—' : (n >= 0 ? '+' : '−') + fUSD(Math.abs(n))) + (roi === null ? '' : ' · ' + pct(roi, 1)) + '</b></div>' +
          '<div class="b-cell"><span class="l">持仓时长</span><b class="mono">' + holdStr(now - p.openAt) + '</b></div>' +
          (prog === null ? '' : '<div class="b-prog"><span style="width:' + prog.toFixed(1) + '%"></span><em class="mono">止损</em><em class="mono">止盈</em></div>') +
          '<button class="btn sm b-close" data-close="' + p.id + '">平仓</button>' +
          '</div>';
      }).join('');
      $$('#bot-pos .b-close').forEach(function (b) {
        b.addEventListener('click', function () {
          var p = st.positions.filter(function (x) { return x.id === b.dataset.close; })[0];
          if (p) { close(p, 'manual'); render(); }
        });
      });
    }

    // 历史
    $('#bot-histn').textContent = st.history.length ? st.history.length + ' 笔' : '';
    if (!st.history.length) {
      $('#bot-hist').innerHTML = '<div class="bot-empty">暂无平仓记录</div>';
    } else {
      $('#bot-hist').innerHTML = st.history.slice(0, 20).map(function (h) {
        var t = A.nowUTC8 ? new Date(h.closeAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
        return '<div class="bot-hrow">' +
          '<span class="b-side ' + (h.side === 'long' ? 'up' : 'down') + '">' + (h.side === 'long' ? '多' : '空') + '</span>' +
          '<b>' + h.pair + '</b><i>' + (h.mode === 'perp' ? '永续 ' + h.lev + '×' : '现货') + '</i>' +
          '<span class="mono b-px">' + fp(h.entry) + ' → ' + fp(h.exit) + '</span>' +
          '<span class="b-rs">' + reasonTxt(h.reason) + '</span>' +
          '<span class="mono b-pnl ' + cls(h.pnl) + '">' + (h.pnl >= 0 ? '+' : '−') + fUSD(Math.abs(h.pnl)) + (h.roi === null ? '' : ' · ' + pct(h.roi, 1)) + '</span>' +
          '<span class="mono b-time">' + t + '</span>' +
          '</div>';
      }).join('');
    }
  }

  load();

  A.Bot = {
    state: st,
    render: render,
    tick: tick,
    open: open,
    close: close,
    closeAll: closeAll,
    reset: reset,
    stats: stats,
    priceOf: priceOf,
    netPnl: netPnl,
    save: save
  };
})(APP);
