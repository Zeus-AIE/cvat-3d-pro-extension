/* Ortho Axis-Locked Gizmo (X / Y / Z) integrated onto CVAT Top, Side & Front Views (MAIN world)
 * - Prevents accidental cross-axis mouse drift by locking drag to local cuboid X, Y, or Z
 * - Hold Shift for 5x ultra-fine precision; Z handle magnetically snaps onto fake ground (Alt to bypass)
 * - Double-click Z handle to snap cuboid bottom flush onto fake ground surface
 * - Stops pointer/mouse propagation ONLY on the 20px handle pills so CVAT corners/rotator/zoom work normally
 */
(() => {
  const M = window.__CVAT3DPRO_MATH__;
  const B = window.__CVAT3DPRO_BRIDGE__;
  if (!M || !B) return;

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const VIEW_CONFIGS = [
    { key: 'top', selector: '.cvat-canvas3d-topview' },
    { key: 'side', selector: '.cvat-canvas3d-sideview' },
    { key: 'front', selector: '.cvat-canvas3d-frontview' },
  ];
  const AXIS_COLORS = {
    x: '#ef4444',
    y: '#22c55e',
    z: '#38bdf8',
  };
  const AXIS_NAMES = {
    x: 'Trục X (Dọc xe)',
    y: 'Trục Y (Ngang xe)',
    z: 'Trục Z (Độ cao)',
  };

  let activeStore = null;
  let rafId = null;
  let dragState = null;
  let escBound = false;
  const layerMap = new Map();

  function createSvgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    return el;
  }

  function makeViewLayer(viewKey) {
    const root = document.createElement('div');
    root.className = `cvat3dpro-gizmo-layer cvat3dpro-gizmo-${viewKey}`;
    root.style.display = 'none';

    const svg = createSvgEl('svg', { class: 'cvat3dpro-gizmo-svg', 'aria-hidden': 'true' });
    const rail = createSvgEl('line', { class: 'cvat3dpro-gizmo-rail' });
    rail.style.display = 'none';
    const axes = [0, 1].map(() => {
      const shaft = createSvgEl('line', { class: 'cvat3dpro-gizmo-shaft' });
      return { shaft };
    });
    svg.append(rail, axes[0].shaft, axes[1].shaft);

    const handles = [0, 1].map((slotIdx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cvat3dpro-gizmo-handle';
      btn.dataset.slot = String(slotIdx);
      ['mousedown', 'click'].forEach((evt) => {
        btn.addEventListener(evt, (e) => e.stopPropagation());
      });
      btn.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (btn.dataset.axisKey === 'z') {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent('cvat:3d-snap-ground', { detail: { all: false } }));
        }
      });
      btn.addEventListener('pointerdown', (e) => startHandleDrag(e, viewKey, slotIdx));
      return btn;
    });

    const readout = document.createElement('div');
    readout.className = 'cvat3dpro-gizmo-readout';
    readout.style.display = 'none';

    root.append(svg, handles[0], handles[1], readout);
    return { viewKey, root, svg, rail, axes, handles, readout, lastProj: null };
  }

  function ensureMountedLayer(viewCfg, viewObj) {
    const webglCanvas = viewObj && viewObj.renderer && viewObj.renderer.domElement;
    const container = (webglCanvas && webglCanvas.parentElement) || document.querySelector(viewCfg.selector);
    if (!container) return null;

    if (window.getComputedStyle(container).position === 'static') {
      container.style.position = 'relative';
    }

    let entry = layerMap.get(viewCfg.key);
    if (!entry) {
      entry = makeViewLayer(viewCfg.key);
      layerMap.set(viewCfg.key, entry);
    }
    if (entry.root.parentElement !== container) {
      container.appendChild(entry.root);
    }

    const refEl = webglCanvas || container;
    const w = refEl.offsetWidth || refEl.clientWidth || Math.round(refEl.getBoundingClientRect().width);
    const h = refEl.offsetHeight || refEl.clientHeight || Math.round(refEl.getBoundingClientRect().height);
    if (w <= 0 || h <= 0) {
      entry.root.style.display = 'none';
      return null;
    }

    if (webglCanvas) {
      entry.root.style.left = `${webglCanvas.offsetLeft}px`;
      entry.root.style.top = `${webglCanvas.offsetTop}px`;
      entry.root.style.width = `${w}px`;
      entry.root.style.height = `${h}px`;
    } else {
      entry.root.style.left = '0px';
      entry.root.style.top = '0px';
      entry.root.style.width = `${w}px`;
      entry.root.style.height = `${h}px`;
    }
    entry.width = w;
    entry.height = h;
    return entry;
  }

  function resolveGroundSnapForPoints(points) {
    const rt = activeStore ? B.get3DRuntime(activeStore) : null;
    if (!rt) return null;
    const bag = B.findCanvas3DViewsAndObjects(rt.canvasInstance);
    const clouds = bag && bag.views && bag.views.perspective
      ? B.findPointsObjectsInScene(bag.views.perspective.scene)
      : [];
    const posAttr = clouds.length && clouds[0].geometry && clouds[0].geometry.getAttribute('position');
    const positions = posAttr && posAttr.array ? posAttr.array : null;
    const settings = B.getSettings();
    const zOff = Number(settings.rangeRingGroundZOffset) || 0;
    const surface = positions ? M.getCachedGroundSurface(positions) : null;
    const rawGz = positions ? M.estimateGroundZ(positions) : -1.73;
    const snap = M.computeGroundSnappedPointsOnSurface(points, surface, rawGz, zOff, { avoidSink: true, tiltToSlope: false });
    return Number.isFinite(snap.points[2]) ? snap.points[2] : null;
  }

  function startHandleDrag(ev, viewKey, slotIdx) {
    if (!activeStore || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();

    const entry = layerMap.get(viewKey);
    const proj = entry && entry.lastProj;
    const handleProj = proj && proj.handles && proj.handles[slotIdx];
    if (!handleProj) return;

    const rt = B.get3DRuntime(activeStore);
    if (!rt || rt.activatedStateID === null || rt.activatedStateID === undefined) return;
    const st = rt.states.find((s) => s && s.clientID === rt.activatedStateID);
    if (!st || st.lock || st.pinned || st.hidden || st.outside || !st.points || st.points.length < 9) return;

    const live = B.getCuboidsWithLiveTransforms(activeStore, rt.canvasInstance)
      .find((c) => c && c.clientID === st.clientID && !c.isLive && c.points && c.points.length >= 9);
    const startPoints = [...(live ? live.points : st.points)];

    const handleBtn = entry.handles[slotIdx];
    try {
      handleBtn.setPointerCapture(ev.pointerId);
    } catch {
      // ignore if unsupported
    }

    dragState = {
      pointerId: ev.pointerId,
      viewKey,
      slotIdx,
      handleBtn,
      axisKey: handleProj.key,
      ux: handleProj.ux,
      uy: handleProj.uy,
      pxPerMeter: handleProj.pxPerMeter,
      lastClientX: ev.clientX,
      lastClientY: ev.clientY,
      accumMeters: 0,
      startPoints,
      currentPoints: [...startPoints],
      stateRef: st,
      clientID: st.clientID,
      snapTargetCenterZ: handleProj.key === 'z' ? resolveGroundSnapForPoints(startPoints) : null,
      snappedToGround: false,
      startMs: Date.now(),
    };

    window.addEventListener('pointermove', onDragMove, true);
    window.addEventListener('pointerup', onDragEnd, true);
    window.addEventListener('pointercancel', onDragEnd, true);
    if (!escBound) {
      document.addEventListener('keydown', onDragKeyDown, true);
      escBound = true;
    }
  }

  function clearDragListeners() {
    window.removeEventListener('pointermove', onDragMove, true);
    window.removeEventListener('pointerup', onDragEnd, true);
    window.removeEventListener('pointercancel', onDragEnd, true);
    if (escBound) {
      document.removeEventListener('keydown', onDragKeyDown, true);
      escBound = false;
    }
  }

  function onDragMove(ev) {
    if (!dragState || !activeStore) return;
    if (ev.pointerId !== undefined && dragState.pointerId !== ev.pointerId) return;
    ev.preventDefault();
    ev.stopPropagation();

    const stepPx = (ev.clientX - dragState.lastClientX) * dragState.ux + (ev.clientY - dragState.lastClientY) * dragState.uy;
    dragState.lastClientX = ev.clientX;
    dragState.lastClientY = ev.clientY;
    const fineFactor = ev.shiftKey ? 0.2 : 1.0;
    dragState.accumMeters += (stepPx / Math.max(4, dragState.pxPerMeter)) * fineFactor;

    const nextPts = M.computeAxisConstrainedTranslation(dragState.startPoints, dragState.axisKey, dragState.accumMeters);
    let snapped = false;
    if (dragState.axisKey === 'z' && Number.isFinite(dragState.snapTargetCenterZ) && !ev.altKey) {
      if (Math.abs(nextPts[2] - dragState.snapTargetCenterZ) <= 0.03) {
        nextPts[2] = dragState.snapTargetCenterZ;
        snapped = true;
      }
    }
    dragState.snappedToGround = snapped;
    dragState.currentPoints = nextPts;
    B.previewCuboidPositionLive(activeStore, dragState.clientID, nextPts[0], nextPts[1], nextPts[2]);
    if (window.__CVAT3DPRO_PROJ2D__) {
      if (typeof window.__CVAT3DPRO_PROJ2D__.syncIfDirty === 'function') {
        window.__CVAT3DPRO_PROJ2D__.syncIfDirty(activeStore);
      } else {
        window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
      }
    }
  }

  async function onDragEnd(ev) {
    if (!dragState) return;
    if (ev && ev.pointerId !== undefined && dragState.pointerId !== ev.pointerId) return;
    const fin = dragState;
    dragState = null;
    clearDragListeners();
    try {
      fin.handleBtn.releasePointerCapture(fin.pointerId);
    } catch {
      // ignore
    }

    const movedDist = Math.hypot(
      fin.currentPoints[0] - fin.startPoints[0],
      fin.currentPoints[1] - fin.startPoints[1],
      fin.currentPoints[2] - fin.startPoints[2],
    );
    if (activeStore && movedDist > 1e-5) {
      const logger = window.__CVAT3DPRO_LOGGER__;
      if (logger && typeof logger.markToolTarget === 'function') {
        logger.markToolTarget(fin.clientID);
      }
      await B.updateCuboidPoints(activeStore, fin.stateRef, fin.currentPoints);
      if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
      if (logger && typeof logger.logAction === 'function') {
        logger.logAction('gizmo_drag', 'edit', {
          clientID: fin.clientID,
          label: (fin.stateRef && fin.stateRef.label && fin.stateRef.label.name) || '',
          viewKey: fin.viewKey,
          axisKey: fin.axisKey,
          deltaM: Math.round(movedDist * 1000) / 1000,
          snappedToGround: Boolean(fin.snappedToGround),
          durationMs: Math.max(0, Date.now() - (fin.startMs || Date.now())),
        });
      }
      const smart = window.__CVAT3DPRO_SMART__;
      if (smart && typeof smart.notifyToast === 'function') {
        const deltaSigned = (fin.currentPoints[fin.axisKey === 'z' ? 2 : 0] - fin.startPoints[fin.axisKey === 'z' ? 2 : 0]);
        const dShown = fin.axisKey === 'z' ? deltaSigned : fin.accumMeters;
        const msg = fin.snappedToGround
          ? `✥ Khóa trục Z: ${dShown >= 0 ? '+' : ''}${dShown.toFixed(3)}m · ⊥ Sát nền đất`
          : `✥ Khóa trục ${fin.axisKey.toUpperCase()}: ${dShown >= 0 ? '+' : ''}${dShown.toFixed(3)}m`;
        smart.notifyToast(msg, fin.snappedToGround ? 'ok' : 'info', 2400);
      }
    }
  }

  function onDragKeyDown(ev) {
    if (!dragState || ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopPropagation();
    const fin = dragState;
    dragState = null;
    clearDragListeners();
    if (activeStore) {
      B.previewCuboidPositionLive(activeStore, fin.clientID, fin.startPoints[0], fin.startPoints[1], fin.startPoints[2]);
    }
  }

  function renderFrame() {
    rafId = window.requestAnimationFrame(renderFrame);
    if (!activeStore) return;
    const settings = B.getSettings();
    const rt = B.get3DRuntime(activeStore);
    if (!settings.showAxisGizmo || !rt || rt.activatedStateID === null || rt.activatedStateID === undefined) {
      layerMap.forEach((entry) => {
        entry.root.style.display = 'none';
        entry.lastProj = null;
      });
      return;
    }

    const st = rt.states.find((s) => s && s.clientID === rt.activatedStateID);
    if (!st || st.lock || st.pinned || st.hidden || st.outside || !st.points || st.points.length < 9) {
      layerMap.forEach((entry) => {
        entry.root.style.display = 'none';
        entry.lastProj = null;
      });
      return;
    }

    const bag = B.findCanvas3DViewsAndObjects(rt.canvasInstance);
    const views = bag && bag.views;
    if (!views) return;
    if (bag.cube && bag.cube.perspective && bag.cube.perspective.parent && bag.cube.perspective.visible !== false) {
      layerMap.forEach((entry) => { entry.root.style.display = 'none'; });
      return;
    }

    const liveCuboid = B.getCuboidsWithLiveTransforms(activeStore, rt.canvasInstance)
      .find((c) => c && c.clientID === rt.activatedStateID && !c.isLive);
    const pts = (dragState && dragState.clientID === st.clientID)
      ? dragState.currentPoints
      : ((liveCuboid && liveCuboid.points) || st.points);

    for (const vCfg of VIEW_CONFIGS) {
      const viewObj = views[vCfg.key];
      const entry = ensureMountedLayer(vCfg, viewObj);
      if (!entry || !viewObj || !viewObj.camera) {
        if (entry) entry.root.style.display = 'none';
        continue;
      }
      if (typeof viewObj.camera.updateMatrixWorld === 'function') viewObj.camera.updateMatrixWorld();
      const viewMat = viewObj.camera.matrixWorldInverse && viewObj.camera.matrixWorldInverse.elements;
      const projMat = viewObj.camera.projectionMatrix && viewObj.camera.projectionMatrix.elements;
      const proj = M.computeOrthoAxisHandles(pts, viewMat, projMat, entry.width, entry.height);
      if (!proj) {
        entry.root.style.display = 'none';
        entry.lastProj = null;
        continue;
      }

      entry.lastProj = proj;
      entry.root.style.display = 'block';
      entry.svg.setAttribute('viewBox', `0 0 ${entry.width} ${entry.height}`);
      entry.svg.setAttribute('width', String(entry.width));
      entry.svg.setAttribute('height', String(entry.height));

      const isDraggingView = dragState && dragState.viewKey === vCfg.key;
      if (isDraggingView) {
        const activeH = proj.handles[dragState.slotIdx] || proj.handles.find((h) => h.key === dragState.axisKey);
        if (activeH) {
          entry.rail.style.display = 'block';
          entry.rail.setAttribute('stroke', AXIS_COLORS[activeH.key]);
          entry.rail.setAttribute('x1', (proj.originX - activeH.ux * 2400).toFixed(1));
          entry.rail.setAttribute('y1', (proj.originY - activeH.uy * 2400).toFixed(1));
          entry.rail.setAttribute('x2', (proj.originX + activeH.ux * 2400).toFixed(1));
          entry.rail.setAttribute('y2', (proj.originY + activeH.uy * 2400).toFixed(1));
        } else {
          entry.rail.style.display = 'none';
        }
      } else {
        entry.rail.style.display = 'none';
      }

      for (let i = 0; i < 2; i++) {
        const h = proj.handles[i];
        const btn = entry.handles[i];
        const axSvg = entry.axes[i];
        if (!h) {
          btn.style.display = 'none';
          axSvg.shaft.style.display = 'none';
          continue;
        }
        const col = AXIS_COLORS[h.key];
        const isActiveHandle = dragState && dragState.axisKey === h.key;

        axSvg.shaft.style.display = 'block';
        axSvg.shaft.setAttribute('x1', h.edgeX.toFixed(1));
        axSvg.shaft.setAttribute('y1', h.edgeY.toFixed(1));
        axSvg.shaft.setAttribute('x2', h.tipX.toFixed(1));
        axSvg.shaft.setAttribute('y2', h.tipY.toFixed(1));
        axSvg.shaft.setAttribute('stroke', col);

        btn.style.display = 'inline-flex';
        btn.dataset.axisKey = h.key;
        btn.className = `cvat3dpro-gizmo-handle axis-${h.key}${isActiveHandle ? ' dragging' : ''}${isActiveHandle && dragState.snappedToGround ? ' snapped' : ''}`;
        btn.textContent = h.key.toUpperCase();
        const extraTip = h.key === 'z' ? ' · Double-click hạ sát nền đất' : '';
        const title = `Kéo khóa ${AXIS_NAMES[h.key]} (giữ Shift = siêu mịn${extraTip})`;
        btn.title = title;
        btn.setAttribute('aria-label', title);
        btn.style.transform = `translate3d(${h.tipX.toFixed(1)}px, ${h.tipY.toFixed(1)}px, 0) translate(-50%, -50%)`;
      }

      if (isDraggingView) {
        const ax = dragState.axisKey;
        const deltaShown = ax === 'z'
          ? (dragState.currentPoints[2] - dragState.startPoints[2])
          : dragState.accumMeters;
        entry.readout.style.display = 'block';
        entry.readout.classList.toggle('snapped', Boolean(dragState.snappedToGround));
        entry.readout.textContent = dragState.snappedToGround
          ? `Z ${deltaShown >= 0 ? '+' : ''}${deltaShown.toFixed(2)}m · 🧲 Sát nền đất`
          : `${ax.toUpperCase()} ${deltaShown >= 0 ? '+' : ''}${deltaShown.toFixed(2)}m`;
        const rx = Math.max(8, Math.min(entry.width - 135, proj.originX + 12));
        const ry = Math.max(8, Math.min(entry.height - 26, proj.originY - 28));
        entry.readout.style.transform = `translate3d(${rx.toFixed(0)}px, ${ry.toFixed(0)}px, 0)`;
      } else {
        entry.readout.style.display = 'none';
      }
    }
  }

  function startOrthoGizmo(store) {
    activeStore = store;
    if (rafId === null) {
      rafId = window.requestAnimationFrame(renderFrame);
    }
  }

  function stopOrthoGizmo() {
    activeStore = null;
    dragState = null;
    clearDragListeners();
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    layerMap.forEach((entry) => entry.root.remove());
    layerMap.clear();
    document.querySelectorAll('.cvat3dpro-gizmo-layer').forEach((el) => el.remove());
  }

  window.__CVAT3DPRO_GIZMO__ = {
    startOrthoGizmo,
    stopOrthoGizmo,
  };
})();
