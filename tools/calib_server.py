#!/usr/bin/env python3
"""Lightweight zero-dependency HTTP server providing camera calibration & local worklog disk sync for CVAT 3D Pro (:5055)."""

from __future__ import annotations

import argparse
import csv
import io
import json
import os
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple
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
        # T = LiDAR -> camera. Accept it directly (T / lidar_to_cam / velo_to_cam) or invert cam_to_velo / cam_to_lidar.
        T = to_matrix_4x4(
            cam_data.get("T")
            or cam_data.get("lidar_to_cam")
            or cam_data.get("velo_to_cam")
            or cam_data.get("lidar2cam")
        )
        if not T:
            ctv_raw = cam_data.get("cam_to_velo") or cam_data.get("cam_to_lidar")
            ctv = to_matrix_4x4(ctv_raw) if ctv_raw else None
            if ctv:
                T = invert_rigid_4x4(ctv)
        if not T:
            continue

        raw_d = cam_data.get("D") if cam_data.get("D") is not None else cam_data.get("distortion")
        D = [float(x) for x in (raw_d or [0.0] * 5)[:5]]
        while len(D) < 5:
            D.append(0.0)

        wh = None
        try:
            if float(cam_data.get("width") or 0) > 0 and float(cam_data.get("height") or 0) > 0:
                wh = [cam_data["width"], cam_data["height"]]
        except (TypeError, ValueError):
            wh = None
        sz_raw = cam_data.get("size") or cam_data.get("image_size") or wh or meta_size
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


