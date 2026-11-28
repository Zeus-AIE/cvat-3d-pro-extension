  function computeEffectiveCuboidBrightness(baseBrightness, isSelected, highlightBoxPoints = true) {
    const base = Math.max(0.4, Math.min(2.2, Number(baseBrightness) || 1.0));
    if (!isSelected) return base;
    if (highlightBoxPoints) {
      return Math.min(2.8, Math.round((base * 1.42 + 0.25) * 100) / 100);
    }
    return Math.min(2.5, Math.round((base * 1.18 + 0.12) * 100) / 100);
  }

  function applyBrightnessToHex(hexInput, brightness = 1.0) {
    let hexNum = 0xffffff;
    if (typeof hexInput === 'number' && Number.isFinite(hexInput)) {
      hexNum = Math.max(0, Math.min(0xffffff, Math.round(hexInput)));
    } else if (typeof hexInput === 'string') {
      const cleaned = hexInput.trim().replace(/^#/, '');
      const parsed = parseInt(cleaned, 16);
      if (Number.isFinite(parsed)) hexNum = parsed;
    }
    const mult = Math.max(0.4, Math.min(2.8, Number(brightness) || 1.0));
    const lift = mult > 1.0 ? (mult - 1.0) * 28 : 0;
    const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
    const r = clamp255(((hexNum >> 16) & 255) * mult + lift);
    const g = clamp255(((hexNum >> 8) & 255) * mult + lift);
    const b = clamp255((hexNum & 255) * mult + lift);
    return (r << 16) | (g << 8) | b;
  }

  function collectBoxLocalPoints(positions, cuboidPoints, padXY = 0.45, padZ = 0.35, minAboveGroundZ = -Infinity) {
    const out = [];
    if (!positions || positions.length < 3 || !cuboidPoints || cuboidPoints.length < 9) return out;
    const [cx, cy, cz, rx, ry, rz, l, w, h] = cuboidPoints;
    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const hl = Math.abs(l) * 0.5 + padXY;
    const hw = Math.abs(w) * 0.5 + padXY;
    const hh = Math.abs(h) * 0.5 + padZ;
    const r00 = R[0][0]; const r01 = R[1][0]; const r02 = R[2][0];
    const r10 = R[0][1]; const r11 = R[1][1]; const r12 = R[2][1];
    const r20 = R[0][2]; const r21 = R[1][2]; const r22 = R[2][2];
    const maxR2 = (hl + hh) * (hl + hh) + hw * hw + 1.0;

    const n = Math.floor(positions.length / 3);
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const px = positions[i3];
      const py = positions[i3 + 1];
      const pz = positions[i3 + 2];
      if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) continue;
      if (pz < minAboveGroundZ) continue;
      const dx = px - cx;
      const dy = py - cy;
      const dz = pz - cz;
      if (dx * dx + dy * dy + dz * dz > maxR2) continue;

      const lx = r00 * dx + r01 * dy + r02 * dz;
      const ly = r10 * dx + r11 * dy + r12 * dz;
      const lz = r20 * dx + r21 * dy + r22 * dz;
      if (Math.abs(lx) <= hl && Math.abs(ly) <= hw && Math.abs(lz) <= hh) {
        out.push([lx, ly, lz]);
      }
    }
    return out;
  }

  function computeSpatialAxisExtent(voxels, minKey, maxKey, totalPts, binSize = 0.25, maxGapBins = 4) {
    const bins = new Map();
    let peakBin = 0;
    let peakVox = -1;
    let peakPts = -1;
    for (const v of voxels) {
      const center = (v[minKey] + v[maxKey]) * 0.5;
      const b = Math.floor(center / binSize);
      let entry = bins.get(b);
      if (!entry) {
        entry = { binVox: 0, binPts: 0, bMin: Infinity, bMax: -Infinity, bMaxWorldZ: -Infinity };
        bins.set(b, entry);
      }
      entry.binVox += 1;
      entry.binPts += v.count;
      if (v[minKey] < entry.bMin) entry.bMin = v[minKey];
      if (v[maxKey] > entry.bMax) entry.bMax = v[maxKey];
      if (v.maxWorldZ > entry.bMaxWorldZ) entry.bMaxWorldZ = v.maxWorldZ;
      if (
        entry.binVox > peakVox ||
        (entry.binVox === peakVox && (entry.binPts > peakPts || (entry.binPts === peakPts && Math.abs(b) < Math.abs(peakBin))))
      ) {
        peakBin = b;
        peakVox = entry.binVox;
        peakPts = entry.binPts;
      }
    }

    const peakEntry = bins.get(peakBin);
    let outMin = peakEntry.bMin;
    let outMax = peakEntry.bMax;
    let outMaxWorldZ = peakEntry.bMaxWorldZ;
    let minBin = peakBin;
    let maxBin = peakBin;
    for (const b of bins.keys()) {
      if (b < minBin) minBin = b;
      if (b > maxBin) maxBin = b;
    }

    const maxGap = Math.max(4, Number(maxGapBins) || 4);
    for (const dir of [-1, 1]) {
      let lastAcceptedBin = peakBin;
      let prevEdge = dir > 0 ? peakEntry.bMax : peakEntry.bMin;
      const limit = dir > 0 ? maxBin : minBin;
      for (let b = peakBin + dir; dir > 0 ? b <= limit : b >= limit; b += dir) {
        const gap = Math.abs(b - lastAcceptedBin);
        if (gap > maxGap) break;
        const entry = bins.get(b);
        if (!entry) continue;
        if (totalPts >= 30 && gap >= 3 && entry.binVox < 2 && entry.binPts < 2) {
          continue;
        }
        if (totalPts >= 40 && entry.binPts === 1 && entry.binVox === 1) {
          const hasBeyond = bins.has(b + dir);
          const stickOut = dir > 0 ? (entry.bMax - prevEdge) : (prevEdge - entry.bMin);
          if (!hasBeyond && stickOut > 0.30) {
            continue;
          }
        }
        lastAcceptedBin = b;
        prevEdge = dir > 0 ? Math.max(prevEdge, entry.bMax) : Math.min(prevEdge, entry.bMin);
        if (entry.bMin < outMin) outMin = entry.bMin;
        if (entry.bMax > outMax) outMax = entry.bMax;
        if (entry.bMaxWorldZ > outMaxWorldZ) outMaxWorldZ = entry.bMaxWorldZ;
      }
    }

    return { min: outMin, max: outMax, maxWorldZ: outMaxWorldZ };
  }

  function computeTightFitBox(positions, cuboidPoints, options = {}) {
    if (!cuboidPoints || cuboidPoints.length < 9) {
      return { ok: false, inlierCount: 0, points: cuboidPoints };
    }
    const [cx, cy, cz, rx, ry, rz, oldL, oldW, oldH] = cuboidPoints;
    const zOff = Number(options.groundZOffset) || 0;
    const fallbackGz = Number.isFinite(options.fallbackGroundZ) ? options.fallbackGroundZ : estimateGroundZ(positions);
    const surf = positions ? getCachedGroundSurface(positions) : null;
    const hasSurf = Boolean(surf && surf.ok);
    const centerGz = hasSurf
      ? sampleGroundSurfaceZ(surf, cx, cy, fallbackGz)
      : (positions ? estimateLocalGroundZForCuboid(positions, cuboidPoints, fallbackGz) : fallbackGz);
    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const r00 = R[0][0]; const r01 = R[1][0]; const r02 = R[2][0];
    const r10 = R[0][1]; const r11 = R[1][1]; const r12 = R[2][1];
    const r20 = R[0][2]; const r21 = R[1][2]; const r22 = R[2][2];
    const excludeEgo = Math.hypot(cx, cy) > 2.2;
    const egoR2 = 1.65 * 1.65;

    const collectFitPoints = (padXY, padZ) => {
      const out = [];
      if (!positions || positions.length < 3) return out;
      const hl = Math.abs(oldL) * 0.5 + padXY;
      const hw = Math.abs(oldW) * 0.5 + padXY;
      const hh = Math.abs(oldH) * 0.5 + padZ;
      const maxR2 = (hl + hh) * (hl + hh) + hw * hw + 1.0;
      const n = Math.floor(positions.length / 3);
      for (let i = 0; i < n; i++) {
        const i3 = i * 3;
        const px = positions[i3];
        const py = positions[i3 + 1];
        const pz = positions[i3 + 2];
        if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) continue;
        if (excludeEgo && px * px + py * py < egoR2) continue;
        const dx = px - cx;
        const dy = py - cy;
        const dz = pz - cz;
        if (dx * dx + dy * dy + dz * dz > maxR2) continue;
        const lx = r00 * dx + r01 * dy + r02 * dz;
        const ly = r10 * dx + r11 * dy + r12 * dz;
        const lz = r20 * dx + r21 * dy + r22 * dz;
        if (Math.abs(lx) > hl || Math.abs(ly) > hw || Math.abs(lz) > hh) continue;
        const ptGz = hasSurf ? sampleGroundSurfaceZ(surf, px, py, centerGz) : centerGz;
        if (pz < ptGz + zOff + 0.14) continue;
        out.push([lx, ly, lz, pz]);
      }
      return out;
    };

    let usedTightPad = true;
    let pts = collectFitPoints(0.08, 0.12);
    if (pts.length < 8) {
      usedTightPad = false;
      pts = collectFitPoints(0.45, 0.35);
    }
    if (pts.length < 8) {
      return { ok: false, inlierCount: pts.length, points: cuboidPoints };
    }

    const voxSize = 0.15;
    const voxelMap = new Map();
    for (let i = 0; i < pts.length; i++) {
      const [lx, ly, lz, pz] = pts[i];
      const vx = Math.floor(lx / voxSize);
      const vy = Math.floor(ly / voxSize);
      const vz = Math.floor(lz / voxSize);
      const key = `${vx}:${vy}:${vz}`;
      let cell = voxelMap.get(key);
      if (!cell) {
        cell = { minX: lx, maxX: lx, minY: ly, maxY: ly, minZ: lz, maxZ: lz, maxWorldZ: pz, count: 1 };
        voxelMap.set(key, cell);
      } else {
        if (lx < cell.minX) cell.minX = lx;
        if (lx > cell.maxX) cell.maxX = lx;
        if (ly < cell.minY) cell.minY = ly;
        if (ly > cell.maxY) cell.maxY = ly;
        if (lz < cell.minZ) cell.minZ = lz;
        if (lz > cell.maxZ) cell.maxZ = lz;
        if (pz > cell.maxWorldZ) cell.maxWorldZ = pz;
        cell.count += 1;
      }
    }
    const voxels = Array.from(voxelMap.values());
    const gapBins = usedTightPad ? 7 : 4;
    const xExt = computeSpatialAxisExtent(voxels, 'minX', 'maxX', pts.length, 0.25, gapBins);
    const yExt = computeSpatialAxisExtent(voxels, 'minY', 'maxY', pts.length, 0.25, gapBins);
    const zExt = computeSpatialAxisExtent(voxels, 'minZ', 'maxZ', pts.length, 0.25, gapBins);

    const xMin = xExt.min - 0.04;
    const xMax = xExt.max + 0.04;
    const yMin = yExt.min - 0.04;
    const yMax = yExt.max + 0.04;
    const zMin = zExt.min - 0.03;
    const zMax = zExt.max + 0.04;

    const spanX = Math.max(0.25, xMax - xMin);
    const spanY = Math.max(0.25, yMax - yMin);
    let spanZ = Math.max(0.35, zMax - zMin);

    // Project vector from ego (0,0,0) -> box center onto local X and Y axes to identify the facing side
    const egoDirLocalX = cx * R[0][0] + cy * R[1][0];
    const egoDirLocalY = cx * R[0][1] + cy * R[1][1];

    const classKey = resolveClassKey(options.labelName || '');
    const prior = classKey ? CLASS_SIZE_PRIORS[classKey] : null;
    const targetL = prior ? prior[0] : Math.abs(oldL);
    const targetW = prior ? prior[1] : Math.abs(oldW);

    let newL = spanX;
    let midX = (xMin + xMax) * 0.5;
    if (prior && spanX < targetL * 0.78 && Math.abs(oldL) >= targetL * 0.7) {
      // Occluded back side: anchor to the face nearest ego so the box stays flush on visible bumper/side
      newL = targetL;
      if (egoDirLocalX >= 0) {
        // Ego is on negative local-X side -> near face is xMin
        midX = xMin + newL * 0.5;
      } else {
        midX = xMax - newL * 0.5;
      }
    }

    let newW = spanY;
    let midY = (yMin + yMax) * 0.5;
    if (prior && spanY < targetW * 0.78 && Math.abs(oldW) >= targetW * 0.7) {
      newW = targetW;
      if (egoDirLocalY >= 0) {
        midY = yMin + newW * 0.5;
      } else {
        midY = yMax - newW * 0.5;
      }
    }

    const bounds = classKey ? CLASS_SIZE_BOUNDS[classKey] : null;
    if (bounds) {
      const capL = usedTightPad ? Math.max(bounds.maxL, newL) : bounds.maxL;
      const capW = usedTightPad ? Math.max(bounds.maxW, newW) : bounds.maxW;
      newL = Math.max(bounds.minL, Math.min(capL, newL));
      newW = Math.max(bounds.minW, Math.min(capW, newW));
    }

    const midZ = (zMin + zMax) * 0.5;
    const next = [...cuboidPoints];
    next[0] = cx + R[0][0] * midX + R[0][1] * midY + R[0][2] * midZ;
    next[1] = cy + R[1][0] * midX + R[1][1] * midY + R[1][2] * midZ;
    next[6] = Math.max(0.25, newL);
    next[7] = Math.max(0.25, newW);

    if (options.autoGround !== false) {
      const firstSnap = computeGroundSnappedPointsOnSurface(next, surf, fallbackGz, zOff, {
        avoidSink: true,
        tiltToSlope: options.tiltToSlope !== false,
      });
      next[3] = firstSnap.points[3];
      next[4] = firstSnap.points[4];
      next[5] = firstSnap.points[5];
      const topWorldZ = zExt.maxWorldZ + 0.04;
      let groundedH = Math.max(0.35, topWorldZ - firstSnap.groundZ);
      if (bounds) {
        const capH = usedTightPad ? Math.max(bounds.maxH, groundedH) : bounds.maxH;
        groundedH = Math.max(bounds.minH, Math.min(capH, groundedH));
      }
      next[8] = groundedH;
      const finalSnap = computeGroundSnappedPointsOnSurface(next, surf, fallbackGz, zOff, {
        avoidSink: true,
        tiltToSlope: options.tiltToSlope !== false,
      });
      return { ok: true, inlierCount: pts.length, points: finalSnap.points };
    }

    if (bounds) {
      const capH = usedTightPad ? Math.max(bounds.maxH, spanZ) : bounds.maxH;
      spanZ = Math.max(bounds.minH, Math.min(capH, spanZ));
    }
    next[2] = cz + R[2][0] * midX + R[2][1] * midY + R[2][2] * midZ;
    next[8] = Math.max(0.35, spanZ);
    return { ok: true, inlierCount: pts.length, points: next };
  }

  function computeLShapeYaw(positions, cuboidPoints, searchDeg = 35, options = {}) {
    if (!positions || !cuboidPoints || cuboidPoints.length < 9) {
      return { ok: false, pointCount: 0, voxelCount: 0, yawRad: (cuboidPoints && cuboidPoints[5]) || 0, deltaRad: 0 };
    }
    const [cx, cy, cz, rx, ry, rz, l, w, h] = cuboidPoints;
    const absL = Math.abs(Number(l) || 0);
    const absW = Math.abs(Number(w) || 0);
    const absH = Math.abs(Number(h) || 0);
    const zOff = Number(options && options.groundZOffset) || 0;
    const safeZOff = Math.max(0, zOff);
    const fallbackGz = estimateGroundZ(positions);
    const surf = getCachedGroundSurface(positions);
    const hasSurf = Boolean(surf && surf.ok);
    const centerGz = hasSurf ? sampleGroundSurfaceZ(surf, cx, cy, fallbackGz) : fallbackGz;
    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const r00 = R[0][0]; const r01 = R[1][0]; const r02 = R[2][0];
    const r10 = R[0][1]; const r11 = R[1][1]; const r12 = R[2][1];
    const r20 = R[0][2]; const r21 = R[1][2]; const r22 = R[2][2];
    const excludeEgo = Math.hypot(cx, cy) > 2.2;
    const egoR2 = 1.65 * 1.65;
    const boxBottomZ = cz - absH * 0.5;
    const minRelAboveRoad = absH >= 1.2 ? 0.22 : 0.16;

    const collectLocal = (padXY, padZ) => {
      const hl = absL * 0.5 + padXY;
      const hw = absW * 0.5 + padXY;
      const hh = absH * 0.5 + padZ;
      const maxR2 = (hl + hh) * (hl + hh) + hw * hw + 1.0;
      const out = [];
      const n = Math.floor(positions.length / 3);
      for (let i = 0; i < n; i++) {
        const i3 = i * 3;
        const px = positions[i3];
        const py = positions[i3 + 1];
        const pz = positions[i3 + 2];
        if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) continue;
        if (excludeEgo && px * px + py * py < egoR2) continue;
        const dx = px - cx;
        const dy = py - cy;
        const dz = pz - cz;
        if (dx * dx + dy * dy + dz * dz > maxR2) continue;

        const lx = r00 * dx + r01 * dy + r02 * dz;
        const ly = r10 * dx + r11 * dy + r12 * dz;
        const lz = r20 * dx + r21 * dy + r22 * dz;
        if (Math.abs(lx) > hl || Math.abs(ly) > hw || Math.abs(lz) > hh) continue;

        const ptGz = hasSurf ? sampleGroundSurfaceZ(surf, px, py, centerGz) : centerGz;
        const minZ = Math.max(ptGz + safeZOff + minRelAboveRoad, boxBottomZ + (absH >= 1.4 ? 0.10 : 0.0));
        if (pz < minZ) continue;
        out.push([px, py, lx, ly]);
      }
      return out;
    };

    // Prioritize points strictly inside the cuboid before expanding outward
    let pts = collectLocal(0.04, 0.08);
    if (pts.length < 16) {
      pts = collectLocal(0.25, 0.20);
    }
    if (pts.length < 8) {
      pts = collectLocal(0.45, 0.30);
    }
    if (pts.length < 8) {
      return { ok: false, pointCount: pts.length, voxelCount: 0, yawRad: rz || 0, deltaRad: 0 };
    }

    // World-frame 2D BEV voxelization (0.08 m) prevents scan-line bunching & yaw-dependent sampling jitter
    const cellRes = 0.08;
    const voxMap = new Map();
    for (let i = 0; i < pts.length; i++) {
      const gx = Math.round(pts[i][0] / cellRes);
      const gy = Math.round(pts[i][1] / cellRes);
      const key = gx * 100003 + gy;
      let cell = voxMap.get(key);
      if (!cell) {
        cell = { slx: pts[i][2], sly: pts[i][3], cnt: 1 };
        voxMap.set(key, cell);
      } else {
        cell.slx += pts[i][2];
        cell.sly += pts[i][3];
        cell.cnt++;
      }
    }

    let sample = [];
    for (const cell of voxMap.values()) {
      const weight = 1.0 + 0.30 * Math.log(cell.cnt);
      sample.push([cell.slx / cell.cnt, cell.sly / cell.cnt, weight]);
    }
    if (sample.length > 500) {
      const stride = Math.max(1, Math.floor(sample.length / 500));
      const sub = [];
      for (let i = 0; i < sample.length; i += stride) {
        sub.push(sample[i]);
      }
      sample = sub;
    }

    const m = sample.length;
    const uArr = new Float64Array(m);
    const vArr = new Float64Array(m);
    const uSorted = new Float64Array(m);
    const vSorted = new Float64Array(m);
    const trimQ = m >= 50 ? 0.015 : (m >= 25 ? 0.01 : 0.0);
    const loIdx = Math.floor((m - 1) * trimQ);
    const hiIdx = Math.max(loIdx + 1, Math.min(m - 1, Math.ceil((m - 1) * (1 - trimQ))));
    const elongatedBox = absL > 0.6 && absW > 0.6 && (absL / absW >= 1.35 || absW / absL >= 1.35);
    const boxLongIsX = absL >= absW;

    const evalAngle = (deltaRad) => {
      const c = Math.cos(deltaRad);
      const s = Math.sin(deltaRad);
      for (let i = 0; i < m; i++) {
        const x = sample[i][0];
        const y = sample[i][1];
        const u = x * c + y * s;
        const v = -x * s + y * c;
        uArr[i] = u;
        vArr[i] = v;
        uSorted[i] = u;
        vSorted[i] = v;
      }
      uSorted.sort();
      vSorted.sort();
      const minU = uSorted[loIdx];
      const maxU = uSorted[hiIdx];
      const minV = vSorted[loIdx];
      const maxV = vSorted[hiIdx];
      const spanU = Math.max(0.05, maxU - minU);
      const spanV = Math.max(0.05, maxV - minV);

      let closeness = 0;
      let totalW = 0;
      for (let i = 0; i < m; i++) {
        const u = uArr[i];
        const v = vArr[i];
        if (u < minU - 0.15 || u > maxU + 0.15 || v < minV - 0.15 || v > maxV + 0.15) continue;
        const du = Math.min(Math.abs(u - minU), Math.abs(maxU - u));
        const dv = Math.min(Math.abs(v - minV), Math.abs(maxV - v));
        const dMin = Math.min(du, dv);
        const w = sample[i][2];
        closeness += w / Math.max(0.075, dMin);
        totalW += w;
      }
      const normClose = totalW > 0 ? closeness / totalW : 0;
      const areaPenalty = 0.16 * Math.log(1.0 + spanU * spanV);
      let axisPenalty = 0;
      if (elongatedBox) {
        const cloudLongIsU = spanU >= spanV;
        const cloudRatio = Math.max(spanU, spanV) / Math.max(0.15, Math.min(spanU, spanV));
        if (cloudRatio >= 1.35 && cloudLongIsU !== boxLongIsX) {
          axisPenalty = 1.5;
        }
      }
      const tinyReg = (Math.max(absL, absW) < 1.15 || Math.max(spanU, spanV) < 0.85)
        ? 0.03 * Math.abs((deltaRad * 180) / Math.PI)
        : 0;
      return normClose - areaPenalty - axisPenalty - tinyReg;
    };

    const maxDeg = Math.max(5, Math.min(44, Number(searchDeg) || 35));
    const zeroScore = evalAngle(0);
    let bestDeg = 0;
    let bestScore = zeroScore;
    for (let deg = -maxDeg; deg <= maxDeg; deg += 1.0) {
      const sc = evalAngle((deg * Math.PI) / 180);
      if (sc > bestScore) {
        bestScore = sc;
        bestDeg = deg;
      }
    }
    const coarseDeg = bestDeg;
    for (let deg = coarseDeg - 1.25; deg <= coarseDeg + 1.25; deg += 0.25) {
      if (Math.abs(deg) > maxDeg) continue;
      const sc = evalAngle((deg * Math.PI) / 180);
      if (sc > bestScore) {
        bestScore = sc;
        bestDeg = deg;
      }
    }

    if (Math.abs(bestDeg) < 0.5 || (bestScore - zeroScore) < Math.max(0.08, Math.abs(zeroScore) * 0.02)) {
      bestDeg = 0;
    }

    const deltaRad = (bestDeg * Math.PI) / 180;
    const newYaw = wrapAngleRad((rz || 0) + deltaRad);
    return { ok: true, pointCount: pts.length, voxelCount: m, yawRad: newYaw, deltaRad };
  }

  function computeLShapeCornerSnap(positions, cuboidPoints, options = {}) {
    if (!positions || positions.length < 3 || !cuboidPoints || cuboidPoints.length < 9) {
      return { ok: false, reason: 'invalid_input', pointCount: 0, points: cuboidPoints };
    }
    const [cx, cy, cz, rx, ry, rz, rawL, rawW, rawH] = cuboidPoints;
    const L = Math.max(0.25, Math.abs(Number(rawL) || 0));
    const W = Math.max(0.25, Math.abs(Number(rawW) || 0));
    const H = Math.max(0.25, Math.abs(Number(rawH) || 0));
    const hl = L * 0.5;
    const hw = W * 0.5;

    const R0 = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const baseYaw = Math.hypot(R0[0][0], R0[1][0]) > 1e-6 ? Math.atan2(R0[1][0], R0[0][0]) : (Number(rz) || 0);
    const c0 = Math.cos(baseYaw);
    const s0 = Math.sin(baseYaw);

    const zOff = Number(options.groundZOffset) || 0;
    const fallbackGz = Number.isFinite(options.fallbackGroundZ) ? options.fallbackGroundZ : estimateGroundZ(positions);
    const surf = getCachedGroundSurface(positions);
    const hasSurf = Boolean(surf && surf.ok);
    const centerGz = hasSurf ? sampleGroundSurfaceZ(surf, cx, cy, fallbackGz) : fallbackGz;

    const otherList = [];
    for (const o of options.otherCuboids || []) {
      const arr = Array.isArray(o) ? o : (o && o.points);
      if (!arr || arr.length < 9) continue;
      const oR = eulerXYZMatrix(arr[3] || 0, arr[4] || 0, arr[5] || 0);
      const ohx = Math.max(0.08, Math.abs(Number(arr[6]) || 0) * 0.5 - 0.04);
      const ohy = Math.max(0.08, Math.abs(Number(arr[7]) || 0) * 0.5 - 0.04);
      const ohz = Math.max(0.08, Math.abs(Number(arr[8]) || 0) * 0.5 - 0.04);
      otherList.push({
        cx: Number(arr[0]) || 0, cy: Number(arr[1]) || 0, cz: Number(arr[2]) || 0,
        r00: oR[0][0], r01: oR[1][0], r02: oR[2][0],
        r10: oR[0][1], r11: oR[1][1], r12: oR[2][1],
        r20: oR[0][2], r21: oR[1][2], r22: oR[2][2],
        hx: ohx, hy: ohy, hz: ohz,
        maxR2: (ohx + ohy + ohz) * (ohx + ohy + ohz) + 0.5,
      });
    }

    const padLong = Math.min(5.5, Math.max(2.6, L * 0.48));
    const padLat = Math.min(2.6, Math.max(1.3, W * 0.65));
    const searchHL = hl + padLong;
    const searchHW = hw + padLat;
    const searchR2 = (searchHL + searchHW) * (searchHL + searchHW) + 1.0;
    const excludeEgo = Math.hypot(cx, cy) > 2.2;
    const egoR2 = 1.7 * 1.7;
    const maxRelZ = H + 0.35;

    const candPts = [];
    const n = Math.floor(positions.length / 3);
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const px = positions[i3];
      const py = positions[i3 + 1];
      const pz = positions[i3 + 2];
      if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) continue;
      if (excludeEgo && px * px + py * py < egoR2) continue;

      const dx = px - cx;
      const dy = py - cy;
      if (dx * dx + dy * dy > searchR2) continue;

      const lx = c0 * dx + s0 * dy;
      const ly = -s0 * dx + c0 * dy;
      if (Math.abs(lx) > searchHL || Math.abs(ly) > searchHW) continue;

      const ptGz = hasSurf ? sampleUpperGroundZ(surf, px, py, centerGz, zOff) : (centerGz + zOff);
      const relZ = pz - ptGz;
      if (relZ < 0.18 || relZ > maxRelZ) continue;

      let masked = false;
      for (let k = 0; k < otherList.length; k++) {
        const ob = otherList[k];
        const odx = px - ob.cx;
        const ody = py - ob.cy;
        const odz = pz - ob.cz;
        if (odx * odx + ody * ody + odz * odz > ob.maxR2) continue;
        if (Math.abs(ob.r00 * odx + ob.r01 * ody + ob.r02 * odz) > ob.hx) continue;
        if (Math.abs(ob.r10 * odx + ob.r11 * ody + ob.r12 * odz) > ob.hy) continue;
        if (Math.abs(ob.r20 * odx + ob.r21 * ody + ob.r22 * odz) <= ob.hz) {
          masked = true;
          break;
        }
      }
      if (masked) continue;

      candPts.push({
        x: px,
        y: py,
        inBox: Math.abs(lx) <= hl + 0.25 && Math.abs(ly) <= hw + 0.25,
      });
    }

    if (candPts.length < 3) {
      return { ok: false, reason: 'no_points', pointCount: candPts.length, points: cuboidPoints };
    }

    const vox2d = new Map();
    for (let i = 0; i < candPts.length; i++) {
      const p = candPts[i];
      const vx = Math.round(p.x / 0.12);
      const vy = Math.round(p.y / 0.12);
      const key = vx * 200003 + vy;
      let cell = vox2d.get(key);
      if (!cell) {
        cell = { sx: p.x, sy: p.y, cnt: 1, inBox: p.inBox };
        vox2d.set(key, cell);
      } else {
        cell.sx += p.x;
        cell.sy += p.y;
        cell.cnt += 1;
        if (p.inBox) cell.inBox = true;
      }
    }

    const nodes = [];
    for (const c of vox2d.values()) {
      const x = c.sx / c.cnt;
      const y = c.sy / c.cnt;
      const dx = x - cx;
      const dy = y - cy;
      nodes.push({
        x,
        y,
        cnt: c.cnt,
        inBox: c.inBox,
        lx: c0 * dx + s0 * dy,
        ly: -s0 * dx + c0 * dy,
        visited: false,
      });
    }

    const linkLong = Math.min(1.65, Math.max(0.95, L * 0.40));
    const linkLat = Math.min(0.85, Math.max(0.60, W * 0.40));
    const clusters = [];
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].visited) continue;
      const comp = [];
      const queue = [i];
      nodes[i].visited = true;
      while (queue.length) {
        const a = nodes[queue.pop()];
        comp.push(a);
        for (let j = 0; j < nodes.length; j++) {
          if (nodes[j].visited) continue;
          const dlx = (nodes[j].lx - a.lx) / linkLong;
          const dly = (nodes[j].ly - a.ly) / linkLat;
          if (dlx * dlx + dly * dly <= 1.0) {
            nodes[j].visited = true;
            queue.push(j);
          }
        }
      }
      let rawPts = 0;
      let inBoxPts = 0;
      let sx = 0;
      let sy = 0;
      let mLx = Infinity;
      let MLx = -Infinity;
      let mLy = Infinity;
      let MLy = -Infinity;
      for (let k = 0; k < comp.length; k++) {
        const nd = comp[k];
        rawPts += nd.cnt;
        if (nd.inBox) inBoxPts += nd.cnt;
        sx += nd.x;
        sy += nd.y;
        if (nd.lx < mLx) mLx = nd.lx;
        if (nd.lx > MLx) MLx = nd.lx;
        if (nd.ly < mLy) mLy = nd.ly;
        if (nd.ly > MLy) MLy = nd.ly;
      }
      clusters.push({
        nodes: comp,
        rawPts,
        inBoxPts,
        spanLx: MLx - mLx,
        spanLy: MLy - mLy,
        dist: Math.hypot(sx / comp.length - cx, sy / comp.length - cy),
      });
    }

    const insideClusters = clusters.filter((cl) => cl.inBoxPts >= 2 && cl.spanLx <= L + 1.8 && cl.spanLy <= W + 1.5);
    let targetNodes = [];
    if (insideClusters.length > 0) {
      insideClusters.sort((a, b) => b.inBoxPts - a.inBoxPts || a.dist - b.dist);
      targetNodes = insideClusters[0].nodes.slice();
      for (let k = 1; k < insideClusters.length; k++) {
        const cand = targetNodes.concat(insideClusters[k].nodes);
        let mLx = Infinity;
        let MLx = -Infinity;
        let mLy = Infinity;
        let MLy = -Infinity;
        for (let t = 0; t < cand.length; t++) {
          const nd = cand[t];
          if (nd.lx < mLx) mLx = nd.lx;
          if (nd.lx > MLx) MLx = nd.lx;
          if (nd.ly < mLy) mLy = nd.ly;
          if (nd.ly > MLy) MLy = nd.ly;
        }
        if (MLx - mLx <= L + 0.35 && MLy - mLy <= W + 0.35) {
          targetNodes = cand;
        }
      }
    } else {
      const rawInBoxNodes = nodes.filter((nd) => nd.inBox);
      const rawInBoxPts = rawInBoxNodes.reduce((acc, nd) => acc + nd.cnt, 0);
      if (rawInBoxNodes.length >= 2 && rawInBoxPts >= 3) {
        targetNodes = rawInBoxNodes;
      } else {
        const outsideClusters = clusters.filter((cl) => cl.rawPts >= 3 && cl.spanLx <= L + 1.8 && cl.spanLy <= W + 1.5);
        if (!outsideClusters.length) {
          return { ok: false, reason: 'no_valid_cluster', pointCount: candPts.length, points: cuboidPoints };
        }
        outsideClusters.sort((a, b) => a.dist - b.dist || b.rawPts - a.rawPts);
        targetNodes = outsideClusters[0].nodes;
      }
    }

    if (targetNodes.length < 2) {
      return { ok: false, reason: 'too_few_nodes', pointCount: targetNodes.length, points: cuboidPoints };
    }

    let mx = 0;
    let my = 0;
    let rawPointTotal = 0;
    for (let i = 0; i < targetNodes.length; i++) {
      mx += targetNodes[i].x;
      my += targetNodes[i].y;
      rawPointTotal += targetNodes[i].cnt;
    }
    mx /= targetNodes.length;
    my /= targetNodes.length;

    const pad = 0.025;
    const robustMin = (sorted) => (
      sorted.length >= 6 && (sorted[1] - sorted[0]) > 0.28 && (sorted[2] - sorted[1]) <= 0.18
    ) ? sorted[1] : sorted[0];
    const robustMax = (sorted) => {
      const m = sorted.length;
      return (
        m >= 6 && (sorted[m - 1] - sorted[m - 2]) > 0.28 && (sorted[m - 2] - sorted[m - 3]) <= 0.18
      ) ? sorted[m - 2] : sorted[m - 1];
    };

    const evaluateYaw = (yawRad) => {
      const c = Math.cos(yawRad);
      const s = Math.sin(yawRad);
      const us = new Array(targetNodes.length);
      const vs = new Array(targetNodes.length);
      for (let i = 0; i < targetNodes.length; i++) {
        const dx = targetNodes[i].x - mx;
        const dy = targetNodes[i].y - my;
        us[i] = c * dx + s * dy;
        vs[i] = -s * dx + c * dy;
      }
      const uSorted = us.slice().sort((a, b) => a - b);
      const vSorted = vs.slice().sort((a, b) => a - b);
      const uMin = robustMin(uSorted);
      const uMax = robustMax(uSorted);
      const vMin = robustMin(vSorted);
      const vMax = robustMax(vSorted);
      const spanU = uMax - uMin;
      const spanV = vMax - vMin;

      const egoU = -mx * c - my * s;
      const egoV = mx * s - my * c;
      const egoNorm = Math.hypot(egoU, egoV) || 1;
      const sXEgo = egoU >= 0 ? 1 : -1;
      const sYEgo = egoV >= 0 ? 1 : -1;

      const bumperOnly = spanU < Math.min(0.60, L * 0.20) && Math.abs(egoV) < 0.35 * egoNorm;
      const sideOnly = !bumperOnly && spanV < Math.min(0.50, W * 0.25);

      let bestCandidate = null;
      const sXChoices = bumperOnly ? [sXEgo] : (sideOnly ? [0] : [-1, 1]);
      const sYChoices = sideOnly ? [sYEgo] : (bumperOnly ? [0] : [-1, 1]);

      for (let xi = 0; xi < sXChoices.length; xi++) {
        const sX = sXChoices[xi];
        for (let yi = 0; yi < sYChoices.length; yi++) {
          const sY = sYChoices[yi];
          let uWallPlane = 0;
          let vWallPlane = 0;
          let uCenter;
          if (sX === 0 || spanU >= L - 2 * pad) {
            uCenter = (uMin + uMax) * 0.5;
            uWallPlane = sXEgo > 0 ? uMax : uMin;
          } else {
            uWallPlane = sX > 0 ? uMax : uMin;
            uCenter = sX > 0 ? (uMax + pad - hl) : (uMin - pad + hl);
          }

          let vCenter;
          if (sY === 0 || spanV >= W - 2 * pad) {
            vCenter = (vMin + vMax) * 0.5;
            vWallPlane = sYEgo > 0 ? vMax : vMin;
          } else {
            vWallPlane = sY > 0 ? vMax : vMin;
            vCenter = sY > 0 ? (vMax + pad - hw) : (vMin - pad + hw);
          }

          const uLo = uCenter - hl;
          const uHi = uCenter + hl;
          const vLo = vCenter - hw;
          const vHi = vCenter + hw;

          let loss = 0;
          for (let i = 0; i < targetNodes.length; i++) {
            const ui = us[i];
            const vi = vs[i];
            const dU = Math.abs(ui - uWallPlane);
            const dV = Math.abs(vi - vWallPlane);
            const dL = bumperOnly ? dU : (sideOnly ? dV : Math.min(dU, dV));
            const outU = ui < uLo ? (uLo - ui) : (ui > uHi ? (ui - uHi) : 0);
            const outV = vi < vLo ? (vLo - vi) : (vi > vHi ? (vi - vHi) : 0);
            loss += Math.min(dL, 0.25) + (outU + outV) * 3.0;
          }
          const meanLoss = loss / targetNodes.length;
          const egoMismatchX = sX !== 0 && sX * egoU < -0.15 * egoNorm ? 0.04 : 0;
          const egoMismatchY = sY !== 0 && sY * egoV < -0.15 * egoNorm ? 0.04 : 0;
          const dYawDeg = Math.abs(wrapAngleRad(yawRad - baseYaw)) * (180 / Math.PI);
          const totalLoss = meanLoss + egoMismatchX + egoMismatchY + dYawDeg * 0.0002;
          if (!bestCandidate || totalLoss < bestCandidate.loss) {
            bestCandidate = {
              yaw: yawRad,
              x: mx + c * uCenter - s * vCenter,
              y: my + s * uCenter + c * vCenter,
              loss: totalLoss,
              meanDist: meanLoss,
              mode: bumperOnly ? 'bumper' : (sideOnly ? 'side' : 'L-corner'),
            };
          }
        }
      }
      return bestCandidate;
    };

    const maxYawDeg = Number.isFinite(Number(options.maxYawDeg)) ? Math.min(35, Math.max(0, Number(options.maxYawDeg))) : 18;
    let best = evaluateYaw(baseYaw);
    if (maxYawDeg > 0 && targetNodes.length >= 4) {
      for (let deg = -maxYawDeg; deg <= maxYawDeg + 1e-6; deg += 1.0) {
        const cand = evaluateYaw(wrapAngleRad(baseYaw + (deg * Math.PI) / 180));
        if (cand.loss < best.loss) best = cand;
      }
      const coarseYaw = best.yaw;
      const maxRad = (maxYawDeg * Math.PI) / 180;
      for (let deg = -1.0; deg <= 1.0 + 1e-6; deg += 0.2) {
        const dFromBase = wrapAngleRad(coarseYaw + (deg * Math.PI) / 180 - baseYaw);
        const clamped = wrapAngleRad(baseYaw + Math.max(-maxRad, Math.min(maxRad, dFromBase)));
        const cand = evaluateYaw(clamped);
        if (cand.loss < best.loss) best = cand;
      }
    }

    const next = [...cuboidPoints];
    next[0] = best.x;
    next[1] = best.y;
    next[2] = cz;
    next[3] = rx || 0;
    next[4] = ry || 0;
    next[5] = best.yaw;
    next[6] = rawL;
    next[7] = rawW;
    next[8] = rawH;

    let finalPts = next;
    let tilted = false;
    if (options.autoGround !== false) {
      const snap = computeGroundSnappedPointsOnSurface(next, surf, fallbackGz, zOff, {
        avoidSink: true,
        tiltToSlope: options.tiltToSlope !== false,
      });
      finalPts = snap.points;
      tilted = Boolean(snap.tilted);
    }

    return {
      ok: true,
      points: finalPts,
      pointCount: rawPointTotal,
      nodeCount: targetNodes.length,
      shiftM: Math.hypot(finalPts[0] - cx, finalPts[1] - cy),
      deltaYawDeg: Math.round(((wrapAngleRad(best.yaw - baseYaw) * 180) / Math.PI) * 10) / 10,
      meanWallErrM: Math.round(best.meanDist * 1000) / 1000,
      mode: best.mode,
      tilted,
    };
  }

