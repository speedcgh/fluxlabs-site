/* ==========================================================================
   ADB Connection Diagnostic Wizard (tools/adb-check/adb-check.js)

   Pure client-side troubleshooting wizard for Android adb connection issues.
   Zero external libraries, zero network requests, CSP-safe (no inline styles
   or handlers). All commands are copy-only — nothing is executed.
   ========================================================================== */

(function (global) {
  'use strict';

  var doc = global.document || null;

  var STATES = ['unauthorized', 'offline', 'empty', 'driver', 'wireless'];
  var OS_LIST = ['windows', 'macos', 'linux'];
  var BRANDS = ['samsung', 'xiaomi', 'pixel', 'other'];

  function tr(key, vars, fallback) {
    var I = global.FluxI18n;
    if (I && typeof I.t === 'function') return I.t(key, vars, fallback);
    var out = fallback !== undefined ? fallback : key;
    if (!vars) return out;
    return String(out).replace(/\{([a-zA-Z0-9_]+)\}/g, function (m, name) {
      return Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : m;
    });
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function detectOs() {
    try {
      var nav = global.navigator || {};
      var p = ((nav.userAgentData && nav.userAgentData.platform) || nav.platform || nav.userAgent || '').toLowerCase();
      if (p.indexOf('mac') !== -1) return 'macos';
      if (p.indexOf('linux') !== -1 && p.indexOf('android') === -1) return 'linux';
    } catch (e) { /* ignore */ }
    return 'windows';
  }

  function stateLabel(state) {
    var map = {
      unauthorized: 'unauthorized',
      offline: 'offline',
      empty: 'No device listed (empty list)',
      driver: 'Windows driver / device not recognized',
      wireless: 'Wireless (Wi-Fi) connection failed'
    };
    return tr('adb.state.' + state + '.label', null, map[state] || state);
  }

  function osLabel(os) {
    var map = { windows: 'Windows', macos: 'macOS', linux: 'Linux' };
    return tr('adb.os.' + os, null, map[os] || os);
  }

  function brandLabel(brand) {
    var map = { samsung: 'Samsung', xiaomi: 'Xiaomi', pixel: 'Google Pixel', other: 'Other' };
    return tr('adb.brand.' + brand, null, map[brand] || brand);
  }

  /* Build the diagnostic plan for any state x os x brand combination. */
  function diagnose(state, os, brand) {
    if (STATES.indexOf(state) === -1) state = 'unauthorized';
    if (OS_LIST.indexOf(os) === -1) os = 'windows';
    if (BRANDS.indexOf(brand) === -1) brand = 'samsung';

    var meaning = '';
    var steps = [];
    var commands = [];
    var nextState = 'empty';
    var nextText = '';

    function addStep(id, key, fallback, priority) {
      steps.push({ id: id, text: tr(key, null, fallback), priority: !!priority });
    }

    function addCmd(labelKey, labelFallback, cmd) {
      commands.push({ label: tr(labelKey, null, labelFallback), cmd: cmd });
    }

    if (state === 'unauthorized') {
      meaning = tr(
        'adb.meaning.unauthorized',
        null,
        'Your PC sees the phone over USB, but the phone has not approved this computer\'s RSA debugging key yet.'
      );
      addStep(
        'unauth-allow',
        'adb.step.unauthAllow',
        'Unlock the phone screen and tap "Allow USB debugging" (check "Always allow from this computer").',
        true
      );
      if (brand === 'samsung') {
        addStep(
          'unauth-samsung',
          'adb.step.samsungAutoBlocker',
          'Samsung (One UI 6+): Turn off Auto Blocker in Settings → Security and privacy → Auto Blocker, which blocks USB debugging prompts.',
          true
        );
      } else if (brand === 'xiaomi') {
        addStep(
          'unauth-xiaomi',
          'adb.step.xiaomiSecurity',
          'Xiaomi / MIUI / HyperOS: In Developer options, also enable "USB debugging (Security settings)" and "Install via USB" (requires Mi account sign-in).',
          true
        );
      } else if (brand === 'pixel') {
        addStep(
          'unauth-pixel',
          'adb.step.pixelUsbPrompt',
          'Google Pixel: Pull down the USB notification and switch from Charging to File Transfer to re-trigger the RSA key prompt.',
          false
        );
      } else {
        addStep(
          'unauth-other',
          'adb.step.otherSecurity',
          'Check Developer options for any vendor-specific USB security toggle (such as "Disable permission monitoring") and enable it if needed.',
          false
        );
      }
      addStep(
        'unauth-revoke',
        'adb.step.unauthRevoke',
        'If no dialog appears: open Developer options → "Revoke USB debugging authorizations", toggle USB debugging off and back on, then replug the USB cable.',
        false
      );
      addStep(
        'unauth-mtp',
        'adb.step.usbModeMtp',
        'Set the phone\'s USB mode to File transfer (MTP) — not Charging only.',
        false
      );
      addStep(
        'unauth-restart',
        'adb.step.restartServer',
        'Restart the ADB server on your PC and re-check the device list.',
        false
      );

      addCmd('adb.cmd.restartServer', 'Restart the ADB server', 'adb kill-server && adb start-server');
      addCmd('adb.cmd.listDevices', 'Verify device authorization state', 'adb devices -l');

      nextState = 'empty';
      nextText = tr(
        'adb.next.fromUnauthorized',
        null,
        'Still no prompt on the phone, or the device disappeared completely? Check the "No device listed" steps next.'
      );
    } else if (state === 'offline') {
      meaning = tr(
        'adb.meaning.offline',
        null,
        'The phone was detected, but the ADB daemon is not responding — usually a stale session, flaky cable/port, or wrong USB mode.'
      );
      addStep(
        'off-cable',
        'adb.step.offlineCable',
        'Unplug and replug the phone. Try another known data USB cable and plug directly into a PC USB port (avoid USB hubs or front-panel adapters).',
        true
      );
      addStep(
        'off-mtp',
        'adb.step.usbModeMtp',
        'Set the phone\'s USB mode to File transfer (MTP) — not Charging only.',
        true
      );
      if (brand === 'samsung') {
        addStep(
          'off-samsung',
          'adb.step.samsungAutoBlocker',
          'Samsung (One UI 6+): Turn off Auto Blocker in Settings → Security and privacy → Auto Blocker, which blocks USB debugging prompts.',
          true
        );
      } else if (brand === 'xiaomi') {
        addStep(
          'off-xiaomi',
          'adb.step.xiaomiSecurity',
          'Xiaomi / MIUI / HyperOS: In Developer options, also enable "USB debugging (Security settings)" and "Install via USB" (requires Mi account sign-in).',
          false
        );
      }
      addStep(
        'off-reconnect',
        'adb.step.offlineReconnect',
        'Run adb reconnect offline and restart the ADB server to clear stale USB sessions.',
        false
      );
      addStep(
        'off-tools',
        'adb.step.updatePlatformTools',
        'Update Android SDK Platform-Tools to the latest version — older adb binaries often stall as offline on newer Android versions.',
        false
      );

      addCmd('adb.cmd.reconnectOffline', 'Ask ADB to reconnect offline devices', 'adb reconnect offline');
      addCmd('adb.cmd.restartServer', 'Restart the ADB server', 'adb kill-server && adb start-server');
      addCmd('adb.cmd.listDevices', 'Check device status', 'adb devices -l');
      addCmd('adb.cmd.version', 'Check Android Platform-Tools version', 'adb version');

      nextState = 'empty';
      nextText = tr(
        'adb.next.fromOffline',
        null,
        'Still stuck offline after swapping cables and restarting the server? Follow the "No device listed" checklist.'
      );
    } else if (state === 'empty') {
      meaning = tr(
        'adb.meaning.empty',
        null,
        'ADB did not detect any Android device — usually USB debugging is off, the cable is charge-only, adb is missing from PATH, or a USB driver is missing.'
      );
      addStep(
        'emp-dev',
        'adb.step.enableDevOptions',
        'Enable Developer options (Settings → About phone → tap "Build number" 7 times) and turn on USB debugging.',
        true
      );
      addStep(
        'emp-mtp',
        'adb.step.usbModeMtp',
        'Set the phone\'s USB mode to File transfer (MTP) — not Charging only.',
        true
      );
      addStep(
        'emp-cable',
        'adb.step.replaceChargeCable',
        'Replace charge-only USB cables (many thin charging cables lack data wires) and connect directly to a PC port.',
        true
      );
      if (brand === 'samsung') {
        addStep(
          'emp-samsung',
          'adb.step.samsungAutoBlocker',
          'Samsung (One UI 6+): Turn off Auto Blocker in Settings → Security and privacy → Auto Blocker, which blocks USB debugging prompts.',
          false
        );
      } else if (brand === 'xiaomi') {
        addStep(
          'emp-xiaomi',
          'adb.step.xiaomiDev',
          'Xiaomi / MIUI / HyperOS: Tap "MIUI version" or "OS version" 7 times in About phone, then enable USB debugging and "USB debugging (Security settings)".',
          false
        );
      } else if (brand === 'pixel') {
        addStep(
          'emp-pixel',
          'adb.step.pixelDriver',
          'Google Pixel on Windows: Install the Google USB Driver via Android Studio → SDK Manager → SDK Tools → Google USB Driver.',
          false
        );
      }
      if (os === 'windows') {
        addStep(
          'emp-win-driver',
          'adb.step.windowsOemDriver',
          'Windows: Install the OEM or Google USB driver if Device Manager shows an unknown device or warning icon.',
          false
        );
      } else if (os === 'macos') {
        addStep(
          'emp-mac-perm',
          'adb.step.macosUsbAllow',
          'macOS: Click "Allow" if macOS prompts to allow the USB accessory to connect, and avoid unpowered USB-C hubs.',
          false
        );
      } else {
        addStep(
          'emp-linux-udev',
          'adb.step.linuxUdev',
          'Linux: Check lsusb to confirm the phone is visible at the OS level and verify udev rules / plugdev group permissions.',
          false
        );
      }
      addStep(
        'emp-path',
        'adb.step.checkPath',
        'Check adb version and confirm Android Platform-Tools is in your PATH, then restart the ADB server.',
        false
      );

      if (os === 'windows') {
        addCmd('adb.cmd.whereAdb', 'Check adb location in Windows PATH', 'where adb');
      } else {
        addCmd('adb.cmd.whichAdb', 'Check adb location in PATH', 'which adb');
      }
      addCmd('adb.cmd.version', 'Confirm Platform-Tools is installed', 'adb version');
      addCmd('adb.cmd.restartServer', 'Restart the ADB server', 'adb kill-server && adb start-server');
      addCmd('adb.cmd.listDevices', 'List connected devices with details', 'adb devices -l');
      if (os === 'linux') {
        addCmd('adb.cmd.lsusb', 'Verify the kernel sees the USB device (Linux)', 'lsusb');
      }

      if (os === 'windows') {
        nextState = 'driver';
        nextText = tr(
          'adb.next.fromEmptyWindows',
          null,
          'Still empty on Windows? Your PC may be missing the Android USB driver — check the Windows driver steps next.'
        );
      } else {
        nextState = 'wireless';
        nextText = tr(
          'adb.next.fromEmptyOther',
          null,
          'Still not listed over USB? Try connecting over Wi-Fi with Wireless debugging instead.'
        );
      }
    } else if (state === 'driver') {
      meaning = tr(
        'adb.meaning.driver',
        null,
        'Windows sees a USB device but lacks the right Android ADB interface driver, or the USB port/mode is preventing driver binding.'
      );
      if (os !== 'windows') {
        addStep(
          'drv-nonwin',
          'adb.step.driverNonWindowsNote',
          'Note: macOS and Linux do not use Windows Device Manager (.inf) drivers. If you are troubleshooting a Windows PC, follow the steps below; otherwise check cable/USB mode or Linux udev rules.',
          true
        );
      }
      addStep(
        'drv-devmgmt',
        'adb.step.driverDevMgmt',
        'Open Device Manager (devmgmt.msc) and look under "Android Device" or "Other devices" for a yellow warning icon.',
        true
      );
      if (brand === 'pixel') {
        addStep(
          'drv-pixel',
          'adb.step.driverPixelPath',
          'Google Pixel: Right-click the device → Update driver → Browse my computer → select %LOCALAPPDATA%\\Android\\Sdk\\extras\\google\\usb_driver (install via SDK Manager → SDK Tools → Google USB Driver).',
          true
        );
      } else if (brand === 'samsung') {
        addStep(
          'drv-samsung',
          'adb.step.driverSamsungSwitch',
          'Samsung: Install Samsung Smart Switch for Windows (includes the official Samsung Android USB driver) and disable Auto Blocker on One UI 6+.',
          true
        );
      } else if (brand === 'xiaomi') {
        addStep(
          'drv-xiaomi',
          'adb.step.driverXiaomiMi',
          'Xiaomi: Install the Mi USB Driver or Xiaomi Assistant on Windows, then reconnect the phone.',
          true
        );
      } else {
        addStep(
          'drv-other',
          'adb.step.driverOtherOem',
          'Other Android brands: Right-click the device → Update driver → install the manufacturer\'s USB driver or browse to %LOCALAPPDATA%\\Android\\Sdk\\extras\\google\\usb_driver.',
          true
        );
      }
      addStep(
        'drv-mtp',
        'adb.step.driverMtpTrigger',
        'Switch the phone\'s USB mode to File transfer (MTP) to trigger Windows driver enumeration.',
        false
      );
      addStep(
        'drv-usb2',
        'adb.step.driverUsb2Port',
        'Try another direct port on the PC — USB 2.0 ports on the motherboard back panel are often more reliable than hubs.',
        false
      );
      addStep(
        'drv-restart',
        'adb.step.driverRestartAdb',
        'After the warning icon clears in Device Manager, run adb kill-server and adb devices.',
        false
      );

      if (os === 'windows') {
        addCmd('adb.cmd.openDevMgmt', 'Open Windows Device Manager', 'devmgmt.msc');
        addCmd('adb.cmd.killServer', 'Stop the ADB server', 'adb kill-server');
        addCmd('adb.cmd.devicesPlain', 'Start ADB and list devices', 'adb devices');
      } else {
        addCmd('adb.cmd.restartServer', 'Restart the ADB server', 'adb kill-server && adb start-server');
        addCmd('adb.cmd.listDevices', 'List connected devices', 'adb devices -l');
        if (os === 'linux') {
          addCmd('adb.cmd.lsusb', 'Verify the kernel sees the USB device (Linux)', 'lsusb');
        }
      }

      nextState = 'unauthorized';
      nextText = tr(
        'adb.next.fromDriver',
        null,
        'Driver installed and the phone now shows up as unauthorized? Switch to the "unauthorized" steps next.'
      );
    } else if (state === 'wireless') {
      meaning = tr(
        'adb.meaning.wireless',
        null,
        'Wireless ADB requires pairing and connecting on two different ports (Android 11+) on the same Wi-Fi subnet without AP isolation or firewall blocks.'
      );
      addStep(
        'wifi-pair',
        'adb.step.wifiPair11',
        'Android 11+: Open Developer options → Wireless debugging → "Pair device with pairing code", run adb pair <IP>:<PAIRING_PORT> and enter the 6-digit code.',
        true
      );
      addStep(
        'wifi-connect',
        'adb.step.wifiConnectPort',
        'After pairing succeeds, run adb connect <IP>:<PORT> using the main Wireless debugging port (it is different from the pairing port).',
        true
      );
      addStep(
        'wifi-subnet',
        'adb.step.wifiSameSubnet',
        'Confirm phone and PC are on the same Wi-Fi network and subnet, AP/client isolation is off on the router, and Windows Firewall or a VPN is not blocking adb.',
        true
      );
      addStep(
        'wifi-reboot',
        'adb.step.wifiRebootReset',
        'After a phone reboot, Android 11+ Wireless debugging and pairing reset — re-enable it and generate a fresh pairing code each time (codes expire when closed).',
        false
      );
      if (brand === 'samsung') {
        addStep(
          'wifi-samsung',
          'adb.step.wifiSamsung',
          'Samsung: Keep the Wireless debugging screen open while pairing and check that Auto Blocker or Private DNS/VPN is not blocking local traffic.',
          false
        );
      } else if (brand === 'xiaomi') {
        addStep(
          'wifi-xiaomi',
          'adb.step.wifiXiaomi',
          'Xiaomi / MIUI / HyperOS: Keep the pairing dialog awake on screen and ensure "USB debugging (Security settings)" is enabled.',
          false
        );
      }
      addStep(
        'wifi-old',
        'adb.step.wifiLegacyTcpip',
        'Older Android (pre-11): Connect by USB first, run adb tcpip 5555, unplug USB, then run adb connect <IP>:5555 (find IP in Settings → About phone → Status → IP address or Wi-Fi details).',
        false
      );
      addStep(
        'wifi-disconnect',
        'adb.step.wifiDisconnectRetry',
        'If a stale Wi-Fi session hangs, run adb disconnect <IP>:<PORT> and check adb mdns services before retrying.',
        false
      );

      addCmd('adb.cmd.wifiPair', 'Android 11+: Pair with the pairing port & 6-digit code', 'adb pair <IP>:<PAIRING_PORT>');
      addCmd('adb.cmd.wifiConnect', 'Android 11+: Connect using the main Wireless debugging port', 'adb connect <IP>:<PORT>');
      addCmd('adb.cmd.wifiMdns', 'List mDNS services (_adb-tls-connect._tcp / _adb-tls-pairing._tcp)', 'adb mdns services');
      addCmd('adb.cmd.wifiDisconnect', 'Clear a stale wireless connection', 'adb disconnect <IP>:<PORT>');
      addCmd('adb.cmd.wifiTcpip', 'Pre-Android 11 (USB connected first): Enable TCP/IP mode', 'adb tcpip 5555');
      addCmd('adb.cmd.wifiConnectLegacy', 'Pre-Android 11 (after unplugging USB): Connect on port 5555', 'adb connect <IP>:5555');

      nextState = 'empty';
      nextText = tr(
        'adb.next.fromWireless',
        null,
        'Wi-Fi debugging still blocked by the network? Fall back to a direct USB cable and check "No device listed".'
      );
    }

    return {
      state: state,
      os: os,
      brand: brand,
      meaning: meaning,
      steps: steps,
      commands: commands,
      nextState: nextState,
      nextText: nextText
    };
  }

  /* Export pure helpers for testing even without a DOM. */
  global.FluxAdbCheck = {
    STATES: STATES.slice(),
    OS_LIST: OS_LIST.slice(),
    BRANDS: BRANDS.slice(),
    diagnose: diagnose
  };

  if (!doc) return;

  /* ------------------------------------------------------------- UI state */

  var currentState = 'unauthorized';
  var currentOs = detectOs();
  var currentBrand = 'samsung';
  var checkedIds = Object.create(null);
  var lastCopyMessage = '';
  var copyTimer = null;

  var stateGroup = doc.getElementById('adb-state-group');
  var osGroup = doc.getElementById('adb-os-group');
  var brandGroup = doc.getElementById('adb-brand-group');
  var resultBadges = doc.getElementById('adb-result-badges');
  var meaningEl = doc.getElementById('adb-meaning');
  var checklistEl = doc.getElementById('adb-checklist');
  var checklistCountEl = doc.getElementById('adb-checklist-count');
  var cmdListEl = doc.getElementById('adb-cmd-list');
  var copyAllBtn = doc.getElementById('adb-copy-all');
  var copyStatusEl = doc.getElementById('adb-copy-status');
  var nextTextEl = doc.getElementById('adb-next-text');
  var nextBtn = doc.getElementById('adb-next-btn');
  var webusbBtn = doc.getElementById('adb-webusb-btn');
  var webusbStatus = doc.getElementById('adb-webusb-status');

  function syncPressed(container, attr, activeValue) {
    if (!container) return;
    var btns = container.querySelectorAll('button[' + attr + ']');
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-pressed', btns[i].getAttribute(attr) === activeValue ? 'true' : 'false');
    }
  }

  function updateChecklistCount(steps) {
    if (!checklistCountEl) return;
    var done = 0;
    for (var i = 0; i < steps.length; i++) {
      if (checkedIds[steps[i].id]) done++;
    }
    checklistCountEl.textContent = tr(
      'adb.checklistProgress',
      { done: done, total: steps.length },
      done + ' of ' + steps.length + ' done'
    );
  }

  function legacyCopy(text) {
    var prev = doc.activeElement;
    var ta = doc.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'adb-offscreen';
    doc.body.appendChild(ta);
    ta.select();
    var ok = false;
    try {
      ok = doc.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    doc.body.removeChild(ta);
    if (prev && typeof prev.focus === 'function') {
      try { prev.focus({ preventScroll: true }); } catch (e2) { /* ignore */ }
    }
    return ok;
  }

  function announceCopy(button, ok) {
    if (copyTimer) global.clearTimeout(copyTimer);
    if (button) {
      button.removeAttribute('data-copied');
      if (ok) button.setAttribute('data-copied', '');
    }
    var msg = ok
      ? tr('adb.copied', null, 'Copied ✓')
      : tr('adb.copyFailed', null, 'Copy failed — select the command text manually.');
    if (msg === lastCopyMessage) msg += '\u00A0';
    lastCopyMessage = msg;
    if (copyStatusEl) {
      copyStatusEl.classList.toggle('is-ok', ok);
      copyStatusEl.classList.toggle('is-warn', !ok);
      copyStatusEl.textContent = msg;
    }
    copyTimer = global.setTimeout(function () {
      if (button) button.removeAttribute('data-copied');
      if (copyStatusEl) copyStatusEl.textContent = '';
      copyTimer = null;
    }, 2400);
  }

  function copyText(text, button) {
    if (!text) return;
    if (global.navigator && global.navigator.clipboard && typeof global.navigator.clipboard.writeText === 'function') {
      global.navigator.clipboard.writeText(text).then(
        function () { announceCopy(button, true); },
        function () { announceCopy(button, legacyCopy(text)); }
      );
    } else {
      announceCopy(button, legacyCopy(text));
    }
  }

  function render() {
    syncPressed(stateGroup, 'data-state', currentState);
    syncPressed(osGroup, 'data-os', currentOs);
    syncPressed(brandGroup, 'data-brand', currentBrand);

    var plan = diagnose(currentState, currentOs, currentBrand);

    if (resultBadges) {
      resultBadges.innerHTML = '' +
        '<span class="device-chip">' + escapeHtml(stateLabel(plan.state)) + '</span>' +
        '<span class="device-chip">' + escapeHtml(osLabel(plan.os)) + '</span>' +
        '<span class="device-chip">' + escapeHtml(brandLabel(plan.brand)) + '</span>';
    }

    if (meaningEl) {
      meaningEl.textContent = plan.meaning;
    }

    if (checklistEl) {
      var listHtml = '';
      var firstBadge = tr('adb.checkFirst', null, 'Check first');
      for (var i = 0; i < plan.steps.length; i++) {
        var st = plan.steps[i];
        var isChecked = !!checkedIds[st.id];
        var cid = 'adb-chk-' + st.id;
        listHtml += '' +
          '<li class="check-item' + (st.priority ? ' is-priority' : '') + '">' +
            '<label class="check-label" for="' + escapeHtml(cid) + '">' +
              '<span class="check-ui">' +
                '<input type="checkbox" class="check-box" id="' + escapeHtml(cid) + '" data-step-id="' + escapeHtml(st.id) + '"' + (isChecked ? ' checked' : '') + '>' +
                '<span class="check-box-visual" aria-hidden="true"></span>' +
              '</span>' +
              '<span class="check-body">' +
                '<span class="check-meta">' +
                  '<span class="check-group">' + escapeHtml(tr('adb.stepNum', { n: i + 1 }, 'Step ' + (i + 1))) + '</span>' +
                  (st.priority ? '<span class="check-first">' + escapeHtml(firstBadge) + '</span>' : '') +
                '</span>' +
                '<span class="adb-check-text">' + escapeHtml(st.text) + '</span>' +
              '</span>' +
            '</label>' +
          '</li>';
      }
      checklistEl.innerHTML = listHtml;
      updateChecklistCount(plan.steps);
    }

    if (cmdListEl) {
      var copyLabel = tr('adb.copy', null, 'Copy');
      var cmdHtml = '';
      for (var j = 0; j < plan.commands.length; j++) {
        var c = plan.commands[j];
        var ariaCopy = tr('adb.copyCmdAria', { cmd: c.cmd }, 'Copy command: ' + c.cmd);
        cmdHtml += '' +
          '<div class="adb-cmd-item">' +
            '<div class="adb-cmd-top">' +
              '<p class="adb-cmd-label">' + escapeHtml(c.label) + '</p>' +
            '</div>' +
            '<div class="adb-cmd-row">' +
              '<code class="adb-cmd-code">' + escapeHtml(c.cmd) + '</code>' +
              '<button type="button" class="btn btn-ghost btn-sm adb-cmd-copy" data-copy-cmd="' + escapeHtml(c.cmd) + '" aria-label="' + escapeHtml(ariaCopy) + '">' + escapeHtml(copyLabel) + '</button>' +
            '</div>' +
          '</div>';
      }
      cmdListEl.innerHTML = cmdHtml;
    }

    if (nextTextEl) {
      nextTextEl.textContent = plan.nextText;
    }
    if (nextBtn) {
      nextBtn.setAttribute('data-next-state', plan.nextState);
      nextBtn.textContent = tr(
        'adb.nextBtn',
        { target: stateLabel(plan.nextState) },
        'Switch to: ' + stateLabel(plan.nextState) + ' →'
      );
    }
  }

  /* ------------------------------------------------------------- events */

  if (stateGroup) {
    stateGroup.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-state]');
      if (!btn) return;
      var val = btn.getAttribute('data-state');
      if (STATES.indexOf(val) !== -1 && val !== currentState) {
        currentState = val;
        render();
      }
    });
  }

  if (osGroup) {
    osGroup.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-os]');
      if (!btn) return;
      var val = btn.getAttribute('data-os');
      if (OS_LIST.indexOf(val) !== -1 && val !== currentOs) {
        currentOs = val;
        render();
      }
    });
  }

  if (brandGroup) {
    brandGroup.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-brand]');
      if (!btn) return;
      var val = btn.getAttribute('data-brand');
      if (BRANDS.indexOf(val) !== -1 && val !== currentBrand) {
        currentBrand = val;
        render();
      }
    });
  }

  if (checklistEl) {
    checklistEl.addEventListener('change', function (e) {
      var box = e.target;
      if (!box || box.type !== 'checkbox') return;
      var sid = box.getAttribute('data-step-id');
      if (!sid) return;
      checkedIds[sid] = !!box.checked;
      updateChecklistCount(diagnose(currentState, currentOs, currentBrand).steps);
    });
  }

  if (cmdListEl) {
    cmdListEl.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-copy-cmd]');
      if (!btn) return;
      copyText(btn.getAttribute('data-copy-cmd'), btn);
    });
  }

  if (copyAllBtn) {
    copyAllBtn.addEventListener('click', function () {
      var plan = diagnose(currentState, currentOs, currentBrand);
      var all = plan.commands.map(function (c) { return c.cmd; }).join('\n');
      copyText(all, copyAllBtn);
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener('click', function () {
      var target = nextBtn.getAttribute('data-next-state');
      if (STATES.indexOf(target) !== -1) {
        currentState = target;
        render();
        var panel = doc.getElementById('adb-result-panel');
        if (panel && typeof panel.scrollIntoView === 'function') {
          panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
    });
  }

  function hex4(n) {
    var s = Number(n || 0).toString(16).toUpperCase();
    while (s.length < 4) s = '0' + s;
    return '0x' + s;
  }

  function formatUsbDevice(dev) {
    var name = [dev.manufacturerName, dev.productName].filter(Boolean).join(' ') || tr('adb.webusb.unnamed', null, 'USB device');
    return name + ' (VID ' + hex4(dev.vendorId) + ' · PID ' + hex4(dev.productId) + ')';
  }

  if (webusbBtn && webusbStatus) {
    webusbBtn.addEventListener('click', function () {
      if (!global.navigator || !global.navigator.usb || typeof global.navigator.usb.requestDevice !== 'function') {
        webusbStatus.classList.remove('is-ok');
        webusbStatus.classList.add('is-warn');
        webusbStatus.textContent = tr(
          'adb.webusb.unsupported',
          null,
          'WebUSB is not supported in this browser (Firefox, Safari, and mobile browsers do not expose USB devices). Use the checklist and terminal commands instead.'
        );
        return;
      }
      webusbStatus.classList.remove('is-ok', 'is-warn');
      webusbStatus.textContent = tr('adb.webusb.requesting', null, 'Opening browser USB device picker…');
      global.navigator.usb.requestDevice({ filters: [] }).then(function (device) {
        webusbStatus.classList.add('is-ok');
        webusbStatus.classList.remove('is-warn');
        webusbStatus.textContent = tr(
          'adb.webusb.found',
          { device: formatUsbDevice(device) },
          'Browser saw: ' + formatUsbDevice(device) + '. Note: this only confirms browser USB visibility — it does not run adb, fix drivers, or guarantee adb will detect the phone.'
        );
      }).catch(function (err) {
        webusbStatus.classList.remove('is-ok');
        webusbStatus.classList.add('is-warn');
        if (err && err.name === 'NotFoundError') {
          webusbStatus.textContent = tr(
            'adb.webusb.noneSelected',
            null,
            'No USB device was selected (or none appeared in the browser picker). Check your cable, port, and USB mode.'
          );
        } else {
          webusbStatus.textContent = tr(
            'adb.webusb.error',
            { msg: (err && err.message) || 'Unknown error' },
            'WebUSB check could not complete: ' + ((err && err.message) || 'Unknown error')
          );
        }
      });
    });
  }

  doc.addEventListener('fluxlabs:langchange', function () {
    render();
  });

  render();
})(typeof globalThis !== 'undefined' ? globalThis : this);
