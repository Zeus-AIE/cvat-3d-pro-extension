/* eslint-disable no-unused-vars */
import { assert, fs, path, execFileSync, require, vm, EXT_DIR, M, runTest } from '../_harness.mjs';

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
  // E is now "extend track to this frame" (the old assisted auto-track snap stays removed)
  assert.ok(!/KeyE[\s\S]{0,200}trackSnap/.test(nudgeSrc));
  assert.ok(/event\.code === 'KeyE'[\s\S]{0,200}extendTrackHere/.test(nudgeSrc));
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
