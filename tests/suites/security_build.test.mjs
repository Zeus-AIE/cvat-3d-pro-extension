/* eslint-disable no-unused-vars */
import { assert, fs, path, execFileSync, require, vm, EXT_DIR, M, runTest } from '../_harness.mjs';

runTest('bridge_security_local_proxy_and_storage_allowlist', async () => {
  // background.js: page-relayed HTTP only reaches the configured calib bridge origin + /health & /api/vf3d/*
  let listener = null;
  const stored = { cvat3dpro_calib_url: 'http://127.0.0.1:5055' };
  const fetched = [];
  const bgSb = {
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    JSON,
    fetch: async (url) => { fetched.push(url); return { ok: true, status: 200, text: async () => '{"status":"ok"}' }; },
    chrome: {
      runtime: { id: 'ext-id', onMessage: { addListener: (fn) => { listener = fn; } } },
      storage: { local: { get: async () => ({ ...stored }) } },
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'background.js'), 'utf8'), bgSb);
  const send = (msg, sender) => new Promise((resolve) => { listener(msg, sender, resolve); });
  const page = { id: 'ext-id', tab: { id: 1 } };
  const popup = { id: 'ext-id' };

  const okRes = await send({ type: 'CVAT3DPRO_HTTP', payload: { url: 'http://127.0.0.1:5055/api/vf3d/calib?frame=a.pcd' } }, page);
  assert.strictEqual(okRes.ok, true);
  for (const bad of [
    'http://127.0.0.1:6379/',
    'http://127.0.0.1:5055/admin',
    'http://localhost:8080/api/vf3d/calib',
    'http://evil.example/api/vf3d/calib',
    'file:///etc/passwd',
  ]) {
    const res = await send({ type: 'CVAT3DPRO_HTTP', payload: { url: bad } }, page);
    assert.strictEqual(res.ok, false, `page must not reach ${bad}`);
  }
  const badMethod = await send({ type: 'CVAT3DPRO_HTTP', payload: { url: 'http://127.0.0.1:5055/api/vf3d/worklog', method: 'DELETE' } }, page);
  assert.strictEqual(badMethod.ok, false);
  const postOk = await send({ type: 'CVAT3DPRO_HTTP', payload: { url: 'http://127.0.0.1:5055/api/vf3d/worklog', method: 'POST', body: { a: 1 } } }, page);
  assert.strictEqual(postOk.ok, true);
  // Popup (extension page) may test another local port; pages cannot redirect the ping to arbitrary ports
  const pingPopup = await send({ type: 'CVAT3DPRO_PING_CALIB', url: 'http://127.0.0.1:7000' }, popup);
  assert.strictEqual(pingPopup.url, 'http://127.0.0.1:7000');
  const pingPage = await send({ type: 'CVAT3DPRO_PING_CALIB', url: 'http://127.0.0.1:6379' }, page);
  assert.strictEqual(pingPage.url, 'http://127.0.0.1:5055');
  assert.ok(!fetched.some((u) => u.includes(':6379')), 'never fetched the forbidden port');

  // content.js: storage reads limited to cvat3dpro_* keys, writes limited to page-owned data keys
  const winListeners = [];
  const posted = [];
  const store = { cvat3dpro_worklog_v1: { v: 1 }, cvat3dpro_calib_url: 'http://127.0.0.1:5055', secret_other_key: 'x' };
  const win = {
    location: { origin: 'https://cvat.example' },
    addEventListener: (t, fn) => { if (t === 'message') winListeners.push(fn); },
    postMessage: (m, origin) => posted.push({ m, origin }),
  };
  win.window = win;
  const csSb = {
    window: win,
    chrome: {
      runtime: { sendMessage: async () => ({ ok: true }) },
      storage: {
        local: {
          get: async (keys) => Object.fromEntries((keys || Object.keys(store)).filter((k) => k in store).map((k) => [k, store[k]])),
          set: async (obj) => Object.assign(store, obj),
        },
        onChanged: { addListener: () => {} },
      },
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'content.js'), 'utf8'), csSb);
  const req = async (kind, payload) => {
    posted.length = 0;
    await winListeners[0]({ source: win, data: { __cvat3dpro: 'REQ', id: 'r1', kind, payload } });
    return posted[0];
  };
  const got = await req('storage_get', ['secret_other_key', 'cvat3dpro_worklog_v1']);
  assert.deepEqual(Object.keys(got.m.payload), ['cvat3dpro_worklog_v1']);
  assert.strictEqual(got.origin, 'https://cvat.example', 'replies are posted to the page origin, not "*"');
  const setRes = await req('storage_set', { cvat3dpro_calib_url: 'http://127.0.0.1:6379', cvat3dpro_enabled: false, cvat3dpro_calib_store: { ok: 1 } });
  assert.strictEqual(setRes.m.ok, false);
  assert.strictEqual(store.cvat3dpro_calib_url, 'http://127.0.0.1:5055', 'page cannot repoint the calib bridge');
  assert.ok(!('cvat3dpro_enabled' in store));
  assert.deepEqual(store.cvat3dpro_calib_store, { ok: 1 }, 'page-owned data key still saved');
  const pingKind = await req('ping_calib', { url: 'http://127.0.0.1:6379' });
  assert.strictEqual(pingKind.m.ok, false, 'ping_calib is no longer exposed to pages');

  // Manifest: no blanket https://*/* content script; optional permission used for user-added CVAT domains instead
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
  manifest.content_scripts.forEach((cs) => {
    assert.ok(!cs.matches.includes('https://*/*'), 'content scripts must not run on every https site');
  });
  assert.ok(manifest.optional_host_permissions.includes('https://*/*'));
  assert.ok(manifest.permissions.includes('scripting'));

  // No blocking browser dialogs left in page modules
  for (const f of fs.readdirSync(path.join(EXT_DIR, 'page')).filter((n) => n.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(EXT_DIR, 'page', f), 'utf8');
    assert.ok(!/window\.(confirm|prompt|alert)\(/.test(src), `${f} must use B.showDialog instead of blocking dialogs`);
  }
});

