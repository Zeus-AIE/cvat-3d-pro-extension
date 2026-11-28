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

