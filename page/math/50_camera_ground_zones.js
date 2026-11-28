  // ---- 360 Camera Ground Zones ----

  const MAX_GROUND_CAM_ZONES = 8;
  const CAMERA_ZONE_PALETTE = [
    '#38bdf8', // sky
    '#22c55e', // emerald
    '#facc15', // yellow
    '#f43f5e', // rose
    '#a855f7', // violet
    '#fb923c', // orange
    '#2dd4bf', // teal
    '#f472b6', // pink
  ];
  const CAMERA_ZONE_BY_KEY = {
    cam_front: '#38bdf8',
    cam01: '#38bdf8',
    cam03: '#38bdf8',
    front: '#38bdf8',
    cam_front_right: '#22c55e',
    cam06: '#22c55e',
    front_right: '#22c55e',
    cam_right: '#22c55e',
    right: '#22c55e',
    cam_back_right: '#facc15',
    cam05: '#facc15',
    back_right: '#facc15',
    cam_back: '#f43f5e',
    cam09: '#f43f5e',
    back: '#f43f5e',
    rear: '#f43f5e',
    cam_back_left: '#a855f7',
    cam08: '#a855f7',
    back_left: '#a855f7',
    cam_front_left: '#fb923c',
    cam07: '#fb923c',
    front_left: '#fb923c',
    cam_left: '#fb923c',
    left: '#fb923c',
  };

  function getCameraZoneColor(camKey, fallbackIdx = 0) {
    const k = String(camKey || '').trim().toLowerCase();
    const mapped = CAMERA_ZONE_BY_KEY[k];
    const hex = mapped || CAMERA_ZONE_PALETTE[Math.abs(Number(fallbackIdx) || 0) % CAMERA_ZONE_PALETTE.length];
    return parseHexColorRgb(hex, '#38bdf8');
  }

  function formatCameraZoneShortLabel(camKey) {
    const k = String(camKey || '').trim().toLowerCase();
    if (!k) return 'CAM';
    const fixed = {
      cam_front: 'FRONT',
      front: 'FRONT',
      cam_front_right: 'F-RIGHT',
      front_right: 'F-RIGHT',
      cam_front_left: 'F-LEFT',
      front_left: 'F-LEFT',
      cam_back: 'BACK',
      back: 'BACK',
      rear: 'BACK',
      cam_back_right: 'B-RIGHT',
      back_right: 'B-RIGHT',
      cam_back_left: 'B-LEFT',
      back_left: 'B-LEFT',
      cam_left: 'LEFT',
      left: 'LEFT',
      cam_right: 'RIGHT',
      right: 'RIGHT',
    };
    if (fixed[k]) return fixed[k];
    const clean = k.replace(/^cam_?/, 'C').toUpperCase();
    return clean.slice(0, 9) || 'CAM';
  }

  function wrapAnglePi(rad) {
    let a = rad;
    while (a > Math.PI) a -= Math.PI * 2;
    while (a <= -Math.PI) a += Math.PI * 2;
    return a;
  }

  function extractCamAzFovOrigin(cam) {
    if (!cam || !cam.T || !cam.T[2] || !cam.K || !cam.K[0]) return null;
    const fxW = Number(cam.T[2][0]) || 0;
    const fyW = Number(cam.T[2][1]) || 0;
    const horizLen = Math.hypot(fxW, fyW);
    if (horizLen < 1e-4) return null; // pure vertical nadir/zenith camera
    const azRad = Math.atan2(fyW, fxW);
    const w = Math.max(1, (cam.size && cam.size[0]) || 1920);
    const fx = Math.max(1, Number(cam.K[0][0]) || w * 0.5);
    const cx = Number(cam.K[0][2]);
    const cxSafe = Number.isFinite(cx) ? Math.max(1, Math.min(w - 1, cx)) : w * 0.5;
    const halfLeft = Math.atan2(cxSafe, fx);
    const halfRight = Math.atan2(w - cxSafe, fx);
    const halfFovLeftRad = Math.max(0.18, Math.min(1.38, halfLeft));
    const halfFovRightRad = Math.max(0.18, Math.min(1.38, halfRight));
    const halfFovRad = (halfFovLeftRad + halfFovRightRad) * 0.5;
    const T = cam.T;
    let ox = -(
      (Number(T[0][0]) || 0) * (Number(T[0][3]) || 0) +
      (Number(T[1][0]) || 0) * (Number(T[1][3]) || 0) +
      (Number(T[2][0]) || 0) * (Number(T[2][3]) || 0)
    );
    let oy = -(
      (Number(T[0][1]) || 0) * (Number(T[0][3]) || 0) +
      (Number(T[1][1]) || 0) * (Number(T[1][3]) || 0) +
      (Number(T[2][1]) || 0) * (Number(T[2][3]) || 0)
    );
    if (!Number.isFinite(ox) || !Number.isFinite(oy) || Math.hypot(ox, oy) > 5) {
      ox = 0;
      oy = 0;
    }
    return {
      azRad,
      azDeg: (azRad * 180) / Math.PI,
      cosAz: fxW / horizLen,
      sinAz: fyW / horizLen,
      originX: ox,
      originY: oy,
      halfFovLeftRad,
      halfFovRightRad,
      halfFovRad,
      fovDeg: Math.round(((halfFovLeftRad + halfFovRightRad) * 180) / Math.PI),
    };
  }

  function buildCameraGroundZones(camsByKey, activeCamKey = null, visibleCamKeys = null, projCamsByKey = null) {
    const empty = { sectors: [], byCamKey: {}, boundaryAnglesRad: [], activeCamKey: null, visibleCamKeys: [] };
    if (!camsByKey || typeof camsByKey !== 'object') return empty;
    const normActive = activeCamKey ? String(activeCamKey).trim().toLowerCase() : null;
    const normVisible = Array.isArray(visibleCamKeys)
      ? Array.from(new Set(visibleCamKeys.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean)))
      : (normActive ? [normActive] : []);
    const projLookup = {};
    if (projCamsByKey && typeof projCamsByKey === 'object') {
      Object.entries(projCamsByKey).forEach(([pk, pv]) => {
        const nk = String(pk || '').trim().toLowerCase();
        if (nk && pv) projLookup[nk] = pv;
      });
    }

    const rawEntries = [];
    let idx = 0;
    for (const [rawKey, cam] of Object.entries(camsByKey)) {
      const camKey = String(rawKey || '').trim().toLowerCase();
      if (!camKey) continue;
      const gInfo = extractCamAzFovOrigin(cam);
      if (!gInfo) continue;
      const projCam = projLookup[camKey] || null;
      const pInfo = projCam ? extractCamAzFovOrigin(projCam) : null;
      const colorInfo = getCameraZoneColor(camKey, idx);
      rawEntries.push({
        camKey,
        shortLabel: formatCameraZoneShortLabel(camKey),
        azRad: gInfo.azRad,
        azDeg: gInfo.azDeg,
        cosAz: gInfo.cosAz,
        sinAz: gInfo.sinAz,
        originX: gInfo.originX,
        originY: gInfo.originY,
        projAzRad: pInfo ? pInfo.azRad : gInfo.azRad,
        projOriginX: pInfo ? pInfo.originX : gInfo.originX,
        projOriginY: pInfo ? pInfo.originY : gInfo.originY,
        halfFovLeftRad: pInfo ? pInfo.halfFovLeftRad : gInfo.halfFovLeftRad,
        halfFovRightRad: pInfo ? pInfo.halfFovRightRad : gInfo.halfFovRightRad,
        halfFovRad: pInfo ? pInfo.halfFovRad : gInfo.halfFovRad,
        fovDeg: pInfo ? pInfo.fovDeg : gInfo.fovDeg,
        color: colorInfo.hex,
        r01: colorInfo.r01,
        g01: colorInfo.g01,
        b01: colorInfo.b01,
        coaxialKeys: [camKey],
      });
      idx++;
    }
    if (!rawEntries.length) return empty;

    // Sort widest FOV first so coaxial merging retains the wider field of view (e.g. cam01 over cam03)
    rawEntries.sort((a, b) => (b.halfFovRad - a.halfFovRad) || a.camKey.localeCompare(b.camKey));

    const sectors = [];
    const byCamKey = {};
    const coaxialPairs = [];
    for (const entry of rawEntries) {
      const hostSector = sectors.find((s) => Math.abs(wrapAnglePi(entry.azRad - s.azRad)) < 0.21);
      if (hostSector) {
        hostSector.coaxialKeys.push(entry.camKey);
        coaxialPairs.push({ key: entry.camKey, sector: hostSector });
      } else if (sectors.length < MAX_GROUND_CAM_ZONES) {
        sectors.push(entry);
      }
    }

    sectors.sort((a, b) => a.azRad - b.azRad);
    sectors.forEach((s, i) => {
      s.sectorIndex = i;
      s.isActive = Boolean(normActive && (s.camKey === normActive || s.coaxialKeys.includes(normActive)));
      byCamKey[s.camKey] = s;
    });
    for (const pair of coaxialPairs) {
      const target = pair.sector;
      byCamKey[pair.key] = {
        ...target,
        camKey: pair.key,
        shortLabel: formatCameraZoneShortLabel(pair.key),
      };
    }

    const boundaryAnglesRad = [];
    if (sectors.length >= 2) {
      for (let i = 0; i < sectors.length; i++) {
        const cur = sectors[i];
        const nxt = sectors[(i + 1) % sectors.length];
        const diff = nxt.azRad - cur.azRad + (i === sectors.length - 1 ? Math.PI * 2 : 0);
        // Border sits midway between the two FACING FOV edges (cur's CCW/left edge, nxt's CW/right edge),
        // so ground zones line up with the dashed FOV rays even for wide (e.g. 89° back) vs narrow lenses.
        const curL = Number.isFinite(cur.halfFovLeftRad) ? cur.halfFovLeftRad : cur.halfFovRad;
        const nxtR = Number.isFinite(nxt.halfFovRightRad) ? nxt.halfFovRightRad : nxt.halfFovRad;
        const offs = Math.max(diff * 0.1, Math.min(diff * 0.9, (diff + curL - nxtR) * 0.5));
        boundaryAnglesRad.push(wrapAnglePi(cur.azRad + offs));
      }
    }

    return {
      sectors,
      byCamKey,
      boundaryAnglesRad,
      activeCamKey: normActive,
      visibleCamKeys: normVisible,
    };
  }

  function classifyPointCameraZone(x, y, zoneData) {
    if (!zoneData || !Array.isArray(zoneData.sectors) || !zoneData.sectors.length) return null;
    const r = Math.hypot(x, y);
    if (r < 1e-4) return null;
    const nx = x / r;
    const ny = y / r;
    // Score = angle outside this camera's FOV on the point's side (negative = inside). Lowest score wins, so the
    // border between two cameras falls midway between their facing FOV edges (matches the dashed FOV rays).
    let best = null;
    let bestScore = Infinity;
    let secondScore = Infinity;
    let bestAng = Math.PI;
    let bestHalf = 0;
    for (const s of zoneData.sectors) {
      const d = nx * s.cosAz + ny * s.sinAz;
      const ang = Math.acos(Math.max(-1, Math.min(1, d)));
      const ccw = (s.cosAz * ny - s.sinAz * nx) >= 0;
      const half = ccw
        ? (Number.isFinite(s.halfFovLeftRad) ? s.halfFovLeftRad : s.halfFovRad)
        : (Number.isFinite(s.halfFovRightRad) ? s.halfFovRightRad : s.halfFovRad);
      const score = ang - (Number(half) || 0);
      if (score < bestScore) {
        secondScore = bestScore;
        bestScore = score;
        best = s;
        bestAng = ang;
        bestHalf = Number(half) || 0;
      } else if (score < secondScore) {
        secondScore = score;
      }
    }
    if (!best) return null;
    const scoreGap = Number.isFinite(secondScore) ? (secondScore - bestScore) : Math.PI;
    return {
      sector: best,
      angRad: bestAng,
      distToBoundaryM: scoreGap * 0.5 * r,
      inFov: bestAng <= bestHalf,
    };
  }

