  // ---- 3D -> 2D Camera Projection (exact port of projection3d.ts) ----

  function extractCameraKey(text, availableKeys = null) {
    if (!text) return null;
    const raw = String(text).trim();
    const low = raw.toLowerCase();
    const availList = Array.isArray(availableKeys)
      ? availableKeys.map((k) => String(k).toLowerCase())
      : (availableKeys && typeof availableKeys === 'object'
        ? Object.keys(availableKeys).map((k) => String(k).toLowerCase())
        : null);

    if (availList && availList.length) {
      const stem = low.replace(/\.[a-z0-9]+$/i, '');
      const exact = availList.find((k) => k === low || k === stem);
      if (exact) return exact;
      const bySub = [...availList].sort((a, b) => b.length - a.length);
      for (const k of bySub) {
        const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(stem) || stem.includes(k)) {
          return k;
        }
      }
      const numMatch = low.match(/(?:cam(?:era)?|image)[_-]?0*(\d+)/);
      if (numMatch) {
        const numInt = String(Number(numMatch[1]));
        const pad2 = numInt.padStart(2, '0');
        const alias = availList.find(
          (k) => k === `cam${numInt}` || k === `cam${pad2}` || k === `cam_${numInt}` || k === `cam_${pad2}` || k.endsWith(`_${numInt}`) || k.endsWith(`_${pad2}`),
        );
        if (alias) return alias;
      }
    }

    const m = raw.match(/(cam\d+)/i);
    if (m) return m[1].toLowerCase();
    const nuscMatch = low.match(/(cam_(?:front_left|front_right|back_left|back_right|front|back))(?=$|[^a-z0-9]|__|_+\d|\.)/);
    if (nuscMatch) return nuscMatch[1];
    const named = low.match(/\b(cam_[a-z0-9_]+|camera_?\d+|image_?\d+)\b/);
    return named ? named[1] : null;
  }

  const VF_7CAM_PRESET = {
    cam01: { az: -90.00, pitch: 0.48, roll: -0.55, fov: 90.07, cxRatio: 935.0 / 1920, cyRatio: 519.1 / 1020, pos: [-0.14, -0.37, -0.30], dist: [-0.3121, 0.1024, 0.0003, -0.0004, -0.0158] },
    cam03: { az: -89.40, pitch: 1.13, roll: -0.88, fov: 52.70, cxRatio: 959.5 / 1920, cyRatio: 509.5 / 1020, pos: [0.04, -0.41, -0.31], dist: [-0.5812, 0.4390, 0.0076, 0.0003, 0.0] },
    cam05: { az: 43.18, pitch: 0.38, roll: -0.66, fov: 90.23, cxRatio: 942.1 / 1920, cyRatio: 535.0 / 1020, pos: [0.93, -1.25, -0.99], dist: [-0.3223, 0.1121, 0.0001, -0.0006, -0.0184] },
    cam06: { az: -31.70, pitch: 0.35, roll: 0.21, fov: 89.99, cxRatio: 931.0 / 1920, cyRatio: 527.6 / 1020, pos: [0.83, 1.64, -0.78], dist: [-0.3410, 0.1383, -0.0004, 0.0002, -0.0284] },
    cam07: { az: -148.21, pitch: 2.01, roll: 1.47, fov: 90.08, cxRatio: 945.1 / 1920, cyRatio: 541.2 / 1020, pos: [-0.83, 1.66, -0.77], dist: [-0.3242, 0.1146, 0.0003, -0.0003, -0.0195] },
    cam08: { az: 142.17, pitch: 0.50, roll: 0.27, fov: 89.92, cxRatio: 933.0 / 1920, cyRatio: 538.5 / 1020, pos: [-0.94, -1.25, -0.99], dist: [-0.3346, 0.1279, 0.0002, 0.0003, -0.0239] },
    cam09: { az: 90.97, pitch: 2.51, roll: 0.15, fov: 90.16, cxRatio: 957.8 / 1920, cyRatio: 565.3 / 1020, pos: [0.00, 0.77, -0.23], dist: [-0.3152, 0.1068, 0.0, 0.0001, -0.0174] },
  };

  // Standard nuScenes 6-camera rig in LIDAR_TOP frame (+Y Forward, +X Right, +Z Up)
  const NUSCENES_6CAM_PRESET = {
    cam_front: { az: 90.0, pitch: -0.8, roll: 0.0, fov: 64.6, cxRatio: 0.510, cyRatio: 0.546, pos: [-0.016, 0.757, -0.329] },
    cam_front_right: { az: 35.0, pitch: -0.5, roll: 0.0, fov: 64.8, cxRatio: 0.505, cyRatio: 0.545, pos: [0.493, 0.607, -0.344] },
    cam_back_right: { az: -20.0, pitch: -0.8, roll: 0.0, fov: 64.8, cxRatio: 0.505, cyRatio: 0.557, pos: [0.481, 0.071, -0.278] },
    cam_back: { az: -90.0, pitch: -1.2, roll: 0.0, fov: 89.4, cxRatio: 0.518, cyRatio: 0.534, pos: [-0.003, -0.916, -0.262] },
    cam_back_left: { az: -160.0, pitch: -0.8, roll: 0.0, fov: 65.0, cxRatio: 0.495, cyRatio: 0.547, pos: [-0.485, 0.088, -0.268] },
    cam_front_left: { az: 145.0, pitch: -0.5, roll: 0.0, fov: 64.3, cxRatio: 0.516, cyRatio: 0.533, pos: [-0.495, 0.580, -0.331] },
  };

  function isNuscenes6CamRig(camKey, totalCards = 1, allCamKeys = null) {
    const key = String(camKey || '').trim().toLowerCase();
    if (!key || !NUSCENES_6CAM_PRESET[key]) return false;
    const uniqueKeys = Array.isArray(allCamKeys)
      ? Array.from(new Set(allCamKeys.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean)))
      : [];
    if (uniqueKeys.includes('cam_left') || uniqueKeys.includes('cam_right')) return false;
    const diagKeys = ['cam_front_left', 'cam_front_right', 'cam_back_left', 'cam_back_right'];
    if (diagKeys.includes(key)) return true;
    if (uniqueKeys.some((k) => diagKeys.includes(k))) return true;
    if (Number(totalCards) === 6 && (key === 'cam_front' || key === 'cam_back')) return true;
    return false;
  }

  function isVf7CamRig(camKey, totalCards = 1, allCamKeys = null, frameFilename = '') {
    const key = String(camKey || '').trim().toLowerCase();
    if (!key || !VF_7CAM_PRESET[key]) return false;
    const uniqueKeys = Array.isArray(allCamKeys)
      ? Array.from(new Set(allCamKeys.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean)))
      : [];
    if (uniqueKeys.includes('cam02') || uniqueKeys.includes('cam04')) return false;
    if (uniqueKeys.includes('cam01') && uniqueKeys.includes('cam03')) return true;
    if (
      uniqueKeys.length >= 2 &&
      uniqueKeys.every((k) => Boolean(VF_7CAM_PRESET[k])) &&
      uniqueKeys.some((k) => k !== 'cam01')
    ) {
      return true;
    }
    if (Number(totalCards) === 7) return true;
    if (/s\d{2}f\d{2}/i.test(String(frameFilename || ''))) return true;
    return false;
  }

  function inferAuto360CameraSpec(camKey, cardIndex = 0, totalCards = 1, allCamKeys = null, frameFilename = '', rigPresetOverride = 'auto') {
    const key = String(camKey || '').trim().toLowerCase();
    const mode = String(rigPresetOverride || 'auto');

    if ((mode === 'vf7' || mode === 'auto') && (mode === 'vf7' ? VF_7CAM_PRESET[key] : isVf7CamRig(key, totalCards, allCamKeys, frameFilename))) {
      const p = VF_7CAM_PRESET[key];
      return {
        azimuthDeg: p.az,
        fovDeg: p.fov,
        pitchDeg: p.pitch,
        rollDeg: p.roll,
        cxRatio: p.cxRatio,
        cyRatio: p.cyRatio,
        pos: p.pos,
        dist: p.dist,
        rigPreset: 'vf7',
      };
    }

    const resolveNuscenesKey = (rawKey) => {
      if (NUSCENES_6CAM_PRESET[rawKey]) return rawKey;
      if (/front[_ -]?left|(^|[_ -])fl($|[_ -])/.test(rawKey)) return 'cam_front_left';
      if (/front[_ -]?right|(^|[_ -])fr($|[_ -])/.test(rawKey)) return 'cam_front_right';
      if (/(back|rear)[_ -]?left|(^|[_ -])(bl|rl)($|[_ -])/.test(rawKey)) return 'cam_back_left';
      if (/(back|rear)[_ -]?right|(^|[_ -])(br|rr)($|[_ -])/.test(rawKey)) return 'cam_back_right';
      if (/front|(^|[_ -])cam[_ -]?f($|[_ -])/.test(rawKey)) return 'cam_front';
      if (/back|rear|(^|[_ -])cam[_ -]?b($|[_ -])/.test(rawKey)) return 'cam_back';
      return null;
    };

    if (mode === 'nuscenes_y' || mode === 'nuscenes_x' || (mode === 'auto' && isNuscenes6CamRig(key, totalCards, allCamKeys))) {
      const nKey = resolveNuscenesKey(key);
      if (nKey && NUSCENES_6CAM_PRESET[nKey]) {
        const p = NUSCENES_6CAM_PRESET[nKey];
        const isX = mode === 'nuscenes_x';
        return {
          azimuthDeg: isX ? normalizeYawDeg(p.az - 90) : p.az,
          fovDeg: p.fov,
          pitchDeg: p.pitch,
          rollDeg: p.roll,
          cxRatio: p.cxRatio,
          cyRatio: p.cyRatio,
          pos: isX ? [p.pos[1], -p.pos[0], p.pos[2]] : p.pos,
          dist: [0, 0, 0, 0, 0],
          rigPreset: isX ? 'nuscenes6_x' : 'nuscenes6',
        };
      }
    }

    let azDeg;
    if (/front[_ -]?left|(^|[_ -])fl($|[_ -])/.test(key)) azDeg = 55;
    else if (/front[_ -]?right|(^|[_ -])fr($|[_ -])/.test(key)) azDeg = -55;
    else if (/(back|rear)[_ -]?left|(^|[_ -])(bl|rl)($|[_ -])/.test(key)) azDeg = 125;
    else if (/(back|rear)[_ -]?right|(^|[_ -])(br|rr)($|[_ -])/.test(key)) azDeg = -125;
    else if (/front|(^|[_ -])cam[_ -]?f($|[_ -])/.test(key)) azDeg = 0;
    else if (/back|rear|(^|[_ -])cam[_ -]?b($|[_ -])/.test(key)) azDeg = 180;
    else if (/left|(^|[_ -])cam[_ -]?l($|[_ -])/.test(key)) azDeg = 90;
    else if (/right|(^|[_ -])cam[_ -]?r($|[_ -])/.test(key)) azDeg = -90;
    else {
      let n = Math.max(1, Number(totalCards) || 1);
      let idx = Math.max(0, Number(cardIndex) || 0);
      const uniqueKeys = Array.isArray(allCamKeys)
        ? Array.from(new Set(allCamKeys.map((k) => String(k || '').toLowerCase()).filter(Boolean)))
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        : [];
      if (uniqueKeys.length > 1 && key) {
        const found = uniqueKeys.indexOf(key);
        if (found >= 0) {
          idx = found;
          n = Math.max(n, uniqueKeys.length);
        }
      } else if (n > 1 && key) {
        const numMatch = key.match(/(?:cam(?:era)?|image)[_-]?0*(\d+)/) || key.match(/(\d+)$/);
        if (numMatch) {
          const parsedIdx = Number(numMatch[1]);
          if (Number.isFinite(parsedIdx) && parsedIdx >= 1) {
            idx = (parsedIdx - 1) % n;
          }
        }
      }
      azDeg = normalizeYawDeg(-idx * (360 / n));
    }

    if (mode === 'generic_y') {
      azDeg = normalizeYawDeg(azDeg + 90);
    }

    return {
      azimuthDeg: azDeg,
      fovDeg: 90,
      pitchDeg: 0,
      rollDeg: 0,
      cxRatio: 0.5,
      cyRatio: 0.5,
      pos: [0, 0, 0],
      dist: [0, 0, 0, 0, 0],
      rigPreset: mode === 'generic_y' ? 'generic_y' : 'generic',
    };
  }

  function inferAuto360AzimuthDeg(camKey, cardIndex = 0, totalCards = 1, allCamKeys = null, frameFilename = '', rigPresetOverride = 'auto') {
    return inferAuto360CameraSpec(camKey, cardIndex, totalCards, allCamKeys, frameFilename, rigPresetOverride).azimuthDeg;
  }

  function buildAuto360CameraCalib(width, height, azimuthDeg = 0, fovDeg = 90, pitchDeg = 0, opts = null) {
    const w = Math.max(1, Number(width) || 1920);
    const h = Math.max(1, Number(height) || 1020);
    const fov = Math.max(35, Math.min(150, Number(fovDeg) || 90));
    const az = ((Number(azimuthDeg) || 0) * Math.PI) / 180;
    const pitch = (Math.max(-45, Math.min(45, Number(pitchDeg) || 0)) * Math.PI) / 180;
    const roll = (Math.max(-45, Math.min(45, Number(opts && opts.rollDeg) || 0)) * Math.PI) / 180;
    const ca = Math.cos(az);
    const sa = Math.sin(az);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    const hr = [sa, -ca, 0];
    const hd = [sp * ca, sp * sa, -cp];
    const fz = [cp * ca, cp * sa, sp];
    const rx = [cr * hr[0] + sr * hd[0], cr * hr[1] + sr * hd[1], cr * hr[2] + sr * hd[2]];
    const dy = [-sr * hr[0] + cr * hd[0], -sr * hr[1] + cr * hd[1], -sr * hr[2] + cr * hd[2]];

    const rawPos = (opts && Array.isArray(opts.pos) && opts.pos.length >= 3) ? opts.pos : [0, 0, 0];
    const gy = ((Number(opts && opts.globalYawOffsetDeg) || 0) * Math.PI) / 180;
    const cgy = Math.cos(gy);
    const sgy = Math.sin(gy);
    const rPos = [
      cgy * (Number(rawPos[0]) || 0) - sgy * (Number(rawPos[1]) || 0),
      sgy * (Number(rawPos[0]) || 0) + cgy * (Number(rawPos[1]) || 0),
      Number(rawPos[2]) || 0,
    ];
    const tx = -(rx[0] * rPos[0] + rx[1] * rPos[1] + rx[2] * rPos[2]);
    const ty = -(dy[0] * rPos[0] + dy[1] * rPos[1] + dy[2] * rPos[2]);
    const tz = -(fz[0] * rPos[0] + fz[1] * rPos[1] + fz[2] * rPos[2]);

    const T = [
      [rx[0], rx[1], rx[2], tx],
      [dy[0], dy[1], dy[2], ty],
      [fz[0], fz[1], fz[2], tz],
      [0, 0, 0, 1],
    ];
    const fx = (w * 0.5) / Math.tan((fov * Math.PI) / 360);
    const cxRatio = (opts && Number.isFinite(Number(opts.cxRatio))) ? Number(opts.cxRatio) : 0.5;
    const cyRatio = (opts && Number.isFinite(Number(opts.cyRatio))) ? Number(opts.cyRatio) : 0.5;
    const K = [
      [fx, 0, w * cxRatio],
      [0, fx, h * cyRatio],
      [0, 0, 1],
    ];
    const rawDist = (opts && Array.isArray(opts.dist)) ? opts.dist : [0, 0, 0, 0, 0];
    const D = [...rawDist, 0, 0, 0, 0, 0].slice(0, 5).map((v) => Number(v) || 0);
    const size = [w, h];
    const hasDist = D.some((v) => Math.abs(v) > 1e-12);
    const r2max = hasDist ? computeMaxRadius2(D) : computeDefaultR2Max(K, size);
    return { K, T, D, size, r2max, isAuto360: true };
  }

  function worldToCamPoint(pt, T) {
    return [
      T[0][0] * pt[0] + T[0][1] * pt[1] + T[0][2] * pt[2] + T[0][3],
      T[1][0] * pt[0] + T[1][1] * pt[1] + T[1][2] * pt[2] + T[1][3],
      T[2][0] * pt[0] + T[2][1] * pt[1] + T[2][2] * pt[2] + T[2][3],
    ];
  }

  function projectCamPoint(camPt, cam, scaleX, scaleY) {
    const [xc, yc, zc] = camPt;
    if (zc < MIN_DEPTH_M) return null;
    const a = xc / zc;
    const b = yc / zc;
    const r2 = a * a + b * b;
    if (cam.r2max !== null && cam.r2max !== undefined && r2 > cam.r2max) return null;

    const D = cam.D || [];
    const k1 = D[0] || 0;
    const k2 = D[1] || 0;
    const p1 = D[2] || 0;
    const p2 = D[3] || 0;
    const k3 = D[4] || 0;
    const radial = 1.0 + k1 * r2 + k2 * r2 * r2 + k3 * r2 * r2 * r2;
    const ad = a * radial + 2.0 * p1 * a * b + p2 * (r2 + 2.0 * a * a);
    const bd = b * radial + p1 * (r2 + 2.0 * b * b) + 2.0 * p2 * a * b;
    const K = cam.K;
    const u = K[0][0] * ad + K[0][1] * bd + K[0][2];
    const v = K[1][1] * bd + K[1][2];
    return [u * scaleX, v * scaleY];
  }

  function projectEdgePolylines(pA, pB, cam, scaleX, scaleY) {
    let a = pA;
    let b = pB;
    const za = a[2];
    const zb = b[2];
    if (za < MIN_DEPTH_M && zb < MIN_DEPTH_M) return [];
    if (za < MIN_DEPTH_M || zb < MIN_DEPTH_M) {
      const dz = zb - za;
      if (Math.abs(dz) < 1e-9) return [];
      const t = (MIN_DEPTH_M - za) / dz;
      const mid = [
        a[0] + t * (b[0] - a[0]),
        a[1] + t * (b[1] - a[1]),
        MIN_DEPTH_M,
      ];
      if (za < MIN_DEPTH_M) a = mid;
      else b = mid;
    }

    const pieces = [];
    let line = [];
    for (let s = 0; s <= EDGE_STEPS; s++) {
      const f = s / EDGE_STEPS;
      const pt = [
        a[0] + f * (b[0] - a[0]),
        a[1] + f * (b[1] - a[1]),
        a[2] + f * (b[2] - a[2]),
      ];
      const uv = projectCamPoint(pt, cam, scaleX, scaleY);
      if (uv === null) {
        if (line.length > 1) pieces.push(line);
        line = [];
      } else {
        line.push(uv);
      }
    }
    if (line.length > 1) pieces.push(line);
    return pieces;
  }

  function clipSegment2D(x0, y0, x1, y1, w, h) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    let t0 = 0.0;
    let t1 = 1.0;
    const checks = [[-dx, x0], [dx, w - x0], [-dy, y0], [dy, h - y0]];
    for (const [p, q] of checks) {
      if (Math.abs(p) < 1e-12) {
        if (q < 0) return null;
      } else {
        const r = q / p;
        if (p < 0) {
          if (r > t1) return null;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return null;
          if (r < t1) t1 = r;
        }
      }
    }
    return [x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy];
  }

  function hexToRgba(hex, alpha) {
    const clean = String(hex || '#52c41a').replace('#', '');
    if (clean.length !== 6) return `rgba(250, 173, 20, ${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return `rgba(250, 173, 20, ${alpha})`;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function boxesOverlap2D(a, b, pad = 2) {
    return !(
      a.x + a.w + pad <= b.x ||
      b.x + b.w + pad <= a.x ||
      a.y + a.h + pad <= b.y ||
      b.y + b.h + pad <= a.y
    );
  }

  /** Project ego ground-plane range rings onto a 2D camera overlay canvas. */
  // Polar "free range" map from LiDAR: for each bearing bin, distance to the nearest obstacle point standing
  // 0.35–3 m above the local ground. Uses the 2nd nearest hit per bin so a single stray point never hides a ring.
  function buildObstacleRangeMap(positions, groundZ = -1.73, surface = null, bins = 720) {
    const nBins = Math.max(36, Math.min(3600, Math.round(Number(bins) || 720)));
    const first = new Float32Array(nBins).fill(Infinity);
    const second = new Float32Array(nBins).fill(Infinity);
    if (!positions || positions.length < 3) return { bins: nBins, minDist: second };
    const gz0 = Number.isFinite(Number(groundZ)) ? Number(groundZ) : -1.73;
    const surf = surface && surface.ok ? surface : null;
    const twoPi = Math.PI * 2;
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const x = positions[i];
      const y = positions[i + 1];
      const d = Math.hypot(x, y);
      if (!(d > 1.2 && d < 90)) continue;
      const gz = surf ? sampleGroundSurfaceZ(surf, x, y, gz0) : gz0;
      const h = positions[i + 2] - gz;
      if (h < 0.35 || h > 3.0) continue;
      let a = Math.atan2(y, x);
      if (a < 0) a += twoPi;
      const b = Math.min(nBins - 1, Math.floor((a / twoPi) * nBins));
      if (d < first[b]) {
        second[b] = first[b];
        first[b] = d;
      } else if (d < second[b]) {
        second[b] = d;
      }
    }
    return { bins: nBins, minDist: second };
  }

  function isRangeOccluded(obstacleMap, thetaRad, radius, marginM = 0.6) {
    if (!obstacleMap || !obstacleMap.minDist) return false;
    const n = obstacleMap.bins || obstacleMap.minDist.length;
    let a = Number(thetaRad) % (Math.PI * 2);
    if (a < 0) a += Math.PI * 2;
    const b = Math.min(n - 1, Math.floor((a / (Math.PI * 2)) * n));
    return obstacleMap.minDist[b] < Number(radius) - marginM;
  }

  function drawProjectedRangeRingsOnCanvas(ctx, canvasWidth, canvasHeight, cam, options = {}) {
    if (!ctx || !cam || !cam.K || !cam.T || canvasWidth <= 0 || canvasHeight <= 0) {
      return { ringsDrawn: 0, labelsDrawn: 0, visibleRadii: [] };
    }
    const rawRadii = Array.isArray(options.radii) && options.radii.length
      ? options.radii
      : DEFAULT_SETTINGS.rangeRingRadii;
    const radii = Array.from(new Set(
      rawRadii.map(Number).filter((r) => Number.isFinite(r) && r > 0 && r <= 500),
    )).sort((a, b) => a - b);
    if (!radii.length) {
      return { ringsDrawn: 0, labelsDrawn: 0, visibleRadii: [] };
    }

    const baseGroundZ = Number.isFinite(Number(options.groundZ)) ? Number(options.groundZ) : -1.73;
    const zOffset = Number.isFinite(Number(options.groundZOffset)) ? Number(options.groundZOffset) : 0;
    const surface = options.surface && options.surface.ok ? options.surface : null;
    const compact = Boolean(options.compact);
    const showLabels = options.showLabels !== false;
    const ringOpacityRaw = Number(options.ringOpacity);
    const ringOpacity = Number.isFinite(ringOpacityRaw) && ringOpacityRaw > 0
      ? Math.min(1, ringOpacityRaw)
      : (compact ? 0.72 : 0.88);
    const segments = Math.max(48, Math.min(240, Math.round(Number(options.segments) || 144)));
    const obstacleMap = options.obstacleMap && options.obstacleMap.minDist ? options.obstacleMap : null;

    const srcW = Math.max(1, (cam.size && cam.size[0]) || canvasWidth);
    const srcH = Math.max(1, (cam.size && cam.size[1]) || canvasHeight);
    const scaleX = canvasWidth / srcW;
    const scaleY = canvasHeight / srcH;

    const displayW = Number(options.displayWidth) || 0;
    const uiScale = displayW > 0 ? Math.max(1.0, Math.min(3.5, canvasWidth / Math.max(240, displayW))) : 1.0;
    const lw = (compact ? 1.35 : 1.85) * uiScale;
    const fontScale = Math.min(2.6, uiScale);

    const marginX = Math.min(canvasWidth * 0.14, 26 * fontScale);
    const marginY = Math.min(canvasHeight * 0.14, 14 * fontScale);
    const visibleRingRecords = [];

    for (let rIdx = 0; rIdx < radii.length; rIdx++) {
      const radius = radii[rIdx];
      const color = RING_COLORS[rIdx % RING_COLORS.length];
      const camPts = new Array(segments);
      const uvPts = new Array(segments);

      for (let i = 0; i < segments; i++) {
        const theta = (i / segments) * Math.PI * 2;
        const wx = radius * Math.cos(theta);
        const wy = radius * Math.sin(theta);
        const wz = (surface ? sampleGroundSurfaceZ(surface, wx, wy, baseGroundZ) : baseGroundZ) + zOffset;
        const camPt = worldToCamPoint([wx, wy, wz], cam.T);
        camPts[i] = camPt;
        uvPts[i] = projectCamPoint(camPt, cam, scaleX, scaleY);
      }

      const clippedSegments = [];
      const occludedSegments = [];
      const pushClipped = (x0, y0, x1, y1, occluded) => {
        const seg = clipSegment2D(x0, y0, x1, y1, canvasWidth, canvasHeight);
        if (!seg) return;
        const dx = seg[2] - seg[0];
        const dy = seg[3] - seg[1];
        if (dx * dx + dy * dy < 0.25) return;
        (occluded ? occludedSegments : clippedSegments).push(seg);
      };

      for (let i = 0; i < segments; i++) {
        const j = (i + 1) % segments;
        const camA = camPts[i];
        const camB = camPts[j];
        if (camA[2] < MIN_DEPTH_M && camB[2] < MIN_DEPTH_M) continue;
        // Ring arc hidden behind an obstacle (car, wall...) nearer than the ring on this bearing → draw it faded
        const occluded = obstacleMap
          ? isRangeOccluded(obstacleMap, ((i + 0.5) / segments) * Math.PI * 2, radius)
          : false;
        const uvA = uvPts[i];
        const uvB = uvPts[j];
        if (uvA && uvB) {
          pushClipped(uvA[0], uvA[1], uvB[0], uvB[1], occluded);
        } else {
          const pieces = projectEdgePolylines(camA, camB, cam, scaleX, scaleY);
          for (const poly of pieces) {
            for (let k = 1; k < poly.length; k++) {
              pushClipped(poly[k - 1][0], poly[k - 1][1], poly[k][0], poly[k][1], occluded);
            }
          }
        }
      }

      if (!clippedSegments.length && !occludedSegments.length) continue;

      const drawPathSegments = (list) => {
        if (!list.length) return;
        ctx.beginPath();
        for (let i = 0; i < list.length; i++) {
          const seg = list[i];
          ctx.moveTo(seg[0], seg[1]);
          ctx.lineTo(seg[2], seg[3]);
        }
        ctx.stroke();
      };

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = ringOpacity;
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);

      // Dark road-contrast casing beneath colored distance arc
      ctx.strokeStyle = 'rgba(9, 14, 26, 0.56)';
      ctx.lineWidth = lw + 1.8 * uiScale;
      drawPathSegments(clippedSegments);

      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      drawPathSegments(clippedSegments);

      // Behind-obstacle part: thin, faded, dashed so it never reads as "painted on the car"
      if (occludedSegments.length) {
        ctx.globalAlpha = ringOpacity * 0.22;
        if (typeof ctx.setLineDash === 'function') ctx.setLineDash([3 * uiScale, 4 * uiScale]);
        ctx.lineWidth = Math.max(1, lw * 0.7);
        drawPathSegments(occludedSegments);
      }
      ctx.restore();

      if (!clippedSegments.length) continue;

      const innerCands = [];
      const fallbackCands = [];
      for (let i = 0; i < clippedSegments.length; i++) {
        const seg = clippedSegments[i];
        const mx = (seg[0] + seg[2]) * 0.5;
        const my = (seg[1] + seg[3]) * 0.5;
        const cand = { x: mx, y: my, distCenter: Math.abs(mx - canvasWidth * 0.5) };
        if (mx >= marginX && mx <= canvasWidth - marginX && my >= marginY && my <= canvasHeight - marginY) {
          innerCands.push(cand);
        } else if (mx >= 4 && mx <= canvasWidth - 4 && my >= 4 && my <= canvasHeight - 4) {
          fallbackCands.push(cand);
        }
      }
      const candidates = (innerCands.length ? innerCands : fallbackCands)
        .sort((a, b) => a.distCenter - b.distCenter);

      visibleRingRecords.push({ radius, color, candidates });
    }

    // On small cards only the nearest & farthest ring get a label (avoids 10/20/30m pills piling up at the horizon)
    if (compact && visibleRingRecords.length > 2) {
      const keep = new Set([visibleRingRecords[0], visibleRingRecords[visibleRingRecords.length - 1]]);
      visibleRingRecords.forEach((rec) => {
        if (!keep.has(rec)) rec.candidates = [];
      });
    }

    let labelsDrawn = 0;
    if (showLabels && visibleRingRecords.length > 0) {
      const fontPx = Math.round(10 * fontScale);
      const accentW = Math.max(2, Math.round(3 * fontScale));
      const padH = Math.round(4.5 * fontScale);
      const bh = Math.round(fontPx + 4 * fontScale);
      const placedLabels = [];

      ctx.save();
      ctx.font = `bold ${fontPx}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';

      for (const rec of visibleRingRecords) {
        if (!rec.candidates.length) continue;
        const labelStr = `${Math.round(rec.radius * 10) / 10}m`;
        const textW = typeof ctx.measureText === 'function'
          ? ctx.measureText(labelStr).width
          : labelStr.length * fontPx * 0.62;
        const bw = accentW + textW + padH * 2;
        const maxX = Math.max(4, canvasWidth - bw - 4);
        const maxY = Math.max(4, canvasHeight - bh - 4);

        const buildBox = (cx, cy, dyOffset) => ({
          x: Math.max(4, Math.min(maxX, cx - bw * 0.5)),
          y: Math.max(4, Math.min(maxY, cy - bh - 3 * fontScale + dyOffset)),
          w: bw,
          h: bh,
        });

        let chosenBox = null;
        const dyOffsets = [0, -(bh + 4 * fontScale), bh + 4 * fontScale];
        for (const dyOff of dyOffsets) {
          for (const cand of rec.candidates) {
            const box = buildBox(cand.x, cand.y, dyOff);
            if (!placedLabels.some((prev) => boxesOverlap2D(box, prev, 2 * fontScale))) {
              chosenBox = box;
              break;
            }
          }
          if (chosenBox) break;
        }
        if (!chosenBox) {
          // No free spot: skip this label instead of stacking it on top of another one
          continue;
        }
        placedLabels.push(chosenBox);

        ctx.fillStyle = 'rgba(9, 14, 26, 0.84)';
        ctx.fillRect(chosenBox.x, chosenBox.y, bw, bh);
        ctx.fillStyle = rec.color;
        ctx.fillRect(chosenBox.x, chosenBox.y, accentW, bh);
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(labelStr, chosenBox.x + accentW + padH, chosenBox.y + Math.round(2 * fontScale));
        labelsDrawn++;
      }
      ctx.restore();
    }

    return {
      ringsDrawn: visibleRingRecords.length,
      labelsDrawn,
      visibleRadii: visibleRingRecords.map((r) => r.radius),
    };
  }

  function drawProjectedCuboidsOnCanvas(ctx, canvasWidth, canvasHeight, cam, cuboids, mode, compact = false, options = {}) {
    if (!cam || mode === 'off' || !cuboids || cuboids.length === 0 || canvasWidth <= 0 || canvasHeight <= 0) {
      return [];
    }
    const showDistance = options.showDistanceToEgo !== false;
    const outOfRangeM = Number(options.highlightOutOfRangeM || 0);
    const hoveredClientID = options.hoveredClientID !== undefined ? options.hoveredClientID : null;
    const srcW = Math.max(1, (cam.size && cam.size[0]) || canvasWidth);
    const srcH = Math.max(1, (cam.size && cam.size[1]) || canvasHeight);
    const scaleX = canvasWidth / srcW;
    const scaleY = canvasHeight / srcH;

    const prepared = [];
    for (const item of cuboids) {
      const pts = item.points;
      if (!pts || pts.length < 9) continue;
      const [cx, cy, cz, rx, ry, rz, l, w, h] = pts;
      if (l <= 0 || w <= 0 || h <= 0) continue;

      const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
      const hl = l * 0.5;
      const hw = w * 0.5;
      const hh = h * 0.5;

      const localCorners = [
        [hl, -hw, -hh], [hl, hw, -hh], [-hl, hw, -hh], [-hl, -hw, -hh],
        [hl, -hw, hh], [hl, hw, hh], [-hl, hw, hh], [-hl, -hw, hh],
      ];
      const camCorners = localCorners.map(([lx, ly, lz]) => worldToCamPoint([
        cx + R[0][0] * lx + R[0][1] * ly + R[0][2] * lz,
        cy + R[1][0] * lx + R[1][1] * ly + R[1][2] * lz,
        cz + R[2][0] * lx + R[2][1] * ly + R[2][2] * lz,
      ], cam.T));
      if (Math.max(...camCorners.map((c) => c[2])) < MIN_DEPTH_M) continue;

      const tipLen = Math.min(0.85, hl * 0.45);
      const camFrontCenter = worldToCamPoint([cx + R[0][0] * hl, cy + R[1][0] * hl, cz + R[2][0] * hl], cam.T);
      const camTip = worldToCamPoint([cx + R[0][0] * (hl + tipLen), cy + R[1][0] * (hl + tipLen), cz + R[2][0] * (hl + tipLen)], cam.T);

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [i, j] of BOX_EDGES) {
        const pieces = projectEdgePolylines(camCorners[i], camCorners[j], cam, scaleX, scaleY);
        for (const poly of pieces) {
          for (let k = 1; k < poly.length; k++) {
            const seg = clipSegment2D(poly[k - 1][0], poly[k - 1][1], poly[k][0], poly[k][1], canvasWidth, canvasHeight);
            if (seg) {
              minX = Math.min(minX, seg[0], seg[2]);
              minY = Math.min(minY, seg[1], seg[3]);
              maxX = Math.max(maxX, seg[0], seg[2]);
              maxY = Math.max(maxY, seg[1], seg[3]);
            }
          }
        }
      }
      if (!Number.isFinite(minX)) continue;
      if ((maxX - minX) < 6 || (maxY - minY) < 6) continue;

      const centerCam = worldToCamPoint([cx, cy, cz], cam.T);
      prepared.push({
        item,
        centerDepth: centerCam[2],
        rangeM: Math.hypot(cx, cy),
        camCorners,
        camTip,
        camFrontCenter,
        minX,
        minY,
        maxX,
        maxY,
      });
    }

    prepared.sort((a, b) => {
      const prioA = (a.item.isLive ? 2 : 0) + (a.item.isActive ? 1 : 0);
      const prioB = (b.item.isLive ? 2 : 0) + (b.item.isActive ? 1 : 0);
      if (prioA !== prioB) return prioA - prioB;
      return b.centerDepth - a.centerDepth;
    });

    const hitBoxes = [];
    const displayW = Number(options.displayWidth) || 0;
    const uiScale = displayW > 0 ? Math.max(1.0, Math.min(3.5, canvasWidth / Math.max(240, displayW))) : 1.0;
    const lwBase = (compact ? 1.5 : 2.0) * uiScale;
    const fontScale = Math.min(2.6, uiScale);

    // Host (custom CVAT builds) already paints the saved cuboids on this image: keep only hit boxes + hover ring
    // for those. The box being dragged / drawn right now (isLive) is still painted in full every frame, because the
    // host only repaints from saved annotation states and would lag behind the mouse while aligning a box.
    const hostOverlay = Boolean(options.hostOverlay);

    ctx.save();
    for (const p of prepared) {
      const { item } = p;
      const baseColor = item.isLive ? '#faad14' : (item.color || '#52c41a');
      const isHovered = hoveredClientID !== null && item.clientID !== null && item.clientID === hoveredClientID;
      const highlight = item.isActive || item.isLive || isHovered;

      if (hostOverlay && !item.isLive) {
        if (isHovered) {
          ctx.save();
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = lwBase + 2.0 * uiScale;
          ctx.strokeRect(p.minX, p.minY, p.maxX - p.minX, p.maxY - p.minY);
          ctx.restore();
        }
        if (item.clientID !== null) {
          hitBoxes.push({ clientID: item.clientID, bbox: [p.minX, p.minY, p.maxX, p.maxY], depth: p.centerDepth });
        }
        continue;
      }

      if (mode === '3d' || mode === '3d+2d') {
        const frontPts = [];
        let frontValid = true;
        for (const cIdx of [0, 1, 5, 4]) {
          const uv = projectCamPoint(p.camCorners[cIdx], cam, scaleX, scaleY);
          if (!uv) {
            frontValid = false;
            break;
          }
          frontPts.push(uv);
        }
        if (frontValid && frontPts.length === 4) {
          ctx.beginPath();
          ctx.moveTo(frontPts[0][0], frontPts[0][1]);
          ctx.lineTo(frontPts[1][0], frontPts[1][1]);
          ctx.lineTo(frontPts[2][0], frontPts[2][1]);
          ctx.lineTo(frontPts[3][0], frontPts[3][1]);
          ctx.closePath();
          ctx.fillStyle = hexToRgba(baseColor, highlight ? 0.24 : 0.14);
          ctx.fill();

          ctx.strokeStyle = hexToRgba(baseColor, highlight ? 0.65 : 0.40);
          ctx.lineWidth = Math.max(1, lwBase * 0.7);
          ctx.beginPath();
          ctx.moveTo(frontPts[0][0], frontPts[0][1]);
          ctx.lineTo(frontPts[2][0], frontPts[2][1]);
          ctx.moveTo(frontPts[1][0], frontPts[1][1]);
          ctx.lineTo(frontPts[3][0], frontPts[3][1]);
          ctx.stroke();
        }

        const drawEdges = (strokeStyle, lineWidth) => {
          ctx.strokeStyle = strokeStyle;
          ctx.lineWidth = lineWidth;
          ctx.lineJoin = 'round';
          ctx.beginPath();
          for (const [i, j] of BOX_EDGES) {
            const pieces = projectEdgePolylines(p.camCorners[i], p.camCorners[j], cam, scaleX, scaleY);
            for (const poly of pieces) {
              ctx.moveTo(poly[0][0], poly[0][1]);
              for (let k = 1; k < poly.length; k++) ctx.lineTo(poly[k][0], poly[k][1]);
            }
          }
          ctx.stroke();
        };

        if (highlight) drawEdges('#ffffff', lwBase + 2.2 * uiScale);
        drawEdges(baseColor, highlight ? lwBase + 0.6 * uiScale : lwBase);

        const headingPieces = projectEdgePolylines(p.camFrontCenter, p.camTip, cam, scaleX, scaleY);
        if (headingPieces.length > 0) {
          ctx.strokeStyle = '#ff4d4f';
          ctx.lineWidth = highlight ? lwBase + 1.2 * uiScale : lwBase + 0.5 * uiScale;
          ctx.beginPath();
          for (const poly of headingPieces) {
            ctx.moveTo(poly[0][0], poly[0][1]);
            for (let k = 1; k < poly.length; k++) ctx.lineTo(poly[k][0], poly[k][1]);
          }
          ctx.stroke();
        }
      }

      if (mode === '2d' || mode === '3d+2d') {
        ctx.save();
        if (mode === '3d+2d') ctx.setLineDash([6 * uiScale, 4 * uiScale]);
        if (highlight) {
          ctx.strokeStyle = isHovered ? '#22d3ee' : '#ffffff';
          ctx.lineWidth = mode === '2d' ? lwBase + 1.8 * uiScale : lwBase + 1.2 * uiScale;
          ctx.strokeRect(p.minX, p.minY, p.maxX - p.minX, p.maxY - p.minY);
        }
        ctx.strokeStyle = isHovered ? '#22d3ee' : (highlight ? '#faad14' : baseColor);
        ctx.lineWidth = mode === '2d' ? (highlight ? lwBase + 0.6 * uiScale : lwBase) : (highlight ? 1.8 * uiScale : 1.2 * uiScale);
        ctx.strokeRect(p.minX, p.minY, p.maxX - p.minX, p.maxY - p.minY);
        ctx.restore();
      } else if (isHovered) {
        ctx.save();
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = lwBase + 2.0 * uiScale;
        ctx.strokeRect(p.minX, p.minY, p.maxX - p.minX, p.maxY - p.minY);
        ctx.restore();
      }

      if (!compact || highlight) {
        const outOfRange = outOfRangeM > 0 && p.rangeM > outOfRangeM;
        const idPart = item.clientID !== null ? ` #${item.clientID}` : ' [NEW]';
        const distPart = showDistance ? ` ${p.rangeM.toFixed(1)}m${outOfRange ? '!' : ''}` : '';
        const occPart = item.occluded ? ' [OCC]' : '';
        const dimPart = highlight && !compact
          ? ` (${item.points[6].toFixed(1)}x${item.points[7].toFixed(1)}x${item.points[8].toFixed(1)})`
          : '';
        const text = `${item.label}${idPart}${distPart}${occPart}${dimPart}`;

        const fontPx = Math.round((compact ? 11 : 13) * fontScale);
        ctx.font = `600 ${fontPx}px sans-serif`;
        const padX = Math.round((compact ? 4 : 6) * fontScale);
        const boxH = Math.round((compact ? 16 : 20) * fontScale);
        const tw = ctx.measureText(text).width;
        const bx = Math.max(2, Math.min(canvasWidth - tw - padX * 2 - 2, p.minX));
        const by = Math.max(2, p.minY >= boxH + 4 ? p.minY - boxH - 2 : p.minY + 2);

        ctx.fillStyle = highlight ? 'rgba(20, 20, 20, 0.88)' : 'rgba(15, 20, 28, 0.78)';
        ctx.fillRect(bx, by, tw + padX * 2, boxH);
        ctx.fillStyle = outOfRange ? '#ff4d4f' : (highlight ? '#faad14' : baseColor);
        ctx.fillRect(bx, by, Math.max(3, Math.round(3 * fontScale)), boxH);
        ctx.fillStyle = outOfRange ? '#ffb3b3' : '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, bx + padX + Math.round(2 * fontScale), by + boxH * 0.5);
      }

      if (item.clientID !== null) {
        hitBoxes.push({
          clientID: item.clientID,
          bbox: [p.minX, p.minY, p.maxX, p.maxY],
          depth: p.centerDepth,
        });
      }
    }
    ctx.restore();
    return hitBoxes;
  }

  function hitTestProjectedBoxes(canvas, clientX, clientY, hits) {
    if (!hits || !hits.length || !canvas || canvas.width <= 0 || canvas.height <= 0) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const scale = Math.min(rect.width / canvas.width, rect.height / canvas.height);
    const drawnW = canvas.width * scale;
    const drawnH = canvas.height * scale;
    const offsetX = (rect.width - drawnW) * 0.5;
    const offsetY = (rect.height - drawnH) * 0.5;

    const u = (clientX - rect.left - offsetX) / scale;
    const v = (clientY - rect.top - offsetY) / scale;
    if (u < 0 || v < 0 || u > canvas.width || v > canvas.height) return null;

    let bestID = null;
    let bestArea = Infinity;
    for (const h of hits) {
      const [x1, y1, x2, y2] = h.bbox;
      if (u >= x1 - 4 && u <= x2 + 4 && v >= y1 - 4 && v <= y2 + 4) {
        const area = (x2 - x1) * (y2 - y1);
        if (area < bestArea) {
          bestArea = area;
          bestID = h.clientID;
        }
      }
    }
    return bestID;
  }

  function rankCamerasForCuboid(cuboid, camerasByKey) {
    const empty = { bestCamKey: null, visibleKeys: [], ranked: [], byCam: {} };
    if (!cuboid || !Array.isArray(cuboid.points) || cuboid.points.length < 9 || !camerasByKey || typeof camerasByKey !== 'object') {
      return empty;
    }
    const [cx, cy, cz, rx, ry, rz, l, w, h] = cuboid.points;
    if (!(l > 0 && w > 0 && h > 0)) return empty;

    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const hl = l * 0.5;
    const hw = w * 0.5;
    const hh = h * 0.5;
    const localCorners = [
      [hl, -hw, -hh], [hl, hw, -hh], [-hl, hw, -hh], [-hl, -hw, -hh],
      [hl, -hw, hh], [hl, hw, hh], [-hl, hw, hh], [-hl, -hw, hh],
    ];
    const worldCorners = localCorners.map(([lx, ly, lz]) => [
      cx + R[0][0] * lx + R[0][1] * ly + R[0][2] * lz,
      cy + R[1][0] * lx + R[1][1] * ly + R[1][2] * lz,
      cz + R[2][0] * lx + R[2][1] * ly + R[2][2] * lz,
    ]);

    const ranked = [];
    const byCam = {};
    for (const [camKey, cam] of Object.entries(camerasByKey)) {
      if (!cam || !cam.T || !cam.K) continue;
      const width = Math.max(1, (cam.size && cam.size[0]) || 1920);
      const height = Math.max(1, (cam.size && cam.size[1]) || 1020);
      const camCorners = worldCorners.map((pt) => worldToCamPoint(pt, cam.T));
      if (Math.max(...camCorners.map((c) => c[2])) < MIN_DEPTH_M) continue;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [i, j] of BOX_EDGES) {
        const pieces = projectEdgePolylines(camCorners[i], camCorners[j], cam, 1, 1);
        for (const poly of pieces) {
          for (let k = 1; k < poly.length; k++) {
            const seg = clipSegment2D(poly[k - 1][0], poly[k - 1][1], poly[k][0], poly[k][1], width, height);
            if (seg) {
              minX = Math.min(minX, seg[0], seg[2]);
              minY = Math.min(minY, seg[1], seg[3]);
              maxX = Math.max(maxX, seg[0], seg[2]);
              maxY = Math.max(maxY, seg[1], seg[3]);
            }
          }
        }
      }
      if (!Number.isFinite(minX) || (maxX - minX) < 6 || (maxY - minY) < 6) continue;

      let inCorners = 0;
      for (const cc of camCorners) {
        const uv = projectCamPoint(cc, cam, 1, 1);
        if (uv && uv[0] >= 0 && uv[0] <= width && uv[1] >= 0 && uv[1] <= height) {
          inCorners++;
        }
      }
      const completeness = inCorners / 8;
      const areaRatio = ((maxX - minX) * (maxY - minY)) / (width * height);
      const centerU = (minX + maxX) * 0.5 / width;
      const centerV = (minY + maxY) * 0.5 / height;
      const centerDist = Math.hypot(centerU - 0.5, centerV - 0.5);
      const score = completeness * 1.5
        + Math.max(0, 1.0 - centerDist * 1.2) * 1.2
        + Math.min(0.6, Math.sqrt(Math.max(0, areaRatio)) * 1.4);

      const entry = {
        camKey,
        score,
        completeness,
        centerDist,
        areaRatio,
        bbox: [minX, minY, maxX, maxY],
      };
      ranked.push(entry);
      byCam[camKey] = entry;
    }

    ranked.sort((a, b) => (
      (b.score - a.score)
      || (a.centerDist - b.centerDist)
      || a.camKey.localeCompare(b.camKey, undefined, { numeric: true })
    ));

    return {
      bestCamKey: ranked.length ? ranked[0].camKey : null,
      visibleKeys: ranked.map((r) => r.camKey),
      ranked,
      byCam,
    };
  }

