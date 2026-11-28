/* 3D -> 2D Camera Context Image Projection Overlay Module (MAIN world)
 * - Exact pixel-aligned projection over CVAT Context Image & Gallery thumbnails
 * - Syncs Selected 2D with CVAT host's 'Project selected cuboid only' checkbox when present
 * - Zero-file instant Auto 360° fallback + auto upgrade from cvat-image-meta, :5055 bridge, or calib.json
 * - Synchronous redraw on 3D edits + VSync-locked dirty-check sync during 3D/ortho drags (no FPS cap)
 */
(() => {
  const M = window.__CVAT3DPRO_MATH__;
  const B = window.__CVAT3DPRO_BRIDGE__;
  if (!M || !B) return;

  const PROJ_MODE_KEY = 'vf3d_projection_mode';
  const MODE_LABELS = { '3d+2d': '3D+2D', '3d': '3D', '2d': '2D', off: 'OFF' };
  const MODE_ORDER = ['3d+2d', '3d', '2d', 'off'];
  const REMOTE_FAIL_RETRY_MS = 4000;
  const REMOTE_BRIDGE_BACKOFF_MS = 30000;

  let storedCalib = null;
  const remoteCalibCache = new Map();
  const remoteInflight = new Map();
  const remoteFailUntilMap = new Map();
  let remoteBridgeBackoffUntilMs = 0;
  // Per-frame calib served by the CVAT host itself (custom builds that already paint 2D cuboids)
  const hostCalibCache = new Map();
  const hostCalibInflight = new Set();
  let usingHostCalib = false;
  let calibBridgeUrl = B.CALIB_URL_DEFAULT;
  const hitsByCanvas = new WeakMap();
  const cachedGroundZByGeom = new WeakMap();
  const cachedObstacleMapByGeom = new WeakMap();
  let rafSyncPending = false;
  let currentStore = null;
  let boundAppearanceListener = false;
  let boundLiveListeners = false;
  let lastActiveMode = '3d+2d';
  let activeCalibSource = 'none'; // 'exact' | 'auto360' | 'host' | 'none'
  let calibVersion = 0;
  let lastSyncSig = '';
  let hoveredClientID = null;
  let livePreviewState = null;
  let activeCamKeysSnapshot = [];
  let lastPromotedSig = '';
  let latestCameraZones = null;
  let inspectedCamKey = null;
  let inspectedCamUntilMs = 0;
  let hoveredCardCamKey = null;

  const normalizeCamKey = (k) => String(k || '').trim().toLowerCase();

  function markInspectedCamera(camKey, durationMs = 6000) {
    const nk = normalizeCamKey(camKey);
    inspectedCamKey = nk || null;
    inspectedCamUntilMs = nk ? Date.now() + Math.max(500, Number(durationMs) || 6000) : 0;
  }

  function getInspectedCameraKey() {
    if (hoveredCardCamKey) return hoveredCardCamKey;
    if (inspectedCamKey && Date.now() < inspectedCamUntilMs) return inspectedCamKey;
    return null;
  }

  function logProjAction(type, details = {}) {
    const logger = window.__CVAT3DPRO_LOGGER__;
    if (logger && typeof logger.logAction === 'function') {
      logger.logAction(type, 'proj2d', details);
    }
  }

  function getProjMode() {
    try {
      const m = window.localStorage.getItem(PROJ_MODE_KEY);
      if (MODE_ORDER.includes(m)) {
        if (m !== 'off') lastActiveMode = m;
        return m;
      }
    } catch {
      // ignore
    }
    return '3d+2d';
  }

  function setProjMode(mode, fromUser = true) {
    if (mode !== 'off' && MODE_ORDER.includes(mode)) {
      lastActiveMode = mode;
    }
    try {
      window.localStorage.setItem(PROJ_MODE_KEY, mode);
    } catch {
      // ignore
    }
    if (fromUser) {
      logProjAction('proj2d_mode', { mode });
    }
    window.dispatchEvent(new CustomEvent('cvat:vf3d-proj-mode', { detail: mode }));
    scheduleRenderAll();
  }

  function cycleProjMode() {
    const cur = getProjMode();
    const next = MODE_ORDER[(MODE_ORDER.indexOf(cur) + 1) % MODE_ORDER.length];
    setProjMode(next);
    return next;
  }

  function toggleProjMode() {
    const cur = getProjMode();
    const next = cur === 'off' ? (lastActiveMode || '3d+2d') : 'off';
    setProjMode(next);
    return next;
  }

  function serializeCamOffsets(map) {
    if (!map || typeof map !== 'object') return '';
    const keys = Object.keys(map).sort();
    if (!keys.length) return '';
    return keys.map((k) => {
      const v = map[k];
      if (!v || typeof v !== 'object') return '';
      return `${normalizeCamKey(k)}:${Number(v.yaw) || 0},${Number(v.pitch) || 0},${Number(v.fov) || 0}`;
    }).filter(Boolean).join(';');
  }

  function isTruncatedHeaderText(txt) {
    return Boolean(txt && /(\.\.\.|…)/.test(String(txt)));
  }

  function extractCleanHeaderKey(el, camsMap) {
    if (!el) return null;
    const titleCandidates = [];
    if (typeof el.getAttribute === 'function') {
      const t = el.getAttribute('title');
      if (t) titleCandidates.push(t);
    }
    if (typeof el.querySelector === 'function') {
      try {
        const titled = el.querySelector('[title]');
        const t = titled && typeof titled.getAttribute === 'function' ? titled.getAttribute('title') : '';
        if (t) titleCandidates.push(t);
      } catch {
        // ignore mock selector engines without attribute selector support
      }
    }
    for (const tc of titleCandidates) {
      if (!isTruncatedHeaderText(tc)) {
        const k = M.extractCameraKey(tc, camsMap);
        if (k) return normalizeCamKey(k);
      }
    }
    const rawTxt = String(el.textContent || '').trim();
    if (rawTxt && !isTruncatedHeaderText(rawTxt)) {
      const k = M.extractCameraKey(rawTxt, camsMap);
      if (k) return normalizeCamKey(k);
    }
    return null;
  }

  async function loadCalibConfigFromStorage() {
    const data = await B.storageGet([B.CALIB_MEM_KEY, 'cvat3dpro_calib_url']);
    storedCalib = data[B.CALIB_MEM_KEY] || null;
    calibBridgeUrl = (data.cvat3dpro_calib_url || B.CALIB_URL_DEFAULT).replace(/\/+$/, '');
    hoveredClientID = null;
    lastPromotedSig = '';
    calibVersion++;
    renderAllNow();
    if (currentStore) lastSyncSig = computeSyncSig(currentStore);
  }

  function parseSeqFromFrameName(frameFilename) {
    const m = String(frameFilename || '').match(/(?:s|sequence_?)(\d{1,2})/i);
    return m ? String(Number(m[1])) : null;
  }

  function resolveFrameCalibSync(frameFilename) {
    if (storedCalib) {
      const seq = parseSeqFromFrameName(frameFilename);
      if (seq && storedCalib.bySeq && storedCalib.bySeq[seq]) {
        return storedCalib.bySeq[seq];
      }
      if (storedCalib.defaultCameras) {
        return storedCalib.defaultCameras;
      }
    }
    if (frameFilename && remoteCalibCache.has(frameFilename)) {
      return remoteCalibCache.get(frameFilename);
    }
    if (frameFilename && hostCalibCache.get(frameFilename)) {
      usingHostCalib = true;
      return hostCalibCache.get(frameFilename);
    }
    return null;
  }

  function pageHasHostProjection() {
    try {
      return Boolean(document.querySelector('canvas.cvat-cuboid-projection-overlay'));
    } catch {
      return false;
    }
  }

  function hostCalibCandidateUrls(frameFilename) {
    const clean = String(frameFilename || '').replace(/^\/+/, '');
    if (!clean) return [];
    const stem = clean.replace(/\.[^./]+$/, '');
    const base = stem.split('/').pop();
    const urls = [];
    // 1) Reuse the exact calib URL the host page already fetched for this frame
    try {
      const perf = window.performance;
      const entries = perf && typeof perf.getEntriesByType === 'function' ? perf.getEntriesByType('resource') : [];
      for (const e of entries) {
        const u = String((e && e.name) || '');
        const pathOnly = u.split(/[?#]/)[0];
        if (/calib/i.test(pathOnly) && /\.json$/i.test(pathOnly) && base && pathOnly.endsWith(`/${base}.json`)) {
          urls.push(u);
        }
      }
    } catch {
      // ignore
    }
    // 2) Conventional host route: /cuboid-calib/<frame path>.json
    urls.push(`/cuboid-calib/${stem.split('/').map((seg) => encodeURIComponent(seg)).join('/')}.json`);
    return Array.from(new Set(urls));
  }

  function probeHostCalib(frameFilename) {
    if (!frameFilename || hostCalibCache.has(frameFilename) || hostCalibInflight.has(frameFilename)) return;
    if (typeof window.fetch !== 'function' || !pageHasHostProjection()) return;
    const urls = hostCalibCandidateUrls(frameFilename);
    if (!urls.length) return;
    hostCalibInflight.add(frameFilename);
    (async () => {
      for (const url of urls) {
        try {
          const resp = await window.fetch(url, { credentials: 'same-origin' });
          if (!resp || !resp.ok) continue;
          const parsed = M.parseRawCalibJson(await resp.json());
          if (parsed && parsed.defaultCameras) return parsed.defaultCameras;
        } catch {
          // try next candidate
        }
      }
      return null;
    })()
      .then((cams) => {
        hostCalibCache.set(frameFilename, cams);
        if (cams) {
          hoveredClientID = null;
          lastPromotedSig = '';
          calibVersion++;
          renderAllNow();
          window.dispatchEvent(new CustomEvent('cvat:vf3d-proj-mode', { detail: getProjMode() }));
        }
      })
      .finally(() => hostCalibInflight.delete(frameFilename));
  }

  function probeRemoteCalib(frameFilename) {
    if (!frameFilename || remoteCalibCache.has(frameFilename) || remoteInflight.has(frameFilename)) return;
    const now = Date.now();
    if (now < remoteBridgeBackoffUntilMs) return;
    const failUntil = remoteFailUntilMap.get(frameFilename) || 0;
    if (now < failUntil) return;
    if (typeof B.fetchLocalHttp !== 'function') return;

    const url = `${calibBridgeUrl}/api/vf3d/calib?frame=${encodeURIComponent(frameFilename)}`;
    const p = B.fetchLocalHttp(url, { method: 'GET', timeoutMs: 2500 })
      .then((res) => {
        if (res && res.ok && res.data && res.data.cameras) {
          remoteCalibCache.set(frameFilename, res.data.cameras);
          remoteFailUntilMap.delete(frameFilename);
          remoteBridgeBackoffUntilMs = 0;
          calibVersion++;
          renderAllNow();
          window.dispatchEvent(new CustomEvent('cvat:vf3d-proj-mode', { detail: getProjMode() }));
          return res.data.cameras;
        }
        if (!res || !res.status || res.status === 0) {
          remoteBridgeBackoffUntilMs = Date.now() + REMOTE_BRIDGE_BACKOFF_MS;
        }
        remoteFailUntilMap.set(frameFilename, Date.now() + REMOTE_FAIL_RETRY_MS);
        return null;
      })
      .catch(() => {
        remoteBridgeBackoffUntilMs = Date.now() + REMOTE_BRIDGE_BACKOFF_MS;
        remoteFailUntilMap.set(frameFilename, Date.now() + REMOTE_FAIL_RETRY_MS);
        return null;
      })
      .finally(() => remoteInflight.delete(frameFilename));
    remoteInflight.set(frameFilename, p);
  }

  function detectCamKeyForCard(card, camsMap, isGallery = false) {
    const target = isGallery
      ? card
      : (card.closest('.cvat-context-image-wrapper') || card);
    const header = isGallery
      ? target.querySelector('.cvat-context-image-gallery-item-name, .ant-typography')
      : target.querySelector('.cvat-context-image-header, [class*="header"], .ant-typography');

    const cleanPrimary = extractCleanHeaderKey(header, camsMap);
    if (cleanPrimary) return cleanPrimary;

    let rawHeaderTxt = header && header.textContent ? String(header.textContent).trim() : '';
    if (!isGallery) {
      const fallbackHdr = findCardHeaderEl(target, null);
      if (fallbackHdr && fallbackHdr !== header) {
        const cleanFb = extractCleanHeaderKey(fallbackHdr, camsMap);
        if (cleanFb) return cleanFb;
        if (!rawHeaderTxt && fallbackHdr.textContent) rawHeaderTxt = String(fallbackHdr.textContent).trim();
      }
      const gridItem = typeof target.closest === 'function' ? target.closest('.react-grid-item, .cvat-canvas-grid-item') : null;
      if (gridItem && gridItem !== target && typeof gridItem.querySelectorAll === 'function') {
        const titleEls = gridItem.querySelectorAll('.cvat-context-image-title, .cvat-context-image-header, .ant-typography');
        for (const el of Array.from(titleEls)) {
          const cleanGrid = extractCleanHeaderKey(el, camsMap);
          if (cleanGrid) return cleanGrid;
        }
      }
    }

    // When header text is truncated (e.g. "CAM_BACK_R...", "CAM_FRONT..."), prefer React hook state over truncated substring
    const reactInfo = inspectCardContextReactState(target, camsMap);
    if (reactInfo) {
      if (reactInfo.offset !== null && reactInfo.camKeys && reactInfo.camKeys[reactInfo.offset]) {
        return normalizeCamKey(reactInfo.camKeys[reactInfo.offset]);
      }
      if (rawHeaderTxt && reactInfo.camKeys && reactInfo.camKeys.length) {
        const pref = rawHeaderTxt
          .replace(/(\.\.\.|…)+/g, '')
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_]+$/g, '');
        if (pref.length >= 3) {
          const uniqMatches = reactInfo.camKeys.filter((ck) => ck && normalizeCamKey(ck).includes(pref));
          if (uniqMatches.length === 1) return normalizeCamKey(uniqMatches[0]);
        }
      }
    }

    for (const k of Object.keys(target)) {
      if (k.startsWith('__reactFiber$')) {
        let f = target[k];
        let depth = 0;
        while (f && depth < 12) {
          depth++;
          const txt = f.memoizedProps && (f.memoizedProps.title || f.memoizedProps.name || f.memoizedProps.children);
          if (typeof txt === 'string' && !isTruncatedHeaderText(txt)) {
            const ck = M.extractCameraKey(txt, camsMap);
            if (ck) return normalizeCamKey(ck);
          }
          let ms = f.memoizedState;
          while (ms) {
            if (typeof ms.memoizedState === 'string' && !isTruncatedHeaderText(ms.memoizedState)) {
              const ck = M.extractCameraKey(ms.memoizedState, camsMap);
              if (ck) return normalizeCamKey(ck);
            }
            ms = ms.next;
          }
          f = f.return;
        }
      }
    }

    const fbKey = M.extractCameraKey(rawHeaderTxt || target.textContent, camsMap);
    return fbKey ? normalizeCamKey(fbKey) : null;
  }

  function syncOverlayBounds(origCanvas, overlay) {
    const op = overlay.offsetParent || document.body;
    const opRect = op && typeof op.getBoundingClientRect === 'function' ? op.getBoundingClientRect() : null;
    const rect = typeof origCanvas.getBoundingClientRect === 'function' ? origCanvas.getBoundingClientRect() : null;
    if (opRect && rect && rect.width > 0 && rect.height > 0) {
      const left = rect.left - opRect.left - (op.clientLeft || 0) + (op.scrollLeft || 0);
      const top = rect.top - opRect.top - (op.clientTop || 0) + (op.scrollTop || 0);
      overlay.style.left = `${left}px`;
      overlay.style.top = `${top}px`;
      overlay.style.width = `${rect.width}px`;
      overlay.style.height = `${rect.height}px`;
      overlay.style.right = 'auto';
      overlay.style.bottom = 'auto';
    } else {
      const ow = origCanvas.offsetWidth || origCanvas.clientWidth;
      const oh = origCanvas.offsetHeight || origCanvas.clientHeight;
      if (ow > 0 && oh > 0) {
        overlay.style.left = `${origCanvas.offsetLeft}px`;
        overlay.style.top = `${origCanvas.offsetTop}px`;
        overlay.style.width = `${ow}px`;
        overlay.style.height = `${oh}px`;
        overlay.style.right = 'auto';
        overlay.style.bottom = 'auto';
      }
    }
    const origW = origCanvas.naturalWidth || origCanvas.width || 0;
    const origH = origCanvas.naturalHeight || origCanvas.height || 0;
    if (origW > 0 && origH > 0 && (overlay.width !== origW || overlay.height !== origH)) {
      overlay.width = origW;
      overlay.height = origH;
    }
  }

  function getCameraAutoYawOffset(camKey, settings = null) {
    const normKey = normalizeCamKey(camKey);
    if (!normKey) return 0;
    const s = settings || B.getSettings();
    const map = s && s.auto360CamOffsets && typeof s.auto360CamOffsets === 'object' ? s.auto360CamOffsets : null;
    const entry = map && ((map[normKey] && typeof map[normKey] === 'object' ? map[normKey] : null) || (map[camKey] && typeof map[camKey] === 'object' ? map[camKey] : null));
    return entry && entry.yaw !== undefined ? M.normalizeYawDeg(Number(entry.yaw) || 0) : 0;
  }

  // Yellow "↻ +20°" pill on a camera card whose 3D zone is turned by ◀/▶, so a forgotten offset is visible at a glance
  function syncCardYawBadge(card, yawDeg) {
    if (!card || typeof card.querySelector !== 'function') return;
    let badge = card.querySelector('.cvat3dpro-cam-yaw-badge');
    const show = Math.abs(Number(yawDeg) || 0) >= 0.05;
    if (!show) {
      if (badge) badge.remove();
      return;
    }
    if (!badge && typeof document.createElement === 'function') {
      badge = document.createElement('span');
      badge.className = 'cvat3dpro-cam-yaw-badge';
      if (typeof card.appendChild === 'function') card.appendChild(badge);
    }
    if (!badge) return;
    const v = Math.round(Number(yawDeg) * 10) / 10;
    badge.textContent = `↻ ${v > 0 ? '+' : ''}${v}° vùng 3D`;
    if (typeof badge.setAttribute === 'function') {
      badge.setAttribute('title', 'Vùng màu & tia FOV 3D của camera này đang bị xoay lệch. Nháy đúp ô số ở tiêu đề ảnh để về 0°.');
    }
  }

  function syncHeaderControlLabels(mode, calibSource = activeCalibSource) {
    const isActive = mode !== 'off';
    const baseLabel = MODE_LABELS[mode] || '3D+2D';
    const isAuto = calibSource === 'auto360' && isActive;
    const canNudge = isActive && (calibSource === 'auto360' || calibSource === 'exact');
    const settings = B.getSettings();
    const activeEl = typeof document.activeElement !== 'undefined' ? document.activeElement : null;
    document.querySelectorAll('.cvat3dpro-proj-controls').forEach((grp) => {
      toggleElClass(grp, 'is-auto', isAuto);
      toggleElClass(grp, 'can-nudge', canNudge);
      const yawInp = typeof grp.querySelector === 'function' ? grp.querySelector('.cvat3dpro-proj-yaw-input') : null;
      if (yawInp) {
        const card = grp.closest ? grp.closest('.cvat-context-image-wrapper') : null;
        const ck = normalizeCamKey((card && card.dataset && card.dataset.cvat3dproCamKey) || (grp.dataset && grp.dataset.cvat3dproCamKey) || '');
        const curYaw = getCameraAutoYawOffset(ck, settings);
        toggleElClass(yawInp, 'is-offset', Math.abs(curYaw) >= 0.05);
        if (activeEl !== yawInp) {
          yawInp.value = String(curYaw);
        }
        syncCardYawBadge(card, canNudge ? curYaw : 0);
      }
    });
    document.querySelectorAll('.cvat3dpro-proj-toggle').forEach((btn) => {
      toggleElClass(btn, 'active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
      btn.title = isActive
        ? (isAuto ? 'Tạm ẩn chiếu 3D→2D (Auto 360°)' : 'Tạm ẩn chiếu 3D→2D')
        : 'Hiện lại chiếu 3D→2D';
    });
    document.querySelectorAll('.cvat3dpro-proj-btn').forEach((btn) => {
      toggleElClass(btn, 'active', isActive);
      btn.textContent = isAuto ? `360·${baseLabel}` : baseLabel;
      btn.title = isAuto
        ? 'Đang dùng Auto 360° (bấm ◀/▶ ±2° hoặc nhập số độ ở giữa; nạp calib.json để khóa ống kính thật)'
        : 'Đổi chế độ chiếu 3D → 2D (3D+2D / 3D / 2D / OFF)';
    });
  }

  function setCameraAutoYaw(camKey, targetYawDeg, showToast = true) {
    const normKey = normalizeCamKey(camKey);
    if (!normKey || typeof B.updateSettings !== 'function') return;
    const s = B.getSettings();
    const curMap = {};
    if (s.auto360CamOffsets && typeof s.auto360CamOffsets === 'object') {
      Object.entries(s.auto360CamOffsets).forEach(([k, v]) => {
        const nk = normalizeCamKey(k);
        if (nk && v && typeof v === 'object') curMap[nk] = { ...v };
      });
    }
    const prev = curMap[normKey] ? { ...curMap[normKey] } : {};
    const prevYaw = prev.yaw !== undefined ? M.normalizeYawDeg(Number(prev.yaw) || 0) : 0;
    const nextYaw = M.normalizeYawDeg(targetYawDeg);
    if (Math.abs(nextYaw - prevYaw) < 1e-4 && ((Math.abs(nextYaw) < 0.05) === !(normKey in curMap))) {
      return;
    }
    if (Math.abs(nextYaw) < 0.05 && prev.pitch === undefined && prev.fov === undefined) {
      delete curMap[normKey];
    } else {
      curMap[normKey] = { ...prev, yaw: nextYaw };
    }
    hoveredClientID = null;
    markInspectedCamera(normKey, 6500);
    B.updateSettings({ auto360CamOffsets: curMap }, { fromSlider: true });
    logProjAction('proj2d_auto_nudge', { camKey: normKey, deltaDeg: M.normalizeYawDeg(nextYaw - prevYaw), yawDeg: nextYaw });
    if (showToast && window.__CVAT3DPRO_SMART__ && typeof window.__CVAT3DPRO_SMART__.notifyToast === 'function') {
      window.__CVAT3DPRO_SMART__.notifyToast(
        `◎ ${normKey}: góc nền 3D ${nextYaw > 0 ? '+' : ''}${nextYaw}° (giữ nguyên box 2D)`,
        'info',
        2200,
      );
    }
  }

  function nudgeCameraAutoYaw(camKey, deltaDeg) {
    const normKey = normalizeCamKey(camKey);
    if (!normKey) return;
    const nextYaw = getCameraAutoYawOffset(normKey) + (Number(deltaDeg) || 0);
    setCameraAutoYaw(normKey, nextYaw, true);
  }

  function findCardHeaderEl(card, origCanvas) {
    if (!card) return null;
    const direct = card.querySelector('.cvat-context-image-header');
    if (direct) return direct;
    try {
      const alt = card.querySelector('[class*="context-image"][class*="header"], .ant-card-head-wrapper, .ant-card-head');
      if (alt) return alt;
    } catch {
      // ignore selector engines lacking attribute substring support in mock tests
    }
    const children = Array.isArray(card.children) ? card.children : Array.from(card.children || []);
    for (const ch of children) {
      if (!ch || ch === origCanvas) continue;
      if (origCanvas && typeof ch.contains === 'function' && ch.contains(origCanvas)) continue;
      if (M.extractCameraKey(ch.textContent)) return ch;
    }
    return null;
  }

  function ensureOverlayForContextCanvas(origCanvas, wrapper, card, isGallery = false, camKey = '') {
    let overlay = wrapper.querySelector('canvas.cvat3dpro-proj2d-canvas');
    if (!overlay) {
      overlay = document.createElement('canvas');
      overlay.className = 'cvat3dpro-proj2d-canvas';
      wrapper.appendChild(overlay);
    }
    // Defensive inline styles so CVAT's `.cvat-context-image-wrapper > canvas` relative flex rule never pushes flex siblings
    Object.assign(overlay.style, {
      position: 'absolute',
      transform: 'none',
      margin: '0',
      objectFit: 'contain',
      pointerEvents: 'none',
      zIndex: '4',
    });
    syncOverlayBounds(origCanvas, overlay);
    if (camKey && card && card.dataset) {
      card.dataset.cvat3dproCamKey = normalizeCamKey(camKey);
    }
    if (!isGallery && card && card.dataset && !card.dataset.cvat3dproHoverBound && typeof card.addEventListener === 'function') {
      card.dataset.cvat3dproHoverBound = '1';
      card.addEventListener('pointerenter', () => {
        const ck = normalizeCamKey(card.dataset && card.dataset.cvat3dproCamKey);
        if (ck) hoveredCardCamKey = ck;
      });
      card.addEventListener('pointerleave', () => {
        const ck = normalizeCamKey(card.dataset && card.dataset.cvat3dproCamKey);
        if (!ck || hoveredCardCamKey === ck) hoveredCardCamKey = null;
      });
    }

    if (!isGallery && !origCanvas.dataset.cvat3dproClickBound) {
      origCanvas.dataset.cvat3dproClickBound = '1';
      origCanvas.addEventListener('click', (e) => {
        if (!currentStore || getProjMode() === 'off') return;
        const hits = hitsByCanvas.get(overlay);
        if (!hits || !hits.length) return;
        const hitID = M.hitTestProjectedBoxes(origCanvas, e.clientX, e.clientY, hits);
        if (hitID !== null) {
          const logger = window.__CVAT3DPRO_LOGGER__;
          if (logger && typeof logger.markRecentSelection === 'function') logger.markRecentSelection(hitID);
          B.activateCuboid(currentStore, hitID);
          logProjAction('proj2d_select', { clientID: hitID, camKey: (card.dataset && card.dataset.cvat3dproCamKey) || camKey });
        }
      });
      origCanvas.addEventListener('dblclick', (e) => {
        if (!currentStore || getProjMode() === 'off') return;
        const hits = hitsByCanvas.get(overlay);
        if (!hits || !hits.length) return;
        const hitID = M.hitTestProjectedBoxes(origCanvas, e.clientX, e.clientY, hits);
        if (hitID !== null) {
          const logger = window.__CVAT3DPRO_LOGGER__;
          if (logger && typeof logger.markRecentSelection === 'function') logger.markRecentSelection(hitID);
          B.activateCuboid(currentStore, hitID);
          const rt = B.get3DRuntime(currentStore);
          const bag = rt && B.findCanvas3DViewsAndObjects(rt.canvasInstance);
          if (bag && bag.canvasViewObj && typeof bag.canvasViewObj.focusObjectByClientId === 'function') {
            try { bag.canvasViewObj.focusObjectByClientId(hitID); } catch { /* ignore */ }
          }
          logProjAction('proj2d_focus', { clientID: hitID, camKey: (card.dataset && card.dataset.cvat3dproCamKey) || camKey });
        }
      });
      origCanvas.addEventListener('pointermove', (e) => {
        if (!currentStore || getProjMode() === 'off') return;
        const hits = hitsByCanvas.get(overlay);
        const hitID = hits && hits.length ? M.hitTestProjectedBoxes(origCanvas, e.clientX, e.clientY, hits) : null;
        if (origCanvas.style) {
          origCanvas.style.cursor = hitID !== null ? 'pointer' : '';
        }
        if (hitID !== hoveredClientID) {
          hoveredClientID = hitID;
          renderAllNow();
        }
      });
      origCanvas.addEventListener('pointerleave', () => {
        if (origCanvas.style) origCanvas.style.cursor = '';
        if (hoveredClientID !== null) {
          hoveredClientID = null;
          renderAllNow();
        }
      });
    }

    if (!isGallery) {
      const header = findCardHeaderEl(card, origCanvas);
      const ctrlHost = header || card;
      // Only skip our header controls when the host ships its own header controls (avoid duplicate buttons);
      // a host-painted overlay alone still gets ◀/▶ yaw nudges + mode toggles for our rings/hit-test layer.
      const hasHostProjOverlay = Boolean(card.querySelector('.cvat-context-image-proj-controls'));
      const existingCtrl = card.querySelector('.cvat3dpro-proj-controls');
      if (existingCtrl && camKey && existingCtrl.dataset) {
        existingCtrl.dataset.cvat3dproCamKey = camKey;
      }
      if (ctrlHost && !hasHostProjOverlay && !existingCtrl && !ctrlHost.querySelector('.cvat3dpro-proj-btn')) {
        const group = document.createElement('div');
        group.className = 'cvat3dpro-proj-controls';
        if (camKey && group.dataset) group.dataset.cvat3dproCamKey = normalizeCamKey(camKey);

        const resolveGroupCamKey = () => normalizeCamKey((card.dataset && card.dataset.cvat3dproCamKey) || (group.dataset && group.dataset.cvat3dproCamKey) || camKey);
        if (typeof group.addEventListener === 'function') {
          group.addEventListener('pointerenter', () => {
            const ck = resolveGroupCamKey();
            if (ck) hoveredCardCamKey = ck;
          });
          group.addEventListener('pointerleave', () => {
            const ck = resolveGroupCamKey();
            if (!ck || hoveredCardCamKey === ck) hoveredCardCamKey = null;
          });
        }

        const nudgeLeftBtn = document.createElement('button');
        nudgeLeftBtn.type = 'button';
        nudgeLeftBtn.className = 'cvat3dpro-proj-nudge';
        nudgeLeftBtn.textContent = '◀';
        nudgeLeftBtn.title = 'Xoay góc nền 3D của camera này -2° (giữ nguyên box 2D · Shift+Click: -0.5° · Alt+Click: -10°)\nChỉ xoay vùng màu & tia FOV của camera này trên nền 3D — ảnh 2D, vòng cự ly và vùng bấm chọn không đổi. Nháy đúp ô số để về 0°.';
        nudgeLeftBtn.setAttribute('aria-label', 'Xoay góc nền 3D camera giảm 2 độ');
        nudgeLeftBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const step = ev.shiftKey ? -0.5 : (ev.altKey ? -10 : -2);
          nudgeCameraAutoYaw(resolveGroupCamKey(), step);
        });

        const yawInput = document.createElement('input');
        yawInput.type = 'number';
        yawInput.className = 'cvat3dpro-proj-yaw-input';
        yawInput.min = '-180';
        yawInput.max = '180';
        yawInput.step = '0.5';
        yawInput.inputMode = 'decimal';
        yawInput.value = String(getCameraAutoYawOffset(resolveGroupCamKey()));
        yawInput.setAttribute('aria-label', 'Nhập góc bù Yaw cho camera này (độ)');
        yawInput.title = 'Nhập góc xoay vùng nền 3D (°) cho camera này (chỉ đổi góc nền, giữ nguyên box 2D) · Enter chốt · Nháy đúp về 0°';
        const stopEv = (ev) => { if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation(); };
        ['pointerdown', 'mousedown', 'click', 'keyup'].forEach((evt) => yawInput.addEventListener(evt, stopEv));
        yawInput.addEventListener('focus', () => {
          markInspectedCamera(resolveGroupCamKey(), 60000);
        });
        yawInput.addEventListener('blur', () => {
          markInspectedCamera(resolveGroupCamKey(), 3000);
        });
        yawInput.addEventListener('keydown', (ev) => {
          stopEv(ev);
          if (ev.key === 'Enter') {
            if (typeof ev.preventDefault === 'function') ev.preventDefault();
            const raw = Number(String(yawInput.value || '').trim());
            const ck = resolveGroupCamKey();
            if (Number.isFinite(raw)) {
              const norm = M.normalizeYawDeg(raw);
              yawInput.value = String(norm);
              setCameraAutoYaw(ck, norm, true);
            } else {
              yawInput.value = String(getCameraAutoYawOffset(ck));
            }
            if (typeof yawInput.blur === 'function') yawInput.blur();
          } else if (ev.key === 'Escape') {
            yawInput.value = String(getCameraAutoYawOffset(resolveGroupCamKey()));
            if (typeof yawInput.blur === 'function') yawInput.blur();
          }
        });
        yawInput.addEventListener('input', () => {
          const str = String(yawInput.value || '').trim();
          if (!str || str === '-' || str === '+' || str.endsWith('.')) return;
          const raw = Number(str);
          if (Number.isFinite(raw)) {
            setCameraAutoYaw(resolveGroupCamKey(), raw, false);
          }
        });
        yawInput.addEventListener('change', () => {
          const ck = resolveGroupCamKey();
          const raw = Number(String(yawInput.value || '').trim());
          if (Number.isFinite(raw)) {
            const norm = M.normalizeYawDeg(raw);
            yawInput.value = String(norm);
            setCameraAutoYaw(ck, norm, true);
          } else {
            yawInput.value = String(getCameraAutoYawOffset(ck));
          }
        });
        yawInput.addEventListener('dblclick', (ev) => {
          stopEv(ev);
          yawInput.value = '0';
          setCameraAutoYaw(resolveGroupCamKey(), 0, true);
        });

        const nudgeRightBtn = document.createElement('button');
        nudgeRightBtn.type = 'button';
        nudgeRightBtn.className = 'cvat3dpro-proj-nudge';
        nudgeRightBtn.textContent = '▶';
        nudgeRightBtn.title = 'Xoay góc nền 3D của camera này +2° (giữ nguyên box 2D · Shift+Click: +0.5° · Alt+Click: +10°)\nChỉ xoay vùng màu & tia FOV của camera này trên nền 3D — ảnh 2D, vòng cự ly và vùng bấm chọn không đổi. Nháy đúp ô số để về 0°.';
        nudgeRightBtn.setAttribute('aria-label', 'Xoay góc nền 3D camera tăng 2 độ');
        nudgeRightBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const step = ev.shiftKey ? 0.5 : (ev.altKey ? 10 : 2);
          nudgeCameraAutoYaw(resolveGroupCamKey(), step);
        });

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'cvat3dpro-proj-toggle';
        toggleBtn.textContent = '◎';
        toggleBtn.setAttribute('aria-label', 'Bật hoặc tắt chiếu 3D sang 2D');
        toggleBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          syncHeaderControlLabels(toggleProjMode());
        });

        const modeBtn = document.createElement('button');
        modeBtn.type = 'button';
        modeBtn.className = 'cvat3dpro-proj-btn';
        modeBtn.title = 'Đổi chế độ chiếu 3D → 2D (3D+2D / 3D / 2D / OFF)';
        modeBtn.setAttribute('aria-label', 'Đổi chế độ chiếu 3D sang 2D');
        modeBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          syncHeaderControlLabels(cycleProjMode());
        });

        group.append(nudgeLeftBtn, yawInput, nudgeRightBtn, toggleBtn, modeBtn);
        ctrlHost.appendChild(group);
        syncHeaderControlLabels(getProjMode());
      }
    }

    return overlay;
  }

  function findOrigContextCanvas(card) {
    let origCanvas = null;
    try {
      origCanvas = card.querySelector(':scope > canvas:not(.cvat3dpro-proj2d-canvas):not(.cvat-cuboid-projection-overlay)');
    } catch {
      origCanvas = null;
    }
    if (!origCanvas) {
      origCanvas = card.querySelector('canvas:not(.cvat3dpro-proj2d-canvas):not(.cvat-cuboid-projection-overlay)');
    }
    if (origCanvas && origCanvas.width > 0 && origCanvas.height > 0) {
      return origCanvas;
    }
    let origImg = null;
    try {
      origImg = card.querySelector(':scope > img, img');
    } catch {
      origImg = card.querySelector('img');
    }
    if (origImg) {
      const iw = origImg.naturalWidth || origImg.width || 0;
      const ih = origImg.naturalHeight || origImg.height || 0;
      if (iw > 0 && ih > 0) return origImg;
    }
    return null;
  }

  function clearStaleOverlays(rootEl, clearHeaderControls) {
    rootEl.querySelectorAll('canvas.cvat3dpro-proj2d-canvas').forEach((el) => {
      hitsByCanvas.delete(el);
      el.remove();
    });
    if (clearHeaderControls) {
      rootEl.querySelectorAll('.cvat3dpro-proj-controls, .cvat3dpro-proj-btn').forEach((el) => el.remove());
    }
  }

  function cardHasHostProjectionOverlay(card) {
    return Boolean(
      card.querySelector('canvas.cvat-cuboid-projection-overlay')
      || card.querySelector('.cvat-context-image-proj-controls'),
    );
  }

  function inspectCardContextReactState(card, exactCamsMap, preferredCamKey = '') {
    if (!card) return null;
    for (const k of Object.keys(card)) {
      if (!k.startsWith('__reactFiber$')) continue;
      let f = card[k];
      let depth = 0;
      while (f && depth < 14) {
        depth++;
        const hookList = [];
        let ms = f.memoizedState;
        let step = 0;
        while (ms && step < 24) {
          step++;
          hookList.push(ms);
          ms = ms.next;
        }
        for (let hi = 0; hi < hookList.length; hi++) {
          const val = hookList[hi].memoizedState;
          if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
          const sortedRawKeys = Object.keys(val).sort();
          if (sortedRawKeys.length < 2 || sortedRawKeys.length > 32) continue;
          const first = val[sortedRawKeys[0]];
          if (!first || typeof first !== 'object' || typeof first.width !== 'number' || typeof first.height !== 'number') continue;

          const camKeys = sortedRawKeys.map((name, idx) => (
            M.extractCameraKey(name, exactCamsMap) || `cam${String(idx + 1).padStart(2, '0')}`
          ));
          const imageSizes = {};
          sortedRawKeys.forEach((name, idx) => {
            const img = val[name];
            if (img && typeof img.width === 'number' && typeof img.height === 'number') {
              imageSizes[camKeys[idx]] = [img.width, img.height];
            }
          });

          const offsetCandidates = [];
          for (let oi = 0; oi < hookList.length; oi++) {
            if (oi === hi) continue;
            const oh = hookList[oi];
            const ov = oh.memoizedState;
            if (
              typeof ov === 'number' &&
              Number.isInteger(ov) &&
              ov >= 0 &&
              ov < sortedRawKeys.length &&
              oh.queue &&
              typeof oh.queue.dispatch === 'function'
            ) {
              offsetCandidates.push({ oi, ov, dispatch: oh.queue.dispatch });
            }
          }

          let chosen = null;
          if (preferredCamKey) {
            chosen = offsetCandidates.find((c) => camKeys[c.ov] === preferredCamKey) || null;
          }
          if (!chosen) {
            chosen = offsetCandidates.find((c) => c.oi > hi) || offsetCandidates[0] || null;
          }

          return {
            sortedRawKeys,
            camKeys,
            imageSizes,
            offset: chosen ? chosen.ov : null,
            setOffset: chosen ? chosen.dispatch : null,
          };
        }
        f = f.return;
      }
    }
    return null;
  }

  function discoverRigCameraKeys(card, exactCamsMap) {
    const info = inspectCardContextReactState(card, exactCamsMap);
    return info ? info.camKeys : null;
  }

  // True only while CVAT is really in "draw cuboid" mode (Esc / finishing the box leaves it).
  function isCanvasDrawing(store, canvasInstance) {
    try {
      if (canvasInstance && typeof canvasInstance.mode === 'function') {
        return String(canvasInstance.mode()).toLowerCase() === 'draw';
      }
      const st = store && typeof store.getState === 'function' ? store.getState() : null;
      const ctrl = st && st.annotation && st.annotation.canvas && st.annotation.canvas.activeControl;
      return typeof ctrl === 'string' ? ctrl.toLowerCase().startsWith('draw') : true;
    } catch {
      return true;
    }
  }

  function getCuboidsWithLivePreview(store, canvasInstance) {
    const cuboids = B.getCuboidsWithLiveTransforms(store, canvasInstance);
    if (!livePreviewState || !Array.isArray(livePreviewState.points) || livePreviewState.points.length < 9) {
      return cuboids;
    }
    // Draft box of a cancelled draw (Esc) or a stale edit preview must not linger on the 2D images
    if (livePreviewState.mode === 'draw' && !isCanvasDrawing(store, canvasInstance)) {
      livePreviewState = null;
      return cuboids;
    }
    if (livePreviewState.mode === 'edit' && Date.now() - (livePreviewState.tsMs || 0) > 2500) {
      livePreviewState = null;
      return cuboids;
    }
    if (livePreviewState.mode === 'edit' && livePreviewState.clientID !== null && livePreviewState.clientID !== undefined) {
      let replaced = false;
      const out = cuboids.map((c) => {
        if (c && c.clientID === livePreviewState.clientID) {
          replaced = true;
          return { ...c, points: livePreviewState.points, isLive: true };
        }
        return c;
      });
      if (replaced) return out;
    }
    if (livePreviewState.mode === 'draw') {
      const hasLiveDraw = cuboids.some((c) => c && c.isLive && c.clientID === null);
      if (!hasLiveDraw) {
        return [
          ...cuboids,
          {
            clientID: null,
            label: livePreviewState.label || 'New 3D',
            color: livePreviewState.color || '#faad14',
            points: livePreviewState.points,
            occluded: false,
            isActive: true,
            isLive: true,
          },
        ];
      }
    }
    return cuboids;
  }

  function resolveCamCalibForKey(
    camKey,
    idx,
    totalCams,
    rigList,
    width,
    height,
    exactCamsMap,
    settings,
    frameFilename,
    allowAuto360,
    hasHostProj,
    applyPerCamYaw = false,
  ) {
    const normKey = normalizeCamKey(camKey);
    const exact = exactCamsMap && (normKey || camKey) ? (exactCamsMap[normKey] || exactCamsMap[camKey]) : null;
    if (exact) {
      // ◀/▶ per-camera yaw also works on real calib: like Auto 360°, it only turns the 3D ground zone / FOV wedge
      // of this camera (applyPerCamYaw) and never shifts the 2D boxes, rings or hit-test drawn on the image.
      const perCamYaw = applyPerCamYaw ? getCameraAutoYawOffset(normKey || camKey, settings) : 0;
      if (perCamYaw && typeof M.rotateCamCalibYaw === 'function') {
        return { camCal: M.rotateCamCalibYaw(exact, perCamYaw), source: 'exact' };
      }
      return { camCal: exact, source: 'exact' };
    }
    if (!exactCamsMap && allowAuto360 && !hasHostProj && normKey) {
      const spec = M.inferAuto360CameraSpec(
        normKey,
        idx,
        totalCams,
        rigList,
        frameFilename,
        settings.auto360RigPreset || 'auto',
      );
      const camOffsets = settings.auto360CamOffsets && typeof settings.auto360CamOffsets === 'object'
        ? settings.auto360CamOffsets
        : {};
      const perCam = camOffsets[normKey] || camOffsets[camKey] || {};
      const globalYawOff = Number(settings.auto360YawOffsetDeg) || 0;
      const perCamYaw = applyPerCamYaw ? (Number(perCam.yaw) || 0) : 0;
      const finalAz = M.normalizeYawDeg(spec.azimuthDeg + globalYawOff + perCamYaw);
      const fovDelta = (Number(settings.auto360FovDeg) || 90) - 90;
      const perCamFovDelta = Number(perCam.fov) ? Number(perCam.fov) - 90 : 0;
      const finalFov = Math.max(35, Math.min(145, spec.fovDeg + fovDelta + perCamFovDelta));
      const finalPitch = spec.pitchDeg + (Number(settings.auto360PitchDeg) || 0) + (Number(perCam.pitch) || 0);
      return {
        camCal: M.buildAuto360CameraCalib(
          width,
          height,
          finalAz,
          finalFov,
          finalPitch,
          {
            rollDeg: spec.rollDeg,
            pos: spec.pos,
            dist: spec.dist,
            cxRatio: spec.cxRatio,
            cyRatio: spec.cyRatio,
            globalYawOffsetDeg: globalYawOff + perCamYaw,
          },
        ),
        source: 'auto360',
      };
    }
    return { camCal: null, source: 'none' };
  }

  function toggleElClass(el, cls, force) {
    if (!el) return;
    if (el.classList && typeof el.classList.toggle === 'function') {
      el.classList.toggle(cls, force);
      return;
    }
    const cur = String(el.className || '').split(/\s+/).filter(Boolean);
    const has = cur.includes(cls);
    const next = force === undefined ? !has : Boolean(force);
    if (next && !has) el.className = [...cur, cls].join(' ');
    else if (!next && has) el.className = cur.filter((c) => c !== cls).join(' ');
  }

  function clearAllCameraHighlights() {
    document.querySelectorAll('.cvat3dpro-cam-hit, .cvat3dpro-cam-primary').forEach((el) => {
      toggleElClass(el, 'cvat3dpro-cam-hit', false);
      toggleElClass(el, 'cvat3dpro-cam-primary', false);
      if (el.dataset && el.dataset.cvat3dproOrderSet) {
        el.style.order = '';
        delete el.dataset.cvat3dproOrderSet;
      }
    });
    document.querySelectorAll('.cvat3dpro-gallery-reordered').forEach((el) => {
      toggleElClass(el, 'cvat3dpro-gallery-reordered', false);
    });
    document.querySelectorAll('.cvat3dpro-cam-hit-badge').forEach((el) => el.remove());
  }

  function setCardZoneCssVar(card, hex) {
    if (!card || !card.style) return;
    if (typeof card.style.setProperty === 'function') {
      if (hex) card.style.setProperty('--c3p-zone-color', hex);
      else if (typeof card.style.removeProperty === 'function') card.style.removeProperty('--c3p-zone-color');
      else card.style['--c3p-zone-color'] = '';
    } else {
      card.style['--c3p-zone-color'] = hex || '';
    }
  }

  function clearAllCameraZoneTags() {
    document.querySelectorAll('.cvat3dpro-cam-zone-tagged').forEach((el) => {
      toggleElClass(el, 'cvat3dpro-cam-zone-tagged', false);
      setCardZoneCssVar(el, '');
    });
    document.querySelectorAll('.cvat3dpro-cam-zone-pill').forEach((el) => el.remove());
  }

  function applyCardZoneTag(card, zoneEntry, enabled, isGallery) {
    if (!card) return;
    const existingPill = card.querySelector('.cvat3dpro-cam-zone-pill');
    if (!enabled || !zoneEntry || !zoneEntry.color) {
      toggleElClass(card, 'cvat3dpro-cam-zone-tagged', false);
      setCardZoneCssVar(card, '');
      if (existingPill) existingPill.remove();
      return;
    }

    setCardZoneCssVar(card, zoneEntry.color);
    toggleElClass(card, 'cvat3dpro-cam-zone-tagged', true);

    if (isGallery) {
      if (existingPill) existingPill.remove();
      return;
    }

    const pill = existingPill || document.createElement('span');
    pill.className = `cvat3dpro-cam-zone-pill${zoneEntry.isActive ? ' is-active' : ''}`;
    pill.title = `Vùng màu 3D tương ứng camera ${zoneEntry.camKey}`;
    let dot = pill.querySelector('.cvat3dpro-cam-zone-dot');
    let txt = pill.querySelector('.cvat3dpro-cam-zone-txt');
    if (!dot || !txt) {
      pill.textContent = '';
      dot = document.createElement('span');
      dot.className = 'cvat3dpro-cam-zone-dot';
      txt = document.createElement('span');
      txt.className = 'cvat3dpro-cam-zone-txt';
      pill.append(dot, txt);
    }
    dot.style.backgroundColor = zoneEntry.color;
    txt.textContent = zoneEntry.shortLabel || zoneEntry.camKey.toUpperCase();
    if (!existingPill) {
      card.appendChild(pill);
    }
  }

  function applyCardHighlightState(card, status, isGallery, activeCuboid) {
    if (!card) return;
    const isHit = status === 'primary' || status === 'hit';
    const isPrimary = status === 'primary';
    const rglItem = !isGallery && typeof card.closest === 'function' ? card.closest('.react-grid-item') : null;

    [card, rglItem].forEach((targetEl) => {
      if (!targetEl) return;
      toggleElClass(targetEl, 'cvat3dpro-cam-hit', isHit);
      toggleElClass(targetEl, 'cvat3dpro-cam-primary', isPrimary);
    });

    const existingBadge = card.querySelector('.cvat3dpro-cam-hit-badge');
    if (!isHit) {
      if (existingBadge) existingBadge.remove();
      return;
    }

    const badge = existingBadge || document.createElement('span');
    badge.className = `cvat3dpro-cam-hit-badge${isPrimary ? ' is-primary' : ''}`;
    const hasId = activeCuboid && activeCuboid.clientID !== null && activeCuboid.clientID !== undefined;
    badge.textContent = isPrimary ? (hasId ? `★ #${activeCuboid.clientID}` : '★ Chính') : '◎ Có box';
    badge.title = isPrimary
      ? 'Camera nhìn rõ nhất cuboid đang chọn'
      : 'Camera cũng nhìn thấy cuboid đang chọn';
    if (!existingBadge) {
      card.appendChild(badge);
    }
  }

  function clearFallbackCardOrders(nodeArr) {
    (nodeArr || []).forEach((card) => {
      if (card && card.dataset && card.dataset.cvat3dproOrderSet) {
        if (card.style) card.style.order = '';
        delete card.dataset.cvat3dproOrderSet;
      }
    });
  }

  function promoteActiveCameraToTop(nodeArr, cardKeys, exactCamsMap, settings, rt, activeCuboid, ranking) {
    if (settings.autoFocusActiveCamera === false || !activeCuboid || !ranking || !ranking.bestCamKey || !nodeArr.length) {
      lastPromotedSig = '';
      clearFallbackCardOrders(nodeArr);
      return false;
    }
    const idPart = activeCuboid.clientID !== null && activeCuboid.clientID !== undefined ? activeCuboid.clientID : 'live';
    const visSig = Array.isArray(ranking.visibleKeys) ? ranking.visibleKeys.slice(0, 2).join(',') : '';
    const promoSig = `${rt.frameFilename || ''}|${idPart}|${calibVersion}|${settings.auto360RigPreset || 'auto'}|${settings.auto360YawOffsetDeg || 0}|${settings.auto360FovDeg || 90}|${settings.auto360PitchDeg || 0}|${serializeCamOffsets(settings.auto360CamOffsets)}|${ranking.bestCamKey}:${visSig}`;
    if (promoSig === lastPromotedSig) return false;
    lastPromotedSig = promoSig;

    const orderList = nodeArr.map((el, idx) => {
      const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
      return {
        idx,
        top: r && Number.isFinite(r.top) ? r.top : idx * 100,
        left: r && Number.isFinite(r.left) ? r.left : 0,
      };
    }).sort((a, b) => (a.top - b.top) || (a.left - b.left));

    const topIdx = orderList[0].idx;
    const topCard = nodeArr[topIdx];
    const topKey = cardKeys[topIdx];
    const bestKey = ranking.bestCamKey;

    let changed = false;
    let swappedIdx = -1;
    if (topKey !== bestKey) {
      const topState = inspectCardContextReactState(topCard, exactCamsMap, topKey);
      const bestOffset = topState && topState.setOffset ? topState.camKeys.indexOf(bestKey) : -1;
      if (bestOffset >= 0 && topState.offset !== bestOffset) {
        const matchIdx = cardKeys.findIndex((k, idx) => idx !== topIdx && k === bestKey);
        if (matchIdx >= 0 && topState.offset !== null) {
          const matchState = inspectCardContextReactState(nodeArr[matchIdx], exactCamsMap, bestKey);
          if (matchState && matchState.setOffset && matchState.camKeys[matchState.offset] === bestKey) {
            topState.setOffset(bestOffset);
            matchState.setOffset(topState.offset);
            swappedIdx = matchIdx;
            changed = true;
          }
        }
        if (!changed) {
          topState.setOffset(bestOffset);
          changed = true;
        }
      }
    }

    if (orderList.length >= 2 && ranking.visibleKeys && ranking.visibleKeys.length >= 2) {
      const secondIdx = orderList[1].idx;
      const secondKey = ranking.visibleKeys[1];
      const curSecondKey = cardKeys[secondIdx];
      const alreadyShownElsewhere = cardKeys.some((k, idx) => idx !== secondIdx && k === secondKey);
      if (
        secondIdx !== swappedIdx &&
        secondKey !== bestKey &&
        curSecondKey !== secondKey &&
        !ranking.visibleKeys.includes(curSecondKey) &&
        !alreadyShownElsewhere
      ) {
        const secState = inspectCardContextReactState(nodeArr[secondIdx], exactCamsMap, curSecondKey);
        const secOffset = secState && secState.setOffset ? secState.camKeys.indexOf(secondKey) : -1;
        if (secOffset >= 0 && secState.offset !== secOffset) {
          secState.setOffset(secOffset);
          changed = true;
        }
      }
    }

    if (changed) {
      return true;
    }

    // Fallback for non-React / flex-list containers (when cards are not managed by ReactGridLayout)
    nodeArr.forEach((card, idx) => {
      const rgl = typeof card.closest === 'function' ? card.closest('.react-grid-item') : null;
      if (rgl) return;
      const ck = cardKeys[idx];
      if (ck === bestKey) {
        card.style.order = '-10';
        if (card.dataset) card.dataset.cvat3dproOrderSet = '1';
      } else if (ranking.byCam && ranking.byCam[ck]) {
        card.style.order = '-5';
        if (card.dataset) card.dataset.cvat3dproOrderSet = '1';
      } else if (card.dataset && card.dataset.cvat3dproOrderSet) {
        card.style.order = '';
        delete card.dataset.cvat3dproOrderSet;
      }
    });
    const bestIdx = cardKeys.indexOf(bestKey);
    if (bestIdx >= 0 && typeof nodeArr[bestIdx].scrollIntoView === 'function') {
      try {
        nodeArr[bestIdx].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } catch {
        // ignore
      }
    }
    return false;
  }

  function resolveGroundFor2DRings(rt) {
    let groundZ = -1.73;
    let surface = null;
    let pointCount = 0;
    let obstacleMap = null;
    try {
      if (
        rt &&
        rt.canvasInstance &&
        typeof B.findCanvas3DViewsAndObjects === 'function' &&
        typeof B.findPointsObjectsInScene === 'function'
      ) {
        // findCanvas3DViewsAndObjects() returns { views: { perspective, ... }, drawnObjects, cube, ... }.
        // Reading `.perspective` on the bag itself silently fell back to a flat −1.73 m ground for all 2D rings.
        const bag = B.findCanvas3DViewsAndObjects(rt.canvasInstance);
        const views = bag && (bag.views || bag);
        const scene = views && views.perspective && views.perspective.scene;
        const pointsObjs = scene ? B.findPointsObjectsInScene(scene) : [];
        const mainPts = pointsObjs && pointsObjs[0];
        const posAttr = mainPts && mainPts.geometry && mainPts.geometry.attributes && mainPts.geometry.attributes.position;
        if (posAttr && posAttr.array && posAttr.array.length >= 9) {
          pointCount = Math.floor(posAttr.array.length / 3);
          let gz = cachedGroundZByGeom.get(posAttr);
          if (!Number.isFinite(gz)) {
            gz = typeof M.estimateGroundZ === 'function' ? M.estimateGroundZ(posAttr.array) : -1.73;
            cachedGroundZByGeom.set(posAttr, gz);
          }
          if (Number.isFinite(gz)) groundZ = gz;
          if (typeof M.getCachedGroundSurface === 'function') {
            const surf = M.getCachedGroundSurface(posAttr.array);
            if (surf && surf.ok) surface = surf;
          }
          if (typeof M.buildObstacleRangeMap === 'function') {
            obstacleMap = cachedObstacleMapByGeom.get(posAttr) || null;
            if (!obstacleMap) {
              obstacleMap = M.buildObstacleRangeMap(posAttr.array, groundZ, surface);
              cachedObstacleMapByGeom.set(posAttr, obstacleMap);
            }
          }
        }
      }
    } catch {
      // fallback to default ego ground height (-1.73 m)
    }
    return { groundZ, surface, pointCount, obstacleMap };
  }

  function renderAllNow() {
    if (!currentStore) return;
    const rt = B.get3DRuntime(currentStore);
    if (!rt) return;

    usingHostCalib = false;
    const exactCamsMap = resolveFrameCalibSync(rt.frameFilename);
    if (!exactCamsMap) {
      probeRemoteCalib(rt.frameFilename);
      probeHostCalib(rt.frameFilename);
    }

    const settings = B.getSettings();
    const allowAuto360 = settings.auto360Fallback !== false;
    const host = B.detectHostAppearanceFeatures();
    const selectedOnly = host.hasSelectedOnly
      ? B.getHostSelectedOnlyChecked()
      : Boolean(settings.projectSelectedOnly);

    const mode = getProjMode();
    const allCuboids = getCuboidsWithLivePreview(currentStore, rt.canvasInstance);
    const activeCuboid = allCuboids.find((c) => c && (c.isActive || c.isLive)) || null;
    const cuboids = selectedOnly
      ? allCuboids.filter((c) => c.isActive || c.isLive)
      : allCuboids;

    let usedExact = false;
    let usedAuto360 = false;
    let usedHostProj = false;
    const seenCardKeys = [];

    const mainCards = Array.from(document.querySelectorAll('.cvat-context-image-wrapper'));
    const galleryCards = Array.from(document.querySelectorAll('.cvat-context-image-gallery-item'));

    const mainKeys = mainCards.map((card, idx) => normalizeCamKey(
      detectCamKeyForCard(card, exactCamsMap, false) || `cam${String(idx + 1).padStart(2, '0')}`,
    ));
    const galleryKeys = galleryCards.map((card, idx) => normalizeCamKey(
      detectCamKeyForCard(card, exactCamsMap, true) || `cam${String(idx + 1).padStart(2, '0')}`,
    ));

    const discoveredRig = new Set();
    const rigImageSizes = {};
    const collectRigFromCards = (list, keys) => {
      for (let i = 0; i < list.length; i++) {
        const info = inspectCardContextReactState(list[i], exactCamsMap);
        if (info) {
          info.camKeys.forEach((k) => {
            const nk = normalizeCamKey(k);
            if (nk) discoveredRig.add(nk);
          });
          Object.entries(info.imageSizes || {}).forEach(([k, sz]) => {
            const nk = normalizeCamKey(k);
            if (nk && sz) rigImageSizes[nk] = sz;
          });
        }
        const oc = findOrigContextCanvas(list[i]);
        if (oc && keys[i]) {
          rigImageSizes[keys[i]] = [oc.naturalWidth || oc.width, oc.naturalHeight || oc.height];
        }
        if (keys[i]) discoveredRig.add(keys[i]);
      }
    };
    collectRigFromCards(mainCards, mainKeys);
    collectRigFromCards(galleryCards, galleryKeys);
    if (exactCamsMap) {
      Object.keys(exactCamsMap).forEach((k) => {
        const nk = normalizeCamKey(k);
        if (nk) discoveredRig.add(nk);
      });
    }
    const allRigKeys = Array.from(discoveredRig);
    const rigList = allRigKeys.length > 1 ? allRigKeys : mainKeys;
    const totalCams = Math.max(mainCards.length, galleryCards.length, allRigKeys.length, Number(rt.relatedFiles) || 0);

    let activeRanking = null;
    let promotedNow = false;
    const rigCamsByKey = {};
    const groundZoneCamsByKey = {};
    if (mode !== 'off' && allRigKeys.length > 0) {
      allRigKeys.forEach((ck, i) => {
        const sz = rigImageSizes[ck] || [1920, 1020];
        const rigIdx = rigList.indexOf(ck);
        const effIdx = rigIdx >= 0 ? rigIdx : i;
        const projRes = resolveCamCalibForKey(
          ck, effIdx, totalCams, rigList, sz[0], sz[1],
          exactCamsMap, settings, rt.frameFilename, allowAuto360, false, false,
        );
        if (projRes.camCal) rigCamsByKey[ck] = projRes.camCal;
        const zoneRes = resolveCamCalibForKey(
          ck, effIdx, totalCams, rigList, sz[0], sz[1],
          exactCamsMap, settings, rt.frameFilename, allowAuto360, false, true,
        );
        if (zoneRes.camCal) groundZoneCamsByKey[ck] = zoneRes.camCal;
      });
    }
    if (mode !== 'off' && activeCuboid) {
      activeRanking = M.rankCamerasForCuboid(activeCuboid, rigCamsByKey);
      promotedNow = promoteActiveCameraToTop(mainCards, mainKeys, exactCamsMap, settings, rt, activeCuboid, activeRanking);
      if (promotedNow) {
        scheduleRenderAll();
      }
    } else {
      lastPromotedSig = '';
      clearFallbackCardOrders(mainCards);
    }

    latestCameraZones = (mode !== 'off' && Object.keys(groundZoneCamsByKey).length > 0 && typeof M.buildCameraGroundZones === 'function')
      ? M.buildCameraGroundZones(
        groundZoneCamsByKey,
        activeRanking ? activeRanking.bestCamKey : null,
        activeRanking ? activeRanking.visibleKeys : [],
        rigCamsByKey,
      )
      : null;

    const showZoneTags = Boolean(
      settings.showGroundPlane &&
      settings.groundCameraZones !== false &&
      latestCameraZones &&
      latestCameraZones.sectors &&
      latestCameraZones.sectors.length > 0,
    );
    if (!showZoneTags) {
      clearAllCameraZoneTags();
    }

    const highlightEnabled = mode !== 'off' && activeCuboid && settings.highlightActiveCameraCard !== false;
    if (!highlightEnabled) {
      clearAllCameraHighlights();
    }

    const activeMainKeys = promotedNow
      ? mainCards.map((card, idx) => normalizeCamKey(detectCamKeyForCard(card, exactCamsMap, false) || `cam${String(idx + 1).padStart(2, '0')}`))
      : mainKeys;

    const drawRings2D = mode !== 'off' && settings.showRangeRings2D !== false && typeof M.drawProjectedRangeRingsOnCanvas === 'function';
    const groundInfo = drawRings2D ? resolveGroundFor2DRings(rt) : null;

    const renderCards = (nodeArr, cardKeys, isGallery) => {
      const cardRigList = allRigKeys.length > 1 ? allRigKeys : cardKeys;
      nodeArr.forEach((card, idx) => {
        const camKey = normalizeCamKey(cardKeys[idx]);
        if (camKey && card && card.dataset) {
          card.dataset.cvat3dproCamKey = camKey;
        }
        const existingCtrl = card.querySelector('.cvat3dpro-proj-controls');
        if (existingCtrl && camKey && existingCtrl.dataset) {
          existingCtrl.dataset.cvat3dproCamKey = camKey;
        }

        if (showZoneTags && latestCameraZones && latestCameraZones.byCamKey) {
          applyCardZoneTag(card, latestCameraZones.byCamKey[camKey] || null, true, isGallery);
        } else {
          applyCardZoneTag(card, null, false, isGallery);
        }

        if (highlightEnabled) {
          const status = activeRanking && camKey === normalizeCamKey(activeRanking.bestCamKey)
            ? 'primary'
            : ((activeRanking && activeRanking.byCam && activeRanking.byCam[camKey]) ? 'hit' : 'none');
          applyCardHighlightState(card, status, isGallery, activeCuboid);
        }

        const origCanvas = findOrigContextCanvas(card);
        if (!origCanvas) {
          clearStaleOverlays(card, false);
          return;
        }

        const hasHostProj = cardHasHostProjectionOverlay(card);
        if (!isGallery && camKey && !seenCardKeys.includes(camKey)) {
          seenCardKeys.push(camKey);
        }
        if (hasHostProj) usedHostProj = true;

        const origW = origCanvas.naturalWidth || origCanvas.width;
        const origH = origCanvas.naturalHeight || origCanvas.height;
        const rigIdx = cardRigList.indexOf(camKey);
        const res = resolveCamCalibForKey(
          camKey,
          rigIdx >= 0 ? rigIdx : idx,
          totalCams,
          cardRigList,
          origW,
          origH,
          exactCamsMap,
          settings,
          rt.frameFilename,
          allowAuto360,
          false,
        );
        if (res.source === 'exact') usedExact = true;
        else if (res.source === 'auto360') usedAuto360 = true;

        if (mode === 'off' || !res.camCal) {
          const clearControls = !exactCamsMap && !allowAuto360;
          clearStaleOverlays(card, clearControls);
          return;
        }

        const canvasHost = origCanvas.parentElement || card;
        const overlay = ensureOverlayForContextCanvas(origCanvas, canvasHost, card, isGallery, camKey);
        const ctx = overlay.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, overlay.width, overlay.height);

        const rectW = typeof overlay.getBoundingClientRect === 'function' ? overlay.getBoundingClientRect().width : 0;
        const compact = isGallery || (rectW > 0 && rectW < 520);
        if (drawRings2D && groundInfo) {
          M.drawProjectedRangeRingsOnCanvas(
            ctx,
            overlay.width,
            overlay.height,
            res.camCal,
            {
              radii: settings.rangeRingRadii,
              groundZ: groundInfo.groundZ,
              groundZOffset: Number(settings.rangeRingGroundZOffset) || 0,
              surface: groundInfo.surface,
              obstacleMap: groundInfo.obstacleMap,
              displayWidth: rectW,
              compact,
              showLabels: !isGallery,
              ringOpacity: isGallery ? 0.65 : 0.88,
            },
          );
        }
        const hits = M.drawProjectedCuboidsOnCanvas(
          ctx,
          overlay.width,
          overlay.height,
          res.camCal,
          cuboids,
          mode,
          compact,
          {
            showDistanceToEgo: host.hasDistance ? true : settings.showDistanceToEgo,
            highlightOutOfRangeM: settings.highlightOutOfRangeM,
            hoveredClientID,
            displayWidth: rectW,
            // Host already paints these cuboids: we only keep click/double-click/hover hit boxes (+ 2D rings above)
            hostOverlay: hasHostProj,
          },
        );
        hitsByCanvas.set(overlay, hits);
      });
    };

    renderCards(mainCards, activeMainKeys, false);
    renderCards(galleryCards, galleryKeys, true);

    const galleryWrap = document.querySelectorAll('.cvat-context-image-gallery-items');
    galleryWrap.forEach((gw) => {
      const reorderOn = Boolean(
        highlightEnabled &&
        settings.autoFocusActiveCamera !== false &&
        activeRanking &&
        activeRanking.visibleKeys &&
        activeRanking.visibleKeys.length > 0,
      );
      toggleElClass(gw, 'cvat3dpro-gallery-reordered', reorderOn);
    });

    activeCamKeysSnapshot = seenCardKeys;
    activeCalibSource = usedExact ? 'exact' : (usedAuto360 ? 'auto360' : (usedHostProj ? 'host' : 'none'));
    if (activeCalibSource !== 'none') {
      syncHeaderControlLabels(mode, activeCalibSource);
    }
  }

  function renderAll() {
    rafSyncPending = false;
    renderAllNow();
    if (currentStore) {
      lastSyncSig = computeSyncSig(currentStore);
    }
  }

  function computeSyncSig(targetStore) {
    const rt = B.get3DRuntime(targetStore);
    if (!rt) return '';

    const settings = B.getSettings();
    const mode = getProjMode();
    const host = B.detectHostAppearanceFeatures();
    const selectedOnly = host.hasSelectedOnly
      ? B.getHostSelectedOnlyChecked()
      : Boolean(settings.projectSelectedOnly);
    const cuboids = getCuboidsWithLivePreview(targetStore, rt.canvasInstance);

    let boxSig = '';
    for (let i = 0; i < cuboids.length; i++) {
      const c = cuboids[i];
      if (!c || !c.points || c.points.length < 9) continue;
      if (selectedOnly && !c.isActive && !c.isLive) continue;
      boxSig += `${c.clientID}:${c.isActive ? 1 : 0}:${c.isLive ? 1 : 0}:`;
      for (let j = 0; j < 9; j++) {
        boxSig += `${Math.round((Number(c.points[j]) || 0) * 1000)},`;
      }
      boxSig += ';';
    }

    const wrappers = document.querySelectorAll('.cvat-context-image-wrapper');
    const gallery = document.querySelectorAll('.cvat-context-image-gallery-item');
    let canvasSig = `${wrappers.length}/${gallery.length}:`;
    const appendCanvasSig = (list, isGallery) => {
      Array.from(list || []).forEach((card, idx) => {
        const oc = findOrigContextCanvas(card);
        if (oc) {
          const ov = card.querySelector('canvas.cvat3dpro-proj2d-canvas');
          const r = typeof oc.getBoundingClientRect === 'function' ? oc.getBoundingClientRect() : null;
          const rSig = r ? `${Math.round(r.left)}:${Math.round(r.top)}:${Math.round(r.width)}:${Math.round(r.height)}` : '0';
          const camKey = detectCamKeyForCard(card, null, isGallery) || `cam${idx + 1}`;
          const ocW = oc.naturalWidth || oc.width;
          const ocH = oc.naturalHeight || oc.height;
          canvasSig += `${camKey}@${ocW}x${ocH}[${rSig}]:${cardHasHostProjectionOverlay(card) ? 1 : 0}:${ov ? 1 : 0},`;
        }
      });
    };
    appendCanvasSig(wrappers, false);
    appendCanvasSig(gallery, true);

    const camOffsetsSig = serializeCamOffsets(settings.auto360CamOffsets);
    const rings2DOn = settings.showRangeRings2D !== false ? 1 : 0;
    const radiiSig = Array.isArray(settings.rangeRingRadii) ? settings.rangeRingRadii.join(',') : '';
    const zOffSig = Math.round((Number(settings.rangeRingGroundZOffset) || 0) * 100);
    const gInfo = rings2DOn ? resolveGroundFor2DRings(rt) : null;
    const gSig = gInfo ? `${Math.round(gInfo.groundZ * 100)}:${gInfo.pointCount}` : '0';
    return `${rt.frameFilename || ''}|${rt.relatedFiles || 0}|${rt.activatedStateID}|${hoveredClientID}|${mode}|${calibVersion}|${settings.auto360Fallback !== false ? 1 : 0}|${settings.auto360RigPreset || 'auto'}|${settings.auto360FovDeg}|${settings.auto360YawOffsetDeg}|${settings.auto360PitchDeg}|${camOffsetsSig}|${selectedOnly ? 1 : 0}|${settings.showDistanceToEgo ? 1 : 0}|${settings.highlightOutOfRangeM}|${settings.highlightActiveCameraCard !== false ? 1 : 0}|${settings.autoFocusActiveCamera !== false ? 1 : 0}|${settings.showGroundPlane ? 1 : 0}|${settings.groundCameraZones !== false ? 1 : 0}|${rings2DOn}|${radiiSig}|${zOffSig}|${gSig}|${canvasSig}|${boxSig}`;
  }

  function syncIfDirty(store) {
    if (store && !currentStore) currentStore = store;
    const targetStore = store || currentStore;
    if (!targetStore) return false;

    const sig = computeSyncSig(targetStore);
    if (!sig || sig === lastSyncSig) return false;
    renderAllNow();
    lastSyncSig = computeSyncSig(targetStore);
    return true;
  }

  function scheduleRenderAll() {
    if (rafSyncPending) return;
    rafSyncPending = true;
    window.requestAnimationFrame(renderAll);
  }

  function hasCalibLoaded(frameFilename) {
    if (!storedCalib) return false;
    const seq = parseSeqFromFrameName(frameFilename);
    if (seq && storedCalib.bySeq && storedCalib.bySeq[seq]) return true;
    return Boolean(storedCalib.defaultCameras);
  }

  function getCalibSummary() {
    if (!storedCalib) return { loaded: false, seqCount: 0, camCount: 0 };
    const seqCount = storedCalib.bySeq ? Object.keys(storedCalib.bySeq).length : 0;
    const camCount = storedCalib.defaultCameras ? Object.keys(storedCalib.defaultCameras).length : 0;
    return { loaded: seqCount > 0 || camCount > 0, seqCount, camCount };
  }

  async function importCalibFiles(fileList) {
    const mergedBySeq = { ...((storedCalib && storedCalib.bySeq) || {}) };
    let defaultCameras = (storedCalib && storedCalib.defaultCameras) || null;
    let parsedFiles = 0;

    for (const file of Array.from(fileList || [])) {
      try {
        const text = await file.text();
        const json = JSON.parse(text);
        const parsed = M.parseRawCalibJson(json);
        if (!parsed) continue;
        parsedFiles++;

        const nameHint = `${file.webkitRelativePath || ''} ${file.name}`;
        const seqMatch = nameHint.match(/(?:sequence[_-]?|s)(\d{1,2})/i);
        if (seqMatch && parsed.defaultCameras) {
          mergedBySeq[String(Number(seqMatch[1]))] = parsed.defaultCameras;
        }
        if (parsed.bySeq) {
          Object.assign(mergedBySeq, parsed.bySeq);
        }
        if (parsed.defaultCameras) {
          defaultCameras = defaultCameras || parsed.defaultCameras;
        }
      } catch {
        // skip invalid file
      }
    }

    if (parsedFiles === 0) return null;
    const nextStore = { defaultCameras, bySeq: mergedBySeq };
    storedCalib = nextStore;
    remoteBridgeBackoffUntilMs = 0;
    hoveredClientID = null;
    lastPromotedSig = '';
    calibVersion++;
    await B.storageSet({ [B.CALIB_MEM_KEY]: nextStore });
    logProjAction('proj2d_calib_import', { parsedFiles, seqCount: Object.keys(mergedBySeq).length });
    renderAllNow();
    if (currentStore) lastSyncSig = computeSyncSig(currentStore);
    return getCalibSummary();
  }

  async function clearCalibStore() {
    storedCalib = null;
    remoteCalibCache.clear();
    remoteFailUntilMap.clear();
    remoteBridgeBackoffUntilMs = 0;
    hoveredClientID = null;
    lastPromotedSig = '';
    calibVersion++;
    await B.storageSet({ [B.CALIB_MEM_KEY]: null });
    renderAllNow();
    if (currentStore) lastSyncSig = computeSyncSig(currentStore);
  }

  function onStorageChanged(ev) {
    const updated = (ev && ev.detail) || {};
    if (B.CALIB_MEM_KEY in updated) {
      storedCalib = updated[B.CALIB_MEM_KEY] || null;
      hoveredClientID = null;
      lastPromotedSig = '';
      calibVersion++;
      renderAllNow();
      if (currentStore) lastSyncSig = computeSyncSig(currentStore);
    }
    if ('cvat3dpro_calib_url' in updated) {
      calibBridgeUrl = (updated.cvat3dpro_calib_url || B.CALIB_URL_DEFAULT).replace(/\/+$/, '');
      remoteCalibCache.clear();
      remoteFailUntilMap.clear();
      remoteBridgeBackoffUntilMs = 0;
      hoveredClientID = null;
      lastPromotedSig = '';
      calibVersion++;
      renderAllNow();
      if (currentStore) lastSyncSig = computeSyncSig(currentStore);
    }
  }

  function onHostAppearanceClickOrChange(ev) {
    const t = ev && ev.target;
    if (t && t.closest && t.closest('.cvat-objects-appearance-content') && !t.closest('.cvat3dpro-sidebar-slot')) {
      window.setTimeout(scheduleRenderAll, 20);
    }
  }

  function onCanvasPointerActivity(ev) {
    if (!currentStore || getProjMode() === 'off') return;
    if (ev && ev.type === 'pointermove' && !(ev.buttons > 0)) return;
    const t = ev && ev.target;
    if (
      t &&
      t.closest &&
      t.closest('.cvat-canvas3d-perspective, .cvat-canvas3d-topview, .cvat-canvas3d-sideview, .cvat-canvas3d-frontview, .cvat-context-image-gallery-items')
    ) {
      scheduleRenderAll();
    }
  }

  function onSettingsOrModeChanged() {
    if (!currentStore) return;
    hoveredClientID = null;
    syncIfDirty(currentStore);
  }

  function onLivePreviewEvent(ev) {
    const d = ev && ev.detail;
    if (d && (d.mode === 'edit' || d.mode === 'draw') && Array.isArray(d.points) && d.points.length >= 9) {
      livePreviewState = { ...d, tsMs: Date.now() };
    } else {
      livePreviewState = null;
    }
    if (currentStore) {
      syncIfDirty(currentStore);
    }
  }

  function startProjection2D(store) {
    currentStore = store;
    loadCalibConfigFromStorage();
    window.addEventListener(B.SETTINGS_EVENT, onSettingsOrModeChanged);
    window.addEventListener('cvat:vf3d-proj-mode', onSettingsOrModeChanged);
    window.addEventListener('cvat:3d-live-preview', onLivePreviewEvent);
    window.addEventListener('cvat3dpro:storage-changed', onStorageChanged);
    window.addEventListener('resize', scheduleRenderAll);
    if (!boundAppearanceListener) {
      document.addEventListener('change', onHostAppearanceClickOrChange, true);
      boundAppearanceListener = true;
    }
    if (!boundLiveListeners) {
      document.addEventListener('pointermove', onCanvasPointerActivity, true);
      document.addEventListener('pointerup', onCanvasPointerActivity, true);
      document.addEventListener('wheel', onCanvasPointerActivity, { capture: true, passive: true });
      boundLiveListeners = true;
    }
    scheduleRenderAll();
  }

  function stopProjection2D() {
    currentStore = null;
    activeCalibSource = 'none';
    lastSyncSig = '';
    hoveredClientID = null;
    livePreviewState = null;
    activeCamKeysSnapshot = [];
    lastPromotedSig = '';
    latestCameraZones = null;
    inspectedCamKey = null;
    inspectedCamUntilMs = 0;
    hoveredCardCamKey = null;
    clearAllCameraHighlights();
    clearAllCameraZoneTags();
    window.removeEventListener(B.SETTINGS_EVENT, onSettingsOrModeChanged);
    window.removeEventListener('cvat:vf3d-proj-mode', onSettingsOrModeChanged);
    window.removeEventListener('cvat:3d-live-preview', onLivePreviewEvent);
    window.removeEventListener('cvat3dpro:storage-changed', onStorageChanged);
    window.removeEventListener('resize', scheduleRenderAll);
    if (boundAppearanceListener) {
      document.removeEventListener('change', onHostAppearanceClickOrChange, true);
      boundAppearanceListener = false;
    }
    if (boundLiveListeners) {
      document.removeEventListener('pointermove', onCanvasPointerActivity, true);
      document.removeEventListener('pointerup', onCanvasPointerActivity, true);
      document.removeEventListener('wheel', onCanvasPointerActivity, { capture: true });
      boundLiveListeners = false;
    }
    document.querySelectorAll('.cvat3dpro-proj-controls, .cvat3dpro-proj2d-canvas, .cvat3dpro-proj-btn').forEach((el) => el.remove());
  }

  window.__CVAT3DPRO_PROJ2D__ = {
    startProjection2D,
    stopProjection2D,
    scheduleRenderAll,
    renderAllNow,
    syncIfDirty,
    getCalibSource: () => activeCalibSource,
    // Number of draft / live boxes the overlay would paint right now (diagnostics & tests)
    getLiveDraftCount: () => {
      if (!currentStore) return 0;
      const rt = B.get3DRuntime(currentStore);
      if (!rt) return 0;
      return getCuboidsWithLivePreview(currentStore, rt.canvasInstance).filter((c) => c && c.isLive).length;
    },
    isUsingHostCalib: () => usingHostCalib && activeCalibSource === 'exact',
    getActiveCameraKeys: () => [...activeCamKeysSnapshot],
    getCameraGroundZones: () => latestCameraZones,
    getInspectedCameraKey,
    getProjMode,
    setProjMode,
    cycleProjMode,
    toggleProjMode,
    importCalibFiles,
    clearCalibStore,
    hasCalibLoaded,
    getCalibSummary,
  };
})();
