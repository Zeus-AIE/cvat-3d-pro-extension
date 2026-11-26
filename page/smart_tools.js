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
  let lastCloudArrayRef = null;
  let pendingAutoTrackRaf = null;
  const trackFrameHistory = new Map();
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

  function recordTrackHistory(rt) {
    if (!rt || !Number.isInteger(rt.frameNumber)) return;
    const liveById = new Map(
      B.getCuboidsWithLiveTransforms(activeStore, rt.canvasInstance)
        .filter((c) => c && c.clientID !== null && c.points && c.points.length >= 9)
        .map((c) => [c.clientID, c.points]),
    );
    for (const st of rt.states || []) {
      if (!st || st.shapeType !== 'cuboid' || st.hidden || st.outside || st.clientID === null || st.clientID === undefined) {
        continue;
      }
      const pts = liveById.get(st.clientID) || st.points;
      if (!pts || pts.length < 9) continue;
      const prev = trackFrameHistory.get(st.clientID);
      let velX = prev ? prev.velX : 0;
      let velY = prev ? prev.velY : 0;
      if (prev && rt.frameNumber > prev.frame && rt.frameNumber - prev.frame <= 3) {
        const dt = rt.frameNumber - prev.frame;
        velX = (pts[0] - prev.points[0]) / dt;
        velY = (pts[1] - prev.points[1]) / dt;
      }
      trackFrameHistory.set(st.clientID, {
        frame: rt.frameNumber,
        points: [...pts],
        velX,
        velY,
      });
    }
  }

  async function trackSnapSelectedBox(allOnFrame = false, opts = {}) {
    if (!activeStore) return 0;
    const rt = B.get3DRuntime(activeStore);
    if (!rt) return 0;
    const { positions, rawGroundZ, zOffset, settings } = getPositionsAndGround(rt);
    if (!positions || positions.length < 3) {
      if (!opts.silent) setToast('Chưa có point cloud để bắt Track', 'warn');
      return 0;
    }
    if (positions !== lastCloudArrayRef) lastCloudArrayRef = positions;

    const mutableAll = (rt.states || []).filter(
      (s) => s && s.shapeType === 'cuboid' && !s.lock && !s.hidden && !s.outside && !s.pinned && s.points && s.points.length >= 9,
    );
    let targets = [];
    if (allOnFrame) {
      targets = opts.tracksOnly
        ? mutableAll.filter((s) => s.objectType === 'track' && s.keyframe !== true)
        : mutableAll;
    } else {
      const sel = getSelectedMutableState(rt);
      if (sel) targets = [sel];
    }

    if (!targets.length) {
      if (!allOnFrame && !opts.silent) {
        setToast('Chọn 1 cuboid trước khi ◎ Bắt Track (E)', 'warn');
      }
      return 0;
    }

    const liveById = new Map(
      B.getCuboidsWithLiveTransforms(activeStore, rt.canvasInstance)
        .filter((c) => c && c.clientID !== null && c.points && c.points.length >= 9)
        .map((c) => [c.clientID, c.points]),
    );

    // Mask points already belonging to other visible cuboids on this frame
    const effectivePtsById = new Map();
    for (const s of rt.states || []) {
      if (!s || s.shapeType !== 'cuboid' || s.hidden || s.outside) continue;
      const p = liveById.get(s.clientID) || s.points;
      if (p && p.length >= 9) effectivePtsById.set(s.clientID, [...p]);
    }

    const updates = [];
    let lastAlign = null;
    for (const st of targets) {
      const basePts = liveById.get(st.clientID) || st.points;
      if (!basePts || basePts.length < 9) continue;

      const hist = trackFrameHistory.get(st.clientID);
      let predictedCenter = null;
      if (hist && rt.frameNumber > hist.frame && rt.frameNumber - hist.frame <= 3) {
        const dt = rt.frameNumber - hist.frame;
        if (Math.hypot(hist.velX, hist.velY) > 0.05) {
          predictedCenter = [
            hist.points[0] + hist.velX * dt,
            hist.points[1] + hist.velY * dt,
          ];
        }
      }

      const otherCuboids = [];
      for (const [oid, oPts] of effectivePtsById.entries()) {
        if (oid !== st.clientID) otherCuboids.push(oPts);
      }

      const align = M.computeTrackedBoxAlignment(positions, basePts, {
        fallbackGroundZ: rawGroundZ,
        groundZOffset: zOffset,
        predictedCenter,
        otherCuboids,
        autoGround: settings.autoGroundOnFit !== false,
        tiltToSlope: settings.tiltBoxToGround !== false,
      });
      if (align.ok) {
        lastAlign = align;
        effectivePtsById.set(st.clientID, align.points);
        trackFrameHistory.set(st.clientID, {
          frame: rt.frameNumber,
          points: [...align.points],
          velX: hist && rt.frameNumber > hist.frame ? (align.points[0] - hist.points[0]) / (rt.frameNumber - hist.frame) : 0,
          velY: hist && rt.frameNumber > hist.frame ? (align.points[1] - hist.points[1]) / (rt.frameNumber - hist.frame) : 0,
        });
        const moved = Math.hypot(
          align.points[0] - basePts[0],
          align.points[1] - basePts[1],
          align.points[2] - basePts[2],
        );
        const yawChg = Math.abs(align.deltaYawDeg) + Math.abs((align.points[3] || 0) - (basePts[3] || 0)) * 57.3 + Math.abs((align.points[4] || 0) - (basePts[4] || 0)) * 57.3;
        if (moved >= 0.015 || yawChg >= 0.3) {
          updates.push({ stateObj: st, nextPoints: align.points });
        }
      }
    }

    if (!updates.length) {
      if (!opts.silent) {
        if (targets.length === 1) {
          setToast(lastAlign && lastAlign.ok ? `◎ Box #${targets[0].clientID} đã khớp sát vật thể` : `◎ Không tìm thấy cụm điểm phù hợp gần box #${targets[0].clientID}`, lastAlign && lastAlign.ok ? 'ok' : 'warn');
        } else {
          setToast('◎ Không có box nào cần dịch chuyển thêm ở frame này', 'info');
        }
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

    if (saved > 0 && !opts.silent) {
      if (updates.length === 1 && lastAlign) {
        const prefix = opts.auto ? '◎ Tự bắt Track' : '◎ Bắt Track';
        setToast(
          `${prefix} #${updates[0].stateObj.clientID}: dịch ${lastAlign.shiftM.toFixed(2)}m, ΔYaw ${lastAlign.deltaYawDeg >= 0 ? '+' : ''}${lastAlign.deltaYawDeg.toFixed(1)}° (${lastAlign.matchedPoints} pts)`,
          'ok',
        );
      } else {
        setToast(
          `${opts.auto ? '◎ Tự bắt' : '◎ Đã bắt'} ${saved}/${targets.length} box vào vật thể gần nhất`,
          'ok',
        );
      }
    }
    return saved;
  }

  function cancelPendingAutoTrack() {
    if (pendingAutoTrackRaf !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(pendingAutoTrackRaf);
    }
    pendingAutoTrackRaf = null;
  }

  function scheduleAutoTrackForFrame(store, targetFrame, prevCloudRef) {
    cancelPendingAutoTrack();
    if (typeof window.requestAnimationFrame !== 'function') return;
    let attempts = 0;
    const step = () => {
      pendingAutoTrackRaf = null;
      if (!activeStore || activeStore !== store) return;
      const rt = B.get3DRuntime(store);
      if (!rt || rt.frameNumber !== targetFrame) return;
      const { positions } = getPositionsAndGround(rt);
      if (positions && positions.length >= 3 && (!prevCloudRef || positions !== prevCloudRef || attempts >= 20)) {
        lastCloudArrayRef = positions;
        trackSnapSelectedBox(true, { tracksOnly: true, auto: true });
        return;
      }
      if (++attempts < 75) {
        pendingAutoTrackRaf = window.requestAnimationFrame(step);
      }
    };
    pendingAutoTrackRaf = window.requestAnimationFrame(step);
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
    const { positions } = getPositionsAndGround(rt);
    if (positions) lastCloudArrayRef = positions;
    recordTrackHistory(rt);
  }

  function handleStoreChangeForAutoOrient(store) {
    const rt = store ? B.get3DRuntime(store) : null;
    if (!rt) return;
    const jobKey = `${rt.job.taskId || 0}:${rt.job.id}`;
    if (jobKey !== trackedJobKey || rt.frameNumber !== trackedFrameNum) {
      const sameJob = jobKey === trackedJobKey;
      const prevFrame = trackedFrameNum;
      const prevCloud = lastCloudArrayRef;
      if (!sameJob) {
        knownClientIDs.clear();
        orientingIds.clear();
        trackFrameHistory.clear();
        lastCloudArrayRef = null;
        cancelPendingAutoTrack();
      }
      trackedJobKey = jobKey;
      trackedFrameNum = rt.frameNumber;
      for (const st of rt.states || []) {
        if (st && st.shapeType === 'cuboid' && st.clientID !== null && st.clientID !== undefined) {
          knownClientIDs.add(st.clientID);
        }
      }
      if (sameJob && B.getSettings().autoTrackOnFrameChange === true && prevFrame !== null && rt.frameNumber === prevFrame + 1) {
        scheduleAutoTrackForFrame(store, rt.frameNumber, prevCloud);
      } else {
        const { positions } = getPositionsAndGround(rt);
        if (positions) lastCloudArrayRef = positions;
        recordTrackHistory(rt);
      }
      return;
    }
    recordTrackHistory(rt);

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
    lastCloudArrayRef = null;
    cancelPendingAutoTrack();
    trackFrameHistory.clear();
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
    lastCloudArrayRef = null;
    cancelPendingAutoTrack();
    trackFrameHistory.clear();
    knownClientIDs.clear();
    orientingIds.clear();
  }

  window.__CVAT3DPRO_SMART__ = {
    startSmartTools,
    stopSmartTools,
    handleStoreChangeForAutoOrient,
    fitSelectedBox,
    alignSelectedYaw,
    trackSnapSelectedBox,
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
