  function computeOrthoAxisHandles(points, viewMat, projMat, width, height) {
    if (!points || points.length < 9 || !viewMat || !projMat || width <= 0 || height <= 0) {
      return null;
    }
    const [cx, cy, cz, rx, ry, rz, l, w, h] = points;
    const origin = projectWorldToScreen(viewMat, projMat, width, height, cx, cy, cz);
    if (!origin) return null;

    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const hl = Math.abs(Number(l) || 0) * 0.5;
    const hw = Math.abs(Number(w) || 0) * 0.5;
    const hh = Math.abs(Number(h) || 0) * 0.5;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const sx of [-hl, hl]) {
      for (const sy of [-hw, hw]) {
        for (const sz of [-hh, hh]) {
          const wx = cx + R[0][0] * sx + R[0][1] * sy + R[0][2] * sz;
          const wy = cy + R[1][0] * sx + R[1][1] * sy + R[1][2] * sz;
          const wz = cz + R[2][0] * sx + R[2][1] * sy + R[2][2] * sz;
          const sc = projectWorldToScreen(viewMat, projMat, width, height, wx, wy, wz);
          if (!sc) continue;
          if (sc[0] < minX) minX = sc[0];
          if (sc[0] > maxX) maxX = sc[0];
          if (sc[1] < minY) minY = sc[1];
          if (sc[1] > maxY) maxY = sc[1];
        }
      }
    }
    if (!Number.isFinite(minX)) return null;
    if (maxX < -30 || minX > width + 30 || maxY < -30 || minY > height + 30) return null;

    const boxScreenW = Math.max(12, maxX - minX);
    const boxScreenH = Math.max(12, maxY - minY);
    const shaftPx = Math.max(20, Math.min(48, Math.min(boxScreenW, boxScreenH) * 0.5 + 13));

    const defs = [
      { key: 'x', vec: [R[0][0], R[1][0], R[2][0]], halfM: hl },
      { key: 'y', vec: [R[0][1], R[1][1], R[2][1]], halfM: hw },
      { key: 'z', vec: [R[0][2], R[1][2], R[2][2]], halfM: hh },
    ];
    const candidates = [];
    for (const d of defs) {
      const tipWorld = projectWorldToScreen(
        viewMat,
        projMat,
        width,
        height,
        cx + d.vec[0],
        cy + d.vec[1],
        cz + d.vec[2],
      );
      if (!tipWorld) continue;
      const dx = tipWorld[0] - origin[0];
      const dy = tipWorld[1] - origin[1];
      const pxPerMeter = Math.hypot(dx, dy);
      if (pxPerMeter < 4) continue;
      const ux = dx / pxPerMeter;
      const uy = dy / pxPerMeter;
      // Avoid CVAT's native green rotation dot above top edge by placing upward axes outside bottom edge
      const flipOutward = uy < -0.5;
      const placeUx = flipOutward ? -ux : ux;
      const placeUy = flipOutward ? -uy : uy;
      const edgeDistPx = d.halfM * pxPerMeter;
      const gapPx = 13;
      const edgeX = origin[0] + placeUx * edgeDistPx;
      const edgeY = origin[1] + placeUy * edgeDistPx;
      const rawTipX = edgeX + placeUx * gapPx;
      const rawTipY = edgeY + placeUy * gapPx;
      const tipX = Math.max(10, Math.min(width - 10, rawTipX));
      const tipY = Math.max(10, Math.min(height - 10, rawTipY));
      candidates.push({
        key: d.key,
        vec: d.vec,
        pxPerMeter,
        ux,
        uy,
        placeUx,
        placeUy,
        edgeDistPx,
        edgeX,
        edgeY,
        tipX,
        tipY,
      });
    }
    candidates.sort((a, b) => b.pxPerMeter - a.pxPerMeter);
    const handles = candidates.slice(0, 2);
    if (!handles.length) return null;

    return {
      originX: origin[0],
      originY: origin[1],
      shaftPx,
      boxScreenW,
      boxScreenH,
      handles,
    };
  }

  function computeAxisConstrainedTranslation(startPoints, axisKey, deltaMeters) {
    const out = startPoints ? [...startPoints] : [];
    if (out.length < 9) return out;
    const d = Number(deltaMeters);
    if (!Number.isFinite(d) || d === 0) return out;
    const colIdx = axisKey === 'x' ? 0 : (axisKey === 'y' ? 1 : (axisKey === 'z' ? 2 : -1));
    if (colIdx < 0) return out;
    const R = eulerXYZMatrix(out[3] || 0, out[4] || 0, out[5] || 0);
    out[0] = (Number(out[0]) || 0) + R[0][colIdx] * d;
    out[1] = (Number(out[1]) || 0) + R[1][colIdx] * d;
    out[2] = (Number(out[2]) || 0) + R[2][colIdx] * d;
    return out;
  }

  const CLASS_SIZE_PRIORS = {
    car: [4.5, 1.9, 1.55],
    pickup: [5.5, 1.95, 1.85],
    van: [4.9, 2.0, 1.95],
    suv: [4.7, 1.95, 1.75],
    truck: [7.5, 2.5, 3.1],
    bus: [10.5, 2.55, 3.2],
    pedestrian: [0.75, 0.72, 1.72],
    motorcycle: [1.95, 0.85, 1.52],
    bicycle: [1.75, 0.75, 1.55],
    cone: [0.45, 0.45, 0.82],
    barrier: [1.5, 0.5, 1.0],
  };

  const CLASS_SIZE_BOUNDS = {
    car: { minL: 2.5, maxL: 6.4, minW: 1.35, maxW: 2.45, minH: 1.05, maxH: 2.35 },
    pickup: { minL: 4.4, maxL: 6.8, minW: 1.7, maxW: 2.35, minH: 1.5, maxH: 2.3 },
    van: { minL: 3.3, maxL: 6.8, minW: 1.5, maxW: 2.55, minH: 1.4, maxH: 2.8 },
    suv: { minL: 3.2, maxL: 6.2, minW: 1.45, maxW: 2.45, minH: 1.35, maxH: 2.45 },
    truck: { minL: 4.2, maxL: 17.0, minW: 1.85, maxW: 3.3, minH: 2.0, maxH: 4.6 },
    bus: { minL: 6.0, maxL: 16.0, minW: 2.0, maxW: 3.2, minH: 2.3, maxH: 4.4 },
    pedestrian: { minL: 0.3, maxL: 1.45, minW: 0.3, maxW: 1.45, minH: 0.95, maxH: 2.25 },
    motorcycle: { minL: 1.15, maxL: 2.9, minW: 0.45, maxW: 1.4, minH: 0.95, maxH: 2.15 },
    bicycle: { minL: 1.0, maxL: 2.6, minW: 0.38, maxW: 1.3, minH: 0.95, maxH: 2.15 },
  };

  function resolveClassKey(labelName) {
    const k = String(labelName || '').toLowerCase();
    if (!k) return null;
    if (/pedestrian|person|human|walker|người/.test(k)) return 'pedestrian';
    if (/motor|scooter|xe\s*máy|mô\s*tô|two[\s_-]*wheel|2[\s_-]*wheel|xe\s*ba\s*bánh/.test(k)) return 'motorcycle';
    if (/bicycle|cyclist|bicyclist|bike|rider|xe\s*đạp/.test(k)) return 'bicycle';
    if (/bus|coach|xe\s*buýt/.test(k)) return 'bus';
    if (/pick-?up|bán\s*tải/.test(k)) return 'pickup';
    if (/truck|lorry|semi|trailer|container|construction|excavator|crane|xe\s*tải|đầu\s*kéo|rơ[\s-]*moóc/.test(k)) return 'truck';
    if (/van|minivan|mpv|ambulance/.test(k)) return 'van';
    if (/suv/.test(k)) return 'suv';
    if (/car|sedan|taxi|vehicle|auto|ô\s*tô/.test(k)) return 'car';
    if (/cone|bollard|pylon/.test(k)) return 'cone';
    if (/barrier|barricade/.test(k)) return 'barrier';
    return null;
  }

  function wrapAngleRad(angle) {
    let a = Number(angle) || 0;
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function normalizeYawDeg(deg) {
    const raw = Number(deg);
    if (!Number.isFinite(raw)) return 0;
    let d = ((((raw + 180) % 360) + 360) % 360) - 180;
    if (Math.abs(d + 180) < 1e-6) d = 180;
    d = Math.round(d * 10) / 10;
    return Math.abs(d) < 1e-6 ? 0 : d;
  }

  function rotateCuboidYawByDeg(cuboidPoints, deltaDeg) {
    const next = cuboidPoints ? [...cuboidPoints] : [];
    if (next.length < 9) return next;
    const deltaRad = ((Number(deltaDeg) || 0) * Math.PI) / 180;
    next[5] = wrapAngleRad((Number(next[5]) || 0) + deltaRad);
    return next;
  }

  function computeSpawnOrientedPoints(cuboidPoints, targetYawDeg, opts = {}) {
    if (!cuboidPoints || cuboidPoints.length < 9) {
      return { changed: false, points: cuboidPoints ? [...cuboidPoints] : [] };
    }
    const normDeg = normalizeYawDeg(targetYawDeg);
    if (Math.abs(normDeg) < 0.05) {
      return { changed: false, points: [...cuboidPoints] };
    }
    const curYaw = wrapAngleRad(Number(cuboidPoints[5]) || 0);
    const targetRad = wrapAngleRad((normDeg * Math.PI) / 180);
    if (opts.force !== true && Math.abs(curYaw) > 0.025) {
      return { changed: false, points: [...cuboidPoints] };
    }
    if (Math.abs(wrapAngleRad(curYaw - targetRad)) <= 0.01) {
      return { changed: false, points: [...cuboidPoints] };
    }
    const next = [...cuboidPoints];
    next[5] = targetRad;
    return {
      changed: true,
      points: next,
      targetYawDeg: normDeg,
      targetYawRad: targetRad,
    };
  }

  function computeCameraRayFromNdc(ndcX, ndcY, matrixWorldElements, projMatrixElements, viewMatrixElements = null) {
    if (!Number.isFinite(ndcX) || !Number.isFinite(ndcY)) return null;
    const pm = projMatrixElements;
    if (!pm || pm.length < 16 || Math.abs(pm[0]) <= 1e-8 || Math.abs(pm[5]) <= 1e-8) return null;

    let mw = matrixWorldElements;
    if ((!mw || mw.length < 16) && viewMatrixElements && viewMatrixElements.length >= 16) {
      const vm = viewMatrixElements;
      mw = [
        vm[0], vm[4], vm[8], 0,
        vm[1], vm[5], vm[9], 0,
        vm[2], vm[6], vm[10], 0,
        -(vm[0] * vm[12] + vm[1] * vm[13] + vm[2] * vm[14]),
        -(vm[4] * vm[12] + vm[5] * vm[13] + vm[6] * vm[14]),
        -(vm[8] * vm[12] + vm[9] * vm[13] + vm[10] * vm[14]),
        1,
      ];
    }
    if (!mw || mw.length < 16) return null;

    const isOrtho = Math.abs(pm[15] - 1) < 1e-5 && Math.abs(pm[11]) < 1e-5;
    if (isOrtho) {
      const vx = (ndcX - (pm[12] || 0)) / pm[0];
      const vy = (ndcY - (pm[13] || 0)) / pm[5];
      const origin = [
        mw[0] * vx + mw[4] * vy + mw[12],
        mw[1] * vx + mw[5] * vy + mw[13],
        mw[2] * vx + mw[6] * vy + mw[14],
      ];
      const dx = -mw[8];
      const dy = -mw[9];
      const dz = -mw[10];
      const len = Math.hypot(dx, dy, dz);
      if (len < 1e-9) return null;
      return { origin, dir: [dx / len, dy / len, dz / len], isOrtho: true };
    }

    const origin = [mw[12], mw[13], mw[14]];
    const vx = (ndcX + (pm[8] || 0)) / pm[0];
    const vy = (ndcY + (pm[9] || 0)) / pm[5];
    const vz = -1;
    const dx = mw[0] * vx + mw[4] * vy + mw[8] * vz;
    const dy = mw[1] * vx + mw[5] * vy + mw[9] * vz;
    const dz = mw[2] * vx + mw[6] * vy + mw[10] * vz;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-9) return null;
    return { origin, dir: [dx / len, dy / len, dz / len], isOrtho: false };
  }

  function intersectCameraRayWithGroundSurface(rayOrigin, rayDir, surface, fallbackGroundZ = -1.73, opts = {}) {
    if (!rayOrigin || rayOrigin.length < 3 || !rayDir || rayDir.length < 3) return null;
    const ox = Number(rayOrigin[0]);
    const oy = Number(rayOrigin[1]);
    const oz = Number(rayOrigin[2]);
    const dx = Number(rayDir[0]);
    const dy = Number(rayDir[1]);
    const dz = Number(rayDir[2]);
    if (![ox, oy, oz, dx, dy, dz].every(Number.isFinite)) return null;

    const zOffset = Number(opts.zOffset) || 0;
    const maxRadius = Number(opts.maxRadius) > 0 ? Number(opts.maxRadius) : 65;
    const minT = Number(opts.minT) > 0 ? Number(opts.minT) : 0.25;
    const maxT = Number(opts.maxT) > 0 ? Number(opts.maxT) : Math.max(120, maxRadius * 3);
    const baseFbZ = Number.isFinite(Number(fallbackGroundZ)) ? Number(fallbackGroundZ) : -1.73;
    const sampleGz = (x, y) => sampleGroundSurfaceZ(surface, x, y, baseFbZ) + zOffset;

    if (dz < -1e-4) {
      const initGz = sampleGz(ox, oy);
      let t = (initGz - oz) / dz;
      if (Number.isFinite(t) && t >= minT && t <= maxT) {
        for (let iter = 0; iter < 5; iter++) {
          const wx = ox + dx * t;
          const wy = oy + dy * t;
          const gz = sampleGz(wx, wy);
          const tNext = (gz - oz) / dz;
          if (!Number.isFinite(tNext) || tNext < minT || tNext > maxT) break;
          const diff = tNext - t;
          t = t + 0.85 * diff;
          if (Math.abs(diff) < 1e-4) break;
        }
        const wx = ox + dx * t;
        const wy = oy + dy * t;
        const distEgo = Math.hypot(wx, wy);
        if (distEgo <= maxRadius) {
          return {
            ok: true,
            x: wx,
            y: wy,
            z: sampleGz(wx, wy),
            t,
            distEgo,
            clamped: false,
            horizonClamped: false,
          };
        }
        const scale = maxRadius / distEgo;
        const cx = wx * scale;
        const cy = wy * scale;
        return {
          ok: true,
          x: cx,
          y: cy,
          z: sampleGz(cx, cy),
          t,
          distEgo: maxRadius,
          clamped: true,
          horizonClamped: false,
        };
      }
    }

    const hLen = Math.hypot(dx, dy);
    const hx = hLen > 1e-5 ? dx / hLen : 1;
    const hy = hLen > 1e-5 ? dy / hLen : 0;
    let wx = ox + hx * maxRadius;
    let wy = oy + hy * maxRadius;
    const dist = Math.hypot(wx, wy);
    if (dist > maxRadius && dist > 1e-6) {
      const scale = maxRadius / dist;
      wx *= scale;
      wy *= scale;
    }
    return {
      ok: true,
      x: wx,
      y: wy,
      z: sampleGz(wx, wy),
      t: null,
      distEgo: Math.hypot(wx, wy),
      clamped: true,
      horizonClamped: true,
    };
  }

  function computeSpawnGroundedPoints(cuboidPoints, opts = {}) {
    if (!cuboidPoints || cuboidPoints.length < 9) {
      return {
        changed: false,
        points: cuboidPoints ? [...cuboidPoints] : [],
        groundSnapped: false,
        usedAnchor: false,
        tilted: false,
        priorApplied: false,
        fitApplied: false,
        oriented: false,
        inlierCount: 0,
        groundZ: Number.isFinite(Number(opts.rawGroundZ)) ? Number(opts.rawGroundZ) : -1.73,
        liftBeforeM: 0,
      };
    }

    const next = [...cuboidPoints];
    const positions = opts.positions || null;
    const surf = opts.surface || (positions ? getCachedGroundSurface(positions) : null);
    const rawGroundZ = Number.isFinite(Number(opts.rawGroundZ)) ? Number(opts.rawGroundZ) : -1.73;
    const zOff = Number(opts.groundZOffset) || 0;
    const autoGround = opts.autoGround !== false;
    const tiltToSlope = opts.tiltToSlope !== false;
    const anchor = opts.anchor || null;
    const altBypass = Boolean(anchor && anchor.altBypass);

    const refGz = anchor && Number.isFinite(anchor.groundZ)
      ? anchor.groundZ
      : (sampleGroundSurfaceZ(surf, next[0], next[1], rawGroundZ) + zOff);
    const liftBeforeM = (Number(next[2]) - Math.abs(Number(next[8]) || 0) * 0.5) - refGz;

    let oriented = false;
    const orientRes = computeSpawnOrientedPoints(next, opts.newBoxYawDeg || 0);
    if (orientRes.changed) {
      next[5] = orientRes.points[5];
      oriented = true;
    }

    let priorApplied = false;
    if (opts.autoPrior === true && opts.labelName) {
      const priorRes = computePriorSizedBox(next, opts.labelName);
      if (priorRes && priorRes.changed && priorRes.points) {
        next[6] = priorRes.points[6];
        next[7] = priorRes.points[7];
        next[8] = priorRes.points[8];
        priorApplied = true;
      }
    }

    let groundSnapped = false;
    let usedAnchor = false;
    let tilted = false;
    let groundZ = refGz;

    if (autoGround && !altBypass) {
      if (anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)) {
        next[0] = anchor.x;
        next[1] = anchor.y;
        usedAnchor = true;
        const anchorGz = Number.isFinite(anchor.groundZ)
          ? anchor.groundZ
          : (sampleGroundSurfaceZ(surf, anchor.x, anchor.y, rawGroundZ) + zOff);
        next[2] = anchorGz + Math.abs(Number(next[8]) || 0) * 0.5;
        groundZ = anchorGz;
        if (surf && surf.ok) {
          const snap = computeGroundSnappedPointsOnSurface(next, surf, rawGroundZ, zOff, {
            avoidSink: true,
            tiltToSlope,
          });
          for (let i = 0; i < 9; i++) next[i] = snap.points[i];
          groundZ = snap.groundZ;
          tilted = Boolean(snap.tilted);
        }
        groundSnapped = true;
      } else if ((surf && surf.ok) || opts.forceGroundSnap) {
        const snap = computeGroundSnappedPointsOnSurface(next, surf, rawGroundZ, zOff, {
          avoidSink: true,
          tiltToSlope,
        });
        if (Math.abs(snap.points[2] - next[2]) > 0.015 || snap.tilted) {
          for (let i = 0; i < 9; i++) next[i] = snap.points[i];
          groundZ = snap.groundZ;
          tilted = Boolean(snap.tilted);
          groundSnapped = true;
        }
      }
    }

    let fitApplied = false;
    let inlierCount = 0;
    if (opts.autoFit === true && positions && positions.length >= 24) {
      const fitRes = computeTightFitBox(positions, next, {
        labelName: opts.labelName || '',
        fallbackGroundZ: rawGroundZ,
        groundZOffset: zOff,
        autoGround: autoGround && !altBypass,
        tiltToSlope,
      });
      if (fitRes && fitRes.ok && fitRes.inlierCount >= 8 && fitRes.points) {
        for (let i = 0; i < 9; i++) next[i] = fitRes.points[i];
        fitApplied = true;
        inlierCount = fitRes.inlierCount;
        if (Number.isFinite(fitRes.groundZ)) groundZ = fitRes.groundZ;
        if (fitRes.tilted) tilted = true;
        if (autoGround && !altBypass) groundSnapped = true;
      }
    }

    let changed = false;
    for (let i = 0; i < 9; i++) {
      if (Math.abs((Number(next[i]) || 0) - (Number(cuboidPoints[i]) || 0)) > 1e-4) {
        changed = true;
        break;
      }
    }

    return {
      changed,
      points: next,
      groundSnapped,
      usedAnchor,
      tilted,
      priorApplied,
      fitApplied,
      oriented,
      inlierCount,
      groundZ,
      liftBeforeM,
    };
  }

