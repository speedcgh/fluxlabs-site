/* ==========================================================================
   FluxLabs Tools — hub page logic (tools/hub.js)
   Simple UI (2026-12-28, docs/fluxlabs-simple-ui-benchmark-2026-12-28.md):
   hero -> search -> folded category filter (<details>) -> ONE unified card grid.
   Reads the single registry tools/tools.json and renders:
   - category chips (wrap, multi-select, inside <details id="chip-details">,
     auto-opened when a filter is active), live search, auto-fill tool grid
   - "Recently used" strip + pinned favorites (FluxState)
   - context bar (#from-banner): a quiet 48px bar when the visitor arrives
     with ?from=fluxbridge|mirror (hidden on the ?intent=pro purchase screen)
   - payment panel (#pro-panel inside #pro-section):
       ?intent=pro  -> single-product upgrade panel: H1 + one-line lead, a flat
                       two-column compare (what changes | your plan) and the
                       three actions: Yearly / Monthly / Activate key.
                       When the product is already active: ACTIVE panel
                       (Manage license / Open <product>, no price buttons).
                       Mobile (<=760px) gets a sticky price CTA.
       ?from= only  -> compact product strip (Upgrade to Pro -> / Manage license)
       neither      -> hidden (new visitors see the unified grid first)
   - ONE unified grid (#tool-grid) of .fl-card cards — no separate product box:
       default "All"  -> FluxBridge, FluxLabs Mirror, then the 7 free tools
                         (9 cards = a complete 3x3 square on desktop)
       filter/search  -> category filter narrows to the matching free tools;
                         a text search also keeps a product card when its own
                         name/description matches
     Product cards use the exact same .fl-card anatomy as the free-tool cards
     and differ only by the FREE vs green ✓ PRO badge and the action
     (Open → to the product's own page; active cards also show Manage license).
   - a quiet one-line "Already bought? Activate a license" link under the grid
     (#grid-quiet, hidden on ?intent=pro where the panel already offers it)
   URL context (from, intent) is preserved whenever search / category filters
   are written to the URL, and carried into internal tool links.
   ========================================================================== */

