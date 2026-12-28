# FluxLabs Tools

Free, 100% local browser tools served from `https://getfluxlabs.com/tools/`.
Everything runs in the visitor's browser — no uploads, no CDN (vendored libs live in `vendor/`).

## Add a new tool (3 lines)

1. Create the folder with its page: `tools/<slug>/index.html` (copy the `<head>` meta + JSON-LD
   and the script order from an existing tool, e.g. `tools/srt-sync/index.html`). Set
   `<body data-tool-id="<slug>" data-related-product="mirror|fluxbridge">` and a
   `<section data-recommend data-product="...">` recommendation card.
2. Add one entry to `tools/tools.json` (`id`, `slug`, `path`, `category`, `title`, `desc`,
   `icon`, `status`, `relatedProduct`, `keywords`) — the hub cards, category chips, search and
   recent strip pick it up automatically. Use an existing category id or add one to `categories`.
3. Add `<url><loc>https://getfluxlabs.com/tools/<slug>/</loc>…</url>` to `/sitemap.xml`.

## Shared files

- `shared/tools.css` — design tokens (light/dark via `prefers-color-scheme`), header/footer,
  cards, drop zones, bottom sheet, 4–8px radii, ≥44px touch targets, safe-area padding.
- `shared/flux-state.js` — `localStorage` state: `fluxlabs_recent_tools`, `fluxlabs_tool_counts`,
  `fluxlabs_favorite_tools`, `fluxlabs_entitlements`. Handles Creem public license validation
  (`POST https://api.creem.io/v1/client/licenses/validate`, key only, no API key) and maps live
  product IDs (`PRODUCTS`) to `fluxbridge` / `mirror` / `tools_pro`.
- `shared/header-footer.js` — injects header, mobile menu, footer, the license bottom sheet
  (backdrop / Escape / close button light dismiss, focus trap, scroll lock), records tool usage
  and renders `[data-recommend]` cards (one main product per card, free-to-try copy only, links
  carry `?from=<product>&ref=tools-<slug>`). Also exposes `FluxUI.showLocalSuccess()` for the
  inline "Downloaded locally ✓ — nothing was uploaded" success line.
- `shared/network-probe.js` — shared Cloudflare public-endpoint probes (direct IP trace, DoH,
  website reachability, HTTP RTT) + pure helpers for the four-way diagnosis. Used by
  `usb-tethering-check/` and reusable by the Speed Test tool. Network diagnostic pages must use
  the honest badge `No file upload · runs in your browser` (never `100% Local · No Upload`) and
  list the endpoints they contact.
- `vendor/` — `pdf-lib.min.js` (MIT) and `qrcode.js` (MIT). See `vendor/THIRD_PARTY_NOTICES.md`.

## Rules

- No inline `<script>` / `<style>` / `onclick` / `style=""` — all handlers live in the JS files
  so pages stay compatible with a strict `script-src 'self'; style-src 'self'` CSP.
- No external fonts or CDN requests (only the site-wide Cloudflare Web Analytics beacon).
- Never upload user files: read with `File`/`Blob` APIs, write results with `Blob` + object URLs.
