/* 3D -> 2D Camera Context Image Projection Overlay Module (MAIN world)
 * - Exact 0px bounding alignment over origCanvas via offsetLeft/offsetTop/offsetWidth/offsetHeight
 * - Syncs Selected 2D with CVAT host's 'Project selected cuboid only' checkbox when present
 * - Supports offline uploaded calib.json OR optional http://127.0.0.1:5055/api/vf3d/calib
 * - Click-to-select 3D cuboid from 2D camera view
 */
(() => {
  const M = window.__CVAT3DPRO_MATH__;
  const B = window.__CVAT3DPRO_BRIDGE__;
  if (!M || !B) return;

  const PROJ_MODE_KEY = 'vf3d_projection_mode';
  const MODE_LABELS = { '3d+2d': '3D+2D', '3d': '3D', '2d': '2D', off: 'OFF' };
  const MODE_ORDER = ['3d+2d', '3d', '2d', 'off'];

  let storedCalib = null;
  const remoteCalibCache = new Map();
  const remoteInflight = new Map();
  let calibBridgeUrl = B.CALIB_URL_DEFAULT;
  const hitsByCanvas = new WeakMap();
  let rafSyncPending = false;
  let currentStore = null;
  let boundAppearanceListener = false;
  const isDisabledOnHost = () => typeof B.isCvatOnlineHost === 'function' && B.isCvatOnlineHost();

  function getProjMode() {
    try {
      const m = window.localStorage.getItem(PROJ_MODE_KEY);
      if (MODE_ORDER.includes(m)) return m;
    } catch {
      // ignore
    }
    return '3d+2d';
  }

  function setProjMode(mode) {
    try {
      window.localStorage.setItem(PROJ_MODE_KEY, mode);
    } catch {
      // ignore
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

  async function loadCalibConfigFromStorage() {
    const data = await B.storageGet([B.CALIB_MEM_KEY, 'cvat3dpro_calib_url']);
    storedCalib = data[B.CALIB_MEM_KEY] || null;
    calibBridgeUrl = (data.cvat3dpro_calib_url || B.CALIB_URL_DEFAULT).replace(/\/+$/, '');
    scheduleRenderAll();
  }

  function parseSeqFromFrameName(frameFilename) {
    const m = String(frameFilename || '').match(/(?:s|sequence_?)(\d{1,2})/i);
    return m ? String(Number(m[1])) : null;
  }

  async function resolveFrameCalib(frameFilename) {
    if (storedCalib) {
      const seq = parseSeqFromFrameName(frameFilename);
      if (seq && storedCalib.bySeq && storedCalib.bySeq[seq]) {
        return storedCalib.bySeq[seq];
      }
      if (storedCalib.defaultCameras) {
        return storedCalib.defaultCameras;
      }
    }
    if (!frameFilename) return null;
    if (remoteCalibCache.has(frameFilename)) {
      return remoteCalibCache.get(frameFilename);
    }
    if (remoteInflight.has(frameFilename)) {
      return remoteInflight.get(frameFilename);
    }
    const url = `${calibBridgeUrl}/api/vf3d/calib?frame=${encodeURIComponent(frameFilename)}`;
    const p = B.fetchLocalHttp(url, { method: 'GET', timeoutMs: 2500 })
      .then((res) => {
        if (res && res.ok && res.data && res.data.cameras) {
          remoteCalibCache.set(frameFilename, res.data.cameras);
          return res.data.cameras;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => remoteInflight.delete(frameFilename));
    remoteInflight.set(frameFilename, p);
    return p;
  }

  function detectCamKeyForWrapper(wrapper) {
    const card = wrapper.closest('.cvat-context-image-wrapper') || wrapper;
    const header = card.querySelector('.cvat-context-image-header, [class*="header"], .ant-typography');
    if (header) {
      const k = M.extractCameraKey(header.textContent);
      if (k) return k;
    }
    for (const k of Object.keys(card)) {
      if (k.startsWith('__reactFiber$')) {
        let f = card[k];
        let depth = 0;
        while (f && depth < 12) {
          depth++;
          const txt = f.memoizedProps && (f.memoizedProps.title || f.memoizedProps.children);
          if (typeof txt === 'string') {
            const ck = M.extractCameraKey(txt);
            if (ck) return ck;
          }
          let ms = f.memoizedState;
          while (ms) {
            if (typeof ms.memoizedState === 'string') {
              const ck = M.extractCameraKey(ms.memoizedState);
              if (ck) return ck;
            }
            ms = ms.next;
          }
          f = f.return;
        }
      }
    }
    return M.extractCameraKey(card.textContent);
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
    if (overlay.width !== origCanvas.width || overlay.height !== origCanvas.height) {
      overlay.width = origCanvas.width;
      overlay.height = origCanvas.height;
    }
  }

  function ensureOverlayForContextCanvas(origCanvas, wrapper) {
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

    if (!origCanvas.dataset.cvat3dproClickBound) {
      origCanvas.dataset.cvat3dproClickBound = '1';
      origCanvas.addEventListener('click', (e) => {
        if (!currentStore || getProjMode() === 'off') return;
        const hits = hitsByCanvas.get(overlay);
        if (!hits || !hits.length) return;
        const hitID = M.hitTestProjectedBoxes(origCanvas, e.clientX, e.clientY, hits);
        if (hitID !== null) {
          B.activateCuboid(currentStore, hitID);
        }
      });
    }

    const card = wrapper.closest('.cvat-context-image-wrapper') || wrapper;
    const header = card.querySelector('.cvat-context-image-header');
    const hasHostProjOverlay = Boolean(card.querySelector('canvas.cvat-cuboid-projection-overlay'));
    if (header && !hasHostProjOverlay && !header.querySelector('.cvat3dpro-proj-btn')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cvat3dpro-proj-btn';
      btn.title = 'Đổi chế độ chiếu 3D → 2D (3D+2D / 3D / 2D / OFF)';
      btn.textContent = MODE_LABELS[getProjMode()];
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const next = cycleProjMode();
        document.querySelectorAll('.cvat3dpro-proj-btn').forEach((b) => {
          b.textContent = MODE_LABELS[next];
        });
      });
      header.appendChild(btn);
    }

    return overlay;
  }

  async function renderAll() {
    rafSyncPending = false;
    if (isDisabledOnHost()) {
      stopProjection2D();
      return;
    }
    if (!currentStore) return;
    const rt = B.get3DRuntime(currentStore);
    if (!rt) return;

    const camsMap = await resolveFrameCalib(rt.frameFilename);
    const settings = B.getSettings();
    const host = B.detectHostAppearanceFeatures();
    const selectedOnly = host.hasSelectedOnly
      ? B.getHostSelectedOnlyChecked()
      : Boolean(settings.projectSelectedOnly);

    const mode = getProjMode();
    let cuboids = B.getCuboidsWithLiveTransforms(currentStore, rt.canvasInstance);
    if (selectedOnly) {
      cuboids = cuboids.filter((c) => c.isActive || c.isLive);
    }

    const wrappers = document.querySelectorAll('.cvat-context-image-wrapper');
    wrappers.forEach((card) => {
      let origCanvas = null;
      try {
        origCanvas = card.querySelector(':scope > canvas:not(.cvat3dpro-proj2d-canvas):not(.cvat-cuboid-projection-overlay)');
      } catch {
        origCanvas = null;
      }
      if (!origCanvas) {
        origCanvas = card.querySelector('canvas:not(.cvat3dpro-proj2d-canvas):not(.cvat-cuboid-projection-overlay)');
      }
      if (!origCanvas || origCanvas.width <= 0 || origCanvas.height <= 0) return;

      const camKey = detectCamKeyForWrapper(card);
      const camCal = camsMap && camKey ? camsMap[camKey] : null;
      if (!camsMap || mode === 'off' || !camCal) {
        card.querySelectorAll('canvas.cvat3dpro-proj2d-canvas').forEach((el) => {
          hitsByCanvas.delete(el);
          el.remove();
        });
        if (!camsMap) {
          card.querySelectorAll('.cvat3dpro-proj-btn').forEach((el) => el.remove());
        }
        return;
      }

      const canvasHost = origCanvas.parentElement || card;
      const overlay = ensureOverlayForContextCanvas(origCanvas, canvasHost);

      const btn = card.querySelector('.cvat3dpro-proj-btn');
      if (btn) btn.textContent = MODE_LABELS[mode];

      const ctx = overlay.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, overlay.width, overlay.height);

      const compact = overlay.getBoundingClientRect().width < 520;
      const hits = M.drawProjectedCuboidsOnCanvas(
        ctx,
        overlay.width,
        overlay.height,
        camCal,
        cuboids,
        mode,
        compact,
        {
          showDistanceToEgo: host.hasDistance ? true : settings.showDistanceToEgo,
          highlightOutOfRangeM: settings.highlightOutOfRangeM,
        },
      );
      hitsByCanvas.set(overlay, hits);
    });
  }

  function scheduleRenderAll() {
    if (isDisabledOnHost()) {
      document.querySelectorAll('.cvat3dpro-proj2d-canvas, .cvat3dpro-proj-btn').forEach((el) => el.remove());
      return;
    }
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
    await B.storageSet({ [B.CALIB_MEM_KEY]: nextStore });
    scheduleRenderAll();
    return getCalibSummary();
  }

  async function clearCalibStore() {
    storedCalib = null;
    remoteCalibCache.clear();
    await B.storageSet({ [B.CALIB_MEM_KEY]: null });
    scheduleRenderAll();
  }

  function onStorageChanged(ev) {
    const updated = (ev && ev.detail) || {};
    if (B.CALIB_MEM_KEY in updated) {
      storedCalib = updated[B.CALIB_MEM_KEY] || null;
      scheduleRenderAll();
    }
    if ('cvat3dpro_calib_url' in updated) {
      calibBridgeUrl = (updated.cvat3dpro_calib_url || B.CALIB_URL_DEFAULT).replace(/\/+$/, '');
      remoteCalibCache.clear();
      scheduleRenderAll();
    }
  }

  function onHostAppearanceClickOrChange(ev) {
    const t = ev && ev.target;
    if (t && t.closest && t.closest('.cvat-objects-appearance-content') && !t.closest('.cvat3dpro-sidebar-slot')) {
      window.setTimeout(scheduleRenderAll, 20);
    }
  }

  function startProjection2D(store) {
    if (isDisabledOnHost()) {
      stopProjection2D();
      return;
    }
    currentStore = store;
    loadCalibConfigFromStorage();
    window.addEventListener(B.SETTINGS_EVENT, scheduleRenderAll);
    window.addEventListener('cvat:vf3d-proj-mode', scheduleRenderAll);
    window.addEventListener('cvat3dpro:storage-changed', onStorageChanged);
    if (!boundAppearanceListener) {
      document.addEventListener('change', onHostAppearanceClickOrChange, true);
      boundAppearanceListener = true;
    }
    scheduleRenderAll();
  }

  function stopProjection2D() {
    currentStore = null;
    window.removeEventListener(B.SETTINGS_EVENT, scheduleRenderAll);
    window.removeEventListener('cvat:vf3d-proj-mode', scheduleRenderAll);
    window.removeEventListener('cvat3dpro:storage-changed', onStorageChanged);
    if (boundAppearanceListener) {
      document.removeEventListener('change', onHostAppearanceClickOrChange, true);
      boundAppearanceListener = false;
    }
    document.querySelectorAll('.cvat3dpro-proj2d-canvas, .cvat3dpro-proj-btn').forEach((el) => el.remove());
  }

  window.__CVAT3DPRO_PROJ2D__ = {
    startProjection2D,
    stopProjection2D,
    scheduleRenderAll,
    getProjMode,
    setProjMode,
    cycleProjMode,
    importCalibFiles,
    clearCalibStore,
    hasCalibLoaded,
    getCalibSummary,
  };
})();
