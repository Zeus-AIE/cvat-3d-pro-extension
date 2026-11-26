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

  let activeStore = null;
  let copiedDims = null; // [l, w, h]
  let qaCursor = -1;
  let lastQaTargetId = null;
  let lastQaUntilMs = 0;
  let lastToastMsg = '';
  let lastToastKind = 'info'; // 'info' | 'ok' | 'warn'
  let lastToastUntilMs = 0;
  let trackedJobKey = null;
  let trackedFrameNum = null;
  const knownClientIDs = new Set();
  const orientingIds = new Set();

  function setToast(msg, kind = 'info', durationMs = 3800) {
    lastToastMsg = msg;
    lastToastKind = kind;
    lastToastUntilMs = Date.now() + durationMs;
    window.dispatchEvent(new CustomEvent('cvat3dpro:toast', { detail: { msg, kind } }));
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
    await B.updateCuboidPoints(activeStore, st, nextPoints);
    if (window.__CVAT3DPRO_PROJ2D__) {
      if (typeof window.__CVAT3DPRO_PROJ2D__.syncIfDirty === 'function') window.__CVAT3DPRO_PROJ2D__.syncIfDirty(activeStore);
      else window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    }
    const degDelta = (res.deltaRad * 180) / Math.PI;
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

    const changed = typeof B.updateCuboidsPointsBatch === 'function'
      ? await B.updateCuboidsPointsBatch(activeStore, pendingUpdates)
      : 0;
    if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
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
      const raw = window.prompt(
        'Nhập Tracking ID để đồng bộ L×W×H cho cả track:\n' +
        '• Nhập ID (VD: 3) để lấy kích thước box #3 ở frame hiện tại\n' +
        '• Hoặc nhập "ID L W H" (VD: 3 4.5 1.85 1.55) để đặt trực tiếp',
        defaultVal,
      );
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

  function scanCurrentFrameIssues() {
    if (!activeStore) return [];
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return [];
    const { positions, rawGroundZ, zOffset, settings } = getPositionsAndGround(rt);
    const cuboids = B.getCuboidsWithLiveTransforms(activeStore, rt.canvasInstance).filter((c) => !c.isLive);
    return M.scanFrameQualityIssues(
      cuboids,
      positions,
      rawGroundZ,
      Number(settings.highlightOutOfRangeM) || 50,
      { groundZOffset: zOffset },
    );
  }

  function jumpNextQAIssue() {
    if (!activeStore) return null;
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return null;
    const issues = scanCurrentFrameIssues();
    if (!issues.length) {
      qaCursor = -1;
      lastQaTargetId = null;
      setToast('✓ QA Frame OK: Không phát hiện lỗi rõ ràng', 'ok');
      return null;
    }
    qaCursor = (qaCursor + 1) % issues.length;
    const issue = issues[qaCursor];
    lastQaTargetId = issue.clientID;
    lastQaUntilMs = Date.now() + 4500;

    B.activateCuboid(activeStore, issue.clientID);

    // Also try focusing perspective camera on the issue box if Canvas3dView exposes focusObjectByClientId
    const bag = B.findCanvas3DViewsAndObjects(rt.canvasInstance);
    if (bag && bag.canvasViewObj && typeof bag.canvasViewObj.focusObjectByClientId === 'function') {
      try {
        bag.canvasViewObj.focusObjectByClientId(issue.clientID);
      } catch {
        // ignore if unavailable on host
      }
    }

    setToast(`✓ QA ${qaCursor + 1}/${issues.length}: [${issue.tag}] #${issue.clientID} ${issue.label} — ${issue.detail}`, 'warn', 5000);
    return issue;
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

    const ok = window.confirm(
      `Xác nhận xóa ${victims.length} cuboid nằm ngoài bán kính > ${limitM}m ở frame #${rt.frameNumber}?\n(Có thể hoàn tác bằng Ctrl+Z trên bản hỗ trợ undo)`,
    );
    if (!ok) return 0;

    const deleted = await B.deleteCuboidsByClientIDs(
      activeStore,
      victims.map((v) => v.clientID),
    );
    if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    setToast(`✕ Đã xóa ${deleted} box >${limitM}m`, 'ok');
    return deleted;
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
    const jobKey = `${rt.job.taskId || 0}:${rt.job.id}`;
    if (jobKey !== trackedJobKey || rt.frameNumber !== trackedFrameNum) {
      if (jobKey !== trackedJobKey) {
        knownClientIDs.clear();
        orientingIds.clear();
      }
      trackedJobKey = jobKey;
      trackedFrameNum = rt.frameNumber;
      for (const st of rt.states || []) {
        if (st && st.shapeType === 'cuboid' && st.clientID !== null && st.clientID !== undefined) {
          knownClientIDs.add(st.clientID);
        }
      }
      return;
    }

    const targetDeg = M.normalizeYawDeg(B.getSettings().newBoxYawDeg || 0);
    for (const st of rt.states || []) {
      if (!st || st.shapeType !== 'cuboid' || st.clientID === null || st.clientID === undefined) continue;
      if (knownClientIDs.has(st.clientID)) continue;
      knownClientIDs.add(st.clientID);

      if (Math.abs(targetDeg) < 0.05) continue;
      if (st.lock || st.pinned || st.hidden || st.outside || !st.points || st.points.length < 9) continue;
      if (orientingIds.has(st.clientID)) continue;

      const livePts = getLivePointsForState(rt, st);
      const res = M.computeSpawnOrientedPoints(livePts, targetDeg);
      if (!res.changed) continue;

      orientingIds.add(st.clientID);
      Promise.resolve(B.updateCuboidPoints(store, st, res.points)).finally(() => {
        orientingIds.delete(st.clientID);
      });
      if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
      setToast(`⌖ Box mới #${st.clientID}: hướng ${targetDeg > 0 ? '+' : ''}${targetDeg}° theo Guideline`, 'ok', 2800);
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
    await B.updateCuboidPoints(activeStore, st, nextPts);
    if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
    setToast(`⌖ Đã đặt hướng box #${st.clientID} → ${targetDeg > 0 ? '+' : ''}${targetDeg}°`, 'ok', 2400);
    return true;
  }

  function startSmartTools(store) {
    activeStore = store;
    qaCursor = -1;
    lastQaTargetId = null;
    trackedJobKey = null;
    trackedFrameNum = null;
    knownClientIDs.clear();
    orientingIds.clear();
    seedKnownCuboids(store);
  }

  function stopSmartTools() {
    activeStore = null;
    qaCursor = -1;
    lastQaTargetId = null;
    trackedJobKey = null;
    trackedFrameNum = null;
    knownClientIDs.clear();
    orientingIds.clear();
  }

  window.__CVAT3DPRO_SMART__ = {
    startSmartTools,
    stopSmartTools,
    handleStoreChangeForAutoOrient,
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
    scanCurrentFrameIssues,
    jumpNextQAIssue,
    deleteOutOfRangeBoxes,
    getToastState,
    notifyToast: setToast,
    getHighlightedQaTargetId,
  };
})();
