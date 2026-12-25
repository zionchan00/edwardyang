#!/usr/bin/env python3
"""
Incremental Full-Corpus Orchestrator (pipeline/run_all_books.py):
  - Processes all primary archive pages book-by-book in ascending size order:
      1. book5_cinedossier
      2. tfai_brochure_or_sketch
      3. book1b_selected_writings
      4. book3_hkiff_one_and_only
      5. book1a_retrospective_2023
      6. book2_singapore_yellow_2011
      7. book4_revisited_red
  - Reuses all cached pages in work/ocr_runs/all/ and cached translations in work/translation_cache/.
  - Atomically publishes archive_data/all_ocr_double_keyed.json, archive_data/all_digital_edition.json,
    and archive_data/extraction_progress.json after every 35 pages and after every completed book,
    so completed books appear LIVE in the web app immediately!
"""
import argparse
import asyncio
import json
import os
import ssl
import sys
import time
from pathlib import Path

import httpx

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "pipeline"))

from step2_double_key_ocr import process_one_page  # noqa: E402
from step3_align_and_translate import (  # noqa: E402
    align_book_pages,
    load_human_edits,
    stitch_book_into_works,
    translate_chunk_gemini,
)

DATA_DIR = REPO_ROOT / "archive_data"
OCR_OUT_DIR = REPO_ROOT / "work" / "ocr_runs" / "all"
TRANS_CACHE_DIR = REPO_ROOT / "work" / "translation_cache"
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


