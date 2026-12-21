/* ------------------------------------------------------------------
   CH: tiny SVG chart helpers (no libraries)
------------------------------------------------------------------- */
var CH = (function () {
  'use strict';
  function svg(w, h, inner, cls) { return '<svg class="csvg ' + (cls || '') + '" viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '">' + inner + '</svg>'; }
  function T(x, y, s, a) { return '<text x="' + x + '" y="' + y + '" ' + (a || '') + '>' + s + '</text>'; }
  function path(pts) { return pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' '); }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
  function rng(v, a, b) { var mn = Infinity, mx = -Infinity; v.forEach(function (x) { if (x < mn) mn = x; if (x > mx) mx = x; }); if (a !== undefined) mn = Math.min(mn, a); if (b !== undefined) mx = Math.max(mx, b); if (mn === mx) { mx = mn + 1; } return [mn, mx]; }
  function nice(v) { var p = Math.pow(10, Math.floor(Math.log10(Math.abs(v) || 1))); var n = v / p; var f = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10; return f * p; }

  /* sparkline */
  function spark(pts, w, h, color, fill) {
    var r = rng(pts), mn = r[0], mx = r[1], sp = (mx - mn) || 1, o = [];
    var xy = pts.map(function (p, i) { return [i / (pts.length - 1) * w, h - 2 - (p - mn) / sp * (h - 4)]; });
    var d = path(xy);
    o.push(fill ? '<path d="' + d + 'L' + w + ' ' + h + 'L0 ' + h + 'Z" fill="' + color + '" opacity="0.12"/>' : '');
    o.push('<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="1.4" stroke-linejoin="round"/>');
    var l = xy[xy.length - 1]; o.push('<circle cx="' + l[0] + '" cy="' + l[1] + '" r="2" fill="' + color + '"/>');
    return svg(w, h, o.join(''));
  }

  /* candlestick chart with MA20 and event markers; binds hover tooltip */
  function candles(container, data, C, tipEl) {
    var w = container.clientWidth || 700, h = container.clientHeight || 260;
    var L = 46, R = 14, Tm = 16, B = 34, iw = w - L - R, ih = h - Tm - B, n = data.length, step = iw / n;
    var hi = -Infinity, lo = Infinity, ma = [], closes = [];
    data.forEach(function (d, i) { if (d.h > hi) hi = d.h; if (d.l < lo) lo = d.l; closes.push(d.c); var s = closes.slice(Math.max(0, i - 19), i + 1); ma.push(i >= 19 ? s.reduce(function (a, b) { return a + b; }, 0) / 20 : null); });
    var pad = (hi - lo) * 0.08; hi += pad; lo -= pad;
    var y = function (v) { return Tm + ih - (v - lo) / (hi - lo) * ih; }, x = function (i) { return L + (i + 0.5) * step; };
    var o = [];
    for (var g = 0; g <= 5; g++) { var v = lo + (hi - lo) * g / 5, yy = y(v); o.push('<line class="grid" x1="' + L + '" x2="' + (w - R) + '" y1="' + yy + '" y2="' + yy + '"/>'); o.push(T(L - 6, yy + 3, v.toFixed(0), 'text-anchor="end"')); }
    o.push('<line class="ax" x1="' + L + '" x2="' + (w - R) + '" y1="' + (Tm + ih) + '" y2="' + (Tm + ih) + '"/>');
    [0, 15, 31, 47, 63].forEach(function (i) { o.push(T(x(i), Tm + ih + 14, data[i].d.slice(5), 'text-anchor="middle"')); });
    var bw = Math.max(3, step * 0.55);
    data.forEach(function (d, i) {
      var up = d.c >= d.o, col = up ? C.up : C.down, cx = x(i);
      o.push('<line x1="' + cx + '" x2="' + cx + '" y1="' + y(d.h).toFixed(1) + '" y2="' + y(d.l).toFixed(1) + '" stroke="' + col + '" stroke-width="1"/>');
      var t = y(Math.max(d.o, d.c)), b2 = y(Math.min(d.o, d.c));
      o.push('<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + t.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, b2 - t).toFixed(1) + '" fill="' + col + '"' + (up ? '' : ' fill-opacity="0.9"') + '/>');
      if (d.ev) { o.push('<path d="M' + (cx - 4) + ' ' + (Tm + ih - 7) + 'L' + (cx + 4) + ' ' + (Tm + ih - 7) + 'L' + cx + ' ' + (Tm + ih - 1) + 'Z" fill="' + C.amber + '"/>'); o.push('<line x1="' + cx + '" x2="' + cx + '" y1="' + y(d.h).toFixed(1) + '" y2="' + (Tm + ih - 8) + '" stroke="' + C.amber + '" stroke-dasharray="2 3" opacity="0.5"/>'); }
    });
    var mp = ma.map(function (v, i) { return v === null ? null : [x(i), y(v)]; }).filter(Boolean);
    o.push('<path d="' + path(mp) + '" fill="none" stroke="' + C.cyan + '" stroke-width="1.6" opacity="0.9"/>');
    var last = data[n - 1];
    o.push('<line x1="' + L + '" x2="' + (w - R) + '" y1="' + y(last.c) + '" y2="' + y(last.c) + '" stroke="' + C.muted + '" stroke-dasharray="3 3" opacity="0.6"/>');
    o.push(T(w - R, y(last.c) - 4, 'close ' + last.c.toFixed(2), 'text-anchor="end" style="fill:' + C.muted + '"'));
    o.push('<line id="ch-x" x1="0" x2="0" y1="' + Tm + '" y2="' + (Tm + ih) + '" stroke="' + C.blue + '" opacity="0"/>');
    o.push('<rect id="ch-hl" x="0" y="0" width="' + step + '" height="' + ih + '" y="' + Tm + '" fill="' + C.blue + '" opacity="0"/>');
    var base = o.join('');
    container.innerHTML = svg(w, h, base + '<g id="ch-cross"></g><rect id="ch-cap" x="' + L + '" y="' + Tm + '" width="' + iw + '" height="' + ih + '" fill="transparent"/>');
    var cap = container.querySelector('#ch-cap'), cross = container.querySelector('#ch-cross'), hlx = container.querySelector('#ch-hl'), chx = container.querySelector('#ch-x');
    function move(e) {
      var r = container.getBoundingClientRect(), sx = r.width / w;
      var px = (e.clientX - r.left) / sx, i = Math.max(0, Math.min(n - 1, Math.floor((px - L) / step))), d = data[i];
      hlx.setAttribute('x', L + i * step); hlx.setAttribute('opacity', 0.08); chx.setAttribute('x1', x(i)); chx.setAttribute('x2', x(i)); chx.setAttribute('opacity', 0.8);
      var chg = i ? (d.c / data[i - 1].c - 1) * 100 : 0;
      cross.innerHTML = '<circle cx="' + x(i) + '" cy="' + y(d.c) + '" r="3.5" fill="#fff" stroke="' + C.blue + '"/>';
      tipEl.innerHTML = '<b style="color:#fff">' + d.d + '</b>' + (d.ev ? '  <span style="color:' + C.amber + '">◆ ' + esc(d.ev) + '</span>' : '') + '\nO ' + d.o.toFixed(2) + '   H ' + d.h.toFixed(2) + '\nL ' + d.l.toFixed(2) + '   C ' + d.c.toFixed(2) + '\nVol ' + d.v + 'M   Δ <span style="color:' + (chg >= 0 ? C.up : C.down) + '">' + (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%</span>' + (ma[i] ? '\nMA20 ' + ma[i].toFixed(2) : '');
      tipEl.classList.add('on');
      var tx = x(i) * sx + 14, ty = (e.clientY - r.top) - 20;
      if (tx > r.width - 200) tx = x(i) * sx - 190; tipEl.style.left = tx + 'px'; tipEl.style.top = Math.max(4, Math.min(ty, r.height - 110)) + 'px';
    }
    cap.addEventListener('mousemove', move);
    cap.addEventListener('mouseleave', function () { tipEl.classList.remove('on'); hlx.setAttribute('opacity', 0); chx.setAttribute('opacity', 0); cross.innerHTML = ''; });
  }

  function heatColor(chg, C) {
    var t = Math.max(-1, Math.min(1, chg / 3)), up = t >= 0, col = up ? C.up : C.down, a = 0.15 + Math.abs(t) * 0.75;
    return 'background:' + col.replace(')', ',' + a.toFixed(2) + ')').replace('rgb', 'rgba') + ';color:#fff';
  }

  /* stacked horizontal bar (SOTP) */
  function stackBar(parts, w, h) {
    // parts: [{v, color, label}]
    var tot = parts.reduce(function (a, p) { return a + p.v; }, 0), x = 0, o = [];
    parts.forEach(function (p) { var ww = p.v / tot * w; o.push('<rect x="' + x.toFixed(1) + '" y="0" width="' + ww.toFixed(1) + '" height="' + h + '" fill="' + p.color + '" rx="2"/>'); if (ww > 48) o.push(T((x + ww / 2).toFixed(1), h / 2 + 4, (p.v / tot * 100).toFixed(0) + '%', 'text-anchor="middle" style="fill:#04060B;font-weight:700"')); x += ww; });
    return svg(w, h, o.join(''));
  }

  /* grouped bars */
  function grouped(series, labels, w, h, C, opts) {
    opts = opts || {};
    var L = 48, R = 10, Tm = 24, B = 26, iw = w - L - R, ih = h - Tm - B, n = labels.length, k = series.length, gw = iw / n, bw = Math.min(18, gw / (k + 1.2));
    var all = []; series.forEach(function (s) { s.v.forEach(function (x) { all.push(x); }); });
    var mx = nice(Math.max.apply(null, all) * 1.1), y = function (v) { return Tm + ih - v / mx * ih; };
    var o = [];
    for (var g = 0; g <= 4; g++) { var yy = y(mx * g / 4); o.push('<line class="grid" x1="' + L + '" x2="' + (w - R) + '" y1="' + yy + '" y2="' + yy + '"/>'); o.push(T(L - 6, yy + 3, opts.unit ? '$' + (mx * g / 4).toFixed(0) + opts.unit : (mx * g / 4 / 1000).toFixed(0) + 'k', 'text-anchor="end"')); }
    labels.forEach(function (lb, i) {
      var gx = L + i * gw + gw / 2;
      series.forEach(function (s, j) { var bx = gx + (j - (k - 1) / 2) * (bw + 3) - bw / 2; o.push('<rect x="' + bx.toFixed(1) + '" y="' + y(s.v[i]).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (Tm + ih - y(s.v[i])).toFixed(1) + '" fill="' + s.color + '" rx="2"><title>' + esc(lb) + ' ' + s.name + ': ' + s.v[i].toFixed(0) + '</title></rect>'); });
      var step = gw < 46 ? 2 : 1; if (i % step === 0 || i === n - 1) o.push(T(gx, Tm + ih + 15, lb, 'text-anchor="middle"'));
    });
    var lx = L; series.forEach(function (s) { o.push('<rect x="' + lx + '" y="6" width="9" height="9" fill="' + s.color + '" rx="2"/>'); o.push(T(lx + 13, 14, esc(s.name), 'class="lb"')); lx += 18 + s.name.length * 6.5; });
    return svg(w, h, o.join(''));
  }

  /* line chart with optional bars on secondary scale */
  function lines(series, labels, w, h, C, bars) {
    var L = 44, R = 44, Tm = 24, B = 26, iw = w - L - R, ih = h - Tm - B, n = labels.length;
    var all = []; series.forEach(function (s) { all = all.concat(s.v); });
    var r = rng(all, 0), mx = nice(r[1] * 1.1), y = function (v) { return Tm + ih - v / mx * ih; }, x = function (i) { return L + (n === 1 ? iw / 2 : i / (n - 1) * iw); };
    var o = [];
    for (var g = 0; g <= 4; g++) { var yy = y(mx * g / 4); o.push('<line class="grid" x1="' + L + '" x2="' + (w - R) + '" y1="' + yy + '" y2="' + yy + '"/>'); o.push(T(L - 6, yy + 3, (mx * g / 4 * 100).toFixed(0) + '%', 'text-anchor="end"')); }
    labels.forEach(function (lb, i) { if (i % ((typeof gw !== 'undefined' ? gw : iw / n) < 44 ? 2 : 1) === 0 || i === n - 1) o.push(T(x(i), Tm + ih + 15, lb, 'text-anchor="middle"')); });
    if (bars) {
      var bm = nice(Math.max.apply(null, bars.v) * 1.15), bh = function (v) { return v / bm * ih; }, bw = iw / n * 0.5;
      bars.v.forEach(function (v, i) { o.push('<rect x="' + (x(i) - bw / 2).toFixed(1) + '" y="' + (Tm + ih - bh(v)).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + bh(v).toFixed(1) + '" fill="' + bars.color + '" opacity="0.45" rx="2"><title>' + esc(bars.name) + ' ' + labels[i] + ': ' + v.toFixed(0) + '</title></rect>'); });
      for (var g2 = 0; g2 <= 4; g2++) { var yy2 = y(mx * g2 / 4); o.push(T(w - R + 6, yy2 + 3, (bm * g2 / 4 / 1000).toFixed(0) + 'k', 'style="fill:' + bars.color + '"')); }
      o.push(T(w - R - 4, Tm + 10, bars.name, 'text-anchor="end" class="lb" style="fill:' + bars.color + '"'));
    }
    series.forEach(function (s) { var pts = s.v.map(function (v, i) { return [x(i), y(v)]; }); o.push('<path d="' + path(pts) + '" fill="none" stroke="' + s.color + '" stroke-width="2" stroke-linejoin="round"/>'); pts.forEach(function (p, i) { o.push('<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="2.5" fill="' + s.color + '"><title>' + esc(s.name) + ' ' + labels[i] + ': ' + (s.v[i] * 100).toFixed(1) + '%</title></circle>'); }); });
    var lx = L; series.forEach(function (s) { o.push('<rect x="' + lx + '" y="6" width="9" height="9" fill="' + s.color + '" rx="2"/>'); o.push(T(lx + 13, 14, esc(s.name), 'class="lb"')); lx += 18 + s.name.length * 6.5; });
    return svg(w, h, o.join(''));
  }

  /* stacked columns (revenue mix) */
  function stacked(series, labels, w, h) {
    var L = 44, R = 10, Tm = 52, B = 26, iw = w - L - R, ih = h - Tm - B, n = labels.length, gw = iw / n, bw = Math.min(30, gw * 0.6);
    var tot = labels.map(function (_, i) { return series.reduce(function (a, s) { return a + s.v[i]; }, 0); }), mx = nice(Math.max.apply(null, tot) * 1.1), y = function (v) { return Tm + ih - v / mx * ih; };
    var o = [];
    for (var g = 0; g <= 4; g++) { var yy = y(mx * g / 4); o.push('<line class="grid" x1="' + L + '" x2="' + (w - R) + '" y1="' + yy + '" y2="' + yy + '"/>'); o.push(T(L - 6, yy + 3, '$' + (mx * g / 4 / 1000).toFixed(0) + 'B', 'text-anchor="end"')); }
    labels.forEach(function (lb, i) { var cx = L + i * gw + gw / 2, acc = 0; series.forEach(function (s) { var v = s.v[i]; o.push('<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + y(acc + v).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(0, y(acc) - y(acc + v)).toFixed(1) + '" fill="' + s.color + '"><title>' + esc(lb) + ' ' + esc(s.name) + ': $' + v.toFixed(0) + 'M</title></rect>'); acc += v; }); if (i % ((typeof gw !== 'undefined' ? gw : iw / n) < 44 ? 2 : 1) === 0 || i === n - 1) o.push(T(cx, Tm + ih + 15, lb, 'text-anchor="middle"')); });
    var lx = L; series.forEach(function (s, i) { if (i === 3) lx = L; var ly = i < 3 ? 6 : 20; o.push('<rect x="' + lx + '" y="' + ly + '" width="9" height="9" fill="' + s.color + '" rx="2"/>'); o.push(T(lx + 13, ly + 8, esc(s.name), 'class="lb"')); lx += 18 + s.name.length * 6.5; });
    return svg(w, h, o.join(''));
  }

  /* football field */
  function football(rows, price, tp, w, h, C) {
    var L = 110, R = 16, Tm = 14, B = 26, iw = w - L - R, ih = h - Tm - B, rh = ih / rows.length;
    var mn = Math.min.apply(null, rows.map(function (r) { return r.lo; })), mx = Math.max.apply(null, rows.map(function (r) { return r.hi; }));
    mn = Math.min(mn, price) - 20; mx = Math.max(mx, tp) + 20;
    var x = function (v) { return L + (v - mn) / (mx - mn) * iw; }, o = [];
    for (var g = 0; g <= 4; g++) { var v = mn + (mx - mn) * g / 4; o.push('<line class="grid" x1="' + x(v) + '" x2="' + x(v) + '" y1="' + Tm + '" y2="' + (Tm + ih) + '"/>'); o.push(T(x(v), Tm + ih + 15, '$' + Math.round(v / 1000) + 'k', 'text-anchor="middle"')); }
    rows.forEach(function (r, i) { var yy = Tm + i * rh + rh * 0.3; o.push(T(L - 8, yy + rh * 0.25 + 4, esc(r.name), 'text-anchor="end" class="lb"')); o.push('<rect x="' + x(r.lo).toFixed(1) + '" y="' + yy.toFixed(1) + '" width="' + (x(r.hi) - x(r.lo)).toFixed(1) + '" height="' + (rh * 0.4).toFixed(1) + '" rx="4" fill="' + r.color + '" opacity="0.55"/>'); o.push('<line x1="' + x(r.base).toFixed(1) + '" x2="' + x(r.base).toFixed(1) + '" y1="' + (yy - 3).toFixed(1) + '" y2="' + (yy + rh * 0.4 + 3).toFixed(1) + '" stroke="#fff" stroke-width="2"/>'); o.push(T(x(r.hi) + 6, yy + rh * 0.25 + 4, '$' + r.hi.toFixed(0), 'style="fill:' + C.muted + '"')); });
    o.push('<line x1="' + x(price) + '" x2="' + x(price) + '" y1="' + Tm + '" y2="' + (Tm + ih) + '" stroke="' + C.muted + '" stroke-dasharray="4 3" stroke-width="1.5"/>'); o.push(T(x(price) - 5, Tm - 3, '现价 $' + Math.round(price).toLocaleString('en-US'), 'text-anchor="end" style="fill:' + C.muted + '"'));
    o.push('<line x1="' + x(tp) + '" x2="' + x(tp) + '" y1="' + Tm + '" y2="' + (Tm + ih) + '" stroke="' + C.cyan + '" stroke-width="2"/>'); o.push(T(x(tp) + 5, Tm - 3, '目标价 $' + Math.round(tp).toLocaleString('en-US'), 'text-anchor="start" style="fill:' + C.cyan + ';font-weight:700"'));
    return svg(w, h, o.join(''));
  }

  /* waterfall */
  function waterfall(steps, w, h, C) {
    var L = 10, R = 10, Tm = 26, B = 40, iw = w - L - R, ih = h - Tm - B, n = steps.length, gw = iw / n, bw = Math.min(46, gw * 0.6);
    var acc = 0, tops = steps.map(function (s) { if (s.total) { var t = [0, s.v]; acc = s.v; return t; } var t = [acc, acc + s.v]; acc += s.v; return t; });
    var mx = nice(Math.max.apply(null, tops.map(function (t) { return t[1]; })) * 1.1), y = function (v) { return Tm + ih - v / mx * ih; }, o = [];
    for (var g = 0; g <= 4; g++) { var yy = y(mx * g / 4); o.push('<line class="grid" x1="' + L + '" x2="' + (w - R) + '" y1="' + yy + '" y2="' + yy + '"/>'); }
    steps.forEach(function (s, i) { var cx = L + i * gw + gw / 2, t = tops[i]; o.push('<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + y(t[1]).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, y(t[0]) - y(t[1])).toFixed(1) + '" rx="3" fill="' + (s.total ? C.cyan : C.blue) + '" opacity="' + (s.total ? 0.95 : 0.7) + '"/>'); o.push(T(cx, y(t[1]) - 4, (s.v >= 0 ? '+' : '') + s.v.toFixed(0), 'text-anchor="middle" style="fill:#fff"')); o.push('<text x="' + cx + '" y="' + (Tm + ih + 14) + '" text-anchor="middle" class="lb" transform="rotate(-30 ' + cx + ' ' + (Tm + ih + 14) + ')">' + esc(s.name) + '</text>'); });
    return svg(w, h, o.join(''));
  }

  /* price line + scenario fan */
  function fan(candles, scen, w, h, C) {
    var L = 46, R = 60, Tm = 16, B = 26, iw = w - L - R, ih = h - Tm - B, n = candles.length, extra = 40, tot = n + extra;
    var xs = function (i) { return L + i / (tot - 1) * iw; };
    var vals = candles.map(function (d) { return d.c; }).concat([scen.bear, scen.bull]);
    var r = rng(vals), mn = r[0] * 0.95, mx = r[1] * 1.05, y = function (v) { return Tm + ih - (v - mn) / (mx - mn) * ih; };
    var o = [];
    for (var g = 0; g <= 4; g++) { var v = mn + (mx - mn) * g / 4, yy = y(v); o.push('<line class="grid" x1="' + L + '" x2="' + (w - R) + '" y1="' + yy + '" y2="' + yy + '"/>'); o.push(T(L - 6, yy + 3, v.toFixed(0), 'text-anchor="end"')); }
    o.push(T(xs(0), Tm + ih + 15, candles[0].d.slice(0, 7), 'text-anchor="middle"')); o.push(T(xs(n - 1), Tm + ih + 15, 'today', 'text-anchor="middle" style="fill:' + C.text + '"')); o.push(T(xs(tot - 1), Tm + ih + 15, '+12m', 'text-anchor="middle"'));
    var lastX = xs(n - 1), ex = xs(tot - 1);
    o.push('<path d="M' + lastX + ' ' + y(candles[n - 1].c) + 'L' + ex + ' ' + y(scen.bull) + 'L' + ex + ' ' + y(scen.bear) + 'Z" fill="url(#fang)"/>');
    o.push('<defs><linearGradient id="fang" x1="0" x2="1"><stop offset="0" stop-color="' + C.purple + '" stop-opacity="0.05"/><stop offset="1" stop-color="' + C.blue + '" stop-opacity="0.35"/></linearGradient></defs>');
    var pts = candles.map(function (d, i) { return [xs(i), y(d.c)]; });
    o.push('<path d="' + path(pts) + '" fill="none" stroke="' + C.text + '" stroke-width="1.5"/>');
    [['bear', scen.bear, C.down, 2, 2], ['base', scen.base, C.amber, 2, 0], ['bull', scen.bull, C.up, 2, 0]].forEach(function (s) { o.push('<line x1="' + lastX + '" y1="' + y(candles[n - 1].c) + '" x2="' + ex + '" y2="' + y(s[1]) + '" stroke="' + s[2] + '" stroke-width="' + s[3] + '"' + (s[4] ? ' stroke-dasharray="4 3"' : '') + '/>'); o.push(T(w - R + 6, y(s[1]) + 4, s[0] + ' $' + s[1].toFixed(0), 'style="fill:' + s[2] + ';font-weight:700"')); });
    o.push('<circle cx="' + lastX + '" cy="' + y(candles[n - 1].c) + '" r="3" fill="#fff"/>');
    return svg(w, h, o.join(''));
  }

  /* 7x7 sensitivity heatmap as HTML table */
  function sensTable(labelsR, labelsC, vals, C, baseIdx) {
    var all = []; vals.forEach(function (r) { all = all.concat(r); });
    var mn = Math.min.apply(null, all), mx = Math.max.apply(null, all);
    var o = '<table class="mini-table"><tr><th>WACC \\ g</th>';
    labelsC.forEach(function (c, j) { o += '<th' + (j === 3 ? ' style="color:var(--cyan)"' : '') + '>' + c + '</th>'; });
    o += '</tr>';
    vals.forEach(function (r, i) { o += '<tr><td' + (i === 3 ? ' style="color:var(--cyan)"' : '') + '>' + labelsR[i] + '</td>'; r.forEach(function (v, j) { var t = (v - mn) / (mx - mn || 1), col = t < 0.5 ? CH.mix(C.down, C.amber, t * 2) : CH.mix(C.amber, C.up, (t - 0.5) * 2); o += '<td style="background:' + col + ';color:' + (t > 0.6 || t < 0.15 ? '#04060B' : '#fff') + (i === 3 && j === 3 ? ';outline:2px solid #fff;font-weight:700' : '') + '">' + v.toFixed(0) + '</td>'; }); o += '</tr>'; });
    return o + '</table>';
  }
  function mix(a, b, t) {
    function p(c) { return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]; }
    var A = p(a), B = p(b); return 'rgba(' + A.map(function (x, i) { return Math.round(x + (B[i] - x) * t); }).join(',') + ',0.85)';
  }
  /* DCF bar strip: PV of each year's FCFF + PV of TV */
  function dcfBars(pv, pvTV, w, h, C) {
    var L = 10, R = 10, Tm = 20, B = 24, iw = w - L - R, ih = h - Tm - B, n = pv.length + 1, gw = iw / n, bw = Math.min(40, gw * 0.62);
    var mx = Math.max.apply(null, pv.concat([pvTV])) * 1.1, y = function (v) { return Tm + ih - v / mx * ih; }, o = [];
    pv.forEach(function (v, i) { var cx = L + i * gw + gw / 2; o.push('<rect x="' + (cx - bw / 2) + '" y="' + y(v).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (ih + Tm - y(v)).toFixed(1) + '" rx="3" fill="' + C.blue + '" opacity="0.8"/>'); o.push(T(cx, Tm + ih + 14, 'FY' + (26 + i), 'text-anchor="middle"')); o.push(T(cx, y(v) - 3, v.toFixed(0), 'text-anchor="middle" style="font-size:9px"')); });
    var cx = L + (n - 1) * gw + gw / 2; o.push('<rect x="' + (cx - bw / 2) + '" y="' + y(pvTV).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (ih + Tm - y(pvTV)).toFixed(1) + '" rx="3" fill="' + C.purple + '"/>'); o.push(T(cx, Tm + ih + 14, 'PV TV', 'text-anchor="middle" style="fill:' + C.purple + '"')); o.push(T(cx, y(pvTV) - 3, pvTV.toFixed(0), 'text-anchor="middle" style="fill:' + C.purple + ';font-size:9px"'));
    o.push('<text x="' + L + '" y="12" style="fill:' + C.muted + '">PV of FCFF ($M) by year and PV of terminal value</text>');
    return svg(w, h, o.join(''));
  }

  return { svg: svg, T: T, spark: spark, candles: candles, heatColor: heatColor, stackBar: stackBar, grouped: grouped, lines: lines, stacked: stacked, football: football, waterfall: waterfall, fan: fan, sensTable: sensTable, dcfBars: dcfBars, mix: mix, esc: esc, rng: rng };
})();

/* generic line chart with unit suffix (for compare paths) */
CH.paths = function (series, labels, w, h, C, unit) {
  var T = CH.T, svg = CH.svg, esc = CH.esc;
  function path(pts) { return pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' '); }
  var L = 44, R = 10, Tm = 26, B = 26, iw = w - L - R, ih = h - Tm - B, n = labels.length, all = [];
  series.forEach(function (s) { all = all.concat(s.v); });
  var mx = Math.max.apply(null, all) * 1.1 || 1, y = function (v) { return Tm + ih - v / mx * ih; }, x = function (i) { return L + i / (n - 1) * iw; }, o = [];
  for (var g = 0; g <= 4; g++) { var yy = y(mx * g / 4); o.push('<line class="grid" x1="' + L + '" x2="' + (w - R) + '" y1="' + yy + '" y2="' + yy + '"/>'); o.push(T(L - 6, yy + 3, (mx * g / 4).toFixed(0) + (unit || ''), 'text-anchor="end"')); }
  labels.forEach(function (lb, i) { if (i % ((typeof gw !== 'undefined' ? gw : iw / n) < 44 ? 2 : 1) === 0 || i === n - 1) o.push(T(x(i), Tm + ih + 15, lb, 'text-anchor="middle"')); });
  series.forEach(function (s) { var pts = s.v.map(function (v, i) { return [x(i), y(v)]; }); o.push('<path d="' + path(pts) + '" fill="none" stroke="' + s.color + '" stroke-width="2.2" stroke-linejoin="round"/>'); pts.forEach(function (p, i) { o.push('<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="2.5" fill="' + s.color + '"><title>' + esc(s.name) + ' ' + labels[i] + ': ' + s.v[i].toFixed(0) + (unit || '') + '</title></circle>'); }); });
  var lx = L; series.forEach(function (s) { o.push('<rect x="' + lx + '" y="6" width="9" height="9" fill="' + s.color + '" rx="2"/>'); o.push(T(lx + 13, 14, esc(s.name), 'class="lb"')); lx += 18 + s.name.length * 6.5; });
  return svg(w, h, o.join(''));
};
