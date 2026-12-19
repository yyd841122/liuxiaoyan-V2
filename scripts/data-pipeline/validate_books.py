#!/usr/bin/env python3
"""
Validates docs/books/catalog.json and all referenced book JSON files.
Checks schema integrity, unique IDs, unit metadata, cloze/quiz consistency.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
DOCS = ROOT / "docs"
CATALOG = DOCS / "books" / "catalog.json"


def main() -> int:
    errors: list[str] = []
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    stage_ids = {s["id"] for s in catalog.get("stages", [])}
    seen_book_ids = set()

    for book in catalog.get("books", []):
        bid = book["id"]
        if bid in seen_book_ids:
            errors.append(f"Duplicate book id: {bid}")
        seen_book_ids.add(bid)
        if book["stage"] not in stage_ids:
            errors.append(f"Unknown stage '{book['stage']}' on book {bid}")
        path = DOCS / book["path"]
        if not path.exists():
            errors.append(f"Missing book file: {path}")
            continue
        rows = json.loads(path.read_text(encoding="utf-8"))
        if len(rows) != book["count"]:
            errors.append(f"Count mismatch on {bid}: catalog={book['count']} actual={len(rows)}")
        seen_ids = set()
        for r in rows:
            rid = r.get("id")
            if not rid or rid in seen_ids:
                errors.append(f"Invalid or duplicate item id '{rid}' in {bid}")
            seen_ids.add(rid)
            if not r.get("word") or not r.get("meaning"):
                errors.append(f"Missing word/meaning in {bid}:{rid}")
            if not r.get("unit"):
                errors.append(f"Missing unit in {bid}:{rid}")
            if r.get("quiz"):
                q = r["quiz"]
                if q.get("answer") not in q.get("options", []):
                    errors.append(f"Quiz answer not in options in {bid}:{rid}")
            if r.get("cloze"):
                c = r["cloze"]
                if not c.get("sentence") or not c.get("answer"):
                    errors.append(f"Incomplete cloze in {bid}:{rid}")

    if errors:
        print("VALIDATION FAILED:")
        for e in errors[:30]:
            print("  -", e)
        return 1
    print(f"VALIDATION PASSED: {len(seen_book_ids)} books verified with zero errors.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
