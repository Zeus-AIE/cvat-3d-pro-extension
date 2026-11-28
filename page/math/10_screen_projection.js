  // ---- 3D Camera Screen Projection (Column-major Three.js 4x4 matrices) ----

  function applyMat4Point(m, x, y, z) {
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    const invW = Math.abs(w) > 1e-12 ? 1.0 / w : 1.0;
    return [
      (m[0] * x + m[4] * y + m[8] * z + m[12]) * invW,
      (m[1] * x + m[5] * y + m[9] * z + m[13]) * invW,
      (m[2] * x + m[6] * y + m[10] * z + m[14]) * invW,
    ];
  }

  function projectWorldToScreen(viewMatrixElements, projMatrixElements, width, height, wx, wy, wz, nearZ = 0.05) {
    if (!viewMatrixElements || !projMatrixElements || width <= 0 || height <= 0) return null;
    const vx = viewMatrixElements[0] * wx + viewMatrixElements[4] * wy + viewMatrixElements[8] * wz + viewMatrixElements[12];
    const vy = viewMatrixElements[1] * wx + viewMatrixElements[5] * wy + viewMatrixElements[9] * wz + viewMatrixElements[13];
    const vz = viewMatrixElements[2] * wx + viewMatrixElements[6] * wy + viewMatrixElements[10] * wz + viewMatrixElements[14];
    const vw = viewMatrixElements[3] * wx + viewMatrixElements[7] * wy + viewMatrixElements[11] * wz + viewMatrixElements[15];
    // For perspective cameras, view-space -Z is forward (vz <= -nearZ). Orthographic may have any z; use clip w.
    const isOrtho = projMatrixElements[15] === 1 && projMatrixElements[11] === 0;
    if (!isOrtho && vz > -nearZ) return null;

    const cw = projMatrixElements[3] * vx + projMatrixElements[7] * vy + projMatrixElements[11] * vz + projMatrixElements[15] * vw;
    if (Math.abs(cw) < 1e-10) return null;
    const ndcX = (projMatrixElements[0] * vx + projMatrixElements[4] * vy + projMatrixElements[8] * vz + projMatrixElements[12] * vw) / cw;
    const ndcY = (projMatrixElements[1] * vx + projMatrixElements[5] * vy + projMatrixElements[9] * vz + projMatrixElements[13] * vw) / cw;
    const ndcZ = (projMatrixElements[2] * vx + projMatrixElements[6] * vy + projMatrixElements[10] * vz + projMatrixElements[14] * vw) / cw;
    if (ndcZ < -1.05 || ndcZ > 1.05) return null;
    return [
      (ndcX * 0.5 + 0.5) * width,
      (-ndcY * 0.5 + 0.5) * height,
      isOrtho ? Math.abs(vz) : -vz,
    ];
  }

  function clipSegmentNearPlane(viewMatrixElements, projMatrixElements, width, height, pA, pB, nearZ = 0.08) {
    if (!viewMatrixElements || !projMatrixElements || width <= 0 || height <= 0) return null;
    const isOrtho = projMatrixElements[15] === 1 && projMatrixElements[11] === 0;
    const toView = (p) => [
      viewMatrixElements[0] * p[0] + viewMatrixElements[4] * p[1] + viewMatrixElements[8] * p[2] + viewMatrixElements[12],
      viewMatrixElements[1] * p[0] + viewMatrixElements[5] * p[1] + viewMatrixElements[9] * p[2] + viewMatrixElements[13],
      viewMatrixElements[2] * p[0] + viewMatrixElements[6] * p[1] + viewMatrixElements[10] * p[2] + viewMatrixElements[14],
    ];
    let va = toView(pA);
    let vb = toView(pB);

    if (!isOrtho) {
      const limit = -nearZ;
      const aIn = va[2] <= limit;
      const bIn = vb[2] <= limit;
      if (!aIn && !bIn) return null;
      if (!aIn && bIn) {
        const t = (limit - va[2]) / (vb[2] - va[2]);
        va = [va[0] + t * (vb[0] - va[0]), va[1] + t * (vb[1] - va[1]), limit];
      } else if (aIn && !bIn) {
        const t = (limit - vb[2]) / (va[2] - vb[2]);
        vb = [vb[0] + t * (va[0] - vb[0]), vb[1] + t * (va[1] - vb[1]), limit];
      }
    }

    const viewToScreen = (v) => {
      const cw = projMatrixElements[3] * v[0] + projMatrixElements[7] * v[1] + projMatrixElements[11] * v[2] + projMatrixElements[15];
      if (Math.abs(cw) < 1e-10) return null;
      const nx = (projMatrixElements[0] * v[0] + projMatrixElements[4] * v[1] + projMatrixElements[8] * v[2] + projMatrixElements[12]) / cw;
      const ny = (projMatrixElements[1] * v[0] + projMatrixElements[5] * v[1] + projMatrixElements[9] * v[2] + projMatrixElements[13]) / cw;
      return [(nx * 0.5 + 0.5) * width, (-ny * 0.5 + 0.5) * height];
    };
    const sa = viewToScreen(va);
    const sb = viewToScreen(vb);
    if (!sa || !sb) return null;
    return [sa[0], sa[1], sb[0], sb[1]];
  }