class WorklogDiskStore:
    """Thread-safe local disk store for CVAT 3D Pro sessions, per-frame stats, and append-only events."""

    def __init__(self, log_dir: Path) -> None:
        self.log_dir = log_dir
        self.log_dir.mkdir(parents=True, exist_ok=True)
        self.lock = threading.Lock()
        self.sessions_by_id: Dict[str, dict] = {}
        self.known_event_ids: Set[str] = set()
        self.sessions_json_path = self.log_dir / "sessions.json"
        self.sessions_csv_path = self.log_dir / "sessions.csv"
        self.frames_csv_path = self.log_dir / "frames.csv"
        self.events_jsonl_path = self.log_dir / "events.jsonl"
        self.events_csv_path = self.log_dir / "events.csv"
        self._load_existing()

    def _load_existing(self) -> None:
        if self.sessions_json_path.is_file():
            try:
                raw = json.loads(self.sessions_json_path.read_text(encoding="utf-8"))
                sess_list = raw.get("sessions", []) if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
                for s in sess_list:
                    if isinstance(s, dict) and s.get("id"):
                        self.sessions_by_id[str(s["id"])] = s
            except Exception:
                pass
        if self.events_jsonl_path.is_file():
            try:
                with self.events_jsonl_path.open("r", encoding="utf-8") as fh:
                    for line in fh:
                        line = line.strip()
                        if not line:
                            continue
                        try:
                            ev = json.loads(line)
                            if isinstance(ev, dict) and ev.get("id"):
                                self.known_event_ids.add(str(ev["id"]))
                        except Exception:
                            continue
            except Exception:
                pass

    @staticmethod
    def _atomic_write_text(path: Path, text: str) -> None:
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(text, encoding="utf-8", newline="")
        os.replace(str(tmp), str(path))

    @staticmethod
    def _render_csv(headers: List[str], rows: List[List[Any]]) -> str:
        buf = io.StringIO()
        writer = csv.writer(buf, lineterminator="\n")
        writer.writerow(headers)
        writer.writerows(rows)
        return buf.getvalue()

    def _upsert_session(self, s: Any) -> None:
        if not isinstance(s, dict) or not s.get("id"):
            return
        sid = str(s["id"])
        prev = self.sessions_by_id.get(sid)
        if prev is None:
            self.sessions_by_id[sid] = s
            return
        prev_score = (float(prev.get("wallMs") or 0), float(prev.get("endedAtMs") or 0))
        new_score = (float(s.get("wallMs") or 0), float(s.get("endedAtMs") or 0))
        if new_score >= prev_score:
            self.sessions_by_id[sid] = s

    def ingest(self, payload: Any) -> dict:
        if not isinstance(payload, dict):
            return {"ok": False, "error": "Invalid JSON object"}

        with self.lock:
            self._upsert_session(payload.get("session"))
            for s in payload.get("sessions") or []:
                self._upsert_session(s)

            new_events: List[dict] = []
            for ev in payload.get("events") or []:
                if not isinstance(ev, dict) or not ev.get("id") or not ev.get("type"):
                    continue
                eid = str(ev["id"])
                if eid in self.known_event_ids:
                    continue
                self.known_event_ids.add(eid)
                new_events.append(ev)

            if new_events:
                with self.events_jsonl_path.open("a", encoding="utf-8") as jfh:
                    for ev in new_events:
                        jfh.write(json.dumps(ev, ensure_ascii=False) + "\n")

                need_hdr = (not self.events_csv_path.exists()) or (self.events_csv_path.stat().st_size == 0)
                with self.events_csv_path.open("a", encoding="utf-8", newline="") as cfh:
                    writer = csv.writer(cfh, lineterminator="\n")
                    if need_hdr:
                        writer.writerow([
                            "tsIso", "tsMs", "sessionId", "hostMode", "host", "annotator",
                            "taskId", "jobId", "frame", "frameFilename", "category", "type",
                            "clientID", "label", "durationMs", "metaJson",
                        ])
                    for ev in new_events:
                        writer.writerow([
                            ev.get("tsIso", ""),
                            ev.get("tsMs", 0),
                            ev.get("sessionId", ""),
                            ev.get("hostMode", ""),
                            ev.get("host", ""),
                            ev.get("annotator", ""),
                            ev.get("taskId", 0),
                            ev.get("jobId", 0),
                            "" if ev.get("frame") is None else ev.get("frame"),
                            ev.get("frameFilename", ""),
                            ev.get("category", ""),
                            ev.get("type", ""),
                            "" if ev.get("clientID") is None else ev.get("clientID"),
                            ev.get("label", ""),
                            "" if ev.get("durationMs") is None else ev.get("durationMs"),
                            json.dumps(ev.get("meta"), ensure_ascii=False) if ev.get("meta") else "",
                        ])

            sorted_sessions = sorted(
                self.sessions_by_id.values(),
                key=lambda x: float(x.get("startedAtMs") or 0),
            )
            self._atomic_write_text(
                self.sessions_json_path,
                json.dumps({"version": 1, "sessions": sorted_sessions}, ensure_ascii=False, indent=2),
            )

            sess_rows = []
            frame_rows = []
            for s in sorted_sessions:
                per_frame = s.get("perFrame") if isinstance(s.get("perFrame"), dict) else {}
                active_ms = float(s.get("activeMs") or 0)
                created = int(s.get("boxesCreated") or 0)
                modified = int(s.get("boxesModified") or 0)
                bph = round((created + modified) / (active_ms / 3600000.0), 2) if active_ms > 0 else 0.0
                sess_rows.append([
                    s.get("id", ""), s.get("startedAt", ""), s.get("endedAt", ""),
                    s.get("hostMode", ""), s.get("host", ""), s.get("annotator", ""),
                    s.get("taskId", 0), s.get("jobId", 0),
                    round(active_ms / 1000.0, 1),
                    round(float(s.get("idleMs") or 0) / 1000.0, 1),
                    round(float(s.get("awayMs") or 0) / 1000.0, 1),
                    round(float(s.get("pausedMs") or 0) / 1000.0, 1),
                    round(float(s.get("wallMs") or 0) / 1000.0, 1),
                    max(int(s.get("framesVisitedCount") or 0), len(per_frame)),
                    int(s.get("frameSwitches") or 0),
                    created, modified, int(s.get("boxesDeleted") or 0),
                    int(s.get("savesCount") or 0), int(s.get("qaJumps") or 0),
                    int(s.get("issuesResolved") or 0), int(s.get("undoCount") or 0),
                    int(s.get("totalActions") or 0), bph,
                ])
                for fk, pf in sorted(per_frame.items(), key=lambda kv: int(kv[1].get("frame") or 0) if isinstance(kv[1], dict) else 0):
                    if not isinstance(pf, dict):
                        continue
                    frame_rows.append([
                        s.get("id", ""), s.get("hostMode", ""), s.get("jobId", 0),
                        pf.get("frame", fk), pf.get("frameFilename", ""),
                        int(pf.get("visits") or 0),
                        round(float(pf.get("activeMs") or 0) / 1000.0, 1),
                        int(pf.get("actions") or 0), int(pf.get("creates") or 0),
                        int(pf.get("edits") or 0), int(pf.get("deletes") or 0),
                        int(pf.get("boxCountStart") or 0), int(pf.get("boxCountEnd") or 0),
                    ])

            self._atomic_write_text(
                self.sessions_csv_path,
                self._render_csv([
                    "sessionId", "startedAt", "endedAt", "hostMode", "host", "annotator",
                    "taskId", "jobId", "activeSec", "idleSec", "awaySec", "pausedSec",
                    "wallSec", "framesVisited", "frameSwitches", "boxesCreated", "boxesModified",
                    "boxesDeleted", "saves", "qaJumps", "issuesResolved", "undos",
                    "totalActions", "boxesPerHour",
                ], sess_rows),
            )
            self._atomic_write_text(
                self.frames_csv_path,
                self._render_csv([
                    "sessionId", "hostMode", "jobId", "frame", "frameFilename", "visits",
                    "activeSec", "actions", "creates", "edits", "deletes",
                    "boxCountStart", "boxCountEnd",
                ], frame_rows),
            )

            return {
                "ok": True,
                "log_dir": str(self.log_dir),
                "sessions_total": len(self.sessions_by_id),
                "events_added": len(new_events),
                "events_total": len(self.known_event_ids),
            }

    def summary(self) -> dict:
        with self.lock:
            return {
                "ok": True,
                "log_dir": str(self.log_dir),
                "sessions_count": len(self.sessions_by_id),
                "events_count": len(self.known_event_ids),
            }


