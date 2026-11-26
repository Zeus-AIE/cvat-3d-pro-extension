/* Cuboid Anti-Flicker, Differentiated Brightness & Shape Style Module (MAIN world)
 * - ZERO per-frame needsUpdate shader recompilation!
 * - Tracks live CVAT Redux shapes settings (opacity, selectedOpacity, colorBy, outlined) so it NEVER fights host controls
 * - Only styles real edge LineSegments (skips invisible helper planes & corner spheres)
 * - Global 'Sáng' applies to all cuboids, while selected/highlighted cuboid renders visibly brighter than outside cuboids
 */
(() => {
  const M = window.__CVAT3DPRO_MATH__;
  const B = window.__CVAT3DPRO_BRIDGE__;
  if (!M || !B) return;

  let drawCubeOriented = false;
  let lastDrawTargetDeg = 0;

  function applyMaterialAntiFlickerState(mat, targetOpacity) {
    if (!mat) return false;
    let shaderDirty = false;
    if (mat.transparent !== true) {
      mat.transparent = true;
      shaderDirty = true;
    }
    if (mat.depthWrite !== false) {
      mat.depthWrite = false;
      shaderDirty = true;
    }
    if (mat.polygonOffset !== true) {
      mat.polygonOffset = true;
      shaderDirty = true;
    }
    if (mat.polygonOffsetFactor !== 1) {
      mat.polygonOffsetFactor = 1;
      shaderDirty = true;
    }
    if (mat.polygonOffsetUnits !== 1) {
      mat.polygonOffsetUnits = 1;
      shaderDirty = true;
    }
    if (mat.depthTest !== true) {
      mat.depthTest = true;
      shaderDirty = true;
    }
    if (typeof targetOpacity === 'number' && Math.abs((mat.opacity ?? 0) - targetOpacity) > 1e-4) {
      mat.opacity = targetOpacity;
    }
    if (shaderDirty) {
      mat.needsUpdate = true;
    }
    return shaderDirty;
  }

  function applyEdgeStyle(edgeObj, edgeBaseHex, effBri, style, isSelected) {
    if (!edgeObj || !edgeObj.material) return;
    if (!edgeObj.isLineSegments && !edgeObj.isLine) return;
    const em = edgeObj.material;

    let shaderDirty = false;
    if (em.depthWrite !== false) {
      em.depthWrite = false;
      shaderDirty = true;
    }
    if (em.transparent !== true) {
      em.transparent = true;
      shaderDirty = true;
    }

    const edgeBri = isSelected ? Math.max(0.85, effBri) : Math.max(0.5, effBri);
    const targetHex = M.applyBrightnessToHex(edgeBaseHex, edgeBri);
    if (em.color && typeof em.color.getHex === 'function' && typeof em.color.setHex === 'function') {
      if (em.color.getHex() !== targetHex) {
        em.color.setHex(targetHex);
      }
    }

    let targetEdgeOp = isSelected ? 1.0 : 0.9;
    if (style === 'corners') {
      targetEdgeOp = isSelected ? 0.28 : 0.14;
    } else if (style === 'footprint') {
      targetEdgeOp = isSelected ? 0.45 : 0.22;
    } else if (style === 'neon') {
      targetEdgeOp = 1.0;
    }
    if (Math.abs((em.opacity ?? 1) - targetEdgeOp) > 1e-4) {
      em.opacity = targetEdgeOp;
    }
    if (edgeObj.renderOrder !== 4) {
      edgeObj.renderOrder = 4;
    }
    if (shaderDirty) {
      em.needsUpdate = true;
    }
  }

  function applyCuboidMaterialFX(
    mesh,
    baseColorHex,
    outlineColorHex,
    baseFaceOpacity01,
    style,
    effBri,
    isSelected,
    seenMats = null,
    seenEdgeMats = null,
  ) {
    if (!mesh || !mesh.material) return;
    const mat = mesh.material;

    let faceOpacity = baseFaceOpacity01;
    if (style === 'wire' || style === 'corners' || style === 'footprint') {
      faceOpacity = 0;
    } else if (style === 'neon') {
      faceOpacity = Math.min(0.45, Math.max(0.06, baseFaceOpacity01 * (isSelected ? 0.45 : 0.24)));
    } else {
      faceOpacity = Math.min(0.95, Math.max(0.02, baseFaceOpacity01));
    }

    if (!seenMats || !seenMats.has(mat)) {
      if (seenMats) seenMats.add(mat);
      const targetHex = M.applyBrightnessToHex(baseColorHex, effBri);
      if (mat.color && typeof mat.color.getHex === 'function' && typeof mat.color.setHex === 'function') {
        if (mat.color.getHex() !== targetHex) {
          mat.color.setHex(targetHex);
        }
      }
      applyMaterialAntiFlickerState(mat, faceOpacity);
    }

    if (mesh.renderOrder !== 1) {
      mesh.renderOrder = 1;
    }

    if (Array.isArray(mesh.children)) {
      for (const ch of mesh.children) {
        if (!ch || !ch.material || (!ch.isLineSegments && !ch.isLine)) continue;
        if (seenEdgeMats && seenEdgeMats.has(ch.material)) continue;
        if (seenEdgeMats) seenEdgeMats.add(ch.material);
        applyEdgeStyle(ch, outlineColorHex, effBri, style, isSelected);
      }
    }
  }

  function syncCuboidFX(store) {
    const rt = B.get3DRuntime(store);
    if (!rt) return;
    const bag = B.findCanvas3DViewsAndObjects(rt.canvasInstance);
    if (!bag) return;

    const settings = B.getSettings();
    const shapesCfg = B.getShapesAppearanceConfig(store);
    const style = settings.cuboidStyle || 'box';
    const baseBrightness = Number(settings.cuboidBrightness) || 1.0;
    const hlEnabled = Boolean(settings.highlightBoxPoints);

    const stateById = new Map();
    for (const st of rt.states || []) {
      if (st && st.clientID !== null && st.clientID !== undefined) {
        stateById.set(String(st.clientID), st);
      }
    }

    const drawn = bag.drawnObjects || {};
    const seenMats = new Set();
    const seenEdgeMats = new Set();

    for (const key of Object.keys(drawn)) {
      const rec = drawn[key];
      const cub = rec && rec.cuboid;
      if (!cub) continue;
      const st = stateById.get(String(key)) || null;
      const isSelected = rt.activatedStateID !== null && String(rt.activatedStateID) === String(key);
      const baseColor = B.resolveCuboidBaseColor(st, shapesCfg.colorBy);
      const outlineColor = shapesCfg.outlined && shapesCfg.outlineColor ? shapesCfg.outlineColor : baseColor;
      const liveOp01 = (isSelected ? shapesCfg.selectedOpacity : shapesCfg.opacity) / 100;
      const effBri = M.computeEffectiveCuboidBrightness(baseBrightness, isSelected, hlEnabled);

      [cub.perspective, cub.top, cub.side, cub.front].forEach((mesh) => {
        if (mesh) {
          applyCuboidMaterialFX(
            mesh,
            baseColor,
            outlineColor,
            liveOp01,
            style,
            effBri,
            isSelected,
            seenMats,
            seenEdgeMats,
          );
        }
      });
    }

    const drawActive = Boolean(bag.cube && bag.cube.perspective && bag.cube.perspective.parent && bag.cube.perspective.visible !== false);
    if (!drawActive) {
      drawCubeOriented = false;
    } else {
      const targetDeg = typeof M.normalizeYawDeg === 'function' ? M.normalizeYawDeg(settings.newBoxYawDeg || 0) : 0;
      if (Math.abs(targetDeg) >= 0.05 && (!drawCubeOriented || lastDrawTargetDeg !== targetDeg)) {
        const curZ = bag.cube.perspective.rotation ? (bag.cube.perspective.rotation.z || 0) : 0;
        let normCurZ = curZ;
        while (normCurZ > Math.PI) normCurZ -= Math.PI * 2;
        while (normCurZ < -Math.PI) normCurZ += Math.PI * 2;
        if ((!drawCubeOriented && Math.abs(normCurZ) <= 0.025) || (drawCubeOriented && lastDrawTargetDeg !== targetDeg)) {
          let targetRad = (targetDeg * Math.PI) / 180;
          while (targetRad > Math.PI) targetRad -= Math.PI * 2;
          while (targetRad < -Math.PI) targetRad += Math.PI * 2;
          [bag.cube.perspective, bag.cube.top, bag.cube.side, bag.cube.front].forEach((mesh) => {
            if (mesh && mesh.rotation) {
              mesh.rotation.z = targetRad;
            }
          });
        }
        drawCubeOriented = true;
        lastDrawTargetDeg = targetDeg;
      }
    }

    if (bag.cube) {
      const drawOp01 = Math.max(0.25, shapesCfg.selectedOpacity / 100);
      const drawBri = M.computeEffectiveCuboidBrightness(baseBrightness, true, hlEnabled);
      [bag.cube.perspective, bag.cube.top, bag.cube.side, bag.cube.front].forEach((mesh) => {
        if (mesh) {
          applyCuboidMaterialFX(
            mesh,
            '#faad14',
            shapesCfg.outlined && shapesCfg.outlineColor ? shapesCfg.outlineColor : '#ffffff',
            drawOp01,
            style,
            drawBri,
            true,
            seenMats,
            seenEdgeMats,
          );
        }
      });
    }
  }

  window.__CVAT3DPRO_CUBOIDFX__ = {
    syncCuboidFX,
    applyCuboidMaterialFX,
    applyMeshAntiFlicker: applyCuboidMaterialFX,
  };
})();
