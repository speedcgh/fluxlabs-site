/* ==========================================================================
   FluxLabs Tools — shared client state (tools/shared/flux-state.js)
   - Recent / usage / favorites tracking (localStorage)
   - License entitlements (localStorage: fluxlabs_entitlements)
   - Creem public client license adapter (no API key, no secret sent anywhere)

   Creem endpoint used (exists in Creem OpenAPI, no auth):
     POST https://api.creem.io/v1/client/licenses/validate   body: { "key": "..." }
   Only products with "allow key validation without API key" enabled answer here.
   The license key is sent straight from this browser to Creem; nothing is relayed
   through FluxLabs servers. Nothing is "activated" on Creem (we never call
   /client/licenses/activate), so checking a key does not consume a device slot.
   ========================================================================== */

(function (global) {
  'use strict';

  var KEYS = {
    recent: 'fluxlabs_recent_tools',
    counts: 'fluxlabs_tool_counts',
    favorites: 'fluxlabs_favorite_tools',
    entitlements: 'fluxlabs_entitlements'
  };

  var CREEM_VALIDATE_URL = 'https://api.creem.io/v1/client/licenses/validate';
  var FLUXLABS_STORE_ID = 'sto_1TuyO8SdqOssitw4qcS8f3';

  var RECENT_MAX = 8;
  var REVALIDATE_MS = 24 * 60 * 60 * 1000; // re-check saved keys at most once a day
  var REQUEST_TIMEOUT_MS = 12000;
  var ENTITLEMENTS_VERSION = 1;

  /* Live Creem product IDs (see downloads/creem/live_products_verified.md,
     downloads/creem/mirror_live_products_verified.md). Add new IDs here when a
     product is created in Creem. tools_pro has no Creem product yet. */
  var PRODUCTS = {
    fluxbridge: {
      key: 'fluxbridge',
      name: 'GetFluxLabs Bridge',
      url: '/',
      recTitle: 'GetFluxLabs Bridge',
      recDesc: "Share your phone's internet with your PC over USB — free to try.",
      productIds: ['prod_29dGk7mtOGbMMFWZSmTxFZ', 'prod_5OAM3ITEUefk5zYvTBhrwA'],
      available: true
    },
    mirror: {
      key: 'mirror',
      name: 'GetFluxLabs Mirror',
      url: '/mirror/',
      recTitle: 'GetFluxLabs Mirror',
      recDesc: 'Mirror your Android phone or Android TV on your PC over USB — screenshots, recording and control. Free to try.',
      productIds: ['prod_6tl5NIu9KcRu3ec9v7KMkv', 'prod_2SkeHU1KkUg8No2md0Q4MQ'],
      available: true
    },
    tools_pro: {
      key: 'tools_pro',
      name: 'GetFluxLabs Tools Pro',
      url: '',
      recTitle: 'GetFluxLabs Tools Pro',
      recDesc: '',
      productIds: [], // not on sale yet — every tool is free
      available: false
    }
  };

  var PRODUCT_ORDER = ['fluxbridge', 'mirror', 'tools_pro'];

  function tr(key, vars, fallback) {
    var I = global.FluxI18n;
    if (I && typeof I.t === 'function') return I.t(key, vars, fallback);
    return fallback !== undefined ? fallback : key;
  }

  function storage() {
    try {
      return global.localStorage || null;
    } catch (e) {
      return null;
    }
  }

  function readJson(key, fallback) {
    var s = storage();
    if (!s) return fallback;
    try {
      var raw = s.getItem(key);
      if (raw === null || raw === undefined) return fallback;
      var parsed = JSON.parse(raw);
      return parsed === null || parsed === undefined ? fallback : parsed;
    } catch (e) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    var s = storage();
    if (!s) return false;
    try {
      s.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function emit(detail) {
    if (typeof global.dispatchEvent !== 'function' || typeof global.CustomEvent !== 'function') return;
    try {
      global.dispatchEvent(new global.CustomEvent('fluxlabs:statechange', { detail: detail || {} }));
    } catch (e) { /* event dispatch is best-effort */ }
  }

  /* ------------------------------------------------------------------ Recent */

  function getRecent() {
    var arr = readJson(KEYS.recent, []);
    if (!Array.isArray(arr)) return [];
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var item = arr[i];
      if (!item) continue;
      if (typeof item === 'string') { out.push({ id: item, at: 0 }); continue; }
      if (typeof item.id === 'string') out.push({ id: item.id, at: typeof item.at === 'number' ? item.at : 0 });
    }
    return out;
  }

  function getCounts() {
    var counts = readJson(KEYS.counts, {});
    if (!counts || typeof counts !== 'object' || Array.isArray(counts)) return {};
    return counts;
  }

  function recordToolUse(id, nowMs) {
    if (!id || typeof id !== 'string') return;
    var now = typeof nowMs === 'number' ? nowMs : Date.now();
    var arr = getRecent().filter(function (item) { return item.id !== id; });
    arr.unshift({ id: id, at: now });
    if (arr.length > RECENT_MAX) arr = arr.slice(0, RECENT_MAX);
    writeJson(KEYS.recent, arr);
    var counts = getCounts();
    counts[id] = (typeof counts[id] === 'number' ? counts[id] : 0) + 1;
    writeJson(KEYS.counts, counts);
    emit({ type: 'tool-used', id: id });
  }

  function clearRecent() {
    writeJson(KEYS.recent, []);
    emit({ type: 'recent-cleared' });
  }

  /* --------------------------------------------------------------- Favorites */

  function getFavorites() {
    var arr = readJson(KEYS.favorites, []);
    if (!Array.isArray(arr)) return [];
    return arr.filter(function (id) { return typeof id === 'string'; });
  }

  function isFavorite(id) {
    return getFavorites().indexOf(id) !== -1;
  }

  function toggleFavorite(id) {
    if (!id) return false;
    var arr = getFavorites();
    var idx = arr.indexOf(id);
    var nowPinned;
    if (idx === -1) { arr.push(id); nowPinned = true; } else { arr.splice(idx, 1); nowPinned = false; }
    writeJson(KEYS.favorites, arr);
    emit({ type: 'favorite', id: id, pinned: nowPinned });
    return nowPinned;
  }

  /* ------------------------------------------------------------ Entitlements */

  function readEntitlements() {
    var data = readJson(KEYS.entitlements, null);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { version: ENTITLEMENTS_VERSION, items: {} };
    }
    if (!data.items || typeof data.items !== 'object' || Array.isArray(data.items)) data.items = {};
    return data;
  }

  function writeEntitlements(data) {
    data.version = ENTITLEMENTS_VERSION;
    return writeJson(KEYS.entitlements, data);
  }

  function getEntitlement(productKey) {
    var data = readEntitlements();
    return data.items[productKey] || null;
  }

  function getEntitlements() {
    return readEntitlements().items;
  }

  function isActive(productKey, nowMs) {
    var entry = getEntitlement(productKey);
    if (!entry || entry.status !== 'active') return false;
    if (entry.expiresAt) {
      var exp = Date.parse(entry.expiresAt);
      if (!isNaN(exp) && exp <= (typeof nowMs === 'number' ? nowMs : Date.now())) return false;
    }
    return true;
  }

  function getActiveProducts() {
    return PRODUCT_ORDER.filter(function (key) { return isActive(key); });
  }

  function productKeyForId(productId) {
    if (!productId) return null;
    var id = String(productId).trim();
    for (var i = 0; i < PRODUCT_ORDER.length; i++) {
      var key = PRODUCT_ORDER[i];
      var ids = PRODUCTS[key].productIds || [];
      for (var j = 0; j < ids.length; j++) {
        if (ids[j].toLowerCase() === id.toLowerCase()) return key;
      }
    }
    return null;
  }

  function normalizeKey(raw) {
    if (raw === null || raw === undefined) return '';
    return String(raw).trim();
  }

  function maskKey(key) {
    var k = String(key || '');
    if (k.length <= 4) return k;
    return '····' + k.slice(-4);
  }

  function extractApiMessage(body) {
    if (!body || typeof body !== 'object') return '';
    var msg = body.message;
    if (Array.isArray(msg)) return msg.join(' ');
    if (typeof msg === 'string') return msg;
    if (typeof body.error === 'string') return body.error;
    return '';
  }

  /* Pure interpretation of Creem /v1/client/licenses/validate responses.
     Mirrors fluxbridge/pc_client/CreemLicense.cs InterpretValidateResponse. */
  function interpretValidation(httpStatus, body, nowMs) {
    var now = typeof nowMs === 'number' ? nowMs : Date.now();
    if (httpStatus === 0 || httpStatus === 429 || httpStatus >= 500) {
      return { outcome: 'transient', reason: 'network', httpStatus: httpStatus };
    }
    if (httpStatus === 404) return { outcome: 'invalid', reason: 'not_found', httpStatus: httpStatus };
    if (httpStatus === 401 || httpStatus === 403) return { outcome: 'invalid', reason: 'unauthorized', httpStatus: httpStatus };
    if (httpStatus === 400) {
      return { outcome: 'invalid', reason: 'bad_request', httpStatus: httpStatus, apiMessage: extractApiMessage(body) };
    }
    if (httpStatus !== 200) return { outcome: 'transient', reason: 'http_' + httpStatus, httpStatus: httpStatus };
    if (!body || typeof body !== 'object') return { outcome: 'invalid', reason: 'bad_response', httpStatus: httpStatus };

    if (body.store_id && body.store_id !== FLUXLABS_STORE_ID) {
      return { outcome: 'invalid', reason: 'wrong_store', httpStatus: httpStatus };
    }
    var productKey = productKeyForId(body.product_id);
    if (!productKey) {
      return { outcome: 'invalid', reason: 'product_mismatch', httpStatus: httpStatus, productId: body.product_id || null };
    }
    var status = String(body.status || '').toLowerCase();
    if (status === 'disabled') return { outcome: 'invalid', reason: 'disabled', product: productKey, httpStatus: httpStatus };
    if (status === 'expired') return { outcome: 'invalid', reason: 'expired', product: productKey, httpStatus: httpStatus };
    if (body.expires_at) {
      var exp = Date.parse(body.expires_at);
      if (!isNaN(exp) && exp <= now) return { outcome: 'invalid', reason: 'expired', product: productKey, httpStatus: httpStatus };
    }
    if (status !== 'active' && status !== 'inactive') {
      return { outcome: 'invalid', reason: 'unknown_status', product: productKey, httpStatus: httpStatus };
    }
    return {
      outcome: 'valid',
      reason: 'ok',
      product: productKey,
      productId: body.product_id || null,
      licenseId: body.id || null,
      status: status,
      expiresAt: body.expires_at || null,
      mode: body.mode || null,
      activation: typeof body.activation === 'number' ? body.activation : null,
      activationLimit: typeof body.activation_limit === 'number' ? body.activation_limit : null,
      httpStatus: httpStatus
    };
  }

  function messageForReason(v, httpStatus) {
    var reason = v && v.reason;
    if (reason === 'empty') return tr('state.msgEmpty', null, 'Enter the license key from your Creem receipt.');
    if (reason === 'not_found') return tr('state.msgNotFound', null, 'License key not found. Check the key in your Creem receipt email.');
    if (reason === 'bad_request') {
      if (v.apiMessage) return tr('state.msgBadRequest', { msg: v.apiMessage }, 'Creem rejected that key: ' + v.apiMessage);
      return tr('state.msgBadRequestPlain', null, 'Creem rejected that key. Check the key and try again.');
    }
    if (reason === 'unauthorized') return tr('state.msgUnauthorized', null, 'Creem refused to check this key (HTTP 401/403).');
    if (reason === 'wrong_store') return tr('state.msgWrongStore', null, 'That key belongs to a different store, not GetFluxLabs.');
    if (reason === 'product_mismatch') return tr('state.msgProductMismatch', null, 'That key is not for a GetFluxLabs product linked to these tools.');
    if (reason === 'disabled') return tr('state.msgDisabled', null, 'That license has been disabled.');
    if (reason === 'expired') return tr('state.msgExpired', null, 'That license has expired.');
    if (reason === 'limit_reached') return tr('state.msgLimit', null, 'This license has reached its activation limit.');
    if (reason === 'bad_response') return tr('state.msgBadResponse', null, 'Creem returned an unexpected response. Try again in a moment.');
    if (reason === 'network' || (httpStatus && httpStatus >= 500)) {
      return tr('state.msgNetwork', null, 'Could not reach Creem to check the key. Check your connection and try again.');
    }
    return tr('state.msgGeneric', null, 'Could not verify that key. Try again in a moment.');
  }

  function requestValidate(key) {
    if (typeof global.fetch !== 'function') {
      return Promise.resolve({ httpStatus: 0, body: null, error: 'fetch unavailable' });
    }
    var controller = typeof global.AbortController === 'function' ? new global.AbortController() : null;
    var timer = null;
    if (controller && typeof global.setTimeout === 'function') {
      timer = global.setTimeout(function () { try { controller.abort(); } catch (e) { /* ignore */ } }, REQUEST_TIMEOUT_MS);
    }
    var options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: key })
    };
    if (controller) options.signal = controller.signal;
    return global.fetch(CREEM_VALIDATE_URL, options).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (body) {
        return { httpStatus: res.status, body: body };
      });
    }).catch(function (err) {
      return { httpStatus: 0, body: null, error: (err && err.message) ? err.message : 'network' };
    }).then(function (result) {
      if (timer && typeof global.clearTimeout === 'function') global.clearTimeout(timer);
      return result;
    });
  }

  function activateLicense(rawKey) {
    var key = normalizeKey(rawKey);
    if (!key) return Promise.resolve({ ok: false, reason: 'empty', message: messageForReason({ reason: 'empty' }) });
    return requestValidate(key).then(function (res) {
      var v = interpretValidation(res.httpStatus, res.body);
      if (v.outcome !== 'valid') {
        return {
          ok: false,
          reason: v.reason,
          transient: v.outcome === 'transient',
          product: v.product || null,
          message: messageForReason(v, res.httpStatus)
        };
      }
      var data = readEntitlements();
      // If this exact key was saved under another product earlier, drop that entry.
      Object.keys(data.items).forEach(function (k) {
        var entry = data.items[k];
        if (entry && entry.key === key && k !== v.product) delete data.items[k];
      });
      data.items[v.product] = {
        product: v.product,
        productId: v.productId,
        licenseId: v.licenseId,
        key: key,
        status: 'active',
        reason: 'ok',
        expiresAt: v.expiresAt,
        checkedAt: Date.now(),
        mode: v.mode,
        activation: v.activation,
        activationLimit: v.activationLimit
      };
      writeEntitlements(data);
      emit({ type: 'license-activated', product: v.product });
      return { ok: true, product: v.product, name: PRODUCTS[v.product].name, license: data.items[v.product] };
    });
  }

  function refreshEntitlements(options) {
    var opts = options || {};
    var maxAge = typeof opts.maxAgeMs === 'number' ? opts.maxAgeMs : REVALIDATE_MS;
    var now = Date.now();
    var data = readEntitlements();
    var keys = Object.keys(data.items);
    var pending = [];
    keys.forEach(function (productKey) {
      var entry = data.items[productKey];
      if (!entry || !entry.key) return;
      if (!PRODUCTS[productKey] || !PRODUCTS[productKey].available) return;
      if (!opts.force && entry.checkedAt && (now - entry.checkedAt) < maxAge) return;
      pending.push(productKey);
    });
    if (!pending.length) return Promise.resolve(data);

    var changed = false;
    var chain = Promise.resolve();
    pending.forEach(function (productKey) {
      chain = chain.then(function () {
        var entry = data.items[productKey];
        if (!entry) return null;
        return requestValidate(entry.key).then(function (res) {
          var v = interpretValidation(res.httpStatus, res.body, now);
          if (v.outcome === 'valid') {
            entry.productId = v.productId || entry.productId;
            entry.licenseId = v.licenseId || entry.licenseId;
            entry.status = 'active';
            entry.reason = 'ok';
            entry.expiresAt = v.expiresAt;
            entry.mode = v.mode || entry.mode;
            entry.checkedAt = now;
            changed = true;
          } else if (v.outcome === 'invalid') {
            entry.status = 'invalid';
            entry.reason = v.reason;
            entry.checkedAt = now;
            changed = true;
          }
          // transient (offline / 429 / 5xx): keep the last known state
        });
      });
    });

    return chain.then(function () {
      if (changed) {
        writeEntitlements(data);
        emit({ type: 'licenses-refreshed' });
      }
      return data;
    });
  }

  function removeLicense(productKey) {
    var data = readEntitlements();
    if (!data.items[productKey]) return false;
    delete data.items[productKey];
    writeEntitlements(data);
    emit({ type: 'license-removed', product: productKey });
    return true;
  }

  /* ------------------------------------------------------------- Formatting */

  function formatRelativeTime(timestampMs, nowMs) {
    if (!timestampMs) return '';
    var now = typeof nowMs === 'number' ? nowMs : Date.now();
    var diff = Math.max(0, now - timestampMs);
    var min = Math.floor(diff / 60000);
    if (min < 1) return tr('state.relJustNow', null, 'just now');
    if (min < 60) return tr('state.relMin', { n: min }, min + 'm ago');
    var hours = Math.floor(min / 60);
    if (hours < 24) return tr('state.relHour', { n: hours }, hours + 'h ago');
    var days = Math.floor(hours / 24);
    if (days < 30) return tr('state.relDay', { n: days }, days + 'd ago');
    return new Date(timestampMs).toISOString().slice(0, 10);
  }

  function formatDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
  }

  global.FluxState = {
    KEYS: KEYS,
    PRODUCTS: PRODUCTS,
    PRODUCT_ORDER: PRODUCT_ORDER,
    CREEM_VALIDATE_URL: CREEM_VALIDATE_URL,
    FLUXLABS_STORE_ID: FLUXLABS_STORE_ID,
    REVALIDATE_MS: REVALIDATE_MS,
    // recent / counts / favorites
    getRecent: getRecent,
    getCounts: getCounts,
    recordToolUse: recordToolUse,
    clearRecent: clearRecent,
    getFavorites: getFavorites,
    isFavorite: isFavorite,
    toggleFavorite: toggleFavorite,
    // entitlements
    getEntitlements: getEntitlements,
    getEntitlement: getEntitlement,
    isActive: isActive,
    getActiveProducts: getActiveProducts,
    productKeyForId: productKeyForId,
    normalizeKey: normalizeKey,
    maskKey: maskKey,
    interpretValidation: interpretValidation,
    messageForReason: messageForReason,
    activateLicense: activateLicense,
    refreshEntitlements: refreshEntitlements,
    removeLicense: removeLicense,
    // formatting
    formatRelativeTime: formatRelativeTime,
    formatDate: formatDate
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
