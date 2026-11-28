/* Isolated World Bridge Relay
 * Connects MAIN world extension modules to background.js (optional local calib HTTP proxy) and chrome.storage.local.
 *
 * Security: any script on the page can talk to this relay through window.postMessage, so it only exposes the
 * minimum the extension's own MAIN-world modules need:
 *  - storage_get / onChanged relay: only `cvat3dpro_*` keys
 *  - storage_set: only the page-owned data keys (calib store + worklog); never the popup-owned switches / bridge URL
 *  - http: forwarded to background.js, which only allows the configured calib bridge origin + `/health` & `/api/vf3d/*`
 */
(() => {
  if (window.__cvat3dproRelayInstalled) return;
  window.__cvat3dproRelayInstalled = true;

  const READABLE_KEY_RE = /^cvat3dpro_/;
  const PAGE_WRITABLE_KEYS = new Set([
    'cvat3dpro_calib_store',
    'cvat3dpro_worklog_v1',
    'cvat3dpro_worklog_backup_v1',
  ]);
  const TARGET_ORIGIN = window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*';

  function post(msg) {
    window.postMessage(msg, TARGET_ORIGIN);
  }

  function filterReadable(obj) {
    const out = {};
    if (!obj || typeof obj !== 'object') return out;
    for (const [k, v] of Object.entries(obj)) {
      if (READABLE_KEY_RE.test(k)) out[k] = v;
    }
    return out;
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.__cvat3dpro !== 'REQ' || !msg.id) return;

    const reply = (payload, ok = true, error = null) => {
      post({
        __cvat3dpro: 'RES',
        id: msg.id,
        ok,
        payload,
        error,
      });
    };

    try {
      if (msg.kind === 'http') {
        const res = await chrome.runtime.sendMessage({
          type: 'CVAT3DPRO_HTTP',
          payload: msg.payload,
        });
        reply(res, Boolean(res && res.ok), res && res.error ? res.error : null);
      } else if (msg.kind === 'storage_get') {
        const keys = Array.isArray(msg.payload)
          ? msg.payload.filter((k) => typeof k === 'string' && READABLE_KEY_RE.test(k))
          : [];
        const data = keys.length ? await chrome.storage.local.get(keys) : {};
        reply(filterReadable(data), true, null);
      } else if (msg.kind === 'storage_set') {
        const src = msg.payload && typeof msg.payload === 'object' ? msg.payload : {};
        const allowed = {};
        const rejected = [];
        for (const [k, v] of Object.entries(src)) {
          if (PAGE_WRITABLE_KEYS.has(k)) allowed[k] = v;
          else rejected.push(k);
        }
        if (Object.keys(allowed).length) {
          await chrome.storage.local.set(allowed);
        }
        if (rejected.length) {
          reply({ saved: Object.keys(allowed).length > 0 }, false, `Blocked keys: ${rejected.join(', ')}`);
        } else {
          reply({ saved: true }, true, null);
        }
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
      if (READABLE_KEY_RE.test(k)) updated[k] = v.newValue;
    }
    if (Object.keys(updated).length) {
      post({ __cvat3dpro: 'STORAGE_CHANGED', updated });
    }
  });
})();
