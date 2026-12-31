/* ==========================================================================
   FluxLabs Tools — shared header / footer / license bottom sheet
   (tools/shared/header-footer.js)

   - Injects the common header + mobile menu, footer, and the license bottom
     sheet into every /tools/ page.
   - Bottom sheet light dismiss: backdrop click, Escape key, close button,
     focus restore and background scroll lock.
   - Renders recommendation cards (data-recommend) that react to license state.
   - Records tool usage for the hub "Recent" strip (body[data-tool-id]).
   ========================================================================== */

(function (global) {
  'use strict';

  var doc = global.document;
  var FS = global.FluxState;
  if (!doc || !FS) return;

  var I18N = global.FluxI18n || null;

  function t(key, vars, fallback) {
    if (I18N && typeof I18N.t === 'function') return I18N.t(key, vars, fallback);
    return fallback !== undefined ? fallback : key;
  }

  function currentLang() {
    return I18N ? I18N.getLang() : 'en';
  }

  function applyI18n() {
    if (!I18N || typeof I18N.apply !== 'function') return;
    if (headerEl) I18N.apply(headerEl);
    if (footerEl) I18N.apply(footerEl);
    if (sheet) I18N.apply(sheet);
  }

  function applyI18nDocument() {
    if (!I18N || typeof I18N.apply !== 'function') return;
    I18N.apply(doc);
  }

  var ICON_MENU = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
  var ICON_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  var ICON_CHECK = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>';
  var ICON_WARN = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17.5v.01"/></svg>';
  var ICON_SUN = '<svg class="icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var ICON_MOON = '<svg class="icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 119.5 4a6.5 6.5 0 1010.5 10.5z"/></svg>';

  var headerEl, footerEl, sheet, backdrop, sheetMessage, sheetList, sheetStatus, sheetForm, sheetInput, sheetSubmit, sheetKeydownHandler;
  var sheetOpen = false;
  var sheetBusy = false;
  var lastFocused = null;
  var menuToggle, mobileMenu;
  var toastEl = null, toastTimer = null;

  function licenseHint(productKey) {
    if (productKey === 'fluxbridge') return t('sheet.hintFluxbridge', null, 'Enter your GetFluxLabs Bridge license key from your Creem receipt.');
    if (productKey === 'mirror') return t('sheet.hintMirror', null, 'Enter your GetFluxLabs Mirror license key from your Creem receipt.');
    return t('sheet.hintDefault', null, 'Enter the license key from your Creem receipt.');
  }

  var PRODUCT_ICONS = {
    fluxbridge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12a10 10 0 0114 0"/><path d="M8.5 15.5a5 5 0 017 0"/><circle cx="12" cy="19" r="1"/></svg>',
    mirror: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>'
  };

  /* ------------------------------------------------------ ?from= / ?intent= */

  function readContext() {
    try {
      var params = new URLSearchParams(global.location.search);
      var from = String(params.get('from') || '').trim().toLowerCase();
      if (['fluxbridge', 'mirror', 'mic', 'hub'].indexOf(from) === -1) from = '';
      var intent = String(params.get('intent') || '').trim().toLowerCase();
      if (intent !== 'pro') intent = '';
      return { from: from, intent: intent };
    } catch (e) {
      return { from: '', intent: '' };
    }
  }

  /* Carry ?from= / ?intent= into internal /tools/ links so the context is not
     lost when moving between the hub and tool detail pages. */
  function appendContextToInternalLinks() {
    var ctx = readContext();
    var lang = (I18N && I18N.getSource && I18N.getSource() === 'query') ? currentLang() : '';
    if (!ctx.from && !ctx.intent && !lang) return;
    var origin = global.location.origin;
    var links = doc.querySelectorAll('a[href]');
    for (var i = 0; i < links.length; i++) {
      var raw = links[i].getAttribute('href');
      if (!raw || raw.charAt(0) === '#' || /^(?:mailto:|tel:|javascript:)/i.test(raw)) continue;
      var url;
      try { url = new URL(raw, global.location.href); } catch (e) { continue; }
      if (url.origin !== origin) continue;
      if (url.pathname !== '/tools' && url.pathname.indexOf('/tools/') !== 0) continue;
      if (ctx.from && !url.searchParams.get('from')) url.searchParams.set('from', ctx.from);
      if (ctx.intent && !url.searchParams.get('intent')) url.searchParams.set('intent', ctx.intent);
      if (lang && !url.searchParams.get('lang')) url.searchParams.set('lang', lang);
      links[i].setAttribute('href', url.pathname + url.search + url.hash);
    }
  }

  function langOptionsHtml() {
    var opts = (I18N && typeof I18N.options === 'function') ? I18N.options() : [{ code: 'en', name: 'English' }];
    var cur = currentLang();
    var html = '';
    for (var i = 0; i < opts.length; i++) {
      html += '<option value="' + escapeHtml(opts[i].code) + '"' + (opts[i].code === cur ? ' selected' : '') + '>' + escapeHtml(opts[i].name) + '</option>';
    }
    return html;
  }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function headerTemplate() {
    return '' +
      '<div class="wrap header-inner">' +
        '<a class="brand" href="/tools/" aria-label="GetFluxLabs Tools home" data-i18n-aria="common.brandHome"><span class="bolt" aria-hidden="true">⚡</span>GetFluxLabs</a>' +
        '<nav class="nav-desktop" aria-label="Main" data-i18n-aria="common.mainNav">' +
          '<a class="nav-link is-active" href="/tools/" aria-current="page" data-i18n="common.navTools">Tools</a>' +
          '<a class="nav-link" href="/" data-i18n="common.navFluxBridge">GetFluxLabs Bridge</a>' +
          '<a class="nav-link" href="/mirror/" data-i18n="common.navMirror">Mirror</a>' +
          '<button type="button" class="nav-link js-license-open" id="fl-license-btn" aria-haspopup="dialog" aria-controls="fl-license-sheet"><span class="license-dot js-license-dot" aria-hidden="true"></span><span class="license-label js-license-label" data-i18n="common.navLicense">License</span></button>' +
          '<select class="lang-select js-lang-select" id="fl-lang-select" aria-label="Language" data-i18n-aria="common.language">' + langOptionsHtml() + '</select>' +
          '<button type="button" class="icon-btn theme-toggle js-theme-toggle" id="fl-theme-toggle" aria-label="Switch to dark theme" title="Dark theme" data-i18n-aria="common.switchToDark" data-i18n-title="common.themeDark">' + ICON_SUN + ICON_MOON + '</button>' +
          '<a class="nav-cta" href="/#download" data-i18n="common.download">Download</a>' +
        '</nav>' +
        '<button type="button" class="menu-toggle" id="fl-menu-toggle" aria-expanded="false" aria-controls="fl-mobile-menu" aria-label="Open menu" data-i18n-aria="common.openMenu">' + ICON_MENU + '</button>' +
      '</div>' +
      '<nav class="mobile-menu" id="fl-mobile-menu" aria-label="Mobile" data-i18n-aria="common.mobileNav" hidden>' +
        '<a class="mm-active" href="/tools/" aria-current="page" data-i18n="common.navTools">Tools</a>' +
        '<a href="/" data-i18n="common.navFluxBridge">GetFluxLabs Bridge</a>' +
        '<a href="/mirror/" data-i18n="common.navMirror">Mirror</a>' +
        '<button type="button" class="js-license-open" aria-haspopup="dialog" aria-controls="fl-license-sheet"><span class="license-label js-license-label" data-i18n="common.navLicense">License</span><span class="license-dot js-license-dot" aria-hidden="true"></span></button>' +
        '<label class="mm-lang"><span class="visually-hidden" data-i18n="common.language">Language</span><select class="lang-select js-lang-select" id="fl-lang-select-mobile" aria-label="Language" data-i18n-aria="common.language">' + langOptionsHtml() + '</select></label>' +
        '<button type="button" class="js-theme-toggle" id="fl-theme-toggle-mobile"><span class="js-theme-label">Dark theme</span>' + ICON_SUN + ICON_MOON + '</button>' +
        '<a class="mm-cta" href="/#download" data-i18n="common.download">Download</a>' +
      '</nav>';
  }

  function footerTemplate() {
    return '' +
      '<div class="wrap">' +
        '<div class="footer-row">' +
          '<a class="brand small" href="/tools/" data-i18n-aria="common.brandHome"><span class="bolt" aria-hidden="true">⚡</span>GetFluxLabs</a>' +
          '<nav class="footer-links" aria-label="GetFluxLabs links" data-i18n-aria="common.footerLinksAria">' +
            '<a href="/" data-i18n="common.navFluxBridge">GetFluxLabs Bridge</a>' +
            '<a href="/mirror/">GetFluxLabs Mirror</a>' +
            '<a href="/terms.html" data-i18n="common.footerTerms">Terms</a>' +
            '<a href="/privacy.html" data-i18n="common.footerPrivacy">Privacy</a>' +
            '<a href="/licenses.html" data-i18n="common.footerLicenses">Licenses</a>' +
            '<a href="mailto:support@getfluxlabs.com">support@getfluxlabs.com</a>' +
          '</nav>' +
        '</div>' +
        '<p class="footer-note" data-i18n="common.footerNote">© 2026 GetFluxLabs. All rights reserved. Tools run 100% in your browser — your files are never uploaded.</p>' +
      '</div>';
  }

  function sheetTemplate() {
    return '' +
      '<div class="sheet-backdrop" id="fl-license-backdrop" hidden></div>' +
      '<section class="sheet" id="fl-license-sheet" role="dialog" aria-modal="true" aria-labelledby="fl-license-title" tabindex="-1" hidden>' +
        '<div class="sheet-head">' +
          '<h2 id="fl-license-title" data-i18n="sheet.title">Licenses</h2>' +
          '<button type="button" class="icon-btn" data-sheet-close aria-label="Close license panel" data-i18n-aria="sheet.close">' + ICON_CLOSE + '</button>' +
        '</div>' +
        '<div class="sheet-body">' +
          '<div class="license-status-grid" id="fl-license-status"></div>' +
          '<form class="license-form" id="fl-license-form" novalidate>' +
            '<label class="field-label" for="fl-license-key" data-i18n="sheet.keyLabel">Have a GetFluxLabs Bridge or GetFluxLabs Mirror license key?</label>' +
            '<div class="license-form-row">' +
              '<input id="fl-license-key" name="key" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="XXXXXX-XXXXXX-XXXXXX-XXXXXX" aria-describedby="fl-license-message">' +
              '<button type="submit" class="btn btn-primary" id="fl-license-submit" data-i18n="sheet.activate">Activate</button>' +
            '</div>' +
            '<p class="status-line" id="fl-license-message" role="status" aria-live="polite"></p>' +
          '</form>' +
          '<div class="license-list" id="fl-license-list"></div>' +
          '<p class="fineprint" data-i18n="sheet.fineprint">Keys are checked directly with Creem\'s public license API (api.creem.io/v1/client/licenses/validate) — GetFluxLabs servers never receive your key, and checking a key does not use up a device activation. The key is kept only in this browser\'s localStorage. GetFluxLabs Tools Pro is not on sale yet: every tool here is free.</p>' +
        '</div>' +
      '</section>';
  }

  function statusBadgeFor(productKey) {
    var product = FS.PRODUCTS[productKey];
    var entry = FS.getEntitlement(productKey);
    var active = FS.isActive(productKey);
    if (product.available) {
      if (active) return '<span class="badge badge-active">' + ICON_CHECK + escapeHtml(t('common.activePro', null, 'ACTIVE · PRO')) + '</span>';
      if (entry && entry.status === 'invalid') return '<span class="badge badge-warn">' + ICON_WARN + escapeHtml(t('common.needsRecheck', null, 'Needs re-check')) + '</span>';
      return '<span class="badge badge-free">' + escapeHtml(t('common.notActive', null, 'Not active')) + '</span>';
    }
    return '<span class="badge">' + escapeHtml(t('sheet.freeProNotOnSale', null, 'Free · Pro not on sale')) + '</span>';
  }

  function renderLicenseStatus() {
    if (!sheetStatus) return;
    var html = '';
    FS.PRODUCT_ORDER.forEach(function (key) {
      var product = FS.PRODUCTS[key];
      /* Products that are not on sale (FluxLabs Tools Pro) are explained in the
         fineprint instead of cluttering the status rows. */
      if (!product.available) return;
      html += '<div class="license-status-row"><span class="ls-name">' + escapeHtml(product.name) + '</span>' + statusBadgeFor(key) + '</div>';
    });
    sheetStatus.innerHTML = html;
  }

  function renderLicenseList() {
    if (!sheetList) return;
    var items = FS.getEntitlements();
    var keys = Object.keys(items);
    if (!keys.length) {
      sheetList.innerHTML = '';
      return;
    }
    var html = '';
    keys.forEach(function (key) {
      var entry = items[key];
      var product = FS.PRODUCTS[key];
      var name = product ? product.name : key;
      var active = FS.isActive(key);
      var badge = active
        ? '<span class="badge badge-active">' + ICON_CHECK + escapeHtml(t('common.activePro', null, 'ACTIVE · PRO')) + '</span>'
        : '<span class="badge badge-danger">' + escapeHtml(reasonLabel(entry.reason)) + '</span>';
      var metaParts = [escapeHtml(t('sheet.metaKey', { key: FS.maskKey(entry.key) }, 'Key ' + FS.maskKey(entry.key)))];
      if (entry.checkedAt) metaParts.push(escapeHtml(t('sheet.metaChecked', { date: FS.formatDate(new Date(entry.checkedAt).toISOString()) }, 'Checked ' + FS.formatDate(new Date(entry.checkedAt).toISOString()))));
      if (entry.expiresAt) metaParts.push(escapeHtml(t('sheet.metaExpires', { date: FS.formatDate(entry.expiresAt) }, 'Expires ' + FS.formatDate(entry.expiresAt))));
      html += '<div class="license-item">' +
        '<div class="license-item-main">' +
          '<div class="license-item-name">' + escapeHtml(name) + ' ' + badge + '</div>' +
          '<div class="license-item-meta">' + metaParts.join(' · ') + '</div>' +
        '</div>' +
        '<button type="button" class="link-btn js-license-remove" data-product="' + escapeHtml(key) + '">' + escapeHtml(t('sheet.removeFromBrowser', null, 'Remove from this browser')) + '</button>' +
      '</div>';
    });
    sheetList.innerHTML = html;
  }

  function reasonLabel(reason) {
    switch (reason) {
      case 'not_found': return t('sheet.reasonNotFound', null, 'Key not found');
      case 'disabled': return t('sheet.reasonDisabled', null, 'Disabled');
      case 'expired': return t('sheet.reasonExpired', null, 'Expired');
      case 'wrong_store': return t('sheet.reasonWrongStore', null, 'Different store');
      case 'product_mismatch': return t('sheet.reasonProductMismatch', null, 'Not a GetFluxLabs key');
      case 'bad_request': return t('sheet.reasonBadRequest', null, 'Rejected by Creem');
      default: return t('sheet.reasonInactive', null, 'Inactive');
    }
  }

  function setSheetMessage(text, kind) {
    if (!sheetMessage) return;
    sheetMessage.textContent = text || '';
    sheetMessage.className = 'status-line' + (kind ? ' is-' + kind : '');
  }

  function updateHeaderState() {
    var anyActive = FS.getActiveProducts().length > 0;
    var dots = doc.querySelectorAll('.js-license-dot');
    for (var i = 0; i < dots.length; i++) {
      dots[i].classList.toggle('has-active', anyActive);
    }
    /* Visible label (not just the dot colour): ✓ License · Active vs License */
    var labels = doc.querySelectorAll('.js-license-label');
    for (var j = 0; j < labels.length; j++) {
      labels[j].innerHTML = anyActive
        ? (ICON_CHECK + '<span>' + escapeHtml(t('common.navLicenseActive', null, 'License · Active')) + '</span>')
        : escapeHtml(t('common.navLicense', null, 'License'));
    }
    var btn = doc.getElementById('fl-license-btn');
    if (btn) {
      btn.classList.toggle('is-license-active', anyActive);
      var label = anyActive
        ? t('common.navLicenseAriaActive', null, 'License — active product on this browser')
        : t('common.navLicenseAriaNone', null, 'License — none active');
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
  }

  /* Toast shown after a license is activated on this browser (role=status, 4s). */
  function showToast(text) {
    if (!doc.body) return;
    if (!toastEl) {
      toastEl = doc.getElementById('fl-toast');
      if (!toastEl) {
        toastEl = doc.createElement('div');
        toastEl.id = 'fl-toast';
        toastEl.className = 'fl-toast';
        toastEl.setAttribute('role', 'status');
        toastEl.setAttribute('aria-live', 'polite');
        toastEl.hidden = true;
        doc.body.appendChild(toastEl);
      }
    }
    toastEl.innerHTML = ICON_CHECK + '<span>' + escapeHtml(text) + '</span>';
    toastEl.hidden = false;
    if (typeof global.requestAnimationFrame === 'function') {
      global.requestAnimationFrame(function () { toastEl.classList.add('is-visible'); });
    } else {
      toastEl.classList.add('is-visible');
    }
    if (toastTimer) global.clearTimeout(toastTimer);
    toastTimer = global.setTimeout(function () {
      toastTimer = null;
      if (!toastEl) return;
      toastEl.classList.remove('is-visible');
      global.setTimeout(function () {
        if (toastEl && !toastEl.classList.contains('is-visible')) toastEl.hidden = true;
      }, 180);
    }, 4000);
  }

  /* ---------------------------------------------------- Recommendation card */

  /* One card = one main product. Every product link carries the click source
     (?from=<product>&ref=tools-<slug>) so the landing page can tell which
     free tool sent the visitor. No pricing or Pro-difference copy lives on
     free tool pages — that belongs to the hub's ?intent=pro screen only. */

  function toolSlug() {
    return (doc.body && doc.body.getAttribute('data-tool-id')) || '';
  }

  function productHref(productKey) {
    var product = FS.PRODUCTS[productKey];
    if (!product) return '/';
    var url = product.url || '/';
    var params = ['from=' + encodeURIComponent(productKey)];
    var slug = toolSlug();
    if (slug) params.push('ref=' + encodeURIComponent('tools-' + slug));
    return url + (url.indexOf('?') === -1 ? '?' : '&') + params.join('&');
  }

  function productNameWithBadge(key) {
    var product = FS.PRODUCTS[key];
    var active = FS.isActive(key);
    return escapeHtml(product.name) + (active ? ' <span class="badge badge-active">' + ICON_CHECK + escapeHtml(t('common.activePro', null, 'ACTIVE · PRO')) + '</span>' : '');
  }

  function recDescKey(el, primaryKey) {
    var mode = el.getAttribute('data-rec-mode') || '';
    if (el.id === 'usb-promo') return mode === 'ok' ? 'product.' + primaryKey + '.recDesc' : 'product.' + primaryKey + '.usbFailDesc';
    if (el.id === 'tst-promo') return mode === 'fail' ? 'product.' + primaryKey + '.tstFailDesc' : 'product.' + primaryKey + '.recDesc';
    if (el.id === 'mrp-promo') return 'product.' + primaryKey + '.mrpDesc';
    if (el.id === 'adb-promo') return 'product.' + primaryKey + '.adbDesc';
    return 'product.' + primaryKey + '.recDesc';
  }

  function renderRecommendation(el) {
    var primaryKey = el.getAttribute('data-product');
    if (!FS.PRODUCTS[primaryKey] || !FS.PRODUCTS[primaryKey].available) primaryKey = 'mirror';
    var primary = FS.PRODUCTS[primaryKey];
    var active = FS.isActive(primaryKey);
    var variant = el.getAttribute('data-rec-variant') || '';
    var mode = el.getAttribute('data-rec-mode') || '';
    var kicker = el.getAttribute('data-rec-kicker') || '';

    var fallbackDesc = el.getAttribute('data-rec-desc') || primary.recDesc;
    if (mode === 'ok' && el.getAttribute('data-rec-ok-desc')) fallbackDesc = el.getAttribute('data-rec-ok-desc');
    else if (mode === 'fail' && el.getAttribute('data-rec-fail-desc')) fallbackDesc = el.getAttribute('data-rec-fail-desc');
    var desc;
    if (active) {
      desc = t('product.activeThanks', { name: primary.name }, 'You already have ' + primary.name + ' active on this browser — thanks for supporting GetFluxLabs.');
    } else {
      desc = t(recDescKey(el, primaryKey), null, fallbackDesc);
    }

    var ctaLabel = active
      ? t('common.openProduct', { name: primary.name }, 'Open ' + primary.name + ' →')
      : t('common.tryFree', { name: primary.name }, el.getAttribute('data-rec-cta') || ('Try ' + primary.name + ' free →'));
    var href = productHref(primaryKey);
    var moreHref = '/tools/';
    var titleHtml = productNameWithBadge(primaryKey);
    var actionsHtml = '<a class="promo-link" href="' + escapeHtml(href) + '">' + escapeHtml(ctaLabel) + '</a>' +
      '<a class="promo-link promo-link-more" href="' + moreHref + '">' + escapeHtml(t('common.moreFreeToolsLink', null, 'More free GetFluxLabs tools →')) + '</a>';

    if (variant === 'quiet') {
      /* Low-relevance pairing: a quiet single line, no forced scenario copy. */
      el.innerHTML = '<p class="promo-quiet">' +
          '<span class="promo-quiet-main"><strong class="promo-quiet-name">' + titleHtml + '</strong> — ' + escapeHtml(desc) + '</span>' +
          '<span class="promo-quiet-actions">' + actionsHtml + '</span>' +
        '</p>';
      return;
    }

    if (variant === 'unified') {
      /* Unified FluxLabs list card: same anatomy as the free-tool cards next
         to it (icon tile, name, one line, small label, link). Free tools show
         only 'Free to try' / 'Try … free →' — never pricing. */
      if (el.classList) el.classList.toggle('is-active', active);
      el.innerHTML = '' +
        '<span class="tool-icon" aria-hidden="true">' + (PRODUCT_ICONS[primaryKey] || '') + '</span>' +
        '<div class="fl-card-body">' +
          '<p class="fl-card-name"><a href="' + escapeHtml(href) + '">' + escapeHtml(primary.name) + '</a>' +
            (active ? ' <span class="badge badge-active">' + ICON_CHECK + escapeHtml(t('common.activePro', null, 'ACTIVE · PRO')) + '</span>' : '') + '</p>' +
          '<p class="fl-card-desc">' + escapeHtml(desc) + '</p>' +
          '<span class="fl-card-foot">' +
            (active ? '' : '<span class="fl-card-tag">' + escapeHtml(t('common.freeToTry', null, 'Free to try')) + '</span>') +
            '<span class="fl-card-cta">' + escapeHtml(ctaLabel) + '</span>' +
          '</span>' +
        '</div>';
      return;
    }

    el.innerHTML = '' +
      '<div class="promo-main">' +
        (kicker ? '<p class="promo-kicker">' + escapeHtml(kicker) + '</p>' : '') +
        '<p class="promo-title">' + titleHtml + '</p>' +
        '<p class="promo-desc">' + escapeHtml(desc) + '</p>' +
      '</div>' +
      '<div class="promo-actions">' + actionsHtml + '</div>';
  }

  function mountRecommendations() {
    var nodes = doc.querySelectorAll('[data-recommend]');
    for (var i = 0; i < nodes.length; i++) renderRecommendation(nodes[i]);
  }

  /* Inline, non-modal success line shown right after a file is created or
     downloaded: the local-privacy promise + one next action. */
  function showLocalSuccess(target, options) {
    var el = typeof target === 'string' ? doc.getElementById(target) : target;
    if (!el) return;
    var opts = options || {};
    var html = '<span class="success-local">' + escapeHtml(t('common.downloadedLocally', null, 'Downloaded locally ✓ — nothing was uploaded')) + '</span>';
    if (opts.href && opts.label) {
      html += '<span class="success-sep" aria-hidden="true">·</span>' +
        '<a class="success-next" href="' + escapeHtml(opts.href) + '">' + escapeHtml(opts.label) + (opts.arrow === false ? '' : ' →') + '</a>';
    }
    el.innerHTML = html;
    el.hidden = false;
  }

  /* ----------------------------------------------------------- Bottom sheet */

  function collectFocusable() {
    if (!sheet) return [];
    var nodes = sheet.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    var list = [];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.disabled || n.hidden) continue;
      var rect = n.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      list.push(n);
    }
    return list;
  }

  function onSheetKeydown(e) {
    if (!sheetOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeSheet();
      return;
    }
    if (e.key !== 'Tab') return;
    var focusable = collectFocusable();
    if (!focusable.length) { e.preventDefault(); sheet.focus(); return; }
    var first = focusable[0];
    var last = focusable[focusable.length - 1];
    var active = doc.activeElement;
    if (e.shiftKey) {
      if (active === first || active === sheet || !sheet.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function openSheet(trigger, options) {
    if (sheetOpen || !sheet) return;
    var opts = options || {};
    lastFocused = trigger || doc.activeElement;
    closeMobileMenu(false);
    renderLicenseStatus();
    renderLicenseList();
    setSheetMessage(opts.message || '', '');
    backdrop.hidden = false;
    sheet.hidden = false;
    doc.documentElement.classList.add('sheet-open');
    // next frame so the transition runs
    global.requestAnimationFrame(function () {
      backdrop.classList.add('is-open');
      sheet.classList.add('is-open');
      if (opts.focusInput && sheetInput) {
        try { sheetInput.focus({ preventScroll: true }); } catch (e) { sheetInput.focus(); }
      } else {
        try { sheet.focus({ preventScroll: true }); } catch (e) { sheet.focus(); }
      }
    });
    sheetOpen = true;
    doc.addEventListener('keydown', onSheetKeydown, true);
    // Silently re-check saved keys (max once a day per key).
    FS.refreshEntitlements().then(function () {
      if (sheetOpen) { renderLicenseStatus(); renderLicenseList(); }
    }).catch(function () { /* offline: keep saved state */ });
  }

  /* Open the license sheet for a product (e.g. the card's "Activate key"
     button): focuses the key field and shows a product-specific hint. */
  function openLicenseSheetFor(productKey, trigger) {
    var hint = licenseHint(productKey);
    if (sheetOpen) {
      setSheetMessage(hint, '');
      if (sheetInput) { try { sheetInput.focus({ preventScroll: true }); } catch (e) { try { sheetInput.focus(); } catch (e2) { /* ignore */ } } }
      return;
    }
    openSheet(trigger, { message: hint, focusInput: true });
  }

  function closeSheet() {
    if (!sheetOpen || !sheet) return;
    sheetOpen = false;
    doc.removeEventListener('keydown', onSheetKeydown, true);
    backdrop.classList.remove('is-open');
    sheet.classList.remove('is-open');
    doc.documentElement.classList.remove('sheet-open');
    global.setTimeout(function () {
      if (sheetOpen) return;
      backdrop.hidden = true;
      sheet.hidden = true;
    }, 210);
    if (lastFocused && typeof lastFocused.focus === 'function' && doc.contains(lastFocused)) {
      try { lastFocused.focus({ preventScroll: true }); } catch (e) { lastFocused.focus(); }
    }
  }

  function bindSheet() {
    backdrop = doc.getElementById('fl-license-backdrop');
    sheet = doc.getElementById('fl-license-sheet');
    sheetMessage = doc.getElementById('fl-license-message');
    sheetList = doc.getElementById('fl-license-list');
    sheetStatus = doc.getElementById('fl-license-status');
    sheetForm = doc.getElementById('fl-license-form');
    sheetInput = doc.getElementById('fl-license-key');
    sheetSubmit = doc.getElementById('fl-license-submit');
    if (!sheet) return;

    backdrop.addEventListener('click', function () { closeSheet(); });
    var closeBtn = sheet.querySelector('[data-sheet-close]');
    if (closeBtn) closeBtn.addEventListener('click', function () { closeSheet(); });

    sheet.addEventListener('click', function (e) {
      var removeBtn = e.target && e.target.closest ? e.target.closest('.js-license-remove') : null;
      if (removeBtn) {
        var productKey = removeBtn.getAttribute('data-product');
        FS.removeLicense(productKey);
        renderLicenseStatus();
        renderLicenseList();
        setSheetMessage(t('sheet.removed', null, 'Removed the saved license from this browser.'), '');
      }
    });

    sheetForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (sheetBusy) return;
      var raw = sheetInput.value;
      if (!FS.normalizeKey(raw)) {
        setSheetMessage(t('sheet.enterKey', null, 'Enter the license key from your Creem receipt.'), 'error');
        sheetInput.focus();
        return;
      }
      sheetBusy = true;
      sheetSubmit.disabled = true;
      sheetSubmit.textContent = t('sheet.checking', null, 'Checking…');
      setSheetMessage(t('sheet.checkingCreem', null, 'Checking the key with Creem…'), '');
      FS.activateLicense(raw).then(function (res) {
        sheetBusy = false;
        sheetSubmit.disabled = false;
        sheetSubmit.textContent = t('sheet.activate', null, 'Activate');
        if (res.ok) {
          sheetInput.value = '';
          setSheetMessage(t('sheet.activeOk', { name: res.name }, res.name + ' is active on this browser. Its purchase prompts are now hidden and marked Active.'), 'ok');
        } else {
          setSheetMessage(res.message, 'error');
        }
        renderLicenseStatus();
        renderLicenseList();
      }).catch(function () {
        sheetBusy = false;
        sheetSubmit.disabled = false;
        sheetSubmit.textContent = t('sheet.activate', null, 'Activate');
        setSheetMessage(t('sheet.verifyFail', null, 'Could not verify that key. Check your connection and try again.'), 'error');
      });
    });
  }

  /* -------------------------------------------------------------- Mobile menu */

  function closeMobileMenu(restoreFocus) {
    if (!mobileMenu || mobileMenu.hidden) return;
    mobileMenu.hidden = true;
    menuToggle.setAttribute('aria-expanded', 'false');
    menuToggle.setAttribute('aria-label', t('common.openMenu', null, 'Open menu'));
    if (restoreFocus) menuToggle.focus();
  }

  function bindMenu() {
    menuToggle = doc.getElementById('fl-menu-toggle');
    mobileMenu = doc.getElementById('fl-mobile-menu');
    if (!menuToggle || !mobileMenu) return;
    menuToggle.addEventListener('click', function () {
      var open = mobileMenu.hidden;
      mobileMenu.hidden = !open;
      menuToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      menuToggle.setAttribute('aria-label', open ? t('common.closeMenu', null, 'Close menu') : t('common.openMenu', null, 'Open menu'));
    });
    doc.addEventListener('click', function (e) {
      if (mobileMenu.hidden) return;
      if (!headerEl.contains(e.target)) closeMobileMenu(false);
    });
    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !mobileMenu.hidden) closeMobileMenu(true);
    });
  }

  /* ------------------------------------------------------------ Theme toggle */

  function syncThemeControls() {
    var theme = (global.FluxTheme && global.FluxTheme.get) ? global.FluxTheme.get() : 'light';
    var dark = theme === 'dark';
    var btns = doc.querySelectorAll('.js-theme-toggle');
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      var label = b.querySelector('.js-theme-label');
      if (label) label.textContent = dark ? t('common.themeLight', null, 'Light theme') : t('common.themeDark', null, 'Dark theme');
      b.setAttribute('aria-label', dark ? t('common.switchToLight', null, 'Switch to light theme') : t('common.switchToDark', null, 'Switch to dark theme'));
      b.setAttribute('title', dark ? t('common.themeLight', null, 'Light theme') : t('common.themeDark', null, 'Dark theme'));
      b.setAttribute('aria-pressed', dark ? 'true' : 'false');
    }
  }

  /* ------------------------------------------------------------ Language select */

  function syncLangControls() {
    var selects = doc.querySelectorAll('.js-lang-select');
    var cur = currentLang();
    for (var i = 0; i < selects.length; i++) {
      var s = selects[i];
      if (s.value !== cur) s.value = cur;
    }
  }

  function bindLang() {
    doc.addEventListener('change', function (e) {
      var sel = e.target && e.target.closest ? e.target.closest('.js-lang-select') : null;
      if (!sel) return;
      if (I18N && typeof I18N.setLang === 'function') I18N.setLang(sel.value);
    });
    doc.addEventListener('fluxlabs:langchange', function () {
      applyI18n();
      syncLangControls();
      syncThemeControls();
      updateHeaderState();
      mountRecommendations();
      if (sheetOpen) { renderLicenseStatus(); renderLicenseList(); }
      if (menuToggle && mobileMenu) {
        menuToggle.setAttribute('aria-label', mobileMenu.hidden ? t('common.openMenu', null, 'Open menu') : t('common.closeMenu', null, 'Close menu'));
      }
    });
    syncLangControls();
  }

  function bindTheme() {
    doc.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('.js-theme-toggle') : null;
      if (!btn) return;
      e.preventDefault();
      if (global.FluxTheme) global.FluxTheme.toggle();
      syncThemeControls();
    });
    doc.addEventListener('fluxlabs:themechange', syncThemeControls);
    syncThemeControls();
  }

  function bindLicenseTriggers() {
    doc.addEventListener('click', function (e) {
      var target = e.target && e.target.closest ? e.target : null;
      var forBtn = target && target.closest ? target.closest('[data-open-license]') : null;
      if (forBtn) {
        e.preventDefault();
        openLicenseSheetFor(forBtn.getAttribute('data-open-license'), forBtn);
        return;
      }
      var trigger = target && target.closest ? target.closest('.js-license-open') : null;
      if (!trigger) return;
      e.preventDefault();
      openSheet(trigger);
    });
  }

  /* -------------------------------------------------------------------- Init */

  function init() {
    headerEl = doc.getElementById('fl-header');
    footerEl = doc.getElementById('fl-footer');
    if (headerEl) headerEl.innerHTML = headerTemplate();
    if (footerEl) footerEl.innerHTML = footerTemplate();
    if (!doc.getElementById('fl-license-sheet')) {
      var holder = doc.createElement('div');
      holder.innerHTML = sheetTemplate();
      while (holder.firstChild) doc.body.appendChild(holder.firstChild);
    }
    bindSheet();
    bindMenu();
    bindTheme();
    bindLang();
    bindLicenseTriggers();
    applyI18nDocument();
    updateHeaderState();
    mountRecommendations();
    appendContextToInternalLinks();

    var toolId = doc.body ? doc.body.getAttribute('data-tool-id') : '';
    if (toolId) FS.recordToolUse(toolId);

    global.addEventListener('fluxlabs:statechange', function (e) {
      updateHeaderState();
      mountRecommendations();
      if (sheetOpen) { renderLicenseStatus(); renderLicenseList(); }
      var detail = e && e.detail ? e.detail : null;
      if (detail && detail.type === 'license-activated' && detail.product) {
        var prod = FS.PRODUCTS[detail.product];
        if (prod && prod.available) showToast(t('sheet.toastActive', { name: prod.name }, prod.name + ' Pro is active on this browser.'));
      }
    });

    // Auto-refresh saved licenses when they are older than a day (or on first load).
    FS.refreshEntitlements().catch(function () { /* offline — keep last known state */ });
  }

  global.FluxUI = {
    openLicenseSheet: openSheet,
    openLicenseSheetFor: openLicenseSheetFor,
    closeLicenseSheet: closeSheet,
    mountRecommendations: mountRecommendations,
    productHref: productHref,
    showLocalSuccess: showLocalSuccess,
    showToast: showToast,
    escapeHtml: escapeHtml,
    ICON_CHECK: ICON_CHECK
  };

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
