#!/usr/bin/env python3
"""Lightweight zero-dependency HTTP server providing camera calibration JSON to CVAT 3D Pro (:5055)."""

from __future__ import annotations

import argparse
import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse


def invert_rigid_4x4(m: List[List[float]]) -> List[List[float]]:
    r00, r01, r02, tx = float(m[0][0]), float(m[0][1]), float(m[0][2]), float(m[0][3])
    r10, r11, r12, ty = float(m[1][0]), float(m[1][1]), float(m[1][2]), float(m[1][3])
    r20, r21, r22, tz = float(m[2][0]), float(m[2][1]), float(m[2][2]), float(m[2][3])
    return [
        [r00, r10, r20, -(r00 * tx + r10 * ty + r20 * tz)],
        [r01, r11, r21, -(r01 * tx + r11 * ty + r21 * tz)],
        [r02, r12, r22, -(r02 * tx + r12 * ty + r22 * tz)],
        [0.0, 0.0, 0.0, 1.0],
    ]


def to_matrix_3x3(raw: Any) -> Optional[List[List[float]]]:
    if not isinstance(raw, list):
        return None
    if len(raw) >= 3 and isinstance(raw[0], list):
        return [[float(c) for c in row[:3]] for row in raw[:3]]
    if len(raw) == 9 and isinstance(raw[0], (int, float)):
        return [[float(raw[r * 3 + c]) for c in range(3)] for r in range(3)]
    return None


def to_matrix_4x4(raw: Any) -> Optional[List[List[float]]]:
    if not isinstance(raw, list):
        return None
    if len(raw) >= 4 and isinstance(raw[0], list):
        return [[float(c) for c in row[:4]] for row in raw[:4]]
    if len(raw) == 16 and isinstance(raw[0], (int, float)):
        return [[float(raw[r * 4 + c]) for c in range(4)] for r in range(4)]
    return None


def compute_default_r2max(K: List[List[float]], size: Tuple[int, int]) -> float:
    w = max(1, int(size[0]))
    h = max(1, int(size[1]))
    fx = max(1.0, abs(float(K[0][0])))
    fy = max(1.0, abs(float(K[1][1]))) if len(K) > 1 and K[1][1] else fx
    cx = float(K[0][2]) if len(K[0]) > 2 else w * 0.5
    cy = float(K[1][2]) if len(K[1]) > 1 and len(K[1]) > 2 else h * 0.5
    dx = max(cx, w - cx) / fx
    dy = max(cy, h - cy) / fy
    return min(9.0, max(1.2, (dx * dx + dy * dy) * 1.25))


def normalize_calib_payload(raw: dict) -> Dict[str, dict]:
    if not isinstance(raw, dict):
        return {}
    meta_size = (raw.get("meta_info") or {}).get("image_size") or raw.get("image_size") or [1920, 1020]
    src_cams = raw.get("cameras") or raw.get("calib") or raw
    if not isinstance(src_cams, dict):
        return {}

    out: Dict[str, dict] = {}
    for cam_name, cam_data in src_cams.items():
        if not isinstance(cam_data, dict):
            continue
        K = to_matrix_3x3(cam_data.get("K") or cam_data.get("cam_intrinsic"))
        if not K:
            continue
        T = to_matrix_4x4(cam_data.get("T"))
        if not T and cam_data.get("cam_to_velo"):
            ctv = to_matrix_4x4(cam_data.get("cam_to_velo"))
            if ctv:
                T = invert_rigid_4x4(ctv)
        if not T:
            continue

        raw_d = cam_data.get("D") if cam_data.get("D") is not None else cam_data.get("distortion")
        D = [float(x) for x in (raw_d or [0.0] * 5)[:5]]
        while len(D) < 5:
            D.append(0.0)

        sz_raw = cam_data.get("size") or cam_data.get("image_size") or meta_size
        size = [max(1, int(sz_raw[0])), max(1, int(sz_raw[1]))]
        r2max = cam_data.get("r2max")
        if r2max is None:
            r2max = compute_default_r2max(K, (size[0], size[1]))
        out[str(cam_name).lower()] = {
            "T": T,
            "K": K,
            "D": D,
            "size": size,
            "r2max": float(r2max),
        }
    return out


def load_sequence_calib(seq_dir: Path) -> Dict[str, dict]:
    calib_file = seq_dir / "calib.json"
    if not calib_file.is_file():
        return {}
    return normalize_calib_payload(json.loads(calib_file.read_text(encoding="utf-8")))


def parse_seq_from_frame(frame_name: str) -> Optional[int]:
    m = re.search(r"s0*(\d+)f\d+", frame_name, re.IGNORECASE)
    if m:
        return int(m.group(1))
    m2 = re.search(r"sequence[_-]?0*(\d+)", frame_name, re.IGNORECASE)
    if m2:
        return int(m2.group(1))
    return None


def make_handler(data_dir: Path):
    calib_cache: Dict[str, Dict[str, dict]] = {}

    def get_root_calib() -> Dict[str, dict]:
        if "__root__" not in calib_cache:
            calib_cache["__root__"] = load_sequence_calib(data_dir)
        return calib_cache["__root__"]

    class CalibHandler(BaseHTTPRequestHandler):
        def _send_json(self, status: int, payload: dict) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "*")
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self) -> None:  # noqa: N802
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "*")
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            if parsed.path == "/health":
                seqs = sorted(p.name for p in data_dir.glob("sequence_*") if (p / "calib.json").is_file())
                has_root = (data_dir / "calib.json").is_file()
                self._send_json(200, {
                    "status": "ok",
                    "data_dir_exists": data_dir.is_dir(),
                    "sequences": seqs,
                    "root_calib": has_root,
                })
                return
            if parsed.path == "/api/vf3d/calib":
                qs = parse_qs(parsed.query)
                frame = (qs.get("frame") or [""])[0]
                seq = parse_seq_from_frame(frame)
                cams: Dict[str, dict] = {}
                if seq is not None:
                    key = f"seq_{seq}"
                    if key not in calib_cache:
                        for candidate in (data_dir / f"sequence_{seq:02d}", data_dir / f"sequence_{seq}"):
                            loaded = load_sequence_calib(candidate)
                            if loaded:
                                calib_cache[key] = loaded
                                break
                        else:
                            calib_cache[key] = {}
                    cams = calib_cache[key]
                if not cams:
                    cams = get_root_calib()
                if not cams:
                    self._send_json(404, {"error": f"No calibration found for frame={frame!r}"})
                    return
                self._send_json(200, {"seq": seq, "frame": frame, "cameras": cams})
                return
            self._send_json(404, {"error": "Not found"})

        def log_message(self, format: str, *args) -> None:  # noqa: A002
            return

    return CalibHandler


def main() -> int:
    parser = argparse.ArgumentParser(description="Serve camera calib.json over HTTP for CVAT 3D Pro")
    parser.add_argument("--data", required=True, help="Directory containing sequence_*/calib.json or a root calib.json")
    parser.add_argument("--port", type=int, default=5055, help="HTTP port (default: 5055)")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    args = parser.parse_args()

    data_dir = Path(args.data).expanduser().resolve()
    if not data_dir.is_dir():
        raise SystemExit(f"Directory not found: {data_dir}")

    server = ThreadingHTTPServer((args.host, args.port), make_handler(data_dir))
    print(f"[CVAT 3D Pro Calib Server] Serving {data_dir} on http://{args.host}:{args.port} (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
