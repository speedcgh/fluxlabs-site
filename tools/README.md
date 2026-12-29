# GetFluxLabs Tools

Free, 100% local browser tools served from `https://getfluxlabs.com/tools/`.
Everything runs in the visitor's browser — no uploads, no CDN (vendored libs live in `vendor/`).

## Add a new tool (3 lines)

1. Create the folder with its page: `tools/<slug>/index.html` (copy the `<head>` meta + JSON-LD
   and the script order from an existing tool, e.g. `tools/usb-tethering-check/index.html`). Set
   `<body data-tool-id="<slug>" data-related-product="mirror|fluxbridge">`.
   Simple UI (2026-12-28, `docs/fluxlabs-simple-ui-benchmark-2026-12-28.md`): first screen = title +
   one-line sub + one small trust badge + the tool workspace; long explanations go in one
   `<details class="how-it-works">` accordion; at the bottom put ONE unified
   `<section class="fl-more">` grid — the two products first (`data-recommend` +
   `data-rec-variant="unified"`, `Free to try` copy only, no pricing) then the other free tools in
   the same `.fl-card` anatomy.
2. Add one entry to `tools/tools.json` (`id`, `slug`, `path`, `category`, `title`, `desc`,
   `icon`, `status`, `relatedProduct`, `keywords`) — the hub cards, category chips, search and
   recent strip pick it up automatically. Use an existing category id or add one to `categories`.
3. Add `<url><loc>https://getfluxlabs.com/tools/<slug>/</loc>…</url>` to `/sitemap.xml`.

## Shared files

- `shared/tools.css` — design tokens (**default = light** bright palette; dark mode is opt-in
  via `html[data-theme="dark"]`, `docs/fluxlabs-color-palette-benchmark-2026-12-28.md`),
  header/footer, cards, drop zones, bottom sheet, 4–8px radii, ≥44px touch targets, safe-area padding.
- `shared/theme.js` — loaded in `<head>`: applies the saved theme (`localStorage.fluxlabs_theme`)
  before first paint; exposes `FluxTheme.toggle()`. The header theme button lives in
  `header-footer.js` (`.js-theme-toggle`).
- `shared/i18n.js` — generated 9-language module (`en · ko · ja · zh · es · pt · de · fr · ru`),
  loaded synchronously in `<head>` right after `theme.js` (hub: `shared/i18n.js`, tools:
  `../shared/i18n.js`). Language priority: `?lang=ko` query → `localStorage.fluxlabs_lang` →
  `navigator.languages` / `navigator.language` (base language; `zh-TW`/`zh-HK`/`zh-Hant` fall back
  to `zh`) → `en`. Sets `<html lang>` + `data-lang`, exposes `FluxI18n.t(key, vars, fallback)`,
  `getLang()`, `getSource()`, `setLang(code)`, `apply(root)`, `options()`, and translates
  `data-i18n` (textContent), `data-i18n-html` (innerHTML), `data-i18n-placeholder`,
  `data-i18n-aria`, `data-i18n-title`. `setLang()` persists the choice, updates `?lang=` when it
  was in the URL, and dispatches `fluxlabs:langchange` on `document` (hub + tool scripts re-render
  their dynamic strings on it). The header (desktop + mobile menu) has a `.js-lang-select`
  `<select>` next to the theme toggle. **Do not edit `i18n.js` directly**: edit the dictionaries
  in `shared/i18n-src/<lang>.json` and run `python3 tools/shared/build_i18n.py` (checks 9-language
  key parity: 568 keys each, 0 missing). JS helpers must call `FluxI18n.t(key, vars, fallback)`
  with the English fallback so pure helpers still work in unit tests without a DOM. Free-tool pages
  must never bind pricing / Pro wording in any language (checked by `static_checks.py`).
  `shared/i18n-src/` is not referenced at runtime — only `i18n.js` ships.
- `shared/flux-state.js` — `localStorage` state: `fluxlabs_recent_tools`, `fluxlabs_tool_counts`,
  `fluxlabs_favorite_tools`, `fluxlabs_entitlements`. Handles Creem public license validation
  (`POST https://api.creem.io/v1/client/licenses/validate`, key only, no API key) and maps live
  product IDs (`PRODUCTS`) to `fluxbridge` / `mirror` / `tools_pro`.
- `shared/header-footer.js` — injects header, mobile menu, footer, the license bottom sheet
  (backdrop / Escape / close button light dismiss, focus trap, scroll lock), records tool usage
  and renders `[data-recommend]` cards (one main product per card, free-to-try copy only, links
  carry `?from=<product>&ref=tools-<slug>`). `data-rec-variant="unified"` renders the card as a
  `.fl-card` inside the page's unified GetFluxLabs list (same anatomy as the free-tool cards, flips
  to the green Active state when the product is owned). Also exposes `FluxUI.showLocalSuccess()`
  for the inline "Downloaded locally ✓ — nothing was uploaded" success line.
- `shared/network-probe.js` — shared Cloudflare public-endpoint probes (direct IP trace, DoH,
  website reachability, HTTP RTT) + pure helpers for the four-way diagnosis. Used by
  `usb-tethering-check/` and reusable by the Speed Test tool. Network diagnostic pages must use
  the honest badge `No file upload · runs in your browser` (never `100% Local · No Upload`) and
  list the endpoints they contact.
- `vendor/` — `pdf-lib.min.js` (MIT) and `qrcode.js` (MIT). See `vendor/THIRD_PARTY_NOTICES.md`.

## Rules

- Every tool page `<head>` carries `<meta name="color-scheme" content="light">`,
  a single `<meta name="theme-color" content="#f8fafc">`, and `<script src="../shared/theme.js"></script>`
  right after the stylesheet (hub: `shared/theme.js`), followed by `shared/i18n.js`.
- New visible text must be translatable: put `data-i18n*` attributes in HTML, use
  `FluxI18n.t(key, vars, fallback)` in JS, and add the key to all 9 dictionaries in
  `shared/i18n-src/` before running `build_i18n.py`.
- No inline `<script>` / `<style>` / `onclick` / `style=""` — all handlers live in the JS files
  so pages stay compatible with a strict `script-src 'self'; style-src 'self'` CSP.
- No external fonts or CDN requests (only the site-wide Cloudflare Web Analytics beacon).
- Never upload user files: read with `File`/`Blob` APIs, write results with `Blob` + object URLs.
