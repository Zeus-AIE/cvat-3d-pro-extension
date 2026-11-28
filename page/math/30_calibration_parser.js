  // ---- Calibration Parser (exact port of camera_verifier.py) ----

  function invertRigid4x4(t) {
    const r = [
      [t[0][0], t[1][0], t[2][0]],
      [t[0][1], t[1][1], t[2][1]],
      [t[0][2], t[1][2], t[2][2]],
    ];
    const p = [0, 1, 2].map((i) => -(r[i][0] * t[0][3] + r[i][1] * t[1][3] + r[i][2] * t[2][3]));
    return [
      [r[0][0], r[0][1], r[0][2], p[0]],
      [r[1][0], r[1][1], r[1][2], p[1]],
      [r[2][0], r[2][1], r[2][2], p[2]],
      [0.0, 0.0, 0.0, 1.0],
    ];
  }

  function computeMaxRadius2(dist, searchTo = 1e4) {
    const k1 = dist[0] || 0;
    const k2 = dist[1] || 0;
    const k3 = dist[4] || 0;
    const slope = (r2) => 1.0 + 3.0 * k1 * r2 + 5.0 * k2 * (r2 ** 2) + 7.0 * k3 * (r2 ** 3);
    const qa = 21.0 * k3;
    const qb = 10.0 * k2;
    const qc = 3.0 * k1;
    let crit = [];
    if (qa !== 0) {
      const disc = qb * qb - 4.0 * qa * qc;
      if (disc >= 0) {
        crit = [(-qb - Math.sqrt(disc)) / (2.0 * qa), (-qb + Math.sqrt(disc)) / (2.0 * qa)];
      }
    } else if (qb !== 0) {
      crit = [-qc / qb];
    }
    const endsSet = new Set([searchTo]);
    crit.forEach((c) => {
      if (c > 0 && c < searchTo) endsSet.add(c);
    });
    const ends = Array.from(endsSet).sort((a, b) => a - b);
    let lo = 0.0;
    for (const hiOrig of ends) {
      let hi = hiOrig;
      if (slope(hi) <= 1e-12) {
        for (let iter = 0; iter < 100; iter++) {
          const mid = (lo + hi) * 0.5;
          if (slope(mid) > 1e-12) lo = mid;
          else hi = mid;
        }
        return lo;
      }
      lo = hi;
    }
    return null; // Infinity (no cutoff)
  }

  function computeDefaultR2Max(K, size) {
    const w = Math.max(1, Number(size && size[0]) || 1920);
    const h = Math.max(1, Number(size && size[1]) || 1020);
    const fx = Math.max(1.0, Math.abs(Number(K && K[0] && K[0][0]) || 1000));
    const fy = (K && K[1] && Number(K[1][1])) ? Math.max(1.0, Math.abs(Number(K[1][1]))) : fx;
    const cx = (K && K[0] && K[0].length > 2 && Number.isFinite(Number(K[0][2]))) ? Number(K[0][2]) : w * 0.5;
    const cy = (K && K[1] && K[1].length > 2 && Number.isFinite(Number(K[1][2]))) ? Number(K[1][2]) : h * 0.5;
    const dx = Math.max(cx, w - cx) / fx;
    const dy = Math.max(cy, h - cy) / fy;
    return Math.min(9.0, Math.max(1.2, (dx * dx + dy * dy) * 1.25));
  }

  function toMatrix3x3(rawK) {
    if (!Array.isArray(rawK)) return null;
    if (rawK.length >= 3 && Array.isArray(rawK[0])) return rawK;
    if (rawK.length === 9 && typeof rawK[0] === 'number') {
      return [
        [rawK[0], rawK[1], rawK[2]],
        [rawK[3], rawK[4], rawK[5]],
        [rawK[6], rawK[7], rawK[8]],
      ];
    }
    return null;
  }

  function toMatrix4x4(rawT) {
    if (!Array.isArray(rawT)) return null;
    if (rawT.length >= 4 && Array.isArray(rawT[0])) return rawT;
    if (rawT.length === 3 && Array.isArray(rawT[0]) && rawT[0].length >= 4) {
      return [rawT[0].slice(0, 4), rawT[1].slice(0, 4), rawT[2].slice(0, 4), [0, 0, 0, 1]];
    }
    if (rawT.length === 16 && typeof rawT[0] === 'number') {
      return [
        [rawT[0], rawT[1], rawT[2], rawT[3]],
        [rawT[4], rawT[5], rawT[6], rawT[7]],
        [rawT[8], rawT[9], rawT[10], rawT[11]],
        [rawT[12], rawT[13], rawT[14], rawT[15]],
      ];
    }
    if (rawT.length === 12 && typeof rawT[0] === 'number') {
      return [
        [rawT[0], rawT[1], rawT[2], rawT[3]],
        [rawT[4], rawT[5], rawT[6], rawT[7]],
        [rawT[8], rawT[9], rawT[10], rawT[11]],
        [0, 0, 0, 1],
      ];
    }
    return null;
  }

  function quatToRotMat3(q) {
    if (!Array.isArray(q) || q.length < 4) return null;
    let [w, x, y, z] = q.map((v) => Number(v) || 0);
    const n = Math.hypot(w, x, y, z);
    if (!(n > 1e-12)) return null;
    w /= n;
    x /= n;
    y /= n;
    z /= n;
    return [
      [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
      [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
      [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ];
  }

  function mulMat4(a, b) {
    const out = [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        out[r][c] = a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c] + a[r][3] * b[3][c];
      }
    }
    return out;
  }

  // Turn a calibrated camera (T = world -> cam) by `yawDeg` around the world up-axis (+Z) through its own optical center,
  // keeping K / D / size. Positive yaw turns the camera counter-clockwise seen from above (same sign as Auto 360° yaw).
  function rotateCamCalibYaw(cal, yawDeg) {
    const deg = Number(yawDeg) || 0;
    if (!cal || !Array.isArray(cal.T) || Math.abs(deg) < 1e-6) return cal;
    const camToWorld = invertRigid4x4(cal.T);
    if (!camToWorld) return cal;
    const c = [camToWorld[0][3], camToWorld[1][3], camToWorld[2][3]];
    const th = (-deg * Math.PI) / 180; // camera turns +deg == world turns -deg around the camera center
    const cs = Math.cos(th);
    const sn = Math.sin(th);
    // W = translate(c) * Rz(th) * translate(-c)
    const W = [
      [cs, -sn, 0, c[0] - (cs * c[0] - sn * c[1])],
      [sn, cs, 0, c[1] - (sn * c[0] + cs * c[1])],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ];
    return { ...cal, T: mulMat4(cal.T, W) };
  }

  function egoPoseToMat4(translation, rotation) {
    if (!Array.isArray(translation) || translation.length < 3) return null;
    const R = quatToRotMat3(rotation);
    if (!R) return null;
    return [
      [R[0][0], R[0][1], R[0][2], Number(translation[0]) || 0],
      [R[1][0], R[1][1], R[1][2], Number(translation[1]) || 0],
      [R[2][0], R[2][1], R[2][2], Number(translation[2]) || 0],
      [0, 0, 0, 1],
    ];
  }

  function normalizeCamerasDict(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const defaultSize = (obj.meta_info && Array.isArray(obj.meta_info.image_size) && obj.meta_info.image_size)
      || (Array.isArray(obj.image_size) && obj.image_size)
      || null;

    if (obj.format === 'cvat-image-meta' || (obj.camera && obj.camera.intrinsic_matrix && (obj.extrinsic_matrix || obj.camera.extrinsic_matrix))) {
      const camObj = obj.camera && typeof obj.camera === 'object' ? obj.camera : {};
      const K = toMatrix3x3(camObj.intrinsic_matrix || obj.intrinsic_matrix || obj.K);
      const rawT = toMatrix4x4(obj.extrinsic_matrix || camObj.extrinsic_matrix || obj.T);
      const rawCamToVelo = !rawT ? toMatrix4x4(obj.cam_to_velo || camObj.cam_to_velo) : null;
      const T = rawT || (rawCamToVelo ? invertRigid4x4(rawCamToVelo) : null);
      if (K && T) {
        const szRaw = (Array.isArray(camObj.image_size) && camObj.image_size.length >= 2 && camObj.image_size)
          || (Array.isArray(obj.image_size) && obj.image_size.length >= 2 && obj.image_size)
          || defaultSize
          || [1920, 1020];
        const size = [Math.max(1, Number(szRaw[0]) || 1920), Math.max(1, Number(szRaw[1]) || 1020)];
        const rawDist = Array.isArray(camObj.distortion_coefficients) ? camObj.distortion_coefficients : (Array.isArray(obj.D) ? obj.D : []);
        const dist = [...rawDist, 0, 0, 0, 0, 0].slice(0, 5).map((v) => Number(v) || 0);
        const distR2 = dist.some((v) => Math.abs(v) > 1e-12) ? computeMaxRadius2(dist) : null;
        const r2max = distR2 !== null ? distR2 : computeDefaultR2Max(K, size);
        const key = String(obj.camera_name || obj.name || camObj.name || 'cam01').toLowerCase();
        return { [key]: { T, K, D: dist, size, r2max } };
      }
    }

    let source = null;
    if (Array.isArray(obj)) {
      source = {};
      obj.forEach((item, idx) => {
        if (!item || typeof item !== 'object') return;
        const rawName = item.channel || item.camera_name || item.name || item.sensor || `sensor_${idx}`;
        source[String(rawName)] = item;
      });
    } else if (Array.isArray(obj.sensors) || Array.isArray(obj.calibrated_sensors)) {
      source = {};
      const list = obj.sensors || obj.calibrated_sensors;
      list.forEach((item, idx) => {
        if (!item || typeof item !== 'object') return;
        const rawName = item.channel || item.camera_name || item.name || item.sensor || `sensor_${idx}`;
        source[String(rawName)] = item;
      });
    } else {
      source = (obj.cameras && typeof obj.cameras === 'object')
        ? obj.cameras
        : ((obj.calib && typeof obj.calib === 'object') ? obj.calib : obj);
    }

    let lidarToEgo = null;
    for (const [sName, sVal] of Object.entries(source)) {
      if (/lidar|velo/i.test(sName) && sVal && typeof sVal === 'object' && Array.isArray(sVal.translation) && Array.isArray(sVal.rotation)) {
        lidarToEgo = egoPoseToMat4(sVal.translation, sVal.rotation);
        if (lidarToEgo) break;
      }
    }

    const out = {};
    for (const [camName, cal] of Object.entries(source)) {
      if (!cal || typeof cal !== 'object') continue;
      if (/lidar|radar|velo/i.test(camName) && !cal.K && !cal.cam_intrinsic && !cal.camera_intrinsic && !cal.intrinsic_matrix) {
        continue;
      }
      const K = toMatrix3x3(cal.K || cal.cam_intrinsic || cal.camera_intrinsic || cal.intrinsic_matrix || (cal.camera && cal.camera.intrinsic_matrix));
      const rawT = toMatrix4x4(
        cal.T || cal.extrinsic_matrix || (cal.camera && cal.camera.extrinsic_matrix)
        || cal.lidar_to_cam || cal.velo_to_cam || cal.lidar2cam,
      );
      const rawCamToVelo = !rawT ? toMatrix4x4(cal.cam_to_velo || cal.cam_to_lidar) : null;
      let T = rawT || (rawCamToVelo ? invertRigid4x4(rawCamToVelo) : null);
      if (!T && Array.isArray(cal.translation) && Array.isArray(cal.rotation)) {
        const camToEgo = egoPoseToMat4(cal.translation, cal.rotation);
        if (camToEgo) {
          const egoToCam = invertRigid4x4(camToEgo);
          T = lidarToEgo ? mulMat4(egoToCam, lidarToEgo) : egoToCam;
        }
      }
      if (!K || !T) continue;

      const inferredNuscSize = (K[0] && Number(K[0][2]) > 600 && Number(K[0][2]) < 950 && K[1] && Number(K[1][2]) > 350 && Number(K[1][2]) < 550)
        ? [1600, 900]
        : [1920, 1020];
      const szRaw = (Array.isArray(cal.size) && cal.size.length >= 2 && cal.size)
        || (Array.isArray(cal.image_size) && cal.image_size.length >= 2 && cal.image_size)
        || (Number(cal.width) > 0 && Number(cal.height) > 0 && [Number(cal.width), Number(cal.height)])
        || (cal.camera && Array.isArray(cal.camera.image_size) && cal.camera.image_size.length >= 2 && cal.camera.image_size)
        || defaultSize
        || inferredNuscSize;
      const size = [Math.max(1, Number(szRaw[0]) || 1920), Math.max(1, Number(szRaw[1]) || 1020)];
      const rawDist = Array.isArray(cal.D)
        ? cal.D
        : (Array.isArray(cal.distortion)
          ? cal.distortion
          : (cal.camera && Array.isArray(cal.camera.distortion_coefficients) ? cal.camera.distortion_coefficients : []));
      const dist = [...rawDist, 0, 0, 0, 0, 0].slice(0, 5).map((v) => Number(v) || 0);

      let r2max;
      if (cal.r2max === null || Number.isFinite(Number(cal.r2max))) {
        r2max = cal.r2max === null ? null : Number(cal.r2max);
      } else {
        const distR2 = dist.some((v) => Math.abs(v) > 1e-12) ? computeMaxRadius2(dist) : null;
        r2max = distR2 !== null ? distR2 : computeDefaultR2Max(K, size);
      }

      out[String(camName).toLowerCase()] = { T, K, D: dist, size, r2max };
    }
    return Object.keys(out).length ? out : null;
  }

  function parseRawCalibJson(jsonObj) {
    if (!jsonObj || typeof jsonObj !== 'object') return null;
    const single = normalizeCamerasDict(jsonObj);
    if (single) {
      const seq = jsonObj.seq !== undefined ? String(Number(jsonObj.seq)) : null;
      return {
        defaultCameras: single,
        bySeq: seq ? { [seq]: single } : {},
      };
    }
    const seqSource = jsonObj.sequences && typeof jsonObj.sequences === 'object' ? jsonObj.sequences : jsonObj;
    const bySeq = {};
    let defaultCameras = null;
    for (const [k, val] of Object.entries(seqSource)) {
      const m = String(k).match(/(\d+)/);
      if (!m) continue;
      const cams = normalizeCamerasDict(val);
      if (cams) {
        const seqKey = String(Number(m[1]));
        bySeq[seqKey] = cams;
        if (!defaultCameras) defaultCameras = cams;
      }
    }
    if (!defaultCameras && Object.keys(bySeq).length === 0) return null;
    return { defaultCameras, bySeq };
  }

