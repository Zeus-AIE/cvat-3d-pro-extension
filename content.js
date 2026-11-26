/* Isolated World Bridge Relay
 * Connects MAIN world extension modules to background.js (optional local calib HTTP proxy) and chrome.storage.local.
 */
(() => {
  if (window.__cvat3dproRelayInstalled) return;
  window.__cvat3dproRelayInstalled = true;

  function looksLikeCvatSite() {
    const host = (location.hostname || '').toLowerCase();
    if (host.includes('cvat')) return true;
    if (/\/(tasks|jobs|projects|models)\b/.test(location.pathname)) return true;
    if (/cvat/i.test(document.title || '')) return true;
    if (document.querySelector('#root .cvat-header, #root .cvat-logo-icon, #root .cvat-main-content, #root .cvat-canvas-container, .cvat-annotation-page')) {
      return true;
    }
    return false;
  }

  if (!looksLikeCvatSite()) {
    return;
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.__cvat3dpro !== 'REQ' || !msg.id) return;

    const reply = (payload, ok = true, error = null) => {
      window.postMessage(
        {
          __cvat3dpro: 'RES',
          id: msg.id,
          ok,
          payload,
          error,
        },
        '*',
      );
    };

    try {
      if (msg.kind === 'http') {
        const res = await chrome.runtime.sendMessage({
          type: 'CVAT3DPRO_HTTP',
          payload: msg.payload,
        });
        reply(res, Boolean(res && res.ok), res && res.error ? res.error : null);
      } else if (msg.kind === 'ping_calib') {
        const res = await chrome.runtime.sendMessage({
          type: 'CVAT3DPRO_PING_CALIB',
          url: msg.payload && msg.payload.url ? msg.payload.url : undefined,
        });
        reply(res, Boolean(res && res.ok), null);
      } else if (msg.kind === 'storage_get') {
        const keys = Array.isArray(msg.payload) ? msg.payload : null;
        const data = await chrome.storage.local.get(keys);
        reply(data, true, null);
      } else if (msg.kind === 'storage_set') {
        if (msg.payload && typeof msg.payload === 'object') {
          await chrome.storage.local.set(msg.payload);
        }
        reply({ saved: true }, true, null);
      } else {
        reply(null, false, `Unknown bridge kind: ${msg.kind}`);
      }
    } catch (err) {
      reply(null, false, String(err && err.message ? err.message : err));
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    const updated = {};
    for (const [k, v] of Object.entries(changes)) {
      updated[k] = v.newValue;
    }
    window.postMessage({ __cvat3dpro: 'STORAGE_CHANGED', updated }, '*');
  });
})();
