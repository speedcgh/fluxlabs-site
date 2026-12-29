/* ==========================================================================
   SRT Sync (tools/srt-sync/srt-sync.js)
   Shift .srt subtitle timestamps by ± milliseconds. 100% local — the file is
   read with the File API and never uploaded.
   Pure functions are exported on globalThis.FluxSrtCore for unit tests.
   ========================================================================== */

(function (global) {
  'use strict';

  function tr(key, vars, fallback) {
    var I = global.FluxI18n;
    return (I && typeof I.t === 'function') ? I.t(key, vars, fallback) : (fallback !== undefined ? fallback : key);
  }

  /* ----------------------------------------------------------- Pure core */

  var TIMECODE_RE = /^(\d{1,3}):(\d{1,2}):(\d{1,2})[,.](\d{1,3})\s*-->\s*(\d{1,3}):(\d{1,2}):(\d{1,2})[,.](\d{1,3})(?:\s+(.*))?$/;
  var MAX_PREVIEW_ROWS = 200;
  var MAX_OFFSET_MS = 86400000; // ± 24 hours

  function pad(value, width) {
    var s = String(value);
    while (s.length < width) s = '0' + s;
    return s;
  }

  function msFromParts(hours, minutes, seconds, frac) {
    var ms = parseInt(frac, 10);
    if (frac.length === 1) ms *= 100;
    else if (frac.length === 2) ms *= 10;
    return ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + ms;
  }

  function formatTimestamp(totalMs) {
    var ms = Math.max(0, Math.round(Number(totalMs) || 0));
    var h = Math.floor(ms / 3600000); ms -= h * 3600000;
    var m = Math.floor(ms / 60000); ms -= m * 60000;
    var s = Math.floor(ms / 1000); ms -= s * 1000;
    return pad(h, 2) + ':' + pad(m, 2) + ':' + pad(s, 2) + ',' + pad(ms, 3);
  }

  function parseSrt(text) {
    if (typeof text !== 'string' || !text.trim()) {
      return { cues: [], skippedBlocks: 0, error: tr('srt.errEmpty', null, 'That file is empty.') };
    }
    var src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var lines = src.split('\n');
    var blocks = [];
    var current = [];
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].trim() === '') {
        if (current.length) { blocks.push(current); current = []; }
      } else {
        current.push(lines[i]);
      }
    }
    if (current.length) blocks.push(current);

    var cues = [];
    var skipped = 0;
    for (var b = 0; b < blocks.length; b++) {
      var block = blocks[b];
      var startLine = 0;
      var index = null;
      if (/^\d+$/.test(block[0].trim())) {
        index = parseInt(block[0].trim(), 10);
        startLine = 1;
      }
      var timing = block[startLine] ? block[startLine].trim() : '';
      var match = TIMECODE_RE.exec(timing);
      if (!match) { skipped++; continue; }
      var startMs = msFromParts(match[1], match[2], match[3], match[4]);
      var endMs = msFromParts(match[5], match[6], match[7], match[8]);
      cues.push({
        index: index === null ? cues.length + 1 : index,
        startMs: startMs,
        endMs: endMs,
        text: block.slice(startLine + 1).join('\n'),
        settings: match[9] ? match[9].trim() : ''
      });
    }
    if (!cues.length) {
      return { cues: [], skippedBlocks: skipped, error: tr('srt.errNoCues', null, 'No subtitle cues were found in that file. Is it a valid .srt?') };
    }
    return { cues: cues, skippedBlocks: skipped, error: null };
  }

  function shiftCues(cues, offsetMs) {
    var out = [];
    var clamped = 0;
    for (var i = 0; i < cues.length; i++) {
      var cue = cues[i];
      var rawStart = cue.startMs + offsetMs;
      var rawEnd = cue.endMs + offsetMs;
      var isClamped = rawStart < 0 || rawEnd < 0;
      var start = Math.max(0, rawStart);
      var end = Math.max(0, rawEnd);
      if (end < start) end = start;
      if (isClamped) clamped++;
      out.push({
        index: cue.index,
        startMs: start,
        endMs: end,
        text: cue.text,
        settings: cue.settings || '',
        clamped: isClamped
      });
    }
    return { cues: out, clamped: clamped };
  }

  function serializeSrt(cues) {
    var parts = [];
    for (var i = 0; i < cues.length; i++) {
      var cue = cues[i];
      var index = (typeof cue.index === 'number' && cue.index > 0) ? cue.index : i + 1;
      var timing = formatTimestamp(cue.startMs) + ' --> ' + formatTimestamp(cue.endMs);
      if (cue.settings) timing += ' ' + cue.settings;
      parts.push(String(index) + '\n' + timing + '\n' + cue.text + '\n');
    }
    return parts.join('\n');
  }

  function shiftSrtText(text, offsetMs) {
    var parsed = parseSrt(text);
    if (parsed.error) return { error: parsed.error, cues: [], clamped: 0, skippedBlocks: parsed.skippedBlocks, srt: '' };
    var shifted = shiftCues(parsed.cues, offsetMs);
    return {
      error: null,
      cues: shifted.cues,
      clamped: shifted.clamped,
      sourceCues: parsed.cues.length,
      skippedBlocks: parsed.skippedBlocks,
      srt: serializeSrt(shifted.cues)
    };
  }

  function formatOffset(ms) {
    if (ms === 0) return '0 ms';
    return (ms > 0 ? '+' : '-') + Math.abs(ms) + ' ms';
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function outputName(originalName, offsetMs) {
    var base = String(originalName || 'subtitles.srt').replace(/\.[^.]+$/, '');
    if (offsetMs === 0) return base + '-copy.srt';
    return base + '-' + (offsetMs > 0 ? 'plus' : 'minus') + Math.abs(offsetMs) + 'ms.srt';
  }

  global.FluxSrtCore = {
    parseSrt: parseSrt,
    shiftCues: shiftCues,
    serializeSrt: serializeSrt,
    shiftSrtText: shiftSrtText,
    formatTimestamp: formatTimestamp,
    msFromParts: msFromParts,
    formatOffset: formatOffset,
    outputName: outputName
  };

  if (typeof document === 'undefined') return;

  /* ---------------------------------------------------------------- UI */

  var source = null;      // { name, size, cues, skippedBlocks }
  var offsetMs = 0;
  var shifted = null;     // { cues, clamped }

  function $(id) { return document.getElementById(id); }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  var dropEl, fileInput, dzTitle, dzLink, dzHint, offsetDisplay, customInput,
      previewBody, previewCount, previewEmpty, statusEl, downloadBtn, resetBtn;

  function setStatus(text, kind) {
    statusEl.textContent = text || '';
    statusEl.className = 'status-line' + (kind ? ' is-' + kind : '');
  }

  function renderOffset() {
    offsetDisplay.textContent = formatOffset(offsetMs);
  }

  function renderPreview() {
    if (!source) {
      previewBody.innerHTML = '';
      previewCount.textContent = tr('srt.previewCountNone', null, 'No file loaded');
      previewEmpty.hidden = false;
      return;
    }
    previewEmpty.hidden = true;
    var cues = shifted.cues;
    var rows = cues.slice(0, MAX_PREVIEW_ROWS);
    var html = '';
    for (var i = 0; i < rows.length; i++) {
      var c = rows[i];
      html += '<tr' + (c.clamped ? ' class="cue-clamped"' : '') + '>' +
        '<td class="cue-num">' + (i + 1) + '</td>' +
        '<td class="cue-time cue-start">' + formatTimestamp(c.startMs) + '</td>' +
        '<td class="cue-time cue-end">' + formatTimestamp(c.endMs) + '</td>' +
        '<td class="cue-text">' + esc(c.text) + '</td>' +
      '</tr>';
    }
    previewBody.innerHTML = html;
    var total = cues.length;
    previewCount.textContent = total > MAX_PREVIEW_ROWS
      ? tr('srt.previewCountMore', { n: total, max: MAX_PREVIEW_ROWS }, total + ' cues · showing first ' + MAX_PREVIEW_ROWS)
      : tr(total === 1 ? 'srt.previewCountOne' : 'srt.previewCountMany', { n: total }, total + (total === 1 ? ' cue' : ' cues'));
  }

  function renderAll() {
    renderOffset();
    downloadBtn.disabled = !source;
    resetBtn.disabled = !source && offsetMs === 0;
    if (!source) {
      shifted = null;
      renderPreview();
      return;
    }
    shifted = shiftCues(source.cues, offsetMs);
    renderPreview();
    if (offsetMs === 0) {
      var skippedNote = source.skippedBlocks ? ' ' + tr('srt.skippedBlocks', { k: source.skippedBlocks }, 'Skipped ' + source.skippedBlocks + ' unreadable blocks.') : '';
      setStatus(tr('srt.loaded', { n: source.cues.length, name: source.name }, 'Loaded ' + source.cues.length + ' cues from ' + source.name + '. Use the offset controls to shift them.') + skippedNote, skippedNote ? 'warn' : '');
    } else {
      var note = tr('srt.shifted', { n: shifted.cues.length, offset: formatOffset(offsetMs) }, 'Shifted ' + shifted.cues.length + ' cues by ' + formatOffset(offsetMs) + '.');
      if (shifted.clamped) note += ' ' + tr('srt.clamped', { n: shifted.clamped }, shifted.clamped + ' cue(s) clamped at 00:00:00,000.');
      setStatus(note, shifted.clamped ? 'warn' : 'ok');
    }
  }

  function setOffset(nextMs) {
    var value = Math.round(Number(nextMs) || 0);
    if (value > MAX_OFFSET_MS) value = MAX_OFFSET_MS;
    if (value < -MAX_OFFSET_MS) value = -MAX_OFFSET_MS;
    offsetMs = value;
    renderAll();
  }

  function applyFile(file) {
    if (!file) return;
    var lower = (file.name || '').toLowerCase();
    if (lower && !/\.(srt|txt)$/.test(lower)) {
      setStatus(tr('srt.chooseSrt', null, 'Please choose a .srt file.'), 'error');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setStatus(tr('srt.tooBig', null, 'That file is larger than 25 MB — .srt files are usually much smaller.'), 'error');
      return;
    }
    var reader = typeof file.text === 'function'
      ? file.text()
      : new Promise(function (resolve, reject) {
          var fr = new FileReader();
          fr.onload = function () { resolve(String(fr.result || '')); };
          fr.onerror = function () { reject(new Error('read failed')); };
          fr.readAsText(file);
        });
    reader.then(function (text) {
      var parsed = parseSrt(text);
      if (parsed.error) {
        setStatus(parsed.error, 'error');
        return;
      }
      source = { name: file.name || 'subtitles.srt', size: file.size || 0, cues: parsed.cues, skippedBlocks: parsed.skippedBlocks };
      offsetMs = 0;
      customInput.value = '';
      dropEl.classList.add('has-file');
      dzTitle.textContent = source.name;
      dzLink.textContent = tr('srt.dropAnother', null, 'Drop another .srt or browse files');
      dzHint.textContent = tr('srt.hintAfter', { size: formatBytes(source.size), n: source.cues.length }, formatBytes(source.size) + ' · ' + source.cues.length + ' cues · stays on this device');
      renderAll();
    }).catch(function () {
      setStatus(tr('srt.readFail', null, 'Could not read that file. Try again with a .srt file.'), 'error');
    });
  }

  function download() {
    if (!source || !shifted) return;
    var output = serializeSrt(shifted.cues);
    var blob = new Blob([output], { type: 'application/x-subrip;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = outputName(source.name, offsetMs);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    setStatus(tr('srt.downloaded', { name: a.download, n: shifted.cues.length }, 'Downloaded ' + a.download + ' (' + shifted.cues.length + ' cues).'), 'ok');
    if (global.FluxUI && typeof global.FluxUI.showLocalSuccess === 'function') {
      global.FluxUI.showLocalSuccess('srt-success', { href: '/tools/', label: tr('common.moreFreeTools', null, 'More free GetFluxLabs tools') });
    }
  }

  function init() {
    dropEl = $('srt-drop');
    fileInput = $('srt-file');
    dzTitle = $('srt-dz-title');
    dzLink = $('srt-dz-link');
    dzHint = $('srt-dz-hint');
    offsetDisplay = $('srt-offset-display');
    customInput = $('srt-custom-input');
    previewBody = $('srt-preview-body');
    previewCount = $('srt-preview-count');
    previewEmpty = $('srt-preview-empty');
    statusEl = $('srt-status');
    downloadBtn = $('srt-download');
    resetBtn = $('srt-reset');
    if (!dropEl || !fileInput) return;

    fileInput.addEventListener('change', function () {
      if (fileInput.files && fileInput.files[0]) applyFile(fileInput.files[0]);
      fileInput.value = '';
    });

    ['dragenter', 'dragover'].forEach(function (type) {
      dropEl.addEventListener(type, function (e) {
        e.preventDefault();
        e.stopPropagation();
        dropEl.classList.add('is-drag');
      });
    });
    ['dragleave', 'dragend'].forEach(function (type) {
      dropEl.addEventListener(type, function (e) {
        e.preventDefault();
        dropEl.classList.remove('is-drag');
      });
    });
    dropEl.addEventListener('drop', function (e) {
      e.preventDefault();
      e.stopPropagation();
      dropEl.classList.remove('is-drag');
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files[0]) applyFile(files[0]);
    });
    // Stop the browser from navigating when a file is dropped outside the zone.
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });

    $('srt-step-down').addEventListener('click', function () { setOffset(offsetMs - 100); });
    $('srt-step-up').addEventListener('click', function () { setOffset(offsetMs + 100); });

    var presets = document.querySelectorAll('[data-preset]');
    for (var i = 0; i < presets.length; i++) {
      presets[i].addEventListener('click', function (e) {
        var delta = parseInt(e.currentTarget.getAttribute('data-preset'), 10) || 0;
        setOffset(offsetMs + delta);
      });
    }

    function applyCustom() {
      var raw = customInput.value.trim();
      if (raw === '' || isNaN(Number(raw))) {
        setStatus(tr('srt.enterNumber', null, 'Enter a whole number of milliseconds to set the offset (for example -250).'), 'error');
        customInput.focus();
        return;
      }
      setOffset(Number(raw));
    }
    $('srt-apply-custom').addEventListener('click', applyCustom);
    customInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); applyCustom(); }
    });

    downloadBtn.addEventListener('click', download);
    resetBtn.addEventListener('click', function () {
      customInput.value = '';
      setOffset(0);
    });

    document.addEventListener('fluxlabs:langchange', function () {
      if (source && dzLink && dzHint) {
        dzLink.textContent = tr('srt.dropAnother', null, 'Drop another .srt or browse files');
        dzHint.textContent = tr('srt.hintAfter', { size: formatBytes(source.size), n: source.cues.length }, formatBytes(source.size) + ' · ' + source.cues.length + ' cues · stays on this device');
      }
      renderAll();
    });

    renderAll();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
