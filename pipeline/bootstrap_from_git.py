#!/usr/bin/env python3
"""
Zero-API Local Workspace Bootstrapper (`$0.00` offline):
  Reconstructs the gitignored `work/` directory (upright 2800px/1150px page WebPs, 2400px/1200px spread WebPs,
  cropped figure plates, static_api JSON shards, and SQLite 3.45 FTS5 search database) directly from the
  git-tracked raw camera files (`Downloads/Oct 14, 2026/*.HEIC`) and committed corpus JSONs (`archive_data/*`).

Usage after `git clone`:
    pip install pillow pillow-heif opencv-python-headless numpy fastapi uvicorn
    python3 pipeline/bootstrap_from_git.py
    python3 pipeline/serve_edition.py   # or: python3 start_offline.py (zero-dep stdlib server)
"""
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "archive_data"
WORK_DIR = REPO_ROOT / "work"
OCR_ALL_DIR = WORK_DIR / "ocr_runs" / "all"
PAGES_2800_DIR = WORK_DIR / "pages_2800"
PLATES_DIR = WORK_DIR / "plates_cropped"


def hydrate_ocr_records() -> list[dict]:
    ocr_bundle_path = DATA_DIR / "all_ocr_double_keyed.json"
    if not ocr_bundle_path.is_file():
        raise FileNotFoundError(f"Missing {ocr_bundle_path}")
    bundle = json.loads(ocr_bundle_path.read_text(encoding="utf-8"))
    pages = bundle.get("pages", [])
    OCR_ALL_DIR.mkdir(parents=True, exist_ok=True)
    written = 0
    for rec in pages:
        pid = rec["page_id"]
        out_f = OCR_ALL_DIR / f"{pid}.json"
        if not out_f.is_file():
            out_f.write_text(json.dumps(rec, ensure_ascii=False, indent=2), encoding="utf-8")
            written += 1
    print(f"[1/4] Hydrated {len(pages)} per-page OCR records in work/ocr_runs/all/ ({written} newly written).")
    return pages


def ensure_master_page_webps():
    existing = len(list(PAGES_2800_DIR.glob("*.webp"))) if PAGES_2800_DIR.is_dir() else 0
    if existing >= 1005:
        print(f"[2/4] Found all {existing} upright 2800px page scans in work/pages_2800/ (skipping HEIC decode).")
        return
    triage_thumbs = WORK_DIR / "triage_thumbs"
    if not triage_thumbs.is_dir() or len(list(triage_thumbs.glob("*.jpg"))) < 900:
        print("[2a/4] Rendering 1024px triage thumbnails from Downloads/Oct 14, 2026/*.HEIC...")
        subprocess.run([sys.executable, str(REPO_ROOT / "pipeline" / "step1_local_prep.py")], check=True)
    print("[2b/4] Rendering all 1,005 upright 2800px single-page & 2400px spread WebPs...")
    subprocess.run([sys.executable, str(REPO_ROOT / "pipeline" / "step2_prepare_pages.py"), "--all"], check=True)


def ensure_cropped_plates(pages: list[dict]):
    PLATES_DIR.mkdir(parents=True, exist_ok=True)
    created = 0
    total_figs = 0
    for rec in pages:
        figs = rec.get("figures") or []
        if not figs:
            continue
        total_figs += len(figs)
        missing = [fg for fg in figs if not (REPO_ROOT / fg.get("plate_webp", "")).is_file()]
        if not missing:
            continue
        src_rel = rec.get("full_scan_webp") if any(fg.get("spans_across_gutter") for fg in missing) else rec.get("page_webp")
        page_img_path = REPO_ROOT / (rec.get("page_webp") or "")
        spread_img_path = REPO_ROOT / (rec.get("full_scan_webp") or "")
        for fg in missing:
            box = fg.get("box_2d_1000")
            plate_rel = fg.get("plate_webp")
            if not box or len(box) != 4 or not plate_rel:
                continue
            use_path = spread_img_path if (fg.get("spans_across_gutter") and spread_img_path.is_file()) else page_img_path
            if not use_path.is_file():
                continue
            with Image.open(use_path) as im:
                w, h = im.size
                ymin, xmin, ymax, xmax = [float(v) for v in box]
                y0 = max(0, int(round((ymin - 8) / 1000.0 * h)))
                x0 = max(0, int(round((xmin - 8) / 1000.0 * w)))
                y1 = min(h, int(round((ymax + 8) / 1000.0 * h)))
                x1 = min(w, int(round((xmax + 8) / 1000.0 * w)))
                if x1 > x0 + 20 and y1 > y0 + 20:
                    target_p = REPO_ROOT / plate_rel
                    target_p.parent.mkdir(parents=True, exist_ok=True)
                    im.crop((x0, y0, x1, y1)).save(target_p, format="WEBP", quality=88, method=2)
                    created += 1
    print(f"[3/4] Verified {total_figs} cropped visual plates in work/plates_cropped/ ({created} newly cropped).")


def build_shards_and_fts():
    print("[4/4] Building fast WebP pyramid (pages_1150, spreads_1200, plates_900), static_api shards, and SQLite FTS5 DB...")
    subprocess.run([sys.executable, str(REPO_ROOT / "pipeline" / "build_turbo_index.py")], check=True)


def main():
    pages = hydrate_ocr_records()
    ensure_master_page_webps()
    ensure_cropped_plates(pages)
    build_shards_and_fts()
    print("\nBootstrap complete! Start the server with:")
    print("  python3 pipeline/serve_edition.py   # FastAPI async server on http://127.0.0.1:8420")
    print("  python3 start_offline.py            # Zero-dependency stdlib server on http://127.0.0.1:8420")


if __name__ == "__main__":
    main()