(function (global) {
  'use strict';

  var FS = global.FluxState;
  var doc = global.document || null;
  var I18N = global.FluxI18n || null;

  function tr(key, vars, fallback) {
    if (I18N && typeof I18N.t === 'function') return I18N.t(key, vars, fallback);
    return fallback !== undefined ? fallback : key;
  }

  function catLabel(id) {
    return tr('cat.' + id, null, catLabelById[id] || id);
  }

  function toolTitle(tool) {
    return tr('tool.' + tool.id + '.title', null, tool.title);
  }

  function toolDesc(tool) {
    return tr('tool.' + tool.id + '.desc', null, tool.desc);
  }

  /* Localized product copy (FROM_INFO keeps the verified English copy for tests). */
  function pInfo(key, field, fallback) {
    return tr('product.' + key + '.' + field, null, fallback);
  }

  var ICONS = {
    subtitles: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 12.5h4.5M13.5 12.5H17M7 15.5h2.5M11.5 15.5H17"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="M21 16l-5-5-4 4-2-2-5 5"/></svg>',
    pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h7l5 5v12a1 1 0 01-1 1H7a1 1 0 01-1-1V4a1 1 0 011-1z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/></svg>',
    qr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h3M20 17v4"/></svg>',
    network: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v8"/><path d="M8 7l4-4 4 4"/><rect x="6" y="11" width="12" height="6" rx="1.5"/><path d="M4 21h16M9 17v4M15 17v4"/></svg>',
    display: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><rect x="9" y="7" width="6" height="6" rx="1"/><path d="M8 20h8M12 16v4"/></svg>',
    fallback: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a4 4 0 00-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 005.4-5.4l-2.6 2.6-2-2 2.6-2.6z"/></svg>'
  };

  var PRODUCT_ICONS = {
    fluxbridge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12a10 10 0 0114 0"/><path d="M8.5 15.5a5 5 0 017 0"/><circle cx="12" cy="19" r="1"/></svg>',
    mirror: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>'
  };

  /* Context allowed in ?from= (anything else is ignored). Benefit copy is
     taken verbatim from the live product pages (index.html #pricing and
     mirror/index.html #pricing) — keep it in sync with those pages. */
  var FROM_INFO = {
    fluxbridge: {
      key: 'fluxbridge',
      name: 'GetFluxLabs Bridge',
      backHref: '/',
      backLabel: 'Back to GetFluxLabs Bridge ↗',
      activateLabel: 'Activate GetFluxLabs Bridge key',
      pageHref: '/',
      pageLabel: 'GetFluxLabs Bridge page →',
      openLabel: 'Open GetFluxLabs Bridge →',
      upgradeTitle: 'Upgrade GetFluxLabs Bridge to Pro',
      upgradeLead: 'Stop refilling every 30 minutes. Unlimited connection time, no ads.',
      desc: "Share your phone's internet with your PC over one USB cable.",
      devices: 'Up to 2 devices',
      freePlanTitle: 'Your plan · FREE',
      freePlan: [
        '30-minute sessions · full speed',
        'Watch an ad to add another 30 minutes',
        'Ads in the app window'
      ],
      proTitle: 'GetFluxLabs Bridge Pro — what changes',
      proBenefits: [
        'Unlimited connection time',
        'No ads, compact window',
        'Keep the connection in the system tray',
        'Activate on up to 2 devices per key'
      ]
    },
    mirror: {
      key: 'mirror',
      name: 'GetFluxLabs Mirror',
      backHref: '/mirror/',
      backLabel: 'Back to GetFluxLabs Mirror ↗',
      activateLabel: 'Activate GetFluxLabs Mirror key',
      pageHref: '/mirror/',
      pageLabel: 'GetFluxLabs Mirror page →',
      openLabel: 'Open GetFluxLabs Mirror →',
      upgradeTitle: 'Upgrade GetFluxLabs Mirror to Pro',
      upgradeLead: 'Stop refilling every 30 minutes. 1440p, 60–120 fps, no sponsor card.',
      desc: 'Mirror your Android phone or TV on your PC over USB.',
      devices: 'Up to 2 PCs',
      freePlanTitle: 'Your plan · FREE',
      freePlan: [
        '30-minute sessions · 1080p / 30 fps',
        'Sponsor card in the app',
        'Refill +30 min from the sponsor page'
      ],
      proTitle: 'GetFluxLabs Mirror Pro — what changes',
      proBenefits: [
        'Up to 1440p / native resolution and 60–120 fps',
        'Up to 24 Mbps bitrate for crisp text and video',
        'Screenshots and background MP4 recording',
        'TV remote Pro presets, no sponsor card, unlimited sessions',
        'Activate on up to 2 PCs per key'
      ]
    }
  };

  var PRODUCT_ORDER = ['fluxbridge', 'mirror'];

  /* Official Creem checkout URLs — the exact live links on index.html
     (FluxBridge) and mirror/index.html (FluxLabs Mirror). Never invent or
     change these here; keep them in sync with those pages. */
  var PRODUCT_PLANS = {
    fluxbridge: [
      { id: 'monthly', label: 'Monthly $4.99', ctaLabel: 'Monthly $4.99', url: 'https://www.creem.io/product/prod_29dGk7mtOGbMMFWZSmTxFZ' },
      { id: 'yearly', label: 'Yearly $29.99', ctaLabel: 'Yearly $29.99 · $2.49/mo · Save 50%', url: 'https://www.creem.io/product/prod_5OAM3ITEUefk5zYvTBhrwA' }
    ],
    mirror: [
      { id: 'monthly', label: 'Monthly $4.99', ctaLabel: 'Monthly $4.99', url: 'https://www.creem.io/product/prod_6tl5NIu9KcRu3ec9v7KMkv' },
      { id: 'yearly', label: 'Yearly $29.99', ctaLabel: 'Yearly $29.99 · $2.49/mo · Save 50%', url: 'https://www.creem.io/product/prod_2SkeHU1KkUg8No2md0Q4MQ' }
    ]
  };

  var STAR_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>';
  var CHECK_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>';
  var WARN_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17.5v.01"/></svg>';

  var registry = null;      // parsed tools.json
  var toolById = {};
  var catLabelById = {};
  var query = '';
  var selected = {};        // categoryId -> true (multi-select)
  var fromProduct = '';     // normalized ?from= value (fluxbridge|mirror|mic|hub) or ''
  var intent = '';          // 'pro' or ''
  var pendingFavFocus = null;
  var loadFailed = false;

  var gridEl, countEl, chipsEl, recentEl, searchEl, searchClearEl, emptyEl, emptyTextEl, clearFiltersEl, filterNoteEl, subrowEl;
  var fromBannerEl, proSectionEl, proPanelEl, stickyEl;
  var chipDetailsEl = null, chipSummaryEl = null;
  var mobileMq = null;

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function iconFor(name) {
    return ICONS[name] || ICONS.fallback;
  }

  function normalizeFrom(value) {
    var v = String(value === null || value === undefined ? '' : value).trim().toLowerCase();
    return (v === 'fluxbridge' || v === 'mirror' || v === 'mic' || v === 'hub') ? v : '';
  }

  function normalizeIntent(value) {
    var v = String(value === null || value === undefined ? '' : value).trim().toLowerCase();
    return v === 'pro' ? 'pro' : '';
  }

  function activeFrom() {
    return FROM_INFO[fromProduct] || null;
  }

  /* 'A-pro'  = ?intent=pro (single-product upgrade / active panel)
     'A-from' = ?from=<product> without intent (compact product strip)
     'B'      = new visitor (hero -> unified grid: products + free tools) */
  function trackName() {
    if (intent === 'pro') return 'A-pro';
    if (activeFrom()) return 'A-from';
    return 'B';
  }

  function panelKey() {
    var info = activeFrom();
    if (info) return info.key;
    if (intent === 'pro') return 'fluxbridge';
    return '';
  }

  function otherKey(key) {
    return key === 'fluxbridge' ? 'mirror' : 'fluxbridge';
  }

  function upgradeHref(key) {
    return '?from=' + encodeURIComponent(key) + '&intent=pro';
  }

  function isMobileView() {
    return mobileMq ? mobileMq.matches : false;
  }

  /* Canonical query string for the hub URL state. from / intent are kept on
     every rewrite so filter and search changes never drop the context. */
  function buildQueryString(q, cats, from, intentValue) {
    var parts = [];
    if (q) parts.push('q=' + encodeURIComponent(q));
    if (cats && cats.length) parts.push('cat=' + cats.map(function (c) { return encodeURIComponent(c); }).join(','));
    if (from) parts.push('from=' + encodeURIComponent(from));
    if (intentValue) parts.push('intent=' + encodeURIComponent(intentValue));
    return parts.join('&');
  }

  function contextQuery() {
    var parts = [];
    if (fromProduct) parts.push('from=' + encodeURIComponent(fromProduct));
    if (intent) parts.push('intent=' + encodeURIComponent(intent));
    if (I18N && typeof I18N.getSource === 'function' && I18N.getSource() === 'query') {
      parts.push('lang=' + encodeURIComponent(I18N.getLang()));
    }
    return parts.join('&');
  }

  /* Append the from/intent context to internal (relative) links. */
  function withContext(href) {
    if (!href) return href;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\?)/i.test(href)) return href;
    var q = contextQuery();
    if (!q) return href;
    return href + (href.indexOf('?') === -1 ? '?' + q : '&' + q);
  }

  function readContextFromUrl() {
    try {
      var params = new URLSearchParams(global.location.search);
      fromProduct = normalizeFrom(params.get('from'));
      intent = normalizeIntent(params.get('intent'));
    } catch (e) {
      fromProduct = '';
      intent = '';
    }
  }

  function readUrlState() {
    try {
      var params = new URLSearchParams(global.location.search);
      query = params.get('q') || '';
      var cats = (params.get('cat') || '').split(',');
      selected = {};
      cats.forEach(function (c) {
        if (c && registry && catLabelById[c]) selected[c] = true;
      });
      fromProduct = normalizeFrom(params.get('from'));
      intent = normalizeIntent(params.get('intent'));
    } catch (e) { /* ignore */ }
  }

  function writeUrlState() {
    try {
      var cats = Object.keys(selected).filter(function (c) { return catLabelById[c]; });
      var qs = buildQueryString(query, cats, fromProduct, intent);
      var langParam = '';
      try { langParam = new URLSearchParams(global.location.search).get('lang') || ''; } catch (e0) { langParam = ''; }
      if (langParam) qs = qs ? (qs + '&lang=' + encodeURIComponent(langParam)) : ('lang=' + encodeURIComponent(langParam));
      var next = global.location.pathname + (qs ? '?' + qs : '') + global.location.hash;
      global.history.replaceState(null, '', next);
    } catch (e) { /* history may be unavailable in some previews */ }
  }

  function selectedCats() {
    return Object.keys(selected).filter(function (c) { return selected[c] && catLabelById[c]; });
  }

  function matchesQuery(tool, q) {
    if (!q) return true;
    var hay = [
      toolTitle(tool), toolDesc(tool), tool.title, tool.desc, tool.longDesc || '', tool.category, catLabel(tool.category),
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
    var srcInfo = activeFrom();
    return list.map(function (tool, idx) {
      return {
        tool: tool,
        idx: idx,
        pinned: favs.indexOf(tool.id) !== -1,
        related: Boolean(srcInfo && tool.relatedProduct === srcInfo.key)
      };
    }).sort(function (a, b) {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.related !== b.related) return a.related ? -1 : 1;
      return a.idx - b.idx;
    }).map(function (x) { return x.tool; });
  }

  function matchesProductQuery(key, q) {
    if (!q) return true;
    var info = FROM_INFO[key];
    if (!info) return false;
    var hay = [info.name, info.desc, key, 'fluxlabs'].join(' ').toLowerCase();
    var terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    for (var i = 0; i < terms.length; i++) {
      if (hay.indexOf(terms[i]) === -1) return false;
    }
    return true;
  }

  /* The single unified grid: FluxBridge + FluxLabs Mirror lead the default
     "All" state, then the free tools follow directly (9 cards = 3x3 on
     desktop). A category filter narrows to the matching free tools only, and
     a text search also keeps a product card when its own name/description
     matches. */
  function gridItems() {
    var cats = selectedCats();
    var items = [];
    if (registry && !cats.length) {
      PRODUCT_ORDER.forEach(function (key) {
        if (matchesProductQuery(key, query)) items.push({ kind: 'product', key: key });
      });
    }
    filteredTools().forEach(function (tool) { items.push({ kind: 'tool', tool: tool }); });
    return items;
  }

  function renderChips() {
    var tools = registry.tools || [];
    var counts = {};
    tools.forEach(function (t) { counts[t.category] = (counts[t.category] || 0) + 1; });
    var cats = selectedCats();
    var total = tools.length + PRODUCT_ORDER.length;
    var html = '<button type="button" class="chip" data-cat="__all" aria-pressed="' + (cats.length === 0 ? 'true' : 'false') + '">' + esc(tr('hub.chipAll', null, 'All')) + ' <span class="chip-count">' + total + '</span></button>';
    (registry.categories || []).forEach(function (cat) {
      var n = counts[cat.id] || 0;
      if (!n) return;
      var on = selected[cat.id] ? 'true' : 'false';
      html += '<button type="button" class="chip" data-cat="' + esc(cat.id) + '" aria-pressed="' + on + '">' +
        esc(catLabel(cat.id)) + ' <span class="chip-count">' + n + '</span></button>';
    });
    chipsEl.innerHTML = html;
  }

  function toolCardHtml(tool, counts, favs, srcInfo) {
    var toolId = tool.id;
    var pinned = favs.indexOf(toolId) !== -1;
    var used = counts[toolId] || 0;
    var related = Boolean(srcInfo && tool.relatedProduct === srcInfo.key);
    var title = toolTitle(tool);
    var meta = '';
    if (related) meta += '<span class="badge badge-for for-product">' + esc(tr('common.forProduct', { name: srcInfo.name }, 'For ' + srcInfo.name)) + '</span>';
    if (pinned) meta += '<span class="fl-card-tag tool-pinned-flag">' + esc(tr('common.pinned', null, 'Pinned')) + '</span>';
    if (used > 0) meta += '<span class="fl-card-tag tool-used">' + esc(tr('common.usedTimes', { n: used }, 'Used ' + used + '×')) + '</span>';
    if (tool.status && tool.status !== 'live') meta += '<span class="badge badge-warn">' + esc(tool.status) + '</span>';
    var favAria = pinned
      ? tr('common.unpinAria', { name: title }, 'Unpin ' + title + ' to the top')
      : tr('common.pinAria', { name: title }, 'Pin ' + title + ' to the top');
    return '<article class="fl-card" data-id="' + esc(toolId) + '">' +
      '<span class="tool-icon" aria-hidden="true">' + iconFor(tool.icon) + '</span>' +
      '<div class="fl-card-body">' +
        '<h3 class="fl-card-name"><a href="' + esc(withContext(tool.path || (tool.slug + '/'))) + '">' + esc(title) + '</a></h3>' +
        '<p class="fl-card-desc">' + esc(toolDesc(tool)) + '</p>' +
        '<span class="fl-card-foot">' + meta + '<span class="fl-card-cta">' + esc(tr('common.openTool', null, 'Open tool →')) + '</span></span>' +
      '</div>' +
      '<button type="button" class="fav-btn" data-fav="' + esc(toolId) + '" aria-pressed="' + (pinned ? 'true' : 'false') + '" aria-label="' + esc(favAria) + '">' + STAR_ICON + '</button>' +
    '</article>';
  }

  function renderGrid(items) {
    if (!registry) return;
    var list = items || gridItems();
    var counts = FS.getCounts();
    var favs = FS.getFavorites();
    var srcInfo = activeFrom();

    if (loadFailed) {
      gridEl.innerHTML = '<div class="empty-state"><p>' + esc(tr('hub.loadFailed', null, 'Could not load the tool list. Check your connection and retry.')) + '</p><button type="button" class="btn btn-ghost btn-sm" id="retry-load">' + esc(tr('common.retry', null, 'Retry')) + '</button></div>';
      return;
    }

    if (!list.length) {
      gridEl.innerHTML = '';
      emptyEl.hidden = false;
      emptyTextEl.textContent = query
        ? tr('hub.noMatchQuery', { q: query }, 'No tools match “' + query + '”.')
        : tr('hub.noMatchFilters', null, 'No tools match those filters.');
      return;
    }
    emptyEl.hidden = true;

    var html = '';
    list.forEach(function (item) {
      if (item.kind === 'product') {
        html += productCardHtml(item.key);
      } else {
        html += toolCardHtml(item.tool, counts, favs, srcInfo);
      }
    });
    gridEl.innerHTML = html;

    if (pendingFavFocus) {
      var btn = gridEl.querySelector('[data-fav="' + pendingFavFocus + '"]');
      pendingFavFocus = null;
      if (btn) btn.focus();
    }
  }

  function renderCount(items) {
    var nTools = (registry.tools || []).length;
    var total = nTools + PRODUCT_ORDER.length;
    if (loadFailed) { countEl.textContent = tr('hub.loadFailedShort', null, 'Could not load tools'); return; }
    if (!query && selectedCats().length === 0) {
      countEl.textContent = tr('hub.countAll', { apps: PRODUCT_ORDER.length, tools: nTools }, PRODUCT_ORDER.length + ' apps · ' + nTools + ' free tools · no upload');
    } else {
      countEl.textContent = tr('hub.countShowing', { shown: items ? items.length : 0, total: total }, 'Showing ' + (items ? items.length : 0) + ' of ' + total);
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
      '<h2 class="recent-title">' + esc(tr('hub.recentTitle', null, 'Recently used')) + '</h2>' +
      '<button type="button" class="link-btn" id="clear-recent">' + esc(tr('common.clear', null, 'Clear')) + '</button>' +
      '</div><div class="recent-grid">';
    recent.forEach(function (r) {
      var tool = toolById[r.id];
      html += '<a class="recent-card" href="' + esc(withContext(tool.path || (tool.slug + '/'))) + '">' +
        '<span class="tool-icon">' + iconFor(tool.icon) + '</span>' +
        '<span class="recent-body">' +
          '<span class="recent-name">' + esc(toolTitle(tool)) + '</span>' +
          '<span class="recent-time">' + esc(FS.formatRelativeTime(r.at, now)) + '</span>' +
        '</span></a>';
    });
    html += '</div>';
    recentEl.innerHTML = html;
    recentEl.hidden = false;
  }

  /* ----------------------------------------------------- status badge (P0-1) */

  function statusBadgeFor(key) {
    if (FS.isActive(key)) {
      return '<span class="badge badge-active product-status" data-status="active">' + CHECK_ICON + escapeHtmlFor(tr('common.activePro', null, 'ACTIVE · PRO')) + '</span>';
    }
    var entry = FS.getEntitlement(key);
    if (entry && entry.status === 'invalid') {
      return '<span class="badge badge-warn product-status" data-status="recheck">' + WARN_ICON + escapeHtmlFor(tr('common.needsRecheck', null, 'Needs re-check')) + '</span>';
    }
    return '<span class="badge badge-free product-status" data-status="free">' + escapeHtmlFor(tr('common.free', null, 'FREE')) + '</span>';
  }

  function activeStatusLine(key, info) {
    var entry = FS.getEntitlement(key) || {};
    var masked = entry.key ? FS.maskKey(entry.key) : '····';
    var checked = entry.checkedAt ? FS.formatDate(new Date(entry.checkedAt).toISOString()) : '—';
    var devices = pInfo(key, 'devices', info.devices);
    return '<span class="nowrap">' + esc(tr('product.statusKey', { key: masked }, 'Key ' + masked)) + '</span> · <span class="nowrap">' + esc(tr('product.statusChecked', { date: checked }, 'Checked ' + checked)) + '</span> · <span class="nowrap">' + esc(devices) + '</span>';
  }

  function planLinksHtml(key, mode) {
    var plans = PRODUCT_PLANS[key] || [];
    var yearly = null, monthly = null;
    plans.forEach(function (p) {
      if (p.id === 'yearly') yearly = p;
      else if (p.id === 'monthly') monthly = p;
    });
    var html = '';
    if (yearly) {
      var yLabel = mode === 'sticky'
        ? tr('product.planYearlySticky', null, 'Get Yearly · $29.99')
        : tr('product.planYearlyCta', null, yearly.ctaLabel);
      html += '<a class="btn btn-primary plan-btn plan-btn-yearly" href="' + esc(yearly.url) + '" target="_blank" rel="noopener" data-plan="yearly" data-product="' + esc(key) + '">' + esc(yLabel) + '</a>';
    }
    if (monthly) {
      var mLabel = tr('product.planMonthly', null, monthly.ctaLabel);
      html += '<a class="btn btn-ghost plan-btn plan-btn-monthly" href="' + esc(monthly.url) + '" target="_blank" rel="noopener" data-plan="monthly" data-product="' + esc(key) + '">' + esc(mLabel) + '</a>';
    }
    return html;
  }

  /* -------------------------------------------------------- product panel */

  function escapeHtmlFor(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function upgradePanelHtml(key, info) {
    var freeItems = info.freePlan.map(function (t, i) {
      return '<li>' + esc(pInfo(key, 'freePlan' + i, t)) + '</li>';
    }).join('');
    var proItems = info.proBenefits.map(function (t, i) {
      return '<li>' + CHECK_ICON + '<span>' + esc(pInfo(key, 'proBenefit' + i, t)) + '</span></li>';
    }).join('');
    /* Simple upgrade panel: H1 + one-line lead, a flat two-column compare
       (what changes | your plan), then the three payment actions. */
    return '<article class="product-card product-panel is-free" data-product="' + esc(key) + '" aria-label="' + esc(info.name) + ' — Free plan">' +
      '<div class="product-head">' +
        '<span class="product-mark" aria-hidden="true">' + (PRODUCT_ICONS[key] || PRODUCT_ICONS.fluxbridge) + '</span>' +
        '<div class="product-head-text">' +
          '<div class="product-title-row">' +
            '<h1 class="upgrade-title" id="pro-title" tabindex="-1">' + esc(pInfo(key, 'upgradeTitle', info.upgradeTitle)) + '</h1>' +
            '<div class="product-badges">' + statusBadgeFor(key) + '</div>' +
          '</div>' +
          '<p class="upgrade-lead">' + esc(pInfo(key, 'upgradeLead', info.upgradeLead)) + '</p>' +
        '</div>' +
      '</div>' +
      '<div class="panel-grid">' +
        '<section class="plan-box plan-box-pro" aria-label="' + esc(pInfo(key, 'proTitle', info.proTitle)) + '">' +
          '<h2 class="plan-box-title">' + esc(pInfo(key, 'proTitle', info.proTitle)) + '</h2>' +
          '<ul class="plan-list plan-list-check">' + proItems + '</ul>' +
        '</section>' +
        '<section class="plan-box plan-box-free" aria-label="' + esc(tr('product.freePlanTitle', null, info.freePlanTitle)) + '">' +
          '<h2 class="plan-box-title">' + esc(tr('product.freePlanTitle', null, info.freePlanTitle)) + '</h2>' +
          '<ul class="plan-list plan-list-free">' + freeItems + '</ul>' +
        '</section>' +
      '</div>' +
      '<div class="product-cta product-cta-upgrade">' +
        '<div class="plan-actions">' + planLinksHtml(key, 'panel') + '</div>' +
        '<button type="button" class="activate-key-link" data-open-license="' + esc(key) + '">' + esc(tr('product.activateKey', null, 'Already bought? Activate your key →')) + '</button>' +
      '</div>' +
      '<p class="pro-note">' + esc(tr('product.proNote', null, 'Secure checkout by Creem (Merchant of Record) · Sales tax/VAT calculated at checkout · Your key appears on the order confirmation page and in your email receipt.')) + '</p>' +
    '</article>';
  }

  function activePanelHtml(key, info) {
    var openLabel = pInfo(key, 'openLabel', info.openLabel);
    return '<article class="product-card product-panel is-active" data-product="' + esc(key) + '" aria-label="' + esc(info.name) + ' — Active · Pro">' +
      '<div class="product-head">' +
        '<span class="product-mark" aria-hidden="true">' + (PRODUCT_ICONS[key] || PRODUCT_ICONS.fluxbridge) + '<span class="tile-check">' + CHECK_ICON + '</span></span>' +
        '<div class="product-head-text">' +
          '<div class="product-title-row">' +
            '<h2 class="product-name">' + esc(info.name) + '</h2>' +
            '<div class="product-badges">' + statusBadgeFor(key) + '</div>' +
          '</div>' +
          '<h1 class="upgrade-title active-title" id="pro-title" tabindex="-1">' + esc(tr('product.activeOnBrowser', { name: info.name }, info.name + ' Pro is active on this browser.')) + '</h1>' +
          '<p class="active-status-line">' + activeStatusLine(key, info) + '</p>' +
        '</div>' +
      '</div>' +
      '<div class="product-cta product-cta-active">' +
        '<button type="button" class="btn btn-ghost state-manage" data-open-license="' + esc(key) + '" aria-haspopup="dialog">' + esc(tr('common.manageLicense', null, 'Manage license')) + '</button>' +
        '<a class="btn btn-ghost" href="' + esc(withContext(info.pageHref)) + '">' + esc(openLabel) + '</a>' +
      '</div>' +
    '</article>';
  }

  function productStripHtml(key, info, active) {
    var openLabel = pInfo(key, 'openLabel', info.openLabel);
    var actions;
    if (active) {
      actions = '<button type="button" class="btn btn-ghost btn-sm state-manage" data-open-license="' + esc(key) + '" aria-haspopup="dialog">' + esc(tr('common.manageLicense', null, 'Manage license')) + '</button>' +
        '<a class="promo-link" href="' + esc(withContext(info.pageHref)) + '">' + esc(openLabel) + '</a>';
    } else {
      actions = '<a class="btn btn-ghost btn-sm upgrade-link" href="' + esc(upgradeHref(key)) + '" data-upgrade="' + esc(key) + '">' + esc(tr('product.upgradeToPro', null, 'Upgrade to Pro →')) + '</a>' +
        '<a class="promo-link" href="' + esc(withContext(info.pageHref)) + '">' + esc(openLabel.replace('→', '↗')) + '</a>';
    }
    return '<article class="product-card product-strip' + (active ? ' is-active' : ' is-free') + '" data-product="' + esc(key) + '" aria-label="' + esc(info.name) + (active ? ' — Active · Pro' : ' — Free plan') + '">' +
      '<div class="product-strip-main">' +
        '<span class="product-mark" aria-hidden="true">' + (PRODUCT_ICONS[key] || PRODUCT_ICONS.fluxbridge) + (active ? '<span class="tile-check">' + CHECK_ICON + '</span>' : '') + '</span>' +
        '<div class="product-head-text">' +
          '<div class="product-title-row">' +
            '<h1 class="product-name" id="pro-title" tabindex="-1">' + esc(info.name) + '</h1>' +
            '<div class="product-badges">' + statusBadgeFor(key) + '</div>' +
          '</div>' +
          '<p class="product-desc">' + esc(pInfo(key, 'desc', info.desc)) + '</p>' +
        '</div>' +
      '</div>' +
      '<div class="product-cta product-cta-strip">' + actions + '</div>' +
    '</article>';
  }

  function renderStickyCta(key) {
    if (!stickyEl) return;
    if (!key) {
      stickyEl.hidden = true;
      stickyEl.innerHTML = '';
      if (doc.body) doc.body.classList.remove('has-sticky-cta');
      return;
    }
    stickyEl.innerHTML = '<div class="pro-sticky-inner">' + planLinksHtml(key, 'sticky') + '</div>';
    stickyEl.hidden = false;
    if (doc.body) doc.body.classList.add('has-sticky-cta');
  }

  function renderProSection() {
    if (!proPanelEl || !proSectionEl) return;
    var track = trackName();
    if (track === 'B') {
      proSectionEl.hidden = true;
      proPanelEl.innerHTML = '';
      renderStickyCta('');
      return;
    }
    var key = panelKey();
    var info = FROM_INFO[key];
    if (!info) {
      proSectionEl.hidden = true;
      proPanelEl.innerHTML = '';
      renderStickyCta('');
      return;
    }
    var active = FS.isActive(key);
    proSectionEl.hidden = false;
    if (track === 'A-from') {
      proPanelEl.innerHTML = productStripHtml(key, info, active);
    } else {
      proPanelEl.innerHTML = active ? activePanelHtml(key, info) : upgradePanelHtml(key, info);
    }
    renderStickyCta((track === 'A-pro' && !active && isMobileView()) ? key : '');
  }

  /* --------------------------------------------------- product grid cards */

  /* Hub state badge: solid green ✓ PRO vs neutral FREE. The biggest visual
     contrast on the unified grid (docs/fluxlabs-hub-launcher-spec.md §15-3). */
  function hubStateBadgeHtml(key) {
    if (FS.isActive(key)) {
      return '<span class="badge badge-active hub-state-badge" data-status="active">' + CHECK_ICON + escapeHtmlFor(tr('common.pro', null, 'PRO')) + '</span>';
    }
    var entry = FS.getEntitlement(key);
    if (entry && entry.status === 'invalid') {
      return '<span class="badge badge-warn hub-state-badge" data-status="recheck">' + WARN_ICON + escapeHtmlFor(tr('common.recheck', null, 'RECHECK')) + '</span>';
    }
    return '<span class="badge badge-free hub-state-badge" data-status="free">' + escapeHtmlFor(tr('common.free', null, 'FREE')) + '</span>';
  }

  /* FluxBridge / FluxLabs Mirror are the first two cards of the ONE unified
     grid: the exact .fl-card anatomy of the free-tool cards beside them,
     differing only by the FREE vs ✓ PRO badge and the action
     (Open → to the product's own page; Manage license too when active). */
  function productCardHtml(key) {
    var info = FROM_INFO[key];
    var active = FS.isActive(key);
    var entry = FS.getEntitlement(key);
    var status = active ? 'active' : ((entry && entry.status === 'invalid') ? 'recheck' : 'free');
    var actions;
    if (active) {
      actions = '<button type="button" class="btn btn-ghost btn-sm state-manage" data-open-license="' + esc(key) + '" aria-haspopup="dialog">' + esc(tr('common.manageLicense', null, 'Manage license')) + '</button>' +
        '<a class="fl-card-cta fl-card-open" href="' + esc(withContext(info.pageHref)) + '" data-open="' + esc(key) + '">' + esc(tr('common.openArrow', null, 'Open →')) + '</a>';
    } else {
      actions = '<a class="fl-card-cta fl-card-open" href="' + esc(withContext(info.pageHref)) + '" data-open="' + esc(key) + '">' + esc(tr('common.openArrow', null, 'Open →')) + '</a>';
    }
    return '<article class="fl-card is-product' + (active ? ' is-active' : '') + '" data-app="' + esc(key) + '" data-status="' + status + '">' +
      '<span class="tool-icon" aria-hidden="true">' + (PRODUCT_ICONS[key] || PRODUCT_ICONS.fluxbridge) + '</span>' +
      '<div class="fl-card-body">' +
        '<h3 class="fl-card-name">' + esc(info.name) + ' ' + hubStateBadgeHtml(key) + '</h3>' +
        '<p class="fl-card-desc">' + esc(pInfo(key, 'desc', info.desc)) + '</p>' +
        '<span class="fl-card-foot">' + actions + '</span>' +
      '</div>' +
    '</article>';
  }

  /* ------------------------------------------------------------ context bar */

  function renderContextBar() {
    if (!fromBannerEl) return;
    var info = activeFrom();
    /* ?intent=pro: the upgrade panel + the unified grid speak for
       themselves — no context bar copy or badge clutter on the purchase screen. */
    if (!info || intent === 'pro') {
      fromBannerEl.hidden = true;
      fromBannerEl.innerHTML = '';
      return;
    }
    var isPro = intent === 'pro';
    var active = FS.isActive(info.key);
    var plan = isPro ? (active ? tr('product.ctxPlanPro', null, 'Pro active') : tr('product.ctxPlanFree', null, 'Free plan')) : '';
    var other = otherKey(info.key);
    var otherName = FROM_INFO[other].name;
    var myHref = '?from=' + encodeURIComponent(info.key) + (isPro ? '&intent=pro' : '');
    var otherHref = '?from=' + encodeURIComponent(other) + (isPro ? '&intent=pro' : '');
    fromBannerEl.innerHTML =
      '<div class="wrap context-bar-inner">' +
        '<p class="context-bar-main">' +
          '<span class="ctx-arrow" aria-hidden="true">↵</span>' +
          '<span class="ctx-from">' + esc(tr('product.ctxFrom', { name: info.name }, 'From ' + info.name + ' app')) + '</span>' +
          (plan ? ' <span class="ctx-plan">· ' + esc(plan) + '</span>' : '') +
        '</p>' +
        '<details class="ctx-switch">' +
          '<summary class="ctx-switch-btn">' + esc(tr('product.ctxSwitch', null, 'Switch product')) + ' <span aria-hidden="true">▾</span></summary>' +
          '<div class="ctx-menu">' +
            '<a class="ctx-menu-item" href="' + esc(myHref) + '" aria-current="page">' + esc(info.name) + ' <span class="ctx-menu-tag">' + esc(tr('product.ctxCurrent', null, 'current')) + '</span></a>' +
            '<a class="ctx-menu-item" href="' + esc(otherHref) + '">' + esc(otherName) + '</a>' +
          '</div>' +
        '</details>' +
      '</div>';
    fromBannerEl.hidden = false;
  }

  /* ---------------------------------------------------------- track + render */

  function applyTrack() {
    var track = trackName();
    var body = doc.body;
    if (!body) return;
    body.classList.toggle('intent-pro', intent === 'pro');
    body.classList.toggle('track-a', track !== 'B');
    body.classList.toggle('track-b', track === 'B');
    body.setAttribute('data-track', track);
    if (fromProduct) body.setAttribute('data-from', fromProduct); else body.removeAttribute('data-from');
    if (intent) body.setAttribute('data-intent', intent); else body.removeAttribute('data-intent');
  }

  function focusProHeading() {
    if (intent !== 'pro') return;
    var heading = doc.getElementById('pro-title');
    if (!heading) return;
    /* Suppress the focus ring only for this script focus on load; the first
       keyboard/pointer interaction restores the normal :focus-visible ring. */
    if (doc.body) {
      doc.body.classList.add('prefocus');
      var clearPrefocus = function () { if (doc.body) doc.body.classList.remove('prefocus'); };
      doc.addEventListener('keydown', clearPrefocus, { once: true });
      doc.addEventListener('pointerdown', clearPrefocus, { once: true });
    }
    try { heading.focus({ preventScroll: true }); } catch (e) {
      try { heading.focus(); } catch (e2) { /* ignore */ }
    }
  }

  function renderAll() {
    if (!registry) return;
    var items = gridItems();
    renderChips();
    var catsNow = selectedCats();
    if (chipDetailsEl) {
      if (catsNow.length) chipDetailsEl.open = true;
      if (chipSummaryEl) {
        chipSummaryEl.textContent = catsNow.length
          ? tr('hub.categoryPrefix', { list: catsNow.map(function (c) { return catLabel(c); }).join(' + ') }, 'Category: ' + catsNow.map(function (c) { return catLabelById[c]; }).join(' + '))
          : tr('hub.filterBy', null, 'Filter by category');
      }
    }
    renderGrid(items);
    renderCount(items);
    renderRecent();
    renderContextBar();
    renderProSection();

    var hasFilter = Boolean(query) || selectedCats().length > 0;
    if (subrowEl) subrowEl.hidden = !hasFilter;
    clearFiltersEl.hidden = !hasFilter;
    searchClearEl.hidden = !query;
    if (searchEl.value !== query) searchEl.value = query;

    var cats = selectedCats();
    if (cats.length) {
      filterNoteEl.textContent = tr('hub.filtering', { list: cats.map(function (c) { return catLabel(c); }).join(' + ') }, 'Filtering: ' + cats.map(function (c) { return catLabelById[c]; }).join(' + ') + ' — click a category again to remove it.');
    } else if (query) {
      filterNoteEl.textContent = tr('hub.searching', { q: query }, 'Searching all tools for “' + query + '”.');
    } else {
      filterNoteEl.textContent = tr('hub.filterNote', null, 'Select one or more categories to narrow the list.');
    }
  }

  function clearFilters() {
    query = '';
    selected = {};
    writeUrlState();
    renderAll();
    searchEl.focus();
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

    /* Context-bar "Switch product" menu: light dismiss on outside click / Escape. */
    doc.addEventListener('click', function (e) {
      var open = doc.querySelector('.ctx-switch[open]');
      if (open && !open.contains(e.target)) open.removeAttribute('open');
    });
    doc.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var open = doc.querySelector('.ctx-switch[open]');
      if (open) open.removeAttribute('open');
    });

    global.addEventListener('fluxlabs:statechange', function () {
      if (registry) {
        renderAll();
      } else {
        renderContextBar();
        renderProSection();
      }
    });

    doc.addEventListener('fluxlabs:langchange', function () {
      if (registry) {
        renderChips();
        renderAll();
      } else {
        renderContextBar();
        renderProSection();
      }
    });

    if (mobileMq) {
      if (typeof mobileMq.addEventListener === 'function') {
        mobileMq.addEventListener('change', function () { renderProSection(); });
      } else if (typeof mobileMq.addListener === 'function') {
        mobileMq.addListener(function () { renderProSection(); });
      }
    }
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
      applyTrack();
      renderAll();
      focusProHeading();
    }).catch(function () {
      loadFailed = true;
      renderGrid();
      countEl.textContent = 'Could not load tools';
    });
  }

  function init() {
    gridEl = doc.getElementById('tool-grid');
    countEl = doc.getElementById('hub-count');
    chipsEl = doc.getElementById('category-chips');
    recentEl = doc.getElementById('recent-block');
    searchEl = doc.getElementById('tool-search');
    searchClearEl = doc.getElementById('search-clear');
    emptyEl = doc.getElementById('empty-state');
    emptyTextEl = doc.getElementById('empty-text');
    clearFiltersEl = doc.getElementById('clear-filters');
    filterNoteEl = doc.getElementById('hub-filter-note');
    subrowEl = doc.getElementById('hub-subrow');
    fromBannerEl = doc.getElementById('from-banner');
    proSectionEl = doc.getElementById('pro-section');
    proPanelEl = doc.getElementById('pro-panel');
    stickyEl = doc.getElementById('pro-sticky');
    chipDetailsEl = doc.getElementById('chip-details');
    chipSummaryEl = doc.getElementById('chip-summary');
    if (!gridEl) return;
    mobileMq = typeof global.matchMedia === 'function' ? global.matchMedia('(max-width: 760px)') : null;
    readContextFromUrl();
    applyTrack();
    renderContextBar();
    if (FS) {
      renderProSection();
    }
    bindEvents();
    loadTools();
  }

  /* Pure helpers exposed for unit tests (no DOM needed). */
  global.FluxLabsHub = {
    normalizeFrom: normalizeFrom,
    normalizeIntent: normalizeIntent,
    buildQueryString: buildQueryString,
    PRODUCT_PLANS: PRODUCT_PLANS,
    PRODUCT_ORDER: PRODUCT_ORDER,
    FROM_INFO: FROM_INFO
  };

  if (!doc) return;

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
