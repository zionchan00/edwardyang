#!/usr/bin/env python3
"""
Step 3: Post-OCR Sequence Alignment, Printed-Page Coverage Table, Cohesive Essay/Section Stitching
(with Hiatus Guardrails), Non-Destructive Human Edit Overlay (human_edits.jsonl), and
Glossary-Locked 8-Paragraph Chunked Translation using Gemini 4 Neon.
"""
import argparse
import asyncio
import json
import os
import re
import ssl
import time
from pathlib import Path

import httpx

REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "archive_data"
TRANS_CACHE_DIR = REPO_ROOT / "work" / "translation_cache"
HUMAN_EDITS_FILE = DATA_DIR / "human_edits.jsonl"


def load_human_edits() -> dict[str, dict]:
    """Load append-only human_edits.jsonl overlay; latest edit for each target_key wins."""
    edits: dict[str, dict] = {}
    if not HUMAN_EDITS_FILE.exists():
        return edits
    for line in HUMAN_EDITS_FILE.read_text().splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
            key = obj.get("target_key")
            if key:
                edits[key] = obj
        except Exception:
            continue
    return edits


def parse_int_folio(val: str | None) -> int | None:
    if not val:
        return None
    m = re.search(r"\b(\d{1,3})\b", str(val))
    if not m:
        return None
    n = int(m.group(1))
    return n if 1 <= n <= 600 else None


