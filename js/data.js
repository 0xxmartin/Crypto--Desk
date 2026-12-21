/* ------------------------------------------------------------------
   DATA：写死的示例数据 — 行情、新闻、转写稿、工作流（BTC 版，中文界面）
   行情与新闻快照更新至 2026-12-06 13:50 (UTC+8)，来源见各条新闻；仅作演示
------------------------------------------------------------------- */
var DATA = (function () {
  'use strict';
  function rng(seed) { var s = seed >>> 0; return function () { s = (s + 0x6D2B79F5) >>> 0; var t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function sparks(seed, n, drift) { var r = rng(seed), a = [], v = 0; for (var i = 0; i < n; i++) { v += (r() - 0.5 + (drift || 0)) * 2; a.push(v); } return a; }

  var stocks = [
    { t: 'BTC', n: 'Bitcoin', p: 47070.51, d: 0, chg: 7.59, src: 'HY 行情', cap: 940.0, s: 11, asof: '12/7 10:55 UTC+8 快照' },
    { t: 'ETH', n: 'Ethereum', p: 1463.67, d: 2, chg: 6.78, src: 'HY 行情', cap: 176.5, s: 22, asof: '12/7 10:55 UTC+8 快照' },
    { t: 'SOL', n: 'Solana', p: 61.54, d: 2, chg: 3.79, src: 'HY 行情', cap: 36.4, s: 33, asof: '12/7 10:55 UTC+8 快照' },
    { t: 'XRP', n: 'XRP', p: 0.7798, d: 4, chg: 5.00, src: '延迟 15m', cap: 49.0, s: 44, asof: '12/7 10:55 UTC+8 快照' },
    { t: 'BNB', n: 'BNB', p: 461.19, d: 2, chg: 5.84, src: 'HY 行情', cap: 60.4, s: 55, asof: '12/7 10:55 UTC+8 快照' },
    { t: 'DOGE', n: 'Dogecoin', p: 0.04965, d: 5, chg: 10.02, src: '供应商 B', cap: 7.3, s: 66, asof: '12/7 10:55 UTC+8 快照' },
    { t: 'ZEC', n: 'Zcash', p: 804.47, d: 2, chg: -1.12, src: '供应商 B', cap: 13.6, s: 77, asof: '12/7 10:55 UTC+8 快照' },
    { t: 'HYPE', n: 'Hyperliquid', p: 62.04, d: 2, chg: 2.50, src: '延迟 15m', cap: 14.4, s: 88, asof: '12/7 10:55 UTC+8 快照' },
    { t: 'UNI', n: 'Uniswap', p: 3.993, d: 3, chg: 0.30, src: 'Gate', cap: 2.5, s: 99, asof: '12/18 17:29 UTC+8 快照' },
    { t: 'OKB', n: 'OKB', p: 77.82, d: 2, chg: -2.54, src: 'Gate', cap: 13.4, s: 111, asof: '12/18 17:29 UTC+8 快照' }
  ];
  stocks.forEach(function (s) { s.spark = sparks(s.s, 28, s.chg / 40); });

  // 64 根 BTC 日线（2026-10-04 至 2026-12-06），按锚点插值 + 噪声；末两天为 12/5 暴跌与 12/6 反弹
  var candles = (function () {
    var r = rng(4242), out = [], anchors = [[0, 84000], [13, 82600], [30, 80000], [40, 74000], [50, 70000], [59, 61600], [60, 57300], [61, 50800], [62, 44246], [63, 43790]];
    function base(i) { for (var k = 1; k < anchors.length; k++) { if (i <= anchors[k][0]) { var a = anchors[k - 1], b = anchors[k]; return a[1] + (b[1] - a[1]) * (i - a[0]) / (b[0] - a[0]); } } return anchors[anchors.length - 1][1]; }
    var d = new Date(2026, 9, 4), prev = 84300;
    for (var i = 0; i < 64; i++) {
      var b = base(i), o = prev, c = b + (r() - 0.5) * b * 0.03, h = Math.max(o, c) * (1 + r() * 0.014), l = Math.min(o, c) * (1 - r() * 0.018);
      if (i === 62) { l = 41399; h = 52775; }
      if (i === 63) { o = 44246; c = 43790; h = 45427; l = 40842; }
      out.push({ d: d.toISOString().slice(0, 10), o: Math.round(o), h: Math.round(h), l: Math.round(l), c: Math.round(c), v: Math.round(60 + r() * 90) });
      prev = c; d.setDate(d.getDate() + 1);
    }
    var ev = { 30: '11 月开局 ≈ $80k', 59: '11 月 −23%，2022 年 6 月以来最差', 61: '跌破 $50,000', 62: '12/5 低点 $41,399 · 24h 爆仓 $22 亿', 63: '12/6 反弹至 $43.8k' };
    out.forEach(function (x, k) { x.ev = ev[k] || null; });
    return out;
  })();

  var news = [
    { id: 'n1', t: '13:41', src: '每日经济新闻', h: '12 月 6 日加密货币继续跳水：比特币 4 天内从 6 万美元上方跌至不足 4.3 万美元，ETH 跌超 7%、SOL 跌超 2%、HYPE 跌近 5%；24 小时 216,839 人爆仓、金额 12.64 亿美元', tags: ['行情', '杠杆', '清算'], drv: ['#1'], ai: '多单爆仓占比约三分之二，最大单笔 1,192 万美元；杠杆出清尚未结束，机构需求仍是定价核心。驱动因子 #1 维持风险。', tone: -1 },
    { id: 'n2', t: '13:22', src: '证券时报', h: 'Anthropic 与 OpenAI 宣布把后量子密码迁移提前至 2027 年上半年；苹果、谷歌、甲骨文、Cloudflare 等联合呼吁加快采用抗量子加密标准', tags: ['安全', '量子', '监管'], drv: ['#2'], ai: '两家公司强调当前弱点“不构成即时威胁”，但迁移提前意味着安全溢价将被持续重估；驱动因子 #2 保持关注，突发快讯后转为风险。', tone: -1 },
    { id: 'n3', t: '12:58', src: '新浪财经', h: '现货比特币 ETF 12 月 4 日净流出 5.357 亿美元、12 月 3 日流出 7.156 亿美元；截至 12 月 4 日的一周累计净流出 18 亿美元，IBIT 约占 85%', tags: ['ETF', '机构资金'], drv: ['#1'], ai: '过去 48 小时 ETF 净流出已超 12.5 亿美元；FY26E ETF 净流入 −12 万枚 BTC 的假设面临继续下修风险。', tone: -1 },
    { id: 'n4', t: '12:30', src: '经济观察网', h: '美联储 12 月 9 日利率决议临近，市场充分计入加息 25bp；11 月非农意外减少 6,000 人（预期 +9 万），美元指数一度升至 105.16、10Y 美债收于 5% 上方', tags: ['宏观', '美联储', '利率'], drv: ['#1', '#4'], ai: '无风险利率与风险溢价同时抬升；模型 5.02% 的无风险利率假设与市场一致，但需关注 12 月 9 日决议。', tone: -1 },
    { id: 'n5', t: '11:52', src: '链上监测', h: '12 月 5 日约 13.3 万枚 BTC（约 69 亿美元）流入交易所，为 2022 年 FTX 崩盘以来最大单日流入；持币者 12 月 3 日实现亏损约 40 亿美元创纪录', tags: ['链上', '供给'], drv: ['#3'], ai: '交易所流入通常意味着抛售准备；平均持仓成本约 5.2 万美元、当前浮亏约 20%，上一轮同等浮亏出现在 2015/2018/2022 年底部。', tone: -1 },
    { id: 'n6', t: '11:10', src: 'CoinGlass', h: '12 月 6 日 07:05（UTC+8）BTC 报 42,903 美元，24 小时下跌 5.61%，区间 40,797–46,102 美元；恐慌与贪婪指数跌至 8/100，创近期新低', tags: ['行情', '情绪'], drv: ['#4'], ai: '极度恐慌往往伴随暴力反弹，但不等于基本面拐点；反弹要确认需看到 ETF 连续净流入。', tone: -1 },
    { id: 'n7', t: '10:48', src: '财联社', h: '大跌后加密资产普遍反弹：比特币涨 3.4% 报 43,708 美元，以太坊涨 6.02% 报 1,365.51 美元，SOL 涨 9.54% 报 59.32 美元', tags: ['行情', '反弹'], drv: ['#1'], ai: '反弹由空头回补与逢低买盘驱动；现货 ETF 未转为净流入前，仍按技术性反弹处理。', tone: 1 },
    { id: 'n8', t: '10:12', src: '腾讯新闻', h: '12 月 3–4 日 4,850 枚早期挖矿 BTC 从沉寂约 17 年的地址转出；本周另有约 4,650 枚早期币首次移动，ZEC 7 日仍涨约 14.8%', tags: ['链上', '轮动'], drv: ['#3'], ai: '地址激活不等于已出售；资金在“受威胁资产”与“安全叙事”之间轮动，需继续监控是否流入交易所。', tone: 0 }
  ];
  var breaking = { id: 'n0', t: '13:59', src: 'HY 快讯', h: '新浪财经引述 Glassnode：约 720 万枚比特币存放在公钥已暴露的地址中，占流通总量近三分之一', tags: ['安全', '量子', '链上'], drv: ['#2'], ai: '公钥暴露供应占比远高于模型假设的 25% 上限，且后量子迁移尚无共识路径；驱动因子 #2 由关注转为风险。', tone: -1, breaking: true };

  var drivers = [
    { id: '#1', name: '机构需求：现货 ETF 转为持续净流入（2027E ≥ +35k BTC）', metric: 'ETF 净流入 2027E', unit: 'BTC', status: '风险', src: ['n3', 'n7'], drvRow: 'etfFlow', yr: 5, fmt: 'n0' },
    { id: '#2', name: '网络安全：安全预算 ≥ $10B 且后量子迁移路线图落地', metric: '安全预算（矿工收入）2026E', unit: '$M', status: '关注', src: ['n2'], drvRow: 'minerRev', yr: 4, fmt: 'n0' },
    { id: '#3', name: '长期持有者：LTH 供应 ≥ 14.5M BTC 且不加速派发', metric: 'LTH 持仓 2026E', unit: 'BTC', status: '正常', src: ['n5', 'n6'], drvRow: 'lthSupply', yr: 4, fmt: 'n0' },
    { id: '#4', name: '链上采用：日均链上结算量 ≥ $30B', metric: '日均结算量 2026E', unit: '$B', status: '关注', src: ['n4', 'n8'], drvRow: 'settled', yr: 4, fmt: 'n1' }
  ];
  var driverLog = [
    { t: '12月6日 14:05', id: '#1', txt: '维持 <b>风险</b>：过去 48 小时现货 ETF 净流出超 12.5 亿美元，12 月 4 日单日流出 5.357 亿美元。' },
    { t: '12月6日 14:05', id: '#4', txt: '设为 <b>关注</b>：恐慌与贪婪指数 8/100，链上结算量与活跃地址仍待电话会验证。' }
  ];

  var transcript = [
    { id: 't01', sp: 'Analyst', spZh: '分析师', t: '00:00', text: '感谢你在暴跌之夜后还抽时间。先从 ETF 说起——这轮赎回是程序化的，还是主动减仓？' },
    { id: 't02', sp: 'Expert', spZh: '专家', t: '00:09', text: '两者都有。前十天大概六成是风险平价和波动率目标的机械减仓，剩下是长仓在年底前的主动去风险。APAC 时段的做市商库存已经被打穿了。' },
    { id: 't03', sp: 'Analyst', spZh: '分析师', t: '00:31', text: 'IBIT 的折价和赎回节奏呢？' },
    { id: 't04', sp: 'Expert', spZh: '专家', t: '00:36', text: '赎回集中在开盘前两小时，折价一度到 60 个基点，创口者把抛压直接传导到现货和永续。只要利率在 5% 以上，这条通道就是单向的。' },
    { id: 't05', sp: 'Analyst', spZh: '分析师', t: '00:58', text: '量子的事。720 万枚公钥暴露的币，真的动不了吗？' },
    { id: 't06', sp: 'Expert', spZh: '专家', t: '01:03', text: '不是动不了，是没得动。P2QRH 这类抗量子地址类型还停留在提案阶段，没有_wallet 敢大规模用；老地址的公钥已经在链上，迁移等于让 600 万枚币同时移动，那本身就是一场事件。' },
    { id: 't07', sp: 'Analyst', spZh: '分析师', t: '01:29', text: '开发者社区对硬分叉或者冻结那些币有共识吗？' },
    { id: 't08', sp: 'Expert', spZh: '专家', t: '01:33', text: '完全没有。冻结是不可接受的先例，硬分叉也没有时间表。NSA 的警告是针对政府系统的，被市场套到了 BTC 头上。真正的影响是溢价的重新定价，不是技术本身。' },
    { id: 't09', sp: 'Analyst', spZh: '分析师', t: '01:55', text: '矿工这边——价格跌到 44,000，算力和关机价是什么情况？' },
    { id: 't10', sp: 'Expert', spZh: '专家', t: '02:00', text: 'hash price 跌了六成。S19 这一代机型已经低于关机价，理论上有 15% 到 20% 的算力会在两周内下线，但 11 月那批新机器效率高，还能撑到 36,000 左右。' },
    { id: 't11', sp: 'Analyst', spZh: '分析师', t: '02:24', text: '矿工在抛吗？' },
    { id: 't12', sp: 'Expert', spZh: '专家', t: '02:31', text: '公共矿工基本按日全卖，上市矿企为了覆盖债务甚至卖出了库存。Q4 矿工净卖出大概相当于新增供应的 105%，短期这是额外的供给。' },
    { id: 't13', sp: 'Analyst', spZh: '分析师', t: '02:52', text: '2026 年全年的安全预算你怎么看？' },
    { id: 't14', sp: 'Expert', spZh: '专家', t: '02:57', text: '按现在的价格，区块奖励加手续费大概 110 亿美元，比 2025 年少三分之一。2028 年减半后如果价格没回到 7 万以上，安全预算率会掉到 0.4% 以下。' },
    { id: 't15', sp: 'Analyst', spZh: '分析师', t: '03:19', text: '长期持有者呢？那 4,850 枚早期币的异动怎么看？' },
    { id: 't16', sp: 'Expert', spZh: '专家', t: '03:23', text: '早期地址的异动更可能是整理钱包，链上没有进入交易所的痕迹。真正该看的是 1,000 到 10,000 枚的 wallets——它们的利润率只剩 5.7%，如果跌到盈亏平衡，这一组会从积累者变成供给方。' },
    { id: 't17', sp: 'Analyst', spZh: '分析师', t: '03:44', text: '所以 LTH 明年还是净积累？' },
    { id: 't18', sp: 'Expert', spZh: '专家', t: '03:48', text: '我预计 2026 年 LTH 净积累大概 9 万枚，不是街上的 15 万。2027 年如果价格企稳会回到 12 万左右，但别指望他们像 2024 年那样吸收新增供应。' },
    { id: 't19', sp: 'Analyst', spZh: '分析师', t: '04:05', text: '企业财库呢？Strategy 这些。' },
    { id: 't20', sp: 'Expert', spZh: '专家', t: '04:11', text: '它们 2026 年是净卖方，mNAV 跌到 1 以下就没有增发买入的空间。模型里应该按净卖出 5 万枚来算，别再给它们配置溢价。' },
    { id: 't21', sp: 'Analyst', spZh: '分析师', t: '04:30', text: 'ETF 明年能回到净流入吗？' },
    { id: 't22', sp: 'Expert', spZh: '专家', t: '04:35', text: '要等降息周期。基准情形我给 3.5 万枚，不是街上的 9 万——机构不是长期持有者，他们只做交易，通道进来快出去也快。' },
    { id: 't23', sp: 'Analyst', spZh: '分析师', t: '04:55', text: '如果 ETF 只回来一半，分部估值里的黄金份额该怎么看？' },
    { id: 't24', sp: 'Expert', spZh: '专家', t: '05:01', text: '黄金涨它跌，说明“数字黄金”的叙事被打破了，至少在加息周期里。我会把 BTC 占黄金市值的比例从 2.5% 降到 2%，并给要求回报率多加 100 个基点的安全溢价。' },
    { id: 't25', sp: 'Analyst', spZh: '分析师', t: '05:27', text: '明白了，非常有帮助。还有什么我漏掉的？' },
    { id: 't26', sp: 'Expert', spZh: '专家', t: '05:32', text: '一件事：恐惧与贪婪 8 是极端读数，历史上这种位置会有暴力反弹，但那不是基本面拐点。在 ETF 连续五天净流入之前，不要把反弹当成趋势。' }
  ];

  var call = {
    title: '专家观点 — ETF 赎回、后量子迁移与矿工压力',
    speaker: '前头部矿企战略负责人',
    date: '2026-12-06',
    source: '内置演示转写稿 · 2026-12-06 · 非实时数据',
    disclaimer: '演示转写稿，非真实录音'
  };

  var seedNotes = [
    { id: 'b1', text: '2026 年安全预算约 110 亿美元，较 2025 年下降三分之一；2028 年减半后安全预算率可能跌破 0.4%。', src: ['t14'], mr: true, drv: '#2' },
    { id: 'b2', text: 'LTH 2026 年净积累约 9 万枚（街上是 15 万）；2027 年回到 12 万左右。', src: ['t18'], mr: true, drv: '#3' }
  ];

  var files = [
    { id: 'f1', name: '研究', type: 'dir', open: true, children: [
      { id: 'f2', name: 'BTC_投资论点.md', type: 'file' },
      { id: 'f3', name: 'BTC_Model_v1.xlsx', type: 'file', model: true },
      { id: 'f4', name: '自选交易对.csv', type: 'file' }
    ] },
    { id: 'f5', name: '观点', type: 'dir', open: true, children: [
      { id: 'f6', name: '现货ETF流日报.pdf', type: 'file' },
      { id: 'f7', name: '专家观点_2026-12-06_原文.txt', type: 'file' }
    ] },
    { id: 'f8', name: '链上·宏观', type: 'dir', open: true, children: [
      { id: 'f9', name: 'daily_rates.json', type: 'file' }
    ] }
  ];

  var actions = [
    { id: 'brief', n: 1, title: '行情与费率扫描', short: '24h 行情、资金费率、OI、情绪与关键价位', time: 14 * 3600 + 5 * 60, clock: '14:05', prereq: [], file: { dir: '研究', name: '行情扫描_2026-12-06.md' },
      reads: [{ k: 'live', t: '实时行情 — 10 个交易对 24h 涨跌、区间与成交额' }, { k: 'deriv', t: '永续衍生品 — 标记价、资金费率、OI、多空比、主动买卖' }, { k: 'chain', t: '情绪与链上 — 恐惧贪婪、ETF 流、爆仓、交易所流向' }, { k: 'news', t: '资讯流（全部条目 + 快讯）' }],
      produces: [{ k: 'file', t: '研究 / 行情扫描_2026-12-06.md' }, { k: 'flag', t: '关键价位与触发信号清单' }],
      steps: ['拉取 10 个交易对 24h 行情', '读取永续资金费率、OI 与多空比', '由 K 线与 ATR 推导关键价位', '扫描资讯流并标记驱动因子', '生成带引用的扫描报告'] },
    { id: 'prep', n: 2, title: '催化剂清单', short: '资金费结算、关键价位与待验证清单', time: 16 * 3600, clock: '16:00', prereq: ['brief'], file: { dir: '研究', name: '催化剂清单.md' },
      reads: [{ k: 'file', t: '研究 / 行情扫描_2026-12-06.md' }, { k: 'deriv', t: '资金费率结算时点与当前费率' }, { k: 'lvl', t: '关键价位 — 实时推导的阻力与支撑' }, { k: 'model', t: 'BTC_Model_v1.xlsx — Valuation!B52:B65' }],
      produces: [{ k: 'file', t: '研究 / 催化剂清单.md' }, { k: 'flag', t: '事件 → 驱动因子映射 + 模型与一致预期差异' }],
      steps: ['加载行情扫描结果', '列出未来三次资金费结算时点', '对比一致预期与模型预测', '按驱动因子排序待验证项'] },
    { id: 'notes', n: 3, title: '观点纪要', short: '把被引用的句子整理成结构化笔记', time: 17 * 3600 + 5 * 60, clock: '17:05', prereq: ['prep'], file: { dir: '观点', name: '观点纪要_2026-12-06.md' },
      reads: [{ k: 'tr', t: '观点 / 专家观点原文（26 句）' }, { k: 'notes', t: '观点笔记 — 被引用的要点（模型相关）' }],
      produces: [{ k: 'file', t: '观点 / 观点纪要_2026-12-06.md' }, { k: 'flag', t: '按驱动因子打标、供“更新估值模型”使用的结论' }],
      steps: ['解析观点原文与发言人', '提取被引用的要点', '按驱动因子聚类', '把结论映射到模型输入'] },
    { id: 'model', n: 4, title: '更新估值模型', short: '应用输入、重算、检查、保存 v2', time: 19 * 3600, clock: '19:00', prereq: ['notes'], file: { dir: '研究', name: 'BTC_Model_v2.xlsx' },
      reads: [{ k: 'file', t: '观点 / 观点纪要_2026-12-06.md' }, { k: 'model', t: 'BTC_Model_v1.xlsx — 1,243 个公式，7 张表' }, { k: 'news', t: '当日资讯流与快讯摘要' }],
      produces: [{ k: 'file', t: '研究 / BTC_Model_v2.xlsx（已更新）' }, { k: 'flag', t: '保存版本 v2 + 预期变动日志' }],
      steps: ['把纪要映射到驱动因子', '提出输入变动', '重算工作簿', '检查供需平衡、余额一致与权重', '保存版本 v2'] },
    { id: 'export', n: 5, title: '导出 Excel', short: '冻结快照并登记到产出', time: 22 * 3600, clock: '22:00', prereq: ['model'], file: { dir: '研究', name: 'BTC_Model_v2_export.xlsx' },
      reads: [{ k: 'model', t: '已保存版本 v2 — 全部 7 张表' }, { k: 'chk', t: '工作簿检查（供需平衡、余额一致、权重）' }],
      produces: [{ k: 'file', t: '研究 / BTC_Model_v2_export.xlsx（新建）' }, { k: 'flag', t: '产出时间线条目 + 仪表盘' }],
      steps: ['校验工作簿检查项', '冻结每个单元格的快照', '写入 7 张表（含公式与格式）', '校验公式与冻结窗格', '在产出中登记导出'] },
    { id: 'pm', n: 6, title: '风控质询', short: '估值压力测试 + 持仓杠杆与强平风险', time: 23 * 3600 + 30 * 60, clock: '23:30', prereq: ['export'], file: { dir: '研究', name: '风控质询_回复.md' }, danger: true,
      reads: [{ k: 'model', t: '已保存版本 v2 的假设' }, { k: 'plan', t: '交易计划 — 当前方向、杠杆、强平价与资金费成本' }, { k: 'file', t: 'BTC_投资论点.md — 驱动因子 #1–#4' }],
      produces: [{ k: 'file', t: '研究 / 风控质询_回复.md' }, { k: 'flag', t: '估值压力回答 + 持仓风险回答' }],
      steps: ['加载风控问题', '压力测试 ETF 赎回与要求回报率（what-if）', '按现价运行反向折现', '读取交易计划的杠杆与强平距离', '撰写带单元格引用的回答'] }
  ];

  var pmQuestions = [
    { q: '估值压力：如果 ETF 赎回延续、加密风险溢价再升 300 个基点，目标价是多少？中长期判断还成立吗？', kind: 'stress' },
    { q: '持仓风险：按当前交易计划的杠杆，止损位会不会先被强平？资金费成本会不会吃掉预期收益？', kind: 'position' }
  ];

  var session = { date: '周一, 2026-12-07', dateCn: '2026 年 12 月 7 日 周一', short: '2026-12-07', tz: 'UTC+8', ic: 24 * 3600, start: 13 * 3600 + 58 * 60 };

  /* ------------------------------------------------------------------
     交易台：从“研究报告”延伸到“可执行决策”的数据层
     - 现价与 24h 区间随 CoinGecko 刷新；其余为 12/6 13:50 (UTC+8) 演示快照
     - ATR / 区间位置由 K 线计算，不手写，避免与图表脱节
  ------------------------------------------------------------------- */
  var lastCandle = candles[candles.length - 1];
  var atr14 = (function () {
    var tr = [];
    for (var i = 1; i < candles.length; i++) {
      var c = candles[i], p = candles[i - 1].c;
      tr.push(Math.max(c.h - c.l, Math.abs(c.h - p), Math.abs(c.l - p)));
    }
    var a = tr.slice(-14);
    return a.reduce(function (x, y) { return x + y; }, 0) / a.length;
  })();

  // 交易计划视图（关键价位 / 触发信号 / 交易方案）已全部由实时 K 线推导，不再保留写死的静态价位与方案。
  // 这里只保留「链上·资讯」视图的每日快照微数据（由 daily.js 覆盖更新）与 24h 区间。
  var trade = {
    asof: '12月7日 10:55 (UTC+8)',
    micro: [
      { k: '永续资金费率', v: '−0.031%', d: '每 8 小时 · 空头付费', tone: 0, note: '拥挤度回落，空头回补可成为反弹燃料', src: '币安永续 · 演示快照' },
      { k: '未平仓量 OI', v: '$28.4B', d: '24h −12.3%', tone: -1, note: '爆仓后去杠杆；反弹若伴随 OI 下降，多为回补而非新多', src: '衍生品 · 演示快照' },
      { k: '24h 爆仓', v: '$12.64 亿', d: '多单约 2/3 · 21.7 万人', tone: -1, note: '最大单笔 $1,192 万；清算密集带在 41,400 下方', src: 'n1 / CoinGlass' },
      { k: '现货 ETF 净流', v: '−$5.357 亿', d: '12/4 · 周累计 −$18 亿', tone: -1, note: 'IBIT 占约 85%；连续净流入是趋势确认的硬指标', src: 'n3 / 证券时报' },
      { k: '交易所净流', v: '+13.3 万 BTC', d: '12/5 · 约 $69 亿', tone: -1, note: '2022 FTX 以来最大单日流入，构成短期潜在抛压', src: 'n5 / 链上监测' },
      { k: 'MVRV / 成本', v: '0.84×', d: '实现价 ≈ $52,000', tone: 0, note: '整体浮亏约 20%；同等浮亏历史上接近周期底部区域', src: 'n5 / HY 估算' },
      { k: '恐惧与贪婪', v: '8 / 100', d: '极度恐惧', tone: 0, note: '极端读数常伴暴力反弹，但不等于基本面拐点', src: 'n6 / CoinGlass' },
      { k: 'ATR(14) 日线', v: '$' + Math.round(atr14).toLocaleString('en-US'), d: '≈ ' + (atr14 / lastCandle.c * 100).toFixed(1) + '% 波动', tone: 0, note: '波动极大：止损不宜超过 0.5 ATR，仓位由止损距离反推', src: 'HY 由 64 日 K 线计算' }
    ],
    h24: { hi: lastCandle.h, lo: lastCandle.l },
    atr14: atr14
  };

  return { stocks: stocks, candles: candles, news: news, breaking: breaking, drivers: drivers, driverLog: driverLog, transcript: transcript, call: call, seedNotes: seedNotes, files: files, actions: actions, pmQuestions: pmQuestions, session: session, trade: trade, rng: rng, sparks: sparks };
})();

/* 每日自动更新覆盖层：js/daily.js 在 data.js 之前加载。
   只覆盖明确给出的字段，未给出的沿用演示快照，保证页面永不空白。 */
(function () {
  var D = window.DAILY;
  if (!D || !D.generatedAt) return;
  var MI = { funding: 0, oi: 1, liquidation: 2, etfFlow: 3, exchangeFlow: 4, mvrv: 5, fearGreed: 6, atr: 7 };
  if (D.stocks) {
    Object.keys(D.stocks).forEach(function (ticker) {
      var s = DATA.stocks.filter(function (x) { return x.t === ticker; })[0], q = D.stocks[ticker];
      if (!s || !q) return;
      if (typeof q.p === 'number' && isFinite(q.p)) s.p = q.p;
      if (typeof q.chg === 'number' && isFinite(q.chg)) s.chg = q.chg;
      if (q.src) s.src = q.src;
      if (q.asof) s.asof = q.asof;
    });
  }
  if (D.news && D.news.length) DATA.news = D.news.slice();
  // 有当日数据时，演示突发（写死 12/6 13:59）不得再冒充今日快讯；
  // 只有 daily.js 明确提供 breaking 时才显示，否则禁用。
  if (D.breaking !== undefined) DATA.breaking = D.breaking;
  else if (D.news && D.news.length) DATA.breaking = null;
  if (D.trade) {
    var t = DATA.trade;
    if (D.trade.asof) t.asof = D.trade.asof;
    if (D.trade.h24) {
      if (isFinite(D.trade.h24.hi)) t.h24.hi = D.trade.h24.hi;
      if (isFinite(D.trade.h24.lo)) t.h24.lo = D.trade.h24.lo;
      var cl = DATA.candles[DATA.candles.length - 1];
      if (cl) {
        // 用当日真实 24h 高低 + 现价重建最后一根，并把日期推进到今天。
        // 历史序列无实时接口（被网络策略拦截），仅最后一根为当日真实数据。
        var px = DATA.stocks[0].p;
        cl.d = (D.generatedAt || '').slice(0, 10) || cl.d;
        cl.o = Math.round(t.h24.lo); cl.c = Math.round(px);
        cl.h = Math.round(t.h24.hi); cl.l = Math.round(t.h24.lo);
        cl.ev = '当日实时 · 24h ' + Math.round(t.h24.lo).toLocaleString() + '–' + Math.round(t.h24.hi).toLocaleString();
        // 若 daily.js 显式给出当日真实 OHLC 则以其为准
        var cl2 = D.candlesLast;
        if (cl2) {
          if (cl2.d) cl.d = cl2.d;
          if (isFinite(cl2.o)) cl.o = Math.round(cl2.o);
          if (isFinite(cl2.h)) cl.h = Math.round(cl2.h);
          if (isFinite(cl2.l)) cl.l = Math.round(cl2.l);
          if (isFinite(cl2.c)) cl.c = Math.round(cl2.c);
          if (cl2.ev) cl.ev = cl2.ev;
        }
        DATA.candleLive = true;
      }
    }
    if (D.trade.micro) {
      Object.keys(D.trade.micro).forEach(function (k) {
        var i = MI[k], x = D.trade.micro[k];
        if (i === undefined || !x) return;
        ['v', 'd', 'note', 'src'].forEach(function (f) { if (x[f]) t.micro[i][f] = x[f]; });
        t.micro[i].stale = !!x.stale;
      });
    }
  }
  if (D.transcript && D.transcript.length) DATA.transcript = D.transcript;
  if (D.seedNotes && D.seedNotes.length) DATA.seedNotes = D.seedNotes;
  if (D.call) {
    Object.keys(D.call).forEach(function (k) {
      if (typeof D.call[k] === 'string' && D.call[k]) DATA.call[k] = D.call[k];
    });
    var cd = DATA.call.date;
    if (/^\d{4}-\d{2}-\d{2}$/.test(cd)) {
      var rename = function (o) {
        if (!o || typeof o !== 'object') return;
        if (Array.isArray(o)) { o.forEach(rename); return; }
        Object.keys(o).forEach(function (k) {
          if (typeof o[k] === 'string') o[k] = o[k].replace(/2026-12-06/g, cd);
          else if (o[k] && typeof o[k] === 'object') rename(o[k]);
        });
      };
      rename(DATA.actions); rename(DATA.files);
    }
  }
  // 论点跟踪：从当日真实资金/情绪数据推导驱动因子状态，替换写死的 12/6 状态。
  // 优先级：daily.js 若显式给出 D.drivers / D.driverStatus / D.driverLog 则以其为准。
  var mic = (D.trade && D.trade.micro) || {};
  function num(s) { var m = String(s || '').match(/-?[\d.]+/); return m ? parseFloat(m[0]) : null; }
  function derive() {
    var st = {};
    var etf = mic.etfFlow ? (mic.etfFlow.v || '') : '';
    // ETF 净流：带 + / 净流入 → 关注（单日转正不足以判正常）；负 → 风险
    st['#1'] = /\+|净流入|转正/.test(etf) ? '关注' : '风险';
    // 网络安全：沿用关注；当日若有量子/安全类新闻则升为风险
    var secHit = (D.news || []).some(function (n) { return /量子|安全|公钥|后量子/.test(n.h || ''); });
    st['#2'] = secHit ? '风险' : '关注';
    // 长期持有者：价格站上实现价估算(MVRV<1 为正常区)，否则关注
    var mvrv = num(mic.mvrv ? mic.mvrv.v : '');
    st['#3'] = (mvrv !== null && mvrv < 1) ? '正常' : '关注';
    // 链上采用：恐惧贪婪极低 → 关注，否则正常
    var fg = num(mic.fearGreed ? mic.fearGreed.v : '');
    st['#4'] = (fg !== null && fg < 20) ? '关注' : '正常';
    return st;
  }
  var derived = derive();
  var _g = (D.generatedAt || '').match(/(\d{4})-(\d{2})-(\d{2})\s+(\d{2}:\d{2})/);
  var when = _g ? (parseInt(_g[2], 10) + '月' + parseInt(_g[3], 10) + '日 ' + _g[4]) : '当日';
  var log = [];
  if (mic.etfFlow) log.push({ t: when, id: '#1', txt: 'ETF 最新读数 <b>' + (mic.etfFlow.v || '—') + '</b>（' + (mic.etfFlow.d || '') + '）；' + (derived['#1'] === '关注' ? '单日转正，状态设为 <b>关注</b>，需连续净流入确认。' : '仍为净流出，维持 <b>风险</b>。') });
  if (mic.fearGreed) log.push({ t: when, id: '#4', txt: '恐惧贪婪 <b>' + (mic.fearGreed.v || '—') + '</b>（' + (mic.fearGreed.d || '') + '）；情绪处极端区间，链上采用维持 <b>' + derived['#4'] + '</b>。' });
  if (derived['#2'] === '风险') log.push({ t: when, id: '#2', txt: '当日新闻出现量子/安全相关进展，安全溢价需重估，状态设为 <b>风险</b>。' });
  if (D.driverStatus) DATA.driverStatus = D.driverStatus;
  else if (D.news && D.news.length) { DATA.driverStatus = derived; DATA.driverLog = D.driverLog || log; }
  if (D.driverLog) DATA.driverLog = D.driverLog;
  DATA.driversDerived = !!(D.news && D.news.length && !D.driverStatus);
  // 驱动因子的新闻引用改指向当日新闻 id，避免跳转到已不存在的旧新闻。
  if (D.news && D.news.length) {
    var ids = D.news.map(function (n) { return n.id; });
    DATA.drivers.forEach(function (d) {
      d.src = d.src.map(function (old) { return ids.indexOf(old) >= 0 ? old : (ids[0] || old); });
    });
  }
  DATA.dailyAt = D.generatedAt;
})();
