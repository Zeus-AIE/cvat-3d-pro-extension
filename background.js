/* Background Service Worker for CVAT 3D Pro
 * Lean local HTTP proxy for optional Calib Bridge fetch (http://127.0.0.1:5055/api/vf3d/calib)
 * so HTTPS CVAT Online avoids CORS / Mixed-Content blocks.
 */

const DEFAULT_CALIB_BRIDGE_URL = 'http://127.0.0.1:5055';

function isAllowedLocalUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'http:') return false;
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  } catch {
    return false;
  }
}

async function fetchLocalHttp({ url, method = 'GET', headers = {}, body = undefined, timeoutMs = 15000 }) {
  if (!isAllowedLocalUrl(url)) {
    return { ok: false, status: 0, error: `Blocked non-local URL: ${url}` };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(1000, Math.min(60000, Number(timeoutMs) || 15000)));
  try {
    const opts = { method, headers: { ...headers }, signal: ctrl.signal };
    if (body !== undefined && body !== null && method !== 'GET' && method !== 'HEAD') {
      opts.body = typeof body === 'string' ? body : JSON.stringify(body);
      if (!opts.headers['Content-Type']) {
        opts.headers['Content-Type'] = 'application/json';
      }
    }
    const resp = await fetch(url, opts);
    const text = await resp.text();
    let data = text;
    try {
      data = JSON.parse(text);
    } catch {
      // plain text
    }
    return { ok: resp.ok, status: resp.status, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err && err.name === 'AbortError' ? `Timeout after ${timeoutMs}ms` : String(err && err.message ? err.message : err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function pingCalibBridge(baseUrl) {
  const clean = String(baseUrl || DEFAULT_CALIB_BRIDGE_URL).replace(/\/+$/, '');
  if (!isAllowedLocalUrl(clean)) {
    return { online: false, status: 0, error: 'URL phải là http://127.0.0.1:* hoặc http://localhost:*' };
  }
  const res = await fetchLocalHttp({ url: `${clean}/health`, method: 'GET', timeoutMs: 2500 });
  return {
    online: Boolean(res.ok),
    status: res.status,
    data: res.ok && typeof res.data === 'object' ? res.data : null,
    error: res.ok ? null : (res.error || `HTTP ${res.status}`),
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'CVAT3DPRO_HTTP') {
    fetchLocalHttp(msg.payload || {}).then(sendResponse);
    return true;
  }

  if (msg.type === 'CVAT3DPRO_PING_CALIB') {
    (async () => {
      const stored = await chrome.storage.local.get(['cvat3dpro_calib_url']);
      const baseUrl = (msg.url || stored.cvat3dpro_calib_url || DEFAULT_CALIB_BRIDGE_URL).trim();
      const health = await pingCalibBridge(baseUrl);
      sendResponse({ ok: true, url: baseUrl, health });
    })();
    return true;
  }

  return false;
});