runTest('shared_math_is_built_from_partials_and_up_to_date', () => {
  const out = execFileSync(process.execPath, [path.join(EXT_DIR, 'tools', 'build_math.mjs'), '--check'], { encoding: 'utf8' });
  assert.ok(out.includes('up to date'));
  const parts = fs.readdirSync(path.join(EXT_DIR, 'page', 'math')).filter((f) => f.endsWith('.js'));
  assert.ok(parts.length >= 10, 'shared_math is split into topic partials');
  parts.forEach((f) => {
    const lines = fs.readFileSync(path.join(EXT_DIR, 'page', 'math', f), 'utf8').split('\n').length;
    assert.ok(lines < 1300, `${f} stays reviewable (${lines} lines)`);
  });
});

runTest('range_rings_fade_behind_obstacles_and_compact_labels', () => {
  // Obstacle (parked van) 3.5 m away on bearing +90° (left); flat ground elsewhere
  const pts = [];
  for (let i = 0; i < 200; i++) {
    const a = (Math.PI / 2) + ((i % 20) - 10) * 0.004;
    const z = -1.73 + 0.5 + (i % 10) * 0.15;
    pts.push(Math.cos(a) * 3.5, Math.sin(a) * 3.5, z);
  }
  for (let i = 0; i < 400; i++) pts.push(Math.cos(i) * (5 + (i % 40)), Math.sin(i) * (5 + (i % 40)), -1.73);
  const map = M.buildObstacleRangeMap(new Float32Array(pts), -1.73, null, 720);
  assert.ok(M.isRangeOccluded(map, Math.PI / 2, 10), '10 m ring is behind the van on its bearing');
  assert.ok(!M.isRangeOccluded(map, Math.PI / 2, 3), '3 m ring is in front of the van');
  assert.ok(!M.isRangeOccluded(map, 0, 10), 'ground-only bearings are free');
  // One stray point never occludes (2nd-nearest rule)
  const single = M.buildObstacleRangeMap(new Float32Array([0, 4, -1.0]), -1.73, null, 720);
  assert.ok(!M.isRangeOccluded(single, Math.PI / 2, 10));

  // Camera looking +Y (left) sees the van: occluded arc drawn faded & dashed
  const cam = M.buildAuto360CameraCalib(1600, 900, 90, 70, 0, {});
  const calls = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, fillRect() {},
    stroke() { calls.push(['stroke', this.globalAlpha, this.lineWidth]); },
    setLineDash(d) { calls.push(['dash', d.length]); },
    measureText: (t) => ({ width: String(t).length * 6 }),
    fillText(t) { calls.push(['text', t]); },
  };
  const res = M.drawProjectedRangeRingsOnCanvas(ctx, 1600, 900, cam, {
    radii: [10, 20, 30, 50], groundZ: -1.73, obstacleMap: map, compact: true, displayWidth: 300,
  });
  assert.ok(res.ringsDrawn >= 1);
  assert.ok(calls.some((c) => c[0] === 'dash' && c[1] === 2), 'occluded part uses a dashed faded stroke');
  const texts = calls.filter((c) => c[0] === 'text').map((c) => c[1]);
  assert.ok(texts.length <= 2, `compact cards label at most nearest & farthest ring, got ${texts}`);

  // Regression: 2D rings must read the real point cloud via bag.views.perspective (was silently using flat −1.73 m)
  const projSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8');
  assert.ok(projSrc.includes('const views = bag && (bag.views || bag);'));
  assert.ok(projSrc.includes('obstacleMap: groundInfo.obstacleMap'));
});

