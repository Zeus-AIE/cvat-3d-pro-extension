/* eslint-disable no-unused-vars */
import { assert, fs, path, execFileSync, require, vm, EXT_DIR, M, runTest } from '../_harness.mjs';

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
