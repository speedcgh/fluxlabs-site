/* ==========================================================================
   FluxLabs Tools — hub page logic (tools/hub.js)
   Reads the single registry tools/tools.json and renders:
   - category chips (wrap, multi-select), live search, auto-fill tool grid
   - "Recently used" strip + pinned favorites (FluxState)
   - license status strip + FluxBridge / FluxLabs Mirror promo line that
     reacts to entitlements (Active hides the purchase prompt)
   ========================================================================== */

(function () {
  'use strict';

  var FS = window.FluxState;
  var doc = document;

  var ICONS = {
    subtitles: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 12.5h4.5M13.5 12.5H17M7 15.5h2.5M11.5 15.5H17"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="M21 16l-5-5-4 4-2-2-5 5"/></svg>',
    pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h7l5 5v12a1 1 0 01-1 1H7a1 1 0 01-1-1V4a1 1 0 011-1z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/></svg>',
    qr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h3M20 17v4"/></svg>',
    fallback: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a4 4 0 00-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 005.4-5.4l-2.6 2.6-2-2 2.6-2.6z"/></svg>'
  };

  var STAR_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>';
  var CHECK_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>';

  var registry = null;      // parsed tools.json
  var toolById = {};
  var catLabelById = {};
  var query = '';
  var selected = {};        // categoryId -> true (multi-select)
  var pendingFavFocus = null;
  var loadFailed = false;

  var gridEl, countEl, chipsEl, recentEl, searchEl, searchClearEl, emptyEl, emptyTextEl, clearFiltersEl, licenseStripEl, promoEl, filterNoteEl;

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function iconFor(name) {
    return ICONS[name] || ICONS.fallback;
  }

  function readUrlState() {
    try {
      var params = new URLSearchParams(window.location.search);
      query = params.get('q') || '';
      var cats = (params.get('cat') || '').split(',');
      selected = {};
      cats.forEach(function (c) {
        if (c && registry && catLabelById[c]) selected[c] = true;
      });
    } catch (e) { /* ignore */ }
  }

  function writeUrlState() {
    try {
      var params = new URLSearchParams();
      if (query) params.set('q', query);
      var cats = Object.keys(selected).filter(function (c) { return catLabelById[c]; });
      if (cats.length) params.set('cat', cats.join(','));
      var qs = params.toString();
      var next = window.location.pathname + (qs ? '?' + qs : '') + window.location.hash;
      window.history.replaceState(null, '', next);
    } catch (e) { /* history may be unavailable in some previews */ }
  }

  function selectedCats() {
    return Object.keys(selected).filter(function (c) { return selected[c] && catLabelById[c]; });
  }

  function matchesQuery(tool, q) {
    if (!q) return true;
    var hay = [
      tool.title, tool.desc, tool.longDesc || '', tool.category, catLabelById[tool.category] || '',
      (tool.keywords || []).join(' ')
    ].join(' ').toLowerCase();
    var terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    for (var i = 0; i < terms.length; i++) {
      if (hay.indexOf(terms[i]) === -1) return false;
    }
    return true;
  }

  function filteredTools() {
    var cats = selectedCats();
    var list = (registry.tools || []).filter(function (tool) {
      if (cats.length && cats.indexOf(tool.category) === -1) return false;
      return matchesQuery(tool, query);
    });
    var favs = FS.getFavorites();
    return list.map(function (tool, idx) {
      return { tool: tool, idx: idx, pinned: favs.indexOf(tool.id) !== -1 };
    }).sort(function (a, b) {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return a.idx - b.idx;
    }).map(function (x) { return x.tool; });
  }

  function renderChips() {
    var tools = registry.tools || [];
    var counts = {};
    tools.forEach(function (t) { counts[t.category] = (counts[t.category] || 0) + 1; });
    var cats = selectedCats();
    var html = '<button type="button" class="chip" data-cat="__all" aria-pressed="' + (cats.length === 0 ? 'true' : 'false') + '">All <span class="chip-count">' + tools.length + '</span></button>';
    (registry.categories || []).forEach(function (cat) {
      var n = counts[cat.id] || 0;
      if (!n) return;
      var on = selected[cat.id] ? 'true' : 'false';
      html += '<button type="button" class="chip" data-cat="' + esc(cat.id) + '" aria-pressed="' + on + '">' +
        esc(cat.label) + ' <span class="chip-count">' + n + '</span></button>';
    });
    chipsEl.innerHTML = html;
  }

  function renderGrid() {
    if (!registry) return;
    var list = filteredTools();
    var counts = FS.getCounts();
    var favs = FS.getFavorites();

    if (loadFailed) {
      gridEl.innerHTML = '<div class="empty-state"><p>Could not load the tool list. Check your connection and retry.</p><button type="button" class="btn btn-ghost btn-sm" id="retry-load">Retry</button></div>';
      return;
    }

    if (!list.length) {
      gridEl.innerHTML = '';
      emptyEl.hidden = false;
      emptyTextEl.textContent = 'No tools match ' + (query ? '“' + query + '”' : 'those filters') + '.';
      return;
    }
    emptyEl.hidden = true;

    var html = '';
    list.forEach(function (tool) {
      var pinned = favs.indexOf(tool.id) !== -1;
      var used = counts[tool.id] || 0;
      var meta = '<span class="tool-open">Open tool →</span>';
      if (pinned) meta += '<span class="tool-pinned-flag">Pinned</span>';
      if (used > 0) meta += '<span class="tool-used">Used ' + used + '×</span>';
      if (tool.status && tool.status !== 'live') meta += '<span class="badge badge-warn">' + esc(tool.status) + '</span>';
      html += '<article class="tool-card" data-id="' + esc(tool.id) + '">' +
        '<span class="tool-icon">' + iconFor(tool.icon) + '</span>' +
        '<div class="tool-body">' +
          '<h3 class="tool-title"><a href="' + esc(tool.path || (tool.slug + '/')) + '">' + esc(tool.title) + '</a></h3>' +
          '<p class="tool-desc">' + esc(tool.desc) + '</p>' +
          '<div class="tool-meta">' + meta + '</div>' +
        '</div>' +
        '<button type="button" class="fav-btn" data-fav="' + esc(tool.id) + '" aria-pressed="' + (pinned ? 'true' : 'false') + '" aria-label="' + (pinned ? 'Unpin ' : 'Pin ') + esc(tool.title) + ' to the top">' + STAR_ICON + '</button>' +
      '</article>';
    });
    gridEl.innerHTML = html;

    if (pendingFavFocus) {
      var btn = gridEl.querySelector('[data-fav="' + pendingFavFocus + '"]');
      pendingFavFocus = null;
      if (btn) btn.focus();
    }
  }

  function renderCount(total, shown) {
    var n = (registry.tools || []).length;
    if (loadFailed) { countEl.textContent = 'Could not load tools'; return; }
    if (shown === total && !query && selectedCats().length === 0) {
      countEl.textContent = n + (n === 1 ? ' tool' : ' tools') + ' · all local';
    } else {
      countEl.textContent = 'Showing ' + shown + ' of ' + n + (n === 1 ? ' tool' : ' tools');
    }
  }

  function renderRecent() {
    var recent = FS.getRecent().filter(function (r) { return toolById[r.id]; }).slice(0, 6);
    if (!recent.length) {
      recentEl.hidden = true;
      recentEl.innerHTML = '';
      return;
    }
    var now = Date.now();
    var html = '<div class="recent-head">' +
      '<h2 class="recent-title">Recently used</h2>' +
      '<button type="button" class="link-btn" id="clear-recent">Clear</button>' +
      '</div><div class="recent-grid">';
    recent.forEach(function (r) {
      var tool = toolById[r.id];
      html += '<a class="recent-card" href="' + esc(tool.path || (tool.slug + '/')) + '">' +
        '<span class="tool-icon">' + iconFor(tool.icon) + '</span>' +
        '<span class="recent-body">' +
          '<span class="recent-name">' + esc(tool.title) + '</span>' +
          '<span class="recent-time">' + esc(FS.formatRelativeTime(r.at, now)) + '</span>' +
        '</span></a>';
    });
    html += '</div>';
    recentEl.innerHTML = html;
    recentEl.hidden = false;
  }

  function renderLicenseStrip() {
    var html = '<span class="license-strip-label">Your licenses</span>';
    FS.PRODUCT_ORDER.forEach(function (key) {
      var product = FS.PRODUCTS[key];
      if (!product.available) {
        html += '<span class="badge">' + esc(product.name) + ' · Free · not on sale</span>';
      } else if (FS.isActive(key)) {
        html += '<span class="badge badge-active">' + CHECK_ICON + esc(product.name) + ' · Active</span>';
      } else {
        html += '<span class="badge">' + esc(product.name) + ' · Not active</span>';
      }
    });
    var anyActive = FS.getActiveProducts().length > 0;
    html += '<button type="button" class="link-btn js-license-open" aria-haspopup="dialog" aria-controls="fl-license-sheet">' +
      (anyActive ? 'Manage licenses' : 'Activate a license') + '</button>';
    licenseStripEl.innerHTML = html;
  }

  function renderPromo() {
    var fbActive = FS.isActive('fluxbridge');
    var miActive = FS.isActive('mirror');
    if (fbActive && miActive) {
      promoEl.innerHTML = '<div class="promo-main"><p class="promo-title">You own FluxBridge and FluxLabs Mirror — thanks for supporting FluxLabs.</p>' +
        '<p class="promo-desc">Your licenses are active on this browser. All tools stay free and local.</p></div>' +
        '<div class="promo-actions"><button type="button" class="btn btn-ghost btn-sm js-license-open" aria-haspopup="dialog">Manage licenses</button></div>';
      return;
    }
    var actions = '';
    [['fluxbridge', 'FluxBridge'], ['mirror', 'FluxLabs Mirror']].forEach(function (pair) {
      var key = pair[0];
      var product = FS.PRODUCTS[key];
      if (FS.isActive(key)) {
        actions += '<span class="badge badge-active">' + CHECK_ICON + esc(product.name) + ' · Active</span>';
      } else {
        actions += '<a class="btn btn-ghost btn-sm" href="' + product.url + '">' + esc(product.name) + '</a>';
      }
    });
    promoEl.innerHTML = '<div class="promo-main">' +
      '<p class="promo-title">Need phone internet on your PC?</p>' +
      '<p class="promo-desc">FluxBridge shares your phone\'s internet over USB. FluxLabs Mirror puts your Android on your PC. Both are free to try.</p>' +
      '</div><div class="promo-actions">' + actions + '</div>';
  }

  function renderAll() {
    if (!registry) return;
    var list = filteredTools();
    renderChips();
    renderGrid();
    renderCount((registry.tools || []).length, list.length);
    renderRecent();
    renderLicenseStrip();
    renderPromo();

    var hasFilter = Boolean(query) || selectedCats().length > 0;
    clearFiltersEl.hidden = !hasFilter;
    searchClearEl.hidden = !query;
    if (searchEl.value !== query) searchEl.value = query;

    var cats = selectedCats();
    if (cats.length) {
      filterNoteEl.textContent = 'Filtering: ' + cats.map(function (c) { return catLabelById[c]; }).join(' + ') + ' — click a category again to remove it.';
    } else if (query) {
      filterNoteEl.textContent = 'Searching all tools for “' + query + '”.';
    } else {
      filterNoteEl.textContent = 'Select one or more categories to narrow the list.';
    }
  }

  function clearFilters() {
    query = '';
    selected = {};
    writeUrlState();
    renderAll();
  }

  function bindEvents() {
    searchEl.addEventListener('input', function () {
      query = searchEl.value.trim();
      writeUrlState();
      renderAll();
    });
    searchClearEl.addEventListener('click', function () {
      query = '';
      searchEl.value = '';
      writeUrlState();
      renderAll();
      searchEl.focus();
    });

    chipsEl.addEventListener('click', function (e) {
      var chip = e.target.closest ? e.target.closest('.chip') : null;
      if (!chip) return;
      var cat = chip.getAttribute('data-cat');
      if (cat === '__all') {
        selected = {};
      } else if (selected[cat]) {
        delete selected[cat];
      } else {
        selected[cat] = true;
      }
      writeUrlState();
      renderAll();
      // keep keyboard focus on the chip that was pressed
      var again = chipsEl.querySelector('[data-cat="' + cat + '"]');
      if (again) again.focus();
    });

    gridEl.addEventListener('click', function (e) {
      var favBtn = e.target.closest ? e.target.closest('.fav-btn') : null;
      if (favBtn) {
        e.preventDefault();
        pendingFavFocus = favBtn.getAttribute('data-fav');
        FS.toggleFavorite(pendingFavFocus);
        return;
      }
      var retry = e.target.closest ? e.target.closest('#retry-load') : null;
      if (retry) {
        loadTools();
      }
    });

    recentEl.addEventListener('click', function (e) {
      var clearBtn = e.target.closest ? e.target.closest('#clear-recent') : null;
      if (clearBtn) FS.clearRecent();
    });

    clearFiltersEl.addEventListener('click', clearFilters);
    document.getElementById('empty-clear').addEventListener('click', clearFilters);

    window.addEventListener('fluxlabs:statechange', function () {
      renderAll();
    });
  }

  function loadTools() {
    loadFailed = false;
    return fetch('tools.json', { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (data) {
      if (!data || !Array.isArray(data.tools)) throw new Error('Bad registry');
      registry = data;
      toolById = {};
      catLabelById = {};
      (data.categories || []).forEach(function (c) { catLabelById[c.id] = c.label; });
      data.tools.forEach(function (t) { toolById[t.id] = t; });
      readUrlState();
      renderAll();
    }).catch(function () {
      loadFailed = true;
      renderGrid();
      countEl.textContent = 'Could not load tools';
    });
  }

  function init() {
    gridEl = document.getElementById('tool-grid');
    countEl = document.getElementById('hub-count');
    chipsEl = document.getElementById('category-chips');
    recentEl = document.getElementById('recent-block');
    searchEl = document.getElementById('tool-search');
    searchClearEl = document.getElementById('search-clear');
    emptyEl = document.getElementById('empty-state');
    emptyTextEl = document.getElementById('empty-text');
    clearFiltersEl = document.getElementById('clear-filters');
    licenseStripEl = document.getElementById('license-strip');
    promoEl = document.getElementById('promo-line');
    filterNoteEl = document.getElementById('hub-filter-note');
    if (!gridEl) return;
    bindEvents();
    loadTools();
  }

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
