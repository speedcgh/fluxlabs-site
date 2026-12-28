#!/usr/bin/env python3
"""Build tools/shared/i18n.js from i18n-src/<lang>.json dictionaries."""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "i18n-src")
OUT = os.path.join(HERE, "i18n.js")
LANGS = ["en", "ko", "ja", "zh", "es", "pt", "de", "fr", "ru"]
LANG_NAMES = {
    "en": "English", "ko": "한국어", "ja": "日本語", "zh": "简体中文", "es": "Español",
    "pt": "Português", "de": "Deutsch", "fr": "Français", "ru": "Русский",
}
CORE_HEAD = """/* ==========================================================================
   FluxLabs Tools — i18n (tools/shared/i18n.js)
   GENERATED FILE — edit i18n-src/<lang>.json and run build_i18n.py.
   9 languages: en · ko · ja · zh · es · pt · de · fr · ru
   Language priority: ?lang= query  >  localStorage fluxlabs_lang  >  navigator.languages  >  en.
   Loaded synchronously in <head> so <html lang> and data-lang are set before first paint.
   API: window.FluxI18n.t(key, vars) / getLang() / setLang(code) / apply(root)
        data-i18n (textContent) · data-i18n-html (innerHTML) ·
        data-i18n-placeholder · data-i18n-aria · data-i18n-title
   ========================================================================== */
(function (global) {
  'use strict';

  var SUPPORTED = ['en', 'ko', 'ja', 'zh', 'es', 'pt', 'de', 'fr', 'ru'];
  var DEFAULT_LANG = 'en';
  var STORAGE_KEY = 'fluxlabs_lang';
  var LANG_NAMES = %(names)s;
  var DICT = %(dict)s;

  var doc = global.document || null;
  var current = DEFAULT_LANG;
  var source = 'default';

  function normalize(code) {
    if (code === null || code === undefined) return '';
    var c = String(code).trim().toLowerCase().replace(/_/g, '-');
    if (!c) return '';
    if (c === 'zh-tw' || c === 'zh-hk' || c === 'zh-mo' || c === 'zh-hant') return 'zh';
    var base = c.split('-')[0];
    return SUPPORTED.indexOf(base) !== -1 ? base : '';
  }

  function detect() {
    try {
      if (global.location) {
        var q = new URLSearchParams(global.location.search).get('lang');
        var qn = normalize(q);
        if (qn) return { lang: qn, source: 'query' };
      }
    } catch (e) { /* ignore */ }
    try {
      var s = global.localStorage ? global.localStorage.getItem(STORAGE_KEY) : null;
      var sn = normalize(s);
      if (sn) return { lang: sn, source: 'storage' };
    } catch (e2) { /* ignore */ }
    try {
      var nav = global.navigator || {};
      var list = (nav.languages && nav.languages.length) ? nav.languages : [nav.language || nav.userLanguage || ''];
      for (var i = 0; i < list.length; i++) {
        var nn = normalize(list[i]);
        if (nn) return { lang: nn, source: 'navigator' };
      }
    } catch (e3) { /* ignore */ }
    return { lang: DEFAULT_LANG, source: 'default' };
  }

  function dictFor(lang) { return DICT[lang] || DICT[DEFAULT_LANG] || {}; }

  function interpolate(str, vars) {
    if (!vars) return str;
    return String(str).replace(/\\{([a-zA-Z0-9_]+)\\}/g, function (m, name) {
      return Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : m;
    });
  }

  function t(key, vars, fallback) {
    var s = dictFor(current)[key];
    if (s === undefined) s = (DICT[DEFAULT_LANG] || {})[key];
    if (s === undefined) s = (fallback !== undefined ? fallback : key);
    return interpolate(s, vars);
  }

  function apply(root) {
    if (!doc) return;
    var scope = root || doc;
    if (!scope.querySelectorAll) return;
    var nodes = scope.querySelectorAll('[data-i18n]');
    for (var i = 0; i < nodes.length; i++) nodes[i].textContent = t(nodes[i].getAttribute('data-i18n'));
    nodes = scope.querySelectorAll('[data-i18n-html]');
    for (var j = 0; j < nodes.length; j++) nodes[j].innerHTML = t(nodes[j].getAttribute('data-i18n-html'));
    nodes = scope.querySelectorAll('[data-i18n-placeholder]');
    for (var k = 0; k < nodes.length; k++) nodes[k].setAttribute('placeholder', t(nodes[k].getAttribute('data-i18n-placeholder')));
    nodes = scope.querySelectorAll('[data-i18n-aria]');
    for (var a = 0; a < nodes.length; a++) nodes[a].setAttribute('aria-label', t(nodes[a].getAttribute('data-i18n-aria')));
    nodes = scope.querySelectorAll('[data-i18n-title]');
    for (var b = 0; b < nodes.length; b++) nodes[b].setAttribute('title', t(nodes[b].getAttribute('data-i18n-title')));
  }

  function paintRoot() {
    if (!doc || !doc.documentElement) return;
    doc.documentElement.setAttribute('lang', current);
    doc.documentElement.setAttribute('data-lang', current);
  }

  function setLang(code, opts) {
    var next = normalize(code);
    if (!next) return current;
    current = next;
    source = (opts && opts.source) || 'manual';
    paintRoot();
    if (!opts || opts.persist !== false) {
      try { if (global.localStorage) global.localStorage.setItem(STORAGE_KEY, current); } catch (e) { /* ignore */ }
    }
    try {
      if (global.location && global.history && URLSearchParams) {
        var url = new URL(global.location.href);
        if (url.searchParams.has('lang')) {
          url.searchParams.set('lang', current);
          global.history.replaceState(null, '', url.pathname + url.search + url.hash);
        }
      }
    } catch (e2) { /* ignore */ }
    apply(doc);
    try {
      if (doc && typeof doc.dispatchEvent === 'function' && typeof global.CustomEvent === 'function') {
        doc.dispatchEvent(new global.CustomEvent('fluxlabs:langchange', { detail: { lang: current, source: source } }));
      }
    } catch (e3) { /* ignore */ }
    return current;
  }

  var detected = detect();
  current = detected.lang;
  source = detected.source;
  paintRoot();

  global.FluxI18n = {
    key: STORAGE_KEY,
    supported: SUPPORTED.slice(),
    names: LANG_NAMES,
    defaultLang: DEFAULT_LANG,
    normalize: normalize,
    detect: detect,
    getLang: function () { return current; },
    getSource: function () { return source; },
    setLang: setLang,
    t: t,
    apply: apply,
    options: function () {
      return SUPPORTED.map(function (code) { return { code: code, name: LANG_NAMES[code] || code }; });
    },
    has: function (key) { return Object.prototype.hasOwnProperty.call(dictFor(current), key); }
  };

  if (doc && doc.readyState !== 'loading') {
    paintRoot();
    apply(doc);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
"""


def main():
    dicts = {}
    langs_found = sorted(f[:-5] for f in os.listdir(SRC) if f.endswith(".json"))
    for lang in langs_found:
        with open(os.path.join(SRC, lang + ".json"), encoding="utf-8") as f:
            dicts[lang] = json.load(f)
    missing = [l for l in LANGS if l not in dicts]
    if missing:
        raise SystemExit("missing language dictionaries: %s" % missing)
    ordered = {l: dicts[l] for l in LANGS}
    names = json.dumps(LANG_NAMES, ensure_ascii=False)
    dd = json.dumps(ordered, ensure_ascii=False, separators=(",", ":"))
    dd = dd.replace("</", "<\\/")
    out = CORE_HEAD % {"names": names, "dict": dd}
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(out)
    en_keys = set(ordered["en"].keys())
    for l in LANGS:
        ks = set(ordered[l].keys())
        miss = sorted(en_keys - ks)
        extra = sorted(ks - en_keys)
        print(l, "keys:", len(ks), "missing:", len(miss), "extra:", len(extra),
              (("missing=" + str(miss[:6])) if miss else ""), (("extra=" + str(extra[:6])) if extra else ""))
    print("wrote", OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    main()