def atomic_write_json(path: Path, data: dict):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def write_progress(state_dict: dict):
    state_dict["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    atomic_write_json(PROGRESS_FILE, state_dict)


async def safe_process_page(
    sem_g: asyncio.Semaphore,
    sem_c: asyncio.Semaphore,
    sem_opus: asyncio.Semaphore,
    client: httpx.AsyncClient,
    page: dict,
    gemini_key: str,
    anthropic_key: str,
    progress: dict,
    live_status: dict,
) -> dict | None:
    for outer_try in range(4):
        try:
            res = await process_one_page(
                sem_g,
                sem_c,
                client,
                page,
                OCR_OUT_DIR,
                gemini_key,
                anthropic_key,
                progress,
                sem_opus=sem_opus,
            )
            live_status["ocr_completed_pages"] = len(list(OCR_OUT_DIR.glob("*.json")))
            if progress["done"] % 6 == 0:
                write_progress(live_status)
            return res
        except Exception as e:
            wait_s = 12.0 * (outer_try + 1)
            print(f"  [Retry {outer_try+1}/4] {page['page_id']} hit {e}; sleeping {wait_s}s...", flush=True)
            await asyncio.sleep(wait_s)
    print(f"  [SKIP-FOR-NOW] {page['page_id']} failed after outer retries.", flush=True)
    live_status.setdefault("failed_pages", []).append(page["page_id"])
    return None


async def publish_completed_pages(
    all_pages_manifest: list[dict],
    client: httpx.AsyncClient,
    sem_trans: asyncio.Semaphore,
    glossary_compact: str,
    gemini_key: str,
    live_status: dict,
):
    """Collect all completed page JSONs on disk, align & stitch books, translate any new chunks,
    and atomically publish all_ocr_double_keyed.json + all_digital_edition.json."""
    completed_records = []
    for p in all_pages_manifest:
        f = OCR_OUT_DIR / f"{p['page_id']}.json"
        if f.exists():
            try:
                rec = json.loads(f.read_text())
                if "canonical_blocks" in rec:
                    completed_records.append(rec)
            except Exception:
                continue

    if not completed_records:
        return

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

    ocr_summary_out = {
        "mode": "all",
        "total_pages": len(completed_records),
        "target_total_pages": len(all_pages_manifest),
        "review_tier_counts": tiers,
        "stratum_disagreement_stats": by_stratum,
        "pages": completed_records,
    }
    atomic_write_json(DATA_DIR / "all_ocr_double_keyed.json", ocr_summary_out)

    # Count manifest target pages per book so we only stitch & translate volumes once complete
    manifest_counts: dict[str, int] = {}
    for p in all_pages_manifest:
        b = p["assigned_book"]
        manifest_counts[b] = manifest_counts.get(b, 0) + 1

    # Align & stitch per book (only completed books unless allow_partial=True at final sweep)
    edits = load_human_edits()
    by_book: dict[str, list[dict]] = {}
    for r in completed_records:
        by_book.setdefault(r["assigned_book"], []).append(r)

    book_editions = []
    coverage_tables = []
    ordered_book_keys = [b for b in BOOK_ORDER if b in by_book] + [b for b in by_book if b not in BOOK_ORDER]

    for book_id in ordered_book_keys:
        b_pages = by_book[book_id]
        expected_n = manifest_counts.get(book_id, len(b_pages))
        if not live_status.get("allow_partial_books", False) and len(b_pages) < max(1, int(expected_n * 0.98)):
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

    # Translate any uncached 12-unit chunks across published books
    chunk_jobs = []
    for b_ed in book_editions:
        for w in b_ed["works"]:
            translatable = [u for u in w["units"] if u["role"] != "archive_hiatus"]
            for start in range(0, len(translatable), 12):
                chunk = translatable[start : start + 12]
                prev_ctx = translatable[max(0, start - 2) : start]
                chunk_jobs.append((w, chunk, prev_ctx))

    live_status["phase"] = f"translating_chunks ({len(chunk_jobs)} total chunks)"
    write_progress(live_status)

    t_prog = {"done": 0, "total": len(chunk_jobs), "t0": time.time()}
    trans_results = await asyncio.gather(
        *(
            translate_chunk_gemini(
                sem_trans,
                client,
                w["title"],
                chunk,
                prev_ctx,
                glossary_compact,
                gemini_key,
                t_prog,
            )
            for w, chunk, prev_ctx in chunk_jobs
        )
    )
    merged_trans: dict[str, dict] = {}
    for rm in trans_results:
        merged_trans.update(rm)

    for b_ed in book_editions:
        for w in b_ed["works"]:
            for u in w["units"]:
                uid = u["unit_id"]
                t_item = merged_trans.get(uid, {})
                if u["lang"] in ("zh_trad", "zh_simp"):
                    u["zh_text"] = u["text"]
                    u["en_text"] = t_item.get("en_text", "")
                    u["primary_script"] = u["lang"]
                    u["translation_status"] = "unreviewed_machine_draft"
                elif u["lang"] == "en":
                    u["en_text"] = u["text"]
                    u["zh_text"] = t_item.get("zh_text", "")
                    u["primary_script"] = "en"
                    u["translation_status"] = "unreviewed_machine_draft"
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
    edition_out = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "mode": "all",
        "published_pages": pub_pages_n,
        "ocr_completed_pages": len(completed_records),
        "target_total_pages": len(all_pages_manifest),
        "translation_model": "gemini-4-neon",
        "ocr_double_key_models": ["gemini-4-neon", "claude-sonnet-5-5", "claude-opus-5-5"],
        "coverage_by_book": coverage_tables,
        "books": book_editions,
    }
    atomic_write_json(DATA_DIR / "all_digital_edition.json", edition_out)
    live_status["published_pages"] = pub_pages_n
    live_status["ocr_completed_pages"] = len(completed_records)
    live_status["published_books"] = [b["book_id"] for b in book_editions]
    write_progress(live_status)
    print(f"  [LIVE PUBLISHED] {pub_pages_n} edition pages ({len(completed_records)}/{len(all_pages_manifest)} OCRed) across {len(book_editions)} volumes!", flush=True)


