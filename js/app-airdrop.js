/* ------------------------------------------------------------------
   空投视图 — 活跃/潜在空投清单（AirdropVillage + DeFiLlama）+ 代币销售监控（ICO Drops）+ 空投资讯（7 个 RSS 源）
   数据由 Cloudflare 边缘 /api/live?t=airdrop 聚合。云端 KV + 浏览器本地缓存均为 24 小时，
   一天只抓取一次；手动点「刷新」才强制重新抓取。
   仅在 http/https 下可用；本地 file:// 显示提示，不影响其他视图。
------------------------------------------------------------------- */
var APP = window.APP || {};
(function () {
  'use strict';
  var A = APP;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var st = { data: null, at: null, src: null, err: null, loading: false, loadedAt: 0 };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function errText(e) { return e === '本地模式' ? '本地文件模式不可用，请通过线上地址访问' : (e || ''); }

  function newsSourceCount(n) {
    var s = {};
    n.forEach(function (x) { if (x.src) s[x.src] = 1; });
    return Object.keys(s).length;
  }

  function renderHead(d, err) {
    var el = $('#ad-head'); if (!el) return;
    var list = (d && d.lists) || {}, v = list.village || [], l = list.llama || [],
      act = list.active || [], ico = list.ico || [], n = (d && d.news) || [];
    var zh = 0, picks = 0;
    n.forEach(function (x) { if (x.lang === 'zh') zh++; });
    v.forEach(function (x) { if (x.pick) picks++; });
    var nsrc = newsSourceCount(n);
    var updated = d ? String(d.updatedAt || '').replace(' UTC+8', '') : '—';
    var sources = d
      ? '目录源 AirdropVillage ' + v.length + '（精选 ' + picks + '）· DeFiLlama ' + l.length +
        ' · ICO Drops 活跃 ' + act.length + ' / 即将 ' + ico.length +
        ' · 资讯 ' + nsrc + ' 家媒体（中文 ' + zh + ' / 英文已译 ' + (n.length - zh) + '）'
      : (st.loading ? '正在从云端获取空投数据…' : errText(err || '暂无数据'));
    el.innerHTML =
      '<div class="ad-kpi"><span class="l">空投清单</span><span class="v mono acc">' + (v.length + l.length) + '</span><span class="s">AirdropVillage 活跃 ' + v.length + ' · DeFiLlama 潜在 ' + l.length + '</span></div>' +
      '<div class="ad-kpi"><span class="l">销售监控</span><span class="v mono">' + (act.length + ico.length) + '</span><span class="s">ICO Drops 活跃 ' + act.length + ' · 即将 TGE ' + ico.length + '</span></div>' +
      '<div class="ad-kpi"><span class="l">空投资讯</span><span class="v mono">' + n.length + '</span><span class="s">' + (n.length ? '近 30 天 · ' + nsrc + ' 家媒体 · 中文 ' + zh + ' / 英文已译 ' + (n.length - zh) : '等待云端抓取') + '</span></div>' +
      '<div class="ad-kpi"><span class="l">云端更新</span><span class="v mono" style="font-size:17px">' + esc(updated) + '</span><span class="s" title="' + esc(sources) + '">' + esc(sources) + '</span></div>' +
      '<div class="ad-meta-col"><div class="ad-btn-row"><a class="ad-btn" href="https://cryptorank.io/zh/upcoming-ico" target="_blank" rel="noopener noreferrer" title="CryptoRank 全站 Cloudflare 验证，需手动打开查看">CryptoRank ↗</a><button class="ad-btn" id="ad-refresh"' + (st.loading ? ' disabled' : '') + '>' + (st.loading ? '↻ 抓取中' : '↻ 强制更新') + '</button></div><span class="ad-upd">每日更新一次 · 本地缓存 24h · UTC+8</span></div>';
    var btn = $('#ad-refresh');
    if (btn) btn.addEventListener('click', function () { load(true); });
  }

  function itemHtml(x, i, potential) {
    var meta = [];
    if (potential) {
      meta.push('<span class="ad-chip src">DeFiLlama</span>');
      var tvl = x.tvlText || (x.tvl >= 1e9 ? 'TVL $' + (x.tvl / 1e9).toFixed(2) + 'B' : x.tvl >= 1e6 ? 'TVL $' + (x.tvl / 1e6).toFixed(1) + 'M' : 'TVL —');
      meta.push('<b>' + esc(tvl) + '</b>');
      if (x.category) meta.push(esc(x.category));
      if (x.chains && x.chains.length) meta.push(esc(x.chains.join(' / ')));
    } else {
      var diffCls = x.difficulty === '简单' ? 'easy' : x.difficulty === '中等' ? 'medium' : x.difficulty === '困难' ? 'hard' : '';
      if (x.pick) meta.push('<span class="ad-chip pick">编辑精选</span>');
      if (x.difficulty) meta.push('<span class="ad-chip ' + diffCls + '">' + esc(x.difficulty) + '</span>');
      if (x.rating !== null && x.rating !== undefined) meta.push('评分 <b>' + Number(x.rating).toFixed(1) + '</b>');
      meta.push(x.end ? '截止 ' + esc(x.end) : '无固定截止');
    }
    var tip = potential ? '打开项目官网（DeFiLlama 无代币协议清单，非官宣空投）' : '打开 AirdropVillage 详情（新窗口）';
    return '<a class="ad-item" href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(tip) + '">' +
      '<span class="ad-rank' + (i < 3 ? ' top' : '') + '">' + (i + 1 < 10 ? '0' : '') + (i + 1) + '</span>' +
      '<span class="ad-main"><span class="ad-nm">' + esc(x.name) +
      (x.hot ? '<span class="ad-chip hot">热门</span>' : '') + (potential ? '<span class="ad-chip pot">潜在</span>' : '') + '</span>' +
      '<span class="ad-meta">' + meta.join('<span class="ad-dot">·</span>') + '</span></span>' +
      '<span class="ad-arrow">↗</span></a>';
  }

  function icoItemHtml(x, i) {
    var meta = ['<span class="ad-chip src">ICO Drops</span>'];
    var chip = '';
    if (/Retrodrop/i.test(x.round || '')) chip = '<span class="ad-chip pot">追溯空投</span>';
    else if (/Incentivized/i.test(x.round || '')) chip = '<span class="ad-chip pick">激励活动</span>';
    else if (/IDO|IEO|Sale|Presale/i.test(x.round || '')) chip = '<span class="ad-chip easy">代币销售</span>';
    if (x.date && x.date !== 'Upcoming') meta.push(esc(x.date));
    else if (x.date === 'Upcoming') meta.push('日期待定');
    var money = [];
    if (x.raised) money.push('募集 ' + x.raised);
    if (x.preValuation) money.push('估值 ' + x.preValuation);
    if (money.length) meta.push('<b>' + esc(money.join(' / ')) + '</b>');
    if (chip) meta.push(esc(x.round || ''));
    else if (x.round) meta.push(esc(x.round));
    if (x.category) meta.push(esc(x.category));
    if (x.chains && x.chains.length) meta.push(esc(x.chains.join('/')));
    if (x.investors && x.investors.length) meta.push(esc(x.investors.slice(0, 2).join('、')));
    return '<a class="ad-item" href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer" title="打开 ICO Drops 项目详情（新窗口）">' +
      '<span class="ad-rank' + (i < 3 ? ' top' : '') + '">' + (i + 1 < 10 ? '0' : '') + (i + 1) + '</span>' +
      '<span class="ad-main"><span class="ad-nm">' + esc(x.name) +
      (x.ticker ? '<span class="ad-tk">' + esc(x.ticker) + '</span>' : '') + chip + '</span>' +
      '<span class="ad-meta">' + meta.join('<span class="ad-dot">·</span>') + '</span></span>' +
      '<span class="ad-arrow">↗</span></a>';
  }

  function subHtml(title, href, label) {
    return '<div class="ad-sub">' + esc(title) +
      (href ? '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(label || '数据页 ↗') + '</a>' : '') + '</div>';
  }

  function renderList(d, err) {
    var colA = $('#ad-list'), colB = $('#ad-list2'); if (!colA) return;
    var list = (d && d.lists) || {}, v = list.village || [], l = list.llama || [],
      act = list.active || [], ico = list.ico || [];
    var h1 = '', h2 = '';
    if (v.length) {
      h1 += subHtml('活跃空投 · AirdropVillage（社区目录）');
      h1 += v.map(function (x, i) { return itemHtml(x, i, false); }).join('');
    }
    if (l.length) {
      h1 += subHtml('潜在空投 · DeFiLlama 无代币协议（非官宣）', 'https://defillama.com/airdrops');
      h1 += l.map(function (x, i) { return itemHtml(x, i, true); }).join('');
    }
    if (act.length) {
      h2 += subHtml('代币销售 / 激励活动 · ICO Drops 活跃', 'https://icodrops.com/category/active-ico/');
      h2 += act.map(icoItemHtml).join('');
    }
    if (ico.length) {
      h2 += subHtml('即将 TGE / 代币销售 · ICO Drops（对应 CryptoRank Upcoming ICO）', 'https://cryptorank.io/zh/upcoming-ico', 'CryptoRank ↗');
      h2 += ico.map(icoItemHtml).join('');
    }
    if (!h1 && !h2) {
      h1 = '<div class="empty" style="padding:26px 10px"><div class="ic">◌</div>暂未取得活跃空投列表' + (err && !st.loading ? '<br><span style="font-size:10px">' + esc(errText(err)) + '</span>' : '') + '</div>';
    }
    colA.innerHTML = h1;
    if (colB) colB.innerHTML = h2;
    var ls = $('#ad-list-src');
    if (ls) ls.textContent = d ? ('4 组清单 · 目录 ' + (v.length + l.length) + ' + 销售监控 ' + (act.length + ico.length) + ' · 仅供信息参考') : '—';
  }

  function renderNews(d, err) {
    var el = $('#ad-news'); if (!el) return;
    var n = (d && d.news) || [];
    if (!n.length) {
      el.innerHTML = '<div class="empty" style="padding:28px 10px"><div class="ic">◌</div>' +
        (st.loading ? '正在从云端获取空投资讯…' : '暂未取得空投资讯' + (err ? '<br><span style="font-size:10px">' + esc(errText(err)) + '</span>' : '')) + '</div>';
    } else {
      el.innerHTML = n.map(function (x) {
        var kindCls = x.kind === '指南' ? ' guide' : '';
        var orig = [x.titleEn, x.descEn].filter(Boolean).join('\n\n');
        var tip = x.translated && orig ? ' title="英文原文：' + esc(orig) + '"' : '';
        var badge = x.translated ? '<span class="ad-n-trans">已译</span>' : '';
        var inner = '<div class="ad-n-meta"><span class="ad-n-kind' + kindCls + '">' + esc(x.kind || '资讯') + '</span>' + badge +
          '<span class="ad-n-src">' + esc(x.src) + '</span><span>' + esc(x.t) + '</span></div>' +
          '<div class="ad-n-title">' + esc(x.title) + '</div>' + (x.desc ? '<div class="ad-n-desc">' + esc(x.desc) + '</div>' : '');
        return x.url
          ? '<a class="ad-news-item" href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer"' + tip + '>' + inner + '</a>'
          : '<div class="ad-news-item"' + tip + '>' + inner + '</div>';
      }).join('');
    }
    var ns = $('#ad-news-src');
    if (ns) ns.textContent = d ? (n.length ? '近 30 天 · ' + n.length + ' 条 · ' + newsSourceCount(n) + ' 家媒体' : '暂无') : '—';
  }

  function render() {
    var d = st.data, err = st.err;
    renderHead(d, err);
    renderList(d, err);
    renderNews(d, err);
  }

  function load(force) {
    if (st.loading) return;
    if (!force && st.data && Date.now() - st.loadedAt < 24 * 3600e3) return;
    st.loading = true;
    render();
    var p = (window.CRYPTO && CRYPTO.airdrop) ? CRYPTO.airdrop(force) : Promise.resolve({ ok: false, err: '云端模块未加载' });
    p.then(function (r) {
      st.loading = false;
      if (r && r.ok && r.data) {
        st.data = r.data; st.at = r.at; st.src = r.src; st.err = null; st.loadedAt = Date.now();
      } else {
        st.err = (r && r.err) || '云端不可用';
      }
      render();
    }).catch(function (e) {
      st.loading = false;
      st.err = String((e && e.message) || e);
      render();
    });
  }

  A.Airdrop = {
    render: function () {
      if (!$('#view-airdrop')) return;
      render();
      if (!st.data && !st.loading) load(false);
    },
    load: load,
    init: function () {
      if (!$('#view-airdrop')) return;
      setInterval(function () {
        var v = $('#view-airdrop');
        if (v && v.classList.contains('active') && Date.now() - st.loadedAt > 24 * 3600e3) load(false);
      }, 60 * 60e3);
    }
  };
})();
