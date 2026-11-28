/* 3D Front-View Keyboard Nudge, 180-Degree Flip & Snap-to-Ground Module (MAIN world)
 * - Auto-deduplicates Arrow / [ ] / , . nudge when host CVAT already provides 'Keyboard move / rotate (front view)'
 * - Always provides R (↻ 180° flip) and B / Shift+B (⬇ Đất snap bottom face to local ground)
 */
(() => {
  const M = window.__CVAT3DPRO_MATH__;
  const B = window.__CVAT3DPRO_BRIDGE__;
  if (!M || !B) return;

  let activeStore = null;
  let keyListenerAttached = false;

  function getLivePointsMap(rt) {
    return new Map(
      B.getCuboidsWithLiveTransforms(activeStore, rt.canvasInstance)
        .filter((c) => c && c.clientID !== null && c.points && c.points.length >= 9)
        .map((c) => [c.clientID, c.points]),
    );
  }

  async function flipSelectedCuboid180() {
    if (!activeStore) return false;
    const rt = B.get3DRuntime(activeStore);
    if (!rt || rt.activatedStateID === null || rt.activatedStateID === undefined) return false;
    const st = rt.states.find((s) => s && s.clientID === rt.activatedStateID);
    if (!st || st.lock || st.hidden || st.outside || !st.points || st.points.length < 9) return false;

    const liveMap = getLivePointsMap(rt);
    const nextPoints = [...(liveMap.get(st.clientID) || st.points)];
    nextPoints[5] = M.flipYaw180(nextPoints[5]);
    const logger = window.__CVAT3DPRO_LOGGER__;
    if (logger && typeof logger.markToolTarget === 'function') logger.markToolTarget(st.clientID);
    await B.updateCuboidPoints(activeStore, st, nextPoints);
    if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    if (logger && typeof logger.logAction === 'function') {
      logger.logAction('tool_flip_180', 'tool', {
        clientID: st.clientID,
        label: (st.label && st.label.name) || '',
      });
    }
    const smart = window.__CVAT3DPRO_SMART__;
    if (smart && typeof smart.notifyToast === 'function') {
      smart.notifyToast('↻ Đã lật hướng đầu cuboid 180°', 'info', 2200);
    }
    return true;
  }

  async function snapCuboidsToGround(allOnFrame = false) {
    if (!activeStore) return 0;
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return 0;
    const smart = window.__CVAT3DPRO_SMART__;

    const bag = B.findCanvas3DViewsAndObjects(rt.canvasInstance);
    const clouds = bag && bag.views && bag.views.perspective
      ? B.findPointsObjectsInScene(bag.views.perspective.scene)
      : [];
    const posAttr = clouds.length && clouds[0].geometry && clouds[0].geometry.getAttribute('position');
    const positions = posAttr && posAttr.array ? posAttr.array : null;

    const settings = B.getSettings();
    const zOffset = Number(settings.rangeRingGroundZOffset) || 0;
    const surface = positions ? M.getCachedGroundSurface(positions) : null;
    const rawGroundZ = positions ? M.estimateGroundZ(positions) : -1.73;

    let targets = [];
    if (allOnFrame) {
      targets = rt.states.filter(
        (s) => s && s.shapeType === 'cuboid' && !s.lock && !s.hidden && !s.outside && !s.pinned && s.points && s.points.length >= 9,
      );
    } else if (rt.activatedStateID !== null && rt.activatedStateID !== undefined) {
      const st = rt.states.find((s) => s && s.clientID === rt.activatedStateID);
      if (st && !st.lock && !st.hidden && !st.outside && !st.pinned && st.points && st.points.length >= 9) {
        targets = [st];
      }
    }
    if (!targets.length) {
      if (!allOnFrame && smart && typeof smart.notifyToast === 'function') {
        smart.notifyToast('Chọn 1 cuboid trước khi ⬇ Đất (B)', 'warn');
      }
      return 0;
    }

    const liveMap = getLivePointsMap(rt);
    const updates = [];
    let lastSnap = null;
    for (const st of targets) {
      const basePts = liveMap.get(st.clientID) || st.points;
      const snap = M.computeGroundSnappedPointsOnSurface(basePts, surface, rawGroundZ, zOffset, {
        avoidSink: true,
        tiltToSlope: settings.tiltBoxToGround !== false,
      });
      lastSnap = snap;
      updates.push({ stateObj: st, nextPoints: snap.points });
    }

    const logger = window.__CVAT3DPRO_LOGGER__;
    if (logger && typeof logger.markToolTarget === 'function') {
      for (const item of updates) logger.markToolTarget(item.stateObj.clientID);
    }
    let saved = 0;
    if (updates.length > 1 && typeof B.updateCuboidsPointsBatch === 'function') {
      saved = await B.updateCuboidsPointsBatch(activeStore, updates);
    } else {
      for (const item of updates) {
        const ok = await B.updateCuboidPoints(activeStore, item.stateObj, item.nextPoints);
        if (ok) saved++;
      }
    }
    if (window.__CVAT3DPRO_PROJ2D__) {
      if (typeof window.__CVAT3DPRO_PROJ2D__.syncIfDirty === 'function') window.__CVAT3DPRO_PROJ2D__.syncIfDirty(activeStore);
      else window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    }
    if (saved > 0 && logger && typeof logger.logAction === 'function') {
      logger.logAction('tool_snap_ground', 'tool', {
        clientID: updates.length === 1 ? updates[0].stateObj.clientID : null,
        label: updates.length === 1 && updates[0].stateObj.label ? updates[0].stateObj.label.name : '',
        allOnFrame: Boolean(allOnFrame),
        count: saved,
        tilted: Boolean(lastSnap && lastSnap.tilted),
      });
    }
    if (smart && typeof smart.notifyToast === 'function' && saved > 0) {
      if (updates.length === 1 && lastSnap) {
        const sign = lastSnap.deltaZ >= 0 ? '+' : '';
        if (lastSnap.tilted) {
          smart.notifyToast(
            `↓ Bám đất & nghiêng P:${lastSnap.localPitchDeg}° R:${lastSnap.localRollDeg}° (Z=${lastSnap.groundZ.toFixed(2)}m, ${sign}${lastSnap.deltaZ.toFixed(2)}m)`,
            'ok',
          );
        } else {
          smart.notifyToast(`↓ Đã đặt sát nền đất (Z=${lastSnap.groundZ.toFixed(2)}m, dịch ${sign}${lastSnap.deltaZ.toFixed(2)}m)`, 'ok');
        }
      } else {
        smart.notifyToast(`↓ Đã đặt ${saved}/${targets.length} box sát mặt đất (${settings.tiltBoxToGround !== false ? 'có nghiêng dốc' : 'giữ ngang'})`, 'ok');
      }
    }
    return saved;
  }

  function injectFrontHeaderBadge() {
    // Keep Front canvas header clean; action shortcuts live in the Perspective top dock
    document.querySelectorAll('.cvat3dpro-front-bar').forEach((el) => el.remove());
  }

  function updateFrontHeaderVisibility() {
    document.querySelectorAll('.cvat3dpro-front-bar').forEach((el) => el.remove());
  }

  async function onKeyDown(event) {
    if (!activeStore || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (target) {
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
        return;
      }
    }

    const smart = window.__CVAT3DPRO_SMART__;

    if (event.altKey) {
      if (event.code === 'KeyC' && smart) {
        event.preventDefault();
        event.stopPropagation();
        smart.copyDimensions();
      } else if (event.code === 'KeyV' && smart) {
        event.preventDefault();
        event.stopPropagation();
        await smart.pasteDimensions();
      } else if (event.code === 'KeyR' && smart) {
        event.preventDefault();
        event.stopPropagation();
        await smart.rotateSelectedYawByDeg(-90, false);
      }
      return;
    }

    if (event.code === 'KeyT' && !event.shiftKey && smart) {
      const rt = B.get3DRuntime(activeStore);
      if (rt && rt.activatedStateID !== null) {
        event.preventDefault();
        event.stopPropagation();
        await smart.fitSelectedBox();
      }
      return;
    }

    if (event.code === 'KeyY' && !event.shiftKey && smart) {
      const rt = B.get3DRuntime(activeStore);
      if (rt && rt.activatedStateID !== null) {
        event.preventDefault();
        event.stopPropagation();
        await smart.alignSelectedYaw();
      }
      return;
    }

    if (event.code === 'KeyA' && !event.altKey && smart && typeof smart.snapSelectedLCorner === 'function') {
      const rt = B.get3DRuntime(activeStore);
      if (rt && (event.shiftKey || rt.activatedStateID !== null)) {
        event.preventDefault();
        event.stopPropagation();
        await smart.snapSelectedLCorner(Boolean(event.shiftKey));
      }
      return;
    }

    if (event.code === 'KeyW' && !event.altKey && smart) {
      event.preventDefault();
      event.stopPropagation();
      await smart.applyPriorSize(Boolean(event.shiftKey));
      return;
    }

    if (event.code === 'KeyI' && !event.altKey && smart) {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey && typeof smart.resolveActiveCvatIssue === 'function') {
        await smart.resolveActiveCvatIssue();
      } else if (!event.shiftKey) {
        smart.jumpNextQAIssue();
      }
      return;
    }

    if (event.code === 'KeyE' && !event.altKey && smart && typeof smart.extendTrackHere === 'function') {
      event.preventDefault();
      event.stopPropagation();
      await smart.extendTrackHere({ promptForId: Boolean(event.shiftKey) });
      return;
    }

    if (event.code === 'KeyS' && !event.altKey && smart) {
      event.preventDefault();
      event.stopPropagation();
      await smart.syncTrackDimensions({ promptForId: Boolean(event.shiftKey) });
      return;
    }

    if (event.code === 'KeyR') {
      const rt = B.get3DRuntime(activeStore);
      if (rt && rt.activatedStateID !== null) {
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey && smart && typeof smart.rotateSelectedYawByDeg === 'function') {
          await smart.rotateSelectedYawByDeg(90, false);
        } else {
          await flipSelectedCuboid180();
        }
      }
      return;
    }

    if (event.code === 'KeyB') {
      const rt = B.get3DRuntime(activeStore);
      if (rt && (event.shiftKey || rt.activatedStateID !== null)) {
        event.preventDefault();
        event.stopPropagation();
        await snapCuboidsToGround(Boolean(event.shiftKey));
      }
      return;
    }

    if (event.code === 'KeyZ' && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      const cur = B.getSettings();
      const nextOn = !cur.showGroundPlane;
      B.updateSettings({ showGroundPlane: nextOn });
      const logger = window.__CVAT3DPRO_LOGGER__;
      if (logger && typeof logger.logAction === 'function') {
        logger.logAction('toggle_ground_plane', 'ui', { enabled: nextOn });
      }
      if (smart && typeof smart.notifyToast === 'function') {
        smart.notifyToast(
          nextOn
            ? '⊞ Nền mặt đất giả: BẬT (kéo Mờ / Z+ ở bảng phải)'
            : '⊞ Nền mặt đất giả: TẮT',
          'info',
        );
      }
      return;
    }

    // Do NOT double-move cuboids if host CVAT already provides Front-view Keyboard Nudge!
    const host = B.detectHostAppearanceFeatures();
    if (host.hasKeyboardNudge || event.shiftKey) return;

    const settings = B.getSettings();
    if (!settings.keyboardMoveRotateFront) return;

    const rt = B.get3DRuntime(activeStore);
    if (!rt || rt.activatedStateID === null) return;
    const st = rt.states.find((s) => s && s.clientID === rt.activatedStateID);
    if (!st || st.lock || st.hidden || st.outside || !st.points || st.points.length < 9) return;

    const step = Number(settings.moveStepM) || 0.01;
    const rotRad = ((Number(settings.rotateStepDeg) || 1.0) * Math.PI) / 180;
    let lx = 0;
    let ly = 0;
    let lz = 0;
    let dr = 0;
    let matched = true;

    switch (event.code) {
      case 'ArrowRight':
        if (!st.pinned) ly = step;
        break;
      case 'ArrowLeft':
        if (!st.pinned) ly = -step;
        break;
      case 'ArrowUp':
        if (!st.pinned) lz = step;
        break;
      case 'ArrowDown':
        if (!st.pinned) lz = -step;
        break;
      case 'BracketRight':
        if (!st.pinned) lx = step;
        break;
      case 'BracketLeft':
        if (!st.pinned) lx = -step;
        break;
      case 'Comma':
        dr = rotRad;
        break;
      case 'Period':
        dr = -rotRad;
        break;
      default:
        matched = false;
    }
    if (!matched || (lx === 0 && ly === 0 && lz === 0 && dr === 0)) return;

    event.preventDefault();
    event.stopPropagation();

    const liveMap = getLivePointsMap(rt);
    const nextPoints = [...(liveMap.get(st.clientID) || st.points)];
    const [dx, dy, dz] = M.rotateLocalDeltaXYZ(
      nextPoints[3] || 0,
      nextPoints[4] || 0,
      nextPoints[5] || 0,
      lx,
      ly,
      lz,
    );
    nextPoints[0] = (nextPoints[0] || 0) + dx;
    nextPoints[1] = (nextPoints[1] || 0) + dy;
    nextPoints[2] = (nextPoints[2] || 0) + dz;
    nextPoints[5] = (nextPoints[5] || 0) + dr;
    const logger = window.__CVAT3DPRO_LOGGER__;
    if (logger && typeof logger.markToolTarget === 'function') logger.markToolTarget(st.clientID, 900);
    await B.updateCuboidPoints(activeStore, st, nextPoints);
    if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    if (logger && typeof logger.logNudge === 'function') {
      logger.logNudge(st.clientID, event.code, (st.label && st.label.name) || '');
    }
  }

  function onSnapGroundEvent(ev) {
    snapCuboidsToGround(Boolean(ev && ev.detail && ev.detail.all));
  }

  function startKeyboardNudge(store) {
    activeStore = store;
    injectFrontHeaderBadge();
    if (!keyListenerAttached) {
      document.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('cvat:3d-flip-180', flipSelectedCuboid180);
      window.addEventListener('cvat:3d-snap-ground', onSnapGroundEvent);
      window.addEventListener(B.SETTINGS_EVENT, updateFrontHeaderVisibility);
      keyListenerAttached = true;
    }
  }

  function stopKeyboardNudge() {
    activeStore = null;
    if (keyListenerAttached) {
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('cvat:3d-flip-180', flipSelectedCuboid180);
      window.removeEventListener('cvat:3d-snap-ground', onSnapGroundEvent);
      window.removeEventListener(B.SETTINGS_EVENT, updateFrontHeaderVisibility);
      keyListenerAttached = false;
    }
    document.querySelectorAll('.cvat3dpro-front-bar').forEach((el) => el.remove());
  }

  window.__CVAT3DPRO_NUDGE__ = {
    startKeyboardNudge,
    stopKeyboardNudge,
    injectFrontHeaderBadge,
    updateFrontHeaderVisibility,
    flipSelectedCuboid180,
    snapCuboidsToGround,
  };
})();