runTest('pedestrian_on_raised_sidewalk_snaps_to_local_lidar_ground', () => {
  // Road at -1.80 m, a 30 cm raised sidewalk strip (x 6..9 m) where a pedestrian stands (legs = vertical points)
  const pts = [];
  for (let x = -30; x <= 30; x += 0.25) {
    for (let y = -30; y <= 30; y += 0.25) {
      const onWalk = x >= 6 && x <= 9 && Math.abs(y) <= 12;
      pts.push(x, y, onWalk ? -1.5 : -1.8);
    }
  }
  for (let k = 0; k < 40; k++) pts.push(7.5 + ((k % 5) - 2) * 0.05, ((k % 4) - 1.5) * 0.06, -1.5 + (k / 40) * 1.6);
  const positions = new Float32Array(pts);
  const surf = M.getCachedGroundSurface(positions);
  assert.ok(surf.ok);
  const ped = [7.5, 0, -1.2, 0, 0, 0, 0.6, 0.6, 1.7];
  const snap = M.computeGroundSnappedPointsOnSurface(ped, surf, -1.8, 0, { avoidSink: true, tiltToSlope: false });
  const bottom = snap.points[2] - 0.85;
  assert.ok(bottom > -1.56 && bottom < -1.46, `pedestrian bottom must sit on the sidewalk (-1.5), got ${bottom.toFixed(3)}`);
  // A car-sized footprint keeps the plain surface rule (no curb lift heuristics on large boxes)
  const car = [0, 0, -1.0, 0, 0, 0, 4.5, 1.8, 1.5];
  const carSnap = M.computeGroundSnappedPointsOnSurface(car, surf, -1.8, 0, { avoidSink: true, tiltToSlope: false });
  assert.ok(Math.abs((carSnap.points[2] - 0.75) - (-1.8)) < 0.08, 'car stays on the road surface');
});

runTest('host_painted_cards_still_draw_live_dragged_or_new_box_realtime', () => {
  const cam = M.buildAuto360CameraCalib(1600, 900, 0, 90, 0, {});
  const mkCtx = () => {
    const calls = [];
    return {
      calls,
      save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, fill() {}, setLineDash() {},
      stroke() { calls.push('stroke'); }, strokeRect() { calls.push('rect'); }, fillRect() {},
      fillText(t) { calls.push(`text:${t}`); }, measureText: (t) => ({ width: String(t).length * 6 }),
    };
  };
  const saved = { clientID: 3, label: 'Car', color: '#3b82f6', points: [15, 0, -0.9, 0, 0, 0, 4.4, 1.8, 1.5], isActive: false, isLive: false };
  const dragged = { ...saved, clientID: 4, points: [12, 2, -0.9, 0, 0, 0, 4.4, 1.8, 1.5], isActive: true, isLive: true };
  const drawingNew = { clientID: null, label: 'New 3D', points: [20, -3, -0.9, 0, 0, 0, 4, 1.8, 1.5], isActive: true, isLive: true };

  const c1 = mkCtx();
  const hits = M.drawProjectedCuboidsOnCanvas(c1, 1600, 900, cam, [saved], '3d+2d', false, { hostOverlay: true });
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(c1.calls.length, 0, 'saved boxes are left to the host painter');

  const c2 = mkCtx();
  M.drawProjectedCuboidsOnCanvas(c2, 1600, 900, cam, [saved, dragged, drawingNew], '3d+2d', false, { hostOverlay: true });
  assert.ok(c2.calls.filter((c) => c === 'stroke').length >= 4, 'dragged + newly drawn boxes are painted in realtime');
  assert.ok(c2.calls.some((c) => c.startsWith('text:Car #4')), 'live box label shown');
  assert.ok(c2.calls.some((c) => c.startsWith('text:New 3D')), 'box being created is projected live');
  assert.ok(!c2.calls.some((c) => c.startsWith('text:Car #3')), 'saved box still not duplicated');

  // Bridge marks a box "live" while its 3D mesh is ahead of the saved state (drag / rotate / resize)
  const bridgeSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'cvat_bridge.js'), 'utf8');
  assert.ok(bridgeSrc.includes('isLive: movedLive,'));

  // Esc while drawing: the draft box must not linger on the 2D images
  const projSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8');
  assert.ok(/livePreviewState\.mode === 'draw' && !isCanvasDrawing\(store, canvasInstance\)/.test(projSrc));
  const smartSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'smart_tools.js'), 'utf8');
  assert.ok(/drawAssistState = null;\s*clearDispatchedDrawPreview\(\);/.test(smartSrc), 'leaving draw mode clears the dispatched draft');
});

