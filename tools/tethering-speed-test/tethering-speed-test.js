/* ==========================================================================
   USB vs Wi-Fi Tethering Speed Test (tools/tethering-speed-test/tethering-speed-test.js)
   Uses the shared probe module (tools/shared/network-probe.js):
   - 10 tiny HTTP RTT samples (bytes=0) -> median ping + jitter
   - one streamed download (5 MB default, 3 / 5 / 10 MB selectable) via
     ReadableStream with live progress and a Cancel button
   - save the finished run into one of two slots ("Wi-Fi hotspot" /
     "USB tethering / FluxBridge", localStorage) and compare both results
     (Mbps, median ping, jitter delta + winner badges) with a copyable report.

   Free-tool page rule (2026-12-28): promotion lines say only that FluxBridge
   is free to try — pricing and Pro differences live on the hub's ?intent=pro
   screen, never here. Nothing is uploaded; the test only downloads.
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
  var STORAGE_KEY = 'fluxlabs_tether_speed_ab_v1';
  var SIZE_OPTIONS = [3, 5, 10];
  var PING_WEIGHT = 15; /* % of the progress bar used by the latency phase */

  var state = {
    sizeMb: 5,
    slots: { wifi: null, usb: null },
    running: false
  };
  var lastResult = null;
  var abortController = null;
  var cancelRequested = false;

  var runBtn, cancelBtn, runMetaEl, sizesEl, progressEl, progressTrack, progressFill, progressText,
      phasePing, phasePingValue, phaseDownload, phaseDownloadValue,
      resultEl, resultTimeEl, resMbpsEl, resPingEl, resJitterEl, resDetailEl,
      saveWifiBtn, saveUsbBtn, saveStatusEl, slotStatusEl,
      deviceEl, compareEl, compareBadge, compareVerdict, cmpGridEl, compareMetaEl,
      copyBtn, copyStatusEl, resetBtn, promoEl;

  function $(id) { return doc.getElementById(id); }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ------------------------------------------------------------- storage */

  function loadState() {
    var raw = null;
    try { raw = global.localStorage ? global.localStorage.getItem(STORAGE_KEY) : null; } catch (e) { raw = null; }
    state.slots = NP.parseStoredSlots(raw);
  }

  function persist() {
    try {
      if (global.localStorage) {
        global.localStorage.setItem(STORAGE_KEY, JSON.stringify({
          version: 1,
          savedAt: new Date().toISOString(),
          slots: { wifi: state.slots.wifi, usb: state.slots.usb }
        }));
      }
    } catch (e) { /* storage may be unavailable — the comparison still works for this visit */ }
  }

  /* ----------------------------------------------------------- rendering */

  function renderDevice() {
    if (!deviceEl) return;
    deviceEl.innerHTML = '';
    function chip(text, kind) {
      var span = doc.createElement('span');
      span.className = 'device-chip' + (kind ? ' is-' + kind : '');
      span.textContent = text;
      deviceEl.appendChild(span);
    }
    var info = NP.readConnectionInfo(global.navigator);
    if (info.onLine === false) chip(tr('usb.deviceOffline', null, 'Browser reports offline'), 'warn');
    else chip(tr('usb.deviceOnline', null, 'Browser online'));
    if (info.supported) {
      if (info.type) chip(tr('usb.deviceType', { type: info.type }, 'Type: ' + info.type));
      if (info.effectiveType) chip(tr('usb.deviceEffective', { eff: info.effectiveType }, 'Effective: ' + info.effectiveType));
      if (info.downlink !== null && info.downlink !== undefined) chip(tr('usb.deviceDownlink', { v: info.downlink }, 'Downlink ~' + info.downlink + ' Mbps'));
      if (info.rtt !== null && info.rtt !== undefined) chip(tr('usb.deviceRtt', { v: info.rtt }, 'Browser RTT ~' + info.rtt + ' ms'));
      chip(tr('usb.deviceEstimate', null, 'Browser estimate only'));
    } else {
      chip(tr('usb.deviceNotExposed', null, 'Connection info not exposed by this browser'));
    }
  }

  function setPhase(which, stateName, text) {
    var row = which === 'ping' ? phasePing : phaseDownload;
    var val = which === 'ping' ? phasePingValue : phaseDownloadValue;
    if (row) row.setAttribute('data-state', stateName);
    if (val) val.textContent = text;
  }

  function resetPhases() {
    setPhase('ping', 'pending', tr('speed.waiting', null, 'Waiting…'));
    setPhase('download', 'pending', tr('speed.waiting', null, 'Waiting…'));
  }

  function setProgress(pct, text) {
    var clamped = Math.max(0, Math.min(100, Math.round(pct)));
    if (progressTrack) progressTrack.setAttribute('aria-valuenow', String(clamped));
    if (progressFill) progressFill.style.width = clamped + '%';
    if (progressText && text !== undefined) progressText.textContent = text;
  }

  function showProgress(on) {
    if (progressEl) progressEl.hidden = !on;
  }

  function fmtNumber(value) {
    var v = Number(value);
    if (!isFinite(v)) return '—';
    return (Math.round(v * 10) / 10).toFixed(1);
  }

  function renderResult() {
    if (!resultEl) return;
    if (!lastResult) {
      resultEl.hidden = true;
      if (saveWifiBtn) saveWifiBtn.disabled = true;
      if (saveUsbBtn) saveUsbBtn.disabled = true;
      return;
    }
    resultEl.hidden = false;
    if (resultTimeEl) resultTimeEl.textContent = NP.formatStamp(lastResult.at) + ' · ' + tr('speed.downloadSizeResult', { size: lastResult.sizeMb }, lastResult.sizeMb + ' MB download');
    if (resMbpsEl) resMbpsEl.textContent = fmtNumber(lastResult.mbps);
    if (resPingEl) resPingEl.textContent = fmtNumber(lastResult.ping);
    if (resJitterEl) resJitterEl.textContent = fmtNumber(lastResult.jitter);
    if (resDetailEl) {
      var dur = lastResult.durationMs >= 1000 ? (lastResult.durationMs / 1000).toFixed(2) + ' s' : Math.round(lastResult.durationMs) + ' ms';
      resDetailEl.textContent = tr('speed.pingDetail', { min: NP.formatMs(lastResult.pingMin), max: NP.formatMs(lastResult.pingMax), count: lastResult.pingCount, size: NP.formatDataSize(lastResult.bytes), duration: dur }, 'Ping min ' + NP.formatMs(lastResult.pingMin) + ' · max ' + NP.formatMs(lastResult.pingMax) +
        ' · ' + lastResult.pingCount + ' samples · ' + NP.formatDataSize(lastResult.bytes) + ' downloaded in ' + dur +
        ' · HTTP to Cloudflare edge');
    }
    var canSave = !state.running;
    if (saveWifiBtn) saveWifiBtn.disabled = !canSave;
    if (saveUsbBtn) saveUsbBtn.disabled = !canSave;
  }

  function renderSlots() {
    var wifi = state.slots.wifi;
    var usb = state.slots.usb;
    if (saveWifiBtn) saveWifiBtn.setAttribute('data-filled', wifi ? 'true' : 'false');
    if (saveUsbBtn) saveUsbBtn.setAttribute('data-filled', usb ? 'true' : 'false');
    if (!slotStatusEl) return;
    var lines = [];
    if (wifi) lines.push(tr('speed.slotWifi', null, 'Wi-Fi hotspot') + ' ' + NP.formatMbps(wifi.mbps));
    if (usb) lines.push(tr('speed.slotUsb', null, 'USB tethering / GetFluxLabs Bridge') + ' ' + NP.formatMbps(usb.mbps));
    if (!lines.length) {
      slotStatusEl.textContent = tr('speed.slotStatusNone', null, 'No saved results yet — run the test on one connection, save it, then run it again on the other to compare.');
      slotStatusEl.className = 'status-line tst-slot-status';
    } else if (lines.length === 1) {
      var missing = wifi ? tr('speed.slotUsb', null, 'USB tethering / GetFluxLabs Bridge') : tr('speed.slotWifi', null, 'Wi-Fi hotspot');
      slotStatusEl.textContent = tr('speed.slotStatusOne', { line: lines[0], missing: missing }, 'Saved: ' + lines[0] + ' — now test ' + missing + ' and save it to compare.');
      slotStatusEl.className = 'status-line tst-slot-status is-ok';
    } else {
      slotStatusEl.textContent = tr('speed.slotStatusBoth', { lines: lines.join(' · ') }, 'Saved: ' + lines.join(' · ') + ' — see the comparison below.');
      slotStatusEl.className = 'status-line tst-slot-status is-ok';
    }
  }

  function sideValue(metric, side) {
    var v = metric[side];
    return fmtNumber(v) + ' ' + metric.unit;
  }

  function setPromoMode(mode) {
    if (!promoEl) return;
    if (mode) promoEl.setAttribute('data-rec-mode', mode);
    else promoEl.removeAttribute('data-rec-mode');
    if (global.FluxUI && typeof global.FluxUI.mountRecommendations === 'function') {
      global.FluxUI.mountRecommendations();
    }
  }

  function renderCompare() {
    if (!compareEl || !cmpGridEl) return;
    var cmp = NP.compareSlots(state.slots.wifi, state.slots.usb);
    if (!cmp) {
      compareEl.hidden = true;
      cmpGridEl.innerHTML = '';
      setPromoMode('');
      return;
    }
    compareEl.hidden = false;
    if (compareBadge) {
      compareBadge.textContent = cmp.winner === 'tie'
        ? tr('speed.evenMatch', null, 'Even match')
        : (cmp.winner === 'usb' ? tr('speed.usbWins', null, 'USB wins') : tr('speed.wifiWins', null, 'Wi-Fi wins'));
    }
    if (compareVerdict) compareVerdict.textContent = cmp.summary + '.';

    var html = '';
    for (var i = 0; i < cmp.metrics.length; i++) {
      var m = cmp.metrics[i];
      html += '<article class="tst-cmp-card" data-metric="' + esc(m.key) + '" data-winner="' + esc(m.winner) + '">' +
        '<h3 class="tst-cmp-title">' + esc(m.label) + '</h3>' +
        '<div class="tst-cmp-pair">' +
          '<div class="tst-cmp-side' + (m.winner === 'wifi' ? ' is-winner' : '') + '" data-side="wifi">' +
            '<span class="tst-cmp-side-name">' + esc(tr('speed.slotWifi', null, 'Wi-Fi hotspot')) + '</span>' +
            '<span class="tst-cmp-side-value">' + esc(sideValue(m, 'wifi')) + '</span>' +
          '</div>' +
          '<div class="tst-cmp-side' + (m.winner === 'usb' ? ' is-winner' : '') + '" data-side="usb">' +
            '<span class="tst-cmp-side-name">' + esc(tr('speed.slotUsb', null, 'USB tethering / GetFluxLabs Bridge')) + '</span>' +
            '<span class="tst-cmp-side-value">' + esc(sideValue(m, 'usb')) + '</span>' +
          '</div>' +
        '</div>' +
        '<p class="tst-cmp-delta">' +
          '<span class="tst-cmp-delta-num">' + esc(tr('speed.deltaPrefix', { delta: NP.formatDelta(m) }, 'USB - Wi-Fi: ' + NP.formatDelta(m))) + '</span>' +
          '<span class="tst-cmp-win" data-win="' + esc(m.winner) + '">' + esc(NP.winnerLabelFor(m)) + '</span>' +
        '</p>' +
      '</article>';
    }
    cmpGridEl.innerHTML = html;

    if (compareMetaEl) {
      compareMetaEl.textContent = tr('speed.compareMeta', { wifi: NP.formatStamp(cmp.wifi.at), usb: NP.formatStamp(cmp.usb.at) }, 'Wi-Fi hotspot saved ' + NP.formatStamp(cmp.wifi.at) +
        ' · USB tethering / GetFluxLabs Bridge saved ' + NP.formatStamp(cmp.usb.at) +
        ' · stored only in this browser. HTTP to Cloudflare edge — not an ICMP ping.');
    }
    /* "USB faster? Keep it — ..." after a USB win; a gentler line when Wi-Fi wins. */
    setPromoMode(cmp.winner === 'wifi' ? 'fail' : 'ok');
  }

  function setRunning(on) {
    state.running = on;
    if (runBtn) {
      runBtn.disabled = on;
      runBtn.textContent = on ? tr('speed.testing', null, 'Testing…') : (lastResult ? tr('speed.runAgain', null, 'Run test again') : tr('speed.start', null, 'Start speed test'));
    }
    if (cancelBtn) cancelBtn.hidden = !on;
    if (sizesEl) {
      var btns = sizesEl.querySelectorAll('.seg-btn');
      for (var i = 0; i < btns.length; i++) btns[i].disabled = on;
    }
    if (saveWifiBtn) saveWifiBtn.disabled = on || !lastResult;
    if (saveUsbBtn) saveUsbBtn.disabled = on || !lastResult;
  }

  function setRunMeta(text, kind) {
    if (!runMetaEl) return;
    runMetaEl.className = 'status-line tst-run-meta' + (kind ? ' is-' + kind : '');
    runMetaEl.textContent = text;
  }

  function setSaveStatus(text, kind) {
    if (!saveStatusEl) return;
    saveStatusEl.className = 'status-line mt-8' + (kind ? ' is-' + kind : '');
    saveStatusEl.textContent = text || '';
  }

  function setIdleMeta() {
    setRunMeta(tr('speed.readyMeta', { size: state.sizeMb }, 'Ready — one run uses about ' + state.sizeMb + ' MB of mobile data.'));
  }

  /* ---------------------------------------------------------------- run */

  function finishCancelled() {
    setPhase('ping', 'cancelled', tr('speed.cancelled', null, 'Cancelled'));
    setPhase('download', 'cancelled', tr('speed.cancelled', null, 'Cancelled'));
    showProgress(false);
    lastResult = null;
    cancelRequested = false;
    abortController = null;
    setRunning(false);
    renderResult();
    setRunMeta(tr('speed.cancelledMeta', null, 'Cancelled — nothing was saved.'), 'warn');
  }

  function finishFailed(message) {
    showProgress(false);
    lastResult = null;
    cancelRequested = false;
    abortController = null;
    setRunning(false);
    renderResult();
    setRunMeta(message, 'error');
  }

  function runTest() {
    if (state.running) return;
    abortController = (typeof global.AbortController === 'function') ? new global.AbortController() : null;
    cancelRequested = false;
    lastResult = null;
    setRunning(true);
    renderResult();
    setSaveStatus('');
    resetPhases();
    showProgress(true);
    setProgress(0, tr('speed.measuringLatency', null, 'Measuring latency…'));
    setRunMeta(tr('speed.measuringLatencyMeta', null, 'Measuring latency (10 samples)…'));
    setPhase('download', 'pending', tr('speed.waitingLatency', null, 'Waiting for latency…'));

    var sizeMb = state.sizeMb;
    var bytes = NP.mbToBytes(sizeMb);
    var signal = abortController ? abortController.signal : null;

    function isCancelled() {
      return cancelRequested || Boolean(signal && signal.aborted);
    }

    NP.probeLatency({
      samples: NP.DEFAULTS.speedLatencySamples,
      signal: signal,
      onSample: function (s) {
        if (isCancelled()) return;
        var pct = Math.round((Math.min(s.attempted, s.total) / s.total) * PING_WEIGHT);
        var got = Math.min(s.attempted, s.total);
        var text = s.ok
          ? tr('speed.pingProgress', { n: got, total: s.total, ms: NP.formatMs(s.ms) }, 'Ping ' + got + ' of ' + s.total + ' · ' + NP.formatMs(s.ms))
          : tr('speed.pingRetry', { n: got, total: s.total }, 'Ping ' + got + ' of ' + s.total + ' · retry');
        setProgress(pct, text);
        setPhase('ping', 'active', tr('speed.pingPhaseActive', { ms: NP.formatMs(s.stats.median), n: s.index }, 'Median ' + NP.formatMs(s.stats.median) + ' · ' + s.index + ' samples'));
      }
    }).then(function (lat) {
      if (isCancelled() || lat.cancelled) { finishCancelled(); return; }
      var s = lat.stats;
      if (!lat.ok || !s || !s.count) {
        setPhase('ping', 'fail', tr('usb.noSamples', null, 'No successful samples'));
        setPhase('download', 'fail', tr('speed.skipped', null, 'Skipped'));
        finishFailed(tr('speed.reachFail', null, 'Could not reach speed.cloudflare.com — check your connection and try again. Nothing was saved.'));
        return;
      }
      setPhase('ping', 'ok', tr('speed.pingPhaseOk', { ms: NP.formatMs(s.median), jitter: NP.formatMs(s.jitter), n: s.count }, 'median ' + NP.formatMs(s.median) + ' · jitter ' + NP.formatMs(s.jitter) + ' · ' + s.count + ' samples'));
      setPhase('download', 'active', tr('speed.downloading', null, 'Downloading…'));
      setProgress(PING_WEIGHT, tr('speed.downloading', null, 'Downloading…') + ' 0 B / ' + NP.formatDataSize(bytes));
      setRunMeta(tr('speed.downloadingMeta', { size: sizeMb }, 'Downloading ' + sizeMb + ' MB…'));

      NP.measureDownload({
        bytes: bytes,
        signal: signal,
        onProgress: function (p) {
          if (isCancelled()) return;
          var pct = PING_WEIGHT + (p.expected > 0 ? Math.min(1, p.loaded / p.expected) : 0) * (100 - PING_WEIGHT);
          setProgress(Math.min(99, pct), tr('speed.downloadingBytes', { loaded: NP.formatDataSize(p.loaded), expected: NP.formatDataSize(p.expected), mbps: NP.formatMbps(p.mbps) }, 'Downloading… ' + NP.formatDataSize(p.loaded) + ' / ' + NP.formatDataSize(p.expected) + ' · ' + NP.formatMbps(p.mbps)));
        }
      }).then(function (dl) {
        if (isCancelled() || dl.cancelled) { finishCancelled(); return; }
        if (!dl.ok) {
          var reason = dl.error === 'timeout' ? tr('speed.timedOut', null, 'timed out') : (dl.error === 'unreachable' ? tr('speed.unreachable', null, 'unreachable') : (dl.error || tr('speed.failed', null, 'failed')));
          setPhase('download', 'fail', tr('usb.failed', null, 'Failed') + ' (' + reason + ')');
          finishFailed(tr('speed.downloadFailed', { reason: reason }, 'Download test failed (' + reason + '). Nothing was saved — try again.'));
          return;
        }
        var dlDur = dl.durationMs >= 1000 ? (dl.durationMs / 1000).toFixed(2) + ' s' : Math.round(dl.durationMs) + ' ms';
        setPhase('download', 'ok', NP.formatMbps(dl.mbps) + ' · ' + NP.formatDataSize(dl.bytes) + ' · ' + dlDur);
        setProgress(100, tr('speed.done', { mbps: NP.formatMbps(dl.mbps), ping: NP.formatMs(s.median) }, 'Done · ' + NP.formatMbps(dl.mbps) + ' download · ping ' + NP.formatMs(s.median)));
        var conn = NP.readConnectionInfo(global.navigator);
        lastResult = NP.sanitizeSlot({
          mbps: dl.mbps,
          ping: s.median,
          jitter: s.jitter,
          pingMin: s.min,
          pingMax: s.max,
          pingCount: s.count,
          bytes: dl.bytes,
          sizeMb: sizeMb,
          durationMs: dl.durationMs,
          at: new Date().toISOString(),
          connection: NP.connectionSummary(conn)
        });
        cancelRequested = false;
        abortController = null;
        setRunning(false);
        renderResult();
        renderDevice();
        if (lastResult) {
          setRunMeta(tr('speed.finishedMeta', null, 'Test finished — save it as Wi-Fi hotspot or USB tethering / GetFluxLabs Bridge below to compare.'), 'ok');
          setSaveStatus(tr('speed.resultReady', null, 'Result ready — not saved yet.'));
        } else {
          finishFailed('The speed test returned an unexpected result. Nothing was saved — try again.');
        }
      });
    }).catch(function () {
      if (isCancelled()) { finishCancelled(); return; }
      finishFailed('The speed test could not finish. Nothing was saved — try again.');
    });
  }

  function cancelTest() {
    if (!state.running) return;
    cancelRequested = true;
    setRunMeta(tr('speed.cancelling', null, 'Cancelling…'), 'warn');
    if (abortController) {
      try { abortController.abort(); } catch (e) { /* ignore */ }
    }
  }

  /* ------------------------------------------------------------- actions */

  function saveSlot(slotId) {
    if (!lastResult || state.running) return;
    var slot = NP.sanitizeSlot(lastResult);
    if (!slot) return;
    state.slots[slotId] = slot;
    persist();
    renderSlots();
    renderCompare();
    setSaveStatus(tr('speed.savedTo', { slot: NP.slotLabel(slotId), mbps: NP.formatMbps(slot.mbps), ping: slot.ping }, 'Saved to ' + NP.slotLabel(slotId) + ' (' + NP.formatMbps(slot.mbps) + ' · ping ' + slot.ping + ' ms).'), 'ok');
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

  function copyComparison() {
    var text = NP.buildCompareReport(state.slots.wifi, state.slots.usb, new Date().toISOString());
    if (!text) return;
    function ok() {
      if (copyStatusEl) {
        copyStatusEl.className = 'status-line is-ok';
        copyStatusEl.textContent = tr('speed.copied', null, 'Copied to clipboard ✓');
      }
    }
    function fail() {
      if (copyStatusEl) {
        copyStatusEl.className = 'status-line is-error';
        copyStatusEl.textContent = tr('speed.copyFail', null, 'Copy failed — your browser blocked clipboard access.');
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

  function resetComparison() {
    state.slots = { wifi: null, usb: null };
    persist();
    renderSlots();
    renderCompare();
    if (copyStatusEl) {
      copyStatusEl.className = 'status-line';
      copyStatusEl.textContent = tr('speed.cleared', null, 'Saved results cleared.');
    }
    setSaveStatus('');
  }

  function selectSize(sizeMb) {
    if (state.running) return;
    if (SIZE_OPTIONS.indexOf(sizeMb) === -1) return;
    state.sizeMb = sizeMb;
    if (sizesEl) {
      var btns = sizesEl.querySelectorAll('.seg-btn');
      for (var i = 0; i < btns.length; i++) {
        btns[i].setAttribute('aria-pressed', btns[i].getAttribute('data-size-mb') === String(sizeMb) ? 'true' : 'false');
      }
    }
    if (!lastResult) setIdleMeta();
  }

  function init() {
    runBtn = $('tst-run');
    cancelBtn = $('tst-cancel');
    runMetaEl = $('tst-run-meta');
    sizesEl = $('tst-sizes');
    progressEl = $('tst-progress');
    progressTrack = $('tst-progress-track');
    progressFill = $('tst-progress-fill');
    progressText = $('tst-progress-text');
    phasePing = $('tst-phase-ping');
    phasePingValue = $('tst-phase-ping-value');
    phaseDownload = $('tst-phase-download');
    phaseDownloadValue = $('tst-phase-download-value');
    resultEl = $('tst-result');
    resultTimeEl = $('tst-result-time');
    resMbpsEl = $('tst-res-mbps');
    resPingEl = $('tst-res-ping');
    resJitterEl = $('tst-res-jitter');
    resDetailEl = $('tst-res-detail');
    saveWifiBtn = $('tst-save-wifi');
    saveUsbBtn = $('tst-save-usb');
    saveStatusEl = $('tst-save-status');
    slotStatusEl = $('tst-slot-status');
    deviceEl = $('tst-device');
    compareEl = $('tst-compare');
    compareBadge = $('tst-compare-badge');
    compareVerdict = $('tst-compare-verdict');
    cmpGridEl = $('tst-cmp-grid');
    compareMetaEl = $('tst-compare-meta');
    copyBtn = $('tst-copy');
    copyStatusEl = $('tst-copy-status');
    resetBtn = $('tst-compare-reset');
    promoEl = $('tst-promo');

    loadState();

    if (runBtn) runBtn.addEventListener('click', runTest);
    if (cancelBtn) cancelBtn.addEventListener('click', cancelTest);
    if (saveWifiBtn) saveWifiBtn.addEventListener('click', function () { saveSlot('wifi'); });
    if (saveUsbBtn) saveUsbBtn.addEventListener('click', function () { saveSlot('usb'); });
    if (copyBtn) copyBtn.addEventListener('click', copyComparison);
    if (resetBtn) resetBtn.addEventListener('click', resetComparison);
    if (sizesEl) {
      sizesEl.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('.seg-btn') : null;
        if (!btn) return;
        selectSize(Number(btn.getAttribute('data-size-mb')));
      });
    }

    renderDevice();
    resetPhases();
    setIdleMeta();
    renderResult();
    renderSlots();
    renderCompare();
    document.addEventListener('fluxlabs:langchange', function () {
      renderDevice();
      if (!state.running) {
        if (lastResult) renderResult(); else setIdleMeta();
      }
      renderSlots();
      renderCompare();
      if (runBtn && !state.running) runBtn.textContent = lastResult ? tr('speed.runAgain', null, 'Run test again') : tr('speed.start', null, 'Start speed test');
    });
  }

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
