/* Background Service Worker for CVAT 3D Pro
 * Lean local HTTP proxy for optional Calib Bridge fetch (http://127.0.0.1:5055/api/vf3d/calib)
 * so HTTPS CVAT Online avoids CORS / Mixed-Content blocks.
 *
 * Security: requests relayed from web pages (content.js) may only reach the calib bridge ORIGIN the user configured
 * in the popup (default http://127.0.0.1:5055) and only its `/health` + `/api/vf3d/*` routes. Any other local
 * port / path is refused, so a web page cannot use the extension to probe or read other localhost services.
 */

const DEFAULT_CALIB_BRIDGE_URL = 'http://127.0.0.1:5055';
const ALLOWED_PATH_RE = /^\/(health|api\/vf3d\/[A-Za-z0-9_\-/]*)$/;
const ALLOWED_METHODS = new Set(['GET', 'POST']);

function isAllowedLocalUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'http:') return false;
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  } catch {
    return false;
  }
}

async function getConfiguredBridgeOrigin() {
  try {
    const stored = await chrome.storage.local.get(['cvat3dpro_calib_url']);
    const raw = String(stored.cvat3dpro_calib_url || DEFAULT_CALIB_BRIDGE_URL).trim();
    if (!isAllowedLocalUrl(raw)) return new URL(DEFAULT_CALIB_BRIDGE_URL).origin;
    return new URL(raw).origin;
  } catch {
    return new URL(DEFAULT_CALIB_BRIDGE_URL).origin;
  }
}

/** Returns an error string when a page-relayed request is not allowed, otherwise null. */
async function checkRelayedRequest(url, method) {
  let u;
  try {
    u = new URL(String(url || ''));
  } catch {
    return 'Invalid URL';
  }
  if (!isAllowedLocalUrl(u.href)) return `Blocked non-local URL: ${u.href}`;
  const allowedOrigin = await getConfiguredBridgeOrigin();
  if (u.origin !== allowedOrigin) return `Blocked: only the configured calib bridge ${allowedOrigin} is allowed`;
  if (!ALLOWED_PATH_RE.test(u.pathname)) return `Blocked path: ${u.pathname}`;
  const m = String(method || 'GET').toUpperCase();
  if (!ALLOWED_METHODS.has(m)) return `Blocked method: ${m}`;
  return null;
}

async function fetchLocalHttp({ url, method = 'GET', headers = {}, body = undefined, timeoutMs = 15000 }) {
  if (!isAllowedLocalUrl(url)) {
    return { ok: false, status: 0, error: `Blocked non-local URL: ${url}` };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(1000, Math.min(60000, Number(timeoutMs) || 15000)));
  try {
    const safeHeaders = {};
    if (headers && typeof headers === 'object' && headers['Content-Type']) {
      safeHeaders['Content-Type'] = String(headers['Content-Type']);
    }
    const opts = { method, headers: safeHeaders, signal: ctrl.signal };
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

function isFromExtensionPage(sender) {
  return Boolean(sender && !sender.tab && sender.id === chrome.runtime.id);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'CVAT3DPRO_HTTP') {
    (async () => {
      const p = msg.payload || {};
      // Requests from web pages (content scripts) are restricted; the popup (extension page) may test any local URL.
      if (!isFromExtensionPage(sender)) {
        const err = await checkRelayedRequest(p.url, p.method);
        if (err) {
          sendResponse({ ok: false, status: 0, error: err });
          return;
        }
      }
      sendResponse(await fetchLocalHttp(p));
    })();
    return true;
  }

  if (msg.type === 'CVAT3DPRO_PING_CALIB') {
    (async () => {
      const stored = await chrome.storage.local.get(['cvat3dpro_calib_url']);
      // Only the popup may ping an arbitrary (local) URL; pages always ping the configured bridge.
      const requested = isFromExtensionPage(sender) ? msg.url : null;
      const baseUrl = (requested || stored.cvat3dpro_calib_url || DEFAULT_CALIB_BRIDGE_URL).trim();
      const health = await pingCalibBridge(baseUrl);
      sendResponse({ ok: true, url: baseUrl, health });
    })();
    return true;
  }

  return false;
});

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { checkRelayedRequest, isAllowedLocalUrl, ALLOWED_PATH_RE };
}
