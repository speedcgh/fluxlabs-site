/* ==========================================================================
   PDF Merge (tools/pdf-merge/pdf-merge.js)
   Merge several PDFs, reorder them and pick page ranges per file.
   Uses the locally bundled pdf-lib (tools/vendor/pdf-lib.min.js, MIT) — no CDN,
   no upload; files are read with the File API and assembled in this tab.
   Pure helpers are exported on globalThis.FluxPdfCore for unit tests.
   ========================================================================== */

(function (global) {
  'use strict';

  /* ----------------------------------------------------------- Pure core */

  function parsePageRanges(input, totalPages) {
    var total = parseInt(totalPages, 10);
    if (!total || total < 1) return { ok: false, error: 'This PDF has no pages.' };
    var raw = (input === null || input === undefined) ? '' : String(input).trim();
    if (raw === '' || /^all$/i.test(raw)) {
      var all = [];
      for (var a = 0; a < total; a++) all.push(a);
      return { ok: true, pages: all };
    }
    var tokens = raw.split(/[,\s]+/).filter(Boolean);
    if (!tokens.length) {
      var allAgain = [];
      for (var b = 0; b < total; b++) allAgain.push(b);
      return { ok: true, pages: allAgain };
    }
    var seen = {};
    var pages = [];
    for (var i = 0; i < tokens.length; i++) {
      var token = tokens[i];
      var single = /^(\d+)$/.exec(token);
      var range = /^(\d+)\s*[-–—]\s*(\d+)$/.exec(token);
      if (!single && !range) {
        return { ok: false, error: 'Couldn\'t read "' + token + '". Use numbers like 1-3,5.' };
      }
      var start = parseInt(single ? single[1] : range[1], 10);
      var end = parseInt(single ? single[1] : range[2], 10);
      if (start < 1 || start > total) {
        return { ok: false, error: 'Page ' + start + ' is out of range (1–' + total + ').' };
      }
      if (end < 1 || end > total) {
        return { ok: false, error: 'Page ' + end + ' is out of range (1–' + total + ').' };
      }
      if (start > end) {
        return { ok: false, error: '"' + token + '" is backwards — write it as ' + end + '-' + start + '.' };
      }
      for (var p = start; p <= end; p++) {
        if (!seen[p]) { seen[p] = true; pages.push(p - 1); }
      }
    }
    return { ok: true, pages: pages };
  }

  function formatBytes(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    return (n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 2 : 1) + ' MB';
  }

  function resultName(items, totalPages) {
    if (items && items.length === 1) {
      var base = String(items[0].name || 'document').replace(/\.[^.]+$/, '');
      var restricted = items[0].range && String(items[0].range).trim() !== '' && !/^all$/i.test(String(items[0].range).trim());
      return base + (restricted ? '-extract' : '-copy') + '.pdf';
    }
    return 'fluxlabs-merged.pdf';
  }

  function moveItem(list, index, delta) {
    var target = index + delta;
    if (target < 0 || target >= list.length) return list;
    var copy = list.slice();
    var tmp = copy[index];
    copy[index] = copy[target];
    copy[target] = tmp;
    return copy;
  }

  global.FluxPdfCore = {
    parsePageRanges: parsePageRanges,
    formatBytes: formatBytes,
    resultName: resultName,
    moveItem: moveItem
  };

  if (typeof document === 'undefined') return;

  /* ---------------------------------------------------------------- UI */

  var core = global.FluxPdfCore;
  var items = [];
  var nextId = 1;
  var merging = false;
  var result = null; // { url, name, pages, bytes }

  var dropEl, fileInput, dzTitle, dzLink, dzHint, listEl, emptyEl, statusEl,
      mergeBtn, clearBtn, resultEl, resultTitleEl, resultMetaEl, resultDlEl;

  function $(id) { return document.getElementById(id); }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function setStatus(text, kind) {
    statusEl.textContent = text || '';
    statusEl.className = 'status-line' + (kind ? ' is-' + kind : '');
  }

  function isPdfFile(file) {
    if (!file) return false;
    if (file.type === 'application/pdf') return true;
    return /\.pdf$/i.test(file.name || '');
  }

  function readArrayBuffer(file) {
    if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(new Error('Could not read the file.')); };
      fr.readAsArrayBuffer(file);
    });
  }

  function getPdfLib() {
    return global.PDFLib || null;
  }

  function metaText(item) {
    if (item.status === 'reading') return 'Reading PDF…';
    if (item.status === 'error') return item.error || 'Could not read this PDF.';
    var parts = [item.pageCount + (item.pageCount === 1 ? ' page' : ' pages'), core.formatBytes(item.size)];
    if (item.rangeError) {
      parts.push(item.rangeError);
    } else if (item.selectedPages && item.selectedPages.length && item.selectedPages.length !== item.pageCount) {
      parts.push('selected ' + item.selectedPages.length + ' of ' + item.pageCount);
    }
    return parts.join(' · ');
  }

  function validationFor(item) {
    if (item.status !== 'ready') return { ok: false, pages: [] };
    return core.parsePageRanges(item.range, item.pageCount);
  }

  function renderList(focusSelector) {
    if (!items.length) {
      listEl.innerHTML = '';
      emptyEl.hidden = false;
      updateControls();
      return;
    }
    emptyEl.hidden = true;
    var html = '';
    items.forEach(function (item, idx) {
      var invalid = item.status === 'error' || Boolean(item.rangeError);
      html += '<article class="pdf-item' + (invalid ? ' has-error' : '') + '" data-id="' + item.id + '">' +
        '<span class="order-badge" aria-hidden="true">' + (idx + 1) + '</span>' +
        '<div class="pdf-info">' +
          '<p class="pdf-name" title="' + esc(item.name) + '">' + esc(item.name) + '</p>' +
          '<p class="pdf-meta" id="pdf-meta-' + item.id + '">' + esc(metaText(item)) + '</p>' +
        '</div>' +
        (item.status === 'ready' ?
          '<div class="range-field">' +
            '<label for="pdf-range-' + item.id + '">Pages</label>' +
            '<input id="pdf-range-' + item.id + '" class="input js-range' + (item.rangeError ? ' is-invalid' : '') + '" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="all (' + item.pageCount + ')" value="' + esc(item.range) + '" aria-describedby="pdf-meta-' + item.id + '"' + (item.rangeError ? ' aria-invalid="true"' : '') + '>' +
          '</div>' : '') +
        '<div class="pdf-move">' +
          '<button type="button" class="icon-btn js-move-up" aria-label="Move ' + esc(item.name) + ' up"' + (idx === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button type="button" class="icon-btn js-move-down" aria-label="Move ' + esc(item.name) + ' down"' + (idx === items.length - 1 ? ' disabled' : '') + '>↓</button>' +
          '<button type="button" class="icon-btn js-remove" aria-label="Remove ' + esc(item.name) + '">✕</button>' +
        '</div>' +
      '</article>';
    });
    listEl.innerHTML = html;
    if (focusSelector) {
      var target = listEl.querySelector(focusSelector);
      if (target && !target.disabled) target.focus();
    }
    updateControls();
  }

  function updateControls(options) {
    var opts = options || {};
    var ready = items.filter(function (it) { return it.status === 'ready'; });
    var reading = items.some(function (it) { return it.status === 'reading'; });
    var badRange = ready.some(function (it) { return Boolean(it.rangeError); });
    var errors = items.filter(function (it) { return it.status === 'error'; });

    var totalPages = 0;
    ready.forEach(function (it) {
      if (!it.rangeError) {
        var parsed = validationFor(it);
        if (parsed.ok) totalPages += parsed.pages.length;
      }
    });

    mergeBtn.disabled = merging || !ready.length || badRange;
    clearBtn.disabled = merging || !items.length;

    if (opts.keepMessage) return;

    if (!items.length) {
      setStatus('', '');
    } else if (merging) {
      setStatus('Building the PDF…', '');
    } else if (reading) {
      setStatus('Reading PDF' + (items.length > 1 ? 's' : '') + '…', '');
    } else if (!ready.length) {
      setStatus('No valid PDFs yet — remove the files that could not be read.', 'error');
    } else if (badRange) {
      setStatus('Fix the page range marked in red to continue.', 'error');
    } else if (errors.length) {
      setStatus(ready.length + (ready.length === 1 ? ' file' : ' files') + ' ready · ' + totalPages + (totalPages === 1 ? ' page' : ' pages') + ' to output. ' + errors.length + ' file' + (errors.length === 1 ? ' was' : 's were') + ' skipped.', 'warn');
    } else {
      setStatus(ready.length + (ready.length === 1 ? ' file' : ' files') + ' ready · ' + totalPages + (totalPages === 1 ? ' page' : ' pages') + ' to output.', '');
    }
  }

  function addFiles(fileList) {
    if (!fileList || !fileList.length) return;
    var lib = getPdfLib();
    if (!lib) {
      setStatus('The PDF engine (pdf-lib) did not load. Reload the page and try again.', 'error');
      return;
    }
    var added = 0;
    var skipped = 0;
    for (var i = 0; i < fileList.length; i++) {
      var file = fileList[i];
      if (!isPdfFile(file)) { skipped++; continue; }
      var item = {
        id: nextId++,
        file: file,
        name: file.name || 'document.pdf',
        size: file.size || 0,
        pageCount: 0,
        status: 'reading',
        error: null,
        range: '',
        rangeError: null,
        selectedPages: null
      };
      items.push(item);
      added++;
      loadItem(item, file, lib);
    }
    if (added) {
      setStatus('', '');
      renderList();
    }
    if (skipped) {
      setStatus(skipped + ' file' + (skipped === 1 ? ' was' : 's were') + ' skipped — only .pdf files can be merged.', 'warn');
    }
  }

  function loadItem(item, file, lib) {
    readArrayBuffer(file).then(function (buffer) {
      return lib.PDFDocument.load(buffer, { updateMetadata: false });
    }).then(function (doc) {
      item.pageCount = doc.getPageCount();
      if (!item.pageCount) throw new Error('This PDF has no pages.');
      item.status = 'ready';
      item.selectedPages = validationFor(item).pages;
    }).catch(function (err) {
      item.status = 'error';
      var msg = (err && err.message) ? String(err.message) : '';
      if (/encrypt|password/i.test(msg)) item.error = 'Password-protected PDFs are not supported — remove this file.';
      else item.error = 'Could not read this PDF — it may be damaged — remove this file.';
    }).then(function () {
      var idx = items.indexOf(item);
      if (idx === -1) return; // removed while reading
      var active = document.activeElement;
      var wasInRange = active && active.classList && active.classList.contains('js-range');
      if (!wasInRange) renderList();
      else updateControls();
    });
  }

  function parseRangeFromInput(inputEl) {
    var article = inputEl.closest('.pdf-item');
    if (!article) return;
    var id = parseInt(article.getAttribute('data-id'), 10);
    var item = null;
    for (var i = 0; i < items.length; i++) if (items[i].id === id) { item = items[i]; break; }
    if (!item || item.status !== 'ready') return;
    item.range = inputEl.value;
    var parsed = core.parsePageRanges(item.range, item.pageCount);
    if (parsed.ok) {
      item.rangeError = null;
      item.selectedPages = parsed.pages;
    } else {
      item.rangeError = parsed.error;
      item.selectedPages = [];
    }
    inputEl.classList.toggle('is-invalid', Boolean(item.rangeError));
    if (item.rangeError) inputEl.setAttribute('aria-invalid', 'true');
    else inputEl.removeAttribute('aria-invalid');
    var metaEl = document.getElementById('pdf-meta-' + item.id);
    if (metaEl) metaEl.textContent = metaText(item);
    article.classList.toggle('has-error', Boolean(item.rangeError));
    updateControls();
  }

  function clearResult() {
    if (result && result.url) URL.revokeObjectURL(result.url);
    result = null;
    resultEl.hidden = true;
  }

  function showResult(downloadNow) {
    if (!result) return;
    resultTitleEl.textContent = result.name + ' is ready';
    resultMetaEl.textContent = result.pages + (result.pages === 1 ? ' page' : ' pages') + ' · ' + core.formatBytes(result.bytes) + ' · created on this device';
    resultDlEl.href = result.url;
    resultDlEl.setAttribute('download', result.name);
    resultEl.hidden = false;
    if (downloadNow) {
      var a = document.createElement('a');
      a.href = result.url;
      a.download = result.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  }

  function mergeAll() {
    if (merging) return;
    var lib = getPdfLib();
    if (!lib) {
      setStatus('The PDF engine (pdf-lib) did not load. Reload the page and try again.', 'error');
      return;
    }
    var ready = items.filter(function (it) { return it.status === 'ready' && !it.rangeError; });
    if (!ready.length) return;

    merging = true;
    mergeBtn.textContent = 'Merging…';
    updateControls();
    clearResult();
    var successEl = $('pdf-success');
    if (successEl) successEl.hidden = true;

    var out;
    var totalPages = 0;
    lib.PDFDocument.create().then(function (doc) {
      out = doc;
      var chain = Promise.resolve();
      ready.forEach(function (item) {
        chain = chain.then(function () {
          return readArrayBuffer(item.file).then(function (buffer) {
            return lib.PDFDocument.load(buffer, { updateMetadata: false });
          }).then(function (src) {
            var parsed = core.parsePageRanges(item.range, src.getPageCount());
            if (!parsed.ok) throw new Error(item.name + ': ' + parsed.error);
            return out.copyPages(src, parsed.pages).then(function (copied) {
              copied.forEach(function (page) { out.addPage(page); });
              totalPages += parsed.pages.length;
            });
          });
        });
      });
      return chain;
    }).then(function () {
      out.setProducer('FluxLabs Tools — PDF Merge (getfluxlabs.com/tools/pdf-merge/)');
      out.setCreator('FluxLabs Tools — PDF Merge');
      out.setSubject('Merged locally in the browser with FluxLabs Tools');
      return out.save({ useObjectStreams: true });
    }).then(function (bytes) {
      var blob = new Blob([bytes], { type: 'application/pdf' });
      result = {
        url: URL.createObjectURL(blob),
        name: core.resultName(ready, totalPages),
        pages: totalPages,
        bytes: blob.size
      };
      showResult(true);
      setStatus('Merged ' + ready.length + (ready.length === 1 ? ' file' : ' files') + ' into ' + totalPages + (totalPages === 1 ? ' page' : ' pages') + ' — ' + result.name + '.', 'ok');
      if (global.FluxUI && typeof global.FluxUI.showLocalSuccess === 'function') {
        global.FluxUI.showLocalSuccess('pdf-success', { href: '/tools/', label: 'More free FluxLabs tools' });
      }
    }).catch(function (err) {
      var msg = (err && err.message) ? err.message : 'unknown error';
      setStatus('Could not merge: ' + msg, 'error');
    }).then(function () {
      merging = false;
      mergeBtn.textContent = 'Merge PDFs';
      updateControls({ keepMessage: true });
    });
  }

  function clearAll() {
    clearResult();
    items = [];
    renderList();
    setStatus('', '');
  }

  function init() {
    dropEl = $('pdf-drop');
    fileInput = $('pdf-file');
    dzTitle = $('pdf-dz-title');
    dzLink = $('pdf-dz-link');
    dzHint = $('pdf-dz-hint');
    listEl = $('pdf-list');
    emptyEl = $('pdf-empty');
    statusEl = $('pdf-status');
    mergeBtn = $('pdf-merge');
    clearBtn = $('pdf-clear');
    resultEl = $('pdf-result');
    resultTitleEl = $('pdf-result-title');
    resultMetaEl = $('pdf-result-meta');
    resultDlEl = $('pdf-result-download');
    if (!dropEl || !fileInput) return;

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

    listEl.addEventListener('input', function (e) {
      if (e.target && e.target.classList && e.target.classList.contains('js-range')) {
        parseRangeFromInput(e.target);
      }
    });

    listEl.addEventListener('click', function (e) {
      var target = e.target;
      if (!target || !target.closest) return;
      var article = target.closest('.pdf-item');
      if (!article) return;
      var id = parseInt(article.getAttribute('data-id'), 10);
      var idx = -1;
      for (var i = 0; i < items.length; i++) if (items[i].id === id) { idx = i; break; }
      if (idx === -1) return;

      if (target.closest('.js-remove')) {
        items.splice(idx, 1);
        renderList();
        return;
      }
      if (target.closest('.js-move-up')) {
        items = core.moveItem(items, idx, -1);
        renderList('[data-id="' + id + '"] .js-move-up');
        return;
      }
      if (target.closest('.js-move-down')) {
        items = core.moveItem(items, idx, 1);
        renderList('[data-id="' + id + '"] .js-move-down');
      }
    });

    mergeBtn.addEventListener('click', mergeAll);
    clearBtn.addEventListener('click', clearAll);

    renderList();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
