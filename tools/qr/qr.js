/* ==========================================================================
   QR Generator (tools/qr/qr.js)
   Turns any URL or text into a QR code using the locally bundled
   qrcode-generator (tools/vendor/qrcode.js, MIT). Export to PNG (canvas) or
   SVG — everything runs in this tab, no upload, no CDN.
   Pure helpers are exported on globalThis.FluxQrCore for unit tests.
   ========================================================================== */

(function (global) {
  'use strict';

  function tr(key, vars, fallback) {
    var I = global.FluxI18n;
    return (I && typeof I.t === 'function') ? I.t(key, vars, fallback) : (fallback !== undefined ? fallback : key);
  }

  /* ----------------------------------------------------------- Pure core */

  var MARGIN = 4; // quiet zone in modules (QR spec)
  var MAX_BYTES = { L: 2953, M: 2331, Q: 1663, H: 1273 };
  var ECC_RECOVERY = { L: '7%', M: '15%', Q: '25%', H: '30%' };

  function ensureQrcode() {
    var lib = global.qrcode;
    if (lib && lib.stringToBytesFuncs && lib.stringToBytesFuncs['UTF-8']) {
      lib.stringToBytes = lib.stringToBytesFuncs['UTF-8'];
    }
    return lib;
  }

  function utf8Length(str) {
    var len = 0;
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      if (code < 0x80) len += 1;
      else if (code < 0x800) len += 2;
      else if (code >= 0xD800 && code <= 0xDBFF && i + 1 < str.length) {
        var next = str.charCodeAt(i + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) { len += 4; i++; } else len += 3;
      } else len += 3;
    }
    return len;
  }

  function normalizeEcc(ecc) {
    var level = String(ecc || 'M').toUpperCase();
    return /^[LMQH]$/.test(level) ? level : 'M';
  }

  function encode(text, ecc) {
    var level = normalizeEcc(ecc);
    if (typeof text !== 'string' || text.length === 0) {
      return { ok: false, error: 'empty', message: tr('qr.errEmpty', null, 'Type a URL or some text to generate a QR code.') };
    }
    var qrcode = ensureQrcode();
    if (typeof qrcode !== 'function') {
      return { ok: false, error: 'missing-lib', message: 'The QR engine did not load. Reload the page and try again.' };
    }
    var bytes = utf8Length(text);
    if (bytes > MAX_BYTES[level]) {
      return {
        ok: false,
        error: 'too-long',
        message: tr('qr.errTooLong', { level: level, bytes: bytes, max: MAX_BYTES[level] }, 'Too long for a QR code at level ' + level + ': ' + bytes + ' bytes (max ' + MAX_BYTES[level] + '). Shorten the text or choose a lower error-correction level.')
      };
    }
    var qr;
    try {
      qr = qrcode(0, level); // typeNumber 0 = pick the smallest version that fits
      qr.addData(text);
      qr.make();
    } catch (err) {
      var msg = (err && err.message) ? err.message : String(err);
      if (/overflow/i.test(msg)) {
        return { ok: false, error: 'too-long', message: 'That text is too long for a QR code at level ' + level + '. Shorten it or choose a lower error-correction level.' };
      }
      return { ok: false, error: 'encode', message: 'Could not generate a QR code for that text.' };
    }
    var count = qr.getModuleCount();
    var modules = [];
    for (var r = 0; r < count; r++) {
      var row = [];
      for (var c = 0; c < count; c++) row.push(Boolean(qr.isDark(r, c)));
      modules.push(row);
    }
    return {
      ok: true,
      size: count,
      version: (count - 17) / 4,
      ecc: level,
      bytes: bytes,
      modules: modules
    };
  }

  function sanitizeColor(value, fallback) {
    var v = String(value || '').trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(v)) return v;
    if (/^#[0-9a-f]{3}$/.test(v)) {
      return '#' + v.charAt(1) + v.charAt(1) + v.charAt(2) + v.charAt(2) + v.charAt(3) + v.charAt(3);
    }
    return fallback;
  }

  function hexToRgb(hex) {
    var h = sanitizeColor(hex, '#000000');
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  }

  function relativeLuminance(hex) {
    var rgb = hexToRgb(hex);
    var lin = rgb.map(function (v) {
      var s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  }

  function contrastRatio(hexA, hexB) {
    var la = relativeLuminance(hexA);
    var lb = relativeLuminance(hexB);
    var light = Math.max(la, lb);
    var dark = Math.min(la, lb);
    return (light + 0.05) / (dark + 0.05);
  }

  /* Build a crisp, scalable SVG string from an encode() result. */
  function buildSvg(encoded, options) {
    var opts = options || {};
    var fg = sanitizeColor(opts.fg, '#000000');
    var bg = sanitizeColor(opts.bg, '#ffffff');
    var px = Math.max(64, Math.min(4096, parseInt(opts.sizePx, 10) || 512));
    var margin = MARGIN;
    var total = encoded.size + margin * 2;
    var parts = [];
    for (var r = 0; r < encoded.size; r++) {
      var c = 0;
      while (c < encoded.size) {
        if (!encoded.modules[r][c]) { c++; continue; }
        var run = 1;
        while (c + run < encoded.size && encoded.modules[r][c + run]) run++;
        parts.push('M' + (c + margin) + ' ' + (r + margin) + 'h' + run + 'v1h-' + run + 'z');
        c += run;
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + ' ' + total + '" width="' + px + '" height="' + px +
      '" shape-rendering="crispEdges" role="img" aria-label="QR code">' +
      '<rect width="' + total + '" height="' + total + '" fill="' + bg + '"/>' +
      '<path d="' + parts.join('') + '" fill="' + fg + '"/>' +
      '</svg>';
  }

  /* Module geometry for PNG export: integer pixel size, centred. */
  function pngGeometry(size, moduleCount, margin) {
    var m = typeof margin === 'number' ? margin : MARGIN;
    var total = moduleCount + m * 2;
    var cell = Math.max(1, Math.floor(size / total));
    var drawn = cell * total;
    var origin = Math.floor((size - drawn) / 2);
    return { cell: cell, origin: origin, drawn: drawn, total: total };
  }

  global.FluxQrCore = {
    MARGIN: MARGIN,
    ECC_RECOVERY: ECC_RECOVERY,
    MAX_BYTES: MAX_BYTES,
    encode: encode,
    buildSvg: buildSvg,
    pngGeometry: pngGeometry,
    utf8Length: utf8Length,
    sanitizeColor: sanitizeColor,
    contrastRatio: contrastRatio
  };

  if (typeof document === 'undefined') return;

  /* ---------------------------------------------------------------- UI */

  var core = global.FluxQrCore;
  var current = null; // last successful encode
  var debounceTimer = null;

  var textEl, eccButtons, eccNoteEl, sizeSelect, fgInput, bgInput, canvasEl, placeholderEl,
      metaEl, statusEl, downloadPngBtn, downloadSvgBtn, swapBtn, resetColorsBtn;

  function $(id) { return document.getElementById(id); }

  function currentEcc() {
    for (var i = 0; i < eccButtons.length; i++) {
      if (eccButtons[i].getAttribute('aria-pressed') === 'true') return eccButtons[i].getAttribute('data-ecc');
    }
    return 'M';
  }

  function currentColors() {
    return {
      fg: core.sanitizeColor(fgInput.value, '#000000'),
      bg: core.sanitizeColor(bgInput.value, '#ffffff')
    };
  }

  function setStatus(text, kind) {
    statusEl.textContent = text || '';
    statusEl.className = 'status-line' + (kind ? ' is-' + kind : '');
  }

  function setDownloadsEnabled(enabled) {
    downloadPngBtn.disabled = !enabled;
    downloadSvgBtn.disabled = !enabled;
  }

  function showPlaceholder(message) {
    current = null;
    canvasEl.hidden = true;
    placeholderEl.hidden = false;
    placeholderEl.textContent = message;
    metaEl.textContent = tr('qr.metaNone', null, 'Nothing to export yet');
    setDownloadsEnabled(false);
  }

  function drawCanvas(encoded, size, colors) {
    var geo = core.pngGeometry(size, encoded.size);
    canvasEl.width = size;
    canvasEl.height = size;
    var ctx = canvasEl.getContext('2d');
    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = colors.fg;
    var margin = core.MARGIN;
    for (var r = 0; r < encoded.size; r++) {
      for (var c = 0; c < encoded.size; c++) {
        if (!encoded.modules[r][c]) continue;
        ctx.fillRect(geo.origin + (c + margin) * geo.cell, geo.origin + (r + margin) * geo.cell, geo.cell, geo.cell);
      }
    }
  }

  function render() {
    var text = textEl.value;
    var ecc = currentEcc();
    var colors = currentColors();
    var size = parseInt(sizeSelect.value, 10) || 512;

    if (text.length === 0) {
      showPlaceholder(tr('qr.placeholder', null, 'Type a URL or any text to generate a QR code.'));
      setStatus('', '');
      return;
    }
    var encoded = core.encode(text, ecc);
    if (!encoded.ok) {
      showPlaceholder(encoded.message);
      setStatus(encoded.message, 'error');
      return;
    }
    current = encoded;
    canvasEl.hidden = false;
    placeholderEl.hidden = true;
    canvasEl.setAttribute('aria-label', tr('qr.canvasAriaFilled', { size: encoded.size }, 'QR code for the entered text (' + encoded.size + '×' + encoded.size + ' modules)'));
    drawCanvas(encoded, size, colors);

    metaEl.textContent = tr('qr.meta', { version: encoded.version, size: encoded.size, ecc: encoded.ecc, rec: core.ECC_RECOVERY[encoded.ecc], bytes: encoded.bytes, px: size }, 'Version ' + encoded.version + ' · ' + encoded.size + '×' + encoded.size + ' modules · ' +
      encoded.ecc + ' (' + core.ECC_RECOVERY[encoded.ecc] + ' recovery) · ' + encoded.bytes + ' bytes · PNG ' + size + ' px');

    var ratio = core.contrastRatio(colors.fg, colors.bg);
    if (colors.fg === colors.bg) {
      setStatus(tr('qr.sameColor', null, 'Foreground and background are the same colour — the code cannot be scanned.'), 'error');
      setDownloadsEnabled(false);
      return;
    }
    if (ratio < 3) {
      setStatus(tr('qr.lowContrast', { ratio: ratio.toFixed(1) }, 'Low contrast (' + ratio.toFixed(1) + ':1) — some scanners may not read this code. Dark on light scans best.'), 'warn');
    } else {
      setStatus('', '');
    }
    setDownloadsEnabled(true);
  }

  function scheduleRender(delay) {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function () {
      debounceTimer = null;
      render();
    }, typeof delay === 'number' ? delay : 120);
  }

  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function showSuccess() {
    if (!global.FluxUI || typeof global.FluxUI.showLocalSuccess !== 'function') return;
    var href = typeof global.FluxUI.productHref === 'function' ? global.FluxUI.productHref('fluxbridge') : '/';
    global.FluxUI.showLocalSuccess('qr-success', { href: href, label: tr('common.tryFree', { name: 'GetFluxLabs Bridge' }, 'Try GetFluxLabs Bridge free →'), arrow: false });
  }

  function downloadPng() {
    if (!current) return;
    var name = 'qr-code.png';
    if (typeof canvasEl.toBlob === 'function') {
      canvasEl.toBlob(function (blob) {
        if (!blob) return;
        downloadBlob(blob, name);
        setStatus(tr('qr.downloadedPng', { name: name, w: canvasEl.width, h: canvasEl.height }, 'Downloaded ' + name + ' (' + canvasEl.width + '×' + canvasEl.height + ' px).'), 'ok');
        showSuccess();
      }, 'image/png');
    } else {
      var a = document.createElement('a');
      a.href = canvasEl.toDataURL('image/png');
      a.download = name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      showSuccess();
    }
  }

  function downloadSvg() {
    if (!current) return;
    var colors = currentColors();
    var size = parseInt(sizeSelect.value, 10) || 512;
    var svg = core.buildSvg(current, { fg: colors.fg, bg: colors.bg, sizePx: size });
    downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), 'qr-code.svg');
    setStatus(tr('qr.downloadedSvg', null, 'Downloaded qr-code.svg (scalable vector).'), 'ok');
    showSuccess();
  }

  function init() {
    textEl = $('qr-text');
    eccButtons = document.querySelectorAll('.qr-ecc-btn');
    eccNoteEl = $('qr-ecc-note');
    sizeSelect = $('qr-size');
    fgInput = $('qr-fg');
    bgInput = $('qr-bg');
    canvasEl = $('qr-canvas');
    placeholderEl = $('qr-placeholder');
    metaEl = $('qr-meta');
    statusEl = $('qr-status');
    downloadPngBtn = $('qr-download-png');
    downloadSvgBtn = $('qr-download-svg');
    swapBtn = $('qr-swap');
    resetColorsBtn = $('qr-reset-colors');
    if (!textEl || !canvasEl) return;

    textEl.addEventListener('input', function () {
      scheduleRender(120);
    });

    for (var i = 0; i < eccButtons.length; i++) {
      eccButtons[i].addEventListener('click', function (e) {
        var btn = e.currentTarget;
        for (var j = 0; j < eccButtons.length; j++) eccButtons[j].setAttribute('aria-pressed', 'false');
        btn.setAttribute('aria-pressed', 'true');
        var level = btn.getAttribute('data-ecc');
        if (eccNoteEl) eccNoteEl.textContent = tr('qr.eccNote', { level: level, pct: core.ECC_RECOVERY[level] }, level + ' recovers up to ' + core.ECC_RECOVERY[level] + ' damage');
        render();
      });
    }

    sizeSelect.addEventListener('change', render);
    fgInput.addEventListener('input', render);
    bgInput.addEventListener('input', render);

    swapBtn.addEventListener('click', function () {
      var fg = fgInput.value;
      fgInput.value = bgInput.value;
      bgInput.value = fg;
      render();
    });
    resetColorsBtn.addEventListener('click', function () {
      fgInput.value = '#000000';
      bgInput.value = '#ffffff';
      render();
    });

    downloadPngBtn.addEventListener('click', downloadPng);
    downloadSvgBtn.addEventListener('click', downloadSvg);

    document.addEventListener('fluxlabs:langchange', function () {
      var lv = currentEcc();
      if (eccNoteEl) eccNoteEl.textContent = tr('qr.eccNote', { level: lv, pct: core.ECC_RECOVERY[lv] }, lv + ' recovers up to ' + core.ECC_RECOVERY[lv] + ' damage');
      render();
    });

    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
