/* ------------------------------------------------------------------
   MODEL: 构建 BTC 估值工作簿（7 张表），基于 XL 引擎
   列：A = 标签，B..L = FY2022A..FY2025A 历史 + FY2026E..FY2032E 预测
   三表勾稽：链上流量表期末可交易余额 → 供需平衡表；网络损益表引用流量表
------------------------------------------------------------------- */
var MODEL = (function () {
  'use strict';
  if (typeof XL === 'undefined') XL = globalThis.XL; // node test harness
  var YEARS = [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030, 2031, 2032];
  var NY = YEARS.length, HIST = 4;
  // 当天日期（UTC+8，YYYY-MM-DD）：作为模型封面“更新日期”的默认值，不再写死
  function todayISO() {
    try { return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' }); }
    catch (e) { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  }
  function YC(i) { return XL.colToLetters(1 + i); }
  var yearLabel = function (i) { return 'FY' + YEARS[i] + (i >= HIST ? 'E' : 'A'); };
  var COLS = [46].concat(new Array(NY).fill(13));
  var SHEET_ZH = { Cover: '封面', Drivers: '驱动因子', IS: '网络损益', BS: '供需平衡', CF: '链上流量', Valuation: '估值', 'Estimate Changes': '预期差异' };
  var NOTES = { Drivers: '供给、持有结构与网络活动', IS: '网络损益表：安全预算与净流动性', BS: '供需平衡表，含平衡检查行', CF: '链上流量表；期末余额回填供需平衡表', Valuation: '要求回报率、折现模型、反向折现、分部估值、加权目标价、情景', 'Estimate Changes': 'HY 与市场一致预期对比及变动日志' };

  function build(spotPrice, meta) {
    meta = meta || {};
    var wb = new XL.Workbook();
    var livePrice = (typeof spotPrice === 'number' && isFinite(spotPrice) && spotPrice > 0) ? spotPrice : 43789.9;
    var verLabel = meta.version || 'v1';
    var verDate = meta.updated || todayISO();
    function yearSheet(name, title, sub) {
      var sh = wb.sheet(name, { titleRow: true, cols: COLS, merges: ['A1:' + YC(NY - 1) + '1', 'A2:' + YC(NY - 1) + '2'] });
      sh.meta.note = NOTES[name];
      wb.label(name, 'A1', title, { s: 'title' });
      wb.label(name, 'A2', sub, { s: 'sub' });
      wb.label(name, 'A3', '美元金额单位为百万，另有注明除外', { s: 'hdr' });
      wb.label(name, 'A4', '日历年度（截至 12 月）', { s: 'lbl', i: 1 });
      for (var i = 0; i < NY; i++) {
        wb.label(name, YC(i) + '3', yearLabel(i), { s: 'hdr', align: 'center' });
        wb.label(name, YC(i) + '4', i >= HIST ? '预测' : '实际', { s: 'lbl', align: 'center', i: 1 });
      }
      return sh;
    }
    function sec(n, r, t) { wb.label(n, 'A' + r, t, { s: 'sec' }); }
    function lbl(n, r, t, x) { wb.label(n, 'A' + r, t, Object.assign({ s: 'lbl' }, x || {})); }
    function inputs(n, r, vals, fmt, x) { for (var i = 0; i < vals.length; i++) if (vals[i] !== null && vals[i] !== undefined) wb.input(n, YC(i) + r, vals[i], fmt, x); }
    function formulas(n, r, fn, fmt, x) { for (var i = 0; i < NY; i++) { var f = fn(i); if (f) wb.formula(n, YC(i) + r, f, fmt, x); } }
    var P = function (i) { return YC(i - 1); };

    /* ---------------- Drivers ---------------- */
    var D = 'Drivers';
    yearSheet(D, '驱动因子 — 供给、持有结构与网络活动', '蓝色 = 输入，黑色 = 公式，绿色 = 跨表引用');
    sec(D, 5, '供给');
    lbl(D, 6, '区块奖励 (BTC/块)'); inputs(D, 6, [6.25, 6.25, 4.30, 3.125, 3.125, 3.125, 3.125, 1.5625, 1.5625, 1.5625, 1.5625], 'n2');
    lbl(D, 7, '新增供应 (BTC)'); formulas(D, 7, function (i) { return '=' + YC(i) + '6*144*365'; }, 'n0');
    lbl(D, 8, '流通供应 (BTC)'); formulas(D, 8, function (i) { return i ? '=' + P(i) + '8+' + YC(i) + '7' : '=B42+B7'; }, 'n0');
    lbl(D, 9, '永久丢失供应 (BTC)'); inputs(D, 9, [3700000, 3720000, 3740000, 3750000, 3760000, 3770000, 3780000, 3790000, 3800000, 3810000, 3820000], 'n0');
    lbl(D, 10, '有效流通供应 (BTC)', { i: 1 }); formulas(D, 10, function (i) { return '=' + YC(i) + '8-' + YC(i) + '9'; }, 'n0');
    sec(D, 11, '需求 — 持有结构 (BTC)');
    lbl(D, 12, '现货 ETF 持仓 (BTC)'); inputs(D, 12, [0, 0, 650000, 1150000], 'n0'); for (var a = HIST; a < NY; a++) wb.formula(D, YC(a) + '12', '=' + P(a) + '12+' + YC(a) + '13', 'n0');
    lbl(D, 13, '现货 ETF 净流入 (BTC)'); inputs(D, 13, [0, 0, 650000, 500000, -120000, 60000, 120000, 150000, 160000, 160000, 150000], 'n0');
    lbl(D, 14, '长期持有者 (LTH) 持仓 (BTC)'); inputs(D, 14, [11800000, 12400000, 13600000, 14700000], 'n0'); for (var b = HIST; b < NY; b++) wb.formula(D, YC(b) + '14', '=' + P(b) + '14+' + YC(b) + '15', 'n0');
    lbl(D, 15, 'LTH 净积累 (BTC)'); inputs(D, 15, [300000, 600000, 1200000, 1100000, 150000, 120000, 100000, 80000, 60000, 50000, 50000], 'n0');
    lbl(D, 16, '企业财库与主权持仓 (BTC)'); inputs(D, 16, [240000, 300000, 450000, 700000], 'n0'); for (var c = HIST; c < NY; c++) wb.formula(D, YC(c) + '16', '=' + P(c) + '16+' + YC(c) + '17', 'n0');
    lbl(D, 17, '企业/主权净买入 (BTC)'); inputs(D, 17, [90000, 60000, 150000, 250000, -50000, 20000, 40000, 50000, 50000, 50000, 50000], 'n0');
    lbl(D, 18, '可交易余额 (BTC)'); formulas(D, 18, function (i) { return '=CF!' + YC(i) + '21'; }, 'n0');
    sec(D, 19, '网络活动');
    lbl(D, 20, '日交易笔数 (k)'); inputs(D, 20, [255, 440, 520, 480, 470, 480, 500, 520, 540, 560, 580], 'n0');
    lbl(D, 21, '平均手续费 (USD/笔)'); inputs(D, 21, [1.5, 2.0, 1.9, 1.5, 1.1, 1.2, 1.3, 1.3, 1.4, 1.4, 1.5], 'n2');
    lbl(D, 22, '手续费收入 ($M)'); formulas(D, 22, function (i) { return '=' + YC(i) + '20*' + YC(i) + '21*365/1000'; }, 'n0');
    lbl(D, 23, '年均价格 (USD)'); inputs(D, 23, [28200, 28500, 60000, 96000], 'n0'); for (var d = HIST; d < NY; d++) wb.formula(D, YC(d) + '23', '=' + P(d) + '23*(1+' + YC(d) + '24)', 'n0');
    lbl(D, 24, '价格变动 (%)', { i: 1 }); for (var e = 1; e < HIST; e++) wb.formula(D, YC(e) + '24', '=' + YC(e) + '23/' + P(e) + '23-1', 'p1'); inputs(D, 24, [null, null, null, null, -0.32, 0.15, 0.12, 0.10, 0.08, 0.07, 0.06], 'p1');
    lbl(D, 25, '区块奖励价值 ($M)'); formulas(D, 25, function (i) { return '=' + YC(i) + '7*' + YC(i) + '23/1000000'; }, 'n0');
    lbl(D, 26, '矿工收入 ($M)', { b: 1 }); formulas(D, 26, function (i) { return '=' + YC(i) + '25+' + YC(i) + '22'; }, 'n0', { s: 'tot' });
    lbl(D, 27, '算力 (EH/s)'); inputs(D, 27, [260, 520, 800, 1100, 1250, 1150, 1200, 1250, 1300, 1350, 1400], 'n0');
    lbl(D, 28, '挖矿单位成本 (USD/BTC)'); inputs(D, 28, [17500, 15800, 43000, 55000, 34000, 30000, 52000, 50000, 52000, 55000, 58000], 'n0');
    lbl(D, 29, '矿工成本 ($M)'); formulas(D, 29, function (i) { return '=' + YC(i) + '28*' + YC(i) + '7/1000000'; }, 'n0');
    lbl(D, 30, '日均链上结算量 ($B)'); inputs(D, 30, [14, 18, 32, 38, 30, 34, 38, 42, 46, 50, 54], 'n1');
    lbl(D, 31, '稳定币总供应 ($B)'); inputs(D, 31, [140, 130, 200, 280, 260, 290, 320, 350, 380, 400, 420], 'n0');
    lbl(D, 32, '活跃地址 (k/日)'); inputs(D, 32, [900, 1050, 1100, 980, 900, 940, 980, 1020, 1060, 1100, 1140], 'n0');
    sec(D, 33, '备忘指标');
    lbl(D, 34, 'LTH 占供应 (%)', { i: 1 }); formulas(D, 34, function (i) { return '=' + YC(i) + '14/' + YC(i) + '8'; }, 'p1');
    lbl(D, 35, 'ETF 占供应 (%)', { i: 1 }); formulas(D, 35, function (i) { return '=' + YC(i) + '12/' + YC(i) + '8'; }, 'p1');
    lbl(D, 36, '可交易余额占供应 (%)', { i: 1 }); formulas(D, 36, function (i) { return '=' + YC(i) + '18/' + YC(i) + '8'; }, 'p1');
    lbl(D, 37, '矿工毛利率 (%)', { i: 1 }); formulas(D, 37, function (i) { return '=1-' + YC(i) + '29/' + YC(i) + '26'; }, 'p1');
    lbl(D, 38, '手续费占矿工收入 (%)', { i: 1 }); formulas(D, 38, function (i) { return '=' + YC(i) + '22/' + YC(i) + '26'; }, 'p1');
    lbl(D, 39, '已实现价格 (USD)'); inputs(D, 39, [21500, 21000, 25500, 38000, 42000, 44000, 47000, 50000, 53000, 56000, 59000], 'n0');
    lbl(D, 40, '已实现市值 ($B)', { i: 1 }); formulas(D, 40, function (i) { return '=' + YC(i) + '39*' + YC(i) + '8/1000000000'; }, 'n1');
    lbl(D, 41, '年均价格 / 已实现价格 (x)', { i: 1 }); formulas(D, 41, function (i) { return '=' + YC(i) + '23/' + YC(i) + '39'; }, 'mult');
    lbl(D, 42, '期初供应 — 2021 年末 (BTC)'); wb.input(D, 'B42', 18930000, 'n0');

    /* ---------------- IS：网络损益表 ---------------- */
    var I = 'IS';
    yearSheet(I, '网络损益表 — 比特币网络安全经济', '矿工收入即网络安全预算；需求方净买入减去矿工出售压力 = 网络净流动性');
    lbl(I, 5, '矿工收入 / 安全年预算 ($M)'); formulas(I, 5, function (i) { return '=Drivers!' + YC(i) + '26'; }, 'n0');
    lbl(I, 6, '矿工成本 ($M)'); formulas(I, 6, function (i) { return '=Drivers!' + YC(i) + '29'; }, 'n0');
    lbl(I, 7, '矿工毛利 ($M)', { b: 1 }); formulas(I, 7, function (i) { return '=' + YC(i) + '5-' + YC(i) + '6'; }, 'n0', { s: 'tot' });
    lbl(I, 8, '矿工毛利率 (%)', { i: 1 }); formulas(I, 8, function (i) { return '=' + YC(i) + '7/' + YC(i) + '5'; }, 'p1');
    lbl(I, 9, '手续费收入 ($M)'); formulas(I, 9, function (i) { return '=Drivers!' + YC(i) + '22'; }, 'n0');
    lbl(I, 10, '区块奖励价值 ($M)', { i: 1 }); formulas(I, 10, function (i) { return '=Drivers!' + YC(i) + '25'; }, 'n0');
    lbl(I, 11, '安全预算 / 年均市值 (%)', { i: 1 }); formulas(I, 11, function (i) { return '=' + YC(i) + '5/(Drivers!' + YC(i) + '23*Drivers!' + YC(i) + '8/1000000)'; }, 'p2');
    lbl(I, 12, '年均市值 ($B)', { i: 1 }); formulas(I, 12, function (i) { return '=Drivers!' + YC(i) + '23*Drivers!' + YC(i) + '8/1000000000'; }, 'n1');
    lbl(I, 13, '已实现市值 ($B)', { i: 1 }); formulas(I, 13, function (i) { return '=Drivers!' + YC(i) + '40'; }, 'n1');
    lbl(I, 14, 'MVRV — 年均 (x)', { i: 1 }); formulas(I, 14, function (i) { return '=' + YC(i) + '12/' + YC(i) + '13'; }, 'mult');
    lbl(I, 15, 'NVT — 年均 (x)', { i: 1 }); formulas(I, 15, function (i) { return '=' + YC(i) + '12/Drivers!' + YC(i) + '30'; }, 'mult');
    lbl(I, 16, '矿工出售压力 ($M)'); formulas(I, 16, function (i) { return '=' + YC(i) + '6'; }, 'n0');
    lbl(I, 17, '需求方净买入 ($M)'); formulas(I, 17, function (i) { return '=CF!' + YC(i) + '27'; }, 'n0');
    lbl(I, 18, '网络净流动性 ($M)', { b: 1 }); formulas(I, 18, function (i) { return '=' + YC(i) + '17-' + YC(i) + '16'; }, 'n0', { s: 'tot' });
    lbl(I, 19, '累计净流动性 ($B)', { i: 1 }); formulas(I, 19, function (i) { return (i ? '=' + P(i) + '19+' : '=') + YC(i) + '18/1000'; }, 'n1');
    lbl(I, 20, '每枚 BTC 净流动性 (USD)', { i: 1 }); formulas(I, 20, function (i) { return '=' + YC(i) + '18*1000000/Drivers!' + YC(i) + '8'; }, 'usd0');
    lbl(I, 21, '流通供应 (BTC)'); formulas(I, 21, function (i) { return '=Drivers!' + YC(i) + '8'; }, 'n0');
    lbl(I, 22, '通胀率 (%)', { i: 1 }); formulas(I, 22, function (i) { return '=Drivers!' + YC(i) + '7/Drivers!' + (i ? P(i) + '8' : '$B$42'); }, 'p2');
    lbl(I, 23, '手续费占矿工收入 (%)', { i: 1 }); formulas(I, 23, function (i) { return '=' + YC(i) + '9/' + YC(i) + '5'; }, 'p1');
    lbl(I, 24, '安全预算同比 (%)', { i: 1 }); formulas(I, 24, function (i) { return i ? '=' + YC(i) + '5/' + P(i) + '5-1' : null; }, 'p1');
    lbl(I, 25, 'LTH 占供应 (%)', { i: 1 }); formulas(I, 25, function (i) { return '=Drivers!' + YC(i) + '34'; }, 'p1');
    lbl(I, 26, 'ETF 占供应 (%)', { i: 1 }); formulas(I, 26, function (i) { return '=Drivers!' + YC(i) + '35'; }, 'p1');
    lbl(I, 27, '可交易余额占供应 (%)', { i: 1 }); formulas(I, 27, function (i) { return '=Drivers!' + YC(i) + '36'; }, 'p1');
    lbl(I, 28, '企业财库与主权持仓 (BTC)', { i: 1 }); formulas(I, 28, function (i) { return '=Drivers!' + YC(i) + '16'; }, 'n0');
    lbl(I, 29, '矿工库存 (BTC)', { i: 1 }); formulas(I, 29, function (i) { return '=BS!' + YC(i) + '11'; }, 'n0');

    /* ---------------- CF：链上流量表 ---------------- */
    var C = 'CF';
    yearSheet(C, '链上流量表', '可交易余额的滚动过程；期末余额回填供需平衡表');
    lbl(C, 5, '新增供应 (BTC)'); formulas(C, 5, function (i) { return '=Drivers!' + YC(i) + '7'; }, 'n0');
    lbl(C, 6, '矿工出售率 (%)'); inputs(C, 6, [0.95, 0.98, 1.02, 1.05, 1.00, 0.90, 0.85, 0.95, 0.95, 0.95, 0.95], 'p1');
    lbl(C, 7, '矿工净卖出 (BTC)'); formulas(C, 7, function (i) { return '=' + YC(i) + '5*' + YC(i) + '6'; }, 'n0');
    lbl(C, 8, '现货 ETF 净流入 (BTC)'); formulas(C, 8, function (i) { return '=-Drivers!' + YC(i) + '13'; }, 'n0');
    lbl(C, 9, 'LTH 净积累 (BTC)'); formulas(C, 9, function (i) { return '=-(BS!' + YC(i) + '9-' + (i ? 'BS!' + P(i) + '9' : 'BS!$B$33') + ')'; }, 'n0');
    lbl(C, 10, '企业/主权净买入 (BTC)'); formulas(C, 10, function (i) { return '=-Drivers!' + YC(i) + '17'; }, 'n0');
    lbl(C, 16, '供给端流入 — 矿工净卖出 (BTC)', { b: 1 }); formulas(C, 16, function (i) { return '=' + YC(i) + '7'; }, 'n0', { s: 'tot' });
    lbl(C, 17, '需求端流出 (BTC)', { b: 1 }); formulas(C, 17, function (i) { return '=SUM(' + YC(i) + '8:' + YC(i) + '10)'; }, 'n0', { s: 'tot' });
    lbl(C, 18, '备忘: 矿工库存变动 (BTC)', { i: 1 }); formulas(C, 18, function (i) { return '=' + YC(i) + '5-' + YC(i) + '7'; }, 'n0');
    lbl(C, 19, '可交易余额净变动 (BTC)', { b: 1 }); formulas(C, 19, function (i) { return '=' + YC(i) + '16+' + YC(i) + '17'; }, 'n0', { s: 'tot' });
    lbl(C, 20, '期初可交易余额 (BTC)'); formulas(C, 20, function (i) { return i ? '=' + P(i) + '21' : '=BS!B36'; }, 'n0');
    lbl(C, 21, '期末可交易余额 (BTC)', { b: 1 }); formulas(C, 21, function (i) { return '=' + YC(i) + '20+' + YC(i) + '19'; }, 'n0', { s: 'key' });
    lbl(C, 23, '备忘: 手续费收入 ($M)', { i: 1 }); formulas(C, 23, function (i) { return '=IS!' + YC(i) + '9'; }, 'n0');
    lbl(C, 24, '备忘: 矿工收入 ($M)', { i: 1 }); formulas(C, 24, function (i) { return '=IS!' + YC(i) + '5'; }, 'n0');
    lbl(C, 26, '检查: 期末余额与供需平衡表一致', { i: 1 }); formulas(C, 26, function (i) { return '=IF(ABS(' + YC(i) + '21-BS!' + YC(i) + '12)<0.01,"OK","ERR")'; }, 'txt', { align: 'center' });
    lbl(C, 27, '备忘: 需求方净买入 ($M)', { i: 1 }); formulas(C, 27, function (i) { return '=-(' + YC(i) + '8+' + YC(i) + '9+' + YC(i) + '10)*Drivers!' + YC(i) + '23/1000000'; }, 'n0');
    lbl(C, 28, '备忘: 矿工出售压力 ($M)', { i: 1 }); formulas(C, 28, function (i) { return '=' + YC(i) + '7*Drivers!' + YC(i) + '23/1000000'; }, 'n0');
    lbl(C, 29, '备忘: 净流动性 ($M)', { i: 1 }); formulas(C, 29, function (i) { return '=' + YC(i) + '27-' + YC(i) + '28'; }, 'n0');

    /* ---------------- BS：供需平衡表 ---------------- */
    var B = 'BS';
    yearSheet(B, '供需平衡表', '可交易余额来自链上流量表；矿工库存 = 期初 + 新增供应 − 矿工净卖出；每年含平衡检查行');
    sec(B, 5, '供给');
    lbl(B, 6, '流通供应 (BTC)'); formulas(B, 6, function (i) { return '=Drivers!' + YC(i) + '8'; }, 'n0');
    sec(B, 7, '需求 — 持有方');
    lbl(B, 8, '现货 ETF (BTC)'); formulas(B, 8, function (i) { return '=Drivers!' + YC(i) + '12'; }, 'n0');
    lbl(B, 9, '长期持有者 (BTC)'); formulas(B, 9, function (i) { return '=Drivers!' + YC(i) + '14'; }, 'n0');
    lbl(B, 10, '企业财库与主权 (BTC)'); formulas(B, 10, function (i) { return '=Drivers!' + YC(i) + '16'; }, 'n0');
    lbl(B, 11, '矿工库存 (BTC)'); formulas(B, 11, function (i) { return '=' + (i ? P(i) + '11' : '$B$35') + '+CF!' + YC(i) + '5-CF!' + YC(i) + '7'; }, 'n0');
    lbl(B, 12, '可交易余额 (BTC)'); formulas(B, 12, function (i) { return '=CF!' + YC(i) + '21'; }, 'n0');
    lbl(B, 13, '备忘: 永久丢失供应 (BTC)', { i: 1 }); formulas(B, 13, function (i) { return '=Drivers!' + YC(i) + '9'; }, 'n0');
    lbl(B, 14, '持仓合计 (BTC)', { b: 1 }); formulas(B, 14, function (i) { return '=SUM(' + YC(i) + '8:' + YC(i) + '12)'; }, 'n0', { s: 'tot' });
    sec(B, 15, '勾稽 — 当年流量 (BTC)');
    lbl(B, 16, 'ETF 净流入 (BTC)'); formulas(B, 16, function (i) { return '=Drivers!' + YC(i) + '13'; }, 'n0');
    lbl(B, 17, 'LTH 净积累 (BTC)'); formulas(B, 17, function (i) { return '=' + YC(i) + '9-' + (i ? P(i) + '9' : '$B$33'); }, 'n0');
    lbl(B, 18, '企业/主权净买入 (BTC)'); formulas(B, 18, function (i) { return '=Drivers!' + YC(i) + '17'; }, 'n0');
    lbl(B, 19, '新增供应 (BTC)'); formulas(B, 19, function (i) { return '=Drivers!' + YC(i) + '7'; }, 'n0');
    lbl(B, 20, '矿工净卖出 (BTC)'); formulas(B, 20, function (i) { return '=CF!' + YC(i) + '7'; }, 'n0');
    lbl(B, 21, '持仓合计变动 (BTC)', { b: 1 }); formulas(B, 21, function (i) { return '=' + YC(i) + '14-' + (i ? P(i) + '14' : '$B$31'); }, 'n0', { s: 'tot' });
    lbl(B, 23, '非可交易持仓 (BTC)', { i: 1 }); formulas(B, 23, function (i) { return '=' + YC(i) + '8+' + YC(i) + '9+' + YC(i) + '10+' + YC(i) + '11'; }, 'n0');
    lbl(B, 24, '非可交易占比 (%)', { i: 1 }); formulas(B, 24, function (i) { return '=' + YC(i) + '23/' + YC(i) + '6'; }, 'p1');
    lbl(B, 26, '持仓合计 — 需求方 (BTC)', { b: 1 }); formulas(B, 26, function (i) { return '=' + YC(i) + '14'; }, 'n0', { s: 'tot' });
    lbl(B, 27, '平衡检查 (供给 − 需求)', { i: 1 }); formulas(B, 27, function (i) { return '=' + YC(i) + '6-' + YC(i) + '26'; }, 'n2', { s: 'key' });
    lbl(B, 28, '平衡状态', { i: 1 }); formulas(B, 28, function (i) { return '=IF(ABS(' + YC(i) + '27)<0.01,"OK","ERR")'; }, 'txt', { align: 'center' });
    sec(B, 30, '备忘: 2021 年末期初');
    lbl(B, 31, '期初流通供应 (BTC)'); wb.formula(B, 'B31', '=Drivers!B42', 'n0');
    lbl(B, 32, '期初 ETF 持仓 (BTC)'); wb.input(B, 'B32', 0, 'n0');
    lbl(B, 33, '期初 LTH 持仓 (BTC)'); wb.input(B, 'B33', 11500000, 'n0');
    lbl(B, 34, '期初企业/主权持仓 (BTC)'); wb.input(B, 'B34', 150000, 'n0');
    lbl(B, 35, '期初矿工库存 (BTC)'); wb.input(B, 'B35', 40000, 'n0');
    lbl(B, 36, '期初可交易余额 (BTC)'); wb.formula(B, 'B36', '=B31-B32-B33-B34-B35', 'n0');
    lbl(B, 40, 'ETF 占供应 (%)', { i: 1 }); formulas(B, 40, function (i) { return '=' + YC(i) + '8/' + YC(i) + '6'; }, 'p1');
    lbl(B, 41, 'LTH 占供应 (%)', { i: 1 }); formulas(B, 41, function (i) { return '=' + YC(i) + '9/' + YC(i) + '6'; }, 'p1');
    lbl(B, 42, '可交易余额占供应 (%)', { i: 1 }); formulas(B, 42, function (i) { return '=' + YC(i) + '12/' + YC(i) + '6'; }, 'p1');

    /* ---------------- Valuation ---------------- */
    var V = 'Valuation';
    var vs = wb.sheet(V, { titleRow: true, cols: [54, 14, 18, 40, 3, 13, 13, 13, 13, 13, 13, 13], merges: ['A1:L1', 'A2:L2'] });
    vs.meta.note = NOTES[V];
    wb.label(V, 'A1', '估值 — 分部估值、NVT、折现模型、加权目标价与情景', { s: 'title' });
    wb.label(V, 'A2', '蓝色 = 输入，黑色 = 公式，绿色 = 跨表引用。每枚 BTC 价值以 USD 计', { s: 'sub' });
    ['项目', '数值', '单位', '说明'].forEach(function (h, i) { wb.label(V, 'ABCD'[i] + '3', h, { s: 'hdr' }); });
    wb.label(V, 'A4', '分节', { s: 'lbl', i: 1 });
    function vin(r, label, a, v, fmt, unit) { lbl(V, r, label); wb.input(V, a, v, fmt); if (unit) wb.label(V, 'C' + r, unit, { i: 1, s: 'lbl' }); }
    function vf(r, label, a, f, fmt, unit, x) { lbl(V, r, label, x); wb.formula(V, a, f, fmt, x); if (unit) wb.label(V, 'C' + r, unit, { i: 1, s: 'lbl' }); }
    sec(V, 5, '1. 市场数据');
    vin(6, '现货价格 (USD)', 'B6', livePrice, 'usd2'); vf(7, '流通供应 FY2026E (BTC)', 'B7', '=Drivers!F8', 'n0');
    vf(8, '已实现市值 FY2026E ($B)', 'B8', '=Drivers!F40', 'n1'); vf(9, '当前市值 ($B)', 'B9', '=B6*B7/1000000000', 'n1');
    vin(10, '历史最高价 (USD)', 'B10', 126000, 'n0'); vf(11, '距历史高点回撤 (%)', 'B11', '=B6/B10-1', 'p1'); vf(12, '现价 MVRV (x)', 'B12', '=B9/B8', 'mult', null, { s: 'tot' });
    sec(V, 14, '2. 要求回报率（WACC 等价）');
    vin(15, '无风险利率 (10Y 美债)', 'B15', 0.0502, 'p2'); vin(16, '股权风险溢价', 'B16', 0.045, 'p2'); vin(17, 'Beta（对纳斯达克 100）', 'B17', 1.6, 'n2');
    vin(18, '加密风险溢价', 'B18', 0.03, 'p2'); vin(19, '显式预测期 N (年)', 'B19', 7, 'n0'); vf(20, '终值年份', 'B20', '=2026+B19-1', 'n0'); vin(21, '折现期调整（年中折现 0.5）', 'B21', 0.5, 'n1');
    vf(22, '要求回报率', 'B22', '=B15+B17*B16+B18', 'p2', null, { s: 'key' }); vin(23, '退出 NVT 倍数 (x)', 'B23', 45, 'mult');
    sec(V, 25, '3. 折现模型 — 网络手续费 + 退出 NVT 终值 (FY2026E–FY2032E)');
    for (var y = 0; y < 7; y++) wb.label(V, 'FGHIJKL'[y] + '26', 'FY' + YEARS[4 + y] + 'E', { s: 'hdr', align: 'center' });
    lbl(V, 27, '折现期（年，年中）'); for (var d0 = 0; d0 < 7; d0++) wb.formula(V, 'FGHIJKL'[d0] + '27', d0 === 0 ? '=1-$B$21' : '=' + 'FGHIJKL'[d0 - 1] + '27+1', 'n1');
    lbl(V, 28, '网络现金流 — 手续费 ($M)'); for (var f1 = 0; f1 < 7; f1++) wb.formula(V, 'FGHIJKL'[f1] + '28', '=IS!' + YC(4 + f1) + '9', 'n0');
    lbl(V, 29, '折现因子', { i: 1 }); for (var f2 = 0; f2 < 7; f2++) wb.formula(V, 'FGHIJKL'[f2] + '29', '=1/(1+$B$22)^' + 'FGHIJKL'[f2] + '27', 'n3', { i: 1 });
    lbl(V, 30, '现金流现值 ($M)'); for (var f3 = 0; f3 < 7; f3++) wb.formula(V, 'FGHIJKL'[f3] + '30', '=' + 'FGHIJKL'[f3] + '28*' + 'FGHIJKL'[f3] + '29', 'n0');
    vf(32, '手续费现值合计 ($M)', 'B32', '=SUM(F30:L30)', 'n0');
    vf(33, '终值 — FY2032E 市值 ($M)', 'B33', '=Drivers!L30*$B$23*1000', 'n0');
    vf(34, '终值现值 ($M)', 'B34', '=B33*L29', 'n0');
    vf(35, '折现模型价值 ($M)', 'B35', '=B32+B34', 'n0', null, { s: 'tot' });
    vf(36, '其中: 隐含 FY2032E 市值 ($B)', 'B36', '=B33/1000', 'n1');
    vf(37, '折现模型总价值 ($M)', 'B37', '=B35', 'n0');
    vf(38, '每枚 BTC 折现价值 (USD)', 'B38', '=B37*1000000/B7', 'usd0', null, { s: 'key' });
    vf(39, '终值现值占比 (%)', 'B39', '=B34/B35', 'p1');
    sec(V, 41, '4. 反向折现 — 当前价格隐含什么');
    vf(42, '当前价格隐含价值 ($M)', 'B42', '=B9*1000', 'n0');
    vf(43, '隐含终值现值 ($M)', 'B43', '=B42-B32', 'n0');
    vf(44, '隐含终值 ($M)', 'B44', '=B43/L29', 'n0');
    vf(45, '隐含退出 NVT 倍数 (x)', 'B45', '=B44/(Drivers!L30*1000)', 'mult', null, { s: 'key' });
    vf(46, '按模型退出 NVT 的隐含年化回报 (%)', 'B46', '=(B33/B42)^(1/B19)-1', 'p2', null, { s: 'key' });
    vf(47, '隐含终值 / 当前市值 (x)', 'B47', '=B44/B42', 'mult');
    vf(48, '结算量 CAGR FY2025A–FY2032E (%)', 'B48', '=(Drivers!L30/Drivers!E30)^(1/7)-1', 'p1');
    vf(49, '当前价格 NVT — FY2027E (x)', 'B49', '=B42/(Drivers!G30*1000)', 'mult');
    sec(V, 51, '5. 分部估值');
    vin(52, '黄金市值 ($B)', 'B52', 22000, 'n0'); vin(53, 'BTC 占黄金市值比 (%)', 'B53', 0.0225, 'p1'); vin(54, '全球 M2 ($B)', 'B54', 110000, 'n0'); vin(55, 'BTC 占 M2 比 (%)', 'B55', 0.001, 'p2');
    vin(56, '全球机构管理资产 ($B)', 'B56', 150000, 'n0'); vin(57, '机构配置比例 (%)', 'B57', 0.001, 'p2');
    vf(58, '数字黄金 ($M)', 'B58', '=B52*B53*1000', 'n0'); vf(59, '法币对冲 ($M)', 'B59', '=B54*B55*1000', 'n0'); vf(60, '机构配置 ($M)', 'B60', '=B56*B57*1000', 'n0');
    vf(62, '结算网络 ($M)', 'B62', '=Drivers!G30*B65*1000', 'n0'); vf(63, '已实现市值 ($M)', 'B63', '=B8*1000', 'n0');
    vf(64, '分部估值总市值 ($M)', 'B64', '=SUM(B58:B60)+B62', 'n0', null, { s: 'tot' });
    vin(65, '结算倍数 (x，2027E 日均结算量)', 'B65', 12, 'mult');
    vf(67, '每枚 BTC 分部价值 (USD)', 'B67', '=B64*1000000/B7', 'usd0', null, { s: 'key' });
    lbl(V, 68, '占比 / 每 BTC', { i: 1 }); wb.label(V, 'C68', '每 BTC (USD)', { i: 1, s: 'lbl' });
    [['数字黄金', 58], ['法币对冲', 59], ['机构配置', 60], ['结算网络', 62]].forEach(function (s, k) { var r = 69 + k; lbl(V, r, '   ' + s[0], { i: 1 }); wb.formula(V, 'B' + r, '=B' + s[1] + '/$B$64', 'p1'); wb.formula(V, 'C' + r, '=B' + s[1] + '*1000000/$B$7', 'usd0', { i: 1 }); });
    sec(V, 76, '6. NVT 网络倍数 (FY2027E)');
    vf(76, '日均链上结算量 FY2027E ($B)', 'B76', '=Drivers!G30', 'n1'); vin(77, '目标 NVT 倍数 (x)', 'B77', 28, 'mult');
    vf(78, 'NVT 市值 ($B)', 'B78', '=B76*B77', 'n1'); vf(80, 'NVT 市值 ($M)', 'B80', '=B78*1000', 'n0');
    vf(81, '每枚 BTC NVT 价值 (USD)', 'B81', '=B80*1000000/B7', 'usd0', null, { s: 'key' });
    sec(V, 83, '7. 加权目标价与评级');
    vf(84, '每枚 BTC 分部价值 (USD)', 'B84', '=B67', 'usd0'); vf(85, '每枚 BTC NVT 价值 (USD)', 'B85', '=B81', 'usd0'); vf(86, '每枚 BTC 折现价值 (USD)', 'B86', '=B38', 'usd0');
    vin(87, '权重 — 分部估值 (%)', 'B87', 0.50, 'p1'); vin(88, '权重 — NVT (%)', 'B88', 0.35, 'p1'); vin(89, '权重 — 折现模型 (%)', 'B89', 0.15, 'p1');
    vf(90, '权重检查（须合计 100%）', 'B90', '=IF(ABS(SUM(B87:B89)-1)<0.0001,"OK","ERR")', 'txt');
    vf(91, '目标价 (USD)', 'B91', '=ROUND(SUMPRODUCT(B84:B86,B87:B89)/SUM(B87:B89),0)', 'usd0', null, { s: 'key' });
    vf(92, '相对现价上行空间 (%)', 'B92', '=B91/B6-1', 'p1'); vin(93, '基准池平均上行空间 (%)', 'B93', 0.06, 'p1');
    vf(94, '相对上行空间 (pp)', 'B94', '=B92-B93', 'p1'); vf(95, '评级', 'B95', '=IF(B94>0.05,"买入",IF(B94<-0.05,"卖出","持有"))', 'txt', null, { s: 'key' });
    sec(V, 98, '8. 情景');
    wb.label(V, 'B99', '熊市', { s: 'hdr', align: 'center' }); wb.label(V, 'C99', '基准', { s: 'hdr', align: 'center' }); wb.label(V, 'D99', '牛市', { s: 'hdr', align: 'center' });
    lbl(V, 100, '分部份额 / 倍数因子'); [0.6, 1.00, 1.3].forEach(function (v, i) { wb.input(V, 'BCD'[i] + '100', v, 'mult2'); });
    lbl(V, 101, '退出 NVT / 目标 NVT 因子'); [0.6, 1.00, 1.25].forEach(function (v, i) { wb.input(V, 'BCD'[i] + '101', v, 'mult2'); });
    lbl(V, 102, '要求回报率调整'); [0.03, 0, -0.015].forEach(function (v, i) { wb.input(V, 'BCD'[i] + '102', v, 'p2'); });
    lbl(V, 103, '分部估值 ($M)'); lbl(V, 104, '折现模型 ($M)'); lbl(V, 105, 'NVT ($M)');
    for (var s2 = 0; s2 < 3; s2++) {
      var L = 'BCD'[s2], r = '($B$22+' + L + '102)', df = '';
      for (var q = 0; q < 7; q++) { var cc = 'FGHIJKL'[q]; df += '+$' + cc + '$28/(1+' + r + ')^$' + cc + '$27'; }
      wb.formula(V, L + '103', '=($B$58+$B$59+$B$60+$B$62)*' + L + '100', 'n0');
      wb.formula(V, L + '104', df.slice(1) + '+Drivers!$L$30*$B$23*' + L + '101*1000/(1+' + r + ')^$L$27', 'n0');
      wb.formula(V, L + '105', '=$B$80*' + L + '100', 'n0');
    }
    lbl(V, 106, '每枚 BTC 分部价值 (USD)'); lbl(V, 107, '每枚 BTC NVT 价值 (USD)'); lbl(V, 108, '每枚 BTC 折现价值 (USD)');
    for (var s3 = 0; s3 < 3; s3++) { var M = 'BCD'[s3]; wb.formula(V, M + '106', '=' + M + '103*1000000/$B$7', 'usd0'); wb.formula(V, M + '107', '=' + M + '105*1000000/$B$7', 'usd0'); wb.formula(V, M + '108', '=' + M + '104*1000000/$B$7', 'usd0'); }
    lbl(V, 109, '情景目标价 (USD)', { b: 1 }); lbl(V, 110, '相对现价上行空间 (%)', { i: 1 });
    for (var s4 = 0; s4 < 3; s4++) { var N = 'BCD'[s4]; wb.formula(V, N + '109', '=ROUND(SUMPRODUCT(' + N + '106:' + N + '108,$B$87:$B$89)/SUM($B$87:$B$89),0)', 'usd0', { s: 'key' }); wb.formula(V, N + '110', '=' + N + '109/$B$6-1', 'p1', { i: 1 }); }
    sec(V, 112, '9. 敏感性 — 每枚 BTC 折现价值 (USD): 要求回报率 (行) × 退出 NVT (列)');
    wb.label(V, 'A113', 'r \\ NVT', { s: 'hdr' });
    var nOff = [-20, -13.3333, -6.6667, 0, 6.6667, 13.3333, 20], wOff = [-0.03, -0.02, -0.01, 0, 0.01, 0.02, 0.03];
    'BCDEFGH'.split('').forEach(function (c, i) { wb.formula(V, c + '113', '=$B$23+(' + nOff[i] + ')', 'n0', { s: 'hdr' }); });
    for (var w = 0; w < 7; w++) {
      var rr = 114 + w, pvf = '';
      for (var q2 = 0; q2 < 7; q2++) { var c2 = 'FGHIJKL'[q2]; pvf += '+$' + c2 + '$28/(1+$A' + rr + ')^$' + c2 + '$27'; }
      wb.formula(V, 'A' + rr, '=$B$22+(' + wOff[w] + ')', 'p2', { s: 'hdr' });
      for (var g = 0; g < 7; g++) { var cc2 = 'BCDEFGH'[g]; wb.formula(V, cc2 + rr, '=ROUND((' + pvf.slice(1) + '+Drivers!$L$30*' + cc2 + '$113*1000/(1+$A' + rr + ')^$L$27)*1000000/$B$7,0)', 'n0'); }
    }
    sec(V, 122, '10. 当前价格隐含指标');
    vf(123, '现价 NVT — FY2026E (x)', 'B123', '=B42/(Drivers!F30*1000)', 'mult'); vf(124, '现价 NVT — FY2027E (x)', 'B124', '=B49', 'mult');
    vf(125, '现价 MVRV (x)', 'B125', '=B12', 'mult'); vf(126, '现价 / 黄金市值 (%)', 'B126', '=B9/B52', 'p2');
    sec(V, 128, '11. 检查');
    vf(129, '方法权重合计 100%', 'B129', '=B90', 'txt');
    vf(130, '供需平衡表每年平衡', 'B130', '=IF(COUNTIF(BS!B28:L28,"OK")=11,"OK","ERR")', 'txt');
    vf(131, '可交易余额与供需平衡表一致', 'B131', '=IF(COUNTIF(CF!B26:L26,"OK")=11,"OK","ERR")', 'txt');
    vf(132, '封面目标价与估值表一致', 'B132', '=IF(ABS(Cover!B15-B91)<0.005,"OK","ERR")', 'txt');

    /* ---------------- Estimate Changes ---------------- */
    var E = 'Estimate Changes';
    yearSheet(E, '预期差异', 'HY 预测 vs. 市场一致预期、评级历史与变动日志');
    function ecBlock(r0, title, hyRef, cons, fmt, diffMode) {
      sec(E, r0, title);
      lbl(E, r0 + 1, 'HY 预测'); formulas(E, r0 + 1, function (i) { return '=' + hyRef.replace('{c}', YC(i)); }, fmt);
      lbl(E, r0 + 2, '市场一致预期'); inputs(E, r0 + 2, cons, fmt);
      lbl(E, r0 + 3, diffMode === 'pp' ? '差异 (pp)' : '差异 (%)', { i: 1 });
      formulas(E, r0 + 3, function (i) { return diffMode === 'pp' ? '=' + YC(i) + (r0 + 1) + '-' + YC(i) + (r0 + 2) : '=IF(' + YC(i) + (r0 + 2) + '=0,0,' + YC(i) + (r0 + 1) + '/' + YC(i) + (r0 + 2) + '-1)'; }, 'p1');
    }
    ecBlock(5, '日均链上结算量 ($B)', 'Drivers!{c}30', [14, 18, 32, 38, 31, 35, 40, 44, 48, 53, 58], 'n1');
    ecBlock(10, '现货 ETF 净流入 (BTC)', 'Drivers!{c}13', [0, 0, 650000, 500000, -100000, 90000, 140000, 170000, 180000, 180000, 170000], 'n0');
    ecBlock(15, '矿工收入 ($M)', 'Drivers!{c}26', [9450, 10900, 9950, 16200, 11200, 10200, 11200, 11400, 12300, 13100, 13900], 'n0');
    ecBlock(20, '矿工毛利率 (%)', 'IS!{c}8', [0.38, 0.44, 0.29, 0.43, 0.47, 0.57, 0.37, 0.43, 0.43, 0.44, 0.45], 'p1', 'pp');
    ecBlock(25, '流通供应 (BTC)', 'Drivers!{c}8', [19258000, 19587000, 19813000, 19977000, 20141000, 20305000, 20387000, 20468000, 20550000, 20632000, 20714000], 'n0');
    ecBlock(30, '手续费收入 ($M)', 'Drivers!{c}22', [140, 320, 360, 260, 195, 210, 230, 250, 260, 280, 300], 'n0');
    ecBlock(35, '年均价格 (USD)', 'Drivers!{c}23', [28200, 28500, 60000, 96000, 66000, 70000, 78000, 88000, 98000, 108000, 118000], 'n0');
    sec(E, 41, '评级与目标价历史');
    ['版本', '日期', '目标价 (USD)', '评级', '备注'].forEach(function (h, i) { wb.label(E, 'ABCDE'[i] + '42', h, { s: 'hdr' }); });
    sec(E, 51, '预期变动日志');
    ['日期', '项目', '旧', '新', '原因'].forEach(function (h, i) { wb.label(E, 'ABCDE'[i] + '52', h, { s: 'hdr' }); });
    // 版本纪元从 2026-12-18 的 V1 起算：不预置旧版本，仅写入固定的 V1 起点行（目标价/评级由 boot 回填）
    appendHistory(wb, ['v1', '2026-12-18', 0, '—', '版本纪元起点']);
    appendLog(wb, ['2026-12-18', '版本纪元起点', '历史版本', 'V1', '版本从 2026-12-18 起重新编号，此前历史已清空']);

    /* ---------------- Cover ---------------- */
    var Cv = 'Cover';
    wb.sheet(Cv, { titleRow: true, cols: [34, 22, 14, 74], merges: ['A1:D1'] });
    wb.label(Cv, 'A1', 'HY RESEARCH · BTC 估值模型', { s: 'title' });
    wb.label(Cv, 'A2', '一句话结论', { b: 1 });
    wb.formula(Cv, 'D2', '="现价 $"&ROUND(Valuation!B6,0)&" → 合理价 $"&ROUND(Valuation!B91,0)&" · "&Valuation!B95&" · 相对空间 "&ROUND(Valuation!B92*100,1)&"%"', 'txt', { b: 1, s: 'lbl' });
    wb.label(Cv, 'A3', '阅读提示', { s: 'sub' });
    wb.label(Cv, 'D3', '蓝字可改，绿字为公式；看不懂先看这一列。演示数据，不构成投资建议。', { s: 'sub' });
    ['项目', '数值', '单位', '白话说明'].forEach(function (h, i) { wb.label(Cv, 'ABCD'[i] + '4', h, { s: 'hdr' }); });
    function note(r, t) { wb.label(Cv, 'D' + r, t, { i: 1, s: 'lbl' }); }

    wb.label(Cv, 'A5', '一眼看懂', { s: 'sec' });
    wb.label(Cv, 'A6', '现价 (USD)'); wb.formula(Cv, 'B6', '=Valuation!B6', 'usd0'); wb.label(Cv, 'C6', 'USD'); note(6, '当前市场成交价，所有估值都拿它做比较');
    wb.label(Cv, 'A7', '相对现价空间 (%)'); wb.formula(Cv, 'B7', '=Valuation!B92', 'p1'); wb.label(Cv, 'C7', '%'); note(7, '目标价 ÷ 现价 − 1；正数代表模型认为现价偏低');
    wb.label(Cv, 'A8', '基准池平均空间 (%)'); wb.formula(Cv, 'B8', '=Valuation!B93', 'p1'); wb.label(Cv, 'C8', '%'); note(8, '同类资产平均涨幅；评级就是拿 B7 和它比');
    wb.label(Cv, 'A9', '模型版本'); wb.input(Cv, 'B9', verLabel, 'txt'); note(9, '版本从 2026-12-18 的 V1 重新起算');
    wb.label(Cv, 'A10', '更新日期'); wb.input(Cv, 'B10', verDate, 'txt'); note(10, '跟随云端数据日期；每次更新自动生成新版本');
    wb.label(Cv, 'A11', '相对基准超额'); wb.formula(Cv, 'B11', '=Valuation!B94', 'p1'); wb.label(Cv, 'C11', '%'); note(11, '相对基准的差距；高于 +5% 买入，低于 −5% 卖出，其余持有');

    wb.label(Cv, 'A13', '目标价是怎么来的', { s: 'sec' });
    wb.label(Cv, 'A14', '评级'); wb.formula(Cv, 'B14', '=Valuation!B95', 'txt', { s: 'key' }); note(14, '由 B11 的阈值自动判定，不是人工写死');
    wb.label(Cv, 'A15', '目标价 (USD)'); wb.formula(Cv, 'B15', '=Valuation!B91', 'usd0', { s: 'key' }); wb.label(Cv, 'C15', 'USD'); note(15, '下面三种方法按权重加权，就是这一格');
    ['方法', '权重', '价值 / BTC', '白话说明'].forEach(function (h, i) { wb.label(Cv, 'ABCD'[i] + '16', h, { s: 'hdr' }); });
    [[17, '分部估值', '=Valuation!B87', '=Valuation!B84', '把黄金份额、法币对冲、机构配置和结算网络分别折算后相加'],
     [18, 'NVT 倍数', '=Valuation!B88', '=Valuation!B85', '链上年度结算额 × 合理倍数 ÷ 流通量，类似股票的市销率'],
     [19, '折现模型', '=Valuation!B89', '=Valuation!B86', '把未来手续费和期末价值按回报率折现到今天']]
      .forEach(function (r) { wb.label(Cv, 'A' + r[0], r[1]); wb.formula(Cv, 'B' + r[0], r[2], 'p1'); wb.formula(Cv, 'C' + r[0], r[3], 'usd0'); note(r[0], r[4]); });

    wb.label(Cv, 'A21', '自检与下一步', { s: 'sec' });
    wb.label(Cv, 'A22', '模型自检'); wb.formula(Cv, 'B22', '=IF(AND(Valuation!B129="OK",Valuation!B130="OK",Valuation!B131="OK",Valuation!B132="OK"),"4/4 通过","需检查")', 'txt'); note(22, '权重合计、供需平衡、余额一致、封面目标价一致');
    wb.label(Cv, 'A23', '下一步'); note(23, '改蓝色假设 → 看「产出 · 仪表盘」图表；导出 .xlsx 可离线传阅');
    wb.sheets.unshift(wb.sheets.pop()); // Cover first
    return wb;
  }

  function appendHistory(wb, row) {
    var sh = wb.index['Estimate Changes'];
    for (var r = 43; r <= 49; r++) { if (!sh.cells['A' + r]) { row.forEach(function (v, i) { wb[i === 2 ? 'input' : 'label']('Estimate Changes', 'ABCDE'[i] + r, v, i === 2 ? 'usd0' : 'txt'); }); return r; } }
    return null;
  }
  function appendLog(wb, row) {
    var sh = wb.index['Estimate Changes'];
    for (var r = 53; r <= 64; r++) { if (!sh.cells['A' + r]) { row.forEach(function (v, i) { wb.label('Estimate Changes', 'ABCDE'[i] + r, v); }); return r; } }
    return null;
  }

  // 关键单元格登记表
  var K = {
    price: 'Valuation!B6', supply: 'Valuation!B7', realCap: 'Valuation!B8', mcap: 'Valuation!B9', ath: 'Valuation!B10', dd: 'Valuation!B11', mvrv: 'Valuation!B12',
    rf: 'Valuation!B15', erp: 'Valuation!B16', beta: 'Valuation!B17', prem: 'Valuation!B18', nYears: 'Valuation!B19', mid: 'Valuation!B21', wacc: 'Valuation!B22', exitNvt: 'Valuation!B23',
    sumPV: 'Valuation!B32', tv: 'Valuation!B33', pvTV: 'Valuation!B34', dcfEV: 'Valuation!B35', tpDcf: 'Valuation!B38', tvShare: 'Valuation!B39',
    impEV: 'Valuation!B42', impPVTV: 'Valuation!B43', impTV: 'Valuation!B44', impNvt: 'Valuation!B45', impRet: 'Valuation!B46', impMult: 'Valuation!B47', volCagr: 'Valuation!B48', curNvt: 'Valuation!B49',
    goldVal: 'Valuation!B52', goldShare: 'Valuation!B53', m2: 'Valuation!B54', m2Share: 'Valuation!B55', aum: 'Valuation!B56', aumShare: 'Valuation!B57',
    sotpGold: 'Valuation!B58', sotpM2: 'Valuation!B59', sotpInst: 'Valuation!B60', sotpSettle: 'Valuation!B62', sotpEV: 'Valuation!B64', settleMult: 'Valuation!B65', tpSotp: 'Valuation!B67',
    settle27: 'Valuation!B76', nvtMult: 'Valuation!B77', nvtMC: 'Valuation!B80', tpNvt: 'Valuation!B81',
    wSotp: 'Valuation!B87', wNvt: 'Valuation!B88', wDcf: 'Valuation!B89', wCheck: 'Valuation!B90', tp: 'Valuation!B91', upside: 'Valuation!B92', pool: 'Valuation!B93', rel: 'Valuation!B94', rating: 'Valuation!B95',
    bearTP: 'Valuation!B109', baseTP: 'Valuation!C109', bullTP: 'Valuation!D109', scenFac: 'Valuation!B100', scenNvt: 'Valuation!B101', scenR: 'Valuation!B102',
    chkWeights: 'Valuation!B129', chkBS: 'Valuation!B130', chkCash: 'Valuation!B131', chkTP: 'Valuation!B132',
    version: 'Cover!B9', updated: 'Cover!B10'
  };
  function rowKeys(sheet, row) { var o = []; for (var i = 0; i < NY; i++) o.push(sheet + '!' + YC(i) + row); return o; }
  var R = {
    newSupply: rowKeys('Drivers', 7), supply: rowKeys('Drivers', 8), etfHold: rowKeys('Drivers', 12), etfFlow: rowKeys('Drivers', 13), lthSupply: rowKeys('Drivers', 14), lthAcc: rowKeys('Drivers', 15),
    corpHold: rowKeys('Drivers', 16), corpFlow: rowKeys('Drivers', 17), tradable: rowKeys('Drivers', 18), txCount: rowKeys('Drivers', 20), feeRate: rowKeys('Drivers', 21), fees: rowKeys('Drivers', 22),
    avgPrice: rowKeys('Drivers', 23), blockVal: rowKeys('Drivers', 25), minerRev: rowKeys('Drivers', 26), hashrate: rowKeys('Drivers', 27), unitCost: rowKeys('Drivers', 28), minerCost: rowKeys('Drivers', 29),
    settled: rowKeys('Drivers', 30), stablecoins: rowKeys('Drivers', 31), realPrice: rowKeys('Drivers', 39), realCap: rowKeys('Drivers', 40),
    minerGM: rowKeys('IS', 8), secBudget: rowKeys('IS', 11), mvrvY: rowKeys('IS', 14), nvtY: rowKeys('IS', 15), sellPressure: rowKeys('IS', 16), netBuy: rowKeys('IS', 17), netLiq: rowKeys('IS', 18),
    cumLiq: rowKeys('IS', 19), inflation: rowKeys('IS', 22), feeShare: rowKeys('IS', 23), minerInv: rowKeys('IS', 29),
    sellRate: rowKeys('CF', 6), minerSell: rowKeys('CF', 7), cfEnd: rowKeys('CF', 21),
    bsHold: rowKeys('BS', 14), balance: rowKeys('BS', 27), bsCheck: rowKeys('BS', 28), cashCheck: rowKeys('CF', 26),
    consSettle: rowKeys('Estimate Changes', 7), consEtf: rowKeys('Estimate Changes', 12), consMinerRev: rowKeys('Estimate Changes', 17), consGM: rowKeys('Estimate Changes', 22), consSupply: rowKeys('Estimate Changes', 27),
    consFees: rowKeys('Estimate Changes', 32), consPrice: rowKeys('Estimate Changes', 37),
    pvCF: ['Valuation!F30', 'Valuation!G30', 'Valuation!H30', 'Valuation!I30', 'Valuation!J30', 'Valuation!K30', 'Valuation!L30'],
    discFactor: ['Valuation!F29', 'Valuation!G29', 'Valuation!H29', 'Valuation!I29', 'Valuation!J29', 'Valuation!K29', 'Valuation!L29']
  };
  var SOTP = [['数字黄金', 'sotpGold'], ['法币对冲', 'sotpM2'], ['机构配置', 'sotpInst'], ['结算网络', 'sotpSettle']];
  var SENS = { r0: 114, c0: 2, n: 7, sheet: 'Valuation', hdrRow: 113 };

  // 模型视图输入面板（分组）— 与工作簿单元格双向绑定
  var INPUTS = [
    { key: 'price', label: '现货价格 (USD)', group: '市场', fmt: 'usd2', step: 50 },
    { key: 'pool', label: '基准池平均上行空间', group: '市场', fmt: 'p1', step: 0.005, slider: [0, 0.30, 0.005] },
    { key: 'goldVal', label: '黄金市值 ($B)', group: '分部估值', fmt: 'n0', step: 100 },
    { key: 'goldShare', label: 'BTC 占黄金市值比', group: '分部估值', fmt: 'p1', step: 0.0025, slider: [0, 0.10, 0.0025] },
    { key: 'm2', label: '全球 M2 ($B)', group: '分部估值', fmt: 'n0', step: 1000 },
    { key: 'm2Share', label: 'BTC 占 M2 比', group: '分部估值', fmt: 'p2', step: 0.001, slider: [0, 0.01, 0.001] },
    { key: 'aum', label: '全球机构管理资产 ($B)', group: '分部估值', fmt: 'n0', step: 1000 },
    { key: 'aumShare', label: '机构配置比例', group: '分部估值', fmt: 'p2', step: 0.001, slider: [0, 0.01, 0.001] },
    { key: 'settleMult', label: '结算倍数 (分部内)', group: '分部估值', fmt: 'mult', step: 1, slider: [5, 80, 1] },
    { key: 'rf', label: '无风险利率', group: '要求回报率', fmt: 'p2', step: 0.0025, slider: [0.01, 0.07, 0.0025] },
    { key: 'erp', label: '股权风险溢价', group: '要求回报率', fmt: 'p2', step: 0.0025, slider: [0.02, 0.08, 0.0025] },
    { key: 'beta', label: 'Beta (对纳斯达克 100)', group: '要求回报率', fmt: 'n2', step: 0.05, slider: [0.5, 3.0, 0.05] },
    { key: 'prem', label: '加密风险溢价', group: '要求回报率', fmt: 'p2', step: 0.0025, slider: [0, 0.10, 0.0025] },
    { key: 'exitNvt', label: '退出 NVT 倍数', group: '要求回报率', fmt: 'mult', step: 5, slider: [10, 120, 5] },
    { key: 'wSotp', label: '权重 — 分部估值', group: '方法权重', fmt: 'p1', step: 0.05, slider: [0, 1, 0.05] },
    { key: 'wNvt', label: '权重 — NVT', group: '方法权重', fmt: 'p1', step: 0.05, slider: [0, 1, 0.05] },
    { key: 'wDcf', label: '权重 — 折现模型', group: '方法权重', fmt: 'p1', step: 0.05, slider: [0, 1, 0.05] },
    { key: 'nvtMult', label: '目标 NVT (FY2027E)', group: 'NVT', fmt: 'mult', step: 1, slider: [10, 120, 1] }
  ];

  function get(wb, key) { var p = key.split('!'); return wb.index[p[0]].cells[p[1]].v; }
  function set(wb, key, v) { var p = key.split('!'); wb.index[p[0]].cells[p[1]].v = v; }
  function snapshotInputs(wb) {
    var o = {};
    wb.sheets.forEach(function (sh) { Object.keys(sh.cells).forEach(function (a) { var c = sh.cells[a]; if (c.ed) o[sh.name + '!' + a] = c.v; }); });
    return o;
  }
  function restoreInputs(wb, snap) {
    wb.sheets.forEach(function (sh) { Object.keys(sh.cells).forEach(function (a) { var k = sh.name + '!' + a; if (snap[k] !== undefined && sh.cells[a].ed) sh.cells[a].v = snap[k]; }); });
  }
  function allValues(wb, ctx) {
    var o = {};
    wb.sheets.forEach(function (sh) { o[sh.name] = {}; Object.keys(sh.cells).forEach(function (a) { var c = sh.cells[a]; o[sh.name][a] = { v: c.f ? ctx.get(sh.name, a) : c.v, f: c.f || null, fmt: c.fmt, kind: XL.kindOf(c), s: c.s, b: !!c.b, i: !!c.i, ed: !!c.ed }; }); });
    return o;
  }
  function formulaCount(wb) { var n = 0; wb.sheets.forEach(function (sh) { Object.keys(sh.cells).forEach(function (a) { if (sh.cells[a].f) n++; }); }); return n; }

  return {
    YEARS: YEARS, HIST: HIST, YC: YC, yearLabel: yearLabel, build: build, K: K, R: R, SOTP: SOTP, SENS: SENS, INPUTS: INPUTS, sheetZh: function (n) { return SHEET_ZH[n] || n; },
    todayISO: todayISO,
    appendHistory: appendHistory, appendLog: appendLog, get: get, set: set, snapshotInputs: snapshotInputs, restoreInputs: restoreInputs, allValues: allValues, formulaCount: formulaCount
  };
})();
if (typeof module !== 'undefined') module.exports = MODEL;
