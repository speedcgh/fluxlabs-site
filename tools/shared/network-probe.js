/* ==========================================================================
   FluxLabs Tools — shared network probe module (tools/shared/network-probe.js)
   Pure Web APIs only (fetch + performance.now + navigator.onLine/connection).
   Used by USB Tethering Check now; reusable by the Speed Test tool later.

   Diagnostic requests go to Cloudflare's public endpoints:
     - https://1.1.1.1/cdn-cgi/trace                 (IP literal — no DNS needed)
     - https://cloudflare-dns.com/dns-query?...      (DoH JSON, name=www.cloudflare.com&type=A)
     - https://www.cloudflare.com/                   (normal website request, no-cors)
     - https://speed.cloudflare.com/__down?bytes=0   (tiny HTTP RTT sample)
   No file is uploaded. Pure helpers are exported on globalThis.FluxNetProbe
   for unit tests (V8 via py_mini_racer).
   ========================================================================== */

(function (global) {
  'use strict';

  var ENDPOINTS = {
    directIp: 'https://1.1.1.1/cdn-cgi/trace',
    dns: 'https://cloudflare-dns.com/dns-query?name=www.cloudflare.com&type=A',
    internet: 'https://www.cloudflare.com/',
    latency: 'https://speed.cloudflare.com/__down?bytes=0'
  };

  var DEFAULTS = {
    probeTimeoutMs: 6000,
    latencySamples: 8,
    latencyTimeoutMs: 4000
  };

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
        group: item.group,
        text: item.text,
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
    return OUTCOME_LABELS[outcome] || 'Unknown';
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
    lines.push('USB Tethering Check — FluxLabs Tools');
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
  function timedRequest(fetchImpl, url, options, timeoutMs, nowFn, readBody) {
    var started = nowFn();
    var opts = {};
    var k;
    if (options) {
      for (k in options) {
        if (Object.prototype.hasOwnProperty.call(options, k)) opts[k] = options[k];
      }
    }
    var controller = null;
    if (typeof global.AbortController === 'function') {
      controller = new global.AbortController();
      opts.signal = controller.signal;
    }
    return new Promise(function (resolve) {
      var settled = false;
      var timer = global.setTimeout(function () {
        if (settled) return;
        settled = true;
        try { if (controller) controller.abort(); } catch (e) { /* ignore */ }
        resolve({ ok: false, ms: round1(nowFn() - started), status: 0, type: '', body: null, error: 'timeout' });
      }, timeoutMs || DEFAULTS.probeTimeoutMs);

      function finish(result) {
        if (settled) return;
        settled = true;
        global.clearTimeout(timer);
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
        if (/failed to fetch|networkerror|load failed/i.test(msg)) msg = 'unreachable';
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
    if (!fetchImpl) return Promise.resolve({ ok: false, attempted: 0, failed: 0, samples: [], stats: computeStats([]) });

    var samples = [];
    var failures = 0;
    var attempted = 0;

    function done() {
      return { ok: samples.length > 0, attempted: attempted, failed: failures, samples: samples, stats: computeStats(samples) };
    }

    function next() {
      if (attempted >= total) return Promise.resolve(done());
      attempted++;
      return timedRequest(fetchImpl, ENDPOINTS.latency, { cache: 'no-store', mode: 'cors' }, sampleTimeoutMs, nowFn,
        function (res) { return res.arrayBuffer ? res.arrayBuffer() : null; }
      ).then(function (r) {
        if (r.ok) { failures = 0; samples.push(r.ms); } else { failures++; }
        /* Two failures in a row: the endpoint is not reachable — stop early. */
        if (failures >= 2) return done();
        return next();
      });
    }
    return next();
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
        sampleTimeoutMs: o.latencyTimeoutMs
      }).then(function (lat) {
        result.latency = lat;
        result.outcome = classifyProbes(result);
        onUpdate(result);
        return result;
      });
    });
  }

  global.FluxNetProbe = {
    ENDPOINTS: ENDPOINTS,
    DEFAULTS: DEFAULTS,
    OUTCOME_IDS: OUTCOME_IDS,
    CHECKLIST: CHECKLIST,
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
