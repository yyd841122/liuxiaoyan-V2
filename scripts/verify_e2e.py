#!/usr/bin/env python3
"""Safe end-to-end verification using a temporary profile (never modifies real user profiles)."""

from __future__ import annotations

import json
import sys
import urllib.request

BASE = "http://127.0.0.1:8000"


def req(path: str, method: str = "GET", payload: object = None):
    url = BASE + path
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if data else {}
    r = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(r, timeout=10) as resp:
        return resp.status, {k.lower(): v for k, v in resp.headers.items()}, resp.read()


def main() -> int:
    # 1. Health check
    st, _, body = req("/api/health")
    health = json.loads(body)
    assert st == 200 and health["ok"] and health["storage"] == "local-disk", f"Health failed: {health}"
    print("[PASS] /api/health -> local-disk persistence active")

    # 2. Create temporary profile for isolation check (never touches real profiles)
    tmp_id = "_e2e_tmp_iso"
    req("/api/profiles", "POST", {"id": tmp_id, "name": "E2E临时校验", "avatar": "🧪", "defaultBookId": "yl_2024_7a"})
    try:
        st, _, _ = req(f"/api/profiles/{tmp_id}/state", "PUT", {"version": 2, "stats": {"xp": 77}})
        assert st == 200
        _, _, t_body = req(f"/api/profiles/{tmp_id}/state")
        assert json.loads(t_body)["state"]["stats"]["xp"] == 77
        print("[PASS] Isolated profile state save/load verified")
    finally:
        req(f"/api/profiles/{tmp_id}", "DELETE")

    # 3. Verify static routes, updated CSS/JS modules, books & WASM headers
    for path, expected_ct in [
        ("/p/junior_7/", "text/html"),
        ("/p/senior_1/", "text/html"),
        ("/p/junior_7/books/catalog.json", "application/json"),
        ("/p/junior_7/books/yilin/yl_2024_7a.json", "application/json"),
        ("/p/senior_1/books/yilin/yl_hs_b1.json", "application/json"),
        ("/p/junior_7/app/ui-app.js", "javascript"),
        ("/p/junior_7/app/learning-engine.js", "javascript"),
        ("/p/junior_7/app/style.css", "text/css"),
        ("/p/junior_7/index.wasm", "application/wasm"),
    ]:
        st, hdrs, raw = req(path)
        ct = hdrs.get("content-type", "")
        assert st == 200 and expected_ct in ct and len(raw) > 0, f"Failed {path}: {st} {ct}"
    print("[PASS] All routes, upgraded UI assets, books & WASM headers verified")
    return 0


if __name__ == "__main__":
    sys.exit(main())
