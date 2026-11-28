/* Point Cloud Visual Effects Module (MAIN world)
 * ZERO-SHARED-STATE Single-Pass GPU Uniform Architecture:
 * - NEVER mutates mat.size, mat.vertexColors, mat.color, or geo.attributes.color (avoids host plugin_1 300ms interval fight!)
 * - Stores extension colors & boost tiers in private vertex attributes (aC3pColor, aPointBoost)
 * - Controls Point Size (uPointSizeMul), Brightness Tiers (uOutGain/uInGain/uSelGain/uBaseLift), and 18 Shapes (uPointShape) in GPU uniforms
 * - Removes any stale coplanar overlay point clouds
 */
(() => {
  const M = window.__CVAT3DPRO_MATH__;
  const B = window.__CVAT3DPRO_BRIDGE__;
  if (!M || !B) return;

  const origColorCache = new WeakMap();
  const heightColorCache = new WeakMap();
  const whiteColorCache = new WeakMap();
  const groundZCache = new WeakMap();
  const shaderUniformsCache = new WeakMap();
  const GROUND_MESH_NAME = 'cvat3dpro_ground_mesh';

  let lastStateSig = '';
  let lastFrameKey = '';
  let lastHighlightMs = 0;
  let isPointerDragging = false;
  let dragDeferred = false;
  let dragFlushTimer = null;
  let listenersAttached = false;
  let lastStoreForFlush = null;

  function onPointerDownDrag(ev) {
    const t = ev && ev.target;
    if (
      t &&
      t.closest &&
      t.closest('.cvat3dpro-sidebar-slot, .cvat3dpro-drawer, .cvat3dpro-dock, .cvat-objects-appearance-content, .cvat-objects-sidebar')
    ) {
      return;
    }
    isPointerDragging = true;
    dragDeferred = false;
  }

  function onPointerEndDrag() {
    if (!isPointerDragging) return;
    isPointerDragging = false;
    if (dragFlushTimer) {
      clearTimeout(dragFlushTimer);
      dragFlushTimer = null;
    }
    if (dragDeferred && lastStoreForFlush) {
      dragDeferred = false;
      lastHighlightMs = 0;
      syncPointCloudFX(lastStoreForFlush, true);
    }
    dragDeferred = false;
  }

  function ensureDragListeners() {
    if (listenersAttached) return;
    window.addEventListener('pointerdown', onPointerDownDrag, true);
    window.addEventListener('pointerup', onPointerEndDrag, true);
    window.addEventListener('pointercancel', onPointerEndDrag, true);
    window.addEventListener('blur', onPointerEndDrag);
    listenersAttached = true;
  }

  function ensurePointBuffers(pointsObj) {
    const geo = pointsObj && pointsObj.geometry;
    if (!geo || !geo.getAttribute) return null;
    const posAttr = geo.getAttribute('position');
    if (!posAttr || !posAttr.array) return null;
    const AttrCtor = posAttr.constructor;

    if (!origColorCache.has(geo)) {
      const hostColorAttr = geo.getAttribute('color');
      let normalized;
      if (hostColorAttr && hostColorAttr.array && hostColorAttr.array.length === posAttr.count * 3) {
        normalized = M.normalizeBaseColors(hostColorAttr.array);
      } else {
        normalized = new Float32Array(posAttr.count * 3).fill(1.0);
      }
      origColorCache.set(geo, normalized);
    }
    const origColors = origColorCache.get(geo);

    let customColorAttr = geo.getAttribute('aC3pColor');
    if (!customColorAttr || !customColorAttr.array || customColorAttr.array.length !== posAttr.count * 3) {
      const cArr = origColors.slice();
      try {
        customColorAttr = new AttrCtor(cArr, 3);
        geo.setAttribute('aC3pColor', customColorAttr);
      } catch {
        return null;
      }
    }

    let boostAttr = geo.getAttribute('aPointBoost');
    if (!boostAttr || !boostAttr.array || boostAttr.array.length !== posAttr.count) {
      const bArr = new Float32Array(posAttr.count);
      try {
        boostAttr = new AttrCtor(bArr, 1);
        geo.setAttribute('aPointBoost', boostAttr);
      } catch {
        return null;
      }
    }

    if (!groundZCache.has(geo)) {
      groundZCache.set(geo, M.estimateGroundZ(posAttr.array));
    }

    return {
      geo,
      posAttr,
      customColorAttr,
      boostAttr,
      origColors,
      baseGroundZ: groundZCache.get(geo),
    };
  }

  function resolveModeBaseColors(baseInfo, mode, effectiveGroundZ) {
    const { geo, posAttr, origColors } = baseInfo;
    if (mode === 'white') {
      let w = whiteColorCache.get(geo);
      if (!w || w.length !== origColors.length) {
        w = new Float32Array(origColors.length).fill(1.0);
        whiteColorCache.set(geo, w);
      }
      return w;
    }
    if (mode === 'height') {
      const key = effectiveGroundZ.toFixed(2);
      const cached = heightColorCache.get(geo);
      if (cached && cached.key === key && cached.colors.length === origColors.length) {
        return cached.colors;
      }
      const colors = M.computeHeightColors(posAttr.array, effectiveGroundZ);
      heightColorCache.set(geo, { key, colors });
      return colors;
    }
    return origColors;
  }

  function patchPointMaterialOnce(mat) {
    if (!mat) return null;
    if (shaderUniformsCache.has(mat)) {
      return shaderUniformsCache.get(mat);
    }

    const uniforms = {
      uPointSizeMul: { value: 1.0 },
      uUseCustomColor: { value: 1.0 },
      uPointShape: { value: 0.0 },
      uHighlightOn: { value: 0.0 },
      uOutGain: { value: 1.0 },
      uInGain: { value: 1.0 },
      uSelGain: { value: 1.0 },
      uBaseLift: { value: 0.0 },
    };

    const prevOnBeforeCompile = typeof mat.onBeforeCompile === 'function' ? mat.onBeforeCompile : null;
    mat.customProgramCacheKey = () => 'cvat3dpro_pts_v3';
    mat.onBeforeCompile = (shader, renderer) => {
      if (prevOnBeforeCompile) {
        try {
          prevOnBeforeCompile.call(mat, shader, renderer);
        } catch {
          // ignore host hook errors
        }
      }
      if (!shader || !shader.uniforms) return;
      Object.keys(uniforms).forEach((k) => {
        shader.uniforms[k] = uniforms[k];
      });

      let vs = shader.vertexShader || '';
      if (!vs.includes('aC3pColor')) {
        const vsHeader = [
          'attribute vec3 aC3pColor;',
          'attribute float aPointBoost;',
          'uniform float uPointSizeMul;',
          'uniform float uHighlightOn;',
          'varying vec3 vC3pColor;',
          'varying float vPointBoost;',
        ].join('\n') + '\n';
        vs = vs.includes('#include <common>')
          ? vs.replace('#include <common>', `#include <common>\n${vsHeader}`)
          : `${vsHeader}${vs}`;
        const vsLogic = `
vC3pColor = aC3pColor;
vPointBoost = aPointBoost;
gl_PointSize *= uPointSizeMul;
if (uHighlightOn > 0.5) {
  if (aPointBoost > 1.5) {
    gl_PointSize = max(gl_PointSize * 1.42, 5.0);
  } else if (aPointBoost > 0.5) {
    gl_PointSize = max(gl_PointSize * 1.20, 3.8);
  }
}
gl_PointSize = clamp(gl_PointSize, 1.0, 44.0);
`;
        if (vs.includes('#include <fog_vertex>')) {
          vs = vs.replace('#include <fog_vertex>', `#include <fog_vertex>\n${vsLogic}`);
        } else {
          const idx = vs.lastIndexOf('}');
          if (idx >= 0) vs = `${vs.slice(0, idx)}\n${vsLogic}\n${vs.slice(idx)}`;
        }
        shader.vertexShader = vs;
      }

      let fs = shader.fragmentShader || '';
      if (!fs.includes('uUseCustomColor')) {
        const fsHeader = [
          'uniform float uUseCustomColor;',
          'uniform float uPointShape;',
          'uniform float uHighlightOn;',
          'uniform float uOutGain;',
          'uniform float uInGain;',
          'uniform float uSelGain;',
          'uniform float uBaseLift;',
          'varying vec3 vC3pColor;',
          'varying float vPointBoost;',
        ].join('\n') + '\n';
        fs = fs.includes('#include <common>')
          ? fs.replace('#include <common>', `#include <common>\n${fsHeader}`)
          : `${fsHeader}${fs}`;
        const fsLogic = `
if (uUseCustomColor > 0.5) {
  diffuseColor.rgb = vC3pColor;
}
if (uPointShape > 0.5) {
  vec2 c3pUv = gl_PointCoord * 2.0 - 1.0;
  if (uPointShape < 1.5) {
    if (dot(c3pUv, c3pUv) > 1.0) discard;
  } else if (uPointShape < 2.5) {
    float c3pD2 = dot(c3pUv, c3pUv);
    if (c3pD2 > 1.0) discard;
    diffuseColor.rgb *= (1.08 - c3pD2 * 0.45);
  } else if (uPointShape < 3.5) {
    if (abs(c3pUv.x) + abs(c3pUv.y) > 1.0) discard;
  } else if (uPointShape < 4.5) {
    float c3pR = length(c3pUv);
    if (c3pR > 1.0 || c3pR < 0.46) discard;
  } else if (uPointShape < 5.5) {
    if (min(abs(c3pUv.x), abs(c3pUv.y)) > 0.34) discard;
  } else if (uPointShape < 6.5) {
    vec2 hp = vec2(c3pUv.x * 1.22, -c3pUv.y * 1.22 + 0.12);
    float ha = hp.x * hp.x + hp.y * hp.y - 1.0;
    if (ha * ha * ha - hp.x * hp.x * hp.y * hp.y * hp.y > 0.0) discard;
  } else if (uPointShape < 7.5) {
    vec2 hp = vec2(c3pUv.x * 1.22, -c3pUv.y * 1.22 + 0.12);
    float ha = hp.x * hp.x + hp.y * hp.y - 1.0;
    float hv = ha * ha * ha - hp.x * hp.x * hp.y * hp.y * hp.y;
    vec2 ihp = vec2(c3pUv.x * 2.15, -c3pUv.y * 2.15 + 0.22);
    float iha = ihp.x * ihp.x + ihp.y * ihp.y - 1.0;
    float ihv = iha * iha * iha - ihp.x * ihp.x * ihp.y * ihp.y * ihp.y;
    if (hv > 0.0 || ihv <= 0.0) discard;
  } else if (uPointShape < 8.5) {
    float sr = length(c3pUv);
    float sa = atan(c3pUv.x, -c3pUv.y + 1e-5);
    float sk = 6.283185 / 5.0;
    float sf = abs(mod(sa + sk * 0.5, sk) - sk * 0.5) / (sk * 0.5);
    if (sr > mix(1.0, 0.42, sf)) discard;
  } else if (uPointShape < 9.5) {
    vec2 tp = vec2(c3pUv.x, -c3pUv.y);
    if (tp.y < -0.75 || abs(tp.x) * 1.732 + tp.y > 0.88) discard;
  } else if (uPointShape < 10.5) {
    float pr = length(c3pUv);
    float pa = atan(c3pUv.x, -c3pUv.y + 1e-5) + 3.141593;
    float pk = 6.283185 / 5.0;
    float pmod = mod(pa + pk * 0.5, pk) - pk * 0.5;
    if (pr * cos(pmod) > 0.78) discard;
  } else if (uPointShape < 11.5) {
    vec2 ap = abs(c3pUv);
    if (ap.y > 0.866 || ap.x * 0.866 + ap.y * 0.5 > 0.866) discard;
  } else if (uPointShape < 12.5) {
    float m = max(abs(c3pUv.x), abs(c3pUv.y));
    if (m > 0.95 || m < 0.55) discard;
  } else if (uPointShape < 13.5) {
    float br = length(c3pUv);
    if (br > 0.36 && (br < 0.64 || br > 0.98)) discard;
  } else if (uPointShape < 14.5) {
    if (min(abs(c3pUv.x - c3pUv.y), abs(c3pUv.x + c3pUv.y)) > 0.42) discard;
  } else if (uPointShape < 15.5) {
    float fr = length(c3pUv);
    float fa = atan(c3pUv.x, -c3pUv.y + 1e-5);
    if (fr > 0.72 + 0.26 * cos(fa * 5.0)) discard;
  } else if (uPointShape < 16.5) {
    float cr = length(c3pUv);
    float ca = atan(c3pUv.x, -c3pUv.y + 1e-5);
    if (cr > 0.68 - 0.28 * cos(ca * 4.0)) discard;
  } else {
    vec2 sp = abs(c3pUv);
    if (sqrt(max(sp.x, 0.0)) + sqrt(max(sp.y, 0.0)) > 1.05) discard;
  }
}
if (uHighlightOn > 0.5) {
  if (vPointBoost > 1.5) {
    diffuseColor.rgb = min(vec3(1.0), diffuseColor.rgb * uSelGain + vec3(0.08, 0.07, 0.03));
  } else if (vPointBoost > 0.5) {
    diffuseColor.rgb = min(vec3(1.0), diffuseColor.rgb * uInGain + vec3(0.02));
  } else {
    diffuseColor.rgb = min(vec3(1.0), diffuseColor.rgb * uOutGain);
  }
} else {
  diffuseColor.rgb = min(vec3(1.0), diffuseColor.rgb * uOutGain + vec3(uBaseLift));
}
`;
        if (fs.includes('#include <color_fragment>')) {
          fs = fs.replace('#include <color_fragment>', `#include <color_fragment>\n${fsLogic}`);
        } else {
          const idx = fs.lastIndexOf('}');
          if (idx >= 0) fs = `${fs.slice(0, idx)}\n${fsLogic}\n${fs.slice(idx)}`;
        }
        shader.fragmentShader = fs;
      }
    };

    mat.needsUpdate = true;
    shaderUniformsCache.set(mat, uniforms);
    return uniforms;
  }

  function removeLegacyOverlays(view) {
    if (!view || !view.scene || !Array.isArray(view.scene.children)) return;
    const stale = view.scene.children.filter(
      (c) => c && (c.name === 'cvat3dpro_hl_inside' || c.name === 'cvat3dpro_hl_selected'),
    );
    stale.forEach((c) => view.scene.remove(c));
  }

  function removeGroundMesh(scene) {
    if (!scene || !Array.isArray(scene.children)) return;
    const existing = scene.children.filter((c) => c && c.name === GROUND_MESH_NAME);
    existing.forEach((m) => {
      scene.remove(m);
      try {
        if (m.geometry && typeof m.geometry.dispose === 'function') m.geometry.dispose();
        if (m.material && typeof m.material.dispose === 'function') m.material.dispose();
      } catch {
        // ignore dispose errors
      }
    });
  }

  function findTemplateMeshForGround(views, bag) {
    if (bag && bag.cube && bag.cube.perspective && bag.cube.perspective.material) {
      return bag.cube.perspective;
    }
    const drawn = (bag && bag.drawnObjects) || {};
    for (const k of Object.keys(drawn)) {
      const rec = drawn[k];
      const m = rec && rec.cuboid && rec.cuboid.perspective;
      if (m && m.material && !m.isLine && !m.isLineSegments) return m;
    }
    if (views && views.perspective && views.perspective.scene && Array.isArray(views.perspective.scene.children)) {
      for (const c of views.perspective.scene.children) {
        if (c && c.isMesh && c.material && c.name !== GROUND_MESH_NAME) return c;
      }
    }
    return null;
  }

  function applyGroundCamZoneUniforms(uniforms, zoneData, enabled) {
    if (!uniforms || !uniforms.uCamZonesOn || !uniforms.uCamZoneCount) return;
    const sectors = (enabled && zoneData && Array.isArray(zoneData.sectors)) ? zoneData.sectors : [];
    const count = Math.min(8, sectors.length);
    uniforms.uCamZoneCount.value = count;
    uniforms.uCamZonesOn.value = count > 0 ? 1.0 : 0.0;
    const geomArr = uniforms.uCamZoneGeom && uniforms.uCamZoneGeom.value;
    const colArr = uniforms.uCamZoneCol && uniforms.uCamZoneCol.value;
    if (!geomArr || !colArr) return;
    for (let i = 0; i < 8; i++) {
      const base = i * 4;
      if (i < count) {
        const s = sectors[i];
        geomArr[base] = s.cosAz;
        geomArr[base + 1] = s.sinAz;
        // z = CCW (left) half-FOV, w = CW (right) half-FOV → shader splits zones midway between facing FOV edges
        geomArr[base + 2] = Number.isFinite(s.halfFovLeftRad) ? s.halfFovLeftRad : s.halfFovRad;
        geomArr[base + 3] = Number.isFinite(s.halfFovRightRad) ? s.halfFovRightRad : s.halfFovRad;
        colArr[base] = s.r01;
        colArr[base + 1] = s.g01;
        colArr[base + 2] = s.b01;
        colArr[base + 3] = s.isActive ? 1.0 : 0.0;
      } else {
        geomArr[base] = 0.0;
        geomArr[base + 1] = 0.0;
        geomArr[base + 2] = 0.0;
        geomArr[base + 3] = 0.0;
        colArr[base] = 0.0;
        colArr[base + 1] = 0.0;
        colArr[base + 2] = 0.0;
        colArr[base + 3] = 0.0;
      }
    }
  }

  function patchGroundMaterialOnce(mat, initOpacity, initColorRgb, initGridOn, initGridDensity) {
    if (!mat) return null;
    if (shaderUniformsCache.has(mat)) return shaderUniformsCache.get(mat);
    const cRgb = initColorRgb || { r01: 34 / 255, g01: 211 / 255, b01: 238 / 255 };
    const uniforms = {
      uGroundOpacity: { value: initOpacity },
      uGroundR: { value: cRgb.r01 },
      uGroundG: { value: cRgb.g01 },
      uGroundB: { value: cRgb.b01 },
      uGroundGridOn: { value: initGridOn ? 1.0 : 0.0 },
      uGroundGridDensity: { value: Math.max(0.25, Math.min(4.0, Number(initGridDensity) || 2.0)) },
      uGroundColorMode: { value: 0.0 },
      uGroundPlaneA: { value: 0.0 },
      uGroundPlaneB: { value: 0.0 },
      uGroundRefZ: { value: -1.73 },
      uCamZonesOn: { value: 0.0 },
      uCamZoneCount: { value: 0.0 },
      uCamZoneGeom: { value: new Float32Array(32) },
      uCamZoneCol: { value: new Float32Array(32) },
    };
    mat.customProgramCacheKey = () => 'cvat3dpro_ground_v9';
    mat.onBeforeCompile = (shader) => {
      if (!shader || !shader.uniforms) return;
      shader.uniforms.uGroundOpacity = uniforms.uGroundOpacity;
      shader.uniforms.uGroundR = uniforms.uGroundR;
      shader.uniforms.uGroundG = uniforms.uGroundG;
      shader.uniforms.uGroundB = uniforms.uGroundB;
      shader.uniforms.uGroundGridOn = uniforms.uGroundGridOn;
      shader.uniforms.uGroundGridDensity = uniforms.uGroundGridDensity;
      shader.uniforms.uGroundColorMode = uniforms.uGroundColorMode;
      shader.uniforms.uGroundPlaneA = uniforms.uGroundPlaneA;
      shader.uniforms.uGroundPlaneB = uniforms.uGroundPlaneB;
      shader.uniforms.uGroundRefZ = uniforms.uGroundRefZ;
      shader.uniforms.uCamZonesOn = uniforms.uCamZonesOn;
      shader.uniforms.uCamZoneCount = uniforms.uCamZoneCount;
      shader.uniforms.uCamZoneGeom = uniforms.uCamZoneGeom;
      shader.uniforms.uCamZoneCol = uniforms.uCamZoneCol;
      let vs = shader.vertexShader || '';
      if (!vs.includes('vC3pGPos')) {
        const vsHdr = 'attribute float aGroundFade;\nvarying vec3 vC3pGPos;\nvarying float vC3pGFade;\n';
        vs = vs.includes('#include <common>')
          ? vs.replace('#include <common>', `#include <common>\n${vsHdr}`)
          : `${vsHdr}${vs}`;
        const vsOut = '\nvC3pGPos = position;\nvC3pGFade = aGroundFade;\n';
        if (vs.includes('#include <begin_vertex>')) {
          vs = vs.replace('#include <begin_vertex>', `#include <begin_vertex>${vsOut}`);
        } else {
          const idx = vs.lastIndexOf('}');
          if (idx >= 0) vs = `${vs.slice(0, idx)}${vsOut}${vs.slice(idx)}`;
        }
        shader.vertexShader = vs;
      }
      let fs = shader.fragmentShader || '';
      if (!fs.includes('uGroundOpacity')) {
        const fsHdr = [
          'uniform float uGroundOpacity;',
          'uniform float uGroundR;',
          'uniform float uGroundG;',
          'uniform float uGroundB;',
          'uniform float uGroundGridOn;',
          'uniform float uGroundGridDensity;',
          'uniform float uGroundColorMode;',
          'uniform float uGroundPlaneA;',
          'uniform float uGroundPlaneB;',
          'uniform float uGroundRefZ;',
          'uniform float uCamZonesOn;',
          'uniform float uCamZoneCount;',
          'uniform vec4 uCamZoneGeom[8];',
          'uniform vec4 uCamZoneCol[8];',
          'varying vec3 vC3pGPos;',
          'varying float vC3pGFade;',
        ].join('\n') + '\n';
        fs = fs.includes('#include <common>')
          ? fs.replace('#include <common>', `#include <common>\n${fsHdr}`)
          : `${fsHdr}${fs}`;
        const fsBody = `
float gOn = step(0.5, uGroundGridOn);
float gDens = max(0.1, uGroundGridDensity);
vec2 pFine = vC3pGPos.xy * gDens;
vec2 fwFine = max(fwidth(pFine), vec2(0.002));
vec2 gFine = abs(fract(pFine - 0.5) - 0.5) / fwFine;
float fadeFine = 1.0 - smoothstep(0.35, 0.85, max(fwFine.x, fwFine.y));
float lFine = (1.0 - min(min(gFine.x, gFine.y), 1.0)) * fadeFine * gOn;
vec2 pMed = vC3pGPos.xy * (gDens * 0.25);
vec2 fwMed = max(fwidth(pMed), vec2(0.002));
vec2 gMed = abs(fract(pMed - 0.5) - 0.5) / fwMed;
float fadeMed = 1.0 - smoothstep(0.45, 0.95, max(fwMed.x, fwMed.y));
float lMed = (1.0 - min(min(gMed.x, gMed.y), 1.0)) * fadeMed * gOn;
vec2 pMaj = vC3pGPos.xy * (gDens * 0.05);
vec2 fwMaj = max(fwidth(pMaj), vec2(0.002));
vec2 gMaj = abs(fract(pMaj - 0.5) - 0.5) / fwMaj;
float lMaj = (1.0 - min(min(gMaj.x, gMaj.y), 1.0)) * gOn;
float rDist = length(vC3pGPos.xy);
float edgeFade = 1.0 - smoothstep(57.0, 63.0, rDist);
vec3 groundBaseRgb = vec3(uGroundR, uGroundG, uGroundB);
float zoneSepLine = 0.0;
float zoneAlphaBoost = 0.0;
if (uGroundColorMode > 1.5 && uGroundColorMode < 2.5) {
  float planeZ = uGroundPlaneA * vC3pGPos.x + uGroundPlaneB * vC3pGPos.y + uGroundRefZ;
  float dz = vC3pGPos.z - planeZ;
  float dt = clamp((dz + 0.5) / 1.0, 0.0, 1.0);
  vec3 dC0 = vec3(0.145, 0.388, 0.922);
  vec3 dC1 = vec3(0.024, 0.714, 0.831);
  vec3 dC2 = vec3(0.133, 0.773, 0.369);
  vec3 dC3 = vec3(0.980, 0.800, 0.082);
  vec3 dC4 = vec3(0.937, 0.267, 0.267);
  groundBaseRgb = mix(dC0, dC1, smoothstep(0.0, 0.28, dt));
  groundBaseRgb = mix(groundBaseRgb, dC2, smoothstep(0.28, 0.50, dt));
  groundBaseRgb = mix(groundBaseRgb, dC3, smoothstep(0.50, 0.72, dt));
  groundBaseRgb = mix(groundBaseRgb, dC4, smoothstep(0.72, 1.0, dt));
  float reliefMask = smoothstep(0.05, 0.14, abs(dz));
  float cPhase = dz * 5.0;
  float cFw = max(fwidth(cPhase), 0.004);
  float cDist = abs(fract(cPhase - 0.5) - 0.5) / cFw;
  float cFade = 1.0 - smoothstep(0.35, 0.90, cFw);
  zoneSepLine = (1.0 - min(cDist, 1.0)) * cFade * reliefMask * 0.42;
} else if (uGroundColorMode > 2.5) {
  float rt = clamp(rDist / 55.0, 0.0, 1.0);
  vec3 rC0 = vec3(0.937, 0.267, 0.267);
  vec3 rC1 = vec3(0.961, 0.620, 0.043);
  vec3 rC2 = vec3(0.133, 0.773, 0.369);
  vec3 rC3 = vec3(0.024, 0.714, 0.831);
  vec3 rC4 = vec3(0.231, 0.510, 0.965);
  groundBaseRgb = mix(rC0, rC1, smoothstep(0.0, 0.25, rt));
  groundBaseRgb = mix(groundBaseRgb, rC2, smoothstep(0.25, 0.50, rt));
  groundBaseRgb = mix(groundBaseRgb, rC3, smoothstep(0.50, 0.75, rt));
  groundBaseRgb = mix(groundBaseRgb, rC4, smoothstep(0.75, 1.0, rt));
} else if (uGroundColorMode > 0.5 && uCamZonesOn > 0.5 && uCamZoneCount > 0.5 && rDist > 1.25) {
  vec2 gDir = vC3pGPos.xy / rDist;
  float bestScore = 99.0;
  float secondScore = 99.0;
  float ang1 = 3.14159;
  vec3 bestZoneCol = groundBaseRgb;
  float bestHalfFov = 1.0;
  float bestActive = 0.0;
  for (int i = 0; i < 8; i++) {
    if (float(i) < uCamZoneCount - 0.5) {
      vec4 zGeom = uCamZoneGeom[i];
      float zAng = acos(clamp(dot(gDir, zGeom.xy), -1.0, 1.0));
      float zHalf = (zGeom.x * gDir.y - zGeom.y * gDir.x) >= 0.0 ? zGeom.z : zGeom.w;
      float zScore = zAng - zHalf;
      if (zScore < bestScore) {
        secondScore = bestScore;
        bestScore = zScore;
        ang1 = zAng;
        bestZoneCol = uCamZoneCol[i].rgb;
        bestHalfFov = zHalf;
        bestActive = uCamZoneCol[i].a;
      } else if (zScore < secondScore) {
        secondScore = zScore;
      }
    }
  }
  float scoreGap = uCamZoneCount > 1.5 ? (secondScore - bestScore) : 3.14159;
  float boundDistM = scoreGap * 0.5 * rDist;
  zoneSepLine = (1.0 - smoothstep(0.04, 0.22, boundDistM)) * step(1.6, rDist);
  float inFovGain = mix(0.68, 1.0, 1.0 - smoothstep(bestHalfFov - 0.05, bestHalfFov + 0.08, ang1));
  groundBaseRgb = mix(bestZoneCol * inFovGain, vec3(1.0), bestActive * 0.16);
  zoneAlphaBoost = bestActive * 0.14;
}
vec3 baseCol = groundBaseRgb * diffuseColor.r;
vec3 lineHighlight = mix(baseCol, vec3(1.0), 0.72);
float lineMix = clamp(lFine * 0.24 + lMed * 0.42 + lMaj * 0.65 + zoneSepLine * 0.85, 0.0, 0.90);
diffuseColor.rgb = mix(baseCol, lineHighlight, lineMix);
float baseAlphaScale = mix(0.84, 0.72, gOn);
diffuseColor.a = clamp(uGroundOpacity * (baseAlphaScale + zoneAlphaBoost + lFine * 0.24 + lMed * 0.36 + lMaj * 0.52 + zoneSepLine * 0.55), 0.0, 0.96) * edgeFade * clamp(vC3pGFade, 0.0, 1.0);
`;
        if (fs.includes('#include <color_fragment>')) {
          fs = fs.replace('#include <color_fragment>', `#include <color_fragment>\n${fsBody}`);
        } else {
          const idx = fs.lastIndexOf('}');
          if (idx >= 0) fs = `${fs.slice(0, idx)}${fsBody}${fs.slice(idx)}`;
        }
        shader.fragmentShader = fs;
      }
    };
    mat.needsUpdate = true;
    shaderUniformsCache.set(mat, uniforms);
    return uniforms;
  }

  function syncGroundPlaneMesh(views, bag, refCloud, settings) {
    const perspScene = views && views.perspective && views.perspective.scene;
    if (!perspScene) return;
    if (!settings || !settings.showGroundPlane) {
      removeGroundMesh(perspScene);
      return;
    }

    const geo = refCloud && refCloud.geometry;
    const posAttr = geo && geo.getAttribute && geo.getAttribute('position');
    if (!posAttr || !posAttr.array) return;
    const surface = M.getCachedGroundSurface(posAttr.array);
    if (!surface || !surface.ok) {
      removeGroundMesh(perspScene);
      return;
    }

    const targetOpacity = Math.max(0.05, Math.min(0.95, Number(settings.groundPlaneOpacity) || 0.26));
    const gCol = M.parseHexColorRgb(settings.groundPlaneColor);
    const gridOn = settings.showGroundGrid !== false;
    const gridDensity = Math.max(0.25, Math.min(4.0, Number(settings.groundGridDensity) || 2.0));
    const zOffset = Number(settings.rangeRingGroundZOffset) || 0;
    const rawModeStr = settings.groundColorMode || (settings.groundCameraZones === false ? 'solid' : 'cam360');
    const modeStr = (rawModeStr === 'cam360' && settings.groundCameraZones === false) ? 'solid' : rawModeStr;
    const modeCode = modeStr === 'cam360' ? 1.0 : (modeStr === 'depth' ? 2.0 : (modeStr === 'range' ? 3.0 : 0.0));
    const planeA = (surface && Array.isArray(surface.plane) && Number.isFinite(surface.plane[0])) ? surface.plane[0] : 0;
    const planeB = (surface && Array.isArray(surface.plane) && Number.isFinite(surface.plane[1])) ? surface.plane[1] : 0;
    const refZ = (surface && Array.isArray(surface.plane) && Number.isFinite(surface.plane[2])) ? surface.plane[2] : -1.73;
    const zonesOn = modeStr === 'cam360';
    const zoneData = (
      zonesOn &&
      window.__CVAT3DPRO_PROJ2D__ &&
      typeof window.__CVAT3DPRO_PROJ2D__.getCameraGroundZones === 'function'
    )
      ? window.__CVAT3DPRO_PROJ2D__.getCameraGroundZones()
      : null;
    const existing = Array.isArray(perspScene.children)
      ? perspScene.children.find((c) => c && c.name === GROUND_MESH_NAME)
      : null;

    if (existing && existing.userData && existing.userData.cvat3dproGeoRef === geo) {
      if (existing.position) existing.position.z = zOffset;
      if (existing.material) {
        existing.material.opacity = targetOpacity;
        const uniforms = shaderUniformsCache.get(existing.material);
        if (uniforms) {
          if (uniforms.uGroundOpacity) uniforms.uGroundOpacity.value = targetOpacity;
          if (uniforms.uGroundR) uniforms.uGroundR.value = gCol.r01;
          if (uniforms.uGroundG) uniforms.uGroundG.value = gCol.g01;
          if (uniforms.uGroundB) uniforms.uGroundB.value = gCol.b01;
          if (uniforms.uGroundGridOn) uniforms.uGroundGridOn.value = gridOn ? 1.0 : 0.0;
          if (uniforms.uGroundGridDensity) uniforms.uGroundGridDensity.value = gridDensity;
          if (uniforms.uGroundColorMode) uniforms.uGroundColorMode.value = modeCode;
          if (uniforms.uGroundPlaneA) uniforms.uGroundPlaneA.value = planeA;
          if (uniforms.uGroundPlaneB) uniforms.uGroundPlaneB.value = planeB;
          if (uniforms.uGroundRefZ) uniforms.uGroundRefZ.value = refZ;
          applyGroundCamZoneUniforms(uniforms, zoneData, zonesOn);
        } else if (existing.material.color && typeof existing.material.color.setHex === 'function') {
          existing.material.color.setHex(gCol.hexInt);
        }
      }
      return;
    }

    removeGroundMesh(perspScene);
    const tplMesh = findTemplateMeshForGround(views, bag);
    if (!tplMesh || typeof tplMesh.constructor !== 'function' || !tplMesh.material || typeof tplMesh.material.constructor !== 'function') {
      return;
    }

    const meshData = M.buildGroundSurfaceMeshData(surface, { maxRadius: 63 });
    if (!meshData || !meshData.positions || !meshData.positions.length) return;

    try {
      const GeoCtor = geo.constructor;
      const AttrCtor = posAttr.constructor;
      const gGeo = new GeoCtor();
      gGeo.setAttribute('position', new AttrCtor(meshData.positions, 3));
      gGeo.setAttribute('color', new AttrCtor(meshData.colors, 3));
      if (meshData.alphas && meshData.alphas.length) {
        gGeo.setAttribute('aGroundFade', new AttrCtor(meshData.alphas, 1));
      }
      if (typeof gGeo.computeBoundingSphere === 'function') gGeo.computeBoundingSphere();

      const MatCtor = tplMesh.material.constructor;
      const gMat = new MatCtor({
        color: 0xffffff,
        transparent: true,
        opacity: targetOpacity,
        depthWrite: false,
        depthTest: true,
        polygonOffset: true,
        polygonOffsetFactor: 2,
        polygonOffsetUnits: 2,
        side: 2,
        vertexColors: true,
      });
      try {
        const initUniforms = patchGroundMaterialOnce(gMat, targetOpacity, gCol, gridOn, gridDensity);
        if (initUniforms) {
          if (initUniforms.uGroundColorMode) initUniforms.uGroundColorMode.value = modeCode;
          if (initUniforms.uGroundPlaneA) initUniforms.uGroundPlaneA.value = planeA;
          if (initUniforms.uGroundPlaneB) initUniforms.uGroundPlaneB.value = planeB;
          if (initUniforms.uGroundRefZ) initUniforms.uGroundRefZ.value = refZ;
        }
        applyGroundCamZoneUniforms(initUniforms, zoneData, zonesOn);
      } catch {
        // Basic translucent vertex-colored fallback works even without custom shader
        if (gMat.color && typeof gMat.color.setHex === 'function') gMat.color.setHex(gCol.hexInt);
      }

      const MeshCtor = tplMesh.constructor;
      const gMesh = new MeshCtor(gGeo, gMat);
      gMesh.name = GROUND_MESH_NAME;
      gMesh.renderOrder = -1;
      gMesh.frustumCulled = false;
      gMesh.raycast = () => {}; // Never interfere with CVAT draw / box selection raycasting
      if (gMesh.position) gMesh.position.z = zOffset;
      gMesh.userData = { ...(gMesh.userData || {}), cvat3dproGeoRef: geo };
      perspScene.add(gMesh);
    } catch {
      // ignore if host Three.js mock lacks Mesh constructor
    }
  }

  function syncPointCloudFX(store, force = false) {
    ensureDragListeners();
    lastStoreForFlush = store;
    const rt = B.get3DRuntime(store);
    if (!rt) return;
    const bag = B.findCanvas3DViewsAndObjects(rt.canvasInstance);
    if (!bag || !bag.views || !bag.views.perspective) return;

    const settings = B.getSettings();
    const { views } = bag;
    const perspClouds = B.findPointsObjectsInScene(views.perspective.scene);
    if (!perspClouds.length) return;
    const refCloud = perspClouds[0];
    const refBaseInfo = ensurePointBuffers(refCloud);
    if (!refBaseInfo) return;

    const viewEntries = [
      { key: 'perspective', view: views.perspective, isPersp: true },
      { key: 'top', view: views.top, isPersp: false },
      { key: 'side', view: views.side, isPersp: false },
      { key: 'front', view: views.front, isPersp: false },
    ].filter((e) => e.view && e.view.scene);

    const mul = Math.max(0.5, Number(settings.pointSizeMultiplier) || 1.0);
    // Dampen Top/Side/Front orthographic point magnification so ortho views stay crisp instead of blocky squares
    const orthoMul = mul > 1.0 ? 1.0 + (mul - 1.0) * 0.35 : mul;
    const pointBri = Math.max(0.4, Math.min(2.2, Number(settings.pointBrightness) || 1.0));
    const shapeCode = Number(M.POINT_SHAPE_CODES && M.POINT_SHAPE_CODES[settings.pointShape]) || 0;
    const colorMode = settings.pointColorMode || (settings.whitePointCloud ? 'white' : 'original');
    const hlEnabled = Boolean(settings.highlightBoxPoints);
    const tiers = M.computePointBrightnessTiers(pointBri, hlEnabled);

    // 1. Remove legacy overlays, isolate only if ortho shares perspective's material object, and update ONLY uniforms!
    //    NEVER write to mat.size, mat.vertexColors, mat.color, or geo.attributes.color!
    const perspMats = new Set();
    let clonedSharedOrthoMat = null;
    for (const entry of viewEntries) {
      removeLegacyOverlays(entry.view);
      const clouds = B.findPointsObjectsInScene(entry.view.scene);
      const viewMul = entry.isPersp ? mul : orthoMul;
      for (const cloud of clouds) {
        ensurePointBuffers(cloud);
        let mat = cloud.material;
        if (!mat) continue;

        if (entry.isPersp) {
          perspMats.add(mat);
        } else if (perspMats.has(mat) && typeof mat.clone === 'function') {
          if (!clonedSharedOrthoMat) {
            clonedSharedOrthoMat = mat.clone();
          }
          cloud.material = clonedSharedOrthoMat;
          mat = clonedSharedOrthoMat;
        }

        const uniforms = patchPointMaterialOnce(mat);
        if (uniforms) {
          uniforms.uPointSizeMul.value = viewMul;
          uniforms.uUseCustomColor.value = 1.0;
          uniforms.uPointShape.value = shapeCode;
          uniforms.uHighlightOn.value = hlEnabled ? 1.0 : 0.0;
          uniforms.uOutGain.value = tiers.outside;
          uniforms.uInGain.value = tiers.inside;
          uniforms.uSelGain.value = tiers.selected;
          uniforms.uBaseLift.value = tiers.baseLift;
        }
      }
    }

    // 2. Recompute IN-PLACE private attributes (aC3pColor, aPointBoost) ONLY when cloud mode / hlEnabled / cuboids change
    const cuboids = B.getCuboidsWithLiveTransforms(store, rt.canvasInstance);
    const effGroundZ = refBaseInfo.baseGroundZ + (Number(settings.rangeRingGroundZOffset) || 0);
    syncGroundPlaneMesh(views, bag, refCloud, settings);
    const stateSig = `${colorMode}|${effGroundZ.toFixed(2)}|${hlEnabled ? 1 : 0}|${cuboids.map((c) => `${c.clientID}:${c.isActive ? 1 : 0}:${c.points.slice(0, 9).map((n) => n.toFixed(3)).join(',')}`).join(';')}`;
    const frameKey = `${rt.job.id}:${rt.frameNumber}:${refCloud.geometry.uuid || refBaseInfo.posAttr.count}`;

    if (!force && stateSig === lastStateSig && frameKey === lastFrameKey) {
      return;
    }

    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    if (!force && isPointerDragging && frameKey === lastFrameKey && now - lastHighlightMs < 180) {
      dragDeferred = true;
      if (!dragFlushTimer) {
        dragFlushTimer = setTimeout(() => {
          dragFlushTimer = null;
          if (lastStoreForFlush) syncPointCloudFX(lastStoreForFlush, true);
        }, 200);
      }
      return;
    }
    dragDeferred = false;

    lastHighlightMs = now;
    lastStateSig = stateSig;
    lastFrameKey = frameKey;

    const uniqueInfos = [refBaseInfo];
    const seenGeos = new Set([refBaseInfo.geo]);
    for (const entry of viewEntries) {
      for (const cloud of B.findPointsObjectsInScene(entry.view.scene)) {
        const info = ensurePointBuffers(cloud);
        if (info && !seenGeos.has(info.geo)) {
          seenGeos.add(info.geo);
          uniqueInfos.push(info);
        }
      }
    }

    if (!hlEnabled) {
      for (const info of uniqueInfos) {
        const bc = resolveModeBaseColors(info, colorMode, effGroundZ);
        info.customColorAttr.array.set(bc);
        info.boostAttr.array.fill(0.0);
        info.customColorAttr.needsUpdate = true;
        info.boostAttr.needsUpdate = true;
      }
      return;
    }

    const specs = cuboids.map((c) => ({
      cx: c.points[0],
      cy: c.points[1],
      cz: c.points[2],
      rx: c.points[3] || 0,
      ry: c.points[4] || 0,
      rz: c.points[5] || 0,
      sx: c.points[6] || 1,
      sy: c.points[7] || 1,
      sz: c.points[8] || 1,
      color: c.color,
      selected: Boolean(c.isActive || c.isLive),
    }));

    for (const info of uniqueInfos) {
      const bc = resolveModeBaseColors(info, colorMode, effGroundZ);
      M.computeSinglePassPointHighlights(
        info.posAttr.array,
        bc,
        info.customColorAttr.array,
        info.boostAttr.array,
        specs,
      );
      info.customColorAttr.needsUpdate = true;
      info.boostAttr.needsUpdate = true;
    }
  }

  function cleanupPointCloudFX(store) {
    lastStateSig = '';
    lastFrameKey = '';
    dragDeferred = false;
    const rt = B.get3DRuntime(store);
    if (!rt) return;
    const bag = B.findCanvas3DViewsAndObjects(rt.canvasInstance);
    if (!bag || !bag.views) return;
    [bag.views.perspective, bag.views.top, bag.views.side, bag.views.front].forEach((view) => {
      if (!view || !view.scene) return;
      removeLegacyOverlays(view);
      removeGroundMesh(view.scene);
      B.findPointsObjectsInScene(view.scene).forEach((cloud) => {
        const mat = cloud.material;
        const uniforms = mat ? shaderUniformsCache.get(mat) : null;
        if (uniforms) {
          uniforms.uPointSizeMul.value = 1.0;
          uniforms.uUseCustomColor.value = 0.0;
          uniforms.uPointShape.value = 0.0;
          uniforms.uHighlightOn.value = 0.0;
          uniforms.uOutGain.value = 1.0;
          uniforms.uInGain.value = 1.0;
          uniforms.uSelGain.value = 1.0;
          uniforms.uBaseLift.value = 0.0;
        }
        const geo = cloud.geometry;
        if (geo && origColorCache.has(geo)) {
          const cca = geo.getAttribute('aC3pColor');
          if (cca && cca.array) {
            cca.array.set(origColorCache.get(geo));
            cca.needsUpdate = true;
          }
          const ba = geo.getAttribute('aPointBoost');
          if (ba && ba.array) {
            ba.array.fill(0.0);
            ba.needsUpdate = true;
          }
        }
      });
    });
  }

  window.__CVAT3DPRO_POINTFX__ = {
    syncPointCloudFX,
    cleanupPointCloudFX,
  };
})();
