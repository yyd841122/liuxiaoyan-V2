#!/usr/bin/env python3
"""
Local persistence HTTP server for LiuXiaoyan Action (Jiangsu Yilin Edition).
Zero external dependencies (Python 3 standard library only).

Features:
- Serves static files from docs/ with proper MIME types (including application/wasm)
- Supports isolated per-profile URL prefix /p/<profile_id>/... so original Godot
  learning.js automatically gets a separate localStorage namespace per child
- Persists all profiles, curriculum study progress, Feynman notes, Ebbinghaus queues,
  and Godot storage snapshots atomically to local_data/profiles/<profile_id>/
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
import shutil
import socket
import sys
import time
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT_DIR = Path(__file__).resolve().parent.parent
DOCS_DIR = ROOT_DIR / "docs"
DATA_DIR = ROOT_DIR / "local_data"
PROFILES_META_FILE = DATA_DIR / "profiles.json"
PROFILES_DIR = DATA_DIR / "profiles"

PROFILE_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,48}$")

# Ensure critical web MIME types are registered
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/json", ".json")
mimetypes.add_type("audio/ogg", ".ogg")
mimetypes.add_type("application/octet-stream", ".pck")


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S%z")


def atomic_write_json(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    text = json.dumps(payload, ensure_ascii=False, indent=2)
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def read_json(path: Path, default: object):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def default_profiles() -> list[dict]:
    ts = now_iso()
    return [
        {
            "id": "junior_7",
            "name": "初一学习者",
            "avatar": "🦊",
            "stage": "junior_new",
            "gradeLabel": "初一 · 译林2024新版",
            "defaultBookId": "yl_2024_7a",
            "dailyGoal": 15,
            "createdAt": ts,
            "updatedAt": ts,
        },
        {
            "id": "senior_1",
            "name": "高一学习者",
            "avatar": "🦅",
            "stage": "senior",
            "gradeLabel": "高一 · 译林新教材",
            "defaultBookId": "yl_hs_b1",
            "dailyGoal": 20,
            "createdAt": ts,
            "updatedAt": ts,
        },
    ]


def ensure_data_store() -> None:
    PROFILES_DIR.mkdir(parents=True, exist_ok=True)
    if not PROFILES_META_FILE.exists():
        profiles = default_profiles()
        atomic_write_json(PROFILES_META_FILE, {"version": 1, "activeId": profiles[0]["id"], "profiles": profiles})


def load_profiles_doc() -> dict:
    ensure_data_store()
    doc = read_json(PROFILES_META_FILE, None)
    if not isinstance(doc, dict) or not isinstance(doc.get("profiles"), list):
        profiles = default_profiles()
        doc = {"version": 1, "activeId": profiles[0]["id"], "profiles": profiles}
        atomic_write_json(PROFILES_META_FILE, doc)
    return doc


def save_profiles_doc(doc: dict) -> None:
    atomic_write_json(PROFILES_META_FILE, doc)


def profile_folder(profile_id: str) -> Path:
    if not PROFILE_ID_RE.match(profile_id):
        raise ValueError("Invalid profile ID")
    return PROFILES_DIR / profile_id


def default_study_state(profile_id: str) -> dict:
    return {
        "version": 2,
        "profileId": profile_id,
        "selectedBookId": "",
        "currentUnits": {},
        "settings": {
            "batchSize": 8,
            "dailyGoal": 15,
            "speechRate": 0.95,
            "speechAccent": "en-GB",
            "preferredMode": "mixed",
        },
        "items": {},
        "mistakes": {},
        "feynmanNotes": {},
        "favorites": [],
        "days": {},
        "stats": {
            "xp": 0,
            "coins": 0,
            "level": 1,
            "totalCorrect": 0,
            "totalAttempts": 0,
            "bestCombo": 0,
            "masteredMistakes": 0,
            "feynmanCount": 0,
        },
        "updatedAt": now_iso(),
    }


def get_lan_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


class LocalAppHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(DOCS_DIR), **kwargs)

    def log_message(self, format: str, *args) -> None:
        sys.stderr.write(f"[server] {self.address_string()} - {format % args}\n")

    def send_json(self, data: object, status: int = HTTPStatus.OK) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if length > 20 * 1024 * 1024:
            raise ValueError("Payload too large")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8"))

    def end_headers(self) -> None:
        # Avoid stale cache for app JS/CSS/JSON during local learning
        if self.path.startswith("/app/") or self.path.startswith("/books/") or self.path.endswith(".html"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def translate_path(self, path: str) -> str:
        parsed = urlparse(path)
        clean = unquote(parsed.path)
        # Rewrite /p/<profile_id>/... -> /...
        m = re.match(r"^/p/([a-zA-Z0-9_-]{1,48})(/.*)?$", clean)
        if m:
            sub = m.group(2) or "/"
            if sub == "/":
                sub = "/index.html"
            clean = sub
        return super().translate_path(clean)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)

        if path == "/api/health":
            self.send_json({
                "ok": True,
                "storage": "local-disk",
                "dataDir": str(DATA_DIR),
                "lanIp": get_lan_ip(),
                "time": now_iso(),
            })
            return

        if path == "/api/profiles":
            doc = load_profiles_doc()
            # Attach lightweight summary per profile for switcher & parent overview
            enriched = []
            for p in doc["profiles"]:
                st = read_json(profile_folder(p["id"]) / "study_state.json", default_study_state(p["id"]))
                mistakes = st.get("mistakes", {})
                active_mistakes = [m for m in mistakes.values() if not m.get("mastered")]
                stubborn = [m for m in active_mistakes if m.get("stubborn")]
                enriched.append({
                    **p,
                    "summary": {
                        "xp": st.get("stats", {}).get("xp", 0),
                        "coins": st.get("stats", {}).get("coins", 0),
                        "level": st.get("stats", {}).get("level", 1),
                        "learnedCount": len(st.get("items", {})),
                        "activeMistakes": len(active_mistakes),
                        "stubbornMistakes": len(stubborn),
                        "feynmanNotes": len(st.get("feynmanNotes", {})),
                        "selectedBookId": st.get("selectedBookId") or p.get("defaultBookId", ""),
                    },
                })
            self.send_json({"ok": True, "activeId": doc.get("activeId"), "profiles": enriched})
            return

        if path == "/api/parent-summary":
            doc = load_profiles_doc()
            reports = []
            for p in doc["profiles"]:
                st = read_json(profile_folder(p["id"]) / "study_state.json", default_study_state(p["id"]))
                reports.append({"profile": p, "state": st})
            self.send_json({"ok": True, "reports": reports})
            return

        m_state = re.match(r"^/api/profiles/([a-zA-Z0-9_-]{1,48})/state$", path)
        if m_state:
            pid = m_state.group(1)
            st = read_json(profile_folder(pid) / "study_state.json", default_study_state(pid))
            self.send_json({"ok": True, "state": st})
            return

        m_godot = re.match(r"^/api/profiles/([a-zA-Z0-9_-]{1,48})/godot-storage$", path)
        if m_godot:
            pid = m_godot.group(1)
            gs = read_json(profile_folder(pid) / "godot_storage.json", {"files": {}})
            self.send_json({"ok": True, "files": gs.get("files", {})})
            return

        m_export = re.match(r"^/api/profiles/([a-zA-Z0-9_-]{1,48})/export$", path)
        if m_export:
            pid = m_export.group(1)
            doc = load_profiles_doc()
            prof = next((x for x in doc["profiles"] if x["id"] == pid), None)
            if not prof:
                self.send_json({"ok": False, "error": "档案不存在"}, HTTPStatus.NOT_FOUND)
                return
            st = read_json(profile_folder(pid) / "study_state.json", default_study_state(pid))
            gs = read_json(profile_folder(pid) / "godot_storage.json", {"files": {}})
            self.send_json({
                "ok": True,
                "exportType": "single-profile",
                "exportedAt": now_iso(),
                "profile": prof,
                "studyState": st,
                "godotStorage": gs.get("files", {}),
            })
            return

        if path == "/api/export-all":
            doc = load_profiles_doc()
            bundle = []
            for prof in doc["profiles"]:
                pid = prof["id"]
                st = read_json(profile_folder(pid) / "study_state.json", default_study_state(pid))
                gs = read_json(profile_folder(pid) / "godot_storage.json", {"files": {}})
                bundle.append({"profile": prof, "studyState": st, "godotStorage": gs.get("files", {})})
            self.send_json({
                "ok": True,
                "exportType": "family-all",
                "exportedAt": now_iso(),
                "activeId": doc.get("activeId"),
                "bundle": bundle,
            })
            return

        # Redirect /p/<id> without trailing slash to /p/<id>/ so relative paths work
        m_no_slash = re.match(r"^/p/([a-zA-Z0-9_-]{1,48})$", path)
        if m_no_slash:
            self.send_response(HTTPStatus.MOVED_PERMANENTLY)
            self.send_header("Location", path + "/")
            self.end_headers()
            return

        super().do_GET()

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)

        try:
            body = self.read_json_body()
        except Exception as exc:
            self.send_json({"ok": False, "error": f"JSON 解析失败: {exc}"}, HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/profiles":
            doc = load_profiles_doc()
            name = str(body.get("name", "")).strip()
            if not name:
                self.send_json({"ok": False, "error": "请输入学习者昵称"}, HTTPStatus.BAD_REQUEST)
                return
            pid = str(body.get("id", "")).strip()
            if not pid:
                pid = f"kid_{int(time.time())}"
            if not PROFILE_ID_RE.match(pid):
                self.send_json({"ok": False, "error": "档案 ID 只能包含字母、数字、下划线或连字符"}, HTTPStatus.BAD_REQUEST)
                return
            ts = now_iso()
            existing = next((x for x in doc["profiles"] if x["id"] == pid), None)
            record = {
                "id": pid,
                "name": name[:24],
                "avatar": str(body.get("avatar") or "🎓")[:4],
                "stage": str(body.get("stage") or "junior_new"),
                "gradeLabel": str(body.get("gradeLabel") or "同步学习者")[:32],
                "defaultBookId": str(body.get("defaultBookId") or "yl_2024_7a"),
                "dailyGoal": int(body.get("dailyGoal") or 15),
                "createdAt": existing["createdAt"] if existing else ts,
                "updatedAt": ts,
            }
            if existing:
                doc["profiles"] = [record if x["id"] == pid else x for x in doc["profiles"]]
            else:
                doc["profiles"].append(record)
            if body.get("setActive"):
                doc["activeId"] = pid
            save_profiles_doc(doc)
            # Ensure state file exists
            state_path = profile_folder(pid) / "study_state.json"
            if not state_path.exists():
                st = default_study_state(pid)
                st["selectedBookId"] = record["defaultBookId"]
                st["settings"]["dailyGoal"] = record["dailyGoal"]
                atomic_write_json(state_path, st)
            self.send_json({"ok": True, "profile": record, "activeId": doc.get("activeId")})
            return

        if path == "/api/profiles/active":
            doc = load_profiles_doc()
            pid = str(body.get("id", "")).strip()
            if not any(x["id"] == pid for x in doc["profiles"]):
                self.send_json({"ok": False, "error": "目标学习者档案不存在"}, HTTPStatus.NOT_FOUND)
                return
            doc["activeId"] = pid
            save_profiles_doc(doc)
            self.send_json({"ok": True, "activeId": pid})
            return

        if path == "/api/import":
            doc = load_profiles_doc()
            export_type = body.get("exportType")
            imported = []
            items_to_import = []
            if export_type == "single-profile" and isinstance(body.get("profile"), dict):
                items_to_import = [{
                    "profile": body["profile"],
                    "studyState": body.get("studyState"),
                    "godotStorage": body.get("godotStorage"),
                }]
            elif export_type == "family-all" and isinstance(body.get("bundle"), list):
                items_to_import = body["bundle"]
            else:
                self.send_json({"ok": False, "error": "不支持的备份文件格式"}, HTTPStatus.BAD_REQUEST)
                return

            for entry in items_to_import:
                prof = entry.get("profile")
                if not isinstance(prof, dict) or not PROFILE_ID_RE.match(str(prof.get("id", ""))):
                    continue
                pid = prof["id"]
                prof["updatedAt"] = now_iso()
                if any(x["id"] == pid for x in doc["profiles"]):
                    doc["profiles"] = [prof if x["id"] == pid else x for x in doc["profiles"]]
                else:
                    doc["profiles"].append(prof)
                if isinstance(entry.get("studyState"), dict):
                    atomic_write_json(profile_folder(pid) / "study_state.json", entry["studyState"])
                if isinstance(entry.get("godotStorage"), dict):
                    atomic_write_json(profile_folder(pid) / "godot_storage.json", {"files": entry["godotStorage"], "updatedAt": now_iso()})
                imported.append(pid)

            save_profiles_doc(doc)
            self.send_json({"ok": True, "imported": imported})
            return

        self.send_json({"ok": False, "error": "Not found"}, HTTPStatus.NOT_FOUND)

    def do_PUT(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)

        try:
            body = self.read_json_body()
        except Exception as exc:
            self.send_json({"ok": False, "error": f"JSON 解析失败: {exc}"}, HTTPStatus.BAD_REQUEST)
            return

        m_state = re.match(r"^/api/profiles/([a-zA-Z0-9_-]{1,48})/state$", path)
        if m_state:
            pid = m_state.group(1)
            body["profileId"] = pid
            body["updatedAt"] = now_iso()
            atomic_write_json(profile_folder(pid) / "study_state.json", body)
            self.send_json({"ok": True, "savedAt": body["updatedAt"]})
            return

        m_godot = re.match(r"^/api/profiles/([a-zA-Z0-9_-]{1,48})/godot-storage$", path)
        if m_godot:
            pid = m_godot.group(1)
            files = body.get("files", {})
            if not isinstance(files, dict):
                self.send_json({"ok": False, "error": "Invalid files map"}, HTTPStatus.BAD_REQUEST)
                return
            atomic_write_json(profile_folder(pid) / "godot_storage.json", {"files": files, "updatedAt": now_iso()})
            self.send_json({"ok": True})
            return

        self.send_json({"ok": False, "error": "Not found"}, HTTPStatus.NOT_FOUND)

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        m = re.match(r"^/api/profiles/([a-zA-Z0-9_-]{1,48})$", path)
        if not m:
            self.send_json({"ok": False, "error": "Not found"}, HTTPStatus.NOT_FOUND)
            return
        pid = m.group(1)
        doc = load_profiles_doc()
        if len(doc["profiles"]) <= 1:
            self.send_json({"ok": False, "error": "至少需保留一个学习者档案"}, HTTPStatus.BAD_REQUEST)
            return
        doc["profiles"] = [x for x in doc["profiles"] if x["id"] != pid]
        if doc.get("activeId") == pid:
            doc["activeId"] = doc["profiles"][0]["id"]
        save_profiles_doc(doc)
        folder = profile_folder(pid)
        if folder.exists():
            shutil.rmtree(folder, ignore_errors=True)
        self.send_json({"ok": True, "activeId": doc["activeId"]})


def main() -> None:
    parser = argparse.ArgumentParser(description="LiuXiaoyan Action Local Persistence Server")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--host", default="127.0.0.1", help="Use 0.0.0.0 to allow iPad/phone on same Wi-Fi")
    args = parser.parse_args()

    ensure_data_store()
    server = ThreadingHTTPServer((args.host, args.port), LocalAppHandler)
    lan_ip = get_lan_ip()
    print(f"Serving LiuXiaoyan Action (Jiangsu Yilin Edition) on http://{args.host}:{args.port}/", flush=True)
    if args.host == "0.0.0.0":
        print(f"LAN access (iPad/Phone on same Wi-Fi): http://{lan_ip}:{args.port}/", flush=True)
    print(f"Local profiles data directory: {DATA_DIR}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")


if __name__ == "__main__":
    main()