async def async_main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--books", nargs="*", default=None, help="Optional subset of book_ids to run")
    ap.add_argument("--max-pages", type=int, default=0, help="Stop cleanly after processing N uncached OCR pages (0 = all)")
    ap.add_argument("--time-budget-sec", type=int, default=400, help="Stop pulling new OCR pages after N seconds so wave exits cleanly before 600s")
    args = ap.parse_args()

    t_run_start = time.time()
    OCR_OUT_DIR.mkdir(parents=True, exist_ok=True)
    TRANS_CACHE_DIR.mkdir(parents=True, exist_ok=True)

    all_pages = json.loads((DATA_DIR / "all_pages.json").read_text())
    glossary_compact = json.dumps(json.loads((DATA_DIR / "glossary.json").read_text()), ensure_ascii=False)

    gemini_key = os.environ["GEMINI_API_KEY"]
    anthropic_key = os.environ["ANTHROPIC_API_KEY"]

    ssl_ctx = ssl.create_default_context(cafile=os.environ.get("SSL_CERT_FILE"))
    sem_g = asyncio.Semaphore(5)
    sem_c = asyncio.Semaphore(8)
    sem_opus = asyncio.Semaphore(6)
    sem_trans = asyncio.Semaphore(5)

    target_books = args.books if args.books else BOOK_ORDER
    live_status = {
        "state": "running",
        "started_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "target_total_pages": len(all_pages),
        "ocr_completed_pages": len(list(OCR_OUT_DIR.glob("*.json"))),
        "published_pages": 0,
        "current_book": None,
        "phase": "initializing",
        "failed_pages": [],
    }
    write_progress(live_status)

    processed_this_run = 0
    budget_reached = False

    limits = httpx.Limits(max_connections=45, max_keepalive_connections=35)
    async with httpx.AsyncClient(verify=ssl_ctx, timeout=140.0, limits=limits) as client:
        await publish_completed_pages(all_pages, client, sem_trans, glossary_compact, gemini_key, live_status)

        q: asyncio.Queue[dict] = asyncio.Queue()
        total_pending_all = 0
        for book_id in target_books:
            book_pages = [p for p in all_pages if p["assigned_book"] == book_id]
            pending = [p for p in book_pages if not (OCR_OUT_DIR / f"{p['page_id']}.json").exists()]
            print(f"=== BOOK: {book_id:28s} | total={len(book_pages):3d}p | pending={len(pending):3d}p ===", flush=True)
            for p in pending:
                q.put_nowait(p)
            total_pending_all += len(pending)

        if total_pending_all > 0 and (args.time_budget_sec <= 0 or (time.time() - t_run_start) < args.time_budget_sec):
            prog = {"done": 0, "total": total_pending_all, "t0": time.time()}

            async def worker():
                nonlocal processed_this_run, budget_reached
                while not q.empty():
                    if args.time_budget_sec > 0 and (time.time() - t_run_start) >= args.time_budget_sec:
                        budget_reached = True
                        break
                    if args.max_pages > 0 and processed_this_run >= args.max_pages:
                        budget_reached = True
                        break
                    try:
                        p = q.get_nowait()
                    except asyncio.QueueEmpty:
                        break
                    processed_this_run += 1
                    live_status["current_book"] = p["assigned_book"]
                    live_status["phase"] = f"double_key_ocr ({p['assigned_book']})"
                    await safe_process_page(sem_g, sem_c, sem_opus, client, p, gemini_key, anthropic_key, prog, live_status)

            await asyncio.gather(*(worker() for _ in range(6)))
            if args.time_budget_sec <= 0 or (time.time() - t_run_start) < 240:
                await publish_completed_pages(all_pages, client, sem_trans, glossary_compact, gemini_key, live_status)
        elif total_pending_all > 0:
            budget_reached = True

        if not budget_reached:
            still_missing = [p for p in all_pages if p["assigned_book"] in target_books and not (OCR_OUT_DIR / f"{p['page_id']}.json").exists()]
            if still_missing:
                print(f"\n=== FINAL RETRY SWEEP ON {len(still_missing)} PAGES ===", flush=True)
                live_status["phase"] = f"final_retry_sweep ({len(still_missing)} pages)"
                live_status["failed_pages"] = []
                live_status["allow_partial_books"] = True
                prog = {"done": 0, "total": len(still_missing), "t0": time.time()}
                await asyncio.gather(
                    *(
                        safe_process_page(sem_g, sem_c, sem_opus, client, p, gemini_key, anthropic_key, prog, live_status)
                        for p in still_missing
                    )
                )
                await publish_completed_pages(all_pages, client, sem_trans, glossary_compact, gemini_key, live_status)

    total_done_now = len(list(OCR_OUT_DIR.glob("*.json")))
    live_status["state"] = "completed" if total_done_now >= len(all_pages) else "running"
    live_status["phase"] = "done" if total_done_now >= len(all_pages) else f"wave_checkpoint ({total_done_now}/{len(all_pages)}p)"
    if total_done_now >= len(all_pages):
        live_status["current_book"] = None
    write_progress(live_status)
    print(f"\nWAVE COMPLETE in {time.time()-t_run_start:.1f}s! Processed {processed_this_run} pages ({total_done_now}/{len(all_pages)} total OCRed).", flush=True)


if __name__ == "__main__":
    asyncio.run(async_main())
