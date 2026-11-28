  // ---- Local Box Nudge / 180 Flip Math ----

  function rotateLocalDeltaXYZ(rx, ry, rz, lx, ly, lz) {
    const R = eulerXYZMatrix(rx || 0, ry || 0, rz || 0);
    return [
      R[0][0] * lx + R[0][1] * ly + R[0][2] * lz,
      R[1][0] * lx + R[1][1] * ly + R[1][2] * lz,
      R[2][0] * lx + R[2][1] * ly + R[2][2] * lz,
    ];
  }

  function flipYaw180(yaw) {
    const raw = (Number(yaw) || 0) + Math.PI;
    return ((raw % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  }