def clean_and_infer_folios(pages: list[dict]) -> list[int | None]:
    """
    Use full-res OCR printed_folio (never low-res triage hints) and reject single-page
    thumb-occluded digit outliers (e.g. [62, 3, 64] -> 63, or [34, 15, 36] -> 35)
    when surrounding pages form an exact monotonic progression!
    """
    raw = [parse_int_folio(p.get("printed_folio")) for p in pages]
    n = len(raw)
    cleaned = list(raw)

    # Pass 1: exact sandwich interpolation [f-1, outlier_or_None, f+1]
    for i in range(1, n - 1):
        left_f, right_f = cleaned[i - 1], cleaned[i + 1]
        if left_f is not None and right_f is not None and right_f - left_f == 2:
            expected = left_f + 1
            if cleaned[i] != expected:
                cleaned[i] = expected
                pages[i]["inferred_folio"] = str(expected)

    # Pass 2: wider linear progression check (radius 3) to reject isolated thumb-clipped digits
    for i in range(n):
        if cleaned[i] is None:
            continue
        preds = []
        for d in (-3, -2, -1, 1, 2, 3):
            j = i + d
            if 0 <= j < n and cleaned[j] is not None:
                preds.append(cleaned[j] - d)
        if len(preds) >= 3:
            preds.sort()
            med = preds[len(preds) // 2]
            agree_neighbors = sum(1 for pr in preds if abs(pr - med) <= 1)
            if agree_neighbors >= 3 and abs(cleaned[i] - med) >= 4:
                cleaned[i] = med
                pages[i]["inferred_folio"] = str(med)

    # Pass 3: fill remaining None when sandwiched [f-1, None, f+1] after outlier cleanup
    for i in range(1, n - 1):
        if cleaned[i] is None and cleaned[i - 1] is not None and cleaned[i + 1] is not None:
            if cleaned[i + 1] - cleaned[i - 1] == 2:
                cleaned[i] = cleaned[i - 1] + 1
                pages[i]["inferred_folio"] = str(cleaned[i])

    return cleaned


def align_book_pages(pages: list[dict], book_id: str) -> tuple[list[dict], dict]:
    """
    Align logical pages into true front-to-back reading sequence using full-res OCR folios,
    outlier-resistant linear progression, Book 1B reverse-spread pair restoration, and Book 1A
    front-cover / half-title healing without disturbing prefaces, TOCs, or interior divider spreads.
    """
    numbered = [(idx, parse_int_folio(p.get("printed_folio"))) for idx, p in enumerate(pages)]
    numbered = [(idx, fn) for idx, fn in numbered if fn is not None]
    descending_pairs = sum(1 for k in range(len(numbered) - 1) if numbered[k][1] > numbered[k + 1][1])
    ascending_pairs = sum(1 for k in range(len(numbered) - 1) if numbered[k][1] < numbered[k + 1][1])
    is_globally_reversed = (len(numbered) >= 3) and (descending_pairs > ascending_pairs * 1.5)

    ordered = list(reversed(pages)) if is_globally_reversed else list(pages)

    if is_globally_reversed:
        # Dos-à-dos cover at index 0 of reversed Book 1B (IMG_1972) is the volume's front cover, not back_cover
        if ordered and ordered[0].get("page_role") == "back_cover" and parse_int_folio(ordered[0].get("printed_folio")) is None:
            ordered[0]["page_role"] = "front_cover"
        # Fix local adjacent spread-pair inversions (e.g. Book 1B's p.9 shot after p.8 in reverse -> p.8 before p.9)
        for _ in range(3):
            for j in range(len(ordered) - 1):
                if ordered[j].get("page_role") in ("front_cover", "title_page", "toc") or ordered[j + 1].get("page_role") in ("front_cover", "title_page", "toc"):
                    continue
                fa = parse_int_folio(ordered[j].get("printed_folio"))
                fb = parse_int_folio(ordered[j + 1].get("printed_folio"))
                if fa is not None and fb is not None and fa > fb and abs(fa - fb) <= 3:
                    ordered[j], ordered[j + 1] = ordered[j + 1], ordered[j]
        final_pages = ordered
    else:
        # In forward-shot books, preserve natural physical order (Prefaces before TOC, interior blank/colored
        # separator pages beside section dividers, and end-of-book dust jackets at the back), EXCEPT:
        # 1) If front_cover was photographed 1-4 frames into the book (Book 1A IMG_1749 after IMG_1747-1748),
        #    move it to index 0.
        # 2) If a stray unnumbered half-title/title_page sits at the very end (Book 1A IMG_1973), place it
        #    right after the front cover.
        early_covers = [
            p for idx, p in enumerate(ordered[:6])
            if p.get("page_role") == "front_cover" and parse_int_folio(p.get("printed_folio")) is None
        ]
        stray_tail_titles = [
            p for idx, p in enumerate(ordered[max(6, len(ordered) - 3) :])
            if p.get("page_role") == "title_page" and parse_int_folio(p.get("printed_folio")) is None
        ]
        hoisted_ids = {p["page_id"] for p in early_covers + stray_tail_titles}
        rest = [p for p in ordered if p["page_id"] not in hoisted_ids]
        final_pages = early_covers + stray_tail_titles + rest

        # Normalize roles of interior blank separator pages and end-of-book dust-jacket foldouts
        total_n = len(final_pages)
        for idx, p in enumerate(final_pages):
            r = p.get("page_role", "content")
            if idx >= max(8, total_n - 8) and r in ("front_cover", "flap_or_endpaper", "brochure"):
                p["page_role"] = "jacket_foldout"
            elif 6 < idx < max(8, total_n - 8) and r in ("front_cover", "flap_or_endpaper"):
                p["page_role"] = "section_divider"

    cleaned_folios = clean_and_infer_folios(final_pages)
    for p, cf in zip(final_pages, cleaned_folios):
        p["resolved_folio_int"] = cf
        if cf is not None and not p.get("printed_folio"):
            p["printed_folio"] = f"[{cf}]"
        elif cf is not None and parse_int_folio(p.get("printed_folio")) != cf:
            p["raw_ocr_folio_before_fix"] = p.get("printed_folio")
            p["printed_folio"] = f"{cf}"

    seen_folios = sorted({cf for cf in cleaned_folios if cf is not None})
    folio_counts: dict[int, list[str]] = {}
    for p, cf in zip(final_pages, cleaned_folios):
        if cf is not None:
            folio_counts.setdefault(cf, []).append(p["page_id"])

    missing_ranges = []
    if len(seen_folios) >= 2:
        for k in range(len(seen_folios) - 1):
            a_f, b_f = seen_folios[k], seen_folios[k + 1]
            if b_f - a_f > 1:
                missing_ranges.append(f"{a_f + 1}" if b_f - a_f == 2 else f"{a_f + 1}–{b_f - 1}")

    duplicates = {str(fn): pids for fn, pids in folio_counts.items() if len(pids) > 1}
    coverage = {
        "book_id": book_id,
        "logical_page_count": len(final_pages),
        "was_globally_reversed_in_camera": is_globally_reversed,
        "predominant_direction": "horizontal_ltr",
        "min_visible_folio": seen_folios[0] if seen_folios else None,
        "max_visible_folio": seen_folios[-1] if seen_folios else None,
        "visible_folio_count": len(seen_folios),
        "missing_folio_ranges_between_captured": missing_ranges,
        "duplicate_folios": duplicates,
    }
    return final_pages, coverage


def stitch_book_into_works(aligned_pages: list[dict], book_id: str, edits: dict[str, dict]) -> list[dict]:
    """
    Group aligned pages into cohesive Works (Covers/Frontmatter, TOC, Essays, Interviews, Portfolios),
    joining split mid-sentence paragraphs ONLY when adjacent pages have no folio gap and compatible headers,
    and inserting explicit Archive Hiatus markers whenever pages were skipped mid-work!
    """
    works: list[dict] = []
    current_work: dict | None = None
    prev_folio: int | None = None
    prev_header: str | None = None

    OPENER_ROLES = {"part_title", "essay_title"}

    def start_new_work(title: str, kind: str, page: dict):
        nonlocal current_work
        wid = f"{book_id}_w{len(works) + 1:02d}"
        current_work = {
            "work_id": wid,
            "book_id": book_id,
            "kind": kind,
            "title": title,
            "byline": None,
            "source_pages": [page["page_id"]],
            "folio_span": [page.get("printed_folio")] if page.get("printed_folio") else [],
            "units": [],
            "figures": [],
        }
        works.append(current_work)

    total_aligned = len(aligned_pages)
    for p_idx, page in enumerate(aligned_pages):
        pid = page["page_id"]
        role = page.get("page_role", "content")
        cur_folio = page.get("resolved_folio_int")
        cur_header = (page.get("running_header") or "").strip()
        blocks = page.get("canonical_blocks", [])

        # Attach page figures with provenance
        page_figs = [
            {
                **fig,
                "source_page_id": pid,
                "source_image_id": page["source_image_id"],
                "printed_folio": page.get("printed_folio"),
                "full_scan_webp": page["full_scan_webp"],
            }
            for fig in page.get("figures", [])
        ]

        # Decide if page starts a new top-level work (Cover / TOC / Colophon)
        if p_idx <= 6 and role in ("front_cover", "title_page", "flap_or_endpaper") and (current_work is None or current_work["kind"] != "front_matter"):
            start_new_work("Front Cover & Title Pages", "front_matter", page)
        elif p_idx <= 45 and role == "toc" and (current_work is None or current_work["kind"] != "toc"):
            start_new_work("目錄 / Table of Contents", "toc", page)
        elif p_idx >= max(2, total_aligned - 10) and role in ("colophon", "back_cover", "jacket_foldout") and (current_work is None or current_work["kind"] != "back_matter"):
            start_new_work("Colophon, Dust Jacket & Back Cover", "back_matter", page)
        elif current_work is None or current_work["kind"] in ("front_matter", "toc"):
            first_title = next((b["text"] for b in blocks if b.get("role") in OPENER_ROLES), None)
            start_new_work(first_title or cur_header or f"Section ({pid})", "essay_or_section", page)
        else:
            # Check running_header change when no explicit essay_title appears (e.g. skipped opening page!)
            has_opener_block = any(b.get("role") in OPENER_ROLES for b in blocks)
            if (
                not has_opener_block
                and cur_header
                and prev_header
                and cur_header != prev_header
                and "/" in cur_header
                and "/" in prev_header
                and cur_header.split("/")[-1].strip() != prev_header.split("/")[-1].strip()
            ):
                start_new_work(cur_header, "essay_or_section", page)

        assert current_work is not None
        if pid not in current_work["source_pages"]:
            current_work["source_pages"].append(pid)
        if page.get("printed_folio"):
            current_work["folio_span"].append(page["printed_folio"])

        # Detect skipped-page gap inside an ongoing work!
        has_folio_gap = (
            prev_folio is not None
            and cur_folio is not None
            and cur_folio - prev_folio > 1
            and p_idx > 0
            and aligned_pages[p_idx - 1]["page_id"] in current_work["source_pages"]
        )
        if has_folio_gap:
            gap_label = f"{prev_folio + 1}" if cur_folio - prev_folio == 2 else f"{prev_folio + 1}–{cur_folio - 1}"
            current_work["units"].append({
                "unit_id": f"{pid}_hiatus",
                "role": "archive_hiatus",
                "lang": "meta",
                "text": f"[Archive Hiatus: Printed page(s) {gap_label} were not photographed in original session]",
                "provenance": [{"page_id": pid, "source_image_id": page["source_image_id"], "folio": page.get("printed_folio")}],
                "review_tier": "amber_adjudicated",
            })

        for b_idx, b in enumerate(blocks):
            b_role = b.get("role", "paragraph")
            b_text = b.get("text", "").strip()
            if not b_text:
                continue

            # Apply any human edit overlay to block text
            block_key = f"block:{pid}:{b_idx}"
            if block_key in edits and "edited_text" in edits[block_key]:
                b_text = edits[block_key]["edited_text"]

            # New essay_title / part_title mid-page or top-of-page starts a fresh Work (unless current_work is empty!)
            if b_role in OPENER_ROLES and len(current_work["units"]) > 0 and current_work["kind"] == "essay_or_section":
                start_new_work(b_text, "essay_or_section", page)
                assert current_work is not None

            if b_role == "byline" and not current_work["byline"]:
                current_work["byline"] = b_text

            # Seamless cross-page mid-sentence merge (ONLY if no folio gap, compatible lang, and previous unit ended mid-sentence!)
            prev_unit = current_work["units"][-1] if current_work["units"] else None
            can_merge = (
                b_idx == 0
                and not has_folio_gap
                and prev_unit is not None
                and prev_unit.get("ends_mid_sentence", False)
                and (b.get("starts_mid_sentence", False) or b_role in ("paragraph", "qa_answer"))
                and prev_unit["role"] in ("paragraph", "qa_answer")
                and prev_unit["lang"] == b.get("lang", "zh_trad")
            )
            prov_entry = {
                "page_id": pid,
                "block_index": b_idx,
                "source_image_id": page["source_image_id"],
                "folio": page.get("printed_folio"),
                "page_webp": page["page_webp"],
                "full_scan_webp": page["full_scan_webp"],
                "review_tier": page.get("review_tier", "green_exact_consensus"),
            }
            if can_merge:
                joiner = " " if b.get("lang") == "en" else ""
                prev_unit["text"] = prev_unit["text"].rstrip() + joiner + b_text.lstrip()
                prev_unit["ends_mid_sentence"] = bool(b.get("ends_mid_sentence", False))
                prev_unit["stitched_across_pages"] = True
                prev_unit["provenance"].append(prov_entry)
                if page.get("review_tier") == "red_needs_human":
                    prev_unit["review_tier"] = "red_needs_human"
            else:
                uid = f"{pid}_b{b_idx:02d}"
                current_work["units"].append({
                    "unit_id": uid,
                    "role": b_role,
                    "lang": b.get("lang", "zh_trad"),
                    "text": b_text,
                    "starts_mid_sentence": bool(b.get("starts_mid_sentence", False)),
                    "ends_mid_sentence": bool(b.get("ends_mid_sentence", False)),
                    "stitched_across_pages": False,
                    "provenance": [prov_entry],
                    "review_tier": "human_verified" if block_key in edits else page.get("review_tier", "green_exact_consensus"),
                    "dispute_windows": page.get("double_key_metrics", {}).get("dispute_windows", []) if b_idx == 0 else [],
                })

        current_work["figures"].extend(page_figs)
        if cur_folio is not None:
            prev_folio = cur_folio
        if cur_header:
            prev_header = cur_header

    return works


async def translate_chunk_gemini(
    sem: asyncio.Semaphore,
    client: httpx.AsyncClient,
    work_title: str,
    chunk_units: list[dict],
    prev_context: list[dict],
    glossary_text: str,
    api_key: str,
    progress: dict,
) -> dict[str, dict]:
    """Translate a locked window of <=12 units bidirectionally (Chinese -> English, English -> Traditional Chinese)
    using Gemini 4 Neon, enforcing exact 1:1 unit_id mapping."""
    import hashlib
    cache_key = "_".join(u["unit_id"] for u in chunk_units)
    digest = hashlib.sha256(cache_key.encode("utf-8")).hexdigest()[:12]
    cache_file = TRANS_CACHE_DIR / f"{digest}_{chunk_units[0]['unit_id']}.json"
    if cache_file.exists():
        try:
            d = json.loads(cache_file.read_text())
            if len(d) == len(chunk_units):
                progress["done"] += 1
                return d
        except Exception:
            pass

    items_in = [
        {"unit_id": u["unit_id"], "role": u["role"], "source_lang": u["lang"], "source_text": u["text"]}
        for u in chunk_units
    ]
    ctx_in = [{"source_text": u["text"]} for u in prev_context[-2:]]

    prompt = f"""You are translating archival film scholarship, interviews, and primary-source writings by and about Taiwanese filmmaker Edward Yang (楊德昌) for university film scholars.
Work Title: {work_title}

Canonical Glossary (follow strictly):
{glossary_text}

Preceding Context (read-only, do NOT include in output):
{json.dumps(ctx_in, ensure_ascii=False)}

Units to Translate ({len(items_in)} items — you MUST return all {len(items_in)} items with matching `unit_id`!):
{json.dumps(items_in, ensure_ascii=False, indent=2)}

Rules:
1. Return ONLY a JSON object: {{"translations": [{{"unit_id": string, "en_text": string, "zh_text": string}}]}} with EXACTLY {len(items_in)} entries.
2. If `source_lang` is Chinese (`zh_trad` or `zh_simp`), keep `zh_text` empty `""` (since source is already Chinese) and write a faithful, natural, literary scholarly English translation in `en_text` (never summarize, condense, or drop clauses; preserve `<del>...</del>` and `[?]` markers if present).
3. If `source_lang` is English (`en`), keep `en_text` empty `""` and write a faithful Traditional Chinese (`繁體中文`) scholarly translation in `zh_text`.
4. If `source_lang` is `mixed` (e.g. bilingual title/caption), provide clean standalone `en_text` and `zh_text`."""

    async with sem:
        for attempt in range(6):
            try:
                r = await client.post(
                    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}"},
                    json={
                        "model": "gemini-4-neon",
                        "reasoning_effort": "low",
                        "response_format": {"type": "json_object"},
                        "max_tokens": 12288,
                        "messages": [{"role": "user", "content": prompt}],
                    },
                )
                if r.status_code == 429 or r.status_code >= 500:
                    await asyncio.sleep(6.0 * (attempt + 1))
                    continue
                r.raise_for_status()
                raw = r.json()["choices"][0]["message"]["content"].strip()
                if raw.startswith("```"):
                    raw = re.sub(r"^```(?:json)?\s*", "", raw)
                    raw = re.sub(r"\s*```$", "", raw)
                parsed = json.loads(raw)
                arr = parsed.get("translations", [])
                by_uid = {item["unit_id"]: item for item in arr if "unit_id" in item}
                if len(by_uid) == len(items_in):
                    cache_file.write_text(json.dumps(by_uid, ensure_ascii=False, indent=2))
                    progress["done"] += 1
                    if progress["done"] % 10 == 0 or progress["done"] == progress["total"]:
                        print(f"  Translated {progress['done']}/{progress['total']} chunks ({time.time()-progress['t0']:.1f}s)", flush=True)
                    return by_uid
            except Exception as e:
                if attempt == 5:
                    print(f"  Translation warning on {chunk_units[0]['unit_id']}: {e}", flush=True)
                await asyncio.sleep(3.0 * (attempt + 1))
    return {}


