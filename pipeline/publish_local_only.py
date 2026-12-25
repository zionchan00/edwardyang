#!/usr/bin/env python3
"""
Zero-API Local Edition Publisher & Translation Chunk Exporter:
  - Strictly offline (ZERO httpx calls, ZERO GEMINI_API_KEY / ANTHROPIC_API_KEY usage).
  - Reads all completed work/ocr_runs/all/*.json files, runs align_book_pages() and stitch_book_into_works(),
    merges all cached translations from work/translation_cache/*.json, writes any untranslated 12-unit chunks
    to work/pending_translation_chunks.json (for subscription subagents or local Codex CLI), and atomically
    publishes archive_data/all_ocr_double_keyed.json + archive_data/all_digital_edition.json.
"""
import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "pipeline"))

from step3_align_and_translate import align_book_pages, load_human_edits, stitch_book_into_works  # noqa: E402

DATA_DIR = REPO_ROOT / "archive_data"
OCR_OUT_DIR = REPO_ROOT / "work" / "ocr_runs" / "all"
TRANS_CACHE_DIR = REPO_ROOT / "work" / "translation_cache"
PENDING_CHUNKS_FILE = REPO_ROOT / "work" / "pending_translation_chunks.json"
PROGRESS_FILE = DATA_DIR / "extraction_progress.json"

BOOK_ORDER = [
    "book5_cinedossier",
    "tfai_brochure_or_sketch",
    "book1b_selected_writings",
    "book3_hkiff_one_and_only",
    "book1a_retrospective_2023",
    "book2_singapore_yellow_2011",
    "book4_revisited_red",
]