def make_handler(data_dir: Optional[Path], worklog_store: WorklogDiskStore):
    calib_cache: Dict[str, Dict[str, dict]] = {}

    def get_root_calib() -> Dict[str, dict]:
        if data_dir is None:
            return {}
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
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "*")
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self) -> None:  # noqa: N802
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "*")
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            if parsed.path == "/health":
                seqs = (
                    sorted(p.name for p in data_dir.glob("sequence_*") if (p / "calib.json").is_file())
                    if (data_dir is not None and data_dir.is_dir())
                    else []
                )
                has_root = bool(data_dir is not None and (data_dir / "calib.json").is_file())
                wsum = worklog_store.summary()
                self._send_json(200, {
                    "status": "ok",
                    "data_dir_exists": bool(data_dir is not None and data_dir.is_dir()),
                    "sequences": seqs,
                    "root_calib": has_root,
                    "worklog_enabled": True,
                    "log_dir": wsum["log_dir"],
                    "sessions_count": wsum["sessions_count"],
                    "events_count": wsum["events_count"],
                })
                return
            if parsed.path == "/api/vf3d/worklog/summary":
                self._send_json(200, worklog_store.summary())
                return
            if parsed.path == "/api/vf3d/calib":
                if data_dir is None:
                    self._send_json(404, {"error": "No --data calib directory configured"})
                    return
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

        def do_POST(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            if parsed.path != "/api/vf3d/worklog":
                self._send_json(404, {"error": "Not found"})
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length <= 0 or length > 25 * 1024 * 1024:
                self._send_json(400, {"error": "Invalid Content-Length (1B..25MB)"})
                return
            try:
                raw_bytes = self.rfile.read(length)
                payload = json.loads(raw_bytes.decode("utf-8"))
            except Exception as exc:
                self._send_json(400, {"error": f"Invalid JSON payload: {exc}"})
                return
            res = worklog_store.ingest(payload)
            self._send_json(200 if res.get("ok") else 400, res)

        def log_message(self, format: str, *args) -> None:  # noqa: A002
            return

    return CalibHandler


def main() -> int:
    parser = argparse.ArgumentParser(description="Serve camera calib.json & persist CVAT 3D Pro worklogs to local disk")
    parser.add_argument("--data", default="", help="Optional directory containing sequence_*/calib.json or a root calib.json")
    parser.add_argument("--log-dir", default="./cvat3dpro_logs", help="Directory to store persistent worklog JSONL/CSV files (default: ./cvat3dpro_logs)")
    parser.add_argument("--port", type=int, default=5055, help="HTTP port (default: 5055)")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    args = parser.parse_args()

    data_dir: Optional[Path] = None
    if str(args.data or "").strip():
        data_dir = Path(args.data).expanduser().resolve()
        if not data_dir.is_dir():
            raise SystemExit(f"Directory not found: {data_dir}")

    log_dir = Path(args.log_dir).expanduser().resolve()
    worklog_store = WorklogDiskStore(log_dir)

    server = ThreadingHTTPServer((args.host, args.port), make_handler(data_dir, worklog_store))
    calib_msg = f"Calib={data_dir}" if data_dir else "Calib=disabled"
    print(f"[CVAT 3D Pro Server] {calib_msg} | Logs={log_dir} on http://{args.host}:{args.port} (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
