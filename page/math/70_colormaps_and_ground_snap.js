  // ---- Height Colormap & Snap-to-Ground Geometry ----

  const HEIGHT_STOPS = [
    [-0.30, 0.18, 0.36, 0.88],
    [0.12, 0.22, 0.58, 0.96],
    [0.65, 0.06, 0.80, 0.78],
    [1.45, 0.20, 0.86, 0.34],
    [2.10, 0.98, 0.82, 0.14],
    [2.75, 0.98, 0.45, 0.12],
    [3.50, 0.92, 0.18, 0.48],
  ];

  function heightToRgb01(relH) {
    if (!Number.isFinite(relH)) return [0.7, 0.7, 0.7];
    const first = HEIGHT_STOPS[0];
    if (relH <= first[0]) return [first[1], first[2], first[3]];
    for (let i = 1; i < HEIGHT_STOPS.length; i++) {
      const a = HEIGHT_STOPS[i - 1];
      const b = HEIGHT_STOPS[i];
      if (relH <= b[0]) {
        const t = (relH - a[0]) / Math.max(1e-6, b[0] - a[0]);
        return [
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t,
          a[3] + (b[3] - a[3]) * t,
        ];
      }
    }
    const last = HEIGHT_STOPS[HEIGHT_STOPS.length - 1];
    return [last[1], last[2], last[3]];
  }

  function lerpMultiStopRgb01(tNorm, stops) {
    const t = Math.max(0, Math.min(1, Number(tNorm) || 0));
    if (t <= stops[0][0]) return [stops[0][1], stops[0][2], stops[0][3]];
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1];
      const b = stops[i];
      if (t <= b[0]) {
        const f = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
        return [
          a[1] + (b[1] - a[1]) * f,
          a[2] + (b[2] - a[2]) * f,
          a[3] + (b[3] - a[3]) * f,
        ];
      }
    }
    const last = stops[stops.length - 1];
    return [last[1], last[2], last[3]];
  }

  const GROUND_DEPTH_STOPS = [
    [0.00, 0.145, 0.388, 0.922], // -0.50m deep blue (#2563eb)
    [0.28, 0.024, 0.714, 0.831], // -0.22m cyan (#06b6d4)
    [0.50, 0.133, 0.773, 0.369], //  0.00m level emerald (#22c55e)
    [0.72, 0.980, 0.800, 0.082], // +0.22m amber (#facc15)
    [1.00, 0.937, 0.267, 0.267], // +0.50m high coral (#ef4444)
  ];

  const GROUND_RANGE_STOPS = [
    [0.00, 0.937, 0.267, 0.267], // 0m coral (#ef4444)
    [0.25, 0.961, 0.620, 0.043], // 14m amber (#f59e0b)
    [0.50, 0.133, 0.773, 0.369], // 27.5m emerald (#22c55e)
    [0.75, 0.024, 0.714, 0.831], // 41m cyan (#06b6d4)
    [1.00, 0.231, 0.510, 0.965], // 55m+ blue (#3b82f6)
  ];

  /** Map detrended local terrain elevation delta (z - planeZ, in meters, +-0.5m) to RGB 0..1. */
  function groundDepthToRgb01(dzM) {
    const t = Number.isFinite(Number(dzM)) ? (Number(dzM) + 0.5) / 1.0 : 0.5;
    return lerpMultiStopRgb01(t, GROUND_DEPTH_STOPS);
  }

  /** Map radial distance from ego (in meters, 0..55m) to RGB 0..1. */
  function groundRangeToRgb01(distM) {
    const t = Number.isFinite(Number(distM)) ? Number(distM) / 55.0 : 0.0;
    return lerpMultiStopRgb01(t, GROUND_RANGE_STOPS);
  }

  function computeHeightColors(positions, groundZ) {
    const len = positions ? positions.length : 0;
    const out = new Float32Array(len);
    const n = Math.floor(len / 3);
    const gz = Number.isFinite(groundZ) ? groundZ : -1.73;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const relH = positions[i3 + 2] - gz;
      const [r, g, b] = heightToRgb01(relH);
      out[i3] = r;
      out[i3 + 1] = g;
      out[i3 + 2] = b;
    }
    return out;
  }

  function quantileSorted(sortedArr, q) {
    if (!sortedArr.length) return 0;
    const idx = Math.max(0, Math.min(sortedArr.length - 1, Math.floor((sortedArr.length - 1) * q)));
    return sortedArr[idx];
  }

  function estimateLocalGroundZForCuboid(positions, cuboidPoints, fallbackGroundZ = -1.73, opts = {}) {
    if (!positions || positions.length < 3 || !cuboidPoints || cuboidPoints.length < 9) {
      return fallbackGroundZ;
    }
    const [cx, cy, cz, rx, ry, rz, l, w, h] = cuboidPoints;
    const surf = getCachedGroundSurface(positions);
    const surfZ = surf && surf.ok ? sampleGroundSurfaceZ(surf, cx, cy, fallbackGroundZ) : fallbackGroundZ;
    if (surf && surf.ok && opts.useSurfaceOnly !== false) {
      return surfZ;
    }
    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const r00 = R[0][0]; const r01 = R[1][0];
    const r10 = R[0][1]; const r11 = R[1][1];
    const hlPad = Math.abs(l) * 0.5 + 0.25;
    const hwPad = Math.abs(w) * 0.5 + 0.25;
    const maxZRoad = surf && surf.ok
      ? surfZ + 0.35
      : cz - Math.max(0.05, Math.abs(h) * 0.12);
    const minZRoad = surf && surf.ok
      ? surfZ - 0.38
      : fallbackGroundZ - 2.5;
    const rNearMax = Math.max(Math.abs(l), Math.abs(w)) * 0.5 + 2.5;
    const rFarMax = rNearMax + 5.5;
    const rNear2 = rNearMax * rNearMax;
    const rFar2 = rFarMax * rFarMax;

    const ringNearZ = [];
    const ringFarZ = [];
    const insideBottomZ = [];
    const n = Math.floor(positions.length / 3);

    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const px = positions[i3];
      const py = positions[i3 + 1];
      const pz = positions[i3 + 2];
      if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) continue;
      const dx = px - cx;
      const dy = py - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 > rFar2) continue;

      const lx = r00 * dx + r01 * dy;
      const ly = r10 * dx + r11 * dy;
      const inFootprint = Math.abs(lx) <= hlPad && Math.abs(ly) <= hwPad;

      if (!inFootprint) {
        if (pz >= minZRoad && pz <= maxZRoad) {
          if (d2 <= rNear2) ringNearZ.push(pz);
          else ringFarZ.push(pz);
        }
      } else if (pz <= cz - 0.08 && pz >= minZRoad - 0.4) {
        insideBottomZ.push(pz);
      }
    }

    const pickRoadMedian = (arr) => {
      const s = arr.slice().sort((a, b) => a - b);
      const p10 = quantileSorted(s, 0.10);
      const band = s.filter((z) => z <= p10 + 0.18);
      return band.length ? quantileSorted(band, 0.50) : p10;
    };

    let localGround = surf && surf.ok ? surfZ : fallbackGroundZ;
    if (ringNearZ.length >= 8) {
      const nearEst = pickRoadMedian(ringNearZ);
      localGround = surf && surf.ok ? nearEst * 0.6 + surfZ * 0.4 : nearEst;
    } else if (!surf || !surf.ok) {
      if (ringNearZ.length + ringFarZ.length >= 8) {
        localGround = pickRoadMedian(ringNearZ.concat(ringFarZ));
      }
    }

    // Smart sidewalk protection for VRU (pedestrian/cyclist) standing on raised curb
    if (Math.abs(l) <= 1.6 && Math.abs(w) <= 1.6 && insideBottomZ.length >= 4) {
      const filteredIn = insideBottomZ.filter((z) => z >= localGround - 0.10).sort((a, b) => a - b);
      if (filteredIn.length >= 4) {
        const p05 = quantileSorted(filteredIn, 0.05);
        const lift = p05 - localGround;
        if (lift >= 0.05 && lift <= 0.38) {
          localGround = p05 - 0.02;
        }
      }
    }
    return localGround;
  }

  function computeGroundSnappedPoints(cuboidPoints, targetGroundZ) {
    const next = [...cuboidPoints];
    const [, , , rx, ry, rz, l, w, h] = next;
    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const hl = Math.abs(l) * 0.5;
    const hw = Math.abs(w) * 0.5;
    const hh = Math.abs(h) * 0.5;
    let minDz = Infinity;
    for (const sx of [-hl, hl]) {
      for (const sy of [-hw, hw]) {
        for (const sz of [-hh, hh]) {
          const dz = R[2][0] * sx + R[2][1] * sy + R[2][2] * sz;
          if (dz < minDz) minDz = dz;
        }
      }
    }
    if (Number.isFinite(minDz)) {
      next[2] = targetGroundZ - minDz;
    }
    return next;
  }

  function solveWeightedPlane3x3(dxs, dys, zs, ws) {
    let s00 = 0; let s01 = 0; let s02 = 0;
    let s11 = 0; let s12 = 0; let s22 = 0;
    let b0 = 0; let b1 = 0; let b2 = 0;
    for (let i = 0; i < zs.length; i++) {
      const w = ws[i];
      const x = dxs[i];
      const y = dys[i];
      const z = zs[i];
      s00 += w * x * x;
      s01 += w * x * y;
      s02 += w * x;
      s11 += w * y * y;
      s12 += w * y;
      s22 += w;
      b0 += w * x * z;
      b1 += w * y * z;
      b2 += w * z;
    }
    const A = [
      [s00, s01, s02, b0],
      [s01, s11, s12, b1],
      [s02, s12, s22, b2],
    ];
    for (let col = 0; col < 3; col++) {
      let piv = col;
      for (let r = col + 1; r < 3; r++) {
        if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
      }
      if (Math.abs(A[piv][col]) < 1e-10) return null;
      if (piv !== col) {
        const tmp = A[col];
        A[col] = A[piv];
        A[piv] = tmp;
      }
      const div = A[col][col];
      for (let c = col; c < 4; c++) A[col][c] /= div;
      for (let r = 0; r < 3; r++) {
        if (r === col) continue;
        const f = A[r][col];
        for (let c = col; c < 4; c++) A[r][c] -= f * A[col][c];
      }
    }
    return [A[0][3], A[1][3], A[2][3]];
  }

  function computeGroundSlopeTiltForCuboid(cuboidPoints, surface, fallbackGroundZ = -1.73, zOffset = 0, maxTiltDeg = 15) {
    const curRx = Number(cuboidPoints && cuboidPoints[3]) || 0;
    const curRy = Number(cuboidPoints && cuboidPoints[4]) || 0;
    const curRz = Number(cuboidPoints && cuboidPoints[5]) || 0;
    if (!surface || !surface.ok || !cuboidPoints || cuboidPoints.length < 9) {
      return { tilted: false, rx: curRx, ry: curRy, rz: curRz, slopeX: 0, slopeY: 0, localRollDeg: 0, localPitchDeg: 0 };
    }
    const [cx, cy, , rx, ry, rz, l, w] = cuboidPoints;
    const R0 = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const heading = Math.hypot(R0[0][0], R0[1][0]) > 1e-6 ? Math.atan2(R0[1][0], R0[0][0]) : (Number(rz) || 0);
    const cH = Math.cos(heading);
    const sH = Math.sin(heading);
    const absL = Math.abs(Number(l) || 0);
    const absW = Math.abs(Number(w) || 0);
    const sampleHL = Math.max(0.4, absL * 0.5);
    const sampleHW = Math.max(0.4, absW * 0.5);
    const zOff = Number(zOffset) || 0;
    const nU = Math.max(5, Math.min(13, Math.ceil(Math.max(1, absL) / 1.0) + 1));
    const nV = Math.max(3, Math.min(7, Math.ceil(Math.max(1, absW) / 1.0) + 1));

    const dxs = [];
    const dys = [];
    const zs = [];
    for (let iu = 0; iu < nU; iu++) {
      const su = -sampleHL + (2 * sampleHL * iu) / (nU - 1);
      for (let iv = 0; iv < nV; iv++) {
        const sv = -sampleHW + (2 * sampleHW * iv) / (nV - 1);
        const dx = cH * su - sH * sv;
        const dy = sH * su + cH * sv;
        const gz = sampleUpperGroundZ(surface, cx + dx, cy + dy, fallbackGroundZ, zOff);
        dxs.push(dx);
        dys.push(dy);
        zs.push(gz);
      }
    }

    const ws = new Array(zs.length).fill(1.0);
    const centerSampleZ = sampleUpperGroundZ(surface, cx, cy, fallbackGroundZ, zOff);
    let sol = solveWeightedPlane3x3(dxs, dys, zs, ws) || [0, 0, centerSampleZ];
    for (let iter = 0; iter < 4; iter++) {
      const [gxCur, gyCur, c0Cur] = sol;
      for (let i = 0; i < zs.length; i++) {
        const r = zs[i] - (gxCur * dxs[i] + gyCur * dys[i] + c0Cur);
        if (r >= 0) {
          ws[i] = 1.0 + Math.min(4.0, r / 0.02);
        } else {
          ws[i] = 0.025 / (0.025 + (-r) * 4.0);
        }
      }
      const nextSol = solveWeightedPlane3x3(dxs, dys, zs, ws);
      if (nextSol && Number.isFinite(nextSol[0]) && Number.isFinite(nextSol[1]) && Number.isFinite(nextSol[2])) {
        sol = nextSol;
      }
    }

    let gx = Number.isFinite(sol[0]) ? sol[0] : 0;
    let gy = Number.isFinite(sol[1]) ? sol[1] : 0;

    const maxSlope = Math.tan((Math.max(1, Math.min(25, Number(maxTiltDeg) || 15)) * Math.PI) / 180);
    const slopeMag = Math.hypot(gx, gy);
    if (slopeMag > maxSlope && slopeMag > 1e-9) {
      const scale = maxSlope / slopeMag;
      gx *= scale;
      gy *= scale;
    }

    const slopeLong = gx * cH + gy * sH;
    const slopeLat = -gx * sH + gy * cH;
    const dropLong = Math.abs(slopeLong) * Math.max(0.5, absL);
    const dropLat = Math.abs(slopeLat) * Math.max(0.5, absW);
    const minSlopeRad = Math.tan((0.10 * Math.PI) / 180);
    if (Math.max(dropLong, dropLat) < 0.006 && Math.hypot(gx, gy) < minSlopeRad) {
      return { tilted: false, rx: 0, ry: 0, rz: heading, slopeX: 0, slopeY: 0, localRollDeg: 0, localPitchDeg: 0 };
    }

    const nLen = Math.hypot(gx, gy, 1);
    const nHat = [-gx / nLen, -gy / nLen, 1 / nLen];
    const fRaw = [cH, sH, slopeLong];
    const fLen = Math.hypot(fRaw[0], fRaw[1], fRaw[2]) || 1;
    const fHat = [fRaw[0] / fLen, fRaw[1] / fLen, fRaw[2] / fLen];
    const lHat = [
      nHat[1] * fHat[2] - nHat[2] * fHat[1],
      nHat[2] * fHat[0] - nHat[0] * fHat[2],
      nHat[0] * fHat[1] - nHat[1] * fHat[0],
    ];

    const ryNew = Math.asin(Math.max(-1, Math.min(1, nHat[0])));
    const rxNew = Math.atan2(-nHat[1], nHat[2]);
    const rzNew = Math.atan2(-lHat[0], fHat[0]);
    const localPitchDeg = Math.round((-(Math.atan(slopeLong) * 180) / Math.PI) * 10) / 10;
    const localRollDeg = Math.round(((Math.atan(slopeLat) * 180) / Math.PI) * 10) / 10;
    return {
      tilted: true,
      rx: rxNew,
      ry: ryNew,
      rz: rzNew,
      slopeX: gx,
      slopeY: gy,
      localRollDeg,
      localPitchDeg,
    };
  }

  function computeCuboidSurfaceGroundZ(cuboidPoints, surface, fallbackGroundZ = -1.73, zOffset = 0, opts = {}) {
    const zOff = Number(zOffset) || 0;
    if (!cuboidPoints || cuboidPoints.length < 9) {
      const fb = fallbackGroundZ + zOff;
      return { targetGroundZ: fb, centerGz: fb, minCornerGz: fb, maxCornerGz: fb };
    }
    const [cx, cy, , rx, ry, rz, l, w] = cuboidPoints;
    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const absL = Math.abs(Number(l) || 0);
    const absW = Math.abs(Number(w) || 0);
    const hl = absL * 0.5;
    const hw = absW * 0.5;
    const hasSurf = Boolean(surface && surface.ok);
    const centerGz = hasSurf ? sampleUpperGroundZ(surface, cx, cy, fallbackGroundZ, zOff) : (fallbackGroundZ + zOff);
    const clearance = Number.isFinite(Number(opts.clearanceM)) ? Number(opts.clearanceM) : 0.003;

    let minCornerGz = Infinity;
    let maxCornerGz = -Infinity;
    const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let i = 0; i < 4; i++) {
      const lx = signs[i][0] * hl;
      const ly = signs[i][1] * hw;
      const wx = cx + R[0][0] * lx + R[0][1] * ly;
      const wy = cy + R[1][0] * lx + R[1][1] * ly;
      const gz = hasSurf ? sampleUpperGroundZ(surface, wx, wy, fallbackGroundZ, zOff) : (fallbackGroundZ + zOff);
      if (gz < minCornerGz) minCornerGz = gz;
      if (gz > maxCornerGz) maxCornerGz = gz;
    }

    let maxSampleGz = maxCornerGz;
    if (hasSurf) {
      const nU = Math.max(5, Math.min(13, Math.ceil(Math.max(1, absL) / 1.0) + 1));
      const nV = Math.max(3, Math.min(7, Math.ceil(Math.max(1, absW) / 1.0) + 1));
      for (let iu = 0; iu < nU; iu++) {
        const lx = -hl + (2 * hl * iu) / (nU - 1);
        for (let iv = 0; iv < nV; iv++) {
          const ly = -hw + (2 * hw * iv) / (nV - 1);
          const wx = cx + R[0][0] * lx + R[0][1] * ly;
          const wy = cy + R[1][0] * lx + R[1][1] * ly;
          const gz = sampleUpperGroundZ(surface, wx, wy, fallbackGroundZ, zOff);
          if (gz > maxSampleGz) maxSampleGz = gz;
        }
      }
    }

    let targetGroundZ = opts.avoidSink === false
      ? centerGz
      : Math.max(centerGz, maxSampleGz + clearance);

    // Raised curb / sidewalk / planter correction for small footprints (pedestrian, cyclist, cone...):
    // the road-level surface model interpolates UNDER curbs, so a pedestrian on a 15–40 cm sidewalk was
    // snapped below his feet (box sunk, top below the head in the 2D camera view). Use the real LiDAR
    // returns inside the footprint: their 5th percentile height is the local standing surface.
    const positions = opts.positions || (surface && surface.sourcePositions) || null;
    const curbLift = opts.curbAware === false ? 0 : computeSmallFootprintCurbLift(cuboidPoints, positions, targetGroundZ);
    targetGroundZ += curbLift;
    return { targetGroundZ, centerGz, minCornerGz, maxCornerGz, curbLift };
  }

  // Lift for small footprints standing on a raised curb / sidewalk the road-level surface model misses.
  // Returns metres to raise a box whose bottom currently sits at `bottomZ` (0 when not applicable).
  function computeSmallFootprintCurbLift(cuboidPoints, positions, bottomZ) {
    if (!positions || positions.length < 9 || !cuboidPoints || cuboidPoints.length < 9) return 0;
    const [cx, cy, , rx, ry, rz, l, w] = cuboidPoints;
    const absL = Math.abs(Number(l) || 0);
    const absW = Math.abs(Number(w) || 0);
    if (absL > 1.6 || absW > 1.6 || !Number.isFinite(bottomZ)) return 0;
    // Sample the SURROUNDING standing surface (a ring 0.15–1.0 m around the footprint), not the object itself:
    // legs / occluded lower bodies would otherwise look like a raised ground.
    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const inL = absL * 0.5 + 0.15;
    const inW = absW * 0.5 + 0.15;
    const outL = absL * 0.5 + 1.0;
    const outW = absW * 0.5 + 1.0;
    const rMax2 = (outL + outW) * (outL + outW);
    const zLo = bottomZ - 0.1;
    const zHi = bottomZ + 0.5;
    const zs = [];
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const dx = positions[i] - cx;
      const dy = positions[i + 1] - cy;
      if (dx * dx + dy * dy > rMax2) continue;
      const lx = Math.abs(R[0][0] * dx + R[1][0] * dy);
      const ly = Math.abs(R[0][1] * dx + R[1][1] * dy);
      if (lx > outL || ly > outW) continue;
      if (lx <= inL && ly <= inW) continue;
      const z = positions[i + 2];
      if (z >= zLo && z <= zHi) zs.push(z);
    }
    if (zs.length < 4) return 0;
    zs.sort((a, b) => a - b);
    const p20 = quantileSorted(zs, 0.20);
    const p60 = quantileSorted(zs, 0.60);
    // Must be a flat layer (a sidewalk / curb top), not a hedge or other clutter
    if (p60 - p20 > 0.1) return 0;
    const lift = p20 - bottomZ;
    return lift >= 0.05 && lift <= 0.45 ? lift - 0.01 : 0;
  }

  function computeGroundSnappedPointsOnSurface(cuboidPoints, surface, fallbackGroundZ = -1.73, zOffset = 0, opts = {}) {
    const res = computeGroundSnappedPointsOnSurfaceBase(cuboidPoints, surface, fallbackGroundZ, zOffset, opts);
    const positions = opts.positions || (surface && surface.sourcePositions) || null;
    if (!res || !res.points || opts.curbAware === false || !positions) return res;
    const p = res.points;
    const hh = Math.abs(Number(p[8]) || 0) * 0.5;
    const R = eulerXYZMatrix(p[3] || 0, p[4] || 0, p[5] || 0);
    const bottomZ = (Number(p[2]) || 0) + R[2][2] * (-hh);
    const lift = computeSmallFootprintCurbLift(p, positions, bottomZ);
    if (lift > 0) {
      const lifted = [...p];
      lifted[2] = (Number(lifted[2]) || 0) + lift;
      return {
        ...res,
        points: lifted,
        deltaZ: (Number(res.deltaZ) || 0) + lift,
        groundZ: (Number(res.groundZ) || 0) + lift,
        targetGroundZ: (Number(res.targetGroundZ) || 0) + lift,
        curbLift: (Number(res.curbLift) || 0) + lift,
      };
    }
    return res;
  }

  function computeGroundSnappedPointsOnSurfaceBase(cuboidPoints, surface, fallbackGroundZ = -1.73, zOffset = 0, opts = {}) {
    const zOff = Number(zOffset) || 0;
    const hasSurf = Boolean(surface && surface.ok);
    const clearance = Number.isFinite(Number(opts.clearanceM)) ? Number(opts.clearanceM) : 0.003;

    if (opts.tiltToSlope !== false && hasSurf && cuboidPoints && cuboidPoints.length >= 9) {
      const tilt = computeGroundSlopeTiltForCuboid(cuboidPoints, surface, fallbackGroundZ, zOff, opts.maxTiltDeg || 15);
      const oriented = [...cuboidPoints];
      oriented[3] = tilt.rx;
      oriented[4] = tilt.ry;
      oriented[5] = tilt.rz;

      const cx = Number(oriented[0]) || 0;
      const cy = Number(oriented[1]) || 0;
      const absL = Math.abs(Number(oriented[6]) || 0);
      const absW = Math.abs(Number(oriented[7]) || 0);
      const hl = absL * 0.5;
      const hw = absW * 0.5;
      const hh = Math.abs(Number(oriented[8]) || 0) * 0.5;
      const R = eulerXYZMatrix(tilt.rx, tilt.ry, tilt.rz);
      const centerGz = sampleUpperGroundZ(surface, cx, cy, fallbackGroundZ, zOff);
      const centerDz = R[2][2] * (-hh);
      const centerNeedCz = centerGz - centerDz;

      let minCornerGz = Infinity;
      let maxCornerGz = -Infinity;
      const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (let i = 0; i < 4; i++) {
        const lx = signs[i][0] * hl;
        const ly = signs[i][1] * hw;
        const wx = cx + R[0][0] * lx + R[0][1] * ly + R[0][2] * (-hh);
        const wy = cy + R[1][0] * lx + R[1][1] * ly + R[1][2] * (-hh);
        const gz = sampleUpperGroundZ(surface, wx, wy, fallbackGroundZ, zOff);
        if (gz < minCornerGz) minCornerGz = gz;
        if (gz > maxCornerGz) maxCornerGz = gz;
      }

      let maxSampleNeedCz = -Infinity;
      const nU = Math.max(5, Math.min(13, Math.ceil(Math.max(1, absL) / 1.0) + 1));
      const nV = Math.max(3, Math.min(7, Math.ceil(Math.max(1, absW) / 1.0) + 1));
      for (let iu = 0; iu < nU; iu++) {
        const lx = -hl + (2 * hl * iu) / (nU - 1);
        for (let iv = 0; iv < nV; iv++) {
          const ly = -hw + (2 * hw * iv) / (nV - 1);
          const wx = cx + R[0][0] * lx + R[0][1] * ly + R[0][2] * (-hh);
          const wy = cy + R[1][0] * lx + R[1][1] * ly + R[1][2] * (-hh);
          const dz = R[2][0] * lx + R[2][1] * ly + R[2][2] * (-hh);
          const gz = sampleUpperGroundZ(surface, wx, wy, fallbackGroundZ, zOff);
          const needCz = gz - dz;
          if (needCz > maxSampleNeedCz) maxSampleNeedCz = needCz;
        }
      }

      const finalCz = opts.avoidSink === false
        ? centerNeedCz
        : Math.max(centerNeedCz, maxSampleNeedCz + clearance);
      oriented[2] = finalCz;
      return {
        points: oriented,
        groundZ: centerGz,
        targetGroundZ: centerGz,
        centerGz,
        minCornerGz,
        maxCornerGz,
        deltaZ: finalCz - (Number(cuboidPoints[2]) || 0),
        tilted: tilt.tilted,
        localRollDeg: tilt.localRollDeg,
        localPitchDeg: tilt.localPitchDeg,
        slopeX: tilt.slopeX,
        slopeY: tilt.slopeY,
      };
    }

    if (hasSurf && cuboidPoints && cuboidPoints.length >= 9 && opts.avoidSink !== false) {
      const snapped = [...cuboidPoints];
      const cx = Number(snapped[0]) || 0;
      const cy = Number(snapped[1]) || 0;
      const absL = Math.abs(Number(snapped[6]) || 0);
      const absW = Math.abs(Number(snapped[7]) || 0);
      const hl = absL * 0.5;
      const hw = absW * 0.5;
      const hh = Math.abs(Number(snapped[8]) || 0) * 0.5;
      const R = eulerXYZMatrix(snapped[3] || 0, snapped[4] || 0, snapped[5] || 0);
      const centerGz = sampleUpperGroundZ(surface, cx, cy, fallbackGroundZ, zOff);
      const centerNeedCz = centerGz - R[2][2] * (-hh);

      let minCornerGz = Infinity;
      let maxCornerGz = -Infinity;
      const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (let i = 0; i < 4; i++) {
        const lx = signs[i][0] * hl;
        const ly = signs[i][1] * hw;
        const wx = cx + R[0][0] * lx + R[0][1] * ly + R[0][2] * (-hh);
        const wy = cy + R[1][0] * lx + R[1][1] * ly + R[1][2] * (-hh);
        const gz = sampleUpperGroundZ(surface, wx, wy, fallbackGroundZ, zOff);
        if (gz < minCornerGz) minCornerGz = gz;
        if (gz > maxCornerGz) maxCornerGz = gz;
      }

      let maxSampleNeedCz = -Infinity;
      const nU = Math.max(5, Math.min(13, Math.ceil(Math.max(1, absL) / 1.0) + 1));
      const nV = Math.max(3, Math.min(7, Math.ceil(Math.max(1, absW) / 1.0) + 1));
      for (let iu = 0; iu < nU; iu++) {
        const lx = -hl + (2 * hl * iu) / (nU - 1);
        for (let iv = 0; iv < nV; iv++) {
          const ly = -hw + (2 * hw * iv) / (nV - 1);
          const wx = cx + R[0][0] * lx + R[0][1] * ly + R[0][2] * (-hh);
          const wy = cy + R[1][0] * lx + R[1][1] * ly + R[1][2] * (-hh);
          const dz = R[2][0] * lx + R[2][1] * ly + R[2][2] * (-hh);
          const gz = sampleUpperGroundZ(surface, wx, wy, fallbackGroundZ, zOff);
          const needCz = gz - dz;
          if (needCz > maxSampleNeedCz) maxSampleNeedCz = needCz;
        }
      }

      const finalCz = Math.max(centerNeedCz, maxSampleNeedCz + clearance);
      snapped[2] = finalCz;
      return {
        points: snapped,
        groundZ: centerGz,
        targetGroundZ: centerGz,
        centerGz,
        minCornerGz,
        maxCornerGz,
        deltaZ: finalCz - (Number(cuboidPoints[2]) || 0),
        tilted: false,
        localRollDeg: 0,
        localPitchDeg: 0,
        slopeX: 0,
        slopeY: 0,
      };
    }

    const gInfo = computeCuboidSurfaceGroundZ(cuboidPoints, surface, fallbackGroundZ, zOff, opts);
    const snapped = computeGroundSnappedPoints(cuboidPoints, gInfo.targetGroundZ);
    return {
      points: snapped,
      groundZ: gInfo.targetGroundZ,
      deltaZ: snapped[2] - (Number(cuboidPoints && cuboidPoints[2]) || 0),
      tilted: false,
      localRollDeg: 0,
      localPitchDeg: 0,
      slopeX: 0,
      slopeY: 0,
      ...gInfo,
    };
  }

