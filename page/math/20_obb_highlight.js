  // ---- OBB Point Cloud Highlight Math (matches pointHighlight.ts) ----

  function normalizeBaseColors(rawColors) {
    const out = new Float32Array(rawColors.length);
    let maxVal = 0;
    for (let i = 0; i < rawColors.length; i++) {
      const v = Number.isFinite(rawColors[i]) ? rawColors[i] : 0;
      if (v > maxVal) maxVal = v;
    }
    const scale = maxVal > 1.001 ? 1.0 / 255.0 : 1.0;
    for (let i = 0; i < rawColors.length; i++) {
      const v = Number.isFinite(rawColors[i]) ? rawColors[i] * scale : 1.0;
      out[i] = Math.min(1.0, Math.max(0.0, v));
    }
    return out;
  }

  function hexToRgb01(hex) {
    const clean = String(hex || '#00ff88').replace('#', '').trim();
    if (clean.length === 3) {
      return [
        parseInt(clean[0] + clean[0], 16) / 255,
        parseInt(clean[1] + clean[1], 16) / 255,
        parseInt(clean[2] + clean[2], 16) / 255,
      ];
    }
    if (clean.length === 6) {
      const r = parseInt(clean.slice(0, 2), 16) / 255;
      const g = parseInt(clean.slice(2, 4), 16) / 255;
      const b = parseInt(clean.slice(4, 6), 16) / 255;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    }
    return [0.0, 1.0, 0.533];
  }

  function rgbToHsl(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) * 0.5;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [h / 6, s, l];
  }

  function hue2rgb(p, q, t) {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  }

  function hslToRgb(h, s, l) {
    if (s === 0) return [l, l, l];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    return [hue2rgb(p, q, h + 1 / 3), hue2rgb(p, q, h), hue2rgb(p, q, h - 1 / 3)];
  }

  function boostHighlightColor(hexColor, selected, brightness = 1.0) {
    const bri = Math.max(0.4, Math.min(2.2, Number(brightness) || 1.0));
    const [r0, g0, b0] = hexToRgb01(hexColor);
    const [h, s, l] = rgbToHsl(r0, g0, b0);
    if (selected) {
      let [r, g, b] = hslToRgb(h, Math.max(s, 0.88), Math.max(l, 0.62));
      const mix = Math.min(0.75, 0.30 + 0.20 * bri);
      const gain = Math.max(0.78, Math.min(1.0, 0.72 + 0.14 * bri));
      r = (r + (1.0 - r) * mix) * gain;
      g = (g + (0.99 - g) * mix) * gain;
      b = (b + (0.86 - b) * mix) * gain;
      return [Math.min(1.0, r), Math.min(1.0, g), Math.min(1.0, b)];
    }
    let [r, g, b] = hslToRgb(h, Math.max(s, 0.82), Math.min(0.58, Math.max(l, 0.48)));
    const scale = Math.min(0.88, 0.38 + 0.22 * bri);
    r = (r + (1.0 - r) * 0.15) * scale;
    g = (g + (1.0 - g) * 0.15) * scale;
    b = (b + (1.0 - b) * 0.15) * scale;
    return [Math.min(1.0, r), Math.min(1.0, g), Math.min(1.0, b)];
  }

  function eulerXYZMatrix(rx, ry, rz) {
    const cx = Math.cos(rx);
    const sx = Math.sin(rx);
    const cy = Math.cos(ry);
    const sy = Math.sin(ry);
    const cz = Math.cos(rz);
    const sz = Math.sin(rz);

    const ae = cx * cz;
    const af = cx * sz;
    const be = sx * cz;
    const bf = sx * sz;

    return [
      [cy * cz, -cy * sz, sy],
      [af + be * sy, ae - bf * sy, -sx * cy],
      [bf - ae * sy, be + af * sy, cx * cy],
    ];
  }

  function computeCuboidPointHighlights(positions, baseColors, outBaseColors, cuboids, brightness = 1.0) {
    if (!cuboids || cuboids.length === 0) {
      if (outBaseColors && baseColors) {
        outBaseColors.set(baseColors);
      } else if (outBaseColors) {
        outBaseColors.fill(1.0);
      }
      return {
        insidePositions: new Float32Array(0),
        insideColors: new Float32Array(0),
        selectedPositions: new Float32Array(0),
        selectedColors: new Float32Array(0),
      };
    }

    const ordered = [...cuboids].sort((a, b) => Number(Boolean(a.selected)) - Number(Boolean(b.selected)));
    const prepared = ordered.map((cb) => {
      const R = eulerXYZMatrix(cb.rx || 0, cb.ry || 0, cb.rz || 0);
      const hx = Math.abs(cb.sx) * 0.5 + 1e-4;
      const hy = Math.abs(cb.sy) * 0.5 + 1e-4;
      const hz = Math.abs(cb.sz) * 0.5 + 1e-4;
      const r00 = R[0][0]; const r01 = R[1][0]; const r02 = R[2][0];
      const r10 = R[0][1]; const r11 = R[1][1]; const r12 = R[2][1];
      const r20 = R[0][2]; const r21 = R[1][2]; const r22 = R[2][2];
      return {
        cx: cb.cx,
        cy: cb.cy,
        cz: cb.cz,
        r00, r01, r02,
        r10, r11, r12,
        r20, r21, r22,
        hx, hy, hz,
        ax: Math.abs(R[0][0]) * hx + Math.abs(R[0][1]) * hy + Math.abs(R[0][2]) * hz,
        ay: Math.abs(R[1][0]) * hx + Math.abs(R[1][1]) * hy + Math.abs(R[1][2]) * hz,
        az: Math.abs(R[2][0]) * hx + Math.abs(R[2][1]) * hy + Math.abs(R[2][2]) * hz,
        selected: Boolean(cb.selected),
        rgb: boostHighlightColor(cb.color, Boolean(cb.selected), brightness),
      };
    });

    const insidePositions = [];
    const insideColors = [];
    const selectedPositions = [];
    const selectedColors = [];
    const numPoints = Math.floor(positions.length / 3);
    const numCuboids = prepared.length;

    for (let i = 0; i < numPoints; i++) {
      const i3 = i * 3;
      const px = positions[i3];
      const py = positions[i3 + 1];
      const pz = positions[i3 + 2];

      let matched = null;
      for (let cIdx = numCuboids - 1; cIdx >= 0; cIdx--) {
        const cb = prepared[cIdx];
        const dx = px - cb.cx;
        if (Math.abs(dx) > cb.ax) continue;
        const dy = py - cb.cy;
        if (Math.abs(dy) > cb.ay) continue;
        const dz = pz - cb.cz;
        if (Math.abs(dz) > cb.az) continue;

        const lx = cb.r00 * dx + cb.r01 * dy + cb.r02 * dz;
        if (Math.abs(lx) > cb.hx) continue;
        const ly = cb.r10 * dx + cb.r11 * dy + cb.r12 * dz;
        if (Math.abs(ly) > cb.hy) continue;
        const lz = cb.r20 * dx + cb.r21 * dy + cb.r22 * dz;
        if (Math.abs(lz) > cb.hz) continue;

        matched = cb;
        break;
      }

      if (matched === null) {
        outBaseColors[i3] = baseColors ? baseColors[i3] : 1.0;
        outBaseColors[i3 + 1] = baseColors ? baseColors[i3 + 1] : 1.0;
        outBaseColors[i3 + 2] = baseColors ? baseColors[i3 + 2] : 1.0;
      } else {
        const [r, g, b] = matched.rgb;
        outBaseColors[i3] = r;
        outBaseColors[i3 + 1] = g;
        outBaseColors[i3 + 2] = b;
        if (matched.selected) {
          selectedPositions.push(px, py, pz);
          selectedColors.push(r, g, b);
        } else {
          insidePositions.push(px, py, pz);
          insideColors.push(r, g, b);
        }
      }
    }

    return {
      insidePositions: new Float32Array(insidePositions),
      insideColors: new Float32Array(insideColors),
      selectedPositions: new Float32Array(selectedPositions),
      selectedColors: new Float32Array(selectedColors),
    };
  }

  function computePointBrightnessTiers(baseBrightness, highlightBoxPoints = true) {
    const bri = Math.max(0.4, Math.min(2.2, Number(baseBrightness) || 1.0));
    if (!highlightBoxPoints) {
      return {
        outside: Number(bri.toFixed(4)),
        inside: Number(bri.toFixed(4)),
        selected: Number(bri.toFixed(4)),
        baseLift: bri > 1.0 ? Number(((bri - 1.0) * 0.08).toFixed(4)) : 0,
      };
    }
    return {
      outside: Number((bri * 0.78).toFixed(4)),
      inside: Number(Math.min(2.4, bri * 1.32 + 0.12).toFixed(4)),
      selected: Number(Math.min(3.0, bri * 1.72 + 0.24).toFixed(4)),
      baseLift: 0,
    };
  }

  function computeSinglePassPointHighlights(positions, baseColors, outBaseColors, outBoost, cuboids) {
    const numPoints = Math.floor((positions ? positions.length : 0) / 3);
    if (!cuboids || cuboids.length === 0) {
      if (outBaseColors && baseColors) outBaseColors.set(baseColors);
      else if (outBaseColors) outBaseColors.fill(1.0);
      if (outBoost) outBoost.fill(0);
      return { insideCount: 0, selectedCount: 0 };
    }

    const ordered = [...cuboids].sort((a, b) => Number(Boolean(a.selected)) - Number(Boolean(b.selected)));
    const prepared = ordered.map((cb) => {
      const R = eulerXYZMatrix(cb.rx || 0, cb.ry || 0, cb.rz || 0);
      const hx = Math.abs(cb.sx) * 0.5 + 1e-4;
      const hy = Math.abs(cb.sy) * 0.5 + 1e-4;
      const hz = Math.abs(cb.sz) * 0.5 + 1e-4;
      return {
        cx: cb.cx,
        cy: cb.cy,
        cz: cb.cz,
        r00: R[0][0], r01: R[1][0], r02: R[2][0],
        r10: R[0][1], r11: R[1][1], r12: R[2][1],
        r20: R[0][2], r21: R[1][2], r22: R[2][2],
        hx, hy, hz,
        ax: Math.abs(R[0][0]) * hx + Math.abs(R[0][1]) * hy + Math.abs(R[0][2]) * hz,
        ay: Math.abs(R[1][0]) * hx + Math.abs(R[1][1]) * hy + Math.abs(R[1][2]) * hz,
        az: Math.abs(R[2][0]) * hx + Math.abs(R[2][1]) * hy + Math.abs(R[2][2]) * hz,
        selected: Boolean(cb.selected),
        rgb: boostHighlightColor(cb.color, Boolean(cb.selected), 1.35),
      };
    });

    const numCuboids = prepared.length;
    let insideCount = 0;
    let selectedCount = 0;

    for (let i = 0; i < numPoints; i++) {
      const i3 = i * 3;
      const px = positions[i3];
      const py = positions[i3 + 1];
      const pz = positions[i3 + 2];

      let matched = null;
      for (let cIdx = numCuboids - 1; cIdx >= 0; cIdx--) {
        const cb = prepared[cIdx];
        const dx = px - cb.cx;
        if (Math.abs(dx) > cb.ax) continue;
        const dy = py - cb.cy;
        if (Math.abs(dy) > cb.ay) continue;
        const dz = pz - cb.cz;
        if (Math.abs(dz) > cb.az) continue;

        const lx = cb.r00 * dx + cb.r01 * dy + cb.r02 * dz;
        if (Math.abs(lx) > cb.hx) continue;
        const ly = cb.r10 * dx + cb.r11 * dy + cb.r12 * dz;
        if (Math.abs(ly) > cb.hy) continue;
        const lz = cb.r20 * dx + cb.r21 * dy + cb.r22 * dz;
        if (Math.abs(lz) > cb.hz) continue;

        matched = cb;
        break;
      }

      if (matched === null) {
        if (outBaseColors) {
          outBaseColors[i3] = baseColors ? baseColors[i3] : 1.0;
          outBaseColors[i3 + 1] = baseColors ? baseColors[i3 + 1] : 1.0;
          outBaseColors[i3 + 2] = baseColors ? baseColors[i3 + 2] : 1.0;
        }
        if (outBoost) outBoost[i] = 0.0;
      } else {
        const [r, g, b] = matched.rgb;
        if (outBaseColors) {
          outBaseColors[i3] = r;
          outBaseColors[i3 + 1] = g;
          outBaseColors[i3 + 2] = b;
        }
        if (matched.selected) {
          if (outBoost) outBoost[i] = 2.0;
          selectedCount++;
        } else {
          if (outBoost) outBoost[i] = 1.0;
          insideCount++;
        }
      }
    }

    return { insideCount, selectedCount };
  }