async def async_main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["pilot", "all"], default="pilot")
    args = ap.parse_args()

    TRANS_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    ocr_data = json.loads((DATA_DIR / f"{args.mode}_ocr_double_keyed.json").read_text())
    glossary = json.loads((DATA_DIR / "glossary.json").read_text())
    glossary_compact = json.dumps(glossary, ensure_ascii=False)
    edits = load_human_edits()

    # Group pages by assigned_book
    by_book: dict[str, list[dict]] = {}
    for p in ocr_data["pages"]:
        by_book.setdefault(p["assigned_book"], []).append(p)

    book_editions = []
    coverage_tables = []

    ssl_ctx = ssl.create_default_context(cafile=os.environ.get("SSL_CERT_FILE"))
    sem = asyncio.Semaphore(3)

    for book_id, b_pages in sorted(by_book.items()):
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
                    "printed_folio": p.get("printed_folio") or p.get("triage_folio_hint"),
                    "running_header": p.get("running_header"),
                    "page_role": p.get("page_role"),
                    "review_tier": p.get("review_tier"),
                    "page_webp": p["page_webp"],
                    "full_scan_webp": p["full_scan_webp"],
                }
                for p in aligned
            ],
        })

    # Queue 12-unit chunked Gemini 4 Neon translations across all works
    limits = httpx.Limits(max_connections=25, max_keepalive_connections=20)
    async with httpx.AsyncClient(verify=ssl_ctx, timeout=120.0, limits=limits) as client:
        chunk_jobs = []
        for b_ed in book_editions:
            for w in b_ed["works"]:
                translatable = [u for u in w["units"] if u["role"] != "archive_hiatus"]
                for start in range(0, len(translatable), 12):
                    chunk = translatable[start : start + 12]
                    prev_ctx = translatable[max(0, start - 2) : start]
                    chunk_jobs.append((w, chunk, prev_ctx))

        progress = {"done": 0, "total": len(chunk_jobs), "t0": time.time()}
        print(f"Translating {len(chunk_jobs)} locked 12-unit chunks via Gemini 4 Neon...", flush=True)
        results = await asyncio.gather(
            *(
                translate_chunk_gemini(
                    sem,
                    client,
                    w["title"],
                    chunk,
                    prev_ctx,
                    glossary_compact,
                    os.environ["GEMINI_API_KEY"],
                    progress,
                )
                for w, chunk, prev_ctx in chunk_jobs
            )
        )

        merged_trans: dict[str, dict] = {}
        for res_map in results:
            merged_trans.update(res_map)

        # Attach translations & overlay human translation edits if present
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

    edition_out = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "mode": args.mode,
        "translation_model": "gemini-4-neon",
        "ocr_double_key_models": ["gemini-4-neon", "claude-sonnet-5-5", "claude-opus-5-5"],
        "coverage_by_book": coverage_tables,
        "books": book_editions,
    }
    out_file = DATA_DIR / f"{args.mode}_digital_edition.json"
    out_file.write_text(json.dumps(edition_out, ensure_ascii=False, indent=2))
    print(f"Saved complete stitched & translated edition -> {out_file}!")
    print("Coverage summary:", json.dumps(coverage_tables, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    asyncio.run(async_main())
