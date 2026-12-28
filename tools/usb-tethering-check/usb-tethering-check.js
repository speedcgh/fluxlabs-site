/* ==========================================================================
   USB Tethering Check (tools/usb-tethering-check/usb-tethering-check.js)
   Runs the shared network probes (tools/shared/network-probe.js) and shows
   one of four outcomes: ok / dns-fail / internet-fail / both-fail, plus an
   outcome-specific USB tethering checklist (ticks kept in localStorage)
   and a copyable plain-text diagnosis.

   Free-tool page rule (2026-12-28): promotion lines say only that FluxBridge
   is free to try — pricing and Pro differences live on the hub's ?intent=pro
   screen, never here.
   ========================================================================== */

(function (global) {
  'use strict';

  function tr(key, vars, fallback) {
    var I = global.FluxI18n;
    return (I && typeof I.t === 'function') ? I.t(key, vars, fallback) : (fallback !== undefined ? fallback : key);
  }

  var NP = global.FluxNetProbe;
  if (!NP) return;

  var doc = global.document;
  var STORAGE_KEY = 'fluxlabs_usb_checklist_v1';

  var VERDICTS = {
    checking: {
      tag: 'Checking',
      title: 'Running the connection checks…',
      desc: 'Direct IP, DNS and website reachability — usually 3–8 seconds.'
    },
    ok: {
      tag: 'All clear',
      title: 'Your connection looks healthy',
      desc: 'Direct IP, DNS and a normal website request all succeeded. If USB tethering still drops, the cause is usually the phone, cable or adapter — work through the checklist below.'
    },
    'dns-fail': {
      tag: 'DNS only',
      title: 'DNS lookups are failing',
      desc: 'The connection is up, but hostname lookups (turning names like www.cloudflare.com into addresses) are failing. Browsers often show “No internet” in this state. Turn off VPN / Private DNS or flush the DNS cache first.'
    },
    'internet-fail': {
      tag: 'Internet only',
      title: 'DNS works, but internet requests fail',
      desc: 'DNS answers came back, yet a normal website request could not be completed. Mobile data may be off on the phone, the tethered route may be broken, or a VPN / proxy is blocking traffic.'
    },
    'both-fail': {
      tag: 'No connection',
      title: 'No connection through this device',
      desc: 'Neither a direct IP request nor DNS / website requests succeeded. The PC is probably not using the phone’s connection yet — check mobile data, the USB tethering toggle, the cable and the new Windows adapter.'
    }
  };

  var runBtn, runMeta, verdictEl, verdictTag, verdictTitle, verdictDesc, deviceEl,
      checklistEl, checklistCountEl, copyBtn, copyStatusEl, promoEl;

  var lastResult = null;
  var running = false;
  var checkedMap = loadChecked();
  var checklistOutcome = null;

  function $(id) { return doc.getElementById(id); }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function loadChecked() {
    try {
      var raw = global.localStorage ? global.localStorage.getItem(STORAGE_KEY) : null;
      var parsed = raw ? JSON.parse(raw) : null;
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveChecked() {
    try {
      if (global.localStorage) global.localStorage.setItem(STORAGE_KEY, JSON.stringify(checkedMap));
    } catch (e) { /* storage may be unavailable — ticks still work for this visit */ }
  }

  function countDone() {
    var done = 0;
    for (var i = 0; i < NP.CHECKLIST.length; i++) {
      if (checkedMap[NP.CHECKLIST[i].id]) done++;
    }
    return done;
  }

  function updateChecklistCount() {
    if (!checklistCountEl) return;
    checklistCountEl.textContent = tr('usb.checklistCount', { done: countDone(), total: NP.CHECKLIST.length }, countDone() + ' of ' + NP.CHECKLIST.length + ' done');
  }

  /* ------------------------------------------------------------- rendering */

  function probeTextDirectIp(p) {
    if (!p) return tr('usb.checkingDots', null, 'Checking…');
    if (p.ok) return 'OK · ' + NP.formatMs(p.ms) + (p.colo ? ' · ' + p.colo : '');
    return tr('usb.failed', null, 'Failed') + (p.error ? ' · ' + p.error : '');
  }

  function probeTextDns(p) {
    if (!p) return tr('usb.checkingDots', null, 'Checking…');
    if (p.ok) {
      var n = p.addresses ? p.addresses.length : 0;
      return 'OK · ' + NP.formatMs(p.ms) + ' · ' + tr(n === 1 ? 'usb.answerOne' : 'usb.answerMany', { n: n }, n + (n === 1 ? ' answer' : ' answers'));
    }
    return tr('usb.failed', null, 'Failed') + (p.error ? ' · ' + p.error : '');
  }

  function probeTextInternet(p) {
    if (!p) return tr('usb.checkingDots', null, 'Checking…');
    if (p.ok) return tr('usb.reachable', { ms: NP.formatMs(p.ms) }, 'Reachable · ' + NP.formatMs(p.ms));
    return tr('usb.failed', null, 'Failed') + (p.error ? ' · ' + p.error : '');
  }

  function probeTextLatency(lat) {
    if (!lat) return tr('usb.measuring', null, 'Measuring…');
    if (lat && lat.stats && lat.stats.count) {
      var s = lat.stats;
      return tr('usb.latencyStats', { median: NP.formatMs(s.median), min: NP.formatMs(s.min), max: NP.formatMs(s.max), jitter: NP.formatMs(s.jitter) }, 'median ' + NP.formatMs(s.median) + ' · min ' + NP.formatMs(s.min) + ' · max ' + NP.formatMs(s.max) + ' · jitter ' + NP.formatMs(s.jitter));
    }
    return tr('usb.noSamples', null, 'No successful samples');
  }

  function setProbe(id, state, text) {
    var row = $('usb-probe-' + id);
    var value = $('usb-probe-' + id + '-value');
    if (row) row.setAttribute('data-state', state);
    if (value) value.textContent = text;
  }

  function renderProbes(result) {
    if (!result) return;
    if (result.directIp) setProbe('directip', result.directIp.ok ? 'ok' : 'fail', probeTextDirectIp(result.directIp));
    if (result.dns) setProbe('dns', result.dns.ok ? 'ok' : 'fail', probeTextDns(result.dns));
    if (result.internet) setProbe('internet', result.internet.ok ? 'ok' : 'fail', probeTextInternet(result.internet));
    if (result.latency) setProbe('latency', result.latency.ok ? 'ok' : 'fail', probeTextLatency(result.latency));
  }

  function resetProbes() {
    setProbe('directip', 'pending', tr('usb.checkingDots', null, 'Checking…'));
    setProbe('dns', 'pending', tr('usb.checkingDots', null, 'Checking…'));
    setProbe('internet', 'pending', tr('usb.checkingDots', null, 'Checking…'));
    setProbe('latency', 'pending', tr('usb.measuring', null, 'Measuring…'));
  }

  function renderDevice(result) {
    if (!deviceEl) return;
    deviceEl.innerHTML = '';
    if (!result) return;
    function chip(text, kind) {
      var span = doc.createElement('span');
      span.className = 'device-chip' + (kind ? ' is-' + kind : '');
      span.textContent = text;
      deviceEl.appendChild(span);
    }
    if (result.onLine === false) chip(tr('usb.deviceOffline', null, 'Browser reports offline'), 'warn');
    else chip(tr('usb.deviceOnline', null, 'Browser online'));
    var c = result.connection;
    if (c && c.supported) {
      if (c.type) chip(tr('usb.deviceType', { type: c.type }, 'Type: ' + c.type));
      if (c.effectiveType) chip(tr('usb.deviceEffective', { eff: c.effectiveType }, 'Effective: ' + c.effectiveType));
      if (c.downlink !== null && c.downlink !== undefined) chip(tr('usb.deviceDownlink', { v: c.downlink }, 'Downlink ~' + c.downlink + ' Mbps'));
      if (c.rtt !== null && c.rtt !== undefined) chip(tr('usb.deviceRtt', { v: c.rtt }, 'Browser RTT ~' + c.rtt + ' ms'));
      chip(tr('usb.deviceEstimate', null, 'Browser estimate only'));
    } else {
      chip(tr('usb.deviceNotExposed', null, 'Connection info not exposed by this browser'));
    }
  }

  function renderVerdict(outcome) {
    var info = VERDICTS[outcome] || VERDICTS.checking;
    if (verdictEl) verdictEl.setAttribute('data-outcome', outcome);
    if (verdictTag) verdictTag.textContent = tr('usb.verdict.' + outcome + '.tag', null, info.tag);
    if (verdictTitle) verdictTitle.textContent = tr('usb.verdict.' + outcome + '.title', null, info.title);
    if (verdictDesc) verdictDesc.textContent = tr('usb.verdict.' + outcome + '.desc', null, info.desc);
  }

  function renderChecklist(outcome) {
    if (!checklistEl) return;
    checklistOutcome = outcome;
    var items = NP.checklistFor(outcome === 'checking' ? '' : outcome);
    var html = '';
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var inputId = 'usb-check-' + item.id;
      var checked = checkedMap[item.id] ? ' checked' : '';
      html += '<li class="check-item' + (item.priority ? ' is-priority' : '') + (checked ? ' is-done' : '') + '" data-check="' + esc(item.id) + '">' +
        '<label class="check-label" for="' + esc(inputId) + '">' +
          '<input type="checkbox" class="check-box" id="' + esc(inputId) + '" data-check-id="' + esc(item.id) + '"' + checked + '>' +
          '<span class="check-body">' +
            '<span class="check-meta">' +
              '<span class="check-group">' + esc(item.group) + '</span>' +
              (item.priority ? '<span class="check-first">' + esc(tr('usb.checkFirst', null, 'Check first')) + '</span>' : '') +
            '</span>' +
            '<span class="check-text">' + esc(item.text) + '</span>' +
            (item.code ? '<code class="check-code">' + esc(item.code) + '</code>' : '') +
          '</span>' +
        '</label>' +
      '</li>';
    }
    checklistEl.innerHTML = html;
    updateChecklistCount();
  }

  function applyPromo(outcome) {
    if (!promoEl) return;
    promoEl.setAttribute('data-rec-mode', outcome === 'ok' ? 'ok' : 'fail');
    if (global.FluxUI && typeof global.FluxUI.mountRecommendations === 'function') {
      global.FluxUI.mountRecommendations();
    }
  }

  /* ---------------------------------------------------------------- actions */

  function finish(result) {
    running = false;
    lastResult = result;
    renderProbes(result);
    renderDevice(result);
    renderVerdict(result.outcome);
    renderChecklist(result.outcome);
    applyPromo(result.outcome);
    if (runBtn) {
      runBtn.disabled = false;
      runBtn.textContent = tr('usb.runAgain', null, 'Run check again');
    }
    if (runMeta) {
      runMeta.className = 'status-line usb-run-meta is-ok';
      runMeta.textContent = tr('usb.checkFinished', { result: NP.outcomeLabel(result.outcome) }, 'Check finished · result: ' + NP.outcomeLabel(result.outcome));
    }
  }

  function runCheck() {
    if (running) return;
    running = true;
    lastResult = null;
    if (runBtn) {
      runBtn.disabled = true;
      runBtn.textContent = tr('usb.checkingDots', null, 'Checking…');
    }
    if (runMeta) {
      runMeta.className = 'status-line usb-run-meta';
      runMeta.textContent = tr('usb.checkingConn', null, 'Checking your connection…');
    }
    resetProbes();
    renderVerdict('checking');
    renderChecklist('checking');
    var done = false;
    NP.runAll({
      onUpdate: function (partial) {
        if (done) return;
        lastResult = partial;
        renderProbes(partial);
        renderDevice(partial);
        if (partial.outcome && partial.outcome !== 'checking' && checklistOutcome !== partial.outcome) {
          renderVerdict(partial.outcome);
          renderChecklist(partial.outcome);
          applyPromo(partial.outcome);
        }
      }
    }).then(function (result) {
      done = true;
      finish(result);
    }).catch(function () {
      done = true;
      finish({
        onLine: global.navigator ? global.navigator.onLine !== false : true,
        connection: NP.readConnectionInfo(global.navigator),
        directIp: { ok: false, ms: 0, error: 'check failed' },
        dns: { ok: false, ms: 0, addresses: [], error: 'check failed' },
        internet: { ok: false, ms: 0, error: 'check failed' },
        latency: { ok: false, attempted: 0, failed: 0, samples: [], stats: NP.computeStats([]) },
        outcome: 'both-fail'
      });
    });
  }

  function fallbackCopy(text) {
    try {
      var ta = doc.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.className = 'visually-hidden';
      doc.body.appendChild(ta);
      ta.select();
      var ok = doc.execCommand('copy');
      doc.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  function copyReport() {
    if (!lastResult) return;
    var text = NP.buildReport(lastResult, new Date().toISOString(), { done: countDone(), total: NP.CHECKLIST.length });
    function ok() {
      if (copyStatusEl) {
        copyStatusEl.className = 'status-line is-ok';
        copyStatusEl.textContent = tr('usb.copied', null, 'Copied to clipboard ✓');
      }
    }
    function fail() {
      if (copyStatusEl) {
        copyStatusEl.className = 'status-line is-error';
        copyStatusEl.textContent = tr('usb.copyFail', null, 'Copy failed — your browser blocked clipboard access.');
      }
    }
    var clip = global.navigator && global.navigator.clipboard;
    if (clip && typeof clip.writeText === 'function') {
      clip.writeText(text).then(ok).catch(function () { if (fallbackCopy(text)) ok(); else fail(); });
    } else if (fallbackCopy(text)) {
      ok();
    } else {
      fail();
    }
  }

  function init() {
    runBtn = $('usb-run');
    runMeta = $('usb-run-meta');
    verdictEl = $('usb-verdict');
    verdictTag = $('usb-verdict-tag');
    verdictTitle = $('usb-verdict-title');
    verdictDesc = $('usb-verdict-desc');
    deviceEl = $('usb-device');
    checklistEl = $('usb-checklist');
    checklistCountEl = $('usb-checklist-count');
    copyBtn = $('usb-copy');
    copyStatusEl = $('usb-copy-status');
    promoEl = $('usb-promo');

    if (runBtn) runBtn.addEventListener('click', runCheck);
    if (copyBtn) copyBtn.addEventListener('click', copyReport);

    if (checklistEl) {
      checklistEl.addEventListener('change', function (e) {
        var target = e.target;
        if (!target || !target.getAttribute) return;
        var id = target.getAttribute('data-check-id');
        if (!id) return;
        if (target.checked) checkedMap[id] = true;
        else delete checkedMap[id];
        var li = target.closest ? target.closest('.check-item') : null;
        if (li) li.classList.toggle('is-done', Boolean(target.checked));
        saveChecked();
        updateChecklistCount();
      });
    }

    renderChecklist('checking');
    renderDevice(null);
    document.addEventListener('fluxlabs:langchange', function () {
      if (lastResult) {
        renderProbes(lastResult);
        renderDevice(lastResult);
        renderVerdict(lastResult.outcome);
        renderChecklist(lastResult.outcome);
        if (runMeta) runMeta.textContent = tr('usb.checkFinished', { result: NP.outcomeLabel(lastResult.outcome) }, 'Check finished · result: ' + NP.outcomeLabel(lastResult.outcome));
      } else {
        renderVerdict('checking');
        renderChecklist(checklistOutcome || 'checking');
        renderDevice(null);
      }
      if (runBtn && !runBtn.disabled) runBtn.textContent = tr('usb.runAgain', null, 'Run check again');
      updateChecklistCount();
    });
    runCheck();
  }

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
