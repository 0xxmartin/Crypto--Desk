/* ------------------------------------------------------------------
   云端定时数据同步（Cloudflare Cron → KV → 同源 /api/daily）
   1) 先同步读 localStorage 缓存，命中即挂到 window.DAILY_CLOUD，供 daily-merge.js 合并；
   2) 缓存超过 10 分钟时，页面加载完成后异步请求同源 /api/daily；拿到比当前更新的快照
      就写入缓存并自动刷新一次（同一快照只刷新一次，避免循环）；
   3) 页面保持打开时每小时再拉取一次：云端整点刷新后自动重载，让资讯与观点保持同步；
   4) 仅在 http/https 下工作；本地 file:// 打开（回归测试）完全跳过，不发任何请求。
   任何一步失败都静默回退到静态 daily.js，绝不影响页面初始化。
------------------------------------------------------------------- */
(function () {
  var KEY = 'crypto-desk-cloud-v1', TTL = 10 * 60 * 1000, RELOAD_KEY = 'crypto-desk-cloud-reloaded';
  if (!/^https?:$/.test(location.protocol)) return;

  function ts(g) {
    var m = /(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/.exec(String(g || ''));
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 8, +m[5]) : 0;
  }
  function readCache() {
    try {
      var c = JSON.parse(localStorage.getItem(KEY) || 'null');
      return c && c.data && c.data.generatedAt ? c : null;
    } catch (e) { return null; }
  }
  function writeCache(data) {
    try { localStorage.setItem(KEY, JSON.stringify({ fetchedAt: Date.now(), data: data })); } catch (e) {}
  }

  var cache = readCache(), now = Date.now(), applied = 0;
  if (cache) {
    window.DAILY_CLOUD = cache.data;
    applied = ts(cache.data.generatedAt);
  }
  // 页面长时间打开时，每小时整点后复查一次云端快照（资讯与观点随快照同步刷新）
  function scheduleHourly() {
    setInterval(pull, 60 * 60 * 1000);
  }

  if (cache && now - cache.fetchedAt < TTL) { scheduleHourly(); return; }

  var busy = false;
  function pull() {
    if (busy) return;
    busy = true;
    var finished = false;
    var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    function done() { clearTimeout(timer); busy = false; }
    var timer = setTimeout(function () {
      if (finished) return;
      finished = true;
      if (ctl) { try { ctl.abort(); } catch (e) {} }
      done();
    }, 4500);
    fetch('/api/daily?t=' + Math.floor(Date.now() / 60000), ctl ? { signal: ctl.signal, cache: 'no-store' } : { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (finished) return;
        finished = true;
        done();
        var d = j && j.ok && j.data;
        if (!d || !d.generatedAt) return;
        writeCache(d);
        var t = ts(d.generatedAt);
        var staticTs = ts(window.DAILY && window.DAILY.generatedAt);
        if (t > applied && t > staticTs) {
          var last = '';
          try { last = sessionStorage.getItem(RELOAD_KEY) || ''; } catch (e) {}
          if (last === d.generatedAt) { window.DAILY_CLOUD = d; applied = t; return; }
          try { sessionStorage.setItem(RELOAD_KEY, d.generatedAt); } catch (e) {}
          location.reload();
        } else {
          window.DAILY_CLOUD = d;
          applied = Math.max(applied, t);
        }
      })
      .catch(function () { if (!finished) { finished = true; done(); } });
  }
  if (document.readyState === 'complete') { pull(); scheduleHourly(); }
  else window.addEventListener('load', function () { pull(); scheduleHourly(); });
})();
