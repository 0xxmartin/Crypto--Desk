/* ------------------------------------------------------------------
   XL: tiny Excel-compatible formula engine + minimal XLSX writer.
   Pure JS, no dependencies, no modules.
------------------------------------------------------------------- */
var XL = (function () {
  'use strict';
  var ERR = {
    ref: { e: '#REF!' }, val: { e: '#VALUE!' }, div: { e: '#DIV/0!' },
    name: { e: '#NAME?' }, cycle: { e: '#CYCLE!' }, na: { e: '#N/A' }, num: { e: '#NUM!' }
  };
  function isErr(v) { return !!v && typeof v === 'object' && typeof v.e === 'string' && !v.__m; }
  function isM(v) { return !!v && typeof v === 'object' && v.__m; }
  function colToLetters(n) { var s = ''; n = Math.floor(n); while (n >= 0) { s = String.fromCharCode(65 + n % 26) + s; n = Math.floor(n / 26) - 1; } return s; }
  function lettersToCol(s) { var n = 0; for (var i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64); return n - 1; }
  var addrRe = /^\$?([A-Z]{1,3})\$?(\d+)$/;
  function parseAddr(a) { var m = addrRe.exec(a); if (!m) return null; return { c: lettersToCol(m[1]), r: +m[2] - 1 }; }
  function addr(c, r) { return colToLetters(c) + (r + 1); }

  /* ---------------- tokenizer ---------------- */
  var tokRe = /\s*(?:(\d+\.?\d*|\.\d+)|("(?:[^"]|"")*")|('(?:[^']|'')*'!)|([A-Za-z_][A-Za-z0-9_.]*!)|(\$?[A-Z]{1,3}\$?\d+(?![A-Za-z0-9_(]))|([A-Za-z_][A-Za-z0-9_.]*)|(<>|<=|>=|[+\-*\/^&=<>%,():])|([\s\S]))/y;
  function tokenize(src) {
    var toks = [], i = 0, pos = 0;
    while (pos < src.length) {
      tokRe.lastIndex = pos;
      var m = tokRe.exec(src);
      if (!m) break;
      pos = tokRe.lastIndex;
      var raw = m[0].replace(/^\s+/, '');
      if (m[1] !== undefined) toks.push({ t: 'num', v: parseFloat(m[1]) });
      else if (m[2] !== undefined) toks.push({ t: 'str', v: m[2].slice(1, -1).replace(/""/g, '"') });
      else if (m[3] !== undefined) toks.push({ t: 'sheet', v: m[3].slice(1, -2).replace(/''/g, "'") });
      else if (m[4] !== undefined) toks.push({ t: 'sheet', v: m[4].slice(0, -1) });
      else if (m[5] !== undefined) toks.push({ t: 'ref', v: m[5] });
      else if (m[6] !== undefined) toks.push({ t: 'id', v: m[6] });
      else if (m[7] !== undefined) toks.push({ t: 'op', v: m[7] });
      else toks.push({ t: 'bad', v: raw });
    }
    return toks;
  }

  /* ---------------- parser (recursive descent) ---------------- */
  function parse(src) {
    var toks = tokenize(src);
    var p = 0;
    function peek() { return toks[p]; }
    function eat() { return toks[p++]; }
    function expectOp(v) { var t = eat(); if (!t || t.t !== 'op' || t.v !== v) throw new Error('parse: expected ' + v); }
    function isOp(v) { var t = peek(); return t && t.t === 'op' && t.v === v; }
    function parseRefLike(sh) {
      var t = eat();
      if (t.t !== 'ref') throw new Error('parse: ref expected');
      var clean = function (s) { return s.replace(/\$/g, ''); };
      var a = clean(t.v), b = null;
      if (isOp(':')) { eat(); var t2 = eat(); if (t2.t !== 'ref') throw new Error('parse: range'); b = clean(t2.v); }
      return b ? { k: 'range', sh: sh, a: a, b: b } : { k: 'ref', sh: sh, a: a };
    }
    function atom() {
      var t = peek();
      if (!t) throw new Error('parse: eof');
      if (t.t === 'num') { eat(); return { k: 'num', v: t.v }; }
      if (t.t === 'str') { eat(); return { k: 'str', v: t.v }; }
      if (t.t === 'sheet') { eat(); return parseRefLike(t.v); }
      if (t.t === 'ref') { return parseRefLike(null); }
      if (t.t === 'id') {
        eat();
        var up = t.v.toUpperCase();
        if (isOp('(')) {
          eat();
          var args = [];
          if (!isOp(')')) {
            args.push(expr());
            while (isOp(',')) { eat(); args.push(expr()); }
          }
          expectOp(')');
          return { k: 'fn', name: up, args: args };
        }
        if (up === 'TRUE') return { k: 'bool', v: true };
        if (up === 'FALSE') return { k: 'bool', v: false };
        return { k: 'err', e: ERR.name };
      }
      if (t.t === 'op' && t.v === '(') { eat(); var e = expr(); expectOp(')'); return e; }
      if (t.t === 'op' && t.v === '-') { eat(); return { k: 'un', op: '-', x: atom() }; }
      if (t.t === 'op' && t.v === '+') { eat(); return atom(); }
      throw new Error('parse: unexpected ' + t.v);
    }
    function pow() {
      var l = atom();
      if (isOp('^')) { eat(); return { k: 'bin', op: '^', l: l, r: unary() }; }
      return l;
    }
    function unary() {
      if (isOp('-')) { eat(); return { k: 'un', op: '-', x: unary() }; }
      if (isOp('+')) { eat(); return unary(); }
      return pow();
    }
    function mul() {
      var l = unary();
      while (isOp('*') || isOp('/')) { var o = eat().v; l = { k: 'bin', op: o, l: l, r: unary() }; }
      return l;
    }
    function add() {
      var l = mul();
      while (isOp('+') || isOp('-')) { var o = eat().v; l = { k: 'bin', op: o, l: l, r: mul() }; }
      return l;
    }
    function cat() {
      var l = add();
      while (isOp('&')) { eat(); l = { k: 'bin', op: '&', l: l, r: add() }; }
      return l;
    }
    function expr() {
      var l = cat();
      while (peek() && peek().t === 'op' && ['=', '<>', '<', '>', '<=', '>='].indexOf(peek().v) >= 0) {
        var o = eat().v; l = { k: 'bin', op: o, l: l, r: cat() };
      }
      return l;
    }
    var root = expr();
    if (p !== toks.length) throw new Error('parse: trailing tokens');
    return root;
  }

  /* ---------------- evaluation ---------------- */
  function toNum(v) {
    if (typeof v === 'number') return v;
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'string') { var n = Number(v); return isNaN(n) ? NaN : n; }
    return NaN;
  }
  function matrix(sh, a, b, ctx, cur) {
    var A = parseAddr(a), B = parseAddr(b), s = sh || cur;
    var rows = [];
    for (var r = Math.min(A.r, B.r); r <= Math.max(A.r, B.r); r++) {
      var row = [];
      for (var c = Math.min(A.c, B.c); c <= Math.max(A.c, B.c); c++) row.push(ctx.get(s, addr(c, r)));
      rows.push(row);
    }
    return { __m: true, rows: rows };
  }
  function bin(op, a, b, ctx) {
    if (ctx.arr && (isM(a) || isM(b))) {
      var ma = isM(a) ? a : { __m: true, rows: [[a]] }, mb = isM(b) ? b : { __m: true, rows: [[b]] };
      var R = Math.max(ma.rows.length, mb.rows.length), C = Math.max(ma.rows[0].length, mb.rows[0].length), out = [];
      for (var i = 0; i < R; i++) {
        var row = [];
        for (var j = 0; j < C; j++) {
          var x = i < ma.rows.length && j < ma.rows[0].length ? ma.rows[i][j] : (ma.rows.length === 1 && ma.rows[0].length === 1 ? ma.rows[0][0] : ERR.na);
          var y = i < mb.rows.length && j < mb.rows[0].length ? mb.rows[i][j] : (mb.rows.length === 1 && mb.rows[0].length === 1 ? mb.rows[0][0] : ERR.na);
          row.push(bin(op, x, y, ctx));
        }
        out.push(row);
      }
      return { __m: true, rows: out };
    }
    if (isErr(a)) return a; if (isErr(b)) return b;
    if (isM(a) || isM(b)) return ERR.val;
    var na, nb;
    switch (op) {
      case '+': na = toNum(a); nb = toNum(b); return isNaN(na) || isNaN(nb) ? ERR.val : na + nb;
      case '-': na = toNum(a); nb = toNum(b); return isNaN(na) || isNaN(nb) ? ERR.val : na - nb;
      case '*': na = toNum(a); nb = toNum(b); return isNaN(na) || isNaN(nb) ? ERR.val : na * nb;
      case '/': na = toNum(a); nb = toNum(b); if (isNaN(na) || isNaN(nb)) return ERR.val; return nb === 0 ? ERR.div : na / nb;
      case '^': na = toNum(a); nb = toNum(b); if (isNaN(na) || isNaN(nb)) return ERR.val; return Math.pow(na, nb);
      case '&': return String(a == null ? '' : a) + String(b == null ? '' : b);
      case '=': return cmp(a, b) === 0;
      case '<>': return cmp(a, b) !== 0;
      case '<': return cmp(a, b) < 0;
      case '>': return cmp(a, b) > 0;
      case '<=': return cmp(a, b) <= 0;
      case '>=': return cmp(a, b) >= 0;
    }
    return ERR.val;
  }
  function cmp(a, b) {
    if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0;
    if (typeof a === 'string' || typeof b === 'string') return (typeof a === 'string' ? 1 : 0) - (typeof b === 'string' ? 1 : 0);
    var x = toNum(a), y = toNum(b); if (x === y) return 0; return x < y ? -1 : 1;
  }
  function ev(node, ctx, sheet) {
    switch (node.k) {
      case 'num': return node.v;
      case 'lit': return node.v;
      case 'str': return node.v;
      case 'bool': return node.v;
      case 'err': return node.e;
      case 'ref': return ctx.get(node.sh || sheet, node.a);
      case 'range': return matrix(node.sh, node.a, node.b, ctx, sheet);
      case 'un': var u = ev(node.x, ctx, sheet); if (ctx.arr && isM(u)) return bin('*', u, -1, ctx); if (isErr(u)) return u; var un = toNum(u); return isNaN(un) ? ERR.val : -un;
      case 'bin': return bin(node.op, ev(node.l, ctx, sheet), ev(node.r, ctx, sheet), ctx);
      case 'fn': return callFn(node.name, node.args, ctx, sheet);
    }
    return ERR.val;
  }
  function flat(args, out) {
    for (var i = 0; i < args.length; i++) {
      var v = args[i];
      if (isM(v)) { for (var r = 0; r < v.rows.length; r++) for (var c = 0; c < v.rows[r].length; c++) out.push(v.rows[r][c]); }
      else out.push(v);
    }
    return out;
  }
  function nums(args) {
    var a = flat(args, []), o = [];
    for (var i = 0; i < a.length; i++) if (typeof a[i] === 'number') o.push(a[i]);
    return o;
  }
  function truthy(v) { if (isErr(v)) return v; if (typeof v === 'boolean') return v; if (typeof v === 'number') return v !== 0; if (typeof v === 'string') return v.toUpperCase() === 'TRUE' ? true : v.toUpperCase() === 'FALSE' ? false : ERR.val; return false; }
  function parseCrit(c) {
    var m = /^(<=|>=|<>|=|<|>)(.*)$/.exec(String(c));
    var op = '=', rest = String(c);
    if (m) { op = m[1]; rest = m[2]; }
    var n = Number(rest);
    return { op: op, num: isNaN(n) ? null : n, str: rest.toLowerCase() };
  }
  function critMatch(v, cr) {
    if (cr.num !== null && typeof v === 'number') { switch (cr.op) { case '>': return v > cr.num; case '<': return v < cr.num; case '>=': return v >= cr.num; case '<=': return v <= cr.num; case '<>': return v !== cr.num; default: return v === cr.num; } }
    if (typeof v !== 'string') return cr.op === '<>' ? true : false;
    var eq = v.toLowerCase() === cr.str;
    return cr.op === '<>' ? !eq : eq;
  }
  function callFn(name, args, ctx, sheet) {
    var A = function (i) { return ev(args[i], ctx, sheet); };
    var E = function (i) { var sv = ctx.arr; ctx.arr = true; try { return ev(args[i], ctx, sheet); } finally { ctx.arr = sv; } };
    var n1;
    if (ctx.arr) {
      // array-aware wrappers
      var list = [];
      for (var i = 0; i < args.length; i++) list.push(E(i));
      if (list.some(isM)) {
        var mm = list.filter(isM)[0], R = mm.rows.length, C = mm.rows[0].length, out = [];
        for (var r = 0; r < R; r++) { var row = []; for (var c = 0; c < C; c++) { var sub = list.map(function (x) { return isM(x) ? x.rows[Math.min(r, x.rows.length - 1)][Math.min(c, x.rows[0].length - 1)] : x; }); row.push(callFn(name, sub.map(function (v) { return { k: 'lit', v: v }; }), ctx, sheet)); } out.push(row); }
        return { __m: true, rows: out };
      }
    }
    var vals = [];
    for (var k = 0; k < args.length; k++) vals.push(A(k));
    switch (name) {
      case 'SUM': var s = 0; flat(vals, []).forEach(function (v) { if (typeof v === 'number') s += v; }); return s;
      case 'SUMPRODUCT':
        var ps = [];
        for (var q = 0; q < args.length; q++) ps.push(E(q));
        var anyErr = flat(ps, []).filter(isErr); if (anyErr.length) return anyErr[0];
        var m0 = ps.filter(isM)[0];
        if (!m0) { var pr = 1; ps.forEach(function (v) { pr *= toNum(v); }); return pr; }
        var tot = 0;
        for (var rr = 0; rr < m0.rows.length; rr++) for (var cc = 0; cc < m0.rows[0].length; cc++) {
          var prod = 1;
          ps.forEach(function (v) { if (isM(v)) { var x = (rr < v.rows.length && cc < v.rows[0].length) ? v.rows[rr][cc] : ERR.na; if (typeof x === 'number') prod *= x; else prod *= 0; } else prod *= toNum(v); });
          tot += prod;
        }
        return tot;
      case 'IF': var c = truthy(A(0)); if (isErr(c)) return c; if (c) return args[1] ? A(1) : true; return args[2] ? A(2) : false;
      case 'IFERROR': var x0 = A(0); return isErr(x0) ? A(1) : x0;
      case 'ROUND': var rd = A(1); return Math.sign(A(0)) * Math.round(Math.abs(toNum(A(0))) * Math.pow(10, toNum(rd))) / Math.pow(10, toNum(rd));
      case 'ROUNDDOWN': return Math.sign(A(0)) * Math.floor(Math.abs(toNum(A(0))) * Math.pow(10, toNum(A(1)))) / Math.pow(10, toNum(A(1)));
      case 'ABS': var ab = A(0); if (isErr(ab)) return ab; return Math.abs(toNum(ab));
      case 'MAX': var mx = nums(vals); return mx.length ? Math.max.apply(null, mx) : 0;
      case 'MIN': var mn = nums(vals); return mn.length ? Math.min.apply(null, mn) : 0;
      case 'AVERAGE': var av = nums(vals); return av.length ? av.reduce(function (a, b) { return a + b; }, 0) / av.length : ERR.div;
      case 'NPV':
        var rate = toNum(A(0)), seq = nums(vals.slice(1)), acc = 0;
        if (rate === -1) return ERR.div;
        for (var i2 = 0; i2 < seq.length; i2++) acc += seq[i2] / Math.pow(1 + rate, i2 + 1);
        return acc;
      case 'AND': for (var a1 = 0; a1 < vals.length; a1++) { var t1 = truthy(vals[a1]); if (isErr(t1)) return t1; if (!t1) return false; } return true;
      case 'OR': for (var a2 = 0; a2 < vals.length; a2++) { var t2 = truthy(vals[a2]); if (isErr(t2)) return t2; if (t2) return true; } return false;
      case 'NOT': var t3 = truthy(A(0)); if (isErr(t3)) return t3; return !t3;
      case 'COUNT': return nums(vals).length;
      case 'COUNTA': return flat(vals, []).filter(function (v) { return v !== null && v !== undefined && v !== ''; }).length;
      case 'COUNTIF': var rg = A(0), cr = parseCrit(A(1)), cnt = 0; flat([rg], []).forEach(function (v) { if (critMatch(v, cr)) cnt++; }); return cnt;
      case 'INDEX': var ix = A(0); if (!isM(ix)) return ix; var ri = toNum(A(1)) - 1, ci = args.length > 2 ? toNum(A(2)) - 1 : 0; return (ix.rows[ri] && ix.rows[ri][ci] !== undefined) ? ix.rows[ri][ci] : ERR.ref;
      case 'SQRT': return Math.sqrt(toNum(A(0)));
      case 'EXP': return Math.exp(toNum(A(0)));
      case 'TEXT': return String(A(0));
      default: return ERR.name;
    }
  }
  /* ---------------- workbook ---------------- */
  function Workbook() { this.sheets = []; this.index = {}; }
  Workbook.prototype.sheet = function (name, meta) {
    var s = { name: name, cells: {}, meta: meta || {}, maxRow: 0, maxCol: 0 };
    this.sheets.push(s); this.index[name] = s; return s;
  };
  function put(sh, a, cell) {
    var p = parseAddr(a); sh.cells[a] = cell; sh.maxRow = Math.max(sh.maxRow, p.r); sh.maxCol = Math.max(sh.maxCol, p.c); return cell;
  }
  Workbook.prototype.set = function (sheet, a, cell) { return put(this.index[sheet], a, cell); };
  Workbook.prototype.input = function (sheet, a, v, fmt, extra) { return put(this.index[sheet], a, Object.assign({ v: v, fmt: fmt, ed: true }, extra || {})); };
  Workbook.prototype.formula = function (sheet, a, f, fmt, extra) { return put(this.index[sheet], a, Object.assign({ f: f, fmt: fmt }, extra || {})); };
  Workbook.prototype.label = function (sheet, a, v, extra) { return put(this.index[sheet], a, Object.assign({ v: v, fmt: 'txt' }, extra || {})); };

  var astCache = new Map();
  function getAst(sheet, f) {
    var key = sheet + '|' + f, a = astCache.get(key);
    if (!a) { a = parse(f.slice(1)); astCache.set(key, a); }
    return a;
  }
  Workbook.prototype.ctx = function (overrides) {
    var wb = this, cache = new Map(), visiting = new Set();
    var ctx = {
      wb: wb, ov: overrides || null, cache: cache, visiting: visiting, arr: false,
      get: function (sheet, a) {
        var key = sheet + '!' + a;
        if (ctx.ov && ctx.ov.has(key)) return ctx.ov.get(key);
        if (cache.has(key)) return cache.get(key);
        var sh = wb.index[sheet]; if (!sh) return ERR.ref;
        var c = sh.cells[a];
        if (!c) { cache.set(key, 0); return 0; }
        if (!c.f) { cache.set(key, c.v); return c.v; }
        if (visiting.has(key)) { var cy = ERR.cycle; cache.set(key, cy); return cy; }
        visiting.add(key);
        var v;
        try { v = ev(getAst(sheet, c.f), ctx, sheet); } catch (e) { v = ERR.val; }
        visiting.delete(key);
        if (isM(v)) v = v.rows[0] ? v.rows[0][0] : 0;
        if (typeof v === 'number' && !isFinite(v)) v = ERR.num;
        cache.set(key, v);
        return v;
      }
    };
    return ctx;
  };
  Workbook.prototype.recalc = function (overrides) {
    var ctx = this.ctx(overrides);
    for (var i = 0; i < this.sheets.length; i++) {
      var sh = this.sheets[i], keys = Object.keys(sh.cells);
      for (var k = 0; k < keys.length; k++) { var c = sh.cells[keys[k]]; if (c.f) ctx.get(sh.name, keys[k]); }
    }
    return ctx;
  };
  // write computed values back into cells; returns list of changed addresses
  Workbook.prototype.commit = function (ctx) {
    var changed = [];
    for (var i = 0; i < this.sheets.length; i++) {
      var sh = this.sheets[i], keys = Object.keys(sh.cells);
      for (var k = 0; k < keys.length; k++) {
        var c = sh.cells[keys[k]]; if (!c.f) continue;
        var v = ctx.get(sh.name, keys[k]);
        var old = c.v;
        var same = (typeof old === 'number' && typeof v === 'number') ? Math.abs(old - v) < 1e-9 : old === v;
        c.v = v;
        if (!same) changed.push(sh.name + '!' + keys[k]);
      }
    }
    return changed;
  };
  // cell kind for colouring
  function kindOf(c) { if (!c) return 'blank'; if (c.f) return /!/.test(c.f) ? 'xref' : 'formula'; return c.ed ? 'input' : 'label'; }
  // precedents (cell keys) of a formula cell
  function precedents(wb, sheet, a) {
    var c = wb.index[sheet].cells[a]; if (!c || !c.f) return [];
    var ast, out = [];
    try { ast = getAst(sheet, c.f); } catch (e) { return []; }
    (function walk(n) {
      if (!n || typeof n !== 'object') return;
      if (n.k === 'ref') { out.push((n.sh || sheet) + '!' + n.a); return; }
      if (n.k === 'range') {
        var A = parseAddr(n.a), B = parseAddr(n.b), s = n.sh || sheet;
        for (var r = Math.min(A.r, B.r); r <= Math.max(A.r, B.r); r++) for (var cc = Math.min(A.c, B.c); cc <= Math.max(A.c, B.c); cc++) out.push(s + '!' + addr(cc, r));
        return;
      }
      if (n.k === 'fn') { n.args.forEach(walk); return; }
      if (n.k === 'bin') { walk(n.l); walk(n.r); return; }
      if (n.k === 'un') walk(n.x);
    })(ast);
    return out;
  }
  // deepest dependency path from an input up to the target (ordered input -> target)
  function chain(wb, ctx, sheet, a, maxSteps) {
    var depth = new Map();
    function dep(key) {
      if (depth.has(key)) return depth.get(key);
      depth.set(key, -1); // cycle guard
      var parts = key.split('!'), sh = wb.index[parts[0]], c = sh && sh.cells[parts[1]];
      var d = 0;
      if (c && c.f) { var ps = precedents(wb, parts[0], parts[1]); for (var i = 0; i < ps.length; i++) { var dd = dep(ps[i]); if (dd >= 0 && dd + 1 > d) d = dd + 1; } }
      depth.set(key, d); return d;
    }
    var target = sheet + '!' + a; dep(target);
    var path = [], cur = target, guard = 0;
    while (guard++ < 200) {
      path.push(cur);
      var parts = cur.split('!'), c = wb.index[parts[0]].cells[parts[1]];
      if (!c || !c.f) break;
      var ps = precedents(wb, parts[0], parts[1]), best = null, bd = -1;
      for (var i = 0; i < ps.length; i++) { var d = dep(ps[i]); if (d > bd) { bd = d; best = ps[i]; } }
      if (!best) break; cur = best;
    }
    path.reverse();
    if (maxSteps && path.length > maxSteps) { var sampled = [path[0]]; for (var s = 1; s < maxSteps - 1; s++) sampled.push(path[Math.round(s * (path.length - 1) / (maxSteps - 1))]); sampled.push(path[path.length - 1]); path = sampled.filter(function (v, i, arr) { return arr.indexOf(v) === i; }); }
    return path.map(function (key) {
      var parts = key.split('!'), c = wb.index[parts[0]].cells[parts[1]];
      return { sheet: parts[0], addr: parts[1], kind: kindOf(c), v: ctx.get(parts[0], parts[1]), f: c.f || null, fmt: c.fmt, label: labelFor(wb, parts[0], parts[1]) };
    });
  }
  function labelFor(wb, sheet, a) {
    var p = parseAddr(a), sh = wb.index[sheet], row = p.r, c = sh.cells['A' + (row + 1)];
    if (c && typeof c.v === 'string' && !c.f) return c.v;
    // nearest label above (for valuation-style sheets)
    for (var r = row; r >= 0; r--) { var cc = sh.cells['A' + (r + 1)]; if (cc && typeof cc.v === 'string' && !cc.f) return cc.v; }
    return sheet + '!' + a;
  }
  // nearest year header for a column
  function colHeader(wb, sheet, col) {
    var sh = wb.index[sheet];
    for (var r = 0; r < 5; r++) { var c = sh.cells[colToLetters(col) + (r + 1)]; if (c && typeof c.v === 'string' && /FY/.test(c.v)) return c.v; }
    return '';
  }

  /* ---------------- number formats ---------------- */
  var FORMATS = {
    n0: '#,##0_);(#,##0);"-"_)', n1: '#,##0.0_);(#,##0.0);"-"_)', n2: '#,##0.00_);(#,##0.00);"-"_)', n3: '0.000_);(0.000);"-"_)',
    pct2: '0.00%_);(0.00%);"-"_)',
    p0: '0%_);(0%);"-"_)', p1: '0.0%_);(0.0%);"-"_)', p2: '0.00%_);(0.00%);"-"_)',
    mult: '0.0"x"', mult2: '0.00"x"', usd0: '$#,##0_);($#,##0);"-"_)', usd2: '$#,##0.00_);($#,##0.00);"-"_)',
    sp: '#,##0.00_);(#,##0.00);"-"_)', txt: '@', gen: 'General'
  };
  function fmtValue(v, f) {
    if (v === null || v === undefined || v === '') return '';
    if (isErr(v)) return v.e;
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (typeof v === 'string') return v;
    if (f === 'txt' || f === 'gen' || !f) return String(v);
    var neg = v < 0, a = Math.abs(v), s;
    var dec = /^(n0|usd0|p0)$/.test(f) ? 0 : /^(n2|usd2|sp|p2|mult2)$/.test(f) ? 2 : f === 'n3' ? 3 : 1;
    var isPct = /^p/.test(f), isUsd = /^usd/.test(f), isMult = /^mult/.test(f), thou = /^(n|usd|sp)/.test(f) && f !== 'n3';
    if (isPct) a = a * 100;
    var fixed = a.toFixed(dec);
    if (thou) { var parts = fixed.split('.'); parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ','); fixed = parts.join('.'); }
    if (a === 0) return '-';
    if (isUsd) fixed = '$' + fixed;
    if (isPct) fixed = fixed + '%';
    if (isMult) fixed = fixed + 'x';
    return neg ? '(' + fixed + ')' : fixed;
  }

  /* ---------------- XLSX writer (stored zip) ---------------- */
  var crcTable = (function () { var t = [], c; for (var n = 0; n < 256; n++) { c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { var c = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) c = crcTable[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function utf8(s) { var b = []; for (var i = 0; i < s.length; i++) { var cp = s.codePointAt(i); if (cp > 0xFFFF) i++; if (cp < 0x80) b.push(cp); else if (cp < 0x800) b.push(0xC0 | (cp >> 6), 0x80 | (cp & 63)); else if (cp < 0x10000) b.push(0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)); else b.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)); } return new Uint8Array(b); }
  function u32(arr, v) { arr.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); }
  function u16(arr, v) { arr.push(v & 255, (v >>> 8) & 255); }
  function zip(files) { // files: [{name, data:Uint8Array}]
    var chunks = [], central = [], offset = 0;
    files.forEach(function (f) {
      var name = utf8(f.name), crc = crc32(f.data);
      var h = []; u32(h, 0x04034b50); u16(h, 20); u16(h, 0); u16(h, 0); u16(h, 0); u16(h, 0x6020); u32(h, crc); u32(h, f.data.length); u32(h, f.data.length); u16(h, name.length); u16(h, 0);
      var hb = new Uint8Array(h); chunks.push(hb, name, f.data);
      var c = []; u32(c, 0x02014b50); u16(c, 20); u16(c, 20); u16(c, 0); u16(c, 0); u16(c, 0); u16(c, 0x6020); u32(c, crc); u32(c, f.data.length); u32(c, f.data.length); u16(c, name.length); u16(c, 0); u16(c, 0); u16(c, 0); u16(c, 0); u32(c, 0); u32(c, offset);
      central.push(new Uint8Array(c), name);
      offset += hb.length + name.length + f.data.length;
    });
    var cdStart = offset, cdSize = central.reduce(function (a, b) { return a + b.length; }, 0);
    var e = []; u32(e, 0x06054b50); u16(e, 0); u16(e, 0); u16(e, files.length); u16(e, files.length); u32(e, cdSize); u32(e, cdStart); u16(e, 0);
    var all = chunks.concat(central, [new Uint8Array(e)]), total = all.reduce(function (a, b) { return a + b.length; }, 0), out = new Uint8Array(total), o = 0;
    all.forEach(function (u) { out.set(u, o); o += u.length; });
    return out;
  }
  function xe(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  function buildXlsx(wb) {
    // style registry
    var fonts = [{ id: 0, xml: '<font><sz val="11"/><name val="Calibri"/></font>' }];
    var fills = [{ id: 0, xml: '<fill><patternFill patternType="none"/></fill>' }, { id: 1, xml: '<fill><patternFill patternType="gray125"/></fill>' }];
    var borders = [{ id: 0, xml: '<border><left/><right/><top/><bottom/><diagonal/></border>' }];
    var xfs = [], xfKey = {};
    var numFmtIds = {};
    var fmtXml = '';
    var nid = 164;
    Object.keys(FORMATS).forEach(function (k) { if (k === 'gen') { numFmtIds[k] = 0; return; } numFmtIds[k] = nid; fmtXml += '<numFmt numFmtId="' + nid + '" formatCode="' + xe(FORMATS[k]) + '"/>'; nid++; });
    function font(o) {
      var key = JSON.stringify(o), f = fonts.find(function (x) { return x.key === key; });
      if (f) return f.id;
      var xml = '<font>' + (o.b ? '<b/>' : '') + (o.i ? '<i/>' : '') + '<sz val="' + (o.sz || 11) + '"/><color rgb="FF' + (o.color || '000000') + '"/><name val="' + (o.name || 'Calibri') + '/></font>';
      fonts.push({ id: fonts.length, key: key, xml: xml }); return fonts.length - 1;
    }
    function fill(o) {
      var key = JSON.stringify(o), f = fills.find(function (x) { return x.key === key; });
      if (f) return f.id;
      fills.push({ id: fills.length, key: key, xml: '<fill><patternFill patternType="solid"><fgColor rgb="FF' + o.rgb + '"/><bgColor indexed="64"/></patternFill></fill>' });
      return fills.length - 1;
    }
    function border(o) {
      var key = JSON.stringify(o), b = borders.find(function (x) { return x.key === key; });
      if (b) return b.id;
      var side = function (k, st) { return st ? '<' + k + ' style="' + st + '"><color rgb="FF' + (o.color || 'BFBFBF') + '"/></' + k + '>' : '<' + k + '/>'; };
      borders.push({ id: borders.length, key: key, xml: '<border>' + side('left', o.l) + side('right', o.r) + side('top', o.t) + side('bottom', o.b) + '<diagonal/></border>' });
      return borders.length - 1;
    }
    function xf(o) {
      var key = JSON.stringify(o); if (xfKey[key] !== undefined) return xfKey[key];
      var id = xfs.length; xfKey[key] = id;
      xfs.push('<xf numFmtId="' + (numFmtIds[o.fmt] !== undefined ? numFmtIds[o.fmt] : 0) + '" fontId="' + font(o.font || {}) + '" fillId="' + (o.fill ? fill(o.fill) : 0) + '" borderId="' + border(o.border || {}) + '" xfId="0"' + (o.align ? ' applyAlignment="1"><alignment horizontal="' + o.align + '"' + (o.wrap ? ' wrapText="1"' : '') + '/>' : '>') + '</xf>');
      return id;
    }
    function styleFor(c, sh) {
      if (!c) return 0;
      var o = { fmt: c.fmt || 'gen' }, k = kindOf(c);
      if (c.s === 'title') o.font = { b: 1, sz: 14, color: '1F2A44' };
      else if (c.s === 'sub') o.font = { i: 1, color: '595959' };
      else if (c.s === 'hdr') { o.font = { b: 1, color: 'FFFFFF' }; o.fill = { rgb: '1F2A44' }; o.align = 'center'; }
      else if (c.s === 'sec') { o.font = { b: 1, color: '1F2A44' }; o.fill = { rgb: 'E8EEF7' }; }
      else if (c.s === 'key') { o.font = { b: 1, color: '000000' }; o.border = { t: 'thin', color: '7F7F7F' }; }
      else if (c.s === 'tot') { o.font = { b: 1 }; o.border = { t: 'thin', color: '7F7F7F' }; }
      else if (c.s === 'lbl') o.font = { color: '000000' };
      else if (k === 'input') o.font = { color: '0000FF' };
      else if (k === 'xref') o.font = { color: '008000' };
      else if (k === 'formula') o.font = { color: '000000' };
      else o.font = { color: '000000' };
      if (c.b) o.font = Object.assign({}, o.font, { b: 1 });
      if (c.i) o.font = Object.assign({}, o.font, { i: 1 });
      if (c.align) { o.align = c.align; o.wrap = true; }
      if (c.fill) o.fill = { rgb: c.fill };
      return xf(o);
    }
    var files = [];
    files.push({ name: '[Content_Types].xml', data: utf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + wb.sheets.map(function (s, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join('') + '</Types>') });
    files.push({ name: '_rels/.rels', data: utf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') });
    files.push({ name: 'xl/workbook.xml', data: utf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + wb.sheets.map(function (s, i) { return '<sheet name="' + xe(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join('') + '</sheets><calcPr fullCalcOnLoad="1"/></workbook>') });
    files.push({ name: 'xl/_rels/workbook.xml.rels', data: utf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' + wb.sheets.map(function (s, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join('') + '</Relationships>') });
    // sheets
    var sheetXml = wb.sheets.map(function (sh, si) {
      var rows = {}, maxC = sh.maxCol;
      Object.keys(sh.cells).forEach(function (a) {
        var p = parseAddr(a), c = sh.cells[a];
        (rows[p.r] = rows[p.r] || {})[p.c] = c;
      });
      var rowIdx = Object.keys(rows).map(Number).sort(function (a, b) { return a - b; });
      var sd = rowIdx.map(function (r) {
        var cells = rows[r], inner = Object.keys(cells).map(Number).sort(function (a, b) { return a - b; }).map(function (c) {
          var cell = cells[c], ref = addr(c, r), sid = styleFor(cell, sh), v = cell.v, x = '<c r="' + ref + '" s="' + sid + '"';
          if (cell.f) {
            var fs = cell.f.slice(1), head = '<c r="' + ref + '" s="' + sid + '"';
            if (isErr(v)) return head + ' t="e"><f>' + xe(fs) + '</f><v>' + xe(v.e) + '</v></c>';
            if (typeof v === 'string') return head + ' t="str"><f>' + xe(fs) + '</f><v>' + xe(v) + '</v></c>';
            if (typeof v === 'boolean') return head + ' t="b"><f>' + xe(fs) + '</f><v>' + (v ? 1 : 0) + '</v></c>';
            return head + '><f>' + xe(fs) + '</f><v>' + (Math.abs(v) < 1e-15 ? 0 : v) + '</v></c>';
          }
          if (typeof v === 'number') x += '><v>' + v + '</v></c>';
          else if (typeof v === 'boolean') x += ' t="b"><v>' + (v ? 1 : 0) + '</v></c>';
          else if (typeof v === 'string') x += ' t="inlineStr"><is><t xml:space="preserve">' + xe(v) + '</t></is></c>';
          else x += '/>';
          return x;
        }).join('');
        var ht = (r === 0 && sh.meta.titleRow) ? ' ht="26" customHeight="1"' : '';
        return '<row r="' + (r + 1) + '"' + ht + '>' + inner + '</row>';
      }).join('');
      var freeze = sh.meta.freeze || { x: 1, y: 4 };
      var cols = '';
      if (sh.meta.cols) cols = '<cols>' + sh.meta.cols.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols>';
      var merges = sh.meta.merges || [];
      var mx = merges.length ? '<mergeCells count="' + merges.length + '">' + merges.map(function (m) { return '<mergeCell ref="' + m + '"/>'; }).join('') + '</mergeCells>' : '';
      var dim = 'A1:' + addr(maxC, Math.max(sh.maxRow, 1));
      return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="' + dim + '"/><sheetViews><sheetView workbookViewId="0"' + (si === 0 ? ' tabSelected="1"' : '') + '><pane xSplit="' + freeze.x + '" ySplit="' + freeze.y + '" topLeftCell="' + addr(freeze.x, freeze.y) + '" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>' + cols + '<sheetData>' + sd + '</sheetData>' + mx + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>';
    });
    sheetXml.forEach(function (x, i) { files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: utf8(x) }); });
    files.push({ name: 'xl/styles.xml', data: utf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="' + (nid - 164) + '">' + fmtXml + '</numFmts><fonts count="' + fonts.length + '">' + fonts.map(function (f) { return f.xml; }).join('') + '</fonts><fills count="' + fills.length + '">' + fills.map(function (f) { return f.xml; }).join('') + '</fills><borders count="' + borders.length + '">' + borders.map(function (b) { return b.xml; }).join('') + '</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="' + (xfs.length + 1) + '"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' + xfs.join('') + '</cellXfs></styleSheet>') });
    return zip(files);
  }

  return {
    ERR: ERR, isErr: isErr, parse: parse, tokenize: tokenize,
    colToLetters: colToLetters, lettersToCol: lettersToCol, parseAddr: parseAddr,
    Workbook: Workbook, kindOf: kindOf, precedents: precedents, chain: chain, labelFor: labelFor, colHeader: colHeader,
    FORMATS: FORMATS, fmtValue: fmtValue, buildXlsx: buildXlsx, zip: zip, utf8: utf8
  };
})();
if (typeof module !== 'undefined') module.exports = XL;
