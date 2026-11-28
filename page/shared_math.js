/* Shared Pure Math Module for CVAT 3D Pro
 * Exposes globalThis.__CVAT3DPRO_MATH__ (MAIN world) and module.exports (Node tests).
 */
((root) => {
  const RING_COLORS = [
    '#e84545', // 10 m - red
    '#f59e0b', // 20 m - orange
    '#2fbf71', // 30 m - green
    '#e040fb', // 50 m - magenta
    '#38bdf8', // sky blue
    '#f43f5e', // rose
  ];

  const DEFAULT_SETTINGS = {
    projectSelectedOnly: false,
    showDistanceToEgo: true,
    showRangeRings: true,
    showRangeRings2D: true,
    showGroundPlane: false,
    groundPlaneOpacity: 0.26,
    groundPlaneColor: '#22d3ee',
    groundCameraZones: true,
    groundColorMode: 'cam360', // 'cam360' | 'depth' | 'range' | 'solid'
    showGroundGrid: true,
    groundGridDensity: 2.0, // cells per meter (0.25..4.0; 2.0 = 0.5m fine / 2m med / 10m major)
    highlightSunkenBoxes: true,
    showAxisGizmo: true,
    newBoxYawDeg: 0,
    rangeRingRadii: [10, 20, 30, 50],
    rangeRingGroundZOffset: 0,
    pointColorMode: 'original', // 'original' | 'white' | 'height'
    whitePointCloud: false,
    highlightBoxPoints: true,
    pointSizeMultiplier: 1.0,
    pointBrightness: 1.0,
    pointShape: 'square', // 'square' | 'circle' | 'soft' | 'diamond' | 'ring' | 'cross' | 'heart' | 'heartRing' | 'star' | 'triangle' | 'pentagon' | 'hexagon' | 'squareRing' | 'bullseye' | 'xmark' | 'flower' | 'clover' | 'sparkle'
    cuboidBrightness: 1.0,
    cuboidStyle: 'box', // 'box' | 'wire' | 'corners' | 'footprint' | 'neon'
    autoGroundOnFit: true,
    autoGroundOnSpawn: true,
    autoPriorOnSpawn: false,
    autoFitOnSpawn: false,
    tiltBoxToGround: true,
    keyboardMoveRotateFront: true,
    moveStepM: 0.01,
    rotateStepDeg: 1.0,
    showDimensionsOnBox: false,
    highlightOutOfRangeM: 50,
    compactSidebar: true,
    auto360Fallback: true,
    auto360RigPreset: 'auto', // 'auto' | 'nuscenes_y' | 'nuscenes_x' | 'vf7' | 'generic_x' | 'generic_y'
    auto360FovDeg: 90,
    auto360YawOffsetDeg: 0,
    auto360PitchDeg: 0,
    auto360CamOffsets: {},
    highlightActiveCameraCard: true,
    autoFocusActiveCamera: true,
  };

  const BOX_EDGES = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  const MIN_DEPTH_M = 0.30;
  const EDGE_STEPS = 12;

  const POINT_SHAPE_CODES = {
    square: 0,
    circle: 1,
    soft: 2,
    diamond: 3,
    ring: 4,
    cross: 5,
    heart: 6,
    heartRing: 7,
    star: 8,
    triangle: 9,
    pentagon: 10,
    hexagon: 11,
    squareRing: 12,
    bullseye: 13,
    xmark: 14,
    flower: 15,
    clover: 16,
    sparkle: 17,
  };

  function parseRadiiString(raw) {
    const parsed = String(raw || '')
      .split(/[\s,;]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0 && n <= 500);
    const uniq = Array.from(new Set(parsed.map((n) => Math.round(n * 10) / 10))).sort((a, b) => a - b);
    return uniq.length ? uniq : [...DEFAULT_SETTINGS.rangeRingRadii];
  }

  function parseHexColorRgb(hex, fallbackHex = '#22d3ee') {
    const raw = typeof hex === 'string' ? hex.trim().toLowerCase() : '';
    const fb = typeof fallbackHex === 'string' ? fallbackHex.trim().toLowerCase() : '';
    const clean = /^#[0-9a-f]{6}$/.test(raw)
      ? raw
      : (/^#[0-9a-f]{6}$/.test(fb) ? fb : '#22d3ee');
    const hexInt = parseInt(clean.slice(1), 16);
    const r = (hexInt >> 16) & 255;
    const g = (hexInt >> 8) & 255;
    const b = hexInt & 255;
    return {
      hex: clean,
      r,
      g,
      b,
      r01: r / 255,
      g01: g / 255,
      b01: b / 255,
      hexInt,
    };
  }

  function sanitizeSettings(raw) {
    const d = DEFAULT_SETTINGS;
    if (!raw || typeof raw !== 'object') {
      return { ...d, rangeRingRadii: [...d.rangeRingRadii] };
    }
    const radii = Array.isArray(raw.rangeRingRadii)
      ? raw.rangeRingRadii.map(Number).filter((n) => Number.isFinite(n) && n > 0 && n <= 500)
      : [];
    const pointSize = Number(raw.pointSizeMultiplier);
    const pointBri = Number(raw.pointBrightness);
    const validPointShapes = Object.keys(POINT_SHAPE_CODES);
    const pointShape = validPointShapes.includes(raw.pointShape) ? raw.pointShape : d.pointShape;
    const cuboidBri = Number(raw.cuboidBrightness);
    const validStyles = ['box', 'wire', 'corners', 'footprint', 'neon'];
    const cuboidStyle = validStyles.includes(raw.cuboidStyle) ? raw.cuboidStyle : d.cuboidStyle;
    const moveStep = Number(raw.moveStepM);
    const rotStep = Number(raw.rotateStepDeg);
    const zOffset = Number(raw.rangeRingGroundZOffset);
    const groundOp = Number(raw.groundPlaneOpacity);
    const rawGroundColor = typeof raw.groundPlaneColor === 'string' ? raw.groundPlaneColor.trim().toLowerCase() : '';
    const groundPlaneColor = /^#[0-9a-f]{6}$/.test(rawGroundColor) ? rawGroundColor : d.groundPlaneColor;
    const groundGridDens = Number(raw.groundGridDensity);
    const outRange = Number(raw.highlightOutOfRangeM);
    const auto360Fov = Number(raw.auto360FovDeg);
    const auto360Yaw = Number(raw.auto360YawOffsetDeg);
    const auto360Pitch = Number(raw.auto360PitchDeg);
    let pointColorMode = d.pointColorMode;
    if (raw.pointColorMode === 'original' || raw.pointColorMode === 'white' || raw.pointColorMode === 'height') {
      pointColorMode = raw.pointColorMode;
    } else if (raw.whitePointCloud === true) {
      pointColorMode = 'white';
    }
    const validGroundModes = ['cam360', 'depth', 'range', 'solid'];
    let groundColorMode = d.groundColorMode;
    if (validGroundModes.includes(raw.groundColorMode)) {
      groundColorMode = raw.groundColorMode;
    } else if (raw.groundCameraZones === false) {
      groundColorMode = 'solid';
    }
    return {
      projectSelectedOnly: typeof raw.projectSelectedOnly === 'boolean' ? raw.projectSelectedOnly : d.projectSelectedOnly,
      showDistanceToEgo: typeof raw.showDistanceToEgo === 'boolean' ? raw.showDistanceToEgo : d.showDistanceToEgo,
      showRangeRings: typeof raw.showRangeRings === 'boolean' ? raw.showRangeRings : d.showRangeRings,
      showRangeRings2D: typeof raw.showRangeRings2D === 'boolean' ? raw.showRangeRings2D : d.showRangeRings2D,
      showGroundPlane: typeof raw.showGroundPlane === 'boolean' ? raw.showGroundPlane : d.showGroundPlane,
      groundPlaneOpacity: Number.isFinite(groundOp) ? Math.max(0.05, Math.min(0.95, Math.round(groundOp * 100) / 100)) : d.groundPlaneOpacity,
      groundPlaneColor,
      groundCameraZones: groundColorMode === 'cam360',
      groundColorMode,
      showGroundGrid: typeof raw.showGroundGrid === 'boolean' ? raw.showGroundGrid : d.showGroundGrid,
      groundGridDensity: Number.isFinite(groundGridDens) ? Math.max(0.25, Math.min(4.0, Math.round(groundGridDens * 100) / 100)) : d.groundGridDensity,
      highlightSunkenBoxes: typeof raw.highlightSunkenBoxes === 'boolean' ? raw.highlightSunkenBoxes : d.highlightSunkenBoxes,
      showAxisGizmo: typeof raw.showAxisGizmo === 'boolean' ? raw.showAxisGizmo : d.showAxisGizmo,
      newBoxYawDeg: Number.isFinite(Number(raw.newBoxYawDeg)) ? normalizeYawDeg(Number(raw.newBoxYawDeg)) : d.newBoxYawDeg,
      rangeRingRadii: radii.length ? Array.from(new Set(radii)).sort((a, b) => a - b) : [...d.rangeRingRadii],
      rangeRingGroundZOffset: Number.isFinite(zOffset) ? Math.max(-5, Math.min(5, zOffset)) : d.rangeRingGroundZOffset,
      pointColorMode,
      whitePointCloud: pointColorMode === 'white',
      highlightBoxPoints: typeof raw.highlightBoxPoints === 'boolean' ? raw.highlightBoxPoints : d.highlightBoxPoints,
      pointSizeMultiplier: Number.isFinite(pointSize) ? Math.max(0.5, Math.min(8, Math.round(pointSize * 100) / 100)) : d.pointSizeMultiplier,
      pointBrightness: Number.isFinite(pointBri) ? Math.max(0.4, Math.min(2.2, Math.round(pointBri * 100) / 100)) : d.pointBrightness,
      pointShape,
      cuboidBrightness: Number.isFinite(cuboidBri) ? Math.max(0.4, Math.min(2.2, Math.round(cuboidBri * 20) / 20)) : d.cuboidBrightness,
      cuboidStyle,
      autoGroundOnFit: typeof raw.autoGroundOnFit === 'boolean' ? raw.autoGroundOnFit : d.autoGroundOnFit,
      autoGroundOnSpawn: typeof raw.autoGroundOnSpawn === 'boolean' ? raw.autoGroundOnSpawn : d.autoGroundOnSpawn,
      autoPriorOnSpawn: typeof raw.autoPriorOnSpawn === 'boolean' ? raw.autoPriorOnSpawn : d.autoPriorOnSpawn,
      autoFitOnSpawn: typeof raw.autoFitOnSpawn === 'boolean' ? raw.autoFitOnSpawn : d.autoFitOnSpawn,
      tiltBoxToGround: typeof raw.tiltBoxToGround === 'boolean' ? raw.tiltBoxToGround : d.tiltBoxToGround,
      keyboardMoveRotateFront: typeof raw.keyboardMoveRotateFront === 'boolean' ? raw.keyboardMoveRotateFront : d.keyboardMoveRotateFront,
      moveStepM: Number.isFinite(moveStep) && moveStep > 0 ? Math.max(0.001, Math.min(5, moveStep)) : d.moveStepM,
      rotateStepDeg: Number.isFinite(rotStep) && rotStep > 0 ? Math.max(0.1, Math.min(90, rotStep)) : d.rotateStepDeg,
      showDimensionsOnBox: typeof raw.showDimensionsOnBox === 'boolean' ? raw.showDimensionsOnBox : d.showDimensionsOnBox,
      highlightOutOfRangeM: Number.isFinite(outRange) && outRange >= 0 ? Math.min(500, outRange) : d.highlightOutOfRangeM,
      compactSidebar: typeof raw.compactSidebar === 'boolean' ? raw.compactSidebar : d.compactSidebar,
      auto360Fallback: typeof raw.auto360Fallback === 'boolean' ? raw.auto360Fallback : d.auto360Fallback,
      auto360RigPreset: ['auto', 'nuscenes_y', 'nuscenes_x', 'vf7', 'generic_x', 'generic_y'].includes(raw.auto360RigPreset)
        ? raw.auto360RigPreset
        : d.auto360RigPreset,
      auto360FovDeg: Number.isFinite(auto360Fov) ? Math.max(45, Math.min(145, Math.round(auto360Fov * 10) / 10)) : d.auto360FovDeg,
      auto360YawOffsetDeg: Number.isFinite(auto360Yaw) ? normalizeYawDeg(auto360Yaw) : d.auto360YawOffsetDeg,
      auto360PitchDeg: Number.isFinite(auto360Pitch) ? Math.max(-25, Math.min(25, Math.round(auto360Pitch * 10) / 10)) : d.auto360PitchDeg,
      auto360CamOffsets: (() => {
        const out = {};
        if (raw.auto360CamOffsets && typeof raw.auto360CamOffsets === 'object') {
          let cnt = 0;
          for (const [k, v] of Object.entries(raw.auto360CamOffsets)) {
            if (cnt >= 32) break;
            if (!v || typeof v !== 'object') continue;
            const ck = String(k || '').trim().toLowerCase().slice(0, 40);
            if (!ck) continue;
            const entry = {};
            if (v.yaw !== undefined && Number.isFinite(Number(v.yaw))) entry.yaw = normalizeYawDeg(Number(v.yaw));
            if (v.pitch !== undefined && Number.isFinite(Number(v.pitch))) {
              entry.pitch = Math.max(-25, Math.min(25, Math.round(Number(v.pitch) * 10) / 10));
            }
            if (v.fov !== undefined && Number.isFinite(Number(v.fov))) {
              entry.fov = Math.max(45, Math.min(145, Math.round(Number(v.fov) * 10) / 10));
            }
            if (Object.keys(entry).length > 0) {
              out[ck] = entry;
              cnt++;
            }
          }
        }
        return out;
      })(),
      highlightActiveCameraCard: typeof raw.highlightActiveCameraCard === 'boolean' ? raw.highlightActiveCameraCard : d.highlightActiveCameraCard,
      autoFocusActiveCamera: typeof raw.autoFocusActiveCamera === 'boolean' ? raw.autoFocusActiveCamera : d.autoFocusActiveCamera,
    };
  }

  const groundSurfaceCache = new WeakMap();

  function fitWeightedGroundPlane(cells, initPlane, iters = 3, maxSlope = 0.08) {
    let pA = initPlane[0];
    let pB = initPlane[1];
    let pC = initPlane[2];
    if (!cells || cells.length < 6) return [pA, pB, pC];
    for (let it = 0; it < iters; it++) {
      let sw = 0;
      let swx = 0;
      let swy = 0;
      let swz = 0;
      for (let i = 0; i < cells.length; i++) {
        const [cx, cy, rz, baseW] = cells[i];
        let w = baseW;
        if (it > 0) {
          const err = rz - (pA * cx + pB * cy + pC);
          if (err > 0.12) w *= 0.015;
          else if (err > 0.06) w *= 0.25;
          else if (err < -0.22) w *= 0.05;
          else if (err < -0.08) w *= 0.4;
        }
        sw += w;
        swx += w * cx;
        swy += w * cy;
        swz += w * rz;
      }
      if (sw < 3) break;
      const mx = swx / sw;
      const my = swy / sw;
      const mz = swz / sw;
      let sxx = 6.0;
      let syy = 6.0;
      let sxy = 0;
      let sxz = 0;
      let syz = 0;
      for (let i = 0; i < cells.length; i++) {
        const [cx, cy, rz, baseW] = cells[i];
        let w = baseW;
        if (it > 0) {
          const err = rz - (pA * cx + pB * cy + pC);
          if (err > 0.12) w *= 0.015;
          else if (err > 0.06) w *= 0.25;
          else if (err < -0.22) w *= 0.05;
          else if (err < -0.08) w *= 0.4;
        }
        const dx = cx - mx;
        const dy = cy - my;
        const dz = rz - mz;
        sxx += w * dx * dx;
        syy += w * dy * dy;
        sxy += w * dx * dy;
        sxz += w * dx * dz;
        syz += w * dy * dz;
      }
      const det = sxx * syy - sxy * sxy;
      if (Math.abs(det) > 1e-6) {
        pA = Math.max(-maxSlope, Math.min(maxSlope, (sxz * syy - syz * sxy) / det));
        pB = Math.max(-maxSlope, Math.min(maxSlope, (sxx * syz - sxy * sxz) / det));
        pC = mz - pA * mx - pB * my;
      }
    }
    return [pA, pB, pC];
  }

  function buildGroundSurfaceModel(positions, opts = {}) {
    if (!positions || positions.length < 60) {
      return { ok: false };
    }
    const cellSize = Math.max(0.75, Math.min(4.0, Number(opts.cellSize) || 1.0));
    const maxRadius = Math.max(20, Math.min(90, Number(opts.maxRadius) || 63));
    const maxRadius2 = maxRadius * maxRadius;
    const count = Math.floor(positions.length / 3);
    const sampleStep = Math.max(1, Math.floor(count / 6000));

    const nearPtsZ = [];
    const allPtsZ = [];

    for (let i = 0; i < count; i += sampleStep) {
      const i3 = i * 3;
      const x = positions[i3];
      const y = positions[i3 + 1];
      const z = positions[i3 + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const r2 = x * x + y * y;
      if (r2 > maxRadius2) continue;
      if (r2 >= 6.76) allPtsZ.push(z);
      if (r2 >= 7.84 && r2 <= 324) nearPtsZ.push(z);
    }
    if (!allPtsZ.length && !nearPtsZ.length) return { ok: false };

    const minX = -maxRadius;
    const maxX = maxRadius;
    const minY = -maxRadius;
    const maxY = maxRadius;
    const cols = Math.max(4, Math.min(131, Math.round((maxX - minX) / cellSize) + 1));
    const rows = Math.max(4, Math.min(131, Math.round((maxY - minY) / cellSize) + 1));
    const numCells = cols * rows;

    // Pass 1: Find outlier-proof lowest point Z and max Z per cell (exclude ego roof r < 2.6m)
    const K = 6;
    const cellMins = new Float32Array(numCells * K);
    cellMins.fill(Infinity);
    const cellCounts = new Uint8Array(numCells);
    const cellMax = new Float32Array(numCells);
    cellMax.fill(-Infinity);

    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const x = positions[i3];
      const y = positions[i3 + 1];
      const z = positions[i3 + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const r2 = x * x + y * y;
      if (r2 < 6.76 || r2 > maxRadius2) continue;
      const gx = Math.floor((x - minX) / cellSize);
      const gy = Math.floor((y - minY) / cellSize);
      if (gx < 0 || gx >= cols || gy < 0 || gy >= rows) continue;
      const idx = gy * cols + gx;
      if (z > cellMax[idx]) cellMax[idx] = z;
      const base = idx * K;
      const curCnt = cellCounts[idx];
      if (curCnt < K) {
        let pos = curCnt;
        while (pos > 0 && cellMins[base + pos - 1] > z) {
          cellMins[base + pos] = cellMins[base + pos - 1];
          pos--;
        }
        cellMins[base + pos] = z;
        cellCounts[idx] = curCnt + 1;
      } else if (z < cellMins[base + K - 1]) {
        let pos = K - 1;
        while (pos > 0 && cellMins[base + pos - 1] > z) {
          cellMins[base + pos] = cellMins[base + pos - 1];
          pos--;
        }
        cellMins[base + pos] = z;
      }
    }

    const cellLow = new Float32Array(numCells);
    cellLow.fill(Infinity);
    const openLowNearZs = [];
    const anyLowNearZs = [];
    const anyLowAllZs = [];
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        const cnt = cellCounts[idx];
        if (cnt === 0) continue;
        const base = idx * K;
        const startSlot = (cnt >= 3 && (cellMins[base + 1] - cellMins[base]) > 0.12) ? 1 : 0;
        const lowV = cellMins[base + startSlot];
        cellLow[idx] = lowV;
        anyLowAllZs.push(lowV);
        const cx = minX + (gx + 0.5) * cellSize;
        const r2 = cx * cx + cy * cy;
        if (r2 >= 7.84 && r2 <= 324) {
          anyLowNearZs.push(lowV);
          if (cellMax[idx] - lowV <= 0.24) {
            openLowNearZs.push(lowV);
          }
        }
      }
    }

    const pickModeRoadSeed = (arr, fallbackZ) => {
      if (!arr || !arr.length) return fallbackZ;
      const sorted = arr.slice().sort((a, b) => a - b);
      if (sorted.length < 12) {
        const p10 = quantileSorted(sorted, 0.10);
        const band = sorted.filter((z) => z >= p10 - 0.08 && z <= p10 + 0.16);
        return band.length ? quantileSorted(band, 0.50) : p10;
      }
      const loCap = quantileSorted(sorted, 0.65);
      const binW = 0.08;
      let bestCount = -1;
      let bestStart = sorted[0];
      for (let i = 0; i < sorted.length; i++) {
        const v0 = sorted[i];
        if (v0 > loCap + 0.05) break;
        let c = 1;
        for (let j = i + 1; j < sorted.length && sorted[j] <= v0 + binW; j++) c++;
        if (c > bestCount) {
          bestCount = c;
          bestStart = v0;
        }
      }
      const modeBand = sorted.filter((z) => z >= bestStart - 0.02 && z <= bestStart + binW + 0.02);
      return modeBand.length ? quantileSorted(modeBand, 0.50) : quantileSorted(sorted, 0.25);
    };

    let seedZ = -1.73;
    if (openLowNearZs.length >= 6) {
      seedZ = pickModeRoadSeed(openLowNearZs, -1.73);
    } else if (anyLowNearZs.length >= 6) {
      seedZ = pickModeRoadSeed(anyLowNearZs, -1.73);
    } else if (nearPtsZ.length >= 20) {
      nearPtsZ.sort((a, b) => a - b);
      seedZ = quantileSorted(nearPtsZ, 0.08);
    } else if (anyLowAllZs.length) {
      seedZ = pickModeRoadSeed(anyLowAllZs, -1.73);
    }

    const roughCells = [];
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        const lowV = cellLow[idx];
        if (!(lowV < Infinity)) continue;
        const cx = minX + (gx + 0.5) * cellSize;
        const r2 = cx * cx + cy * cy;
        if (r2 <= 484 && cellMax[idx] - lowV <= 0.24 && lowV >= seedZ - 0.25 && lowV <= seedZ + 0.22) {
          roughCells.push([cx, cy, lowV, 1.0 / (1.0 + 0.03 * Math.sqrt(r2))]);
        }
      }
    }
    const roughPlane = fitWeightedGroundPlane(roughCells, [0, 0, seedZ], 3, 0.06);

    // Pass 2: Dual-band per cell (lowest cluster vs actual road-arc band near roughPlane) + vertical occupancy
    const bandSum = new Float64Array(numCells);
    const bandCnt = new Uint16Array(numCells);
    const arcSum = new Float64Array(numCells);
    const arcCnt = new Uint16Array(numCells);
    const arcMinX = new Float32Array(numCells); arcMinX.fill(Infinity);
    const arcMaxX = new Float32Array(numCells); arcMaxX.fill(-Infinity);
    const arcMinY = new Float32Array(numCells); arcMinY.fill(Infinity);
    const arcMaxY = new Float32Array(numCells); arcMaxY.fill(-Infinity);
    const objCnt = new Uint16Array(numCells);
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const x = positions[i3];
      const y = positions[i3 + 1];
      const z = positions[i3 + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const r2 = x * x + y * y;
      if (r2 < 6.76 || r2 > maxRadius2) continue;
      const gx = Math.floor((x - minX) / cellSize);
      const gy = Math.floor((y - minY) / cellSize);
      if (gx < 0 || gx >= cols || gy < 0 || gy >= rows) continue;
      const idx = gy * cols + gx;
      const lowRef = cellLow[idx];
      if (lowRef < Infinity) {
        const relZ = z - lowRef;
        if (relZ >= 0 && relZ <= 0.08) {
          bandSum[idx] += z;
          bandCnt[idx]++;
        } else if (relZ >= 0.16 && relZ <= 2.40) {
          if (objCnt[idx] < 65535) objCnt[idx]++;
        }
        const roughZ = roughPlane[0] * x + roughPlane[1] * y + roughPlane[2];
        if (Math.abs(z - roughZ) <= 0.11) {
          arcSum[idx] += z;
          arcCnt[idx]++;
          if (x < arcMinX[idx]) arcMinX[idx] = x;
          if (x > arcMaxX[idx]) arcMaxX[idx] = x;
          if (y < arcMinY[idx]) arcMinY[idx] = y;
          if (y > arcMaxY[idx]) arcMaxY[idx] = y;
        }
      }
    }

    const rawZ = new Float32Array(numCells);
    const hasCell = new Uint8Array(numCells);
    const nearOpenCellZs = [];
    const nearCellZs = [];
    const allCellZs = [];
    let validCount = 0;

    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        const lowRef = cellLow[idx];
        if (!(lowRef < Infinity)) continue;
        let zVal = bandCnt[idx] > 0 ? (bandSum[idx] / bandCnt[idx]) : lowRef;
        if (arcCnt[idx] >= 2 && bandCnt[idx] > 0) {
          const arcMean = arcSum[idx] / arcCnt[idx];
          const arcSpan = Math.hypot(arcMaxX[idx] - arcMinX[idx], arcMaxY[idx] - arcMinY[idx]);
          if (zVal < arcMean - 0.04 && (arcSpan >= 0.16 || arcCnt[idx] >= bandCnt[idx])) {
            zVal = arcMean;
          }
        }
        rawZ[idx] = zVal;
        hasCell[idx] = 1;
        validCount++;
        allCellZs.push(zVal);
        const cx = minX + (gx + 0.5) * cellSize;
        const r2 = cx * cx + cy * cy;
        if (r2 >= 7.84 && r2 <= 324) {
          nearCellZs.push(zVal);
          if (objCnt[idx] === 0 && (cellMax[idx] - lowRef) <= 0.22) nearOpenCellZs.push(zVal);
        }
      }
    }
    if (validCount < 3) return { ok: false };

    // Refined near-ego road seed Z from mode-dominant open-road ring arcs
    if (nearOpenCellZs.length >= 6) {
      seedZ = pickModeRoadSeed(nearOpenCellZs, seedZ);
    } else if (nearCellZs.length >= 6) {
      seedZ = pickModeRoadSeed(nearCellZs, seedZ);
    }

    // Stage 1: Initial near-road tilted plane FIRST, then tight open-road BFS seeds
    const nearRoadCells = [];
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        if (!hasCell[idx]) continue;
        const cx = minX + (gx + 0.5) * cellSize;
        const r2 = cx * cx + cy * cy;
        const roughZ = roughPlane[0] * cx + roughPlane[1] * cy + roughPlane[2];
        if (r2 <= 484 && objCnt[idx] === 0 && (cellMax[idx] - cellLow[idx]) <= 0.22 && rawZ[idx] >= roughZ - 0.24 && rawZ[idx] <= roughZ + 0.14) {
          nearRoadCells.push([cx, cy, rawZ[idx], 1.0 / (1.0 + 0.03 * Math.sqrt(r2))]);
        }
      }
    }
    if (nearRoadCells.length < 10) {
      for (let gy = 0; gy < rows; gy++) {
        const cy = minY + (gy + 0.5) * cellSize;
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (!hasCell[idx]) continue;
          const cx = minX + (gx + 0.5) * cellSize;
          const r2 = cx * cx + cy * cy;
          if (r2 <= 484 && rawZ[idx] >= seedZ - 0.30 && rawZ[idx] <= seedZ + 0.25) {
            nearRoadCells.push([cx, cy, rawZ[idx], 1.0 / (1.0 + 0.03 * Math.sqrt(r2))]);
          }
        }
      }
    }

    let plane = fitWeightedGroundPlane(nearRoadCells, [0, 0, seedZ], 3, 0.06);
    const ground = new Uint8Array(numCells);
    const queue = [];
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        if (!hasCell[idx]) continue;
        const cx = minX + (gx + 0.5) * cellSize;
        const r2 = cx * cx + cy * cy;
        if (r2 > 256 || objCnt[idx] > 1) continue;
        const pZ = plane[0] * cx + plane[1] * cy + plane[2];
        const dzP = rawZ[idx] - pZ;
        if (dzP >= -0.10 && dzP <= 0.07) {
          ground[idx] = 1;
          queue.push(idx);
        }
      }
    }

    // Fallback seed for localized/far synthetic test patches that have no open cells within 16m
    if (queue.length === 0) {
      for (let gy = 0; gy < rows; gy++) {
        const cy = minY + (gy + 0.5) * cellSize;
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (!hasCell[idx] || objCnt[idx] > 1) continue;
          const cx = minX + (gx + 0.5) * cellSize;
          const pZ = plane[0] * cx + plane[1] * cy + plane[2];
          if (Math.abs(rawZ[idx] - pZ) <= 0.22) {
            nearRoadCells.push([cx, cy, rawZ[idx], 1.0 / (1.0 + 0.03 * Math.hypot(cx, cy))]);
            ground[idx] = 1;
            queue.push(idx);
          }
        }
      }
    }
    if (queue.length === 0) {
      for (let gy = 0; gy < rows; gy++) {
        const cy = minY + (gy + 0.5) * cellSize;
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (!hasCell[idx]) continue;
          const cx = minX + (gx + 0.5) * cellSize;
          if (Math.abs(rawZ[idx] - seedZ) <= 0.28) {
            nearRoadCells.push([cx, cy, rawZ[idx], 1.0 / (1.0 + 0.03 * Math.hypot(cx, cy))]);
            ground[idx] = 1;
            queue.push(idx);
          }
        }
      }
      if (nearRoadCells.length >= 6) {
        plane = fitWeightedGroundPlane(nearRoadCells, plane, 3, 0.06);
      }
    }

    // Stage 2: Plane-detrended road+camber BFS (never steps OUT of obstacle cells; blocks curb climbs)
    const dirs8 = [
      [-1, 0], [1, 0], [0, -1], [0, 1],
      [-1, -1], [1, -1], [-1, 1], [1, 1],
    ];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      if (objCnt[cur] >= 2) continue;
      const gx = cur % cols;
      const gy = (cur - gx) / cols;
      const curCx = minX + (gx + 0.5) * cellSize;
      const curCy = minY + (gy + 0.5) * cellSize;
      const curRes = rawZ[cur] - (plane[0] * curCx + plane[1] * curCy + plane[2]);
      for (let d = 0; d < 8; d++) {
        const nx = gx + dirs8[d][0];
        const ny = gy + dirs8[d][1];
        if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
        const nIdx = ny * cols + nx;
        if (!hasCell[nIdx] || ground[nIdx]) continue;
        const stepDist = d < 4 ? cellSize : cellSize * 1.414;
        const cx = minX + (nx + 0.5) * cellSize;
        const cy = minY + (ny + 0.5) * cellSize;
        const pZ = plane[0] * cx + plane[1] * cy + plane[2];
        const nRes = rawZ[nIdx] - pZ;
        const dRes = nRes - curRes;
        const hasObj = objCnt[nIdx] >= 2;
        const maxUp = hasObj ? (stepDist * 0.03 + 0.018) : (stepDist * 0.055 + 0.025);
        const maxDn = hasObj ? -(stepDist * 0.045 + 0.025) : -(stepDist * 0.075 + 0.035);
        if (dRes > maxUp || dRes < maxDn) continue;
        const maxAbovePlane = hasObj ? 0.06 : 0.18;
        const maxBelowPlane = hasObj ? 0.12 : 0.65;
        if (nRes <= maxAbovePlane && nRes >= -maxBelowPlane) {
          ground[nIdx] = 1;
          if (!hasObj) queue.push(nIdx);
        }
      }
    }

    // Bridge gaps across parked cars & sparse rings using clean open-road neighbors
    const bridgeR = Math.max(2, Math.min(4, Math.ceil(3.0 / cellSize)));
    for (let pass = 0; pass < 6; pass++) {
      let added = 0;
      for (let gy = 0; gy < rows; gy++) {
        const cy = minY + (gy + 0.5) * cellSize;
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (!hasCell[idx] || ground[idx]) continue;
          const cx = minX + (gx + 0.5) * cellSize;
          const pZ = plane[0] * cx + plane[1] * cy + plane[2];
          const hasObj = objCnt[idx] >= 2;
          if (rawZ[idx] > pZ + (hasObj ? 0.06 : 0.18) || rawZ[idx] < pZ - (hasObj ? 0.15 : 0.65)) continue;
          let sumRes = 0;
          let nbCnt = 0;
          for (let oy = -bridgeR; oy <= bridgeR; oy++) {
            const ny = gy + oy;
            if (ny < 0 || ny >= rows) continue;
            const ncy = minY + (ny + 0.5) * cellSize;
            for (let ox = -bridgeR; ox <= bridgeR; ox++) {
              const nx = gx + ox;
              if (nx < 0 || nx >= cols || (ox === 0 && oy === 0)) continue;
              const nIdx = ny * cols + nx;
              if (ground[nIdx] && objCnt[nIdx] < 2) {
                const ncx = minX + (nx + 0.5) * cellSize;
                sumRes += rawZ[nIdx] - (plane[0] * ncx + plane[1] * ncy + plane[2]);
                nbCnt++;
              }
            }
          }
          if (nbCnt >= 2) {
            const diff = rawZ[idx] - (pZ + sumRes / nbCnt);
            const upLim = hasObj ? 0.032 : 0.055;
            const dnLim = hasObj ? -0.045 : -0.085;
            if (diff <= upLim && diff >= dnLim) {
              ground[idx] = 1;
              added++;
            }
          }
        }
      }
      if (!added) break;
    }

    // Refine global plane purely from confirmed road cells (up-weighting open road)
    const confirmedList = [];
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        if (!ground[idx]) continue;
        const cx = minX + (gx + 0.5) * cellSize;
        const wObj = objCnt[idx] >= 2 ? 0.25 : 1.0;
        confirmedList.push([cx, cy, rawZ[idx], wObj / (1.0 + 0.025 * Math.hypot(cx, cy))]);
      }
    }
    if (confirmedList.length >= 10) {
      plane = fitWeightedGroundPlane(confirmedList, plane, 3, 0.08);
    }

    // Stage 2.3: Recover spatially coherent perimeter open-road patches across medians/obstacles
    const perimCand = new Uint8Array(numCells);
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        if (!hasCell[idx] || ground[idx] || objCnt[idx] > 0 || (cellMax[idx] - cellLow[idx]) > 0.18) continue;
        const cx = minX + (gx + 0.5) * cellSize;
        if (cx * cx + cy * cy < 196) continue;
        const pZ = plane[0] * cx + plane[1] * cy + plane[2];
        const diff = rawZ[idx] - pZ;
        if (diff >= -0.85 && diff <= 0.10) {
          perimCand[idx] = 1;
        }
      }
    }
    const perimVisited = new Uint8Array(numCells);
    const perimSearchR = Math.max(2, Math.min(3, Math.ceil(2.5 / cellSize)));
    for (let gy0 = 0; gy0 < rows; gy0++) {
      for (let gx0 = 0; gx0 < cols; gx0++) {
        const sIdx = gy0 * cols + gx0;
        if (!perimCand[sIdx] || perimVisited[sIdx]) continue;
        const comp = [];
        const q = [sIdx];
        perimVisited[sIdx] = 1;
        let qh = 0;
        let minGX = gx0;
        let maxGX = gx0;
        let minGY = gy0;
        let maxGY = gy0;
        let maxR2 = 0;
        while (qh < q.length) {
          const u = q[qh++];
          comp.push(u);
          const ux = u % cols;
          const uy = (u - ux) / cols;
          if (ux < minGX) minGX = ux;
          if (ux > maxGX) maxGX = ux;
          if (uy < minGY) minGY = uy;
          if (uy > maxGY) maxGY = uy;
          const ucx = minX + (ux + 0.5) * cellSize;
          const ucy = minY + (uy + 0.5) * cellSize;
          const ur2 = ucx * ucx + ucy * ucy;
          if (ur2 > maxR2) maxR2 = ur2;
          const uz = rawZ[u];
          for (let oy = -perimSearchR; oy <= perimSearchR; oy++) {
            const vy = uy + oy;
            if (vy < 0 || vy >= rows) continue;
            for (let ox = -perimSearchR; ox <= perimSearchR; ox++) {
              if (ox === 0 && oy === 0) continue;
              const vx = ux + ox;
              if (vx < 0 || vx >= cols) continue;
              const v = vy * cols + vx;
              if (!perimCand[v] || perimVisited[v]) continue;
              const distM = Math.hypot(ox, oy) * cellSize;
              if (Math.abs(rawZ[v] - uz) <= 0.065 * distM + 0.045) {
                perimVisited[v] = 1;
                q.push(v);
              }
            }
          }
        }
        const spanM = Math.hypot(maxGX - minGX, maxGY - minGY) * cellSize;
        if (!(comp.length >= 4 || (comp.length >= 2 && maxR2 >= 484 && spanM >= 1.5))) continue;

        let enclosedByHigher = 0;
        if (comp.length <= 5) {
          for (let i = 0; i < comp.length; i++) {
            const u = comp[i];
            const ux = u % cols;
            const uy = (u - ux) / cols;
            const uz = rawZ[u];
            let hiNb = 0;
            for (let oy = -3; oy <= 3; oy++) {
              const vy = uy + oy;
              if (vy < 0 || vy >= rows) continue;
              for (let ox = -3; ox <= 3; ox++) {
                const vx = ux + ox;
                if (vx < 0 || vx >= cols) continue;
                const v = vy * cols + vx;
                if (ground[v] && objCnt[v] === 0 && rawZ[v] > uz + 0.075) hiNb++;
              }
            }
            if (hiNb >= 3) enclosedByHigher++;
          }
        }
        if (enclosedByHigher * 2 >= comp.length) continue;

        let higherThanNearbyRoad = 0;
        let nearRoadChecked = 0;
        for (let i = 0; i < comp.length; i++) {
          const u = comp[i];
          const ux = u % cols;
          const uy = (u - ux) / cols;
          const uz = rawZ[u];
          let loNb = 0;
          for (let oy = -3; oy <= 3; oy++) {
            const vy = uy + oy;
            if (vy < 0 || vy >= rows) continue;
            for (let ox = -3; ox <= 3; ox++) {
              const vx = ux + ox;
              if (vx < 0 || vx >= cols) continue;
              const v = vy * cols + vx;
              if (ground[v] && objCnt[v] === 0) {
                nearRoadChecked++;
                if (uz > rawZ[v] + 0.08) loNb++;
              }
            }
          }
          if (loNb >= 2) higherThanNearbyRoad++;
        }
        if (nearRoadChecked > 0 && higherThanNearbyRoad * 3 >= comp.length) continue;

        for (let i = 0; i < comp.length; i++) {
          ground[comp[i]] = 1;
        }
      }
    }

    // Attach distant road/object-base cells (r >= 18m) matching recovered perimeter road or global plane
    for (let pass = 0; pass < 2; pass++) {
      for (let gy = 0; gy < rows; gy++) {
        const cy = minY + (gy + 0.5) * cellSize;
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (!hasCell[idx] || ground[idx]) continue;
          const cx = minX + (gx + 0.5) * cellSize;
          if (cx * cx + cy * cy < 324) continue;
          const pZ = plane[0] * cx + plane[1] * cy + plane[2];
          const hasObj = objCnt[idx] >= 2;
          let sumNb = 0;
          let nbCnt = 0;
          for (let oy = -3; oy <= 3; oy++) {
            const ny = gy + oy;
            if (ny < 0 || ny >= rows) continue;
            for (let ox = -3; ox <= 3; ox++) {
              if (ox === 0 && oy === 0) continue;
              const nx = gx + ox;
              if (nx < 0 || nx >= cols) continue;
              const nIdx = ny * cols + nx;
              if (ground[nIdx] && objCnt[nIdx] === 0) {
                sumNb += rawZ[nIdx];
                nbCnt++;
              }
            }
          }
          if (nbCnt >= 2) {
            const dNb = rawZ[idx] - sumNb / nbCnt;
            if (dNb <= (hasObj ? 0.04 : 0.06) && dNb >= (hasObj ? -0.09 : -0.12) && rawZ[idx] <= pZ + 0.12) {
              ground[idx] = 1;
              continue;
            }
          }
          if (pass === 0 && cx * cx + cy * cy >= 484) {
            const diff = rawZ[idx] - pZ;
            const upLim = hasObj ? 0.04 : 0.08;
            const dnLimFar = hasObj ? -0.09 : -0.18;
            if (diff <= upLim && diff >= dnLimFar) {
              ground[idx] = 1;
            }
          }
        }
      }
    }

    // Stage 2.5: Multi-scale Local-Neighborhood Interpolation & Upward-Bump ("nhô lên rồi lặn xuống") Rejection
    const axes4 = [[1, 0], [0, 1], [1, 1], [1, -1]];
    const resArr = new Float32Array(numCells);
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        const cx = minX + (gx + 0.5) * cellSize;
        resArr[idx] = rawZ[idx] - (plane[0] * cx + plane[1] * cy + plane[2]);
      }
    }
    const passRadii = [2, 3, 4, 4];
    for (let p = 0; p < passRadii.length; p++) {
      const R = passRadii[p];
      const toReject = [];
      for (let gy = 0; gy < rows; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (!ground[idx]) continue;
          const r0 = resArr[idx];
          const hasObj = objCnt[idx] >= 2;
          const bumpLim = hasObj ? 0.035 : 0.055;
          let rejected = false;
          // Check A: Linearly interpolate between closest opposite ground neighbors along 4 axes
          for (let a = 0; a < 4; a++) {
            const dx = axes4[a][0];
            const dy = axes4[a][1];
            let kNeg = 0;
            let rNeg = 0;
            let kPos = 0;
            let rPos = 0;
            for (let k = 1; k <= R; k++) {
              const nx = gx - dx * k;
              const ny = gy - dy * k;
              if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) break;
              const nIdx = ny * cols + nx;
              if (ground[nIdx]) {
                kNeg = k;
                rNeg = resArr[nIdx];
                break;
              }
            }
            for (let k = 1; k <= R; k++) {
              const nx = gx + dx * k;
              const ny = gy + dy * k;
              if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) break;
              const nIdx = ny * cols + nx;
              if (ground[nIdx]) {
                kPos = k;
                rPos = resArr[nIdx];
                break;
              }
            }
            if (kNeg > 0 && kPos > 0) {
              const interpR = (kPos * rNeg + kNeg * rPos) / (kNeg + kPos);
              const excess = r0 - interpR;
              const dipLim = hasObj ? 0.035 : 0.055;
              const dip = interpR - r0;
              if (
                (r0 > rNeg + bumpLim * 0.75 && r0 > rPos + bumpLim * 0.75 && excess > bumpLim) ||
                (r0 < rNeg - dipLim * 0.75 && r0 < rPos - dipLim * 0.75 && dip > dipLim)
              ) {
                rejected = true;
                break;
              }
            }
          }
          // Check B: Surrounding annulus reference (catches curbs / multi-cell bumps AND multipath dips)
          if (!rejected) {
            const ring = [];
            const rIn = Math.max(1, R - 1);
            for (let oy = -R; oy <= R; oy++) {
              const ny = gy + oy;
              if (ny < 0 || ny >= rows) continue;
              for (let ox = -R; ox <= R; ox++) {
                const m = Math.max(Math.abs(ox), Math.abs(oy));
                if (m < rIn || m > R) continue;
                const nx = gx + ox;
                if (nx < 0 || nx >= cols) continue;
                const nIdx = ny * cols + nx;
                if (ground[nIdx]) ring.push(resArr[nIdx]);
              }
            }
            if (ring.length >= 5) {
              ring.sort((a, b) => a - b);
              const lowRef = ring[Math.floor(ring.length * 0.35)];
              const medRef = ring[Math.floor(ring.length * 0.50)];
              const ringLim = hasObj ? 0.042 : 0.075;
              const dipRingLim = hasObj ? 0.042 : 0.070;
              if (r0 - lowRef > ringLim || medRef - r0 > dipRingLim) {
                rejected = true;
              }
            }
          }
          if (rejected) toReject.push(idx);
        }
      }
      if (!toReject.length) break;
      for (let i = 0; i < toReject.length; i++) {
        ground[toReject[i]] = 0;
      }
    }

    // Stage 3: Confirmed cells stay locked; diffuse plane-detrended residuals across holes with positive decay
    let resGrid = new Float32Array(numCells);
    let filled = new Uint8Array(numCells);
    const distGrid = new Uint8Array(numCells);
    distGrid.fill(255);
    for (let i = 0; i < numCells; i++) {
      if (ground[i]) {
        resGrid[i] = (objCnt[i] >= 2 && resArr[i] > 0.015) ? 0.015 : resArr[i];
        filled[i] = 1;
        distGrid[i] = 0;
      }
    }

    const fillPasses = Math.max(12, Math.ceil(18.0 / cellSize));
    for (let pass = 0; pass < fillPasses; pass++) {
      const nextRes = resGrid.slice();
      const nextF = filled.slice();
      let changed = false;
      for (let gy = 0; gy < rows; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (filled[idx]) continue;
          let sumW = 0;
          let sumWR = 0;
          for (let d = 0; d < 8; d++) {
            const nx = gx + dirs8[d][0];
            const ny = gy + dirs8[d][1];
            if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
            const nIdx = ny * cols + nx;
            if (filled[nIdx]) {
              const w = d < 4 ? 1.0 : 0.707;
              sumW += w;
              sumWR += w * resGrid[nIdx];
            }
          }
          if (sumW > 0) {
            const avgR = sumWR / sumW;
            nextRes[idx] = avgR > 0 ? avgR * 0.80 : avgR * 0.96;
            nextF[idx] = 1;
            distGrid[idx] = pass + 1;
            changed = true;
          }
        }
      }
      resGrid = nextRes;
      filled = nextF;
      if (!changed) break;
    }

    // Smooth ONLY unconfirmed hole residuals (2 passes) so bridged gaps follow tilted roads smoothly
    for (let smPass = 0; smPass < 2; smPass++) {
      const smRes = resGrid.slice();
      for (let gy = 0; gy < rows; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (ground[idx] || !filled[idx]) continue;
          let sumW = 4.0;
          let sumWR = 4.0 * resGrid[idx];
          for (let d = 0; d < 8; d++) {
            const nx = gx + dirs8[d][0];
            const ny = gy + dirs8[d][1];
            if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
            const nIdx = ny * cols + nx;
            if (!filled[nIdx]) continue;
            const w = d < 4 ? 1.5 : 0.75;
            sumW += w;
            sumWR += w * resGrid[nIdx];
          }
          smRes[idx] = sumWR / sumW;
        }
      }
      resGrid = smRes;
    }

    const gridZ = new Float32Array(numCells);
    const clampLow = seedZ - 2.5;
    const clampHigh = seedZ + 1.4;
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        const cx = minX + (gx + 0.5) * cellSize;
        const pZ = Math.max(clampLow, Math.min(clampHigh, plane[0] * cx + plane[1] * cy + plane[2]));
        if (ground[idx]) {
          gridZ[idx] = rawZ[idx];
        } else if (!filled[idx]) {
          gridZ[idx] = pZ;
        } else {
          const estZ = pZ + resGrid[idx];
          gridZ[idx] = Math.max(clampLow, Math.min(clampHigh, Math.max(pZ - 0.95, Math.min(pZ + 0.16, estZ))));
        }
      }
    }

    return {
      ok: true,
      minX,
      minY,
      cellSize,
      cols,
      rows,
      gridZ,
      validMask: ground,
      distGrid,
      plane,
      seedZ,
      radius: maxRadius,
    };
  }

  function getCachedGroundSurface(positions) {
    if (!positions || positions.length < 60) return { ok: false };
    if (ArrayBuffer.isView(positions)) {
      if (groundSurfaceCache.has(positions)) {
        return groundSurfaceCache.get(positions);
      }
      const res = buildGroundSurfaceModel(positions);
      groundSurfaceCache.set(positions, res);
      return res;
    }
    return buildGroundSurfaceModel(positions);
  }

  function sampleGroundSurfaceZ(surface, x, y, fallbackZ = -1.73) {
    if (!surface || !surface.ok) return fallbackZ;
    const { minX, minY, cellSize, cols, rows, gridZ, plane } = surface;
    const fx = (x - minX) / cellSize - 0.5;
    const fy = (y - minY) / cellSize - 0.5;
    if (fx < 0 || fx > cols - 1 || fy < 0 || fy > rows - 1) {
      return plane[0] * x + plane[1] * y + plane[2];
    }
    const x0 = Math.min(cols - 2, Math.max(0, Math.floor(fx)));
    const y0 = Math.min(rows - 2, Math.max(0, Math.floor(fy)));
    const tx = fx - x0;
    const ty = fy - y0;
    const z00 = gridZ[y0 * cols + x0];
    const z10 = gridZ[y0 * cols + x0 + 1];
    const z01 = gridZ[(y0 + 1) * cols + x0];
    const z11 = gridZ[(y0 + 1) * cols + x0 + 1];
    const a = z00 + (z10 - z00) * tx;
    const b = z01 + (z11 - z01) * tx;
    return a + (b - a) * ty;
  }

  function sampleGroundMeshZ(surface, x, y, fallbackZ = -1.73) {
    if (!surface || !surface.ok) return fallbackZ;
    const { minX, minY, cellSize, cols, rows, gridZ, plane } = surface;
    const fx = (x - minX) / cellSize - 0.5;
    const fy = (y - minY) / cellSize - 0.5;
    if (fx < 0 || fx > cols - 1 || fy < 0 || fy > rows - 1) {
      return plane[0] * x + plane[1] * y + plane[2];
    }
    const x0 = Math.min(cols - 2, Math.max(0, Math.floor(fx)));
    const y0 = Math.min(rows - 2, Math.max(0, Math.floor(fy)));
    const tx = fx - x0;
    const ty = fy - y0;
    const z00 = gridZ[y0 * cols + x0];
    const z10 = gridZ[y0 * cols + x0 + 1];
    const z01 = gridZ[(y0 + 1) * cols + x0];
    const z11 = gridZ[(y0 + 1) * cols + x0 + 1];
    if (tx >= ty) {
      return z00 + (z10 - z00) * tx + (z11 - z10) * ty;
    }
    return z00 + (z11 - z01) * tx + (z01 - z00) * ty;
  }

  function sampleUpperGroundZ(surface, x, y, fallbackZ = -1.73, zOffset = 0) {
    const zOff = Number(zOffset) || 0;
    if (!surface || !surface.ok) return fallbackZ + zOff;
    return Math.max(
      sampleGroundSurfaceZ(surface, x, y, fallbackZ),
      sampleGroundMeshZ(surface, x, y, fallbackZ),
    ) + zOff;
  }

  function buildGroundSurfaceMeshData(surface, opts = {}) {
    if (!surface || !surface.ok) {
      return { positions: new Float32Array(0), colors: new Float32Array(0), alphas: new Float32Array(0), triangleCount: 0 };
    }
    const { minX, minY, cellSize, cols, rows, gridZ, plane, radius } = surface;
    const maxR = Math.max(60, Math.min(radius || 63, Number(opts.maxRadius) || 63));
    const maxR2 = maxR * maxR;
    const refZ = plane[2];
    const zVisualOffset = Number.isFinite(Number(opts.zVisualOffset)) ? Number(opts.zVisualOffset) : 0.0;
    const fadeStart = 58.0;
    const fadeSpan = Math.max(1.0, maxR - fadeStart);

    const fadeAtRadius = (r) => {
      if (r <= fadeStart) return 1.0;
      if (r >= maxR) return 0.0;
      return (maxR - r) / fadeSpan;
    };

    const quads = [];
    for (let gy = 0; gy < rows - 1; gy++) {
      const y0 = minY + (gy + 0.5) * cellSize;
      const y1 = y0 + cellSize;
      const yc = (y0 + y1) * 0.5;
      for (let gx = 0; gx < cols - 1; gx++) {
        const x0 = minX + (gx + 0.5) * cellSize;
        const x1 = x0 + cellSize;
        const xc = (x0 + x1) * 0.5;
        if (xc * xc + yc * yc > maxR2) continue;

        const i00 = gy * cols + gx;
        const i10 = gy * cols + gx + 1;
        const i11 = (gy + 1) * cols + gx + 1;
        const i01 = (gy + 1) * cols + gx;

        quads.push(
          x0, y0, gridZ[i00], fadeAtRadius(Math.hypot(x0, y0)),
          x1, y0, gridZ[i10], fadeAtRadius(Math.hypot(x1, y0)),
          x1, y1, gridZ[i11], fadeAtRadius(Math.hypot(x1, y1)),
          x0, y1, gridZ[i01], fadeAtRadius(Math.hypot(x0, y1)),
        );
      }
    }

    const numQuads = quads.length / 16;
    const triPositions = new Float32Array(numQuads * 18);
    const triColors = new Float32Array(numQuads * 18);
    const triAlphas = new Float32Array(numQuads * 6);

    const pushVert = (vIdx, vx, vy, vz, va) => {
      const outIdx = vIdx * 3;
      triPositions[outIdx] = vx;
      triPositions[outIdx + 1] = vy;
      triPositions[outIdx + 2] = vz + zVisualOffset;
      triAlphas[vIdx] = va;
      const dz = Math.max(-1.0, Math.min(1.0, (vz - refZ) * 0.8));
      const shade = Math.max(0.84, Math.min(1.06, 0.96 + dz * 0.10));
      triColors[outIdx] = shade;
      triColors[outIdx + 1] = shade;
      triColors[outIdx + 2] = shade;
    };

    for (let q = 0; q < numQuads; q++) {
      const s = q * 16;
      const v0 = q * 6;
      pushVert(v0, quads[s], quads[s + 1], quads[s + 2], quads[s + 3]);
      pushVert(v0 + 1, quads[s + 4], quads[s + 5], quads[s + 6], quads[s + 7]);
      pushVert(v0 + 2, quads[s + 8], quads[s + 9], quads[s + 10], quads[s + 11]);
      pushVert(v0 + 3, quads[s], quads[s + 1], quads[s + 2], quads[s + 3]);
      pushVert(v0 + 4, quads[s + 8], quads[s + 9], quads[s + 10], quads[s + 11]);
      pushVert(v0 + 5, quads[s + 12], quads[s + 13], quads[s + 14], quads[s + 15]);
    }

    return {
      positions: triPositions,
      colors: triColors,
      alphas: triAlphas,
      triangleCount: numQuads * 2,
    };
  }

  function computeCuboidGroundPenetration(points, surface, fallbackGroundZ = -1.73, zOffset = 0, toleranceM = 0.03) {
    const empty = {
      isSunken: false,
      severity: 'none',
      maxSunkM: 0,
      sunkenCornerCount: 0,
      sunkenSegments: [],
      cutSegments: [],
      sunkenPolys: [],
      deepestPoint: null,
      bottomCenter: null,
    };
    if (!points || points.length < 9) return empty;
    const [cx, cy, cz, rx, ry, rz, l, w, h] = points;
    const hl = Math.abs(Number(l) || 0) * 0.5;
    const hw = Math.abs(Number(w) || 0) * 0.5;
    const hh = Math.abs(Number(h) || 0) * 0.5;
    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const zOff = Number(zOffset) || 0;
    const tol = Math.max(0.005, Number(toleranceM) || 0.03);
    const cornerSigns = [
      [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
      [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
    ];
    const corners = [];
    const signedH = [];
    let maxSunkM = 0;
    let sunkenCornerCount = 0;
    let deepestPoint = null;
    let minSigned = Infinity;

    for (let i = 0; i < 8; i++) {
      const [sx, sy, sz] = cornerSigns[i];
      const lx = sx * hl;
      const ly = sy * hw;
      const lz = sz * hh;
      const wx = cx + R[0][0] * lx + R[0][1] * ly + R[0][2] * lz;
      const wy = cy + R[1][0] * lx + R[1][1] * ly + R[1][2] * lz;
      const wz = cz + R[2][0] * lx + R[2][1] * ly + R[2][2] * lz;
      corners.push([wx, wy, wz]);
      const gz = sampleUpperGroundZ(surface, wx, wy, fallbackGroundZ, zOff);
      const sh = wz - gz;
      signedH.push(sh);
      if (sh < -tol) sunkenCornerCount++;
      if (-sh > maxSunkM) maxSunkM = -sh;
      if (sh < minSigned) {
        minSigned = sh;
        deepestPoint = [wx, wy, wz];
      }
    }

    const absL = Math.abs(Number(l) || 0);
    const absW = Math.abs(Number(w) || 0);
    const nU = Math.max(5, Math.min(13, Math.ceil(Math.max(1, absL) / 1.0) + 1));
    const nV = Math.max(3, Math.min(7, Math.ceil(Math.max(1, absW) / 1.0) + 1));
    for (let iu = 0; iu < nU; iu++) {
      const lx = -hl + (2 * hl * iu) / (nU - 1);
      for (let iv = 0; iv < nV; iv++) {
        const ly = -hw + (2 * hw * iv) / (nV - 1);
        const wx = cx + R[0][0] * lx + R[0][1] * ly + R[0][2] * (-hh);
        const wy = cy + R[1][0] * lx + R[1][1] * ly + R[1][2] * (-hh);
        const wz = cz + R[2][0] * lx + R[2][1] * ly + R[2][2] * (-hh);
        const gz = sampleUpperGroundZ(surface, wx, wy, fallbackGroundZ, zOff);
        const sh = wz - gz;
        if (-sh > maxSunkM) maxSunkM = -sh;
        if (sh < minSigned) {
          minSigned = sh;
          deepestPoint = [wx, wy, wz];
        }
      }
    }

    const bottomCenter = [
      (corners[0][0] + corners[1][0] + corners[2][0] + corners[3][0]) * 0.25,
      (corners[0][1] + corners[1][1] + corners[2][1] + corners[3][1]) * 0.25,
      (corners[0][2] + corners[1][2] + corners[2][2] + corners[3][2]) * 0.25,
    ];

    const isSunken = maxSunkM > tol;
    if (!isSunken) {
      return { ...empty, deepestPoint, bottomCenter };
    }
    const severity = maxSunkM > 0.12 ? 'deep' : 'warn';
    const lerpPt = (pA, pB, t) => [
      pA[0] + (pB[0] - pA[0]) * t,
      pA[1] + (pB[1] - pA[1]) * t,
      pA[2] + (pB[2] - pA[2]) * t,
    ];

    // Clip all 12 cuboid edges against ground (signedH <= 0)
    const sunkenSegments = [];
    for (let i = 0; i < BOX_EDGES.length; i++) {
      const [ia, ib] = BOX_EDGES[i];
      const hA = signedH[ia];
      const hB = signedH[ib];
      const pA = corners[ia];
      const pB = corners[ib];
      if (hA <= 0 && hB <= 0) {
        sunkenSegments.push([pA, pB]);
      } else if ((hA < 0) !== (hB < 0) && Math.abs(hA - hB) > 1e-9) {
        const t = hA / (hA - hB);
        const pCut = lerpPt(pA, pB, t);
        sunkenSegments.push(hA < 0 ? [pA, pCut] : [pCut, pB]);
      }
    }

    if (sunkenSegments.length === 0) {
      const botEdges = [[0, 1], [1, 2], [2, 3], [3, 0]];
      const subN = 8;
      for (let e = 0; e < botEdges.length; e++) {
        const cA = corners[botEdges[e][0]];
        const cB = corners[botEdges[e][1]];
        for (let s = 0; s < subN; s++) {
          const pA = lerpPt(cA, cB, s / subN);
          const pB = lerpPt(cA, cB, (s + 1) / subN);
          const hA = pA[2] - sampleUpperGroundZ(surface, pA[0], pA[1], fallbackGroundZ, zOff);
          const hB = pB[2] - sampleUpperGroundZ(surface, pB[0], pB[1], fallbackGroundZ, zOff);
          if (hA <= 0 && hB <= 0) {
            sunkenSegments.push([pA, pB]);
          } else if ((hA < 0) !== (hB < 0) && Math.abs(hA - hB) > 1e-9) {
            const t = hA / (hA - hB);
            const pCut = lerpPt(pA, pB, t);
            sunkenSegments.push(hA < 0 ? [pA, pCut] : [pCut, pB]);
          }
        }
      }
    }

    // Sutherland-Hodgman clip bottom + 4 side faces against h <= 0, plus ground waterline segments
    const clipFacePoly = (idxList) => {
      const n = idxList.length;
      const out = [];
      for (let i = 0; i < n; i++) {
        const ia = idxList[i];
        const ib = idxList[(i + 1) % n];
        const pA = corners[ia];
        const pB = corners[ib];
        const hA = signedH[ia];
        const hB = signedH[ib];
        const inA = hA <= 0;
        const inB = hB <= 0;
        if (inA && inB) {
          out.push(pB);
        } else if (inA && !inB && Math.abs(hA - hB) > 1e-9) {
          out.push(lerpPt(pA, pB, hA / (hA - hB)));
        } else if (!inA && inB && Math.abs(hA - hB) > 1e-9) {
          out.push(lerpPt(pA, pB, hA / (hA - hB)));
          out.push(pB);
        }
      }
      return out;
    };

    const sunkenPolys = [];
    const cutSegments = [];
    const botPoly = clipFacePoly([0, 1, 2, 3]);
    if (botPoly.length >= 3) sunkenPolys.push(botPoly);

    const sideFaces = [
      [0, 1, 5, 4],
      [1, 2, 6, 5],
      [2, 3, 7, 6],
      [3, 0, 4, 7],
    ];
    for (let f = 0; f < sideFaces.length; f++) {
      const fIdx = sideFaces[f];
      const poly = clipFacePoly(fIdx);
      if (poly.length >= 3) sunkenPolys.push(poly);
      const crossings = [];
      for (let i = 0; i < 4; i++) {
        const ia = fIdx[i];
        const ib = fIdx[(i + 1) % 4];
        const hA = signedH[ia];
        const hB = signedH[ib];
        if ((hA < 0) !== (hB < 0) && Math.abs(hA - hB) > 1e-9) {
          crossings.push(lerpPt(corners[ia], corners[ib], hA / (hA - hB)));
        }
      }
      if (crossings.length === 2) {
        cutSegments.push([crossings[0], crossings[1]]);
      }
    }

    return {
      isSunken,
      severity,
      maxSunkM,
      sunkenCornerCount,
      sunkenSegments,
      cutSegments,
      sunkenPolys,
      deepestPoint,
      bottomCenter,
    };
  }

  function estimateGroundZ(positions) {
    if (!positions || positions.length < 3) return -1.73;
    const surf = getCachedGroundSurface(positions);
    if (surf && surf.ok) {
      return sampleGroundSurfaceZ(surf, 0, 0, -1.73);
    }
    const count = Math.floor(positions.length / 3);
    const step = Math.max(1, Math.floor(count / 5000));
    const nearZs = [];
    const allZs = [];
    for (let i = 0; i < count; i += step) {
      const i3 = i * 3;
      const x = positions[i3];
      const y = positions[i3 + 1];
      const z = positions[i3 + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      allZs.push(z);
      const r2 = x * x + y * y;
      if (r2 >= 4 && r2 <= 900) nearZs.push(z);
    }
    const zs = nearZs.length >= 100 ? nearZs : allZs;
    if (!zs.length) return -1.73;
    zs.sort((a, b) => a - b);
    return zs[Math.floor(zs.length * 0.05)];
  }

  // ---- 3D Camera Screen Projection (Column-major Three.js 4x4 matrices) ----

  function applyMat4Point(m, x, y, z) {
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    const invW = Math.abs(w) > 1e-12 ? 1.0 / w : 1.0;
    return [
      (m[0] * x + m[4] * y + m[8] * z + m[12]) * invW,
      (m[1] * x + m[5] * y + m[9] * z + m[13]) * invW,
      (m[2] * x + m[6] * y + m[10] * z + m[14]) * invW,
    ];
  }

  function projectWorldToScreen(viewMatrixElements, projMatrixElements, width, height, wx, wy, wz, nearZ = 0.05) {
    if (!viewMatrixElements || !projMatrixElements || width <= 0 || height <= 0) return null;
    const vx = viewMatrixElements[0] * wx + viewMatrixElements[4] * wy + viewMatrixElements[8] * wz + viewMatrixElements[12];
    const vy = viewMatrixElements[1] * wx + viewMatrixElements[5] * wy + viewMatrixElements[9] * wz + viewMatrixElements[13];
    const vz = viewMatrixElements[2] * wx + viewMatrixElements[6] * wy + viewMatrixElements[10] * wz + viewMatrixElements[14];
    const vw = viewMatrixElements[3] * wx + viewMatrixElements[7] * wy + viewMatrixElements[11] * wz + viewMatrixElements[15];
    // For perspective cameras, view-space -Z is forward (vz <= -nearZ). Orthographic may have any z; use clip w.
    const isOrtho = projMatrixElements[15] === 1 && projMatrixElements[11] === 0;
    if (!isOrtho && vz > -nearZ) return null;

    const cw = projMatrixElements[3] * vx + projMatrixElements[7] * vy + projMatrixElements[11] * vz + projMatrixElements[15] * vw;
    if (Math.abs(cw) < 1e-10) return null;
    const ndcX = (projMatrixElements[0] * vx + projMatrixElements[4] * vy + projMatrixElements[8] * vz + projMatrixElements[12] * vw) / cw;
    const ndcY = (projMatrixElements[1] * vx + projMatrixElements[5] * vy + projMatrixElements[9] * vz + projMatrixElements[13] * vw) / cw;
    const ndcZ = (projMatrixElements[2] * vx + projMatrixElements[6] * vy + projMatrixElements[10] * vz + projMatrixElements[14] * vw) / cw;
    if (ndcZ < -1.05 || ndcZ > 1.05) return null;
    return [
      (ndcX * 0.5 + 0.5) * width,
      (-ndcY * 0.5 + 0.5) * height,
      isOrtho ? Math.abs(vz) : -vz,
    ];
  }

  function clipSegmentNearPlane(viewMatrixElements, projMatrixElements, width, height, pA, pB, nearZ = 0.08) {
    if (!viewMatrixElements || !projMatrixElements || width <= 0 || height <= 0) return null;
    const isOrtho = projMatrixElements[15] === 1 && projMatrixElements[11] === 0;
    const toView = (p) => [
      viewMatrixElements[0] * p[0] + viewMatrixElements[4] * p[1] + viewMatrixElements[8] * p[2] + viewMatrixElements[12],
      viewMatrixElements[1] * p[0] + viewMatrixElements[5] * p[1] + viewMatrixElements[9] * p[2] + viewMatrixElements[13],
      viewMatrixElements[2] * p[0] + viewMatrixElements[6] * p[1] + viewMatrixElements[10] * p[2] + viewMatrixElements[14],
    ];
    let va = toView(pA);
    let vb = toView(pB);

    if (!isOrtho) {
      const limit = -nearZ;
      const aIn = va[2] <= limit;
      const bIn = vb[2] <= limit;
      if (!aIn && !bIn) return null;
      if (!aIn && bIn) {
        const t = (limit - va[2]) / (vb[2] - va[2]);
        va = [va[0] + t * (vb[0] - va[0]), va[1] + t * (vb[1] - va[1]), limit];
      } else if (aIn && !bIn) {
        const t = (limit - vb[2]) / (va[2] - vb[2]);
        vb = [vb[0] + t * (va[0] - vb[0]), vb[1] + t * (va[1] - vb[1]), limit];
      }
    }

    const viewToScreen = (v) => {
      const cw = projMatrixElements[3] * v[0] + projMatrixElements[7] * v[1] + projMatrixElements[11] * v[2] + projMatrixElements[15];
      if (Math.abs(cw) < 1e-10) return null;
      const nx = (projMatrixElements[0] * v[0] + projMatrixElements[4] * v[1] + projMatrixElements[8] * v[2] + projMatrixElements[12]) / cw;
      const ny = (projMatrixElements[1] * v[0] + projMatrixElements[5] * v[1] + projMatrixElements[9] * v[2] + projMatrixElements[13]) / cw;
      return [(nx * 0.5 + 0.5) * width, (-ny * 0.5 + 0.5) * height];
    };
    const sa = viewToScreen(va);
    const sb = viewToScreen(vb);
    if (!sa || !sb) return null;
    return [sa[0], sa[1], sb[0], sb[1]];
  }

  // ---- OBB Point Cloud Highlight Math (matches pointHighlight.ts) ----

  function normalizeBaseColors(rawColors) {
    const out = new Float32Array(rawColors.length);
    let maxVal = 0;
    for (let i = 0; i < rawColors.length; i++) {
      const v = Number.isFinite(rawColors[i]) ? rawColors[i] : 0;
      if (v > maxVal) maxVal = v;
    }
    const scale = maxVal > 1.001 ? 1.0 / 255.0 : 1.0;
    for (let i = 0; i < rawColors.length; i++) {
      const v = Number.isFinite(rawColors[i]) ? rawColors[i] * scale : 1.0;
      out[i] = Math.min(1.0, Math.max(0.0, v));
    }
    return out;
  }

  function hexToRgb01(hex) {
    const clean = String(hex || '#00ff88').replace('#', '').trim();
    if (clean.length === 3) {
      return [
        parseInt(clean[0] + clean[0], 16) / 255,
        parseInt(clean[1] + clean[1], 16) / 255,
        parseInt(clean[2] + clean[2], 16) / 255,
      ];
    }
    if (clean.length === 6) {
      const r = parseInt(clean.slice(0, 2), 16) / 255;
      const g = parseInt(clean.slice(2, 4), 16) / 255;
      const b = parseInt(clean.slice(4, 6), 16) / 255;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    }
    return [0.0, 1.0, 0.533];
  }

  function rgbToHsl(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) * 0.5;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [h / 6, s, l];
  }

  function hue2rgb(p, q, t) {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  }

  function hslToRgb(h, s, l) {
    if (s === 0) return [l, l, l];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    return [hue2rgb(p, q, h + 1 / 3), hue2rgb(p, q, h), hue2rgb(p, q, h - 1 / 3)];
  }

  function boostHighlightColor(hexColor, selected, brightness = 1.0) {
    const bri = Math.max(0.4, Math.min(2.2, Number(brightness) || 1.0));
    const [r0, g0, b0] = hexToRgb01(hexColor);
    const [h, s, l] = rgbToHsl(r0, g0, b0);
    if (selected) {
      let [r, g, b] = hslToRgb(h, Math.max(s, 0.88), Math.max(l, 0.62));
      const mix = Math.min(0.75, 0.30 + 0.20 * bri);
      const gain = Math.max(0.78, Math.min(1.0, 0.72 + 0.14 * bri));
      r = (r + (1.0 - r) * mix) * gain;
      g = (g + (0.99 - g) * mix) * gain;
      b = (b + (0.86 - b) * mix) * gain;
      return [Math.min(1.0, r), Math.min(1.0, g), Math.min(1.0, b)];
    }
    let [r, g, b] = hslToRgb(h, Math.max(s, 0.82), Math.min(0.58, Math.max(l, 0.48)));
    const scale = Math.min(0.88, 0.38 + 0.22 * bri);
    r = (r + (1.0 - r) * 0.15) * scale;
    g = (g + (1.0 - g) * 0.15) * scale;
    b = (b + (1.0 - b) * 0.15) * scale;
    return [Math.min(1.0, r), Math.min(1.0, g), Math.min(1.0, b)];
  }

  function eulerXYZMatrix(rx, ry, rz) {
    const cx = Math.cos(rx);
    const sx = Math.sin(rx);
    const cy = Math.cos(ry);
    const sy = Math.sin(ry);
    const cz = Math.cos(rz);
    const sz = Math.sin(rz);

    const ae = cx * cz;
    const af = cx * sz;
    const be = sx * cz;
    const bf = sx * sz;

    return [
      [cy * cz, -cy * sz, sy],
      [af + be * sy, ae - bf * sy, -sx * cy],
      [bf - ae * sy, be + af * sy, cx * cy],
    ];
  }

  function computeCuboidPointHighlights(positions, baseColors, outBaseColors, cuboids, brightness = 1.0) {
    if (!cuboids || cuboids.length === 0) {
      if (outBaseColors && baseColors) {
        outBaseColors.set(baseColors);
      } else if (outBaseColors) {
        outBaseColors.fill(1.0);
      }
      return {
        insidePositions: new Float32Array(0),
        insideColors: new Float32Array(0),
        selectedPositions: new Float32Array(0),
        selectedColors: new Float32Array(0),
      };
    }

    const ordered = [...cuboids].sort((a, b) => Number(Boolean(a.selected)) - Number(Boolean(b.selected)));
    const prepared = ordered.map((cb) => {
      const R = eulerXYZMatrix(cb.rx || 0, cb.ry || 0, cb.rz || 0);
      const hx = Math.abs(cb.sx) * 0.5 + 1e-4;
      const hy = Math.abs(cb.sy) * 0.5 + 1e-4;
      const hz = Math.abs(cb.sz) * 0.5 + 1e-4;
      const r00 = R[0][0]; const r01 = R[1][0]; const r02 = R[2][0];
      const r10 = R[0][1]; const r11 = R[1][1]; const r12 = R[2][1];
      const r20 = R[0][2]; const r21 = R[1][2]; const r22 = R[2][2];
      return {
        cx: cb.cx,
        cy: cb.cy,
        cz: cb.cz,
        r00, r01, r02,
        r10, r11, r12,
        r20, r21, r22,
        hx, hy, hz,
        ax: Math.abs(R[0][0]) * hx + Math.abs(R[0][1]) * hy + Math.abs(R[0][2]) * hz,
        ay: Math.abs(R[1][0]) * hx + Math.abs(R[1][1]) * hy + Math.abs(R[1][2]) * hz,
        az: Math.abs(R[2][0]) * hx + Math.abs(R[2][1]) * hy + Math.abs(R[2][2]) * hz,
        selected: Boolean(cb.selected),
        rgb: boostHighlightColor(cb.color, Boolean(cb.selected), brightness),
      };
    });

    const insidePositions = [];
    const insideColors = [];
    const selectedPositions = [];
    const selectedColors = [];
    const numPoints = Math.floor(positions.length / 3);
    const numCuboids = prepared.length;

    for (let i = 0; i < numPoints; i++) {
      const i3 = i * 3;
      const px = positions[i3];
      const py = positions[i3 + 1];
      const pz = positions[i3 + 2];

      let matched = null;
      for (let cIdx = numCuboids - 1; cIdx >= 0; cIdx--) {
        const cb = prepared[cIdx];
        const dx = px - cb.cx;
        if (Math.abs(dx) > cb.ax) continue;
        const dy = py - cb.cy;
        if (Math.abs(dy) > cb.ay) continue;
        const dz = pz - cb.cz;
        if (Math.abs(dz) > cb.az) continue;

        const lx = cb.r00 * dx + cb.r01 * dy + cb.r02 * dz;
        if (Math.abs(lx) > cb.hx) continue;
        const ly = cb.r10 * dx + cb.r11 * dy + cb.r12 * dz;
        if (Math.abs(ly) > cb.hy) continue;
        const lz = cb.r20 * dx + cb.r21 * dy + cb.r22 * dz;
        if (Math.abs(lz) > cb.hz) continue;

        matched = cb;
        break;
      }

      if (matched === null) {
        outBaseColors[i3] = baseColors ? baseColors[i3] : 1.0;
        outBaseColors[i3 + 1] = baseColors ? baseColors[i3 + 1] : 1.0;
        outBaseColors[i3 + 2] = baseColors ? baseColors[i3 + 2] : 1.0;
      } else {
        const [r, g, b] = matched.rgb;
        outBaseColors[i3] = r;
        outBaseColors[i3 + 1] = g;
        outBaseColors[i3 + 2] = b;
        if (matched.selected) {
          selectedPositions.push(px, py, pz);
          selectedColors.push(r, g, b);
        } else {
          insidePositions.push(px, py, pz);
          insideColors.push(r, g, b);
        }
      }
    }

    return {
      insidePositions: new Float32Array(insidePositions),
      insideColors: new Float32Array(insideColors),
      selectedPositions: new Float32Array(selectedPositions),
      selectedColors: new Float32Array(selectedColors),
    };
  }

  function computePointBrightnessTiers(baseBrightness, highlightBoxPoints = true) {
    const bri = Math.max(0.4, Math.min(2.2, Number(baseBrightness) || 1.0));
    if (!highlightBoxPoints) {
      return {
        outside: Number(bri.toFixed(4)),
        inside: Number(bri.toFixed(4)),
        selected: Number(bri.toFixed(4)),
        baseLift: bri > 1.0 ? Number(((bri - 1.0) * 0.08).toFixed(4)) : 0,
      };
    }
    return {
      outside: Number((bri * 0.78).toFixed(4)),
      inside: Number(Math.min(2.4, bri * 1.32 + 0.12).toFixed(4)),
      selected: Number(Math.min(3.0, bri * 1.72 + 0.24).toFixed(4)),
      baseLift: 0,
    };
  }

  function computeSinglePassPointHighlights(positions, baseColors, outBaseColors, outBoost, cuboids) {
    const numPoints = Math.floor((positions ? positions.length : 0) / 3);
    if (!cuboids || cuboids.length === 0) {
      if (outBaseColors && baseColors) outBaseColors.set(baseColors);
      else if (outBaseColors) outBaseColors.fill(1.0);
      if (outBoost) outBoost.fill(0);
      return { insideCount: 0, selectedCount: 0 };
    }

    const ordered = [...cuboids].sort((a, b) => Number(Boolean(a.selected)) - Number(Boolean(b.selected)));
    const prepared = ordered.map((cb) => {
      const R = eulerXYZMatrix(cb.rx || 0, cb.ry || 0, cb.rz || 0);
      const hx = Math.abs(cb.sx) * 0.5 + 1e-4;
      const hy = Math.abs(cb.sy) * 0.5 + 1e-4;
      const hz = Math.abs(cb.sz) * 0.5 + 1e-4;
      return {
        cx: cb.cx,
        cy: cb.cy,
        cz: cb.cz,
        r00: R[0][0], r01: R[1][0], r02: R[2][0],
        r10: R[0][1], r11: R[1][1], r12: R[2][1],
        r20: R[0][2], r21: R[1][2], r22: R[2][2],
        hx, hy, hz,
        ax: Math.abs(R[0][0]) * hx + Math.abs(R[0][1]) * hy + Math.abs(R[0][2]) * hz,
        ay: Math.abs(R[1][0]) * hx + Math.abs(R[1][1]) * hy + Math.abs(R[1][2]) * hz,
        az: Math.abs(R[2][0]) * hx + Math.abs(R[2][1]) * hy + Math.abs(R[2][2]) * hz,
        selected: Boolean(cb.selected),
        rgb: boostHighlightColor(cb.color, Boolean(cb.selected), 1.35),
      };
    });

    const numCuboids = prepared.length;
    let insideCount = 0;
    let selectedCount = 0;

    for (let i = 0; i < numPoints; i++) {
      const i3 = i * 3;
      const px = positions[i3];
      const py = positions[i3 + 1];
      const pz = positions[i3 + 2];

      let matched = null;
      for (let cIdx = numCuboids - 1; cIdx >= 0; cIdx--) {
        const cb = prepared[cIdx];
        const dx = px - cb.cx;
        if (Math.abs(dx) > cb.ax) continue;
        const dy = py - cb.cy;
        if (Math.abs(dy) > cb.ay) continue;
        const dz = pz - cb.cz;
        if (Math.abs(dz) > cb.az) continue;

        const lx = cb.r00 * dx + cb.r01 * dy + cb.r02 * dz;
        if (Math.abs(lx) > cb.hx) continue;
        const ly = cb.r10 * dx + cb.r11 * dy + cb.r12 * dz;
        if (Math.abs(ly) > cb.hy) continue;
        const lz = cb.r20 * dx + cb.r21 * dy + cb.r22 * dz;
        if (Math.abs(lz) > cb.hz) continue;

        matched = cb;
        break;
      }

      if (matched === null) {
        if (outBaseColors) {
          outBaseColors[i3] = baseColors ? baseColors[i3] : 1.0;
          outBaseColors[i3 + 1] = baseColors ? baseColors[i3 + 1] : 1.0;
          outBaseColors[i3 + 2] = baseColors ? baseColors[i3 + 2] : 1.0;
        }
        if (outBoost) outBoost[i] = 0.0;
      } else {
        const [r, g, b] = matched.rgb;
        if (outBaseColors) {
          outBaseColors[i3] = r;
          outBaseColors[i3 + 1] = g;
          outBaseColors[i3 + 2] = b;
        }
        if (matched.selected) {
          if (outBoost) outBoost[i] = 2.0;
          selectedCount++;
        } else {
          if (outBoost) outBoost[i] = 1.0;
          insideCount++;
        }
      }
    }

    return { insideCount, selectedCount };
  }

  // ---- Calibration Parser (exact port of camera_verifier.py) ----

  function invertRigid4x4(t) {
    const r = [
      [t[0][0], t[1][0], t[2][0]],
      [t[0][1], t[1][1], t[2][1]],
      [t[0][2], t[1][2], t[2][2]],
    ];
    const p = [0, 1, 2].map((i) => -(r[i][0] * t[0][3] + r[i][1] * t[1][3] + r[i][2] * t[2][3]));
    return [
      [r[0][0], r[0][1], r[0][2], p[0]],
      [r[1][0], r[1][1], r[1][2], p[1]],
      [r[2][0], r[2][1], r[2][2], p[2]],
      [0.0, 0.0, 0.0, 1.0],
    ];
  }

  function computeMaxRadius2(dist, searchTo = 1e4) {
    const k1 = dist[0] || 0;
    const k2 = dist[1] || 0;
    const k3 = dist[4] || 0;
    const slope = (r2) => 1.0 + 3.0 * k1 * r2 + 5.0 * k2 * (r2 ** 2) + 7.0 * k3 * (r2 ** 3);
    const qa = 21.0 * k3;
    const qb = 10.0 * k2;
    const qc = 3.0 * k1;
    let crit = [];
    if (qa !== 0) {
      const disc = qb * qb - 4.0 * qa * qc;
      if (disc >= 0) {
        crit = [(-qb - Math.sqrt(disc)) / (2.0 * qa), (-qb + Math.sqrt(disc)) / (2.0 * qa)];
      }
    } else if (qb !== 0) {
      crit = [-qc / qb];
    }
    const endsSet = new Set([searchTo]);
    crit.forEach((c) => {
      if (c > 0 && c < searchTo) endsSet.add(c);
    });
    const ends = Array.from(endsSet).sort((a, b) => a - b);
    let lo = 0.0;
    for (const hiOrig of ends) {
      let hi = hiOrig;
      if (slope(hi) <= 1e-12) {
        for (let iter = 0; iter < 100; iter++) {
          const mid = (lo + hi) * 0.5;
          if (slope(mid) > 1e-12) lo = mid;
          else hi = mid;
        }
        return lo;
      }
      lo = hi;
    }
    return null; // Infinity (no cutoff)
  }

  function computeDefaultR2Max(K, size) {
    const w = Math.max(1, Number(size && size[0]) || 1920);
    const h = Math.max(1, Number(size && size[1]) || 1020);
    const fx = Math.max(1.0, Math.abs(Number(K && K[0] && K[0][0]) || 1000));
    const fy = (K && K[1] && Number(K[1][1])) ? Math.max(1.0, Math.abs(Number(K[1][1]))) : fx;
    const cx = (K && K[0] && K[0].length > 2 && Number.isFinite(Number(K[0][2]))) ? Number(K[0][2]) : w * 0.5;
    const cy = (K && K[1] && K[1].length > 2 && Number.isFinite(Number(K[1][2]))) ? Number(K[1][2]) : h * 0.5;
    const dx = Math.max(cx, w - cx) / fx;
    const dy = Math.max(cy, h - cy) / fy;
    return Math.min(9.0, Math.max(1.2, (dx * dx + dy * dy) * 1.25));
  }

  function toMatrix3x3(rawK) {
    if (!Array.isArray(rawK)) return null;
    if (rawK.length >= 3 && Array.isArray(rawK[0])) return rawK;
    if (rawK.length === 9 && typeof rawK[0] === 'number') {
      return [
        [rawK[0], rawK[1], rawK[2]],
        [rawK[3], rawK[4], rawK[5]],
        [rawK[6], rawK[7], rawK[8]],
      ];
    }
    return null;
  }

  function toMatrix4x4(rawT) {
    if (!Array.isArray(rawT)) return null;
    if (rawT.length >= 4 && Array.isArray(rawT[0])) return rawT;
    if (rawT.length === 3 && Array.isArray(rawT[0]) && rawT[0].length >= 4) {
      return [rawT[0].slice(0, 4), rawT[1].slice(0, 4), rawT[2].slice(0, 4), [0, 0, 0, 1]];
    }
    if (rawT.length === 16 && typeof rawT[0] === 'number') {
      return [
        [rawT[0], rawT[1], rawT[2], rawT[3]],
        [rawT[4], rawT[5], rawT[6], rawT[7]],
        [rawT[8], rawT[9], rawT[10], rawT[11]],
        [rawT[12], rawT[13], rawT[14], rawT[15]],
      ];
    }
    if (rawT.length === 12 && typeof rawT[0] === 'number') {
      return [
        [rawT[0], rawT[1], rawT[2], rawT[3]],
        [rawT[4], rawT[5], rawT[6], rawT[7]],
        [rawT[8], rawT[9], rawT[10], rawT[11]],
        [0, 0, 0, 1],
      ];
    }
    return null;
  }

  function quatToRotMat3(q) {
    if (!Array.isArray(q) || q.length < 4) return null;
    let [w, x, y, z] = q.map((v) => Number(v) || 0);
    const n = Math.hypot(w, x, y, z);
    if (!(n > 1e-12)) return null;
    w /= n;
    x /= n;
    y /= n;
    z /= n;
    return [
      [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
      [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
      [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ];
  }

  function mulMat4(a, b) {
    const out = [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        out[r][c] = a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c] + a[r][3] * b[3][c];
      }
    }
    return out;
  }

  function egoPoseToMat4(translation, rotation) {
    if (!Array.isArray(translation) || translation.length < 3) return null;
    const R = quatToRotMat3(rotation);
    if (!R) return null;
    return [
      [R[0][0], R[0][1], R[0][2], Number(translation[0]) || 0],
      [R[1][0], R[1][1], R[1][2], Number(translation[1]) || 0],
      [R[2][0], R[2][1], R[2][2], Number(translation[2]) || 0],
      [0, 0, 0, 1],
    ];
  }

  function normalizeCamerasDict(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const defaultSize = (obj.meta_info && Array.isArray(obj.meta_info.image_size) && obj.meta_info.image_size)
      || (Array.isArray(obj.image_size) && obj.image_size)
      || null;

    if (obj.format === 'cvat-image-meta' || (obj.camera && obj.camera.intrinsic_matrix && (obj.extrinsic_matrix || obj.camera.extrinsic_matrix))) {
      const camObj = obj.camera && typeof obj.camera === 'object' ? obj.camera : {};
      const K = toMatrix3x3(camObj.intrinsic_matrix || obj.intrinsic_matrix || obj.K);
      const rawT = toMatrix4x4(obj.extrinsic_matrix || camObj.extrinsic_matrix || obj.T);
      const rawCamToVelo = !rawT ? toMatrix4x4(obj.cam_to_velo || camObj.cam_to_velo) : null;
      const T = rawT || (rawCamToVelo ? invertRigid4x4(rawCamToVelo) : null);
      if (K && T) {
        const szRaw = (Array.isArray(camObj.image_size) && camObj.image_size.length >= 2 && camObj.image_size)
          || (Array.isArray(obj.image_size) && obj.image_size.length >= 2 && obj.image_size)
          || defaultSize
          || [1920, 1020];
        const size = [Math.max(1, Number(szRaw[0]) || 1920), Math.max(1, Number(szRaw[1]) || 1020)];
        const rawDist = Array.isArray(camObj.distortion_coefficients) ? camObj.distortion_coefficients : (Array.isArray(obj.D) ? obj.D : []);
        const dist = [...rawDist, 0, 0, 0, 0, 0].slice(0, 5).map((v) => Number(v) || 0);
        const distR2 = dist.some((v) => Math.abs(v) > 1e-12) ? computeMaxRadius2(dist) : null;
        const r2max = distR2 !== null ? distR2 : computeDefaultR2Max(K, size);
        const key = String(obj.camera_name || obj.name || camObj.name || 'cam01').toLowerCase();
        return { [key]: { T, K, D: dist, size, r2max } };
      }
    }

    let source = null;
    if (Array.isArray(obj)) {
      source = {};
      obj.forEach((item, idx) => {
        if (!item || typeof item !== 'object') return;
        const rawName = item.channel || item.camera_name || item.name || item.sensor || `sensor_${idx}`;
        source[String(rawName)] = item;
      });
    } else if (Array.isArray(obj.sensors) || Array.isArray(obj.calibrated_sensors)) {
      source = {};
      const list = obj.sensors || obj.calibrated_sensors;
      list.forEach((item, idx) => {
        if (!item || typeof item !== 'object') return;
        const rawName = item.channel || item.camera_name || item.name || item.sensor || `sensor_${idx}`;
        source[String(rawName)] = item;
      });
    } else {
      source = (obj.cameras && typeof obj.cameras === 'object')
        ? obj.cameras
        : ((obj.calib && typeof obj.calib === 'object') ? obj.calib : obj);
    }

    let lidarToEgo = null;
    for (const [sName, sVal] of Object.entries(source)) {
      if (/lidar|velo/i.test(sName) && sVal && typeof sVal === 'object' && Array.isArray(sVal.translation) && Array.isArray(sVal.rotation)) {
        lidarToEgo = egoPoseToMat4(sVal.translation, sVal.rotation);
        if (lidarToEgo) break;
      }
    }

    const out = {};
    for (const [camName, cal] of Object.entries(source)) {
      if (!cal || typeof cal !== 'object') continue;
      if (/lidar|radar|velo/i.test(camName) && !cal.K && !cal.cam_intrinsic && !cal.camera_intrinsic && !cal.intrinsic_matrix) {
        continue;
      }
      const K = toMatrix3x3(cal.K || cal.cam_intrinsic || cal.camera_intrinsic || cal.intrinsic_matrix || (cal.camera && cal.camera.intrinsic_matrix));
      const rawT = toMatrix4x4(cal.T || cal.extrinsic_matrix || (cal.camera && cal.camera.extrinsic_matrix));
      const rawCamToVelo = !rawT ? toMatrix4x4(cal.cam_to_velo) : null;
      let T = rawT || (rawCamToVelo ? invertRigid4x4(rawCamToVelo) : null);
      if (!T && Array.isArray(cal.translation) && Array.isArray(cal.rotation)) {
        const camToEgo = egoPoseToMat4(cal.translation, cal.rotation);
        if (camToEgo) {
          const egoToCam = invertRigid4x4(camToEgo);
          T = lidarToEgo ? mulMat4(egoToCam, lidarToEgo) : egoToCam;
        }
      }
      if (!K || !T) continue;

      const inferredNuscSize = (K[0] && Number(K[0][2]) > 600 && Number(K[0][2]) < 950 && K[1] && Number(K[1][2]) > 350 && Number(K[1][2]) < 550)
        ? [1600, 900]
        : [1920, 1020];
      const szRaw = (Array.isArray(cal.size) && cal.size.length >= 2 && cal.size)
        || (Array.isArray(cal.image_size) && cal.image_size.length >= 2 && cal.image_size)
        || (cal.camera && Array.isArray(cal.camera.image_size) && cal.camera.image_size.length >= 2 && cal.camera.image_size)
        || defaultSize
        || inferredNuscSize;
      const size = [Math.max(1, Number(szRaw[0]) || 1920), Math.max(1, Number(szRaw[1]) || 1020)];
      const rawDist = Array.isArray(cal.D)
        ? cal.D
        : (Array.isArray(cal.distortion)
          ? cal.distortion
          : (cal.camera && Array.isArray(cal.camera.distortion_coefficients) ? cal.camera.distortion_coefficients : []));
      const dist = [...rawDist, 0, 0, 0, 0, 0].slice(0, 5).map((v) => Number(v) || 0);

      let r2max;
      if (cal.r2max === null || Number.isFinite(Number(cal.r2max))) {
        r2max = cal.r2max === null ? null : Number(cal.r2max);
      } else {
        const distR2 = dist.some((v) => Math.abs(v) > 1e-12) ? computeMaxRadius2(dist) : null;
        r2max = distR2 !== null ? distR2 : computeDefaultR2Max(K, size);
      }

      out[String(camName).toLowerCase()] = { T, K, D: dist, size, r2max };
    }
    return Object.keys(out).length ? out : null;
  }

  function parseRawCalibJson(jsonObj) {
    if (!jsonObj || typeof jsonObj !== 'object') return null;
    const single = normalizeCamerasDict(jsonObj);
    if (single) {
      const seq = jsonObj.seq !== undefined ? String(Number(jsonObj.seq)) : null;
      return {
        defaultCameras: single,
        bySeq: seq ? { [seq]: single } : {},
      };
    }
    const seqSource = jsonObj.sequences && typeof jsonObj.sequences === 'object' ? jsonObj.sequences : jsonObj;
    const bySeq = {};
    let defaultCameras = null;
    for (const [k, val] of Object.entries(seqSource)) {
      const m = String(k).match(/(\d+)/);
      if (!m) continue;
      const cams = normalizeCamerasDict(val);
      if (cams) {
        const seqKey = String(Number(m[1]));
        bySeq[seqKey] = cams;
        if (!defaultCameras) defaultCameras = cams;
      }
    }
    if (!defaultCameras && Object.keys(bySeq).length === 0) return null;
    return { defaultCameras, bySeq };
  }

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
      const pushClipped = (x0, y0, x1, y1) => {
        const seg = clipSegment2D(x0, y0, x1, y1, canvasWidth, canvasHeight);
        if (!seg) return;
        const dx = seg[2] - seg[0];
        const dy = seg[3] - seg[1];
        if (dx * dx + dy * dy < 0.25) return;
        clippedSegments.push(seg);
      };

      for (let i = 0; i < segments; i++) {
        const j = (i + 1) % segments;
        const camA = camPts[i];
        const camB = camPts[j];
        if (camA[2] < MIN_DEPTH_M && camB[2] < MIN_DEPTH_M) continue;
        const uvA = uvPts[i];
        const uvB = uvPts[j];
        if (uvA && uvB) {
          pushClipped(uvA[0], uvA[1], uvB[0], uvB[1]);
        } else {
          const pieces = projectEdgePolylines(camA, camB, cam, scaleX, scaleY);
          for (const poly of pieces) {
            for (let k = 1; k < poly.length; k++) {
              pushClipped(poly[k - 1][0], poly[k - 1][1], poly[k][0], poly[k][1]);
            }
          }
        }
      }

      if (!clippedSegments.length) continue;

      const drawPathSegments = () => {
        ctx.beginPath();
        for (let i = 0; i < clippedSegments.length; i++) {
          const seg = clippedSegments[i];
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
      drawPathSegments();

      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      drawPathSegments();
      ctx.restore();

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
          chosenBox = buildBox(rec.candidates[0].x, rec.candidates[0].y, 0);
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

    ctx.save();
    for (const p of prepared) {
      const { item } = p;
      const baseColor = item.isLive ? '#faad14' : (item.color || '#52c41a');
      const isHovered = hoveredClientID !== null && item.clientID !== null && item.clientID === hoveredClientID;
      const highlight = item.isActive || item.isLive || isHovered;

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

  function buildCameraGroundZones(camsByKey, activeCamKey = null) {
    const empty = { sectors: [], byCamKey: {}, boundaryAnglesRad: [], activeCamKey: null };
    if (!camsByKey || typeof camsByKey !== 'object') return empty;
    const normActive = activeCamKey ? String(activeCamKey).trim().toLowerCase() : null;

    const rawEntries = [];
    let idx = 0;
    for (const [rawKey, cam] of Object.entries(camsByKey)) {
      if (!cam || !cam.T || !cam.T[2] || !cam.K || !cam.K[0]) continue;
      const camKey = String(rawKey || '').trim().toLowerCase();
      if (!camKey) continue;
      const fxW = Number(cam.T[2][0]) || 0;
      const fyW = Number(cam.T[2][1]) || 0;
      const horizLen = Math.hypot(fxW, fyW);
      if (horizLen < 1e-4) continue; // pure vertical nadir/zenith camera
      const azRad = Math.atan2(fyW, fxW);
      const w = Math.max(1, (cam.size && cam.size[0]) || 1920);
      const fx = Math.max(1, Number(cam.K[0][0]) || w * 0.5);
      const cx = Number(cam.K[0][2]);
      const cxSafe = Number.isFinite(cx) ? Math.max(1, Math.min(w - 1, cx)) : w * 0.5;
      const halfLeft = Math.atan2(cxSafe, fx);
      const halfRight = Math.atan2(w - cxSafe, fx);
      const halfFovRad = Math.max(0.18, Math.min(1.38, (halfLeft + halfRight) * 0.5));
      const colorInfo = getCameraZoneColor(camKey, idx);
      rawEntries.push({
        camKey,
        shortLabel: formatCameraZoneShortLabel(camKey),
        azRad,
        azDeg: (azRad * 180) / Math.PI,
        cosAz: fxW / horizLen,
        sinAz: fyW / horizLen,
        halfFovRad,
        fovDeg: Math.round((halfFovRad * 2 * 180) / Math.PI),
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
        boundaryAnglesRad.push(wrapAnglePi(cur.azRad + diff * 0.5));
      }
    }

    return {
      sectors,
      byCamKey,
      boundaryAnglesRad,
      activeCamKey: normActive,
    };
  }

  function classifyPointCameraZone(x, y, zoneData) {
    if (!zoneData || !Array.isArray(zoneData.sectors) || !zoneData.sectors.length) return null;
    const r = Math.hypot(x, y);
    if (r < 1e-4) return null;
    const nx = x / r;
    const ny = y / r;
    let best = null;
    let bestDot = -2;
    let secondDot = -2;
    for (const s of zoneData.sectors) {
      const d = nx * s.cosAz + ny * s.sinAz;
      if (d > bestDot) {
        secondDot = bestDot;
        bestDot = d;
        best = s;
      } else if (d > secondDot) {
        secondDot = d;
      }
    }
    if (!best) return null;
    const bestAng = Math.acos(Math.max(-1, Math.min(1, bestDot)));
    const secondAng = zoneData.sectors.length >= 2
      ? Math.acos(Math.max(-1, Math.min(1, secondDot)))
      : Math.PI;
    return {
      sector: best,
      angRad: bestAng,
      distToBoundaryM: (secondAng - bestAng) * 0.5 * r,
      inFov: bestAng <= best.halfFovRad,
    };
  }

  // ---- Local Box Nudge / 180 Flip Math ----

  function rotateLocalDeltaXYZ(rx, ry, rz, lx, ly, lz) {
    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    return [
      R[0][0] * lx + R[0][1] * ly + R[0][2] * lz,
      R[1][0] * lx + R[1][1] * ly + R[1][2] * lz,
      R[2][0] * lx + R[2][1] * ly + R[2][2] * lz,
    ];
  }

  function flipYaw180(yaw) {
    const raw = (Number(yaw) || 0) + Math.PI;
    return ((raw % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  }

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

    const targetGroundZ = opts.avoidSink === false
      ? centerGz
      : Math.max(centerGz, maxSampleGz + clearance);
    return { targetGroundZ, centerGz, minCornerGz, maxCornerGz };
  }

  function computeGroundSnappedPointsOnSurface(cuboidPoints, surface, fallbackGroundZ = -1.73, zOffset = 0, opts = {}) {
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

  function computePriorSizedBox(cuboidPoints, labelName, options = {}) {
    const key = resolveClassKey(labelName);
    if (!key || !CLASS_SIZE_PRIORS[key] || !cuboidPoints || cuboidPoints.length < 9) {
      return { changed: false, classKey: key, points: cuboidPoints };
    }
    const [pL, pW, pH] = CLASS_SIZE_PRIORS[key];
    const next = [...cuboidPoints];
    next[6] = pL;
    next[7] = pW;
    next[8] = pH;
    const finalPts = options.snapGround && Number.isFinite(options.groundZ)
      ? computeGroundSnappedPoints(next, options.groundZ)
      : next;
    return { changed: true, classKey: key, points: finalPts };
  }

  function getBevFootprintPoly(pts) {
    const [cx, cy, , rx, ry, rz, l, w] = pts;
    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const hl = Math.abs(l) * 0.5;
    const hw = Math.abs(w) * 0.5;
    return [
      [cx - R[0][0] * hl - R[0][1] * hw, cy - R[1][0] * hl - R[1][1] * hw],
      [cx + R[0][0] * hl - R[0][1] * hw, cy + R[1][0] * hl - R[1][1] * hw],
      [cx + R[0][0] * hl + R[0][1] * hw, cy + R[1][0] * hl + R[1][1] * hw],
      [cx - R[0][0] * hl + R[0][1] * hw, cy - R[1][0] * hl + R[1][1] * hw],
    ];
  }

  function polyArea(poly) {
    if (!poly || poly.length < 3) return 0;
    let sum = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      sum += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(sum) * 0.5;
  }

  function bevRotatedOverlap(ptsA, ptsB) {
    if (!ptsA || !ptsB || ptsA.length < 9 || ptsB.length < 9) return { iou: 0, contain: 0 };
    const dist = Math.hypot((ptsA[0] || 0) - (ptsB[0] || 0), (ptsA[1] || 0) - (ptsB[1] || 0));
    const maxReach = (Math.hypot(ptsA[6], ptsA[7]) + Math.hypot(ptsB[6], ptsB[7])) * 0.5;
    if (dist > maxReach) return { iou: 0, contain: 0 };

    const ensureCCW = (p) => {
      let s = 0;
      for (let i = 0; i < p.length; i++) {
        const a = p[i];
        const b = p[(i + 1) % p.length];
        s += a[0] * b[1] - b[0] * a[1];
      }
      return s < 0 ? p.slice().reverse() : p;
    };

    let subject = ensureCCW(getBevFootprintPoly(ptsA));
    const clip = ensureCCW(getBevFootprintPoly(ptsB));
    const areaA = polyArea(subject);
    const areaB = polyArea(clip);
    if (areaA <= 1e-6 || areaB <= 1e-6) return { iou: 0, contain: 0 };

    for (let i = 0; i < clip.length; i++) {
      const cp1 = clip[i];
      const cp2 = clip[(i + 1) % clip.length];
      const inside = (pt) => (cp2[0] - cp1[0]) * (pt[1] - cp1[1]) - (cp2[1] - cp1[1]) * (pt[0] - cp1[0]) >= -1e-9;
      const intersect = (s, e) => {
        const dc = [cp1[0] - cp2[0], cp1[1] - cp2[1]];
        const dp = [s[0] - e[0], s[1] - e[1]];
        const n1 = cp1[0] * cp2[1] - cp1[1] * cp2[0];
        const n2 = s[0] * e[1] - s[1] * e[0];
        const den = dc[0] * dp[1] - dc[1] * dp[0];
        if (Math.abs(den) < 1e-12) return e;
        return [(n1 * dp[0] - n2 * dc[0]) / den, (n1 * dp[1] - n2 * dc[1]) / den];
      };
      const input = subject;
      subject = [];
      if (!input.length) break;
      let sPt = input[input.length - 1];
      for (const ePt of input) {
        if (inside(ePt)) {
          if (!inside(sPt)) subject.push(intersect(sPt, ePt));
          subject.push(ePt);
        } else if (inside(sPt)) {
          subject.push(intersect(sPt, ePt));
        }
        sPt = ePt;
      }
    }

    const inter = polyArea(subject);
    const union = areaA + areaB - inter;
    const minArea = Math.min(areaA, areaB);
    return {
      iou: union > 1e-6 ? inter / union : 0,
      contain: minArea > 1e-6 ? inter / minArea : 0,
    };
  }

  function bevRotatedIoU(ptsA, ptsB) {
    return bevRotatedOverlap(ptsA, ptsB).iou;
  }

  function scanFrameQualityIssues(cuboids, positions, fallbackGroundZ = -1.73, warnOutM = 50, opts = {}) {
    const issues = [];
    const list = (cuboids || []).filter((c) => c && c.points && c.points.length >= 9);
    const warnDist = Number(warnOutM) > 0 ? Number(warnOutM) : 50;
    const zOff = Number(opts && opts.groundZOffset) || 0;
    const surf = positions && positions.length >= 60 ? getCachedGroundSurface(positions) : null;

    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const p = c.points;
      const dist = Math.hypot(p[0] || 0, p[1] || 0);
      const bottomZ = (p[2] || 0) - Math.abs(p[8] || 0) * 0.5;
      const pen = computeCuboidGroundPenetration(p, surf, fallbackGroundZ, zOff, 0.03);
      const surfInfo = computeCuboidSurfaceGroundZ(p, surf, fallbackGroundZ, zOff, { avoidSink: false });
      const localGz = surfInfo.centerGz;

      if (warnDist > 0 && dist > warnDist) {
        issues.push({
          clientID: c.clientID,
          label: c.label || 'Object',
          tag: `OUT>${warnDist}m`,
          severity: 3,
          detail: `Cách ego ${dist.toFixed(1)}m`,
        });
      }

      if (positions && positions.length >= 3) {
        const insideNonGround = collectBoxLocalPoints(positions, p, 0.0, 0.0, localGz + 0.14);
        if ((dist <= warnDist && insideNonGround.length < 3) || (dist > warnDist && insideNonGround.length === 0)) {
          issues.push({
            clientID: c.clientID,
            label: c.label || 'Object',
            tag: 'EMPTY',
            severity: 4,
            detail: `Chỉ ${insideNonGround.length} điểm LiDAR`,
          });
        }
      }

      const zErr = bottomZ - localGz;
      if (pen.isSunken && pen.maxSunkM >= 0.08) {
        issues.push({
          clientID: c.clientID,
          label: c.label || 'Object',
          tag: 'SUNK',
          severity: 2,
          detail: `Lún đất -${Math.round(pen.maxSunkM * 100)}cm`,
        });
      } else if (zErr > 0.22) {
        issues.push({
          clientID: c.clientID,
          label: c.label || 'Object',
          tag: 'FLOAT',
          severity: 2,
          detail: `Bay cao +${zErr.toFixed(2)}m`,
        });
      }

      const cKey = resolveClassKey(c.label);
      if (cKey && CLASS_SIZE_BOUNDS[cKey]) {
        const b = CLASS_SIZE_BOUNDS[cKey];
        const l = Math.abs(p[6]);
        const w = Math.abs(p[7]);
        const h = Math.abs(p[8]);
        if (l < b.minL || l > b.maxL || w < b.minW || w > b.maxW || h < b.minH || h > b.maxH) {
          issues.push({
            clientID: c.clientID,
            label: c.label || 'Object',
            tag: 'SIZE?',
            severity: 2,
            detail: `${l.toFixed(2)}×${w.toFixed(2)}×${h.toFixed(2)}m bất thường`,
          });
        }
      }

      for (let j = i + 1; j < list.length; j++) {
        const o = list[j];
        const zOverlap =
          Math.abs((p[2] || 0) - (o.points[2] || 0)) < (Math.abs(p[8]) + Math.abs(o.points[8])) * 0.45;
        if (!zOverlap) continue;
        const { iou, contain } = bevRotatedOverlap(p, o.points);
        if (iou > 0.25 || contain > 0.45) {
          issues.push({
            clientID: c.clientID,
            label: c.label || 'Object',
            tag: 'OVERLAP',
            severity: 3,
            detail: `Chồng #${o.clientID} (IoU ${(Math.max(iou, contain) * 100).toFixed(0)}%)`,
          });
        }
      }
    }

    issues.sort((a, b) => b.severity - a.severity || (a.clientID ?? 0) - (b.clientID ?? 0));
    return issues;
  }

  function computeTrackSizeSyncedPoints(origPoints, targetDims, opts = {}) {
    if (!Array.isArray(origPoints) || origPoints.length < 9 || !Array.isArray(targetDims) || targetDims.length < 3) {
      return { points: origPoints ? [...origPoints] : [], changed: false };
    }
    const tL = Math.abs(Number(targetDims[0]));
    const tW = Math.abs(Number(targetDims[1]));
    const tH = Math.abs(Number(targetDims[2]));
    if (!Number.isFinite(tL) || !Number.isFinite(tW) || !Number.isFinite(tH) || tL <= 0.05 || tW <= 0.05 || tH <= 0.05) {
      return { points: [...origPoints], changed: false };
    }
    const eps = Number.isFinite(Number(opts.epsilon)) ? Number(opts.epsilon) : 1e-4;
    const oldL = Math.abs(Number(origPoints[6]) || 0);
    const oldW = Math.abs(Number(origPoints[7]) || 0);
    const oldH = Math.abs(Number(origPoints[8]) || 0);
    if (Math.abs(oldL - tL) <= eps && Math.abs(oldW - tW) <= eps && Math.abs(oldH - tH) <= eps) {
      return { points: [...origPoints], changed: false };
    }
    const next = [...origPoints];
    next[6] = tL;
    next[7] = tW;
    next[8] = tH;
    if (opts.preserveBottom !== false) {
      next[2] = (Number(origPoints[2]) || 0) + (tH - oldH) * 0.5;
    }
    return { points: next, changed: true };
  }

  function parseTrackSyncInput(rawText) {
    const txt = String(rawText || '').trim();
    if (!txt) return null;
    const nums = txt.replace(/^#/, '').match(/\d+(?:[.,]\d+)?/g);
    if (!nums || !nums.length) return null;
    const clientID = Number(nums[0].replace(',', '.'));
    if (!Number.isInteger(clientID) || clientID < 0) return null;
    if (nums.length >= 4) {
      const dims = nums.slice(1, 4).map((s) => Number(s.replace(',', '.')));
      if (dims.every((v) => Number.isFinite(v) && v > 0.05 && v <= 50)) {
        return { clientID, customDims: dims };
      }
      return null;
    }
    if (nums.length === 1) {
      return { clientID, customDims: null };
    }
    return null;
  }

  function classifyHostAppearanceLabels(labelTexts) {
    const joined = (labelTexts || []).map((t) => String(t || '').trim()).filter(Boolean);
    return {
      hasSelectedOnly: joined.some((t) => /project selected cuboid/i.test(t)),
      hasDistance: joined.some((t) => /show distance to ego/i.test(t)),
      hasRangeRings: joined.some((t) => /show range rings/i.test(t)),
      hasKeyboardNudge: joined.some((t) => /keyboard move\s*\/\s*rotate/i.test(t)),
    };
  }

  const api = {
    RING_COLORS,
    DEFAULT_SETTINGS,
    BOX_EDGES,
    POINT_SHAPE_CODES,
    CLASS_SIZE_PRIORS,
    CLASS_SIZE_BOUNDS,
    parseRadiiString,
    parseHexColorRgb,
    sanitizeSettings,
    buildGroundSurfaceModel,
    getCachedGroundSurface,
    sampleGroundSurfaceZ,
    sampleGroundMeshZ,
    buildGroundSurfaceMeshData,
    computeCuboidGroundPenetration,
    estimateGroundZ,
    applyMat4Point,
    projectWorldToScreen,
    clipSegmentNearPlane,
    normalizeBaseColors,
    boostHighlightColor,
    eulerXYZMatrix,
    computeCuboidPointHighlights,
    computePointBrightnessTiers,
    computeSinglePassPointHighlights,
    invertRigid4x4,
    computeMaxRadius2,
    computeDefaultR2Max,
    normalizeCamerasDict,
    parseRawCalibJson,
    extractCameraKey,
    NUSCENES_6CAM_PRESET,
    isNuscenes6CamRig,
    inferAuto360CameraSpec,
    inferAuto360AzimuthDeg,
    buildAuto360CameraCalib,
    worldToCamPoint,
    projectCamPoint,
    projectEdgePolylines,
    clipSegment2D,
    drawProjectedRangeRingsOnCanvas,
    drawProjectedCuboidsOnCanvas,
    hitTestProjectedBoxes,
    rankCamerasForCuboid,
    CAMERA_ZONE_PALETTE,
    getCameraZoneColor,
    formatCameraZoneShortLabel,
    buildCameraGroundZones,
    classifyPointCameraZone,
    rotateLocalDeltaXYZ,
    flipYaw180,
    normalizeYawDeg,
    rotateCuboidYawByDeg,
    computeSpawnOrientedPoints,
    computeCameraRayFromNdc,
    intersectCameraRayWithGroundSurface,
    computeSpawnGroundedPoints,
    heightToRgb01,
    groundDepthToRgb01,
    groundRangeToRgb01,
    computeHeightColors,
    estimateLocalGroundZForCuboid,
    computeGroundSnappedPoints,
    computeGroundSlopeTiltForCuboid,
    computeCuboidSurfaceGroundZ,
    computeGroundSnappedPointsOnSurface,
    computeOrthoAxisHandles,
    computeAxisConstrainedTranslation,
    resolveClassKey,
    computeEffectiveCuboidBrightness,
    applyBrightnessToHex,
    computeTightFitBox,
    computeLShapeYaw,
    computeLShapeCornerSnap,
    computePriorSizedBox,
    computeTrackSizeSyncedPoints,
    parseTrackSyncInput,
    bevRotatedIoU,
    scanFrameQualityIssues,
    classifyHostAppearanceLabels,
  };

  root.__CVAT3DPRO_MATH__ = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
