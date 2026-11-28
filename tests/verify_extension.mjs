import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const EXT_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const M = require(path.join(EXT_DIR, 'page', 'shared_math.js'));

const results = [];
const pendingTests = [];
function runTest(name, fn) {
  const p = Promise.resolve()
    .then(() => fn())
    .then(() => {
      results.push({ name, passed: true });
    })
    .catch((err) => {
      results.push({ name, passed: false, error: String(err && err.stack ? err.stack : err) });
    });
  pendingTests.push(p);
}

runTest('manifest_and_syntax_check', () => {
  const manifestPath = path.join(EXT_DIR, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  const filesToCheck = new Set([
    manifest.background.service_worker,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    manifest.action.default_popup,
  ]);
  for (const cs of manifest.content_scripts) {
    (cs.js || []).forEach((f) => filesToCheck.add(f));
    (cs.css || []).forEach((f) => filesToCheck.add(f));
  }
  for (const rel of filesToCheck) {
    const full = path.join(EXT_DIR, rel);
    assert.ok(fs.existsSync(full), `Missing manifest asset: ${rel}`);
    if (rel.endsWith('.js')) {
      execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
    }
  }
  execFileSync(process.execPath, ['--check', path.join(EXT_DIR, 'popup.js')], { stdio: 'pipe' });
});

runTest('settings_sanitization_and_v2_fields', () => {
  assert.deepEqual(M.parseRadiiString('50, 10, 20; 10, abc, -5'), [10, 20, 50]);
  const s = M.sanitizeSettings({
    pointSizeMultiplier: 99,
    cuboidBrightness: 5.0,
    cuboidStyle: 'neon',
    rangeRingGroundZOffset: -12,
    rangeRingRadii: [30, 10],
  });
  assert.equal(s.pointSizeMultiplier, 8);
  assert.equal(s.cuboidBrightness, 2.2);
  assert.equal(s.cuboidStyle, 'neon');
  assert.equal(s.rangeRingGroundZOffset, -5);
  assert.deepEqual(s.rangeRingRadii, [10, 30]);
  const fallback = M.sanitizeSettings({ cuboidStyle: 'invalid_style', cuboidBrightness: 0.1 });
  assert.equal(fallback.cuboidStyle, 'box');
  assert.equal(fallback.cuboidBrightness, 0.4);
});

runTest('brightness_multiplier_color_math', () => {
  const dim = M.applyBrightnessToHex('#64c832', 0.5);
  const norm = M.applyBrightnessToHex('#64c832', 1.0);
  const bright = M.applyBrightnessToHex('#64c832', 1.8);
  assert.equal(norm, 0x64c832);
  assert.ok(((dim >> 8) & 255) < ((norm >> 8) & 255), 'Dim green must decrease');
  assert.ok(((bright >> 16) & 255) > ((norm >> 16) & 255), 'Bright red must increase');
  assert.equal(M.applyBrightnessToHex(0xffffff, 2.2), 0xffffff, 'Must clamp cleanly at 255');
});

runTest('ground_z_and_projection_clipping', () => {
  const pts = new Float32Array(3 * 300);
  for (let i = 0; i < 300; i++) {
    pts[i * 3 + 0] = 5 + (i % 15);
    pts[i * 3 + 1] = -8 + (i % 10);
    pts[i * 3 + 2] = -1.72 + (i % 7) * 0.01;
  }
  const gz = M.estimateGroundZ(pts);
  assert.ok(gz >= -1.75 && gz <= -1.66, `Unexpected groundZ=${gz}`);

  const viewId = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const projSimple = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0];
  const scrCenter = M.projectWorldToScreen(viewId, projSimple, 1000, 800, 0, 0, -10);
  assert.ok(scrCenter !== null);
  assert.ok(Math.abs(scrCenter[0] - 500) < 1e-4 && Math.abs(scrCenter[1] - 400) < 1e-4);
  assert.equal(M.projectWorldToScreen(viewId, projSimple, 1000, 800, 0, 0, 5), null);
  const clipped = M.clipSegmentNearPlane(viewId, projSimple, 1000, 800, [0, 0, 5], [0, 0, -10], 0.1);
  assert.ok(clipped !== null && clipped.length === 4);
});

runTest('obb_point_highlights', () => {
  const cloudPos = new Float32Array([10, -2, -1, 25, 4, -1, -30, -30, 0]);
  const baseCol = new Float32Array(cloudPos.length).fill(0.5);
  const outCol = new Float32Array(cloudPos.length);
  const hl = M.computeCuboidPointHighlights(cloudPos, baseCol, outCol, [
    { cx: 10, cy: -2, cz: -1, rx: 0, ry: 0, rz: 0, sx: 4, sy: 2, sz: 2, color: '#ff0000', selected: false },
    { cx: 25, cy: 4, cz: -1, rx: 0, ry: 0, rz: 0, sx: 4, sy: 2, sz: 2, color: '#00ff00', selected: true },
  ]);
  assert.equal(hl.insidePositions.length, 3);
  assert.equal(hl.selectedPositions.length, 3);
  assert.equal(outCol[6], 0.5);
});

runTest('height_colormap_and_smart_ground_snap', () => {
  const [dx, dy, dz] = M.rotateLocalDeltaXYZ(0, 0, Math.PI / 2, 1.0, 0, 0);
  assert.ok(Math.abs(dx) < 1e-6 && Math.abs(dy - 1.0) < 1e-6 && Math.abs(dz) < 1e-6);
  assert.ok(Math.abs(M.flipYaw180(Math.PI * 1.5) - Math.PI * 0.5) < 1e-6);

  const hColors = M.computeHeightColors(new Float32Array([0, 0, -1.7, 0, -10, -0.5, 0, -10, 1.5]), -1.7);
  assert.equal(hColors.length, 9);
  assert.ok(hColors[2] > hColors[0], 'Road point must be blue-dominant');
  assert.ok(hColors[6] > hColors[7], 'High point must be warm red/magenta');

  const slopePts = [];
  for (let i = 0; i < 60; i++) {
    const angle = (i / 60) * Math.PI * 2;
    const rx = Math.cos(angle) * 2.5;
    const ry = -20 + Math.sin(angle) * 3.5;
    const rz = -1.70 + 0.04 * (-ry);
    slopePts.push(rx, ry, rz);
  }
  const floatingCar = [0, -20, 0.40, 0, 0, Math.PI * 1.5, 4.4, 1.9, 1.5];
  const estLocalGz = M.estimateLocalGroundZForCuboid(new Float32Array(slopePts), floatingCar, -1.70);
  assert.ok(Math.abs(estLocalGz - (-0.90)) < 0.08, `Expected local sloped road ~ -0.90, got ${estLocalGz}`);
  const snappedCar = M.computeGroundSnappedPoints(floatingCar, estLocalGz);
  assert.ok(Math.abs((snappedCar[2] - snappedCar[8] * 0.5) - estLocalGz) < 1e-6);
});

runTest('auto_tight_fit_with_occlusion_anchor', () => {
  // Synthetic road around z = -1.70 plus a partially scanned Pedestrian at (10, 0, -0.85)
  const pts = [];
  for (let gx = 6; gx <= 14; gx += 0.5) {
    for (let gy = -4; gy <= 4; gy += 0.5) {
      pts.push(gx, gy, -1.70);
    }
  }
  // Pedestrian vertical cluster covering x in [9.7, 10.3], y in [-0.3, 0.3], z in [-1.52, 0.0]
  for (let z = -1.52; z <= 0.01; z += 0.1) {
    for (const px of [9.7, 10.0, 10.3]) {
      for (const py of [-0.3, 0.0, 0.3]) {
        pts.push(px, py, z);
      }
    }
  }
  const oversizedBox = [10.4, 0.2, -0.4, 0, 0, 0, 1.4, 1.3, 2.2];
  const fitRes = M.computeTightFitBox(new Float32Array(pts), oversizedBox, {
    labelName: 'Pedestrian',
    fallbackGroundZ: -1.70,
    autoGround: true,
  });
  assert.equal(fitRes.ok, true);
  assert.ok(Math.abs(fitRes.points[0] - 10.0) < 0.15, `Center X should shrink to ~10.0, got ${fitRes.points[0]}`);
  assert.ok(Math.abs(fitRes.points[1] - 0.0) < 0.15, `Center Y should shrink to ~0.0, got ${fitRes.points[1]}`);
  assert.ok(fitRes.points[6] < 1.0 && fitRes.points[7] < 1.0, 'Dimensions should tighten onto cluster');
  const bottomZ = fitRes.points[2] - fitRes.points[8] * 0.5;
  assert.ok(Math.abs(bottomZ - (-1.70)) < 0.08, `Auto-ground must place bottom near -1.70, got ${bottomZ}`);
});

runTest('l_shape_yaw_alignment_no_flip', () => {
  // Generate an L-shaped car point corner rotated by exact +20 degrees around (15, 0)
  const trueYaw = (20 * Math.PI) / 180;
  const pts = [];
  const c = Math.cos(trueYaw);
  const s = Math.sin(trueYaw);
  const pushLocal = (lx, ly, lz) => {
    pts.push(15 + lx * c - ly * s, 0 + lx * s + ly * c, lz);
  };
  for (let u = -2.1; u <= 2.1; u += 0.25) pushLocal(u, -0.95, -0.9);
  for (let v = -0.95; v <= 0.95; v += 0.25) pushLocal(-2.1, v, -0.9);
  // Add floor points that should be ignored
  for (let x = 11; x <= 19; x += 1) for (let y = -4; y <= 4; y += 1) pts.push(x, y, -1.72);

  const misalignedBox = [15, 0, -0.9, 0, 0, 0, 4.5, 2.0, 1.55];
  const yawRes = M.computeLShapeYaw(new Float32Array(pts), misalignedBox, 35);
  assert.equal(yawRes.ok, true);
  assert.ok(Math.abs(yawRes.yawRad - trueYaw) < (4 * Math.PI) / 180, `Expected ~20 deg (${trueYaw.toFixed(3)}), got ${yawRes.yawRad.toFixed(3)}`);
});

runTest('class_prior_and_bev_iou_and_qa_scanner', () => {
  const carPrior = M.computePriorSizedBox([10, 2, -0.5, 0, 0, 0, 1, 1, 1], 'Car', { snapGround: true, groundZ: -1.7 });
  assert.equal(carPrior.changed, true);
  assert.deepEqual(carPrior.points.slice(6, 9), [4.5, 1.9, 1.55]);
  assert.ok(Math.abs((carPrior.points[2] - carPrior.points[8] * 0.5) - (-1.7)) < 1e-6);

  // BEV IoU: identical boxes -> 1.0, disjoint -> 0
  const b1 = [10, 0, -1, 0, 0, 0.3, 4, 2, 1.5];
  assert.ok(Math.abs(M.bevRotatedIoU(b1, b1) - 1.0) < 1e-5);
  assert.equal(M.bevRotatedIoU(b1, [30, 30, -1, 0, 0, 0, 4, 2, 1.5]), 0);

  // QA scanner catches EMPTY, OUT>50m, FLOAT, SIZE?, OVERLAP
  const groundPts = new Float32Array([-10, -10, -1.7, 10, 10, -1.7, 0, 0, -1.7]);
  const issues = M.scanFrameQualityIssues(
    [
      { clientID: 1, label: 'Car', points: [65, 0, -1.0, 0, 0, 0, 4.5, 1.9, 1.55] }, // OUT>50m + EMPTY
      { clientID: 2, label: 'Pedestrian', points: [8, 0, 0.5, 0, 0, 0, 0.5, 0.5, 3.8] }, // FLOAT + SIZE? + EMPTY
      { clientID: 3, label: 'Car', points: [8, 0, 0.5, 0, 0, 0, 4.4, 1.9, 1.5] }, // OVERLAP with #2 + EMPTY
    ],
    groundPts,
    -1.7,
    50,
  );
  const tags = new Set(issues.map((x) => x.tag));
  assert.ok(tags.has('OUT>50m'));
  assert.ok(tags.has('EMPTY'));
  assert.ok(tags.has('SIZE?'));
  assert.ok(tags.has('OVERLAP'));
});

runTest('host_dedup_classifier', () => {
  const hostAll = M.classifyHostAppearanceLabels([
    'Outlined borders',
    'Project selected cuboid only',
    'Show distance to ego',
    'Show range rings (10/20/30/50 m)',
    'Keyboard move / rotate (front view)',
  ]);
  assert.deepEqual(hostAll, {
    hasSelectedOnly: true,
    hasDistance: true,
    hasRangeRings: true,
    hasKeyboardNudge: true,
  });
});

runTest('differentiated_cuboid_brightness_and_point_highlight_contrast', () => {
  const lum = (hex) => {
    const r = (hex >> 16) & 255;
    const g = (hex >> 8) & 255;
    const b = hex & 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const rgbLum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

  for (const baseBri of [0.5, 1.0, 1.8]) {
    const effOut = M.computeEffectiveCuboidBrightness(baseBri, false, true);
    const effSelNoHl = M.computeEffectiveCuboidBrightness(baseBri, true, false);
    const effSelHl = M.computeEffectiveCuboidBrightness(baseBri, true, true);
    assert.ok(effSelHl > effSelNoHl && effSelNoHl > effOut, `Selected box brightness must exceed unselected at bri=${baseBri}`);

    const hexOut = M.applyBrightnessToHex('#3b82f6', effOut);
    const hexSel = M.applyBrightnessToHex('#3b82f6', effSelHl);
    assert.ok(lum(hexSel) > lum(hexOut), `Selected cuboid color must have higher luminance at bri=${baseBri}`);

    const ptOut = M.boostHighlightColor('#3b82f6', false, baseBri);
    const ptSel = M.boostHighlightColor('#3b82f6', true, baseBri);
    assert.ok(rgbLum(ptSel) > rgbLum(ptOut), `Selected box-point color must exceed unselected at bri=${baseBri}`);
  }

  // Increasing base slider brightness increases luminance for BOTH unselected & selected box points
  assert.ok(
    rgbLum(M.boostHighlightColor('#22c55e', false, 1.8)) > rgbLum(M.boostHighlightColor('#22c55e', false, 0.5)),
    'Unselected box points must scale with cuboidBrightness',
  );
  assert.ok(
    rgbLum(M.boostHighlightColor('#22c55e', true, 1.8)) > rgbLum(M.boostHighlightColor('#22c55e', true, 0.5)),
    'Selected box points must scale with cuboidBrightness',
  );

  // computeCuboidPointHighlights threads brightness into inside/selected point color buffers
  const pos = new Float32Array([10, 0, 0, 20, 0, 0]);
  const base = new Float32Array(6).fill(0.5);
  const out = new Float32Array(6);
  const hl = M.computeCuboidPointHighlights(pos, base, out, [
    { cx: 10, cy: 0, cz: 0, rx: 0, ry: 0, rz: 0, sx: 2, sy: 2, sz: 2, color: '#3b82f6', selected: false },
    { cx: 20, cy: 0, cz: 0, rx: 0, ry: 0, rz: 0, sx: 2, sy: 2, sz: 2, color: '#3b82f6', selected: true },
  ], 1.5);
  assert.ok(rgbLum(Array.from(hl.selectedColors)) > rgbLum(Array.from(hl.insideColors)));
});

runTest('cuboid_fx_zero_flicker_and_shader_stability', () => {
  const lum = (hex) => 0.2126 * ((hex >> 16) & 255) + 0.7152 * ((hex >> 8) & 255) + 0.0722 * (hex & 255);
  const makeColor = (initHex) => {
    let h = initHex;
    return {
      getHex: () => h,
      setHex: (v) => { h = v; },
    };
  };
  const makeBoxStub = (initHex, op) => {
    let matNeedsUpdateCount = 0;
    let edgeNeedsUpdateCount = 0;
    let planeMutated = false;
    const mat = {
      color: makeColor(initHex),
      transparent: true,
      depthWrite: true,
      polygonOffset: false,
      polygonOffsetFactor: 0,
      polygonOffsetUnits: 0,
      depthTest: true,
      opacity: op,
      set needsUpdate(v) { if (v) matNeedsUpdateCount++; },
      get needsUpdate() { return false; },
    };
    const edgeMat = {
      color: makeColor(initHex),
      transparent: true,
      depthWrite: true,
      opacity: 1,
      set needsUpdate(v) { if (v) edgeNeedsUpdateCount++; },
      get needsUpdate() { return false; },
    };
    const helperPlane = {
      material: {
        get opacity() { return 0; },
        set opacity(_) { planeMutated = true; },
        set depthWrite(_) { planeMutated = true; },
      },
    };
    const edgeLines = { isLineSegments: true, material: edgeMat, renderOrder: 1 };
    const mesh = {
      material: mat,
      renderOrder: 1,
      children: [edgeLines, helperPlane],
    };
    return {
      mesh,
      mat,
      edgeMat,
      getMatUpdates: () => matNeedsUpdateCount,
      getEdgeUpdates: () => edgeNeedsUpdateCount,
      isPlaneMutated: () => planeMutated,
    };
  };

  const b1 = makeBoxStub(0x3366cc, 0.4); // unselected
  const b2 = makeBoxStub(0x3366cc, 0.4); // selected (different mesh material per cuboid)
  const settings = { cuboidStyle: 'box', cuboidBrightness: 1.3, highlightBoxPoints: true };
  const sandbox = {
    window: null,
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      getSettings: () => settings,
      getShapesAppearanceConfig: () => ({ opacity: 35, selectedOpacity: 72, colorBy: 'Label', outlined: false, outlineColor: '#ffffff' }),
      resolveCuboidBaseColor: (st) => (st && st.label && st.label.color) || '#3366cc',
      get3DRuntime: () => ({
        activatedStateID: 2,
        states: [
          { clientID: 1, label: { color: '#3366cc' } },
          { clientID: 2, label: { color: '#3366cc' } },
        ],
        canvasInstance: {},
      }),
      findCanvas3DViewsAndObjects: () => ({
        drawnObjects: {
          1: { cuboid: { perspective: b1.mesh, top: { material: b1.mat, children: [] } } },
          2: { cuboid: { perspective: b2.mesh, top: { material: b2.mat, children: [] } } },
        },
      }),
    },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'cuboid_fx.js'), 'utf8'), sandbox);

  // Frame 1: initializes depthWrite/polygonOffset ONCE
  sandbox.__CVAT3DPRO_CUBOIDFX__.syncCuboidFX({});
  assert.equal(b1.getMatUpdates(), 1);
  assert.equal(b2.getMatUpdates(), 1);
  assert.equal(b1.isPlaneMutated(), false, 'Invisible helper plane must never be touched');

  // Respect live CVAT opacity sliders (0.35 unselected vs 0.72 selected)
  assert.ok(Math.abs(b1.mat.opacity - 0.35) < 1e-4);
  assert.ok(Math.abs(b2.mat.opacity - 0.72) < 1e-4);

  // Selected cuboid must be visibly brighter than unselected cuboid
  assert.ok(lum(b2.mat.color.getHex()) > lum(b1.mat.color.getHex()));
  assert.ok(lum(b2.edgeMat.color.getHex()) > lum(b1.edgeMat.color.getHex()));

  // Frame 2 (steady frame) & Frame 3 (brightness slider dragged): ZERO shader recompilations!
  settings.cuboidBrightness = 1.9;
  sandbox.__CVAT3DPRO_CUBOIDFX__.syncCuboidFX({});
  sandbox.__CVAT3DPRO_CUBOIDFX__.syncCuboidFX({});
  assert.equal(b1.getMatUpdates(), 1, 'No shader recompilation on subsequent frames or brightness change');
  assert.equal(b2.getMatUpdates(), 1, 'No shader recompilation on subsequent frames or brightness change');
  assert.equal(b1.getEdgeUpdates(), 1);
  assert.equal(b2.getEdgeUpdates(), 1);
});

runTest('point_brightness_tiers_and_single_pass_highlights', () => {
  // Highlight OFF: equal gain across outside/inside/selected, increasing monotonically with slider
  const offLo = M.computePointBrightnessTiers(0.5, false);
  const offHi = M.computePointBrightnessTiers(2.0, false);
  assert.equal(offLo.outside, offLo.inside);
  assert.equal(offLo.inside, offLo.selected);
  assert.ok(offHi.outside > offLo.outside);

  // Highlight ON: selected > inside > outside at every brightness level, and all 3 scale with slider
  for (const b of [0.5, 1.0, 1.8]) {
    const t = M.computePointBrightnessTiers(b, true);
    assert.ok(t.selected > t.inside && t.inside > t.outside, `Expected selected > inside > outside at bri=${b}`);
  }
  const onLo = M.computePointBrightnessTiers(0.6, true);
  const onHi = M.computePointBrightnessTiers(1.9, true);
  assert.ok(onHi.outside > onLo.outside && onHi.inside > onLo.inside && onHi.selected > onLo.selected);

  // In-place single-pass point classifier writes aPointBoost: 0 (outside), 1 (inside), 2 (selected)
  const pos = new Float32Array([
    10, 0, 0,   // inside unselected box 1
    20, 0, 0,   // inside selected box 2
    -40, -40, 0, // outside all boxes
  ]);
  const baseCol = new Float32Array([0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.4, 0.5, 0.6]);
  const outCol = new Float32Array(9);
  const outBoost = new Float32Array(3);
  const res = M.computeSinglePassPointHighlights(pos, baseCol, outCol, outBoost, [
    { cx: 10, cy: 0, cz: 0, rx: 0, ry: 0, rz: 0, sx: 2, sy: 2, sz: 2, color: '#22c55e', selected: false },
    { cx: 20, cy: 0, cz: 0, rx: 0, ry: 0, rz: 0, sx: 2, sy: 2, sz: 2, color: '#3b82f6', selected: true },
  ]);
  assert.equal(res.insideCount, 1);
  assert.equal(res.selectedCount, 1);
  assert.deepEqual(Array.from(outBoost), [1, 2, 0]);
  assert.ok(Math.abs(outCol[6] - 0.4) < 1e-6, 'Outside point preserves base color');
});

runTest('ui_redesign_dock_clean_front_header_and_single_pass_gpu_fx', () => {
  // 1. CSS rules guard Appearance scroll, dock non-overlap/wrap, & reduce-motion
  const css = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_styles.css'), 'utf8');
  assert.ok(css.includes('.cvat-objects-appearance-collapse .ant-collapse-content-box'));
  assert.ok(css.includes('overflow-y: auto'));
  assert.ok(css.includes('.cvat3dpro-dock'));
  assert.ok(/\.cvat3dpro-dock\s*\{[\s\S]*?top:\s*40px;/.test(css), 'Dock clears top host toolbar');
  assert.ok(/\.cvat3dpro-dock\s*\{[\s\S]*?flex-wrap:\s*wrap;/.test(css), 'Dock wraps cleanly on narrow widths');
  assert.ok(/\.cvat3dpro-dock\s*\{[\s\S]*?max-width:\s*calc\(100%\s*-\s*16px\);/.test(css), 'Dock stays inside viewport');
  assert.ok(/\.cvat3dpro-dock\s*\{[\s\S]*?overflow:\s*hidden;/.test(css), 'Dock never spills buttons outside pill');
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));

  // 1b. ui_panel.js clears .cvat-grid-layout-common-setups and anchors toast dynamically below dock
  const dockPanelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  assert.ok(dockPanelSrc.includes('.cvat-grid-layout-common-setups'), 'Checks host top-center toolbar rect');
  assert.ok(dockPanelSrc.includes('toastEl.style.top ='), 'Anchors toast dynamically below dock');

  // 2. keyboard_nudge.js keeps Front header uncrowded
  const nudgeSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'keyboard_nudge.js'), 'utf8');
  assert.ok(!nudgeSrc.includes('header.appendChild(wrap)'));

  // 3. point_cloud_fx.js single-pass GPU contract: removes stale coplanar overlays, isolates shared mats, ZERO flicker/VBO thrash
  class MockAttr {
    constructor(a, itemSize = 3) {
      this.array = a;
      this.itemSize = itemSize;
      this.count = Math.floor(a.length / itemSize);
      this.uploads = 0;
    }
    set needsUpdate(v) { if (v) this.uploads++; }
    get needsUpdate() { return false; }
  }
  class MockGeo {
    constructor(uuid, pos, col) {
      this.uuid = uuid || 'geo_clone';
      this._attrs = { position: pos, color: col };
    }
    getAttribute(k) { return this._attrs[k]; }
    setAttribute(k, v) { this._attrs[k] = v; }
    computeBoundingSphere() {}
  }
  const makeMat = (initSize) => {
    let compiles = 0;
    const mat = {
      size: initSize,
      vertexColors: true,
      color: { getHex: () => 0xffffff, setHex: () => {} },
      onBeforeCompile: null,
      customProgramCacheKey: null,
      set needsUpdate(v) { if (v) compiles++; },
      get needsUpdate() { return false; },
      getCompiles: () => compiles,
      clone: () => makeMat(mat.size),
    };
    return mat;
  };

  const pos1 = new MockAttr(new Float32Array([10, 0, 0, -30, -30, 0]), 3);
  const col1 = new MockAttr(new Float32Array([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]), 3);
  const sharedGeo = new MockGeo('shared_frame_0', pos1, col1);
  // Mirror cvat.edufun.ai: perspective owns matA (0.05), top owns matB (0.5),
  // AND plugin_1's 300ms interval expects mat.size to stay 0.05 / 0.5 and geo.attributes.color untouched!
  const perspMat = makeMat(0.05);
  const topMat = makeMat(0.5);

  const perspCloud = { isPoints: true, name: 'baseCloud', geometry: sharedGeo, material: perspMat };
  const topCloud = { isPoints: true, name: 'baseCloud', geometry: sharedGeo, material: topMat };
  const staleOverlay = { isPoints: true, name: 'cvat3dpro_hl_inside' };

  const makeScene = (children) => ({
    isScene: true,
    children: [...children],
    add(x) { this.children.push(x); },
    remove(x) { this.children = this.children.filter((c) => c !== x); },
  });
  const views = {
    perspective: { scene: makeScene([perspCloud, staleOverlay]), camera: { isCamera: true } },
    top: { scene: makeScene([topCloud]), camera: { isCamera: true } },
  };
  const liveSettings = {
    pointSizeMultiplier: 4.5,
    pointBrightness: 0.7,
    pointShape: 'square',
    pointColorMode: 'height',
    highlightBoxPoints: true,
    rangeRingGroundZOffset: 0,
  };
  const pfxSandbox = {
    window: null,
    addEventListener: () => {},
    document: { createElement: () => ({ width: 64, height: 64, getContext: () => null }) },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      getSettings: () => liveSettings,
      get3DRuntime: () => ({ job: { id: 1 }, frameNumber: 0, canvasInstance: {} }),
      findCanvas3DViewsAndObjects: () => ({ views }),
      findPointsObjectsInScene: (sc) => sc.children.filter((x) => x.isPoints && x.name === 'baseCloud'),
      getCuboidsWithLiveTransforms: () => [
        { clientID: 1, color: '#3b82f6', isActive: true, isLive: false, points: [10, 0, 0, 0, 0, 0, 2, 2, 2] },
      ],
    },
  };
  pfxSandbox.window = pfxSandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'point_cloud_fx.js'), 'utf8'), pfxSandbox);

  // Pass 1: initializes shader patch ONCE, strips stale overlay, keeps host mat.size & geo.attributes.color untouched!
  pfxSandbox.__CVAT3DPRO_POINTFX__.syncPointCloudFX({}, false);
  assert.ok(!views.perspective.scene.children.some((c) => c.name === 'cvat3dpro_hl_inside'), 'Stale coplanar overlay must be removed');
  assert.equal(perspCloud.material, perspMat, 'Perspective owns its material cleanly');
  assert.equal(topCloud.material, topMat, 'Ortho keeps its separate host material without redundant clone');
  assert.equal(perspMat.size, 0.05, 'Host mat.size must NEVER be mutated (prevents plugin_1 300ms strobe)');
  assert.equal(topMat.size, 0.5, 'Ortho host mat.size must NEVER be mutated');
  assert.equal(col1.uploads, 0, 'Host geo.attributes.color must NEVER be mutated');
  assert.equal(perspMat.getCompiles(), 1, 'Shader must compile ONCE');

  // Verify GLSL onBeforeCompile shader patching against cvat.edufun.ai Three.js anchors
  const makeMockShader = () => ({
    uniforms: {},
    vertexShader: '#include <common>\nvoid main() {\ngl_PointSize = size;\n#include <fog_vertex>\n}',
    fragmentShader: '#include <common>\nvoid main() {\n#include <map_particle_fragment>\n#include <color_fragment>\n}',
  });
  const perspShader = makeMockShader();
  const topShader = makeMockShader();
  perspMat.onBeforeCompile(perspShader);
  topMat.onBeforeCompile(topShader);
  assert.ok(perspShader.vertexShader.includes('attribute vec3 aC3pColor'));
  assert.ok(perspShader.vertexShader.includes('gl_PointSize *= uPointSizeMul'));
  assert.ok(perspShader.fragmentShader.includes('diffuseColor.rgb = vC3pColor'));
  assert.ok(perspShader.fragmentShader.includes('gl_PointCoord'));
  assert.ok(Math.abs(perspShader.uniforms.uPointSizeMul.value - 4.5) < 1e-5);
  assert.ok(Math.abs(topShader.uniforms.uPointSizeMul.value - (1 + (4.5 - 1) * 0.35)) < 1e-5);

  const customColorAttr = sharedGeo.getAttribute('aC3pColor');
  const boostAttr = sharedGeo.getAttribute('aPointBoost');
  assert.ok(customColorAttr && customColorAttr.count === 2);
  assert.ok(boostAttr && boostAttr.count === 2);
  const customUploadsAfterInit = customColorAttr.uploads;
  const boostUploadsAfterInit = boostAttr.uploads;

  // Pass 2..5: Simulate host plugin_1 300ms check + slider drags -> ZERO recompiles, ZERO buffer uploads, ZERO mat.size conflict!
  for (let i = 0; i < 4; i++) {
    // Host plugin_1 300ms assertion: host size untouched!
    assert.equal(perspMat.size, 0.05);
    assert.equal(topMat.size, 0.5);
    liveSettings.pointBrightness = 0.7 + i * 0.35;
    liveSettings.pointSizeMultiplier = 2.0 + i * 0.8;
    liveSettings.pointShape = i % 2 === 0 ? 'diamond' : 'circle';
    pfxSandbox.__CVAT3DPRO_POINTFX__.syncPointCloudFX({}, false);
  }

  assert.equal(perspMat.getCompiles(), 1, 'Zero shader recompiles when changing size/brightness/shape');
  assert.equal(col1.uploads, 0, 'Host geo.attributes.color untouched');
  assert.equal(customColorAttr.uploads, customUploadsAfterInit, 'Zero aC3pColor VBO re-uploads on slider/shape change');
  assert.equal(boostAttr.uploads, boostUploadsAfterInit, 'Zero aPointBoost VBO re-uploads on slider/shape change');
  assert.equal(perspShader.uniforms.uPointShape.value, M.POINT_SHAPE_CODES.circle);
  assert.ok(perspShader.uniforms.uSelGain.value > perspShader.uniforms.uInGain.value);
  assert.ok(perspShader.uniforms.uInGain.value > perspShader.uniforms.uOutGain.value);

  // Extended point shapes: heart, heartRing, star, triangle, pentagon, hexagon, squareRing, bullseye, xmark, flower, clover, sparkle
  const expectedShapes = [
    'square', 'circle', 'soft', 'diamond', 'ring', 'cross',
    'heart', 'heartRing', 'star', 'triangle', 'pentagon', 'hexagon',
    'squareRing', 'bullseye', 'xmark', 'flower', 'clover', 'sparkle',
  ];
  assert.equal(Object.keys(M.POINT_SHAPE_CODES).length, expectedShapes.length);
  expectedShapes.forEach((shapeName, idx) => {
    assert.equal(M.POINT_SHAPE_CODES[shapeName], idx);
    assert.equal(M.sanitizeSettings({ pointShape: shapeName }).pointShape, shapeName);
    liveSettings.pointShape = shapeName;
    pfxSandbox.__CVAT3DPRO_POINTFX__.syncPointCloudFX({}, false);
    assert.equal(perspShader.uniforms.uPointShape.value, idx);
  });
  assert.equal(perspMat.getCompiles(), 1, 'Zero shader recompiles across all 18 point shapes');
  assert.ok(!perspShader.fragmentShader.includes('pow('), 'Shader avoids pow(0, ...) NaN trap on WebGL drivers');

  // 4. ui_panel.js wires select dropdowns, pointShape, pointBrightness, stepper & numeric input + anti-shift CSS
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  assert.ok(panelSrc.includes('pointShape'));
  expectedShapes.forEach((shapeName) => {
    assert.ok(panelSrc.includes(`'${shapeName}'`), `ui_panel.js must list point shape option '${shapeName}'`);
  });
  assert.ok(panelSrc.includes('pointBrightness'));
  assert.ok(panelSrc.includes("setAttribute('role', 'tablist')"));
  assert.ok(panelSrc.includes("setAttribute('role', 'toolbar')"));
  assert.ok(panelSrc.includes('cvat3dpro-stepper'));
  assert.ok(panelSrc.includes('cvat3dpro-step-btn'));
  assert.ok(panelSrc.includes('pt-input'));
  assert.ok(panelSrc.includes('bri-input'));
  assert.ok(panelSrc.includes('cvat3dpro-select'));
  assert.ok(panelSrc.includes('cloud-select'));
  assert.ok(panelSrc.includes('pt-shape-select'));
  assert.ok(panelSrc.includes('cuboid-style-select'));
  assert.ok(panelSrc.includes('proj-mode-select'));
  assert.ok(css.includes('.cvat3dpro-stepper'));
  assert.ok(css.includes('.cvat3dpro-step-btn'));
  assert.ok(css.includes('.cvat3dpro-step-input'));
  assert.ok(css.includes('.cvat3dpro-select'));
  assert.ok(css.includes('.cvat3dpro-drawer .cvat3dpro-select option'));
  assert.ok(css.includes('canvas.cvat3dpro-proj2d-canvas'));
  assert.ok(css.includes('position: absolute !important'));
  assert.ok(css.includes('transform: none !important'));

  // 5. sanitizeSettings preserves 2-decimal typed values cleanly
  const typed = M.sanitizeSettings({ pointSizeMultiplier: 2.25, pointBrightness: 1.35 });
  assert.strictEqual(typed.pointSizeMultiplier, 2.25);
  assert.strictEqual(typed.pointBrightness, 1.35);
});

runTest('projection2d_overlay_never_shifts_cvat_context_images', async () => {
  const sampleCalibPath = process.env.CVAT3DPRO_SAMPLE_CALIB || '';
  const makeEl = (tagName = 'div') => {
    const el = {
      tagName: tagName.toUpperCase(),
      className: '',
      textContent: '',
      width: 0,
      height: 0,
      style: {},
      dataset: {},
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0,
      offsetTop: 999,
      clientLeft: 0,
      clientTop: 0,
      scrollLeft: 0,
      scrollTop: 0,
      _rect: { left: 0, top: 0, width: 320, height: 180 },
      _attrs: {},
      classList: {
        contains: (c) => el.className.split(/\s+/).includes(c),
        toggle: (cls, on) => {
          const set = new Set(el.className.split(/\s+/).filter(Boolean));
          if (on === undefined ? !set.has(cls) : on) set.add(cls);
          else set.delete(cls);
          el.className = Array.from(set).join(' ');
        },
      },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      addEventListener() {},
      getBoundingClientRect() { return this._rect; },
      getContext() {
        return {
          clearRect() {}, save() {}, restore() {}, beginPath() {}, closePath() {},
          moveTo() {}, lineTo() {}, stroke() {}, fill() {}, setLineDash() {},
          strokeRect() {}, fillRect() {}, fillText() {},
          measureText(t) { return { width: String(t).length * 7 }; },
        };
      },
      appendChild(ch) {
        ch.parentElement = this;
        this.children.push(ch);
        return ch;
      },
      append(...args) {
        args.forEach((ch) => this.appendChild(ch));
      },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
          this.parentElement = null;
        }
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (sel === '.cvat-context-image-wrapper' && cur.className.split(/\s+/).includes('cvat-context-image-wrapper')) {
            return cur;
          }
          cur = cur.parentElement;
        }
        return null;
      },
      _matches(sel) {
        if (sel.includes(',')) {
          return sel.split(',').some((part) => this._matches(part.trim()));
        }
        if (sel.startsWith('.')) {
          return this.className.split(/\s+/).includes(sel.slice(1));
        }
        if (sel === 'canvas:not(.cvat3dpro-proj2d-canvas):not(.cvat-cuboid-projection-overlay)' ||
            sel === ':scope > canvas:not(.cvat3dpro-proj2d-canvas):not(.cvat-cuboid-projection-overlay)') {
          const cls = this.className.split(/\s+/);
          return this.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
        }
        if (sel === 'canvas.cvat3dpro-proj2d-canvas') {
          return this.tagName === 'CANVAS' && this.className.split(/\s+/).includes('cvat3dpro-proj2d-canvas');
        }
        if (sel === 'canvas.cvat-cuboid-projection-overlay') {
          return this.tagName === 'CANVAS' && this.className.split(/\s+/).includes('cvat-cuboid-projection-overlay');
        }
        return false;
      },
      querySelector(sel) {
        if (sel.startsWith(':scope > ')) {
          const sub = sel.slice(':scope > '.length);
          return this.children.find((ch) => ch._matches(sub)) || null;
        }
        const stack = [...this.children];
        while (stack.length) {
          const n = stack.shift();
          if (n._matches(sel)) return n;
          stack.unshift(...n.children);
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const stack = [...this.children];
        while (stack.length) {
          const n = stack.shift();
          if (n._matches(sel)) out.push(n);
          stack.unshift(...n.children);
        }
        return out;
      },
    };
    return el;
  };

  const docBody = makeEl('body');
  docBody._rect = { left: 0, top: 0, width: 1400, height: 900 };
  const card = makeEl('div');
  card.className = 'cvat-context-image-wrapper';
  const header = makeEl('div');
  header.className = 'cvat-context-image-header';
  header.textContent = 'CAM_BACK';
  const origCanvas = makeEl('canvas');
  origCanvas.width = 1920;
  origCanvas.height = 1020;
  origCanvas._rect = { left: 820, top: 100, width: 320, height: 180 };
  const hostProjCanvas = makeEl('canvas');
  hostProjCanvas.className = 'cvat-cuboid-projection-overlay';
  const staleOverlay = makeEl('canvas');
  staleOverlay.className = 'cvat3dpro-proj2d-canvas';

  card.appendChild(header);
  card.appendChild(origCanvas);
  card.appendChild(hostProjCanvas);
  card.appendChild(staleOverlay);
  docBody.appendChild(card);

  const rafQueue = [];
  let memCalib = null;
  const p2dSandbox = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
    document: {
      body: docBody,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => {
        const el = makeEl(t);
        el.offsetParent = docBody;
        return el;
      },
      querySelectorAll: (sel) => docBody.querySelectorAll(sel),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      storageGet: async () => ({ cvat3dpro_calib_store: memCalib }),
      storageSet: async (obj) => { if ('cvat3dpro_calib_store' in obj) memCalib = obj.cvat3dpro_calib_store; return true; },
      fetchLocalHttp: async () => ({ ok: false }),
      get3DRuntime: () => ({ frameFilename: 's01f00.pcd', canvasInstance: {} }),
      getSettings: () => M.sanitizeSettings({ showDistanceToEgo: true }),
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: true }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [
        { clientID: 1, label: 'Car', color: '#3b82f6', points: [0, -15, -1, 0, 0, Math.PI * 1.5, 4.4, 1.8, 1.5], occluded: false, isActive: true, isLive: false },
      ],
    },
  };
  p2dSandbox.window = p2dSandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), p2dSandbox);

  const flushRaf = async () => {
    await Promise.resolve();
    await Promise.resolve();
    while (rafQueue.length) {
      const cb = rafQueue.shift();
      await cb();
    }
  };

  p2dSandbox.__CVAT3DPRO_PROJ2D__.startProjection2D({});
  await flushRaf();

  // Subcase A: No calib loaded -> stale cvat3dpro-proj2d-canvas must be removed, 0 overlays left in card
  assert.strictEqual(card.querySelectorAll('canvas.cvat3dpro-proj2d-canvas').length, 0, 'No unused proj2d canvas allowed when camsMap is null');

  // Subcase B: With calib loaded (VinFast cam01) -> overlay uses position:absolute + transform:none + getBoundingClientRect() bounds & respects host overlay
  header.textContent = 'cam01.jpg';
  const rawCalib = sampleCalibPath && fs.existsSync(sampleCalibPath)
    ? fs.readFileSync(sampleCalibPath, 'utf8')
    : JSON.stringify({
        cameras: {
          cam01: {
            T: [
              [1, 0, 0, 0],
              [0, 0, -1, 0],
              [0, -1, 0, 0],
              [0, 0, 0, 1],
            ],
            K: [
              [1000, 0, 960],
              [0, 1000, 510],
              [0, 0, 1],
            ],
            D: [0, 0, 0, 0, 0],
            size: [1920, 1020],
          },
        },
      });
  await p2dSandbox.__CVAT3DPRO_PROJ2D__.importCalibFiles([{ name: 'calib.json', text: async () => rawCalib }]);
  await flushRaf();

  const overlays = card.querySelectorAll('canvas.cvat3dpro-proj2d-canvas');
  assert.strictEqual(overlays.length, 1, 'Expected 1 overlay canvas when calib is loaded');
  const ov = overlays[0];
  assert.strictEqual(ov.style.position, 'absolute');
  assert.strictEqual(ov.style.transform, 'none');
  assert.strictEqual(ov.style.margin, '0');
  assert.strictEqual(ov.style.left, '820px');
  assert.strictEqual(ov.style.top, '100px');
  assert.strictEqual(ov.style.width, '320px');
  assert.strictEqual(ov.style.height, '180px');
  assert.strictEqual(header.querySelectorAll('.cvat3dpro-proj-btn').length, 0, 'Skip injecting duplicate proj btn when host projection overlay exists');

  // Subcase C: CVAT Online enables 3D -> 2D (Auto 360°), skips duplicate controls when host has native overlay, & applies bridge backoff
  let onlineFetchCalls = 0;
  let onlineFrameName = 's01f01.pcd';
  const stockOnlineCard = makeEl('div');
  stockOnlineCard.className = 'cvat-context-image-wrapper';
  const stockOnlineHdr = makeEl('div');
  stockOnlineHdr.className = 'cvat-context-image-header';
  stockOnlineHdr.textContent = 'cam_front.jpg';
  const stockOnlineCanvas = makeEl('canvas');
  stockOnlineCanvas.width = 1920;
  stockOnlineCanvas.height = 1020;
  stockOnlineCanvas._rect = { left: 820, top: 320, width: 320, height: 180 };
  stockOnlineCard.appendChild(stockOnlineHdr);
  stockOnlineCard.appendChild(stockOnlineCanvas);
  docBody.appendChild(stockOnlineCard);

  const onlineP2dSandbox = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
    document: p2dSandbox.document,
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      ...p2dSandbox.__CVAT3DPRO_BRIDGE__,
      storageGet: async () => ({ cvat3dpro_calib_store: null }),
      get3DRuntime: () => ({ frameFilename: onlineFrameName, relatedFiles: 1, canvasInstance: {} }),
      isCvatOnlineHost: () => true,
      fetchLocalHttp: async () => { onlineFetchCalls++; return { ok: false, status: 0 }; },
    },
  };
  onlineP2dSandbox.window = onlineP2dSandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), onlineP2dSandbox);
  onlineP2dSandbox.__CVAT3DPRO_PROJ2D__.startProjection2D({});
  await flushRaf();
  assert.strictEqual(stockOnlineCard.querySelectorAll('canvas.cvat3dpro-proj2d-canvas').length, 1, 'CVAT Online renders Auto 360° 2D overlay on stock cards');
  assert.strictEqual(stockOnlineHdr.querySelectorAll('.cvat3dpro-proj-btn').length, 1, 'CVAT Online attaches 2D header controls on stock cards');
  assert.strictEqual(card.querySelectorAll('.cvat3dpro-proj-btn').length, 0, 'CVAT Online skips duplicate controls on cards with host projection');
  assert.strictEqual(onlineFetchCalls, 1, 'Probes local bridge at most once before backoff');
  onlineFrameName = 's01f02.pcd';
  onlineP2dSandbox.__CVAT3DPRO_PROJ2D__.renderAllNow();
  assert.strictEqual(onlineFetchCalls, 1, 'Backoff prevents redundant local bridge fetches across next frames');
  stockOnlineCard.remove();

  // Subcase D: isCvatOnlineHost distinguishes online vs localhost / LAN, while UI & main enable 2D & logger on all CVAT hosts
  const checkHost = (hostname) => {
    const sb = {
      window: null,
      addEventListener: () => {},
      location: { hostname, pathname: '/tasks/1/jobs/1' },
      document: { title: 'CVAT', querySelector: () => null },
      __CVAT3DPRO_MATH__: M,
    };
    sb.window = sb;
    vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'cvat_bridge.js'), 'utf8'), sb);
    return sb.__CVAT3DPRO_BRIDGE__.isCvatOnlineHost();
  };
  assert.strictEqual(checkHost('cvat.edufun.ai'), true);
  assert.strictEqual(checkHost('app.cvat.ai'), true);
  assert.strictEqual(checkHost('localhost'), false);
  assert.strictEqual(checkHost('127.0.0.1'), false);
  assert.strictEqual(checkHost('192.168.1.10'), false);

  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'main.js'), 'utf8');
  assert.ok(!panelSrc.includes('hideProj2D'), 'ui_panel.js must not hide Tab 2D on CVAT Online');
  assert.ok(panelSrc.includes("sidebarTab === 'worklog'"), 'ui_panel.js exposes Tab Log');
  assert.ok(mainSrc.includes('__CVAT3DPRO_LOGGER__') && mainSrc.includes('startActivityLogger'));
});

runTest('real_vinfast_calib_projection_and_hit_test', () => {
  const sampleCalibPath = process.env.CVAT3DPRO_SAMPLE_CALIB || '';
  if (!sampleCalibPath || !fs.existsSync(sampleCalibPath)) return;
  const rawCalib = JSON.parse(fs.readFileSync(sampleCalibPath, 'utf8'));
  const parsed = M.parseRawCalibJson(rawCalib);
  assert.ok(parsed && parsed.defaultCameras && parsed.defaultCameras.cam01);
  const cam01 = parsed.defaultCameras.cam01;
  assert.equal(cam01.size[0], 1920);
  assert.equal(cam01.size[1], 1020);

  const calls = [];
  const fakeCtx = {
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    stroke() {}, fill() {}, setLineDash() {},
    strokeRect(...a) { calls.push(['strokeRect', ...a]); },
    fillRect() {},
    fillText(...a) { calls.push(['fillText', ...a]); },
    measureText(t) { return { width: t.length * 7 }; },
  };
  const hits = M.drawProjectedCuboidsOnCanvas(
    fakeCtx, 1920, 1020, cam01,
    [{ clientID: 7, label: 'Car', color: '#3b82f6', points: [0, -15, -1.0, 0, 0, Math.PI * 1.5, 4.4, 1.8, 1.5], occluded: false, isActive: true, isLive: false }],
    '3d+2d', false, { showDistanceToEgo: true, highlightOutOfRangeM: 50 },
  );
  assert.equal(hits.length, 1);
  assert.ok(calls.some((c) => c[0] === 'fillText' && String(c[1]).includes('15.0m')));
});

runTest('track_dimension_sync_by_tracking_id', async () => {
  // 1. computeTrackSizeSyncedPoints preserves z_bottom and detects unchanged within epsilon
  const orig = [10, 2, -1.0, 0, 0, 0.2, 4.0, 1.8, 1.4]; // z_bottom = -1.7
  const synced = M.computeTrackSizeSyncedPoints(orig, [4.6, 1.9, 1.8], { preserveBottom: true });
  assert.strictEqual(synced.changed, true);
  assert.deepStrictEqual(synced.points.slice(6, 9), [4.6, 1.9, 1.8]);
  assert.ok(Math.abs((synced.points[2] - synced.points[8] * 0.5) - (-1.7)) < 1e-6, 'z_bottom must stay pinned');
  const noop = M.computeTrackSizeSyncedPoints([10, 2, -0.8, 0, 0, 0.2, 4.6, 1.9, 1.8], [4.6, 1.9, 1.8]);
  assert.strictEqual(noop.changed, false);

  // 2. parseTrackSyncInput supports ID-only and explicit "ID L W H"
  assert.deepStrictEqual(M.parseTrackSyncInput('3'), { clientID: 3, customDims: null });
  assert.deepStrictEqual(M.parseTrackSyncInput('#3'), { clientID: 3, customDims: null });
  assert.deepStrictEqual(M.parseTrackSyncInput('3 4.5 1.85 1.55'), { clientID: 3, customDims: [4.5, 1.85, 1.55] });
  assert.deepStrictEqual(M.parseTrackSyncInput('#12: 4.8x1.9x1.6'), { clientID: 12, customDims: [4.8, 1.9, 1.6] });
  assert.strictEqual(M.parseTrackSyncInput('abc'), null);
  assert.strictEqual(M.parseTrackSyncInput('3 4.5'), null);

  // 3. cvat_bridge.js syncTrackDimensionsById updates every keyframe (including outside) via ObjectState.save()
  const kf0Pts = [5, 0, -1.0, 0, 0, 0, 4.0, 1.8, 1.4];
  const kf10Pts = [8, 0, -0.85, 0, 0, 0, 4.6, 1.9, 1.7]; // already target dims -> skip save
  const kf25Pts = [14, 0, -1.1, 0, 0, 0, 3.8, 1.7, 1.2];
  let saveCalls = 0;
  const trackByFrame = {
    0: {
      clientID: 4, shapeType: 'cuboid', objectType: 'track', lock: false,
      label: { name: 'Car' }, points: [...kf0Pts], outside: false,
      keyframes: { first: 0, prev: null, next: 10, last: 25 },
      async save() { saveCalls++; trackByFrame[0].points = [...this.points]; },
    },
    10: {
      clientID: 4, shapeType: 'cuboid', objectType: 'track', lock: false,
      label: { name: 'Car' }, points: [...kf10Pts], outside: false,
      keyframes: { first: 0, prev: 0, next: 25, last: 25 },
      async save() { saveCalls++; trackByFrame[10].points = [...this.points]; },
    },
    25: {
      clientID: 4, shapeType: 'cuboid', objectType: 'track', lock: false,
      label: { name: 'Car' }, points: [...kf25Pts], outside: true,
      keyframes: { first: 0, prev: 10, next: null, last: 25 },
      async save() { saveCalls++; trackByFrame[25].points = [...this.points]; },
    },
  };
  const shapeObj = {
    clientID: 9, shapeType: 'cuboid', objectType: 'shape', lock: false,
    label: { name: 'Car' }, points: [...kf0Pts],
  };

  let dispatches = 0;
  const bridgeSandbox = {
    window: null,
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    postMessage: () => {},
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { hostname: 'cvat.edufun.ai', pathname: '/tasks/1/jobs/1' },
    document: { title: 'CVAT', querySelector: () => null },
    __CVAT3DPRO_MATH__: M,
  };
  bridgeSandbox.window = bridgeSandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'cvat_bridge.js'), 'utf8'), bridgeSandbox);

  const mockStore = {
    getState: () => ({
      annotation: {
        job: {
          instance: {
            dimension: '3d',
            annotations: {
              get: async (frame, allTracks) => {
                const st = trackByFrame[frame] ? { ...trackByFrame[frame] } : null;
                return frame === 0 && !allTracks ? [st, shapeObj].filter(Boolean) : [st].filter(Boolean);
              },
            },
            actions: { get: async () => ({ undo: [['Changed points', 0]], redo: [] }) },
          },
        },
        player: { frame: { number: 0, filename: 's01f00.pcd' } },
        annotations: { states: [trackByFrame[0], shapeObj], activatedStateID: 4 },
        canvas: { instance: null },
      },
    }),
    dispatch(act) { if (act && act.type === 'FETCH_ANNOTATIONS_SUCCESS') dispatches++; },
    subscribe: () => () => {},
  };

  const syncRes = await bridgeSandbox.__CVAT3DPRO_BRIDGE__.syncTrackDimensionsById(mockStore, 4, [4.6, 1.9, 1.7]);
  assert.strictEqual(syncRes.ok, true);
  assert.strictEqual(syncRes.totalKeyframes, 3);
  assert.strictEqual(syncRes.updatedKeyframes, 2, 'Frame 10 already matched so only frames 0 and 25 are saved');
  assert.strictEqual(saveCalls, 2);
  assert.strictEqual(dispatches, 1);
  assert.deepStrictEqual(trackByFrame[0].points.slice(6, 9), [4.6, 1.9, 1.7]);
  assert.deepStrictEqual(trackByFrame[25].points.slice(6, 9), [4.6, 1.9, 1.7]);
  assert.ok(Math.abs((trackByFrame[0].points[2] - 0.85) - (-1.7)) < 1e-6);
  assert.ok(Math.abs((trackByFrame[25].points[2] - 0.85) - (-1.7)) < 1e-6);

  const shapeErr = await bridgeSandbox.__CVAT3DPRO_BRIDGE__.syncTrackDimensionsById(mockStore, 9, [4.6, 1.9, 1.7]);
  assert.deepStrictEqual({ ...shapeErr }, { ok: false, reason: 'not_track', clientID: 9 });

  // 4. Dock button & shortcut S wiring check
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const nudgeSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'keyboard_nudge.js'), 'utf8');
  assert.ok(panelSrc.includes('syncTrackDimensions') && panelSrc.includes('⇄ Track'));
  assert.ok(nudgeSrc.includes("event.code === 'KeyS'") && nudgeSrc.includes('syncTrackDimensions'));
});

runTest('prior_shortcut_and_dock_isolation', async () => {
  // 1. Expanded resolveClassKey covers all requested + real-world classes
  assert.strictEqual(M.resolveClassKey('Car'), 'car');
  assert.strictEqual(M.resolveClassKey('Truck'), 'truck');
  assert.strictEqual(M.resolveClassKey('Bus'), 'bus');
  assert.strictEqual(M.resolveClassKey('Pedestrian'), 'pedestrian');
  assert.strictEqual(M.resolveClassKey('Cyclist'), 'bicycle');
  assert.strictEqual(M.resolveClassKey('Pickup'), 'pickup');
  assert.strictEqual(M.resolveClassKey('Bán tải'), 'pickup');
  assert.strictEqual(M.resolveClassKey('Construction'), 'truck');
  assert.strictEqual(M.resolveClassKey('Rider'), 'bicycle');

  const priorRes = M.computePriorSizedBox([5, 0, -1, 0, 0, 0, 2, 1, 1], 'Cyclist', { snapGround: true, groundZ: -1.7 });
  assert.strictEqual(priorRes.changed, true);
  assert.deepStrictEqual(priorRes.points.slice(6, 9), [1.75, 0.75, 1.55]);

  // 2. ui_panel.js wires Prior shortcut 'W' + stops mouse/pointer bubbling & keyboard_nudge.js handles KeyW
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const nudgeSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'keyboard_nudge.js'), 'utf8');
  assert.ok(panelSrc.includes("'◫ Prior'") && panelSrc.includes("'W'") && panelSrc.includes("'mousedown'") && panelSrc.includes("'pointerdown'"));
  assert.ok(nudgeSrc.includes("event.code === 'KeyW'") && nudgeSrc.includes('applyPriorSize'));

  // 3. cvat_bridge.js updateCuboidsPointsBatch saves multiple cuboids & refreshes Redux once
  let saveCount = 0;
  let fetchDispatches = 0;
  const b1 = { clientID: 1, points: [0, 0, 0, 0, 0, 0, 1, 1, 1], async save() { saveCount++; } };
  const b2 = { clientID: 2, points: [5, 0, 0, 0, 0, 0, 1, 1, 1], async save() { saveCount++; } };
  const sandbox = {
    window: null,
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    postMessage: () => {},
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { hostname: 'cvat.edufun.ai', pathname: '/tasks/1/jobs/1' },
    document: { title: 'CVAT', querySelector: () => null },
    __CVAT3DPRO_MATH__: M,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'cvat_bridge.js'), 'utf8'), sandbox);
  const store = {
    getState: () => ({
      annotation: {
        job: {
          instance: {
            dimension: '3d',
            annotations: { get: async () => [b1, b2] },
            actions: { get: async () => ({ undo: [], redo: [] }) },
          },
        },
        player: { frame: { number: 0, filename: 's01f00.pcd' } },
        annotations: { states: [b1, b2], activatedStateID: 1 },
        canvas: { instance: null },
      },
    }),
    dispatch(act) { if (act && act.type === 'FETCH_ANNOTATIONS_SUCCESS') fetchDispatches++; },
    subscribe: () => () => {},
  };
  const nSaved = await sandbox.__CVAT3DPRO_BRIDGE__.updateCuboidsPointsBatch(store, [
    { stateObj: b1, nextPoints: [0, 0, -0.9, 0, 0, 0, 4.5, 1.9, 1.55] },
    { stateObj: b2, nextPoints: [5, 0, -0.9, 0, 0, 0, 7.5, 2.5, 3.1] },
  ]);
  assert.strictEqual(nSaved, 2);
  assert.strictEqual(saveCount, 2);
  assert.strictEqual(fetchDispatches, 1);
});

runTest('lowest_point_ground_surface_and_mesh', () => {
  // 1. Sloped road terrain z(x, y) = -1.70 + 0.04*x - 0.02*y covering [-30, 30]
  const pts = [];
  for (let x = -30; x <= 30; x += 1.5) {
    for (let y = -30; y <= 30; y += 1.5) {
      // Leave occluded ground footprints under the bumper car (-8,-6) and low bump (6,-8)
      if (x >= -10 && x <= -6 && y >= -7 && y <= -5) continue;
      if (x >= 5.2 && x <= 6.8 && y >= -8.8 && y <= -7.2) continue;
      pts.push(x, y, -1.70 + 0.04 * x - 0.02 * y);
    }
  }
  // Occluded parked car at (-8, -6) with low bumper/undercarriage at z_road + 0.16m & car body above
  for (let bx = -9.5; bx <= -6.5; bx += 0.5) {
    for (let by = -6.8; by <= -5.2; by += 0.4) {
      const zRoad = -1.70 + 0.04 * bx - 0.02 * by;
      pts.push(bx, by, zRoad + 0.16);
      pts.push(bx, by, zRoad + 0.48);
      pts.push(bx, by, zRoad + 1.15);
    }
  }
  // Standalone low obstacle/bump at (6, -8) at z_road + 0.18m (no tall roof above)
  for (let ox = 5.4; ox <= 6.6; ox += 0.4) {
    for (let oy = -8.6; oy <= -7.4; oy += 0.4) {
      const zRoad = -1.70 + 0.04 * ox - 0.02 * oy;
      pts.push(ox, oy, zRoad + 0.18);
    }
  }
  // Parked car at (10, 0) (roof at +0.10m must NOT pull surface up; z_road(10,0) = -1.30)
  for (let cx = 8.0; cx <= 12.0; cx += 0.5) {
    for (let cy = -0.9; cy <= 0.9; cy += 0.45) {
      pts.push(cx, cy, 0.10);
      pts.push(cx, cy, -0.45);
    }
  }
  // Ghost multipath reflection below road at (5, 5, -5.0) must NOT drag terrain down
  pts.push(5, 5, -5.0);
  // Ego vehicle roof points inside r < 2.2m at z = -0.35 must NOT lift center of ground
  for (let ex = -1.5; ex <= 1.5; ex += 0.5) {
    for (let ey = -1.5; ey <= 1.5; ey += 0.5) {
      pts.push(ex, ey, -0.35);
    }
  }
  // Towering building/tree walls at x = +/-22m (z = -0.2 .. +3.5) must NOT pull plane[2] upward
  for (let wy = -25; wy <= 25; wy += 1.5) {
    for (let wz = -0.2; wz <= 3.5; wz += 0.6) {
      pts.push(-22, wy, wz);
      pts.push(22, wy, wz);
    }
  }

  const posArr = new Float32Array(pts);
  const surf = M.buildGroundSurfaceModel(posArr);
  assert.strictEqual(surf.ok, true);
  assert.strictEqual(surf.cellSize, 1.0, `Expected high-density default cellSize 1.0m, got ${surf.cellSize}`);
  assert.ok(surf.cols >= 120 && surf.rows >= 120, `Expected high-density >=120x120 grid, got ${surf.cols}x${surf.rows}`);

  const sSan = M.sanitizeSettings({ groundPlaneColor: '#F59E0B', groundPlaneOpacity: 0.9, showGroundGrid: false, groundGridDensity: 3.5 });
  assert.strictEqual(sSan.groundPlaneColor, '#f59e0b');
  assert.strictEqual(sSan.groundPlaneOpacity, 0.9);
  assert.strictEqual(sSan.showGroundGrid, false);
  assert.strictEqual(sSan.groundGridDensity, 3.5);
  const sInvalidCol = M.sanitizeSettings({ groundPlaneColor: 'not-a-hex', groundPlaneOpacity: 1.5, groundGridDensity: 0.05 });
  assert.strictEqual(sInvalidCol.groundPlaneColor, '#22d3ee');
  assert.strictEqual(sInvalidCol.groundPlaneOpacity, 0.95);
  assert.strictEqual(sInvalidCol.groundGridDensity, 0.25);
  assert.strictEqual(M.sanitizeSettings({ groundGridDensity: 10 }).groundGridDensity, 4.0);
  const cParsed = M.parseHexColorRgb('#f59e0b');
  assert.strictEqual(cParsed.r, 245);
  assert.strictEqual(cParsed.g, 158);
  assert.strictEqual(cParsed.b, 11);

  const zOrigin = M.sampleGroundSurfaceZ(surf, 0, 0);
  const zCar = M.sampleGroundSurfaceZ(surf, 10, 0);
  const zSlope = M.sampleGroundSurfaceZ(surf, -15, 10); // -1.70 - 0.60 - 0.20 = -2.50
  const zGhost = M.sampleGroundSurfaceZ(surf, 5, 5);   // -1.70 + 0.20 - 0.10 = -1.60
  assert.ok(Math.abs(zOrigin - (-1.70)) < 0.08, `Ego roof must not pull origin ground up, got ${zOrigin}`);
  assert.ok(Math.abs(zCar - (-1.30)) < 0.10, `Expected ground under parked car ~ -1.30, got ${zCar}`);
  assert.ok(Math.abs(zSlope - (-2.50)) < 0.12, `Expected sloped ground at (-15,10) ~ -2.50, got ${zSlope}`);
  assert.ok(Math.abs(zGhost - (-1.60)) < 0.10, `Expected ground near ghost noise ~ -1.60, got ${zGhost}`);
  const zBumperCar = M.sampleGroundSurfaceZ(surf, -8, -6); // -1.70 - 0.32 + 0.12 = -1.90
  const zLowBump = M.sampleGroundSurfaceZ(surf, 6, -8);    // -1.70 + 0.24 + 0.16 = -1.30
  assert.ok(Math.abs(zBumperCar - (-1.90)) < 0.06, `Car bumper/chassis must not pull ground up, got ${zBumperCar}`);
  assert.ok(Math.abs(zLowBump - (-1.30)) < 0.06, `Standalone low obstacle bump must not pull ground up, got ${zLowBump}`);
  assert.ok(surf.plane[2] < -1.50 && surf.plane[2] > -1.90, `Building walls must not lift global plane[2], got ${surf.plane[2]}`);

  const localEst = M.estimateLocalGroundZForCuboid(posArr, [10, 0, -0.5, 0, 0, 0, 4.5, 1.9, 1.5], -1.70);
  assert.ok(Math.abs(localEst - (-1.30)) < 0.10, `Expected local estimate ~ -1.30, got ${localEst}`);

  const meshData = M.buildGroundSurfaceMeshData(surf);
  assert.ok(meshData.positions.length > 0 && meshData.positions.length === meshData.colors.length);
  assert.strictEqual(meshData.positions.length % 9, 0);
  assert.strictEqual(meshData.alphas.length, meshData.positions.length / 3);
  let maxMeshR = 0;
  let hasOuterOpaque = false;
  for (let v = 0; v < meshData.alphas.length; v++) {
    const vx = meshData.positions[v * 3];
    const vy = meshData.positions[v * 3 + 1];
    const vz = meshData.positions[v * 3 + 2];
    const r = Math.hypot(vx, vy);
    if (r > maxMeshR) maxMeshR = r;
    if (r >= 50 && r <= 60 && meshData.alphas[v] > 0) hasOuterOpaque = true;
    assert.ok(vz < 0.5, `Ground mesh vertex Z=${vz} must stay below +0.5m overhead`);
  }
  assert.ok(maxMeshR >= 60.0, `Expected ground mesh radius >= 60m, got ${maxMeshR}`);
  assert.ok(hasOuterOpaque, 'Ground mesh must stay visible between 50m and 60m');

  // Optional real-scan regression check when CVAT3DPRO_SAMPLE_LIDAR is provided
  const realSeq2Path = process.env.CVAT3DPRO_SAMPLE_LIDAR || '';
  if (realSeq2Path && fs.existsSync(realSeq2Path)) {
    const buf = fs.readFileSync(realSeq2Path);
    const floats = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    const rn = Math.floor(floats.length / 4);
    const rPos = new Float32Array(rn * 3);
    for (let i = 0; i < rn; i++) {
      rPos[i * 3] = floats[i * 4];
      rPos[i * 3 + 1] = floats[i * 4 + 1];
      rPos[i * 3 + 2] = floats[i * 4 + 2];
    }
    const rSurf = M.buildGroundSurfaceModel(rPos);
    assert.strictEqual(rSurf.ok, true);
    assert.ok(rSurf.plane[2] < -1.50, `sequence_02 plane[2] must stay on road (~-1.77), got ${rSurf.plane[2]}`);
    const zCheck = M.sampleGroundSurfaceZ(rSurf, 0, -10);
    assert.ok(Math.abs(zCheck - (-1.859)) < 0.05, `sequence_02 at (0,-10) expected ~ -1.859, got ${zCheck}`);
    const rMesh = M.buildGroundSurfaceMeshData(rSurf);
    let realMaxR = 0;
    for (let v = 0; v < rMesh.alphas.length; v++) {
      const r = Math.hypot(rMesh.positions[v * 3], rMesh.positions[v * 3 + 1]);
      if (r > realMaxR) realMaxR = r;
      assert.ok(rMesh.positions[v * 3 + 2] < 0.5, `Real scan vertex Z=${rMesh.positions[v * 3 + 2]} must not float overhead`);
    }
    assert.ok(realMaxR >= 60.0, `Expected real-scan mesh radius >= 60m, got ${realMaxR}`);

    const gaps = [];
    for (let i = 0; i < rn; i++) {
      const x = rPos[i * 3];
      const y = rPos[i * 3 + 1];
      const z = rPos[i * 3 + 2];
      const r = Math.hypot(x, y);
      if (r < 3 || r > 25) continue;
      const sz = M.sampleGroundSurfaceZ(rSurf, x, y);
      if (Math.abs(z - sz) <= 0.25) {
        gaps.push(sz - z);
      }
    }
    gaps.sort((a, b) => a - b);
    const medianGap = gaps[Math.floor(gaps.length * 0.5)];
    assert.ok(Math.abs(medianGap) < 0.015, `Expected real-scan median vertical gap < 1.5cm, got ${(medianGap * 100).toFixed(2)}cm`);

    let seq2OppositeSpikes10 = 0;
    const { cols: sCols, rows: sRows, gridZ: sGridZ, validMask: sValid, minX: sMinX, minY: sMinY, cellSize: sCell, plane: sPlane } = rSurf;
    const sRes = (gx, gy) => {
      const cx = sMinX + (gx + 0.5) * sCell;
      const cy = sMinY + (gy + 0.5) * sCell;
      return sGridZ[gy * sCols + gx] - (sPlane[0] * cx + sPlane[1] * cy + sPlane[2]);
    };
    const axesCheck = [[1, 0], [0, 1], [1, 1], [1, -1]];
    for (let gy = 4; gy < sRows - 4; gy++) {
      for (let gx = 4; gx < sCols - 4; gx++) {
        const idx = gy * sCols + gx;
        if (!sValid[idx]) continue;
        const cx = sMinX + (gx + 0.5) * sCell;
        const cy = sMinY + (gy + 0.5) * sCell;
        if (cx * cx + cy * cy > 1600) continue;
        const r0 = sRes(gx, gy);
        for (const [dx, dy] of axesCheck) {
          let kN = 0; let rN = 0; let kP = 0; let rP = 0;
          for (let k = 1; k <= 4; k++) {
            const nx = gx - dx * k; const ny = gy - dy * k;
            if (sValid[ny * sCols + nx]) { kN = k; rN = sRes(nx, ny); break; }
          }
          for (let k = 1; k <= 4; k++) {
            const nx = gx + dx * k; const ny = gy + dy * k;
            if (sValid[ny * sCols + nx]) { kP = k; rP = sRes(nx, ny); break; }
          }
          if (kN > 0 && kP > 0) {
            const interpR = (kP * rN + kN * rP) / (kN + kP);
            if (r0 > rN + 0.08 && r0 > rP + 0.08 && (r0 - interpR) > 0.10) {
              seq2OppositeSpikes10++;
              break;
            }
          }
        }
      }
    }
    assert.strictEqual(seq2OppositeSpikes10, 0, `Expected 0 opposite-axis upward spikes > 10cm on sequence_02, got ${seq2OppositeSpikes10}`);
  }

  // 2. point_cloud_fx.js mounts non-raycast translucent ground mesh when showGroundPlane=true and removes when false
  class MockAttr {
    constructor(a, itemSize = 3) {
      this.array = a;
      this.itemSize = itemSize;
      this.count = Math.floor(a.length / itemSize);
    }
  }
  class MockGeo {
    constructor(pos, col) {
      this._attrs = {};
      if (pos) this._attrs.position = pos;
      if (col) this._attrs.color = col;
    }
    getAttribute(k) { return this._attrs[k]; }
    setAttribute(k, v) { this._attrs[k] = v; }
    computeBoundingSphere() {}
    dispose() {}
  }
  class MockMat {
    constructor(opts = {}) { Object.assign(this, opts); this.size = opts.size; }
    dispose() {}
  }
  class MockMesh {
    constructor(geometry, material) {
      this.geometry = geometry;
      this.material = material;
      this.position = { x: 0, y: 0, z: 0 };
      this.userData = {};
    }
  }

  const sharedGeo = new MockGeo(new MockAttr(posArr, 3), new MockAttr(new Float32Array(posArr.length).fill(0.5), 3));
  const cloudMat = new MockMat({ size: 0.05 });
  const perspCloud = { isPoints: true, name: 'baseCloud', geometry: sharedGeo, material: cloudMat };
  const perspScene = {
    isScene: true,
    children: [perspCloud],
    add(x) { this.children.push(x); },
    remove(x) { this.children = this.children.filter((c) => c !== x); },
  };
  const liveSettings = {
    showGroundPlane: true,
    groundPlaneOpacity: 0.32,
    groundPlaneColor: '#22d3ee',
    showGroundGrid: true,
    groundGridDensity: 2.0,
    rangeRingGroundZOffset: 0.05,
    pointSizeMultiplier: 1.0,
    pointBrightness: 1.0,
    pointShape: 'square',
    pointColorMode: 'original',
    highlightBoxPoints: false,
  };
  const sandbox = {
    window: null,
    addEventListener: () => {},
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      getSettings: () => liveSettings,
      get3DRuntime: () => ({ job: { id: 1 }, frameNumber: 0, canvasInstance: {} }),
      findCanvas3DViewsAndObjects: () => ({
        views: { perspective: { scene: perspScene, camera: { isCamera: true } } },
        cube: { perspective: new MockMesh(new MockGeo(), new MockMat()) },
      }),
      findPointsObjectsInScene: (sc) => sc.children.filter((x) => x.isPoints && x.name === 'baseCloud'),
      getCuboidsWithLiveTransforms: () => [],
    },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'point_cloud_fx.js'), 'utf8'), sandbox);

  sandbox.__CVAT3DPRO_POINTFX__.syncPointCloudFX({}, false);
  const groundMesh = perspScene.children.find((c) => c && c.name === 'cvat3dpro_ground_mesh');
  assert.ok(groundMesh, 'Translucent ground mesh must be added when showGroundPlane=true');
  assert.strictEqual(groundMesh.renderOrder, -1);
  assert.strictEqual(groundMesh.material.transparent, true);
  assert.strictEqual(groundMesh.material.depthWrite, false);
  assert.strictEqual(groundMesh.material.side, 2);
  assert.ok(Math.abs(groundMesh.position.z - 0.05) < 1e-6);
  assert.strictEqual(groundMesh.raycast(), undefined);
  assert.strictEqual(cloudMat.size, 0.05, 'Host point size must remain untouched');

  const mockShader = {
    uniforms: {},
    vertexShader: '#include <common>\n#include <begin_vertex>\n}',
    fragmentShader: '#include <common>\n#include <color_fragment>\n}',
  };
  groundMesh.material.onBeforeCompile(mockShader);
  assert.ok(mockShader.fragmentShader.includes('uGroundGridOn') && mockShader.fragmentShader.includes('uGroundGridDensity') && mockShader.fragmentShader.includes('gDens * 0.25') && mockShader.fragmentShader.includes('gDens * 0.05'), 'Shader must render dynamic multi-tier grid controlled by uGroundGridOn/Density');
  assert.ok(mockShader.fragmentShader.includes('uGroundR') && mockShader.fragmentShader.includes('uGroundG') && mockShader.fragmentShader.includes('uGroundB') && mockShader.fragmentShader.includes('uGroundOpacity'));

  liveSettings.groundPlaneColor = '#f59e0b';
  liveSettings.groundPlaneOpacity = 0.78;
  liveSettings.showGroundGrid = false;
  liveSettings.groundGridDensity = 3.5;
  sandbox.__CVAT3DPRO_POINTFX__.syncPointCloudFX({}, false);
  const groundMeshAfter = perspScene.children.find((c) => c && c.name === 'cvat3dpro_ground_mesh');
  assert.strictEqual(groundMeshAfter, groundMesh, 'Changing color/opacity/grid must reuse existing groundMesh in-place');
  assert.strictEqual(mockShader.uniforms.uGroundOpacity.value, 0.78);
  assert.strictEqual(mockShader.uniforms.uGroundGridOn.value, 0);
  assert.strictEqual(mockShader.uniforms.uGroundGridDensity.value, 3.5);
  assert.ok(Math.abs(mockShader.uniforms.uGroundR.value - 245 / 255) < 1e-6);
  assert.ok(Math.abs(mockShader.uniforms.uGroundG.value - 158 / 255) < 1e-6);
  assert.ok(Math.abs(mockShader.uniforms.uGroundB.value - 11 / 255) < 1e-6);
  assert.strictEqual(cloudMat.size, 0.05, 'Host point size must remain untouched after color/opacity/grid update');

  liveSettings.showGroundPlane = false;
  sandbox.__CVAT3DPRO_POINTFX__.syncPointCloudFX({}, false);
  assert.strictEqual(perspScene.children.some((c) => c && c.name === 'cvat3dpro_ground_mesh'), false, 'Ground mesh must be removed when disabled');

  // 3. UI & keyboard Z shortcut wiring
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const nudgeSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'keyboard_nudge.js'), 'utf8');
  assert.ok(panelSrc.includes('⊞ Nền') && panelSrc.includes('showGroundPlane') && panelSrc.includes('groundPlaneOpacity'));
  assert.ok(panelSrc.includes('ground-color-input') && panelSrc.includes('cvat3dpro-swatch') && panelSrc.includes('groundPlaneColor') && panelSrc.includes('max: 0.95'));
  assert.ok(panelSrc.includes('ground-grid-toggle') && panelSrc.includes('showGroundGrid') && panelSrc.includes('groundGridDensity') && panelSrc.includes('ground-dens-slider') && panelSrc.includes('ground-dens-input'));
  assert.ok(nudgeSrc.includes("event.code === 'KeyZ'") && nudgeSrc.includes('showGroundPlane'));
});

runTest('sunken_cuboid_ground_penetration_detection', () => {
  const sDef = M.sanitizeSettings({});
  assert.strictEqual(sDef.highlightSunkenBoxes, true);
  assert.strictEqual(M.sanitizeSettings({ highlightSunkenBoxes: false }).highlightSunkenBoxes, false);

  // Level road z = -1.70 for uniform 4-corner sink checks (Cases 1, 2, 3, 5)
  const flatPts = [];
  for (let x = -24; x <= 24; x += 1.0) {
    for (let y = -24; y <= 24; y += 1.0) {
      flatPts.push(x, y, -1.70);
    }
  }
  const flatSurf = M.buildGroundSurfaceModel(new Float32Array(flatPts));
  assert.strictEqual(flatSurf.ok, true);

  // z_road = -1.70. Cuboid height = 1.60 => half-height = 0.80.
  // Case 1: Within 3 cm tolerance (-2 cm) -> NOT sunken
  const penFlush = M.computeCuboidGroundPenetration([5, 0, -1.70 - 0.02 + 0.80, 0, 0, 0, 4.4, 1.8, 1.6], flatSurf, -1.70, 0, 0.03);
  assert.strictEqual(penFlush.isSunken, false);
  assert.strictEqual(penFlush.severity, 'none');
  assert.strictEqual(penFlush.sunkenSegments.length, 0);

  // Case 2: Mildly sunken (-8 cm) -> warn severity, 4 side cut waterlines, 8 buried edges, 5 clipped polys
  const penWarn = M.computeCuboidGroundPenetration([5, 0, -1.70 - 0.08 + 0.80, 0, 0, 0, 4.4, 1.8, 1.6], flatSurf, -1.70, 0, 0.03);
  assert.strictEqual(penWarn.isSunken, true);
  assert.strictEqual(penWarn.severity, 'warn');
  assert.ok(Math.abs(penWarn.maxSunkM - 0.08) < 0.02, `Expected ~0.08m sink, got ${penWarn.maxSunkM}`);
  assert.strictEqual(penWarn.cutSegments.length, 4);
  assert.strictEqual(penWarn.sunkenSegments.length, 8);
  assert.strictEqual(penWarn.sunkenPolys.length, 5);

  // Case 3: Deeply sunken (-22 cm) -> deep severity
  const penDeep = M.computeCuboidGroundPenetration([5, 0, -1.70 - 0.22 + 0.80, 0, 0, 0, 4.4, 1.8, 1.6], flatSurf, -1.70, 0, 0.03);
  assert.strictEqual(penDeep.isSunken, true);
  assert.strictEqual(penDeep.severity, 'deep');
  assert.ok(Math.abs(penDeep.maxSunkM - 0.22) < 0.02, `Expected ~0.22m sink, got ${penDeep.maxSunkM}`);

  // Case 4: Single-end sloped-road dip (+X uphill end sinks ~12cm while -X downhill floats)
  const slopePts = [];
  for (let x = -24; x <= 24; x += 1.0) {
    for (let y = -24; y <= 24; y += 1.0) {
      slopePts.push(x, y, -1.70 + 0.04 * x - 0.02 * y);
    }
  }
  const slopeSurf = M.buildGroundSurfaceModel(new Float32Array(slopePts));
  assert.strictEqual(slopeSurf.ok, true);
  const penSlopeDip = M.computeCuboidGroundPenetration([0, 0, -1.70 + 0.80, 0, 0, 0, 6.0, 1.8, 1.6], slopeSurf, -1.70, 0, 0.03);
  assert.strictEqual(penSlopeDip.isSunken, true);
  assert.strictEqual(penSlopeDip.sunkenCornerCount, 2);
  assert.ok(penSlopeDip.cutSegments.length >= 2);
  assert.ok(penSlopeDip.sunkenPolys.length >= 3);

  // Case 5: zOffset sync (+0.15m raised ground shifts flush bottom into deep sink)
  const penZOff = M.computeCuboidGroundPenetration([5, 0, -1.70 + 0.80, 0, 0, 0, 4.4, 1.8, 1.6], flatSurf, -1.70, 0.15, 0.03);
  assert.strictEqual(penZOff.isSunken, true);
  assert.strictEqual(penZOff.severity, 'deep');
  assert.ok(Math.abs(penZOff.maxSunkM - 0.15) < 0.02);

  // Case 6: Wiring in ui_panel.js & overlay3d_hud.js
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const hudSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'overlay3d_hud.js'), 'utf8');
  assert.ok(panelSrc.includes('Báo lún đất') && panelSrc.includes('highlightSunkenBoxes'));
  assert.ok(hudSrc.includes('computeCuboidGroundPenetration') && hudSrc.includes('drawSunkenCuboidsOverlay'));
});

runTest('unified_ground_snap_fit_qa_sync', () => {
  // 4% sloped road with +0.12m zOffset
  const pts = [];
  for (let x = -20; x <= 20; x += 1.0) {
    for (let y = -20; y <= 20; y += 1.0) {
      pts.push(x, y, -1.70 + 0.04 * x - 0.015 * y);
    }
  }
  // Vehicle point cluster around (8, 2) sitting above surface + 0.12m zOffset
  const roadZ82 = -1.70 + 0.04 * 8 - 0.015 * 2 + 0.12;
  for (let vx = 6.2; vx <= 9.8; vx += 0.45) {
    for (let vy = 1.2; vy <= 2.8; vy += 0.4) {
      for (let vz = roadZ82 + 0.25; vz <= roadZ82 + 1.45; vz += 0.4) {
        pts.push(vx, vy, vz);
      }
    }
  }
  const posArr = new Float32Array(pts);
  const surf = M.buildGroundSurfaceModel(posArr);
  assert.strictEqual(surf.ok, true);

  // 1. Sunken box snaps flush onto visible fake ground surface -> clears Báo lún đất (isSunken === false)
  const sunkenCar = [8, 2, roadZ82 - 0.18 + 0.78, 0, 0, 0, 4.4, 1.8, 1.56];
  assert.strictEqual(M.computeCuboidGroundPenetration(sunkenCar, surf, -1.70, 0.12, 0.03).isSunken, true);
  const snapped = M.computeGroundSnappedPointsOnSurface(sunkenCar, surf, -1.70, 0.12, { avoidSink: true });
  assert.strictEqual(M.computeCuboidGroundPenetration(snapped.points, surf, -1.70, 0.12, 0.03).isSunken, false);

  // 2. computeTightFitBox with groundZOffset snaps via surface & clears Báo lún đất
  const oversized = [8, 2, roadZ82 + 0.8, 0, 0, 0, 5.2, 2.3, 2.2];
  const fit = M.computeTightFitBox(posArr, oversized, { labelName: 'Car', fallbackGroundZ: -1.70, groundZOffset: 0.12, autoGround: true });
  assert.strictEqual(fit.ok, true);
  assert.strictEqual(M.computeCuboidGroundPenetration(fit.points, surf, -1.70, 0.12, 0.03).isSunken, false);

  // 3. scanFrameQualityIssues with groundZOffset flags sunken box as SUNK and clears SUNK immediately after snap
  const sunk10 = [8, 2, roadZ82 - 0.10 + 0.78, 0, 0, 0, 4.4, 1.8, 1.56];
  const issuesBefore = M.scanFrameQualityIssues(
    [{ clientID: 11, label: 'Car', points: sunk10 }],
    posArr,
    -1.70,
    50,
    { groundZOffset: 0.12 },
  );
  assert.ok(issuesBefore.some((x) => x.tag === 'SUNK'), 'Expected QA to flag -10cm sunken box under zOffset');
  const issuesAfter = M.scanFrameQualityIssues(
    [{ clientID: 11, label: 'Car', points: snapped.points }],
    posArr,
    -1.70,
    50,
    { groundZOffset: 0.12 },
  );
  assert.strictEqual(issuesAfter.some((x) => x.tag === 'SUNK'), false, 'Expected QA SUNK to clear after surface snap');
});

runTest('ortho_axis_gizmo_math_and_module', () => {
  assert.strictEqual(M.sanitizeSettings({}).showAxisGizmo, true);
  assert.strictEqual(M.sanitizeSettings({ showAxisGizmo: false }).showAxisGizmo, false);

  // Identity projection mapping [-10..10] onto 200x200 => 10 px/m
  const projMat = [0.1, 0, 0, 0,  0, 0.1, 0, 0,  0, 0, -0.02, 0,  0, 0, 0, 1];
  const topView = [1, 0, 0, 0,  0, 1, 0, 0,  0, 0, 1, 0,  0, 0, 0, 1];     // screen +x=world +X, screen +y=world -Y
  const sideView = [1, 0, 0, 0,  0, 0, -1, 0,  0, 1, 0, 0,  0, 0, 0, 1];    // screen +x=world +X, screen +y=world +Z
  const frontView = [0, 0, -1, 0,  1, 0, 0, 0,  0, 1, 0, 0,  0, 0, 0, 1];   // screen +x=world +Y, screen +y=world +Z

  const box = [0, 0, 0, 0, 0, 0, 4.4, 1.8, 1.6];
  const topH = M.computeOrthoAxisHandles(box, topView, projMat, 200, 200);
  const sideH = M.computeOrthoAxisHandles(box, sideView, projMat, 200, 200);
  const frontH = M.computeOrthoAxisHandles(box, frontView, projMat, 200, 200);
  assert.ok(topH && sideH && frontH);
  assert.deepStrictEqual(topH.handles.map((h) => h.key).sort(), ['x', 'y']);
  assert.deepStrictEqual(sideH.handles.map((h) => h.key).sort(), ['x', 'z']);
  assert.deepStrictEqual(frontH.handles.map((h) => h.key).sort(), ['y', 'z']);
  for (const h of [...topH.handles, ...sideH.handles, ...frontH.handles]) {
    assert.ok(h.pxPerMeter > 8, `Expected ~10 px/m, got ${h.pxPerMeter}`);
    assert.ok(Math.abs(Math.hypot(h.ux, h.uy) - 1.0) < 1e-6);
    assert.ok(Number.isFinite(h.edgeX) && Number.isFinite(h.edgeY));
  }
  for (const h of topH.handles) {
    assert.ok(Math.hypot(h.tipX - topH.originX, h.tipY - topH.originY) > h.edgeDistPx + 8, 'Top handles must sit strictly outside edges');
  }
  const sideZ = sideH.handles.find((h) => h.key === 'z');
  const frontZ = frontH.handles.find((h) => h.key === 'z');
  assert.ok(sideZ && sideZ.uy < -0.9 && sideZ.tipY > sideH.originY + sideZ.edgeDistPx, 'Side Z dot sits below bottom edge to clear green rotator while dragging up=+Z');
  assert.ok(frontZ && frontZ.uy < -0.9 && frontZ.tipY > frontH.originY + frontZ.edgeDistPx, 'Front Z dot sits below bottom edge to clear green rotator while dragging up=+Z');

  // Helper dots sync test (minified host without updateResizeHelperPos): all 4 red resize helpers + green rotation helper move by (dx,dy,dz)
  const makePtMesh = (name, x, y, z) => ({ name, position: { x, y, z }, isMesh: true, updateMatrixWorld() {} });
  const topBoxMesh = makePtMesh('cuboid', 10, -5, -1);
  const topResize = [
    makePtMesh('resizeHelper_0', 8, -4, -1),
    makePtMesh('resizeHelper_1', 12, -4, -1),
    makePtMesh('resizeHelper_2', 12, -6, -1),
    makePtMesh('resizeHelper_3', 8, -6, -1),
  ];
  const topRot = makePtMesh('rotationHelper', 10, -3.5, -1);
  const topParent = { children: [topBoxMesh, ...topResize, topRot] };
  topBoxMesh.parent = topParent;
  const brSandbox = {
    window: null,
    location: { hostname: 'cvat.edufun.ai', pathname: '/tasks/1/jobs/1' },
    document: { title: 'CVAT', querySelector: () => null },
    addEventListener: () => {},
    __CVAT3DPRO_MATH__: M,
  };
  brSandbox.window = brSandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'cvat_bridge.js'), 'utf8'), brSandbox);
  const brStore = {
    getState: () => ({
      annotation: {
        job: { instance: { dimension: '3d' } },
        player: { frame: { number: 0 } },
        annotations: { states: [{ clientID: 1, shapeType: 'cuboid', points: [10, -5, -1, 0, 0, 0, 4.4, 1.8, 1.6] }], activatedStateID: 1 },
        canvas: {
          instance: {
            views: { perspective: { scene: { isScene: true, children: [] }, camera: { isCamera: true } }, top: { scene: { isScene: true, children: [topParent] }, camera: { isCamera: true } } },
            drawnObjects: { 1: { cuboid: { perspective: makePtMesh('cuboid', 10, -5, -1), top: topBoxMesh } } },
          },
        },
      },
    }),
  };
  brSandbox.__CVAT3DPRO_BRIDGE__.previewCuboidPositionLive(brStore, 1, 12, -3, -1); // dx=+2, dy=+2, dz=0
  assert.strictEqual(topBoxMesh.position.x, 12);
  assert.strictEqual(topBoxMesh.position.y, -3);
  assert.strictEqual(topResize[0].position.x, 10);
  assert.strictEqual(topResize[0].position.y, -2);
  assert.strictEqual(topResize[3].position.x, 10);
  assert.strictEqual(topResize[3].position.y, -4);
  assert.strictEqual(topRot.position.x, 12);
  assert.strictEqual(topRot.position.y, -1.5);

  // Axis-constrained translation on 37-deg rotated cuboid produces 0.000000m orthogonal drift
  const yaw = (37 * Math.PI) / 180;
  const start = [12, -5, -1.0, 0, 0, yaw, 4.5, 1.9, 1.55];
  const R = M.eulerXYZMatrix(0, 0, yaw);
  const moveX = M.computeAxisConstrainedTranslation(start, 'x', 1.25);
  const dxVec = [moveX[0] - start[0], moveX[1] - start[1], moveX[2] - start[2]];
  assert.ok(Math.abs(dxVec[0] * R[0][0] + dxVec[1] * R[1][0] + dxVec[2] * R[2][0] - 1.25) < 1e-9);
  assert.ok(Math.abs(dxVec[0] * R[0][1] + dxVec[1] * R[1][1] + dxVec[2] * R[2][1]) < 1e-9, 'Zero local-Y drift when moving X');
  assert.ok(Math.abs(dxVec[0] * R[0][2] + dxVec[1] * R[1][2] + dxVec[2] * R[2][2]) < 1e-9, 'Zero local-Z drift when moving X');

  const moveY = M.computeAxisConstrainedTranslation(start, 'y', -0.75);
  const dyVec = [moveY[0] - start[0], moveY[1] - start[1], moveY[2] - start[2]];
  assert.ok(Math.abs(dyVec[0] * R[0][1] + dyVec[1] * R[1][1] + dyVec[2] * R[2][1] - (-0.75)) < 1e-9);
  assert.ok(Math.abs(dyVec[0] * R[0][0] + dyVec[1] * R[1][0] + dyVec[2] * R[2][0]) < 1e-9, 'Zero local-X drift when moving Y');

  const moveZ = M.computeAxisConstrainedTranslation(start, 'z', 0.42);
  assert.ok(Math.abs(moveZ[0] - start[0]) < 1e-9 && Math.abs(moveZ[1] - start[1]) < 1e-9 && Math.abs(moveZ[2] - (start[2] + 0.42)) < 1e-9);

  // Module wiring checks
  const manifestSrc = fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'main.js'), 'utf8');
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const gizmoSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ortho_gizmo.js'), 'utf8');
  assert.ok(manifestSrc.includes('page/ortho_gizmo.js'));
  assert.ok(mainSrc.includes('__CVAT3DPRO_GIZMO__'));
  assert.ok(panelSrc.includes('showAxisGizmo') && panelSrc.includes('Khóa trục X/Y/Z'));
  assert.ok(gizmoSrc.includes('computeOrthoAxisHandles') && gizmoSrc.includes('computeAxisConstrainedTranslation'));
});

runTest('new_box_guideline_yaw_auto_orient_and_rotate', async () => {
  assert.strictEqual(M.normalizeYawDeg(270), -90);
  assert.strictEqual(M.normalizeYawDeg(-270), 90);
  assert.strictEqual(M.normalizeYawDeg(180), 180);
  assert.strictEqual(M.normalizeYawDeg(-180), 180);
  assert.strictEqual(M.normalizeYawDeg(360), 0);

  assert.strictEqual(M.sanitizeSettings({}).newBoxYawDeg, 0);
  assert.strictEqual(M.sanitizeSettings({ newBoxYawDeg: 270 }).newBoxYawDeg, -90);

  // 1. computeSpawnOrientedPoints
  const boxDefault = [10, 0, -1, 0, 0, 0, 4.4, 1.8, 1.5];
  const r1 = M.computeSpawnOrientedPoints(boxDefault, -90);
  assert.strictEqual(r1.changed, true);
  assert.ok(Math.abs(r1.points[5] - (-Math.PI / 2)) < 1e-6);

  const rDup = M.computeSpawnOrientedPoints(r1.points, -90);
  assert.strictEqual(rDup.changed, false, 'Already oriented box must not re-trigger');

  const boxManual37 = [10, 0, -1, 0, 0, (37 * Math.PI) / 180, 4.4, 1.8, 1.5];
  assert.strictEqual(M.computeSpawnOrientedPoints(boxManual37, -90).changed, false, 'Custom angled box must not be overwritten');
  const rForced = M.computeSpawnOrientedPoints(boxManual37, -90, { force: true });
  assert.strictEqual(rForced.changed, true);
  assert.ok(Math.abs(rForced.points[5] - (-Math.PI / 2)) < 1e-6);

  const rot90 = M.rotateCuboidYawByDeg(boxDefault, 90);
  assert.ok(Math.abs(rot90[5] - Math.PI / 2) < 1e-6);
  const rotBack = M.rotateCuboidYawByDeg(rot90, -90);
  assert.ok(Math.abs(rotBack[5]) < 1e-6);

  // 2. cuboid_fx.js rotates bag.cube DRAW preview ONCE when newBoxYawDeg = -90 and respects manual override
  const cubePersp = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, parent: {}, visible: true, material: { color: { getHex: () => 0xffffff, setHex: () => {} }, opacity: 0.4, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, depthTest: true }, children: [] };
  const cfxSettings = { cuboidStyle: 'box', cuboidBrightness: 1.0, highlightBoxPoints: false, newBoxYawDeg: -90 };
  const cfxSandbox = {
    window: null,
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      getSettings: () => cfxSettings,
      getShapesAppearanceConfig: () => ({ opacity: 35, selectedOpacity: 70, colorBy: 'Label', outlined: false }),
      resolveCuboidBaseColor: () => '#faad14',
      get3DRuntime: () => ({ activatedStateID: null, states: [], canvasInstance: {} }),
      findCanvas3DViewsAndObjects: () => ({ drawnObjects: {}, cube: { perspective: cubePersp } }),
    },
  };
  cfxSandbox.window = cfxSandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'cuboid_fx.js'), 'utf8'), cfxSandbox);
  cfxSandbox.__CVAT3DPRO_CUBOIDFX__.syncCuboidFX({});
  assert.ok(Math.abs(cubePersp.rotation.z - (-Math.PI / 2)) < 1e-6, 'DRAW preview cube must spawn rotated to -90 deg');
  cubePersp.rotation.z = 0.4; // user manually rotates during preview
  cfxSandbox.__CVAT3DPRO_CUBOIDFX__.syncCuboidFX({});
  assert.ok(Math.abs(cubePersp.rotation.z - 0.4) < 1e-6, 'Manual rotation during DRAW preview must stay intact');

  // 3. smart_tools.js handleStoreChangeForAutoOrient: ignores existing frames & undo/redo, auto-orients ONLY newly spawned default box
  let frameNum = 0;
  let statesList = [{ clientID: 1, shapeType: 'cuboid', points: [5, 0, -1, 0, 0, 0, 4, 2, 1.5] }];
  const updateLog = [];
  const smartSettings = { newBoxYawDeg: -90, rangeRingGroundZOffset: 0, autoGroundOnFit: true };
  const stSandbox = {
    window: null,
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      getSettings: () => smartSettings,
      updateSettings: (patch) => Object.assign(smartSettings, patch),
      get3DRuntime: () => ({ job: { id: 1, taskId: 10 }, frameNumber: frameNum, activatedStateID: null, states: statesList, canvasInstance: {} }),
      findCanvas3DViewsAndObjects: () => ({ views: { perspective: { scene: { children: [] } } } }),
      findPointsObjectsInScene: () => [],
      getCuboidsWithLiveTransforms: () => statesList.map((s) => ({ ...s, isActive: false, isLive: false })),
      updateCuboidPoints: async (_store, stObj, nextPts) => {
        stObj.points = [...nextPts];
        updateLog.push({ id: stObj.clientID, pts: [...nextPts] });
        return true;
      },
    },
  };
  stSandbox.window = stSandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'smart_tools.js'), 'utf8'), stSandbox);
  stSandbox.__CVAT3DPRO_SMART__.startSmartTools({});
  assert.strictEqual(updateLog.length, 0, 'Pre-existing boxes on frame 0 must not be touched');

  // Switch to frame 1 with pre-existing yaw=0 box #2
  frameNum = 1;
  statesList = [{ clientID: 2, shapeType: 'cuboid', points: [6, 0, -1, 0, 0, 0, 4, 2, 1.5] }];
  stSandbox.__CVAT3DPRO_SMART__.handleStoreChangeForAutoOrient({});
  assert.strictEqual(updateLog.length, 0, 'Switching frames must never auto-rotate existing boxes');

  // User spawns brand-new default box #99 on frame 1 -> must auto-orient ONCE
  const box99 = { clientID: 99, shapeType: 'cuboid', points: [12, 1, -1, 0, 0, 0, 4.4, 1.8, 1.5] };
  statesList.push(box99);
  stSandbox.__CVAT3DPRO_SMART__.handleStoreChangeForAutoOrient({});
  assert.strictEqual(updateLog.length, 1);
  assert.strictEqual(updateLog[0].id, 99);
  assert.ok(Math.abs(box99.points[5] - (-Math.PI / 2)) < 1e-6);

  // Undo & Redo simulation on #99 -> must NOT re-trigger
  statesList = [{ clientID: 2, shapeType: 'cuboid', points: [6, 0, -1, 0, 0, 0, 4, 2, 1.5] }];
  stSandbox.__CVAT3DPRO_SMART__.handleStoreChangeForAutoOrient({});
  statesList.push({ clientID: 99, shapeType: 'cuboid', points: [12, 1, -1, 0, 0, 0, 4.4, 1.8, 1.5] });
  stSandbox.__CVAT3DPRO_SMART__.handleStoreChangeForAutoOrient({});
  assert.strictEqual(updateLog.length, 1, 'Undo/redo must not re-rotate already known clientID');

  // 4. Wiring check across ui_panel.js, keyboard_nudge.js & main.js
  const panelSrc2 = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const nudgeSrc2 = fs.readFileSync(path.join(EXT_DIR, 'page', 'keyboard_nudge.js'), 'utf8');
  const mainSrc2 = fs.readFileSync(path.join(EXT_DIR, 'page', 'main.js'), 'utf8');
  assert.ok(panelSrc2.includes('newBoxYawDeg') && panelSrc2.includes('spawn-yaw-input') && panelSrc2.includes('captureNewBoxYawFromSelected'));
  assert.ok(nudgeSrc2.includes('rotateSelectedYawByDeg(-90') && nudgeSrc2.includes('rotateSelectedYawByDeg(90'));
  assert.ok(mainSrc2.includes('handleStoreChangeForAutoOrient'));
});

runTest('lshape_yaw_idempotent_no_ego_ring_drift', () => {
  // Case 1: 11.1x3.1x2.7m bus at 107 deg near ego (0,0) on 4% sloped road with dense concentric LiDAR rings,
  // ego roof ring, and negative groundZOffset (-0.25). Pressing Y 6x must align on #1 and have 0.0 deg drift on #2-#6.
  const pts = [];
  const groundZ = (x, y) => -1.73 + 0.04 * x + 0.04 * y;
  for (let r = 1.8; r <= 18.0; r += 0.30) {
    const nAng = Math.max(40, Math.floor((2 * Math.PI * r) / 0.12));
    for (let k = 0; k < nAng; k++) {
      const a = (k / nAng) * Math.PI * 2;
      const gx = r * Math.cos(a);
      const gy = r * Math.sin(a);
      pts.push(gx, gy, groundZ(gx, gy));
    }
  }
  for (let a = 0; a < Math.PI * 2; a += 0.05) {
    pts.push(0.9 * Math.cos(a), 0.9 * Math.sin(a), -0.2);
  }
  const cx = -3.8;
  const cy = 0.5;
  const cz = groundZ(cx, cy) + 1.35;
  const trueYawDeg = 107;
  const th = (trueYawDeg * Math.PI) / 180;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const addLocal = (lx, ly, lz) => {
    pts.push(cx + c * lx - s * ly, cy + s * lx + c * ly, cz + lz);
  };
  for (let lx = -5.1; lx <= 5.1; lx += 0.12) {
    for (let lz = -1.1; lz <= 1.1; lz += 0.35) addLocal(lx, 1.15, lz);
  }
  for (let lx = -4.6; lx <= 3.6; lx += 0.2) {
    addLocal(lx, 0.2, 1.05);
    addLocal(lx, -0.8, 0.95);
  }
  const pos1 = new Float32Array(pts);
  let box1 = [cx, cy, cz, 0, 0, (88.5 * Math.PI) / 180, 11.1, 3.1, 2.7];
  const r1 = M.computeLShapeYaw(pos1, box1, 35, { groundZOffset: -0.25 });
  assert.strictEqual(r1.ok, true);
  const yaw1Deg = (r1.yawRad * 180) / Math.PI;
  const err1 = Math.abs((((yaw1Deg - trueYawDeg + 180) % 360) + 360) % 360 - 180);
  assert.ok(err1 < 1.5, `Expected press #1 within 1.5 deg of 107, got ${yaw1Deg.toFixed(2)}`);
  box1 = [...box1];
  box1[5] = r1.yawRad;
  for (let press = 2; press <= 6; press++) {
    const rp = M.computeLShapeYaw(pos1, box1, 35, { groundZOffset: -0.25 });
    assert.strictEqual(rp.deltaRad, 0, `Press #${press} drifted by ${((rp.deltaRad * 180) / Math.PI).toFixed(2)} deg`);
    box1 = [...box1];
    box1[5] = rp.yawRad;
  }

  // Case 2: Adjacent ego-parallel raised curb (+20cm) sitting 0.35m outside a cuboid near a 115-deg car
  const pts2 = [];
  for (let x = -12; x <= 12; x += 0.8) {
    for (let y = -12; y <= 12; y += 0.8) pts2.push(x, y, -1.73);
  }
  const cx2 = -4.0;
  const cy2 = 0.0;
  const cz2 = -0.9;
  const carTh = (115 * Math.PI) / 180;
  const cc = Math.cos(carTh);
  const ss = Math.sin(carTh);
  for (let lx = -2.1; lx <= 2.1; lx += 0.14) {
    for (let lz = -0.45; lz <= 0.45; lz += 0.25) {
      pts2.push(cx2 + cc * lx - ss * (-0.9), cy2 + ss * lx + cc * (-0.9), cz2 + lz);
    }
    pts2.push(cx2 + cc * lx - ss * 0.2, cy2 + ss * lx + cc * 0.2, cz2 + 0.55);
  }
  // Raised ego-parallel curb (yaw=90 deg) right outside box width/2 + 0.35m
  for (let y = -5; y <= 5; y += 0.1) {
    pts2.push(-2.45, y, -1.45);
    pts2.push(-2.40, y, -1.40);
  }
  const pos2 = new Float32Array(pts2);
  const box2 = [cx2, cy2, cz2, 0, 0, (105 * Math.PI) / 180, 4.4, 2.0, 1.55];
  const r2 = M.computeLShapeYaw(pos2, box2, 35, { groundZOffset: 0 });
  assert.strictEqual(r2.ok, true);
  const yaw2Deg = (r2.yawRad * 180) / Math.PI;
  const err2 = Math.abs((((yaw2Deg - 115 + 180) % 360) + 360) % 360 - 180);
  assert.ok(err2 < 3.0, `Expected car yaw within 3 deg of 115 despite exterior curb, got ${yaw2Deg.toFixed(2)}`);
});

runTest('cvat_local_proj2d_gallery_and_flexible_calib', async () => {
  // 1. Default r2max & flexible camera schemas (cam_front, flat K/T, raw calib)
  const r2 = M.computeDefaultR2Max([[1000, 0, 960], [0, 1000, 510], [0, 0, 1]], [1920, 1020]);
  assert.ok(r2 >= 1.2 && r2 <= 9.0, `Expected bounded r2max, got ${r2}`);

  const parsedNamed = M.parseRawCalibJson({
    cameras: {
      cam_front: {
        K: [1000, 0, 960, 0, 1000, 510, 0, 0, 1],
        T: [1, 0, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 0, 1],
        size: [1920, 1020],
      },
      cam_back_left: {
        cam_intrinsic: [[900, 0, 640], [0, 900, 360], [0, 0, 1]],
        cam_to_velo: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]],
        image_size: [1280, 720],
      },
    },
  });
  assert.ok(parsedNamed && parsedNamed.defaultCameras);
  assert.ok(parsedNamed.defaultCameras.cam_front && parsedNamed.defaultCameras.cam_back_left);
  assert.ok(Number.isFinite(parsedNamed.defaultCameras.cam_front.r2max));

  assert.strictEqual(M.extractCameraKey('0001_cam_front.jpg', parsedNamed.defaultCameras), 'cam_front');
  assert.strictEqual(M.extractCameraKey('cam_back_left_01.png', parsedNamed.defaultCameras), 'cam_back_left');
  assert.strictEqual(M.extractCameraKey('camera_1.jpg', { cam01: {} }), 'cam01');

  // 2. Projection overlay renders on CVAT Local cards (with toggle + mode btn), gallery modal thumbnails,
  // and skips header injection when patched host native `.cvat-context-image-proj-controls` is present
  const makeEl = (tag = 'div') => {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      width: 0,
      height: 0,
      style: {},
      dataset: {},
      attributes: {},
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 320,
      offsetHeight: 180,
      clientWidth: 320,
      clientHeight: 180,
      clientLeft: 0,
      clientTop: 0,
      scrollLeft: 0,
      scrollTop: 0,
      _rect: { left: 0, top: 0, width: 320, height: 180 },
      _ctxCalls: [],
      setAttribute(k, v) { this.attributes[k] = String(v); },
      appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
      append(...args) { args.forEach((c) => this.appendChild(c)); },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((x) => x !== this);
          this.parentElement = null;
        }
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          const parts = String(sel).split(',').map((s) => s.trim().replace(/^\./, ''));
          if (parts.some((p) => cur.className.split(/\s+/).includes(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      getBoundingClientRect() { return { ...this._rect }; },
      getContext() {
        const calls = this._ctxCalls;
        return {
          clearRect(...a) { calls.push(['clearRect', ...a]); },
          save() {},
          restore() {},
          beginPath() {},
          closePath() {},
          moveTo() {},
          lineTo() {},
          stroke() { calls.push(['stroke']); },
          fill() {},
          setLineDash() {},
          strokeRect(...a) { calls.push(['strokeRect', ...a]); },
          fillRect() {},
          fillText(...a) { calls.push(['fillText', ...a]); },
          measureText: (t) => ({ width: String(t || '').length * 6 }),
        };
      },
      addEventListener() {},
      removeEventListener() {},
      classList: {
        toggle: () => {},
      },
      matchesSelector(sel) {
        const cls = this.className.split(/\s+/);
        if (sel.startsWith('.')) return cls.includes(sel.slice(1));
        if (sel === 'canvas.cvat3dpro-proj2d-canvas') return this.tagName === 'CANVAS' && cls.includes('cvat3dpro-proj2d-canvas');
        if (sel === 'canvas.cvat-cuboid-projection-overlay') return this.tagName === 'CANVAS' && cls.includes('cvat-cuboid-projection-overlay');
        if (sel.includes(':not(')) return this.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
        return false;
      },
      querySelectorAll(sel) {
        const res = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (sel.split(',').some((p) => ch.matchesSelector(p.trim()))) res.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return res;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
    };
    el.classList = {
      toggle(cls, on) {
        const set = new Set(el.className.split(/\s+/).filter(Boolean));
        if (on) set.add(cls);
        else set.delete(cls);
        el.className = Array.from(set).join(' ');
      },
    };
    return el;
  };

  const body = makeEl('body');
  const stockCard = makeEl('div');
  stockCard.className = 'cvat-context-image-wrapper';
  const stockHdr = makeEl('div');
  stockHdr.className = 'cvat-context-image-header';
  stockHdr.textContent = '0001_cam_front.jpg';
  const stockCanvas = makeEl('canvas');
  stockCanvas.width = 1920;
  stockCanvas.height = 1020;
  stockCard.append(stockHdr, stockCanvas);

  const patchedCard = makeEl('div');
  patchedCard.className = 'cvat-context-image-wrapper';
  const patchedHdr = makeEl('div');
  patchedHdr.className = 'cvat-context-image-header';
  const nativeCtrl = makeEl('div');
  nativeCtrl.className = 'cvat-context-image-proj-controls';
  patchedHdr.appendChild(nativeCtrl);
  const patchedTitle = makeEl('div');
  patchedTitle.textContent = 'cam_back_left.jpg';
  patchedHdr.appendChild(patchedTitle);
  const patchedCanvas = makeEl('canvas');
  patchedCanvas.width = 1280;
  patchedCanvas.height = 720;
  patchedCard.append(patchedHdr, patchedCanvas);

  const galleryItem = makeEl('div');
  galleryItem.className = 'cvat-context-image-gallery-item';
  const galleryName = makeEl('span');
  galleryName.className = 'cvat-context-image-gallery-item-name';
  galleryName.textContent = 'cam_front';
  const galleryCanvas = makeEl('canvas');
  galleryCanvas.width = 1920;
  galleryCanvas.height = 1020;
  galleryItem.append(galleryName, galleryCanvas);

  body.append(stockCard, patchedCard, galleryItem);

  const rafQ = [];
  let modeMem = '3d+2d';
  const p2dBox = {
    window: null,
    localStorage: { getItem: () => modeMem, setItem: (_k, v) => { modeMem = v; } },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb) => { rafQ.push(cb); return rafQ.length; },
    document: {
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => {
        const e = makeEl(t);
        e.offsetParent = body;
        return e;
      },
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      isCvatOnlineHost: () => false,
      storageGet: async () => ({ cvat3dpro_calib_store: parsedNamed }),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false }),
      get3DRuntime: () => ({ frameFilename: '000001.pcd', canvasInstance: {} }),
      getSettings: () => M.sanitizeSettings({ showDistanceToEgo: true }),
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [
        { clientID: 7, label: 'Car', color: '#3b82f6', points: [0, -15, 0, 0, 0, 0, 4.5, 1.9, 1.55], occluded: false, isActive: true, isLive: false },
      ],
    },
  };
  p2dBox.window = p2dBox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), p2dBox);
  p2dBox.__CVAT3DPRO_PROJ2D__.startProjection2D({});
  await Promise.resolve();
  await Promise.resolve();
  while (rafQ.length) await rafQ.shift()();

  assert.strictEqual(stockHdr.querySelectorAll('.cvat3dpro-proj-controls').length, 1);
  assert.strictEqual(stockHdr.querySelectorAll('.cvat3dpro-proj-toggle').length, 1);
  assert.strictEqual(stockHdr.querySelectorAll('.cvat3dpro-proj-btn').length, 1);
  assert.strictEqual(patchedHdr.querySelectorAll('.cvat3dpro-proj-controls').length, 0, 'Must skip duplicate header controls when patched host provides native controls');

  const gOv = galleryItem.querySelector('canvas.cvat3dpro-proj2d-canvas');
  assert.ok(gOv && gOv._ctxCalls.some((c) => c[0] === 'stroke'), 'Gallery modal thumbnail must receive live 2D projection');

  const toggled = p2dBox.__CVAT3DPRO_PROJ2D__.toggleProjMode();
  assert.strictEqual(toggled, 'off');
  const restored = p2dBox.__CVAT3DPRO_PROJ2D__.toggleProjMode();
  assert.strictEqual(restored, '3d+2d');

  // 3. tools/calib_server.py exists cleanly inside repo
  assert.ok(fs.existsSync(path.join(EXT_DIR, 'tools', 'calib_server.py')));
});

runTest('tight_fit_preserves_long_bus_sparse_tail_and_roof_height', () => {
  const buildBusPoints = (yawRad = 0) => {
    const pts = [];
    const c = Math.cos(yawRad);
    const s = Math.sin(yawRad);
    const pushWorld = (lx, ly, wz) => {
      pts.push(lx * c - ly * s, lx * s + ly * c, wz);
    };
    // Road around z = -1.70
    for (let x = -14; x <= 14; x += 1.0) {
      for (let y = -10; y <= 10; y += 1.0) {
        pushWorld(x, y, -1.70);
      }
    }
    // Dense near body of 12.2m x 3.0m x 2.9m bus: x in [-6.05, +4.35]
    for (let x = -6.05; x <= 4.36; x += 0.35) {
      for (const z of [-1.42, -0.75, 0.05, 0.72, 1.14]) {
        pushWorld(x, -1.48, z);
      }
      for (const y of [-1.48, -0.7, 0.2, 1.48]) {
        pushWorld(x, y, 1.15);
      }
    }
    // Sparse rear/far tail x in [+4.85, +6.06] across a 0.5m window/scan gap (~36 sparse points)
    for (const x of [4.85, 5.45, 6.06]) {
      for (const z of [-1.30, -0.35, 0.65, 1.16]) {
        pushWorld(x, -1.46, z);
        pushWorld(x, 0.0, z);
        pushWorld(x, 1.46, z);
      }
    }
    // Lone floating dust outlier far outside box
    pushWorld(7.0, 0.0, 0.2);
    return new Float32Array(pts);
  };

  for (const yaw of [0, 0.6]) {
    const posArr = buildBusPoints(yaw);
    const preSizedBox = [0, 0, -0.25, 0, 0, yaw, 12.2, 3.0, 2.9];
    const fitRes = M.computeTightFitBox(posArr, preSizedBox, {
      labelName: 'Bus',
      fallbackGroundZ: -1.70,
      autoGround: true,
    });
    assert.strictEqual(fitRes.ok, true);
    assert.ok(fitRes.points[6] >= 11.9 && fitRes.points[6] <= 12.6, `Bus length at yaw=${yaw} must not shrink to 10.6m, got ${fitRes.points[6].toFixed(2)}`);
    assert.ok(fitRes.points[7] >= 2.85 && fitRes.points[7] <= 3.20, `Bus width at yaw=${yaw} got ${fitRes.points[7].toFixed(2)}`);
    assert.ok(fitRes.points[8] >= 2.80 && fitRes.points[8] <= 3.05, `Bus height from ground to roof at yaw=${yaw} must stay ~2.9m, got ${fitRes.points[8].toFixed(2)}`);
    const bottomZ = fitRes.points[2] - fitRes.points[8] * 0.5;
    assert.ok(Math.abs(bottomZ - (-1.70)) < 0.08, `Auto-ground must rest on road -1.70, got ${bottomZ.toFixed(3)}`);
  }
});

runTest('realtime_auto360_and_cvat_image_meta_projection', () => {
  // 1. Official CVAT cvat-image-meta 3x4 extrinsic support
  const metaCal = M.normalizeCamerasDict({
    format: 'cvat-image-meta',
    camera_name: 'CAM_FRONT',
    camera: {
      intrinsic_matrix: [[1000, 0, 960], [0, 1000, 540], [0, 0, 1]],
      distortion_coefficients: [0, 0, 0, 0, 0],
      image_size: [1920, 1080],
    },
    extrinsic_matrix: [[0, -1, 0, 0], [0, 0, -1, 0], [1, 0, 0, 0]],
  });
  assert.ok(metaCal && metaCal.cam_front, 'Must normalize official cvat-image-meta format');
  assert.strictEqual(metaCal.cam_front.T.length, 4);
  assert.deepStrictEqual(metaCal.cam_front.size, [1920, 1080]);

  // 2. Auto 360 azimuth inference & pinhole camera synthesis
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam_front', 0, 4), 0);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam_back', 1, 4), 180);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam_left', 2, 4), 90);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam_right', 3, 4), -90);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam01', 0, 4, ['cam01', 'cam02', 'cam03', 'cam04']), 0);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam02', 1, 4, ['cam01', 'cam02', 'cam03', 'cam04']), -90);

  const frontAuto = M.buildAuto360CameraCalib(1920, 1020, 0, 90, 0);
  const frontProj = M.projectCamPoint(M.worldToCamPoint([15, 0, 0], frontAuto.T), frontAuto, 1, 1);
  assert.ok(frontProj && Math.abs(frontProj[0] - 960) < 1e-4 && Math.abs(frontProj[1] - 510) < 1e-4);
  const leftAuto = M.buildAuto360CameraCalib(1920, 1020, 90, 90, 0);
  const leftProj = M.projectCamPoint(M.worldToCamPoint([0, 15, 0], leftAuto.T), leftAuto, 1, 1);
  assert.ok(leftProj && Math.abs(leftProj[0] - 960) < 1e-4 && Math.abs(leftProj[1] - 510) < 1e-4);

  // 3. Synchronous zero-file Auto 360 rendering & dirty-check syncIfDirty
  const makeEl = (tag) => {
    const classSet = new Set();
    const el = {
      tagName: String(tag).toUpperCase(),
      get className() { return Array.from(classSet).join(' '); },
      set className(v) {
        classSet.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      },
      textContent: '',
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 0,
      offsetHeight: 0,
      width: 0,
      height: 0,
      dataset: {},
      style: {},
      _attrs: {},
      _ctxCalls: [],
      _rect: { left: 0, top: 0, width: 320, height: 180 },
      classList: {
        toggle(c, force) {
          if (force === undefined) {
            if (classSet.has(c)) classSet.delete(c);
            else classSet.add(c);
          } else if (force) classSet.add(c);
          else classSet.delete(c);
        },
        contains(c) { return classSet.has(c); },
      },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      addEventListener() {},
      removeEventListener() {},
      closest(sel) {
        const parts = sel.split(',').map((s) => s.trim().replace(/^\./, ''));
        let cur = el;
        while (cur) {
          if (parts.some((p) => (cur.className || '').split(/\s+/).includes(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      appendChild(ch) { ch.parentElement = el; el.children.push(ch); return ch; },
      append(...args) { args.forEach((a) => el.appendChild(a)); },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      getBoundingClientRect() { return el._rect; },
      getContext() {
        return {
          clearRect(...a) { el._ctxCalls.push(['clearRect', ...a]); },
          save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
          stroke() { el._ctxCalls.push(['stroke']); },
          fill() {},
          setLineDash() {},
          strokeRect(...a) { el._ctxCalls.push(['strokeRect', ...a]); },
          fillRect() {},
          fillText(...a) { el._ctxCalls.push(['fillText', ...a]); },
          measureText(t) { return { width: t.length * 7 }; },
        };
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const matchSel = (node, s) => s.split(',').some((part) => {
          const t = part.trim();
          const cls = (node.className || '').split(/\s+/);
          if (t === '.cvat-context-image-header') return cls.includes('cvat-context-image-header');
          if (t === '.cvat-context-image-wrapper') return cls.includes('cvat-context-image-wrapper');
          if (t === 'canvas.cvat3dpro-proj2d-canvas') return node.tagName === 'CANVAS' && cls.includes('cvat3dpro-proj2d-canvas');
          if (t === '.cvat3dpro-proj-btn') return cls.includes('cvat3dpro-proj-btn');
          if (t === '.cvat3dpro-proj-toggle') return cls.includes('cvat3dpro-proj-toggle');
          if (t === 'canvas.cvat-cuboid-projection-overlay' || t === 'canvas.cvat-cuboid-projection-overlay, .cvat-context-image-proj-controls') {
            return (node.tagName === 'CANVAS' && cls.includes('cvat-cuboid-projection-overlay')) || cls.includes('cvat-context-image-proj-controls');
          }
          if (t.includes(':not(.cvat3dpro-proj2d-canvas)')) {
            return node.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
          }
          return false;
        });
        const walk = (node) => {
          for (const ch of node.children) {
            if (matchSel(ch, sel)) res.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return res;
      },
    };
    return el;
  };

  const body = makeEl('body');
  body._rect = { left: 0, top: 0, width: 1400, height: 900 };
  const card = makeEl('div');
  card.className = 'cvat-context-image-wrapper';
  const hdr = makeEl('div');
  hdr.className = 'cvat-context-image-header';
  hdr.textContent = 'CAM_FRONT';
  const origCanvas = makeEl('canvas');
  origCanvas.width = 1920;
  origCanvas.height = 1020;
  origCanvas._rect = { left: 100, top: 80, width: 320, height: 180 };
  card.append(hdr, origCanvas);
  body.appendChild(card);

  let boxY = 0;
  const liveSettings = M.sanitizeSettings({ auto360Fallback: true, auto360FovDeg: 90, auto360PitchDeg: 0, auto360YawOffsetDeg: 0 });
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    document: {
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => makeEl(t),
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      storageGet: async () => ({}),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false }),
      get3DRuntime: () => ({ frameFilename: 'f001.pcd', activatedStateID: 1, canvasInstance: {} }),
      getSettings: () => liveSettings,
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [
        { clientID: 1, label: 'Car', color: '#22d3ee', points: [15, boxY, -0.5, 0, 0, 0, 4.5, 1.9, 1.55], occluded: false, isActive: true, isLive: false },
      ],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);

  // Zero-file immediate synchronous redraw with NO rAF flush needed
  const drawn1 = sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(drawn1, true);
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.getCalibSource(), 'auto360');
  const ov = card.querySelector('canvas.cvat3dpro-proj2d-canvas');
  assert.ok(ov && ov._ctxCalls.some((c) => c[0] === 'stroke'), 'Must immediately project cuboid via Auto 360 without any calib file');
  const modeBtn = hdr.querySelector('.cvat3dpro-proj-btn');
  assert.ok(modeBtn && modeBtn.textContent.startsWith('360·'), `Expected 360 prefix badge, got ${modeBtn && modeBtn.textContent}`);

  // Clean no-op dirty check when nothing changed
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), false);

  // Synchronous update when cuboid moves
  const strokesBefore = ov._ctxCalls.filter((c) => c[0] === 'stroke').length;
  boxY = 2.5;
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true);
  assert.ok(ov._ctxCalls.filter((c) => c[0] === 'stroke').length > strokesBefore);

  // Synchronous update on async ImageBitmap resolution change
  origCanvas.width = 1280;
  origCanvas.height = 720;
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true);
  assert.strictEqual(ov.width, 1280);

  // Wiring check in overlay3d_hud.js & main.js & ui_panel.js
  const hudSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'overlay3d_hud.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'main.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  assert.ok(hudSrc.includes('syncIfDirty(activeStore)'));
  assert.ok(mainSrc.includes('syncIfDirty(store)'));
  assert.ok(uiSrc.includes('auto360Fallback') && uiSrc.includes('auto360-fov-slider') && uiSrc.includes('auto360-pitch-slider'));
});

runTest('ground_snap_3d_slope_tilt_eliminates_sinking', () => {
  // Steep compound sloped + cambered road (~6.1% grade): z(x,y) = -1.70 + 0.05*x - 0.035*y
  const pts = [];
  for (let x = -24; x <= 24; x += 1.0) {
    for (let y = -24; y <= 24; y += 1.0) {
      pts.push(x, y, -1.70 + 0.05 * x - 0.035 * y);
    }
  }
  const slopeSurf = M.buildGroundSurfaceModel(new Float32Array(pts));
  assert.strictEqual(slopeSurf.ok, true);

  for (const deg of [0, 37, 90, -135]) {
    const yawRad = (deg * Math.PI) / 180;
    const flatTruck = [6, -4, -0.5, 0, 0, yawRad, 6.0, 2.3, 2.2];
    const snap = M.computeGroundSnappedPointsOnSurface(flatTruck, slopeSurf, -1.70, 0, { avoidSink: true, tiltToSlope: true });
    assert.strictEqual(snap.tilted, true, `Truck at heading ${deg} deg must tilt on 5%/3.5% compound slope`);
    assert.ok(Math.abs(snap.points[3]) > 0.01 || Math.abs(snap.points[4]) > 0.01);

    // Verify BEV heading is preserved accurately
    const R = M.eulerXYZMatrix(snap.points[3], snap.points[4], snap.points[5]);
    const hOut = Math.atan2(R[1][0], R[0][0]);
    const hDiff = Math.abs(Math.atan2(Math.sin(hOut - yawRad), Math.cos(hOut - yawRad)));
    assert.ok(hDiff < (0.2 * Math.PI) / 180, `BEV heading must stay intact at ${deg} deg, err=${(hDiff * 180 / Math.PI).toFixed(3)}`);

    // Verify zero sunken corners AND every bottom corner within 3cm of terrain
    const pen = M.computeCuboidGroundPenetration(snap.points, slopeSurf, -1.70, 0, 0.03);
    assert.strictEqual(pen.isSunken, false, `Tilted truck at ${deg} deg must not sink`);
    for (const sx of [-3.0, 3.0]) {
      for (const sy of [-1.15, 1.15]) {
        const wx = snap.points[0] + R[0][0] * sx + R[0][1] * sy + R[0][2] * (-1.1);
        const wy = snap.points[1] + R[1][0] * sx + R[1][1] * sy + R[1][2] * (-1.1);
        const wz = snap.points[2] + R[2][0] * sx + R[2][1] * sy + R[2][2] * (-1.1);
        const gz = M.sampleGroundSurfaceZ(slopeSurf, wx, wy, -1.70);
        assert.ok(Math.abs(wz - gz) < 0.03, `Corner gap=${(wz - gz).toFixed(4)}m exceeded 3cm at deg=${deg}`);
      }
    }
  }

  // tiltToSlope: false keeps level box (rx=0, ry=0)
  const noTiltSnap = M.computeGroundSnappedPointsOnSurface([6, -4, -0.5, 0, 0, 0.4, 6.0, 2.3, 2.2], slopeSurf, -1.70, 0, { tiltToSlope: false });
  assert.strictEqual(noTiltSnap.tilted, false);
  assert.strictEqual(noTiltSnap.points[3], 0);
  assert.strictEqual(noTiltSnap.points[4], 0);

  // Flat-road deadzone keeps rx=ry=0
  const flatPts = [];
  for (let x = -12; x <= 12; x += 1.0) {
    for (let y = -12; y <= 12; y += 1.0) flatPts.push(x, y, -1.70);
  }
  const flatSurf = M.buildGroundSurfaceModel(new Float32Array(flatPts));
  const flatTilt = M.computeGroundSlopeTiltForCuboid([0, 0, -0.9, 0, 0, 0.5, 4.5, 1.9, 1.55], flatSurf, -1.70, 0);
  assert.strictEqual(flatTilt.tilted, false);
  assert.strictEqual(flatTilt.rx, 0);
  assert.strictEqual(flatTilt.ry, 0);
});

runTest('ground_snap_zero_sink_on_curved_crater_ramp_and_mild_slope', () => {
  function makeSyntheticSurf(zFn) {
    const minX = -30;
    const minY = -30;
    const cellSize = 2.0;
    const cols = 31;
    const rows = 31;
    const gridZ = new Float32Array(cols * rows);
    for (let gy = 0; gy < rows; gy++) {
      const y = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const x = minX + (gx + 0.5) * cellSize;
        gridZ[gy * cols + gx] = zFn(x, y);
      }
    }
    return { ok: true, minX, minY, cellSize, cols, rows, gridZ, plane: [0, 0, -1.7], seedZ: -1.7, radius: 30 };
  }

  const busBase = [0, 0, -0.1, 0, 0, 0.25, 12.6, 3.1, 3.2];

  // 1. Concave -16 cm center dip under 12.6m bus -> zero sink
  const dipSurf = makeSyntheticSurf((x) => -1.7 + 0.004 * x * x);
  const dipSnap = M.computeGroundSnappedPointsOnSurface(busBase, dipSurf, -1.7, 0, { avoidSink: true, tiltToSlope: true });
  const dipPen = M.computeCuboidGroundPenetration(dipSnap.points, dipSurf, -1.7, 0, 0.03);
  assert.strictEqual(dipPen.maxSunkM, 0);
  assert.strictEqual(dipPen.isSunken, false);

  // 2. Mild 0.30 deg slope (previously skipped by 0.35 deg deadzone) -> tilts and corners stay within 1.5cm
  const mildSlope = Math.tan((0.30 * Math.PI) / 180);
  const mildSurf = makeSyntheticSurf((x) => -1.7 + mildSlope * x);
  const mildSnap = M.computeGroundSnappedPointsOnSurface(busBase, mildSurf, -1.7, 0, { avoidSink: true, tiltToSlope: true });
  assert.strictEqual(mildSnap.tilted, true);
  const mildPen = M.computeCuboidGroundPenetration(mildSnap.points, mildSurf, -1.7, 0, 0.03);
  assert.strictEqual(mildPen.maxSunkM, 0);
  const mildR = M.eulerXYZMatrix(mildSnap.points[3], mildSnap.points[4], mildSnap.points[5]);
  for (const sx of [-6.3, 6.3]) {
    for (const sy of [-1.55, 1.55]) {
      const wx = mildSnap.points[0] + mildR[0][0] * sx + mildR[0][1] * sy + mildR[0][2] * (-1.6);
      const wy = mildSnap.points[1] + mildR[1][0] * sx + mildR[1][1] * sy + mildR[1][2] * (-1.6);
      const wz = mildSnap.points[2] + mildR[2][0] * sx + mildR[2][1] * sy + mildR[2][2] * (-1.6);
      const gz = M.sampleGroundSurfaceZ(mildSurf, wx, wy, -1.7);
      assert.ok(Math.abs(wz - gz) < 0.015, `Mild slope corner gap ${(wz - gz).toFixed(4)}m exceeded 1.5cm`);
    }
  }

  // 3. Steep ramp transition (flat x < 0, +8% slope x > 0) -> tilts and zero sink
  const rampSurf = makeSyntheticSurf((x) => -1.7 + (x > 0 ? 0.08 * x : 0));
  const rampSnap = M.computeGroundSnappedPointsOnSurface(busBase, rampSurf, -1.7, 0, { avoidSink: true, tiltToSlope: true });
  assert.strictEqual(rampSnap.tilted, true);
  const rampPen = M.computeCuboidGroundPenetration(rampSnap.points, rampSurf, -1.7, 0, 0.03);
  assert.strictEqual(rampPen.maxSunkM, 0);
  assert.strictEqual(rampPen.isSunken, false);

  // 4. Local -18 cm crater on 3% sloped road -> IRLS resists crater, recovers ~0.03 slope, zero sink
  const craterSurf = makeSyntheticSurf((x, y) => -1.7 + 0.03 * x - 0.18 * Math.exp(-(((x + 2) ** 2) + ((y + 1) ** 2)) / 4));
  const craterSnap = M.computeGroundSnappedPointsOnSurface(busBase, craterSurf, -1.7, 0, { avoidSink: true, tiltToSlope: true });
  assert.strictEqual(craterSnap.tilted, true);
  assert.ok(Math.abs(craterSnap.slopeX - 0.03) < 0.012, `Expected slopeX ~0.03, got ${craterSnap.slopeX}`);
  const craterPen = M.computeCuboidGroundPenetration(craterSnap.points, craterSurf, -1.7, 0, 0.03);
  assert.strictEqual(craterPen.maxSunkM, 0);

  // 5. Offset +14 cm mid-edge hump at x = +2.5m: unsnapped box caught (even with corners above ground!), snapped clears everywhere vs WebGL mesh
  const humpSurf = makeSyntheticSurf((x) => -1.7 + 0.14 * Math.exp(-(((x - 2.5) ** 2) / 6)));
  const unsnappedBus = [0, 0, -1.7 + 1.6, 0, 0, 0, 12.6, 3.1, 3.2];
  const unsnappedPen = M.computeCuboidGroundPenetration(unsnappedBus, humpSurf, -1.7, 0, 0.03);
  assert.strictEqual(unsnappedPen.isSunken, true);
  assert.ok(unsnappedPen.sunkenSegments.length > 0, 'Buried mid-edge must emit sunkenSegments');

  const humpSnap = M.computeGroundSnappedPointsOnSurface(busBase, humpSurf, -1.7, 0, { avoidSink: true, tiltToSlope: true });
  const humpPen = M.computeCuboidGroundPenetration(humpSnap.points, humpSurf, -1.7, 0, 0.03);
  assert.strictEqual(humpPen.maxSunkM, 0);
  assert.strictEqual(humpPen.isSunken, false);
  const humpR = M.eulerXYZMatrix(humpSnap.points[3], humpSnap.points[4], humpSnap.points[5]);
  for (let iu = 0; iu <= 12; iu++) {
    const lx = -6.3 + (12.6 * iu) / 12;
    for (let iv = 0; iv <= 6; iv++) {
      const ly = -1.55 + (3.1 * iv) / 6;
      const wx = humpSnap.points[0] + humpR[0][0] * lx + humpR[0][1] * ly + humpR[0][2] * (-1.6);
      const wy = humpSnap.points[1] + humpR[1][0] * lx + humpR[1][1] * ly + humpR[1][2] * (-1.6);
      const wz = humpSnap.points[2] + humpR[2][0] * lx + humpR[2][1] * ly + humpR[2][2] * (-1.6);
      const meshZ = M.sampleGroundMeshZ(humpSurf, wx, wy, -1.7);
      assert.ok(wz >= meshZ - 1e-6, `Bottom point sunk below WebGL mesh: wz=${wz.toFixed(4)} < meshZ=${meshZ.toFixed(4)}`);
    }
  }

  // 6. tiltToSlope: false on 6% slope keeps rx=0, ry=0 AND still clears sinking completely (no +8cm cap)
  const steepSurf = makeSyntheticSurf((x) => -1.7 + 0.06 * x);
  const flatModeSnap = M.computeGroundSnappedPointsOnSurface(busBase, steepSurf, -1.7, 0, { avoidSink: true, tiltToSlope: false });
  assert.strictEqual(flatModeSnap.points[3], 0);
  assert.strictEqual(flatModeSnap.points[4], 0);
  const flatModePen = M.computeCuboidGroundPenetration(flatModeSnap.points, steepSurf, -1.7, 0, 0.03);
  assert.strictEqual(flatModePen.maxSunkM, 0);
  assert.strictEqual(flatModePen.isSunken, false);
});

runTest('cvat_bridge_preserves_16_element_cuboid_format', async () => {
  // cvat_bridge.js updateCuboidPoints pads/preserves 16-element cuboid array on save
  let dispatchedPoints = null;
  const brSb = {
    window: null,
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    location: { hostname: 'cvat.edufun.ai', pathname: '/tasks/1/jobs/1' },
    document: { title: 'CVAT', querySelector: () => null },
    __CVAT3DPRO_MATH__: M,
  };
  brSb.window = brSb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'cvat_bridge.js'), 'utf8'), brSb);
  const st16 = { clientID: 7, shapeType: 'cuboid', points: [0, 0, 0, 0, 0, 0, 4.5, 1.9, 1.55, 0, 0, 0, 0, 0, 0, 0] };
  await brSb.__CVAT3DPRO_BRIDGE__.updateCuboidPoints(
    {
      getState: () => ({
        annotation: {
          job: { instance: { dimension: '3d' } },
          player: { frame: { number: 0 } },
          annotations: { states: [st16], activatedStateID: 7 },
          canvas: { instance: { html: () => ({ perspective: { dispatchEvent: (e) => { dispatchedPoints = e.detail.points; } } }) } },
        },
      }),
    },
    st16,
    [1, 2, -0.9, 0, 0, 0, 4.5, 1.9, 1.55],
  );
  assert.strictEqual(dispatchedPoints.length, 16, 'cvat_bridge must preserve 16-element cuboid format for CVAT schema');
  assert.deepStrictEqual(Array.from(dispatchedPoints.slice(0, 9)), [1, 2, -0.9, 0, 0, 0, 4.5, 1.9, 1.55]);
  assert.deepStrictEqual(Array.from(dispatchedPoints.slice(9)), [0, 0, 0, 0, 0, 0, 0]);

  // Verify Nghiêng theo dốc remains wired and Assisted Tracking Auto-Snap is completely removed
  const nudgeSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'keyboard_nudge.js'), 'utf8');
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const smartSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'smart_tools.js'), 'utf8');
  assert.strictEqual(typeof M.computeTrackedBoxAlignment, 'undefined');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(M.DEFAULT_SETTINGS, 'autoTrackOnFrameChange'), false);
  assert.ok(!nudgeSrc.includes("event.code === 'KeyE'"));
  assert.ok(panelSrc.includes('Nghiêng theo dốc') && panelSrc.includes('tiltBoxToGround'));
  assert.ok(!panelSrc.includes('autoTrackOnFrameChange') && !panelSrc.includes("'◎ Bắt'"));
  assert.ok(!smartSrc.includes('trackSnapSelectedBox') && !smartSrc.includes('scheduleAutoTrackForFrame'));
});

runTest('lshape_corner_snap_for_sparse_tracking_cuboids', () => {
  const wrapRad = (a) => {
    let x = Number(a) || 0;
    while (x > Math.PI) x -= Math.PI * 2;
    while (x < -Math.PI) x += Math.PI * 2;
    return x;
  };
  const makeRoadPts = (zFn) => {
    const out = [];
    for (let x = -20; x <= 35; x += 1.2) {
      for (let y = -15; y <= 20; y += 1.2) out.push(x, y, zFn(x, y));
    }
    return out;
  };

  // 1. Sparse 18-pt 12.6x3.2x3.0 bus L-corner + concrete barrier + overhead tree branch + 4% slope
  const busRoad = makeRoadPts((x) => -1.7 + 0.04 * x);
  const trueX = 18.5;
  const trueY = 5.25;
  const trueYaw = (13 * Math.PI) / 180;
  const cT = Math.cos(trueYaw);
  const sT = Math.sin(trueYaw);
  for (let i = 0; i < 12; i++) {
    const ly = -1.55 + (3.0 * i) / 11;
    busRoad.push(trueX + cT * (-6.28) - sT * ly, trueY + sT * (-6.28) + cT * ly, -1.7 + 0.04 * trueX + 0.65);
  }
  for (let i = 1; i <= 6; i++) {
    const lx = -6.2 + i * 0.95;
    busRoad.push(trueX + cT * lx - sT * (-1.58), trueY + sT * lx + cT * (-1.58), -1.7 + 0.04 * trueX + 0.65);
  }
  // Adjacent concrete barrier 1.0m to side + overhead tree branch -> must be excluded
  for (let lx = -6; lx <= 6; lx += 0.4) {
    busRoad.push(trueX + cT * lx - sT * (-2.6), trueY + sT * lx + cT * (-2.6), -1.7 + 0.04 * trueX + 0.55);
  }
  busRoad.push(trueX, trueY, -1.7 + 0.04 * trueX + 3.6);

  const oldBus16 = [
    trueX - Math.cos(trueYaw) * 3.5 + Math.sin(trueYaw) * 0.25,
    trueY - Math.sin(trueYaw) * 3.5 - Math.cos(trueYaw) * 0.25,
    -0.2,
    0,
    0,
    (10 * Math.PI) / 180,
    12.6,
    3.2,
    3.0,
    0, 0, 0, 0, 0, 0, 0,
  ];
  const busRes = M.computeLShapeCornerSnap(new Float32Array(busRoad), oldBus16, { fallbackGroundZ: -1.7 });
  assert.strictEqual(busRes.ok, true);
  assert.strictEqual(busRes.mode, 'L-corner');
  assert.strictEqual(busRes.points.length, 16);
  assert.deepStrictEqual(busRes.points.slice(6, 9), [12.6, 3.2, 3.0]);
  assert.ok(Math.hypot(busRes.points[0] - trueX, busRes.points[1] - trueY) < 0.05);
  assert.ok(Math.abs(wrapRad(busRes.points[5] - trueYaw)) * (180 / Math.PI) < 0.5);
  assert.strictEqual(busRes.tilted, true);

  // 2. Grazing-angle fast car partially outside old box on 4% slope -> < 5cm error & < 0.5deg yaw error
  const carRoad = makeRoadPts((x) => -1.7 + 0.04 * x);
  const cX = 14.2;
  const cY = 4.6;
  const cYaw = (18 * Math.PI) / 180;
  const cC = Math.cos(cYaw);
  const cS = Math.sin(cYaw);
  for (let ly = -0.92; ly <= 0.92; ly += 0.25) {
    carRoad.push(cX + cC * (-2.23) - cS * ly, cY + cS * (-2.23) + cC * ly, -1.7 + 0.04 * cX + 0.6);
  }
  for (let lx = -2.1; lx <= 2.1; lx += 0.35) {
    carRoad.push(cX + cC * lx - cS * (-0.93), cY + cS * lx + cC * (-0.93), -1.7 + 0.04 * cX + 0.6);
  }
  const carRes = M.computeLShapeCornerSnap(
    new Float32Array(carRoad),
    [11.0, 4.0, -0.9, 0, 0, (10 * Math.PI) / 180, 4.5, 1.9, 1.55],
    { fallbackGroundZ: -1.7 },
  );
  assert.strictEqual(carRes.ok, true);
  assert.strictEqual(carRes.mode, 'L-corner');
  assert.ok(Math.hypot(carRes.points[0] - cX, carRes.points[1] - cY) < 0.05);
  assert.ok(Math.abs(wrapRad(carRes.points[5] - cYaw)) * (180 / Math.PI) < 0.5);

  // 3. Car moved completely out of old box with neighboring annotated car behind masked via otherCuboids
  const outRoad = makeRoadPts(() => -1.7);
  for (let ly = -0.92; ly <= 0.92; ly += 0.25) outRoad.push(15.8 - 2.23, 3.5 + ly, -1.1);
  for (let lx = -2.1; lx <= 1.8; lx += 0.35) outRoad.push(15.8 + lx, 3.5 - 0.93, -1.1);
  const otherCar = [8.0, 3.5, -0.9, 0, 0, 0, 4.5, 1.9, 1.55];
  for (let ly = -0.9; ly <= 0.9; ly += 0.3) outRoad.push(5.8, 3.5 + ly, -1.1);
  const outRes = M.computeLShapeCornerSnap(
    new Float32Array(outRoad),
    [12.0, 3.5, -0.9, 0, 0, 0, 4.5, 1.9, 1.55],
    { fallbackGroundZ: -1.7, otherCuboids: [otherCar] },
  );
  assert.strictEqual(outRes.ok, true);
  assert.ok(Math.hypot(outRes.points[0] - 15.8, outRes.points[1] - 3.5) < 0.08);

  // 4. Pure rear bumper only straight ahead (y = 0) -> mode 'bumper', err < 0.04m
  const bumperRoad = makeRoadPts(() => -1.7);
  for (let i = 0; i < 9; i++) {
    const ly = -0.88 + (1.76 * i) / 8;
    bumperRoad.push(18.0 - 2.23, 0.1 + ly, -1.1);
  }
  const bumperRes = M.computeLShapeCornerSnap(
    new Float32Array(bumperRoad),
    [15.5, 0.0, -0.9, 0, 0, 0, 4.5, 1.9, 1.55],
    { fallbackGroundZ: -1.7 },
  );
  assert.strictEqual(bumperRes.ok, true);
  assert.strictEqual(bumperRes.mode, 'bumper');
  assert.ok(Math.hypot(bumperRes.points[0] - 18.0, bumperRes.points[1] - 0.1) < 0.04);

  // 5. Pure sparse side wall only (0.8m dot spacing across 12.0m of 12.6m bus at x=0.2, y=8.4)
  const sideRoad = makeRoadPts(() => -1.7);
  for (let i = 0; i <= 15; i++) {
    const lx = -6.0 + (12.0 * i) / 15;
    sideRoad.push(0.2 + lx, 8.4 - 1.58, -0.9);
  }
  const sideRes = M.computeLShapeCornerSnap(
    new Float32Array(sideRoad),
    [0.0, 7.8, -0.2, 0, 0, 0, 12.6, 3.2, 3.0],
    { fallbackGroundZ: -1.7 },
  );
  assert.strictEqual(sideRes.ok, true);
  assert.strictEqual(sideRes.mode, 'side');
  assert.ok(Math.hypot(sideRes.points[0] - 0.2, sideRes.points[1] - 8.4) < 0.04);

  // 6. Lone noise spike 0.45m in front of 18-pt bus bumper -> err < 0.05m & yaw err < 0.5 deg
  const noisyRoad = busRoad.slice();
  noisyRoad.push(trueX + cT * (-6.75), trueY + sT * (-6.75), -1.7 + 0.04 * trueX + 0.8);
  const noisyRes = M.computeLShapeCornerSnap(new Float32Array(noisyRoad), oldBus16, { fallbackGroundZ: -1.7 });
  assert.strictEqual(noisyRes.ok, true);
  assert.ok(Math.hypot(noisyRes.points[0] - trueX, noisyRes.points[1] - trueY) < 0.05);
  assert.ok(Math.abs(wrapRad(noisyRes.points[5] - trueYaw)) * (180 / Math.PI) < 0.5);

  // 7. Empty occluded region returns ok: false safely without teleporting
  const emptyRes = M.computeLShapeCornerSnap(
    new Float32Array(busRoad),
    [-16, -16, -0.9, 0, 0, 0, 4.5, 1.9, 1.55],
    { fallbackGroundZ: -1.7 },
  );
  assert.strictEqual(emptyRes.ok, false);

  // 8. Wiring checks for KeyA, dock button & smart_tools
  const nudgeSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'keyboard_nudge.js'), 'utf8');
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const smartSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'smart_tools.js'), 'utf8');
  assert.ok(nudgeSrc.includes("event.code === 'KeyA'") && nudgeSrc.includes('snapSelectedLCorner'));
  assert.ok(panelSrc.includes("'⌜ Khớp L'") && panelSrc.includes("'A'"));
  assert.ok(smartSrc.includes('computeLShapeCornerSnap') && smartSrc.includes('snapSelectedLCorner'));
});

runTest('realtime_2d_camera_switch_resize_per_cam_and_hover', () => {
  // 1. Per-camera offset sanitization & clamping
  const sCam = M.sanitizeSettings({
    auto360CamOffsets: {
      CAM02: { yaw: 270, pitch: 40, fov: 30 },
    },
  });
  assert.deepStrictEqual(sCam.auto360CamOffsets.cam02, { yaw: -90, pitch: 25, fov: 45 });

  // 2. Single-card camera numbering uses totalCards (relatedFiles) azimuth
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam01', 0, 6, ['cam01']), 0);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam02', 0, 6, ['cam02']), -60);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam04', 0, 6, ['cam04']), 180);

  // 3. Hover highlighting in drawProjectedCuboidsOnCanvas forces hover outline & label visibility
  const camFront = M.buildAuto360CameraCalib(1920, 1020, 0, 90, 0);
  const drawCalls = [];
  const fakeCtx = {
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    stroke() { drawCalls.push(['stroke', this.strokeStyle, this.lineWidth]); },
    fill() {},
    setLineDash() {},
    strokeRect(...a) { drawCalls.push(['strokeRect', this.strokeStyle, ...a]); },
    fillRect() {},
    fillText(...a) { drawCalls.push(['fillText', ...a]); },
    measureText(t) { return { width: t.length * 7 }; },
  };
  M.drawProjectedCuboidsOnCanvas(
    fakeCtx, 1920, 1020, camFront,
    [{ clientID: 9, label: 'Car', color: '#52c41a', points: [15, 0, -0.5, 0, 0, 0, 4.5, 1.9, 1.55], occluded: false, isActive: false, isLive: false }],
    '3d', true, { hoveredClientID: 9 },
  );
  assert.ok(drawCalls.some((c) => c[0] === 'strokeRect' && c[1] === '#22d3ee'), 'Hover highlight stroke must draw in cyan');
  assert.ok(drawCalls.some((c) => c[0] === 'fillText' && String(c[1]).includes('#9')), 'Hovered compact box must show label badge');

  // 4. Single ContextImage card switching cam01.jpg -> cam02.jpg, resize & per-camera nudge updates synchronously
  const makeEl = (tag) => {
    const classSet = new Set();
    const el = {
      tagName: String(tag).toUpperCase(),
      get className() { return Array.from(classSet).join(' '); },
      set className(v) {
        classSet.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      },
      textContent: '',
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 0,
      offsetHeight: 0,
      width: 0,
      height: 0,
      dataset: {},
      style: {},
      _attrs: {},
      _ctxCalls: [],
      _rect: { left: 100, top: 80, width: 320, height: 180 },
      classList: {
        toggle(c, force) {
          if (force === undefined) {
            if (classSet.has(c)) classSet.delete(c);
            else classSet.add(c);
          } else if (force) classSet.add(c);
          else classSet.delete(c);
        },
        contains(c) { return classSet.has(c); },
      },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      addEventListener() {},
      removeEventListener() {},
      closest(sel) {
        const parts = sel.split(',').map((s) => s.trim().replace(/^\./, ''));
        let cur = el;
        while (cur) {
          if (parts.some((p) => (cur.className || '').split(/\s+/).includes(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      appendChild(ch) { ch.parentElement = el; el.children.push(ch); return ch; },
      append(...args) { args.forEach((a) => el.appendChild(a)); },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      getBoundingClientRect() { return el._rect; },
      getContext() {
        return {
          clearRect(...a) { el._ctxCalls.push(['clearRect', ...a]); },
          save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
          stroke() { el._ctxCalls.push(['stroke']); },
          fill() {},
          setLineDash() {},
          strokeRect(...a) { el._ctxCalls.push(['strokeRect', ...a]); },
          fillRect() {},
          fillText(...a) { el._ctxCalls.push(['fillText', ...a]); },
          measureText(t) { return { width: t.length * 7 }; },
        };
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const matchSel = (node, s) => s.split(',').some((part) => {
          const t = part.trim();
          const cls = (node.className || '').split(/\s+/);
          if (t === '.cvat-context-image-header') return cls.includes('cvat-context-image-header');
          if (t === '.cvat-context-image-wrapper') return cls.includes('cvat-context-image-wrapper');
          if (t === 'canvas.cvat3dpro-proj2d-canvas') return node.tagName === 'CANVAS' && cls.includes('cvat3dpro-proj2d-canvas');
          if (t === '.cvat3dpro-proj-controls') return cls.includes('cvat3dpro-proj-controls');
          if (t === '.cvat3dpro-proj-nudge') return cls.includes('cvat3dpro-proj-nudge');
          if (t === 'canvas.cvat-cuboid-projection-overlay' || t === 'canvas.cvat-cuboid-projection-overlay, .cvat-context-image-proj-controls') {
            return (node.tagName === 'CANVAS' && cls.includes('cvat-cuboid-projection-overlay')) || cls.includes('cvat-context-image-proj-controls');
          }
          if (t.includes(':not(.cvat3dpro-proj2d-canvas)')) {
            return node.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
          }
          return false;
        });
        const walk = (node) => {
          for (const ch of node.children) {
            if (matchSel(ch, sel)) res.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return res;
      },
    };
    return el;
  };

  const body = makeEl('body');
  body._rect = { left: 0, top: 0, width: 1400, height: 900 };
  const card = makeEl('div');
  card.className = 'cvat-context-image-wrapper';
  const hdr = makeEl('div');
  hdr.className = 'cvat-context-image-header';
  hdr.textContent = 'cam01.jpg';
  const origCanvas = makeEl('canvas');
  origCanvas.width = 1920;
  origCanvas.height = 1020;
  origCanvas._rect = { left: 100, top: 80, width: 320, height: 180 };
  card.append(hdr, origCanvas);
  body.appendChild(card);

  const liveSettings = M.sanitizeSettings({ auto360Fallback: true, auto360FovDeg: 90 });
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    document: {
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => makeEl(t),
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      storageGet: async () => ({}),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false }),
      get3DRuntime: () => ({ frameFilename: 'f001.pcd', relatedFiles: 6, activatedStateID: 1, canvasInstance: {} }),
      getSettings: () => liveSettings,
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [
        { clientID: 1, label: 'Car', color: '#22d3ee', points: [15, 0, -0.5, 0, 0, 0, 4.5, 1.9, 1.55], occluded: false, isActive: true, isLive: false },
      ],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);

  // Render on cam01 (front, sees box at [15, 0])
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true);
  assert.deepStrictEqual(Array.from(sb.__CVAT3DPRO_PROJ2D__.getActiveCameraKeys()), ['cam01']);
  assert.strictEqual(hdr.querySelectorAll('.cvat3dpro-proj-nudge').length, 2);

  // Switch ContextImage dropdown to cam02 (now facing -60 deg, box [15, 0] is still inside FOV vs switching key)
  hdr.textContent = 'cam02.jpg';
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true, 'Switching camera image on same frame must trigger immediate re-projection');
  assert.deepStrictEqual(Array.from(sb.__CVAT3DPRO_PROJ2D__.getActiveCameraKeys()), ['cam02']);
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), false);

  // Split-pane resize without canvas pixel-size change must reposition overlay immediately
  origCanvas._rect = { left: 220, top: 120, width: 400, height: 225 };
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true, 'Panel split/resize must resync overlay bounds synchronously');
  const ov = card.querySelector('canvas.cvat3dpro-proj2d-canvas');
  assert.strictEqual(ov.style.left, '220px');
  assert.strictEqual(ov.style.width, '400px');

  // Verify clean concise README without developer changelog phrases
  const readmeSrc = fs.readFileSync(path.join(EXT_DIR, 'README.md'), 'utf8');
  assert.ok(!readmeSrc.includes('Sutherland-Hodgman') && !readmeSrc.includes('Zhang Closeness') && !readmeSrc.includes('aC3pColor'));
});

runTest('ground_surface_rejects_under_road_multipath_craters', () => {
  const zTrue = (x, y) => -1.70 + 0.03 * x - 0.02 * y;
  const pts = [];

  // Realistic concentric LiDAR scan-ring arcs from r=3m to r=26m
  for (let r = 3.0; r <= 26.0; r += 0.85) {
    const steps = Math.max(48, Math.round((2 * Math.PI * r) / 0.25));
    for (let i = 0; i < steps; i++) {
      const th = (2 * Math.PI * i) / steps;
      const x = r * Math.cos(th);
      const y = r * Math.sin(th);
      // Trap 2: wheel-occluded gap under car #2 at (-9.5..-8.5, 3.5..4.5)
      if (x >= -9.5 && x <= -8.5 && y >= 3.5 && y <= 4.5) continue;
      // Trap 3: wet-asphalt 2-cell dip at (4..6, -6..-5)
      if (x >= 4.0 && x <= 6.0 && y >= -6.0 && y <= -5.0) continue;
      pts.push(x, y, zTrue(x, y));
    }
  }

  // Trap 1: Under car #1 at (8.2, 2.2) — real road arc dots exist AND 5 multipath ghost dots sit -0.14m below
  for (let gx = 7.2; gx <= 9.2; gx += 0.4) {
    for (let gy = 1.6; gy <= 2.8; gy += 0.4) {
      pts.push(gx, gy, zTrue(gx, gy) + 0.85); // vehicle body
    }
  }
  for (let i = 0; i < 5; i++) {
    const mx = 8.15 + i * 0.12;
    const my = 2.15 + i * 0.08;
    pts.push(mx, my, zTrue(mx, my) - 0.14);
  }

  // Trap 2: Under car #2 at (-9, 4) — NO road dots in (-9.5..-8.5, 3.5..4.5), ONLY 6 multipath dots -0.13m below + car above
  for (let gx = -9.4; gx <= -8.6; gx += 0.35) {
    for (let gy = 3.6; gy <= 4.4; gy += 0.35) {
      pts.push(gx, gy, zTrue(gx, gy) + 0.90);
    }
  }
  for (let i = 0; i < 6; i++) {
    const mx = -9.3 + i * 0.12;
    const my = 3.8 + i * 0.06;
    pts.push(mx, my, zTrue(mx, my) - 0.13);
  }

  // Trap 3: Open 2-cell wet-asphalt multipath dip at (4.5, -5.5) & (5.5, -5.5) at -0.11m below road
  for (let i = 0; i < 8; i++) {
    const mx = 4.2 + i * 0.22;
    const my = -5.5 + (i % 2) * 0.15;
    pts.push(mx, my, zTrue(mx, my) - 0.11);
  }

  const surf = M.buildGroundSurfaceModel(new Float32Array(pts));
  assert.strictEqual(surf.ok, true);

  const zCar1 = M.sampleGroundSurfaceZ(surf, 8.3, 2.3);
  const zCar2 = M.sampleGroundSurfaceZ(surf, -9.0, 4.0);
  const zWet = M.sampleGroundSurfaceZ(surf, 5.0, -5.5);
  assert.ok(Math.abs(zCar1 - zTrue(8.3, 2.3)) < 0.025, `Co-located multipath crater under car #1: diff=${(zCar1 - zTrue(8.3, 2.3)).toFixed(4)}m`);
  assert.ok(Math.abs(zCar2 - zTrue(-9.0, 4.0)) < 0.025, `Occluded multipath crater under car #2: diff=${(zCar2 - zTrue(-9.0, 4.0)).toFixed(4)}m`);
  assert.ok(Math.abs(zWet - zTrue(5.0, -5.5)) < 0.025, `Wet-asphalt 2-cell multipath crater: diff=${(zWet - zTrue(5.0, -5.5)).toFixed(4)}m`);

  // Verify zero downward craters > 4cm across the entire scanned area (r in [4..22])
  let craterCount = 0;
  for (let y = -18; y <= 18; y += 1.0) {
    for (let x = -18; x <= 18; x += 1.0) {
      const r = Math.hypot(x, y);
      if (r < 4 || r > 22) continue;
      const sz = M.sampleGroundSurfaceZ(surf, x, y);
      if (zTrue(x, y) - sz > 0.04) craterCount++;
    }
  }
  assert.strictEqual(craterCount, 0, `Expected 0 ground craters > 4cm, found ${craterCount}`);
});

runTest('vf7_auto360_rig_direction_fov_clipping_and_header_fallback', () => {
  // 1. VF 7-cam rig detection vs generic rings
  const specCam01 = M.inferAuto360CameraSpec('cam01', 0, 2, ['cam01', 'cam03'], 'pointcloud/s05f05.pcd');
  const specCam03 = M.inferAuto360CameraSpec('cam03', 1, 2, ['cam01', 'cam03'], 'pointcloud/s05f05.pcd');
  assert.strictEqual(specCam01.rigPreset, 'vf7');
  assert.strictEqual(specCam03.rigPreset, 'vf7');
  assert.ok(Math.abs(specCam01.azimuthDeg - (-90)) < 0.5 && Math.abs(specCam01.fovDeg - 90.07) < 0.2);
  assert.ok(Math.abs(specCam03.azimuthDeg - (-89.4)) < 0.5 && Math.abs(specCam03.fovDeg - 52.7) < 0.2);

  // Generic 4-cam and 6-cam sequential rigs must NOT trigger VF preset
  const gen4 = M.inferAuto360CameraSpec('cam01', 0, 4, ['cam01', 'cam02', 'cam03', 'cam04'], 'f001.pcd');
  const gen6 = M.inferAuto360CameraSpec('cam03', 2, 6, ['cam01', 'cam02', 'cam03', 'cam04', 'cam05', 'cam06'], 'f001.pcd');
  assert.strictEqual(gen4.rigPreset, 'generic');
  assert.strictEqual(gen6.rigPreset, 'generic');

  // 2. VF cam01 & cam03 point along -Y forward: ahead sedan projects centered, side car is excluded
  const cal1 = M.buildAuto360CameraCalib(1920, 1020, specCam01.azimuthDeg, specCam01.fovDeg, specCam01.pitchDeg, {
    rollDeg: specCam01.rollDeg, pos: specCam01.pos, dist: specCam01.dist, cxRatio: specCam01.cxRatio, cyRatio: specCam01.cyRatio,
  });
  const cal3 = M.buildAuto360CameraCalib(1920, 1020, specCam03.azimuthDeg, specCam03.fovDeg, specCam03.pitchDeg, {
    rollDeg: specCam03.rollDeg, pos: specCam03.pos, dist: specCam03.dist, cxRatio: specCam03.cxRatio, cyRatio: specCam03.cyRatio,
  });
  const aheadPt = [-0.5, -18.7, -0.8];
  const p1Ahead = M.projectCamPoint(M.worldToCamPoint(aheadPt, cal1.T), cal1, 1, 1);
  const p3Ahead = M.projectCamPoint(M.worldToCamPoint(aheadPt, cal3.T), cal3, 1, 1);
  assert.ok(p1Ahead && Math.abs(p1Ahead[0] - 960) < 120 && Math.abs(p1Ahead[1] - 540) < 120, `cam01 ahead proj=${p1Ahead}`);
  assert.ok(p3Ahead && Math.abs(p3Ahead[0] - 1020) < 150 && Math.abs(p3Ahead[1] - 580) < 150, `cam03 ahead proj=${p3Ahead}`);

  const sidePt = [9.2, -2.1, -0.8];
  const p1Side = M.projectCamPoint(M.worldToCamPoint(sidePt, cal1.T), cal1, 1, 1);
  const p3Side = M.projectCamPoint(M.worldToCamPoint(sidePt, cal3.T), cal3, 1, 1);
  assert.ok(!p1Side || p1Side[0] < 0 || p1Side[0] > 1920, `Side car must fall outside cam01 FOV, got ${p1Side}`);
  assert.ok(!p3Side || p3Side[0] < 0 || p3Side[0] > 1920, `Side car must fall outside cam03 tele FOV, got ${p3Side}`);

  // 3. Global yaw offset rotates camera aim and mount offset consistently
  const calYawRot = M.buildAuto360CameraCalib(1920, 1020, M.normalizeYawDeg(specCam01.azimuthDeg + 90), specCam01.fovDeg, specCam01.pitchDeg, {
    rollDeg: specCam01.rollDeg, pos: specCam01.pos, dist: specCam01.dist, cxRatio: specCam01.cxRatio, cyRatio: specCam01.cyRatio, globalYawOffsetDeg: 90,
  });
  const pPlusX = M.projectCamPoint(M.worldToCamPoint([18.7, -0.5, -0.8], calYawRot.T), calYawRot, 1, 1);
  assert.ok(pPlusX && Math.abs(pPlusX[0] - 960) < 140 && Math.abs(pPlusX[1] - 540) < 140, `+90 yaw offset must aim cam01 along +X`);

  // 4. Analytic near-plane edge clipping + displayWidth stroke scaling
  const clippedEdge = M.projectEdgePolylines([0, 0, -0.5], [0, 0, 5.0], M.buildAuto360CameraCalib(1920, 1020, 0, 90, 0), 1, 1);
  assert.ok(clippedEdge.length === 1 && clippedEdge[0].length >= 2, 'Edge crossing zc=MIN_DEPTH_M must clip cleanly into visible polyline');

  const drawLogs = [];
  const fakeCtx = {
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    stroke() { drawLogs.push(['stroke', this.lineWidth]); },
    fill() {},
    setLineDash(d) { drawLogs.push(['dash', ...d]); },
    strokeRect() { drawLogs.push(['strokeRect', this.lineWidth]); },
    fillRect() {},
    fillText() {},
    measureText(t) { return { width: t.length * 7 }; },
  };
  M.drawProjectedCuboidsOnCanvas(
    fakeCtx, 1920, 1020, cal1,
    [{ clientID: 7, label: 'Car', color: '#ff4d4f', points: [-0.5, -18.7, -0.8, 0, 0, -Math.PI / 2, 4.4, 1.9, 1.5], occluded: false, isActive: false, isLive: false }],
    '3d+2d', true, { displayWidth: 340 },
  );
  const maxStrokeW = Math.max(...drawLogs.filter((d) => d[0] === 'stroke').map((d) => d[1]));
  assert.ok(maxStrokeW >= 4.0, `Expected crisp upscaled strokeWidth on 340px card, got ${maxStrokeW}`);

  // 5. projection2d_overlay.js multi-card rig discovery & custom card header fallback
  const makeEl = (tag) => {
    const classSet = new Set();
    const el = {
      tagName: String(tag).toUpperCase(),
      get className() { return Array.from(classSet).join(' '); },
      set className(v) {
        classSet.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      },
      textContent: '',
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0, offsetTop: 0, offsetWidth: 0, offsetHeight: 0,
      width: 0, height: 0,
      dataset: {}, style: {}, _attrs: {}, _ctxCalls: [],
      _rect: { left: 100, top: 80, width: 350, height: 186 },
      classList: {
        toggle(c, force) {
          if (force === undefined) {
            if (classSet.has(c)) classSet.delete(c);
            else classSet.add(c);
          } else if (force) classSet.add(c);
          else classSet.delete(c);
        },
        contains(c) { return classSet.has(c); },
      },
      contains(node) {
        if (node === el) return true;
        return el.children.some((c) => c.contains(node));
      },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      addEventListener() {}, removeEventListener() {},
      closest(sel) {
        const parts = sel.split(',').map((s) => s.trim().replace(/^\./, ''));
        let cur = el;
        while (cur) {
          if (parts.some((p) => (cur.className || '').split(/\s+/).includes(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      appendChild(ch) { ch.parentElement = el; el.children.push(ch); return ch; },
      append(...args) { args.forEach((a) => el.appendChild(a)); },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      getBoundingClientRect() { return el._rect; },
      getContext() {
        return {
          clearRect() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
          stroke() { el._ctxCalls.push(['stroke', this.lineWidth]); },
          fill() {}, setLineDash() {}, strokeRect() {}, fillRect() {}, fillText() {},
          measureText(t) { return { width: t.length * 7 }; },
        };
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const matchSel = (node, s) => s.split(',').some((part) => {
          const t = part.trim();
          const cls = (node.className || '').split(/\s+/);
          if (t === '.cvat-context-image-header') return cls.includes('cvat-context-image-header');
          if (t === '.cvat-context-image-wrapper') return cls.includes('cvat-context-image-wrapper');
          if (t === 'canvas.cvat3dpro-proj2d-canvas') return node.tagName === 'CANVAS' && cls.includes('cvat3dpro-proj2d-canvas');
          if (t === '.cvat3dpro-proj-controls') return cls.includes('cvat3dpro-proj-controls');
          if (t === '.cvat3dpro-proj-btn') return cls.includes('cvat3dpro-proj-btn');
          if (t === '.cvat3dpro-proj-toggle') return cls.includes('cvat3dpro-proj-toggle');
          if (t === 'canvas.cvat-cuboid-projection-overlay' || t === 'canvas.cvat-cuboid-projection-overlay, .cvat-context-image-proj-controls') {
            return (node.tagName === 'CANVAS' && cls.includes('cvat-cuboid-projection-overlay')) || cls.includes('cvat-context-image-proj-controls');
          }
          if (t.includes(':not(.cvat3dpro-proj2d-canvas)')) {
            return node.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
          }
          return false;
        });
        const walk = (node) => {
          for (const ch of node.children) {
            if (matchSel(ch, sel)) res.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return res;
      },
    };
    return el;
  };

  const body = makeEl('body');
  const card1 = makeEl('div'); card1.className = 'cvat-context-image-wrapper';
  const hdr1 = makeEl('div'); hdr1.className = 'custom-card-title'; hdr1.textContent = 'cam01';
  const can1 = makeEl('canvas'); can1.width = 1920; can1.height = 1020;
  card1.append(hdr1, can1);
  const card3 = makeEl('div'); card3.className = 'cvat-context-image-wrapper';
  const hdr3 = makeEl('div'); hdr3.className = 'custom-card-title'; hdr3.textContent = 'cam03';
  const can3 = makeEl('canvas'); can3.width = 1920; can3.height = 1020;
  card3.append(hdr3, can3);
  body.append(card1, card3);

  const liveSettings = M.sanitizeSettings({ auto360Fallback: true });
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {}, addEventListener: () => {}, removeEventListener: () => {}, requestAnimationFrame: () => 1,
    document: {
      body, addEventListener: () => {}, removeEventListener: () => {},
      createElement: (t) => makeEl(t),
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      storageGet: async () => ({}), storageSet: async () => true, fetchLocalHttp: async () => ({ ok: false }),
      get3DRuntime: () => ({ frameFilename: 'pointcloud/s05f05.pcd', relatedFiles: 7, activatedStateID: 1, canvasInstance: {} }),
      getSettings: () => liveSettings,
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [
        { clientID: 1, label: 'Car', color: '#ff4d4f', points: [-0.5, -18.7, -0.8, 0, 0, -Math.PI / 2, 4.4, 1.9, 1.5], occluded: false, isActive: true, isLive: false },
      ],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true);
  assert.deepStrictEqual(Array.from(sb.__CVAT3DPRO_PROJ2D__.getActiveCameraKeys()), ['cam01', 'cam03']);
  assert.ok(hdr1.querySelector('.cvat3dpro-proj-controls'), 'Header fallback must mount controls onto custom card header for cam01');
  assert.ok(hdr3.querySelector('.cvat3dpro-proj-controls'), 'Header fallback must mount controls onto custom card header for cam03');
  const ov1 = card1.querySelector('canvas.cvat3dpro-proj2d-canvas');
  const ov3 = card3.querySelector('canvas.cvat3dpro-proj2d-canvas');
  assert.ok(ov1 && ov1._ctxCalls.some((c) => c[0] === 'stroke'), 'cam01 must project ahead car along -Y');
  assert.ok(ov3 && ov3._ctxCalls.some((c) => c[0] === 'stroke'), 'cam03 must project ahead car along -Y');
});

runTest('ground_surface_perimeter_past_obstacles_and_medians', () => {
  // Crowned road: ego carriageway z ~ -1.73, left-front across wide bush median (x=8..15) drops smoothly to z ~ -2.38 at (26.4, -19.3)
  const trueZFn = (x, y) => {
    const t = Math.max(0, Math.min(1, (x - 4) / 24));
    return -1.73 - 0.004 * (-y) - 0.58 * t;
  };
  const pts = [];
  for (let r = 3.0; r <= 38.0; r += 1.0) {
    const steps = Math.max(48, Math.round((2 * Math.PI * r) / 0.45));
    for (let i = 0; i < steps; i++) {
      const th = (2 * Math.PI * i) / steps;
      const x = r * Math.cos(th);
      const y = r * Math.sin(th);
      // Wide obstacle + median shadow zone blocking direct BFS along left-front (x in 7..17)
      if (x >= 7.0 && x <= 17.0 && y <= -2.0 && y >= -30.0) continue;
      // Sparse outer gap around pedestrian standing at (26.4, -19.3)
      if (Math.hypot(x - 26.4, y + 19.3) <= 1.2) continue;
      pts.push(x, y, trueZFn(x, y));
    }
  }
  // Raised median / curb strip (+18 cm above local road) + tall bushes at x = 8..13
  for (let x = 8.0; x <= 13.0; x += 0.6) {
    for (let y = -28.0; y <= -4.0; y += 0.8) {
      pts.push(x, y, trueZFn(x, y) + 0.18);
      if (x >= 9.0 && x <= 12.0) pts.push(x, y, trueZFn(x, y) + 0.85);
    }
  }
  // Parked cars along ego carriageway edge at (4, -10) and (4, -18)
  for (const cyCar of [-10.0, -18.0]) {
    for (let x = 3.0; x <= 5.0; x += 0.4) {
      for (let y = cyCar - 2.0; y <= cyCar + 2.0; y += 0.5) {
        pts.push(x, y, trueZFn(x, y) + 0.25);
        pts.push(x, y, trueZFn(x, y) + 1.05);
      }
    }
  }
  // Pedestrian cluster at (26.4, -19.3), feet at trueZFn(26.4, -19.3)
  const pedRoadZ = trueZFn(26.4, -19.3);
  for (let pz = 0.05; pz <= 1.65; pz += 0.18) {
    pts.push(26.4, -19.3, pedRoadZ + pz);
    pts.push(26.55, -19.25, pedRoadZ + pz);
  }

  const surf = M.buildGroundSurfaceModel(new Float32Array(pts));
  assert.strictEqual(surf.ok, true);
  const estPedZ = M.sampleGroundSurfaceZ(surf, 26.4, -19.3);
  assert.ok(
    Math.abs(estPedZ - pedRoadZ) < 0.06,
    `Perimeter ground past median & cars must match road (<6cm): trueZ=${pedRoadZ.toFixed(3)} estZ=${estPedZ.toFixed(3)} err=${((estPedZ - pedRoadZ) * 100).toFixed(1)}cm`,
  );

  // Verify zero false sunken alert on a pedestrian standing on that road
  const pedBox = [26.4, -19.3, pedRoadZ + 0.85, 0, 0, 0, 0.7, 0.7, 1.7];
  const pen = M.computeCuboidGroundPenetration(pedBox, surf, surf.seedZ, 0, 0.03);
  assert.strictEqual(pen.isSunken, false, `Pedestrian on perimeter road must NOT trigger false sink: maxSunkM=${pen.maxSunkM}`);

  // Optional real s05f05.bin regression verification
  const realS05Path = process.env.CVAT3DPRO_SAMPLE_S05F05 || '';
  if (realS05Path && fs.existsSync(realS05Path)) {
    const buf = fs.readFileSync(realS05Path);
    const floats = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    const rn = Math.floor(floats.length / 4);
    const rPos = new Float32Array(rn * 3);
    for (let i = 0; i < rn; i++) {
      rPos[i * 3] = floats[i * 4];
      rPos[i * 3 + 1] = floats[i * 4 + 1];
      rPos[i * 3 + 2] = floats[i * 4 + 2];
    }
    const rSurf = M.buildGroundSurfaceModel(rPos);
    assert.strictEqual(rSurf.ok, true);
    const rEstPedZ = M.sampleGroundSurfaceZ(rSurf, 26.4, -19.3);
    const errCm = Math.abs(rEstPedZ - (-2.408)) * 100;
    assert.ok(errCm < 6.0, `Real s05f05 ground at r=32.6m (26.4,-19.3) expected ~ -2.408m (<6cm), got ${rEstPedZ.toFixed(3)}m (${errCm.toFixed(1)}cm)`);
  }
});

runTest('active_cuboid_camera_glow_and_bring_to_top', () => {
  // 1. Settings sanitization for active camera glow & auto-focus
  const sDef = M.sanitizeSettings({});
  assert.strictEqual(sDef.highlightActiveCameraCard, true);
  assert.strictEqual(sDef.autoFocusActiveCamera, true);
  const sOff = M.sanitizeSettings({ highlightActiveCameraCard: false, autoFocusActiveCamera: false });
  assert.strictEqual(sOff.highlightActiveCameraCard, false);
  assert.strictEqual(sOff.autoFocusActiveCamera, false);

  // 2. rankCamerasForCuboid ranks VF 7-cam rig accurately
  const vfKeys = ['cam01', 'cam03', 'cam05', 'cam06', 'cam07', 'cam08', 'cam09'];
  const vfCams = {};
  vfKeys.forEach((ck, idx) => {
    const spec = M.inferAuto360CameraSpec(ck, idx, 7, vfKeys, 'pointcloud/s05f05.pcd');
    vfCams[ck] = M.buildAuto360CameraCalib(1920, 1020, spec.azimuthDeg, spec.fovDeg, spec.pitchDeg, {
      rollDeg: spec.rollDeg, pos: spec.pos, dist: spec.dist, cxRatio: spec.cxRatio, cyRatio: spec.cyRatio,
    });
  });

  const aheadRank = M.rankCamerasForCuboid({ points: [-0.5, -18.7, -0.8, 0, 0, -Math.PI / 2, 4.4, 1.9, 1.5] }, vfCams);
  assert.ok(aheadRank.visibleKeys.includes('cam01') && aheadRank.visibleKeys.includes('cam03'), `Ahead car must appear in cam01/cam03: ${aheadRank.visibleKeys}`);
  assert.ok(!aheadRank.visibleKeys.includes('cam09'), 'Ahead car must not appear in rear cam09');

  const rearRank = M.rankCamerasForCuboid({ points: [0.2, 16.0, -0.8, 0, 0, Math.PI / 2, 4.4, 1.9, 1.5] }, vfCams);
  assert.strictEqual(rearRank.bestCamKey, 'cam09', `Rear car best camera expected cam09, got ${rearRank.bestCamKey}`);

  const frontLeftRank = M.rankCamerasForCuboid({ points: [12.0, -7.0, -0.8, 0, 0, -Math.PI / 2, 4.4, 1.9, 1.5] }, vfCams);
  assert.strictEqual(frontLeftRank.bestCamKey, 'cam06', `Front-left car best camera expected cam06, got ${frontLeftRank.bestCamKey}`);

  // 3. Glow, badge & React contextImageOffset bring-to-top promotion + gallery reorder
  const makeEl = (tag) => {
    const classSet = new Set();
    const el = {
      tagName: String(tag).toUpperCase(),
      get className() { return Array.from(classSet).join(' '); },
      set className(v) {
        classSet.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      },
      textContent: '',
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0, offsetTop: 0, offsetWidth: 0, offsetHeight: 0,
      width: 0, height: 0,
      dataset: {}, style: {}, _attrs: {},
      _rect: { left: 100, top: 0, width: 350, height: 186 },
      classList: {
        add(...cs) { cs.forEach((c) => c && classSet.add(c)); },
        remove(...cs) { cs.forEach((c) => classSet.delete(c)); },
        toggle(c, force) {
          if (force === undefined) {
            if (classSet.has(c)) classSet.delete(c);
            else classSet.add(c);
          } else if (force) classSet.add(c);
          else classSet.delete(c);
        },
        contains(c) { return classSet.has(c); },
      },
      contains(node) {
        if (node === el) return true;
        return el.children.some((c) => c.contains(node));
      },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      addEventListener() {}, removeEventListener() {},
      closest(sel) {
        const parts = sel.split(',').map((s) => s.trim().replace(/^\./, ''));
        let cur = el;
        while (cur) {
          if (parts.some((p) => (cur.className || '').split(/\s+/).includes(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      appendChild(ch) { ch.parentElement = el; el.children.push(ch); return ch; },
      append(...args) { args.forEach((a) => el.appendChild(a)); },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      getBoundingClientRect() { return el._rect; },
      getContext() {
        return {
          clearRect() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
          stroke() {}, fill() {}, setLineDash() {}, strokeRect() {}, fillRect() {}, fillText() {},
          measureText(t) { return { width: t.length * 7 }; },
        };
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const matchSel = (node, s) => s.split(',').some((part) => {
          const t = part.trim();
          const cls = (node.className || '').split(/\s+/);
          if (t === '.cvat-context-image-header') return cls.includes('cvat-context-image-header');
          if (t === '.cvat-context-image-wrapper') return cls.includes('cvat-context-image-wrapper');
          if (t === '.react-grid-item') return cls.includes('react-grid-item');
          if (t === '.cvat-context-image-gallery-items') return cls.includes('cvat-context-image-gallery-items');
          if (t === '.cvat-context-image-gallery-item') return cls.includes('cvat-context-image-gallery-item');
          if (t === '.cvat-context-image-gallery-item-name') return cls.includes('cvat-context-image-gallery-item-name');
          if (t === 'canvas.cvat3dpro-proj2d-canvas') return node.tagName === 'CANVAS' && cls.includes('cvat3dpro-proj2d-canvas');
          if (t === '.cvat3dpro-cam-hit') return cls.includes('cvat3dpro-cam-hit');
          if (t === '.cvat3dpro-cam-primary') return cls.includes('cvat3dpro-cam-primary');
          if (t === '.cvat3dpro-cam-hit-badge') return cls.includes('cvat3dpro-cam-hit-badge');
          if (t === '.cvat3dpro-gallery-reordered') return cls.includes('cvat3dpro-gallery-reordered');
          if (t === '.cvat3dpro-proj-controls') return cls.includes('cvat3dpro-proj-controls');
          if (t === '.cvat3dpro-proj-btn') return cls.includes('cvat3dpro-proj-btn');
          if (t === '.cvat3dpro-proj-toggle') return cls.includes('cvat3dpro-proj-toggle');
          if (t === 'canvas.cvat-cuboid-projection-overlay' || t === 'canvas.cvat-cuboid-projection-overlay, .cvat-context-image-proj-controls') {
            return (node.tagName === 'CANVAS' && cls.includes('cvat-cuboid-projection-overlay')) || cls.includes('cvat-context-image-proj-controls');
          }
          if (t.includes(':not(.cvat3dpro-proj2d-canvas)')) {
            return node.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
          }
          return false;
        });
        const walk = (node) => {
          for (const ch of node.children) {
            if (matchSel(ch, sel)) res.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return res;
      },
    };
    return el;
  };

  const contextImageData = {};
  vfKeys.forEach((ck) => { contextImageData[`${ck}.jpg`] = { width: 1920, height: 1020 }; });
  const sortedRigNames = Object.keys(contextImageData).sort();

  const wireCardReact = (hdr, origCanvas, initialOffset) => {
    const offsetHook = {
      memoizedState: initialOffset,
      queue: {
        dispatch(nextOff) {
          offsetHook.memoizedState = nextOff;
          hdr.textContent = sortedRigNames[nextOff];
        },
      },
      next: null,
    };
    const dataHook = { memoizedState: contextImageData, next: offsetHook };
    return { memoizedState: dataHook, return: null };
  };

  const body = makeEl('body');
  const rgl1 = makeEl('div'); rgl1.className = 'react-grid-item';
  const cardTop = makeEl('div'); cardTop.className = 'cvat-context-image-wrapper';
  cardTop._rect = { left: 1000, top: 80, width: 350, height: 186 };
  const hdrTop = makeEl('div'); hdrTop.className = 'cvat-context-image-header'; hdrTop.textContent = 'cam01.jpg';
  const canTop = makeEl('canvas'); canTop.width = 1920; canTop.height = 1020;
  cardTop.append(hdrTop, canTop);
  cardTop.__reactFiber$mock = wireCardReact(hdrTop, canTop, 0);
  rgl1.appendChild(cardTop);

  const rgl2 = makeEl('div'); rgl2.className = 'react-grid-item';
  const cardBot = makeEl('div'); cardBot.className = 'cvat-context-image-wrapper';
  cardBot._rect = { left: 1000, top: 290, width: 350, height: 186 };
  const hdrBot = makeEl('div'); hdrBot.className = 'cvat-context-image-header'; hdrBot.textContent = 'cam05.jpg';
  const canBot = makeEl('canvas'); canBot.width = 1920; canBot.height = 1020;
  cardBot.append(hdrBot, canBot);
  cardBot.__reactFiber$mock = wireCardReact(hdrBot, canBot, 2); // sortedRigNames[2] === 'cam05.jpg'
  rgl2.appendChild(cardBot);

  const galleryWrap = makeEl('div'); galleryWrap.className = 'cvat-context-image-gallery-items';
  const galCam01 = makeEl('div'); galCam01.className = 'cvat-context-image-gallery-item';
  const gn1 = makeEl('span'); gn1.className = 'cvat-context-image-gallery-item-name'; gn1.textContent = 'cam01.jpg';
  const gc1 = makeEl('canvas'); gc1.width = 1920; gc1.height = 1020;
  galCam01.append(gn1, gc1);
  const galCam05 = makeEl('div'); galCam05.className = 'cvat-context-image-gallery-item';
  const gn5 = makeEl('span'); gn5.className = 'cvat-context-image-gallery-item-name'; gn5.textContent = 'cam05.jpg';
  const gc5 = makeEl('canvas'); gc5.width = 1920; gc5.height = 1020;
  galCam05.append(gn5, gc5);
  galleryWrap.append(galCam01, galCam05);

  body.append(rgl1, rgl2, galleryWrap);

  let activeID = 11;
  const mockCuboids = [
    // Cuboid #11 at rear-left (only seen in cam05)
    { clientID: 11, label: 'Car', color: '#ff4d4f', points: [10.0, 10.5, -0.8, 0, 0, 0, 4.4, 1.9, 1.5], occluded: false },
    // Cuboid #22 straight behind (only seen in cam09)
    { clientID: 22, label: 'Car', color: '#38bdf8', points: [0.2, 16.0, -0.8, 0, 0, 0, 4.4, 1.9, 1.5], occluded: false },
  ];

  const liveSettings = M.sanitizeSettings({ auto360Fallback: true, highlightActiveCameraCard: true, autoFocusActiveCamera: true });
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {}, addEventListener: () => {}, removeEventListener: () => {}, requestAnimationFrame: () => 1,
    document: {
      body, addEventListener: () => {}, removeEventListener: () => {},
      createElement: (t) => makeEl(t),
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      storageGet: async () => ({}), storageSet: async () => true, fetchLocalHttp: async () => ({ ok: false }),
      get3DRuntime: () => ({ frameFilename: 'pointcloud/s05f05.pcd', relatedFiles: 7, activatedStateID: activeID, canvasInstance: {} }),
      getSettings: () => liveSettings,
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => mockCuboids.map((c) => ({ ...c, isActive: c.clientID === activeID, isLive: false })),
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);

  // Selecting #11 (rear-left -> cam05) swaps top slot (cam01 <-> cam05) cleanly
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(hdrTop.textContent, 'cam05.jpg', 'cam05 must swap into the top camera slot when #11 is selected');
  assert.strictEqual(hdrBot.textContent, 'cam01.jpg', 'Old top camera cam01 must swap into bottom slot');
  // Next sync renders highlights on the swapped DOM
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.ok(cardTop.classList.contains('cvat3dpro-cam-primary'), 'Top card showing cam05 must glow primary');
  assert.ok(rgl1.classList.contains('cvat3dpro-cam-primary'), 'RGL wrapper of primary card must carry glow class');
  const badgeTop = cardTop.querySelector('.cvat3dpro-cam-hit-badge');
  assert.ok(badgeTop && badgeTop.textContent.includes('#11'), `Primary badge must reference #11, got ${badgeTop && badgeTop.textContent}`);
  assert.ok(!cardBot.classList.contains('cvat3dpro-cam-hit'), 'Non-visible cam01 card must not glow');
  assert.ok(galleryWrap.classList.contains('cvat3dpro-gallery-reordered') && galCam05.classList.contains('cvat3dpro-cam-primary'), 'Gallery must reorder and highlight cam05');

  // Selecting #22 (rear -> cam09, not currently in open cards) switches top slot directly to cam09
  activeID = 22;
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(hdrTop.textContent, 'cam09.jpg', 'cam09 must be loaded into top slot when selected cuboid is behind ego');
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.ok(cardTop.classList.contains('cvat3dpro-cam-primary'));

  // Deselecting clears all glows, badges & gallery reordering
  activeID = null;
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(body.querySelectorAll('.cvat3dpro-cam-hit').length, 0);
  assert.strictEqual(body.querySelectorAll('.cvat3dpro-cam-hit-badge').length, 0);
  assert.strictEqual(galleryWrap.classList.contains('cvat3dpro-gallery-reordered'), false);

  // Verify Tab 2D UI & CSS wiring
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_styles.css'), 'utf8');
  assert.ok(panelSrc.includes('highlightActiveCameraCard') && panelSrc.includes('autoFocusActiveCamera'));
  assert.ok(cssSrc.includes('cvat3dpro-cam-primary') && cssSrc.includes('cvat3dpro-gallery-reordered') && cssSrc.includes('cvat3dproCamGlow'));
});

runTest('cvat_issues_wired_to_Q_and_dock_badge_counts', async () => {
  const smartSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'smart_tools.js'), 'utf8');
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_styles.css'), 'utf8');
  assert.ok(cssSrc.includes('.cvat3dpro-qa-badge') && cssSrc.includes('overflow: visible'));

  let curFrame = 0;
  let focusedClientID = null;
  let changedToFrame = null;
  const openIssues = [
    {
      id: 101,
      frame: 0,
      resolved: false,
      position: [10, -2, -0.9],
      comments: [{ message: '[SelfCheck][ƯU TIÊN] s01f36 #1 | ID:#9555 | Cyclist — đáy cao hơn mặt đường 0.51 m (lơ lửng?) -> Hạ đáy' }],
      async resolve() { this.resolved = true; },
    },
    {
      id: 102,
      frame: 0,
      resolved: false,
      position: [15, -5, -0.9],
      comments: [{ message: '[SelfCheck][KIỂM MÉP] s01f36 #2 | ID:#9556 | Car — 37 điểm sát ngay ngoài mép' }],
      async resolve() { this.resolved = true; },
    },
    {
      id: 103,
      frame: 3,
      resolved: false,
      position: [20, 0, -0.9],
      comments: [{ message: '[SelfCheck][ƯU TIÊN] s02f38 #3 | ID:#9610 | Car — chìm' }],
      async resolve() { this.resolved = true; },
    },
  ];
  const cuboids = [
    { clientID: 11, serverID: 9555, label: 'Cyclist', points: [10, -2, -0.8, 0, 0, 0, 1.7, 0.7, 1.8], isLive: false },
    { clientID: 12, serverID: 9556, label: 'Car', points: [15, -5, -0.95, 0, 0, 0, 4.4, 1.9, 1.5], isLive: false },
  ];
  const groundPtsList = [-10, -10, -1.7, 10, 10, -1.7, 0, 0, -1.7];
  for (let i = 0; i < 6; i++) {
    groundPtsList.push(10 + i * 0.05, -2, -0.6 - i * 0.05);
    groundPtsList.push(15 + i * 0.1, -5, -0.8 - i * 0.05);
  }
  const groundPts = new Float32Array(groundPtsList);

  const makeMockEl = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      children: [],
      dataset: {},
      style: {},
      textContent: '',
      title: '',
      attributes: {},
      listeners: {},
      classList: {
        contains: (c) => el.className.split(/\s+/).includes(c),
        add: (...cs) => {
          const set = new Set(el.className.split(/\s+/).filter(Boolean));
          cs.forEach((c) => set.add(c));
          el.className = Array.from(set).join(' ');
        },
        remove: (...cs) => {
          const rm = new Set(cs);
          el.className = el.className.split(/\s+/).filter((c) => c && !rm.has(c)).join(' ');
        },
        toggle: (c, force) => {
          const has = el.className.split(/\s+/).includes(c);
          const next = force === undefined ? !has : Boolean(force);
          if (next) el.classList.add(c);
          else el.classList.remove(c);
          return next;
        },
      },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      append(...nodes) { for (const n of nodes) this.appendChild(n); },
      appendChild(n) { this.children.push(n); return n; },
      replaceWith() {},
      remove() {},
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const match = (node) => {
          if (sel === '.cvat3dpro-dock [data-role="qa-badge"]' || sel === '[data-role="qa-badge"]') {
            return node.dataset && node.dataset.role === 'qa-badge';
          }
          if (sel === '.cvat3dpro-dock [data-role="qa-btn"]' || sel === '[data-role="qa-btn"]') {
            return node.dataset && node.dataset.role === 'qa-btn';
          }
          if (sel === '.cvat3dpro-dock') return (node.className || '').includes('cvat3dpro-dock') && !(node.className || '').includes('toast');
          return false;
        };
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (match(ch)) res.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return res;
      },
    };
    return el;
  };

  const body = makeMockEl('body');
  const persp = makeMockEl('div');
  persp.className = 'cvat-canvas3d-perspective';
  body.appendChild(persp);

  const listeners = {};
  const sb = {
    window: null,
    localStorage: { getItem: () => null, setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: (ev) => { (listeners[ev.type] || []).forEach((fn) => fn(ev)); },
    addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
    removeEventListener: (t, fn) => { listeners[t] = (listeners[t] || []).filter((x) => x !== fn); },
    getComputedStyle: () => ({ position: 'relative' }),
    setTimeout: () => 1,
    clearTimeout: () => {},
    document: {
      body,
      activeElement: null,
      createElement: (t) => makeMockEl(t),
      querySelector: (s) => {
        if (s === '.cvat-canvas3d-perspective') return persp;
        if (s === '.cvat3dpro-dock') return persp.querySelector('.cvat3dpro-dock');
        return null;
      },
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      getSettings: () => M.sanitizeSettings({}),
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false, hasRangeRings: false, hasKeyboardNudge: false }),
      get3DRuntime: () => ({
        job: { taskId: 61, id: 54 },
        frameNumber: curFrame,
        states: [],
        activatedStateID: focusedClientID,
        canvasInstance: {},
      }),
      findCanvas3DViewsAndObjects: () => ({
        views: {
          perspective: {
            scene: {
              children: [{
                isPoints: true,
                geometry: { getAttribute: (n) => (n === 'position' ? { array: groundPts } : null) },
              }],
            },
          },
        },
      }),
      findPointsObjectsInScene: (scene) => scene.children,
      getCuboidsWithLiveTransforms: () => (curFrame === 0 ? cuboids : []),
      getOpenCvatIssues: () => ({
        frameOpen: openIssues.filter((i) => i.frame === curFrame && !i.resolved),
        allOpen: openIssues.filter((i) => !i.resolved),
        allTotal: openIssues.length,
      }),
      focusCuboid: (_store, cid) => { focusedClientID = cid; return true; },
      activateCuboid: (_store, cid) => { focusedClientID = cid; },
      changeFrame: (_store, f) => { changedToFrame = f; curFrame = f; return true; },
      resolveCvatIssue: async (_store, iss) => { await iss.resolve(); return true; },
    },
  };
  sb.window = sb;

  vm.runInNewContext(smartSrc, sb);
  vm.runInNewContext(panelSrc, sb);

  const mockStore = { getState: () => ({}), dispatch: () => {} };
  sb.__CVAT3DPRO_SMART__.startSmartTools(mockStore);
  sb.__CVAT3DPRO_UI__.startUIPanel(mockStore);

  // Frame 0 has 2 open CVAT issues (no double-count with geo QA on same clientID)
  const badges = body.querySelectorAll('[data-role="qa-badge"]');
  assert.ok(badges.length >= 1, 'Q button badge must be rendered');
  assert.strictEqual(badges[0].textContent, '2');
  assert.ok(!badges[0].classList.contains('is-hidden') && !badges[0].classList.contains('is-other-frame'));

  // Press Q: jumps to highest-priority CVAT issue (#101 -> clientID 11)
  const first = sb.__CVAT3DPRO_SMART__.jumpNextQAIssue();
  assert.strictEqual(first.issueId, 101);
  assert.strictEqual(focusedClientID, 11);

  // Shift+Q: resolves #101, badge decrements from 2 -> 1 and advances to #102
  await sb.__CVAT3DPRO_SMART__.resolveActiveCvatIssue();
  assert.strictEqual(openIssues[0].resolved, true);
  assert.strictEqual(badges[0].textContent, '1');
  assert.strictEqual(focusedClientID, 12);

  // Shift+Q again: resolves #102; frame 0 now clean while frame 3 still has 1 open CVAT issue -> amber badge '1'
  await sb.__CVAT3DPRO_SMART__.resolveActiveCvatIssue();
  assert.strictEqual(badges[0].textContent, '1');
  assert.ok(badges[0].classList.contains('is-other-frame'), 'Badge must turn amber when other frames still have open CVAT issues');

  // Press Q when current frame is clean: automatically jumps to next frame with open issue (frame 3)
  sb.__CVAT3DPRO_SMART__.jumpNextQAIssue();
  assert.strictEqual(changedToFrame, 3);

  // Resolve last issue #103 -> badge hides cleanly
  sb.__CVAT3DPRO_SMART__.jumpNextQAIssue();
  await sb.__CVAT3DPRO_SMART__.resolveActiveCvatIssue();
  assert.strictEqual(badges[0].textContent, '');
  assert.ok(badges[0].classList.contains('is-hidden'), 'Badge must hide when 0 issues remain');
});

runTest('cvat_online_3d_to_2d_img_fallback_and_host_coexistence_highlight', async () => {
  const makeEl = (tag = 'div') => {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      width: 0,
      height: 0,
      naturalWidth: 0,
      naturalHeight: 0,
      style: {},
      dataset: {},
      attributes: {},
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 320,
      offsetHeight: 180,
      clientWidth: 320,
      clientHeight: 180,
      clientLeft: 0,
      clientTop: 0,
      scrollLeft: 0,
      scrollTop: 0,
      _rect: { left: 0, top: 0, width: 320, height: 180 },
      _ctxCalls: [],
      setAttribute(k, v) { this.attributes[k] = String(v); },
      appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
      append(...args) { args.forEach((c) => this.appendChild(c)); },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((x) => x !== this);
          this.parentElement = null;
        }
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          const parts = String(sel).split(',').map((s) => s.trim().replace(/^\./, ''));
          if (parts.some((p) => cur.className.split(/\s+/).includes(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      getBoundingClientRect() { return { ...this._rect }; },
      getContext() {
        const calls = this._ctxCalls;
        return {
          clearRect(...a) { calls.push(['clearRect', ...a]); },
          save() {},
          restore() {},
          beginPath() {},
          closePath() {},
          moveTo() {},
          lineTo() {},
          stroke() { calls.push(['stroke']); },
          fill() {},
          setLineDash() {},
          strokeRect(...a) { calls.push(['strokeRect', ...a]); },
          fillRect() {},
          fillText(...a) { calls.push(['fillText', ...a]); },
          measureText: (t) => ({ width: String(t || '').length * 6 }),
        };
      },
      addEventListener() {},
      removeEventListener() {},
      matchesSelector(sel) {
        const cls = this.className.split(/\s+/);
        if (sel.startsWith('.')) return cls.includes(sel.slice(1));
        if (sel === 'canvas.cvat3dpro-proj2d-canvas') return this.tagName === 'CANVAS' && cls.includes('cvat3dpro-proj2d-canvas');
        if (sel === 'canvas.cvat-cuboid-projection-overlay') return this.tagName === 'CANVAS' && cls.includes('cvat-cuboid-projection-overlay');
        if (sel === ':scope > img, img' || sel === 'img') return this.tagName === 'IMG';
        if (sel.includes(':not(')) return this.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
        return false;
      },
      querySelectorAll(sel) {
        const res = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (sel.split(',').some((p) => ch.matchesSelector(p.trim()))) res.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return res;
      },
      querySelector(sel) {
        if (sel === ':scope > img, img') return this.querySelectorAll('img')[0] || null;
        return this.querySelectorAll(sel)[0] || null;
      },
    };
    el.classList = {
      contains: (c) => el.className.split(/\s+/).includes(c),
      toggle(cls, force) {
        const set = new Set(el.className.split(/\s+/).filter(Boolean));
        const has = set.has(cls);
        const next = force === undefined ? !has : Boolean(force);
        if (next) set.add(cls);
        else set.delete(cls);
        el.className = Array.from(set).join(' ');
      },
    };
    return el;
  };

  const body = makeEl('body');
  // Card 1: Host already has native projection overlay (`cam01`), must keep host controls intact while still glowing gold when cuboid is visible!
  const cardHost = makeEl('div');
  cardHost.className = 'cvat-context-image-wrapper';
  const hdrHost = makeEl('div');
  hdrHost.className = 'cvat-context-image-header';
  hdrHost.textContent = 'cam01.jpg';
  const hostCanvas = makeEl('canvas');
  hostCanvas.width = 1920;
  hostCanvas.height = 1020;
  const nativeOv = makeEl('canvas');
  nativeOv.className = 'cvat-cuboid-projection-overlay';
  cardHost.append(hdrHost, hostCanvas, nativeOv);

  // Card 2: Context card using <img> (`cam02_rear`) instead of <canvas>, must render Auto 360° projection onto overlay sized to naturalWidth x naturalHeight
  const cardImg = makeEl('div');
  cardImg.className = 'cvat-context-image-wrapper';
  const hdrImg = makeEl('div');
  hdrImg.className = 'cvat-context-image-header';
  hdrImg.textContent = 'cam02_rear.jpg';
  const imgEl = makeEl('img');
  imgEl.naturalWidth = 1280;
  imgEl.naturalHeight = 720;
  imgEl._rect = { left: 0, top: 200, width: 320, height: 180 };
  cardImg.append(hdrImg, imgEl);

  body.append(cardHost, cardImg);

  let fetchCalls = 0;
  const rafQ = [];
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb) => { rafQ.push(cb); return rafQ.length; },
    document: {
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => { const e = makeEl(t); e.offsetParent = body; return e; },
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      isCvatOnlineHost: () => true,
      storageGet: async () => ({ cvat3dpro_calib_store: null }),
      storageSet: async () => true,
      fetchLocalHttp: async () => { fetchCalls++; return { ok: false, status: 0 }; },
      get3DRuntime: () => ({ frameFilename: '000005.pcd', relatedFiles: 2, canvasInstance: {} }),
      getSettings: () => M.sanitizeSettings({ auto360Fallback: true, highlightActiveCameraCard: true }),
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [
        { clientID: 42, label: 'Car', color: '#3b82f6', points: [14, 0, -0.8, 0, 0, 0, 4.4, 1.85, 1.5], occluded: false, isActive: true, isLive: false },
      ],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);
  sb.__CVAT3DPRO_PROJ2D__.startProjection2D({});
  await Promise.resolve();
  await Promise.resolve();
  while (rafQ.length) await rafQ.shift()();

  // Host overlay card gets NO duplicate overlay/buttons, yet STILL glows gold because active cuboid #42 projects clearest on cam01!
  assert.strictEqual(cardHost.querySelectorAll('canvas.cvat3dpro-proj2d-canvas').length, 0);
  assert.strictEqual(hdrHost.querySelectorAll('.cvat3dpro-proj-controls').length, 0);
  assert.ok(cardHost.classList.contains('cvat3dpro-cam-primary'), 'Host-projected card still highlights primary active camera');
  assert.ok(cardHost.querySelector('.cvat3dpro-cam-hit-badge') !== null);

  // <img> card receives live Auto 360° projection canvas sized to naturalWidth x naturalHeight!
  const imgOv = cardImg.querySelector('canvas.cvat3dpro-proj2d-canvas');
  assert.ok(imgOv, 'Expected 2D projection overlay on <img> context card');
  assert.strictEqual(imgOv.width, 1280);
  assert.strictEqual(imgOv.height, 720);
  assert.strictEqual(fetchCalls, 1);
});

runTest('activity_logger_work_time_idle_actions_and_exports', async () => {
  const memStorage = {};
  const memLS = {};
  let docHidden = false;
  let tickCount = 0;
  let nowFake = 1700000000000;
  let curFrame = 0;
  let curFilename = 's01f00.pcd';
  let curSaving = false;
  let curActivated = null;
  let curStates = [
    { clientID: 1, shapeType: 'cuboid', points: [10, 0, -0.8, 0, 0, 0, 4.2, 1.8, 1.5], label: { name: 'Car' } },
  ];
  const storeListeners = [];
  const docListeners = {};
  const mockStore = {
    getState: () => ({}),
    dispatch: () => {},
    subscribe: (fn) => { storeListeners.push(fn); return () => {}; },
  };

  const OriginalDate = Date;
  class FakeDate extends OriginalDate {
    constructor(...args) { super(...(args.length ? args : [nowFake])); }
    static now() { return nowFake; }
  }

  const sb = {
    Date: FakeDate,
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    location: { hostname: 'cvat.edufun.ai' },
    localStorage: {
      getItem: (k) => (k in memLS ? memLS[k] : null),
      setItem: (k, v) => { memLS[k] = String(v); },
      removeItem: (k) => { delete memLS[k]; },
    },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    window: null,
    dispatchEvent: (ev) => { if (ev && ev.type === 'cvat3dpro:worklog-tick') tickCount++; },
    addEventListener: () => {},
    removeEventListener: () => {},
    document: {
      get hidden() { return docHidden; },
      addEventListener: (t, fn) => { (docListeners[t] ||= []).push(fn); },
      removeEventListener: () => {},
    },
    __CVAT3DPRO_BRIDGE__: {
      isCvatOnlineHost: () => true,
      storageGet: async (keys) => {
        const out = {};
        (keys || []).forEach((k) => { if (k in memStorage) out[k] = memStorage[k]; });
        return out;
      },
      storageSet: async (obj) => { Object.assign(memStorage, obj); return true; },
      get3DRuntime: () => ({
        job: { taskId: 77, id: 88 },
        frameNumber: curFrame,
        frameFilename: curFilename,
        states: curStates,
        activatedStateID: curActivated,
        annotator: 'hoa.la',
        isSaving: curSaving,
      }),
    },
  };
  sb.window = sb;

  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'activity_logger.js'), 'utf8'), sb);
  const L = sb.__CVAT3DPRO_LOGGER__;
  const U = sb.__CVAT3DPRO_LOG_UTILS__;
  assert.ok(L && U, 'Exposes logger and utilities');

  L.startActivityLogger(mockStore);
  await Promise.resolve();

  // 1. Active / Idle / Away / Paused deterministic tick accounting
  nowFake += 4000;
  assert.strictEqual(L.tickNow(nowFake), 'active'); // 4s active on frame 0
  nowFake += 65000;
  assert.strictEqual(L.tickNow(nowFake), 'idle'); // past 60s threshold -> capped 5s chunk accrues to idle
  nowFake += 4000;
  assert.strictEqual(L.tickNow(nowFake), 'idle'); // +4s idle -> 9s idle total

  docHidden = true;
  nowFake += 3000;
  assert.strictEqual(L.tickNow(nowFake), 'away'); // tab hidden -> away
  docHidden = false;
  nowFake += 1000;
  assert.strictEqual(L.tickNow(nowFake), 'active'); // return resets activity -> active

  L.setPaused(true);
  nowFake += 2000;
  assert.strictEqual(L.tickNow(nowFake), 'paused');
  L.setPaused(false);

  // 2. Store diffs: create, select, attr change, tool target suppress vs manual edit, delete, frame switch, save
  curStates = [
    ...curStates,
    { clientID: 2, shapeType: 'cuboid', points: [14, -2, -0.7, 0, 0, 0, 4.5, 1.9, 1.5], label: { name: 'Car, " Sedan' } },
  ];
  L.onStoreUpdate(mockStore); // creates #2

  L.markToolTarget(2);
  curStates[1] = { ...curStates[1], points: [14.2, -2, -0.8, 0, 0, 0, 4.5, 1.9, 1.5] };
  L.onStoreUpdate(mockStore); // suppressed manual modify because tool already handled #2
  L.logAction('tool_fit', 'tool', { clientID: 2, label: 'Car' });

  curActivated = 2;
  L.onStoreUpdate(mockStore); // cuboid_select

  curStates[1] = { ...curStates[1], occluded: true };
  L.onStoreUpdate(mockStore); // cuboid_attr_change

  // Simulate Ctrl+Z undo via global keydown
  (docListeners.keydown || []).forEach((fn) => fn({ ctrlKey: true, code: 'KeyZ', target: null }));

  // Frame switch 0 -> 1
  curFrame = 1;
  curFilename = 's01f01.pcd';
  curStates = [];
  L.onStoreUpdate(mockStore);

  // Save transition true -> false
  curSaving = true;
  L.onStoreUpdate(mockStore);
  curSaving = false;
  L.onStoreUpdate(mockStore);

  await L.flushNow(false);
  const snap = L.getLiveSnapshot();
  assert.ok(snap.currentSession.activeMs >= 5000);
  assert.strictEqual(snap.currentSession.idleMs, 9000);
  assert.strictEqual(snap.currentSession.awayMs, 3000);
  assert.strictEqual(snap.currentSession.pausedMs, 2000);
  assert.strictEqual(snap.currentSession.boxesCreated, 1);
  assert.strictEqual(snap.currentSession.boxesModified, 0, 'Tool-marked geometry update must not double-count as manual modify');
  assert.strictEqual(snap.currentSession.savesCount, 1);
  assert.strictEqual(snap.currentSession.undoCount, 1);
  assert.strictEqual(snap.currentSession.frameSwitches, 1);
  assert.strictEqual(Object.keys(snap.currentSession.perFrame).length, 2);
  assert.ok(tickCount > 0);

  // 3. Export builders: JSON + UTF-8 BOM CSVs with RFC 4180 escaping
  const storeSnap = memStorage[U.WORKLOG_STORAGE_KEY];
  const jsonTxt = U.buildFullJsonExport(storeSnap, snap.currentSession);
  const parsedJson = JSON.parse(jsonTxt);
  assert.strictEqual(parsedJson.schemaVersion, 1);
  assert.strictEqual(parsedJson.overview.totalBoxesCreated, 1);

  const evCsv = U.buildEventsCsv(storeSnap);
  assert.ok(evCsv.startsWith('\uFEFFtimestamp_iso,'));
  assert.ok(evCsv.includes('"Car, "" Sedan"'), 'CSV escapes commas and quotes properly');

  const sessCsv = U.buildSessionsCsv(storeSnap, snap.currentSession);
  assert.ok(sessCsv.startsWith('\uFEFFsession_id,'));
  assert.ok(sessCsv.includes('hoa.la'));

  const frmCsv = U.buildFramesCsv(storeSnap, snap.currentSession);
  assert.ok(frmCsv.startsWith('\uFEFFsession_id,'));
  assert.ok(frmCsv.includes('s01f01.pcd'));

  L.stopActivityLogger();
});

runTest('ui_panel_3_tabs_online_2d_and_worklog_live_sync', () => {
  let fakeActiveMs = 12000;
  let fakeActions = 5;
  const mockMakeEl = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      title: '',
      style: {},
      dataset: {},
      attributes: {},
      children: [],
      listeners: {},
      classList: {
        contains: (c) => el.className.split(/\s+/).includes(c),
        add: (...cs) => {
          const set = new Set(el.className.split(/\s+/).filter(Boolean));
          cs.forEach((c) => set.add(c));
          el.className = Array.from(set).join(' ');
        },
        remove: (...cs) => {
          const rm = new Set(cs);
          el.className = el.className.split(/\s+/).filter((c) => c && !rm.has(c)).join(' ');
        },
        toggle: (cls, force) => {
          const set = new Set(el.className.split(/\s+/).filter(Boolean));
          const has = set.has(cls);
          const next = force === undefined ? !has : Boolean(force);
          if (next) set.add(cls);
          else set.delete(cls);
          el.className = Array.from(set).join(' ');
        },
      },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      append(...nodes) { nodes.forEach((n) => this.appendChild(n)); },
      appendChild(n) { n.parentElement = this; this.children.push(n); return n; },
      replaceChildren(...nodes) { this.children = []; nodes.forEach((n) => this.appendChild(n)); },
      replaceWith() {},
      remove() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }),
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const match = (n) => {
          if (sel === '.cvat3dpro-panel') return (n.className || '').split(/\s+/).includes('cvat3dpro-panel');
          if (sel.startsWith('[data-role="')) {
            const role = sel.slice(12, -2);
            return n.dataset && n.dataset.role === role;
          }
          if (sel.startsWith('.')) return (n.className || '').split(/\s+/).includes(sel.slice(1));
          return false;
        };
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (match(ch)) res.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return res;
      },
    };
    return el;
  };

  const body = mockMakeEl('body');
  const appContent = mockMakeEl('div');
  appContent.className = 'cvat-objects-appearance-content';
  appContent.offsetParent = body;
  body.appendChild(appContent);

  const listeners = {};
  const sb = {
    window: null,
    localStorage: { getItem: () => null, setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: (ev) => { (listeners[ev.type] || []).forEach((fn) => fn(ev)); },
    addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
    removeEventListener: () => {},
    getComputedStyle: () => ({ position: 'relative' }),
    setTimeout: (fn) => { if (typeof fn === 'function') fn(); return 1; },
    clearTimeout: () => {},
    document: {
      body,
      activeElement: null,
      createElement: (t) => mockMakeEl(t),
      querySelector: (s) => (s === '.cvat-objects-appearance-content' ? appContent : null),
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      isCvatOnlineHost: () => true,
      getSettings: () => M.sanitizeSettings({}),
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false, hasRangeRings: false, hasKeyboardNudge: false }),
    },
    __CVAT3DPRO_PROJ2D__: {
      getProjMode: () => '3d+2d',
      getCalibSummary: () => ({ loaded: false, seqCount: 0, camCount: 0 }),
      getCalibSource: () => 'auto360',
    },
  };
  sb.window = sb;

  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'activity_logger.js'), 'utf8'), sb);
  sb.__CVAT3DPRO_LOGGER__ = {
    getLiveSnapshot: () => ({
      state: 'active',
      manualPaused: false,
      config: { enabled: true, idleThresholdSec: 60 },
      currentSession: {
        id: 's_test',
        hostMode: 'online',
        jobId: 99,
        activeMs: fakeActiveMs,
        boxesCreated: 2,
        boxesModified: 3,
        boxesDeleted: 0,
        totalActions: fakeActions,
        framesVisitedCount: 2,
        perFrame: { '0': { activeMs: 6000 }, '1': { activeMs: 6000 } },
      },
      currentFrame: 1,
      currentFrameStats: { activeMs: 6000 },
      idleSecNow: 0,
      overview: { totalSessions: 1, totalActiveMs: fakeActiveMs, totalActions: fakeActions },
      recentEvents: [{ tsIso: '2026-11-28T08:00:00.000Z', type: 'tool_fit', clientID: 7, frame: 1 }],
    }),
  };

  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8'), sb);
  sb.__CVAT3DPRO_UI__.startUIPanel({});

  const tabBtns = body.querySelectorAll('.cvat3dpro-tab-btn');
  assert.strictEqual(tabBtns.length, 3, 'Must show all 3 tabs (Hiển thị, 2D, Log) even on CVAT Online');
  assert.deepStrictEqual(tabBtns.map((b) => b.dataset.tab), ['display', 'proj2d', 'worklog']);

  // Click Tab 2D on CVAT Online
  tabBtns[1].listeners.click[0]();
  assert.ok(body.querySelector('[data-role="proj-mode-select"]'), 'Tab 2D opens on CVAT Online');

  // Click Tab Log and verify timer + in-place updates
  body.querySelectorAll('.cvat3dpro-tab-btn')[2].listeners.click[0]();
  const timerNode = body.querySelector('[data-role="log-timer"]');
  assert.ok(timerNode && timerNode.textContent === '00:00:12');
  assert.ok(body.querySelector('[data-role="log-export-json"]'));
  assert.ok(body.querySelector('[data-role="log-export-events"]'));

  fakeActiveMs = 65000;
  fakeActions = 11;
  sb.dispatchEvent(new sb.CustomEvent('cvat3dpro:worklog-tick'));
  assert.strictEqual(body.querySelector('[data-role="log-timer"]'), timerNode, 'In-place update must preserve timer DOM node');
  assert.strictEqual(timerNode.textContent, '00:01:05');
  assert.strictEqual(body.querySelector('[data-role="log-kpi-actions"]').textContent, '11');
});

runTest('qa_shortcut_moved_to_I_freeing_Q_and_manual_dismiss_online_issues', async () => {
  // 1. Verify keyboard_nudge.js leaves KeyQ (CVAT Occluded) and Alt+KeyI (CVAT 3D tilt) alone, while KeyI / Shift+KeyI drive QA jump & manual dismiss
  const nudgeSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'keyboard_nudge.js'), 'utf8');
  assert.ok(!nudgeSrc.includes("'KeyQ'"), 'Must NOT intercept CVAT built-in Q (Switch occluded)');
  assert.ok(nudgeSrc.includes("event.code === 'KeyI' && !event.altKey"));

  const docKeyHandlers = [];
  let jumpCalls = 0;
  let resolveCalls = 0;
  const nudgeSb = {
    window: null,
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    document: {
      addEventListener: (t, fn) => { if (t === 'keydown') docKeyHandlers.push(fn); },
      removeEventListener: () => {},
      querySelectorAll: () => [],
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      getSettings: () => M.sanitizeSettings({}),
      detectHostAppearanceFeatures: () => ({ hasKeyboardNudge: false }),
      get3DRuntime: () => ({ frameNumber: 0, states: [], activatedStateID: 1 }),
    },
    __CVAT3DPRO_SMART__: {
      jumpNextQAIssue: () => { jumpCalls++; return null; },
      resolveActiveCvatIssue: async () => { resolveCalls++; return true; },
    },
  };
  nudgeSb.window = nudgeSb;
  vm.runInNewContext(nudgeSrc, nudgeSb);
  nudgeSb.__CVAT3DPRO_NUDGE__.startKeyboardNudge({});
  assert.strictEqual(docKeyHandlers.length, 1);

  const dispatchKey = async (opts) => {
    let prevented = false;
    let stopped = false;
    await docKeyHandlers[0]({
      code: opts.code,
      shiftKey: Boolean(opts.shiftKey),
      altKey: Boolean(opts.altKey),
      ctrlKey: false,
      metaKey: false,
      target: null,
      preventDefault: () => { prevented = true; },
      stopPropagation: () => { stopped = true; },
    });
    return { prevented, stopped };
  };

  const qRes = await dispatchKey({ code: 'KeyQ' });
  assert.strictEqual(qRes.prevented, false, 'KeyQ must pass through untouched to CVAT');
  const altIRes = await dispatchKey({ code: 'KeyI', altKey: true });
  assert.strictEqual(altIRes.prevented, false, 'Alt+KeyI must pass through untouched to CVAT 3D');
  assert.strictEqual(jumpCalls, 0);

  const iRes = await dispatchKey({ code: 'KeyI' });
  assert.strictEqual(iRes.prevented, true);
  assert.strictEqual(jumpCalls, 1);

  const shiftIRes = await dispatchKey({ code: 'KeyI', shiftKey: true });
  assert.strictEqual(shiftIRes.prevented, true);
  assert.strictEqual(resolveCalls, 1);

  // 2. Verify cvat_bridge.js resolves manual CVAT Online issues even if auth.user is absent (falls back to issue.owner or no-arg)
  let dispatchedResolveAction = false;
  let ownerSeen = null;
  const bridgeSb = {
    window: null,
    addEventListener: () => {},
    location: { hostname: 'cvat.edufun.ai', pathname: '/tasks/1/jobs/1' },
    document: { title: 'CVAT', querySelector: () => null },
    __CVAT3DPRO_MATH__: M,
  };
  bridgeSb.window = bridgeSb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'cvat_bridge.js'), 'utf8'), bridgeSb);
  const manualOnlineIssue = {
    id: 777,
    frame: 0,
    resolved: false,
    position: [120, 120, 0], // far from any box, no ID:# marker
    comments: [{ message: 'Manual review comment on CVAT Online' }],
    owner: { username: 'reviewer1' },
    async resolve(u) {
      ownerSeen = u;
      this.resolved = true;
    },
  };
  const fakeOnlineStore = {
    getState: () => ({
      auth: {},
      annotation: {
        job: { instance: { dimension: '3d', id: 10 } },
        player: { frame: { number: 0, filename: 's01f00.pcd' } },
        annotations: { states: [], activatedStateID: null },
        canvas: { instance: {} },
      },
      review: { issues: [manualOnlineIssue], frameIssues: [] }, // CVAT Online empty frameIssues edge case
    }),
    dispatch: (act) => { if (act && act.type === 'RESOLVE_ISSUE_SUCCESS') dispatchedResolveAction = true; },
  };
  const openInfo = bridgeSb.__CVAT3DPRO_BRIDGE__.getOpenCvatIssues(fakeOnlineStore);
  assert.strictEqual(openInfo.frameOpen.length, 1, 'Falls back to review.issues for current frame');
  const okResolve = await bridgeSb.__CVAT3DPRO_BRIDGE__.resolveCvatIssue(fakeOnlineStore, manualOnlineIssue);
  assert.strictEqual(okResolve, true);
  assert.strictEqual(manualOnlineIssue.resolved, true);
  assert.deepStrictEqual(ownerSeen, { username: 'reviewer1' });
  assert.strictEqual(dispatchedResolveAction, true);

  // 3. Verify smart_tools.js + ui_panel.js: Dock shows 'I', manual CVAT issue resolves without selection,
  // geometric QA alert dismisses via Shift+I, updates badge & localStorage, and restores cleanly
  const memLS = {};
  let emptyCuboid = {
    clientID: 55,
    label: 'Car',
    points: [12, 0, -0.8, 0, 0, 0, 4.4, 1.85, 1.5], // 0 points inside -> [TRỐNG] geo QA warning
    isLive: false,
  };
  const emptyPts = new Float32Array([0, 0, -1.7, 5, 5, -1.7, -5, -5, -1.7]);
  const makeEl = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      title: '',
      style: {},
      dataset: {},
      attributes: {},
      children: [],
      listeners: {},
      classList: {
        contains: (c) => el.className.split(/\s+/).includes(c),
        add: (...cs) => {
          const s = new Set(el.className.split(/\s+/).filter(Boolean));
          cs.forEach((c) => s.add(c));
          el.className = Array.from(s).join(' ');
        },
        remove: (...cs) => {
          const rm = new Set(cs);
          el.className = el.className.split(/\s+/).filter((c) => c && !rm.has(c)).join(' ');
        },
        toggle: (c, f) => {
          const has = el.className.split(/\s+/).includes(c);
          const next = f === undefined ? !has : Boolean(f);
          if (next) el.classList.add(c);
          else el.classList.remove(c);
          return next;
        },
      },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      append(...nodes) { nodes.forEach((n) => this.appendChild(n)); },
      appendChild(n) { n.parentElement = this; this.children.push(n); return n; },
      replaceChildren(...nodes) { this.children = []; nodes.forEach((n) => this.appendChild(n)); },
      replaceWith() {},
      remove() {},
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const match = (n) => {
          if (sel.includes('[data-role="')) {
            const m = sel.match(/\[data-role="([^"]+)"\]/);
            return m && n.dataset && n.dataset.role === m[1];
          }
          if (sel === 'kbd') return n.tagName === 'KBD';
          if (sel === '.cvat3dpro-dock') return (n.className || '').includes('cvat3dpro-dock') && !(n.className || '').includes('toast');
          return false;
        };
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (match(ch)) res.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return res;
      },
    };
    return el;
  };

  const body = makeEl('body');
  const persp = makeEl('div');
  persp.className = 'cvat-canvas3d-perspective';
  const appBody = makeEl('div');
  appBody.className = 'cvat-objects-appearance-content';
  appBody.offsetParent = body;
  appBody.getBoundingClientRect = () => ({ left: 0, top: 0, width: 280, height: 300 });
  body.append(persp, appBody);

  let manualOpen = true;
  const qaManualIssue = {
    id: 888,
    frame: 0,
    resolved: false,
    position: [99, 99, 0], // no matching box
    comments: [{ message: 'Manual CVAT Online review note' }],
    async resolve() { this.resolved = true; manualOpen = false; },
  };
  const uiListeners = {};
  const fullSb = {
    window: null,
    localStorage: {
      getItem: (k) => (k in memLS ? memLS[k] : null),
      setItem: (k, v) => { memLS[k] = String(v); },
    },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: (ev) => { (uiListeners[ev.type] || []).forEach((fn) => fn(ev)); },
    addEventListener: (t, fn) => { (uiListeners[t] ||= []).push(fn); },
    removeEventListener: () => {},
    getComputedStyle: () => ({ position: 'relative' }),
    setTimeout: () => 1,
    clearTimeout: () => {},
    document: {
      body,
      activeElement: null,
      createElement: (t) => makeEl(t),
      querySelector: (s) => {
        if (s === '.cvat-canvas3d-perspective') return persp;
        if (s === '.cvat-objects-appearance-content') return appBody;
        if (s === '.cvat3dpro-dock') return persp.querySelector('.cvat3dpro-dock');
        return null;
      },
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      getSettings: () => M.sanitizeSettings({}),
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false, hasRangeRings: false, hasKeyboardNudge: false }),
      get3DRuntime: () => ({ job: { taskId: 5, id: 12 }, frameNumber: 0, states: [], activatedStateID: null, canvasInstance: {} }),
      findCanvas3DViewsAndObjects: () => ({
        views: { perspective: { scene: { children: [{ isPoints: true, geometry: { getAttribute: (k) => (k === 'position' ? { array: emptyPts } : null) } }] } } },
      }),
      findPointsObjectsInScene: (sc) => sc.children,
      getCuboidsWithLiveTransforms: () => [emptyCuboid],
      getOpenCvatIssues: () => ({
        frameOpen: manualOpen ? [qaManualIssue] : [],
        allOpen: manualOpen ? [qaManualIssue] : [],
        allTotal: 1,
      }),
      focusCuboid: () => true,
      activateCuboid: () => {},
      resolveCvatIssue: async (_s, iss) => { await iss.resolve(); return true; },
    },
  };
  fullSb.window = fullSb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'smart_tools.js'), 'utf8'), fullSb);
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8'), fullSb);

  fullSb.__CVAT3DPRO_SMART__.startSmartTools({});
  fullSb.__CVAT3DPRO_UI__.startUIPanel({});

  const qaBtn = body.querySelector('[data-role="qa-btn"]');
  assert.ok(qaBtn, 'QA dock button exists');
  assert.strictEqual(qaBtn.querySelector('kbd').textContent, 'I', 'Dock QA key hint must show I');
  assert.strictEqual(body.querySelector('[data-role="qa-badge"]').textContent, '2'); // 1 manual CVAT issue + 1 geo [TRỐNG]
  assert.strictEqual(body.querySelector('[data-role="qa-restore-row"]').style.display, 'none');

  // Shift+I #1 (without even pressing I first): resolves manual CVAT Online issue #888!
  await fullSb.__CVAT3DPRO_SMART__.resolveActiveCvatIssue();
  assert.strictEqual(qaManualIssue.resolved, true);
  assert.strictEqual(body.querySelector('[data-role="qa-badge"]').textContent, '1');

  // Shift+I #2: manually dismisses geometric QA [TRỐNG] on cuboid #55 & persists to localStorage!
  await fullSb.__CVAT3DPRO_SMART__.resolveActiveCvatIssue();
  assert.strictEqual(fullSb.__CVAT3DPRO_SMART__.scanCurrentFrameIssues().length, 0);
  assert.strictEqual(fullSb.__CVAT3DPRO_SMART__.getDismissedQACount(), 1);
  assert.ok(memLS.cvat3dpro_qa_dismissed_v1 && memLS.cvat3dpro_qa_dismissed_v1.includes('0|55|EMPTY'));
  assert.ok(body.querySelector('[data-role="qa-badge"]').classList.contains('is-hidden'));
  assert.strictEqual(body.querySelector('[data-role="qa-restore-row"]').style.display, 'flex');

  // Restore button brings back the dismissed geometric QA alert
  const restored = fullSb.__CVAT3DPRO_SMART__.restoreDismissedQAIssues(false);
  assert.strictEqual(restored, 1);
  assert.strictEqual(fullSb.__CVAT3DPRO_SMART__.scanCurrentFrameIssues().length, 1);
  assert.strictEqual(body.querySelector('[data-role="qa-badge"]').textContent, '1');
  assert.strictEqual(body.querySelector('[data-role="qa-restore-row"]').style.display, 'none');
});

runTest('nuscenes_6cam_auto360_projection_card_promotion_and_calib_import', async () => {
  // 1. Canonical camera extraction across nuScenes/CVAT filename variants without regressing numbered camXX
  assert.strictEqual(M.extractCameraKey('n015-2018-07-24-11-22-45+0800__CAM_BACK_RIGHT__1532402927647895.jpg'), 'cam_back_right');
  assert.strictEqual(M.extractCameraKey('G02_0001_CAM_FRONT_LEFT.jpg'), 'cam_front_left');
  assert.strictEqual(M.extractCameraKey('CAM_BACK'), 'cam_back');
  assert.strictEqual(M.extractCameraKey('cam02_rear.jpg'), 'cam02');

  // 2. nuScenes 6-cam preset auto-detection & rig override modes while keeping 4-cam generic rig intact
  const nusc6Keys = ['cam_front', 'cam_front_right', 'cam_back_right', 'cam_back', 'cam_back_left', 'cam_front_left'];
  const frontSpec = M.inferAuto360CameraSpec('cam_front', 0, 6, nusc6Keys, 'G02_0001.pcd');
  const backSpec = M.inferAuto360CameraSpec('cam_back', 3, 6, nusc6Keys, 'G02_0001.pcd');
  const backRightSpec = M.inferAuto360CameraSpec('cam_back_right', 2, 6, nusc6Keys, 'G02_0001.pcd');
  const frontRightSpec = M.inferAuto360CameraSpec('cam_front_right', 1, 6, nusc6Keys, 'G02_0001.pcd');
  assert.strictEqual(frontSpec.rigPreset, 'nuscenes6');
  assert.strictEqual(frontSpec.azimuthDeg, 90);
  assert.strictEqual(backSpec.azimuthDeg, -90);
  assert.strictEqual(backRightSpec.azimuthDeg, -20);
  assert.strictEqual(frontRightSpec.azimuthDeg, 35);
  assert.ok(Math.abs(frontSpec.fovDeg - 64.6) < 0.2);
  assert.ok(Math.abs(backSpec.fovDeg - 89.4) < 0.2);

  // 4-cam generic rig must keep +X = 0 / -X = 180
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam_front', 0, 4, ['cam_front', 'cam_back', 'cam_left', 'cam_right']), 0);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam_back', 1, 4, ['cam_front', 'cam_back', 'cam_left', 'cam_right']), 180);

  // Explicit rig overrides
  const xSpec = M.inferAuto360CameraSpec('cam_front', 0, 6, nusc6Keys, '', 'nuscenes_x');
  assert.strictEqual(xSpec.rigPreset, 'nuscenes6_x');
  assert.strictEqual(xSpec.azimuthDeg, 0);
  const gySpec = M.inferAuto360CameraSpec('cam_front', 0, 4, ['cam_front', 'cam_back', 'cam_left', 'cam_right'], '', 'generic_y');
  assert.strictEqual(gySpec.rigPreset, 'generic_y');
  assert.strictEqual(gySpec.azimuthDeg, 90);

  // 3. Screenshot scenario: 2 cars straight behind ego (-Y), cards open on CAM_BACK_RIGHT (top) & CAM_FRONT_RIGHT (bottom),
  //    with React offset hook positioned BEFORE contextImageData hook
  const makeEl = (tag = 'div') => {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      title: '',
      width: 0,
      height: 0,
      style: {},
      dataset: {},
      attributes: {},
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 320,
      offsetHeight: 180,
      clientWidth: 320,
      clientHeight: 180,
      clientLeft: 0,
      clientTop: 0,
      scrollLeft: 0,
      scrollTop: 0,
      _rect: { left: 0, top: 0, width: 320, height: 180 },
      _ctxCalls: [],
      setAttribute(k, v) { this.attributes[k] = String(v); },
      appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
      append(...args) { args.forEach((c) => this.appendChild(c)); },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((x) => x !== this);
          this.parentElement = null;
        }
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          const parts = String(sel).split(',').map((s) => s.trim().replace(/^\./, ''));
          if (parts.some((p) => cur.className.split(/\s+/).includes(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      getBoundingClientRect() { return { ...this._rect }; },
      getContext() {
        const calls = this._ctxCalls;
        return {
          clearRect(...a) { calls.push(['clearRect', ...a]); },
          save() {},
          restore() {},
          beginPath() {},
          closePath() {},
          moveTo() {},
          lineTo() {},
          stroke() { calls.push(['stroke']); },
          fill() { calls.push(['fill']); },
          setLineDash() {},
          strokeRect(...a) { calls.push(['strokeRect', ...a]); },
          fillRect(...a) { calls.push(['fillRect', ...a]); },
          fillText(...a) { calls.push(['fillText', ...a]); },
          measureText: (t) => ({ width: String(t || '').length * 6 }),
        };
      },
      addEventListener() {},
      removeEventListener() {},
      matchesSelector(sel) {
        const cls = this.className.split(/\s+/);
        if (sel.startsWith('.')) return cls.includes(sel.slice(1));
        if (sel === 'canvas.cvat3dpro-proj2d-canvas') return this.tagName === 'CANVAS' && cls.includes('cvat3dpro-proj2d-canvas');
        if (sel === 'canvas.cvat-cuboid-projection-overlay') return this.tagName === 'CANVAS' && cls.includes('cvat-cuboid-projection-overlay');
        if (sel.includes(':not(')) return this.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
        return false;
      },
      querySelectorAll(sel) {
        const res = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (sel.split(',').some((p) => ch.matchesSelector(p.trim()))) res.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return res;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
    };
    el.classList = {
      contains: (c) => el.className.split(/\s+/).includes(c),
      toggle: (cls, force) => {
        const set = new Set(el.className.split(/\s+/).filter(Boolean));
        const has = set.has(cls);
        const next = force === undefined ? !has : Boolean(force);
        if (next) set.add(cls);
        else set.delete(cls);
        el.className = Array.from(set).join(' ');
      },
    };
    return el;
  };

  const sortedNuscNames = [
    'n015__CAM_BACK__100.jpg',
    'n015__CAM_BACK_LEFT__100.jpg',
    'n015__CAM_BACK_RIGHT__100.jpg',
    'n015__CAM_FRONT__100.jpg',
    'n015__CAM_FRONT_LEFT__100.jpg',
    'n015__CAM_FRONT_RIGHT__100.jpg',
  ].sort();
  const imgDataMap = Object.fromEntries(sortedNuscNames.map((n) => [n, { width: 1600, height: 900 }]));
  const wirePreOffsetReact = (hdrEl, initIdx) => {
    const offHook = { memoizedState: initIdx, queue: { dispatch: null }, next: null };
    const dataHook = { memoizedState: imgDataMap, next: null };
    offHook.next = dataHook;
    offHook.queue.dispatch = (nextIdx) => {
      offHook.memoizedState = nextIdx;
      hdrEl.textContent = sortedNuscNames[nextIdx];
    };
    hdrEl.textContent = sortedNuscNames[initIdx];
    return { memoizedState: offHook, return: null };
  };

  const body = makeEl('body');
  const cardTop = makeEl('div');
  cardTop.className = 'cvat-context-image-wrapper';
  cardTop._rect = { left: 950, top: 60, width: 320, height: 180 };
  const hdrTop = makeEl('div');
  hdrTop.className = 'cvat-context-image-header';
  const canTop = makeEl('canvas');
  canTop.width = 1600;
  canTop.height = 900;
  cardTop.append(hdrTop, canTop);
  cardTop.__reactFiber$mock = wirePreOffsetReact(hdrTop, sortedNuscNames.indexOf('n015__CAM_BACK_RIGHT__100.jpg'));

  const cardBot = makeEl('div');
  cardBot.className = 'cvat-context-image-wrapper';
  cardBot._rect = { left: 950, top: 260, width: 320, height: 180 };
  const hdrBot = makeEl('div');
  hdrBot.className = 'cvat-context-image-header';
  const canBot = makeEl('canvas');
  canBot.width = 1600;
  canBot.height = 900;
  cardBot.append(hdrBot, canBot);
  cardBot.__reactFiber$mock = wirePreOffsetReact(hdrBot, sortedNuscNames.indexOf('n015__CAM_FRONT_RIGHT__100.jpg'));

  body.append(cardTop, cardBot);

  let activeID = null;
  const carsBehind = [
    { clientID: 1, label: 'Car', color: '#38bdf8', points: [-0.3, -9.0, -0.9, 0, 0, Math.PI * 0.5, 4.6, 1.8, 1.9], occluded: false },
    { clientID: 2, label: 'Car', color: '#38bdf8', points: [-0.3, -17.0, -1.2, 0, 0, Math.PI * 0.5, 4.5, 1.7, 1.3], occluded: false },
  ];

  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    document: {
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => { const e = makeEl(t); e.offsetParent = body; return e; },
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      isCvatOnlineHost: () => true,
      storageGet: async () => ({}),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false, status: 0 }),
      get3DRuntime: () => ({ frameFilename: 'G02_0001.pcd', relatedFiles: 6, activatedStateID: activeID, canvasInstance: {} }),
      getSettings: () => M.sanitizeSettings({ auto360Fallback: true, highlightActiveCameraCard: true, autoFocusActiveCamera: true }),
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => carsBehind.map((c) => ({ ...c, isActive: c.clientID === activeID, isLive: false })),
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);

  // Neither car selected -> 0 false cuboid projections in CAM_BACK_RIGHT or CAM_FRONT_RIGHT!
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  const ovTopBefore = cardTop.querySelector('canvas.cvat3dpro-proj2d-canvas');
  const ovBotBefore = cardBot.querySelector('canvas.cvat3dpro-proj2d-canvas');
  assert.ok(ovTopBefore && !ovTopBefore._ctxCalls.some((c) => c[0] === 'strokeRect' || c[0] === 'fill'), 'Rear cars must not falsely project into CAM_BACK_RIGHT');
  assert.ok(ovBotBefore && !ovBotBefore._ctxCalls.some((c) => c[0] === 'strokeRect' || c[0] === 'fill'), 'Rear cars must not falsely project into CAM_FRONT_RIGHT');

  // Select car #1 -> top card promotes from CAM_BACK_RIGHT -> CAM_BACK, glows gold, and draws boxes in center of CAM_BACK!
  activeID = 1;
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(hdrTop.textContent, 'n015__CAM_BACK__100.jpg', 'Top card must promote to CAM_BACK even when offset hook precedes data hook');
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.ok(cardTop.classList.contains('cvat3dpro-cam-primary'), 'Promoted CAM_BACK card must glow primary gold');
  const badge = cardTop.querySelector('.cvat3dpro-cam-hit-badge');
  assert.ok(badge && badge.textContent.includes('#1'), 'Primary badge must show #1');
  const ovBack = cardTop.querySelector('canvas.cvat3dpro-proj2d-canvas');
  const rects = ovBack._ctxCalls.filter((c) => c[0] === 'strokeRect');
  assert.ok(rects.length >= 2, 'Promoted CAM_BACK card must draw projected bounding boxes for rear cars');
  const rectMidX = rects[0][1] + rects[0][3] * 0.5;
  assert.ok(rectMidX > 500 && rectMidX < 1100, `Projected rear car should appear near center of CAM_BACK, got x=${rectMidX}`);

  // 4. nuScenes calibrated_sensor quaternion + translation JSON import
  const nuscCalibJson = {
    LIDAR_TOP: {
      translation: [0.943713, 0.0, 1.84023],
      rotation: [0.706749, -0.015301, 0.017397, -0.707085],
    },
    CAM_FRONT: {
      translation: [1.700791, 0.015946, 1.510958],
      rotation: [0.499802, -0.503031, 0.497777, -0.499371],
      camera_intrinsic: [
        [1266.41720, 0.0, 816.26701],
        [0.0, 1266.41720, 504.59725],
        [0.0, 0.0, 1.0],
      ],
    },
  };
  const parsedNusc = M.parseRawCalibJson(nuscCalibJson);
  assert.ok(parsedNusc && parsedNusc.defaultCameras && parsedNusc.defaultCameras.cam_front, 'Must import nuScenes calibrated_sensor JSON');
  assert.deepStrictEqual(parsedNusc.defaultCameras.cam_front.size, [1600, 900]);
  const ptFwd = M.worldToCamPoint([0, 15, -0.5], parsedNusc.defaultCameras.cam_front.T);
  assert.ok(ptFwd[2] > 12, 'Forward +Y LiDAR point must lie in front of nuScenes CAM_FRONT');
  const uvFwd = M.projectCamPoint(ptFwd, parsedNusc.defaultCameras.cam_front, 1, 1);
  assert.ok(uvFwd && uvFwd[0] > 700 && uvFwd[0] < 920, `Forward +Y point must project near horizontal center of CAM_FRONT, got u=${uvFwd && uvFwd[0]}`);

  // 5. CSS & UI wiring checks
  const cssSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_styles.css'), 'utf8');
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  assert.ok(cssSrc.includes('.cvat-context-image-wrapper > .cvat-context-image-header') && cssSrc.includes('overflow: visible !important'));
  assert.ok(/\.cvat3dpro-proj-controls\s*\{[\s\S]*?position:\s*absolute;/.test(cssSrc));
  assert.ok(panelSrc.includes('auto360-rig-select') && panelSrc.includes('updateDockPosition'));
});

runTest('projected_2d_range_rings_on_360_camera_images', () => {
  // 1. Settings defaults & sanitization
  assert.strictEqual(M.DEFAULT_SETTINGS.showRangeRings2D, true);
  assert.strictEqual(M.sanitizeSettings({ showRangeRings2D: false }).showRangeRings2D, false);
  assert.strictEqual(M.sanitizeSettings({}).showRangeRings2D, true);

  // Helper mock CanvasRenderingContext2D recording geometry + label boxes
  const makeMockCtx = () => {
    const calls = [];
    let moveCount = 0;
    let lineCount = 0;
    const ctx = {
      calls,
      fillRects: [],
      texts: [],
      strokes: [],
      strokeStyle: '#000',
      fillStyle: '#000',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      globalAlpha: 1,
      font: '10px sans-serif',
      textBaseline: 'top',
      textAlign: 'left',
      save() { calls.push(['save']); },
      restore() { calls.push(['restore']); },
      beginPath() { moveCount = 0; lineCount = 0; calls.push(['beginPath']); },
      closePath() { calls.push(['closePath']); },
      moveTo(x, y) { moveCount++; calls.push(['moveTo', x, y]); },
      lineTo(x, y) { lineCount++; calls.push(['lineTo', x, y]); },
      setLineDash() {},
      stroke() {
        calls.push(['stroke', ctx.strokeStyle, ctx.lineWidth, moveCount, lineCount]);
        ctx.strokes.push({ strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth, lineCount });
      },
      fill() { calls.push(['fill']); },
      strokeRect(...a) { calls.push(['strokeRect', ...a]); },
      fillRect(x, y, w, h) {
        calls.push(['fillRect', x, y, w, h, ctx.fillStyle]);
        ctx.fillRects.push({ x, y, w, h, fillStyle: ctx.fillStyle });
      },
      fillText(text, x, y) {
        calls.push(['fillText', text, x, y, ctx.fillStyle]);
        ctx.texts.push({ text, x, y, fillStyle: ctx.fillStyle });
      },
      measureText(t) { return { width: String(t || '').length * 7 }; },
      clearRect(...a) { calls.push(['clearRect', ...a]); },
    };
    return ctx;
  };

  // 2. Pure ring projection on nuScenes CAM_FRONT & CAM_BACK (1600x900)
  const frontSpec = M.inferAuto360CameraSpec('CAM_FRONT', 0, 6, ['CAM_FRONT', 'CAM_FRONT_LEFT', 'CAM_FRONT_RIGHT', 'CAM_BACK', 'CAM_BACK_LEFT', 'CAM_BACK_RIGHT']);
  const frontCam = M.buildAuto360CameraCalib(1600, 900, frontSpec.azimuthDeg, frontSpec.fovDeg, frontSpec.pitchDeg, { pos: frontSpec.pos });
  const ctxFront = makeMockCtx();
  const resFront = M.drawProjectedRangeRingsOnCanvas(ctxFront, 1600, 900, frontCam, {
    radii: [10, 20, 30, 50],
    groundZ: -1.73,
    groundZOffset: 0,
    displayWidth: 400,
    showLabels: true,
  });

  assert.strictEqual(resFront.ringsDrawn, 4, 'All 4 range rings must project onto nuScenes CAM_FRONT road');
  assert.strictEqual(resFront.labelsDrawn, 4, 'All 4 range ring labels must render on CAM_FRONT');
  assert.deepStrictEqual(resFront.visibleRadii, [10, 20, 30, 50]);
  assert.deepStrictEqual(ctxFront.texts.map((t) => t.text), ['10m', '20m', '30m', '50m']);
  assert.strictEqual(ctxFront.calls.some((c) => c[0] === 'strokeRect'), false, 'Ring labels must not emit strokeRect calls');
  // 2 strokes per ring (dark casing + colored stroke)
  assert.strictEqual(ctxFront.strokes.length, 8);
  assert.strictEqual(ctxFront.strokes[1].strokeStyle, M.RING_COLORS[0]);
  assert.strictEqual(ctxFront.strokes[3].strokeStyle, M.RING_COLORS[1]);
  assert.strictEqual(ctxFront.strokes[5].strokeStyle, M.RING_COLORS[2]);
  assert.strictEqual(ctxFront.strokes[7].strokeStyle, M.RING_COLORS[3]);

  // Verify label pill bounding boxes do not overlap each other
  const bgPills = ctxFront.fillRects.filter((r) => r.fillStyle === 'rgba(9, 14, 26, 0.84)');
  assert.strictEqual(bgPills.length, 4);
  for (let i = 0; i < bgPills.length; i++) {
    for (let j = i + 1; j < bgPills.length; j++) {
      const a = bgPills[i];
      const b = bgPills[j];
      const overlaps = !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
      assert.strictEqual(overlaps, false, `Range ring labels ${i} and ${j} must not collide`);
    }
  }

  // Raising groundZOffset (+0.6m) shifts ground rings higher in image (smaller y coordinate)
  const ctxRaised = makeMockCtx();
  M.drawProjectedRangeRingsOnCanvas(ctxRaised, 1600, 900, frontCam, {
    radii: [10, 20, 30, 50],
    groundZ: -1.73,
    groundZOffset: 0.6,
    displayWidth: 400,
    showLabels: true,
  });
  const label10Base = ctxFront.texts.find((t) => t.text === '10m');
  const label10Raised = ctxRaised.texts.find((t) => t.text === '10m');
  assert.ok(label10Raised && label10Raised.y < label10Base.y, 'Increasing groundZOffset must move projected 2D ring upward');

  // Gallery/compact mode with showLabels: false suppresses text while still drawing arcs
  const ctxNoLbl = makeMockCtx();
  const resNoLbl = M.drawProjectedRangeRingsOnCanvas(ctxNoLbl, 1600, 900, frontCam, {
    radii: [10, 20],
    groundZ: -1.73,
    showLabels: false,
    compact: true,
  });
  assert.strictEqual(resNoLbl.ringsDrawn, 2);
  assert.strictEqual(resNoLbl.labelsDrawn, 0);
  assert.strictEqual(ctxNoLbl.texts.length, 0);

  // 3. projection2d_overlay.js integration: renders 2D rings even with 0 cuboids, reacts to toggle/radii/Z+, skips gallery labels
  const makeEl = (tag, cls = '') => {
    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      className: cls,
      textContent: '',
      attributes: {},
      style: {},
      dataset: {},
      children: [],
      parentElement: null,
      width: 1600,
      height: 900,
      _rect: { left: 0, top: 0, width: 320, height: 180 },
      _ctx: null,
      _ctxCalls: [],
      classList: {
        contains: (c) => el.className.split(/\s+/).includes(c),
        add: (...cs) => cs.forEach((c) => { if (!el.classList.contains(c)) el.className = `${el.className} ${c}`.trim(); }),
        remove: (...cs) => { el.className = el.className.split(/\s+/).filter((x) => x && !cs.includes(x)).join(' '); },
        toggle: (c, f) => {
          const want = f === undefined ? !el.classList.contains(c) : Boolean(f);
          if (want) el.classList.add(c);
          else el.classList.remove(c);
        },
      },
      setAttribute(k, v) { el.attributes[k] = String(v); },
      getAttribute(k) { return el.attributes[k]; },
      append(...nodes) { nodes.forEach((n) => { if (n && typeof n === 'object') { n.parentElement = el; el.children.push(n); } }); },
      appendChild(n) { el.append(n); return n; },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (sel.split(',').some((p) => cur.classList.contains(p.trim().replace(/^\./, '')))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      getBoundingClientRect() { return { ...el._rect }; },
      getContext() {
        if (!el._ctx) el._ctx = makeMockCtx();
        el._ctxCalls = el._ctx.calls;
        return el._ctx;
      },
      addEventListener() {},
      removeEventListener() {},
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            const match = sel.split(',').some((s) => {
              const t = s.trim();
              if (t === '.cvat-context-image-header') return c.classList.contains('cvat-context-image-header');
              if (t === '.cvat-context-image-wrapper') return c.classList.contains('cvat-context-image-wrapper');
              if (t === '.cvat-context-image-gallery-item') return c.classList.contains('cvat-context-image-gallery-item');
              if (t === 'canvas.cvat3dpro-proj2d-canvas') return c.tagName === 'CANVAS' && c.classList.contains('cvat3dpro-proj2d-canvas');
              if (t.includes(':not(')) return c.tagName === 'CANVAS' && !c.classList.contains('cvat3dpro-proj2d-canvas') && !c.classList.contains('cvat-cuboid-projection-overlay');
              return false;
            });
            if (match) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
    };
    return el;
  };

  const body = makeEl('body');
  const mainCard = makeEl('div', 'cvat-context-image-wrapper');
  const mainHdr = makeEl('div', 'cvat-context-image-header');
  mainHdr.textContent = 'n008__CAM_FRONT__01.jpg';
  const mainCvs = makeEl('canvas', 'cvat-context-canvas');
  mainCard.append(mainHdr, mainCvs);

  const galItem = makeEl('div', 'cvat-context-image-gallery-item');
  const galHdr = makeEl('div', 'cvat-context-image-header');
  galHdr.textContent = 'n008__CAM_BACK__01.jpg';
  const galCvs = makeEl('canvas', 'cvat-context-canvas');
  galItem.append(galHdr, galCvs);
  body.append(mainCard, galItem);

  let curSettings = M.sanitizeSettings({ auto360Fallback: true, showRangeRings2D: true, rangeRingRadii: [10, 20, 30, 50] });
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    document: {
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => makeEl(t),
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      isCvatOnlineHost: () => true,
      storageGet: async () => ({}),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false, status: 0 }),
      get3DRuntime: () => ({ frameFilename: 'f001.pcd', relatedFiles: 6, activatedStateID: null, canvasInstance: {} }),
      getSettings: () => curSettings,
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);

  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true);
  const mainOv = mainCard.querySelector('canvas.cvat3dpro-proj2d-canvas');
  const galOv = galItem.querySelector('canvas.cvat3dpro-proj2d-canvas');
  assert.ok(mainOv && mainOv._ctx.strokes.length >= 6, 'Main 360 card must draw 2D range rings even when frame has 0 cuboids');
  assert.ok(mainOv._ctx.texts.some((t) => t.text === '10m'), 'Main 360 card must draw ring distance labels');
  assert.ok(galOv && galOv._ctx.strokes.length >= 4 && galOv._ctx.texts.length === 0, 'Gallery card must draw rings cleanly without label clutter');

  // Change radii -> syncIfDirty must detect change and redraw with new label
  curSettings = M.sanitizeSettings({ ...curSettings, rangeRingRadii: [15, 25] });
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true, 'Changing rangeRingRadii must trigger 2D ring redraw');
  assert.deepStrictEqual(mainOv._ctx.texts.slice(-2).map((t) => t.text), ['15m', '25m']);

  // Change groundZOffset -> syncIfDirty detects change
  curSettings = M.sanitizeSettings({ ...curSettings, rangeRingGroundZOffset: 0.45 });
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true, 'Changing rangeRingGroundZOffset must trigger 2D ring redraw');

  // Disable showRangeRings2D -> syncIfDirty clears ring strokes cleanly
  curSettings = M.sanitizeSettings({ ...curSettings, showRangeRings2D: false });
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true, 'Disabling showRangeRings2D must trigger redraw');
  const afterDisableCalls = mainOv._ctx.calls.slice(mainOv._ctx.calls.map((c) => c[0]).lastIndexOf('clearRect'));
  assert.strictEqual(afterDisableCalls.some((c) => c[0] === 'stroke' || c[0] === 'fillText'), false, 'No rings should draw when showRangeRings2D is false');

  // 4. UI Panel Tab 2D wiring check
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  assert.ok(panelSrc.includes("'showRangeRings2D'") && panelSrc.includes('Vòng cự ly 2D'), 'Tab 2D must expose Vòng cự ly 2D checkbox');
});

runTest('camera_360_ground_zones_color_mapping_shader_hud_and_card_badges', () => {
  // 1. Settings defaults & sanitization
  assert.strictEqual(M.DEFAULT_SETTINGS.groundCameraZones, true);
  assert.strictEqual(M.sanitizeSettings({ groundCameraZones: false }).groundCameraZones, false);
  assert.strictEqual(M.sanitizeSettings({}).groundCameraZones, true);

  // 2. nuScenes 6-cam zone sector builder & point classification (+Y Forward)
  const nuscKeys = ['CAM_FRONT', 'CAM_FRONT_RIGHT', 'CAM_BACK_RIGHT', 'CAM_BACK', 'CAM_BACK_LEFT', 'CAM_FRONT_LEFT'];
  const nuscCams = {};
  nuscKeys.forEach((ck, i) => {
    const spec = M.inferAuto360CameraSpec(ck, i, 6, nuscKeys);
    nuscCams[ck.toLowerCase()] = M.buildAuto360CameraCalib(1600, 900, spec.azimuthDeg, spec.fovDeg, spec.pitchDeg, { pos: spec.pos });
  });
  const nuscZones = M.buildCameraGroundZones(nuscCams, 'cam_front');
  assert.strictEqual(nuscZones.sectors.length, 6, 'nuScenes 6-cam must build 6 distinct ground sectors');
  assert.strictEqual(nuscZones.boundaryAnglesRad.length, 6, 'nuScenes 6-cam must emit 6 cyclic boundary rays');
  assert.strictEqual(nuscZones.byCamKey.cam_front.isActive, true);
  assert.strictEqual(nuscZones.byCamKey.cam_front.shortLabel, 'FRONT');
  assert.strictEqual(nuscZones.byCamKey.cam_back.isActive, false);
  assert.strictEqual(nuscZones.byCamKey.cam_back.shortLabel, 'BACK');
  assert.notStrictEqual(nuscZones.byCamKey.cam_front.color, nuscZones.byCamKey.cam_front_right.color);
  assert.notStrictEqual(nuscZones.byCamKey.cam_front.color, nuscZones.byCamKey.cam_back.color);

  // Forward point (0, +18) -> cam_front; Rear point (0, -18) -> cam_back; Front-right (+15, +12) -> cam_front_right
  assert.strictEqual(M.classifyPointCameraZone(0, 18, nuscZones).sector.camKey, 'cam_front');
  assert.strictEqual(M.classifyPointCameraZone(0, -18, nuscZones).sector.camKey, 'cam_back');
  assert.strictEqual(M.classifyPointCameraZone(15, 12, nuscZones).sector.camKey, 'cam_front_right');
  assert.strictEqual(M.classifyPointCameraZone(-15, -8, nuscZones).sector.camKey, 'cam_back_left');

  // Coaxial VF 7-cam (cam01 wide + cam03 tele) deduplicates to 6 ground sectors while keeping both in byCamKey
  const vfKeys = ['cam01', 'cam03', 'cam05', 'cam06', 'cam07', 'cam08', 'cam09'];
  const vfCams = {};
  vfKeys.forEach((ck, i) => {
    const spec = M.inferAuto360CameraSpec(ck, i, 7, vfKeys);
    vfCams[ck] = M.buildAuto360CameraCalib(1920, 1020, spec.azimuthDeg, spec.fovDeg, spec.pitchDeg, { pos: spec.pos });
  });
  const vfZones = M.buildCameraGroundZones(vfCams, 'cam03');
  assert.strictEqual(vfZones.sectors.length, 6, 'Coaxial cam01 + cam03 should merge into 6 spatial sectors');
  assert.strictEqual(vfZones.byCamKey.cam03.color, vfZones.byCamKey.cam01.color, 'Coaxial cameras must share exact zone color');
  assert.strictEqual(vfZones.byCamKey.cam01.isActive, true, 'Selecting cam03 marks shared front sector active');

  // 3. GPU ground shader packs camera zone uniforms when enabled and falls back cleanly when disabled
  class MockAttr {
    constructor(array, itemSize) {
      this.array = array;
      this.itemSize = itemSize;
      this.count = Math.floor(array.length / itemSize);
      this.needsUpdate = false;
    }
  }
  class MockGeo {
    constructor(posAttr = null, colAttr = null) {
      this.attributes = {};
      if (posAttr) this.attributes.position = posAttr;
      if (colAttr) this.attributes.color = colAttr;
    }
    getAttribute(k) { return this.attributes[k] || null; }
    setAttribute(k, v) { this.attributes[k] = v; }
    computeBoundingSphere() {}
    dispose() {}
  }
  class MockMat {
    constructor(opts = {}) { Object.assign(this, opts); }
    dispose() {}
  }
  class MockMesh {
    constructor(geometry, material) {
      this.geometry = geometry;
      this.material = material;
      this.position = { x: 0, y: 0, z: 0 };
      this.userData = {};
    }
  }
  const posList = [];
  for (let gx = -20; gx <= 20; gx += 4) {
    for (let gy = -20; gy <= 20; gy += 4) {
      posList.push(gx, gy, -1.7);
    }
  }
  const posArr = new Float32Array(posList);
  const baseGeo = new MockGeo(new MockAttr(posArr, 3), new MockAttr(new Float32Array(posArr.length).fill(0.5), 3));
  const pScene = {
    isScene: true,
    children: [{ isPoints: true, name: 'base', geometry: baseGeo, material: new MockMat({ size: 1 }) }],
    add(x) { this.children.push(x); },
    remove(x) { this.children = this.children.filter((c) => c !== x); },
  };
  let curZoneData = nuscZones;
  const pfxSettings = M.sanitizeSettings({ showGroundPlane: true, groundCameraZones: true });
  const pfxSb = {
    window: null,
    addEventListener: () => {},
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_PROJ2D__: { getCameraGroundZones: () => curZoneData },
    __CVAT3DPRO_BRIDGE__: {
      getSettings: () => pfxSettings,
      get3DRuntime: () => ({ job: { id: 1 }, frameNumber: 0, canvasInstance: {} }),
      findCanvas3DViewsAndObjects: () => ({
        views: { perspective: { scene: pScene, camera: { isCamera: true } } },
        cube: { perspective: new MockMesh(new MockGeo(), new MockMat()) },
      }),
      findPointsObjectsInScene: (sc) => sc.children.filter((c) => c.isPoints),
      getCuboidsWithLiveTransforms: () => [],
    },
  };
  pfxSb.window = pfxSb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'point_cloud_fx.js'), 'utf8'), pfxSb);

  pfxSb.__CVAT3DPRO_POINTFX__.syncPointCloudFX({}, false);
  const gMesh = pScene.children.find((c) => c && c.name === 'cvat3dpro_ground_mesh');
  assert.ok(gMesh, 'Ground mesh created with camera zone support');
  const gShader = {
    uniforms: {},
    vertexShader: '#include <common>\n#include <begin_vertex>\n}',
    fragmentShader: '#include <common>\n#include <color_fragment>\n}',
  };
  gMesh.material.onBeforeCompile(gShader);
  assert.ok(gShader.fragmentShader.includes('uCamZonesOn') && gShader.fragmentShader.includes('uCamZoneGeom[8]') && gShader.fragmentShader.includes('uCamZoneCol[8]'));
  assert.strictEqual(gShader.uniforms.uCamZonesOn.value, 1);
  assert.strictEqual(gShader.uniforms.uCamZoneCount.value, 6);
  const frontIdx = nuscZones.byCamKey.cam_front.sectorIndex;
  assert.strictEqual(gShader.uniforms.uCamZoneCol.value[frontIdx * 4 + 3], 1, 'Active cam_front sector flag must be 1 in uniform buffer');

  pfxSettings.groundCameraZones = false;
  pfxSb.__CVAT3DPRO_POINTFX__.syncPointCloudFX({}, false);
  assert.strictEqual(gShader.uniforms.uCamZonesOn.value, 0, 'Disabling groundCameraZones must turn shader sectors off');
  assert.strictEqual(gShader.uniforms.uCamZoneCount.value, 0);

  // 4. projection2d_overlay.js card tagging + getCameraGroundZones() + overlay3d_hud.js 3D zone labels
  const mkNode = (tag, cls = '') => {
    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      className: cls,
      textContent: '',
      attributes: {},
      style: {
        setProperty(k, v) { el.style[k] = v; },
        removeProperty(k) { delete el.style[k]; },
      },
      dataset: {},
      children: [],
      parentElement: null,
      offsetWidth: 640,
      offsetHeight: 360,
      offsetLeft: 0,
      offsetTop: 0,
      width: 1600,
      height: 900,
      _rect: { left: 0, top: 0, width: 640, height: 360 },
      _ctxCalls: [],
      classList: {
        contains: (c) => el.className.split(/\s+/).includes(c),
        add: (...cs) => cs.forEach((c) => { if (!el.classList.contains(c)) el.className = `${el.className} ${c}`.trim(); }),
        remove: (...cs) => { el.className = el.className.split(/\s+/).filter((x) => x && !cs.includes(x)).join(' '); },
        toggle: (c, f) => {
          const want = f === undefined ? !el.classList.contains(c) : Boolean(f);
          if (want) el.classList.add(c);
          else el.classList.remove(c);
        },
      },
      setAttribute(k, v) { el.attributes[k] = String(v); },
      getAttribute(k) { return el.attributes[k]; },
      append(...nodes) { nodes.forEach((n) => { if (n && typeof n === 'object') { n.parentElement = el; el.children.push(n); } }); },
      appendChild(n) { el.append(n); return n; },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (sel.split(',').some((p) => cur.classList.contains(p.trim().replace(/^\./, '')))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      getBoundingClientRect() { return { ...el._rect }; },
      getContext() {
        const calls = el._ctxCalls;
        return {
          clearRect(...a) { calls.push(['clearRect', ...a]); },
          setTransform() {},
          save() {},
          restore() {},
          beginPath() {},
          closePath() {},
          moveTo() {},
          lineTo() {},
          quadraticCurveTo() {},
          setLineDash() {},
          stroke() { calls.push(['stroke']); },
          fill() { calls.push(['fill']); },
          strokeRect(...a) { calls.push(['strokeRect', ...a]); },
          fillRect(...a) { calls.push(['fillRect', ...a]); },
          fillText(...a) { calls.push(['fillText', ...a]); },
          measureText(t) { return { width: String(t || '').length * 6 }; },
        };
      },
      addEventListener() {},
      removeEventListener() {},
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            const match = sel.split(',').some((s) => {
              const t = s.trim();
              if (t.startsWith('.')) return c.classList.contains(t.slice(1));
              if (t === 'canvas.cvat3dpro-proj2d-canvas') return c.tagName === 'CANVAS' && c.classList.contains('cvat3dpro-proj2d-canvas');
              if (t === 'canvas.cvat3dpro-hud-canvas') return c.tagName === 'CANVAS' && c.classList.contains('cvat3dpro-hud-canvas');
              if (t === 'canvas.cvat3dpro-hud-persp') return c.tagName === 'CANVAS' && c.classList.contains('cvat3dpro-hud-persp');
              if (t.includes(':not(')) return c.tagName === 'CANVAS' && !c.classList.contains('cvat3dpro-proj2d-canvas') && !c.classList.contains('cvat-cuboid-projection-overlay');
              return false;
            });
            if (match) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
    };
    return el;
  };

  const domBody = mkNode('body');
  const cardFront = mkNode('div', 'cvat-context-image-wrapper');
  const hdrFront = mkNode('div', 'cvat-context-image-header');
  hdrFront.textContent = 'n008__CAM_FRONT__01.jpg';
  cardFront.append(hdrFront, mkNode('canvas', 'cvat-context-canvas'));

  const cardBack = mkNode('div', 'cvat-context-image-wrapper');
  const hdrBack = mkNode('div', 'cvat-context-image-header');
  hdrBack.textContent = 'n008__CAM_BACK__01.jpg';
  cardBack.append(hdrBack, mkNode('canvas', 'cvat-context-canvas'));

  const perspContainer = mkNode('div', 'cvat-canvas3d-perspective');
  const perspWebgl = mkNode('canvas', 'persp-gl');
  perspContainer.append(perspWebgl);
  domBody.append(perspContainer, cardFront, cardBack);

  const combSettings = M.sanitizeSettings({
    showGroundPlane: true,
    groundCameraZones: true,
    auto360Fallback: true,
    showRangeRings: false,
    showDistanceToEgo: false,
  });

  // Bird's-eye orthographic view looking down onto Z=groundZ so FRONT/BACK both project inside 640x360
  const viewMatArr = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ];
  const projMatArr = [
    1 / 40, 0, 0, 0,
    0, 1 / 40, 0, 0,
    0, 0, -1 / 100, 0,
    0, 0, 0, 1,
  ];
  let rafCb = null;
  const combSb = {
    window: null,
    devicePixelRatio: 1,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    getComputedStyle: () => ({ position: 'relative' }),
    requestAnimationFrame: (fn) => { rafCb = fn; return 1; },
    cancelAnimationFrame: () => {},
    document: {
      body: domBody,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => mkNode(t),
      querySelector: (s) => domBody.querySelector(s),
      querySelectorAll: (s) => domBody.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      isCvatOnlineHost: () => true,
      storageGet: async () => ({}),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false, status: 0 }),
      get3DRuntime: () => ({ frameFilename: 'f001.pcd', relatedFiles: 2, activatedStateID: null, canvasInstance: {} }),
      getSettings: () => combSettings,
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: true, hasRangeRings: true }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [],
      findCanvas3DViewsAndObjects: () => ({
        views: {
          perspective: {
            scene: pScene,
            renderer: { domElement: perspWebgl },
            camera: {
              matrixWorldInverse: { elements: viewMatArr },
              projectionMatrix: { elements: projMatArr },
            },
          },
        },
      }),
      findPointsObjectsInScene: (sc) => sc.children.filter((c) => c.isPoints),
    },
  };
  combSb.window = combSb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), combSb);
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'overlay3d_hud.js'), 'utf8'), combSb);

  combSb.__CVAT3DPRO_PROJ2D__.startProjection2D({});
  combSb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  const exposedZones = combSb.__CVAT3DPRO_PROJ2D__.getCameraGroundZones();
  assert.ok(exposedZones && exposedZones.sectors.length >= 2, 'projection2d_overlay must expose built camera ground zones');
  assert.ok(cardFront.classList.contains('cvat3dpro-cam-zone-tagged'), 'Front card must carry zone tag class');
  assert.strictEqual(cardFront.style['--c3p-zone-color'], exposedZones.byCamKey.cam_front.color);
  const frontPill = cardFront.querySelector('.cvat3dpro-cam-zone-pill');
  const frontPillTxt = frontPill && frontPill.querySelector('.cvat3dpro-cam-zone-txt');
  assert.ok(frontPill && frontPillTxt && frontPillTxt.textContent === 'FRONT', 'Front card must display matching FRONT pill');

  // Render 3D HUD frame and verify 3D ground camera zone labels are drawn
  combSb.__CVAT3DPRO_HUD__.startOverlay3DHud({});
  assert.ok(typeof rafCb === 'function');
  rafCb();
  const hudPersp = perspContainer.querySelector('canvas.cvat3dpro-hud-persp');
  assert.ok(hudPersp && hudPersp._ctxCalls.some((c) => c[0] === 'fillText' && c[1] === 'FRONT'), '3D HUD must draw FRONT zone label on ground plane');

  // Toggle groundCameraZones off -> pills and classes clear cleanly
  combSettings.groundCameraZones = false;
  assert.strictEqual(combSb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true);
  assert.strictEqual(cardFront.classList.contains('cvat3dpro-cam-zone-tagged'), false);
  assert.strictEqual(cardFront.querySelector('.cvat3dpro-cam-zone-pill'), null);

  // 5. UI panel & CSS wiring checks
  const panelUiSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const cssUiSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_styles.css'), 'utf8');
  assert.ok(panelUiSrc.includes('ground-mode-select') && panelUiSrc.includes('ground-cam-zones-chk') && panelUiSrc.includes('groundCameraZones'));
  assert.ok(cssUiSrc.includes('.cvat3dpro-cam-zone-tagged') && cssUiSrc.includes('.cvat3dpro-cam-zone-pill'));
});

runTest('per_camera_yaw_2deg_nudge_and_direct_numeric_input', () => {
  const makeEl = (tag = 'div', cls = '') => {
    const el = {
      tagName: String(tag).toUpperCase(),
      className: cls,
      textContent: '',
      value: '',
      attributes: {},
      style: { setProperty(k, v) { el.style[k] = v; }, removeProperty(k) { delete el.style[k]; } },
      dataset: {},
      children: [],
      parentElement: null,
      width: 1600,
      height: 900,
      _rect: { left: 0, top: 0, width: 320, height: 180 },
      _listeners: {},
      _ctxCalls: [],
      blurred: false,
      blur() { el.blurred = true; },
      classList: {
        contains: (c) => el.className.split(/\s+/).includes(c),
        add: (...cs) => cs.forEach((c) => { if (!el.classList.contains(c)) el.className = `${el.className} ${c}`.trim(); }),
        remove: (...cs) => { el.className = el.className.split(/\s+/).filter((x) => x && !cs.includes(x)).join(' '); },
        toggle: (c, f) => {
          const want = f === undefined ? !el.classList.contains(c) : Boolean(f);
          if (want) el.classList.add(c);
          else el.classList.remove(c);
        },
      },
      setAttribute(k, v) { el.attributes[k] = String(v); },
      getAttribute(k) { return el.attributes[k]; },
      append(...nodes) { nodes.forEach((n) => { if (n && typeof n === 'object') { n.parentElement = el; el.children.push(n); } }); },
      appendChild(n) { el.append(n); return n; },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (sel.split(',').some((p) => cur.classList.contains(p.trim().replace(/^\./, '')))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      getBoundingClientRect() { return { ...el._rect }; },
      getContext() {
        return {
          clearRect() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
          setLineDash() {}, stroke() {}, fill() {}, strokeRect() {}, fillRect() {}, fillText() {},
          measureText: (t) => ({ width: String(t || '').length * 6 }),
        };
      },
      addEventListener(type, fn) {
        el._listeners[type] = el._listeners[type] || [];
        el._listeners[type].push(fn);
      },
      removeEventListener() {},
      dispatch(type, ev = {}) {
        (el._listeners[type] || []).forEach((fn) => fn(ev));
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            const match = sel.split(',').some((s) => {
              const t = s.trim();
              if (t.startsWith('.')) return c.classList.contains(t.slice(1));
              if (t === 'canvas.cvat3dpro-proj2d-canvas') return c.tagName === 'CANVAS' && c.classList.contains('cvat3dpro-proj2d-canvas');
              if (t.includes(':not(')) return c.tagName === 'CANVAS' && !c.classList.contains('cvat3dpro-proj2d-canvas') && !c.classList.contains('cvat-cuboid-projection-overlay');
              return false;
            });
            if (match) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
    };
    return el;
  };

  const body = makeEl('body');
  const card = makeEl('div', 'cvat-context-image-wrapper');
  const hdr = makeEl('div', 'cvat-context-image-header');
  hdr.textContent = 'n008__CAM_FRONT__01.jpg';
  const origCvs = makeEl('canvas', 'cvat-context-canvas');
  card.append(hdr, origCvs);
  body.appendChild(card);

  let curSettings = M.sanitizeSettings({ auto360Fallback: true });
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    document: {
      body,
      activeElement: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => makeEl(t),
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      isCvatOnlineHost: () => true,
      storageGet: async () => ({}),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false, status: 0 }),
      get3DRuntime: () => ({ frameFilename: 'f001.pcd', relatedFiles: 6, activatedStateID: null, canvasInstance: {} }),
      getSettings: () => curSettings,
      updateSettings: (patch) => {
        curSettings = M.sanitizeSettings({ ...curSettings, ...patch });
        sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
      },
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});

  const nudges = hdr.querySelectorAll('.cvat3dpro-proj-nudge');
  const yawInput = hdr.querySelector('.cvat3dpro-proj-yaw-input');
  assert.strictEqual(nudges.length, 2);
  assert.ok(yawInput, 'Compact numeric Yaw input must be rendered between ◀ and ▶');
  assert.strictEqual(yawInput.value, '0');

  // Default click steps +-2 deg
  let stopped = 0;
  nudges[1].dispatch('click', { shiftKey: false, altKey: false, stopPropagation() { stopped++; } });
  assert.strictEqual(curSettings.auto360CamOffsets.cam_front.yaw, 2, 'Right nudge must increment by +2°');
  assert.strictEqual(yawInput.value, '2');
  assert.ok(yawInput.classList.contains('is-offset'));

  nudges[0].dispatch('click', { shiftKey: true, altKey: false, stopPropagation() {} });
  assert.strictEqual(curSettings.auto360CamOffsets.cam_front.yaw, 1.5, 'Shift+Left nudge must decrement by -0.5°');
  assert.strictEqual(yawInput.value, '1.5');

  nudges[1].dispatch('click', { shiftKey: false, altKey: true, stopPropagation() {} });
  assert.strictEqual(curSettings.auto360CamOffsets.cam_front.yaw, 11.5, 'Alt+Right nudge must increment by +10°');

  // Direct numeric input + keydown propagation guard
  let keyStopped = false;
  let enterPrevented = false;
  yawInput.value = '-4.5';
  yawInput.dispatch('input', {});
  assert.strictEqual(curSettings.auto360CamOffsets.cam_front.yaw, -4.5, 'Live decimal input must update cam_front yaw immediately');
  yawInput.dispatch('keydown', { key: 'Enter', stopPropagation() { keyStopped = true; }, preventDefault() { enterPrevented = true; } });
  assert.strictEqual(keyStopped, true, 'Keydown inside yaw input must not leak to CVAT shortcuts');
  assert.strictEqual(enterPrevented, true);
  assert.strictEqual(yawInput.blurred, true);

  // Double-click resets per-camera yaw to 0 and cleans empty entry
  yawInput.dispatch('dblclick', { stopPropagation() {} });
  assert.strictEqual(curSettings.auto360CamOffsets.cam_front, undefined, 'Resetting to 0° must clean empty offset entry');
  assert.strictEqual(yawInput.value, '0');
  assert.strictEqual(yawInput.classList.contains('is-offset'), false);

  // Set non-zero offset on cam_front, then switch card to cam_back -> input reflects cam_back (0), switch back -> shows saved cam_front yaw
  yawInput.value = '6';
  yawInput.dispatch('change', {});
  assert.strictEqual(curSettings.auto360CamOffsets.cam_front.yaw, 6);
  hdr.textContent = 'n008__CAM_BACK__01.jpg';
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(yawInput.value, '0', 'Switching card camera must display new camera offset (0)');
  hdr.textContent = 'n008__CAM_FRONT__01.jpg';
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(yawInput.value, '6', 'Switching back must restore cam_front saved offset');

  const cssSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_styles.css'), 'utf8');
  assert.ok(cssSrc.includes('.cvat3dpro-proj-yaw-input') && cssSrc.includes('.cvat3dpro-proj-controls.is-auto .cvat3dpro-proj-yaw-input'));
});

runTest('draggable_perspective_action_dock_with_persistence_and_reset', () => {
  const makeEl = (tag = 'div') => {
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      textContent: '',
      attributes: {},
      style: {},
      dataset: {},
      children: [],
      parentElement: null,
      offsetWidth: 0,
      offsetHeight: 0,
      offsetTop: 0,
      _rect: { left: 0, top: 0, width: 0, height: 0 },
      _listeners: {},
      classList: {
        contains: (c) => el.className.split(/\s+/).includes(c),
        add: (...cs) => cs.forEach((c) => { if (!el.classList.contains(c)) el.className = `${el.className} ${c}`.trim(); }),
        remove: (...cs) => { el.className = el.className.split(/\s+/).filter((x) => x && !cs.includes(x)).join(' '); },
        toggle: (c, f) => {
          const want = f === undefined ? !el.classList.contains(c) : Boolean(f);
          if (want) el.classList.add(c);
          else el.classList.remove(c);
        },
      },
      setAttribute(k, v) { el.attributes[k] = String(v); },
      append(...nodes) { nodes.forEach((n) => { if (n && typeof n === 'object') { n.parentElement = el; el.children.push(n); } }); },
      appendChild(n) { el.append(n); return n; },
      replaceChildren(...nodes) { el.children = []; el.append(...nodes); },
      replaceWith(next) {
        const p = el.parentElement;
        if (!p) return;
        const idx = p.children.indexOf(el);
        if (idx >= 0) {
          next.parentElement = p;
          p.children[idx] = next;
          el.parentElement = null;
        }
      },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      closest() { return null; },
      getBoundingClientRect() {
        if ((el.className || '').includes('cvat3dpro-dock')) {
          const lx = parseFloat(el.style.left);
          const ty = parseFloat(el.style.top);
          return {
            left: Number.isFinite(lx) ? lx : 250,
            top: Number.isFinite(ty) ? ty : 40,
            width: 400,
            height: 30,
          };
        }
        return { ...el._rect };
      },
      addEventListener(type, fn) {
        el._listeners[type] = el._listeners[type] || [];
        el._listeners[type].push(fn);
      },
      dispatch(type, ev = {}) {
        (el._listeners[type] || []).forEach((fn) => fn(ev));
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            const match = sel.split(',').some((s) => {
              const t = s.trim();
              if (t === '.cvat3dpro-dock') return (c.className || '').split(/\s+/).includes('cvat3dpro-dock');
              if (t.startsWith('.')) return c.classList.contains(t.slice(1));
              return false;
            });
            if (match) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
    };
    return el;
  };

  const body = makeEl('body');
  const persp = makeEl('div');
  persp.className = 'cvat-canvas3d-perspective';
  persp._rect = { left: 0, top: 0, width: 900, height: 600 };
  persp.offsetWidth = 900;
  persp.offsetHeight = 600;
  body.appendChild(persp);

  const memLS = {};
  const winListeners = {};
  const sb = {
    window: null,
    localStorage: {
      getItem: (k) => (k in memLS ? memLS[k] : null),
      setItem: (k, v) => { memLS[k] = String(v); },
      removeItem: (k) => { delete memLS[k]; },
    },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener(t, fn) {
      winListeners[t] = winListeners[t] || [];
      winListeners[t].push(fn);
    },
    removeEventListener(t, fn) {
      if (winListeners[t]) winListeners[t] = winListeners[t].filter((f) => f !== fn);
    },
    dispatchWin(t, ev = {}) {
      (winListeners[t] || []).forEach((fn) => fn(ev));
    },
    getComputedStyle: () => ({ position: 'relative' }),
    document: {
      body,
      activeElement: null,
      createElement: (t) => makeEl(t),
      querySelector: (s) => (s === '.cvat-canvas3d-perspective' ? persp : body.querySelector(s)),
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      getSettings: () => M.sanitizeSettings({}),
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8'), sb);
  sb.__CVAT3DPRO_UI__.startUIPanel({});

  const dock = persp.querySelector('.cvat3dpro-dock');
  const handle = dock && dock.querySelector('.cvat3dpro-dock-drag-handle');
  assert.ok(dock && handle, 'Expanded dock must include drag handle ⋮⋮');
  assert.strictEqual(dock.style.top, '40px');
  assert.strictEqual(dock.style.left, '');

  // Drag handle down-right by (+120, +180) from initial (250, 40) -> expects (370, 220)
  handle.dispatch('pointerdown', { button: 0, clientX: 255, clientY: 50, preventDefault() {}, stopPropagation() {} });
  assert.ok(dock.classList.contains('is-dragging'));
  sb.dispatchWin('pointermove', { clientX: 375, clientY: 230, preventDefault() {} });
  assert.strictEqual(dock.style.left, '370px');
  assert.strictEqual(dock.style.top, '220px');
  assert.strictEqual(dock.style.transform, 'none');
  sb.dispatchWin('pointerup', {});
  assert.strictEqual(dock.classList.contains('is-dragging'), false);
  assert.deepStrictEqual(JSON.parse(memLS.cvat3dpro_dock_pos), { x: 370, y: 220 });

  // Position persists across full dock re-sync
  sb.__CVAT3DPRO_UI__.syncPerspectiveDock();
  const dockAfterSync = persp.querySelector('.cvat3dpro-dock');
  assert.strictEqual(dockAfterSync.style.left, '370px');
  assert.strictEqual(dockAfterSync.style.top, '220px');

  // Out-of-bounds drag clamps within perspective canvas (maxX = 900 - 400 - 8 = 492, maxY = 600 - 30 - 8 = 562)
  const handleAfter = dockAfterSync.querySelector('.cvat3dpro-dock-drag-handle');
  handleAfter.dispatch('pointerdown', { button: 0, clientX: 375, clientY: 230, preventDefault() {}, stopPropagation() {} });
  sb.dispatchWin('pointermove', { clientX: 1200, clientY: 999, preventDefault() {} });
  sb.dispatchWin('pointerup', {});
  assert.deepStrictEqual(JSON.parse(memLS.cvat3dpro_dock_pos), { x: 492, y: 562 });

  // Double-click drag handle resets back to top-center
  handleAfter.dispatch('dblclick', { stopPropagation() {} });
  assert.strictEqual(memLS.cvat3dpro_dock_pos, undefined);
  assert.strictEqual(dockAfterSync.style.left, '');
  assert.strictEqual(dockAfterSync.style.transform, '');
  assert.strictEqual(dockAfterSync.style.top, '40px');

  const cssUi = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_styles.css'), 'utf8');
  assert.ok(cssUi.includes('.cvat3dpro-dock-drag-handle') && cssUi.includes('.cvat3dpro-dock.is-dragging'));
});

runTest('worklog_unlimited_storage_local_folder_and_server_sync', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
  assert.ok(Array.isArray(manifest.permissions) && manifest.permissions.includes('unlimitedStorage'), 'manifest must include unlimitedStorage');

  const writtenFiles = {};
  const mockDirHandle = {
    name: 'cvat-logs-disk',
    async getFileHandle(name) {
      return {
        async createWritable() {
          let buf = '';
          return {
            async write(chunk) { buf += String(chunk); },
            async close() { writtenFiles[name] = buf; },
          };
        },
      };
    },
  };

  const postCalls = [];
  const memStorage = {};
  const memLS = {};
  const sb = {
    window: null,
    Date,
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    showDirectoryPicker: async () => mockDirHandle,
    localStorage: {
      getItem: (k) => (k in memLS ? memLS[k] : null),
      setItem: (k, v) => { memLS[k] = String(v); },
      removeItem: (k) => { delete memLS[k]; },
    },
    document: {
      hidden: false,
      visibilityState: 'visible',
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      isCvatOnlineHost: () => true,
      storageGet: async (keys) => {
        const out = {};
        (keys || []).forEach((k) => { if (k in memStorage) out[k] = memStorage[k]; });
        return out;
      },
      storageSet: async (obj) => { Object.assign(memStorage, obj); return true; },
      fetchLocalHttp: async (url, opts) => {
        postCalls.push({ url, opts });
        return { ok: true, status: 200, data: { ok: true, events_added: (opts.body && opts.body.events ? opts.body.events.length : 0) } };
      },
      get3DRuntime: () => ({
        job: { id: 88, taskId: 12 },
        frameNumber: 3,
        frameFilename: 'frame_003.pcd',
        canvasInstance: {},
        cuboids: [],
        activatedStateID: null,
        user: { username: 'hoa' },
      }),
      getCuboidsWithLiveTransforms: () => [],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'activity_logger.js'), 'utf8'), sb);
  const L = sb.__CVAT3DPRO_LOGGER__;
  const U = sb.__CVAT3DPRO_LOG_UTILS__;

  assert.strictEqual(U.DEFAULT_LOG_CONFIG.maxEvents, 50000);
  assert.strictEqual(U.DEFAULT_LOG_CONFIG.maxSessions, 2000);
  const bigSan = U.sanitizeWorklogStore({ config: { maxEvents: 500000, maxSessions: 10000, localServerSync: true } });
  assert.strictEqual(bigSan.config.maxEvents, 500000);
  assert.strictEqual(bigSan.config.maxSessions, 10000);
  assert.strictEqual(bigSan.config.localServerSync, true);

  L.startActivityLogger({});
  L.logAction('tool_fit', 'smart', { clientID: 1 });

  // 1. Local folder picker writes all 4 files cleanly
  const pickRes = await L.pickLocalLogDirectory();
  assert.strictEqual(pickRes.ok, true);
  assert.strictEqual(pickRes.dirName, 'cvat-logs-disk');
  assert.ok(writtenFiles['cvat3dpro_worklog.json'] && writtenFiles['cvat3dpro_worklog.json'].includes('tool_fit'));
  assert.ok(writtenFiles['cvat3dpro_sessions.csv'] && writtenFiles['cvat3dpro_frames.csv'] && writtenFiles['cvat3dpro_events.csv']);
  let snap = L.getLiveSnapshot();
  assert.strictEqual(snap.localSync.dirConnected, true);
  assert.strictEqual(snap.localSync.dirName, 'cvat-logs-disk');

  L.disconnectLocalLogDirectory();
  assert.strictEqual(L.getLiveSnapshot().localSync.dirConnected, false);

  // 2. Local :5055 HTTP server sync sends incremental unseen events without duplicates
  await L.updateConfig({ localServerSync: true });
  assert.strictEqual(postCalls.length, 1);
  assert.strictEqual(postCalls[0].url, 'http://127.0.0.1:5055/api/vf3d/worklog');
  assert.ok(postCalls[0].opts.body.events.some((e) => e.type === 'tool_fit'));
  assert.strictEqual(L.getLiveSnapshot().localSync.serverStatus, 'ok');

  // Second flush with only 1 new event sends ONLY the new event, not re-sending old ones
  L.logAction('tool_yaw_align', 'smart', { clientID: 2 });
  await L.flushNow(false);
  assert.strictEqual(postCalls.length, 2);
  assert.strictEqual(postCalls[1].opts.body.events.length, 1);
  assert.strictEqual(postCalls[1].opts.body.events[0].type, 'tool_yaw_align');

  // 3. UI Panel & Popup wiring checks
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const popupHtmlSrc = fs.readFileSync(path.join(EXT_DIR, 'popup.html'), 'utf8');
  assert.ok(panelSrc.includes('log-limit-select') && panelSrc.includes('log-pick-dir-btn') && panelSrc.includes('log-server-sync-cb'));
  assert.ok(popupHtmlSrc.includes('selWorklogLimit') && popupHtmlSrc.includes('optWorklogServerSync'));
});

runTest('ground_plane_depth_and_range_color_modes', () => {
  // 1. Settings defaults & bidirectional sync between groundColorMode and groundCameraZones
  assert.strictEqual(M.DEFAULT_SETTINGS.groundColorMode, 'cam360');
  const sDepth = M.sanitizeSettings({ groundColorMode: 'depth' });
  assert.strictEqual(sDepth.groundColorMode, 'depth');
  assert.strictEqual(sDepth.groundCameraZones, false);
  const sRange = M.sanitizeSettings({ groundColorMode: 'range' });
  assert.strictEqual(sRange.groundColorMode, 'range');
  assert.strictEqual(sRange.groundCameraZones, false);
  const sLegacyOff = M.sanitizeSettings({ groundCameraZones: false });
  assert.strictEqual(sLegacyOff.groundColorMode, 'solid');
  assert.strictEqual(sLegacyOff.groundCameraZones, false);

  // 2. Pure depth & range color ramp helpers
  const lowCol = M.groundDepthToRgb01(-0.5);
  const midCol = M.groundDepthToRgb01(0.0);
  const highCol = M.groundDepthToRgb01(0.5);
  assert.ok(lowCol[2] > lowCol[0] && lowCol[2] > 0.8, 'Deep low terrain (-0.5m) maps to blue');
  assert.ok(midCol[1] > midCol[0] && midCol[1] > midCol[2], 'Level terrain (0m) maps to emerald green');
  assert.ok(highCol[0] > highCol[1] && highCol[0] > 0.85, 'Elevated terrain (+0.5m) maps to coral red');

  const nearCol = M.groundRangeToRgb01(0);
  const midRangeCol = M.groundRangeToRgb01(27.5);
  const farCol = M.groundRangeToRgb01(55);
  assert.ok(nearCol[0] > nearCol[2] && nearCol[0] > 0.85, 'Near 0m ground maps to red');
  assert.ok(midRangeCol[1] > midRangeCol[0] && midRangeCol[1] > 0.7, 'Mid 27.5m ground maps to green');
  assert.ok(farCol[2] > farCol[0] && farCol[2] > 0.85, 'Far 55m+ ground maps to blue');

  // 3. GPU ground shader uniform switching (cam360=1 -> depth=2 -> range=3 -> solid=0) in-place
  class MockAttr {
    constructor(a, sz) { this.array = a; this.itemSize = sz; this.count = Math.floor(a.length / sz); }
  }
  class MockGeo {
    constructor(p, c) { this.attrs = {}; if (p) this.attrs.position = p; if (c) this.attrs.color = c; }
    getAttribute(k) { return this.attrs[k] || null; }
    setAttribute(k, v) { this.attrs[k] = v; }
    computeBoundingSphere() {}
  }
  class MockMat { constructor(o = {}) { Object.assign(this, o); } }
  class MockMesh { constructor(g, m) { this.geometry = g; this.material = m; this.position = { x: 0, y: 0, z: 0 }; this.userData = {}; } }

  const pts = [];
  for (let gx = -20; gx <= 20; gx += 4) {
    for (let gy = -20; gy <= 20; gy += 4) {
      pts.push(gx, gy, -1.75 + gx * 0.02);
    }
  }
  const pArr = new Float32Array(pts);
  const scene = {
    isScene: true,
    children: [{ isPoints: true, name: 'base', geometry: new MockGeo(new MockAttr(pArr, 3), new MockAttr(new Float32Array(pArr.length).fill(0.5), 3)), material: new MockMat({ size: 1 }) }],
    add(x) { this.children.push(x); },
    remove(x) { this.children = this.children.filter((c) => c !== x); },
  };
  const liveCfg = M.sanitizeSettings({ showGroundPlane: true, groundColorMode: 'depth' });
  const sb = {
    window: null,
    addEventListener: () => {},
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      getSettings: () => liveCfg,
      get3DRuntime: () => ({ job: { id: 1 }, frameNumber: 0, canvasInstance: {} }),
      findCanvas3DViewsAndObjects: () => ({
        views: { perspective: { scene, camera: { isCamera: true } } },
        cube: { perspective: new MockMesh(new MockGeo(), new MockMat()) },
      }),
      findPointsObjectsInScene: (sc) => sc.children.filter((c) => c.isPoints),
      getCuboidsWithLiveTransforms: () => [],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'point_cloud_fx.js'), 'utf8'), sb);

  sb.__CVAT3DPRO_POINTFX__.syncPointCloudFX({}, false);
  const gMesh = scene.children.find((c) => c && c.name === 'cvat3dpro_ground_mesh');
  assert.ok(gMesh, 'Ground mesh must exist');
  const sh = {
    uniforms: {},
    vertexShader: '#include <common>\n#include <begin_vertex>\n}',
    fragmentShader: '#include <common>\n#include <color_fragment>\n}',
  };
  gMesh.material.onBeforeCompile(sh);
  assert.ok(
    sh.fragmentShader.includes('uGroundColorMode') &&
    sh.fragmentShader.includes('uGroundPlaneA') &&
    sh.fragmentShader.includes('uGroundPlaneB') &&
    sh.fragmentShader.includes('uGroundRefZ') &&
    sh.fragmentShader.includes('reliefMask'),
  );
  assert.ok(!sh.fragmentShader.includes('vC3pGPos.z - uGroundRefZ') && !sh.fragmentShader.includes('zeroDist'));
  assert.strictEqual(sh.uniforms.uGroundColorMode.value, 2, 'depth mode maps to shader code 2');
  assert.ok(Math.abs(sh.uniforms.uGroundPlaneA.value - 0.02) < 0.008, 'detrends X slope');
  assert.ok(Math.abs(sh.uniforms.uGroundPlaneB.value) < 0.008, 'detrends Y slope');
  assert.ok(Math.abs(sh.uniforms.uGroundRefZ.value - (-1.75)) < 0.08);
  assert.strictEqual(sh.uniforms.uCamZonesOn.value, 0);

  liveCfg.groundColorMode = 'range';
  sb.__CVAT3DPRO_POINTFX__.syncPointCloudFX({}, false);
  assert.strictEqual(scene.children.find((c) => c && c.name === 'cvat3dpro_ground_mesh'), gMesh, 'Must update in-place');
  assert.strictEqual(sh.uniforms.uGroundColorMode.value, 3, 'range mode maps to shader code 3');

  liveCfg.groundColorMode = 'solid';
  sb.__CVAT3DPRO_POINTFX__.syncPointCloudFX({}, false);
  assert.strictEqual(sh.uniforms.uGroundColorMode.value, 0, 'solid mode maps to shader code 0');

  liveCfg.groundColorMode = 'cam360';
  liveCfg.groundCameraZones = true;
  sb.__CVAT3DPRO_POINTFX__.syncPointCloudFX({}, false);
  assert.strictEqual(sh.uniforms.uGroundColorMode.value, 1, 'cam360 mode maps to shader code 1');

  // 4. UI, HUD & CSS wiring checks
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_styles.css'), 'utf8');
  const hudSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'overlay3d_hud.js'), 'utf8');
  assert.ok(panelSrc.includes('ground-mode-select') && panelSrc.includes('ground-depth-legend') && panelSrc.includes('ground-range-legend'));
  assert.ok(panelSrc.includes('⛰ Lồi lõm (ΔZ)') && panelSrc.includes("'-0.5m'") && panelSrc.includes("'+0.5m'"));
  assert.ok(hudSrc.includes('groundSurface.plane[0]') && hudSrc.includes('groundSurface.plane[1]'));
  assert.ok(cssSrc.includes('.cvat3dpro-ground-depth-grad') && cssSrc.includes('.cvat3dpro-ground-range-grad'));
});

runTest('ground_locked_spawn_preview_ray_intersection_and_one_undo_commit', () => {
  // 1. Settings defaults & sanitization
  assert.strictEqual(M.DEFAULT_SETTINGS.autoGroundOnSpawn, true);
  assert.strictEqual(M.DEFAULT_SETTINGS.autoPriorOnSpawn, false);
  assert.strictEqual(M.DEFAULT_SETTINGS.autoFitOnSpawn, false);
  const sanDef = M.sanitizeSettings({});
  assert.strictEqual(sanDef.autoGroundOnSpawn, true);
  assert.strictEqual(sanDef.autoPriorOnSpawn, false);
  assert.strictEqual(sanDef.autoFitOnSpawn, false);
  const sanCustom = M.sanitizeSettings({ autoGroundOnSpawn: false, autoPriorOnSpawn: true, autoFitOnSpawn: true });
  assert.strictEqual(sanCustom.autoGroundOnSpawn, false);
  assert.strictEqual(sanCustom.autoPriorOnSpawn, true);
  assert.strictEqual(sanCustom.autoFitOnSpawn, true);

  // Build camera matrices helper (Z-up right-handed, camera looks along local -Z)
  const makeLookAtMatrices = (eye, target) => {
    const fx = target[0] - eye[0];
    const fy = target[1] - eye[1];
    const fz = target[2] - eye[2];
    const fl = Math.hypot(fx, fy, fz);
    const zx = -fx / fl;
    const zy = -fy / fl;
    const zz = -fz / fl; // camera local +Z points away from target
    // right = up(0,0,1) x z
    let rx = 0 * zz - 1 * zy;
    let ry = 1 * zx - 0 * zz;
    let rz = 0 * zy - 0 * zx;
    const rl = Math.hypot(rx, ry, rz);
    rx /= rl;
    ry /= rl;
    rz /= rl;
    // trueUp = z x right
    const ux = zy * rz - zz * ry;
    const uy = zz * rx - zx * rz;
    const uz = zx * ry - zy * rx;

    const matrixWorld = [
      rx, ry, rz, 0,
      ux, uy, uz, 0,
      zx, zy, zz, 0,
      eye[0], eye[1], eye[2], 1,
    ];
    const viewMatrix = [
      rx, ux, zx, 0,
      ry, uy, zy, 0,
      rz, uz, zz, 0,
      -(rx * eye[0] + ry * eye[1] + rz * eye[2]),
      -(ux * eye[0] + uy * eye[1] + uz * eye[2]),
      -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
      1,
    ];
    return { matrixWorld, viewMatrix };
  };

  const makePerspectiveProj = (fovDeg = 60, aspect = 1.6, near = 0.1, far = 500) => {
    const f = 1 / Math.tan(((fovDeg * Math.PI) / 180) * 0.5);
    const nf = 1 / (near - far);
    return [
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, 2 * far * near * nf, 0,
    ];
  };

  // 2. Ray extraction + sloped ground convergence
  const slopePts = [];
  const trueSlopeZ = (x, y) => -1.73 + 0.05 * x - 0.03 * y;
  for (let gx = -25; gx <= 40; gx += 2) {
    for (let gy = -25; gy <= 25; gy += 2) {
      slopePts.push(gx, gy, trueSlopeZ(gx, gy));
    }
  }
  const slopeArr = new Float32Array(slopePts);
  const surface = M.buildGroundSurfaceModel(slopeArr);
  assert.ok(surface && surface.ok, 'Sloped road surface must build');

  const eye = [0, -10, 8];
  const lookTarget = [12, 4, trueSlopeZ(12, 4)];
  const { matrixWorld, viewMatrix } = makeLookAtMatrices(eye, lookTarget);
  const projMat = makePerspectiveProj(60, 1.6, 0.1, 500);

  const rayMw = M.computeCameraRayFromNdc(0, 0, matrixWorld, projMat, null);
  const rayVm = M.computeCameraRayFromNdc(0, 0, null, projMat, viewMatrix);
  assert.ok(rayMw && rayVm && !rayMw.isOrtho);
  for (let i = 0; i < 3; i++) {
    assert.ok(Math.abs(rayMw.origin[i] - rayVm.origin[i]) < 1e-6);
    assert.ok(Math.abs(rayMw.dir[i] - rayVm.dir[i]) < 1e-6);
  }

  const hit = M.intersectCameraRayWithGroundSurface(rayMw.origin, rayMw.dir, surface, -1.73, { zOffset: 0, maxRadius: 65 });
  assert.ok(hit && hit.ok && !hit.horizonClamped);
  const expectedZ = M.sampleGroundSurfaceZ(surface, hit.x, hit.y, -1.73);
  assert.ok(Math.abs(hit.x - 12) < 0.25 && Math.abs(hit.y - 4) < 0.25, `Expected hit near (12,4), got (${hit.x.toFixed(2)}, ${hit.y.toFixed(2)})`);
  assert.ok(Math.abs(hit.z - expectedZ) < 0.02, 'Ray intersection must converge cleanly to sloped ground height');

  // Orthographic ray branch check
  const orthoProj = [0.05, 0, 0, 0, 0, 0.08, 0, 0, 0, 0, -0.01, 0, 0, 0, 0, 1];
  const rayOrtho = M.computeCameraRayFromNdc(0.5, -0.5, matrixWorld, orthoProj);
  assert.ok(rayOrtho && rayOrtho.isOrtho);

  // Upward sky ray must clamp safely onto ground within <= 65m instead of floating in sky
  const { matrixWorld: skyMw } = makeLookAtMatrices([0, 0, 1.5], [20, 0, 6.0]);
  const skyRay = M.computeCameraRayFromNdc(0, 0.85, skyMw, projMat);
  const skyHit = M.intersectCameraRayWithGroundSurface(skyRay.origin, skyRay.dir, surface, -1.73, { maxRadius: 65 });
  assert.ok(skyHit && skyHit.ok && skyHit.horizonClamped === true);
  assert.ok(skyHit.distEgo <= 65.01, `Horizon-clamped ray must stay within 65m, got ${skyHit.distEgo}`);
  assert.ok(Math.abs(skyHit.z - M.sampleGroundSurfaceZ(surface, skyHit.x, skyHit.y, -1.73)) < 0.02);

  // 3. computeSpawnGroundedPoints combining anchor + prior + yaw + ground tilt in one array
  const floatingRaw = [2, -3, 6.5, 0, 0, 0, 2.0, 2.0, 1.5];
  const gRes = M.computeSpawnGroundedPoints(floatingRaw, {
    anchor: { x: 14, y: 2, groundZ: trueSlopeZ(14, 2), altBypass: false },
    positions: slopeArr,
    surface,
    rawGroundZ: -1.73,
    groundZOffset: 0,
    autoGround: true,
    tiltToSlope: true,
    autoPrior: true,
    labelName: 'car',
    newBoxYawDeg: -90,
  });
  assert.strictEqual(gRes.changed, true);
  assert.strictEqual(gRes.groundSnapped, true);
  assert.strictEqual(gRes.usedAnchor, true);
  assert.strictEqual(gRes.priorApplied, true);
  assert.strictEqual(gRes.oriented, true);
  assert.ok(Math.abs(gRes.points[0] - 14) < 1e-4 && Math.abs(gRes.points[1] - 2) < 1e-4);
  assert.ok(Math.abs(gRes.points[5] - (-Math.PI / 2)) < 1e-4);
  assert.deepStrictEqual([gRes.points[6], gRes.points[7], gRes.points[8]], [4.5, 1.9, 1.55]);
  const bottomAfter = gRes.points[2] - gRes.points[8] * 0.5;
  assert.ok(Math.abs(bottomAfter - trueSlopeZ(14, 2)) < 0.12, `BottomZ ${bottomAfter.toFixed(3)} should sit flush near ${trueSlopeZ(14, 2).toFixed(3)}`);

  const altRes = M.computeSpawnGroundedPoints(floatingRaw, {
    anchor: { x: 14, y: 2, groundZ: trueSlopeZ(14, 2), altBypass: true },
    positions: slopeArr,
    surface,
    rawGroundZ: -1.73,
    autoGround: true,
  });
  assert.strictEqual(altRes.groundSnapped, false);
  assert.strictEqual(altRes.points[2], 6.5);

  // 4. smart_tools.js live Draw preview lock + 1-Undo spawn commit + Alt bypass
  const cubePersp = {
    position: { x: 0, y: 0, z: 12.0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 4.5, y: 1.9, z: 1.55 },
    parent: {},
    visible: true,
    updateMatrixWorld() {},
  };
  const perspCam = {
    matrixWorld: { elements: matrixWorld },
    matrixWorldInverse: { elements: viewMatrix },
    projectionMatrix: { elements: projMat },
    updateMatrixWorld() {},
  };
  let livePreviewEvents = [];
  let statesList = [{ clientID: 1, shapeType: 'cuboid', points: [5, 0, trueSlopeZ(5, 0) + 0.8, 0, 0, 0, 4, 2, 1.5] }];
  const updateLog = [];
  const smartCfg = M.sanitizeSettings({ autoGroundOnSpawn: true, autoPriorOnSpawn: false, autoFitOnSpawn: false, tiltBoxToGround: true });
  const smSandbox = {
    window: null,
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: (ev) => { if (ev && ev.type === 'cvat:3d-live-preview') livePreviewEvents.push(ev.detail); },
    addEventListener: () => {},
    removeEventListener: () => {},
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      getSettings: () => smartCfg,
      updateSettings: (patch) => Object.assign(smartCfg, patch),
      get3DRuntime: () => ({ job: { id: 7, taskId: 2 }, frameNumber: 0, activatedStateID: null, states: statesList, canvasInstance: {} }),
      findCanvas3DViewsAndObjects: () => ({
        views: {
          perspective: {
            camera: perspCam,
            scene: { children: [{ isPoints: true, geometry: { getAttribute: () => ({ array: slopeArr }) } }] },
          },
        },
        cube: { perspective: cubePersp },
      }),
      findPointsObjectsInScene: (sc) => sc.children.filter((c) => c.isPoints),
      getCuboidsWithLiveTransforms: () => statesList.map((s) => ({ ...s, isActive: false, isLive: false })),
      updateCuboidPoints: async (_store, stObj, nextPts) => {
        stObj.points = [...nextPts];
        updateLog.push({ id: stObj.clientID, pts: [...nextPts] });
        return true;
      },
    },
  };
  smSandbox.window = smSandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'smart_tools.js'), 'utf8'), smSandbox);
  smSandbox.__CVAT3DPRO_SMART__.startSmartTools({});

  // Move cursor over perspective while CVAT tries to place preview box high in sky (z=12)
  const assist = smSandbox.__CVAT3DPRO_SMART__.syncDrawPreviewToGround({}, { ndcX: 0, ndcY: 0, altKey: false });
  assert.ok(assist && assist.active && assist.locked && !assist.altBypass);
  assert.ok(livePreviewEvents.length >= 1 && livePreviewEvents[0].mode === 'draw');
  assert.ok(Math.abs(cubePersp.position.x - hit.x) < 1e-4 && Math.abs(cubePersp.position.y - hit.y) < 1e-4);
  assert.ok(Math.abs((cubePersp.position.z - 1.55 * 0.5) - hit.z) < 0.02, 'Draw preview box must sit flush on sloped ground');

  // User clicks -> CVAT adds box #501 with high Z=15 -> post-spawn commits ground anchor in 1 Undo step
  const box501 = { clientID: 501, shapeType: 'cuboid', label: { name: 'Car' }, points: [1.5, -2.0, 15.0, 0, 0, 0, 4.5, 1.9, 1.55] };
  statesList.push(box501);
  smSandbox.__CVAT3DPRO_SMART__.handleStoreChangeForAutoOrient({});
  assert.strictEqual(updateLog.length, 1, 'Spawn landing must commit in 1 Undo step');
  assert.strictEqual(updateLog[0].id, 501);
  assert.ok(Math.abs(box501.points[0] - hit.x) < 1e-4 && Math.abs(box501.points[1] - hit.y) < 1e-4);
  assert.ok(Math.abs((box501.points[2] - 1.55 * 0.5) - hit.z) < 0.12);

  // Alt held -> bypass ground lock both in preview and post-spawn commit
  cubePersp.position.z = 12.0;
  const altAssist = smSandbox.__CVAT3DPRO_SMART__.syncDrawPreviewToGround({}, { ndcX: 0, ndcY: 0, altKey: true });
  assert.ok(altAssist && altAssist.altBypass === true && altAssist.locked === false);
  assert.strictEqual(cubePersp.position.z, 12.0, 'Holding Alt must preserve elevated preview Z');
  const box502 = { clientID: 502, shapeType: 'cuboid', points: [hit.x, hit.y, 12.0, 0, 0, 0, 4.5, 1.9, 1.55] };
  statesList.push(box502);
  smSandbox.__CVAT3DPRO_SMART__.handleStoreChangeForAutoOrient({});
  assert.strictEqual(updateLog.length, 1, 'Alt bypass must NOT snap newly spawned overhead cuboid down to ground');
  assert.strictEqual(box502.points[2], 12.0);
  smSandbox.__CVAT3DPRO_SMART__.stopSmartTools();

  // 5. overlay3d_hud.js & ui_panel.js live HUD render + wiring checks
  const hudSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'overlay3d_hud.js'), 'utf8');
  const panelSrc2 = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  assert.ok(hudSrc.includes('syncDrawPreviewToGround') && hudSrc.includes('drawSpawnLandingAssist') && hudSrc.includes('Sát đất'));
  assert.ok(panelSrc2.includes('autoGroundOnSpawn') && panelSrc2.includes('autoPriorOnSpawn') && panelSrc2.includes('autoFitOnSpawn'));

  let arcCount = 0;
  let lineCount = 0;
  const fillTexts = [];
  const hudCtx = {
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() { lineCount++; },
    quadraticCurveTo() {},
    arc() { arcCount++; },
    fill() {},
    stroke() {},
    setLineDash() {},
    measureText: (t) => ({ width: String(t || '').length * 6 }),
    fillText: (t) => { fillTexts.push(String(t)); },
  };
  const hudAssistMock = {
    active: true,
    locked: true,
    altBypass: false,
    points: [hit.x, hit.y, hit.z + 1.55 * 0.5, 0, 0, 0, 4.5, 1.9, 1.55],
    groundZ: hit.z,
    liftM: 0,
    horizonClamped: false,
  };
  const hudSandbox = {
    window: null,
    document: { querySelector: () => null, querySelectorAll: () => [] },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: { getSettings: () => smartCfg },
    __CVAT3DPRO_SMART__: { getDrawAssistState: () => hudAssistMock },
  };
  hudSandbox.window = hudSandbox;
  vm.runInNewContext(hudSrc, hudSandbox);
  hudSandbox.__CVAT3DPRO_HUD__.drawSpawnLandingAssist(hudCtx, viewMatrix, projMat, 1280, 720, surface, smartCfg);
  assert.ok(arcCount >= 3, `Expected always-on top pin + outer ring + center ground dot arcs even at liftM=0, got ${arcCount}`);
  assert.ok(lineCount >= 10, `Expected local grid + footprint + vertical plumb-line + crosshair segments, got ${lineCount}`);
  assert.ok(fillTexts.some((t) => t.includes('Sát đất')), 'Expected Sát đất status pill rendered at liftM=0');
});

runTest('camera_orientation_update_syncs_2d_cuboid_matching_highlight_promotion_and_hittest', () => {
  const makeEl = (tag = 'div', cls = '') => {
    const listeners = {};
    const classSet = new Set(String(cls || '').split(/\s+/).filter(Boolean));
    const el = {
      tagName: String(tag).toUpperCase(),
      get className() { return Array.from(classSet).join(' '); },
      set className(v) {
        classSet.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      },
      textContent: '',
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 400,
      offsetHeight: 225,
      width: String(tag).toLowerCase() === 'canvas' ? 1600 : 0,
      height: String(tag).toLowerCase() === 'canvas' ? 900 : 0,
      dataset: {},
      style: {
        setProperty(k, v) { this[k] = v; },
        removeProperty(k) { delete this[k]; },
      },
      _attrs: {},
      _ctxCalls: [],
      _rect: { left: 0, top: 0, width: 400, height: 225 },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; },
      removeAttribute(k) { delete this._attrs[k]; },
      classList: {
        add(...cs) { cs.forEach((c) => classSet.add(c)); },
        remove(...cs) { cs.forEach((c) => classSet.delete(c)); },
        contains(c) { return classSet.has(c); },
        toggle(c, f) {
          if (f === undefined) {
            if (classSet.has(c)) { classSet.delete(c); return false; }
            classSet.add(c); return true;
          }
          if (f) classSet.add(c); else classSet.delete(c);
          return Boolean(f);
        },
      },
      appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
      append(...cs) { cs.forEach((c) => this.appendChild(c)); },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((x) => x !== this);
          this.parentElement = null;
        }
      },
      contains(target) {
        if (this === target) return true;
        return this.children.some((c) => c === target || (c.contains && c.contains(target)));
      },
      closest(sel) {
        const parts = sel.split(',').map((s) => s.trim().replace(/^\./, ''));
        let cur = this;
        while (cur) {
          if (parts.some((p) => cur.classList.contains(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      matches(sel) {
        return sel.split(',').map((s) => s.trim().replace(/^:scope\s*>\s*/i, '')).some((part) => {
          const clsMatches = [...part.matchAll(/\.([a-zA-Z0-9_-]+)/g)].map((m) => m[1]);
          const notClss = [...part.matchAll(/:not\(\.([a-zA-Z0-9_-]+)\)/g)].map((m) => m[1]);
          let ok = true;
          if (/^canvas\b/i.test(part) && this.tagName !== 'CANVAS') ok = false;
          if (/^img\b/i.test(part) && this.tagName !== 'IMG') ok = false;
          if (/^\[title\]$/.test(part) && !('title' in this._attrs)) ok = false;
          clsMatches.forEach((c) => {
            if (!part.includes(`:not(.${c})`) && !this.classList.contains(c)) ok = false;
          });
          notClss.forEach((c) => { if (this.classList.contains(c)) ok = false; });
          return ok;
        });
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (ch.matches && ch.matches(sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      addEventListener(t, fn) { if (!listeners[t]) listeners[t] = []; listeners[t].push(fn); },
      removeEventListener() {},
      dispatch(t, ev = {}) { (listeners[t] || []).forEach((fn) => fn(ev)); },
      getBoundingClientRect() { return this._rect; },
      getContext() {
        const calls = el._ctxCalls;
        return {
          clearRect() { calls.length = 0; },
          save() {},
          restore() {},
          beginPath() {},
          closePath() {},
          moveTo() {},
          lineTo() {},
          stroke() { calls.push(['stroke', this.strokeStyle]); },
          fill() {},
          setLineDash() {},
          strokeRect(...a) { calls.push(['strokeRect', ...a]); },
          fillRect() {},
          fillText(...a) { calls.push(['fillText', ...a]); },
          measureText(t) { return { width: String(t || '').length * 7 }; },
        };
      },
    };
    return el;
  };

  // Build 2 cards whose visible headers are truncated ("CAM_FRONT...") while full names live in title attr & React fiber
  const rawCamNames = ['CAM_BACK.jpg', 'CAM_FRONT.jpg'];
  const makeFiberCard = (initialIdx, truncLabel, rectTop) => {
    let curIdx = initialIdx;
    const card = makeEl('div', 'cvat-context-image-wrapper');
    card._rect = { left: 0, top: rectTop, width: 400, height: 225 };
    const hdr = makeEl('div', 'cvat-context-image-header');
    const titleSpan = makeEl('span', 'ant-typography');
    titleSpan.textContent = truncLabel;
    titleSpan.setAttribute('title', rawCamNames[curIdx]);
    hdr.appendChild(titleSpan);
    const canvas = makeEl('canvas');
    canvas._rect = { left: 0, top: rectTop, width: 400, height: 225 };
    card.append(hdr, canvas);

    const imgsState = {
      [rawCamNames[0]]: { width: 1600, height: 900 },
      [rawCamNames[1]]: { width: 1600, height: 900 },
    };
    const offsetHook = {
      get memoizedState() { return curIdx; },
      next: { memoizedState: imgsState, next: null },
      queue: {
        dispatch(nextIdx) {
          curIdx = nextIdx;
          const nm = rawCamNames[curIdx];
          titleSpan.textContent = nm.startsWith('CAM_FRONT') ? 'CAM_FRONT...' : 'CAM_BACK...';
          titleSpan.setAttribute('title', nm);
        },
      },
    };
    card.__reactFiber$test = { memoizedState: offsetHook, return: null };
    return { card, hdr, titleSpan, canvas, getIdx: () => curIdx };
  };

  const body = makeEl('div');
  const rglTop = makeEl('div', 'react-grid-item');
  const rglBot = makeEl('div', 'react-grid-item');
  // Top slot initially holds CAM_BACK (idx 0), bottom holds CAM_FRONT (idx 1)
  const topSlot = makeFiberCard(0, 'CAM_BACK...', 0);
  const botSlot = makeFiberCard(1, 'CAM_FRONT...', 240);
  rglTop.appendChild(topSlot.card);
  rglBot.appendChild(botSlot.card);
  body.append(rglTop, rglBot);

  // Car #77 sits at front of ego in generic_x: (+15, 0, -0.8) -> visible in cam_front, NOT in cam_back
  let activeID = 77;
  let activatedByClick = [];
  const cuboid = { clientID: 77, label: 'Car', color: '#38bdf8', points: [15, 0, -0.8, 0, 0, 0, 4.4, 1.9, 1.5], occluded: false };
  let curSettings = M.sanitizeSettings({
    auto360Fallback: true,
    auto360RigPreset: 'generic_x',
    highlightActiveCameraCard: true,
    autoFocusActiveCamera: true,
    showGroundPlane: true,
    groundColorMode: 'cam360',
  });

  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    document: {
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => { const e = makeEl(t); e.offsetParent = body; return e; },
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      storageGet: async () => ({}),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false, status: 0 }),
      get3DRuntime: () => ({ frameFilename: '000001.pcd', relatedFiles: 2, activatedStateID: activeID, canvasInstance: {} }),
      getSettings: () => curSettings,
      updateSettings: (patch) => {
        curSettings = M.sanitizeSettings({ ...curSettings, ...patch });
        sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
      },
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [{ ...cuboid, isActive: cuboid.clientID === activeID, isLive: false }],
      activateCuboid: (_store, id) => { activatedByClick.push(id); },
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);
  sb.__CVAT3DPRO_PROJ2D__.startProjection2D({});

  // Pass 1: truncated headers + React state must promote cam_front to top slot and glow it
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(topSlot.titleSpan.getAttribute('title'), 'CAM_FRONT.jpg', 'Initially cam_front promotes to top slot');
  assert.ok(topSlot.card.classList.contains('cvat3dpro-cam-primary'), 'Top card (cam_front) glows primary');
  assert.ok(!botSlot.card.classList.contains('cvat3dpro-cam-hit'), 'Bottom card (cam_back) has no hit highlight');
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.getCameraGroundZones().activeCamKey, 'cam_front');

  // Verify 2D click on projected center in topSlot (cam_front) hits cuboid #77, while bottomSlot (cam_back) does not
  topSlot.canvas.dispatch('click', { clientX: 200, clientY: 123 });
  botSlot.canvas.dispatch('click', { clientX: 200, clientY: 363 });
  assert.deepStrictEqual(activatedByClick, [77], '2D hit-test must catch cuboid in cam_front before orientation change');

  // Pass 2: Rotate cam_front away (+180°) and rotate cam_back toward front (+180°) so ONLY cam_back sees (+15, 0, -0.8)
  activatedByClick = [];
  curSettings = M.sanitizeSettings({
    ...curSettings,
    auto360CamOffsets: {
      cam_front: { yaw: 180 },
      cam_back: { yaw: 180 },
    },
  });
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});

  assert.strictEqual(topSlot.titleSpan.getAttribute('title'), 'CAM_BACK.jpg', 'Re-oriented cam_back must immediately replace stale cam_front suggestion at top');
  assert.strictEqual(botSlot.titleSpan.getAttribute('title'), 'CAM_FRONT.jpg');
  assert.ok(topSlot.card.classList.contains('cvat3dpro-cam-primary'), 'Newly promoted cam_back card must glow primary');
  assert.ok(!botSlot.card.classList.contains('cvat3dpro-cam-hit'), 'Rotated-away cam_front must clear old highlight badge');
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.getCameraGroundZones().activeCamKey, 'cam_back', '3D ground zone activeCamKey must update immediately');

  // Verify 2D click hit-testing follows new camera orientations: clicking rotated-away botSlot does nothing; clicking topSlot (cam_back) catches #77
  botSlot.canvas.dispatch('click', { clientX: 200, clientY: 363 });
  assert.deepStrictEqual(activatedByClick, [], 'Old camera orientation must NOT retain stale 2D cuboid hitboxes');
  topSlot.canvas.dispatch('click', { clientX: 200, clientY: 123 });
  assert.deepStrictEqual(activatedByClick, [77], 'Updated cam_back 2D overlay must catch cuboid #77 after orientation change');

  // Pass 3: Reset per-camera offsets and rotate global auto360YawOffsetDeg=180 -> cam_back still looks forward & stays primary
  curSettings = M.sanitizeSettings({
    ...curSettings,
    auto360CamOffsets: {},
    auto360YawOffsetDeg: 180,
  });
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(topSlot.titleSpan.getAttribute('title'), 'CAM_BACK.jpg');
  assert.ok(topSlot.card.classList.contains('cvat3dpro-cam-primary'));

  // Pass 4: Truncated header ("CAM_BACK_R...") without title attribute resolves full key from React fiber state
  topSlot.titleSpan.removeAttribute('title');
  topSlot.titleSpan.textContent = 'CAM_BACK_R...';
  topSlot.card.__reactFiber$test = {
    memoizedState: {
      memoizedState: 0,
      next: {
        memoizedState: {
          'n008__CAM_BACK_RIGHT__01.jpg': { width: 1600, height: 900 },
          'n008__CAM_FRONT_LEFT__01.jpg': { width: 1600, height: 900 },
        },
        next: null,
      },
      queue: { dispatch() {} },
    },
    return: null,
  };
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(topSlot.card.dataset.cvat3dproCamKey, 'cam_back_right', 'Truncated header without title must resolve full React fiber camera key');

  // Verify overlay3d_hud.js syncs PROJ2D before syncing 3D ground shader so 3D zones never lag 1 frame
  const hudSrcNow = fs.readFileSync(path.join(EXT_DIR, 'page', 'overlay3d_hud.js'), 'utf8');
  const syncIdx = hudSrcNow.indexOf('window.__CVAT3DPRO_PROJ2D__.syncIfDirty(activeStore)');
  const fxIdx = hudSrcNow.indexOf('window.__CVAT3DPRO_POINTFX__.syncPointCloudFX(activeStore');
  assert.ok(syncIdx > 0 && fxIdx > syncIdx, 'overlay3d_hud.js must sync PROJ2D camera zones before POINTFX updates 3D ground shader');
});

await Promise.all(pendingTests);
const passed = results.filter((r) => r.passed).length;
const failed = results.filter((r) => !r.passed);
const report = {
  status: failed.length === 0 ? 'PASSED' : 'FAILED',
  total_tests: results.length,
  passed_tests: passed,
  failed_tests: failed.length,
  failures: failed.map((f) => ({ name: f.name, reason: f.error })),
};
console.log(JSON.stringify(report, null, 2));
if (failed.length > 0) {
  process.exit(1);
}
