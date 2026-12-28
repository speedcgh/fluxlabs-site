/* ==========================================================================
   FluxLabs Tools — theme bootstrap (tools/shared/theme.js)
   Default theme is LIGHT for every visitor (docs/fluxlabs-color-palette-benchmark-2026-12-28.md).
   Dark mode is an explicit opt-in via the header toggle and is remembered in
   localStorage ('fluxlabs_theme'). Loaded synchronously in <head> so a saved
   dark preference applies before first paint. No inline script needed.
   ========================================================================== */

(function (global) {
  'use strict';

  var doc = global.document;
  var root = doc.documentElement;
  var KEY = 'fluxlabs_theme';
  var DARK_BG = '#0f172a';
  var LIGHT_BG = '#f8fafc';

  function stored() {
    try {
      return global.localStorage ? global.localStorage.getItem(KEY) : null;
    } catch (e) {
      return null;
    }
  }

  function current() {
    return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  function syncMeta(theme) {
    var meta = doc.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? DARK_BG : LIGHT_BG);
  }

  function apply(theme, persist) {
    theme = theme === 'dark' ? 'dark' : 'light';
    if (theme === 'dark') root.setAttribute('data-theme', 'dark');
    else root.removeAttribute('data-theme');
    syncMeta(theme);
    if (persist) {
      try {
        if (global.localStorage) global.localStorage.setItem(KEY, theme);
      } catch (e) {
        /* private mode / storage disabled — theme still applies for this page */
      }
    }
    return theme;
  }

  function set(theme) {
    var next = apply(theme, true);
    try {
      doc.dispatchEvent(new CustomEvent('fluxlabs:themechange', { detail: { theme: next } }));
    } catch (e) {
      /* CustomEvent unavailable — ignore */
    }
    return next;
  }

  function toggle() {
    return set(current() === 'dark' ? 'light' : 'dark');
  }

  apply(stored() === 'dark' ? 'dark' : 'light', false);

  global.FluxTheme = {
    key: KEY,
    get: current,
    set: set,
    toggle: toggle,
    apply: function (theme) { return apply(theme, false); }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
