  function fitWeightedGroundPlane(cells, initPlane, iters = 3, maxSlope = 0.08) {
    let pA = initPlane[0];
    let pB = initPlane[1];
    let pC = initPlane[2];
    if (!cells || cells.length < 6) return [pA, pB, pC];
    for (let it = 0; it < iters; it++) {
      let sw = 0;
      let swx = 0;
      let swy = 0;
      let swz = 0;
      for (let i = 0; i < cells.length; i++) {
        const [cx, cy, rz, baseW] = cells[i];
        let w = baseW;
        if (it > 0) {
          const err = rz - (pA * cx + pB * cy + pC);
          if (err > 0.12) w *= 0.015;
          else if (err > 0.06) w *= 0.25;
          else if (err < -0.22) w *= 0.05;
          else if (err < -0.08) w *= 0.4;
        }
        sw += w;
        swx += w * cx;
        swy += w * cy;
        swz += w * rz;
      }
      if (sw < 3) break;
      const mx = swx / sw;
      const my = swy / sw;
      const mz = swz / sw;
      let sxx = 6.0;
      let syy = 6.0;
      let sxy = 0;
      let sxz = 0;
      let syz = 0;
      for (let i = 0; i < cells.length; i++) {
        const [cx, cy, rz, baseW] = cells[i];
        let w = baseW;
        if (it > 0) {
          const err = rz - (pA * cx + pB * cy + pC);
          if (err > 0.12) w *= 0.015;
          else if (err > 0.06) w *= 0.25;
          else if (err < -0.22) w *= 0.05;
          else if (err < -0.08) w *= 0.4;
        }
        const dx = cx - mx;
        const dy = cy - my;
        const dz = rz - mz;
        sxx += w * dx * dx;
        syy += w * dy * dy;
        sxy += w * dx * dy;
        sxz += w * dx * dz;
        syz += w * dy * dz;
      }
      const det = sxx * syy - sxy * sxy;
      if (Math.abs(det) > 1e-6) {
        pA = Math.max(-maxSlope, Math.min(maxSlope, (sxz * syy - syz * sxy) / det));
        pB = Math.max(-maxSlope, Math.min(maxSlope, (sxx * syz - sxy * sxz) / det));
        pC = mz - pA * mx - pB * my;
      }
    }
    return [pA, pB, pC];
  }

  function buildGroundSurfaceModel(positions, opts = {}) {
    if (!positions || positions.length < 60) {
      return { ok: false };
    }
    const cellSize = Math.max(0.75, Math.min(4.0, Number(opts.cellSize) || 1.0));
    const maxRadius = Math.max(20, Math.min(90, Number(opts.maxRadius) || 63));
    const maxRadius2 = maxRadius * maxRadius;
    const count = Math.floor(positions.length / 3);
    const sampleStep = Math.max(1, Math.floor(count / 6000));

    const nearPtsZ = [];
    const allPtsZ = [];

    for (let i = 0; i < count; i += sampleStep) {
      const i3 = i * 3;
      const x = positions[i3];
      const y = positions[i3 + 1];
      const z = positions[i3 + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const r2 = x * x + y * y;
      if (r2 > maxRadius2) continue;
      if (r2 >= 6.76) allPtsZ.push(z);
      if (r2 >= 7.84 && r2 <= 324) nearPtsZ.push(z);
    }
    if (!allPtsZ.length && !nearPtsZ.length) return { ok: false };

    const minX = -maxRadius;
    const maxX = maxRadius;
    const minY = -maxRadius;
    const maxY = maxRadius;
    const cols = Math.max(4, Math.min(131, Math.round((maxX - minX) / cellSize) + 1));
    const rows = Math.max(4, Math.min(131, Math.round((maxY - minY) / cellSize) + 1));
    const numCells = cols * rows;

    // Pass 1: Find outlier-proof lowest point Z and max Z per cell (exclude ego roof r < 2.6m)
    const K = 6;
    const cellMins = new Float32Array(numCells * K);
    cellMins.fill(Infinity);
    const cellCounts = new Uint8Array(numCells);
    const cellMax = new Float32Array(numCells);
    cellMax.fill(-Infinity);

    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const x = positions[i3];
      const y = positions[i3 + 1];
      const z = positions[i3 + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const r2 = x * x + y * y;
      if (r2 < 6.76 || r2 > maxRadius2) continue;
      const gx = Math.floor((x - minX) / cellSize);
      const gy = Math.floor((y - minY) / cellSize);
      if (gx < 0 || gx >= cols || gy < 0 || gy >= rows) continue;
      const idx = gy * cols + gx;
      if (z > cellMax[idx]) cellMax[idx] = z;
      const base = idx * K;
      const curCnt = cellCounts[idx];
      if (curCnt < K) {
        let pos = curCnt;
        while (pos > 0 && cellMins[base + pos - 1] > z) {
          cellMins[base + pos] = cellMins[base + pos - 1];
          pos--;
        }
        cellMins[base + pos] = z;
        cellCounts[idx] = curCnt + 1;
      } else if (z < cellMins[base + K - 1]) {
        let pos = K - 1;
        while (pos > 0 && cellMins[base + pos - 1] > z) {
          cellMins[base + pos] = cellMins[base + pos - 1];
          pos--;
        }
        cellMins[base + pos] = z;
      }
    }

    const cellLow = new Float32Array(numCells);
    cellLow.fill(Infinity);
    const openLowNearZs = [];
    const anyLowNearZs = [];
    const anyLowAllZs = [];
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        const cnt = cellCounts[idx];
        if (cnt === 0) continue;
        const base = idx * K;
        const startSlot = (cnt >= 3 && (cellMins[base + 1] - cellMins[base]) > 0.12) ? 1 : 0;
        const lowV = cellMins[base + startSlot];
        cellLow[idx] = lowV;
        anyLowAllZs.push(lowV);
        const cx = minX + (gx + 0.5) * cellSize;
        const r2 = cx * cx + cy * cy;
        if (r2 >= 7.84 && r2 <= 324) {
          anyLowNearZs.push(lowV);
          if (cellMax[idx] - lowV <= 0.24) {
            openLowNearZs.push(lowV);
          }
        }
      }
    }

    const pickModeRoadSeed = (arr, fallbackZ) => {
      if (!arr || !arr.length) return fallbackZ;
      const sorted = arr.slice().sort((a, b) => a - b);
      if (sorted.length < 12) {
        const p10 = quantileSorted(sorted, 0.10);
        const band = sorted.filter((z) => z >= p10 - 0.08 && z <= p10 + 0.16);
        return band.length ? quantileSorted(band, 0.50) : p10;
      }
      const loCap = quantileSorted(sorted, 0.65);
      const binW = 0.08;
      let bestCount = -1;
      let bestStart = sorted[0];
      for (let i = 0; i < sorted.length; i++) {
        const v0 = sorted[i];
        if (v0 > loCap + 0.05) break;
        let c = 1;
        for (let j = i + 1; j < sorted.length && sorted[j] <= v0 + binW; j++) c++;
        if (c > bestCount) {
          bestCount = c;
          bestStart = v0;
        }
      }
      const modeBand = sorted.filter((z) => z >= bestStart - 0.02 && z <= bestStart + binW + 0.02);
      return modeBand.length ? quantileSorted(modeBand, 0.50) : quantileSorted(sorted, 0.25);
    };

    let seedZ = -1.73;
    if (openLowNearZs.length >= 6) {
      seedZ = pickModeRoadSeed(openLowNearZs, -1.73);
    } else if (anyLowNearZs.length >= 6) {
      seedZ = pickModeRoadSeed(anyLowNearZs, -1.73);
    } else if (nearPtsZ.length >= 20) {
      nearPtsZ.sort((a, b) => a - b);
      seedZ = quantileSorted(nearPtsZ, 0.08);
    } else if (anyLowAllZs.length) {
      seedZ = pickModeRoadSeed(anyLowAllZs, -1.73);
    }

    const roughCells = [];
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        const lowV = cellLow[idx];
        if (!(lowV < Infinity)) continue;
        const cx = minX + (gx + 0.5) * cellSize;
        const r2 = cx * cx + cy * cy;
        if (r2 <= 484 && cellMax[idx] - lowV <= 0.24 && lowV >= seedZ - 0.25 && lowV <= seedZ + 0.22) {
          roughCells.push([cx, cy, lowV, 1.0 / (1.0 + 0.03 * Math.sqrt(r2))]);
        }
      }
    }
    const roughPlane = fitWeightedGroundPlane(roughCells, [0, 0, seedZ], 3, 0.06);

    // Pass 2: Dual-band per cell (lowest cluster vs actual road-arc band near roughPlane) + vertical occupancy
    const bandSum = new Float64Array(numCells);
    const bandCnt = new Uint16Array(numCells);
    const arcSum = new Float64Array(numCells);
    const arcCnt = new Uint16Array(numCells);
    const arcMinX = new Float32Array(numCells); arcMinX.fill(Infinity);
    const arcMaxX = new Float32Array(numCells); arcMaxX.fill(-Infinity);
    const arcMinY = new Float32Array(numCells); arcMinY.fill(Infinity);
    const arcMaxY = new Float32Array(numCells); arcMaxY.fill(-Infinity);
    const objCnt = new Uint16Array(numCells);
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const x = positions[i3];
      const y = positions[i3 + 1];
      const z = positions[i3 + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const r2 = x * x + y * y;
      if (r2 < 6.76 || r2 > maxRadius2) continue;
      const gx = Math.floor((x - minX) / cellSize);
      const gy = Math.floor((y - minY) / cellSize);
      if (gx < 0 || gx >= cols || gy < 0 || gy >= rows) continue;
      const idx = gy * cols + gx;
      const lowRef = cellLow[idx];
      if (lowRef < Infinity) {
        const relZ = z - lowRef;
        if (relZ >= 0 && relZ <= 0.08) {
          bandSum[idx] += z;
          bandCnt[idx]++;
        } else if (relZ >= 0.16 && relZ <= 2.40) {
          if (objCnt[idx] < 65535) objCnt[idx]++;
        }
        const roughZ = roughPlane[0] * x + roughPlane[1] * y + roughPlane[2];
        if (Math.abs(z - roughZ) <= 0.11) {
          arcSum[idx] += z;
          arcCnt[idx]++;
          if (x < arcMinX[idx]) arcMinX[idx] = x;
          if (x > arcMaxX[idx]) arcMaxX[idx] = x;
          if (y < arcMinY[idx]) arcMinY[idx] = y;
          if (y > arcMaxY[idx]) arcMaxY[idx] = y;
        }
      }
    }

    const rawZ = new Float32Array(numCells);
    const hasCell = new Uint8Array(numCells);
    const nearOpenCellZs = [];
    const nearCellZs = [];
    const allCellZs = [];
    let validCount = 0;

    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        const lowRef = cellLow[idx];
        if (!(lowRef < Infinity)) continue;
        let zVal = bandCnt[idx] > 0 ? (bandSum[idx] / bandCnt[idx]) : lowRef;
        if (arcCnt[idx] >= 2 && bandCnt[idx] > 0) {
          const arcMean = arcSum[idx] / arcCnt[idx];
          const arcSpan = Math.hypot(arcMaxX[idx] - arcMinX[idx], arcMaxY[idx] - arcMinY[idx]);
          if (zVal < arcMean - 0.04 && (arcSpan >= 0.16 || arcCnt[idx] >= bandCnt[idx])) {
            zVal = arcMean;
          }
        }
        rawZ[idx] = zVal;
        hasCell[idx] = 1;
        validCount++;
        allCellZs.push(zVal);
        const cx = minX + (gx + 0.5) * cellSize;
        const r2 = cx * cx + cy * cy;
        if (r2 >= 7.84 && r2 <= 324) {
          nearCellZs.push(zVal);
          if (objCnt[idx] === 0 && (cellMax[idx] - lowRef) <= 0.22) nearOpenCellZs.push(zVal);
        }
      }
    }
    if (validCount < 3) return { ok: false };

    // Refined near-ego road seed Z from mode-dominant open-road ring arcs
    if (nearOpenCellZs.length >= 6) {
      seedZ = pickModeRoadSeed(nearOpenCellZs, seedZ);
    } else if (nearCellZs.length >= 6) {
      seedZ = pickModeRoadSeed(nearCellZs, seedZ);
    }

    // Stage 1: Initial near-road tilted plane FIRST, then tight open-road BFS seeds
    const nearRoadCells = [];
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        if (!hasCell[idx]) continue;
        const cx = minX + (gx + 0.5) * cellSize;
        const r2 = cx * cx + cy * cy;
        const roughZ = roughPlane[0] * cx + roughPlane[1] * cy + roughPlane[2];
        if (r2 <= 484 && objCnt[idx] === 0 && (cellMax[idx] - cellLow[idx]) <= 0.22 && rawZ[idx] >= roughZ - 0.24 && rawZ[idx] <= roughZ + 0.14) {
          nearRoadCells.push([cx, cy, rawZ[idx], 1.0 / (1.0 + 0.03 * Math.sqrt(r2))]);
        }
      }
    }
    if (nearRoadCells.length < 10) {
      for (let gy = 0; gy < rows; gy++) {
        const cy = minY + (gy + 0.5) * cellSize;
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (!hasCell[idx]) continue;
          const cx = minX + (gx + 0.5) * cellSize;
          const r2 = cx * cx + cy * cy;
          if (r2 <= 484 && rawZ[idx] >= seedZ - 0.30 && rawZ[idx] <= seedZ + 0.25) {
            nearRoadCells.push([cx, cy, rawZ[idx], 1.0 / (1.0 + 0.03 * Math.sqrt(r2))]);
          }
        }
      }
    }

    let plane = fitWeightedGroundPlane(nearRoadCells, [0, 0, seedZ], 3, 0.06);
    const ground = new Uint8Array(numCells);
    const queue = [];
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        if (!hasCell[idx]) continue;
        const cx = minX + (gx + 0.5) * cellSize;
        const r2 = cx * cx + cy * cy;
        if (r2 > 256 || objCnt[idx] > 1) continue;
        const pZ = plane[0] * cx + plane[1] * cy + plane[2];
        const dzP = rawZ[idx] - pZ;
        if (dzP >= -0.10 && dzP <= 0.07) {
          ground[idx] = 1;
          queue.push(idx);
        }
      }
    }

    // Fallback seed for localized/far synthetic test patches that have no open cells within 16m
    if (queue.length === 0) {
      for (let gy = 0; gy < rows; gy++) {
        const cy = minY + (gy + 0.5) * cellSize;
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (!hasCell[idx] || objCnt[idx] > 1) continue;
          const cx = minX + (gx + 0.5) * cellSize;
          const pZ = plane[0] * cx + plane[1] * cy + plane[2];
          if (Math.abs(rawZ[idx] - pZ) <= 0.22) {
            nearRoadCells.push([cx, cy, rawZ[idx], 1.0 / (1.0 + 0.03 * Math.hypot(cx, cy))]);
            ground[idx] = 1;
            queue.push(idx);
          }
        }
      }
    }
    if (queue.length === 0) {
      for (let gy = 0; gy < rows; gy++) {
        const cy = minY + (gy + 0.5) * cellSize;
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (!hasCell[idx]) continue;
          const cx = minX + (gx + 0.5) * cellSize;
          if (Math.abs(rawZ[idx] - seedZ) <= 0.28) {
            nearRoadCells.push([cx, cy, rawZ[idx], 1.0 / (1.0 + 0.03 * Math.hypot(cx, cy))]);
            ground[idx] = 1;
            queue.push(idx);
          }
        }
      }
      if (nearRoadCells.length >= 6) {
        plane = fitWeightedGroundPlane(nearRoadCells, plane, 3, 0.06);
      }
    }

    // Stage 2: Plane-detrended road+camber BFS (never steps OUT of obstacle cells; blocks curb climbs)
    const dirs8 = [
      [-1, 0], [1, 0], [0, -1], [0, 1],
      [-1, -1], [1, -1], [-1, 1], [1, 1],
    ];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      if (objCnt[cur] >= 2) continue;
      const gx = cur % cols;
      const gy = (cur - gx) / cols;
      const curCx = minX + (gx + 0.5) * cellSize;
      const curCy = minY + (gy + 0.5) * cellSize;
      const curRes = rawZ[cur] - (plane[0] * curCx + plane[1] * curCy + plane[2]);
      for (let d = 0; d < 8; d++) {
        const nx = gx + dirs8[d][0];
        const ny = gy + dirs8[d][1];
        if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
        const nIdx = ny * cols + nx;
        if (!hasCell[nIdx] || ground[nIdx]) continue;
        const stepDist = d < 4 ? cellSize : cellSize * 1.414;
        const cx = minX + (nx + 0.5) * cellSize;
        const cy = minY + (ny + 0.5) * cellSize;
        const pZ = plane[0] * cx + plane[1] * cy + plane[2];
        const nRes = rawZ[nIdx] - pZ;
        const dRes = nRes - curRes;
        const hasObj = objCnt[nIdx] >= 2;
        const maxUp = hasObj ? (stepDist * 0.03 + 0.018) : (stepDist * 0.055 + 0.025);
        const maxDn = hasObj ? -(stepDist * 0.045 + 0.025) : -(stepDist * 0.075 + 0.035);
        if (dRes > maxUp || dRes < maxDn) continue;
        const maxAbovePlane = hasObj ? 0.06 : 0.18;
        const maxBelowPlane = hasObj ? 0.12 : 0.65;
        if (nRes <= maxAbovePlane && nRes >= -maxBelowPlane) {
          ground[nIdx] = 1;
          if (!hasObj) queue.push(nIdx);
        }
      }
    }

    // Bridge gaps across parked cars & sparse rings using clean open-road neighbors
    const bridgeR = Math.max(2, Math.min(4, Math.ceil(3.0 / cellSize)));
    for (let pass = 0; pass < 6; pass++) {
      let added = 0;
      for (let gy = 0; gy < rows; gy++) {
        const cy = minY + (gy + 0.5) * cellSize;
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (!hasCell[idx] || ground[idx]) continue;
          const cx = minX + (gx + 0.5) * cellSize;
          const pZ = plane[0] * cx + plane[1] * cy + plane[2];
          const hasObj = objCnt[idx] >= 2;
          if (rawZ[idx] > pZ + (hasObj ? 0.06 : 0.18) || rawZ[idx] < pZ - (hasObj ? 0.15 : 0.65)) continue;
          let sumRes = 0;
          let nbCnt = 0;
          for (let oy = -bridgeR; oy <= bridgeR; oy++) {
            const ny = gy + oy;
            if (ny < 0 || ny >= rows) continue;
            const ncy = minY + (ny + 0.5) * cellSize;
            for (let ox = -bridgeR; ox <= bridgeR; ox++) {
              const nx = gx + ox;
              if (nx < 0 || nx >= cols || (ox === 0 && oy === 0)) continue;
              const nIdx = ny * cols + nx;
              if (ground[nIdx] && objCnt[nIdx] < 2) {
                const ncx = minX + (nx + 0.5) * cellSize;
                sumRes += rawZ[nIdx] - (plane[0] * ncx + plane[1] * ncy + plane[2]);
                nbCnt++;
              }
            }
          }
          if (nbCnt >= 2) {
            const diff = rawZ[idx] - (pZ + sumRes / nbCnt);
            const upLim = hasObj ? 0.032 : 0.055;
            const dnLim = hasObj ? -0.045 : -0.085;
            if (diff <= upLim && diff >= dnLim) {
              ground[idx] = 1;
              added++;
            }
          }
        }
      }
      if (!added) break;
    }

    // Refine global plane purely from confirmed road cells (up-weighting open road)
    const confirmedList = [];
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        if (!ground[idx]) continue;
        const cx = minX + (gx + 0.5) * cellSize;
        const wObj = objCnt[idx] >= 2 ? 0.25 : 1.0;
        confirmedList.push([cx, cy, rawZ[idx], wObj / (1.0 + 0.025 * Math.hypot(cx, cy))]);
      }
    }
    if (confirmedList.length >= 10) {
      plane = fitWeightedGroundPlane(confirmedList, plane, 3, 0.08);
    }

    // Stage 2.3: Recover spatially coherent perimeter open-road patches across medians/obstacles
    const perimCand = new Uint8Array(numCells);
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        if (!hasCell[idx] || ground[idx] || objCnt[idx] > 0 || (cellMax[idx] - cellLow[idx]) > 0.18) continue;
        const cx = minX + (gx + 0.5) * cellSize;
        if (cx * cx + cy * cy < 196) continue;
        const pZ = plane[0] * cx + plane[1] * cy + plane[2];
        const diff = rawZ[idx] - pZ;
        if (diff >= -0.85 && diff <= 0.10) {
          perimCand[idx] = 1;
        }
      }
    }
    const perimVisited = new Uint8Array(numCells);
    const perimSearchR = Math.max(2, Math.min(3, Math.ceil(2.5 / cellSize)));
    for (let gy0 = 0; gy0 < rows; gy0++) {
      for (let gx0 = 0; gx0 < cols; gx0++) {
        const sIdx = gy0 * cols + gx0;
        if (!perimCand[sIdx] || perimVisited[sIdx]) continue;
        const comp = [];
        const q = [sIdx];
        perimVisited[sIdx] = 1;
        let qh = 0;
        let minGX = gx0;
        let maxGX = gx0;
        let minGY = gy0;
        let maxGY = gy0;
        let maxR2 = 0;
        while (qh < q.length) {
          const u = q[qh++];
          comp.push(u);
          const ux = u % cols;
          const uy = (u - ux) / cols;
          if (ux < minGX) minGX = ux;
          if (ux > maxGX) maxGX = ux;
          if (uy < minGY) minGY = uy;
          if (uy > maxGY) maxGY = uy;
          const ucx = minX + (ux + 0.5) * cellSize;
          const ucy = minY + (uy + 0.5) * cellSize;
          const ur2 = ucx * ucx + ucy * ucy;
          if (ur2 > maxR2) maxR2 = ur2;
          const uz = rawZ[u];
          for (let oy = -perimSearchR; oy <= perimSearchR; oy++) {
            const vy = uy + oy;
            if (vy < 0 || vy >= rows) continue;
            for (let ox = -perimSearchR; ox <= perimSearchR; ox++) {
              if (ox === 0 && oy === 0) continue;
              const vx = ux + ox;
              if (vx < 0 || vx >= cols) continue;
              const v = vy * cols + vx;
              if (!perimCand[v] || perimVisited[v]) continue;
              const distM = Math.hypot(ox, oy) * cellSize;
              if (Math.abs(rawZ[v] - uz) <= 0.065 * distM + 0.045) {
                perimVisited[v] = 1;
                q.push(v);
              }
            }
          }
        }
        const spanM = Math.hypot(maxGX - minGX, maxGY - minGY) * cellSize;
        if (!(comp.length >= 4 || (comp.length >= 2 && maxR2 >= 484 && spanM >= 1.5))) continue;

        let enclosedByHigher = 0;
        if (comp.length <= 5) {
          for (let i = 0; i < comp.length; i++) {
            const u = comp[i];
            const ux = u % cols;
            const uy = (u - ux) / cols;
            const uz = rawZ[u];
            let hiNb = 0;
            for (let oy = -3; oy <= 3; oy++) {
              const vy = uy + oy;
              if (vy < 0 || vy >= rows) continue;
              for (let ox = -3; ox <= 3; ox++) {
                const vx = ux + ox;
                if (vx < 0 || vx >= cols) continue;
                const v = vy * cols + vx;
                if (ground[v] && objCnt[v] === 0 && rawZ[v] > uz + 0.075) hiNb++;
              }
            }
            if (hiNb >= 3) enclosedByHigher++;
          }
        }
        if (enclosedByHigher * 2 >= comp.length) continue;

        let higherThanNearbyRoad = 0;
        let nearRoadChecked = 0;
        for (let i = 0; i < comp.length; i++) {
          const u = comp[i];
          const ux = u % cols;
          const uy = (u - ux) / cols;
          const uz = rawZ[u];
          let loNb = 0;
          for (let oy = -3; oy <= 3; oy++) {
            const vy = uy + oy;
            if (vy < 0 || vy >= rows) continue;
            for (let ox = -3; ox <= 3; ox++) {
              const vx = ux + ox;
              if (vx < 0 || vx >= cols) continue;
              const v = vy * cols + vx;
              if (ground[v] && objCnt[v] === 0) {
                nearRoadChecked++;
                if (uz > rawZ[v] + 0.08) loNb++;
              }
            }
          }
          if (loNb >= 2) higherThanNearbyRoad++;
        }
        if (nearRoadChecked > 0 && higherThanNearbyRoad * 3 >= comp.length) continue;

        for (let i = 0; i < comp.length; i++) {
          ground[comp[i]] = 1;
        }
      }
    }

    // Attach distant road/object-base cells (r >= 18m) matching recovered perimeter road or global plane
    for (let pass = 0; pass < 2; pass++) {
      for (let gy = 0; gy < rows; gy++) {
        const cy = minY + (gy + 0.5) * cellSize;
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (!hasCell[idx] || ground[idx]) continue;
          const cx = minX + (gx + 0.5) * cellSize;
          if (cx * cx + cy * cy < 324) continue;
          const pZ = plane[0] * cx + plane[1] * cy + plane[2];
          const hasObj = objCnt[idx] >= 2;
          let sumNb = 0;
          let nbCnt = 0;
          for (let oy = -3; oy <= 3; oy++) {
            const ny = gy + oy;
            if (ny < 0 || ny >= rows) continue;
            for (let ox = -3; ox <= 3; ox++) {
              if (ox === 0 && oy === 0) continue;
              const nx = gx + ox;
              if (nx < 0 || nx >= cols) continue;
              const nIdx = ny * cols + nx;
              if (ground[nIdx] && objCnt[nIdx] === 0) {
                sumNb += rawZ[nIdx];
                nbCnt++;
              }
            }
          }
          if (nbCnt >= 2) {
            const dNb = rawZ[idx] - sumNb / nbCnt;
            if (dNb <= (hasObj ? 0.04 : 0.06) && dNb >= (hasObj ? -0.09 : -0.12) && rawZ[idx] <= pZ + 0.12) {
              ground[idx] = 1;
              continue;
            }
          }
          if (pass === 0 && cx * cx + cy * cy >= 484) {
            const diff = rawZ[idx] - pZ;
            const upLim = hasObj ? 0.04 : 0.08;
            const dnLimFar = hasObj ? -0.09 : -0.18;
            if (diff <= upLim && diff >= dnLimFar) {
              ground[idx] = 1;
            }
          }
        }
      }
    }

    // Stage 2.5: Multi-scale Local-Neighborhood Interpolation & Upward-Bump ("nhô lên rồi lặn xuống") Rejection
    const axes4 = [[1, 0], [0, 1], [1, 1], [1, -1]];
    const resArr = new Float32Array(numCells);
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        const cx = minX + (gx + 0.5) * cellSize;
        resArr[idx] = rawZ[idx] - (plane[0] * cx + plane[1] * cy + plane[2]);
      }
    }
    const passRadii = [2, 3, 4, 4];
    for (let p = 0; p < passRadii.length; p++) {
      const R = passRadii[p];
      const toReject = [];
      for (let gy = 0; gy < rows; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (!ground[idx]) continue;
          const r0 = resArr[idx];
          const hasObj = objCnt[idx] >= 2;
          const bumpLim = hasObj ? 0.035 : 0.055;
          let rejected = false;
          // Check A: Linearly interpolate between closest opposite ground neighbors along 4 axes
          for (let a = 0; a < 4; a++) {
            const dx = axes4[a][0];
            const dy = axes4[a][1];
            let kNeg = 0;
            let rNeg = 0;
            let kPos = 0;
            let rPos = 0;
            for (let k = 1; k <= R; k++) {
              const nx = gx - dx * k;
              const ny = gy - dy * k;
              if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) break;
              const nIdx = ny * cols + nx;
              if (ground[nIdx]) {
                kNeg = k;
                rNeg = resArr[nIdx];
                break;
              }
            }
            for (let k = 1; k <= R; k++) {
              const nx = gx + dx * k;
              const ny = gy + dy * k;
              if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) break;
              const nIdx = ny * cols + nx;
              if (ground[nIdx]) {
                kPos = k;
                rPos = resArr[nIdx];
                break;
              }
            }
            if (kNeg > 0 && kPos > 0) {
              const interpR = (kPos * rNeg + kNeg * rPos) / (kNeg + kPos);
              const excess = r0 - interpR;
              const dipLim = hasObj ? 0.035 : 0.055;
              const dip = interpR - r0;
              if (
                (r0 > rNeg + bumpLim * 0.75 && r0 > rPos + bumpLim * 0.75 && excess > bumpLim) ||
                (r0 < rNeg - dipLim * 0.75 && r0 < rPos - dipLim * 0.75 && dip > dipLim)
              ) {
                rejected = true;
                break;
              }
            }
          }
          // Check B: Surrounding annulus reference (catches curbs / multi-cell bumps AND multipath dips)
          if (!rejected) {
            const ring = [];
            const rIn = Math.max(1, R - 1);
            for (let oy = -R; oy <= R; oy++) {
              const ny = gy + oy;
              if (ny < 0 || ny >= rows) continue;
              for (let ox = -R; ox <= R; ox++) {
                const m = Math.max(Math.abs(ox), Math.abs(oy));
                if (m < rIn || m > R) continue;
                const nx = gx + ox;
                if (nx < 0 || nx >= cols) continue;
                const nIdx = ny * cols + nx;
                if (ground[nIdx]) ring.push(resArr[nIdx]);
              }
            }
            if (ring.length >= 5) {
              ring.sort((a, b) => a - b);
              const lowRef = ring[Math.floor(ring.length * 0.35)];
              const medRef = ring[Math.floor(ring.length * 0.50)];
              const ringLim = hasObj ? 0.042 : 0.075;
              const dipRingLim = hasObj ? 0.042 : 0.070;
              if (r0 - lowRef > ringLim || medRef - r0 > dipRingLim) {
                rejected = true;
              }
            }
          }
          if (rejected) toReject.push(idx);
        }
      }
      if (!toReject.length) break;
      for (let i = 0; i < toReject.length; i++) {
        ground[toReject[i]] = 0;
      }
    }

    // Stage 3: Confirmed cells stay locked; diffuse plane-detrended residuals across holes with positive decay
    let resGrid = new Float32Array(numCells);
    let filled = new Uint8Array(numCells);
    const distGrid = new Uint8Array(numCells);
    distGrid.fill(255);
    for (let i = 0; i < numCells; i++) {
      if (ground[i]) {
        resGrid[i] = (objCnt[i] >= 2 && resArr[i] > 0.015) ? 0.015 : resArr[i];
        filled[i] = 1;
        distGrid[i] = 0;
      }
    }

    const fillPasses = Math.max(12, Math.ceil(18.0 / cellSize));
    for (let pass = 0; pass < fillPasses; pass++) {
      const nextRes = resGrid.slice();
      const nextF = filled.slice();
      let changed = false;
      for (let gy = 0; gy < rows; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (filled[idx]) continue;
          let sumW = 0;
          let sumWR = 0;
          for (let d = 0; d < 8; d++) {
            const nx = gx + dirs8[d][0];
            const ny = gy + dirs8[d][1];
            if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
            const nIdx = ny * cols + nx;
            if (filled[nIdx]) {
              const w = d < 4 ? 1.0 : 0.707;
              sumW += w;
              sumWR += w * resGrid[nIdx];
            }
          }
          if (sumW > 0) {
            const avgR = sumWR / sumW;
            nextRes[idx] = avgR > 0 ? avgR * 0.80 : avgR * 0.96;
            nextF[idx] = 1;
            distGrid[idx] = pass + 1;
            changed = true;
          }
        }
      }
      resGrid = nextRes;
      filled = nextF;
      if (!changed) break;
    }

    // Smooth ONLY unconfirmed hole residuals (2 passes) so bridged gaps follow tilted roads smoothly
    for (let smPass = 0; smPass < 2; smPass++) {
      const smRes = resGrid.slice();
      for (let gy = 0; gy < rows; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          if (ground[idx] || !filled[idx]) continue;
          let sumW = 4.0;
          let sumWR = 4.0 * resGrid[idx];
          for (let d = 0; d < 8; d++) {
            const nx = gx + dirs8[d][0];
            const ny = gy + dirs8[d][1];
            if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
            const nIdx = ny * cols + nx;
            if (!filled[nIdx]) continue;
            const w = d < 4 ? 1.5 : 0.75;
            sumW += w;
            sumWR += w * resGrid[nIdx];
          }
          smRes[idx] = sumWR / sumW;
        }
      }
      resGrid = smRes;
    }

    const gridZ = new Float32Array(numCells);
    const clampLow = seedZ - 2.5;
    const clampHigh = seedZ + 1.4;
    for (let gy = 0; gy < rows; gy++) {
      const cy = minY + (gy + 0.5) * cellSize;
      for (let gx = 0; gx < cols; gx++) {
        const idx = gy * cols + gx;
        const cx = minX + (gx + 0.5) * cellSize;
        const pZ = Math.max(clampLow, Math.min(clampHigh, plane[0] * cx + plane[1] * cy + plane[2]));
        if (ground[idx]) {
          gridZ[idx] = rawZ[idx];
        } else if (!filled[idx]) {
          gridZ[idx] = pZ;
        } else {
          const estZ = pZ + resGrid[idx];
          gridZ[idx] = Math.max(clampLow, Math.min(clampHigh, Math.max(pZ - 0.95, Math.min(pZ + 0.16, estZ))));
        }
      }
    }

    return {
      ok: true,
      minX,
      minY,
      cellSize,
      cols,
      rows,
      gridZ,
      validMask: ground,
      distGrid,
      plane,
      seedZ,
      radius: maxRadius,
    };
  }

  function getCachedGroundSurface(positions) {
    if (!positions || positions.length < 60) return { ok: false };
    if (ArrayBuffer.isView(positions)) {
      if (groundSurfaceCache.has(positions)) {
        return groundSurfaceCache.get(positions);
      }
      const res = buildGroundSurfaceModel(positions);
      if (res && res.ok && typeof res === 'object') {
        // Keep the raw cloud reachable (non-enumerable) so small-footprint snaps can check the real local ground
        Object.defineProperty(res, 'sourcePositions', { value: positions, enumerable: false });
      }
      groundSurfaceCache.set(positions, res);
      return res;
    }
    return buildGroundSurfaceModel(positions);
  }

  function sampleGroundSurfaceZ(surface, x, y, fallbackZ = -1.73) {
    if (!surface || !surface.ok) return fallbackZ;
    const { minX, minY, cellSize, cols, rows, gridZ, plane } = surface;
    const fx = (x - minX) / cellSize - 0.5;
    const fy = (y - minY) / cellSize - 0.5;
    if (fx < 0 || fx > cols - 1 || fy < 0 || fy > rows - 1) {
      return plane[0] * x + plane[1] * y + plane[2];
    }
    const x0 = Math.min(cols - 2, Math.max(0, Math.floor(fx)));
    const y0 = Math.min(rows - 2, Math.max(0, Math.floor(fy)));
    const tx = fx - x0;
    const ty = fy - y0;
    const z00 = gridZ[y0 * cols + x0];
    const z10 = gridZ[y0 * cols + x0 + 1];
    const z01 = gridZ[(y0 + 1) * cols + x0];
    const z11 = gridZ[(y0 + 1) * cols + x0 + 1];
    const a = z00 + (z10 - z00) * tx;
    const b = z01 + (z11 - z01) * tx;
    return a + (b - a) * ty;
  }

  function sampleGroundMeshZ(surface, x, y, fallbackZ = -1.73) {
    if (!surface || !surface.ok) return fallbackZ;
    const { minX, minY, cellSize, cols, rows, gridZ, plane } = surface;
    const fx = (x - minX) / cellSize - 0.5;
    const fy = (y - minY) / cellSize - 0.5;
    if (fx < 0 || fx > cols - 1 || fy < 0 || fy > rows - 1) {
      return plane[0] * x + plane[1] * y + plane[2];
    }
    const x0 = Math.min(cols - 2, Math.max(0, Math.floor(fx)));
    const y0 = Math.min(rows - 2, Math.max(0, Math.floor(fy)));
    const tx = fx - x0;
    const ty = fy - y0;
    const z00 = gridZ[y0 * cols + x0];
    const z10 = gridZ[y0 * cols + x0 + 1];
    const z01 = gridZ[(y0 + 1) * cols + x0];
    const z11 = gridZ[(y0 + 1) * cols + x0 + 1];
    if (tx >= ty) {
      return z00 + (z10 - z00) * tx + (z11 - z10) * ty;
    }
    return z00 + (z11 - z01) * tx + (z01 - z00) * ty;
  }

  function sampleUpperGroundZ(surface, x, y, fallbackZ = -1.73, zOffset = 0) {
    const zOff = Number(zOffset) || 0;
    if (!surface || !surface.ok) return fallbackZ + zOff;
    return Math.max(
      sampleGroundSurfaceZ(surface, x, y, fallbackZ),
      sampleGroundMeshZ(surface, x, y, fallbackZ),
    ) + zOff;
  }

  function buildGroundSurfaceMeshData(surface, opts = {}) {
    if (!surface || !surface.ok) {
      return { positions: new Float32Array(0), colors: new Float32Array(0), alphas: new Float32Array(0), triangleCount: 0 };
    }
    const { minX, minY, cellSize, cols, rows, gridZ, plane, radius } = surface;
    const maxR = Math.max(60, Math.min(radius || 63, Number(opts.maxRadius) || 63));
    const maxR2 = maxR * maxR;
    const refZ = plane[2];
    const zVisualOffset = Number.isFinite(Number(opts.zVisualOffset)) ? Number(opts.zVisualOffset) : 0.0;
    const fadeStart = 58.0;
    const fadeSpan = Math.max(1.0, maxR - fadeStart);

    const fadeAtRadius = (r) => {
      if (r <= fadeStart) return 1.0;
      if (r >= maxR) return 0.0;
      return (maxR - r) / fadeSpan;
    };

    const quads = [];
    for (let gy = 0; gy < rows - 1; gy++) {
      const y0 = minY + (gy + 0.5) * cellSize;
      const y1 = y0 + cellSize;
      const yc = (y0 + y1) * 0.5;
      for (let gx = 0; gx < cols - 1; gx++) {
        const x0 = minX + (gx + 0.5) * cellSize;
        const x1 = x0 + cellSize;
        const xc = (x0 + x1) * 0.5;
        if (xc * xc + yc * yc > maxR2) continue;

        const i00 = gy * cols + gx;
        const i10 = gy * cols + gx + 1;
        const i11 = (gy + 1) * cols + gx + 1;
        const i01 = (gy + 1) * cols + gx;

        quads.push(
          x0, y0, gridZ[i00], fadeAtRadius(Math.hypot(x0, y0)),
          x1, y0, gridZ[i10], fadeAtRadius(Math.hypot(x1, y0)),
          x1, y1, gridZ[i11], fadeAtRadius(Math.hypot(x1, y1)),
          x0, y1, gridZ[i01], fadeAtRadius(Math.hypot(x0, y1)),
        );
      }
    }

    const numQuads = quads.length / 16;
    const triPositions = new Float32Array(numQuads * 18);
    const triColors = new Float32Array(numQuads * 18);
    const triAlphas = new Float32Array(numQuads * 6);

    const pushVert = (vIdx, vx, vy, vz, va) => {
      const outIdx = vIdx * 3;
      triPositions[outIdx] = vx;
      triPositions[outIdx + 1] = vy;
      triPositions[outIdx + 2] = vz + zVisualOffset;
      triAlphas[vIdx] = va;
      const dz = Math.max(-1.0, Math.min(1.0, (vz - refZ) * 0.8));
      const shade = Math.max(0.84, Math.min(1.06, 0.96 + dz * 0.10));
      triColors[outIdx] = shade;
      triColors[outIdx + 1] = shade;
      triColors[outIdx + 2] = shade;
    };

    for (let q = 0; q < numQuads; q++) {
      const s = q * 16;
      const v0 = q * 6;
      pushVert(v0, quads[s], quads[s + 1], quads[s + 2], quads[s + 3]);
      pushVert(v0 + 1, quads[s + 4], quads[s + 5], quads[s + 6], quads[s + 7]);
      pushVert(v0 + 2, quads[s + 8], quads[s + 9], quads[s + 10], quads[s + 11]);
      pushVert(v0 + 3, quads[s], quads[s + 1], quads[s + 2], quads[s + 3]);
      pushVert(v0 + 4, quads[s + 8], quads[s + 9], quads[s + 10], quads[s + 11]);
      pushVert(v0 + 5, quads[s + 12], quads[s + 13], quads[s + 14], quads[s + 15]);
    }

    return {
      positions: triPositions,
      colors: triColors,
      alphas: triAlphas,
      triangleCount: numQuads * 2,
    };
  }

  function computeCuboidGroundPenetration(points, surface, fallbackGroundZ = -1.73, zOffset = 0, toleranceM = 0.03) {
    const empty = {
      isSunken: false,
      severity: 'none',
      maxSunkM: 0,
      sunkenCornerCount: 0,
      sunkenSegments: [],
      cutSegments: [],
      sunkenPolys: [],
      deepestPoint: null,
      bottomCenter: null,
    };
    if (!points || points.length < 9) return empty;
    const [cx, cy, cz, rx, ry, rz, l, w, h] = points;
    const hl = Math.abs(Number(l) || 0) * 0.5;
    const hw = Math.abs(Number(w) || 0) * 0.5;
    const hh = Math.abs(Number(h) || 0) * 0.5;
    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    const zOff = Number(zOffset) || 0;
    const tol = Math.max(0.005, Number(toleranceM) || 0.03);
    const cornerSigns = [
      [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
      [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
    ];
    const corners = [];
    const signedH = [];
    let maxSunkM = 0;
    let sunkenCornerCount = 0;
    let deepestPoint = null;
    let minSigned = Infinity;

    for (let i = 0; i < 8; i++) {
      const [sx, sy, sz] = cornerSigns[i];
      const lx = sx * hl;
      const ly = sy * hw;
      const lz = sz * hh;
      const wx = cx + R[0][0] * lx + R[0][1] * ly + R[0][2] * lz;
      const wy = cy + R[1][0] * lx + R[1][1] * ly + R[1][2] * lz;
      const wz = cz + R[2][0] * lx + R[2][1] * ly + R[2][2] * lz;
      corners.push([wx, wy, wz]);
      const gz = sampleUpperGroundZ(surface, wx, wy, fallbackGroundZ, zOff);
      const sh = wz - gz;
      signedH.push(sh);
      if (sh < -tol) sunkenCornerCount++;
      if (-sh > maxSunkM) maxSunkM = -sh;
      if (sh < minSigned) {
        minSigned = sh;
        deepestPoint = [wx, wy, wz];
      }
    }

    const absL = Math.abs(Number(l) || 0);
    const absW = Math.abs(Number(w) || 0);
    const nU = Math.max(5, Math.min(13, Math.ceil(Math.max(1, absL) / 1.0) + 1));
    const nV = Math.max(3, Math.min(7, Math.ceil(Math.max(1, absW) / 1.0) + 1));
    for (let iu = 0; iu < nU; iu++) {
      const lx = -hl + (2 * hl * iu) / (nU - 1);
      for (let iv = 0; iv < nV; iv++) {
        const ly = -hw + (2 * hw * iv) / (nV - 1);
        const wx = cx + R[0][0] * lx + R[0][1] * ly + R[0][2] * (-hh);
        const wy = cy + R[1][0] * lx + R[1][1] * ly + R[1][2] * (-hh);
        const wz = cz + R[2][0] * lx + R[2][1] * ly + R[2][2] * (-hh);
        const gz = sampleUpperGroundZ(surface, wx, wy, fallbackGroundZ, zOff);
        const sh = wz - gz;
        if (-sh > maxSunkM) maxSunkM = -sh;
        if (sh < minSigned) {
          minSigned = sh;
          deepestPoint = [wx, wy, wz];
        }
      }
    }

    const bottomCenter = [
      (corners[0][0] + corners[1][0] + corners[2][0] + corners[3][0]) * 0.25,
      (corners[0][1] + corners[1][1] + corners[2][1] + corners[3][1]) * 0.25,
      (corners[0][2] + corners[1][2] + corners[2][2] + corners[3][2]) * 0.25,
    ];

    const isSunken = maxSunkM > tol;
    if (!isSunken) {
      return { ...empty, deepestPoint, bottomCenter };
    }
    const severity = maxSunkM > 0.12 ? 'deep' : 'warn';
    const lerpPt = (pA, pB, t) => [
      pA[0] + (pB[0] - pA[0]) * t,
      pA[1] + (pB[1] - pA[1]) * t,
      pA[2] + (pB[2] - pA[2]) * t,
    ];

    // Clip all 12 cuboid edges against ground (signedH <= 0)
    const sunkenSegments = [];
    for (let i = 0; i < BOX_EDGES.length; i++) {
      const [ia, ib] = BOX_EDGES[i];
      const hA = signedH[ia];
      const hB = signedH[ib];
      const pA = corners[ia];
      const pB = corners[ib];
      if (hA <= 0 && hB <= 0) {
        sunkenSegments.push([pA, pB]);
      } else if ((hA < 0) !== (hB < 0) && Math.abs(hA - hB) > 1e-9) {
        const t = hA / (hA - hB);
        const pCut = lerpPt(pA, pB, t);
        sunkenSegments.push(hA < 0 ? [pA, pCut] : [pCut, pB]);
      }
    }

    if (sunkenSegments.length === 0) {
      const botEdges = [[0, 1], [1, 2], [2, 3], [3, 0]];
      const subN = 8;
      for (let e = 0; e < botEdges.length; e++) {
        const cA = corners[botEdges[e][0]];
        const cB = corners[botEdges[e][1]];
        for (let s = 0; s < subN; s++) {
          const pA = lerpPt(cA, cB, s / subN);
          const pB = lerpPt(cA, cB, (s + 1) / subN);
          const hA = pA[2] - sampleUpperGroundZ(surface, pA[0], pA[1], fallbackGroundZ, zOff);
          const hB = pB[2] - sampleUpperGroundZ(surface, pB[0], pB[1], fallbackGroundZ, zOff);
          if (hA <= 0 && hB <= 0) {
            sunkenSegments.push([pA, pB]);
          } else if ((hA < 0) !== (hB < 0) && Math.abs(hA - hB) > 1e-9) {
            const t = hA / (hA - hB);
            const pCut = lerpPt(pA, pB, t);
            sunkenSegments.push(hA < 0 ? [pA, pCut] : [pCut, pB]);
          }
        }
      }
    }

    // Sutherland-Hodgman clip bottom + 4 side faces against h <= 0, plus ground waterline segments
    const clipFacePoly = (idxList) => {
      const n = idxList.length;
      const out = [];
      for (let i = 0; i < n; i++) {
        const ia = idxList[i];
        const ib = idxList[(i + 1) % n];
        const pA = corners[ia];
        const pB = corners[ib];
        const hA = signedH[ia];
        const hB = signedH[ib];
        const inA = hA <= 0;
        const inB = hB <= 0;
        if (inA && inB) {
          out.push(pB);
        } else if (inA && !inB && Math.abs(hA - hB) > 1e-9) {
          out.push(lerpPt(pA, pB, hA / (hA - hB)));
        } else if (!inA && inB && Math.abs(hA - hB) > 1e-9) {
          out.push(lerpPt(pA, pB, hA / (hA - hB)));
          out.push(pB);
        }
      }
      return out;
    };

    const sunkenPolys = [];
    const cutSegments = [];
    const botPoly = clipFacePoly([0, 1, 2, 3]);
    if (botPoly.length >= 3) sunkenPolys.push(botPoly);

    const sideFaces = [
      [0, 1, 5, 4],
      [1, 2, 6, 5],
      [2, 3, 7, 6],
      [3, 0, 4, 7],
    ];
    for (let f = 0; f < sideFaces.length; f++) {
      const fIdx = sideFaces[f];
      const poly = clipFacePoly(fIdx);
      if (poly.length >= 3) sunkenPolys.push(poly);
      const crossings = [];
      for (let i = 0; i < 4; i++) {
        const ia = fIdx[i];
        const ib = fIdx[(i + 1) % 4];
        const hA = signedH[ia];
        const hB = signedH[ib];
        if ((hA < 0) !== (hB < 0) && Math.abs(hA - hB) > 1e-9) {
          crossings.push(lerpPt(corners[ia], corners[ib], hA / (hA - hB)));
        }
      }
      if (crossings.length === 2) {
        cutSegments.push([crossings[0], crossings[1]]);
      }
    }

    return {
      isSunken,
      severity,
      maxSunkM,
      sunkenCornerCount,
      sunkenSegments,
      cutSegments,
      sunkenPolys,
      deepestPoint,
      bottomCenter,
    };
  }

  function estimateGroundZ(positions) {
    if (!positions || positions.length < 3) return -1.73;
    const surf = getCachedGroundSurface(positions);
    if (surf && surf.ok) {
      return sampleGroundSurfaceZ(surf, 0, 0, -1.73);
    }
    const count = Math.floor(positions.length / 3);
    const step = Math.max(1, Math.floor(count / 5000));
    const nearZs = [];
    const allZs = [];
    for (let i = 0; i < count; i += step) {
      const i3 = i * 3;
      const x = positions[i3];
      const y = positions[i3 + 1];
      const z = positions[i3 + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      allZs.push(z);
      const r2 = x * x + y * y;
      if (r2 >= 4 && r2 <= 900) nearZs.push(z);
    }
    const zs = nearZs.length >= 100 ? nearZs : allZs;
    if (!zs.length) return -1.73;
    zs.sort((a, b) => a - b);
    return zs[Math.floor(zs.length * 0.05)];
  }

