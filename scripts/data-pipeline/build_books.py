#!/usr/bin/env python3
"""
Builds docs/books/catalog.json and per-book JSON files for on-demand browser loading.
Includes:
- Jiangsu Yilin 2024 New Edition Junior High (7A & 7B deeply curated + 8A-9B starter)
- Jiangsu Yilin Oxford Old Edition Junior High (7A curated + 7B-9B catalog)
- Jiangsu Yilin New Edition Senior High (Book 1 & Book 2 deeply curated + Book 3 & XB1-XB4 starter)
- Original CET-4 / CET-6 / KY books mirrored for unified catalog browsing
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
DOCS_BOOKS = ROOT / "docs" / "books"
YILIN_DIR = DOCS_BOOKS / "yilin"
GODOT_BOOKS = ROOT / "godot" / "data" / "books"

sys.path.insert(0, str(HERE))
from data_junior_7 import build_junior_starter_books, build_yl_2024_7a, build_yl_2024_7b, build_yl_old_7a  # noqa: E402
from data_senior_1 import build_senior_starter_books, build_yl_hs_b1, build_yl_hs_b2  # noqa: E402


def summarize_units(rows: list[dict]) -> list[dict]:
    order = []
    by_unit: dict[str, dict] = {}
    for idx, r in enumerate(rows):
        r["frequency"] = idx + 1
        u = r["unit"]
        if u not in by_unit:
            order.append(u)
            by_unit[u] = {
                "unit": u,
                "title": r.get("unitTitle", u),
                "total": 0,
                "words": 0,
                "phrases": 0,
                "patterns": 0,
                "grammar": 0,
            }
        meta = by_unit[u]
        meta["total"] += 1
        et = r.get("entryType", "word")
        if et == "word":
            meta["words"] += 1
        elif et == "phrase":
            meta["phrases"] += 1
        elif et == "pattern":
            meta["patterns"] += 1
        elif et == "grammar":
            meta["grammar"] += 1
    return [by_unit[u] for u in order]


def write_json(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def main() -> None:
    YILIN_DIR.mkdir(parents=True, exist_ok=True)

    yilin_books_data: dict[str, list[dict]] = {
        "yl_2024_7a": build_yl_2024_7a(),
        "yl_2024_7b": build_yl_2024_7b(),
        "yl_old_7a": build_yl_old_7a(),
        "yl_hs_b1": build_yl_hs_b1(),
        "yl_hs_b2": build_yl_hs_b2(),
    }
    yilin_books_data.update(build_junior_starter_books())
    yilin_books_data.update(build_senior_starter_books())

    # Old edition 7B-9B lightweight mirrors of unit skeletons so new & old versions coexist cleanly
    old_specs = {
        "yl_old_7b": [
            ("Unit 1", "Dream homes", "palace", "n. 宫殿，皇宫", "/ˈpæləs/", "next to a restaurant", "Would you like to live in a ___?", "palace", ["flat", "town", "country"]),
            ("Unit 2", "Neighbours", "helpful", "adj. 乐于助人的", "/ˈhelpfl/", "be helpful to sb.", "Volunteers in our neighbourhood are always kind and ___.", "helpful", ["careful", "wonderful", "useful"]),
        ],
        "yl_old_8a": [
            ("Unit 1", "Friends", "honest", "adj. 诚实的", "/ˈɒnɪst/", "an honest boy (冠词用 an!)", "Max is an ___ boy and he never tells lies.", "honest", ["humorous", "generous", "patient"]),
            ("Unit 2", "School life", "mixed", "adj. 男女混合的", "/mɪkst/", "a mixed school 混合学校", "Woodland School is a ___ school near London.", "mixed", ["foreign", "British", "daily"]),
        ],
        "yl_old_8b": [
            ("Unit 1", "Past and present", "married", "adj. 已婚的", "/ˈmærid/", "get married 结婚", "Mr Chen got ___ in 1965 and moved two blocks away.", "married", ["lonely", "primary", "narrow"]),
        ],
        "yl_old_9a": [
            ("Unit 1", "Know yourself", "curious", "adj. 好奇的", "/ˈkjʊəriəs/", "be curious about 对……好奇", "Billy is ___ about everything and likes asking questions.", "curious", ["modest", "careless", "creative"]),
        ],
        "yl_old_9b": [
            ("Unit 1", "Asia", "tiring", "adj. 令人疲劳的", "/ˈtaɪərɪŋ/", "tiring(饰物) vs tired(饰人)", "Climbing the Great Wall is ___ but exciting.", "tiring", ["tired", "amazing", "eastern"]),
        ],
    }
    from data_junior_7 import item
    for bid, specs in old_specs.items():
        yilin_books_data[bid] = [
            item(bid, u, ut, "word", w, m, ph, "n./adj.",
                 f"Yilin Oxford Old Edition {u} key word.", f"译林牛津旧版 {u}（{ut}）核心词条。",
                 [col], [], [], f"译林旧版 {u} 重点词条与搭配。", "可按数据管线继续扩充旧版完整词表。",
                 {"sentence": sent, "answer": ans, "distractors": dist})
            for (u, ut, w, m, ph, col, sent, ans, dist) in specs
        ]

    # Write all Yilin books
    for bid, rows in yilin_books_data.items():
        write_json(YILIN_DIR / f"{bid}.json", rows)

    # Mirror original exam books (CET4/CET6/KY) into docs/books/ with Unit chunking (every 100 words)
    orig_catalog = json.loads((GODOT_BOOKS / "catalog.json").read_text(encoding="utf-8"))
    exam_entries = []
    for ob in orig_catalog:
        src = GODOT_BOOKS / f"{ob['id']}.json"
        raw = json.loads(src.read_text(encoding="utf-8"))
        # Add unit labels (Group 1..N) without modifying original godot/ files
        converted = []
        for idx, w in enumerate(raw):
            grp = idx // 100 + 1
            converted.append({
                "id": f"{ob['id']}_{w['id']}",
                "rawId": w["id"],
                "pack": ob["id"],
                "unit": f"Group {grp}",
                "unitTitle": f"第 {grp} 组（词频 {idx // 100 * 100 + 1}–{min((idx // 100 + 1) * 100, len(raw))}）",
                "entryType": "word",
                "word": w["word"],
                "phonetic": w.get("phonetic", ""),
                "pos": "",
                "meaning": w.get("meaning", ""),
                "example": w.get("example", ""),
                "translation": w.get("translation", ""),
                "collocations": [],
                "wordForms": [],
                "confusables": [],
                "grammarNote": "",
                "examTip": f"原版 {ob['name']} 词库词条（可同步切换至原版 Godot 战场）。",
                "frequency": w.get("frequency", idx + 1),
            })
        write_json(DOCS_BOOKS / f"{ob['id']}.json", converted)
        exam_entries.append({
            "id": ob["id"],
            "name": ob["name"],
            "code": ob["id"].upper(),
            "stage": "exam",
            "grade": "大学考试",
            "term": "全册",
            "status": "complete",
            "badge": "原版保留",
            "description": "保留原版词库，支持同步学堂（艾宾浩斯+费曼）及原版 Godot 战斗。",
            "path": f"books/{ob['id']}.json",
            "count": len(converted),
            "units": summarize_units(converted),
            "godotCompatible": True,
        })

    def make_yilin_meta(bid, name, code, stage, grade, term, status, badge, desc):
        rows = yilin_books_data[bid]
        return {
            "id": bid,
            "name": name,
            "code": code,
            "stage": stage,
            "grade": grade,
            "term": term,
            "status": status,
            "badge": badge,
            "description": desc,
            "path": f"books/yilin/{bid}.json",
            "count": len(rows),
            "units": summarize_units(rows),
            "godotCompatible": False,
        }

    catalog = {
        "version": 2,
        "stages": [
            {"id": "junior_new", "name": "初中 · 译林2024新版", "short": "初中新版", "desc": "江苏省 2024 义务教育新课标译林版（优先精编初一 7A/7B）"},
            {"id": "junior_old", "name": "初中 · 译林牛津旧版", "short": "初中旧版", "desc": "译林牛津旧版 7A–9B 并存支持，兼容过渡期年级"},
            {"id": "senior", "name": "高中 · 译林新教材", "short": "高中全套", "desc": "江苏高中必修 1–3 + 选择性必修 1–4 全套（优先精编高一必修一/二）"},
            {"id": "exam", "name": "大学考试 · 原版保留", "short": "四六级/考研", "desc": "保留原有四级、六级、考研词书"},
        ],
        "books": [
            # Junior New 2024
            make_yilin_meta("yl_2024_7a", "七年级上册（2024新版）", "YL-2024 / 7A", "junior_new", "七年级", "上册", "curated", "一期精编",
                            "完整覆盖 Unit 1–8：核心词汇 + 重点短语 + 教材句型 + 江苏初一必考语法精讲。"),
            make_yilin_meta("yl_2024_7b", "七年级下册（2024新版）", "YL-2024 / 7B", "junior_new", "七年级", "下册", "curated", "一期精编",
                            "完整覆盖 Unit 1–8（Home ~ Wonderland）：含序数词、将来时、冠词、过去时精讲。"),
            make_yilin_meta("yl_2024_8a", "八年级上册（2024新版）", "YL-2024 / 8A", "junior_new", "八年级", "上册", "starter", "目录就绪",
                            "已建立 Unit 1–4 同步骨架与核心词，可按数据管线持续扩充。"),
            make_yilin_meta("yl_2024_8b", "八年级下册（2024新版）", "YL-2024 / 8B", "junior_new", "八年级", "下册", "starter", "目录就绪",
                            "已建立同步单元骨架与核心词，可按需持续扩充。"),
            make_yilin_meta("yl_2024_9a", "九年级上册（2024新版）", "YL-2024 / 9A", "junior_new", "九年级", "上册", "starter", "目录就绪",
                            "已建立同步单元骨架与核心词，衔接江苏中考冲刺。"),
            make_yilin_meta("yl_2024_9b", "九年级下册（2024新版）", "YL-2024 / 9B", "junior_new", "九年级", "下册", "starter", "目录就绪",
                            "已建立同步单元骨架与核心词，中考总复习扩展预留。"),

            # Junior Old
            make_yilin_meta("yl_old_7a", "七年级上册（译林旧版）", "YL-OLD / 7A", "junior_old", "七年级", "上册", "curated", "经典并存",
                            "保留经典 Eddie & Hobo 体系 Unit 1–6 核心词与高频短语。"),
            make_yilin_meta("yl_old_7b", "七年级下册（译林旧版）", "YL-OLD / 7B", "junior_old", "七年级", "下册", "starter", "目录就绪",
                            "译林牛津旧版 7B 同步骨架与核心词。"),
            make_yilin_meta("yl_old_8a", "八年级上册（译林旧版）", "YL-OLD / 8A", "junior_old", "八年级", "上册", "starter", "目录就绪",
                            "译林牛津旧版 8A 同步骨架与核心词。"),
            make_yilin_meta("yl_old_8b", "八年级下册（译林旧版）", "YL-OLD / 8B", "junior_old", "八年级", "下册", "starter", "目录就绪",
                            "译林牛津旧版 8B 同步骨架与核心词。"),
            make_yilin_meta("yl_old_9a", "九年级上册（译林旧版）", "YL-OLD / 9A", "junior_old", "九年级", "上册", "starter", "目录就绪",
                            "译林牛津旧版 9A 同步骨架与核心词。"),
            make_yilin_meta("yl_old_9b", "九年级下册（译林旧版）", "YL-OLD / 9B", "junior_old", "九年级", "下册", "starter", "目录就绪",
                            "译林牛津旧版 9B 同步骨架与核心词。"),

            # Senior High (All 7 Books)
            make_yilin_meta("yl_hs_b1", "高中必修第一册（译林）", "YL-HS / B1", "senior", "高一", "必修一", "curated", "一期精编",
                            "完整覆盖 Unit 1–4：含高考高频词族、地道短语、倒装句型与定语从句精讲。"),
            make_yilin_meta("yl_hs_b2", "高中必修第二册（译林）", "YL-HS / B2", "senior", "高一", "必修二", "curated", "一期精编",
                            "完整覆盖 Unit 1–4：含主谓一致、进行/完成被动语态、分词与情态动词进阶。"),
            make_yilin_meta("yl_hs_b3", "高中必修第三册（译林）", "YL-HS / B3", "senior", "高一", "必修三", "starter", "目录就绪",
                            "涵盖 Unit 1–4 主题单元与高考核心词汇，支持持续扩充。"),
            make_yilin_meta("yl_hs_xb1", "选择性必修第一册（译林）", "YL-HS / XB1", "senior", "高二", "选必一", "starter", "目录就绪",
                            "Food matters / Universal Language / Art of Painting / Exploring Poetry。"),
            make_yilin_meta("yl_hs_xb2", "选择性必修第二册（译林）", "YL-HS / XB2", "senior", "高二", "选必二", "starter", "目录就绪",
                            "Mass media / Sports culture / Fit for life / Living with technology。"),
            make_yilin_meta("yl_hs_xb3", "选择性必修第三册（译林）", "YL-HS / XB3", "senior", "高二/高三", "选必三", "starter", "目录就绪",
                            "Wish you were here / Out of this world / Back to the past / Heritage sites。"),
            make_yilin_meta("yl_hs_xb4", "选择性必修第四册（译林）", "YL-HS / XB4", "senior", "高三", "选必四", "starter", "目录就绪",
                            "Honesty / Understanding each other / Careers / Never too old to learn。"),

            # Original Exam Books
            *exam_entries,
        ],
    }

    write_json(DOCS_BOOKS / "catalog.json", catalog)
    print(f"Built catalog.json with {len(catalog['books'])} books across {len(catalog['stages'])} stages.")
    for b in catalog["books"]:
        if b["stage"] != "exam":
            print(f"  - [{b['stage']}] {b['id']}: {b['count']} items, {len(b['units'])} units ({b['badge']})")


if __name__ == "__main__":
    main()
