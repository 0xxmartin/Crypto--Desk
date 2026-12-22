/* ------------------------------------------------------------------
   App — 外壳：状态、时钟（UTC+8）、导航、资讯/论点、观点、命令面板、主题、设置
   行情 / 衍生品 / 链上 由 app-crypto.js 负责；交易计划由 app-plan.js 负责
------------------------------------------------------------------- */
var APP = window.APP || {};
(function (A) {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var F = XL.fmtValue;
  A.$ = $; A.$$ = $$;

  var S = A.state = {
    view: 'market', modelTab: 'overview', clock: 0, ceiling: 0, speed: 1,
    wb: null, ctx: null, live: null, versions: [], dirty: false, flipKey: null, results: {},
    exports: [], nextExport: 1, selExport: null,
    notes: DATA.seedNotes.map(function (n) { return Object.assign({}, n); }), selectedLine: null,
    breaking: false, driverStatus: Object.assign({ '#1': '风险', '#2': '关注', '#3': '正常', '#4': '关注' }, DATA.driverStatus || {}), driverLog: DATA.driverLog.slice(),
    files: JSON.parse(JSON.stringify(DATA.files)), news: DATA.news.slice(), running: null, run: null, timers: [],
    settings: { redup: false, steps: true, autocite: false, sound: false }, playing: false
  };

  /* ---------- utils ---------- */
  A.clockStr = A.clockStr || function (sec) { sec = ((Math.round(sec) % 86400) + 86400) % 86400; var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60; return ('' + h).padStart(2, '0') + ':' + ('' + m).padStart(2, '0') + ':' + ('' + s).padStart(2, '0'); };
  A.hhmm = A.hhmm || function (sec) { return A.clockStr(sec).slice(0, 5); };
  // 唯一时间源：系统时钟按 Asia/Shanghai 解析，所有显示统一为 UTC+8
  A.nowUTC8 = function () {
    var d = new Date(), parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Shanghai', hour12: false, weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).formatToParts(d), o = {};
    parts.forEach(function (p) { o[p.type] = p.value; });
    var hh = (+o.hour) % 24, mm = +o.minute, ss = +o.second;
    var wd = { Mon: '周一', Tue: '周二', Wed: '周三', Thu: '周四', Fri: '周五', Sat: '周六', Sun: '周日' }[o.weekday] || o.weekday;
    var mo = +o.month, day = +o.day;
    return {
      sec: hh * 3600 + mm * 60 + ss,
      hms: A.clockStr(hh * 3600 + mm * 60 + ss),
      hm: ('' + hh).padStart(2, '0') + ':' + ('' + mm).padStart(2, '0'),
      short: mo + '月' + day + '日 ' + ('' + hh).padStart(2, '0') + ':' + ('' + mm).padStart(2, '0'),
      iso: o.year + '-' + ('' + mo).padStart(2, '0') + '-' + ('' + day).padStart(2, '0'),
      dateCn: o.year + ' 年 ' + mo + ' 月 ' + day + ' 日 ' + wd
    };
  };
  A.md = function (src) {
    var lines = src.split('\n'), out = [], inTable = false, table = [];
    function inline(s) { return s.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:]|$)/g, '$1<i>$2</i>'); }
    lines.forEach(function (ln) {
      if (/^\|/.test(ln)) { if (/^\|\s*-{2,}/.test(ln)) return; table.push(ln); inTable = true; return; }
      if (inTable) { out.push('<table>' + table.map(function (r, i) { var cells = r.split('|').slice(1, -1); return '<tr>' + cells.map(function (c2) { return (i === 0 ? '<th>' : '<td>') + inline(c2.trim()) + (i === 0 ? '</th>' : '</td>'); }).join('') + '</tr>'; }).join('') + '</table>'); table = []; inTable = false; }
      if (/^##\s/.test(ln)) out.push('<h2>' + inline(ln.slice(3)) + '</h2>');
      else if (/^###\s/.test(ln)) out.push('<h3>' + inline(ln.slice(3)) + '</h3>');
      else if (/^-\s/.test(ln)) { var last = out[out.length - 1]; if (/<li>/.test(last || '') && !/<\/[uo]l>/.test(last || '')) out[out.length - 1] = last + '<li>' + inline(ln.slice(2)) + '</li>'; else out.push('<ul><li>' + inline(ln.slice(2)) + '</li>'); }
      else if (/^\d+\.\s/.test(ln)) out.push('<p class="mono" style="color:var(--muted)">' + inline(ln) + '</p>');
      else if (/^\*.*\*$/.test(ln)) out.push('<p style="color:var(--muted)"><i>' + inline(ln.slice(1, -1)) + '</i></p>');
      else if (ln.trim()) out.push('<p>' + inline(ln) + '</p>');
    });
    if (inTable) out.push('<table>' + table.map(function (r, i) { var cells = r.split('|').slice(1, -1); return '<tr>' + cells.map(function (c2) { return (i === 0 ? '<th>' : '<td>') + inline(c2.trim()) + (i === 0 ? '</th>' : '</td>'); }).join('') + '</tr>'; }).join('') + '</table>');
    return out.join('').replace(/(<li>.*?)(?=<(?:h\d|p|table|div|ul|$))/g, '$1');
  };

  /* ---------- toasts & modal ---------- */
  A.toast = function (html, cls, ms) {
    var t = document.createElement('div'); t.className = 'toast ' + (cls || ''); t.innerHTML = html; $('#toasts').appendChild(t);
    setTimeout(function () { t.style.opacity = '0'; t.style.transition = 'opacity .4s'; setTimeout(function () { t.remove(); }, 400); }, ms || 5200);
  };
  A.modal = function (title, bodyHtml, buttons) {
    $('#modal-title').innerHTML = title; $('#modal-body').innerHTML = bodyHtml;
    var f = $('#modal-foot'); f.innerHTML = '';
    (buttons || [{ label: '关闭', cls: '' }]).forEach(function (b) { var el = document.createElement('button'); el.className = 'btn ' + (b.cls || ''); el.innerHTML = b.label; el.addEventListener('click', function () { if (b.fn) b.fn(); A.closeModal(); }); f.appendChild(el); });
    $('#overlay-modal').classList.add('on');
  };
  A.alert = function (title, bodyHtml, buttons) { $('#modal').classList.add('alert'); A.modal(title, bodyHtml, buttons); };
  A.closeModal = function () { $('#overlay-modal').classList.remove('on'); $('#modal').classList.remove('alert'); };

  /* ---------- clock ---------- */
  A.onClock = function () {
    var s = S, z = A.nowUTC8();
    s.clock = z.sec;
    var ce = $('#clock'); if (ce) ce.textContent = z.hms;
    var cd = $('#clock-date'); if (cd) cd.textContent = z.dateCn;
    var ac = $('#ai-clock'); if (ac) ac.textContent = z.hms + ' UTC+8';
    var se = $('#session'); if (se && se.textContent !== '7×24') se.textContent = '7×24';
    // 距下一次永续资金费率结算：优先用交易所给出的时间，取不到时按 8 小时整点推算并加 * 标注
    var fc = $('#fund-count');
    if (fc) {
      var pp = A.Crypto && A.Crypto.S ? A.Crypto.S.pp : null, nf = window.CRYPTO ? CRYPTO.nextFunding(pp && pp.nextFunding) : null;
      if (!nf) { var u = (Date.now() / 1000) % 28800; nf = { ms: Date.now() + (28800 - u) * 1000, approx: true }; }
      fc.textContent = A.clockStr((nf.ms - Date.now()) / 1000) + (nf.approx ? '*' : '');
      fc.title = nf.approx ? '交易所结算时间不可用或已过期，按 8 小时整点推算' : '交易所给出的下次资金费结算时间';
    }
    if (!s.breaking && DATA.breaking && DATA.dailyAt) A.triggerBreaking();
  };
  // 工作流不再篡改真实时钟
  A.setClock = function () { A.onClock(); };
  A.triggerBreaking = function () {
    var s = S, b = DATA.breaking; if (s.breaking || !b) return;
    s.breaking = true;
    var exists = s.news.some(function (n) { return n.id === b.id; });
    if (!exists) s.news.unshift(b);
    var drv = (b.drv && b.drv[0]) || '#2';
    if (drv === '#2') s.driverStatus['#2'] = '风险';
    s.driverLog.push({ t: b.t, id: drv, txt: b.ai || b.h });
    A.renderNews(); A.renderThesis();
    var dm = $('#dot-market'); if (dm) dm.classList.add('on');
    var dc = $('#dot-chain'); if (dc) dc.classList.add('on');
    A.toast('<div class="ti">⚡</div><div><b>突发 ' + b.t + ' — ' + b.h + '</b><span>' + (b.ai || 'HY4 已标记该突发。') + '</span></div>', 'brk', 9000);
    var tl = $('#thesis .log .li:last-child'); if (tl) tl.classList.add('new');
  };

  /* ---------- navigation ---------- */
  var VIEWS = ['market', 'deriv', 'chain', 'airdrop', 'plan', 'call', 'model', 'outputs', 'settings'];
  A.go = function (view) {
    if (VIEWS.indexOf(view) < 0) view = 'market';
    S.view = view;
    $$('#views button').forEach(function (b) { b.classList.toggle('active', b.dataset.view === view); });
    $$('.view').forEach(function (v) { v.classList.toggle('active', v.id === 'view-' + view); });
    // 交易计划页：右侧「研究模式」让位给模拟盘；左侧「工作区」位置只放交易方案 A/B/C
    var stage = $('#stage'), botCard = $('#plan-row3'), host = $('#bot-aside'), vp = $('#view-plan');
    var setupsEl = $('#plan-setups'), abcHost = $('#plan-abc-host'), calcEl = $('#plan-calc');
    if (stage) stage.classList.toggle('plan-mode', view === 'plan');
    if (botCard && host && vp) {
      if (view === 'plan' && botCard.parentNode !== host) host.appendChild(botCard);
      else if (view !== 'plan' && botCard.parentNode !== vp) vp.appendChild(botCard);
    }
    if (setupsEl && abcHost && calcEl && calcEl.parentNode) {
      if (view === 'plan' && setupsEl.parentNode !== abcHost) abcHost.appendChild(setupsEl);
      else if (view !== 'plan' && setupsEl.parentNode !== calcEl.parentNode) calcEl.parentNode.insertBefore(setupsEl, calcEl);
    }
    if (view === 'market' && A.Crypto) A.Crypto.renderTerm();
    if (view === 'deriv' && A.Crypto) A.Crypto.renderDeriv();
    if (view === 'chain' && A.Crypto) A.Crypto.renderChain();
    if (view === 'airdrop' && A.Airdrop) A.Airdrop.render();
    if (view === 'plan' && A.Plan) A.Plan.render();
    if (view === 'model') { if (S.modelTab === 'overview') A.Model.renderCharts(); else A.Excel.render(true); }
    if (view === 'outputs') A.Outputs.render();
    if (view === 'call') A.sizeLinks();
  };

  /* ---------- 工作区文件树 ---------- */
  A.renderTree = function () {
    var s = S, h = '', n = 0;
    s.files.forEach(function (d) {
      h += '<div class="fdir">' + (d.open ? '📂' : '📁') + ' <span class="nm">' + d.name + '/</span></div>';
      if (d.open) d.children.forEach(function (f) { n++; h += '<div class="ffile' + (f.slide ? ' slide' : '') + '" data-file="' + f.name + '"><span class="ic' + (f.xlsx ? ' xl' : '') + '">' + (f.xlsx ? '▦' : f.name.endsWith('.md') ? '≡' : f.name.endsWith('.pdf') ? '▤' : f.name.endsWith('.csv') ? '≣' : f.name.endsWith('.json') ? '{}' : f.name.endsWith('.txt') ? '☰' : '·') + '</span><span class="nm">' + f.name + '</span>' + (f.badge ? '<span class="badge ' + f.badge + '">' + (f.badge === 'new' ? '新建' : f.badge === 'upd' ? '已更新' : '过期') + '</span>' : '') + '</div>'; f.slide = false; });
    });
    var t = $('#tree'); if (!t) return;
    t.innerHTML = h; var fc = $('#file-count'); if (fc) fc.textContent = n + ' 个文件';
  };
  A.addFile = function (dir, name, badge, xlsx) {
    var s = S, d = s.files.filter(function (x) { return x.name === dir; })[0];
    if (!d) { d = { id: 'd' + Date.now(), name: dir, type: 'dir', open: true, children: [] }; s.files.push(d); }
    if (d.children.some(function (f) { return f.name === name; })) return;
    d.children.push({ id: 'f' + Date.now(), name: name, type: 'file', badge: badge, xlsx: xlsx, slide: true });
    A.renderTree();
  };
  A.renameFile = function (from, to, badge) {
    var f = A.findFile(from); if (!f) return; f.name = to; f.badge = badge; f.slide = true; A.renderTree();
  };
  A.findFile = function (name) { var r = null; S.files.forEach(function (d) { d.children.forEach(function (f) { if (f.name === name) r = f; }); }); return r; };

  /* ---------- 资讯 / 论点 ---------- */
  A.renderNews = function () {
    var el = $('#news'); if (!el) return;
    var h = '';
    S.news.forEach(function (n) {
      h += '<div class="news' + (n.breaking ? ' breaking' : '') + '" data-id="' + n.id + '"><div class="tm">' + n.t + '</div><div><div class="src">' + (n.breaking ? '<span class="tag brk">突发</span> ' : '') + n.src + '</div><div class="h">' + n.h + '</div><div class="tags">' + n.tags.map(function (t) { return '<span class="tag">' + t + '</span>'; }).join('') + '<span class="tag ai">AI · ' + (n.tone > 0 ? '利好' : n.tone < 0 ? '利空' : '中性') + '</span>' + n.drv.map(function (d) { return '<span class="tag drv" data-drv="' + d + '">驱动因子 ' + d + '</span>'; }).join('') + '</div><div class="ai-line"><b>HY4</b> ' + n.ai + '</div></div></div>';
    });
    el.innerHTML = h;
    var nc = $('#news-count'); if (nc) nc.textContent = S.news.length + ' 条 · UTC+8 · HY4 已打标';
    $$('#news .tag.drv').forEach(function (t) { t.addEventListener('click', function (e) { e.stopPropagation(); A.focusDriver(t.dataset.drv); }); });
  };
  A.focusDriver = function (id) {
    var el = $('#thesis .driver[data-id="' + id + '"]'); if (!el) return;
    if (S.view !== 'chain') A.go('chain');
    el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  };
  A.renderThesis = function () {
    var el = $('#thesis'); if (!el) return;
    var s = S, ver = A.Model.saved(), h = '';
    DATA.drivers.forEach(function (d) {
      var st = s.driverStatus[d.id], val = ver.drivers ? ver.drivers[d.id] : 0;
      h += '<div class="driver ' + (st === '风险' ? 'risk' : '') + '" data-id="' + d.id + '"><div class="id">' + d.id + '</div><div><div class="nm">' + d.name + '</div><div class="mt"><span class="l">' + d.metric + ':</span><span class="v">' + F(val, d.fmt) + ' ' + d.unit + '</span><span class="l">· 资讯 ' + d.src.map(function (n) { return '<span class="tag drv" data-drv="' + d.id + '" style="font-size:8px">' + n.toUpperCase() + '</span>'; }).join(' ') + '</span></div></div><span class="pill ' + (st === '正常' ? 'ok' : st === '关注' ? 'watch' : 'risk') + '">' + st + '</span></div>';
    });
    h += '<div class="log"><div class="lt">变更记录 · 状态为何变化</div>' + s.driverLog.map(function (l) { return '<div class="li"><span class="tm">' + l.t + '</span> <b>' + l.id + '</b> — ' + l.txt + '</div>'; }).join('') + '</div>';
    el.innerHTML = h; A.Model.renderVer();
  };

  /* ---------- 观点（原电话会） ---------- */
  var waveN = 64;
  function callSec() {
    var last = DATA.transcript[DATA.transcript.length - 1];
    if (!last || !/^\d+:\d{2}$/.test(last.t)) return 0;
    var a = last.t.split(':');
    return parseInt(a[0], 10) * 60 + parseInt(a[1], 10);
  }
  function callClock(sec) { sec = Math.max(0, Math.round(sec)); return ('0' + Math.floor(sec / 60)).slice(-2) + ':' + ('0' + sec % 60).slice(-2); }
  function renderCall() {
    var c = DATA.call || {};
    if ($('#call-title')) $('#call-title').textContent = c.title || '专家观点';
    if ($('#call-speaker')) $('#call-speaker').textContent = c.speaker || '专家';
    if ($('#call-count')) $('#call-count').textContent = DATA.transcript.length + ' 句';
    if ($('#call-src')) $('#call-src').textContent = c.source || '内置演示转写稿 · 非实时数据';
    var tl = $('#tr-list'); if (!tl) return;
    var h = '';
    DATA.transcript.forEach(function (l) { h += '<div class="tr-line ' + l.sp.toLowerCase() + (S.notes.some(function (b) { return b.src.indexOf(l.id) >= 0; }) ? ' cited' : '') + (S.selectedLine === l.id ? ' sel' : '') + '" data-id="' + l.id + '"><div class="sp">' + l.spZh + '<span class="tm">' + l.t + '</span></div><div class="tx">' + CH.esc(l.text) + '</div><button class="cite-btn" title="引用到笔记 (Alt+C)">⤴ 引用</button></div>'; });
    tl.innerHTML = h;
    var bars = '', r = DATA.rng(77); for (var i = 0; i < waveN; i++) bars += '<div class="wb" style="--h:' + (6 + Math.round(r() * 20)) + 'px"></div>';
    $('#wave').innerHTML = bars + '<div class="ph"></div>';
    renderBullets(); updateWave();
    $$('#tr-list .tr-line').forEach(function (el) {
      el.addEventListener('click', function (e) { if (e.target.classList.contains('cite-btn')) { A.citeLine(el.dataset.id); return; } A.selectLine(el.dataset.id); });
      el.addEventListener('mouseenter', function () { $$('#bullets .bullet').forEach(function (b) { if (b.dataset.src.indexOf(el.dataset.id) >= 0) { b.classList.add('src-hl'); drawLink(b, el); } }); });
      el.addEventListener('mouseleave', function () { clearLinks(); });
    });
  }
  A.selectLine = function (id) {
    var s = S; if (s.selectedLine === id) return; s.selectedLine = id;
    $$('#tr-list .tr-line').forEach(function (el) { el.classList.toggle('sel', el.dataset.id === id); });
    if (s.settings.autocite) A.citeLine(id);
  };
  function guessDriver(t) { if (/ETF|赎回|机构|做市|风险平价/.test(t)) return '#1'; if (/量子|公钥|密码|分叉|安全预算|算力|矿工|hash|关机/.test(t)) return '#2'; if (/长期持有|LTH|早期地址|早期币|钱包|积累|派发/.test(t)) return '#3'; if (/结算|活跃地址|稳定币|采用/.test(t)) return '#4'; return '#1'; }
  A.citeLine = function (id, silent) {
    var s = S; if (s.notes.some(function (b) { return b.src.indexOf(id) >= 0; })) return;
    var l = DATA.transcript.filter(function (x) { return x.id === id; })[0]; if (!l) return;
    var b = { id: 'b' + Date.now(), text: l.text, src: [id], mr: !!silent, drv: guessDriver(l.text), fresh: true };
    s.notes.push(b); renderBullets(); $$('#tr-list .tr-line').forEach(function (el) { if (el.dataset.id === id) el.classList.add('cited'); });
    if (!silent) { var el = $('#bullets .bullet:last-child'); if (el) { el.classList.add('new'); el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } }
    A.toast('<div class="ti" style="color:var(--cyan)">⤴</div><div><b>已引用到笔记</b><span>' + l.spZh + ' · ' + l.t + ' — 如需供“更新估值”使用，请标记为模型相关。</span></div>', '', 3200);
  };
  function renderBullets() {
    var s = S, h = '', box = $('#bullets'); if (!box) return;
    s.notes.forEach(function (b) {
      h += '<div class="bullet' + (b.fresh ? ' new' : '') + '" data-id="' + b.id + '" data-src="' + b.src.join(' ') + '"><span class="pt"></span><div class="tx">' + CH.esc(b.text) + '</div><div class="meta">' + b.src.map(function (t) { return '<span class="ref" data-src="' + t + '">' + t.toUpperCase() + '</span>'; }).join('') + '<span class="chip' + (b.mr ? ' on' : '') + '" data-mr="' + b.id + '">模型相关</span>' + ['#1', '#2', '#3', '#4'].map(function (d) { return '<span class="chip drv' + (b.drv === d ? ' on' : '') + '" data-drv="' + b.id + '" data-d="' + d + '">' + d + '</span>'; }).join('') + '<span class="del" data-del="' + b.id + '" title="删除">✕</span></div></div>';
      b.fresh = false;
    });
    if (!s.notes.length) h = '<div class="empty" style="height:auto;padding:30px 10px"><div class="ic">✎</div>选中一句观点并点击 <b>引用</b>。<br>之后悬停要点可回溯原文。</div>';
    box.innerHTML = h;
    var mr = s.notes.filter(function (b) { return b.mr; }).length;
    var nc = $('#notes-count'); if (nc) nc.textContent = s.notes.length + ' 条要点 · ' + mr + ' 条模型相关';
    var nm = $('#notes-mr'); if (nm) nm.textContent = mr + ' 条已标记，供“更新估值”使用';
    $$('#bullets .bullet').forEach(function (el) {
      el.addEventListener('mouseenter', function () { el.dataset.src.split(' ').forEach(function (id) { var l = $('#tr-list .tr-line[data-id="' + id + '"]'); if (l) { l.classList.add('src-hl'); l.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); drawLink(el, l); } }); });
      el.addEventListener('mouseleave', clearLinks);
    });
    $$('#bullets .ref').forEach(function (r) { r.addEventListener('click', function (e) { e.stopPropagation(); var l = $('#tr-list .tr-line[data-id="' + r.dataset.src + '"]'); if (l) { l.scrollIntoView({ block: 'center', behavior: 'smooth' }); l.classList.remove('flash'); void l.offsetWidth; l.classList.add('flash'); } }); });
    $$('#bullets [data-mr]').forEach(function (c) { c.addEventListener('click', function () { var b = s.notes.filter(function (x) { return x.id === c.dataset.mr; })[0]; b.mr = !b.mr; renderBullets(); }); });
    $$('#bullets [data-drv]').forEach(function (c) { c.addEventListener('click', function () { var b = s.notes.filter(function (x) { return x.id === c.dataset.drv; })[0]; b.drv = b.drv === c.dataset.d ? null : c.dataset.d; renderBullets(); }); });
    $$('#bullets [data-del]').forEach(function (c) { c.addEventListener('click', function () { s.notes = s.notes.filter(function (x) { return x.id !== c.dataset.del; }); renderBullets(); $$('#tr-list .tr-line').forEach(function (el) { el.classList.toggle('cited', s.notes.some(function (b) { return b.src.indexOf(el.dataset.id) >= 0; })); }); }); });
  }
  A.sizeLinks = function () { var a = $('#call-area'), svg = $('#links'); if (!a || !svg) return; svg.setAttribute('width', a.clientWidth); svg.setAttribute('height', a.clientHeight); svg.setAttribute('viewBox', '0 0 ' + a.clientWidth + ' ' + a.clientHeight); };
  function drawLink(bullet, line) {
    A.sizeLinks(); var svg = $('#links'), ar = $('#call-area').getBoundingClientRect(), b = bullet.getBoundingClientRect(), l = line.getBoundingClientRect();
    var x1 = l.right - ar.left - 4, y1 = l.top - ar.top + l.height / 2, x2 = b.left - ar.left, y2 = b.top - ar.top + 22;
    var d = 'M' + x1 + ' ' + y1 + ' C' + (x1 + 90) + ' ' + y1 + ', ' + (x2 - 90) + ' ' + y2 + ', ' + x2 + ' ' + y2;
    svg.innerHTML = '<defs><linearGradient id="lg" x1="0" x2="1"><stop offset="0" stop-color="#38E1FF"/><stop offset="1" stop-color="#9B6BFF"/></linearGradient><filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>' +
      '<path d="' + d + '" fill="none" stroke="url(#lg)" stroke-width="6" opacity="0.35" filter="url(#glow)"/><path d="' + d + '" fill="none" stroke="url(#lg)" stroke-width="2" filter="url(#glow)"/><circle cx="' + x1 + '" cy="' + y1 + '" r="4" fill="#38E1FF"/><circle cx="' + x2 + '" cy="' + y2 + '" r="4" fill="#9B6BFF"/>';
  }
  function clearLinks() { var l = $('#links'); if (l) l.innerHTML = ''; $$('.src-hl').forEach(function (e) { e.classList.remove('src-hl'); }); }
  function updateWave() {
    var el = $('#tr-list'); if (!el) return;
    var p = el.scrollHeight > el.clientHeight ? el.scrollTop / (el.scrollHeight - el.clientHeight) : 1;
    $$('#wave .wb').forEach(function (b, i) { b.classList.toggle('on', i < p * waveN); });
    var ph = $('#wave .ph'); if (ph) { ph.style.left = (p * 100) + '%'; }
    var secs = Math.round(callSec() * p); $('#wave-time').textContent = callClock(secs) + ' / ' + callClock(callSec()); $('#call-progress').textContent = Math.round(p * 100) + '%';
  }
  function togglePlay() {
    var s = S, el = $('#tr-list'); s.playing = !s.playing; $('#play').textContent = s.playing ? '❚❚' : '▶';
    if (s.playing) { var step = function () { if (!s.playing) return; el.scrollTop += 3; if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) { s.playing = false; $('#play').textContent = '▶'; return; } S.timers.push(setTimeout(step, 60)); }; step(); }
  }

  /* ---------- citations ---------- */
  A.openCitation = function (type, id) {
    A.closeModal();
    if (type === 'news') { A.go('chain'); var el = $('#news .news[data-id="' + id + '"]'); if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.remove('hl'); void el.offsetWidth; el.classList.add('hl'); setTimeout(function () { el.classList.remove('hl'); }, 2500); } }
    else if (type === 'tr') { A.go('call'); var l = $('#tr-list .tr-line[data-id="' + id + '"]'); if (l) { l.scrollIntoView({ block: 'center', behavior: 'smooth' }); A.selectLine(id); l.classList.add('flash'); setTimeout(function () { l.classList.remove('flash'); }, 1800); } }
    else if (type === 'cell') { var p = id.replace(/^'|'$/g, '').split('!'); A.go('model'); A.setModelTab('workbook'); A.Excel.sheet = p[0]; A.Excel.render(); A.Excel.select(A.state.wb.index[p[0]], p[1]); }
    else if (type === 'file') { var f = A.findFile(id); if (f) { A.renderTree(); var fe = $('#tree .ffile[data-file="' + id + '"]'); if (fe) { fe.classList.add('flash'); } } }
    else if (type === 'q') { var a = A.AI.action('pm'); if (a) A.AI.open(a.id); }
  };
  A.setModelTab = function (t) {
    S.modelTab = t; $$('#model-tabs button').forEach(function (b) { b.classList.toggle('active', b.dataset.t === t); });
    $('#model-overview').style.display = t === 'overview' ? '' : 'none'; $('#model-workbook').style.display = t === 'workbook' ? 'flex' : 'none';
    if (t === 'overview') A.Model.renderCharts(); else A.Excel.render(true);
  };

  /* ---------- recalc hub ---------- */
  A.recalc = function () {
    var s = S, ctx = s.wb.recalc(), changed = s.wb.commit(ctx); s.ctx = ctx; s.live = A.Model.outputs(ctx);
    A.Model.render(); A.Model.renderCharts();
    if (s.modelTab === 'workbook') { A.Excel.flashSet = new Set(changed); A.Excel.render(true); } else A.Excel.updateChecks();
    A.Outputs.refreshStale(); A.Model.checkFlip();
    if (A.Model.persistSoon) A.Model.persistSoon();
    return changed;
  };
  A.renderAll = function () { A.onClock(); A.renderTree(); A.renderThesis(); A.AI.render(); if (S.view === 'outputs') A.Outputs.render(); };

  /* ---------- command palette ---------- */
  var palSel = 0;
  function paletteItems() {
    var s = S, items = [
      { g: '导航', k: '行情终端', run: function () { A.go('market'); } }, { g: '导航', k: '衍生品', run: function () { A.go('deriv'); } }, { g: '导航', k: '链上·资讯', run: function () { A.go('chain'); } }, { g: '导航', k: '空投', run: function () { A.go('airdrop'); } }, { g: '导航', k: '交易计划', run: function () { A.go('plan'); } },
      { g: '导航', k: '观点', run: function () { A.go('call'); } }, { g: '导航', k: '估值', run: function () { A.go('model'); } }, { g: '导航', k: '产出', run: function () { A.go('outputs'); } }, { g: '导航', k: '设置', run: function () { A.go('settings'); } }
    ];
    if (window.CRYPTO && A.Crypto) {
      CRYPTO.PAIRS.forEach(function (p) { items.push({ g: '交易对', k: '切换到 ' + p.t + '/USDT', run: function () { A.go('market'); A.Crypto.setPair(p.t); } }); });
      CRYPTO.TF.forEach(function (t) { items.push({ g: '周期', k: 'K 线周期 ' + t.label, run: function () { A.go('market'); A.Crypto.setTf(t.k); } }); });
      items.push({ g: '行情', k: '立即刷新全部实时数据', run: function () { A.Crypto.refresh(true); } });
    }
    DATA.actions.forEach(function (a) { items.push({ g: 'HY4', k: '运行：' + a.title + '（→ ' + a.clock + '）', run: function () { A.AI.open(a.id); } }); });
    items.push({ g: '估值', k: '保存版本', run: function () { A.Model.save(); } }, { g: '估值', k: '导出 .xlsx（下载）', run: function () { A.Excel.download(); } }, { g: '估值', k: '版本历史', run: A.Model.history }, { g: '估值', k: '打开 Excel 工作簿页签', run: function () { A.go('model'); A.setModelTab('workbook'); } });
    items.push({ g: '观点', k: '引用选中的句子', run: function () { if (s.selectedLine) A.citeLine(s.selectedLine); } }, { g: '工作流', k: '跳过正在运行的工作流', run: function () { if (s.running) A.AI.skipAll(); } }, { g: '显示', k: '切换涨跌配色（绿涨 / 红涨）', run: function () { A.setSetting('redup', !s.settings.redup); } });
    return items;
  }
  function renderPalette(q) {
    var items = paletteItems().filter(function (i) { return !q || (i.g + ' ' + i.k).toLowerCase().indexOf(q.toLowerCase()) >= 0; });
    palSel = Math.min(palSel, Math.max(0, items.length - 1));
    var g = '', h = '';
    items.forEach(function (i, idx) { if (i.g !== g) { g = i.g; h += '<div class="pg">' + g + '</div>'; } h += '<div class="pi' + (idx === palSel ? ' sel' : '') + '" data-i="' + idx + '">' + i.k + '<span class="k">↵</span></div>'; });
    $('#palette-list').innerHTML = h || '<div class="pg">无匹配结果</div>';
    $$('#palette-list .pi').forEach(function (el) { el.addEventListener('click', function () { items[+el.dataset.i].run(); closePalette(); }); });
    return items;
  }
  function openPalette() { $('#overlay-palette').classList.add('on'); $('#palette-input').value = ''; palSel = 0; renderPalette(''); $('#palette-input').focus(); }
  function closePalette() { $('#overlay-palette').classList.remove('on'); }

  /* ---------- theme ---------- */
  A.setTheme = function (theme, quiet) {
    theme = theme === 'light' ? 'light' : 'dark';
    S.settings.theme = theme;
    $('#stage').classList.toggle('light', theme === 'light');
    document.body.classList.toggle('light', theme === 'light');
    $$('#theme-switch button').forEach(function (b) { b.classList.toggle('active', b.dataset.theme === theme); b.setAttribute('aria-pressed', b.dataset.theme === theme ? 'true' : 'false'); });
    try { localStorage.setItem('btc-desk-theme', theme); } catch (e) {}
    if (!quiet && S.wb) {
      if (A.Crypto) A.Crypto.render();
      A.Model.renderCharts(); if (S.view === 'outputs') A.Outputs.render();
    }
  };

  /* ---------- settings ---------- */
  A.setSetting = function (k, val) {
    var s = S; s.settings[k] = val;
    $$('.switch[data-set="' + k + '"]').forEach(function (sw) { sw.classList.toggle('on', !!val); });
    if (k === 'redup') {
      $('#stage').classList.toggle('redup', !!val);
      if (A.Crypto) A.Crypto.render();
      A.Model.renderCharts(); if (s.view === 'outputs') A.Outputs.render();
    }
  };

  /* ---------- init ---------- */
  A.init = function () {
    var s = S;
    var z = A.nowUTC8();
    s.clock = z.sec; s.ceiling = z.sec;
    DATA.session.short = z.iso; DATA.session.dateCn = z.dateCn; DATA.session.date = z.dateCn;
    DATA.actions.forEach(function (a) {
      var raw = JSON.parse(JSON.stringify(a).replace(/2026-12-06/g, z.iso));
      Object.keys(raw).forEach(function (k) { a[k] = raw[k]; });
      var off = a.time - DATA.session.start;
      a.time = ((z.sec + off) % 86400 + 86400) % 86400;
      a.clock = A.clockStr(a.time);
    });
    // 估值模型：恢复本地版本记录 → 现价取当日数据（daily.js 覆盖后的 DATA.stocks[0].p）→ 数据日期推进时自动记录新版本
    var spot = DATA.stocks[0] && DATA.stocks[0].p;
    var boot = A.Model.boot(spot);
    s.wb = boot.wb; s.ctx = boot.ctx; s.live = boot.live;
    s.versions = boot.versions; s.exports = boot.exports; s.nextExport = boot.nextExport;
    s.selExport = boot.selExport; s.files = boot.files; s.dirty = boot.dirty; s.saveNote = boot.saveNote;
    var label = A.Model.saved().label;
    // 工作区文件：模型文件跟随当前版本号（BTC_Model_v1.xlsx → BTC_Model_v2.xlsx …）
    s.files.forEach(function (d) { (d.children || []).forEach(function (f) { if (/^BTC_Model_v\d+\.xlsx$/.test(f.name)) { f.name = 'BTC_Model_' + label + '.xlsx'; f.model = true; } }); });
    if (!s.exports.length) {
      A.Outputs.create('BTC_Model_' + label + '_export.xlsx', z.short, '研究');
    } else {
      // 持久化的导出：确保登记在工作区（不重复添加）
      s.exports.forEach(function (ex) { A.addFile('研究', ex.name, null, true); });
    }
    var f = A.findFile('BTC_Model_' + label + '_export.xlsx'); if (f) { f.badge = null; f.slide = false; }
    A.Outputs.cmpA = s.exports.length > 1 ? s.exports[s.exports.length - 2].id : (s.exports[0] ? s.exports[0].id : null);
    A.Outputs.refreshStale();
    A.Model.persist();
    var fit = function () { var sc = Math.min(window.innerWidth / 1920, window.innerHeight / 1080); var st = $('#stage'); st.style.transform = 'translate(' + ((window.innerWidth - 1920 * sc) / 2) + 'px,' + ((window.innerHeight - 1080 * sc) / 2) + 'px) scale(' + sc + ')'; };
    window.addEventListener('resize', function () {
      fit(); A.sizeLinks();
      if (A.Crypto) A.Crypto.render();
      if (s.view === 'model' && s.modelTab === 'overview') A.Model.renderCharts();
      if (s.view === 'outputs') A.Outputs.render();
    });
    fit();
    var savedTheme = 'light'; try { savedTheme = localStorage.getItem('btc-desk-theme') || 'light'; } catch (e) {}
    A.setTheme(savedTheme, true);
    A.renderTree(); A.renderNews(); A.renderThesis(); renderCall();
    A.Model.render(); A.Model.renderInputs(); A.Model.renderCharts(); A.Excel.render(); A.Outputs.render(); A.AI.render(); A.onClock();
    if (A.Crypto) A.Crypto.init();
    if (A.Airdrop) A.Airdrop.init();
    if (A.Plan) A.Plan.render();
    // nav
    $$('#views button').forEach(function (b) { b.addEventListener('click', function () { A.go(b.dataset.view); }); });
    $$('#theme-switch button').forEach(function (b) { b.addEventListener('click', function () { A.setTheme(b.dataset.theme); }); });
    $('#search').addEventListener('click', openPalette);
    $('#overlay-palette').addEventListener('click', function (e) { if (e.target.id === 'overlay-palette') closePalette(); });
    $('#overlay-modal').addEventListener('click', function (e) { if (e.target.id === 'overlay-modal') A.closeModal(); });
    $('#palette-input').addEventListener('input', function () { palSel = 0; renderPalette(this.value); });
    $('#palette-input').addEventListener('keydown', function (e) { var items = paletteItems().filter(function (i) { return !this.value || (i.g + ' ' + i.k).toLowerCase().indexOf(this.value.toLowerCase()) >= 0; }, this); if (e.key === 'ArrowDown') { e.preventDefault(); palSel = Math.min(palSel + 1, items.length - 1); renderPalette(this.value); } else if (e.key === 'ArrowUp') { e.preventDefault(); palSel = Math.max(palSel - 1, 0); renderPalette(this.value); } else if (e.key === 'Enter') { e.preventDefault(); if (items[palSel]) { items[palSel].run(); closePalette(); } } else if (e.key === 'Escape') closePalette(); });
    setInterval(A.onClock, 1000);
    // 观点
    $('#play').addEventListener('click', togglePlay);
    $('#tr-list').addEventListener('scroll', updateWave);
    $('#send-model').addEventListener('click', function () { A.AI.open('model'); });
    // 估值
    $$('#model-tabs button').forEach(function (b) { b.addEventListener('click', function () { A.setModelTab(b.dataset.t); }); });
    $('#btn-save').addEventListener('click', function () { A.Model.save(); });
    $('#btn-history').addEventListener('click', A.Model.history);
    $('#btn-export').addEventListener('click', function () { A.Excel.download(); A.Outputs.create('BTC_Model_' + A.Model.saved().label + '_export_' + A.hhmm(s.clock).replace(':', '') + '.xlsx', A.hhmm(s.clock), '研究'); A.go('outputs'); });
    $('#btn-download').addEventListener('click', A.Outputs.download);
    $$('#out-tabs button').forEach(function (b) { b.addEventListener('click', function () { A.Outputs.tab = b.dataset.t; A.Outputs.render(); }); });
    A.Excel.bind();
    // 设置
    $$('.switch[data-set]').forEach(function (sw) { sw.addEventListener('click', function () { A.setSetting(sw.dataset.set, !s.settings[sw.dataset.set]); }); });
    var rs = $('#btn-reset'); if (rs) rs.addEventListener('click', function () { try { localStorage.removeItem('crypto-desk-cache-v1'); } catch (e) {} location.reload(); });
    // 键盘
    document.addEventListener('keydown', function (e) {
      var typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); A.Model.save(); return; }
      if (e.key === 'Escape') { closePalette(); A.closeModal(); return; }
      if (typing) return;
      if (e.altKey && e.key.toLowerCase() === 'c') { e.preventDefault(); if (s.selectedLine) A.citeLine(s.selectedLine); return; }
      var m = { '1': 'market', '2': 'deriv', '3': 'chain', '4': 'airdrop', '5': 'plan', '6': 'call', '7': 'model', '8': 'outputs', '9': 'settings' };
      if (m[e.key] && !A.Excel.editing) A.go(m[e.key]);
    });
    // 支持 #market / #airdrop 等深链直达对应视图
    try { var hv = String(location.hash || '').replace(/^#/, '').toLowerCase(); if (VIEWS.indexOf(hv) >= 0) A.go(hv); } catch (e) {}
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', A.init); else A.init();
})(APP);
