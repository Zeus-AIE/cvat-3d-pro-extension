/* CVAT Runtime Bridge (MAIN world)
 * Discovers React 18 Redux store, Canvas3d views, live Three.js cuboid transforms,
 * and relays storage / local calib HTTP requests via content.js.
 */
(() => {
  const M = window.__CVAT3DPRO_MATH__;
  if (!M) return;

  const SETTINGS_STORAGE_KEY = 'cvat_3d_appearance_v1';
  const SETTINGS_EVENT = 'cvat:3d-appearance-settings';
  const CALIB_MEM_KEY = 'cvat3dpro_calib_store';
  const CALIB_URL_DEFAULT = 'http://127.0.0.1:5055';

  let reqCounter = 1;
  const pendingReqs = new Map();
  let dedupHostEnabled = true;
  let hostFeatureCache = null;
  let hostFeatureCacheMs = 0;

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg) return;
    if (msg.__cvat3dpro === 'RES' && msg.id && pendingReqs.has(msg.id)) {
      const { resolve } = pendingReqs.get(msg.id);
      pendingReqs.delete(msg.id);
      resolve(msg);
    } else if (msg.__cvat3dpro === 'STORAGE_CHANGED') {
      if (msg.updated && 'cvat3dpro_dedup_host' in msg.updated) {
        dedupHostEnabled = msg.updated.cvat3dpro_dedup_host !== false;
        hostFeatureCache = null;
      }
      window.dispatchEvent(new CustomEvent('cvat3dpro:storage-changed', { detail: msg.updated || {} }));
    }
  });

  function sendBridgeRequest(kind, payload, timeoutMs = 15000) {
    return new Promise((resolve) => {
      const id = `c3p_${reqCounter++}_${Date.now()}`;
      const timer = setTimeout(() => {
        if (pendingReqs.has(id)) {
          pendingReqs.delete(id);
          resolve({ ok: false, error: 'Bridge timeout', payload: null });
        }
      }, timeoutMs);
      pendingReqs.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
      });
      window.postMessage({ __cvat3dpro: 'REQ', id, kind, payload }, '*');
    });
  }

  async function storageGet(keys) {
    const res = await sendBridgeRequest('storage_get', keys, 4000);
    return (res && res.ok && res.payload) || {};
  }

  async function storageSet(obj) {
    const res = await sendBridgeRequest('storage_set', obj, 4000);
    return Boolean(res && res.ok);
  }

  async function fetchLocalHttp(url, options = {}) {
    const res = await sendBridgeRequest('http', { url, ...options }, options.timeoutMs || 12000);
    return res && res.payload ? res.payload : { ok: false, status: 0, error: res && res.error ? res.error : 'Failed' };
  }

  function isCvatPage() {
    const host = (location.hostname || '').toLowerCase();
    if (host.includes('cvat')) return true;
    if (/\/(tasks|jobs|projects|models)\b/.test(location.pathname)) return true;
    if (/cvat/i.test(document.title || '')) return true;
    if (document.querySelector('#root .cvat-header, #root .cvat-logo-icon, #root .cvat-annotation-page, #root .cvat-canvas3d-perspective')) return true;
    return false;
  }

  function isCvatOnlineHost() {
    const host = (location.hostname || '').toLowerCase();
    if (!host) return false;
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '0.0.0.0' ||
      host.endsWith('.local')
    ) {
      return false;
    }
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) {
      return false;
    }
    return true;
  }

  function hasNativeCustom3DUI() {
    return Boolean(document.querySelector('.cvat-appearance-3d-controls'));
  }

  function detectHostAppearanceFeatures() {
    if (!dedupHostEnabled) {
      return {
        hasSelectedOnly: false,
        hasDistance: false,
        hasRangeRings: false,
        hasKeyboardNudge: false,
      };
    }
    const now = Date.now();
    if (hostFeatureCache && now - hostFeatureCacheMs < 500) {
      return hostFeatureCache;
    }
    const appBody = document.querySelector('.cvat-objects-appearance-content');
    if (!appBody) {
      const empty = {
        hasSelectedOnly: false,
        hasDistance: false,
        hasRangeRings: false,
        hasKeyboardNudge: false,
      };
      hostFeatureCache = empty;
      hostFeatureCacheMs = now;
      return empty;
    }
    const labels = [];
    appBody.querySelectorAll('.ant-checkbox-wrapper, label').forEach((el) => {
      if (el.closest('.cvat3dpro-sidebar-slot')) return;
      labels.push(el.textContent || '');
    });
    const parsed = M.classifyHostAppearanceLabels(labels);
    hostFeatureCache = parsed;
    hostFeatureCacheMs = now;
    return parsed;
  }

  function setDedupHostEnabled(val) {
    dedupHostEnabled = val !== false;
    hostFeatureCache = null;
  }

  function getShapesAppearanceConfig(store) {
    const fallback = {
      opacity: 40,
      selectedOpacity: 60,
      colorBy: 'Label',
      outlined: false,
      outlineColor: '#ffffff',
    };
    if (!store || typeof store.getState !== 'function') return fallback;
    try {
      const shapes = (store.getState().settings && store.getState().settings.shapes) || {};
      return {
        opacity: Number.isFinite(Number(shapes.opacity)) ? Number(shapes.opacity) : 40,
        selectedOpacity: Number.isFinite(Number(shapes.selectedOpacity)) ? Number(shapes.selectedOpacity) : 60,
        colorBy: String(shapes.colorBy || 'Label'),
        outlined: Boolean(shapes.outlined),
        outlineColor: String(shapes.outlineColor || '#ffffff'),
      };
    } catch {
      return fallback;
    }
  }

  function resolveCuboidBaseColor(stateObj, colorBy = 'Label') {
    if (!stateObj) return '#52c41a';
    const cb = String(colorBy || 'Label').toLowerCase();
    if (cb === 'instance') {
      return stateObj.color || '#52c41a';
    }
    if (cb === 'group') {
      return (stateObj.group && stateObj.group.color) || '#ffffff';
    }
    return (stateObj.label && stateObj.label.color) || stateObj.color || '#52c41a';
  }

  function getHostSelectedOnlyChecked() {
    const appBody = document.querySelector('.cvat-objects-appearance-content');
    if (!appBody) return false;
    const wrappers = appBody.querySelectorAll('.ant-checkbox-wrapper, label');
    for (const el of wrappers) {
      if (el.closest('.cvat3dpro-sidebar-slot')) continue;
      if (/project selected cuboid/i.test(el.textContent || '')) {
        const cb = el.querySelector('input[type="checkbox"]');
        if (cb) return Boolean(cb.checked);
      }
    }
    return false;
  }

  function getSettings() {
    try {
      const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      return raw ? M.sanitizeSettings(JSON.parse(raw)) : M.sanitizeSettings(null);
    } catch {
      return M.sanitizeSettings(null);
    }
  }

  function updateSettings(patch, opts = {}) {
    const next = M.sanitizeSettings({ ...getSettings(), ...(patch || {}) });
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota error
    }
    const detail = opts && opts.fromSlider ? { ...next, __fromSlider: true } : next;
    window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail }));
    return next;
  }

  function resetSettings() {
    return updateSettings({ ...M.DEFAULT_SETTINGS, rangeRingRadii: [...M.DEFAULT_SETTINGS.rangeRingRadii] });
  }

  // ---- React 18 Fiber & Redux Store Discovery ----

  let cachedStore = null;

  function looksLikeReduxStore(obj) {
    return (
      obj &&
      typeof obj === 'object' &&
      typeof obj.getState === 'function' &&
      typeof obj.dispatch === 'function' &&
      typeof obj.subscribe === 'function'
    );
  }

  function inspectFiberPropsFor(rootFiber, predicate) {
    if (!rootFiber) return null;
    const seen = new Set();
    const stack = [rootFiber];
    let steps = 0;
    while (stack.length && steps < 6000) {
      const node = stack.pop();
      steps++;
      if (!node || typeof node !== 'object' || seen.has(node)) continue;
      seen.add(node);

      const candidates = [node.memoizedProps, node.pendingProps, node.stateNode];
      for (const cand of candidates) {
        if (cand && typeof cand === 'object') {
          const hit = predicate(cand);
          if (hit) return hit;
        }
      }
      let ms = node.memoizedState;
      let mSteps = 0;
      while (ms && typeof ms === 'object' && mSteps < 20) {
        mSteps++;
        if (ms.memoizedState && typeof ms.memoizedState === 'object') {
          const hit = predicate(ms.memoizedState);
          if (hit) return hit;
        }
        ms = ms.next;
      }

      if (node.child) stack.push(node.child);
      if (node.sibling) stack.push(node.sibling);
    }
    return null;
  }

  function getRootFiber() {
    const candidates = [document.getElementById('root'), document.body, document.querySelector('.cvat-annotation-page')];
    for (const el of candidates) {
      if (!el) continue;
      for (const key of Object.keys(el)) {
        if (key.startsWith('__reactContainer$') || key.startsWith('__reactFiber$')) {
          return el[key];
        }
      }
    }
    return null;
  }

  function findReduxStore() {
    if (looksLikeReduxStore(cachedStore)) {
      try {
        const s = cachedStore.getState();
        if (s && s.annotation) return cachedStore;
      } catch {
        cachedStore = null;
      }
    }
    const rootFiber = getRootFiber();
    if (!rootFiber) return null;
    const found = inspectFiberPropsFor(rootFiber, (obj) => {
      if (looksLikeReduxStore(obj)) return obj;
      if (looksLikeReduxStore(obj.store)) return obj.store;
      if (obj.value && looksLikeReduxStore(obj.value.store)) return obj.value.store;
      return null;
    });
    if (found) cachedStore = found;
    return found;
  }

  function findPropFunctionOnPage(fnName) {
    const rootFiber = getRootFiber();
    if (!rootFiber) return null;
    return inspectFiberPropsFor(rootFiber, (obj) => (typeof obj[fnName] === 'function' ? obj[fnName] : null));
  }

  function get3DRuntime(store) {
    if (!store) return null;
    let state;
    try {
      state = store.getState();
    } catch {
      return null;
    }
    if (!state || !state.annotation) return null;
    const job = state.annotation.job && state.annotation.job.instance;
    if (!job || job.dimension !== '3d') return null;

    const frame = state.annotation.player && state.annotation.player.frame;
    const annotations = state.annotation.annotations;
    const canvas = state.annotation.canvas;
    const appearanceCollapsed = Boolean(state.annotation.appearanceCollapsed);
    const user = state.auth && state.auth.user;
    const annotator = (user && (user.username || user.email || user.firstName)) || '';
    const isSaving = Boolean(state.annotation.job && state.annotation.job.saving);

    return {
      state,
      job,
      frameNumber: frame ? Number(frame.number) : 0,
      frameFilename: (frame && frame.filename) || '',
      relatedFiles: frame ? Number(frame.relatedFiles || 0) : 0,
      states: (annotations && annotations.states) || [],
      activatedStateID: annotations ? annotations.activatedStateID : null,
      canvasInstance: canvas ? canvas.instance : null,
      appearanceCollapsed,
      annotator,
      isSaving,
    };
  }

  // ---- Duck-Typed Canvas3d Views & Drawn Objects Discovery ----

  function isViewLike(v) {
    return Boolean(v && typeof v === 'object' && v.scene && v.scene.isScene && v.camera && v.camera.isCamera);
  }

  function isViewsBag(obj) {
    return Boolean(obj && typeof obj === 'object' && isViewLike(obj.perspective));
  }

  function findCanvas3DViewsAndObjects(canvasInstance) {
    if (!canvasInstance || typeof canvasInstance !== 'object') return null;
    let views = null;
    let drawnObjects = null;
    let cube = null;
    let canvasViewObj = null;

    const scan = (obj, depth) => {
      if (!obj || typeof obj !== 'object' || depth > 3) return;
      if (!views && isViewsBag(obj)) {
        views = obj;
      }
      if (!views && isViewsBag(obj.views)) {
        views = obj.views;
        canvasViewObj = obj;
      }
      if (!drawnObjects && obj.drawnObjects && typeof obj.drawnObjects === 'object') {
        drawnObjects = obj.drawnObjects;
        if (!canvasViewObj) canvasViewObj = obj;
      }
      if (!cube && obj.cube && typeof obj.cube === 'object' && obj.cube.perspective) {
        cube = obj.cube;
      }
      if (views && drawnObjects) return;
      for (const k of Object.keys(obj)) {
        if (k === 'parent' || k === 'scene' || k === 'camera' || k === 'renderer') continue;
        const val = obj[k];
        if (val && typeof val === 'object' && !(val instanceof Element)) {
          scan(val, depth + 1);
          if (views && drawnObjects) return;
        }
      }
    };

    scan(canvasInstance, 0);
    if (!views) return null;
    return { views, drawnObjects, cube, canvasViewObj };
  }

  function findPointsObjectsInScene(scene) {
    const out = [];
    if (!scene || !Array.isArray(scene.children)) return out;
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (
        node.isPoints &&
        node.geometry &&
        node.name !== 'cvat3dpro_hl_inside' &&
        node.name !== 'cvat3dpro_hl_selected' &&
        node.name !== 'cuboidHighlightPoints' &&
        node.name !== 'selectedHighlightPoints'
      ) {
        out.push(node);
      }
      if (Array.isArray(node.children)) {
        for (const ch of node.children) walk(ch);
      }
    };
    walk(scene);
    return out;
  }

  function getCuboidsWithLiveTransforms(store, canvasInstance) {
    const rt = get3DRuntime(store);
    if (!rt) return [];
    const bag = findCanvas3DViewsAndObjects(canvasInstance || rt.canvasInstance);
    const drawn = (bag && bag.drawnObjects) || {};

    const out = [];
    for (const st of rt.states) {
      if (!st || st.shapeType !== 'cuboid' || st.hidden || st.outside) continue;
      let pts = st.points || [];
      const savedPts = pts;
      let movedLive = false;
      const rec = st.clientID !== null && st.clientID !== undefined ? drawn[String(st.clientID)] || drawn[st.clientID] : null;
      const perspMesh = rec && rec.cuboid && rec.cuboid.perspective;
      if (perspMesh && perspMesh.position && perspMesh.rotation && perspMesh.scale) {
        pts = [
          perspMesh.position.x,
          perspMesh.position.y,
          perspMesh.position.z,
          perspMesh.rotation.x,
          perspMesh.rotation.y,
          perspMesh.rotation.z,
          Math.abs(perspMesh.scale.x) || (pts[6] || 1),
          Math.abs(perspMesh.scale.y) || (pts[7] || 1),
          Math.abs(perspMesh.scale.z) || (pts[8] || 1),
          ...(pts.slice(9) || []),
        ];
        // The 3D mesh is ahead of the saved state while the user drags / rotates / resizes it: mark it "live"
        // so the 2D overlay paints it every frame even where the host's own 2D layer only shows saved states.
        if (savedPts && savedPts.length >= 9) {
          for (let k = 0; k < 9; k++) {
            if (Math.abs((Number(pts[k]) || 0) - (Number(savedPts[k]) || 0)) > 1e-3) {
              movedLive = true;
              break;
            }
          }
        }
      }
      if (pts.length < 9) continue;
      out.push({
        clientID: st.clientID ?? null,
        serverID: st.serverID ?? null,
        label: (st.label && st.label.name) || 'Object',
        color: (st.label && st.label.color) || '#52c41a',
        points: pts,
        occluded: Boolean(st.occluded),
        isActive: st.clientID !== null && st.clientID === rt.activatedStateID,
        isLive: movedLive,
        stateRef: st,
      });
    }

    // Active DRAW mode preview box if present
    if (bag && bag.cube && bag.cube.perspective && bag.cube.perspective.parent) {
      const m = bag.cube.perspective;
      if (m.visible !== false && m.scale) {
        out.push({
          clientID: null,
          label: 'New 3D',
          color: '#faad14',
          points: [
            m.position.x, m.position.y, m.position.z,
            m.rotation.x, m.rotation.y, m.rotation.z,
            Math.abs(m.scale.x), Math.abs(m.scale.y), Math.abs(m.scale.z),
          ],
          occluded: false,
          isActive: true,
          isLive: true,
          stateRef: null,
        });
      }
    }
    return out;
  }

  function previewCuboidPositionLive(store, clientID, nx, ny, nz) {
    const rt = get3DRuntime(store);
    if (!rt) return false;
    const bag = findCanvas3DViewsAndObjects(rt.canvasInstance);
    const drawn = bag && bag.drawnObjects;
    if (!drawn) return false;
    const rec = drawn[String(clientID)] || drawn[clientID];
    const cub = rec && rec.cuboid;
    if (!cub) return false;

    const views = bag.views || {};
    const pairs = [
      [cub.perspective, views.perspective],
      [cub.top, views.top],
      [cub.side, views.side],
      [cub.front, views.front],
    ];

    let oldX = nx;
    let oldY = ny;
    let oldZ = nz;
    for (const [mesh] of pairs) {
      if (mesh && mesh.position && Number.isFinite(mesh.position.x)) {
        oldX = mesh.position.x;
        oldY = mesh.position.y;
        oldZ = mesh.position.z;
        break;
      }
    }
    const dx = nx - oldX;
    const dy = ny - oldY;
    const dz = nz - oldZ;

    let updated = false;
    for (const [mesh] of pairs) {
      if (mesh && mesh.position) {
        mesh.position.x = nx;
        mesh.position.y = ny;
        mesh.position.z = nz;
        if (typeof mesh.updateMatrixWorld === 'function') mesh.updateMatrixWorld(true);
        updated = true;
      }
    }

    // Sync CVAT's 4 red resize corner dots & green rotation dot in Top/Side/Front without double-shifting
    let syncedByHost = false;
    const cvObj = bag.canvasViewObj;
    if (cvObj && typeof cvObj.updateResizeHelperPos === 'function') {
      try {
        cvObj.updateResizeHelperPos();
        if (typeof cvObj.updateRotationHelperPos === 'function') {
          cvObj.updateRotationHelperPos();
        }
        syncedByHost = true;
      } catch {
        syncedByHost = false;
      }
    }

    if (!syncedByHost && (updated || Math.abs(dx) > 0 || Math.abs(dy) > 0 || Math.abs(dz) > 0)) {
      const resizePositions = typeof cub.getResizeHelperPositions === 'function' ? cub.getResizeHelperPositions() : null;
      const orthoEntries = [
        ['top', cub.top, views.top],
        ['side', cub.side, views.side],
        ['front', cub.front, views.front],
      ];
      for (const [viewName, mesh, view] of orthoEntries) {
        const parent = (mesh && mesh.parent)
          || (view && view.scene && view.scene.children && view.scene.children[0]);
        if (!parent || !Array.isArray(parent.children)) continue;

        const resizeChildren = parent.children
          .filter((ch) => ch && ch !== mesh && typeof ch.name === 'string' && /resize/i.test(ch.name))
          .sort((a, b) => Number(a.name.split('_')[1] || 0) - Number(b.name.split('_')[1] || 0));

        if (resizePositions && resizeChildren.length === resizePositions.length) {
          for (let i = 0; i < resizeChildren.length; i++) {
            const p = resizePositions[i];
            if (resizeChildren[i].position && p) {
              if (typeof resizeChildren[i].position.copy === 'function') resizeChildren[i].position.copy(p);
              else {
                resizeChildren[i].position.x = p.x;
                resizeChildren[i].position.y = p.y;
                resizeChildren[i].position.z = p.z;
              }
              if (typeof resizeChildren[i].updateMatrixWorld === 'function') resizeChildren[i].updateMatrixWorld(true);
            }
          }
        } else {
          for (const ch of resizeChildren) {
            if (ch.position) {
              ch.position.x += dx;
              ch.position.y += dy;
              ch.position.z += dz;
              if (typeof ch.updateMatrixWorld === 'function') ch.updateMatrixWorld(true);
            }
          }
        }

        const rotChild = parent.children.find((ch) => ch && ch !== mesh && typeof ch.name === 'string' && /rotation/i.test(ch.name));
        if (rotChild && rotChild.position) {
          const rotPos = typeof cub.getRotationHelperPosition === 'function' ? cub.getRotationHelperPosition(viewName) : null;
          if (rotPos) {
            if (typeof rotChild.position.copy === 'function') rotChild.position.copy(rotPos);
            else {
              rotChild.position.x = rotPos.x;
              rotChild.position.y = rotPos.y;
              rotChild.position.z = rotPos.z;
            }
          } else {
            rotChild.position.x += dx;
            rotChild.position.y += dy;
            rotChild.position.z += dz;
          }
          if (typeof rotChild.updateMatrixWorld === 'function') rotChild.updateMatrixWorld(true);
        }

        if (resizeChildren.length === 0 && !rotChild) {
          for (const ch of parent.children) {
            if (ch && ch !== mesh && ch.isMesh && ch.position && ch.geometry && /sphere/i.test(ch.geometry.type || '')) {
              ch.position.x += dx;
              ch.position.y += dy;
              ch.position.z += dz;
              if (typeof ch.updateMatrixWorld === 'function') ch.updateMatrixWorld(true);
            }
          }
        }
      }
    }

    for (const [, view] of pairs) {
      if (view && view.renderer && view.scene && view.camera && typeof view.renderer.render === 'function') {
        try {
          view.renderer.render(view.scene, view.camera);
        } catch {
          // ignore render errors
        }
      }
    }
    return updated;
  }

  function normalizeCuboidPointsForState(stateObj, nextPoints) {
    const copied = Array.isArray(nextPoints) ? [...nextPoints] : [];
    const cur = stateObj && Array.isArray(stateObj.points) ? stateObj.points : null;
    if (cur && cur.length > copied.length) {
      copied.push(...cur.slice(copied.length));
    }
    if (stateObj && stateObj.shapeType === 'cuboid' && copied.length >= 9 && copied.length < 16) {
      while (copied.length < 16) copied.push(0);
    }
    return copied;
  }

  async function updateCuboidPoints(store, stateObj, nextPoints) {
    if (!store || !stateObj) return false;
    const copied = normalizeCuboidPointsForState(stateObj, nextPoints);

    // Path 1: Official CVAT Canvas3d event ('canvas.edited' -> Canvas3DWrapperComponent.onCanvasEditDone -> onUpdateAnnotations)
    try {
      const rt = get3DRuntime(store);
      const perspDom = rt && rt.canvasInstance && typeof rt.canvasInstance.html === 'function'
        ? rt.canvasInstance.html().perspective
        : null;
      if (perspDom && typeof perspDom.dispatchEvent === 'function') {
        stateObj.points = copied;
        perspDom.dispatchEvent(new CustomEvent('canvas.edited', {
          detail: { state: stateObj, points: copied },
        }));
        return true;
      }
    } catch {
      // fall through
    }

    // Path 2: React Fiber onUpdateAnnotations fallback
    stateObj.points = copied;
    const onUpdate = findPropFunctionOnPage('onUpdateAnnotations');
    if (typeof onUpdate === 'function') {
      onUpdate([stateObj]);
      return true;
    }

    // Path 3: Direct cvat-core save + Redux refresh fallback
    try {
      const saved = typeof stateObj.save === 'function' ? await stateObj.save() : stateObj;
      const rt = get3DRuntime(store);
      if (rt && rt.job) {
        const states = await rt.job.annotations.get(rt.frameNumber, false, []);
        const history = rt.job.actions ? await rt.job.actions.get() : null;
        store.dispatch({
          type: 'FETCH_ANNOTATIONS_SUCCESS',
          payload: { states, intervals: [], history },
        });
      }
      return Boolean(saved);
    } catch {
      return false;
    }
  }

  async function updateCuboidsPointsBatch(store, updates) {
    if (!store || !Array.isArray(updates) || !updates.length) return 0;
    if (updates.length === 1) {
      const ok = await updateCuboidPoints(store, updates[0].stateObj, updates[0].nextPoints);
      return ok ? 1 : 0;
    }

    const rt = get3DRuntime(store);
    let savedCount = 0;
    let usedSaveMethod = false;
    for (const item of updates) {
      if (!item || !item.stateObj || !Array.isArray(item.nextPoints)) continue;
      const copied = normalizeCuboidPointsForState(item.stateObj, item.nextPoints);
      item.stateObj.points = copied;
      if (typeof item.stateObj.save === 'function') {
        usedSaveMethod = true;
        try {
          await item.stateObj.save();
          savedCount++;
        } catch {
          // ignore individual save error
        }
      } else {
        const ok = await updateCuboidPoints(store, item.stateObj, copied);
        if (ok) savedCount++;
      }
    }

    if (usedSaveMethod && savedCount > 0 && rt && rt.job && rt.job.annotations) {
      try {
        const states = await rt.job.annotations.get(rt.frameNumber, false, []);
        const history = rt.job.actions ? await rt.job.actions.get() : null;
        store.dispatch({
          type: 'FETCH_ANNOTATIONS_SUCCESS',
          payload: { states, intervals: [], history },
        });
      } catch {
        // ignore refresh error
      }
    }
    return savedCount;
  }

  function activateCuboid(store, clientID) {
    if (!store) return;
    try {
      const rt = get3DRuntime(store);
      const perspDom = rt && rt.canvasInstance && typeof rt.canvasInstance.html === 'function'
        ? rt.canvasInstance.html().perspective
        : null;
      if (perspDom && typeof perspDom.dispatchEvent === 'function') {
        perspDom.dispatchEvent(new CustomEvent('canvas.selected', {
          detail: { clientID },
        }));
        return;
      }
    } catch {
      // fall through
    }
    store.dispatch({
      type: 'ACTIVATE_OBJECT',
      payload: {
        activatedStateID: clientID,
        activatedElementID: null,
        activatedAttributeID: null,
      },
    });
  }

  function focusCuboid(store, clientID) {
    if (!store || clientID === null || clientID === undefined) return false;
    activateCuboid(store, clientID);
    const rt = get3DRuntime(store);
    if (!rt || !rt.canvasInstance) return false;
    try {
      if (typeof rt.canvasInstance.focus === 'function') {
        rt.canvasInstance.focus(clientID);
        return true;
      }
      const bag = findCanvas3DViewsAndObjects(rt.canvasInstance);
      if (bag && bag.canvasViewObj && typeof bag.canvasViewObj.focusObjectByClientId === 'function') {
        bag.canvasViewObj.focusObjectByClientId(clientID);
        return true;
      }
    } catch {
      // ignore focus error
    }
    return false;
  }

  function getOpenCvatIssues(store) {
    const rt = get3DRuntime(store);
    const review = rt && rt.state && rt.state.review;
    if (!review) {
      return { frameOpen: [], allOpen: [], allTotal: 0 };
    }
    const allList = Array.isArray(review.issues) ? review.issues : [];
    const allOpen = allList.filter((iss) => iss && !iss.resolved);
    const hasFrameList = Array.isArray(review.frameIssues) && review.frameIssues.length > 0;
    const frameList = hasFrameList
      ? review.frameIssues.filter((iss) => iss && (iss.frame === undefined || Number(iss.frame) === rt.frameNumber))
      : allOpen.filter((iss) => Number(iss.frame) === rt.frameNumber);
    const frameOpen = frameList.filter((iss) => iss && !iss.resolved);
    return {
      frameOpen,
      allOpen,
      allTotal: allList.length,
    };
  }

  function changeFrame(store, targetFrame) {
    const num = Number(targetFrame);
    if (!Number.isInteger(num) || num < 0) return false;
    const onChangeFrame = findPropFunctionOnPage('onChangeFrame');
    if (typeof onChangeFrame === 'function') {
      try {
        onChangeFrame(num);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  async function resolveCvatIssue(store, issueObj) {
    if (!store || !issueObj) return false;
    const rt = get3DRuntime(store);
    const user = (rt && rt.state && rt.state.auth && rt.state.auth.user) || issueObj.owner || undefined;
    if (typeof issueObj.resolve === 'function') {
      try {
        await issueObj.resolve(user);
        store.dispatch({ type: 'RESOLVE_ISSUE_SUCCESS' });
        return true;
      } catch {
        if (user !== undefined) {
          try {
            await issueObj.resolve();
            store.dispatch({ type: 'RESOLVE_ISSUE_SUCCESS' });
            return true;
          } catch {
            // fall through to React Fiber handler fallback
          }
        }
      }
    }
    if (issueObj.id !== undefined && issueObj.id !== null) {
      const fn = findPropFunctionOnPage('resolveIssue') || findPropFunctionOnPage('onResolveIssue');
      if (typeof fn === 'function') {
        try {
          await fn(issueObj.id);
          store.dispatch({ type: 'RESOLVE_ISSUE_SUCCESS' });
          return true;
        } catch {
          return false;
        }
      }
    }
    return false;
  }

  async function deleteCuboidsByClientIDs(store, clientIDs) {
    if (!store || !Array.isArray(clientIDs) || !clientIDs.length) return 0;
    const rt = get3DRuntime(store);
    if (!rt) return 0;
    const idSet = new Set(clientIDs);
    const targets = rt.states.filter((s) => s && idSet.has(s.clientID) && !s.lock);
    if (!targets.length) return 0;

    let deleted = 0;
    for (const st of targets) {
      try {
        if (typeof st.delete === 'function') {
          await st.delete(rt.frameNumber, false);
          deleted++;
        }
      } catch {
        // ignore individual deletion errors
      }
    }

    try {
      if (rt.job && rt.job.annotations) {
        const states = await rt.job.annotations.get(rt.frameNumber, false, []);
        const history = rt.job.actions ? await rt.job.actions.get() : null;
        store.dispatch({
          type: 'FETCH_ANNOTATIONS_SUCCESS',
          payload: { states, intervals: [], history },
        });
      }
    } catch {
      // ignore refresh error
    }
    return deleted;
  }

  async function syncTrackDimensionsById(store, clientID, targetDims = null, opts = {}) {
    const rt = get3DRuntime(store);
    if (!rt || !rt.job || !rt.job.annotations) {
      return { ok: false, reason: 'no_job', clientID };
    }

    let seedState = rt.states.find((s) => s && s.clientID === clientID);
    if (!seedState && typeof rt.job.annotations.get === 'function') {
      try {
        const allTrackStates = await rt.job.annotations.get(rt.frameNumber, true, []);
        seedState = allTrackStates.find((s) => s && s.clientID === clientID);
      } catch {
        seedState = null;
      }
    }
    if (!seedState) return { ok: false, reason: 'not_found', clientID };
    if (seedState.shapeType !== 'cuboid') return { ok: false, reason: 'not_cuboid', clientID };
    if (seedState.lock) return { ok: false, reason: 'locked', clientID };
    if (seedState.objectType !== 'track') return { ok: false, reason: 'not_track', clientID };

    let dims = null;
    if (Array.isArray(targetDims) && targetDims.length >= 3) {
      dims = targetDims.slice(0, 3).map((v) => Math.abs(Number(v)));
    } else {
      const liveList = getCuboidsWithLiveTransforms(store, rt.canvasInstance);
      const liveMatch = liveList.find((c) => c && c.clientID === clientID);
      const pts = (liveMatch && liveMatch.points && liveMatch.points.length >= 9) ? liveMatch.points : seedState.points;
      if (pts && pts.length >= 9) {
        dims = [Math.abs(Number(pts[6])), Math.abs(Number(pts[7])), Math.abs(Number(pts[8]))];
      }
    }
    if (!dims || dims.some((v) => !Number.isFinite(v) || v <= 0.05)) {
      return { ok: false, reason: 'invalid_dims', clientID };
    }

    let curFrame = seedState.keyframes && Number.isInteger(seedState.keyframes.first)
      ? seedState.keyframes.first
      : rt.frameNumber;
    const visited = new Set();
    let totalKeyframes = 0;
    let updatedKeyframes = 0;

    while (Number.isInteger(curFrame) && !visited.has(curFrame) && visited.size < 10000) {
      visited.add(curFrame);
      const frameStates = await rt.job.annotations.get(curFrame, true, []);
      const kfState = frameStates.find((s) => s && s.clientID === clientID);
      if (!kfState) break;
      const nextFrame = kfState.keyframes && Number.isInteger(kfState.keyframes.next)
        ? kfState.keyframes.next
        : null;
      if (kfState.points && kfState.points.length >= 9) {
        totalKeyframes++;
        const res = M.computeTrackSizeSyncedPoints(kfState.points, dims, {
          preserveBottom: opts.preserveBottom !== false,
        });
        if (res.changed && typeof kfState.save === 'function') {
          kfState.points = res.points;
          await kfState.save();
          updatedKeyframes++;
        }
      }
      curFrame = nextFrame;
    }

    try {
      const refreshedStates = await rt.job.annotations.get(rt.frameNumber, false, []);
      const history = rt.job.actions ? await rt.job.actions.get() : null;
      store.dispatch({
        type: 'FETCH_ANNOTATIONS_SUCCESS',
        payload: { states: refreshedStates, intervals: [], history },
      });
    } catch {
      // ignore refresh error
    }

    return {
      ok: true,
      clientID,
      label: (seedState.label && seedState.label.name) || 'Object',
      dims,
      totalKeyframes,
      updatedKeyframes,
    };
  }

  /**
   * Make an existing TRACK visible on `targetFrame` (e.g. extend it back to frame 24 when it was started at 26,
   * or forward past its last keyframe). Uses CVAT's own ObjectState API, so the track keeps its ID, the change is
   * one Undo step and nothing is saved to the server until the user presses Save.
   * At a frame before the first keyframe cvat-core returns the track as `outside` with the first keyframe's
   * pose; turning `outside` off there creates a keyframe with that pose (CVAT interpolates the frames between).
   */
  async function extendTrackToFrame(store, clientID, targetFrame = null) {
    const rt = get3DRuntime(store);
    if (!rt || !rt.job || !rt.job.annotations || typeof rt.job.annotations.get !== 'function') {
      return { ok: false, reason: 'no_job', clientID };
    }
    const frame = Number.isInteger(targetFrame) ? targetFrame : rt.frameNumber;
    let st = null;
    try {
      const all = await rt.job.annotations.get(frame, true, []);
      st = all.find((s) => s && s.clientID === clientID) || null;
    } catch {
      st = null;
    }
    if (!st) return { ok: false, reason: 'not_found', clientID, frame };
    if (st.objectType !== 'track') return { ok: false, reason: 'not_track', clientID, frame };
    if (st.lock) return { ok: false, reason: 'locked', clientID, frame };
    if (!st.outside) return { ok: false, reason: 'already_visible', clientID, frame };

    const kf = st.keyframes || {};
    const direction = Number.isInteger(kf.first) && frame < kf.first ? 'back' : 'forward';
    st.outside = false;
    if ('keyframe' in st) st.keyframe = true;
    await st.save();

    try {
      const refreshedStates = await rt.job.annotations.get(rt.frameNumber, false, []);
      const history = rt.job.actions ? await rt.job.actions.get() : null;
      store.dispatch({
        type: 'FETCH_ANNOTATIONS_SUCCESS',
        payload: { states: refreshedStates, intervals: [], history },
      });
    } catch {
      // ignore refresh error
    }
    return {
      ok: true,
      clientID,
      frame,
      direction,
      fromFrame: Number.isInteger(kf.first) ? kf.first : null,
      label: (st.label && st.label.name) || 'Object',
    };
  }

  /** Tracks that exist in the job but are hidden (`outside`) on `frame` — candidates to extend to this frame. */
  async function listOutsideTracksAtFrame(store, frame = null) {
    const rt = get3DRuntime(store);
    if (!rt || !rt.job || !rt.job.annotations || typeof rt.job.annotations.get !== 'function') return [];
    const f = Number.isInteger(frame) ? frame : rt.frameNumber;
    try {
      const all = await rt.job.annotations.get(f, true, []);
      return all
        .filter((s) => s && s.objectType === 'track' && s.outside && s.shapeType === 'cuboid')
        .map((s) => ({
          clientID: s.clientID,
          label: (s.label && s.label.name) || 'Object',
          first: s.keyframes && Number.isInteger(s.keyframes.first) ? s.keyframes.first : null,
          last: s.keyframes && Number.isInteger(s.keyframes.last) ? s.keyframes.last : null,
        }));
    } catch {
      return [];
    }
  }

  /**
   * Non-blocking in-page dialog replacing window.confirm / prompt / alert (those freeze the whole CVAT tab).
   * Resolves: confirm → true/false, prompt (opts.input) → string | null, alert (opts.alertOnly) → true.
   * Keystrokes inside never reach CVAT / 3D Pro shortcuts.
   */
  let openDialogEl = null;
  function showDialog(opts = {}) {
    return new Promise((resolve) => {
      if (typeof document === 'undefined' || !document.body) {
        resolve(opts.input ? null : false);
        return;
      }
      if (openDialogEl) {
        try { openDialogEl.__cvat3dproClose(null); } catch { /* ignore */ }
      }
      const overlay = document.createElement('div');
      overlay.className = 'cvat3dpro-modal-overlay';
      const box = document.createElement('div');
      box.className = `cvat3dpro-modal${opts.danger ? ' is-danger' : ''}`;
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');

      const title = document.createElement('div');
      title.className = 'cvat3dpro-modal-title';
      title.textContent = opts.title || 'CVAT 3D Pro';
      const msg = document.createElement('div');
      msg.className = 'cvat3dpro-modal-msg';
      msg.textContent = opts.message || '';
      box.append(title, msg);

      let input = null;
      if (opts.input) {
        input = document.createElement('input');
        input.type = 'text';
        input.className = 'cvat3dpro-modal-input';
        input.value = opts.input.value || '';
        input.placeholder = opts.input.placeholder || '';
        box.appendChild(input);
      }

      const actions = document.createElement('div');
      actions.className = 'cvat3dpro-modal-actions';
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'cvat3dpro-modal-ok';
      okBtn.textContent = opts.confirmText || 'OK';
      if (!opts.alertOnly) {
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'cvat3dpro-modal-cancel';
        cancelBtn.textContent = opts.cancelText || 'Hủy';
        cancelBtn.addEventListener('click', () => close(input ? null : false));
        actions.appendChild(cancelBtn);
      }
      actions.appendChild(okBtn);
      box.appendChild(actions);
      overlay.appendChild(box);

      let done = false;
      function close(result) {
        if (done) return;
        done = true;
        overlay.remove();
        if (openDialogEl === overlay) openDialogEl = null;
        resolve(result);
      }
      overlay.__cvat3dproClose = close;
      okBtn.addEventListener('click', () => close(input ? input.value : true));
      overlay.addEventListener('mousedown', (ev) => {
        if (ev.target === overlay) close(input ? null : (opts.alertOnly ? true : false));
      });
      overlay.addEventListener('keydown', (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Escape') {
          ev.preventDefault();
          close(input ? null : (opts.alertOnly ? true : false));
        } else if (ev.key === 'Enter') {
          ev.preventDefault();
          close(input ? input.value : true);
        }
      });
      ['keyup', 'keypress'].forEach((t) => overlay.addEventListener(t, (ev) => ev.stopPropagation()));

      document.body.appendChild(overlay);
      openDialogEl = overlay;
      setTimeout(() => {
        try { (input || okBtn).focus(); if (input) input.select(); } catch { /* ignore */ }
      }, 0);
    });
  }

  window.__CVAT3DPRO_BRIDGE__ = {
    showDialog,
    SETTINGS_STORAGE_KEY,
    SETTINGS_EVENT,
    CALIB_MEM_KEY,
    CALIB_URL_DEFAULT,
    isCvatPage,
    isCvatOnlineHost,
    hasNativeCustom3DUI,
    detectHostAppearanceFeatures,
    setDedupHostEnabled,
    getShapesAppearanceConfig,
    resolveCuboidBaseColor,
    getHostSelectedOnlyChecked,
    getSettings,
    updateSettings,
    resetSettings,
    storageGet,
    storageSet,
    fetchLocalHttp,
    sendBridgeRequest,
    findReduxStore,
    get3DRuntime,
    findCanvas3DViewsAndObjects,
    findPointsObjectsInScene,
    getCuboidsWithLiveTransforms,
    previewCuboidPositionLive,
    updateCuboidPoints,
    updateCuboidsPointsBatch,
    activateCuboid,
    focusCuboid,
    getOpenCvatIssues,
    changeFrame,
    resolveCvatIssue,
    deleteCuboidsByClientIDs,
    syncTrackDimensionsById,
    extendTrackToFrame,
    listOutsideTracksAtFrame,
  };
})();
