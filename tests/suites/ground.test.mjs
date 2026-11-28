/* eslint-disable no-unused-vars */
import { assert, fs, path, execFileSync, require, vm, EXT_DIR, M, runTest } from '../_harness.mjs';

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
