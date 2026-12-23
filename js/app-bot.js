/* ------------------------------------------------------------------
   应用 · 虚拟交易机器人 — 模拟盘，不涉及任何真实资金
   - 点击「买入 / 卖出」按当前实时价开仓，之后每 5 秒（跟随行情刷新）自动重算浮动盈亏
   - 两种口径：现货（无杠杆、无强平、无资金费）/ 永续（杠杆、保证金、强平价、资金费）
   - 触及止损 / 止盈自动平仓；也可手动平仓
   - 自动交易模式：监听交易计划页的触发信号（超卖反弹 / 突破确认 / 主动买盘 → 买入；
     破位下行 / 多头拥挤 → 卖出；持仓遇反向信号自动离场），信号触发即自动开平仓，
     并单独记录自动盘战绩与事件日志，用于检验机器人交易水平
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
    mode: 'perp',          // spot | perp（默认永续，支持 10× 杠杆）
    amount: 100,           // 单笔投入（现货=买入金额；永续=保证金），默认 100U
    lev: 10,               // 永续杠杆，默认 10×
    cfgVer: 2,             // 配置版本：用于把浏览器里保存的旧参数一次性升级到 100U / 10×
    autoSLTP: true,        // 开仓即带止损止盈
    auto: { on: false, cooldownMin: 10, log: [] },  // 自动交易：开关 / 两次自动开仓最小间隔 / 事件日志
    positions: [],         // 当前持仓（左列=手动，右列=自动，按 p.auto 分账）
    history: [],           // 已平仓记录
    seq: 1
  };

  /* ---------- 持久化 ---------- */
  function load() {
    try {
      var raw = localStorage.getItem(KEY); if (!raw) return;
      var o = JSON.parse(raw);
      if (!o || typeof o !== 'object') return;
      ['mode', 'amount', 'lev', 'autoSLTP', 'auto', 'positions', 'history', 'seq', 'cfgVer'].forEach(function (k) { if (o[k] !== undefined) st[k] = o[k]; });
      if (!Array.isArray(st.positions)) st.positions = [];
      if (!Array.isArray(st.history)) st.history = [];
      if (!st.auto || typeof st.auto !== 'object') st.auto = { on: false, cooldownMin: 10, log: [] };
      if (!Array.isArray(st.auto.log)) st.auto.log = [];
      // 旧配置迁移：只升级一次开仓参数，不动持仓/历史/自动交易开关；之后用户自行修改不再覆盖
      if (st.cfgVer !== 2) { st.mode = 'perp'; st.amount = 100; st.lev = 10; st.cfgVer = 2; save(); }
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
  // 按中央所选 A/B/C 方案开仓：保留方案的止损/目标距离（及其 R:R），平移到实际成交价；
  // 若所选方案方向与本次开仓不一致、或方案价位失效，则返回 null 由 ATR 规则兜底
  function planLevels(side, px) {
    var P = A.Plan && A.Plan.selectedSetup ? A.Plan.selectedSetup() : null;
    if (!P || P.side !== side || !isFinite(P.entry) || !isFinite(P.stop)) return null;
    var t = isFinite(P.t2) ? P.t2 : P.t1;
    if (!isFinite(t)) return null;
    var dS = Math.abs(P.entry - P.stop), dT = Math.abs(t - P.entry);
    if (!(dS > 0 && dT > 0)) return null;
    var near = Math.abs(P.entry / px - 1) < 0.005;
    return {
      stop: near ? P.stop : (side === 'long' ? px - dS : px + dS),
      target: near ? t : (side === 'long' ? px + dT : px - dT),
      tag: P.name
    };
  }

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
  function open(side, autoSig) {
    var s = S(), pair = s.pair, px = priceOf(pair);
    if (!px) { A.toast('<div class="ti" style="color:var(--amber)">!</div><div><b>无法开仓</b><span>未取得 ' + pair + ' 实时价格</span></div>', '', 3200); return null; }
    var amt = Math.max(10, +st.amount || 1000);
    var perp = st.mode === 'perp';
    var lev = perp ? Math.max(1, Math.min(125, +st.lev || 10)) : 1;
    var notional = amt * lev, qty = notional / px;
    var a = atrNow();
    // 优先按中央所选方案开仓（保留方案 R:R），方向与方案不符或数据失效时按 ATR 兜底：1.2 / 2.4 ATR
    var plan = planLevels(side, px);
    var stop = null, target = null;
    if (st.autoSLTP) {
      if (plan) { stop = plan.stop; target = plan.target; }
      else {
        var dS = a ? a * 1.2 : px * 0.012, dT = a ? a * 2.4 : px * 0.024;
        stop = side === 'long' ? px - dS : px + dS;
        target = side === 'long' ? px + dT : px - dT;
      }
    }
    var pos = {
      id: 'p' + (st.seq++), pair: pair, side: side, mode: st.mode, entry: px, qty: qty, notional: notional,
      margin: amt, lev: lev, stop: stop, target: target, openAt: Date.now(),
      fundRate: perp ? fundingNow() : null,
      plan: plan ? plan.tag : null,
      auto: !!autoSig, sig: autoSig || null   // 是否由触发信号自动开仓 + 信号名
    };
    st.positions.push(pos);
    save();
    var slTxt = (plan ? '按' + plan.tag : '按 ATR 1.2 / 2.4') + (st.autoSLTP ? '' : ' · 未设止损止盈');
    A.toast('<div class="ti" style="color:' + (side === 'long' ? 'var(--green)' : 'var(--red)') + '">' + (side === 'long' ? '▲' : '▼') + '</div><div><b>' + (autoSig ? '自动' : '机器人') + (side === 'long' ? '买入' : '卖出') + ' ' + pair + ' @ ' + fp(px) + '</b><span>' + (autoSig ? '信号「' + autoSig + '」· ' : '') + (perp ? '永续 ' + lev + '× · 保证金 ' + fUSD(amt) : '现货 · 投入 ' + fUSD(amt)) + ' · ' + slTxt + ' · 已开始跟踪盈亏</span></div>', '', 3600);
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
      stop: pos.stop, target: pos.target, auto: !!pos.auto, sig: pos.sig || null, plan: pos.plan || null
    };
    st.positions = st.positions.filter(function (x) { return x.id !== pos.id; });
    st.history.unshift(rec);
    if (st.history.length > MAX_HIST) st.history.length = MAX_HIST;
    save();
    var win = net >= 0;
    A.toast('<div class="ti" style="color:' + (win ? 'var(--green)' : 'var(--red)') + '">' + (win ? '✓' : '✕') + '</div><div><b>已平仓 ' + pos.pair + ' @ ' + fp(px) + '</b><span>' + (reason === 'stop' ? '触及止损' : reason === 'target' ? '触及止盈' : reason === 'signal' ? '反向信号离场' : '手动平仓') + ' · 净盈亏 ' + (win ? '+' : '−') + fUSD(Math.abs(net)) + '</span></div>', '', 4200);
  }
  // scope: 'manual' 只平手动盘；'auto' 只平自动盘；缺省全部平掉
  function closeAll(scope) {
    st.positions.slice().forEach(function (p) {
      if (scope === undefined || (scope === 'manual' ? !p.auto : !!p.auto)) close(p, 'manual');
    });
  }
  // scope: 'manual' / 'auto' / 缺省 = 全部（含自动交易日志）
  function reset(scope) {
    if (scope === undefined) {
      st.positions = []; st.history = []; st.seq = 1; st.auto.log = [];
      A.toast('<div class="ti" style="color:var(--cyan)">↺</div><div><b>机器人已重置</b><span>持仓、历史与自动交易日志已清空</span></div>', '', 2600);
    } else {
      var isAuto = scope === 'auto';
      st.positions = st.positions.filter(function (p) { return !!p.auto !== isAuto; });
      st.history = st.history.filter(function (h) { return !!h.auto !== isAuto; });
      if (isAuto) st.auto.log = [];
      A.toast('<div class="ti" style="color:var(--cyan)">↺</div><div><b>' + (isAuto ? '自动盘' : '手动盘') + '已重置</b><span>该盘持仓与历史已清空，另一盘不受影响</span></div>', '', 2600);
    }
    save();
  }

  // 跟随行情（WebSocket 秒级 / REST 5 秒兜底）调用：检查止损止盈 + 重绘
  var lastTickRender = 0;
  function tick() {
    var now = Date.now(), hit = [];
    st.positions.forEach(function (p) {
      var px = priceOf(p.pair); if (!px) return;
      if (p.stop !== null && ((p.side === 'long' && px <= p.stop) || (p.side === 'short' && px >= p.stop))) hit.push([p, 'stop']);
      else if (p.target !== null && ((p.side === 'long' && px >= p.target) || (p.side === 'short' && px <= p.target))) hit.push([p, 'target']);
    });
    hit.forEach(function (h) { close(h[0], h[1]); });
    if (hit.length || now - lastTickRender >= 900) { lastTickRender = now; render(); }
  }

  /* ---------- 统计 ---------- */
  // 按盘统计：filterAuto=true 统计自动盘，false 统计手动盘
  function scopedStats(filterAuto) {
    var now = Date.now(), openPnl = 0, openCnt = 0;
    st.positions.forEach(function (p) {
      if (!!p.auto !== filterAuto) return;
      var n = netPnl(p, priceOf(p.pair), now);
      if (n !== null) { openPnl += n; openCnt++; }
    });
    var realized = 0, wins = 0, cnt = 0;
    st.history.forEach(function (h) {
      if (!!h.auto !== filterAuto) return;
      cnt++; realized += h.pnl; if (h.pnl > 0) wins++;
    });
    return { openPnl: openPnl, openCnt: openCnt, realized: realized, cnt: cnt, wins: wins, winRate: cnt ? wins / cnt * 100 : null };
  }
  function stats() {
    var m = scopedStats(false), a = scopedStats(true);
    var cnt = m.cnt + a.cnt, wins = m.wins + a.wins;
    return {
      // 合计（两盘相加）
      openPnl: m.openPnl + a.openPnl, openCnt: m.openCnt + a.openCnt,
      realized: m.realized + a.realized, cnt: cnt, wins: wins, winRate: cnt ? wins / cnt * 100 : null,
      // 分盘
      man: m, auto: a
    };
  }

  /* ---------- 渲染 ---------- */
  function holdStr(ms) {
    var s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60;
    if (h) return h + '时' + ('' + m).padStart(2, '0') + '分';
    return m + '分' + ('' + ss).padStart(2, '0') + '秒';
  }
  function reasonTxt(r) { return r === 'stop' ? '止损' : r === 'target' ? '止盈' : r === 'signal' ? '信号' : '手动'; }

  /* ---------- 自动交易：触发事件驱动 ---------- */
  // 信号语义（与交易计划页触发信号一一对应）：
  //   多头事件 → 自动买入；空头事件 → 自动卖出；持仓遇反向信号 → 自动离场
  var BULL = { '超卖反弹': '超卖反弹博弈', '突破确认': '突破 24h 高点顺势', '主动买盘主导': '主动买盘跟随' };
  var BEAR = { '破位下行': '跌破 24h 低点顺势', '多头拥挤': '多头拥挤反向' };
  var EXIT_SIG = { long: '破位下行', short: '突破确认' };
  var autoRt = { trigPrev: {}, lastOpenAt: 0, armed: false };

  function pushLog(msg, c) {
    st.auto.log.unshift({ t: Date.now(), m: msg, c: c || '' });
    if (st.auto.log.length > 30) st.auto.log.length = 30;
    save();
  }
  function hmsOf(ms) {
    var d = new Date(ms);
    return ('' + d.getHours()).padStart(2, '0') + ':' + ('' + d.getMinutes()).padStart(2, '0') + ':' + ('' + d.getSeconds()).padStart(2, '0');
  }
  function hasAutoSide(side) { return st.positions.some(function (p) { return p.auto && p.side === side; }); }

  function autoToggle(on) {
    var to = on === undefined ? !st.auto.on : !!on;
    if (to === st.auto.on) return;
    st.auto.on = to;
    autoRt.armed = false;   // 开关切换后重新监听一轮基线，避免把挂着的旧信号当成新事件
    pushLog(to ? '自动交易已开启 · 开始监听触发信号' : '自动交易已关闭', 'sys');
    save();
  }

  function tryAutoOpen(side, sig) {
    var p = open(side, sig);
    if (p) {
      autoRt.lastOpenAt = Date.now();
      pushLog('信号「' + sig + '」→ 自动' + (side === 'long' ? '买入' : '卖出') + ' ' + p.pair + ' @ ' + fp(p.entry), side === 'long' ? 'up' : 'down');
    }
    return p;
  }

  // triggers: [{ name, state }] —— 交易计划页每轮行情刷新时传入最新触发信号
  function autoTick(triggers) {
    if (!triggers || !triggers.length) return;
    var liveSet = {}, names = [];
    triggers.forEach(function (t) {
      if (BULL[t.name] || BEAR[t.name]) { liveSet[t.name] = t.state === 'live'; names.push(t.name); }
    });
    // 首轮只记录基线不动作：防止刷新页面后把一直挂着的旧信号当成刚触发的新事件
    if (!autoRt.armed) {
      names.forEach(function (n) { autoRt.trigPrev[n] = liveSet[n]; });
      autoRt.armed = true;
      if (st.auto.on) pushLog('信号监听就绪 · 等待下一次触发', 'sys');
      return;
    }
    // 1) 反向信号 → 自动离场（信号持续 live 即离场，不漏）
    st.positions.slice().forEach(function (p) {
      if (!p.auto) return;
      var ex = EXIT_SIG[p.side];
      if (ex && liveSet[ex]) {
        var sideTxt = p.side === 'long' ? '多' : '空';
        close(p, 'signal');
        var h = st.history[0];
        pushLog('信号「' + ex + '」→ 平掉' + sideTxt + '单' + (h && h.pnl !== null && isFinite(h.pnl) ? ' · 盈亏 ' + (h.pnl >= 0 ? '+' : '−') + fUSD(Math.abs(h.pnl)) : ''), h && h.pnl >= 0 ? 'up' : 'down');
      }
    });
    if (!st.auto.on) return;
    // 2) 事件 = 未触发 → 已触发的跳变；多头事件买入、空头事件卖出
    var cd = Math.max(0, st.auto.cooldownMin || 0) * 60000;
    names.forEach(function (n) {
      var ev = liveSet[n] && !autoRt.trigPrev[n];
      autoRt.trigPrev[n] = liveSet[n];
      if (!ev) return;
      var side = BULL[n] ? 'long' : BEAR[n] ? 'short' : null;
      pushLog('信号触发「' + n + '」· ' + (BULL[n] || BEAR[n]), side === 'long' ? 'up' : side === 'short' ? 'down' : '');
      if (!side) return;
      if (Date.now() - autoRt.lastOpenAt < cd) { pushLog('冷却中（' + (st.auto.cooldownMin || 0) + ' 分钟），跳过开仓', 'sys'); return; }
      if (hasAutoSide(side)) { pushLog('已有同向自动持仓，跳过开仓', 'sys'); return; }
      tryAutoOpen(side, n);
    });
    render();
  }

  function renderShell() {
    var el = $('#plan-bot'); if (!el) return;
    el.innerHTML =
      '<div class="bot-cols">' +
      // —— 左列：手动交易 ——
      '<div class="bot-col" id="bot-man">' +
      '<div class="bot-col-h">手动交易<span>自己点击开平仓 · 独立统计</span></div>' +
      '<div class="bot-head">' +
      '<div class="seg" id="bot-mode"><button data-v="spot">现货</button><button data-v="perp">永续</button></div>' +
      '<label>单笔投入 <span>$</span><input id="bot-amt" type="number" min="10" step="10" value="' + st.amount + '"></label>' +
      '<label id="bot-lev-wrap">杠杆 <input id="bot-lev" type="number" min="1" max="125" step="1" value="' + st.lev + '"><span>×</span></label>' +
      '<label class="bot-chk"><input id="bot-auto" type="checkbox"' + (st.autoSLTP ? ' checked' : '') + '>自动止损止盈</label>' +
      '</div>' +
      '<div class="bot-act">' +
      '<button class="btn bot-buy" id="bot-buy">▲ 买入</button>' +
      '<button class="btn bot-sell" id="bot-sell">▼ 卖出</button>' +
      '<button class="btn sm" id="bot-closeall">全部平仓</button>' +
      '<button class="btn sm" id="bot-reset">重置手动盘</button>' +
      '</div>' +
      '<div class="bot-kpi" id="bot-kpi"></div>' +
      '<div class="bot-sec"><span class="bot-t">手动持仓</span><span class="bot-n" id="bot-posn"></span></div>' +
      '<div class="bot-pos" id="bot-pos"></div>' +
      '<div class="bot-sec"><span class="bot-t">平仓记录</span><span class="bot-n" id="bot-histn"></span></div>' +
      '<div class="bot-hist" id="bot-hist"></div>' +
      '</div>' +
      // —— 右列：机器人交易（触发信号自动） ——
      '<div class="bot-col bot-col-auto" id="bot-auto-col">' +
      '<div class="bot-col-h">机器人交易<span>触发信号自动开平仓 · 独立统计</span></div>' +
      '<div class="bot-auto">' +
      '<button class="btn sm bot-autobtn" id="bot-auto-sw">自动交易</button>' +
      '<label>冷却 <input id="bot-auto-cd" type="number" min="0" step="5" value="' + (st.auto.cooldownMin === undefined ? 10 : st.auto.cooldownMin) + '"><span>分</span></label>' +
      '<span class="bot-auto-desc"><b id="bot-auto-cfg"></b>超卖反弹 / 突破确认 / 主动买盘 → 自动买入；破位下行 / 多头拥挤 → 自动卖出；持仓遇反向信号自动离场。仅模拟盘。</span>' +
      '</div>' +
      '<div class="bot-act">' +
      '<button class="btn sm" id="bot-closeall-auto">全部平仓（自动盘）</button>' +
      '<button class="btn sm" id="bot-reset-auto">重置自动盘</button>' +
      '</div>' +
      '<div class="bot-kpi" id="bot-kpi-auto"></div>' +
      '<div class="bot-autostat" id="bot-autostat"></div>' +
      '<div class="bot-sec"><span class="bot-t">自动交易日志</span><span class="bot-n">最近 30 条 · 触发事件与自动开平仓</span></div>' +
      '<div class="bot-log" id="bot-log"></div>' +
      '<div class="bot-sec"><span class="bot-t">自动持仓</span><span class="bot-n" id="bot-posn-auto"></span></div>' +
      '<div class="bot-pos" id="bot-pos-auto"></div>' +
      '<div class="bot-sec"><span class="bot-t">平仓记录</span><span class="bot-n" id="bot-histn-auto"></span></div>' +
      '<div class="bot-hist" id="bot-hist-auto"></div>' +
      '</div>' +
      '</div>' +
      '<div class="bot-note">模拟盘：按秒级实时价成交，不涉及真实资金。手动交易与机器人交易上下分账、互不混算。' +
      '开仓优先按中央所选 A/B/C 方案的止损/目标距离成交（保持方案盈亏比），方向不符时按 ATR 1.2 / 2.4 兜底。' +
      '现货口径无杠杆、无资金费；永续口径含杠杆、保证金、强平价与资金费（按当前费率估算，会变动）。' +
      '手续费按单边 ' + (TAKER * 100).toFixed(3) + '% 估算。本页不构成投资建议。</div>';

    $$('#bot-mode button').forEach(function (b) { b.addEventListener('click', function () { st.mode = b.dataset.v; save(); syncControls(); render(); }); });
    $('#bot-amt').addEventListener('input', function () { var v = parseFloat(this.value); if (isFinite(v) && v > 0) { st.amount = v; save(); } });
    $('#bot-lev').addEventListener('input', function () { var v = parseFloat(this.value); if (isFinite(v) && v >= 1) { st.lev = Math.min(125, v); save(); } });
    $('#bot-auto').addEventListener('change', function () { st.autoSLTP = this.checked; save(); });
    $('#bot-buy').addEventListener('click', function () { if (open('long')) render(); });
    $('#bot-sell').addEventListener('click', function () { if (open('short')) render(); });
    $('#bot-closeall').addEventListener('click', function () { closeAll('manual'); render(); });
    $('#bot-reset').addEventListener('click', function () { reset('manual'); render(); });
    $('#bot-closeall-auto').addEventListener('click', function () { closeAll('auto'); render(); });
    $('#bot-reset-auto').addEventListener('click', function () { reset('auto'); render(); });
    $('#bot-auto-sw').addEventListener('click', function () { autoToggle(); render(); });
    $('#bot-auto-cd').addEventListener('input', function () { var v = parseFloat(this.value); if (isFinite(v) && v >= 0) { st.auto.cooldownMin = v; save(); } });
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
    syncControls();
    var cfg = $('#bot-auto-cfg');
    if (cfg) cfg.textContent = '每笔 ' + fUSD(Math.max(10, +st.amount || 100)) + (st.mode === 'perp' ? ' · ' + Math.max(1, Math.min(125, +st.lev || 10)) + '× 永续' : ' 现货') + '；';
    var bp = $('#bot-pair');
    if (bp) bp.innerHTML = s.pair + '/USDT · 现价 <b class="mono">' + (px ? fp(px) : '—') + '</b>' + (s.qAt ? ' · ' + s.qAt : '');

    var manPos = st.positions.filter(function (p) { return !p.auto; });
    var manHist = st.history.filter(function (h) { return !h.auto; });
    var autoPos = st.positions.filter(function (p) { return !!p.auto; });
    var autoHist = st.history.filter(function (h) { return !!h.auto; });

    // —— 左列：手动盘 ——
    renderKpi($('#bot-kpi'), stat.man);
    $('#bot-posn').textContent = manPos.length ? manPos.length + ' 笔' : '';
    $('#bot-histn').textContent = manHist.length ? manHist.length + ' 笔' : '';
    renderPos($('#bot-pos'), manPos, '暂无手动持仓 · 点「买入」或「卖出」按实时价开仓', now);
    renderHist($('#bot-hist'), manHist, '手动盘暂无平仓记录');

    // —— 右列：机器人盘 ——
    var asw = $('#bot-auto-sw');
    if (asw) { asw.classList.toggle('on', st.auto.on); asw.textContent = st.auto.on ? '■ 自动交易：开' : '▶ 自动交易：关'; }
    renderKpi($('#bot-kpi-auto'), stat.auto);
    var ast = $('#bot-autostat');
    if (ast) {
      ast.innerHTML = stat.auto.cnt
        ? '机器人战绩：<b class="mono ' + cls(stat.auto.realized) + '">' + (stat.auto.realized >= 0 ? '+' : '−') + fUSD(Math.abs(stat.auto.realized)) + '</b> · ' + stat.auto.cnt + ' 笔已平 · 胜率 <b class="mono">' + stat.auto.winRate.toFixed(0) + '%</b>（' + stat.auto.wins + ' 胜 / ' + (stat.auto.cnt - stat.auto.wins) + ' 负）· 不含手动交易'
        : '机器人尚无平仓记录 · 开启自动交易后由触发信号开平仓，用于检验机器人水平';
    }
    var lg = $('#bot-log');
    if (lg) {
      lg.innerHTML = st.auto.log.length
        ? st.auto.log.map(function (e) { return '<div class="bl-row"><span class="bl-t">' + hmsOf(e.t) + '</span><span class="bl-m ' + (e.c || '') + '">' + CH.esc(e.m) + '</span></div>'; }).join('')
        : '<div class="bl-row"><span class="bl-t">--:--:--</span><span class="bl-m">暂无事件 · 信号触发与自动开平仓都会记录在这里</span></div>';
    }
    $('#bot-posn-auto').textContent = autoPos.length ? autoPos.length + ' 笔' : '';
    $('#bot-histn-auto').textContent = autoHist.length ? autoHist.length + ' 笔' : '';
    renderPos($('#bot-pos-auto'), autoPos, '暂无自动持仓 · 开启自动交易后由触发信号自动开仓', now);
    renderHist($('#bot-hist-auto'), autoHist, '机器人盘暂无平仓记录');
  }

  /* ---------- 分盘渲染子块 ---------- */
  function renderKpi(el, k) {
    if (!el) return;
    var total = k.openPnl + k.realized;
    function kpi(l, v, c, sub) { return '<div><span class="l">' + l + '</span><b class="mono ' + (c || '') + '">' + v + '</b>' + (sub ? '<span class="s">' + sub + '</span>' : '') + '</div>'; }
    el.innerHTML =
      kpi('浮动盈亏', (k.openCnt ? (k.openPnl >= 0 ? '+' : '−') + fUSD(Math.abs(k.openPnl)) : '—'), k.openCnt ? cls(k.openPnl) : '', k.openCnt + ' 笔持仓') +
      kpi('已实现盈亏', (k.cnt ? (k.realized >= 0 ? '+' : '−') + fUSD(Math.abs(k.realized)) : '—'), k.cnt ? cls(k.realized) : '', k.cnt + ' 笔已平') +
      kpi('胜率', k.winRate === null ? '—' : k.winRate.toFixed(0) + '%', k.winRate === null ? '' : (k.winRate >= 50 ? 'up' : 'down'), k.cnt ? k.wins + ' 胜 / ' + (k.cnt - k.wins) + ' 负' : '') +
      kpi('合计', (k.cnt + k.openCnt ? (total >= 0 ? '+' : '−') + fUSD(Math.abs(total)) : '—'), k.cnt + k.openCnt ? cls(total) : '', '浮动 + 已实现');
  }

  function renderPos(el, list, emptyTxt, now) {
    if (!el) return;
    if (!list.length) { el.innerHTML = '<div class="bot-empty">' + emptyTxt + '</div>'; return; }
    el.innerHTML = list.map(function (p) {
      var cur = priceOf(p.pair), n = netPnl(p, cur, now);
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
        '<b>' + p.pair + '</b><i>' + (perp ? '永续 ' + p.lev + '×' : '现货') + (p.auto ? ' · 信号「' + (p.sig || '') + '」' : '') + (p.plan ? ' · ' + p.plan : '') + '</i></div>' +
        '<div class="b-cell"><span class="l">入场 → 现价</span><b class="mono">' + fp(p.entry) + ' → ' + (cur ? fp(cur) : '—') + '</b></div>' +
        '<div class="b-cell"><span class="l">数量 / 名义</span><b class="mono">' + p.qty.toFixed(p.qty >= 1 ? 4 : 6) + ' · ' + fUSD(p.notional) + '</b></div>' +
        '<div class="b-cell"><span class="l">止损 / 止盈' + (perp ? ' / 强平' : '') + '</span><b class="mono">' + (p.stop === null ? '未设' : fp(p.stop)) + ' / ' + (p.target === null ? '未设' : fp(p.target)) + (perp ? ' / ' + liqTxt : '') + '</b></div>' +
        '<div class="b-cell"><span class="l">浮动盈亏</span><b class="mono ' + (n === null ? '' : cls(n)) + '">' + (n === null ? '—' : (n >= 0 ? '+' : '−') + fUSD(Math.abs(n))) + (roi === null ? '' : ' · ' + pct(roi, 1)) + '</b></div>' +
        '<div class="b-cell"><span class="l">持仓时长</span><b class="mono">' + holdStr(now - p.openAt) + '</b></div>' +
        (prog === null ? '' : '<div class="b-prog"><span style="width:' + prog.toFixed(1) + '%"></span><em class="mono">止损</em><em class="mono">止盈</em></div>') +
        '<button class="btn sm b-close" data-close="' + p.id + '">平仓</button>' +
        '</div>';
    }).join('');
    $$('#' + el.id + ' .b-close').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = st.positions.filter(function (x) { return x.id === b.dataset.close; })[0];
        if (p) { close(p, 'manual'); render(); }
      });
    });
  }

  function renderHist(el, list, emptyTxt) {
    if (!el) return;
    if (!list.length) { el.innerHTML = '<div class="bot-empty">' + emptyTxt + '</div>'; return; }
    el.innerHTML = list.slice(0, 20).map(function (h) {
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
    hasPair: function (pair) { return st.positions.some(function (p) { return p.pair === pair; }); },
    planLevels: planLevels,
    netPnl: netPnl,
    save: save,
    autoToggle: autoToggle,
    autoTick: autoTick
  };
})(APP);
