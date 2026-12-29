/* ==========================================================================
   Screen Mirroring Fit & Bitrate Planner (tools/mirroring-calculator/mirroring-calculator.js)

   Pure Web APIs only — no external libraries, no network requests:
   - window.screen / devicePixelRatio / innerWidth×innerHeight / colorDepth
   - requestAnimationFrame sampling (120 frames) to estimate the display Hz
   - CSS preview of the PC display with the device video rectangle inside it

   Defaults follow the scrcpy docs (text reference only, no code copied):
   - video bit rate default 8 Mbps, audio bit rate default 128 kbps
   - --max-size limits both width and height; the other side keeps the aspect
     ratio (1920x1080 with --max-size=1024 -> 1024x576); dimensions are rounded
     to the encoder alignment (this planner uses 8 px)
   - the default render fit is "letterbox" (--render-fit=letterbox)

   Free-tool page rule (2026-12-28): the Mirror recommendation line only says
   the app is free to try — no pricing or Pro details live on this page.

   Pure helpers are exported on globalThis.FluxMirrorPlanner for unit tests
   (V8 via py_mini_racer). UI code is skipped when there is no document.
   ========================================================================== */

(function (global) {
  'use strict';

  function tr(key, vars, fallback) {
    var I = global.FluxI18n;
    return (I && typeof I.t === 'function') ? I.t(key, vars, fallback) : (fallback !== undefined ? fallback : key);
  }

  var DEFAULTS = {
    videoMbps: 8,
    audioKbps: 128,
    alignment: 8,
    minBitrate: 1,
    maxBitrate: 24
  };

  /* Bitrate guides are rules of thumb from scrcpy / community guides, shown
     as a range check next to the bitrate input. */
  var CONN_GUIDE = {
    usb: { key: 'usb', label: 'USB cable', min: 8, max: 16 },
    wifi: { key: 'wifi', label: 'Wi-Fi (wireless)', min: 2, max: 8 }
  };

  /* Presets keep the device's natural orientation:
     phones / tablets portrait (w < h), Android TV landscape. */
  var PRESETS = [
    { id: 'phone-1080p', name: '1080p phone (16:9)', group: 'Phone', w: 1080, h: 1920 },
    { id: 'galaxy-a54', name: 'Galaxy A54 / A55 (19.5:9)', group: 'Phone', w: 1080, h: 2340 },
    { id: 'pixel-8', name: 'Pixel 8 / 8 Pro (20:9)', group: 'Phone', w: 1080, h: 2400 },
    { id: 'phone-1440p', name: '1440p phone (20:9)', group: 'Phone', w: 1440, h: 3200 },
    { id: 'galaxy-s24-ultra', name: 'Galaxy S24 Ultra', group: 'Phone', w: 1440, h: 3120 },
    { id: 'tab-1200p', name: '1200p tablet (16:10)', group: 'Tablet', w: 1200, h: 1920 },
    { id: 'tab-s9', name: 'Galaxy Tab S9 (16:10)', group: 'Tablet', w: 1600, h: 2560 },
    { id: 'tv-720p', name: 'Android TV 720p', group: 'Android TV', w: 1280, h: 720 },
    { id: 'tv-1080p', name: 'Android TV 1080p', group: 'Android TV', w: 1920, h: 1080 },
    { id: 'tv-4k', name: 'Android TV 4K', group: 'Android TV', w: 3840, h: 2160 }
  ];

  var GROUPS = ['Phone', 'Tablet', 'Android TV'];

  var QUICK_MAX = [1024, 1280, 1440, 1920];

  var MIN_SIDE = 240;
  var MAX_SIDE = 7680;

  /* ------------------------------------------------------------- helpers */

  function toInt(value) {
    var n = Number(value);
    if (!isFinite(n)) return 0;
    return Math.round(n);
  }

  function clampInt(value, min, max, fallback) {
    var n = toInt(value);
    if (!n) return fallback;
    if (n < min) return min;
    if (n > max) return max;
    return n;
  }

  function alignFloor(n, a) {
    a = a || DEFAULTS.alignment;
    var v = toInt(n);
    if (!(v > 0)) return a;
    return Math.max(a, Math.floor(v / a) * a);
  }

  function alignRound(n, a) {
    a = a || DEFAULTS.alignment;
    var v = toInt(n);
    if (!(v > 0)) return a;
    return Math.max(a, Math.round(v / a) * a);
  }

  function gcd(a, b) {
    a = Math.abs(a); b = Math.abs(b);
    while (b) { var t = a % b; a = b; b = t; }
    return a;
  }

  function aspectLabel(w, h) {
    w = toInt(w); h = toInt(h);
    if (!(w > 0) || !(h > 0)) return '—';
    var g = gcd(w, h) || 1;
    return (w / g) + ':' + (h / g);
  }

  function presetById(id) {
    for (var i = 0; i < PRESETS.length; i++) {
      if (PRESETS[i].id === id) return PRESETS[i];
    }
    return null;
  }

  /* --max-size fit:
     If the longer side is above maxSize, limit it to the largest 8-multiple
     that does not exceed maxSize and scale the other side so the aspect ratio
     is kept (1920x1080 with 1024 -> 1024x576). Without a limit the native size
     is aligned down to a multiple of 8. */
  function limitSize(w, h, maxSize) {
    w = toInt(w); h = toInt(h);
    if (!(w > 0) || !(h > 0)) return null;
    var max = toInt(maxSize);
    if (max < 8) {
      return { w: alignFloor(w), h: alignFloor(h), limited: false, maxSize: 0 };
    }
    if (w > max || h > max) {
      var longSide = Math.max(w, h);
      var shortSide = Math.min(w, h);
      var longOut = alignFloor(max);
      var shortOut = alignRound(shortSide * (longOut / longSide));
      return {
        w: w >= h ? longOut : shortOut,
        h: w >= h ? shortOut : longOut,
        limited: true,
        maxSize: max
      };
    }
    return { w: alignFloor(w), h: alignFloor(h), limited: false, maxSize: max };
  }

  /* Recommended --max-size: 0 (native) when the device resolution already fits
     inside the PC display. Otherwise the largest 8-multiple --max-size whose
     video fits the PC display when scaled to fit. */
  function recommendMaxSize(pcW, pcH, devW, devH) {
    pcW = toInt(pcW); pcH = toInt(pcH); devW = toInt(devW); devH = toInt(devH);
    if (!(pcW > 0) || !(pcH > 0) || !(devW > 0) || !(devH > 0)) return 0;
    if (devW <= pcW && devH <= pcH) return 0;
    var scale = Math.min(pcW / devW, pcH / devH);
    var fitW = Math.floor(devW * scale);
    var fitH = Math.floor(devH * scale);
    return alignFloor(Math.max(fitW, fitH));
  }

  /* How the device video (contentW x contentH) sits inside the display
     (containerW x containerH):
       mode 'fit'  = keep aspect, letterbox / pillarbox (scrcpy default render fit)
       mode 'fill' = scale up to fill, crop the overflow */
  function fitContent(containerW, containerH, contentW, contentH, mode) {
    var W = toInt(containerW), H = toInt(containerH), cw = toInt(contentW), ch = toInt(contentH);
    if (!(W > 0) || !(H > 0) || !(cw > 0) || !(ch > 0)) return null;
    var m = mode === 'fill' ? 'fill' : 'fit';
    var scale = m === 'fill' ? Math.max(W / cw, H / ch) : Math.min(W / cw, H / ch);
    var drawW = cw * scale;
    var drawH = ch * scale;
    var x = (W - drawW) / 2;
    var y = (H - drawH) / 2;
    var letterboxPx = m === 'fit' ? Math.max(0, (H - drawH) / 2) : 0;
    var pillarboxPx = m === 'fit' ? Math.max(0, (W - drawW) / 2) : 0;
    var visibleW = Math.min(drawW, W);
    var visibleH = Math.min(drawH, H);
    var fillPct = (visibleW * visibleH) / (W * H) * 100;
    var cropPct = m === 'fill' ? Math.max(0, (1 - (W * H) / (drawW * drawH)) * 100) : 0;
    return {
      mode: m,
      containerW: W,
      containerH: H,
      contentW: cw,
      contentH: ch,
      scale: scale,
      drawW: drawW,
      drawH: drawH,
      x: x,
      y: y,
      letterboxPx: letterboxPx,
      letterboxPct: letterboxPx / H * 100,
      pillarboxPx: pillarboxPx,
      pillarboxPct: pillarboxPx / W * 100,
      fillPct: fillPct,
      cropPct: cropPct,
      aspect: cw / ch
    };
  }

  function fitVerdict(fit) {
    if (!fit) return '';
    var W = fit.containerW, H = fit.containerH;
    if (fit.mode === 'fill') {
      return tr('mrp.fitFillVerdict', { w: W, h: H, pct: Math.round(fit.cropPct * 10) / 10 }, 'Fill mode scales the video to fill ' + W + '×' + H + ' and crops ' +
        (Math.round(fit.cropPct * 10) / 10) + '% of the picture.');
    }
    if (fit.letterboxPx < 0.5 && fit.pillarboxPx < 0.5) {
      return tr('mrp.fitExactVerdict', { w: W, h: H }, 'Exact aspect match — the video fills the whole ' + W + '×' + H + ' display.');
    }
    if (fit.pillarboxPx >= fit.letterboxPx) {
      return tr('mrp.fitPillarVerdict', { px: Math.round(fit.pillarboxPx), pct: Math.round(fit.pillarboxPct * 10) / 10 }, 'Pillarbox: ' + Math.round(fit.pillarboxPx) + ' px bars on the left and right (' +
        (Math.round(fit.pillarboxPct * 10) / 10) + '% of the width each).');
    }
    return tr('mrp.fitLetterVerdict', { px: Math.round(fit.letterboxPx), pct: Math.round(fit.letterboxPct * 10) / 10 }, 'Letterbox: ' + Math.round(fit.letterboxPx) + ' px bars on the top and bottom (' +
      (Math.round(fit.letterboxPct * 10) / 10) + '% of the height each).');
  }

  /* Data use: video (Mbps) + audio (kbps, 0 when audio is off) -> GB/h, MB/min */
  function dataUsage(videoMbps, audioKbps) {
    var v = Number(videoMbps);
    if (!isFinite(v) || v < 0) v = 0;
    var a = Number(audioKbps);
    if (!isFinite(a) || a < 0) a = 0;
    var totalMbps = v + a / 1000;
    return {
      totalMbps: totalMbps,
      mbPerHour: totalMbps * 3600 / 8,
      gbPerHour: totalMbps * 3600 / 8 / 1000,
      mbPerMinute: totalMbps * 60 / 8,
      gbPer30Min: totalMbps * 1800 / 8 / 1000
    };
  }

  function formatGB(g) {
    var n = Number(g);
    if (!isFinite(n) || n < 0) return '—';
    return n.toFixed(2) + ' GB';
  }

  function formatMB(m) {
    var n = Number(m);
    if (!isFinite(n) || n < 0) return '—';
    return (Math.round(n * 10) / 10).toFixed(1) + ' MB';
  }

  function formatScale(scale) {
    var n = Number(scale);
    if (!isFinite(n) || n <= 0) return '—';
    var pct = n * 100;
    if (Math.abs(pct - Math.round(pct)) < 0.05) return Math.round(pct) + '%';
    return (Math.round(pct * 10) / 10) + '%';
  }

  function bitrateGuide(conn, videoMbps) {
    var key = conn === 'wifi' ? 'wifi' : 'usb';
    var g = CONN_GUIDE[key];
    var v = Number(videoMbps);
    if (!isFinite(v)) v = 0;
    var status = v < g.min ? 'below' : (v > g.max ? 'above' : 'within');
    return { conn: key, label: g.label, min: g.min, max: g.max, status: status };
  }

  function trimNum(n) {
    var v = Math.round(Number(n) * 100) / 100;
    if (!isFinite(v)) v = DEFAULTS.videoMbps;
    return String(v);
  }

  function buildCommand(opts) {
    opts = opts || {};
    var max = toInt(opts.maxSize);
    var video = Number(opts.videoMbps);
    if (!isFinite(video) || video <= 0) video = DEFAULTS.videoMbps;
    var audioOn = opts.audio !== false;
    var audioKbps = toInt(opts.audioKbps);
    if (!(audioKbps > 0)) audioKbps = DEFAULTS.audioKbps;
    var parts = ['scrcpy'];
    if (max >= 8) parts.push('--max-size=' + max);
    parts.push('--video-bit-rate=' + trimNum(video) + 'M');
    if (audioOn) parts.push('--audio-bit-rate=' + audioKbps + 'K');
    else parts.push('--no-audio');
    return parts.join(' ');
  }

  function buildReport(info) {
    info = info || {};
    var fit = info.fit || {};
    var audioOn = info.audio !== false;
    var audioKbps = toInt(info.audioKbps) || DEFAULTS.audioKbps;
    var usage = info.usage || dataUsage(info.videoMbps, audioOn ? audioKbps : 0);
    var lines = [];
    lines.push('Screen Mirroring Fit & Bitrate Planner — GetFluxLabs Tools');
    lines.push('https://getfluxlabs.com/tools/mirroring-calculator/');
    lines.push('PC display: ' + info.pcW + '×' + info.pcH + (info.hz ? ' · ~' + info.hz + ' Hz' : ''));
    lines.push('Device: ' + (info.deviceName || 'Custom') + ' — ' + info.devW + '×' + info.devH);
    lines.push('Video size: ' + info.videoW + '×' + info.videoH +
      (info.maxSize > 0 ? ' (--max-size=' + info.maxSize + ')' : ' (native, no --max-size)'));
    lines.push('Fit (' + (info.mode === 'fill' ? 'fill / crop edges' : 'letterbox, default') + '): ' + fitVerdict(fit));
    lines.push('Bitrate: ' + trimNum(info.videoMbps) + ' Mbps video' +
      (audioOn ? ' + ' + audioKbps + ' kbps audio' : ', no audio') +
      ' → ' + formatGB(usage.gbPerHour) + '/h · ' + formatMB(usage.mbPerMinute) + '/min');
    lines.push('Command: ' + buildCommand({ maxSize: info.maxSize, videoMbps: info.videoMbps, audioKbps: audioKbps, audio: audioOn }));
    return lines.join('\n');
  }

  /* Refresh rate from requestAnimationFrame deltas (ms): median interval,
     snapped to a common refresh rate when it is within 4%. */
  function estimateHz(deltas) {
    if (!deltas || !deltas.length) return 0;
    var arr = [];
    for (var i = 0; i < deltas.length; i++) {
      var d = Number(deltas[i]);
      if (isFinite(d) && d >= 2 && d <= 100) arr.push(d);
    }
    if (!arr.length) return 0;
    arr.sort(function (a, b) { return a - b; });
    var med = arr[Math.floor(arr.length / 2)];
    if (!(med > 0)) return 0;
    var hz = 1000 / med;
    var common = [24, 30, 48, 50, 60, 72, 90, 100, 120, 144, 165, 240, 360];
    for (var j = 0; j < common.length; j++) {
      if (Math.abs(hz - common[j]) / common[j] < 0.04) return common[j];
    }
    return Math.round(hz);
  }

  function screenSummary(info) {
    info = info || {};
    return {
      screen: info.cssW + ' × ' + info.cssH,
      physical: info.physW + ' × ' + info.physH,
      dpr: (Math.round((info.dpr || 1) * 100) / 100) + '×',
      window: info.innerW + ' × ' + info.innerH,
      colorDepth: info.colorDepth + '-bit',
      orientation: info.orientation === 'portrait' ? 'Portrait' : 'Landscape'
    };
  }

  global.FluxMirrorPlanner = {
    DEFAULTS: DEFAULTS,
    CONN_GUIDE: CONN_GUIDE,
    PRESETS: PRESETS,
    GROUPS: GROUPS,
    QUICK_MAX: QUICK_MAX,
    MIN_SIDE: MIN_SIDE,
    MAX_SIDE: MAX_SIDE,
    clampInt: clampInt,
    alignFloor: alignFloor,
    alignRound: alignRound,
    aspectLabel: aspectLabel,
    presetById: presetById,
    limitSize: limitSize,
    recommendMaxSize: recommendMaxSize,
    fitContent: fitContent,
    fitVerdict: fitVerdict,
    dataUsage: dataUsage,
    formatGB: formatGB,
    formatMB: formatMB,
    formatScale: formatScale,
    bitrateGuide: bitrateGuide,
    buildCommand: buildCommand,
    buildReport: buildReport,
    estimateHz: estimateHz,
    screenSummary: screenSummary
  };

  /* ======================================================================
     UI (browser only — unit tests stop here)
     ====================================================================== */

  var doc = global.document || null;
  if (!doc) return;

  var STORAGE_KEY = 'fluxlabs_mirror_planner_v1';
  var HZ_FRAMES = 120;

  var state = {
    pcW: 1280,
    pcH: 800,
    detected: null,
    pcManual: false,
    hz: null,
    devW: 1080,
    devH: 2400,
    presetId: 'pixel-8',
    maxMode: 'rec',          // 'rec' | 0 (native) | number (explicit --max-size)
    conn: 'usb',
    videoMbps: DEFAULTS.videoMbps,
    audio: true,
    mode: 'fit'
  };
  var hzBusy = false;

  var els = {};

  function $(id) { return doc.getElementById(id); }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ----------------------------------------------------------- detection */

  function readScreenInfo() {
    var scr = global.screen || {};
    var dpr = Number(global.devicePixelRatio) || 1;
    var cssW = Number(scr.width) || Number(global.innerWidth) || 1280;
    var cssH = Number(scr.height) || Number(global.innerHeight) || 800;
    return {
      cssW: cssW,
      cssH: cssH,
      dpr: dpr,
      physW: Math.round(cssW * dpr),
      physH: Math.round(cssH * dpr),
      innerW: Number(global.innerWidth) || cssW,
      innerH: Number(global.innerHeight) || cssH,
      colorDepth: Number(scr.colorDepth) || 24,
      orientation: cssW >= cssH ? 'landscape' : 'portrait'
    };
  }

  function applyDetected(info) {
    state.detected = info;
    if (!state.pcManual) {
      state.pcW = info.physW;
      state.pcH = info.physH;
    }
  }

  function detectRefreshRate(done) {
    if (typeof global.requestAnimationFrame !== 'function') { done(0); return; }
    var deltas = [];
    var last = null;
    var count = 0;
    function step(now) {
      if (last !== null) deltas.push(now - last);
      last = now;
      count++;
      if (count < HZ_FRAMES) {
        global.requestAnimationFrame(step);
      } else {
        // drop the first two intervals (startup jitter)
        done(estimateHz(deltas.slice(2)));
      }
    }
    global.requestAnimationFrame(step);
  }

  /* -------------------------------------------------------------- storage */

  function loadStored() {
    try {
      var raw = global.localStorage ? global.localStorage.getItem(STORAGE_KEY) : null;
      if (!raw) return;
      var data = JSON.parse(raw);
      if (!data || typeof data !== 'object') return;
      if (Number(data.devW) > 0 && Number(data.devH) > 0) {
        state.devW = clampInt(data.devW, MIN_SIDE, MAX_SIDE, state.devW);
        state.devH = clampInt(data.devH, MIN_SIDE, MAX_SIDE, state.devH);
      }
      if (typeof data.presetId === 'string' && presetById(data.presetId)) state.presetId = data.presetId;
      if (data.maxMode === 'rec' || data.maxMode === 0 || Number(data.maxMode) > 0) {
        state.maxMode = data.maxMode === 'rec' ? 'rec' : clampInt(data.maxMode, 0, MAX_SIDE, 0);
      }
      if (data.conn === 'usb' || data.conn === 'wifi') state.conn = data.conn;
      if (Number(data.videoMbps) > 0) state.videoMbps = clampBitrate(data.videoMbps);
      if (typeof data.audio === 'boolean') state.audio = data.audio;
      if (data.mode === 'fill' || data.mode === 'fit') state.mode = data.mode;
    } catch (e) { /* storage may be unavailable — defaults still work */ }
  }

  function saveStored() {
    try {
      if (!global.localStorage) return;
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        version: 1,
        devW: state.devW, devH: state.devH, presetId: state.presetId,
        maxMode: state.maxMode, conn: state.conn, videoMbps: state.videoMbps,
        audio: state.audio, mode: state.mode
      }));
    } catch (e) { /* ignore */ }
  }

  function clampBitrate(value) {
    var n = Number(value);
    if (!isFinite(n) || n <= 0) return DEFAULTS.videoMbps;
    n = Math.round(n * 2) / 2;
    if (n < DEFAULTS.minBitrate) n = DEFAULTS.minBitrate;
    if (n > DEFAULTS.maxBitrate) n = DEFAULTS.maxBitrate;
    return n;
  }

  /* ----------------------------------------------------------- computing */

  function compute() {
    var rec = recommendMaxSize(state.pcW, state.pcH, state.devW, state.devH);
    var maxSize = state.maxMode === 'rec' ? rec : toInt(state.maxMode);
    var size = limitSize(state.devW, state.devH, maxSize);
    if (!size) size = { w: state.devW, h: state.devH, limited: false, maxSize: 0 };
    var fit = fitContent(state.pcW, state.pcH, size.w, size.h, state.mode) || {
      mode: 'fit', containerW: state.pcW, containerH: state.pcH, contentW: size.w, contentH: size.h,
      scale: 1, drawW: size.w, drawH: size.h, x: 0, y: 0,
      letterboxPx: 0, letterboxPct: 0, pillarboxPx: 0, pillarboxPct: 0, fillPct: 100, cropPct: 0, aspect: 1
    };
    var audioKbps = state.audio ? DEFAULTS.audioKbps : 0;
    return {
      rec: rec,
      maxSize: maxSize,
      size: size,
      fit: fit,
      usage: dataUsage(state.videoMbps, audioKbps),
      guide: bitrateGuide(state.conn, state.videoMbps),
      cmd: buildCommand({ maxSize: maxSize, videoMbps: state.videoMbps, audioKbps: DEFAULTS.audioKbps, audio: state.audio }),
      audioKbps: audioKbps
    };
  }

  function presetName() {
    var p = state.presetId ? presetById(state.presetId) : null;
    if (!p) return tr('mrp.customName', null, 'Custom');
    var swapped = (p.w < p.h) !== (state.devW < state.devH);
    return tr('mrp.preset.' + p.id, null, p.name) + (swapped ? ' ' + tr('mrp.rotated', null, '(rotated)') : '');
  }

  /* ----------------------------------------------------------- rendering */

  function setPressed(container, selector, activeTest) {
    if (!container) return;
    var btns = container.querySelectorAll(selector);
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-pressed', activeTest(btns[i]) ? 'true' : 'false');
    }
  }

  function groupLabel(group) {
    if (group === 'Phone') return tr('mrp.groupPhone', null, group);
    if (group === 'Tablet') return tr('mrp.groupTablet', null, group);
    return tr('mrp.groupTv', null, group);
  }

  function renderPcChips(m) {
    if (!els.pcChips || !state.detected) return;
    var s = screenSummary(state.detected);
    var hzText = state.hz ? '~' + state.hz + ' Hz' : (hzBusy ? tr('mrp.hzMeasuring', null, 'measuring…') : tr('mrp.hzNotMeasured', null, 'not measured'));
    var items = [
      [tr('mrp.chipScreen', null, 'Screen'), s.screen + ' px'],
      [tr('mrp.chipPixelRatio', null, 'Pixel ratio'), s.dpr],
      [tr('mrp.chipPhysical', null, 'Physical'), s.physical + ' px'],
      [tr('mrp.chipWindow', null, 'Window'), s.window],
      [tr('mrp.chipColorDepth', null, 'Color depth'), s.colorDepth],
      [tr('mrp.chipOrientation', null, 'Orientation'), s.orientation === 'Portrait' ? tr('mrp.portrait', null, 'Portrait') : tr('mrp.landscape', null, 'Landscape')],
      [tr('mrp.chipRefresh', null, 'Refresh rate'), hzText]
    ];
    var html = '';
    for (var i = 0; i < items.length; i++) {
      html += '<span class="mrp-tag"><span class="mrp-tag-label">' + esc(items[i][0]) + '</span> ' + esc(items[i][1]) + '</span>';
    }
    els.pcChips.innerHTML = html;
  }

  function renderPresets() {
    if (!els.presets) return;
    if (!els.presets.getAttribute('data-built')) {
      var html = '';
      for (var g = 0; g < GROUPS.length; g++) {
        html += '<div class="mrp-preset-group"><span class="mrp-preset-label">' + esc(groupLabel(GROUPS[g])) + '</span><div class="mrp-chips">';
        for (var i = 0; i < PRESETS.length; i++) {
          var p = PRESETS[i];
          if (p.group !== GROUPS[g]) continue;
          html += '<button type="button" class="chip mrp-preset" data-preset="' + esc(p.id) + '" aria-pressed="false">' +
            esc(tr('mrp.preset.' + p.id, null, p.name)) + ' <span class="mrp-preset-dim">' + p.w + '×' + p.h + '</span></button>';
        }
        html += '</div></div>';
      }
      els.presets.innerHTML = html;
      els.presets.setAttribute('data-built', '1');
    }
    setPressed(els.presets, '.mrp-preset', function (btn) {
      return btn.getAttribute('data-preset') === state.presetId;
    });
  }

  function render() {
    var m = compute();
    var size = m.size;
    var fit = m.fit;
    var maxSize = m.maxSize;

    renderPcChips(m);

    if (els.pcW && doc.activeElement !== els.pcW) els.pcW.value = String(state.pcW);
    if (els.pcH && doc.activeElement !== els.pcH) els.pcH.value = String(state.pcH);
    if (els.pcStatus) {
      els.pcStatus.textContent = state.pcManual
        ? tr('mrp.pcManual', { w: state.pcW, h: state.pcH }, 'Manual display override — using ' + state.pcW + ' × ' + state.pcH + ' px.')
        : tr('mrp.pcAuto', { w: state.pcW, h: state.pcH }, 'Auto-detected from this browser — ' + state.pcW + ' × ' + state.pcH + ' px.');
    }

    renderPresets();

    if (els.devW && doc.activeElement !== els.devW) els.devW.value = String(state.devW);
    if (els.devH && doc.activeElement !== els.devH) els.devH.value = String(state.devH);
    setPressed(els.orient, '.seg-btn', function (btn) {
      var want = btn.getAttribute('data-orient');
      var isPortrait = state.devH > state.devW;
      var isLandscape = state.devW > state.devH;
      if (want === 'portrait') return isPortrait || (!isPortrait && !isLandscape);
      return isLandscape;
    });
    if (els.devNote) {
      els.devNote.textContent = aspectLabel(state.devW, state.devH) + ' (' +
        (state.devW / state.devH).toFixed(3) + ') · ' + state.devW + ' × ' + state.devH + ' px';
    }

    // --max-size chips
    if (els.maxRec) {
      var recVal = m.rec > 0 ? m.rec : tr('mrp.nativeShort', null, 'native');
      els.maxRec.textContent = tr('mrp.maxRec', { n: recVal }, 'Recommended: ' + recVal);
    }
    setPressed(els.maxChips, 'button[data-max]', function (btn) {
      var v = btn.getAttribute('data-max');
      if (v === 'rec') return state.maxMode === 'rec';
      return state.maxMode !== 'rec' && toInt(state.maxMode) === toInt(v);
    });
    if (els.maxCustom && doc.activeElement !== els.maxCustom) {
      els.maxCustom.value = state.maxMode === 'rec' ? '' : String(toInt(state.maxMode));
    }
    if (els.videoSize) {
      els.videoSize.textContent = size.w + ' × ' + size.h + ' px';
    }
    if (els.videoNote) {
      var rawAligned = limitSize(state.devW, state.devH, 0);
      if (size.limited) {
        var pct = Math.round(size.w / state.devW * 100);
        els.videoNote.textContent = tr('mrp.videoNoteLimited', { w: state.devW, h: state.devH, pct: pct }, 'From ' + state.devW + ' × ' + state.devH + ' · scaled to ' + pct +
          '% · rounded to multiples of 8 px (scrcpy alignment).');
      } else if (rawAligned && (rawAligned.w !== state.devW || rawAligned.h !== state.devH)) {
        els.videoNote.textContent = tr('mrp.videoNoteAligned', { w: state.devW, h: state.devH, w2: size.w, h2: size.h }, 'Native ' + state.devW + ' × ' + state.devH +
          ' → ' + size.w + ' × ' + size.h + ' after 8-px alignment.');
      } else {
        els.videoNote.textContent = tr('mrp.videoNoteNative', { w: state.devW, h: state.devH }, 'Native ' + state.devW + ' × ' + state.devH + ' — no --max-size needed.');
      }
    }

    // connection + bitrate
    setPressed(els.conn, '.seg-btn', function (btn) {
      return btn.getAttribute('data-conn') === state.conn;
    });
    if (els.bitrateRange && doc.activeElement !== els.bitrateRange) els.bitrateRange.value = String(state.videoMbps);
    if (els.bitrate && doc.activeElement !== els.bitrate) els.bitrate.value = String(state.videoMbps);
    if (els.bitrateGuide) {
      var g = m.guide;
      var gLabel = g.conn === 'wifi' ? tr('mrp.connWifi', null, g.label) : tr('mrp.connUsb', null, g.label);
      var rangeText = tr('mrp.guideRange', { label: gLabel, min: g.min, max: g.max }, gLabel + ' guide: ' + g.min + '–' + g.max + ' Mbps — ');
      var statusText;
      if (g.status === 'within') statusText = tr('mrp.guideWithin', { v: state.videoMbps }, state.videoMbps + ' Mbps is inside the range.');
      else if (g.status === 'above') statusText = tr('mrp.guideAbove', { v: state.videoMbps, max: g.max }, state.videoMbps + ' Mbps is above the guide; drop to ' + g.max + ' Mbps or lower if frames lag.');
      else statusText = tr('mrp.guideBelow', { v: state.videoMbps, min: g.min }, state.videoMbps + ' Mbps is below the guide; ' + g.min + ' Mbps or more looks sharper.');
      els.bitrateGuide.textContent = rangeText + statusText;
      els.bitrateGuide.className = 'panel-note mrp-guide' + (g.status === 'within' ? '' : ' is-warn');
    }
    if (els.audio) els.audio.setAttribute('aria-pressed', state.audio ? 'true' : 'false');
    if (els.dataHour) els.dataHour.textContent = formatGB(m.usage.gbPerHour) + '/h';
    if (els.dataMin) els.dataMin.textContent = formatMB(m.usage.mbPerMinute) + '/min';
    if (els.dataNote) {
      var audioPart = state.audio ? tr('mrp.audioPart', { kbps: DEFAULTS.audioKbps }, ' + ' + DEFAULTS.audioKbps + ' kbps audio') : tr('mrp.noAudioPart', null, ', no audio');
      els.dataNote.textContent = tr('mrp.dataTotal', { total: m.usage.totalMbps.toFixed(2), video: state.videoMbps, rest: audioPart }, 'Total stream: ' + m.usage.totalMbps.toFixed(2) + ' Mbps (' +
        state.videoMbps + ' Mbps video' + audioPart + ').');
    }

    // fit preview
    setPressed(els.modeSeg, '.seg-btn', function (btn) {
      return btn.getAttribute('data-mode') === state.mode;
    });
    if (els.stageWrap) els.stageWrap.style.setProperty('--ar', (state.pcW / state.pcH).toFixed(4));
    if (els.content) {
      var W = state.pcW, H = state.pcH;
      els.content.style.left = (fit.x / W * 100).toFixed(3) + '%';
      els.content.style.top = (fit.y / H * 100).toFixed(3) + '%';
      els.content.style.width = (fit.drawW / W * 100).toFixed(3) + '%';
      els.content.style.height = (fit.drawH / H * 100).toFixed(3) + '%';
    }
    if (els.contentLabel) els.contentLabel.textContent = size.w + '×' + size.h;
    if (els.fitVerdict) els.fitVerdict.textContent = fitVerdict(fit);
    if (els.mLetterbox) els.mLetterbox.textContent = Math.round(fit.letterboxPx) + ' px';
    if (els.mLetterboxSub) els.mLetterboxSub.textContent = tr('mrp.subHeightPct', { pct: fit.letterboxPct.toFixed(1) }, fit.letterboxPct.toFixed(1) + '% of height · each');
    if (els.mPillarbox) els.mPillarbox.textContent = Math.round(fit.pillarboxPx) + ' px';
    if (els.mPillarboxSub) els.mPillarboxSub.textContent = tr('mrp.subWidthPct', { pct: fit.pillarboxPct.toFixed(1) }, fit.pillarboxPct.toFixed(1) + '% of width · each');
    if (els.mFill) els.mFill.textContent = fit.fillPct.toFixed(1) + '%';
    if (els.mFillSub) {
      els.mFillSub.textContent = state.mode === 'fill'
        ? tr('mrp.fillSubCrop', { pct: fit.cropPct.toFixed(1) }, fit.cropPct.toFixed(1) + '% of the video cropped')
        : tr('mrp.fillSubDisplay', { w: state.pcW, h: state.pcH }, 'of the ' + state.pcW + '×' + state.pcH + ' display');
    }
    if (els.mScale) els.mScale.textContent = formatScale(fit.scale);
    if (els.mScaleSub) {
      els.mScaleSub.textContent = size.w + '×' + size.h + ' → ' + Math.round(fit.drawW) + '×' + Math.round(fit.drawH);
    }
    if (els.stageTarget) els.stageTarget.textContent = tr('mrp.stageTarget', { w: state.pcW, h: state.pcH }, 'Your PC display: ' + state.pcW + ' × ' + state.pcH + ' px');

    // command + report
    if (els.command) els.command.textContent = m.cmd;
    els.lastReport = buildReport({
      pcW: state.pcW, pcH: state.pcH, hz: state.hz,
      deviceName: presetName(), devW: state.devW, devH: state.devH,
      maxSize: maxSize, videoW: size.w, videoH: size.h,
      mode: state.mode, fit: fit,
      videoMbps: state.videoMbps, audio: state.audio, audioKbps: DEFAULTS.audioKbps, usage: m.usage
    });
  }

  /* ------------------------------------------------------------- actions */

  function setMaxMode(value) {
    if (value === 'rec') state.maxMode = 'rec';
    else state.maxMode = clampInt(value, 0, MAX_SIDE, 0);
    saveStored();
    render();
  }

  function applyPreset(id) {
    var p = presetById(id);
    if (!p) return;
    state.presetId = id;
    state.devW = p.w;
    state.devH = p.h;
    saveStored();
    render();
  }

  function setOrientation(orient) {
    var isPortrait = state.devH >= state.devW;
    if (orient === 'portrait' && !isPortrait) {
      var t = state.devW; state.devW = state.devH; state.devH = t;
    } else if (orient === 'landscape' && isPortrait) {
      var t2 = state.devW; state.devW = state.devH; state.devH = t2;
    }
    saveStored();
    render();
  }

  function copyText(text, done) {
    if (global.navigator && global.navigator.clipboard && typeof global.navigator.clipboard.writeText === 'function') {
      global.navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallbackCopy(text)); });
    } else {
      done(fallbackCopy(text));
    }
  }

  function fallbackCopy(text) {
    try {
      var ta = doc.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'readonly');
      ta.className = 'mrp-offscreen';
      doc.body.appendChild(ta);
      ta.select();
      var ok = doc.execCommand && doc.execCommand('copy');
      doc.body.removeChild(ta);
      return Boolean(ok);
    } catch (e) {
      return false;
    }
  }

  function onCopy() {
    var text = (els.lastReport || '') + '\n';
    copyText(text, function (ok) {
      if (els.copyStatus) {
        els.copyStatus.textContent = ok
          ? tr('mrp.copied', null, 'Copied the command and summary to your clipboard.')
          : tr('mrp.copyFail', null, 'Copy failed — select the command above and copy it manually.');
        els.copyStatus.className = 'status-line' + (ok ? ' is-ok' : ' is-warn');
      }
    });
  }

  function onDetectHz() {
    if (hzBusy) return;
    hzBusy = true;
    if (els.detectHzBtn) els.detectHzBtn.disabled = true;
    if (els.hzStatus) els.hzStatus.textContent = tr('mrp.hzMeasuringStatus', null, 'Measuring refresh rate with requestAnimationFrame (120 frames)…');
    render();
    detectRefreshRate(function (hz) {
      hzBusy = false;
      if (els.detectHzBtn) els.detectHzBtn.disabled = false;
      if (hz > 0) {
        state.hz = hz;
        if (els.hzStatus) els.hzStatus.textContent = tr('mrp.hzMeasured', { hz: hz }, 'Measured ≈ ' + hz + ' Hz over 120 animation frames.');
      } else {
        if (els.hzStatus) els.hzStatus.textContent = tr('mrp.hzFailed', null, 'Could not measure the refresh rate in this browser.');
      }
      render();
    });
  }

  function onRedetect() {
    state.pcManual = false;
    state.hz = null;
    applyDetected(readScreenInfo());
    if (els.hzStatus) els.hzStatus.textContent = '';
    saveStored();
    render();
  }

  function readPcInputs() {
    var w = clampInt(els.pcW.value, 320, MAX_SIDE, state.pcW);
    var h = clampInt(els.pcH.value, 240, MAX_SIDE, state.pcH);
    if (w !== state.pcW || h !== state.pcH) {
      state.pcW = w;
      state.pcH = h;
      state.pcManual = true;
      saveStored();
    }
    render();
  }

  function readDevInputs() {
    var w = clampInt(els.devW.value, MIN_SIDE, MAX_SIDE, state.devW);
    var h = clampInt(els.devH.value, MIN_SIDE, MAX_SIDE, state.devH);
    if (w !== state.devW || h !== state.devH) {
      state.devW = w;
      state.devH = h;
      state.presetId = '';
      saveStored();
    }
    render();
  }

  function init() {
    els.pcChips = $('mrp-pc-chips');
    els.pcW = $('mrp-pc-w');
    els.pcH = $('mrp-pc-h');
    els.pcStatus = $('mrp-pc-status');
    els.redetectBtn = $('mrp-redetect');
    els.detectHzBtn = $('mrp-detect-hz');
    els.hzStatus = $('mrp-hz-status');
    els.presets = $('mrp-presets');
    els.devW = $('mrp-dev-w');
    els.devH = $('mrp-dev-h');
    els.orient = $('mrp-orient');
    els.devNote = $('mrp-dev-note');
    els.maxChips = $('mrp-max-chips');
    els.maxRec = $('mrp-max-rec');
    els.maxCustom = $('mrp-max-custom');
    els.videoSize = $('mrp-video-size');
    els.videoNote = $('mrp-video-note');
    els.conn = $('mrp-conn');
    els.bitrateRange = $('mrp-bitrate-range');
    els.bitrate = $('mrp-bitrate');
    els.bitrateGuide = $('mrp-bitrate-guide');
    els.audio = $('mrp-audio');
    els.dataHour = $('mrp-data-hour');
    els.dataMin = $('mrp-data-min');
    els.dataNote = $('mrp-data-note');
    els.modeSeg = $('mrp-mode');
    els.stageWrap = $('mrp-stage-wrap');
    els.stageTarget = $('mrp-stage-target');
    els.content = $('mrp-content');
    els.contentLabel = $('mrp-content-label');
    els.fitVerdict = $('mrp-fit-verdict');
    els.mLetterbox = $('mrp-m-letterbox');
    els.mLetterboxSub = $('mrp-m-letterbox-sub');
    els.mPillarbox = $('mrp-m-pillarbox');
    els.mPillarboxSub = $('mrp-m-pillarbox-sub');
    els.mFill = $('mrp-m-fill');
    els.mFillSub = $('mrp-m-fill-sub');
    els.mScale = $('mrp-m-scale');
    els.mScaleSub = $('mrp-m-scale-sub');
    els.command = $('mrp-command');
    els.copyBtn = $('mrp-copy');
    els.copyStatus = $('mrp-copy-status');

    loadStored();
    applyDetected(readScreenInfo());

    if (els.pcW) {
      els.pcW.addEventListener('input', readPcInputs);
      els.pcW.addEventListener('change', function () { els.pcW.value = String(state.pcW); render(); });
    }
    if (els.pcH) {
      els.pcH.addEventListener('input', readPcInputs);
      els.pcH.addEventListener('change', function () { els.pcH.value = String(state.pcH); render(); });
    }
    if (els.redetectBtn) els.redetectBtn.addEventListener('click', onRedetect);
    if (els.detectHzBtn) els.detectHzBtn.addEventListener('click', onDetectHz);
    if (els.presets) {
      els.presets.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('.mrp-preset') : null;
        if (btn) applyPreset(btn.getAttribute('data-preset'));
      });
    }
    if (els.devW) {
      els.devW.addEventListener('input', readDevInputs);
      els.devW.addEventListener('change', function () { els.devW.value = String(state.devW); render(); });
    }
    if (els.devH) {
      els.devH.addEventListener('input', readDevInputs);
      els.devH.addEventListener('change', function () { els.devH.value = String(state.devH); render(); });
    }
    if (els.orient) {
      els.orient.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('.seg-btn') : null;
        if (btn) setOrientation(btn.getAttribute('data-orient'));
      });
    }
    if (els.maxChips) {
      els.maxChips.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('button[data-max]') : null;
        if (!btn) return;
        setMaxMode(btn.getAttribute('data-max'));
      });
    }
    if (els.maxCustom) {
      els.maxCustom.addEventListener('input', function () {
        var raw = String(els.maxCustom.value || '').trim();
        if (raw === '') { setMaxMode(0); return; }
        setMaxMode(raw);
      });
      els.maxCustom.addEventListener('change', function () {
        render();
      });
    }
    if (els.conn) {
      els.conn.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('.seg-btn') : null;
        if (!btn) return;
        state.conn = btn.getAttribute('data-conn') === 'wifi' ? 'wifi' : 'usb';
        saveStored();
        render();
      });
    }
    if (els.bitrateRange) {
      els.bitrateRange.addEventListener('input', function () {
        state.videoMbps = clampBitrate(els.bitrateRange.value);
        saveStored();
        render();
      });
    }
    if (els.bitrate) {
      els.bitrate.addEventListener('input', function () {
        if (String(els.bitrate.value || '').trim() === '') return;
        state.videoMbps = clampBitrate(els.bitrate.value);
        saveStored();
        render();
      });
      els.bitrate.addEventListener('change', function () {
        els.bitrate.value = String(state.videoMbps);
      });
    }
    if (els.audio) {
      els.audio.addEventListener('click', function () {
        state.audio = !state.audio;
        saveStored();
        render();
      });
    }
    if (els.modeSeg) {
      els.modeSeg.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('.seg-btn') : null;
        if (!btn) return;
        state.mode = btn.getAttribute('data-mode') === 'fill' ? 'fill' : 'fit';
        saveStored();
        render();
      });
    }
    if (els.copyBtn) els.copyBtn.addEventListener('click', onCopy);

    // dynamic Recommended chip label on the button inside the chip row
    var recBtn = $('mrp-max-rec');
    if (recBtn) els.maxRec = recBtn;

    document.addEventListener('fluxlabs:langchange', function () {
      if (els.presets) els.presets.removeAttribute('data-built');
      render();
    });

    render();
    refreshPromoCopy();
  }

  function refreshPromoCopy() {
    var promo = $('mrp-promo');
    if (!promo) return;
    if (typeof global.FluxUI !== 'undefined' && global.FluxUI.mountRecommendations) {
      global.FluxUI.mountRecommendations();
    }
  }

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
