/* eslint-disable no-unused-vars */
import { assert, fs, path, execFileSync, require, vm, EXT_DIR, M, runTest } from '../_harness.mjs';

runTest('brightness_multiplier_color_math', () => {
  const dim = M.applyBrightnessToHex('#64c832', 0.5);
  const norm = M.applyBrightnessToHex('#64c832', 1.0);
  const bright = M.applyBrightnessToHex('#64c832', 1.8);
  assert.equal(norm, 0x64c832);
  assert.ok(((dim >> 8) & 255) < ((norm >> 8) & 255), 'Dim green must decrease');
  assert.ok(((bright >> 16) & 255) > ((norm >> 16) & 255), 'Bright red must increase');
  assert.equal(M.applyBrightnessToHex(0xffffff, 2.2), 0xffffff, 'Must clamp cleanly at 255');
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
