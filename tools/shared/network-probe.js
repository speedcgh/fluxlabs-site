/* ==========================================================================
   FluxLabs Tools — shared network probe module (tools/shared/network-probe.js)
   Pure Web APIs only (fetch + performance.now + navigator.onLine/connection).
   Used by USB Tethering Check and USB vs Wi-Fi Tethering Speed Test.

   Diagnostic requests go to Cloudflare's public endpoints:
     - https://1.1.1.1/cdn-cgi/trace                 (IP literal — no DNS needed)
     - https://cloudflare-dns.com/dns-query?...      (DoH JSON, name=www.cloudflare.com&type=A)
     - https://www.cloudflare.com/                   (normal website request, no-cors)
     - https://speed.cloudflare.com/__down?bytes=0   (tiny HTTP RTT sample)
     - https://speed.cloudflare.com/__down?bytes=N   (streamed download speed sample)
   No file is uploaded (the speed test downloads only). Pure helpers and the
   A/B comparison functions are exported on globalThis.FluxNetProbe for unit
   tests (V8 via py_mini_racer).
   ========================================================================== */

(function (global) {
  'use strict';

  function tr(key, vars, fallback) {
    var I = global.FluxI18n;
    return (I && typeof I.t === 'function') ? I.t(key, vars, fallback) : (fallback !== undefined ? fallback : key);
  }

  var ENDPOINTS = {
    directIp: 'https://1.1.1.1/cdn-cgi/trace',
    dns: 'https://cloudflare-dns.com/dns-query?name=www.cloudflare.com&type=A',
    internet: 'https://www.cloudflare.com/',
    latency: 'https://speed.cloudflare.com/__down?bytes=0',
    speedDownBase: 'https://speed.cloudflare.com/__down'
  };

  var DEFAULTS = {
    probeTimeoutMs: 6000,
    latencySamples: 8,
    latencyTimeoutMs: 4000,
    speedLatencySamples: 10,
    downloadBytes: 5242880,
    downloadTimeoutMs: 45000
  };

  /* Speed test: two saved slots (A/B). Labels are the exact slot names shown
     on the page, in the comparison card and in the copied report. */
  var SLOTS = [
    { id: 'wifi', label: 'Wi-Fi hotspot', short: 'Wi-Fi' },
    { id: 'usb', label: 'USB tethering / GetFluxLabs Bridge', short: 'USB' }
  ];

  var COMPARE_METRICS = [
    { key: 'mbps', label: 'Download speed', unit: 'Mbps', higherIsBetter: true },
    { key: 'ping', label: 'Median ping', unit: 'ms', higherIsBetter: false },
    { key: 'jitter', label: 'Jitter', unit: 'ms', higherIsBetter: false }
  ];

  var OUTCOME_IDS = ['ok', 'dns-fail', 'internet-fail', 'both-fail'];

  /* ----------------------------------------------------------- pure helpers */

  function round1(n) {
    return Math.round(Number(n) * 10) / 10;
  }

  /* Statistics for the HTTP RTT samples. Jitter = mean absolute difference
     between consecutive samples (same idea as RFC 3550 packet delay variation,
     computed on our own HTTP samples — not ICMP). */
  function computeStats(samples) {
    var list = [];
    if (samples && samples.length) {
      for (var i = 0; i < samples.length; i++) {
        var raw = samples[i];
        if (raw === null || raw === undefined || raw === '') continue;
        var v = Number(raw);
        if (isFinite(v) && v >= 0) list.push(v);
      }
    }
    if (!list.length) return { count: 0, min: null, max: null, median: null, mean: null, jitter: null };
    var sorted = list.slice().sort(function (a, b) { return a - b; });
    var n = sorted.length;
    var mid = Math.floor(n / 2);
    var median = (n % 2) ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    var sum = 0;
    for (var j = 0; j < n; j++) sum += sorted[j];
    var jitterSum = 0;
    var jitterCount = 0;
    for (var k = 1; k < list.length; k++) {
      jitterSum += Math.abs(list[k] - list[k - 1]);
      jitterCount++;
    }
    return {
      count: n,
      min: round1(sorted[0]),
      max: round1(sorted[n - 1]),
      median: round1(median),
      mean: round1(sum / n),
      jitter: jitterCount ? round1(jitterSum / jitterCount) : 0
    };
  }

  function round2(n) {
    return Math.round(Number(n) * 100) / 100;
  }

  function slotLabel(id) {
    for (var i = 0; i < SLOTS.length; i++) {
      if (SLOTS[i].id === id) {
        if (id === 'wifi') return tr('speed.slotWifi', null, SLOTS[i].label);
        if (id === 'usb') return tr('speed.slotUsb', null, SLOTS[i].label);
        return SLOTS[i].label;
      }
    }
    return String(id || '');
  }

  /* Cloudflare public speed endpoint for a download of N bytes. */
  function downloadUrl(bytes) {
    var n = Math.floor(Number(bytes));
    if (!isFinite(n) || n < 0) n = 0;
    return ENDPOINTS.speedDownBase + '?bytes=' + n;
  }

  function mbToBytes(mb) {
    var m = Number(mb);
    if (!isFinite(m) || m <= 0) return DEFAULTS.downloadBytes;
    return Math.floor(m * 1048576);
  }

  /* Mbps from bytes transferred over a duration in milliseconds. */
  function computeMbps(bytes, ms) {
    var b = Number(bytes), t = Number(ms);
    if (!isFinite(b) || !isFinite(t) || b <= 0 || t <= 0) return 0;
    return round2((b * 8) / (t / 1000) / 1000000);
  }

  function formatMbps(value) {
    if (value === null || value === undefined || value === '' || !isFinite(Number(value))) return '—';
    var v = Number(value);
    return (v >= 100 ? Math.round(v) : (Math.round(v * 10) / 10)) + ' Mbps';
  }

  function formatDataSize(bytes) {
    var b = Number(bytes);
    if (!isFinite(b) || b < 0) return '—';
    if (b >= 1048576) return (Math.round((b / 1048576) * 10) / 10).toFixed(1) + ' MB';
    if (b >= 1024) return (Math.round((b / 1024) * 10) / 10).toFixed(1) + ' KB';
    return Math.round(b) + ' B';
  }

  /* Local "YYYY-MM-DD HH:MM" stamp for a saved slot's ISO time. */
  function formatStamp(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /* 1.1.1.1/cdn-cgi/trace returns plain key=value lines. */
  function parseTrace(text) {
    var out = {};
    if (typeof text !== 'string') return out;
    var lines = text.replace(/\r\n?/g, '\n').split('\n');
    for (var i = 0; i < lines.length; i++) {
      var idx = lines[i].indexOf('=');
      if (idx <= 0) continue;
      var key = lines[i].slice(0, idx).trim();
      if (key) out[key] = lines[i].slice(idx + 1).trim();
    }
    return out;
  }

  /* Cloudflare DoH JSON response -> { ok, status, addresses }. */
  function parseDoh(body) {
    if (!body || typeof body !== 'object') return { ok: false, status: null, addresses: [] };
    var status = Number(body.Status);
    var addresses = [];
    if (body.Answer && body.Answer.length) {
      for (var i = 0; i < body.Answer.length; i++) {
        var a = body.Answer[i];
        if (!a) continue;
        if (typeof a.data === 'string' && a.data) addresses.push(a.data);
      }
    }
    return {
      ok: status === 0 && addresses.length > 0,
      status: isFinite(status) ? status : null,
      addresses: addresses
    };
  }

  /* Four-branch classification from the three probe outcomes:
       directIp — an IP-literal request reached Cloudflare (no DNS involved)
       dns      — the DoH resolver answered the A query for www.cloudflare.com
       internet — a normal website request (www.cloudflare.com) went through
     Outcomes:
       'ok'            both DNS and internet requests work
       'dns-fail'      internet works (or direct IP works) but DNS does not
       'internet-fail' DNS answers, but the website request fails
       'both-fail'     nothing got through */
  function classifyProbes(result) {
    var r = result || {};
    var ip = Boolean(r.directIp && r.directIp.ok);
    var dns = Boolean(r.dns && r.dns.ok);
    var internet = Boolean(r.internet && r.internet.ok);
    if (dns && internet) return 'ok';
    if (!dns && !internet) return ip ? 'dns-fail' : 'both-fail';
    if (!dns && internet) return 'dns-fail';
    return 'internet-fail';
  }

  var CHECKLIST = [
    { id: 'android-data', group: 'Android phone', text: 'Mobile data is ON and the phone has signal — try loading a website on the phone itself.' },
    { id: 'android-toggle', group: 'Android phone', text: 'USB tethering is switched ON: Settings → Network & internet → Hotspot & tethering → USB tethering.' },
    { id: 'cable', group: 'Android phone', text: 'Using a data cable — some cables are charge-only. Try the cable that came with the phone.' },
    { id: 'direct-port', group: 'Android phone', text: 'Plugged straight into the PC, not through a USB hub, dock or extension cable.' },
    { id: 'android-vpn', group: 'Android phone', text: 'VPN is off on the phone, and Private DNS is set to Automatic (or Off).' },
    { id: 'windows-adapter', group: 'Windows PC', text: 'A new network adapter appeared — open ncpa.cpl (Network Connections) and look for the phone’s adapter.' },
    { id: 'windows-vpn', group: 'Windows PC', text: 'VPN or proxy is off on the PC — it can silently block tethered traffic.' },
    { id: 'metered', group: 'Windows PC', text: 'Set the connection to "Metered" so Windows pauses big updates and downloads on mobile data.' },
    { id: 'flushdns', group: 'Windows PC', text: 'Flush the DNS cache in Command Prompt:', code: 'ipconfig /flushdns' }
  ];

  /* Items that best match each outcome come first. */
  var PRIORITY = {
    ok: ['android-vpn', 'metered'],
    'dns-fail': ['windows-vpn', 'android-vpn', 'flushdns', 'windows-adapter'],
    'internet-fail': ['android-data', 'android-toggle', 'windows-vpn', 'direct-port', 'windows-adapter'],
    'both-fail': ['android-data', 'android-toggle', 'cable', 'direct-port', 'windows-adapter', 'windows-vpn']
  };

  function checklistFor(outcome) {
    var priority = PRIORITY[outcome] || [];
    var first = [];
    var rest = [];
    for (var i = 0; i < CHECKLIST.length; i++) {
      var item = CHECKLIST[i];
      var copy = {
        id: item.id,
        group: item.group === 'Android phone' ? tr('usb.groupAndroid', null, item.group) : tr('usb.groupWindows', null, item.group),
        text: tr('usb.check.' + item.id, null, item.text),
        code: item.code || '',
        priority: priority.indexOf(item.id) !== -1
      };
      if (copy.priority) first.push(copy); else rest.push(copy);
    }
    first.sort(function (a, b) { return priority.indexOf(a.id) - priority.indexOf(b.id); });
    return first.concat(rest);
  }

  var OUTCOME_LABELS = {
    checking: 'Checking…',
    ok: 'OK',
    'dns-fail': 'DNS failure',
    'internet-fail': 'Internet failure',
    'both-fail': 'No connection'
  };

  function outcomeLabel(outcome) {
    return tr('usb.outcome.' + outcome, null, OUTCOME_LABELS[outcome] || 'Unknown');
  }

  function formatMs(value) {
    if (value === null || value === undefined || !isFinite(Number(value))) return '—';
    var v = Number(value);
    return (v >= 100 ? Math.round(v) : round1(v)) + ' ms';
  }

  /* navigator.onLine + navigator.connection (Chromium only — hidden when the
     browser does not expose it). */
  function readConnectionInfo(nav) {
    var n = nav || global.navigator || {};
    var info = { onLine: n.onLine !== false, supported: false, type: '', effectiveType: '', downlink: null, rtt: null };
    var c = n.connection || n.mozConnection || n.webkitConnection || null;
    if (c) {
      if (typeof c.type === 'string' && c.type) info.type = c.type;
      if (typeof c.effectiveType === 'string' && c.effectiveType) info.effectiveType = c.effectiveType;
      if (typeof c.downlink === 'number' && isFinite(c.downlink)) info.downlink = c.downlink;
      if (typeof c.rtt === 'number' && isFinite(c.rtt)) info.rtt = c.rtt;
      info.supported = Boolean(info.type || info.effectiveType || info.downlink !== null || info.rtt !== null);
    }
    return info;
  }

  function connectionSummary(connection) {
    if (!connection || !connection.supported) return 'not exposed by this browser';
    var parts = [];
    if (connection.type) parts.push('type ' + connection.type);
    if (connection.effectiveType) parts.push('effective ' + connection.effectiveType);
    if (connection.downlink !== null && connection.downlink !== undefined) parts.push('~' + connection.downlink + ' Mbps');
    if (connection.rtt !== null && connection.rtt !== undefined) parts.push('RTT ~' + connection.rtt + ' ms');
    return parts.join(' · ');
  }

  function probeLine(p) {
    if (!p) return 'not run';
    if (p.ok) return 'OK (' + formatMs(p.ms) + ')';
    return 'FAILED' + (p.error ? ' (' + p.error + ')' : '');
  }

  /* Plain-text report for the Copy button (and tests). */
  function buildReport(result, isoTime, checklist) {
    var r = result || {};
    var lines = [];
    lines.push('USB Tethering Check — GetFluxLabs Tools');
    lines.push('https://getfluxlabs.com/tools/usb-tethering-check/');
    if (isoTime) lines.push('Time: ' + isoTime);
    lines.push('Result: ' + outcomeLabel(r.outcome) + (r.outcome ? ' (' + r.outcome + ')' : ''));
    lines.push('Browser online (navigator.onLine): ' + (r.onLine === false ? 'no' : 'yes'));
    lines.push('Connection estimate: ' + connectionSummary(r.connection));
    lines.push('Direct IP 1.1.1.1/cdn-cgi/trace: ' + probeLine(r.directIp));
    lines.push('DNS cloudflare-dns.com/dns-query: ' + probeLine(r.dns));
    lines.push('Internet www.cloudflare.com: ' + probeLine(r.internet));
    var lat = r.latency;
    if (lat && lat.stats && lat.stats.count) {
      var s = lat.stats;
      lines.push('HTTP RTT speed.cloudflare.com (' + s.count + ' samples): median ' + formatMs(s.median) +
        ', min ' + formatMs(s.min) + ', max ' + formatMs(s.max) + ', jitter ' + formatMs(s.jitter));
    } else {
      lines.push('HTTP RTT speed.cloudflare.com: no successful samples');
    }
    if (checklist && typeof checklist.total === 'number' && checklist.total > 0) {
      lines.push('Checklist: ' + (checklist.done || 0) + ' of ' + checklist.total + ' done');
    }
    lines.push('Note: HTTP check only — not an ICMP ping. A browser cannot read Windows network adapters or Android toggles.');
    return lines.join('\n');
  }

  /* ------------------------------------------------------------ live probes */

  function defaultNow() {
    if (global.performance && typeof global.performance.now === 'function') return global.performance.now();
    return Date.now();
  }

  function defaultFetch() {
    if (typeof global.fetch !== 'function') return null;
    return function (url, options) { return global.fetch(url, options); };
  }

  /* Runs one request and resolves (never rejects) with
     { ok, ms, status, type, body, error }. ms covers headers + body read. */
  function timedRequest(fetchImpl, url, options, timeoutMs, nowFn, readBody, externalSignal) {
    var started = nowFn();
    var opts = {};
    var k;
    if (options) {
      for (k in options) {
        if (Object.prototype.hasOwnProperty.call(options, k)) opts[k] = options[k];
      }
    }
    if (externalSignal && externalSignal.aborted) {
      return Promise.resolve({ ok: false, ms: 0, status: 0, type: '', body: null, error: 'cancelled' });
    }
    var controller = null;
    if (typeof global.AbortController === 'function') {
      controller = new global.AbortController();
      opts.signal = controller.signal;
    }
    return new Promise(function (resolve) {
      var settled = false;
      var onAbort = function () {
        try { if (controller) controller.abort(); } catch (e) { /* ignore */ }
      };
      if (externalSignal && controller && externalSignal.addEventListener) {
        externalSignal.addEventListener('abort', onAbort, { once: true });
      }
      var timer = global.setTimeout(function () {
        if (settled) return;
        settled = true;
        if (externalSignal && externalSignal.removeEventListener) externalSignal.removeEventListener('abort', onAbort);
        try { if (controller) controller.abort(); } catch (e) { /* ignore */ }
        resolve({ ok: false, ms: round1(nowFn() - started), status: 0, type: '', body: null, error: 'timeout' });
      }, timeoutMs || DEFAULTS.probeTimeoutMs);

      function finish(result) {
        if (settled) return;
        settled = true;
        global.clearTimeout(timer);
        if (externalSignal && externalSignal.removeEventListener) externalSignal.removeEventListener('abort', onAbort);
        result.ms = round1(nowFn() - started);
        result.type = result.type || '';
        result.body = result.body === undefined ? null : result.body;
        if (result.error === undefined) result.error = '';
        resolve(result);
      }

      var pending;
      try {
        pending = fetchImpl(url, opts);
      } catch (e) {
        finish({ ok: false, status: 0, error: 'fetch failed' });
        return;
      }
      Promise.resolve(pending).then(function (res) {
        if (!res) { finish({ ok: false, status: 0, error: 'no response' }); return; }
        var status = typeof res.status === 'number' ? res.status : 0;
        /* Opaque (no-cors) responses report status 0 and ok=false, but a
           resolved response means the request reached the server. */
        var okStatus = res.type === 'opaque' ? true : Boolean(res.ok);
        var bodyPromise = Promise.resolve(null);
        if (typeof readBody === 'function') {
          try { bodyPromise = Promise.resolve(readBody(res)); } catch (e) { bodyPromise = Promise.reject(e); }
        }
        bodyPromise.then(function (body) {
          finish({ ok: okStatus, status: status, type: res.type || '', body: body, error: okStatus ? '' : ('HTTP ' + status) });
        }).catch(function () {
          finish({ ok: false, status: status, type: res.type || '', error: 'read failed' });
        });
      }).catch(function (err) {
        var msg = (err && err.name === 'AbortError') ? 'aborted' : ((err && err.message) ? err.message : 'network error');
        if (externalSignal && externalSignal.aborted) msg = 'cancelled';
        else if (/failed to fetch|networkerror|load failed/i.test(msg)) msg = 'unreachable';
        finish({ ok: false, status: 0, error: msg });
      });
    });
  }

  function probeDirectIp(options) {
    var o = options || {};
    var fetchImpl = o.fetch || defaultFetch();
    var nowFn = o.now || defaultNow;
    if (!fetchImpl) return Promise.resolve({ ok: false, ms: 0, status: 0, ip: '', colo: '', loc: '', error: 'fetch unavailable' });
    return timedRequest(fetchImpl, ENDPOINTS.directIp, { cache: 'no-store', mode: 'cors' }, o.timeoutMs, nowFn,
      function (res) { return res.text(); }
    ).then(function (r) {
      var trace = (r.ok && typeof r.body === 'string') ? parseTrace(r.body) : {};
      var valid = Boolean(r.ok && (trace.ip || trace.colo));
      return {
        ok: valid,
        ms: r.ms,
        status: r.status,
        ip: trace.ip || '',
        colo: trace.colo || '',
        loc: trace.loc || '',
        error: valid ? '' : (r.error || 'unexpected response')
      };
    });
  }

  function probeDns(options) {
    var o = options || {};
    var fetchImpl = o.fetch || defaultFetch();
    var nowFn = o.now || defaultNow;
    if (!fetchImpl) return Promise.resolve({ ok: false, ms: 0, status: 0, dnsStatus: null, addresses: [], error: 'fetch unavailable' });
    return timedRequest(fetchImpl, ENDPOINTS.dns, { cache: 'no-store', mode: 'cors', headers: { accept: 'application/dns-json' } },
      o.timeoutMs, nowFn,
      function (res) { return res.text(); }
    ).then(function (r) {
      var parsed = { ok: false, status: null, addresses: [] };
      if (r.ok && typeof r.body === 'string') {
        try { parsed = parseDoh(JSON.parse(r.body)); } catch (e) { parsed = { ok: false, status: null, addresses: [] }; }
      }
      var ok = Boolean(r.ok && parsed.ok);
      return {
        ok: ok,
        ms: r.ms,
        status: r.status,
        dnsStatus: parsed.status,
        addresses: parsed.addresses,
        error: ok ? '' : (r.error || 'no DNS answer')
      };
    });
  }

  function probeInternet(options) {
    var o = options || {};
    var fetchImpl = o.fetch || defaultFetch();
    var nowFn = o.now || defaultNow;
    if (!fetchImpl) return Promise.resolve({ ok: false, ms: 0, status: 0, error: 'fetch unavailable' });
    return timedRequest(fetchImpl, ENDPOINTS.internet, { mode: 'no-cors', cache: 'no-store' }, o.timeoutMs, nowFn, null)
      .then(function (r) {
        return { ok: Boolean(r.ok), ms: r.ms, status: r.status, error: r.ok ? '' : (r.error || 'unreachable') };
      });
  }

  function probeLatency(options) {
    var o = options || {};
    var fetchImpl = o.fetch || defaultFetch();
    var nowFn = o.now || defaultNow;
    var total = (typeof o.samples === 'number' && o.samples > 0) ? Math.floor(o.samples) : DEFAULTS.latencySamples;
    var sampleTimeoutMs = o.sampleTimeoutMs || DEFAULTS.latencyTimeoutMs;
    var externalSignal = o.signal || null;
    var onSample = typeof o.onSample === 'function' ? o.onSample : null;
    if (!fetchImpl) return Promise.resolve({ ok: false, attempted: 0, failed: 0, cancelled: false, samples: [], stats: computeStats([]) });

    var samples = [];
    var failures = 0;
    var attempted = 0;

    function isCancelled() { return Boolean(externalSignal && externalSignal.aborted); }

    function done() {
      return { ok: samples.length > 0, attempted: attempted, failed: failures, cancelled: isCancelled(), samples: samples, stats: computeStats(samples) };
    }

    function next() {
      if (attempted >= total) return Promise.resolve(done());
      if (isCancelled()) return Promise.resolve(done());
      attempted++;
      return timedRequest(fetchImpl, ENDPOINTS.latency, { cache: 'no-store', mode: 'cors' }, sampleTimeoutMs, nowFn,
        function (res) { return res.arrayBuffer ? res.arrayBuffer() : null; }, externalSignal
      ).then(function (r) {
        if (isCancelled()) return done();
        if (r.ok) {
          failures = 0;
          samples.push(r.ms);
          if (onSample) onSample({ index: samples.length, attempted: attempted, total: total, ms: r.ms, ok: true, stats: computeStats(samples) });
        } else {
          failures++;
          if (onSample) onSample({ index: samples.length, attempted: attempted, total: total, ms: null, ok: false });
        }
        /* Two failures in a row: the endpoint is not reachable — stop early. */
        if (failures >= 2) return done();
        return next();
      });
    }
    return next();
  }

  /* Streamed download from speed.cloudflare.com/__down?bytes=N.
     Reads the response body with ReadableStream (res.body.getReader()) so the
     page can show live progress and cancel mid-download. Resolves (never
     rejects) with { ok, bytes, expected, durationMs, mbps, error, cancelled }. */
  function measureDownload(options) {
    var o = options || {};
    var fetchImpl = o.fetch || defaultFetch();
    var nowFn = o.now || defaultNow;
    var onProgress = typeof o.onProgress === 'function' ? o.onProgress : function () {};
    var expected = (typeof o.bytes === 'number' && o.bytes > 0) ? Math.floor(o.bytes) : DEFAULTS.downloadBytes;
    var timeoutMs = o.timeoutMs || DEFAULTS.downloadTimeoutMs;
    var externalSignal = o.signal || null;
    if (!fetchImpl) {
      return Promise.resolve({ ok: false, bytes: 0, expected: expected, durationMs: 0, mbps: 0, error: 'fetch unavailable', cancelled: false });
    }
    if (externalSignal && externalSignal.aborted) {
      return Promise.resolve({ ok: false, bytes: 0, expected: expected, durationMs: 0, mbps: 0, error: 'cancelled', cancelled: true });
    }
    var controller = typeof global.AbortController === 'function' ? new global.AbortController() : null;
    var started = nowFn();
    var loaded = 0;

    return new Promise(function (resolve) {
      var settled = false;
      var lastProgressAt = started;
      var onAbort = function () {
        try { if (controller) controller.abort(); } catch (e) { /* ignore */ }
      };
      if (externalSignal && controller && externalSignal.addEventListener) {
        externalSignal.addEventListener('abort', onAbort, { once: true });
      }
      var timer = global.setTimeout(function () {
        if (settled) return;
        settled = true;
        if (externalSignal && externalSignal.removeEventListener) externalSignal.removeEventListener('abort', onAbort);
        try { if (controller) controller.abort(); } catch (e) { /* ignore */ }
        resolve({ ok: false, bytes: loaded, expected: expected, durationMs: round1(nowFn() - started), mbps: 0, error: 'timeout', cancelled: false });
      }, timeoutMs);

      function finish(res) {
        if (settled) return;
        settled = true;
        global.clearTimeout(timer);
        if (externalSignal && externalSignal.removeEventListener) externalSignal.removeEventListener('abort', onAbort);
        res.expected = expected;
        res.durationMs = round1(nowFn() - started);
        if (!(res.durationMs > 0)) res.durationMs = 0.1;
        res.mbps = res.ok ? computeMbps(res.bytes, res.durationMs) : 0;
        res.cancelled = Boolean((externalSignal && externalSignal.aborted) || res.error === 'cancelled');
        resolve(res);
      }

      function report(force) {
        var nowMs = nowFn();
        if (!force && (nowMs - lastProgressAt) < 60) return;
        lastProgressAt = nowMs;
        var elapsed = nowMs - started;
        onProgress({ loaded: loaded, expected: expected, elapsedMs: round1(elapsed), mbps: computeMbps(loaded, elapsed) });
      }

      var pending;
      try {
        var fetchOpts = { cache: 'no-store', mode: 'cors' };
        if (controller) fetchOpts.signal = controller.signal;
        pending = fetchImpl(downloadUrl(expected), fetchOpts);
      } catch (e) {
        finish({ ok: false, bytes: 0, error: 'fetch failed' });
        return;
      }

      Promise.resolve(pending).then(function (res) {
        if (!res) { finish({ ok: false, bytes: 0, error: 'no response' }); return; }
        if (!res.ok) { finish({ ok: false, bytes: 0, status: res.status || 0, error: 'HTTP ' + (res.status || 0) }); return; }

        function readViaReader() {
          var reader = res.body.getReader();
          function pump() {
            return reader.read().then(function (chunk) {
              if (settled) {
                try { if (reader.cancel) reader.cancel(); } catch (e) { /* ignore */ }
                return true;
              }
              if (chunk.done) return true;
              var value = chunk.value;
              if (value) loaded += (typeof value.byteLength === 'number' ? value.byteLength : (value.length || 0));
              report(false);
              return pump();
            });
          }
          return pump();
        }

        function readViaBuffer() {
          if (typeof res.arrayBuffer === 'function') {
            return res.arrayBuffer().then(function (buf) { loaded = buf ? buf.byteLength : 0; report(true); return true; });
          }
          if (typeof res.text === 'function') {
            return res.text().then(function (t) { loaded = t ? t.length : 0; report(true); return true; });
          }
          loaded = 0;
          return Promise.resolve(true);
        }

        var useReader = Boolean(res.body && typeof res.body.getReader === 'function');
        var reading;
        try {
          reading = useReader ? readViaReader() : readViaBuffer();
        } catch (e) {
          finish({ ok: false, bytes: 0, error: 'read failed' });
          return;
        }
        Promise.resolve(reading).then(function () {
          report(true);
          if (settled) return;
          if (externalSignal && externalSignal.aborted) { finish({ ok: false, bytes: loaded, error: 'cancelled' }); return; }
          if (!loaded) { finish({ ok: false, bytes: 0, error: 'empty response' }); return; }
          finish({ ok: true, bytes: loaded, error: '' });
        }).catch(function (err) {
          if (settled) return;
          var wasCancelled = Boolean(externalSignal && externalSignal.aborted) || (err && err.name === 'AbortError');
          finish({ ok: false, bytes: loaded, error: wasCancelled ? 'cancelled' : 'stream failed' });
        });
      }).catch(function (err) {
        if (settled) return;
        var wasCancelled = Boolean(externalSignal && externalSignal.aborted) || (err && err.name === 'AbortError');
        finish({ ok: false, bytes: loaded, error: wasCancelled ? 'cancelled' : 'unreachable' });
      });
    });
  }

  /* Run every probe. onUpdate(result) fires as each probe settles so the UI
     can show progress. Resolves with the full result (never rejects). */
  function runAll(options) {
    var o = options || {};
    var fetchImpl = o.fetch || defaultFetch();
    var nowFn = o.now || defaultNow;
    var onUpdate = typeof o.onUpdate === 'function' ? o.onUpdate : function () {};
    var connection = readConnectionInfo(o.navigator || global.navigator);
    var result = {
      onLine: connection.onLine,
      connection: connection,
      directIp: null,
      dns: null,
      internet: null,
      latency: null,
      outcome: 'checking'
    };
    if (!fetchImpl) {
      result.directIp = { ok: false, ms: 0, status: 0, error: 'fetch unavailable' };
      result.dns = { ok: false, ms: 0, status: 0, addresses: [], error: 'fetch unavailable' };
      result.internet = { ok: false, ms: 0, status: 0, error: 'fetch unavailable' };
      result.latency = { ok: false, attempted: 0, failed: 0, samples: [], stats: computeStats([]) };
      result.outcome = 'both-fail';
      onUpdate(result);
      return Promise.resolve(result);
    }
    var probeOpts = { fetch: fetchImpl, now: nowFn, timeoutMs: o.probeTimeoutMs };
    onUpdate(result);

    var pIp = probeDirectIp(probeOpts).then(function (r) { result.directIp = r; onUpdate(result); });
    var pDns = probeDns(probeOpts).then(function (r) { result.dns = r; onUpdate(result); });
    var pNet = probeInternet(probeOpts).then(function (r) { result.internet = r; onUpdate(result); });

    return Promise.all([pIp, pDns, pNet]).then(function () {
      result.outcome = classifyProbes(result);
      onUpdate(result);
      return probeLatency({
        fetch: fetchImpl,
        now: nowFn,
        samples: o.latencySamples,
        sampleTimeoutMs: o.latencyTimeoutMs,
        signal: o.signal
      }).then(function (lat) {
        result.latency = lat;
        result.outcome = classifyProbes(result);
        onUpdate(result);
        return result;
      });
    });
  }

  /* ------------------------------------------------------ speed test A/B */

  /* Validate a saved slot object; returns a clean copy or null. */
  function sanitizeSlot(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    var rawPing = (raw.ping === null || raw.ping === undefined || raw.ping === '') ? NaN : Number(raw.ping);
    var rawJitter = (raw.jitter === null || raw.jitter === undefined || raw.jitter === '') ? NaN : Number(raw.jitter);
    var mbps = Number(raw.mbps);
    if (!isFinite(mbps) || mbps <= 0) return null;
    if (!isFinite(rawPing) || rawPing < 0) return null;
    if (!isFinite(rawJitter) || rawJitter < 0) return null;
    return {
      mbps: round2(mbps),
      ping: round1(rawPing),
      jitter: round1(rawJitter),
      pingMin: isFinite(Number(raw.pingMin)) ? round1(raw.pingMin) : round1(rawPing),
      pingMax: isFinite(Number(raw.pingMax)) ? round1(raw.pingMax) : round1(rawPing),
      pingCount: isFinite(Number(raw.pingCount)) ? Math.max(0, Math.floor(Number(raw.pingCount))) : 0,
      bytes: isFinite(Number(raw.bytes)) ? Math.max(0, Math.floor(Number(raw.bytes))) : 0,
      sizeMb: isFinite(Number(raw.sizeMb)) ? round1(raw.sizeMb) : 0,
      durationMs: isFinite(Number(raw.durationMs)) ? round1(raw.durationMs) : 0,
      at: typeof raw.at === 'string' ? raw.at : '',
      connection: typeof raw.connection === 'string' ? raw.connection : ''
    };
  }

  /* Parse the localStorage value ({ version, slots: { wifi, usb } }); tolerant
     of corrupt JSON and partial data. */
  function parseStoredSlots(raw) {
    var data = raw;
    if (typeof raw === 'string') {
      if (!raw) return { wifi: null, usb: null };
      try { data = JSON.parse(raw); } catch (e) { return { wifi: null, usb: null }; }
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { wifi: null, usb: null };
    var src = (data.slots && typeof data.slots === 'object') ? data.slots : data;
    return { wifi: sanitizeSlot(src.wifi), usb: sanitizeSlot(src.usb) };
  }

  function formatSignedNumber(value, decimals) {
    var v = Number(value);
    if (!isFinite(v)) return '—';
    var abs = Math.abs(v);
    var digits = (typeof decimals === 'number') ? decimals : 1;
    var text = abs >= 100 ? String(Math.round(abs)) : abs.toFixed(digits);
    return (v > 0 ? '+' : (v < 0 ? '-' : '')) + text;
  }

  /* Compare the two saved slots. Returns null when either slot is missing.
     Delta is always USB − Wi-Fi; each metric names its winner (usb/wifi/tie).
     A difference within 0.5% of the pair average (min 0.05 Mbps / 0.5 ms)
     counts as a tie. */
  function compareSlots(wifiRaw, usbRaw) {
    var wifi = sanitizeSlot(wifiRaw);
    var usb = sanitizeSlot(usbRaw);
    if (!wifi || !usb) return null;
    var metrics = [];
    var usbWins = 0, wifiWins = 0, ties = 0;
    for (var i = 0; i < COMPARE_METRICS.length; i++) {
      var def = COMPARE_METRICS[i];
      var wv = wifi[def.key];
      var uv = usb[def.key];
      var delta = round2(uv - wv);
      var avg = (Math.abs(wv) + Math.abs(uv)) / 2;
      /* Ties: within 0.5% of the pair average; at least 0.05 Mbps or 0.5 ms
         (sub-millisecond jitter noise is not a meaningful win). */
      var tieEps = Math.max(def.unit === 'ms' ? 0.5 : 0.05, avg * 0.005);
      var winner = 'tie';
      if (Math.abs(delta) > tieEps) {
        if (def.higherIsBetter) winner = delta > 0 ? 'usb' : 'wifi';
        else winner = delta < 0 ? 'usb' : 'wifi';
      }
      if (winner === 'usb') usbWins++;
      else if (winner === 'wifi') wifiWins++;
      else ties++;
      metrics.push({
        key: def.key,
        label: def.key === 'mbps' ? tr('speed.metricDownload', null, def.label) : (def.key === 'ping' ? tr('speed.metricPing', null, def.label) : tr('speed.metricJitter', null, def.label)),
        unit: def.unit,
        higherIsBetter: def.higherIsBetter,
        wifi: round2(wv),
        usb: round2(uv),
        delta: delta,
        pct: wv > 0 ? round1((delta / wv) * 100) : null,
        winner: winner
      });
    }
    var winner = usbWins > wifiWins ? 'usb' : (wifiWins > usbWins ? 'wifi' : 'tie');
    var summary;
    if (winner === 'tie') {
      summary = tr('speed.evenSummary', { wins: usbWins }, 'Even match — ' + usbWins + (usbWins === 1 ? ' win' : ' wins') + ' each') +
        (ties ? ' · ' + tr('speed.ties', { n: ties }, ties + (ties === 1 ? ' tie' : ' ties')) : '');
    } else {
      summary = tr('speed.winnerSummary', { slot: slotLabel(winner), wins: Math.max(usbWins, wifiWins), total: COMPARE_METRICS.length }, slotLabel(winner) + ' wins ' + Math.max(usbWins, wifiWins) + ' of ' + COMPARE_METRICS.length + ' metrics');
    }
    return {
      metrics: metrics,
      usbWins: usbWins,
      wifiWins: wifiWins,
      ties: ties,
      winner: winner,
      summary: summary,
      wifi: wifi,
      usb: usb
    };
  }

  /* "+33.4 Mbps (+73.9%)" — delta text for one compared metric. */
  function formatDelta(metric) {
    if (!metric) return '—';
    var d = Number(metric.delta);
    if (!isFinite(d)) return '—';
    var out = formatSignedNumber(d, 1) + ' ' + metric.unit;
    if (metric.pct !== null && metric.pct !== undefined && isFinite(Number(metric.pct))) {
      var p = Math.abs(Number(metric.pct));
      var sign = d > 0 ? '+' : (d < 0 ? '-' : '');
      out += ' (' + sign + (Math.round(p * 10) / 10).toFixed(1) + '%)';
    }
    return out;
  }

  function winnerLabelFor(metric) {
    if (!metric) return '';
    if (metric.winner === 'tie') return tr('speed.tie', null, 'Tie');
    var side = metric.winner === 'usb' ? 'USB' : 'Wi-Fi';
    var isUsb = metric.winner === 'usb';
    if (metric.key === 'mbps') return isUsb ? tr('speed.usbFaster', null, side + ' faster') : tr('speed.wifiFaster', null, side + ' faster');
    if (metric.key === 'ping') return isUsb ? tr('speed.usbLowerPing', null, side + ' lower ping') : tr('speed.wifiLowerPing', null, side + ' lower ping');
    return isUsb ? tr('speed.usbLowerJitter', null, side + ' lower jitter') : tr('speed.wifiLowerJitter', null, side + ' lower jitter');
  }

  /* Plain-text comparison for the Copy button (and tests). */
  function buildCompareReport(wifiRaw, usbRaw, isoTime) {
    var cmp = compareSlots(wifiRaw, usbRaw);
    if (!cmp) return '';
    function slotLine(label, slot) {
      return label + ': ' + formatMbps(slot.mbps) + ' · ping ' + slot.ping + ' ms · jitter ' + slot.jitter + ' ms' +
        (slot.sizeMb ? ' · ' + formatDataSize(mbToBytes(slot.sizeMb)) : '') +
        (slot.at ? ' · ' + formatStamp(slot.at) : '');
    }
    var lines = [];
    lines.push('USB vs Wi-Fi Tethering Speed Test — GetFluxLabs Tools');
    lines.push('https://getfluxlabs.com/tools/tethering-speed-test/');
    if (isoTime) lines.push('Time: ' + isoTime);
    lines.push(slotLine('Wi-Fi hotspot', cmp.wifi));
    lines.push(slotLine('USB tethering / GetFluxLabs Bridge', cmp.usb));
    lines.push('Delta (USB - Wi-Fi):');
    for (var i = 0; i < cmp.metrics.length; i++) {
      var m = cmp.metrics[i];
      lines.push('  ' + m.label + ': ' + formatDelta(m) + ' · ' + winnerLabelFor(m));
    }
    lines.push('Winner: ' + cmp.summary);
    lines.push('Note: HTTP to Cloudflare edge — not an ICMP ping. Download only; upload is not tested.');
    return lines.join('\n');
  }

  global.FluxNetProbe = {
    ENDPOINTS: ENDPOINTS,
    DEFAULTS: DEFAULTS,
    OUTCOME_IDS: OUTCOME_IDS,
    CHECKLIST: CHECKLIST,
    SLOTS: SLOTS,
    COMPARE_METRICS: COMPARE_METRICS,
    slotLabel: slotLabel,
    downloadUrl: downloadUrl,
    mbToBytes: mbToBytes,
    computeMbps: computeMbps,
    formatMbps: formatMbps,
    formatDataSize: formatDataSize,
    formatStamp: formatStamp,
    sanitizeSlot: sanitizeSlot,
    parseStoredSlots: parseStoredSlots,
    compareSlots: compareSlots,
    formatDelta: formatDelta,
    winnerLabelFor: winnerLabelFor,
    buildCompareReport: buildCompareReport,
    measureDownload: measureDownload,
    computeStats: computeStats,
    parseTrace: parseTrace,
    parseDoh: parseDoh,
    classifyProbes: classifyProbes,
    checklistFor: checklistFor,
    outcomeLabel: outcomeLabel,
    formatMs: formatMs,
    readConnectionInfo: readConnectionInfo,
    connectionSummary: connectionSummary,
    buildReport: buildReport,
    probeDirectIp: probeDirectIp,
    probeDns: probeDns,
    probeInternet: probeInternet,
    probeLatency: probeLatency,
    runAll: runAll
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
