/* 3D HUD Overlay Module (MAIN world)
 * Renders transparent HiDPI 2D HUD pixel-aligned directly over Three.js WebGL canvases:
 * - Auto-deduplicates against CVAT host's built-in Range Rings & Distance to Ego when present
 * - Draws Ego Crosshair + Customizable Range Rings (when host lacks native rings)
 * - Draws Distance (m), Box LxWxH, and Warn > Xm ! badges
 */
(() => {
  const M = window.__CVAT3DPRO_MATH__;
  const B = window.__CVAT3DPRO_BRIDGE__;
  if (!M || !B) return;

  let rafId = null;
  let activeStore = null;
  const groundZCache = new WeakMap();
  let hudCanvasPersp = null;
  let hudCanvasTop = null;
  let hudCanvasSide = null;
  let hudCanvasFront = null;

  function ensureHudCanvasForView(viewObj, fallbackSelector, className) {
    const webglCanvas = viewObj && viewObj.renderer && viewObj.renderer.domElement;
    const container = (webglCanvas && webglCanvas.parentElement) || document.querySelector(fallbackSelector);
    if (!container) return null;

    if (window.getComputedStyle(container).position === 'static') {
      container.style.position = 'relative';
    }

    let canvas = container.querySelector(`canvas.${className}`);
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.className = `cvat3dpro-hud-canvas ${className}`;
      container.appendChild(canvas);
    }

    const refEl = webglCanvas || container;
    const w = refEl.offsetWidth || refEl.clientWidth || Math.round(refEl.getBoundingClientRect().width);
    const h = refEl.offsetHeight || refEl.clientHeight || Math.round(refEl.getBoundingClientRect().height);
    if (w <= 0 || h <= 0) return null;

    if (webglCanvas) {
      canvas.style.left = `${webglCanvas.offsetLeft}px`;
      canvas.style.top = `${webglCanvas.offsetTop}px`;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      canvas.style.right = 'auto';
      canvas.style.bottom = 'auto';
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.round(w * dpr));
    const targetH = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    return { canvas, width: w, height: h, dpr };
  }

  function getGroundZ(views) {
    const clouds = B.findPointsObjectsInScene(views.perspective.scene);
    if (!clouds.length) return -1.73;
    const geo = clouds[0].geometry;
    if (groundZCache.has(geo)) return groundZCache.get(geo);
    const pos = geo.getAttribute('position');
    const gz = pos && pos.array ? M.estimateGroundZ(pos.array) : -1.73;
    groundZCache.set(geo, gz);
    return gz;
  }

  function getGroundSurface(views) {
    const clouds = B.findPointsObjectsInScene(views.perspective.scene);
    if (!clouds.length) return null;
    const geo = clouds[0].geometry;
    const pos = geo && geo.getAttribute && geo.getAttribute('position');
    if (!pos || !pos.array) return null;
    const surf = M.getCachedGroundSurface(pos.array);
    return surf && surf.ok ? surf : null;
  }

  function drawRingsAndCrosshair(ctx, viewMat, projMat, w, h, groundZ, settings, isTopView = false) {
    if (!settings.showRangeRings) return;
    const z = groundZ + (Number(settings.rangeRingGroundZOffset) || 0);

    const arm = 1.2;
    const crossSegs = [
      [[-arm, 0, z + 0.02], [arm, 0, z + 0.02]],
      [[0, -arm, z + 0.02], [0, arm, z + 0.02]],
    ];
    ctx.save();
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (const [pA, pB] of crossSegs) {
      const seg = M.clipSegmentNearPlane(viewMat, projMat, w, h, pA, pB);
      if (seg) {
        ctx.moveTo(seg[0], seg[1]);
        ctx.lineTo(seg[2], seg[3]);
      }
    }
    ctx.stroke();

    const radii = (settings.rangeRingRadii || [10, 20, 30, 50])
      .map(Number)
      .filter((r) => Number.isFinite(r) && r > 0 && r <= 500)
      .sort((a, b) => a - b);

    const segments = 120;
    radii.forEach((radius, idx) => {
      const color = M.RING_COLORS[idx % M.RING_COLORS.length];
      ctx.strokeStyle = color;
      ctx.globalAlpha = isTopView ? 0.55 : 0.82;
      ctx.lineWidth = isTopView ? 1.2 : 1.6;
      ctx.beginPath();
      for (let i = 0; i < segments; i++) {
        const th1 = (Math.PI * 2 * i) / segments;
        const th2 = (Math.PI * 2 * (i + 1)) / segments;
        const pA = [radius * Math.cos(th1), radius * Math.sin(th1), z];
        const pB = [radius * Math.cos(th2), radius * Math.sin(th2), z];
        const seg = M.clipSegmentNearPlane(viewMat, projMat, w, h, pA, pB);
        if (seg) {
          ctx.moveTo(seg[0], seg[1]);
          ctx.lineTo(seg[2], seg[3]);
        }
      }
      ctx.stroke();

      if (!isTopView) {
        const lbl = Number.isInteger(radius) ? `${radius} m` : `${radius.toFixed(1)} m`;
        ctx.globalAlpha = 0.95;
        ctx.font = '700 11px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const ly of [-radius, radius]) {
          const pt = M.projectWorldToScreen(viewMat, projMat, w, h, 0, ly, z + 0.35);
          if (!pt) continue;
          const [sx, sy] = pt;
          if (sx < 10 || sx > w - 10 || sy < 10 || sy > h - 10) continue;
          ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
          ctx.fillText(lbl, sx + 1, sy + 1);
          ctx.fillStyle = color;
          ctx.fillText(lbl, sx, sy);
        }
      }
    });
    ctx.restore();
  }

  function drawCameraZoneLabelsOn3D(ctx, viewMat, projMat, width, height, groundZ, groundSurface, settings, isTopView = false) {
    if (!settings || !settings.showGroundPlane || settings.groundCameraZones === false) return;
    const projApi = window.__CVAT3DPRO_PROJ2D__;
    const zoneData = projApi && typeof projApi.getCameraGroundZones === 'function'
      ? projApi.getCameraGroundZones()
      : null;
    if (!zoneData || !Array.isArray(zoneData.sectors) || !zoneData.sectors.length) return;

    const zOff = Number(settings.rangeRingGroundZOffset) || 0;
    ctx.save();

    if (isTopView && Array.isArray(zoneData.boundaryAnglesRad) && zoneData.boundaryAnglesRad.length > 0) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1.25;
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([5, 5]);
      ctx.beginPath();
      for (const ang of zoneData.boundaryAnglesRad) {
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const seg = M.clipSegmentNearPlane(
          viewMat,
          projMat,
          width,
          height,
          [ca * 2.5, sa * 2.5, groundZ + zOff + 0.04],
          [ca * 56.0, sa * 56.0, groundZ + zOff + 0.04],
        );
        if (seg) {
          ctx.moveTo(seg[0], seg[1]);
          ctx.lineTo(seg[2], seg[3]);
        }
      }
      ctx.stroke();
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
    }

    const probeRadii = isTopView ? [16, 10, 26, 38] : [22, 14, 34, 9];
    ctx.font = '700 10px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    for (const s of zoneData.sectors) {
      let sc = null;
      for (const r of probeRadii) {
        const wx = s.cosAz * r;
        const wy = s.sinAz * r;
        const wz = (groundSurface ? M.sampleGroundSurfaceZ(groundSurface, wx, wy, groundZ) : groundZ) + zOff + 0.08;
        const p = M.projectWorldToScreen(viewMat, projMat, width, height, wx, wy, wz);
        if (p && p[0] >= 34 && p[0] <= width - 34 && p[1] >= 22 && p[1] <= height - 22) {
          sc = p;
          break;
        }
      }
      if (!sc) continue;

      const label = s.shortLabel || s.camKey.toUpperCase();
      const tw = typeof ctx.measureText === 'function' ? ctx.measureText(label).width : label.length * 6.5;
      const dotSize = 7;
      const padX = 6;
      const bw = Math.ceil(padX * 2 + dotSize + 4 + tw);
      const bh = 18;
      const bx = sc[0] - bw * 0.5;
      const by = sc[1] - bh * 0.5;

      drawRoundedRect(ctx, bx, by, bw, bh, 5);
      ctx.fillStyle = s.isActive ? 'rgba(20, 18, 6, 0.92)' : 'rgba(9, 14, 26, 0.82)';
      ctx.fill();
      ctx.lineWidth = s.isActive ? 1.8 : 1.25;
      ctx.strokeStyle = s.isActive ? '#facc15' : s.color;
      ctx.stroke();

      ctx.fillStyle = s.color;
      ctx.fillRect(bx + padX, by + (bh - dotSize) * 0.5, dotSize, dotSize);

      ctx.fillStyle = s.isActive ? '#fde047' : '#f8fafc';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + padX + dotSize + 4, by + bh * 0.5 + 0.5);
    }

    ctx.restore();
  }

  function drawCameraFovRaysOn3D(ctx, viewMat, projMat, width, height, groundZ, groundSurface, settings, isTopView = false) {
    const projApi = window.__CVAT3DPRO_PROJ2D__;
    const zoneData = projApi && typeof projApi.getCameraGroundZones === 'function'
      ? projApi.getCameraGroundZones()
      : null;
    if (!zoneData || !zoneData.byCamKey) return 0;

    const inspectedKey = projApi && typeof projApi.getInspectedCameraKey === 'function'
      ? String(projApi.getInspectedCameraKey() || '').trim().toLowerCase()
      : '';
    const zonesOn = Boolean(settings && settings.showGroundPlane && settings.groundCameraZones !== false);
    if (!zonesOn && !inspectedKey) return 0;

    const orderedKeys = [];
    if (zonesOn && Array.isArray(zoneData.visibleCamKeys)) {
      for (const rawK of zoneData.visibleCamKeys) {
        const k = String(rawK || '').trim().toLowerCase();
        if (k && zoneData.byCamKey[k] && !orderedKeys.includes(k)) {
          orderedKeys.push(k);
        }
        if (orderedKeys.length >= 3) break;
      }
    }
    if (inspectedKey && zoneData.byCamKey[inspectedKey]) {
      const filtered = orderedKeys.filter((k) => k !== inspectedKey);
      orderedKeys.length = 0;
      orderedKeys.push(...filtered, inspectedKey);
    }
    if (!orderedKeys.length) return 0;

    const zOff = Number(settings && settings.rangeRingGroundZOffset) || 0;
    const raysSteps = 10;
    const arcSteps = 14;
    let drawnCones = 0;

    ctx.save();
    for (const key of orderedKeys) {
      const s = zoneData.byCamKey[key];
      if (!s) continue;
      const isInspected = Boolean(inspectedKey && key === inspectedKey);
      const isPrimary = Boolean(zoneData.activeCamKey && key === zoneData.activeCamKey);
      // Rays follow the ground zone azimuth (incl. ◀/▶ per-camera yaw) so wedge and colored zone always turn together
      const fovAzRad = Number.isFinite(s.azRad) ? s.azRad : s.projAzRad;
      const ox = Number.isFinite(s.originX) ? s.originX : (Number(s.projOriginX) || 0);
      const oy = Number.isFinite(s.originY) ? s.originY : (Number(s.projOriginY) || 0);
      const halfL = Number.isFinite(s.halfFovLeftRad) ? s.halfFovLeftRad : s.halfFovRad;
      const halfR = Number.isFinite(s.halfFovRightRad) ? s.halfFovRightRad : s.halfFovRad;
      const angLeft = fovAzRad + halfL;
      const angRight = fovAzRad - halfR;
      const maxR = isTopView ? 56.0 : 52.0;

      const buildRayScreenSegments = (angRad) => {
        const segs = [];
        const ca = Math.cos(angRad);
        const sa = Math.sin(angRad);
        let prevPt = null;
        for (let i = 0; i <= raysSteps; i++) {
          const r = 1.6 + ((maxR - 1.6) * i) / raysSteps;
          const wx = ox + ca * r;
          const wy = oy + sa * r;
          const wz = (groundSurface ? M.sampleGroundSurfaceZ(groundSurface, wx, wy, groundZ) : groundZ) + zOff + 0.06;
          const pt = [wx, wy, wz];
          if (prevPt) {
            const seg = M.clipSegmentNearPlane(viewMat, projMat, width, height, prevPt, pt);
            if (seg) segs.push(seg);
          }
          prevPt = pt;
        }
        return segs;
      };

      const raySegs = [...buildRayScreenSegments(angLeft), ...buildRayScreenSegments(angRight)];
      const rArc = isInspected ? 28.0 : (isPrimary ? 24.0 : 20.0);
      const arcSegs = [];
      let prevArc = null;
      for (let i = 0; i <= arcSteps; i++) {
        const ang = angRight + ((angLeft - angRight) * i) / arcSteps;
        const wx = ox + Math.cos(ang) * rArc;
        const wy = oy + Math.sin(ang) * rArc;
        const wz = (groundSurface ? M.sampleGroundSurfaceZ(groundSurface, wx, wy, groundZ) : groundZ) + zOff + 0.06;
        const pt = [wx, wy, wz];
        if (prevArc) {
          const seg = M.clipSegmentNearPlane(viewMat, projMat, width, height, prevArc, pt);
          if (seg) arcSegs.push(seg);
        }
        prevArc = pt;
      }

      if (!raySegs.length && !arcSegs.length) continue;
      drawnCones++;

      const strokeSegList = (segs) => {
        ctx.beginPath();
        for (const seg of segs) {
          ctx.moveTo(seg[0], seg[1]);
          ctx.lineTo(seg[2], seg[3]);
        }
        ctx.stroke();
      };

      // Dark contrast casing under both boundary rays & FOV arc
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(9, 14, 26, 0.72)';
      ctx.lineWidth = (isInspected ? 2.4 : 1.7) + 2.0;
      if (raySegs.length) strokeSegList(raySegs);
      if (arcSegs.length) strokeSegList(arcSegs);

      // Colored dashed FOV boundary rays + arc
      if (typeof ctx.setLineDash === 'function') {
        ctx.setLineDash(isInspected ? [9, 5] : [6, 5]);
      }
      ctx.strokeStyle = s.color || '#38bdf8';
      ctx.lineWidth = isInspected ? 2.4 : 1.7;
      if (raySegs.length) strokeSegList(raySegs);
      if (arcSegs.length) {
        const prevAlpha = ctx.globalAlpha;
        ctx.globalAlpha = 0.78;
        strokeSegList(arcSegs);
        ctx.globalAlpha = prevAlpha;
      }
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);

      // Compact FOV degree pill along mid-arc (or fallback along left/right ray)
      let labelPos = null;
      const midW = [
        ox + Math.cos(fovAzRad) * rArc,
        oy + Math.sin(fovAzRad) * rArc,
        (groundSurface ? M.sampleGroundSurfaceZ(groundSurface, ox + Math.cos(fovAzRad) * rArc, oy + Math.sin(fovAzRad) * rArc, groundZ) : groundZ) + zOff + 0.09,
      ];
      const pMid = M.projectWorldToScreen(viewMat, projMat, width, height, midW[0], midW[1], midW[2]);
      if (pMid && pMid[0] >= 42 && pMid[0] <= width - 42 && pMid[1] >= 18 && pMid[1] <= height - 18) {
        labelPos = pMid;
      } else if (arcSegs.length) {
        const midSeg = arcSegs[Math.floor(arcSegs.length * 0.5)];
        labelPos = [(midSeg[0] + midSeg[2]) * 0.5, (midSeg[1] + midSeg[3]) * 0.5];
      }

      if (labelPos) {
        const fovTxt = (isInspected || isPrimary)
          ? `${s.shortLabel} FOV ${s.fovDeg || ''}°`
          : `${s.shortLabel} FOV`;
        ctx.font = '700 9.5px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        const tw = typeof ctx.measureText === 'function' ? ctx.measureText(fovTxt).width : fovTxt.length * 5.8;
        const bw = Math.ceil(tw + 12);
        const bh = 16;
        const bx = Math.max(4, Math.min(width - bw - 4, labelPos[0] - bw * 0.5));
        const by = Math.max(4, Math.min(height - bh - 4, labelPos[1] - bh * 0.5));
        drawRoundedRect(ctx, bx, by, bw, bh, 4);
        ctx.fillStyle = isInspected ? 'rgba(9, 14, 26, 0.92)' : 'rgba(9, 14, 26, 0.80)';
        ctx.fill();
        ctx.lineWidth = isInspected ? 1.5 : 1.1;
        ctx.strokeStyle = s.color || '#38bdf8';
        ctx.stroke();
        ctx.fillStyle = s.color || '#f8fafc';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(fovTxt, bx + bw * 0.5, by + bh * 0.5 + 0.5);
      }
    }
    ctx.restore();
    return drawnCones;
  }

  function drawRoundedRect(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width * 0.5, height * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function computeCuboidCorners3D(pts) {
    const [cx, cy, cz, rx, ry, rz, l, w, h] = pts;
    const R = M.eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const hl = Math.abs(l) * 0.5;
    const hw = Math.abs(w) * 0.5;
    const hh = Math.abs(h) * 0.5;
    const signs = [
      [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
      [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
    ];
    return signs.map(([sx, sy, sz]) => {
      const lx = sx * hl;
      const ly = sy * hw;
      const lz = sz * hh;
      return [
        cx + R[0][0] * lx + R[0][1] * ly + R[0][2] * lz,
        cy + R[1][0] * lx + R[1][1] * ly + R[1][2] * lz,
        cz + R[2][0] * lx + R[2][1] * ly + R[2][2] * lz,
      ];
    });
  }

  function lerp3(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }

  function drawWorldSeg(ctx, viewMat, projMat, width, height, pA, pB) {
    const seg = M.clipSegmentNearPlane(viewMat, projMat, width, height, pA, pB);
    if (!seg) return;
    ctx.moveTo(seg[0], seg[1]);
    ctx.lineTo(seg[2], seg[3]);
  }

  function drawCuboidShapeStyles(ctx, viewMat, projMat, width, height, cuboids, settings, qaHighlightId) {
    const style = settings.cuboidStyle || 'box';
    const bri = Number(settings.cuboidBrightness) || 1.0;
    const needsCustom = style === 'corners' || style === 'footprint' || style === 'neon' || qaHighlightId !== null;
    if (!needsCustom) return;

    const adj = [
      [1, 3, 4], [0, 2, 5], [1, 3, 6], [0, 2, 7],
      [5, 7, 0], [4, 6, 1], [5, 7, 2], [4, 6, 3],
    ];

    ctx.save();
    for (const c of cuboids) {
      const isQaTarget = qaHighlightId !== null && c.clientID === qaHighlightId;
      if (style === 'box' || style === 'wire') {
        if (!isQaTarget) continue;
      }

      const effBri = M.computeEffectiveCuboidBrightness(bri, Boolean(c.isActive), Boolean(settings.highlightBoxPoints));
      const hexNum = M.applyBrightnessToHex(c.color || '#22d3ee', effBri);
      const colCss = `#${hexNum.toString(16).padStart(6, '0')}`;
      const corners = computeCuboidCorners3D(c.points);

      if (isQaTarget) {
        ctx.strokeStyle = '#ff4d4f';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        for (const [ia, ib] of M.BOX_EDGES) {
          drawWorldSeg(ctx, viewMat, projMat, width, height, corners[ia], corners[ib]);
        }
        ctx.stroke();
      }

      if (style === 'corners') {
        ctx.strokeStyle = c.isActive ? '#fde047' : colCss;
        ctx.lineWidth = c.isActive ? 2.6 : 2.0;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          for (const nb of adj[i]) {
            drawWorldSeg(ctx, viewMat, projMat, width, height, corners[i], lerp3(corners[i], corners[nb], 0.28));
          }
        }
        ctx.stroke();
      } else if (style === 'footprint') {
        ctx.strokeStyle = c.isActive ? '#fde047' : colCss;
        ctx.lineWidth = c.isActive ? 2.6 : 2.0;
        ctx.beginPath();
        for (const [ia, ib] of [[0, 1], [1, 2], [2, 3], [3, 0]]) {
          drawWorldSeg(ctx, viewMat, projMat, width, height, corners[ia], corners[ib]);
        }
        const fMid = lerp3(corners[1], corners[2], 0.5);
        const centerBot = lerp3(lerp3(corners[0], corners[2], 0.5), fMid, 0);
        const R = M.eulerXYZMatrix(c.points[3] || 0, c.points[4] || 0, c.points[5] || 0);
        const tip = [
          fMid[0] + R[0][0] * 0.65,
          fMid[1] + R[1][0] * 0.65,
          fMid[2] + R[2][0] * 0.65,
        ];
        drawWorldSeg(ctx, viewMat, projMat, width, height, centerBot, tip);
        ctx.stroke();
      } else if (style === 'neon') {
        ctx.strokeStyle = colCss;
        ctx.globalAlpha = c.isActive ? 0.52 : 0.28;
        ctx.lineWidth = c.isActive ? 5.8 : 4.0;
        ctx.beginPath();
        for (const [ia, ib] of M.BOX_EDGES) {
          drawWorldSeg(ctx, viewMat, projMat, width, height, corners[ia], corners[ib]);
        }
        ctx.stroke();

        ctx.globalAlpha = 0.96;
        ctx.strokeStyle = c.isActive ? '#fef08a' : '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (const [ia, ib] of M.BOX_EDGES) {
          drawWorldSeg(ctx, viewMat, projMat, width, height, corners[ia], corners[ib]);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawSunkenCuboidsOverlay(ctx, viewMat, projMat, width, height, cuboids, surface, groundZ, settings, isOrthoView = false) {
    if (!settings || !settings.highlightSunkenBoxes || !cuboids || !cuboids.length) return;
    const zOff = Number(settings.rangeRingGroundZOffset) || 0;

    ctx.save();
    for (const c of cuboids) {
      const pen = M.computeCuboidGroundPenetration(c.points, surface, groundZ, zOff, 0.03);
      if (!pen || !pen.isSunken) continue;

      const isActive = Boolean(c.isActive || c.isLive);
      const isDeep = pen.severity === 'deep';
      const strokeCol = isDeep ? '#ff3b30' : '#fb923c';
      const sliceCol = isDeep ? '#ff8a80' : '#fde047';
      const fillCol = isDeep
        ? (isActive ? 'rgba(255, 59, 48, 0.24)' : 'rgba(255, 59, 48, 0.16)')
        : (isActive ? 'rgba(251, 146, 60, 0.20)' : 'rgba(251, 146, 60, 0.13)');
      const badgeBg = isDeep ? 'rgba(127, 29, 29, 0.90)' : 'rgba(124, 45, 18, 0.88)';
      const badgeBorder = isDeep ? '#ff4d4f' : '#fb923c';
      const badgeText = isDeep ? '#fee2e2' : '#ffedd5';

      // Layer 1: Translucent sub-ground face fills
      if (pen.sunkenPolys && pen.sunkenPolys.length) {
        ctx.fillStyle = fillCol;
        for (const poly of pen.sunkenPolys) {
          const pts2d = [];
          let valid = true;
          for (const pt of poly) {
            const sc = M.projectWorldToScreen(viewMat, projMat, width, height, pt[0], pt[1], pt[2]);
            if (!sc) {
              valid = false;
              break;
            }
            pts2d.push(sc);
          }
          if (!valid || pts2d.length < 3) continue;
          ctx.beginPath();
          ctx.moveTo(pts2d[0][0], pts2d[0][1]);
          for (let i = 1; i < pts2d.length; i++) ctx.lineTo(pts2d[i][0], pts2d[i][1]);
          ctx.closePath();
          ctx.fill();
        }
      }

      // Layer 2: Solid waterline ring where box intersects the sloped ground surface
      if (pen.cutSegments && pen.cutSegments.length) {
        ctx.setLineDash([]);
        ctx.strokeStyle = sliceCol;
        ctx.lineWidth = isActive ? 2.4 : 1.7;
        ctx.beginPath();
        for (const [pA, pB] of pen.cutSegments) {
          drawWorldSeg(ctx, viewMat, projMat, width, height, pA, pB);
        }
        ctx.stroke();
      }

      // Layer 3: Buried dashed wireframe with dark contrast halo
      if (pen.sunkenSegments && pen.sunkenSegments.length) {
        const dashW = isActive ? 2.6 : 2.0;
        ctx.setLineDash([5, 3]);
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
        ctx.lineWidth = dashW + 1.6;
        ctx.beginPath();
        for (const [pA, pB] of pen.sunkenSegments) {
          drawWorldSeg(ctx, viewMat, projMat, width, height, pA, pB);
        }
        ctx.stroke();

        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = dashW;
        ctx.beginPath();
        for (const [pA, pB] of pen.sunkenSegments) {
          drawWorldSeg(ctx, viewMat, projMat, width, height, pA, pB);
        }
        ctx.stroke();
      }

      // Layer 4: Compact sink depth badge (⬇ -XXcm) below the sunken box
      if (isActive || (!isOrthoView && pen.maxSunkM >= 0.08)) {
        const anchorPt = pen.bottomCenter || pen.deepestPoint;
        if (anchorPt) {
          const sc = M.projectWorldToScreen(viewMat, projMat, width, height, anchorPt[0], anchorPt[1], anchorPt[2] - 0.14);
          if (sc && sc[0] >= 12 && sc[0] <= width - 12 && sc[1] >= 10 && sc[1] <= height - 10) {
            const label = `⬇ -${Math.round(pen.maxSunkM * 100)}cm`;
            ctx.setLineDash([]);
            ctx.font = '700 10px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
            const tw = ctx.measureText(label).width;
            const bw = Math.ceil(tw + 10);
            const bh = 16;
            const bx = sc[0] - bw * 0.5;
            const by = sc[1] - bh * 0.5;
            drawRoundedRect(ctx, bx, by, bw, bh, 4);
            ctx.fillStyle = badgeBg;
            ctx.fill();
            ctx.lineWidth = 1.2;
            ctx.strokeStyle = badgeBorder;
            ctx.stroke();
            ctx.fillStyle = badgeText;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, sc[0], sc[1] + 0.5);
          }
        }
      }
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  function drawSpawnLandingAssist(ctx, viewMat, projMat, width, height, groundSurface, settings) {
    const smart = window.__CVAT3DPRO_SMART__;
    if (!smart || typeof smart.getDrawAssistState !== 'function') return;
    const assist = smart.getDrawAssistState();
    if (!assist || !assist.active || !assist.points || assist.points.length < 9) return;

    const [cx, cy, cz, , , rz, l, w, h] = assist.points;
    const gz = Number(assist.groundZ);
    if (![cx, cy, cz, gz, l, w, h].every(Number.isFinite)) return;

    const hl = Math.abs(l) * 0.5;
    const hw = Math.abs(w) * 0.5;
    const hh = Math.abs(h) * 0.5;
    const c = Math.cos(rz || 0);
    const s = Math.sin(rz || 0);
    const zOff = Number(settings && settings.rangeRingGroundZOffset) || 0;
    const baseFbZ = gz - zOff;
    const sampleGridZ = (gx, gy) => (groundSurface && groundSurface.ok
      ? M.sampleGroundSurfaceZ(groundSurface, gx, gy, baseFbZ) + zOff
      : gz);

    ctx.save();

    // 1. Lightweight local ground landing grid patch when global ground plane is off
    if (!settings || !settings.showGroundPlane) {
      const gx0 = Math.round(cx);
      const gy0 = Math.round(cy);
      const span = 3;
      ctx.strokeStyle = assist.altBypass ? 'rgba(245, 158, 11, 0.20)' : 'rgba(34, 211, 238, 0.22)';
      ctx.lineWidth = 1;
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
      ctx.beginPath();
      for (let d = -span; d <= span; d += 1) {
        const x = gx0 + d;
        drawWorldSeg(ctx, viewMat, projMat, width, height, [x, gy0 - span, sampleGridZ(x, gy0 - span)], [x, gy0 + span, sampleGridZ(x, gy0 + span)]);
        const y = gy0 + d;
        drawWorldSeg(ctx, viewMat, projMat, width, height, [gx0 - span, y, sampleGridZ(gx0 - span, y)], [gx0 + span, y, sampleGridZ(gx0 + span, y)]);
      }
      ctx.stroke();
    }

    // 2. Ground footprint rectangle & forward +X arrow at z = gz
    const corners2D = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([lx, ly]) => {
      const wx = cx + c * lx - s * ly;
      const wy = cy + s * lx + c * ly;
      return [wx, wy, gz + 0.015];
    });
    const projectedCorners = corners2D.map((pt) => M.projectWorldToScreen(viewMat, projMat, width, height, pt[0], pt[1], pt[2]));
    const footStroke = assist.altBypass ? '#f59e0b' : (assist.locked ? '#22d3ee' : '#94a3b8');
    const footFill = assist.altBypass ? 'rgba(245, 158, 11, 0.14)' : (assist.locked ? 'rgba(34, 211, 238, 0.16)' : 'rgba(148, 163, 184, 0.10)');

    if (projectedCorners.every(Boolean)) {
      ctx.beginPath();
      ctx.moveTo(projectedCorners[0][0], projectedCorners[0][1]);
      for (let i = 1; i < projectedCorners.length; i++) {
        ctx.lineTo(projectedCorners[i][0], projectedCorners[i][1]);
      }
      ctx.closePath();
      ctx.fillStyle = footFill;
      ctx.fill();
    }

    ctx.strokeStyle = footStroke;
    ctx.lineWidth = 2.0;
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash(assist.altBypass ? [5, 3] : []);
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      drawWorldSeg(ctx, viewMat, projMat, width, height, corners2D[i], corners2D[(i + 1) % 4]);
    }
    ctx.stroke();

    // Forward +X heading arrow on ground
    const tipDist = hl + 0.65;
    const headBaseDist = hl + 0.35;
    const arrowTail = [cx, cy, gz + 0.03];
    const arrowTip = [cx + c * tipDist, cy + s * tipDist, gz + 0.03];
    const wingL = [cx + c * headBaseDist - s * 0.22, cy + s * headBaseDist + c * 0.22, gz + 0.03];
    const wingR = [cx + c * headBaseDist + s * 0.22, cy + s * headBaseDist - c * 0.22, gz + 0.03];
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
    ctx.strokeStyle = '#ff4d4f';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    drawWorldSeg(ctx, viewMat, projMat, width, height, arrowTail, arrowTip);
    drawWorldSeg(ctx, viewMat, projMat, width, height, arrowTip, wingL);
    drawWorldSeg(ctx, viewMat, projMat, width, height, arrowTip, wingR);
    ctx.stroke();

    // 3. Always-on Vertical Center Plumb-Line & Ground Target Crosshair (default ground-locked + Alt elevated)
    const gndPt = [cx, cy, gz];
    const liftM = Number(assist.liftM) || 0;
    const isElevated = Math.abs(liftM) > 0.06;
    const pinCol = (assist.altBypass || isElevated) ? '#f59e0b' : (assist.locked ? '#22d3ee' : '#94a3b8');
    const pinHalo = 'rgba(0, 0, 0, 0.65)';
    const topAnchorPt = isElevated ? [cx, cy, cz - hh] : [cx, cy, cz + hh + 0.45];

    if (!isElevated) {
      // Subtle vertical center axis through the box body down to ground anchor
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([4, 3]);
      ctx.strokeStyle = pinHalo;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      drawWorldSeg(ctx, viewMat, projMat, width, height, topAnchorPt, gndPt);
      ctx.stroke();

      ctx.strokeStyle = pinCol;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      drawWorldSeg(ctx, viewMat, projMat, width, height, topAnchorPt, gndPt);
      ctx.stroke();

      const topSc = M.projectWorldToScreen(viewMat, projMat, width, height, topAnchorPt[0], topAnchorPt[1], topAnchorPt[2]);
      if (topSc) {
        if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(topSc[0], topSc[1], 2.5, 0, Math.PI * 2);
        ctx.fillStyle = pinCol;
        ctx.fill();
      }
    } else {
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([4, 3]);
      ctx.strokeStyle = pinHalo;
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      drawWorldSeg(ctx, viewMat, projMat, width, height, topAnchorPt, gndPt);
      ctx.stroke();

      ctx.strokeStyle = pinCol;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      drawWorldSeg(ctx, viewMat, projMat, width, height, topAnchorPt, gndPt);
      ctx.stroke();
    }

    const gndSc = M.projectWorldToScreen(viewMat, projMat, width, height, gndPt[0], gndPt[1], gndPt[2]);
    if (gndSc) {
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
      const [gxPx, gyPx] = gndSc;
      // Dark contrast halo for crosshair & ring
      ctx.strokeStyle = pinHalo;
      ctx.lineWidth = 3.0;
      ctx.beginPath();
      ctx.moveTo(gxPx - 8, gyPx);
      ctx.lineTo(gxPx + 8, gyPx);
      ctx.moveTo(gxPx, gyPx - 8);
      ctx.lineTo(gxPx, gyPx + 8);
      ctx.stroke();

      ctx.strokeStyle = pinCol;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(gxPx - 8, gyPx);
      ctx.lineTo(gxPx + 8, gyPx);
      ctx.moveTo(gxPx, gyPx - 8);
      ctx.lineTo(gxPx, gyPx + 8);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(gxPx, gyPx, 6.5, 0, Math.PI * 2);
      ctx.strokeStyle = pinHalo;
      ctx.lineWidth = 2.8;
      ctx.stroke();
      ctx.strokeStyle = pinCol;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(gxPx, gyPx, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = pinCol;
      ctx.fill();
    }

    // 4. Compact status pill near ground anchor
    const badgeSc = M.projectWorldToScreen(viewMat, projMat, width, height, cx, cy, gz - 0.12);
    if (badgeSc && badgeSc[0] >= 16 && badgeSc[0] <= width - 16 && badgeSc[1] >= 14 && badgeSc[1] <= height - 14) {
      let badgeTxt = 'Bám đất: Tắt';
      let borderCol = '#94a3b8';
      let txtCol = '#cbd5e1';
      if (assist.altBypass) {
        const sign = assist.liftM >= 0 ? '+' : '';
        badgeTxt = `Alt · Tự do (${sign}${Number(assist.liftM).toFixed(1)}m)`;
        borderCol = '#f59e0b';
        txtCol = '#fde68a';
      } else if (assist.horizonClamped) {
        badgeTxt = '✓ Sát đất (≤65m)';
        borderCol = '#22d3ee';
        txtCol = '#a5f3fc';
      } else if (assist.locked) {
        badgeTxt = '✓ Sát đất · giữ Alt đặt tự do';
        borderCol = '#34d399';
        txtCol = '#a7f3d0';
      }

      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
      ctx.font = '700 10.5px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const tw = ctx.measureText(badgeTxt).width;
      const bw = Math.ceil(tw + 14);
      const bh = 18;
      const bx = Math.max(4, Math.min(width - bw - 4, badgeSc[0] - bw * 0.5));
      const by = Math.max(4, Math.min(height - bh - 4, badgeSc[1] + 10));
      drawRoundedRect(ctx, bx, by, bw, bh, 5);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = borderCol;
      ctx.stroke();
      ctx.fillStyle = txtCol;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeTxt, bx + bw * 0.5, by + bh * 0.5 + 0.5);
    }

    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
    ctx.restore();
  }

  function drawCuboidBadges(ctx, viewMat, projMat, w, h, cuboids, settings, host, qaHighlightId = null) {
    const drawDistance = !host.hasDistance && settings.showDistanceToEgo;
    const drawDims = Boolean(settings.showDimensionsOnBox);
    const warnThresh = Number(settings.highlightOutOfRangeM || 0);
    if (!drawDistance && !drawDims && warnThresh <= 0 && qaHighlightId === null) return;

    const projected = [];
    for (const c of cuboids) {
      const [cx, cy, cz, , , , sx, sy, sz] = c.points;
      const distM = Math.hypot(cx, cy);
      const outOfRange = warnThresh > 0 && distM > warnThresh;

      let line1 = null;
      let line2 = null;
      if (drawDistance) {
        line1 = `${distM.toFixed(1)} m${outOfRange ? ' !' : ''}`;
        if (drawDims) line2 = `${Math.abs(sx).toFixed(1)}×${Math.abs(sy).toFixed(1)}×${Math.abs(sz).toFixed(1)}`;
      } else {
        // Host already renders its own distance label: only draw Warn / LxWxH without overlapping!
        if (outOfRange) {
          line1 = `⚠ >${warnThresh}m (${distM.toFixed(0)}m)`;
          if (drawDims) line2 = `${Math.abs(sx).toFixed(1)}×${Math.abs(sy).toFixed(1)}×${Math.abs(sz).toFixed(1)}`;
        } else if (drawDims) {
          line1 = `${Math.abs(sx).toFixed(1)}×${Math.abs(sy).toFixed(1)}×${Math.abs(sz).toFixed(1)}`;
        }
      }
      if (!line1) continue;

      const zOffsetExtra = host.hasDistance ? 0.58 : 0.32;
      const topZ = cz + Math.abs(sz) * 0.5 + zOffsetExtra;
      const sc = M.projectWorldToScreen(viewMat, projMat, w, h, cx, cy, topZ);
      if (!sc) continue;
      const [px, py, depth] = sc;
      if (px < -40 || px > w + 40 || py < -20 || py > h + 20) continue;
      projected.push({ item: c, px, py, depth, outOfRange, line1, line2 });
    }

    projected.sort((a, b) => {
      const pa = (a.item.isLive ? 2 : 0) + (a.item.isActive ? 1 : 0);
      const pb = (b.item.isLive ? 2 : 0) + (b.item.isActive ? 1 : 0);
      if (pa !== pb) return pa - pb;
      return b.depth - a.depth;
    });

    ctx.save();
    for (const p of projected) {
      const textColor = p.outOfRange ? '#ff6b6b' : (p.item.isActive ? '#fde047' : '#ffffff');
      const borderColor = p.outOfRange ? '#ff4d4f' : (p.item.isActive ? '#facc15' : (p.item.color || '#60a5fa'));

      ctx.font = '700 10.5px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const w1 = ctx.measureText(p.line1).width;
      let w2 = 0;
      if (p.line2) {
        ctx.font = '600 9.5px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        w2 = ctx.measureText(p.line2).width;
      }

      const padX = 6;
      const padY = 3;
      const boxW = Math.ceil(Math.max(w1, w2) + padX * 2);
      const boxH = Math.ceil(12 + (p.line2 ? 12 : 0) + padY * 2);
      const bx = p.px - boxW * 0.5;
      const by = p.py - boxH * 0.5;

      drawRoundedRect(ctx, bx, by, boxW, boxH, 4);
      ctx.fillStyle = 'rgba(10, 14, 22, 0.78)';
      ctx.fill();
      ctx.lineWidth = p.item.isActive || p.outOfRange ? 1.5 : 1.0;
      ctx.strokeStyle = borderColor;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 10.5px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillStyle = textColor;
      ctx.fillText(p.line1, p.px, p.line2 ? by + padY + 6 : p.py + 0.5);

      if (p.line2) {
        ctx.font = '600 9.5px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.fillStyle = '#d1d5db';
        ctx.fillText(p.line2, p.px, by + padY + 12 + 5.5);
      }
    }
    ctx.restore();
  }

  function renderFrame() {
    rafId = window.requestAnimationFrame(renderFrame);
    if (!activeStore) return;

    const rt = B.get3DRuntime(activeStore);
    if (!rt) return;

    if (window.__CVAT3DPRO_PROJ2D__ && typeof window.__CVAT3DPRO_PROJ2D__.syncIfDirty === 'function') {
      window.__CVAT3DPRO_PROJ2D__.syncIfDirty(activeStore);
    }
    if (window.__CVAT3DPRO_POINTFX__) {
      window.__CVAT3DPRO_POINTFX__.syncPointCloudFX(activeStore, false);
    }
    if (window.__CVAT3DPRO_CUBOIDFX__) {
      window.__CVAT3DPRO_CUBOIDFX__.syncCuboidFX(activeStore);
    }
    if (window.__CVAT3DPRO_SMART__ && typeof window.__CVAT3DPRO_SMART__.syncDrawPreviewToGround === 'function') {
      window.__CVAT3DPRO_SMART__.syncDrawPreviewToGround(activeStore);
    }

    const bag = B.findCanvas3DViewsAndObjects(rt.canvasInstance);
    if (!bag || !bag.views || !bag.views.perspective) return;
    const { views } = bag;

    const settings = B.getSettings();
    const host = B.detectHostAppearanceFeatures();
    const groundZ = getGroundZ(views);
    const groundSurface = getGroundSurface(views);
    const cuboids = B.getCuboidsWithLiveTransforms(activeStore, rt.canvasInstance);
    const qaHighlightId = window.__CVAT3DPRO_SMART__ ? window.__CVAT3DPRO_SMART__.getHighlightedQaTargetId() : null;

    const perspTarget = ensureHudCanvasForView(views.perspective, '.cvat-canvas3d-perspective', 'cvat3dpro-hud-persp');
    if (perspTarget) {
      hudCanvasPersp = perspTarget.canvas;
      const { canvas, width, height, dpr } = perspTarget;
      const cam = views.perspective.camera;
      if (typeof cam.updateMatrixWorld === 'function') cam.updateMatrixWorld();
      const viewMat = cam.matrixWorldInverse && cam.matrixWorldInverse.elements;
      const projMat = cam.projectionMatrix && cam.projectionMatrix.elements;
      const ctx = canvas.getContext('2d');
      if (ctx && viewMat && projMat) {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);
        if (!host.hasRangeRings) {
          drawRingsAndCrosshair(ctx, viewMat, projMat, width, height, groundZ, settings, false);
        }
        drawCameraZoneLabelsOn3D(ctx, viewMat, projMat, width, height, groundZ, groundSurface, settings, false);
        drawCameraFovRaysOn3D(ctx, viewMat, projMat, width, height, groundZ, groundSurface, settings, false);
        drawSpawnLandingAssist(ctx, viewMat, projMat, width, height, groundSurface, settings);
        drawCuboidShapeStyles(ctx, viewMat, projMat, width, height, cuboids, settings, qaHighlightId);
        drawSunkenCuboidsOverlay(ctx, viewMat, projMat, width, height, cuboids, groundSurface, groundZ, settings, false);
        drawCuboidBadges(ctx, viewMat, projMat, width, height, cuboids, settings, host, qaHighlightId);
        ctx.restore();
      }
    }

    const showTopCamZones = Boolean(settings.showGroundPlane && settings.groundCameraZones !== false);
    const projApiTop = window.__CVAT3DPRO_PROJ2D__;
    const hasInspectedTop = Boolean(projApiTop && typeof projApiTop.getInspectedCameraKey === 'function' && projApiTop.getInspectedCameraKey());
    if (views.top && views.top.camera && (!host.hasRangeRings || showTopCamZones || hasInspectedTop)) {
      const topTarget = ensureHudCanvasForView(views.top, '.cvat-canvas3d-topview', 'cvat3dpro-hud-top');
      if (topTarget) {
        hudCanvasTop = topTarget.canvas;
        const { canvas, width, height, dpr } = topTarget;
        const cam = views.top.camera;
        if (typeof cam.updateMatrixWorld === 'function') cam.updateMatrixWorld();
        const viewMat = cam.matrixWorldInverse && cam.matrixWorldInverse.elements;
        const projMat = cam.projectionMatrix && cam.projectionMatrix.elements;
        const ctx = canvas.getContext('2d');
        if (ctx && viewMat && projMat) {
          ctx.save();
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, width, height);
          if (!host.hasRangeRings) {
            drawRingsAndCrosshair(ctx, viewMat, projMat, width, height, groundZ, settings, true);
          }
          if (showTopCamZones) {
            drawCameraZoneLabelsOn3D(ctx, viewMat, projMat, width, height, groundZ, groundSurface, settings, true);
          }
          drawCameraFovRaysOn3D(ctx, viewMat, projMat, width, height, groundZ, groundSurface, settings, true);
          ctx.restore();
        }
      }
    } else if (hudCanvasTop) {
      hudCanvasTop.remove();
      hudCanvasTop = null;
    }

    // Side & Front ground horizon line + sunken sub-ground highlight for selected cuboid
    const drawOrthoGroundHorizon = (viewObj, selector, clsName, axisKind, setter) => {
      if (!viewObj || !viewObj.camera) {
        return null;
      }
      const anchor = cuboids.find((c) => c.isActive || c.isLive) || null;
      const showHorizon = Boolean(settings.showGroundPlane && groundSurface && groundSurface.ok);
      const showSunkenAnchor = Boolean(settings.highlightSunkenBoxes && anchor);
      if (!showHorizon && !showSunkenAnchor) {
        return null;
      }

      const target = ensureHudCanvasForView(viewObj, selector, clsName);
      if (!target) return null;
      setter(target.canvas);
      const { canvas, width, height, dpr } = target;
      const cam = viewObj.camera;
      if (typeof cam.updateMatrixWorld === 'function') cam.updateMatrixWorld();
      const viewMat = cam.matrixWorldInverse && cam.matrixWorldInverse.elements;
      const projMat = cam.projectionMatrix && cam.projectionMatrix.elements;
      const ctx = canvas.getContext('2d');
      if (!ctx || !viewMat || !projMat) return target.canvas;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      if (showHorizon) {
        const cx = anchor ? anchor.points[0] : 0;
        const cy = anchor ? anchor.points[1] : 0;
        const yaw = anchor ? (anchor.points[5] || 0) : 0;
        const dirX = axisKind === 'side' ? Math.cos(yaw) : -Math.sin(yaw);
        const dirY = axisKind === 'side' ? Math.sin(yaw) : Math.cos(yaw);
        const span = anchor ? Math.max(8, Math.abs(axisKind === 'side' ? anchor.points[6] : anchor.points[7]) * 1.6) : 14;
        const zOff = Number(settings.rangeRingGroundZOffset) || 0;

        const screenPts = [];
        for (let i = 0; i <= 16; i++) {
          const t = -span + (2 * span * i) / 16;
          const wx = cx + dirX * t;
          const wy = cy + dirY * t;
          const wz = M.sampleGroundSurfaceZ(groundSurface, wx, wy, groundZ) + zOff;
          const sc = M.projectWorldToScreen(viewMat, projMat, width, height, wx, wy, wz);
          if (sc) screenPts.push([sc[0], sc[1]]);
        }

        if (screenPts.length >= 2) {
          let gCol = M.parseHexColorRgb(settings.groundPlaneColor);
          const gMode = settings.groundColorMode || (settings.groundCameraZones === false ? 'solid' : 'cam360');
          if (gMode === 'depth' && groundSurface && Array.isArray(groundSurface.plane) && typeof M.groundDepthToRgb01 === 'function') {
            const planeZ = (Number(groundSurface.plane[0]) || 0) * cx + (Number(groundSurface.plane[1]) || 0) * cy + (Number(groundSurface.plane[2]) || 0);
            const dz = M.sampleGroundSurfaceZ(groundSurface, cx, cy, groundZ) - planeZ;
            const [r01, g01, b01] = M.groundDepthToRgb01(dz);
            gCol = { r: Math.round(r01 * 255), g: Math.round(g01 * 255), b: Math.round(b01 * 255) };
          } else if (gMode === 'range' && typeof M.groundRangeToRgb01 === 'function') {
            const [r01, g01, b01] = M.groundRangeToRgb01(Math.hypot(cx, cy));
            gCol = { r: Math.round(r01 * 255), g: Math.round(g01 * 255), b: Math.round(b01 * 255) };
          }
          const gOp = Math.max(0.05, Math.min(0.95, Number(settings.groundPlaneOpacity) || 0.26));
          ctx.beginPath();
          ctx.moveTo(screenPts[0][0], screenPts[0][1]);
          for (let i = 1; i < screenPts.length; i++) ctx.lineTo(screenPts[i][0], screenPts[i][1]);
          for (let i = screenPts.length - 1; i >= 0; i--) ctx.lineTo(screenPts[i][0], screenPts[i][1] + 14);
          ctx.closePath();
          ctx.fillStyle = `rgba(${gCol.r}, ${gCol.g}, ${gCol.b}, ${Math.min(0.55, Math.max(0.04, gOp * 0.55)).toFixed(3)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.moveTo(screenPts[0][0], screenPts[0][1]);
          for (let i = 1; i < screenPts.length; i++) ctx.lineTo(screenPts[i][0], screenPts[i][1]);
          ctx.strokeStyle = `rgba(${gCol.r}, ${gCol.g}, ${gCol.b}, ${Math.min(1.0, Math.max(0.45, gOp + 0.35)).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
      }

      if (showSunkenAnchor) {
        drawSunkenCuboidsOverlay(ctx, viewMat, projMat, width, height, [anchor], groundSurface, groundZ, settings, true);
      }
      ctx.restore();
      return target.canvas;
    };

    const nextSide = drawOrthoGroundHorizon(views.side, '.cvat-canvas3d-sideview', 'cvat3dpro-hud-side', 'side', (c) => { hudCanvasSide = c; });
    if (!nextSide && hudCanvasSide) {
      hudCanvasSide.remove();
      hudCanvasSide = null;
    }
    const nextFront = drawOrthoGroundHorizon(views.front, '.cvat-canvas3d-frontview', 'cvat3dpro-hud-front', 'front', (c) => { hudCanvasFront = c; });
    if (!nextFront && hudCanvasFront) {
      hudCanvasFront.remove();
      hudCanvasFront = null;
    }
  }

  function startOverlay3DHud(store) {
    activeStore = store;
    if (rafId === null) {
      rafId = window.requestAnimationFrame(renderFrame);
    }
  }

  function stopOverlay3DHud() {
    activeStore = null;
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    [hudCanvasPersp, hudCanvasTop, hudCanvasSide, hudCanvasFront].forEach((c) => c && c.remove());
    document.querySelectorAll('.cvat3dpro-hud-canvas').forEach((el) => el.remove());
    hudCanvasPersp = null;
    hudCanvasTop = null;
    hudCanvasSide = null;
    hudCanvasFront = null;
  }

  window.__CVAT3DPRO_HUD__ = {
    startOverlay3DHud,
    stopOverlay3DHud,
    drawSpawnLandingAssist,
    drawCameraFovRaysOn3D,
  };
})();
