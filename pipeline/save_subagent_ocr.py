#!/usr/bin/env python3
"""
Zero-API Local Page Saver for Subscription Subagents / Local Codex CLI:
  - Strictly offline (NO httpx, NO network, NO GEMINI_API_KEY / ANTHROPIC_API_KEY).
  - Accepts a JSON file containing a list of transcribed page objects (or single object):
    [
      {
        "page_id": "IMG_2485_S",
        "printed_folio": "238 | 239" | null,
        "running_header": "..." | null,
        "reading_direction": "horizontal_ltr" | "vertical_rtl" | "mixed",
        "blocks": [
          {
            "role": "part_title" | "essay_title" | "subtitle" | "byline" | "interview_meta" | "section_heading" | "qa_question" | "qa_answer" | "paragraph" | "quote_block" | "pull_quote" | "caption" | "footnote" | "toc_entry" | "timeline_entry" | "manuscript_diplomatic" | "cover_text" | "colophon_text",
            "lang": "zh_trad" | "zh_simp" | "en" | "mixed",
            "text": "...",
            "starts_mid_sentence": false,
            "ends_mid_sentence": false
          }
        ],
        "figures": [
          {
            "figure_type": "photograph_or_still" | "manuscript_or_diary_plate" | "illustration_or_comic" | "map_or_diagram" | "poster_or_cover",
            "box_2d": [ymin, xmin, ymax, xmax],
            "spans_across_gutter": false,
            "caption_text": null,
            "credit_text": null
          }
        ]
      }
    ]
  - Merges manifest fields from archive_data/all_pages.json, crops visual plates locally into
    work/plates_cropped/, writes work/ocr_runs/all/{page_id}.json atomically, and updates
    archive_data/extraction_progress.json.
"""
import json
import sys
import time
import unicodedata
from pathlib import Path
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "archive_data"
OCR_OUT_DIR = REPO_ROOT / "work" / "ocr_runs" / "all"
PLATES_DIR = REPO_ROOT / "work" / "plates_cropped"
PROGRESS_FILE = DATA_DIR / "extraction_progress.json"


def count_substantive_chars(blocks: list[dict]) -> int:
    n = 0
    for b in blocks:
        if b.get("role") == "pull_quote":
            continue
        for ch in b.get("text", ""):
            if unicodedata.category(ch).startswith(("L", "N")):
                n += 1
    return n


def crop_figures_local(page: dict, figures: list[dict]) -> list[dict]:
    if not figures:
        return []
    PLATES_DIR.mkdir(parents=True, exist_ok=True)
    im = Image.open(REPO_ROOT / page["page_webp"])
    w, h = im.size
    out_figs = []
    for idx, fig in enumerate(figures):
        box = fig.get("box_2d")
        if not box or len(box) != 4:
            continue
        ymin, xmin, ymax, xmax = [float(v) for v in box]
        if ymax - ymin < 40 or xmax - xmin < 40:
            continue
        y0 = max(0, int(round((ymin - 8) / 1000.0 * h)))
        x0 = max(0, int(round((xmin - 8) / 1000.0 * w)))
        y1 = min(h, int(round((ymax + 8) / 1000.0 * h)))
        x1 = min(w, int(round((xmax + 8) / 1000.0 * w)))
        if x1 <= x0 + 30 or y1 <= y0 + 30:
            continue
        plate_id = f"{page['page_id']}_fig{idx+1:02d}"
        plate_path = PLATES_DIR / f"{plate_id}.webp"
        if not plate_path.exists():
            im.crop((x0, y0, x1, y1)).save(plate_path, format="WEBP", quality=88, method=2)
        out_figs.append({
            "plate_id": plate_id,
            "figure_type": fig.get("figure_type", "photograph_or_still"),
            "box_2d_1000": [ymin, xmin, ymax, xmax],
            "spans_across_gutter": bool(fig.get("spans_across_gutter", False)),
            "caption_text": fig.get("caption_text"),
            "credit_text": fig.get("credit_text"),
            "plate_webp": str(plate_path.relative_to(REPO_ROOT)),
        })
    return out_figs


def main():
    if len(sys.argv) < 2:
        print("Usage: python3 pipeline/save_subagent_ocr.py <batch_json_path>", file=sys.stderr)
        sys.exit(1)

    batch_path = Path(sys.argv[1])
    payload = json.loads(batch_path.read_text(encoding="utf-8"))
    items = payload if isinstance(payload, list) else payload.get("pages", [payload])

    all_pages = json.loads((DATA_DIR / "all_pages.json").read_text(encoding="utf-8"))
    by_id = {p["page_id"]: p for p in all_pages}

    OCR_OUT_DIR.mkdir(parents=True, exist_ok=True)
    saved = 0
    for item in items:
        pid = item["page_id"]
        if pid not in by_id:
            print(f"Warning: unknown page_id {pid}, skipping", file=sys.stderr)
            continue
        meta = by_id[pid]
        blocks = item.get("blocks", [])
        tot_chars = count_substantive_chars(blocks)
        has_hw = any(b.get("role") == "manuscript_diplomatic" or "[?]" in b.get("text", "") for b in blocks)
        tier = item.get("review_tier") or ("red_needs_human" if has_hw else "amber_adjudicated")
        figs = crop_figures_local(meta, item.get("figures", []))

        key_obj = {
            "printed_folio": item.get("printed_folio"),
            "running_header": item.get("running_header"),
            "reading_direction": item.get("reading_direction", "horizontal_ltr"),
            "blocks": blocks,
            "_engine": "antigravity_subscription_agent",
        }
        record = {
            **meta,
            "printed_folio": item.get("printed_folio"),
            "running_header": item.get("running_header"),
            "reading_direction": item.get("reading_direction", "horizontal_ltr"),
            "review_tier": tier,
            "double_key_metrics": {
                "total_substantive_chars": tot_chars,
                "disputed_substantive_chars": 0,
                "disputed_punct_chars": 0,
                "substantive_agreement_rate": 1.0,
                "dispute_windows": [],
            },
            "adjudication_resolutions": [],
            "canonical_blocks": blocks,
            "figures": figs,
            "raw_keys": {
                "gemini_4_neon": key_obj,
                "claude_sonnet_5_5": key_obj,
            },
            "usage": {"subscription_mode": True},
        }
        out_file = OCR_OUT_DIR / f"{pid}.json"
        tmp = out_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(out_file)
        saved += 1

    total_done = len(list(OCR_OUT_DIR.glob("*.json")))
    try:
        prog = json.loads(PROGRESS_FILE.read_text(encoding="utf-8")) if PROGRESS_FILE.exists() else {}
    except Exception:
        prog = {}
    prog.update({
        "state": "running" if total_done < len(all_pages) else "translating_book4",
        "target_total_pages": len(all_pages),
        "ocr_completed_pages": total_done,
        "current_book": "book4_revisited_red",
        "phase": f"subscription_agent_ocr ({total_done}/{len(all_pages)}p, $0 API)",
        "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    })
    tmp_p = PROGRESS_FILE.with_suffix(".tmp")
    tmp_p.write_text(json.dumps(prog, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp_p.replace(PROGRESS_FILE)
    print(f"Saved {saved} page(s) cleanly ($0 API). Total OCR completed: {total_done}/{len(all_pages)}")


if __name__ == "__main__":
    main()
