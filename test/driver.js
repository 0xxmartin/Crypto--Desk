// Browser-side test driver for the crypto desk.
// test/harness.html#<step>  — runs steps in order up to <step>, then reports in document.title
(async function () {
  var f = document.getElementById('f');
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  await new Promise(function (r) { if (f.contentDocument && f.contentDocument.readyState === 'complete' && f.contentWindow.APP && f.contentWindow.APP.state) r(); else f.addEventListener('load', function () { setTimeout(r, 300); }); });
  await wait(1500);
  var w = f.contentWindow, A = w.APP, C = w.CRYPTO, errs = [], log = [];
  var q = function (s) { return w.document.querySelector(s); };
  var qa = function (s) { return Array.prototype.slice.call(w.document.querySelectorAll(s)); };
  var click = function (sel) { var el = q(sel); if (!el) throw new Error('no element ' + sel); el.click(); };
  var txt = function (s, n) { var el = q(s); return el ? el.innerText.replace(/\s+/g, ' ').slice(0, n || 160) : '(missing ' + s + ')'; };
  var S = function () { return A.Crypto.S; };
  var settle = async function (ms) {
    var t0 = Date.now();
    while (Date.now() - t0 < (ms || 12000)) { if (S().k && S().k.length && S().tk) return true; await wait(250); }
    return false;
  };
  var feedSummary = function () {
    var names = ['k', 'tk', 'pp', 'oi', 'fh', 'ls', 'oih', 'tkr', 'fng', 'q'];
    return names.map(function (n) { var x = C.feed(n); return n + '=' + (!x ? 'none' : x.ok ? (x.cached ? 'cache' : 'ok') + ':' + x.src : 'FAIL'); }).join(' ');
  };

  var steps = [
    ['boot', async function () {
      log.push('view=' + A.state.view + ' clock=' + txt('#clock', 12) + ' fund=' + txt('#fund-count', 12));
      log.push('watch=' + qa('#watch .stock').length + ' panic=' + qa('#panic .pn-row').length);
      log.push('A.Crypto=' + !!A.Crypto + ' A.Plan=' + !!A.Plan + ' CRYPTO=' + !!C + ' pairs=' + C.PAIRS.length + ' tfs=' + C.TF.length);
    }],
    ['airdrop', async function () {
      var orig = C.airdrop;
      try {
        C.airdrop = function () {
          return Promise.resolve({ ok: true, src: 'mock', data: {
            updatedAt: '2026-12-25 16:00 UTC+8',
            lists: {
              village: [{ name: 'AlphaNet', slug: 'alphanet', url: 'https://x.test/a', difficulty: '简单', status: '进行中', rating: 4.2, hot: true, pick: false, end: '2026-12-31' }],
              llama: [{ name: 'BetaFi', slug: 'llama:betafi', url: 'https://x.test/b', src: 'DeFiLlama', kind: 'potential', status: '潜在空投', tvlText: 'TVL $12.3M', category: 'Dexs', chains: ['Ethereum', 'Base'] }],
              active: [{ name: 'GammaDrop', ticker: 'GAM', url: 'https://x.test/c', round: 'Possible Retrodrop', date: 'from Q1, 2024', raised: '$4.02 B', preValuation: '$40 B', category: 'Prediction', chains: ['Base'], investors: ['a16z'] }],
              ico: [{ name: 'DeltaSale', ticker: 'DLT', url: 'https://x.test/d', round: 'IDO on Launchpad', date: 'Upcoming', preValuation: '$10 M', category: 'Lending' }]
            },
            news: [
              { t: '12/25 10:00', title: '空投一', desc: '', url: 'https://x.test/1', src: 'PANews', lang: 'zh', kind: '快讯' },
              { t: '12/25 09:00', title: 'Airdrop two', desc: '', url: 'https://x.test/2', src: 'AirdropAlert', lang: 'en', kind: '指南' }
            ]
          }});
        };
        A.go('airdrop');
        await wait(400);
        log.push('adHead=' + txt('#ad-head', 200) + ' listSrc=' + txt('#ad-list-src') + ' newsSrc=' + txt('#ad-news-src'));
        log.push('adSubs=' + qa('#ad-list .ad-sub').length + ' adItems=' + qa('#ad-list .ad-item').length + ' col2Items=' + qa('#ad-list2 .ad-item').length + ' srcChips=' + qa('.ad-chip.src').length + ' crLink=' + !!q('#ad-head a[href*="cryptorank.io"]'));
        log.push('aiHidden=' + (getComputedStyle(q('#ai')).display === 'none') + ' tips=' + qa('.ad-tips-card').length + ' newsW=' + Math.round(q('#ad-news').getBoundingClientRect().width) + ' listW=' + Math.round(q('#ad-list').getBoundingClientRect().width));
        if (qa('#ad-list .ad-sub').length !== 2 || qa('#ad-list .ad-item').length !== 2 || qa('#ad-list2 .ad-item').length !== 2) throw new Error('airdrop groups missing');
        if (qa('.ad-chip.src')[0].textContent !== 'DeFiLlama') throw new Error('airdrop source chip missing');
        if (!qa('#ad-list2 .ad-chip.pot').length || !q('#ad-head a[href*="cryptorank.io"]')) throw new Error('ico monitor missing');
        if (txt('#ad-head').indexOf('销售监控') < 0) throw new Error('sales kpi missing');
        if (getComputedStyle(q('#ai')).display !== 'none' || qa('.ad-tips-card').length) throw new Error('ai panel or tips still visible');
        if (txt('#ad-news-src').indexOf('近 30 天') < 0) throw new Error('news window label missing');
        if (txt('#ad-news-src').indexOf('2 家媒体') < 0) throw new Error('news source count wrong');
      } finally { C.airdrop = orig; }
    }],
    ['market', async function () {
      var ok = await settle(15000);
      log.push('settled=' + ok + ' pair=' + S().pair + ' tf=' + S().tf + ' k=' + (S().k ? S().k.length : 0) + ' tk=' + (S().tk ? S().tk.p : 'n/a'));
      log.push('feeds ' + feedSummary());
      log.push('head=' + txt('#term-head', 260));
      log.push('chart svg=' + qa('#term-chart svg').length + ' levels=' + qa('#term-levels .lad-row').length + ' bookPanel=' + !!q('#term-book') + ' tradesPanel=' + !!q('#term-trades'));
      log.push('levels=' + txt('#term-levels', 240));
      log.push('status=' + txt('#term-status', 60));
      var main = q('.main');
      log.push('main scrollW=' + main.scrollWidth + ' clientW=' + main.clientWidth);
    }],
    ['pair', async function () {
      var el = q('#watch .stock[data-t="ETH"]'); if (!el) throw new Error('no ETH in watch');
      el.click(); await wait(600);
      var ok = await settle(15000);
      log.push('pair=' + S().pair + ' settled=' + ok + ' k=' + (S().k ? S().k.length : 0) + ' px=' + (S().tk ? S().tk.p : 'n/a') + ' head=' + txt('#term-head', 120));
    }],
    ['tf', async function () {
      click('#tf-bar button[data-tf="1h"]'); await wait(600);
      var ok = await settle(15000);
      log.push('tf=' + S().tf + ' settled=' + ok + ' k=' + (S().k ? S().k.length : 0) + ' active=' + (q('#tf-bar button.active') || {}).textContent);
    }],
    ['deriv', async function () {
      A.go('deriv'); await wait(400);
      var t0 = Date.now();
      while (Date.now() - t0 < 14000 && !(S().pp && S().oi)) await wait(300);
      await wait(600);
      log.push('pp=' + JSON.stringify(S().pp || null).slice(0, 240));
      log.push('oi=' + JSON.stringify(S().oi || null).slice(0, 120) + ' ls=' + (S().ls ? S().ls.length : 0) + ' fh=' + (S().fh ? S().fh.length : 0) + ' oih=' + (S().oih ? S().oih.length : 0) + ' tkr=' + (S().tkr ? S().tkr.length : 0));
      log.push('kpis=' + qa('#deriv-kpis > *').length + ' svgs=' + qa('#view-deriv svg').length + ' notes=' + txt('#deriv-notes', 300));
    }],
    ['chain', async function () {
      A.go('chain'); await wait(400);
      var t0 = Date.now();
      while (Date.now() - t0 < 14000 && !S().fng) await wait(300);
      await wait(600);
      log.push('fng=' + JSON.stringify(S().fng || null).slice(0, 160));
      log.push('fngNow=' + txt('#chain-fng-now', 80) + ' svgs=' + qa('#chain-fng svg').length);
      log.push('micro=' + txt('#chain-micro', 320));
      log.push('news=' + qa('#news > div').length + ' count=' + txt('#news-count', 40) + ' thesis=' + qa('#thesis > div').length);
    }],
    ['plan', async function () {
      A.go('plan'); await wait(500);
      await settle(8000); await wait(500);
      log.push('levels=' + qa('#plan-levels .lad-row').length + ' triggers=' + qa('#plan-triggers > div').length + ' setups=' + qa('#plan-setups .setup').length);
      log.push('setups=' + txt('#plan-setups', 360));
      log.push('triggers=' + txt('#plan-triggers', 320));
      log.push('short=' + txt('#short-panel', 460));
      log.push('bot=' + txt('#plan-bot', 320));
      log.push('layout rowCards=' + qa('#view-plan .plan-row > .card').length + ' shortCols=' + qa('#short-panel .short-col').length + ' botCols=' + qa('#plan-bot .bot-col').length);
      log.push('aside planMode=' + q('#stage').className + ' botHost=' + (q('#plan-row3').parentNode ? q('#plan-row3').parentNode.id : 'none') + ' aiDisp=' + (q('#ai') ? getComputedStyle(q('#ai')).display : 'none') + ' asideDisp=' + (q('#bot-aside') ? getComputedStyle(q('#bot-aside')).display : 'none'));
      var lv = q('#plan-levels'), tg = q('#plan-triggers'), tp = q('#plan-row2 .trade-plan');
      var man = q('#bot-man'), auto = q('#bot-auto-col');
      log.push('topNoScroll lv=' + (lv.clientHeight + '/' + lv.scrollHeight) + ' tg=' + (tg.clientHeight + '/' + tg.scrollHeight) +
        ' leftTree=' + (q('#stage .col .card.tree') ? getComputedStyle(q('#stage .col .card.tree')).display : 'none') +
        ' setupsInCenter=' + (q('#plan-setups').parentNode === tp) + ' rows=' + qa('#plan-setups .setup').length +
        ' centerScroll=' + (tp.clientHeight + '/' + tp.scrollHeight));
      var mr = man ? man.getBoundingClientRect() : null, ar = auto ? auto.getBoundingClientRect() : null;
      log.push('botSplit man=' + (man ? man.clientHeight + '/' + man.scrollHeight + ' y' + Math.round(mr.top) + '..' + Math.round(mr.bottom) : '-') +
        ' auto=' + (auto ? auto.clientHeight + '/' + auto.scrollHeight + ' y' + Math.round(ar.top) + '..' + Math.round(ar.bottom) : '-') +
        ' manHist=' + (q('#bot-hist') ? 1 : 0) + ' autoHist=' + (q('#bot-hist-auto') ? 1 : 0) +
        ' setH=' + (q('#plan-setups .setup') ? q('#plan-setups .setup').offsetHeight : 0));
    }],
    ['calc', async function () {
      var s = qa('#plan-setups .setup')[1]; if (!s) throw new Error('no setup');
      s.click(); await wait(300);
      log.push('shortRef=' + JSON.stringify(A.Plan.shortRef ? (function () { var r = A.Plan.shortRef(); return r ? { dir: r.dir, verdict: r.verdict, bias: +r.bias.toFixed(3), rr: +r.rr.toFixed(2), factors: r.factors.length } : null; })() : 'no api'));
      log.push('calcNow=' + (A.Plan.calcNow ? 'ok' : 'missing'));
      // 机器人：现货买入 → 持仓 → 平仓 → 历史
      A.Bot.reset(); await wait(200);
      click('#bot-buy'); await wait(400);
      log.push('posAfterBuy=' + qa('#bot-pos .bot-row').length + ' kpi=' + txt('#bot-kpi', 200));
      log.push('posRow=' + txt('#bot-pos', 320));
      click('#bot-sell'); await wait(300);
      log.push('posAfterSell=' + qa('#bot-pos .bot-row').length);
      var closeBtn = q('#bot-pos .b-close'); if (closeBtn) { closeBtn.click(); await wait(300); }
      log.push('hist=' + qa('#bot-hist .bot-hrow').length + ' histTxt=' + txt('#bot-hist', 260));
      // 永续口径开一仓再全部平掉
      click('#bot-mode button[data-v="perp"]'); await wait(200);
      click('#bot-buy'); await wait(300);
      log.push('perpPos=' + txt('#bot-pos', 300));
      click('#bot-closeall'); await wait(300);
      log.push('afterCloseAll pos=' + qa('#bot-pos .bot-row').length + ' hist=' + qa('#bot-hist .bot-hrow').length);
      // 恢复默认 100U / 10× 永续口径，供后续自动盘断言
      A.Bot.state.mode = 'perp'; A.Bot.state.amount = 100; A.Bot.state.lev = 10; A.Bot.save(); await wait(150);
      A.Bot.reset(); await wait(200);
    }],
    ['autobot', async function () {
      // 自动交易：信号事件 → 自动开仓；反向信号 → 自动离场；日志与战绩可见
      A.go('plan'); await wait(500);
      if (!A.Bot || !A.Bot.autoTick) throw new Error('no A.Bot.autoTick');
      var bs = A.Bot.state;
      log.push('botCfg=' + bs.mode + '/' + bs.amount + '/' + bs.lev + '/' + bs.cfgVer + ' autoCfg=' + txt('#bot-auto-cfg', 60));
      if (bs.mode !== 'perp' || bs.amount !== 100 || bs.lev !== 10 || bs.cfgVer !== 2) throw new Error('default bot config mismatch');
      A.Bot.reset(); A.Bot.autoToggle(true); await wait(200);
      // 首轮：只建立监听基线，不动作
      A.Bot.autoTick([{ name: '突破确认', state: 'off' }]);
      if (A.Bot.state.positions.length) throw new Error('warm-up should not open');
      // 第二轮：突破确认 off→live → 自动开多
      A.Bot.autoTick([{ name: '突破确认', state: 'live' }]);
      await wait(300);
      var ap = A.Bot.state.positions.filter(function (p) { return p.auto && p.side === 'long'; })[0];
      log.push('autoOpen=' + (ap ? 1 : 0) + ' size=' + (ap ? [ap.mode, ap.margin, ap.lev, ap.notional].join('/') : 'none') + ' posTag=' + txt('#bot-pos', 200));
      if (!ap) throw new Error('auto open failed');
      if (ap.margin !== 100 || ap.lev !== 10 || Math.abs(ap.notional - 1000) > 0.001) throw new Error('auto open size mismatch');
      // 第三轮：突破确认消失、破位下行 live → 平掉多单（reason=signal）
      A.Bot.autoTick([{ name: '突破确认', state: 'off' }, { name: '破位下行', state: 'live' }]);
      await wait(300);
      var hist = A.Bot.state.history.filter(function (h) { return h.auto; });
      log.push('autoClosed=' + hist.length + ' reason=' + (hist[0] ? hist[0].reason : 'none') + ' log=' + txt('#bot-log', 240));
      if (!hist.length || hist[0].reason !== 'signal') throw new Error('auto close failed');
      // 分账：左列手动、右列机器人，各自 KPI 与历史互不混算
      log.push('colAuto kpi=' + txt('#bot-kpi-auto', 200) + ' histRows=' + qa('#bot-hist-auto .bot-hrow').length);
      log.push('colMan kpi=' + txt('#bot-kpi', 200) + ' histRows=' + qa('#bot-hist .bot-hrow').length);
      if (!qa('#bot-hist-auto .bot-hrow').length) throw new Error('auto column history missing');
      // 冷却逻辑：马上再来一个多头事件，应被冷却拦住（不清仓、只跳过）
      A.Bot.autoTick([{ name: '破位下行', state: 'off' }, { name: '主动买盘主导', state: 'live' }]);
      await wait(200);
      log.push('cooldownLog=' + txt('#bot-log', 200));
      A.Bot.reset(); A.Bot.autoToggle(false); await wait(150);
    }],
    ['call', async function () {
      A.go('call'); await wait(400);
      var lines = A.state.lines || [];
      log.push('lines=' + lines.length + ' title=' + txt('#call-title', 60) + ' tr=' + qa('#tr-list > div').length);
      if (lines[0]) { A.selectLine(lines[0].id); A.citeLine(lines[0].id); await wait(300); }
      log.push('notes=' + A.state.notes.length + ' bullets=' + qa('#bullets .bullet').length);
    }],
    ['model', async function () {
      A.go('model'); await wait(600);
      log.push('tp=' + txt('#tp-card', 200) + ' inputs=' + qa('#inputs input').length + ' charts=' + qa('#charts svg').length);
    }],
    ['workbook', async function () {
      A.setModelTab('workbook'); await wait(500);
      log.push('cells=' + qa('#xl-scroll td').length + ' tabs=' + qa('#xl-tabs > *').length + ' checks=' + txt('#xl-checks', 120));
    }],
    ['outputs', async function () {
      A.go('outputs'); await wait(600);
      log.push('timeline=' + qa('#timeline > *').length + ' body=' + txt('#out-body', 160));
      A.Outputs.tab = 'dashboard'; A.Outputs.render(); await wait(500);
      log.push('dashboard svgs=' + qa('#out-body svg').length);
      A.Outputs.tab = 'compare'; A.Outputs.render(); await wait(500);
      log.push('compare=' + txt('#out-body', 160));
      A.Outputs.tab = 'excel'; A.Outputs.render(); await wait(300);
    }],
    ['settings', async function () {
      A.go('settings'); await wait(400);
      log.push('cards=' + qa('#view-settings .card').length + ' switches=' + qa('#view-settings .switch').length);
    }],
    ['ai', async function () {
      var ids = ['brief', 'prep', 'notes', 'model', 'export', 'pm'];
      for (var i = 0; i < ids.length; i++) {
        A.AI.open(ids[i]); await wait(200);
        var cf = q('#ai-confirm'); if (!cf) { log.push('no confirm for ' + ids[i]); continue; }
        cf.click(); await wait(500); A.AI.skipAll(); await wait(350);
      }
      log.push('done=' + Object.keys(A.AI.done).join(',') + ' running=' + A.state.running);
      log.push('files=' + qa('#tree .ffile').length + ' ' + qa('#tree .ffile').map(function (e) { return e.dataset.file; }).join('|'));
      log.push('brief=' + String(A.state.results.brief || '').replace(/<[^>]+>/g, '').slice(0, 620));
      log.push('prep=' + String(A.state.results.prep || '').replace(/<[^>]+>/g, '').slice(0, 420));
      log.push('pm=' + String(A.state.results.pm || '').replace(/<[^>]+>/g, '').slice(0, 900));
    }],
    ['light', async function () {
      click('#theme-switch button[data-theme="light"]'); await wait(500);
      log.push('stage=' + q('#stage').className);
      A.go('market'); await wait(500);
      var c = w.getComputedStyle(q('#term-head'));
      log.push('light head color=' + c.color + ' bg=' + c.backgroundColor);
      A.go('deriv'); await wait(400); log.push('light deriv svgs=' + qa('#view-deriv svg').length);
      A.go('plan'); await wait(400); log.push('light short=' + txt('#short-panel', 120) + ' bot=' + txt('#plan-bot', 120));
      A.go('chain'); await wait(400); log.push('light micro=' + txt('#chain-micro', 120));
    }],
    ['dark', async function () {
      click('#theme-switch button[data-theme="dark"]'); await wait(400);
      A.go('market'); await wait(500);
      log.push('stage=' + q('#stage').className + ' headbg=' + w.getComputedStyle(q('#term-head')).backgroundColor);
    }],
    ['btcplan', async function () {
      A.Crypto.setPair('BTC'); A.Crypto.setTf('15m'); A.go('plan'); await wait(800);
      await settle(12000); await wait(400);
      var up = w.getComputedStyle(q('#plan-setups .setup.long .side')).color;
      var dn = w.getComputedStyle(q('#plan-setups .setup.short .side')).color;
      log.push('colors up=' + up + ' down=' + dn);
      log.push('btcShort=' + txt('#short-panel', 620));
      log.push('btcAdvice=' + txt('#short-panel .short-advice', 420));
    }],
    ['stream', async function () {
      A.Crypto.setPair('BTC'); A.Crypto.setTf('15m'); A.go('plan'); await wait(600);
      await settle(10000); await wait(400);
      var hasWs = typeof C.streamPrices === 'function' && typeof A.Plan.tick === 'function';
      var sel = A.Plan.selectedSetup();
      log.push('wsApi=' + hasWs + ' wsOn=' + S().wsOn + ' wsSrc=' + (S().wsSrc || 'none') + ' qSrc=' + (S().qSrc || 'none') + ' sel=' + (sel ? sel.id + ':' + sel.side : 'none'));
      if (!hasWs) throw new Error('missing stream API');
      // 选中 C 方案（做空）后开仓，止损止盈的盈亏比应与方案一致
      click('#plan-setups .setup[data-id="c"]'); await wait(200);
      var c = A.Plan.selectedSetup(), px = A.Bot.priceOf('BTC');
      var lv = A.Bot.planLevels('short', px);
      var rrPlan = Math.abs(c.t2 - c.entry) / Math.abs(c.entry - c.stop);
      var rrOpen = lv ? Math.abs(px - lv.target) / Math.abs(lv.stop - px) : 0;
      log.push('planLevels=' + JSON.stringify(lv) + ' rrPlan=' + rrPlan.toFixed(2) + ' rrOpen=' + rrOpen.toFixed(2));
      if (!lv || !(lv.stop > px && lv.target < px) || Math.abs(rrOpen - rrPlan) > 0.05) throw new Error('planLevels mismatch');
      A.Bot.reset();
      click('#bot-sell'); await wait(250);
      var pos = A.Bot.state.positions.filter(function (p) { return !p.auto; })[0];
      log.push('openPlan=' + (pos ? pos.plan : 'none') + ' sl=' + (pos ? pos.stop : 0) + ' tp=' + (pos ? pos.target : 0) + ' row=' + txt('#bot-pos', 160));
      if (!pos || pos.plan !== c.name) throw new Error('open did not follow selected setup');
      A.Bot.reset(); await wait(150);
      // 用模拟 WebSocket 验证「秒级推送 → 断线自动重连 → 现价更新」链路，不依赖浏览器外网
      var origWS = w.WebSocket, hiddenDesc = Object.getOwnPropertyDescriptor(w.document, 'hidden');
      var conns = 0;
      function MockWS(url) {
        this.url = url; this.onopen = this.onmessage = this.onerror = this.onclose = null;
        var self = this, n = ++conns, price = n === 1 ? '47010.5' : '47088.8';
        setTimeout(function () {
          if (self.onopen) self.onopen();
          setTimeout(function () {
            var msgs;
            if (url.indexOf('gateio') >= 0) msgs = [
              { channel: 'spot.tickers', event: 'update', result: { currency_pair: 'BTC_USDT', last: price, change_percentage: '2.5', high_24h: '49500', low_24h: '44600', quote_volume: '1000000' } },
              { channel: 'spot.tickers', event: 'update', result: { currency_pair: 'ETH_USDT', last: '1888.6', change_percentage: '-1.2', high_24h: '1950', low_24h: '1820', quote_volume: '500000' } }
            ];
            else if (url.indexOf('bybit') >= 0) msgs = [
              { topic: 'tickers.BTCUSDT', data: { symbol: 'BTCUSDT', lastPrice: price, priceChangePercent: '2.5', highPrice24h: '49500', lowPrice24h: '44600', turnover24h: '1000000' } },
              { topic: 'tickers.ETHUSDT', data: { symbol: 'ETHUSDT', lastPrice: '1888.6', priceChangePercent: '-1.2', highPrice24h: '1950', lowPrice24h: '1820', turnover24h: '500000' } }
            ];
            else if (url.indexOf('okx') >= 0) msgs = [
              { arg: { channel: 'tickers', instId: 'BTC-USDT' }, data: [{ last: price, open24h: '45864', high24h: '49500', low24h: '44600', volCcy24h: '1000000' }] },
              { arg: { channel: 'tickers', instId: 'ETH-USDT' }, data: [{ last: '1888.6', open24h: '1911.5', high24h: '1950', low24h: '1820', volCcy24h: '500000' }] }
            ];
            else msgs = [
              { stream: 'btcusdt@ticker', data: { s: 'BTCUSDT', c: price, P: '2.5', h: '49500', l: '44600', q: '1000000' } },
              { stream: 'ethusdt@ticker', data: { s: 'ETHUSDT', c: '1888.6', P: '-1.2', h: '1950', l: '1820', q: '500000' } }
            ];
            msgs.forEach(function (m) { if (self.onmessage) self.onmessage({ data: JSON.stringify(m) }); });
            if (n === 1) setTimeout(function () { if (self.onerror) self.onerror(); }, 40);  // 首连后模拟断线
          }, 40);
        }, 20);
      }
      MockWS.prototype.send = function () {};
      MockWS.prototype.close = function () {};
      try { Object.defineProperty(w.document, 'hidden', { value: false, configurable: true }); } catch (e) {}
      w.WebSocket = MockWS;
      A.Crypto.stopStream(); A.Crypto.startStream();
      await wait(1200);
      var got = { conns: conns, wsOn: S().wsOn, wsSrc: S().wsSrc, px: S().tk && S().tk.p, qSrc: S().qSrc, retry: S().wsRetry };
      var ethRow = q('#watch .stock[data-t="ETH"] .px'), ethQ = S().quotes && S().quotes.ETH;
      var ethData = (w.DATA.stocks.filter(function (x) { return x.t === 'ETH'; })[0] || {}).p;
      log.push('wsMock=' + JSON.stringify(got) + ' watchEth=' + (ethRow ? ethRow.textContent : 'none') + ' quoteEth=' + (ethQ ? ethQ.p : 'none') + ' dataEth=' + ethData + ' hidden=' + w.document.hidden);
      if (!got.wsOn || got.px !== 47088.8 || got.conns < 2 || got.retry !== 0) throw new Error('ws auto reconnect failed');
      if (!ethQ || ethQ.p !== 1888.6 || Math.abs(ethData - 1888.6) > 0.01 || !ethRow || ethRow.textContent.indexOf('1,888.6') < 0) throw new Error('ws watch price not updated');
      // 全源失败后应按退避自动重试，不需要手动点刷新
      var failConns = 0;
      function FailWS() {
        this.onopen = this.onmessage = this.onerror = this.onclose = null;
        failConns++;
        var self = this;
        setTimeout(function () { if (self.onerror) self.onerror(); }, 10);
      }
      FailWS.prototype.send = function () {};
      FailWS.prototype.close = function () {};
      w.WebSocket = FailWS;
      A.Crypto.stopStream(); A.Crypto.startStream();
      await wait(2800);
      var r1 = { retry: S().wsRetry, conns: failConns, tag: txt('#plan-asof', 90) };
      await wait(3600);
      var r2 = { retry: S().wsRetry, conns: failConns, tag: txt('#plan-asof', 90) };
      log.push('wsBackoff r1=' + JSON.stringify(r1) + ' r2=' + JSON.stringify(r2));
      w.WebSocket = origWS; A.Crypto.stopStream(); A.Crypto.startStream(); await wait(150);
      if (hiddenDesc) Object.defineProperty(w.document, 'hidden', hiddenDesc);
      if (r1.retry < 1 || r2.conns <= r1.conns) throw new Error('ws backoff auto retry did not happen');
    }],
    ['arb', async function () {
      // 套利监控 + 第三本模拟盘：指标拆解、双腿开平、资金费按真实费率结算、与手动/机器人盘分账
      A.go('arb'); await wait(250);
      if (!A.Arb || !C.arbSnapshot) throw new Error('no arb module');
      var origFH = C.fundingHistory;
      try {
        var snap = {
          ok: true, at: Date.now(), pair: 'BTC',
          spot: {
            Gate: { bid: 47197.1, ask: 47197.2, last: 47197.1 },
            OKX: { bid: 47229.6, ask: 47229.7, last: 47229.1 },
            Bybit: { bid: 47226.0, ask: 47226.1, last: 47226.1 }
          },
          perp: { n: 'Gate永续', mark: 47185.9, index: 47194, funding: 0.0001, nextFunding: Date.now() + 3600000 },
          buy: { n: 'Gate', p: 47197.2 }, sell: { n: 'OKX', p: 47229.6 },
          grossPct: (47229.6 - 47197.2) / 47197.2 * 100
        };
        A.Arb.state.snap = snap;
        A.Arb.state.cfg.taker = 0.0005; A.Arb.state.cfg.slip = 0.0002; A.Arb.state.cfg.withdrawUsd = 9;
        A.Arb.state.fundingHist = { pair: 'BTC', src: 'mock', data: Array.from({ length: 24 }, function (_, i) { return { t: Date.now() - (23 - i) * 28800000, r: i % 7 === 0 ? -0.00005 : 0.0001 }; }) };
        A.Arb.state.contracts = { BTC: { mark: 47185.9, funding: 0.0001 }, ETH: { mark: 1580, funding: -0.00005 }, SOL: { mark: 61.7, funding: 0.0002 } };
        A.Arb.render();
        var m = A.Arb.metrics(snap);
        log.push('arbCards=' + qa('#arb-monitor .arb-mcard').length + ' ex=' + qa('#arb-detail .arb-ex').length +
          ' fhBars=' + qa('#arb-fh .fh-bar').length + ' scanRows=' + qa('#arb-scan .sr[data-arb-pair]').length +
          ' carryAnn=' + m.netCarryAnn.toFixed(2) + ' be=' + m.breakevenDays.toFixed(1) +
          ' crossNet=' + m.crossNetPct.toFixed(3) + ' monitor=' + txt('#arb-monitor', 120));
        if (qa('#arb-monitor .arb-mcard').length !== 3 || qa('#arb-detail .arb-ex').length !== 3) throw new Error('arb cards missing');
        if (qa('#arb-fh .fh-bar').length !== 24 || qa('#arb-scan .sr[data-arb-pair]').length < 3) throw new Error('arb extra panels missing');
        if (qa('#arb-scan .sr[data-arb-pair]')[0].dataset.arbPair !== 'SOL') throw new Error('arb scan sort wrong');
        var realContracts = await C.arbContracts();
        log.push('arbContracts=' + (realContracts ? Object.keys(realContracts).length : 'null') + ' hasBTC=' + !!(realContracts && realContracts.BTC));
        if (Math.abs(m.fundingAnn - 10.95) > 0.01 || Math.abs(m.roundPct - 0.28) > 0.001) throw new Error('arb metrics wrong');
        if (Math.abs(m.crossNetPct - (-0.0904)) > 0.002) throw new Error('arb cross spread cost wrong');
        // 开仓：买现 + 空期，名义 100U × 10× = 1000U
        A.Arb.reset();
        var botPos = A.Bot.state.positions.length, botHist = A.Bot.state.history.length;
        var p = A.Arb.open();
        if (!p || p.notional !== 1000 || p.spotSrc !== 'Gate' || p.openSpot !== 47197.2 || p.openPerp !== 47185.9) throw new Error('arb open legs wrong');
        // 模拟一次 8h 真实费率结算（0.02% → 0.2U）
        p.fundingAt = Date.now() - 28800000;
        C.fundingHistory = function () { return Promise.resolve({ ok: true, src: 'mock', data: [{ t: Date.now() - 1000, r: 0.0002 }] }); };
        await A.Arb.settleFunding();
        if (Math.abs(p.fundingAcc - 0.2) > 1e-6 || p.feeLog.length !== 1) throw new Error('arb funding settle wrong');
        // 平仓：收益拆解必须闭合；不与手动/机器人盘混算
        var rec = A.Arb.close(p.id);
        var sum = rec.legSpot + rec.legPerp + rec.fund - rec.fee - rec.slip - rec.withdraw;
        log.push('arbOpen=' + p.spotSrc + '/' + p.perpSrc + '/' + p.notional + ' fund=' + p.fundingAcc.toFixed(2) +
          ' closePnl=' + rec.pnl.toFixed(3) + ' sum=' + sum.toFixed(3) + ' hist=' + qa('#arb-sim .arb-hrow').length +
          ' botUnchanged=' + (A.Bot.state.positions.length === botPos && A.Bot.state.history.length === botHist));
        if (Math.abs(rec.pnl - sum) > 1e-6) throw new Error('arb pnl breakdown mismatch');
        if (A.Bot.state.positions.length !== botPos || A.Bot.state.history.length !== botHist) throw new Error('arb leaked into bot state');
        if (!qa('#arb-sim .arb-hrow').length) throw new Error('arb history not rendered');
        A.Arb.reset();
      } finally { C.fundingHistory = origFH; }
    }],
    ['errs', async function () {
      var e = w.__errs || [];
      log.push('pageErrors=' + e.length + ' :: ' + e.slice(0, 8).join(' || '));
      log.push('final feeds ' + feedSummary());
    }]
  ];

  var target = location.hash.slice(1) || 'errs', last = 'boot';
  for (var i = 0; i < steps.length; i++) {
    var name = steps[i][0]; last = name;
    try { await steps[i][1](); } catch (e) { errs.push('STEP ' + name + ': ' + (e && e.message)); }
    log.push('ok:' + name);
    if (name === target) break;
  }
  var pe = (w.__errs || []);
  document.title = 'DONE step=' + last + ' ERRS:' + (errs.length + pe.length) + ' :: ' + errs.concat(pe).slice(0, 12).join(' || ') + ' :: ' + log.join(' ; ');
})();