runTest('cancelled_draw_draft_is_dropped_from_2d_overlay', async () => {
  // Projection module in a tiny sandbox: draft preview event, then CVAT leaves draw mode (Esc)
  const listeners = {};
  let canvasMode = 'draw';
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: (t, fn) => { listeners[t] = fn; },
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    document: { body: {}, addEventListener: () => {}, removeEventListener: () => {}, createElement: () => ({}), querySelector: () => null, querySelectorAll: () => [] },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'k', CALIB_URL_DEFAULT: 'http://127.0.0.1:5055', SETTINGS_EVENT: 's',
      storageGet: async () => ({}), storageSet: async () => true, fetchLocalHttp: async () => ({ ok: false, status: 0 }),
      get3DRuntime: () => ({ frameFilename: 'a.pcd', relatedFiles: 0, activatedStateID: null, canvasInstance: { mode: () => canvasMode } }),
      getSettings: () => M.sanitizeSettings({}),
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);
  const P = sb.__CVAT3DPRO_PROJ2D__;
  P.startProjection2D({});
  listeners['cvat:3d-live-preview']({ detail: { mode: 'draw', points: [10, 0, -1, 0, 0, 0, 4, 2, 1.5] } });
  const sigDrawing = P.syncIfDirty({}) !== undefined;
  assert.ok(sigDrawing);
  // While drawing, a sync signature includes the draft; after Esc the draft disappears from the signature
  const before = P.getLiveDraftCount();
  canvasMode = 'idle';
  const after = P.getLiveDraftCount();
  assert.strictEqual(before, 1, 'draft box present while CVAT is in draw mode');
  assert.strictEqual(after, 0, 'draft box dropped once CVAT left draw mode (Esc)');
});

runTest('calib_server_python_accepts_lidar_to_cam_and_width_height', () => {
  const py = process.platform === 'win32' ? 'python' : 'python3';
  let out = '';
  try {
    out = execFileSync(py, ['-c', [
      'import sys, json',
      `sys.path.insert(0, ${JSON.stringify(path.join(EXT_DIR, 'tools'))})`,
      'import calib_server as c',
      "raw = {'cameras': {'CAM_FRONT': {'width': 1600, 'height': 900, 'K': [[1266,0,816],[0,1266,491],[0,0,1]], 'lidar_to_cam': [[0,-1,0,0],[0,0,-1,0],[1,0,0,0],[0,0,0,1]]}}}",
      "o = c.normalize_calib_payload(raw)['cam_front']",
      "print(json.dumps({'size': o['size'], 'row2': o['T'][2]}))",
    ].join('\n')], { encoding: 'utf8' });
  } catch (err) {
    if (/ENOENT/.test(String(err && err.message))) return; // python not installed on this runner
    throw err;
  }
  const r = JSON.parse(out.trim());
  assert.deepEqual(r.size, [1600, 900]);
  assert.deepEqual(r.row2.map(Number), [1, 0, 0, 0]);
});
