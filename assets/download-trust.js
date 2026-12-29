/* FluxLabs shared download trust card — dependency-free and CSP-safe (no inline styles).
   Usage (one block per product, customise with data-* attributes):
   <div class="download-trust" data-download-trust
        data-product="FluxBridge" data-version="1.5.0"
        data-exe="FluxBridge.exe" data-exe-size="8335872"
        data-release-url="https://github.com/speedcgh/fluxlabs-site/releases/tag/bridge-v1.5.0"
        data-virustotal-url="https://www.virustotal.com/gui/file/<file-hash>"></div>
   Include assets/download-trust.css in <head> and this file with defer. */
(function () {
  'use strict';

  function formatBytes(raw) {
    var n = parseInt(raw, 10);
    if (!isFinite(n) || n <= 0) return '';
    return n.toLocaleString('en-US') + ' bytes';
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function buildCard(root) {
    var d = root.dataset;
    var product = d.product || 'GetFluxLabs release';
    var version = d.version || '';
    var exeSize = formatBytes(d.exeSize);
    var releaseUrl = d.releaseUrl || '';
    var vtUrl = d.virustotalUrl || '';

    var card = el('section', 'dt-card');
    card.setAttribute('aria-label', product + ' download');

    var head = el('div', 'dt-head');
    var title = el('div', 'dt-title');
    title.appendChild(el('span', 'dt-badge', 'Official release'));
    title.appendChild(el('span', 'dt-name', product + (version ? ' v' + version : '')));
    if (exeSize && d.exe) title.appendChild(el('span', 'dt-meta', exeSize + ' ' + d.exe));
    else if (exeSize) title.appendChild(el('span', 'dt-meta', exeSize));
    head.appendChild(title);

    var actions = el('div', 'dt-actions');
    if (vtUrl) {
      var vt = el('a', 'dt-link', 'VirusTotal scan \u2197');
      vt.href = vtUrl;
      vt.target = '_blank';
      vt.rel = 'noopener noreferrer';
      actions.appendChild(vt);
    }
    if (releaseUrl) {
      var rel = el('a', 'dt-link', 'GitHub Release \u2197');
      rel.href = releaseUrl;
      rel.target = '_blank';
      rel.rel = 'noopener noreferrer';
      actions.appendChild(rel);
    }
    head.appendChild(actions);
    card.appendChild(head);

    card.appendChild(el('p', 'dt-tip',
      'New independent app release (code signing in progress). If Chrome shows \u2018Uncommon/Suspicious download\u2019, click Keep; on Windows SmartScreen click \u2018More info \u2192 Run anyway\u2019.'));

    root.appendChild(card);
  }

  function init() {
    var nodes = document.querySelectorAll('[data-download-trust]');
    for (var i = 0; i < nodes.length; i++) buildCard(nodes[i]);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
