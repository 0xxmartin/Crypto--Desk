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
    entry: null, stop: null, target: null, days: 1, sel: 'a',
    sig: '', manual: false   // sig = 交易对+周期+市场签名；manual = 用户手动改过价位
  };
  var setups = [], triggers = [];
  var trigSeen = {};   // 信号首次满足条件的时间与价格（同一次会话内保持）；切换交易对/周期时清空

  function cls(x) { return x > 0 ? 'up' : x < 0 ? 'down' : 'neu'; }
  function px() { var S = A.Crypto.S; return S.tk ? S.tk.p : (S.k && S.k.length ? S.k[S.k.length - 1].c : null); }
  function atr() { return A.Crypto.atr(A.Crypto.S.k, 14); }
  function fund() { var p = A.Crypto.S.pp; return p && p.funding !== null && p.funding !== undefined ? p.funding : null; }

  /* ---------- 短线指标（由当前周期 K 线推导） ---------- */
  function rsi(k, n) {
    if (!k || k.length < n + 1) return null;
    var g = 0, l = 0;
    for (var i = k.length - n; i < k.length; i++) { var d = k[i].c - k[i - 1].c; if (d >= 0) g += d; else l -= d; }
    if (g + l === 0) return 50;
    var rs = (g / n) / (l / n);
    return 100 - 100 / (1 + rs);
  }
  function ema(k, n) {
    if (!k || k.length < n) return null;
    var a = 2 / (n + 1), e = k[k.length - n].c;
    for (var i = k.length - n + 1; i < k.length; i++) e = k[i].c * a + e * (1 - a);
    return e;
  }
  // 当前周期每根 K 线的秒数，用于把 ATR 换算成预期持仓时长
  function tfSec() { var t = window.CRYPTO && CRYPTO.tfOf ? CRYPTO.tfOf(A.Crypto.S.tf) : null; return t && t.sec ? t.sec : 900; }

  /* ---------- 短期交易参考（多因子打分 → 偏向 + 建议价位 + 预期持仓） ---------- */
  var shortRef = null;
  function buildShort() {
    var S = A.Crypto.S, p = px(), a = atr(), k = S.k, tk = Object.assign({}, S.tk || {});
    var pn = (S.panic && S.panic.pair === S.pair) ? S.panic : {};
    // 数据兜底：K 线或 ticker 暂缺时，用云端 /api/live?t=panic 已取到的现价、ATR、24h 区间顶上，
    // 保证「短期交易参考」始终有实时读数，而不是空白或「未取得数据」
    var srcNote = '';
    if (!p && pn.price) { p = pn.price; srcNote = '云端汇总'; }
    if (!a && pn.atr && pn.atr.abs) {
      a = pn.atr.abs / Math.sqrt(Math.max(1, 86400 / tfSec())); // 日线 ATR 按 √时间折算到当前周期
      srcNote = srcNote || '云端日线 ATR 折算';
    }
    if (!tk.hi && pn.hi) tk.hi = pn.hi;
    if (!tk.lo && pn.lo) tk.lo = pn.lo;
    if (!p) { shortRef = null; return; }
    var haveK = !!(k && k.length >= 20);
    var r = haveK ? rsi(k, 14) : null, e9 = haveK ? ema(k, 9) : null, e21 = haveK ? ema(k, 21) : null;
    var f = fund();
    if (f === null && pn.funding && pn.funding.rate !== undefined) f = pn.funding.rate;
    var ls = S.ls && S.ls.length ? S.ls[S.ls.length - 1] : null;
    if (!ls && pn.ls) ls = { long: pn.ls.longPct != null ? pn.ls.longPct / 100 : null, ratio: pn.ls.ratio };
    var tkr = S.tkr && S.tkr.length ? S.tkr[S.tkr.length - 1] : null;
    if (!tkr && pn.taker) tkr = { ratio: pn.taker.ratio, buy: pn.taker.buy, sell: pn.taker.sell };
    var fng = S.fng && S.fng.length ? S.fng[0] : null;
    if (!fng && pn.fearGreed) fng = { v: pn.fearGreed.v, c: pn.fearGreed.cls };
    var hi = tk.hi, lo = tk.lo;
    // 区间位置：0=贴底 100=贴顶
    var rangePos = hi && lo && hi > lo ? Math.max(0, Math.min(100, (p - lo) / (hi - lo) * 100)) : null;

    // 每个因子：score 正=偏多 负=偏空，weight 权重，note 说明
    var F = [];
    function add(name, val, score, w, note) { F.push({ name: name, val: val, score: score, w: w, note: note }); }
    // 1) RSI：超卖偏多、超买偏空
    add('RSI(14)', r === null ? '—' : r.toFixed(1),
      r === null ? 0 : r <= 30 ? 1 : r >= 70 ? -1 : (r < 45 ? 0.3 : r > 55 ? -0.3 : 0), 1.2,
      r === null ? (haveK ? '数据不足' : 'K 线暂缺，等待补充') : r <= 30 ? '超卖，反弹概率上升' : r >= 70 ? '超买，回调风险上升' : r < 45 ? '偏弱' : r > 55 ? '偏强' : '中性');
    // 2) EMA9/21：短均线在长均线上方偏多
    add('EMA9/21', e9 && e21 ? (e9 > e21 ? '多头上穿' : '空头下穿') : '—',
      e9 && e21 ? (e9 > e21 ? 1 : -1) : 0, 1.3,
      e9 && e21 ? 'EMA9 ' + fp(e9) + ' ' + (e9 > e21 ? '>' : '<') + ' EMA21 ' + fp(e21) : (haveK ? '数据不足' : 'K 线暂缺，等待补充'));
    // 3) 24h 区间位置：贴底偏多（承接）、贴顶偏空（追高风险）
    add('24h 区间位置', rangePos === null ? '—' : rangePos.toFixed(0) + '%',
      rangePos === null ? 0 : rangePos <= 25 ? 0.8 : rangePos >= 75 ? -0.8 : 0, 1,
      rangePos === null ? '未取得 24h 区间' : rangePos <= 25 ? '贴近区间下沿，承接区' : rangePos >= 75 ? '贴近区间上沿，追高需谨慎' : '区间中部');
    // 4) 资金费率：正费率过高=多头拥挤（反向偏空）
    add('资金费率', f === null ? '—' : (f * 100).toFixed(4) + '%',
      f === null ? 0 : f >= 0.0005 ? -1 : f <= -0.0005 ? 1 : 0, 0.9,
      f === null ? '未取得费率' : f >= 0.0005 ? '多头付费过重，拥挤' : f <= -0.0005 ? '空头付费过重，拥挤' : '费率温和');
    // 5) 账户多空比：多头过度拥挤偏空
    add('账户多空比', ls && ls.long ? ls.ratio.toFixed(2) + '×' : '—',
      ls && ls.long ? (ls.long >= 0.65 ? -0.8 : ls.long <= 0.35 ? 0.8 : 0) : 0, 0.8,
      ls && ls.long ? '多头占 ' + (ls.long * 100).toFixed(1) + '%' : '未取得多空比');
    // 6) 主动买卖比：买盘主导偏多
    add('主动买卖比', tkr && tkr.ratio ? tkr.ratio.toFixed(2) + '×' : '—',
      tkr && tkr.ratio ? (tkr.ratio >= 1.15 ? 0.8 : tkr.ratio <= 0.87 ? -0.8 : 0) : 0, 0.9,
      tkr && tkr.ratio ? (tkr.ratio >= 1.15 ? '买盘主导' : tkr.ratio <= 0.87 ? '卖盘主导' : '买卖均衡') : '未取得主动买卖比');
    // 7) 情绪：极度恐惧偏多、极度贪婪偏空（反向）
    add('恐惧贪婪', fng ? fng.v + '/100' : '—',
      fng ? (fng.v <= 20 ? 0.7 : fng.v >= 80 ? -0.7 : 0) : 0, 0.6,
      fng ? A.Crypto.fngZh(fng.c) || '' : '未取得情绪读数');

    var wsum = 0, ssum = 0;
    F.forEach(function (x) { wsum += x.w; ssum += x.score * x.w; });
    var bias = wsum ? ssum / wsum : 0;   // -1 ~ +1
    var dir = bias > 0.18 ? 'long' : bias < -0.18 ? 'short' : 'flat';
    var long = dir !== 'short';
    // 建议价位：短线用更紧的 ATR 倍数（止损 0.8 / 目标 1.2、1.8），比中线方案更小
    var aUse = a || p * 0.006;
    var entry = p, stop = long ? p - aUse * 0.8 : p + aUse * 0.8, t1 = long ? p + aUse * 1.2 : p - aUse * 1.2, t2 = long ? p + aUse * 1.8 : p - aUse * 1.8;
    var rr = Math.abs(t2 - entry) / Math.abs(entry - stop);
    // 预期持仓：目标距离 ≈ 1.8 ATR，按 ATR/根 的推进速度估算
    var bars = 1.8 / 0.5, holdMin = Math.round(bars * tfSec() / 60);

    // 事实买入建议：完全由上面 7 个实时因子推导，写明「买 / 不买 / 等什么价位」
    var reasons = F.filter(function (x) { return x.score !== 0 && x.note && x.note !== '数据不足' && x.note !== 'K 线暂缺，等待补充'; })
      .sort(function (x, y) { return Math.abs(y.score * y.w) - Math.abs(x.score * x.w); })
      .slice(0, 3).map(function (x) { return x.name + ' ' + x.val + '（' + x.note + '）'; });
    var buyZone = lo ? Math.max(lo, p - aUse * 0.8) : p - aUse * 0.8;
    var breakZone = hi ? hi : p + aUse * 1.2;
    var advice;
    if (dir === 'long') {
      advice = {
        action: 'buy', cls: 'up', title: '事实建议：现价可尝试买入（短线）',
        line: '7 因子净评分 ' + (bias >= 0 ? '+' : '') + bias.toFixed(2) + '，偏多；按现价 ' + fp(entry) + ' 入场，止损 ' + fp(stop) + '，目标 ' + fp(t1) + ' / ' + fp(t2) + '（1:' + rr.toFixed(2) + '）。',
        cond: '执行前提：价格不跌破 ' + fp(stop) + '；若主动买卖比转弱或跌破止损，立即离场。',
        btn: '按建议模拟买入', btnSide: 'long'
      };
    } else if (dir === 'short') {
      advice = {
        action: 'avoid', cls: 'down', title: '事实建议：不建议买入，短线偏空',
        line: '7 因子净评分 ' + bias.toFixed(2) + '，偏空；此时买入胜率不占优。若做空参考入场 ' + fp(entry) + '、止损 ' + fp(stop) + '、目标 ' + fp(t1) + ' / ' + fp(t2) + '。',
        cond: '转多条件：收复 ' + fp(breakZone) + ' 且评分回到 +0.18 以上，再考虑买入。',
        btn: '按建议模拟卖出', btnSide: 'short'
      };
    } else {
      advice = {
        action: 'wait', cls: 'neu', title: '事实建议：暂不买入，等待方向确认',
        line: '7 因子净评分 ' + (bias >= 0 ? '+' : '') + bias.toFixed(2) + '，多空信号相互抵消，现价 ' + fp(entry) + ' 没有明显边缘。',
        cond: '买点触发：回踩 ' + fp(buyZone) + ' 不破且买盘回升，或站稳 ' + fp(breakZone) + ' 且评分升至 +0.18 以上；在此之前不追单。',
        btn: '', btnSide: ''
      };
    }
    advice.reasons = reasons;
    advice.facts = [
      '现价 ' + fp(p) + (tk.chg !== null && tk.chg !== undefined ? '（24h ' + pct(tk.chg) + '）' : ''),
      '24h 区间 ' + (hi ? fp(hi) : '—') + ' / ' + (lo ? fp(lo) : '—') + (rangePos !== null ? '，位置 ' + rangePos.toFixed(0) + '%' : ''),
      '恐惧贪婪 ' + (fng ? fng.v + '/100' : '—'),
      '资金费率 ' + (f === null ? '—' : (f * 100).toFixed(4) + '%/8h'),
      '主动买卖比 ' + (tkr && tkr.ratio ? tkr.ratio.toFixed(2) + '×' : '—'),
      'ATR(14) ' + fp(aUse) + '（' + (aUse / p * 100).toFixed(2) + '%）'
    ];
    advice.asof = S.qAt ? S.qAt + ' UTC+8 · ' + (S.qSrc || '') : '实时';
    advice.srcNote = srcNote;

    shortRef = {
      factors: F, bias: bias, dir: dir, entry: entry, stop: stop, t1: t1, t2: t2, rr: rr, a: aUse, p: p,
      holdMin: holdMin, atrPct: p ? aUse / p * 100 : null, haveK: haveK, srcNote: srcNote, advice: advice,
      verdict: dir === 'long' ? '偏多' : dir === 'short' ? '偏空' : '观望',
      strength: Math.abs(bias) < 0.18 ? '弱' : Math.abs(bias) < 0.45 ? '中' : '强'
    };
  }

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
    mk('a', 'A · 回踩做多', '首选', 'long', sup, sup - a * 0.8, sup + a * 1.2, sup + a * 1.8,
      '在支撑区承接，止损放在支撑下方约 0.8 ATR，短线快进快出。',
      '价格回到入场区且出现止跌结构；分两笔建仓，第二笔等盘口与资金费率确认。',
      '收盘跌破止损位 → 计划作废，不留隔夜。');
    mk('b', 'B · 突破追多', '待确认', 'long', res, res - a * 0.9, res + a * 1.1, res + a * 1.7,
      '突破区间上沿后顺势，止损放在突破位下方 0.9 ATR。',
      '收盘站上阻力且成交量放大、OI 同步增加；缺一不可。',
      '跌回突破位下方 → 立即减仓。');
    mk('c', 'C · 破位做空', '备选', 'short', lo - a * 0.2, lo + a * 0.9, lo - a * 1.2, lo - a * 1.8,
      '跌破区间下沿后顺势做空，止损放在下沿上方 0.9 ATR。',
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

  /* 短期交易参考面板：多因子打分 → 偏向 + 建议价位 + 预期持仓；点击「买入/卖出」交给虚拟机器人开仓 */
  function renderCalcShell() {
    var el = $('#plan-calc'); if (!el) return;
    el.innerHTML = '<div class="short" id="short-panel"></div>';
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
  /* 短期交易参考面板：左右两栏（左=事实建议+偏向+价位，右=因子明细+说明） */
  function renderCalc() {
    var el = $('#short-panel'); if (!el) return;
    var r = shortRef;
    if (!r) { el.innerHTML = '<div class="empty" style="height:auto;padding:26px 10px"><div class="ic">⌗</div>正在拉取实时行情，稍后自动生成事实买入建议…</div>'; return; }
    var dirCls = r.dir === 'long' ? 'up' : r.dir === 'short' ? 'down' : 'neu';
    var holdTxt = r.holdMin >= 60 ? (r.holdMin / 60).toFixed(1) + ' 小时' : r.holdMin + ' 分钟';
    var v = r.advice;
    // 左栏：事实建议 + 短线偏向 + 建议价位
    var hL = '<div class="short-advice ' + v.cls + '">' +
      '<div class="sa-top"><b>' + CH.esc(v.title) + '</b><span class="sa-asof mono">' + CH.esc(v.asof) + '</span></div>' +
      '<div class="sa-line">' + CH.esc(v.line) + '</div>' +
      '<div class="sa-cond">' + CH.esc(v.cond) + '</div>' +
      (v.reasons.length ? '<div class="sa-why"><span>主要依据</span>' + v.reasons.map(function (s) { return '<i>' + CH.esc(s) + '</i>'; }).join('') + '</div>' : '') +
      '<div class="sa-facts">' + v.facts.map(function (s) { return '<span>' + CH.esc(s) + '</span>'; }).join('') + '</div>' +
      (v.btn ? '<div class="sa-act"><button class="btn sm ' + (v.btnSide === 'long' ? 'bot-buy' : 'bot-sell') + '" id="short-act">' + CH.esc(v.btn) + '</button><span>仅模拟盘，不涉及真实资金</span></div>' : '') +
      '</div>';
    var hVerdict = '<div class="short-verdict ' + dirCls + '">' +
      '<div class="sv-main"><span class="sv-l">短线偏向</span><b class="sv-v">' + r.verdict + '</b><span class="sv-s">信号强度 ' + r.strength + ' · 评分 ' + (r.bias >= 0 ? '+' : '') + r.bias.toFixed(2) + '</span></div>' +
      '<div class="sv-meta"><span>预期持仓 <b class="mono">' + holdTxt + '</b></span><span>ATR(14) <b class="mono">' + fp(r.a) + '</b>' + (r.atrPct !== null ? '（' + r.atrPct.toFixed(2) + '%）' : '') + '</span></div>' +
      '</div>';
    var hLevels = '<div class="short-levels">' +
      '<div><span class="l">参考入场</span><b class="mono">' + fp(r.entry) + '</b><span class="s">现价</span></div>' +
      '<div><span class="l">止损</span><b class="mono down">' + fp(r.stop) + '</b><span class="s">0.8 ATR</span></div>' +
      '<div><span class="l">目标 1</span><b class="mono up">' + fp(r.t1) + '</b><span class="s">1.2 ATR</span></div>' +
      '<div><span class="l">目标 2</span><b class="mono up">' + fp(r.t2) + '</b><span class="s">1.8 ATR</span></div>' +
      '<div><span class="l">风险回报</span><b class="mono ' + (r.rr >= 1.5 ? 'up' : 'down') + '">1 : ' + r.rr.toFixed(2) + '</b><span class="s">目标 2 / 止损</span></div>' +
      '</div>';
    // 右栏：因子明细 + 说明
    var hR = '<div class="short-factors">' + r.factors.map(function (x) {
      var c = x.score > 0 ? 'up' : x.score < 0 ? 'down' : 'neu';
      var arrow = x.score > 0 ? '▲偏多' : x.score < 0 ? '▼偏空' : '●中性';
      return '<div class="sf-row"><span class="sf-n">' + CH.esc(x.name) + '</span>' +
        '<b class="mono sf-v">' + CH.esc(x.val) + '</b>' +
        '<span class="sf-a ' + c + '">' + arrow + '</span>' +
        '<span class="sf-note">' + CH.esc(x.note) + '</span>' +
        '<span class="sf-w mono">权重 ' + x.w.toFixed(1) + '</span></div>';
    }).join('') + '</div>';
    hR += '<div class="short-note">短线参考由 RSI、EMA9/21、24h 区间位置、资金费率、多空比、主动买卖比、情绪共 7 个因子加权得出；' +
      '止损/目标按 ATR 的 0.8 / 1.2 / 1.8 倍给出，预期持仓为估算值。评分绝对值低于 0.18 判为观望。' +
      (r.srcNote ? '（本次 K 线暂缺，部分读数取自' + CH.esc(r.srcNote) + '）' : '') +
      '点「买入 / 卖出」由虚拟机器人按实时价模拟开仓并自动跟踪盈亏。以上为实时数据推导，不构成投资建议。</div>';
    el.innerHTML = '<div class="short-cols"><div class="short-col">' + hL + '</div><div class="short-col r">' + hR + '</div></div>' + hVerdict + hLevels;
    var actBtn = $('#short-act');
    if (actBtn && A.Bot) actBtn.addEventListener('click', function () { A.Bot.open(v.btnSide); });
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
      buildSetups(); buildTriggers(); buildShort();
      // 触发事件喂给自动交易机器人：信号从未触发变为已触发时自动开仓，
      // 持仓遇反向信号自动离场（仅模拟盘）
      if (A.Bot && A.Bot.autoTick) A.Bot.autoTick(triggers);
      renderLevels(); renderSetups(); renderTriggers();
      // 交易对 / 周期 / 市场变了，旧价位必须作废（否则会把 BTC 的价位带进 ETH 的计划）
      var changed = st.sig !== sig; st.sig = sig;
      if (changed) { st.manual = false; trigSeen = {}; }
      if (!st.manual && (changed || st.entry === null)) { if (!applySetup()) deriveFromPx(); }
      if (!$('#short-panel')) renderCalcShell();
      renderCalc();
      // 虚拟机器人跟随行情 tick：检查止损止盈 + 重绘持仓盈亏
      if (A.Bot && A.Bot.tick) A.Bot.tick();
      var asof = $('#plan-asof');
      if (asof) { asof.textContent = S.qAt ? '实时 ' + S.qAt + ' UTC+8 · ' + (S.qSrc || '') + (A.Crypto.wsTag ? A.Crypto.wsTag() : '') : '未取得实时数据'; }
    },
    setEntry: function (p) {
      if (!p || !isFinite(p)) return;
      st.entry = p; st.manual = true;
      var a = atr(), long = st.side === 'long';
      st.stop = a ? (long ? p - a * 0.8 : p + a * 0.8) : null;
      st.target = a ? (long ? p + a * 1.8 : p - a * 1.8) : null;
      A.go('plan');
      if (!$('#short-panel')) renderCalcShell();
      syncInputs(); renderCalc();
      A.toast('<div class="ti" style="color:var(--cyan)">⌖</div><div><b>入场价已填入 ' + fp(p) + '</b><span>短线止损/目标按 0.8 / 1.8 ATR 给出</span></div>', '', 3200);
    },
    // WebSocket 秒级现价回调：只做信号判定与止损止盈检查，避免每秒重建方案表
    tick: function () {
      if (!$('#view-plan')) return;
      buildTriggers();
      if (A.Bot && A.Bot.autoTick) A.Bot.autoTick(triggers);
      if (A.Bot && A.Bot.tick) A.Bot.tick();
      var asof = $('#plan-asof'), S = A.Crypto.S;
      if (asof) { asof.textContent = S.qAt ? '实时 ' + S.qAt + ' UTC+8 · ' + (S.qSrc || '') + (A.Crypto.wsTag ? A.Crypto.wsTag() : '') : '未取得实时数据'; }
    },
    selectedSetup: function () {
      var s = setups.filter(function (x) { return x.id === st.sel; })[0];
      return s || null;
    },
    shortRef: function () { return shortRef; },
    state: st,
    calcNow: function () { return calc(); }
  };
})(APP);
