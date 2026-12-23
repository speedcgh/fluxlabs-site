/* FluxLabs shared download trust card — dependency-free and CSP-safe (no inline styles).
   Usage (one block per product, customise with data-* attributes):
   <div class="download-trust" data-download-trust
        data-product="FluxBridge" data-version="1.5.0"
        data-exe="FluxBridge.exe" data-exe-size="8335872" data-exe-sha256="<hex>"
        data-zip="FluxBridge-v1.5.0-win64.zip" data-zip-size="8075225" data-zip-sha256="<hex>"
        data-release-url="https://github.com/speedcgh/fluxlabs-site/releases/tag/bridge-v1.5.0"
        data-virustotal-url="https://www.virustotal.com/gui/file/<exe-sha256>"></div>
   Include assets/download-trust.css in <head> and this file with defer. */
(function () {
  'use strict';

  function formatBytes(raw) {
    var n = parseInt(raw, 10);
    if (!isFinite(n) || n <= 0) return '';
    return n.toLocaleString('en-US') + ' bytes';
  }

  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'dt-offscreen';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyText(text, done) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(legacyCopy(text)); });
    } else {
      done(legacyCopy(text));
    }
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function buildHashRow(labelText, fileName, hash, live) {
    var row = el('div', 'dt-hash-row');
    var label = el('span', 'dt-label', labelText);
    if (fileName) label.appendChild(el('span', 'dt-file', fileName));
    var code = el('code', 'dt-hash', hash);
    var btn = el('button', 'dt-copy', 'Copy');
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Copy ' + labelText + (fileName ? ' for ' + fileName : ''));
    btn.addEventListener('click', function () {
      copyText(hash, function (ok) {
        btn.textContent = ok ? 'Copied!' : 'Press Ctrl+C';
        btn.classList.toggle('is-copied', ok);
        if (live) live.textContent = ok ? labelText + ' copied to clipboard' : labelText + ' copy failed';
        if (btn._dtTimer) clearTimeout(btn._dtTimer);
        btn._dtTimer = setTimeout(function () {
          btn.textContent = 'Copy';
          btn.classList.remove('is-copied');
        }, 1800);
      });
    });
    row.appendChild(label);
    row.appendChild(code);
    row.appendChild(btn);
    return row;
  }

  function asciiLower(s) { return (s || '').toLowerCase(); }

  function buildCard(root) {
    var d = root.dataset;
    var product = d.product || 'FluxLabs release';
    var version = d.version || '';
    var exe = d.exe || '';
    var exeSha = asciiLower(d.exeSha256);
    var exeSize = formatBytes(d.exeSize);
    var zip = d.zip || '';
    var zipSha = asciiLower(d.zipSha256);
    var zipSize = formatBytes(d.zipSize);
    var releaseUrl = d.releaseUrl || '';
    var vtUrl = d.virustotalUrl || (exeSha ? 'https://www.virustotal.com/gui/file/' + exeSha : '');

    var card = el('section', 'dt-card');
    card.setAttribute('aria-label', product + ' download verification');

    var head = el('div', 'dt-head');
    var title = el('div', 'dt-title');
    title.appendChild(el('span', 'dt-badge', 'Verified release'));
    title.appendChild(el('span', 'dt-name', product + (version ? ' v' + version : '')));
    if (exeSize) title.appendChild(el('span', 'dt-meta', exeSize + ' EXE'));
    if (zipSize) title.appendChild(el('span', 'dt-meta', '\u00b7 ' + zipSize + ' ZIP'));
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

    var live = el('span', 'dt-live');
    live.setAttribute('aria-live', 'polite');

    var hashes = el('div', 'dt-hashes');
    if (exeSha) hashes.appendChild(buildHashRow('EXE SHA-256', exe || 'EXE', exeSha, live));
    if (zipSha) hashes.appendChild(buildHashRow('ZIP SHA-256', zip || 'ZIP', zipSha, live));
    card.appendChild(hashes);

    card.appendChild(el('p', 'dt-tip',
      'New indie release (code signing in progress). If Chrome shows \u2018Uncommon/Suspicious download\u2019, click Keep; on Windows SmartScreen click \u2018More info \u2192 Run anyway\u2019. Verify via VirusTotal & SHA-256 above.'));

    card.appendChild(live);
    root.appendChild(card);
  }

  function init() {
    var nodes = document.querySelectorAll('[data-download-trust]');
    for (var i = 0; i < nodes.length; i++) buildCard(nodes[i]);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
