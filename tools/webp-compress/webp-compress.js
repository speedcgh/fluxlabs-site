/* ==========================================================================
   WebP Compress (tools/webp-compress/webp-compress.js)
   Batch-convert PNG / JPG / WebP to compressed WebP using only browser APIs
   (createImageBitmap + <canvas>.toBlob). Nothing is uploaded.
   Pure helpers are exported on globalThis.FluxWebpCore for unit tests.
   ========================================================================== */

(function (global) {
  'use strict';

  function tr(key, vars, fallback) {
    var I = global.FluxI18n;
    return (I && typeof I.t === 'function') ? I.t(key, vars, fallback) : (fallback !== undefined ? fallback : key);
  }

  /* ----------------------------------------------------------- Pure core */

  function computeTargetDimensions(width, height, maxWidth) {
    var w = Math.max(1, Math.round(Number(width) || 0));
    var h = Math.max(1, Math.round(Number(height) || 0));
    var limit = Number(maxWidth) || 0;
    if (!limit || limit <= 0 || w <= limit) {
      return { width: w, height: h, resized: false };
    }
    var ratio = limit / w;
    return { width: Math.round(limit), height: Math.max(1, Math.round(h * ratio)), resized: true };
  }

  function computeSavings(originalBytes, newBytes) {
    var orig = Number(originalBytes) || 0;
    var next = Number(newBytes) || 0;
    var delta = orig - next;
    var ratio = orig > 0 ? delta / orig : 0;
    return {
      deltaBytes: delta,
      ratio: ratio,
      percent: Math.round(ratio * 100),
      smaller: next < orig
    };
  }

  function formatBytes(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    return (n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 2 : 1) + ' MB';
  }

  function webpName(name) {
    var base = String(name || 'image').replace(/\.[^.]+$/, '');
    if (!base) base = 'image';
    return base + '.webp';
  }

  function uniqueName(candidate, used) {
    if (!used[candidate]) return candidate;
    var dot = candidate.lastIndexOf('.');
    var stem = dot > 0 ? candidate.slice(0, dot) : candidate;
    var ext = dot > 0 ? candidate.slice(dot) : '';
    var n = 2;
    while (used[stem + '-' + n + ext]) n++;
    return stem + '-' + n + ext;
  }

  global.FluxWebpCore = {
    computeTargetDimensions: computeTargetDimensions,
    computeSavings: computeSavings,
    formatBytes: formatBytes,
    webpName: webpName,
    uniqueName: uniqueName
  };

  if (typeof document === 'undefined') return;

  /* ---------------------------------------------------------------- UI */

  var core = global.FluxWebpCore;
  var items = [];
  var usedNames = {};
  var nextId = 1;
  var gen = 0;
  var processing = false;
  var reprocessTimer = null;

  var dropEl, fileInput, dzTitle, dzLink, dzHint, qualityEl, qualityValueEl, maxWidthEl,
      listEl, emptyEl, summaryEl, statusEl, unsupportedEl;

  function $(id) { return document.getElementById(id); }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function setStatus(text, kind) {
    statusEl.textContent = text || '';
    statusEl.className = 'status-line mt-12' + (kind ? ' is-' + kind : '');
  }

  function supportsWebp() {
    try {
      var canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      return canvas.toDataURL('image/webp').indexOf('data:image/webp') === 0;
    } catch (e) {
      return false;
    }
  }

  function currentSettings() {
    return {
      quality: Math.min(100, Math.max(10, parseInt(qualityEl.value, 10) || 80)),
      maxWidth: parseInt(maxWidthEl.value, 10) || 0
    };
  }

  function isImageFile(file) {
    if (!file) return false;
    if (file.type && file.type.indexOf('image/') === 0) return true;
    return /\.(png|jpe?g|webp)$/i.test(file.name || '');
  }

  function loadBitmap(file) {
    if (typeof global.createImageBitmap === 'function') {
      return global.createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () {
        return global.createImageBitmap(file);
      }).catch(function () {
        return loadViaImageElement(file);
      });
    }
    return loadViaImageElement(file);
  }

  function loadViaImageElement(file) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('Could not decode this image.')); };
      img.src = url;
    });
  }

  function canvasToWebpBlob(canvas, quality) {
    return new Promise(function (resolve) {
      canvas.toBlob(function (blob) { resolve(blob); }, 'image/webp', quality);
    });
  }

  function compressOne(item, myGen) {
    return loadBitmap(item.file).then(function (bitmap) {
      var settings = currentSettings();
      var srcW = bitmap.width;
      var srcH = bitmap.height;
      var target = core.computeTargetDimensions(srcW, srcH, settings.maxWidth);
      item.originalWidth = srcW;
      item.originalHeight = srcH;
      var canvas = document.createElement('canvas');
      canvas.width = target.width;
      canvas.height = target.height;
      var ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas is not available in this browser.');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, target.width, target.height);
      if (typeof bitmap.close === 'function') {
        try { bitmap.close(); } catch (e) { /* ignore */ }
      }
      return canvasToWebpBlob(canvas, settings.quality / 100).then(function (blob) {
        if (myGen !== gen) return null; // settings changed mid-flight — discard
        if (!blob || blob.type !== 'image/webp') {
          throw new Error('WebP encoding is not supported in this browser.');
        }
        if (item.outUrl) URL.revokeObjectURL(item.outUrl);
        item.outBlob = blob;
        item.outUrl = URL.createObjectURL(blob);
        item.outBytes = blob.size;
        item.outWidth = target.width;
        item.outHeight = target.height;
        item.resized = target.resized;
        return item;
      });
    });
  }

  function createItemDom(item) {
    var node = document.createElement('article');
    node.className = 'img-item';
    node.setAttribute('data-id', String(item.id));
    node.innerHTML =
      '<img class="img-thumb" alt="" loading="lazy">' +
      '<div class="img-info">' +
        '<p class="img-name" title="' + esc(item.name) + '">' + esc(item.name) + '</p>' +
        '<p class="img-sizes"></p>' +
      '</div>' +
      '<div class="img-actions">' +
        '<span class="savings is-pending">…</span>' +
        '<button type="button" class="btn btn-primary btn-sm js-download" disabled>' + esc(tr('webp.download', null, 'Download .webp')) + '</button>' +
        '<button type="button" class="icon-btn js-remove" aria-label="' + esc(tr('webp.removeAria', { name: item.name }, 'Remove ' + item.name)) + '">✕</button>' +
      '</div>';
    item.el = node;
    item.thumbEl = node.querySelector('.img-thumb');
    item.sizesEl = node.querySelector('.img-sizes');
    item.savingsEl = node.querySelector('.savings');
    item.dlBtn = node.querySelector('.js-download');
    item.removeBtn = node.querySelector('.js-remove');
    item.thumbEl.src = item.thumbUrl;
    return node;
  }

  function updateItemDom(item) {
    if (!item.el) return;
    var savings = item.savingsEl;
    var sizes = item.sizesEl;
    if (item.status === 'working') {
      sizes.innerHTML = '<span class="orig">' + item.originalWidth + '×' + item.originalHeight + ' · ' + esc(core.formatBytes(item.originalBytes)) + '</span> → ' + esc(tr('webp.compressing', null, 'compressing…'));
      savings.textContent = '…';
      savings.className = 'savings is-pending';
      item.dlBtn.disabled = true;
      item.dlBtn.textContent = tr('webp.compressing', null, 'Compressing…');
      item.el.classList.remove('has-error');
      return;
    }
    if (item.status === 'error') {
      sizes.textContent = item.error || tr('webp.convertFail', null, 'Could not convert this image.');
      savings.textContent = '—';
      savings.className = 'savings is-pending';
      item.dlBtn.disabled = true;
      item.dlBtn.textContent = tr('webp.download', null, 'Download .webp');
      item.el.classList.add('has-error');
      return;
    }
    if (item.status === 'done') {
      var s = core.computeSavings(item.originalBytes, item.outBytes);
      sizes.innerHTML =
        '<span class="orig">' + item.originalWidth + '×' + item.originalHeight + ' · ' + esc(core.formatBytes(item.originalBytes)) + '</span>' +
        ' <span class="arrow" aria-hidden="true">→</span> ' +
        '<span class="new-size">' + item.outWidth + '×' + item.outHeight + ' · ' + esc(core.formatBytes(item.outBytes)) + '</span>';
      if (s.percent > 0) {
        savings.textContent = '-' + s.percent + '%';
        savings.className = 'savings';
        savings.title = tr('webp.smallerTitle', null, 'Smaller than the original file');
      } else if (s.percent === 0) {
        savings.textContent = '0%';
        savings.className = 'savings';
        savings.title = 'Same size as the original';
      } else {
        savings.textContent = '+' + Math.abs(s.percent) + '%';
        savings.className = 'savings is-worse';
        savings.title = 'Larger than the original — try a lower quality or keep the original';
      }
      item.dlBtn.disabled = false;
      item.dlBtn.textContent = tr('webp.download', null, 'Download .webp');
      item.el.classList.remove('has-error');
    }
  }

  function renderSummary() {
    if (!items.length) {
      summaryEl.hidden = true;
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;
    summaryEl.hidden = false;
    var totalOrig = 0;
    var totalOut = 0;
    var done = 0;
    items.forEach(function (it) {
      totalOrig += it.originalBytes || 0;
      if (it.status === 'done') { totalOut += it.outBytes || 0; done++; }
    });
    var text = tr(items.length === 1 ? 'webp.imageOne' : 'webp.imageMany', { n: items.length }, items.length + (items.length === 1 ? ' image' : ' images')) + ' · ' + core.formatBytes(totalOrig);
    if (done === items.length && items.length > 0) {
      var s = core.computeSavings(totalOrig, totalOut);
      var pctText = s.percent >= 0
        ? tr('webp.smaller', { p: s.percent }, s.percent + '% smaller')
        : tr('webp.larger', { p: Math.abs(s.percent) }, Math.abs(s.percent) + '% larger');
      text += ' → ' + core.formatBytes(totalOut) + ' (' + pctText + ')';
    } else if (done > 0 || processing) {
      text += ' → ' + tr('webp.soFar', { size: core.formatBytes(totalOut), done: done, total: items.length }, core.formatBytes(totalOut) + ' so far · ' + done + '/' + items.length + ' done');
    }
    summaryEl.innerHTML = '<span><strong>' + esc(tr('webp.total', null, 'Total:')) + '</strong> ' + esc(text) + '</span>';
  }

  function requestProcess() {
    var myGen = ++gen;
    if (processing) return;
    processing = true;
    (function loop() {
      var runGen = gen;
      var index = 0;
      function next() {
        if (runGen !== gen) { // settings changed — restart the pass
          loop();
          return;
        }
        while (index < items.length && (items[index].removed || items[index].processedGen === runGen)) index++;
        if (index >= items.length) {
          processing = false;
          renderSummary();
          return;
        }
        var item = items[index++];
        item.status = 'working';
        updateItemDom(item);
        renderSummary();
        compressOne(item, runGen).then(function () {
          if (runGen !== gen) { next(); return; }
          item.status = 'done';
          item.processedGen = runGen;
          item.error = null;
          updateItemDom(item);
          renderSummary();
          next();
        }).catch(function (err) {
          if (runGen !== gen) { next(); return; }
          item.status = 'error';
          item.processedGen = runGen;
          item.error = (err && err.message) ? err.message : 'Could not convert this image.';
          updateItemDom(item);
          renderSummary();
          next();
        });
      }
      next();
    })();
  }

  function scheduleProcess(delay) {
    if (reprocessTimer) clearTimeout(reprocessTimer);
    reprocessTimer = setTimeout(function () {
      reprocessTimer = null;
      requestProcess();
    }, typeof delay === 'number' ? delay : 160);
  }

  function addFiles(fileList) {
    if (!fileList || !fileList.length) return;
    var added = 0;
    var skipped = 0;
    for (var i = 0; i < fileList.length; i++) {
      var file = fileList[i];
      if (!isImageFile(file)) { skipped++; continue; }
      if (file.size > 60 * 1024 * 1024) { skipped++; continue; }
      var outName = core.uniqueName(core.webpName(file.name || 'image'), usedNames);
      usedNames[outName] = true;
      var item = {
        id: nextId++,
        file: file,
        name: file.name || 'image',
        originalBytes: file.size || 0,
        originalWidth: 0,
        originalHeight: 0,
        thumbUrl: URL.createObjectURL(file),
        outName: outName,
        status: 'queued',
        processedGen: -1,
        outBlob: null,
        outUrl: null,
        outBytes: 0,
        outWidth: 0,
        outHeight: 0,
        error: null,
        removed: false
      };
      items.push(item);
      listEl.appendChild(createItemDom(item));
      added++;
    }
    if (added) {
      setStatus(tr(added === 1 ? 'webp.addedOne' : 'webp.addedMany', { n: added }, added + (added === 1 ? ' image added.' : ' images added.')) + (skipped ? ' ' + tr('webp.skipped', { n: skipped }, 'Skipped ' + skipped + ' files that were not images.') : ''), skipped ? 'warn' : '');
      requestProcess();
    } else if (skipped) {
      setStatus(tr('webp.notImages', null, 'Those files were not PNG, JPG or WebP images.'), 'error');
    }
    renderSummary();
  }

  function showSuccess() {
    if (!global.FluxUI || typeof global.FluxUI.showLocalSuccess !== 'function') return;
    var href = typeof global.FluxUI.productHref === 'function' ? global.FluxUI.productHref('mirror') : '/mirror/';
    global.FluxUI.showLocalSuccess('webp-success', { href: href, label: tr('common.tryFree', { name: 'GetFluxLabs Mirror' }, 'Try GetFluxLabs Mirror free →'), arrow: false });
  }

  function removeItem(item) {
    item.removed = true;
    if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
    if (item.outUrl) URL.revokeObjectURL(item.outUrl);
    delete usedNames[item.outName];
    var idx = items.indexOf(item);
    if (idx !== -1) items.splice(idx, 1);
    if (item.el && item.el.parentNode) item.el.parentNode.removeChild(item.el);
    if (!items.length) setStatus('', '');
    renderSummary();
  }

  function init() {
    dropEl = $('webp-drop');
    fileInput = $('webp-file');
    dzTitle = $('webp-dz-title');
    dzLink = $('webp-dz-link');
    dzHint = $('webp-dz-hint');
    qualityEl = $('webp-quality');
    qualityValueEl = $('webp-quality-value');
    maxWidthEl = $('webp-maxwidth');
    listEl = $('webp-list');
    emptyEl = $('webp-empty');
    summaryEl = $('webp-summary');
    statusEl = $('webp-status');
    unsupportedEl = $('webp-unsupported');
    if (!dropEl || !fileInput) return;

    if (!supportsWebp()) {
      if (unsupportedEl) unsupportedEl.hidden = false;
      fileInput.disabled = true;
      dropEl.classList.add('is-disabled');
    }

    fileInput.addEventListener('change', function () {
      if (fileInput.files && fileInput.files.length) addFiles(fileInput.files);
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
      if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
    });
    global.addEventListener('dragover', function (e) { e.preventDefault(); });
    global.addEventListener('drop', function (e) { e.preventDefault(); });

    qualityEl.addEventListener('input', function () {
      qualityValueEl.textContent = qualityEl.value + '%';
      if (items.length) scheduleProcess(220);
    });
    maxWidthEl.addEventListener('change', function () {
      if (items.length) scheduleProcess(0);
    });

    listEl.addEventListener('click', function (e) {
      var target = e.target;
      if (!target || !target.closest) return;
      var itemEl = target.closest('.img-item');
      if (!itemEl) return;
      var id = parseInt(itemEl.getAttribute('data-id'), 10);
      var item = null;
      for (var i = 0; i < items.length; i++) if (items[i].id === id) { item = items[i]; break; }
      if (!item) return;
      if (target.closest('.js-remove')) {
        removeItem(item);
        return;
      }
      var dl = target.closest('.js-download');
      if (dl && item.outUrl && !dl.disabled) {
        var a = document.createElement('a');
        a.href = item.outUrl;
        a.download = item.outName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setStatus(tr('webp.downloaded', { name: item.outName, size: core.formatBytes(item.outBytes) }, 'Downloaded ' + item.outName + ' (' + core.formatBytes(item.outBytes) + ').'), 'ok');
        showSuccess();
      }
    });

    qualityValueEl.textContent = qualityEl.value + '%';
    document.addEventListener('fluxlabs:langchange', function () {
      for (var k = 0; k < items.length; k++) updateItemDom(items[k]);
      renderSummary();
    });
    renderSummary();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
