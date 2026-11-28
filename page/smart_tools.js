/* Smart 3D Labeler Automation Tools (MAIN world)
 * Speeds up 3D cuboid annotation with geometrically grounded actions (all Undo-safe via CVAT events):
 *   - Auto Tight-Fit (T) anchored near ego facing side
 *   - L-Shape Yaw Align (Y) without 180-deg flip
 *   - Class Size Priors (Prior button) + Copy/Paste LxWxH (Alt+C / Alt+V)
 *   - Frame QA Defect Scanner & Navigator (Q) + Confirmed Delete Out-of-Range (>50m)
 */
(() => {
  const M = window.__CVAT3DPRO_MATH__;
  const B = window.__CVAT3DPRO_BRIDGE__;
  if (!M || !B) return;

  const QA_DISMISSED_STORAGE_KEY = 'cvat3dpro_qa_dismissed_v1';
  let activeStore = null;
  let copiedDims = null; // [l, w, h]
  let qaCursor = -1;
  let lastQaTargetId = null;
  let lastQaIssueObj = null;
  let lastQaItem = null;
  let lastQaUntilMs = 0;
  let lastToastMsg = '';
  let lastToastKind = 'info'; // 'info' | 'ok' | 'warn'
  let lastToastUntilMs = 0;
  let trackedJobKey = null;
  let trackedFrameNum = null;
  const knownClientIDs = new Set();
  const orientingIds = new Set();
  let inMemoryDismissedGeoMap = {};
  let lastPerspPointer = { ndcX: 0, ndcY: 0, inside: false, tsMs: 0 };
  let altKeyHeld = false;
  let lastDrawActiveMs = 0;
  let lastSpawnGroundAnchor = null;
  let drawAssistState = null;
  let spawnListenersBound = false;

  function getCurrentJobKey(rt) {
    if (!rt || !rt.job) return 'job:0';
    return `${rt.job.taskId || 0}:${rt.job.id || 0}`;
  }

  function makeGeoDismissKey(frameNumber, clientID, tag) {
    return `${Number(frameNumber) || 0}|${clientID}|${String(tag || '')}`;
  }

  function loadDismissedGeoStore() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(QA_DISMISSED_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            inMemoryDismissedGeoMap = parsed;
            return parsed;
          }
        }
      }
    } catch {
      // fall through to in-memory map
    }
    return inMemoryDismissedGeoMap;
  }

  function saveDismissedGeoStore(mapObj) {
    const clean = {};
    const entries = Object.entries(mapObj || {}).slice(-30);
    for (const [jk, arr] of entries) {
      if (Array.isArray(arr) && arr.length) {
        clean[jk] = Array.from(new Set(arr.map(String))).slice(-500);
      }
    }
    inMemoryDismissedGeoMap = clean;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(QA_DISMISSED_STORAGE_KEY, JSON.stringify(clean));
      }
    } catch {
      // ignore storage quota errors
    }
  }

  function getDismissedSetForJob(jobKey) {
    const storeMap = loadDismissedGeoStore();
    return new Set(Array.isArray(storeMap[jobKey]) ? storeMap[jobKey] : []);
  }

  function dismissGeoIssue(jobKey, frameNumber, clientID, tag) {
    const storeMap = { ...loadDismissedGeoStore() };
    const list = Array.isArray(storeMap[jobKey]) ? [...storeMap[jobKey]] : [];
    const dk = makeGeoDismissKey(frameNumber, clientID, tag);
    if (!list.includes(dk)) list.push(dk);
    storeMap[jobKey] = list;
    saveDismissedGeoStore(storeMap);
    return dk;
  }

  function getDismissedQACount(frameOnly = false) {
    if (!activeStore) return 0;
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return 0;
    const jobKey = getCurrentJobKey(rt);
    const dismissedSet = getDismissedSetForJob(jobKey);
    if (!frameOnly) return dismissedSet.size;
    const prefix = `${Number(rt.frameNumber) || 0}|`;
    let cnt = 0;
    for (const dk of dismissedSet) {
      if (dk.startsWith(prefix)) cnt++;
    }
    return cnt;
  }

  function restoreDismissedQAIssues(frameOnly = false) {
    if (!activeStore) return 0;
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return 0;
    const jobKey = getCurrentJobKey(rt);
    const storeMap = { ...loadDismissedGeoStore() };
    const prev = Array.isArray(storeMap[jobKey]) ? storeMap[jobKey] : [];
    if (!prev.length) {
      setToast('Không có lỗi QA hình học nào đã tắt để khôi phục', 'info', 2800);
      return 0;
    }
    let restoredCount = 0;
    if (frameOnly) {
      const prefix = `${Number(rt.frameNumber) || 0}|`;
      const kept = prev.filter((k) => !String(k).startsWith(prefix));
      restoredCount = prev.length - kept.length;
      if (kept.length) storeMap[jobKey] = kept;
      else delete storeMap[jobKey];
    } else {
      restoredCount = prev.length;
      delete storeMap[jobKey];
    }
    saveDismissedGeoStore(storeMap);
    if (restoredCount > 0) {
      logSmartAction('tool_qa_restore', { restoredCount, frameOnly: Boolean(frameOnly) });
      setToast(`↺ Đã khôi phục ${restoredCount} lỗi QA hình học đã tắt`, 'ok', 3400);
    } else {
      setToast('Không có lỗi QA hình học đã tắt trên frame này', 'info', 2800);
    }
    emitQaBadgeUpdate();
    return restoredCount;
  }

  function emitQaBadgeUpdate() {
    try {
      window.dispatchEvent(new CustomEvent('cvat3dpro:qa-badge-update'));
    } catch {
      // ignore in headless test contexts without EventTarget
    }
  }

  function logSmartAction(type, details = {}, markIds = []) {
    const logger = window.__CVAT3DPRO_LOGGER__;
    if (!logger) return;
    if (Array.isArray(markIds) && typeof logger.markToolTarget === 'function') {
      for (const cid of markIds) {
        if (cid !== null && cid !== undefined) logger.markToolTarget(cid);
      }
    }
    if (typeof logger.logAction === 'function') {
      logger.logAction(type, 'tool', details);
    }
  }

  function setToast(msg, kind = 'info', durationMs = 3800) {
    lastToastMsg = msg;
    lastToastKind = kind;
    lastToastUntilMs = Date.now() + durationMs;
    window.dispatchEvent(new CustomEvent('cvat3dpro:toast', { detail: { msg, kind } }));
    emitQaBadgeUpdate();
  }

  function getToastState() {
    if (!lastToastMsg || Date.now() > lastToastUntilMs) {
      return { msg: '', kind: 'info' };
    }
    return { msg: lastToastMsg, kind: lastToastKind };
  }

  function getHighlightedQaTargetId() {
    if (lastQaTargetId === null || Date.now() > lastQaUntilMs) return null;
    return lastQaTargetId;
  }

  function getPositionsAndGround(rt) {
    const bag = B.findCanvas3DViewsAndObjects(rt.canvasInstance);
    const clouds = bag && bag.views && bag.views.perspective
      ? B.findPointsObjectsInScene(bag.views.perspective.scene)
      : [];
    const posAttr = clouds.length && clouds[0].geometry && clouds[0].geometry.getAttribute('position');
    const positions = posAttr && posAttr.array ? posAttr.array : null;
    const settings = B.getSettings();
    const zOffset = Number(settings.rangeRingGroundZOffset) || 0;
    const rawGroundZ = positions ? M.estimateGroundZ(positions) : -1.73;
    const fallbackGroundZ = rawGroundZ + zOffset;
    return { bag, positions, rawGroundZ, zOffset, fallbackGroundZ, settings };
  }

  function getSelectedMutableState(rt) {
    if (!rt || rt.activatedStateID === null || rt.activatedStateID === undefined) return null;
    const st = rt.states.find((s) => s && s.clientID === rt.activatedStateID);
    if (!st || st.lock || st.hidden || st.outside || !st.points || st.points.length < 9) return null;
    return st;
  }

  function getLivePointsForState(rt, st) {
    if (!rt || !st) return st ? st.points : null;
    const live = B.getCuboidsWithLiveTransforms(activeStore, rt.canvasInstance)
      .find((c) => c && c.clientID === st.clientID && c.points && c.points.length >= 9);
    return live ? live.points : st.points;
  }

  async function fitSelectedBox() {
    if (!activeStore) return false;
    const rt = B.get3DRuntime(activeStore);
    const st = getSelectedMutableState(rt);
    if (!st) {
      setToast('Chọn 1 cuboid trước khi Fit (T)', 'warn');
      return false;
    }
    const { positions, rawGroundZ, zOffset, settings } = getPositionsAndGround(rt);
    if (!positions) {
      setToast('Chưa có point cloud để Fit', 'warn');
      return false;
    }

    const basePts = getLivePointsForState(rt, st);
    const res = M.computeTightFitBox(positions, basePts, {
      labelName: (st.label && st.label.name) || '',
      fallbackGroundZ: rawGroundZ,
      groundZOffset: zOffset,
      autoGround: settings.autoGroundOnFit !== false,
      tiltToSlope: settings.tiltBoxToGround !== false,
    });
    if (!res.ok) {
      setToast(`Fit bỏ qua: chỉ có ${res.inlierCount} điểm (cần >=8)`, 'warn');
      return false;
    }

    logSmartAction('tool_fit', {
      clientID: st.clientID,
      label: (st.label && st.label.name) || '',
      inlierCount: res.inlierCount,
    }, [st.clientID]);
    await B.updateCuboidPoints(activeStore, st, res.points);
    if (window.__CVAT3DPRO_PROJ2D__) {
      if (typeof window.__CVAT3DPRO_PROJ2D__.syncIfDirty === 'function') window.__CVAT3DPRO_PROJ2D__.syncIfDirty(activeStore);
      else window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    }
    const [, , , , , , l, w, h] = res.points;
    setToast(`⊹ Fit (${res.inlierCount} pts): ${l.toFixed(2)}×${w.toFixed(2)}×${h.toFixed(2)}m`, 'ok');
    return true;
  }

  async function alignSelectedYaw() {
    if (!activeStore) return false;
    const rt = B.get3DRuntime(activeStore);
    const st = getSelectedMutableState(rt);
    if (!st) {
      setToast('Chọn 1 cuboid trước khi Yaw (Y)', 'warn');
      return false;
    }
    const { positions, zOffset } = getPositionsAndGround(rt);
    if (!positions) return false;

    const basePts = getLivePointsForState(rt, st);
    const res = M.computeLShapeYaw(positions, basePts, 35, { groundZOffset: zOffset });
    if (!res.ok) {
      setToast(`Yaw bỏ qua: chỉ có ${res.pointCount} điểm`, 'warn');
      return false;
    }
    if (Math.abs(res.deltaRad) < 1e-4) {
      setToast('⌖ Hướng hộp đã thẳng theo point trong box (0.0°)', 'ok', 2200);
      return true;
    }
    const nextPoints = [...basePts];
    nextPoints[5] = res.yawRad;
    const degDelta = (res.deltaRad * 180) / Math.PI;
    logSmartAction('tool_yaw_align', {
      clientID: st.clientID,
      label: (st.label && st.label.name) || '',
      deltaDeg: Math.round(degDelta * 10) / 10,
      pointCount: res.pointCount,
    }, [st.clientID]);
    await B.updateCuboidPoints(activeStore, st, nextPoints);
    if (window.__CVAT3DPRO_PROJ2D__) {
      if (typeof window.__CVAT3DPRO_PROJ2D__.syncIfDirty === 'function') window.__CVAT3DPRO_PROJ2D__.syncIfDirty(activeStore);
      else window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    }
    setToast(`⌖ Yaw aligned: ${degDelta >= 0 ? '+' : ''}${degDelta.toFixed(1)}° (${res.pointCount} pts)`, 'ok');
    return true;
  }

  async function snapSelectedLCorner(allOnFrame = false) {
    if (!activeStore) return 0;
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return 0;
    const { positions, rawGroundZ, zOffset, settings } = getPositionsAndGround(rt);
    if (!positions || positions.length < 3) {
      setToast('Chưa có point cloud để Khớp L (A)', 'warn');
      return 0;
    }

    const mutableAll = (rt.states || []).filter(
      (s) => s && s.shapeType === 'cuboid' && !s.lock && !s.hidden && !s.outside && !s.pinned && s.points && s.points.length >= 9,
    );
    const targets = allOnFrame ? mutableAll : [getSelectedMutableState(rt)].filter(Boolean);
    if (!targets.length) {
      setToast(allOnFrame ? 'Không có cuboid hợp lệ trên frame' : 'Chọn 1 cuboid trước khi ⌜ Khớp L (A)', 'warn');
      return 0;
    }

    const liveById = new Map(
      B.getCuboidsWithLiveTransforms(activeStore, rt.canvasInstance)
        .filter((c) => c && c.clientID !== null && c.points && c.points.length >= 9)
        .map((c) => [c.clientID, c.points]),
    );
    const effectivePtsById = new Map();
    for (const s of rt.states || []) {
      if (!s || s.shapeType !== 'cuboid' || s.hidden || s.outside) continue;
      const p = liveById.get(s.clientID) || s.points;
      if (p && p.length >= 9) effectivePtsById.set(s.clientID, [...p]);
    }

    const updates = [];
    let lastSnap = null;
    for (const st of targets) {
      const basePts = liveById.get(st.clientID) || st.points;
      if (!basePts || basePts.length < 9) continue;
      const otherCuboids = [];
      for (const [oid, oPts] of effectivePtsById.entries()) {
        if (oid !== st.clientID) otherCuboids.push(oPts);
      }
      const res = M.computeLShapeCornerSnap(positions, basePts, {
        fallbackGroundZ: rawGroundZ,
        groundZOffset: zOffset,
        otherCuboids,
        autoGround: settings.autoGroundOnFit !== false,
        tiltToSlope: settings.tiltBoxToGround !== false,
      });
      if (res.ok) {
        lastSnap = res;
        effectivePtsById.set(st.clientID, res.points);
        const moved = Math.hypot(
          res.points[0] - basePts[0],
          res.points[1] - basePts[1],
          res.points[2] - basePts[2],
        );
        const yawChg = Math.abs(res.deltaYawDeg)
          + Math.abs((res.points[3] || 0) - (basePts[3] || 0)) * 57.3
          + Math.abs((res.points[4] || 0) - (basePts[4] || 0)) * 57.3;
        if (moved >= 0.01 || yawChg >= 0.2) {
          updates.push({ stateObj: st, nextPoints: res.points });
        }
      }
    }

    if (!updates.length) {
      if (targets.length === 1) {
        setToast(
          lastSnap && lastSnap.ok
            ? `⌜ Box #${targets[0].clientID} đã khớp sát góc L (${lastSnap.pointCount} pts)`
            : `⌜ Chưa đủ điểm rõ ràng quanh box #${targets[0].clientID} (cần >=3 điểm)`,
          lastSnap && lastSnap.ok ? 'ok' : 'warn',
        );
      } else {
        setToast('⌜ Toàn bộ box trên frame đã khớp sát', 'info');
      }
      return 0;
    }

    let saved = 0;
    const updatedIds = updates.map((u) => u.stateObj.clientID);
    const logger = window.__CVAT3DPRO_LOGGER__;
    if (logger && typeof logger.markToolTarget === 'function') {
      updatedIds.forEach((cid) => logger.markToolTarget(cid));
    }
    if (updates.length > 1 && typeof B.updateCuboidsPointsBatch === 'function') {
      saved = await B.updateCuboidsPointsBatch(activeStore, updates);
    } else {
      for (const item of updates) {
        if (await B.updateCuboidPoints(activeStore, item.stateObj, item.nextPoints)) saved++;
      }
    }
    if (window.__CVAT3DPRO_PROJ2D__) {
      if (typeof window.__CVAT3DPRO_PROJ2D__.syncIfDirty === 'function') window.__CVAT3DPRO_PROJ2D__.syncIfDirty(activeStore);
      else window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    }

    if (saved > 0) {
      logSmartAction('tool_l_corner', {
        clientID: updates.length === 1 ? updates[0].stateObj.clientID : null,
        label: updates.length === 1 && updates[0].stateObj.label ? updates[0].stateObj.label.name : '',
        allOnFrame: Boolean(allOnFrame),
        count: saved,
      });
      if (updates.length === 1 && lastSnap) {
        const yawSign = lastSnap.deltaYawDeg >= 0 ? '+' : '';
        const modeTxt = lastSnap.mode === 'bumper' ? 'mặt đầu/đuôi' : (lastSnap.mode === 'side' ? 'mặt hông' : 'góc L');
        setToast(
          `⌜ Khớp ${modeTxt} #${updates[0].stateObj.clientID}: dịch ${lastSnap.shiftM.toFixed(2)}m, ΔYaw ${yawSign}${lastSnap.deltaYawDeg.toFixed(1)}° (${lastSnap.pointCount} pts)`,
          'ok',
        );
      } else {
        setToast(`⌜ Đã khớp góc L cho ${saved}/${targets.length} box trên frame`, 'ok');
      }
    }
    return saved;
  }

  async function applyPriorSize(allOnFrame = false) {
    if (!activeStore) return 0;
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return 0;
    const { positions, rawGroundZ, zOffset, settings } = getPositionsAndGround(rt);

    const candidates = allOnFrame
      ? rt.states.filter((s) => s && s.shapeType === 'cuboid' && !s.lock && !s.hidden && !s.outside && !s.pinned && s.points && s.points.length >= 9)
      : [getSelectedMutableState(rt)].filter(Boolean);

    if (!candidates.length) {
      setToast('Chọn 1 cuboid trước khi áp Prior (W)', 'warn');
      return 0;
    }

    const liveById = new Map(
      B.getCuboidsWithLiveTransforms(activeStore, rt.canvasInstance)
        .filter((c) => c && c.clientID !== null && c.points && c.points.length >= 9)
        .map((c) => [c.clientID, c.points]),
    );

    const surface = positions ? M.getCachedGroundSurface(positions) : null;
    const pendingUpdates = [];
    for (const st of candidates) {
      const labelName = (st.label && st.label.name) || '';
      const basePts = liveById.get(st.clientID) || st.points;
      const res = M.computePriorSizedBox(basePts, labelName, {
        snapGround: false,
      });
      if (res.changed) {
        const finalPts = settings.autoGroundOnFit !== false
          ? M.computeGroundSnappedPointsOnSurface(res.points, surface, rawGroundZ, zOffset, {
              avoidSink: true,
              tiltToSlope: settings.tiltBoxToGround !== false,
            }).points
          : res.points;
        pendingUpdates.push({
          stateObj: st,
          nextPoints: finalPts,
          labelName: labelName || res.classKey,
          classKey: res.classKey,
        });
      }
    }

    if (!pendingUpdates.length) {
      const firstLabel = (candidates[0].label && candidates[0].label.name) || '(trống)';
      setToast(`Class "${firstLabel}" chưa có trong bảng Prior (Car/Truck/Bus/Pedestrian/Cyclist/Pickup/Van/SUV)`, 'warn');
      return 0;
    }

    const logger = window.__CVAT3DPRO_LOGGER__;
    if (logger && typeof logger.markToolTarget === 'function') {
      pendingUpdates.forEach((u) => logger.markToolTarget(u.stateObj.clientID));
    }
    const changed = typeof B.updateCuboidsPointsBatch === 'function'
      ? await B.updateCuboidsPointsBatch(activeStore, pendingUpdates)
      : 0;
    if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    if (changed > 0) {
      logSmartAction('tool_apply_prior', {
        clientID: changed === 1 ? pendingUpdates[0].stateObj.clientID : null,
        label: changed === 1 ? pendingUpdates[0].labelName : '',
        allOnFrame: Boolean(allOnFrame),
        count: changed,
      });
    }
    if (changed === 1) {
      const u = pendingUpdates[0];
      const [, , , , , , l, w, h] = u.nextPoints;
      setToast(`◫ Prior (${u.labelName}): ${l.toFixed(2)}×${w.toFixed(2)}×${h.toFixed(2)}m`, 'ok');
    } else if (changed > 1) {
      setToast(`◫ Đã áp Prior cho ${changed}/${candidates.length} box`, 'ok');
    } else {
      setToast('Không lưu được kích thước Prior cho box đã chọn', 'warn');
    }
    return changed;
  }

  function copyDimensions() {
    if (!activeStore) return false;
    const rt = B.get3DRuntime(activeStore);
    const st = getSelectedMutableState(rt);
    if (!st) {
      setToast('Chọn 1 cuboid để copy L×W×H (Alt+C)', 'warn');
      return false;
    }
    const livePts = getLivePointsForState(rt, st);
    copiedDims = [Math.abs(livePts[6]), Math.abs(livePts[7]), Math.abs(livePts[8])];
    logSmartAction('tool_copy_dims', {
      clientID: st.clientID,
      label: (st.label && st.label.name) || '',
      dims: copiedDims.map((n) => Math.round(n * 100) / 100),
    });
    setToast(`◫ Copied ${copiedDims.map((n) => n.toFixed(2)).join('×')}m (Alt+V để dán)`, 'ok');
    return true;
  }

  async function pasteDimensions() {
    if (!activeStore || !copiedDims) {
      setToast('Chưa copy kích thước (bấm Alt+C trên box mẫu trước)', 'warn');
      return false;
    }
    const rt = B.get3DRuntime(activeStore);
    const st = getSelectedMutableState(rt);
    if (!st) return false;
    const { positions, rawGroundZ, zOffset, settings } = getPositionsAndGround(rt);

    const next = [...getLivePointsForState(rt, st)];
    next[6] = copiedDims[0];
    next[7] = copiedDims[1];
    next[8] = copiedDims[2];
    const surface = positions ? M.getCachedGroundSurface(positions) : null;
    const finalPts = settings.autoGroundOnFit !== false
      ? M.computeGroundSnappedPointsOnSurface(next, surface, rawGroundZ, zOffset, {
          avoidSink: true,
          tiltToSlope: settings.tiltBoxToGround !== false,
        }).points
      : next;

    logSmartAction('tool_paste_dims', {
      clientID: st.clientID,
      label: (st.label && st.label.name) || '',
      dims: copiedDims.map((n) => Math.round(n * 100) / 100),
    }, [st.clientID]);
    await B.updateCuboidPoints(activeStore, st, finalPts);
    if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    setToast(`◫ Pasted ${copiedDims.map((n) => n.toFixed(2)).join('×')}m`, 'ok');
    return true;
  }

  async function syncTrackDimensions(opts = {}) {
    if (!activeStore) return null;
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return null;

    let targetClientID = null;
    let customDims = null;
    if (!opts.promptForId && rt.activatedStateID !== null && rt.activatedStateID !== undefined) {
      targetClientID = rt.activatedStateID;
    } else {
      const defaultVal = rt.activatedStateID !== null && rt.activatedStateID !== undefined
        ? String(rt.activatedStateID)
        : '';
      const raw = await B.showDialog({
        title: '⇄ Đồng bộ kích thước Track',
        message: 'Nhập Tracking ID để đồng bộ L×W×H cho cả track:\n' +
          '• Nhập ID (VD: 3) để lấy kích thước box #3 ở frame hiện tại\n' +
          '• Hoặc nhập "ID L W H" (VD: 3 4.5 1.85 1.55) để đặt trực tiếp',
        input: { value: defaultVal, placeholder: '3  hoặc  3 4.5 1.85 1.55' },
        confirmText: 'Đồng bộ',
      });
      if (raw === null) return null;
      const parsed = M.parseTrackSyncInput(raw);
      if (!parsed) {
        setToast('Định dạng không hợp lệ. Nhập VD: 3 hoặc 3 4.5 1.85 1.55', 'warn');
        return null;
      }
      targetClientID = parsed.clientID;
      customDims = parsed.customDims;
    }

    const res = await B.syncTrackDimensionsById(activeStore, targetClientID, customDims, { preserveBottom: true });
    if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();

    if (res && res.ok) {
      logSmartAction('tool_sync_track', {
        clientID: res.clientID,
        label: res.label,
        updatedKeyframes: res.updatedKeyframes,
        totalKeyframes: res.totalKeyframes,
      }, [res.clientID]);
      const dimsStr = res.dims.map((n) => n.toFixed(2)).join('×');
      if (res.updatedKeyframes > 0) {
        setToast(
          `⇄ Track #${res.clientID} (${res.label}): đồng bộ ${dimsStr}m → ${res.updatedKeyframes}/${res.totalKeyframes} keyframe`,
          'ok',
          4500,
        );
      } else {
        setToast(
          `⇄ Track #${res.clientID}: cả ${res.totalKeyframes} keyframe đã cùng cỡ ${dimsStr}m`,
          'ok',
          3600,
        );
      }
    } else {
      const reason = res && res.reason;
      if (reason === 'not_track') {
        setToast(`Box #${targetClientID} là Shape (1 frame), không phải Track`, 'warn');
      } else if (reason === 'locked') {
        setToast(`Track #${targetClientID} đang bị khóa (Lock) — mở khóa trước khi đồng bộ`, 'warn');
      } else if (reason === 'not_found') {
        setToast(`Không tìm thấy Tracking ID #${targetClientID} trong job này`, 'warn');
      } else {
        setToast(`Không thể đồng bộ kích thước Track #${targetClientID}`, 'warn');
      }
    }
    return res;
  }

  function matchCvatIssueToCuboid(issue, cuboids) {
    if (!issue || !Array.isArray(cuboids) || !cuboids.length) return null;
    const firstMsg = (issue.comments && issue.comments[0] && issue.comments[0].message) || '';
    const idMatch = String(firstMsg).match(/ID:#(\d+)/);
    if (idMatch) {
      const parsedId = Number.parseInt(idMatch[1], 10);
      const byServerId = cuboids.find(
        (c) => c && (c.serverID === parsedId || (c.stateRef && c.stateRef.serverID === parsedId)),
      );
      if (byServerId) return byServerId;
    }
    if (Array.isArray(issue.position) && issue.position.length >= 2) {
      const px = Number(issue.position[0]);
      const py = Number(issue.position[1]);
      if (Number.isFinite(px) && Number.isFinite(py)) {
        let best = null;
        let bestDist = 3.0;
        for (const c of cuboids) {
          if (!c || !Array.isArray(c.points) || c.points.length < 3) continue;
          const d = Math.hypot(c.points[0] - px, c.points[1] - py);
          if (d < bestDist) {
            bestDist = d;
            best = c;
          }
        }
        if (best) return best;
      }
    }
    return null;
  }

  function formatCvatIssueDetail(rawMsg) {
    return String(rawMsg || '')
      .replace(/^\[SelfCheck\]\[[^\]]+\]\s*/i, '')
      .replace(/\s*\|\s*ID:#\d+\s*/g, ' ')
      .trim();
  }

  function collectFrameCvatIssues(rt, cuboids) {
    if (!activeStore || typeof B.getOpenCvatIssues !== 'function') return [];
    const { frameOpen } = B.getOpenCvatIssues(activeStore);
    if (!Array.isArray(frameOpen) || !frameOpen.length) return [];
    const out = [];
    for (const iss of frameOpen) {
      if (!iss || iss.resolved) continue;
      const rawMsg = (iss.comments && iss.comments[0] && iss.comments[0].message) || `Issue #${iss.id || '?'}`;
      const matched = matchCvatIssueToCuboid(iss, cuboids);
      const isHigh = /ƯU TIÊN|length < width|ngoài khoảng|lơ lửng|chìm|rất ít điểm/i.test(rawMsg);
      out.push({
        source: 'cvat',
        issueId: iss.id,
        cvatIssue: iss,
        clientID: matched ? matched.clientID : null,
        label: matched ? matched.label : 'Issue',
        tag: isHigh ? 'ISSUE!' : 'ISSUE',
        severity: isHigh ? 120 : 100,
        detail: formatCvatIssueDetail(rawMsg) || `Issue #${iss.id}`,
        orphaned: !matched,
      });
    }
    out.sort((a, b) => b.severity - a.severity || (Number(a.issueId) || 0) - (Number(b.issueId) || 0));
    return out;
  }

  function scanCurrentFrameIssuesBreakdown() {
    if (!activeStore) return { unified: [], cvatItems: [], geoItems: [] };
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return { unified: [], cvatItems: [], geoItems: [] };
    const { positions, rawGroundZ, zOffset, settings } = getPositionsAndGround(rt);
    const cuboids = B.getCuboidsWithLiveTransforms(activeStore, rt.canvasInstance).filter((c) => !c.isLive);
    const cvatItems = collectFrameCvatIssues(rt, cuboids);
    const coveredIds = new Set(
      cvatItems
        .map((item) => item.clientID)
        .filter((cid) => cid !== null && cid !== undefined),
    );
    const rawGeo = M.scanFrameQualityIssues(
      cuboids,
      positions,
      rawGroundZ,
      Number(settings.highlightOutOfRangeM) || 50,
      { groundZOffset: zOffset },
    );
    const dismissedSet = getDismissedSetForJob(getCurrentJobKey(rt));
    const geoItems = rawGeo.filter(
      (item) => !coveredIds.has(item.clientID) && !dismissedSet.has(makeGeoDismissKey(rt.frameNumber, item.clientID, item.tag)),
    );
    return {
      unified: [...cvatItems, ...geoItems],
      cvatItems,
      geoItems,
    };
  }

  function scanCurrentFrameIssues() {
    return scanCurrentFrameIssuesBreakdown().unified;
  }

  function getQAIssueSummary() {
    if (!activeStore) {
      return {
        frameCount: 0,
        frameCvatCount: 0,
        frameGeoCount: 0,
        jobCvatOpenCount: 0,
        otherFrameCvatCount: 0,
        dismissedFrameCount: 0,
        dismissedJobCount: 0,
      };
    }
    const rt = B.get3DRuntime(activeStore);
    const { unified, cvatItems, geoItems } = scanCurrentFrameIssuesBreakdown();
    const cvatInfo = typeof B.getOpenCvatIssues === 'function'
      ? B.getOpenCvatIssues(activeStore)
      : { frameOpen: [], allOpen: [] };
    const jobCvatOpenCount = Array.isArray(cvatInfo.allOpen) ? cvatInfo.allOpen.length : 0;
    const frameCvatCount = cvatItems.length;
    const dismissedSet = rt ? getDismissedSetForJob(getCurrentJobKey(rt)) : new Set();
    const prefix = rt ? `${Number(rt.frameNumber) || 0}|` : '';
    let dismissedFrameCount = 0;
    if (prefix) {
      for (const dk of dismissedSet) {
        if (dk.startsWith(prefix)) dismissedFrameCount++;
      }
    }
    return {
      frameCount: unified.length,
      frameCvatCount,
      frameGeoCount: geoItems.length,
      jobCvatOpenCount,
      otherFrameCvatCount: Math.max(0, jobCvatOpenCount - frameCvatCount),
      dismissedFrameCount,
      dismissedJobCount: dismissedSet.size,
    };
  }

  function jumpNextQAIssue() {
    if (!activeStore) return null;
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return null;
    const issues = scanCurrentFrameIssues();
    if (!issues.length) {
      qaCursor = -1;
      lastQaTargetId = null;
      lastQaIssueObj = null;
      lastQaItem = null;
      const cvatInfo = typeof B.getOpenCvatIssues === 'function' ? B.getOpenCvatIssues(activeStore) : { allOpen: [] };
      const allOpen = Array.isArray(cvatInfo.allOpen) ? cvatInfo.allOpen : [];
      if (allOpen.length > 0 && typeof B.changeFrame === 'function') {
        const frameSet = Array.from(new Set(allOpen.map((iss) => Number(iss.frame)).filter((f) => Number.isInteger(f) && f >= 0)))
          .sort((a, b) => a - b);
        const nextFrame = frameSet.find((f) => f > rt.frameNumber) ?? frameSet[0];
        if (Number.isInteger(nextFrame) && nextFrame !== rt.frameNumber) {
          B.changeFrame(activeStore, nextFrame);
          setToast(`⚑ Frame này sạch! Chuyển sang Frame #${nextFrame} (còn ${allOpen.length} CVAT Issue mở)`, 'info', 4500);
          emitQaBadgeUpdate();
          return null;
        }
      }
      setToast('✓ QA Frame OK: Không phát hiện lỗi nào', 'ok');
      emitQaBadgeUpdate();
      return null;
    }
    qaCursor = (qaCursor + 1) % issues.length;
    const issue = issues[qaCursor];
    lastQaItem = issue;
    lastQaTargetId = issue.clientID !== undefined ? issue.clientID : null;
    lastQaIssueObj = issue.source === 'cvat' ? issue.cvatIssue : null;
    lastQaUntilMs = Date.now() + 5000;

    if (issue.clientID !== null && issue.clientID !== undefined) {
      const logger = window.__CVAT3DPRO_LOGGER__;
      if (logger && typeof logger.markRecentSelection === 'function') {
        logger.markRecentSelection(issue.clientID);
      }
      if (typeof B.focusCuboid === 'function') {
        B.focusCuboid(activeStore, issue.clientID);
      } else {
        B.activateCuboid(activeStore, issue.clientID);
        const bag = B.findCanvas3DViewsAndObjects(rt.canvasInstance);
        if (bag && bag.canvasViewObj && typeof bag.canvasViewObj.focusObjectByClientId === 'function') {
          try {
            bag.canvasViewObj.focusObjectByClientId(issue.clientID);
          } catch {
            // ignore if unavailable on host
          }
        }
      }
    }

    if (issue.source === 'cvat') {
      if (issue.orphaned) {
        setToast(
          `⚑ Issue ${qaCursor + 1}/${issues.length} [box đã xóa]: ${issue.detail} — Shift+I để đóng Issue`,
          'warn',
          5500,
        );
      } else {
        setToast(
          `⚑ Issue ${qaCursor + 1}/${issues.length}: ${issue.detail} (Shift+I: Đã sửa)`,
          'warn',
          5500,
        );
      }
    } else {
      setToast(
        `✓ QA ${qaCursor + 1}/${issues.length}: [${issue.tag}] #${issue.clientID} ${issue.label} — ${issue.detail} (Shift+I: Tắt lỗi)`,
        'warn',
        5000,
      );
    }
    logSmartAction('tool_qa_jump', {
      clientID: issue.clientID !== undefined ? issue.clientID : null,
      label: issue.label || '',
      source: issue.source || 'geo',
      tag: issue.tag || '',
    });
    emitQaBadgeUpdate();
    return issue;
  }

  async function resolveActiveCvatIssue() {
    if (!activeStore) return false;
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return false;
    const { unified, cvatItems, geoItems } = scanCurrentFrameIssuesBreakdown();
    let targetItem = null;

    // 1. Currently focused QA item (CVAT issue or geometric QA alert)
    if (lastQaItem) {
      if (lastQaItem.source === 'cvat') {
        targetItem = cvatItems.find((item) => item.issueId === lastQaItem.issueId) || null;
      } else {
        targetItem = geoItems.find(
          (item) => item.clientID === lastQaItem.clientID && item.tag === lastQaItem.tag,
        ) || null;
      }
    }

    // 2. Fallback matching selected cuboid on scene
    if (!targetItem && rt.activatedStateID !== null && rt.activatedStateID !== undefined) {
      targetItem = cvatItems.find((item) => item.clientID === rt.activatedStateID)
        || geoItems.find((item) => item.clientID === rt.activatedStateID)
        || null;
    }

    // 3. Manual CVAT Online issue fallback (even if orphaned / missing ID:# marker)
    if (!targetItem && cvatItems.length > 0) {
      targetItem = cvatItems[0];
    }

    // 4. Single open geometric QA fallback when only 1 issue remains on frame
    if (!targetItem && geoItems.length === 1) {
      targetItem = geoItems[0];
    }

    if (!targetItem || !unified.length) {
      setToast('Không có lỗi mở trên hộp đang chọn (bấm I để nhảy tới lỗi, rồi Shift+I để tắt)', 'info', 3500);
      return false;
    }

    if (targetItem.source === 'cvat') {
      const targetIssue = targetItem.cvatIssue;
      const ok = typeof B.resolveCvatIssue === 'function' ? await B.resolveCvatIssue(activeStore, targetIssue) : false;
      if (!ok) {
        setToast(`Không thể cập nhật Issue #${targetIssue.id} trên CVAT`, 'warn');
        return false;
      }
      logSmartAction('tool_issue_resolve', { issueId: targetIssue.id });
      lastQaIssueObj = null;
      lastQaItem = null;
      qaCursor = Math.max(-1, qaCursor - 1);
      emitQaBadgeUpdate();
      const remaining = scanCurrentFrameIssues();
      if (remaining.length > 0) {
        jumpNextQAIssue();
        setToast(`✓ Đã đánh dấu xong Issue #${targetIssue.id} (còn ${remaining.length} mục trên frame)`, 'ok', 3800);
      } else {
        lastQaTargetId = null;
        setToast(`✓ Đã đánh dấu xong Issue #${targetIssue.id} — Frame này sạch! (Bấm I qua frame tiếp)`, 'ok', 4200);
      }
      return true;
    }

    // Manual dismiss of geometric QA warning (source === 'geo')
    dismissGeoIssue(getCurrentJobKey(rt), rt.frameNumber, targetItem.clientID, targetItem.tag);
    logSmartAction('tool_qa_dismiss', {
      clientID: targetItem.clientID,
      label: targetItem.label || '',
      tag: targetItem.tag || '',
    });
    lastQaIssueObj = null;
    lastQaItem = null;
    qaCursor = Math.max(-1, qaCursor - 1);
    emitQaBadgeUpdate();
    const remaining = scanCurrentFrameIssues();
    if (remaining.length > 0) {
      jumpNextQAIssue();
      setToast(
        `✓ Đã tắt lỗi [${targetItem.tag}] #${targetItem.clientID} (còn ${remaining.length} mục · Alt+Click QA để khôi phục)`,
        'ok',
        4000,
      );
    } else {
      lastQaTargetId = null;
      setToast(
        `✓ Đã tắt lỗi [${targetItem.tag}] #${targetItem.clientID} — Frame này sạch! (Alt+Click QA để khôi phục)`,
        'ok',
        4200,
      );
    }
    return true;
  }

  async function deleteOutOfRangeBoxes() {
    if (!activeStore) return 0;
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return 0;
    const settings = B.getSettings();
    const limitM = Number(settings.highlightOutOfRangeM) > 0 ? Number(settings.highlightOutOfRangeM) : 50;

    const victims = rt.states.filter((st) => {
      if (!st || st.shapeType !== 'cuboid' || st.lock || st.hidden || st.outside || !st.points || st.points.length < 9) {
        return false;
      }
      return Math.hypot(st.points[0] || 0, st.points[1] || 0) > limitM;
    });

    if (!victims.length) {
      setToast(`Không có box nào vượt >${limitM}m ở frame hiện tại`, 'ok');
      return 0;
    }

    const ok = await B.showDialog({
      title: `✕ Xóa box ngoài ${limitM}m`,
      message: `Xóa ${victims.length} cuboid nằm ngoài bán kính > ${limitM}m ở frame #${rt.frameNumber}?\n(Có thể hoàn tác bằng Ctrl+Z trên bản hỗ trợ undo)`,
      confirmText: `Xóa ${victims.length} box`,
      danger: true,
    });
    if (!ok) return 0;

    const deleted = await B.deleteCuboidsByClientIDs(
      activeStore,
      victims.map((v) => v.clientID),
    );
    if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    if (deleted > 0) {
      logSmartAction('tool_delete_out_of_range', { count: deleted, limitM });
    }
    setToast(`✕ Đã xóa ${deleted} box >${limitM}m`, 'ok');
    return deleted;
  }

  // ---- Extend a track to the current frame (object turned out to appear earlier / later than its first keyframe) ----
  let lastSelectedTrack = null; // { clientID, label, jobKey }

  function rememberSelectedTrack(rt) {
    if (!rt || rt.activatedStateID === null || rt.activatedStateID === undefined) return;
    const st = (rt.states || []).find((s) => s && s.clientID === rt.activatedStateID);
    if (st && st.objectType === 'track') {
      lastSelectedTrack = {
        clientID: st.clientID,
        label: (st.label && st.label.name) || 'Object',
        jobKey: `${rt.job.taskId || 0}:${rt.job.id}`,
      };
    }
  }

  async function extendTrackHere(opts = {}) {
    if (!activeStore) return null;
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return null;
    rememberSelectedTrack(rt);
    const jobKey = `${rt.job.taskId || 0}:${rt.job.id}`;
    const candidates = typeof B.listOutsideTracksAtFrame === 'function'
      ? await B.listOutsideTracksAtFrame(activeStore, rt.frameNumber)
      : [];
    if (!candidates.length) {
      setToast(`Không có track nào bị ẩn ở frame #${rt.frameNumber} để kéo về đây`, 'warn');
      return null;
    }
    const remembered = lastSelectedTrack && lastSelectedTrack.jobKey === jobKey
      ? candidates.find((c) => c.clientID === lastSelectedTrack.clientID)
      : null;

    let target = !opts.promptForId ? (remembered || (candidates.length === 1 ? candidates[0] : null)) : null;
    if (!target) {
      const list = candidates
        .slice(0, 12)
        .map((c) => `#${c.clientID} ${c.label}${c.first !== null ? ` (bắt đầu F${c.first})` : ''}`)
        .join('\n');
      const raw = await B.showDialog({
        title: `↤ Kéo track về frame #${rt.frameNumber}`,
        message: `Nhập ID track cần hiện ở frame này (giữ nguyên ID & kích thước, có thể Undo):\n${list}`,
        input: { value: String((remembered || candidates[0]).clientID), placeholder: 'VD: 3' },
        confirmText: 'Kéo về đây',
      });
      if (raw === null) return null;
      const id = Number(String(raw).trim().replace(/^#/, ''));
      target = candidates.find((c) => c.clientID === id) || null;
      if (!target) {
        setToast(`Track #${raw} không bị ẩn ở frame này (hoặc không tồn tại)`, 'warn');
        return null;
      }
    }

    const res = await B.extendTrackToFrame(activeStore, target.clientID, rt.frameNumber);
    if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    if (res && res.ok) {
      logSmartAction('tool_extend_track', {
        clientID: res.clientID,
        frame: res.frame,
        fromFrame: res.fromFrame,
        direction: res.direction,
      }, [res.clientID]);
      try { B.activateCuboid(activeStore, res.clientID); } catch { /* ignore */ }
      setToast(
        res.direction === 'back' && res.fromFrame !== null
          ? `↤ Track #${res.clientID} (${res.label}) giờ bắt đầu từ F${res.frame} (trước là F${res.fromFrame}) — chỉnh lại vị trí box ở frame này nếu cần`
          : `↦ Track #${res.clientID} (${res.label}) đã hiện lại ở F${res.frame}`,
        'ok',
        5000,
      );
    } else {
      const reason = res && res.reason;
      const msg = {
        locked: `Track #${target.clientID} đang bị khóa (Lock)`,
        not_track: `#${target.clientID} là Shape 1 frame, không phải Track`,
        already_visible: `Track #${target.clientID} đã hiện ở frame này`,
      }[reason] || `Không kéo được track #${target.clientID}`;
      setToast(msg, 'warn');
    }
    return res;
  }

  function seedKnownCuboids(store) {
    const rt = store ? B.get3DRuntime(store) : null;
    if (!rt) return;
    trackedJobKey = `${rt.job.taskId || 0}:${rt.job.id}`;
    trackedFrameNum = rt.frameNumber;
    knownClientIDs.clear();
    for (const st of rt.states || []) {
      if (st && st.shapeType === 'cuboid' && st.clientID !== null && st.clientID !== undefined) {
        knownClientIDs.add(st.clientID);
      }
    }
  }

  function handleStoreChangeForAutoOrient(store) {
    const rt = store ? B.get3DRuntime(store) : null;
    if (!rt) return;
    rememberSelectedTrack(rt);
    const jobKey = `${rt.job.taskId || 0}:${rt.job.id}`;
    if (jobKey !== trackedJobKey || rt.frameNumber !== trackedFrameNum) {
      if (jobKey !== trackedJobKey) {
        knownClientIDs.clear();
        orientingIds.clear();
      }
      qaCursor = -1;
      lastQaTargetId = null;
      lastQaIssueObj = null;
      lastQaItem = null;
      lastSpawnGroundAnchor = null;
      drawAssistState = null;
      trackedJobKey = jobKey;
      trackedFrameNum = rt.frameNumber;
      for (const st of rt.states || []) {
        if (st && st.shapeType === 'cuboid' && st.clientID !== null && st.clientID !== undefined) {
          knownClientIDs.add(st.clientID);
        }
      }
      emitQaBadgeUpdate();
      return;
    }

    const settings = B.getSettings();
    const targetDeg = M.normalizeYawDeg(settings.newBoxYawDeg || 0);
    const spawnGroundEnabled = settings.autoGroundOnSpawn !== false;
    const spawnPriorEnabled = settings.autoPriorOnSpawn === true;
    const spawnFitEnabled = settings.autoFitOnSpawn === true;
    const spawnYawEnabled = Math.abs(targetDeg) >= 0.05;
    let sceneInfo = null;

    for (const st of rt.states || []) {
      if (!st || st.shapeType !== 'cuboid' || st.clientID === null || st.clientID === undefined) continue;
      if (knownClientIDs.has(st.clientID)) continue;
      knownClientIDs.add(st.clientID);

      if (!spawnGroundEnabled && !spawnPriorEnabled && !spawnFitEnabled && !spawnYawEnabled) continue;
      if (st.lock || st.pinned || st.hidden || st.outside || !st.points || st.points.length < 9) continue;
      if (orientingIds.has(st.clientID)) continue;

      const now = Date.now();
      const freshAnchor = lastSpawnGroundAnchor
        && lastSpawnGroundAnchor.jobKey === jobKey
        && lastSpawnGroundAnchor.frameNumber === rt.frameNumber
        && (now - lastSpawnGroundAnchor.tsMs) <= 2000
        ? lastSpawnGroundAnchor
        : null;
      const wasRecentlyDrawing = (now - lastDrawActiveMs) <= 2000;

      if (!sceneInfo) {
        const g = getPositionsAndGround(rt);
        const surf = g.positions ? M.getCachedGroundSurface(g.positions) : null;
        sceneInfo = { ...g, surface: surf };
      }
      const { positions, surface, rawGroundZ, zOffset } = sceneInfo;
      const livePts = getLivePointsForState(rt, st);

      let doGround = false;
      if (freshAnchor && freshAnchor.altBypass) {
        doGround = false;
      } else if (spawnGroundEnabled) {
        const defaultTilt = Math.abs(Number(livePts[3]) || 0) < 0.02 && Math.abs(Number(livePts[4]) || 0) < 0.02;
        const localGz = M.sampleGroundSurfaceZ(surface, livePts[0], livePts[1], rawGroundZ) + zOffset;
        const liftAbs = Math.abs((Number(livePts[2]) - Math.abs(Number(livePts[8]) || 0) * 0.5) - localGz);
        doGround = Boolean(
          freshAnchor
          || (wasRecentlyDrawing && (surface || positions))
          || (positions && defaultTilt && liftAbs > 0.12),
        );
      }

      const res = M.computeSpawnGroundedPoints(livePts, {
        anchor: doGround ? freshAnchor : null,
        positions,
        surface,
        rawGroundZ,
        groundZOffset: zOffset,
        autoGround: doGround,
        tiltToSlope: settings.tiltBoxToGround !== false,
        autoPrior: spawnPriorEnabled && Boolean(freshAnchor || wasRecentlyDrawing),
        autoFit: spawnFitEnabled && Boolean(freshAnchor || wasRecentlyDrawing),
        labelName: (st.label && st.label.name) || '',
        newBoxYawDeg: targetDeg,
        forceGroundSnap: doGround,
      });

      if (freshAnchor) {
        lastSpawnGroundAnchor = null;
      }
      if (!res.changed) continue;

      orientingIds.add(st.clientID);
      logSmartAction('tool_spawn_assist', {
        clientID: st.clientID,
        label: (st.label && st.label.name) || '',
        groundSnapped: res.groundSnapped,
        usedAnchor: res.usedAnchor,
        tilted: res.tilted,
        priorApplied: res.priorApplied,
        fitApplied: res.fitApplied,
        oriented: res.oriented,
        targetDeg,
      }, [st.clientID]);
      Promise.resolve(B.updateCuboidPoints(store, st, res.points)).finally(() => {
        orientingIds.delete(st.clientID);
      });
      if (window.__CVAT3DPRO_PROJ2D__) {
        if (typeof window.__CVAT3DPRO_PROJ2D__.syncIfDirty === 'function') window.__CVAT3DPRO_PROJ2D__.syncIfDirty(store);
        else window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
      }
      const tags = [];
      if (res.groundSnapped) tags.push(res.tilted ? 'bám đất & dốc' : 'bám đất');
      if (res.priorApplied) tags.push('cỡ chuẩn');
      if (res.fitApplied) tags.push(`Fit ${res.inlierCount}pts`);
      if (res.oriented) tags.push(`hướng ${targetDeg > 0 ? '+' : ''}${targetDeg}°`);
      if (tags.length) {
        setToast(`⌖ Box mới #${st.clientID}: ${tags.join(' · ')}`, 'ok', 2800);
      }
    }
  }

  async function rotateSelectedYawByDeg(deltaDeg, allOnFrame = false) {
    if (!activeStore) return 0;
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return 0;
    const candidates = allOnFrame
      ? rt.states.filter((s) => s && s.shapeType === 'cuboid' && !s.lock && !s.hidden && !s.outside && !s.pinned && s.points && s.points.length >= 9)
      : [getSelectedMutableState(rt)].filter(Boolean);
    if (!candidates.length) {
      setToast('Chọn 1 cuboid trước khi xoay hướng Yaw', 'warn');
      return 0;
    }

    const updates = [];
    for (const st of candidates) {
      const basePts = getLivePointsForState(rt, st);
      const nextPts = M.rotateCuboidYawByDeg(basePts, deltaDeg);
      updates.push({ stateObj: st, nextPoints: nextPts });
    }
    const logger = window.__CVAT3DPRO_LOGGER__;
    if (logger && typeof logger.markToolTarget === 'function') {
      updates.forEach((u) => logger.markToolTarget(u.stateObj.clientID));
    }
    let saved = 0;
    if (updates.length > 1 && typeof B.updateCuboidsPointsBatch === 'function') {
      saved = await B.updateCuboidsPointsBatch(activeStore, updates);
    } else {
      for (const item of updates) {
        if (await B.updateCuboidPoints(activeStore, item.stateObj, item.nextPoints)) saved++;
      }
    }
    if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    if (saved > 0) {
      logSmartAction('tool_rotate_yaw', {
        clientID: updates.length === 1 ? updates[0].stateObj.clientID : null,
        label: updates.length === 1 && updates[0].stateObj.label ? updates[0].stateObj.label.name : '',
        deltaDeg,
        allOnFrame: Boolean(allOnFrame),
        count: saved,
      });
      const sign = deltaDeg > 0 ? '+' : '';
      if (updates.length === 1) {
        const yawDeg = M.normalizeYawDeg((updates[0].nextPoints[5] * 180) / Math.PI);
        setToast(`↻ Xoay ${sign}${deltaDeg}° → ${yawDeg > 0 ? '+' : ''}${yawDeg}°`, 'info', 2200);
      } else {
        setToast(`↻ Đã xoay ${saved} box thêm ${sign}${deltaDeg}°`, 'ok', 2600);
      }
    }
    return saved;
  }

  function captureNewBoxYawFromSelected() {
    if (!activeStore) return null;
    const rt = B.get3DRuntime(activeStore);
    const st = getSelectedMutableState(rt);
    if (!st) {
      setToast('Chọn 1 cuboid mẫu để lấy góc Guideline (⌖ Lấy góc)', 'warn');
      return null;
    }
    const livePts = getLivePointsForState(rt, st);
    const deg = M.normalizeYawDeg(((Number(livePts[5]) || 0) * 180) / Math.PI);
    B.updateSettings({ newBoxYawDeg: deg });
    logSmartAction('tool_capture_yaw', { clientID: st.clientID, deg });
    setToast(`⌖ Hướng tạo box mới = ${deg > 0 ? '+' : ''}${deg}° (lấy từ #${st.clientID})`, 'ok', 3200);
    return deg;
  }

  async function applyNewBoxYawToSelected() {
    if (!activeStore) return false;
    const rt = B.get3DRuntime(activeStore);
    const st = getSelectedMutableState(rt);
    if (!st) {
      setToast('Chọn 1 cuboid trước khi áp góc Guideline', 'warn');
      return false;
    }
    const targetDeg = M.normalizeYawDeg(B.getSettings().newBoxYawDeg || 0);
    const livePts = getLivePointsForState(rt, st);
    let nextPts = null;
    if (Math.abs(targetDeg) < 0.05) {
      nextPts = [...livePts];
      nextPts[5] = 0;
    } else {
      nextPts = M.computeSpawnOrientedPoints(livePts, targetDeg, { force: true }).points;
    }
    logSmartAction('tool_apply_spawn_yaw', {
      clientID: st.clientID,
      label: (st.label && st.label.name) || '',
      targetDeg,
    }, [st.clientID]);
    await B.updateCuboidPoints(activeStore, st, nextPts);
    if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    setToast(`⌖ Đã đặt hướng box #${st.clientID} → ${targetDeg > 0 ? '+' : ''}${targetDeg}°`, 'ok', 2400);
    return true;
  }

  function updatePerspPointerFromEvent(ev) {
    if (!ev) return;
    altKeyHeld = Boolean(ev.altKey);
    if (!activeStore || !Number.isFinite(ev.clientX) || !Number.isFinite(ev.clientY)) return;
    const rt = B.get3DRuntime(activeStore);
    const bag = rt ? B.findCanvas3DViewsAndObjects(rt.canvasInstance) : null;
    const perspEl = (bag && bag.views && bag.views.perspective && bag.views.perspective.renderer && bag.views.perspective.renderer.domElement)
      || (typeof document !== 'undefined' ? document.querySelector('.cvat-canvas3d-perspective canvas') : null);
    if (!perspEl || typeof perspEl.getBoundingClientRect !== 'function') {
      lastPerspPointer.inside = false;
      return;
    }
    const rect = perspEl.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      lastPerspPointer.inside = false;
      return;
    }
    const inside = ev.clientX >= rect.left && ev.clientX <= rect.right && ev.clientY >= rect.top && ev.clientY <= rect.bottom;
    if (!inside) {
      lastPerspPointer.inside = false;
      return;
    }
    lastPerspPointer = {
      ndcX: ((ev.clientX - rect.left) / rect.width) * 2 - 1,
      ndcY: -(((ev.clientY - rect.top) / rect.height) * 2 - 1),
      inside: true,
      tsMs: Date.now(),
    };
  }

  // Tell the 2D overlay the draft box is gone (draw cancelled with Esc, or the box was created)
  let drawPreviewDispatched = false;
  function clearDispatchedDrawPreview() {
    if (!drawPreviewDispatched) return;
    drawPreviewDispatched = false;
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
    try {
      window.dispatchEvent(new CustomEvent('cvat:3d-live-preview', { detail: { mode: 'none' } }));
    } catch {
      // ignore in mock contexts
    }
  }

  function syncDrawPreviewToGround(store, pointerOverride = null) {
    const useStore = store || activeStore;
    const rt = useStore ? B.get3DRuntime(useStore) : null;
    if (!rt) {
      drawAssistState = null;
      return null;
    }
    const { bag, positions, rawGroundZ, zOffset, settings } = getPositionsAndGround(rt);
    const m = bag && bag.cube && bag.cube.perspective;
    if (!m || !m.parent || m.visible === false || !m.position || !m.scale) {
      drawAssistState = null;
      clearDispatchedDrawPreview();
      return null;
    }

    lastDrawActiveMs = Date.now();
    const useAlt = pointerOverride && typeof pointerOverride.altKey === 'boolean'
      ? pointerOverride.altKey
      : altKeyHeld;
    const hasPtr = pointerOverride
      ? (Number.isFinite(pointerOverride.ndcX) && Number.isFinite(pointerOverride.ndcY))
      : lastPerspPointer.inside;
    const ndcX = pointerOverride ? pointerOverride.ndcX : lastPerspPointer.ndcX;
    const ndcY = pointerOverride ? pointerOverride.ndcY : lastPerspPointer.ndcY;

    const surface = positions ? M.getCachedGroundSurface(positions) : null;
    const l = Math.abs(m.scale.x) || 1;
    const w = Math.abs(m.scale.y) || 1;
    const h = Math.abs(m.scale.z) || 1;
    const rx = (m.rotation && m.rotation.x) || 0;
    const ry = (m.rotation && m.rotation.y) || 0;
    const rz = (m.rotation && m.rotation.z) || 0;
    const autoGroundOn = settings.autoGroundOnSpawn !== false;
    const jobKey = getCurrentJobKey(rt);
    const oldX = Number(m.position.x) || 0;
    const oldY = Number(m.position.y) || 0;
    const oldZ = Number(m.position.z) || 0;

    let locked = false;
    let horizonClamped = false;
    let groundZ = M.sampleGroundSurfaceZ(surface, oldX, oldY, rawGroundZ) + zOffset;

    if (autoGroundOn && !useAlt) {
      const cam = bag.views && bag.views.perspective && bag.views.perspective.camera;
      let rayMatched = false;
      if (cam && hasPtr) {
        if (typeof cam.updateMatrixWorld === 'function') cam.updateMatrixWorld();
        const mw = cam.matrixWorld && cam.matrixWorld.elements;
        const vm = cam.matrixWorldInverse && cam.matrixWorldInverse.elements;
        const pm = cam.projectionMatrix && cam.projectionMatrix.elements;
        const ray = M.computeCameraRayFromNdc(ndcX, ndcY, mw, pm, vm);
        if (ray) {
          const hit = M.intersectCameraRayWithGroundSurface(ray.origin, ray.dir, surface, rawGroundZ, {
            zOffset,
            maxRadius: 65,
          });
          if (hit && hit.ok) {
            m.position.x = hit.x;
            m.position.y = hit.y;
            m.position.z = hit.z + h * 0.5;
            groundZ = hit.z;
            locked = true;
            horizonClamped = Boolean(hit.horizonClamped);
            rayMatched = true;
          }
        }
      }
      if (!rayMatched) {
        m.position.z = groundZ + h * 0.5;
        locked = true;
      }

      if (bag.cube) {
        for (const key of ['top', 'side', 'front']) {
          const sibling = bag.cube[key];
          if (sibling && sibling.position) {
            sibling.position.x = m.position.x;
            sibling.position.y = m.position.y;
            sibling.position.z = m.position.z;
            if (typeof sibling.updateMatrixWorld === 'function') sibling.updateMatrixWorld(true);
          }
        }
      }
      if (typeof m.updateMatrixWorld === 'function') m.updateMatrixWorld(true);

      const moved = Math.hypot(m.position.x - oldX, m.position.y - oldY, m.position.z - oldZ) > 1e-4;
      if (moved && cam && bag.views && bag.views.perspective && bag.views.perspective.renderer
        && typeof bag.views.perspective.renderer.render === 'function' && bag.views.perspective.scene) {
        try {
          bag.views.perspective.renderer.render(bag.views.perspective.scene, cam);
        } catch {
          // ignore render errors in partial/mock Three environments
        }
      }

      lastSpawnGroundAnchor = {
        x: m.position.x,
        y: m.position.y,
        groundZ,
        jobKey,
        frameNumber: rt.frameNumber,
        tsMs: Date.now(),
        altBypass: false,
        horizonClamped,
      };
    } else if (useAlt) {
      lastSpawnGroundAnchor = {
        x: m.position.x,
        y: m.position.y,
        groundZ,
        jobKey,
        frameNumber: rt.frameNumber,
        tsMs: Date.now(),
        altBypass: true,
        horizonClamped: false,
      };
    }

    const previewPts = [
      m.position.x, m.position.y, m.position.z,
      rx, ry, rz,
      l, w, h,
    ];
    const liftM = (m.position.z - h * 0.5) - groundZ;
    let slopeDeg = 0;
    if (surface && surface.ok && typeof M.computeGroundSlopeTiltForCuboid === 'function') {
      const tiltInfo = M.computeGroundSlopeTiltForCuboid(m.position.x, m.position.y, rz, surface, rawGroundZ);
      if (tiltInfo && tiltInfo.tilted) {
        slopeDeg = Math.round(Math.hypot(tiltInfo.localRollDeg || 0, tiltInfo.localPitchDeg || 0) * 10) / 10;
      }
    }

    drawAssistState = {
      active: true,
      locked,
      altBypass: useAlt,
      autoGroundOn,
      points: previewPts,
      groundZ,
      liftM,
      horizonClamped,
      slopeDeg,
    };

    if (locked && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      try {
        window.dispatchEvent(new CustomEvent('cvat:3d-live-preview', {
          detail: { mode: 'draw', points: previewPts },
        }));
        drawPreviewDispatched = true;
      } catch {
        // ignore in mock contexts
      }
    }
    return drawAssistState;
  }

  function onSpawnPointerMove(ev) {
    updatePerspPointerFromEvent(ev);
    if (activeStore) syncDrawPreviewToGround(activeStore);
  }

  function onSpawnPointerDown(ev) {
    updatePerspPointerFromEvent(ev);
    if (activeStore) syncDrawPreviewToGround(activeStore);
  }

  function onSpawnKeyDown(ev) {
    if (ev && ev.key === 'Alt') {
      altKeyHeld = true;
      if (activeStore) syncDrawPreviewToGround(activeStore);
    }
  }

  function onSpawnKeyUp(ev) {
    if (ev && ev.key === 'Alt') {
      altKeyHeld = false;
      if (activeStore) syncDrawPreviewToGround(activeStore);
    }
  }

  function onSpawnBlur() {
    altKeyHeld = false;
  }

  function bindSpawnListeners() {
    if (spawnListenersBound || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    window.addEventListener('pointermove', onSpawnPointerMove, { passive: true });
    window.addEventListener('pointerdown', onSpawnPointerDown, { passive: true });
    window.addEventListener('keydown', onSpawnKeyDown, { passive: true });
    window.addEventListener('keyup', onSpawnKeyUp, { passive: true });
    window.addEventListener('blur', onSpawnBlur);
    spawnListenersBound = true;
  }

  function unbindSpawnListeners() {
    if (!spawnListenersBound || typeof window === 'undefined' || typeof window.removeEventListener !== 'function') return;
    window.removeEventListener('pointermove', onSpawnPointerMove);
    window.removeEventListener('pointerdown', onSpawnPointerDown);
    window.removeEventListener('keydown', onSpawnKeyDown);
    window.removeEventListener('keyup', onSpawnKeyUp);
    window.removeEventListener('blur', onSpawnBlur);
    spawnListenersBound = false;
  }

  function startSmartTools(store) {
    activeStore = store;
    qaCursor = -1;
    lastQaTargetId = null;
    lastQaIssueObj = null;
    lastQaItem = null;
    trackedJobKey = null;
    trackedFrameNum = null;
    lastSpawnGroundAnchor = null;
    drawAssistState = null;
    altKeyHeld = false;
    lastDrawActiveMs = 0;
    knownClientIDs.clear();
    orientingIds.clear();
    seedKnownCuboids(store);
    bindSpawnListeners();
    emitQaBadgeUpdate();
  }

  function stopSmartTools() {
    unbindSpawnListeners();
    activeStore = null;
    qaCursor = -1;
    lastQaTargetId = null;
    lastQaIssueObj = null;
    lastQaItem = null;
    trackedJobKey = null;
    trackedFrameNum = null;
    lastSpawnGroundAnchor = null;
    drawAssistState = null;
    altKeyHeld = false;
    lastDrawActiveMs = 0;
    knownClientIDs.clear();
    orientingIds.clear();
  }

  window.__CVAT3DPRO_SMART__ = {
    startSmartTools,
    stopSmartTools,
    handleStoreChangeForAutoOrient,
    handleStoreChangeForNewCuboid: handleStoreChangeForAutoOrient,
    syncDrawPreviewToGround,
    getDrawAssistState: () => drawAssistState,
    fitSelectedBox,
    alignSelectedYaw,
    snapSelectedLCorner,
    rotateSelectedYawByDeg,
    captureNewBoxYawFromSelected,
    applyNewBoxYawToSelected,
    applyPriorSize,
    copyDimensions,
    pasteDimensions,
    syncTrackDimensions,
    extendTrackHere,
    scanCurrentFrameIssues,
    getQAIssueSummary,
    jumpNextQAIssue,
    resolveActiveCvatIssue,
    dismissOrResolveActiveQAIssue: resolveActiveCvatIssue,
    restoreDismissedQAIssues,
    getDismissedQACount,
    deleteOutOfRangeBoxes,
    getToastState,
    notifyToast: setToast,
    getHighlightedQaTargetId,
  };
})();
