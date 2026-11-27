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

  let storedCalib = null;
  const remoteCalibCache = new Map();
  const remoteInflight = new Map();
  const remoteFailUntilMap = new Map();
  let calibBridgeUrl = B.CALIB_URL_DEFAULT;
  const hitsByCanvas = new WeakMap();
  let rafSyncPending = false;
  let currentStore = null;
  let boundAppearanceListener = false;
  let boundLiveListeners = false;
  let lastActiveMode = '3d+2d';
  let activeCalibSource = 'none'; // 'exact' | 'auto360' | 'none'
  let calibVersion = 0;
  let lastSyncSig = '';
  let hoveredClientID = null;
  let livePreviewState = null;
  let activeCamKeysSnapshot = [];
  const isDisabledOnHost = () => typeof B.isCvatOnlineHost === 'function' && B.isCvatOnlineHost();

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

  function setProjMode(mode) {
    if (mode !== 'off' && MODE_ORDER.includes(mode)) {
      lastActiveMode = mode;
    }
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

  function toggleProjMode() {
    const cur = getProjMode();
    const next = cur === 'off' ? (lastActiveMode || '3d+2d') : 'off';
    setProjMode(next);
    return next;
  }

  async function loadCalibConfigFromStorage() {
    const data = await B.storageGet([B.CALIB_MEM_KEY, 'cvat3dpro_calib_url']);
    storedCalib = data[B.CALIB_MEM_KEY] || null;
    calibBridgeUrl = (data.cvat3dpro_calib_url || B.CALIB_URL_DEFAULT).replace(/\/+$/, '');
    calibVersion++;
    renderAllNow();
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
    return null;
  }

  function probeRemoteCalib(frameFilename) {
    if (!frameFilename || remoteCalibCache.has(frameFilename) || remoteInflight.has(frameFilename)) return;
    const failUntil = remoteFailUntilMap.get(frameFilename) || 0;
    if (Date.now() < failUntil) return;
    if (typeof B.fetchLocalHttp !== 'function') return;

    const url = `${calibBridgeUrl}/api/vf3d/calib?frame=${encodeURIComponent(frameFilename)}`;
    const p = B.fetchLocalHttp(url, { method: 'GET', timeoutMs: 2500 })
      .then((res) => {
        if (res && res.ok && res.data && res.data.cameras) {
          remoteCalibCache.set(frameFilename, res.data.cameras);
          remoteFailUntilMap.delete(frameFilename);
          calibVersion++;
          renderAllNow();
          window.dispatchEvent(new CustomEvent('cvat:vf3d-proj-mode', { detail: getProjMode() }));
          return res.data.cameras;
        }
        remoteFailUntilMap.set(frameFilename, Date.now() + REMOTE_FAIL_RETRY_MS);
        return null;
      })
      .catch(() => {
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
    if (header) {
      const k = M.extractCameraKey(header.textContent, camsMap);
      if (k) return k;
    }
    if (!isGallery) {
      const fallbackHdr = findCardHeaderEl(target, null);
      if (fallbackHdr && fallbackHdr !== header) {
        const k = M.extractCameraKey(fallbackHdr.textContent, camsMap);
        if (k) return k;
      }
    }
    for (const k of Object.keys(target)) {
      if (k.startsWith('__reactFiber$')) {
        let f = target[k];
        let depth = 0;
        while (f && depth < 12) {
          depth++;
          const txt = f.memoizedProps && (f.memoizedProps.title || f.memoizedProps.name || f.memoizedProps.children);
          if (typeof txt === 'string') {
            const ck = M.extractCameraKey(txt, camsMap);
            if (ck) return ck;
          }
          let ms = f.memoizedState;
          while (ms) {
            if (typeof ms.memoizedState === 'string') {
              const ck = M.extractCameraKey(ms.memoizedState, camsMap);
              if (ck) return ck;
            }
            ms = ms.next;
          }
          f = f.return;
        }
      }
    }
    return M.extractCameraKey(target.textContent, camsMap);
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

  function syncHeaderControlLabels(mode, calibSource = activeCalibSource) {
    const isActive = mode !== 'off';
    const baseLabel = MODE_LABELS[mode] || '3D+2D';
    const isAuto = calibSource === 'auto360' && isActive;
    document.querySelectorAll('.cvat3dpro-proj-controls').forEach((grp) => {
      grp.classList.toggle('is-auto', isAuto);
    });
    document.querySelectorAll('.cvat3dpro-proj-toggle').forEach((btn) => {
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
      btn.title = isActive
        ? (isAuto ? 'Tạm ẩn chiếu 3D→2D (Auto 360°)' : 'Tạm ẩn chiếu 3D→2D')
        : 'Hiện lại chiếu 3D→2D';
    });
    document.querySelectorAll('.cvat3dpro-proj-btn').forEach((btn) => {
      btn.classList.toggle('active', isActive);
      btn.textContent = isAuto ? `360·${baseLabel}` : baseLabel;
      btn.title = isAuto
        ? 'Đang dùng Auto 360° ước lượng tức thì (dùng ◀/▶ để xoay riêng camera này hoặc nạp calib.json)'
        : 'Đổi chế độ chiếu 3D → 2D (3D+2D / 3D / 2D / OFF)';
    });
  }

  function nudgeCameraAutoYaw(camKey, deltaDeg) {
    if (!camKey || typeof B.updateSettings !== 'function') return;
    const s = B.getSettings();
    const curMap = s.auto360CamOffsets && typeof s.auto360CamOffsets === 'object' ? { ...s.auto360CamOffsets } : {};
    const prev = curMap[camKey] && typeof curMap[camKey] === 'object' ? { ...curMap[camKey] } : {};
    const nextYaw = M.normalizeYawDeg((Number(prev.yaw) || 0) + deltaDeg);
    if (Math.abs(nextYaw) < 0.05 && prev.pitch === undefined && prev.fov === undefined) {
      delete curMap[camKey];
    } else {
      curMap[camKey] = { ...prev, yaw: nextYaw };
    }
    B.updateSettings({ auto360CamOffsets: curMap }, { fromSlider: true });
    if (window.__CVAT3DPRO_SMART__ && typeof window.__CVAT3DPRO_SMART__.notifyToast === 'function') {
      window.__CVAT3DPRO_SMART__.notifyToast(
        `◎ ${camKey}: bù góc Yaw ${nextYaw > 0 ? '+' : ''}${nextYaw}°`,
        'info',
        2000,
      );
    }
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
      card.dataset.cvat3dproCamKey = camKey;
    }

    if (!isGallery && !origCanvas.dataset.cvat3dproClickBound) {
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
      origCanvas.addEventListener('dblclick', (e) => {
        if (!currentStore || getProjMode() === 'off') return;
        const hits = hitsByCanvas.get(overlay);
        if (!hits || !hits.length) return;
        const hitID = M.hitTestProjectedBoxes(origCanvas, e.clientX, e.clientY, hits);
        if (hitID !== null) {
          B.activateCuboid(currentStore, hitID);
          const rt = B.get3DRuntime(currentStore);
          const bag = rt && B.findCanvas3DViewsAndObjects(rt.canvasInstance);
          if (bag && bag.canvasViewObj && typeof bag.canvasViewObj.focusObjectByClientId === 'function') {
            try { bag.canvasViewObj.focusObjectByClientId(hitID); } catch { /* ignore */ }
          }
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
      const hasHostProjOverlay = Boolean(
        card.querySelector('canvas.cvat-cuboid-projection-overlay')
        || card.querySelector('.cvat-context-image-proj-controls'),
      );
      if (header && !hasHostProjOverlay && !header.querySelector('.cvat3dpro-proj-controls') && !header.querySelector('.cvat3dpro-proj-btn')) {
        const group = document.createElement('div');
        group.className = 'cvat3dpro-proj-controls';

        const nudgeLeftBtn = document.createElement('button');
        nudgeLeftBtn.type = 'button';
        nudgeLeftBtn.className = 'cvat3dpro-proj-nudge';
        nudgeLeftBtn.textContent = '◀';
        nudgeLeftBtn.title = 'Xoay camera Auto 360° sang trái -15° (Shift+Click: -3°)';
        nudgeLeftBtn.setAttribute('aria-label', 'Xoay camera Auto 360 sang trái');
        nudgeLeftBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const ck = (card.dataset && card.dataset.cvat3dproCamKey) || camKey;
          nudgeCameraAutoYaw(ck, ev.shiftKey ? -3 : -15);
        });

        const nudgeRightBtn = document.createElement('button');
        nudgeRightBtn.type = 'button';
        nudgeRightBtn.className = 'cvat3dpro-proj-nudge';
        nudgeRightBtn.textContent = '▶';
        nudgeRightBtn.title = 'Xoay camera Auto 360° sang phải +15° (Shift+Click: +3°)';
        nudgeRightBtn.setAttribute('aria-label', 'Xoay camera Auto 360 sang phải');
        nudgeRightBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const ck = (card.dataset && card.dataset.cvat3dproCamKey) || camKey;
          nudgeCameraAutoYaw(ck, ev.shiftKey ? 3 : 15);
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

        group.append(nudgeLeftBtn, nudgeRightBtn, toggleBtn, modeBtn);
        header.appendChild(group);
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
    if (!origCanvas || origCanvas.width <= 0 || origCanvas.height <= 0) return null;
    return origCanvas;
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

  function discoverRigCameraKeys(card, exactCamsMap) {
    if (!card) return null;
    for (const k of Object.keys(card)) {
      if (!k.startsWith('__reactFiber$')) continue;
      let f = card[k];
      let depth = 0;
      while (f && depth < 10) {
        depth++;
        let ms = f.memoizedState;
        let step = 0;
        while (ms && step < 12) {
          step++;
          const val = ms.memoizedState;
          if (val && typeof val === 'object' && !Array.isArray(val)) {
            const keys = Object.keys(val);
            if (keys.length >= 2 && keys.length <= 32) {
              const first = val[keys[0]];
              if (first && typeof first === 'object' && typeof first.width === 'number' && typeof first.height === 'number') {
                return keys.map((name, idx) => M.extractCameraKey(name, exactCamsMap) || `cam${String(idx + 1).padStart(2, '0')}`);
              }
            }
          }
          ms = ms.next;
        }
        f = f.return;
      }
    }
    return null;
  }

  function getCuboidsWithLivePreview(store, canvasInstance) {
    const cuboids = B.getCuboidsWithLiveTransforms(store, canvasInstance);
    if (!livePreviewState || !Array.isArray(livePreviewState.points) || livePreviewState.points.length < 9) {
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

  function renderAllNow() {
    if (isDisabledOnHost()) {
      stopProjection2D();
      return;
    }
    if (!currentStore) return;
    const rt = B.get3DRuntime(currentStore);
    if (!rt) return;

    const exactCamsMap = resolveFrameCalibSync(rt.frameFilename);
    if (!exactCamsMap) {
      probeRemoteCalib(rt.frameFilename);
    }

    const settings = B.getSettings();
    const allowAuto360 = settings.auto360Fallback !== false;
    const camOffsets = settings.auto360CamOffsets && typeof settings.auto360CamOffsets === 'object'
      ? settings.auto360CamOffsets
      : {};
    const host = B.detectHostAppearanceFeatures();
    const selectedOnly = host.hasSelectedOnly
      ? B.getHostSelectedOnlyChecked()
      : Boolean(settings.projectSelectedOnly);

    const mode = getProjMode();
    let cuboids = getCuboidsWithLivePreview(currentStore, rt.canvasInstance);
    if (selectedOnly) {
      cuboids = cuboids.filter((c) => c.isActive || c.isLive);
    }

    let usedExact = false;
    let usedAuto360 = false;
    const seenCardKeys = [];

    const renderCards = (nodes, isGallery) => {
      const nodeArr = Array.from(nodes || []);
      const cardKeys = nodeArr.map((card, idx) => (
        detectCamKeyForCard(card, exactCamsMap, isGallery) || `cam${String(idx + 1).padStart(2, '0')}`
      ));
      const discoveredRig = new Set();
      for (let i = 0; i < nodeArr.length; i++) {
        const rk = discoverRigCameraKeys(nodeArr[i], exactCamsMap);
        if (Array.isArray(rk)) {
          for (const k of rk) {
            if (k) discoveredRig.add(k);
          }
        }
        if (cardKeys[i]) discoveredRig.add(cardKeys[i]);
      }
      const allRigKeys = Array.from(discoveredRig);

      nodeArr.forEach((card, idx) => {
        const origCanvas = findOrigContextCanvas(card);
        if (!origCanvas) return;

        const hasHostProj = cardHasHostProjectionOverlay(card);
        const camKey = cardKeys[idx];
        if (!isGallery && camKey && !seenCardKeys.includes(camKey)) {
          seenCardKeys.push(camKey);
        }
        let camCal = exactCamsMap && camKey ? exactCamsMap[camKey] : null;
        if (camCal) {
          usedExact = true;
        } else if (!exactCamsMap && mode !== 'off' && allowAuto360 && !hasHostProj) {
          const totalCams = Math.max(nodeArr.length, allRigKeys.length, Number(rt.relatedFiles) || 0);
          const rigList = allRigKeys.length > 1 ? allRigKeys : cardKeys;
          const spec = M.inferAuto360CameraSpec(camKey, idx, totalCams, rigList, rt.frameFilename);
          const perCam = camOffsets[camKey] || {};
          const globalYawOff = Number(settings.auto360YawOffsetDeg) || 0;
          const finalAz = M.normalizeYawDeg(spec.azimuthDeg + globalYawOff + (Number(perCam.yaw) || 0));
          const fovDelta = (Number(settings.auto360FovDeg) || 90) - 90;
          const perCamFovDelta = Number(perCam.fov) ? Number(perCam.fov) - 90 : 0;
          const finalFov = Math.max(35, Math.min(145, spec.fovDeg + fovDelta + perCamFovDelta));
          const finalPitch = spec.pitchDeg + (Number(settings.auto360PitchDeg) || 0) + (Number(perCam.pitch) || 0);
          camCal = M.buildAuto360CameraCalib(
            origCanvas.width,
            origCanvas.height,
            finalAz,
            finalFov,
            finalPitch,
            {
              rollDeg: spec.rollDeg,
              pos: spec.pos,
              dist: spec.dist,
              cxRatio: spec.cxRatio,
              cyRatio: spec.cyRatio,
              globalYawOffsetDeg: globalYawOff,
            },
          );
          usedAuto360 = true;
        }

        if (mode === 'off' || !camCal) {
          const clearControls = !exactCamsMap && (!allowAuto360 || hasHostProj);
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
            hoveredClientID,
            displayWidth: rectW,
          },
        );
        hitsByCanvas.set(overlay, hits);
      });
    };

    renderCards(document.querySelectorAll('.cvat-context-image-wrapper'), false);
    renderCards(document.querySelectorAll('.cvat-context-image-gallery-item'), true);
    activeCamKeysSnapshot = seenCardKeys;
    activeCalibSource = usedExact ? 'exact' : (usedAuto360 ? 'auto360' : 'none');
    if (activeCalibSource !== 'none') {
      syncHeaderControlLabels(mode, activeCalibSource);
    }
  }

  function renderAll() {
    rafSyncPending = false;
    renderAllNow();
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
          canvasSig += `${camKey}@${oc.width}x${oc.height}[${rSig}]:${cardHasHostProjectionOverlay(card) ? 1 : 0}:${ov ? 1 : 0},`;
        }
      });
    };
    appendCanvasSig(wrappers, false);
    appendCanvasSig(gallery, true);

    const camOffsetsSig = settings.auto360CamOffsets ? JSON.stringify(settings.auto360CamOffsets) : '';
    return `${rt.frameFilename || ''}|${rt.relatedFiles || 0}|${rt.activatedStateID}|${hoveredClientID}|${mode}|${calibVersion}|${settings.auto360Fallback !== false ? 1 : 0}|${settings.auto360FovDeg}|${settings.auto360YawOffsetDeg}|${settings.auto360PitchDeg}|${camOffsetsSig}|${selectedOnly ? 1 : 0}|${settings.showDistanceToEgo ? 1 : 0}|${settings.highlightOutOfRangeM}|${canvasSig}|${boxSig}`;
  }

  function syncIfDirty(store) {
    if (isDisabledOnHost()) return false;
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
    if (isDisabledOnHost()) {
      document.querySelectorAll('.cvat3dpro-proj-controls, .cvat3dpro-proj2d-canvas, .cvat3dpro-proj-btn').forEach((el) => el.remove());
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
    calibVersion++;
    await B.storageSet({ [B.CALIB_MEM_KEY]: nextStore });
    renderAllNow();
    return getCalibSummary();
  }

  async function clearCalibStore() {
    storedCalib = null;
    remoteCalibCache.clear();
    remoteFailUntilMap.clear();
    calibVersion++;
    await B.storageSet({ [B.CALIB_MEM_KEY]: null });
    renderAllNow();
  }

  function onStorageChanged(ev) {
    const updated = (ev && ev.detail) || {};
    if (B.CALIB_MEM_KEY in updated) {
      storedCalib = updated[B.CALIB_MEM_KEY] || null;
      calibVersion++;
      renderAllNow();
    }
    if ('cvat3dpro_calib_url' in updated) {
      calibBridgeUrl = (updated.cvat3dpro_calib_url || B.CALIB_URL_DEFAULT).replace(/\/+$/, '');
      remoteCalibCache.clear();
      remoteFailUntilMap.clear();
      calibVersion++;
      renderAllNow();
    }
  }

  function onHostAppearanceClickOrChange(ev) {
    const t = ev && ev.target;
    if (t && t.closest && t.closest('.cvat-objects-appearance-content') && !t.closest('.cvat3dpro-sidebar-slot')) {
      window.setTimeout(scheduleRenderAll, 20);
    }
  }

  function onCanvasPointerActivity(ev) {
    if (!currentStore || isDisabledOnHost() || getProjMode() === 'off') return;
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
    if (!currentStore || isDisabledOnHost()) return;
    syncIfDirty(currentStore);
  }

  function onLivePreviewEvent(ev) {
    const d = ev && ev.detail;
    if (d && (d.mode === 'edit' || d.mode === 'draw') && Array.isArray(d.points) && d.points.length >= 9) {
      livePreviewState = d;
    } else {
      livePreviewState = null;
    }
    if (currentStore && !isDisabledOnHost()) {
      syncIfDirty(currentStore);
    }
  }

  function startProjection2D(store) {
    if (isDisabledOnHost()) {
      stopProjection2D();
      return;
    }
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
    getActiveCameraKeys: () => [...activeCamKeysSnapshot],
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