def atomic_write_json(path: Path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def chunk_cache_path(chunk_units: list[dict]) -> Path:
    cache_key = "_".join(u["unit_id"] for u in chunk_units)
    digest = hashlib.sha256(cache_key.encode("utf-8")).hexdigest()[:12]
    return TRANS_CACHE_DIR / f"{digest}_{chunk_units[0]['unit_id']}.json"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--include-partial", action="store_true", help="Include partially OCRed books too")
    args = ap.parse_args()

    TRANS_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    all_pages_manifest = json.loads((DATA_DIR / "all_pages.json").read_text(encoding="utf-8"))
    manifest_counts: dict[str, int] = {}
    for p in all_pages_manifest:
        b = p["assigned_book"]
        manifest_counts[b] = manifest_counts.get(b, 0) + 1

    completed_records = []
    for p in all_pages_manifest:
        f = OCR_OUT_DIR / f"{p['page_id']}.json"
        if f.exists():
            try:
                rec = json.loads(f.read_text(encoding="utf-8"))
                if "canonical_blocks" in rec:
                    completed_records.append(rec)
            except Exception:
                continue

    tiers: dict[str, int] = {}
    by_stratum: dict[str, dict] = {}
    for r in completed_records:
        t = r["review_tier"]
        tiers[t] = tiers.get(t, 0) + 1
        st = r.get("assigned_book", "unknown")
        acc = by_stratum.setdefault(st, {"pages": 0, "total_chars": 0, "disputed_chars": 0})
        acc["pages"] += 1
        acc["total_chars"] += r["double_key_metrics"]["total_substantive_chars"]
        acc["disputed_chars"] += r["double_key_metrics"]["disputed_substantive_chars"]

    for st, v in by_stratum.items():
        v["disagreement_rate_pct"] = round(100.0 * v["disputed_chars"] / max(1, v["total_chars"]), 3)

    atomic_write_json(DATA_DIR / "all_ocr_double_keyed.json", {
        "mode": "all",
        "total_pages": len(completed_records),
        "target_total_pages": len(all_pages_manifest),
        "review_tier_counts": tiers,
        "stratum_disagreement_stats": by_stratum,
        "pages": completed_records,
    })

    edits = load_human_edits()
    by_book: dict[str, list[dict]] = {}
    for r in completed_records:
        by_book.setdefault(r["assigned_book"], []).append(r)

    book_editions = []
    coverage_tables = []
    ordered_keys = [b for b in BOOK_ORDER if b in by_book] + [b for b in by_book if b not in BOOK_ORDER]

    for book_id in ordered_keys:
        b_pages = by_book[book_id]
        expected_n = manifest_counts.get(book_id, len(b_pages))
        if not args.include_partial and len(b_pages) < max(1, int(expected_n * 0.99)):
            continue
        aligned, cov = align_book_pages(b_pages, book_id)
        coverage_tables.append(cov)
        works = stitch_book_into_works(aligned, book_id, edits)
        book_editions.append({
            "book_id": book_id,
            "coverage": cov,
            "works": works,
            "aligned_pages_summary": [
                {
                    "page_id": p["page_id"],
                    "source_image_id": p["source_image_id"],
                    "printed_folio": p.get("printed_folio"),
                    "running_header": p.get("running_header"),
                    "page_role": p.get("page_role"),
                    "review_tier": p.get("review_tier"),
                    "page_webp": p["page_webp"],
                    "full_scan_webp": p["full_scan_webp"],
                }
                for p in aligned
            ],
        })

    merged_trans: dict[str, dict] = {}
    pending_chunks = []
    for b_ed in book_editions:
        for w in b_ed["works"]:
            translatable = [u for u in w["units"] if u["role"] != "archive_hiatus"]
            for start in range(0, len(translatable), 12):
                chunk = translatable[start : start + 12]
                cfile = chunk_cache_path(chunk)
                loaded = False
                if cfile.exists():
                    try:
                        d = json.loads(cfile.read_text(encoding="utf-8"))
                        if len(d) >= len(chunk):
                            merged_trans.update(d)
                            loaded = True
                    except Exception:
                        pass
                if not loaded:
                    prev_ctx = translatable[max(0, start - 2) : start]
                    pending_chunks.append({
                        "cache_file": str(cfile.relative_to(REPO_ROOT)),
                        "book_id": b_ed["book_id"],
                        "work_id": w["work_id"],
                        "work_title": w["title"],
                        "prev_context": [{"source_text": u["text"]} for u in prev_ctx],
                        "units": [
                            {
                                "unit_id": u["unit_id"],
                                "role": u["role"],
                                "source_lang": u["lang"],
                                "source_text": u["text"],
                            }
                            for u in chunk
                        ],
                    })

    atomic_write_json(PENDING_CHUNKS_FILE, pending_chunks)

    for b_ed in book_editions:
        for w in b_ed["works"]:
            for u in w["units"]:
                uid = u["unit_id"]
                t_item = merged_trans.get(uid, {})
                if u["lang"] in ("zh_trad", "zh_simp"):
                    u["zh_text"] = u["text"]
                    u["en_text"] = t_item.get("en_text", "")
                    u["primary_script"] = u["lang"]
                    u["translation_status"] = "unreviewed_machine_draft" if u["en_text"] else "pending_translation"
                elif u["lang"] == "en":
                    u["en_text"] = u["text"]
                    u["zh_text"] = t_item.get("zh_text", "")
                    u["primary_script"] = "en"
                    u["translation_status"] = "unreviewed_machine_draft" if u["zh_text"] else "pending_translation"
                else:
                    u["zh_text"] = t_item.get("zh_text") or u["text"]
                    u["en_text"] = t_item.get("en_text") or u["text"]
                    u["primary_script"] = "mixed"
                    u["translation_status"] = "unreviewed_machine_draft"

                t_edit_key = f"trans:{uid}"
                if t_edit_key in edits:
                    if "en_text" in edits[t_edit_key]:
                        u["en_text"] = edits[t_edit_key]["en_text"]
                    if "zh_text" in edits[t_edit_key]:
                        u["zh_text"] = edits[t_edit_key]["zh_text"]
                    u["translation_status"] = "human_verified"

    pub_pages_n = sum(b["coverage"]["logical_page_count"] for b in book_editions)
    atomic_write_json(DATA_DIR / "all_digital_edition.json", {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "mode": "all",
        "published_pages": pub_pages_n,
        "ocr_completed_pages": len(completed_records),
        "target_total_pages": len(all_pages_manifest),
        "translation_model": "gemini-4-neon + subscription_agent",
        "ocr_double_key_models": ["gemini-4-neon", "claude-sonnet-5-5", "gemini-4-carbon", "subscription_agent"],
        "coverage_by_book": coverage_tables,
        "books": book_editions,
    })

    state_str = "completed" if (len(completed_records) >= len(all_pages_manifest) and len(pending_chunks) == 0) else "running"
    atomic_write_json(PROGRESS_FILE, {
        "state": state_str,
        "target_total_pages": len(all_pages_manifest),
        "ocr_completed_pages": len(completed_records),
        "published_pages": pub_pages_n,
        "published_books": [b["book_id"] for b in book_editions],
        "pending_translation_chunks": len(pending_chunks),
        "current_book": None if state_str == "completed" else "book4_revisited_red",
        "phase": "done" if state_str == "completed" else f"subscription_mode ({len(completed_records)}/{len(all_pages_manifest)}p, {len(pending_chunks)} chunks pending, $0 API)",
        "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    })
    print(f"Published {pub_pages_n} edition pages across {len(book_editions)} volumes | OCR={len(completed_records)}/{len(all_pages_manifest)} | Pending trans chunks={len(pending_chunks)} ($0 API)")


if __name__ == "__main__":
    main()
