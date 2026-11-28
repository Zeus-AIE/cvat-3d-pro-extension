  function computePriorSizedBox(cuboidPoints, labelName, options = {}) {
    const key = resolveClassKey(labelName);
    if (!key || !CLASS_SIZE_PRIORS[key] || !cuboidPoints || cuboidPoints.length < 9) {
      return { changed: false, classKey: key, points: cuboidPoints };
    }
    const [pL, pW, pH] = CLASS_SIZE_PRIORS[key];
    const next = [...cuboidPoints];
    next[6] = pL;
    next[7] = pW;
    next[8] = pH;
    const finalPts = options.snapGround && Number.isFinite(options.groundZ)
      ? computeGroundSnappedPoints(next, options.groundZ)
      : next;
    return { changed: true, classKey: key, points: finalPts };
  }

  function getBevFootprintPoly(pts) {
    const [cx, cy, , rx, ry, rz, l, w] = pts;
    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const hl = Math.abs(l) * 0.5;
    const hw = Math.abs(w) * 0.5;
    return [
      [cx - R[0][0] * hl - R[0][1] * hw, cy - R[1][0] * hl - R[1][1] * hw],
      [cx + R[0][0] * hl - R[0][1] * hw, cy + R[1][0] * hl - R[1][1] * hw],
      [cx + R[0][0] * hl + R[0][1] * hw, cy + R[1][0] * hl + R[1][1] * hw],
      [cx - R[0][0] * hl + R[0][1] * hw, cy - R[1][0] * hl + R[1][1] * hw],
    ];
  }

  function polyArea(poly) {
    if (!poly || poly.length < 3) return 0;
    let sum = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      sum += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(sum) * 0.5;
  }

  function bevRotatedOverlap(ptsA, ptsB) {
    if (!ptsA || !ptsB || ptsA.length < 9 || ptsB.length < 9) return { iou: 0, contain: 0 };
    const dist = Math.hypot((ptsA[0] || 0) - (ptsB[0] || 0), (ptsA[1] || 0) - (ptsB[1] || 0));
    const maxReach = (Math.hypot(ptsA[6], ptsA[7]) + Math.hypot(ptsB[6], ptsB[7])) * 0.5;
    if (dist > maxReach) return { iou: 0, contain: 0 };

    const ensureCCW = (p) => {
      let s = 0;
      for (let i = 0; i < p.length; i++) {
        const a = p[i];
        const b = p[(i + 1) % p.length];
        s += a[0] * b[1] - b[0] * a[1];
      }
      return s < 0 ? p.slice().reverse() : p;
    };

    let subject = ensureCCW(getBevFootprintPoly(ptsA));
    const clip = ensureCCW(getBevFootprintPoly(ptsB));
    const areaA = polyArea(subject);
    const areaB = polyArea(clip);
    if (areaA <= 1e-6 || areaB <= 1e-6) return { iou: 0, contain: 0 };

    for (let i = 0; i < clip.length; i++) {
      const cp1 = clip[i];
      const cp2 = clip[(i + 1) % clip.length];
      const inside = (pt) => (cp2[0] - cp1[0]) * (pt[1] - cp1[1]) - (cp2[1] - cp1[1]) * (pt[0] - cp1[0]) >= -1e-9;
      const intersect = (s, e) => {
        const dc = [cp1[0] - cp2[0], cp1[1] - cp2[1]];
        const dp = [s[0] - e[0], s[1] - e[1]];
        const n1 = cp1[0] * cp2[1] - cp1[1] * cp2[0];
        const n2 = s[0] * e[1] - s[1] * e[0];
        const den = dc[0] * dp[1] - dc[1] * dp[0];
        if (Math.abs(den) < 1e-12) return e;
        return [(n1 * dp[0] - n2 * dc[0]) / den, (n1 * dp[1] - n2 * dc[1]) / den];
      };
      const input = subject;
      subject = [];
      if (!input.length) break;
      let sPt = input[input.length - 1];
      for (const ePt of input) {
        if (inside(ePt)) {
          if (!inside(sPt)) subject.push(intersect(sPt, ePt));
          subject.push(ePt);
        } else if (inside(sPt)) {
          subject.push(intersect(sPt, ePt));
        }
        sPt = ePt;
      }
    }

    const inter = polyArea(subject);
    const union = areaA + areaB - inter;
    const minArea = Math.min(areaA, areaB);
    return {
      iou: union > 1e-6 ? inter / union : 0,
      contain: minArea > 1e-6 ? inter / minArea : 0,
    };
  }

  function bevRotatedIoU(ptsA, ptsB) {
    return bevRotatedOverlap(ptsA, ptsB).iou;
  }

  function scanFrameQualityIssues(cuboids, positions, fallbackGroundZ = -1.73, warnOutM = 50, opts = {}) {
    const issues = [];
    const list = (cuboids || []).filter((c) => c && c.points && c.points.length >= 9);
    const warnDist = Number(warnOutM) > 0 ? Number(warnOutM) : 50;
    const zOff = Number(opts && opts.groundZOffset) || 0;
    const surf = positions && positions.length >= 60 ? getCachedGroundSurface(positions) : null;

    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const p = c.points;
      const dist = Math.hypot(p[0] || 0, p[1] || 0);
      const bottomZ = (p[2] || 0) - Math.abs(p[8] || 0) * 0.5;
      const pen = computeCuboidGroundPenetration(p, surf, fallbackGroundZ, zOff, 0.03);
      const surfInfo = computeCuboidSurfaceGroundZ(p, surf, fallbackGroundZ, zOff, { avoidSink: false });
      const localGz = surfInfo.centerGz;

      if (warnDist > 0 && dist > warnDist) {
        issues.push({
          clientID: c.clientID,
          label: c.label || 'Object',
          tag: `OUT>${warnDist}m`,
          severity: 3,
          detail: `Cách ego ${dist.toFixed(1)}m`,
        });
      }

      if (positions && positions.length >= 3) {
        const insideNonGround = collectBoxLocalPoints(positions, p, 0.0, 0.0, localGz + 0.14);
        if ((dist <= warnDist && insideNonGround.length < 3) || (dist > warnDist && insideNonGround.length === 0)) {
          issues.push({
            clientID: c.clientID,
            label: c.label || 'Object',
            tag: 'EMPTY',
            severity: 4,
            detail: `Chỉ ${insideNonGround.length} điểm LiDAR`,
          });
        }
      }

      const zErr = bottomZ - localGz;
      if (pen.isSunken && pen.maxSunkM >= 0.08) {
        issues.push({
          clientID: c.clientID,
          label: c.label || 'Object',
          tag: 'SUNK',
          severity: 2,
          detail: `Lún đất -${Math.round(pen.maxSunkM * 100)}cm`,
        });
      } else if (zErr > 0.22) {
        issues.push({
          clientID: c.clientID,
          label: c.label || 'Object',
          tag: 'FLOAT',
          severity: 2,
          detail: `Bay cao +${zErr.toFixed(2)}m`,
        });
      }

      const cKey = resolveClassKey(c.label);
      if (cKey && CLASS_SIZE_BOUNDS[cKey]) {
        const b = CLASS_SIZE_BOUNDS[cKey];
        const l = Math.abs(p[6]);
        const w = Math.abs(p[7]);
        const h = Math.abs(p[8]);
        if (l < b.minL || l > b.maxL || w < b.minW || w > b.maxW || h < b.minH || h > b.maxH) {
          issues.push({
            clientID: c.clientID,
            label: c.label || 'Object',
            tag: 'SIZE?',
            severity: 2,
            detail: `${l.toFixed(2)}×${w.toFixed(2)}×${h.toFixed(2)}m bất thường`,
          });
        }
      }

      for (let j = i + 1; j < list.length; j++) {
        const o = list[j];
        const zOverlap =
          Math.abs((p[2] || 0) - (o.points[2] || 0)) < (Math.abs(p[8]) + Math.abs(o.points[8])) * 0.45;
        if (!zOverlap) continue;
        const { iou, contain } = bevRotatedOverlap(p, o.points);
        if (iou > 0.25 || contain > 0.45) {
          issues.push({
            clientID: c.clientID,
            label: c.label || 'Object',
            tag: 'OVERLAP',
            severity: 3,
            detail: `Chồng #${o.clientID} (IoU ${(Math.max(iou, contain) * 100).toFixed(0)}%)`,
          });
        }
      }
    }

    issues.sort((a, b) => b.severity - a.severity || (a.clientID ?? 0) - (b.clientID ?? 0));
    return issues;
  }

  function computeTrackSizeSyncedPoints(origPoints, targetDims, opts = {}) {
    if (!Array.isArray(origPoints) || origPoints.length < 9 || !Array.isArray(targetDims) || targetDims.length < 3) {
      return { points: origPoints ? [...origPoints] : [], changed: false };
    }
    const tL = Math.abs(Number(targetDims[0]));
    const tW = Math.abs(Number(targetDims[1]));
    const tH = Math.abs(Number(targetDims[2]));
    if (!Number.isFinite(tL) || !Number.isFinite(tW) || !Number.isFinite(tH) || tL <= 0.05 || tW <= 0.05 || tH <= 0.05) {
      return { points: [...origPoints], changed: false };
    }
    const eps = Number.isFinite(Number(opts.epsilon)) ? Number(opts.epsilon) : 1e-4;
    const oldL = Math.abs(Number(origPoints[6]) || 0);
    const oldW = Math.abs(Number(origPoints[7]) || 0);
    const oldH = Math.abs(Number(origPoints[8]) || 0);
    if (Math.abs(oldL - tL) <= eps && Math.abs(oldW - tW) <= eps && Math.abs(oldH - tH) <= eps) {
      return { points: [...origPoints], changed: false };
    }
    const next = [...origPoints];
    next[6] = tL;
    next[7] = tW;
    next[8] = tH;
    if (opts.preserveBottom !== false) {
      next[2] = (Number(origPoints[2]) || 0) + (tH - oldH) * 0.5;
    }
    return { points: next, changed: true };
  }

  function parseTrackSyncInput(rawText) {
    const txt = String(rawText || '').trim();
    if (!txt) return null;
    const nums = txt.replace(/^#/, '').match(/\d+(?:[.,]\d+)?/g);
    if (!nums || !nums.length) return null;
    const clientID = Number(nums[0].replace(',', '.'));
    if (!Number.isInteger(clientID) || clientID < 0) return null;
    if (nums.length >= 4) {
      const dims = nums.slice(1, 4).map((s) => Number(s.replace(',', '.')));
      if (dims.every((v) => Number.isFinite(v) && v > 0.05 && v <= 50)) {
        return { clientID, customDims: dims };
      }
      return null;
    }
    if (nums.length === 1) {
      return { clientID, customDims: null };
    }
    return null;
  }

  function classifyHostAppearanceLabels(labelTexts) {
    const joined = (labelTexts || []).map((t) => String(t || '').trim()).filter(Boolean);
    return {
      hasSelectedOnly: joined.some((t) => /project selected cuboid/i.test(t)),
      hasDistance: joined.some((t) => /show distance to ego/i.test(t)),
      hasRangeRings: joined.some((t) => /show range rings/i.test(t)),
      hasKeyboardNudge: joined.some((t) => /keyboard move\s*\/\s*rotate/i.test(t)),
    };
  }

