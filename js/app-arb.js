/* ------------------------------------------------------------------
   应用 · 套利监控与套利模拟盘（第三本账，与手动盘/机器人盘完全独立）
   - 监控：资金费率与年化、期现基差与回本天数、多所现货盘口与跨所净价差
   - 模拟：买现货 + 空等额永续（正资金费口径），双腿同时成交；
     每 8h 按真实当期费率累计资金费，平仓扣双边手续费、滑点与可选提币费，
     净收益拆分为现货腿 / 永续腿 / 资金费 / 手续费 / 滑点 / 提币费
   - 纯只读公开行情 + 本地模拟，不涉及真实资金、不连接交易所下单
------------------------------------------------------------------- */
var APP = window.APP || {};
(function (A) {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var KEY = 'crypto-desk-arb-v1';

  var st = {
    cfg: {
      taker: 0.0005,       // 单边 taker 手续费假设 0.05%
      slip: 0.0002,        // 单边滑点假设 0.02%
      withdrawUsd: 9,      // 跨所提币费估算（BTC 约 0.0002 BTC）
      size: 100,           // 模拟保证金（与机器人盘 100U 对齐）
      lev: 10,             // 永续杠杆
      holdDays: 7,         // 净 Carry 年化估算的持仓周期
      carryMin: 15,        // 机会阈值：净 Carry 年化 %
      spreadMin: 0.15,     // 机会阈值：跨所净价差 %
      stress: false        // 压力测试：后续资金费按负值结算
    },
    snap: null,            // 最新套利快照（不持久化）
    fundingHist: null,     // 当前交易对近 24 期真实资金费率历史（不持久化）
    contracts: null,       // Gate 全所永续合约费率/标记价快照（不持久化）
    positions: [], history: [], log: [], seq: 1
  };

  function load() {
    try {
      var raw = localStorage.getItem(KEY); if (!raw) return;
      var o = JSON.parse(raw);
      if (!o || typeof o !== 'object') return;
      if (o.cfg && typeof o.cfg === 'object') Object.assign(st.cfg, o.cfg);
      ['positions', 'history', 'log', 'seq'].forEach(function (k) { if (o[k] !== undefined) st[k] = o[k]; });
      if (!Array.isArray(st.positions)) st.positions = [];
      if (!Array.isArray(st.history)) st.history = [];
      if (!Array.isArray(st.log)) st.log = [];
    } catch (e) { /* 解析失败用默认配置 */ }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} }
  function C() { return A.Crypto; }
  function D() { return window.CRYPTO; }
  function fp(p) { return C() ? C().fp(p) : '—'; }
  function fUSD(v) { return C() ? C().fUSD(v) : '—'; }
  function pct(x, d) { return C() ? C().pct(x, d === undefined ? 3 : d) : '—'; }
  function cls(x) { return x > 0 ? 'up' : x < 0 ? 'down' : 'neu'; }
  function hm(ms) { return D() ? D().hm(ms) : '--:--:--'; }
  function esc(s) { return A.CH && A.CH.esc ? A.CH.esc(String(s)) : String(s).replace(/[<>&"]/g, function (c) { return ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]; }); }
  function pair() { return C() && C().S ? C().S.pair : 'BTC'; }
  function pushLog(m, c) {
    st.log.unshift({ t: Date.now(), m: m, c: c || '' });
    if (st.log.length > 40) st.log.length = 40;
  }

  /* ---------- 指标计算（全部来自实时快照，缺数据返回 null） ---------- */
  function metrics(snap) {
    var cfg = st.cfg;
    if (!snap) return null;
    var spot = snap.spot || {}, perp = snap.perp || {};
    var f = isFinite(perp.funding) ? perp.funding : null;
    var fundingAnn = f === null ? null : f * 3 * 365 * 100;
    var spotRef = snap.buy ? snap.buy.p : null;
    var basis = isFinite(perp.mark) && spotRef ? (perp.mark - spotRef) / spotRef * 100 : null;
    // 一轮完整套利：现货开/平 + 永续开/平 = 4 笔 taker + 4 笔滑点
    var roundPct = (4 * cfg.taker + 4 * cfg.slip) * 100;
    var effFundingAnn = st.cfg.stress && fundingAnn !== null ? -Math.abs(fundingAnn) : fundingAnn;
    var netCarryAnn = effFundingAnn === null ? null : effFundingAnn - roundPct * 365 / Math.max(1, cfg.holdDays);
    var dailyFunding = effFundingAnn === null || effFundingAnn <= 0 ? 0 : effFundingAnn / 365;
    var breakevenDays = dailyFunding > 0 ? roundPct / dailyFunding : null;
    // 跨所：最优买 ask → 最优卖 bid，扣双边 taker + 滑点 + 提币费估算
    var withdrawPct = snap.buy && spotRef ? cfg.withdrawUsd / spotRef * 100 : 0;
    var crossCostPct = (2 * cfg.taker + 2 * cfg.slip) * 100 + (withdrawPct || 0);
    var crossNetPct = snap.grossPct === null || snap.grossPct === undefined ? null : snap.grossPct - crossCostPct;
    return {
      funding: f, fundingAnn: fundingAnn, effFundingAnn: effFundingAnn,
      basis: basis, roundPct: roundPct, netCarryAnn: netCarryAnn, breakevenDays: breakevenDays,
      grossSpread: snap.grossPct, crossCostPct: crossCostPct, crossNetPct: crossNetPct,
      carryGrade: netCarryAnn === null ? 'none' : netCarryAnn >= cfg.carryMin ? 'good' : netCarryAnn >= 5 ? 'watch' : 'none',
      spreadGrade: crossNetPct === null ? 'none' : crossNetPct >= cfg.spreadMin ? 'good' : crossNetPct >= 0.05 ? 'watch' : 'none'
    };
  }

  /* ---------- 按真实资金费率历史补记每期结算 ---------- */
  function settleFunding() {
    if (!st.positions.length || !D() || !D().fundingHistory) return Promise.resolve(0);
    var jobs = st.positions.map(function (p) {
      return D().fundingHistory(p.pair, 24).then(function (r) {
        if (!r || !r.ok || !Array.isArray(r.data)) return 0;
        var n = 0;
        r.data.slice().sort(function (a, b) { return a.t - b.t; }).forEach(function (x) {
          if (!x || !isFinite(x.r) || x.t <= p.fundingAt || x.t > Date.now()) return;
          var rate = st.cfg.stress ? -Math.abs(x.r) : x.r;
          var usd = rate * p.notional;
          p.fundingAcc += usd;
          p.feeLog.push({ t: x.t, r: rate, usd: usd });
          p.fundingAt = x.t;
          n++;
        });
        return n;
      }).catch(function () { return 0; });
    });
    return Promise.all(jobs).then(function (arr) {
      var total = arr.reduce(function (a, b) { return a + b; }, 0);
      if (total) { pushLog('按真实费率补记 ' + total + ' 次资金费结算', 'sys'); save(); }
      return total;
    });
  }

  /* ---------- 刷新快照（盘口 + 费率历史 + 全所合约扫描） ---------- */
  function loadHist() {
    if (!D() || !D().fundingHistory) return Promise.resolve(null);
    return D().fundingHistory(pair(), 24).then(function (r) {
      if (r && r.ok && Array.isArray(r.data)) st.fundingHist = { pair: pair(), data: r.data.slice(-24), src: r.src, at: r.at || Date.now() };
      return st.fundingHist;
    }).catch(function () { return st.fundingHist; });
  }
  function loadContracts() {
    if (!D() || !D().arbContracts) return Promise.resolve(null);
    return D().arbContracts().then(function (o) { if (o) st.contracts = o; return st.contracts; }).catch(function () { return st.contracts; });
  }
  function refresh() {
    if (!D() || !D().arbSnapshot) return Promise.resolve(null);
    return Promise.all([D().arbSnapshot(pair()), loadHist(), loadContracts()]).then(function (rs) {
      st.snap = rs[0];
      return settleFunding().then(function () { render(); return st.snap; });
    });
  }

  /* ---------- 开 / 平仓（双腿同时成交的模拟假设） ---------- */
  function open() {
    var snap = st.snap;
    if (!snap || !snap.perp || !isFinite(snap.perp.funding)) { if (A.toast) A.toast('<div class="ti" style="color:var(--amber)">!</div><div><b>无法开仓</b><span>未取得实时盘口与资金费率</span></div>', '', 3200); return null; }
    if (snap.perp.funding <= 0) { if (A.toast) A.toast('<div class="ti" style="color:var(--amber)">!</div><div><b>当前费率为负</b><span>买现空期需支付资金费，暂不模拟开仓</span></div>', '', 3200); return null; }
    if (!snap.buy || !isFinite(snap.perp.mark)) { if (A.toast) A.toast('<div class="ti" style="color:var(--amber)">!</div><div><b>无法开仓</b><span>盘口或永续标记价缺失</span></div>', '', 3200); return null; }
    var cfg = st.cfg, spotAsk = snap.buy.p, perpMark = snap.perp.mark;
    // 优先与永续同所的现货买价，避免跨所提币；同所无报价则用最优 ask 并计入提币费
    var same = snap.spot && snap.spot[String(snap.perp.n || '').replace('永续', '')];
    var spotSrc = same && isFinite(same.ask) ? String(snap.perp.n).replace('永续', '') : snap.buy.n;
    if (same && isFinite(same.ask)) spotAsk = same.ask;
    var notional = Math.max(10, +cfg.size || 100) * Math.max(1, Math.min(125, +cfg.lev || 10));
    var qty = notional / spotAsk;
    var pos = {
      id: 'a' + (st.seq++), pair: snap.pair, spotSrc: spotSrc, perpSrc: snap.perp.n,
      openSpot: spotAsk, openPerp: perpMark, qty: qty, notional: notional,
      margin: Math.max(10, +cfg.size || 100), lev: Math.max(1, Math.min(125, +cfg.lev || 10)),
      basis: (perpMark - spotAsk) / spotAsk * 100, fundingAt: Date.now(),
      fundingAcc: 0, feeLog: [], openAt: Date.now(), openFunding: snap.perp.funding
    };
    st.positions.push(pos);
    pushLog('开仓 ' + pos.pair + '：买现货 ' + spotSrc + ' @ ' + fp(spotAsk) + ' + 空永续 ' + pos.perpSrc + ' @ ' + fp(perpMark) + '（名义 ' + fUSD(notional) + ' · 费率 ' + pct(pos.openFunding * 100, 4) + '/8h）', 'up');
    save(); render();
    if (A.toast) A.toast('<div class="ti" style="color:var(--cyan)">⇄</div><div><b>套利模拟开仓 ' + pos.pair + '</b><span>买现货 @ ' + fp(spotAsk) + ' + 空永续 @ ' + fp(perpMark) + ' · 名义 ' + fUSD(notional) + ' · 按真实费率每 8h 结算</span></div>', '', 3600);
    return pos;
  }

  function close(id) {
    var p = st.positions.filter(function (x) { return x.id === id; })[0];
    if (!p) return null;
    var snap = st.snap;
    if (!snap || !snap.perp || !isFinite(snap.perp.mark)) { if (A.toast) A.toast('<div class="ti" style="color:var(--amber)">!</div><div><b>无法平仓</b><span>未取得实时盘口</span></div>', '', 3200); return null; }
    // 平现货用对应所 bid，平永续用当前标记价
    var s = snap.spot && snap.spot[p.spotSrc];
    var spotBid = s && isFinite(s.bid) ? s.bid : (snap.sell ? snap.sell.p : null);
    if (!spotBid) return null;
    var closePerp = snap.perp.mark, cfg = st.cfg;
    var legSpot = (spotBid - p.openSpot) * p.qty;
    var legPerp = (p.openPerp - closePerp) * p.qty;
    var fee = 4 * cfg.taker * p.notional;
    var slip = 4 * cfg.slip * p.notional;
    var crossLeg = p.spotSrc !== String(p.perpSrc || '').replace('永续', '') ? cfg.withdrawUsd : 0;
    var fund = p.fundingAcc;
    var net = legSpot + legPerp + fund - fee - slip - crossLeg;
    var capital = p.notional + p.margin;
    var holdH = Math.max(1 / 3600e3, (Date.now() - p.openAt) / 3600e3);
    var rec = {
      id: p.id, pair: p.pair, spotSrc: p.spotSrc, perpSrc: p.perpSrc,
      openSpot: p.openSpot, closeSpot: spotBid, openPerp: p.openPerp, closePerp: closePerp,
      qty: p.qty, notional: p.notional, margin: p.margin, lev: p.lev, basis: p.basis,
      legSpot: legSpot, legPerp: legPerp, fund: fund, fee: fee, slip: slip, withdraw: crossLeg,
      pnl: net, roi: capital ? net / capital * 100 : null, ann: capital ? net / capital * 100 * 365 / holdH : null,
      feeLog: p.feeLog, openAt: p.openAt, closeAt: Date.now(), holdH: holdH, openFunding: p.openFunding
    };
    st.positions = st.positions.filter(function (x) { return x.id !== id; });
    st.history.unshift(rec);
    if (st.history.length > 60) st.history.length = 60;
    pushLog('平仓 ' + p.pair + '：净收益 ' + (net >= 0 ? '+' : '−') + fUSD(Math.abs(net)) + '（现货 ' + (legSpot >= 0 ? '+' : '−') + fUSD(Math.abs(legSpot)) + ' · 永续 ' + (legPerp >= 0 ? '+' : '−') + fUSD(Math.abs(legPerp)) + ' · 资金费 ' + (fund >= 0 ? '+' : '−') + fUSD(Math.abs(fund)) + '）', cls(net));
    save(); render();
    if (A.toast) A.toast('<div class="ti" style="color:' + (net >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (net >= 0 ? '✓' : '✕') + '</div><div><b>套利模拟已平仓 ' + p.pair + '</b><span>净收益 ' + (net >= 0 ? '+' : '−') + fUSD(Math.abs(net)) + ' · 年化 ' + pct(rec.ann, 1) + ' · 明细见平仓记录</span></div>', '', 4200);
    return rec;
  }
  function closeAll() { st.positions.slice().forEach(function (p) { close(p.id); }); }
  function reset() {
    st.positions = []; st.history = []; st.log = []; st.seq = 1;
    pushLog('套利模拟盘已重置（持仓、记录与日志清空）', 'sys');
    save(); render();
  }

  /* ---------- 渲染 ---------- */
  function gradeTag(g, txt) {
    return g === 'good' ? '<span class="arb-tag good">▲ ' + txt + '</span>' : g === 'watch' ? '<span class="arb-tag watch">● ' + txt + '</span>' : '<span class="arb-tag">○ ' + txt + '</span>';
  }
  function card(title, val, sub, grade, tip) {
    return '<div class="arb-mcard ' + (grade || '') + '"><div class="am-h"><span>' + title + '</span>' + gradeTag(grade, grade === 'good' ? '达阈值' : grade === 'watch' ? '可关注' : '无优势') + '</div>' +
      '<div class="am-v mono">' + val + '</div><div class="am-s">' + sub + '</div>' +
      '<div class="am-t">' + tip + '</div></div>';
  }
  function renderMonitor(m, snap) {
    var el = $('#arb-monitor'); if (!el) return;
    if (!m) { el.innerHTML = '<div class="arb-mcard"><div class="am-h"><span>等待实时数据</span></div><div class="am-v mono">—</div><div class="am-s">正在获取多所盘口与资金费率…</div></div>'; return; }
    var fr = snap.perp && snap.perp.funding !== null && snap.perp.funding !== undefined ? '每 8h ' + pct(m.funding * 100, 4) + ' · 年化 ' + m.fundingAnn.toFixed(2) + '%' : '—';
    var carryVal = m.netCarryAnn === null ? '—' : (m.netCarryAnn >= 0 ? '+' : '') + m.netCarryAnn.toFixed(2) + '%';
    var carrySub = m.breakevenDays === null ? '无正费率，无法回本' : '按 ' + st.cfg.holdDays + ' 天持仓估算 · 回本约 ' + m.breakevenDays.toFixed(1) + ' 天';
    var crossVal = m.crossNetPct === null ? '—' : (m.crossNetPct >= 0 ? '+' : '') + m.crossNetPct.toFixed(3) + '%';
    var crossSub = snap.buy && snap.sell ? snap.buy.n + ' 买 → ' + snap.sell.n + ' 卖 · 毛 ' + (m.grossSpread === null ? '—' : m.grossSpread.toFixed(3) + '%') : '暂无跨所盘口';
    el.innerHTML =
      card('资金费率 · 永续', fr, snap.perp ? snap.perp.n + (snap.perp.nextFunding ? ' · 下次结算 ' + hm(snap.perp.nextFunding) : '') : '未取得永续数据', m.fundingAnn !== null && m.fundingAnn >= st.cfg.carryMin ? 'good' : 'none', '正费率 = 多头付空头；买现货 + 空永续收取资金费') +
      card('期现基差 · 净 Carry', '基差 ' + (m.basis === null ? '—' : (m.basis >= 0 ? '+' : '') + m.basis.toFixed(3) + '%') + ' · 净年化 ' + carryVal, carrySub, m.carryGrade, '净 Carry = 费率年化 − 双边成本按 ' + st.cfg.holdDays + ' 天摊销；期货升水有利') +
      card('跨所价差 · 净收益', crossVal, crossSub, m.spreadGrade, '已扣双边 taker + 滑点 + 提币费估算 $' + st.cfg.withdrawUsd + '；门槛 ' + st.cfg.spreadMin + '%');
  }
  function renderDetail(m, snap) {
    var el = $('#arb-detail'); if (!el) return;
    var asof = $('#arb-asof'); if (asof) asof.textContent = snap ? snap.pair + '/USDT · ' + hm(snap.at) + ' UTC+8' : '—';
    var rows = '';
    Object.keys(snap && snap.spot ? snap.spot : {}).sort().forEach(function (n) {
      var q = snap.spot[n];
      rows += '<div class="arb-ex"><b>' + esc(n) + '</b><span class="mono">买一 ' + fp(q.bid) + '</span><span class="mono">卖一 ' + fp(q.ask) + '</span><span class="mono">价差 ' + (q.ask - q.bid).toFixed(1) + '</span></div>';
    });
    var cost = m ? '4×taker ' + (4 * st.cfg.taker * 100).toFixed(2) + '% + 4×滑点 ' + (4 * st.cfg.slip * 100).toFixed(2) + '% = ' + m.roundPct.toFixed(2) + '%' : '—';
    var breakEven = m && m.breakevenDays !== null ? m.breakevenDays.toFixed(1) + ' 天' : '不可回本';
    el.innerHTML =
      '<div class="arb-sec"><span class="arb-t">多所现货盘口（卖一 / 买一）</span><span class="arb-n">公开只读 · 秒级/30 秒刷新</span></div>' +
      '<div class="arb-exlist">' + (rows || '<div class="arb-empty">暂无盘口数据</div>') + '</div>' +
      '<div class="arb-sec"><span class="arb-t">净 Carry 成本拆解 · 买现货 + 空永续</span></div>' +
      '<div class="arb-kv">' +
      '<div><span>现货参考价</span><b class="mono">' + (snap && snap.buy ? fp(snap.buy.p) + ' · ' + esc(snap.buy.n) : '—') + '</b></div>' +
      '<div><span>永续标记价</span><b class="mono">' + (snap && snap.perp && isFinite(snap.perp.mark) ? fp(snap.perp.mark) + ' · ' + esc(snap.perp.n) : '—') + '</b></div>' +
      '<div><span>当期资金费率</span><b class="mono ' + (m && m.funding !== null ? cls(m.funding) : '') + '">' + (m && m.funding !== null ? pct(m.funding * 100, 4) + ' / 8h（年化 ' + m.fundingAnn.toFixed(2) + '%）' : '—') + '</b></div>' +
      '<div><span>期现基差</span><b class="mono">' + (m && m.basis !== null ? (m.basis >= 0 ? '+' : '') + m.basis.toFixed(3) + '%' : '—') + '</b></div>' +
      '<div><span>一轮开平成本</span><b class="mono">' + cost + '</b></div>' +
      '<div><span>净 Carry 年化 / 回本</span><b class="mono ' + (m && m.netCarryAnn !== null ? cls(m.netCarryAnn) : '') + '">' + (m && m.netCarryAnn !== null ? (m.netCarryAnn >= 0 ? '+' : '') + m.netCarryAnn.toFixed(2) + '% / ' + breakEven : '—') + '</b></div>' +
      '<div><span>跨所毛价差 / 净价差</span><b class="mono ' + (m && m.crossNetPct !== null ? cls(m.crossNetPct) : '') + '">' + (m && m.grossSpread !== null ? m.grossSpread.toFixed(3) + '% / ' + (m.crossNetPct >= 0 ? '+' : '') + m.crossNetPct.toFixed(3) + '%' : '—') + '</b></div>' +
      '<div><span>跨所成本</span><b class="mono">' + (m ? (2 * st.cfg.taker * 100).toFixed(2) + '% taker + ' + (2 * st.cfg.slip * 100).toFixed(2) + '% 滑点 + $' + st.cfg.withdrawUsd : '—') + '</b></div>' +
      '</div>' +
      '<div class="arb-rule">告警阈值：净 Carry 年化 ≥ ' + st.cfg.carryMin + '% 或跨所净价差 ≥ ' + st.cfg.spreadMin + '% 标记为「达阈值」；仅为机会筛选，不代表扣完执行风险后仍有利润。</div>';
  }
  function renderSim(m) {
    var el = $('#arb-sim'); if (!el) return;
    var cfg = st.cfg;
    var total = st.history.reduce(function (s, h) { return s + (isFinite(h.pnl) ? h.pnl : 0); }, 0);
    var openFund = st.positions.reduce(function (s, p) { return s + p.fundingAcc; }, 0);
    var bal = $('#arb-sim-balance');
    if (bal) bal.textContent = '已实现 ' + (total >= 0 ? '+' : '−') + fUSD(Math.abs(total)) + ' · ' + st.history.length + ' 笔已平';
    var cfgRow = '<div class="arb-cfg">' +
      '<label>保证金 <span>$</span><input id="arb-size" type="number" min="10" step="10" value="' + cfg.size + '"></label>' +
      '<label>永续杠杆 <input id="arb-lev" type="number" min="1" max="125" step="1" value="' + cfg.lev + '"><span>×</span></label>' +
      '<label>taker <input id="arb-taker" type="number" min="0" max="1" step="0.01" value="' + (cfg.taker * 100).toFixed(2) + '"><span>%</span></label>' +
      '<label>提币费 <span>$</span><input id="arb-wd" type="number" min="0" step="1" value="' + cfg.withdrawUsd + '"></label>' +
      '<label class="arb-chk"><input id="arb-stress" type="checkbox"' + (cfg.stress ? ' checked' : '') + '>费率反转压测</label>' +
      '</div>' +
      '<div class="arb-act">' +
      '<button class="btn bot-buy" id="arb-open">⇄ 模拟开仓（买现 + 空期）</button>' +
      '<button class="btn sm" id="arb-closeall">全部平仓</button>' +
      '<button class="btn sm" id="arb-reset">重置套利盘</button>' +
      '</div>';
    var posHtml = st.positions.length ? st.positions.map(function (p) {
      var cur = st.snap && st.snap.perp ? st.snap.perp.mark : null;
      var u = cur ? (p.openPerp - cur) * p.qty + p.fundingAcc : null;
      return '<div class="arb-pos"><div class="ap-h"><b>' + esc(p.pair) + ' · 买现 ' + esc(p.spotSrc) + ' / 空期 ' + esc(p.perpSrc) + '</b><button class="btn sm" data-aclose="' + p.id + '">平仓</button></div>' +
        '<div class="ap-g"><span>现货买 ' + fp(p.openSpot) + '</span><span>永续空 ' + fp(p.openPerp) + '</span><span>名义 ' + fUSD(p.notional) + ' · ' + p.lev + '×</span><span>基差 ' + (p.basis >= 0 ? '+' : '') + p.basis.toFixed(3) + '%</span></div>' +
        '<div class="ap-g"><span>累计资金费 <b class="mono ' + cls(p.fundingAcc) + '">' + (p.fundingAcc >= 0 ? '+' : '−') + fUSD(Math.abs(p.fundingAcc)) + '</b>（' + p.feeLog.length + ' 次结算）</span>' +
        '<span>浮盈估算 <b class="mono ' + (u === null ? '' : cls(u)) + '">' + (u === null ? '—' : (u >= 0 ? '+' : '−') + fUSD(Math.abs(u))) + '</b></span></div></div>';
    }).join('') : '<div class="arb-empty">暂无套利持仓 · 正资金费时点「模拟开仓」建立双腿模拟头寸</div>';
    var histHtml = st.history.length ? st.history.slice(0, 12).map(function (h) {
      return '<div class="arb-hrow"><span class="mono b-side ' + cls(h.pnl) + '">' + (h.pnl >= 0 ? '+' : '−') + fUSD(Math.abs(h.pnl)) + '</span>' +
        '<b>' + esc(h.pair) + '</b><span class="mono">' + h.roi.toFixed(2) + '% / 年化 ' + pct(h.ann, 1) + '</span>' +
        '<span class="mono b-time">' + hm(h.closeAt) + ' · ' + h.feeLog.length + ' 次费率</span>' +
        '<div class="ah-d">现货 ' + (h.legSpot >= 0 ? '+' : '−') + fUSD(Math.abs(h.legSpot)) + ' · 永续 ' + (h.legPerp >= 0 ? '+' : '−') + fUSD(Math.abs(h.legPerp)) + ' · 资金费 ' + (h.fund >= 0 ? '+' : '−') + fUSD(Math.abs(h.fund)) + ' · 手续费 −' + fUSD(h.fee) + ' · 滑点 −' + fUSD(h.slip) + (h.withdraw ? ' · 提币 −' + fUSD(h.withdraw) : '') + '</div></div>';
    }).join('') : '<div class="arb-empty">套利盘暂无平仓记录</div>';
    var logHtml = st.log.length ? st.log.slice(0, 12).map(function (e) { return '<div class="bl-row"><span class="bl-t">' + hm(e.t) + '</span><span class="bl-m ' + (e.c || '') + '">' + esc(e.m) + '</span></div>'; }).join('') : '<div class="arb-empty">暂无事件</div>';
    var snap = st.snap, quick = '';
    if (m) {
      var verdict = m.carryGrade === 'good' ? '净 Carry 已达 ' + cfg.carryMin + '% 阈值，可考虑模拟开仓'
        : m.carryGrade === 'watch' ? '净 Carry 已转正，但低于 ' + cfg.carryMin + '% 阈值，继续观察'
        : m.netCarryAnn === null ? '暂缺资金费率数据'
        : '净 Carry 为负或不足以覆盖开平成本，暂不具备套利优势';
      quick = '<div class="arb-sec"><span class="arb-t">机会速览 · 当前判定</span><span class="arb-n">' +
        (snap && snap.perp && snap.perp.nextFunding ? '下次结算 ' + hm(snap.perp.nextFunding) : '实时') + '</span></div>' +
        '<div class="arb-kv">' +
        '<div><span>费率年化</span><b class="mono ' + (m.fundingAnn !== null ? cls(m.fundingAnn) : '') + '">' + (m.fundingAnn !== null ? m.fundingAnn.toFixed(2) + '%' : '—') + '</b></div>' +
        '<div><span>回本天数</span><b class="mono">' + (m.breakevenDays !== null ? m.breakevenDays.toFixed(1) + ' 天' : '不可回本') + '</b></div>' +
        '</div><div class="arb-rule">' + verdict + '。一轮开平成本 ' + m.roundPct.toFixed(2) + '%，按 ' + cfg.holdDays + ' 天持仓摊销 ' + (m.roundPct * 365 / Math.max(1, cfg.holdDays)).toFixed(1) + '%/年。</div>';
    }
    el.innerHTML = cfgRow + cfgTip() +
      '<div class="arb-sec"><span class="arb-t">套利持仓（现货 + 永续双腿）</span><span class="arb-n">' + st.positions.length + ' 笔</span></div>' +
      '<div class="arb-poslist">' + posHtml + '</div>' + quick +
      '<div class="arb-sec"><span class="arb-t">平仓记录 · 收益拆解</span><span class="arb-n">' + st.history.length + ' 笔</span></div>' +
      '<div class="arb-hist">' + histHtml + '</div>' +
      '<div class="arb-sec"><span class="arb-t">资金费与交易日志</span><span class="arb-n">最近 12 条</span></div>' +
      '<div class="arb-log">' + logHtml + '</div>' +
      '<div class="bot-note">模拟盘：按公开盘口模拟双腿同时成交，每 8 小时按真实资金费率历史补记结算，不涉及真实资金、不连接交易所。' +
      '现货需全额资金、永续按保证金占用，ROI 按「现货名义 + 永续保证金」计算；不含交易所提现限额、深度冲击、断线腿差与强平风险。本页不构成投资建议。</div>';
    // 事件绑定
    function val(id, d) { var x = $('#' + id); if (!x) return d; var v = parseFloat(x.value); return isFinite(v) ? v : d; }
    function bind(id, fn) { var x = $('#' + id); if (x) x.addEventListener('change', function () { fn(); save(); render(); }); }
    bind('arb-size', function () { cfg.size = Math.max(10, val('arb-size', cfg.size)); });
    bind('arb-lev', function () { cfg.lev = Math.max(1, Math.min(125, val('arb-lev', cfg.lev))); });
    bind('arb-taker', function () { cfg.taker = Math.max(0, Math.min(0.01, val('arb-taker', cfg.taker * 100) / 100)); });
    bind('arb-wd', function () { cfg.withdrawUsd = Math.max(0, val('arb-wd', cfg.withdrawUsd)); });
    bind('arb-stress', function () { cfg.stress = !!$('#arb-stress').checked; pushLog(cfg.stress ? '已开启资金费反转压力测试' : '已关闭压力测试', 'sys'); });
    var b = $('#arb-open'); if (b) b.addEventListener('click', function () { open(); });
    var ca = $('#arb-closeall'); if (ca) ca.addEventListener('click', function () { closeAll(); });
    var rs = $('#arb-reset'); if (rs) rs.addEventListener('click', function () { reset(); });
    $$('#arb-sim .arb-pos [data-aclose]').forEach(function (x) { x.addEventListener('click', function () { close(x.dataset.aclose); }); });
  }
  function cfgTip() { return '<div class="arb-rule">单边 taker / 提币费 / 杠杆仅影响模拟核算；开启「费率反转压测」后，后续资金费按负费率结算以检验抗反转能力。</div>'; }

  /* ---------- 资金费率历史柱图 + 费率敏感度测算 ---------- */
  function renderHist() {
    var el = $('#arb-fh'); if (!el) return;
    var asof = $('#arb-fh-asof');
    var fh = st.fundingHist, data = fh && fh.pair === pair() && fh.data ? fh.data : [];
    if (asof) asof.textContent = data.length ? pair() + ' · 近 ' + data.length + ' 期 · ' + (fh.src || '公开行情') : '等待费率历史';
    var bars = '', stats = '<div class="arb-empty">暂无资金费率历史</div>', sens = '';
    if (data.length) {
      var vals = data.map(function (x) { return isFinite(x.r) ? x.r * 100 : 0; });
      var maxP = Math.max(0.0001, Math.max.apply(null, vals)), minN = Math.min(0, Math.min.apply(null, vals));
      var span = maxP - minN || 0.0001, base = maxP / span * 100;
      bars = '<div class="fh-zero" style="top:' + base.toFixed(2) + '%"></div><div class="fh-inner">' + vals.map(function (v) {
        var h = Math.max(1, Math.abs(v) / span * 100);
        var sty = v >= 0 ? 'bottom:' + (100 - base).toFixed(2) + '%;height:' + h.toFixed(2) + '%'
          : 'top:' + base.toFixed(2) + '%;height:' + h.toFixed(2) + '%';
        return '<div class="fh-col"><div class="fh-bar ' + (v >= 0 ? 'pos' : 'neg') + '" style="' + sty + '" title="' + pct(v, 4) + '"></div></div>';
      }).join('') + '</div>';
      var avg = vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
      var neg = vals.filter(function (v) { return v < 0; }).length;
      var cum = vals.reduce(function (a, b) { return a + b; }, 0);
      stats = '<div class="fh-stats">' +
        '<div><span>均值 / 8h</span><b class="mono ' + cls(avg) + '">' + pct(avg, 4) + '</b></div>' +
        '<div><span>最高 / 最低</span><b class="mono">' + pct(maxP, 4) + ' / ' + pct(minN, 4) + '</b></div>' +
        '<div><span>负费率期数</span><b class="mono ' + (neg ? 'down' : 'up') + '">' + neg + ' / ' + vals.length + '</b></div>' +
        '<div><span>区间累计</span><b class="mono ' + cls(cum) + '">' + pct(cum, 3) + '</b></div>' +
        '</div>';
      var m = metrics(st.snap), roundPct = m ? m.roundPct : (4 * st.cfg.taker + 4 * st.cfg.slip) * 100;
      var costAnn = roundPct * 365 / Math.max(1, st.cfg.holdDays);
      sens = '<div class="arb-sec"><span class="arb-t">费率敏感度 · 达到门槛所需费率</span><span class="arb-n">按 ' + st.cfg.holdDays + ' 天持仓 / 成本 ' + roundPct.toFixed(2) + '%</span></div>' +
        '<div class="arb-sens"><div class="sr hd"><span>费率 / 8h</span><span>年化</span><span>净 Carry</span><span>判定</span></div>' +
        [0.01, 0.015, 0.02, 0.03, 0.05].map(function (r) {
          var ann = r * 3 * 365, net = ann - costAnn;
          return '<div class="sr"><span class="mono">' + r.toFixed(3) + '%</span><span class="mono">' + ann.toFixed(1) + '%</span>' +
            '<span class="mono ' + cls(net) + '">' + (net >= 0 ? '+' : '') + net.toFixed(1) + '%</span>' +
            '<span class="mono ' + (net >= st.cfg.carryMin ? 'up' : net >= 5 ? 'neu' : 'down') + '">' + (net >= st.cfg.carryMin ? '达阈值' : net >= 5 ? '可关注' : '无优势') + '</span></div>';
        }).join('') + '</div>';
    }
    el.innerHTML = '<div class="fh-bars">' + (bars || '<div class="arb-empty" style="margin:auto">等待数据</div>') + '</div>' + stats + sens;
  }

  /* ---------- 全自选套利扫描：按净 Carry 排序，点击切换交易对 ---------- */
  function renderScan() {
    var el = $('#arb-scan'); if (!el) return;
    var asof = $('#arb-scan-asof');
    var list = D() && DATA && DATA.stocks ? DATA.stocks : [];
    var S = C() && C().S ? C().S : {};
    var m = metrics(st.snap), roundPct = m ? m.roundPct : (4 * st.cfg.taker + 4 * st.cfg.slip) * 100;
    var costAnn = roundPct * 365 / Math.max(1, st.cfg.holdDays);
    var rows = list.map(function (x) {
      var c = st.contracts && st.contracts[x.t];
      var spot = (S.quotes && S.quotes[x.t] && S.quotes[x.t].p) || x.p;
      var f = c && isFinite(c.funding) ? c.funding : null;
      var ann = f === null ? null : f * 3 * 365 * 100;
      var basis = c && isFinite(c.mark) && spot ? (c.mark - spot) / spot * 100 : null;
      var net = ann === null ? null : ann - costAnn;
      var grade = net === null ? 'none' : net >= st.cfg.carryMin ? 'good' : net >= 5 ? 'watch' : 'none';
      return { t: x.t, f: f, ann: ann, basis: basis, net: net, grade: grade };
    }).filter(function (r) { return r.ann !== null; }).sort(function (a, b) { return b.net - a.net; });
    if (asof) asof.textContent = st.contracts ? list.length + ' 个自选 · Gate 永续 · 按净 Carry 排序' : '等待合约费率';
    var html = '<div class="arb-scan-tbl"><div class="sr hd"><span>交易对</span><span>费率 / 8h</span><span>年化</span><span>基差</span><span>净 Carry</span><span>判定</span></div>' +
      (rows.length ? rows.map(function (r) {
        return '<div class="sr' + (r.t === pair() ? ' cur' : '') + '" data-arb-pair="' + esc(r.t) + '" title="点击切换到 ' + esc(r.t) + '">' +
          '<b>' + esc(r.t) + '</b>' +
          '<span class="mono ' + cls(r.f) + '">' + pct(r.f * 100, 4) + '</span>' +
          '<span class="mono">' + r.ann.toFixed(1) + '%</span>' +
          '<span class="mono">' + (r.basis === null ? '—' : (r.basis >= 0 ? '+' : '') + r.basis.toFixed(3) + '%') + '</span>' +
          '<span class="mono ' + cls(r.net) + '">' + (r.net >= 0 ? '+' : '') + r.net.toFixed(1) + '%</span>' +
          '<span><span class="arb-tag ' + r.grade + '">' + (r.grade === 'good' ? '达阈值' : r.grade === 'watch' ? '可关注' : '无优势') + '</span></span>' +
          '</div>';
      }).join('') : '<div class="arb-empty">暂无自选合约费率数据</div>') + '</div>' +
      '<div class="arb-rule">净 Carry = 费率年化 − 一轮开平成本按 ' + st.cfg.holdDays + ' 天摊销（当前 ' + costAnn.toFixed(1) + '%/年）；基差为永续标记价相对现货现价，正值（升水）有利。点击任一行切换监控与模拟盘交易对。</div>';
    el.innerHTML = html;
    $$('#arb-scan .sr[data-arb-pair]').forEach(function (row) {
      row.addEventListener('click', function () {
        var t = row.dataset.arbPair;
        if (t === pair()) return;
        if (C() && C().setPair) C().setPair(t);
        refresh();
      });
    });
  }

  function render() {
    if (!$('#arb-monitor')) return;
    var snap = st.snap, m = metrics(snap);
    renderMonitor(m, snap);
    renderDetail(m, snap);
    renderSim(m);
    renderHist();
    renderScan();
  }

  function tick() { return refresh(); }

  load();
  A.Arb = {
    state: st, metrics: metrics, refresh: refresh, tick: tick, render: render,
    open: open, close: close, closeAll: closeAll, reset: reset, settleFunding: settleFunding,
    save: save
  };
  setInterval(function () { if (document.hidden) return; if (A.state && A.state.view === 'arb') refresh(); }, 30000);
})(APP);
