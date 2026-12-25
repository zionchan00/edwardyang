#!/usr/bin/env python3
"""
Step 2A: Build full 933-frame catalog, retake clusters, stray/anomaly flags, and quality/re-shoot report.
Then render upright high-resolution (2800px) single-page WebP derivatives (splitting two-page spreads
at the detected spine gutter with a 3.5% safety margin) for the Pilot set (Book 5 + 20 stratified hard frames)
or the full archive.
"""
import argparse
import json
import os
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import pillow_heif
from PIL import Image, ImageOps

REPO_ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = REPO_ROOT / "Downloads" / "Oct 14, 2026"
DATA_DIR = REPO_ROOT / "archive_data"
PAGES_DIR = REPO_ROOT / "work" / "pages_2800"
SPREADS_DIR = REPO_ROOT / "work" / "spreads_2400"

CW_TO_PIL_TRANSPOSE = {
    0: None,
    90: Image.Transpose.ROTATE_270,   # 90 deg clockwise
    180: Image.Transpose.ROTATE_180,  # 180 deg
    270: Image.Transpose.ROTATE_90,   # 270 deg clockwise (90 CCW)
}


VERIFIED_RETAKE_PAIRS = {
    ("IMG_1742", "IMG_1743"),
    ("IMG_1891", "IMG_1892"),
    ("IMG_2194", "IMG_2195"),
    ("IMG_2218", "IMG_2219"),
    ("IMG_2421", "IMG_2422"),
    ("IMG_2599", "IMG_2600"),
    ("IMG_2645", "IMG_2646"),
}


def assign_canonical_books(frames: list[dict], orb_pairs: list[dict]) -> tuple[list[dict], list[dict]]:
    """
    Assign each of the 933 frames using the all-933 Gemini triage roles + verified physical
    cover-to-cover capture intervals, isolating all non-book outliers (street, OPAC screen,
    IMG_1966 library selfie, IMG_2247 blank surface), stray covers (IMG_2257, IMG_2166),
    and the 7 verified interior-crop retake pairs.
    """
    anomalies = []
    by_id = {f["image_id"]: f for f in frames}

    for f in frames:
        vt = f["vision_triage"]
        num = f["img_num"]
        role = vt.get("page_role", "content")
        sig = vt.get("book_signature", "uncertain")

        # 1. Non-book outliers verified across all 933 frames
        if not vt.get("is_book_material", True) or role == "non_book" or sig == "non_book":
            f["assigned_book"] = "outliers_non_book"
            f["is_stray_out_of_run"] = False
            anomalies.append({
                "type": "non_book_outlier",
                "image_id": f["image_id"],
                "title_clue": vt.get("running_header_or_title", "") or "Non-book capture (street / OPAC / desk selfie / blank)",
            })
            continue

        # 2. Stray out-of-run covers & repeated covers
        if f["image_id"] == "IMG_2257":
            f["assigned_book"] = "book2_singapore_yellow_2011"
            f["is_stray_out_of_run"] = True
            anomalies.append({
                "type": "stray_repeat_cover",
                "image_id": "IMG_2257",
                "frame_signature": "book2_singapore_yellow_2011",
                "title_clue": "Stray repeat shot of Book 2 Singapore back cover inside Book 4 run",
            })
            continue

        if f["image_id"] == "IMG_2166":
            f["assigned_book"] = "book2_singapore_yellow_2011"
            f["is_stray_out_of_run"] = True
            anomalies.append({
                "type": "repeat_front_cover_at_end",
                "image_id": "IMG_2166",
                "frame_signature": "book2_singapore_yellow_2011",
                "title_clue": "Repeat shot of Book 2 front cover after back cover IMG_2165",
            })
            continue

        # 3. Exact cover-to-cover physical volume intervals verified from all 933 frames
        if 1742 <= num <= 1745:
            f["assigned_book"] = "tfai_brochure_or_sketch"
        elif (1747 <= num <= 1913) or num == 1973:
            f["assigned_book"] = "book1a_retrospective_2023"
            if num in (1747, 1748):
                anomalies.append({
                    "type": "interior_pages_before_front_cover",
                    "image_id": f["image_id"],
                    "title_clue": f"Snapped before Front Cover IMG_1749 (folio {vt.get('visible_folios_upright_ltr')})",
                })
        elif 1914 <= num <= 1972:
            f["assigned_book"] = "book1b_selected_writings"
        elif 1974 <= num <= 2165:
            f["assigned_book"] = "book2_singapore_yellow_2011"
        elif 2167 <= num <= 2246:
            f["assigned_book"] = "book3_hkiff_one_and_only"
        elif 2248 <= num <= 2647:
            f["assigned_book"] = "book4_revisited_red"
        elif 2648 <= num <= 2682:
            f["assigned_book"] = "book5_cinedossier"
        else:
            f["assigned_book"] = sig

        f["is_stray_out_of_run"] = False

    # Initialize primary-take flags
    for f in frames:
        f["retake_cluster_id"] = None
        f["is_primary_take"] = (f["assigned_book"] != "outliers_non_book") and not f.get("is_stray_out_of_run", False)
        f["alternate_takes"] = []

    # Mark the 7 verified interior-page retake pairs (ranking sharpest unflagged shot primary)
    for idx, (id_a, id_b) in enumerate(sorted(VERIFIED_RETAKE_PAIRS), start=1):
        if id_a not in by_id or id_b not in by_id:
            continue
        fa, fb = by_id[id_a], by_id[id_b]

        def score(fr: dict) -> float:
            qf = fr["vision_triage"].get("quality_flags", [])
            return fr["sharpness_laplacian"] - 1000.0 * len(qf)

        best, alt = (fa, fb) if score(fa) >= score(fb) else (fb, fa)
        cid = f"retake_{idx:03d}"
        best["retake_cluster_id"] = cid
        best["is_primary_take"] = True
        best["alternate_takes"] = [alt["image_id"]]
        alt["retake_cluster_id"] = cid
        alt["is_primary_take"] = False
        alt["alternate_takes"] = [best["image_id"]]
        anomalies.append({
            "type": "verified_interior_retake",
            "cluster_id": cid,
            "primary": best["image_id"],
            "alternates": [alt["image_id"]],
        })

    return frames, anomalies


def select_pilot_frames(frames: list[dict]) -> list[dict]:
    """Select all primary frames of Book 5 + 20 stratified hard primary frames across Books 1-4."""
    primary = [f for f in frames if f.get("is_primary_take", True) and f["assigned_book"] != "outliers_non_book"]
    book5 = [f for f in primary if f["assigned_book"] == "book5_cinedossier"]
    chosen_ids = {f["image_id"] for f in book5}
    pilot_extra = []

    def pick_matching(pred, count: int, stratum_name: str):
        cands = [f for f in primary if f["image_id"] not in chosen_ids and pred(f)]
        # Space evenly across matches
        if not cands:
            return
        step = max(1, len(cands) // count)
        picked = cands[::step][:count]
        for f in picked:
            f["pilot_stratum"] = stratum_name
            chosen_ids.add(f["image_id"])
            pilot_extra.append(f)

    # 1. Handwritten manuscripts (稿紙 / diaries) across Book 1A / Book 4
    pick_matching(
        lambda f: "handwritten_manuscript" in f["vision_triage"].get("content_tags", []),
        4,
        "stratum_handwritten_manuscript",
    )
    # 2. Book 1B Selected Writings (specifically including the IMG_1965..1970 p.6/8/9 pair-inversion zone!)
    b1b_pair_zone = [
        f for f in primary
        if f["image_id"] in ("IMG_1965", "IMG_1967", "IMG_1970", "IMG_1971") and f["image_id"] not in chosen_ids
    ]
    for f in b1b_pair_zone:
        f["pilot_stratum"] = "stratum_book1b_diary_and_toc"
        chosen_ids.add(f["image_id"])
        pilot_extra.append(f)
    if len(b1b_pair_zone) < 4:
        pick_matching(
            lambda f: f["assigned_book"] == "book1b_selected_writings",
            4 - len(b1b_pair_zone),
            "stratum_book1b_writings",
        )

    # 3. Book 2 Singapore Simplified Chinese + English (4 consecutive pages to test stitching!)
    b2_cands = [f for f in primary if f["assigned_book"] == "book2_singapore_yellow_2011" and f["vision_triage"].get("page_role") == "content"]
    for f in b2_cands[20:24]:
        f["pilot_stratum"] = "stratum_book2_singapore_bilingual"
        chosen_ids.add(f["image_id"])
        pilot_extra.append(f)

    # 4. Book 3 HKIFF bilingual essays/interviews (4 consecutive pages to test stitching!)
    b3_cands = [f for f in primary if f["assigned_book"] == "book3_hkiff_one_and_only" and f["vision_triage"].get("page_role") == "content"]
    for f in b3_cands[15:19]:
        f["pilot_stratum"] = "stratum_book3_hkiff_bilingual"
        chosen_ids.add(f["image_id"])
        pilot_extra.append(f)
    # 5. Book 4 Revisited dense interviews + photo plates
    pick_matching(
        lambda f: f["assigned_book"] == "book4_revisited_red" and f["vision_triage"].get("framing") == "two_page_spread",
        4,
        "stratum_book4_oral_history_spread",
    )

    for f in book5:
        f["pilot_stratum"] = "book5_complete"

    return book5 + pilot_extra


def _compute_upright_dims(frame: dict, rot_cw: int) -> tuple[int, int]:
    w, h = frame["exif_transposed_size"]
    if rot_cw in (90, 270):
        w, h = h, w
    return w, h


def _render_frame_pages(frame: dict) -> list[dict]:
    pillow_heif.register_heif_opener()
    image_id = frame["image_id"]
    vt = frame["vision_triage"]
    rot_cw = int(vt.get("rotation_cw_to_upright", 0))
    framing = vt.get("framing", "single_page")
    role = vt.get("page_role", "content")
    gutter_pct = vt.get("gutter_x_pct_once_upright")

    full_path = SPREADS_DIR / f"{image_id}.webp"
    is_split = framing == "two_page_spread" and role not in ("front_cover", "back_cover", "jacket_foldout")

    # Fast path: if all target WebPs already exist, read header dimensions only (<0.2ms, zero HEIC decode!)
    if full_path.exists():
        if is_split:
            p_l = PAGES_DIR / f"{image_id}_L.webp"
            p_r = PAGES_DIR / f"{image_id}_R.webp"
            if p_l.exists() and p_r.exists():
                w, h = _compute_upright_dims(frame, rot_cw)
                gx = float(gutter_pct) if (gutter_pct is not None and 25 <= float(gutter_pct) <= 75) else 50.0
                overlap = 3.5
                left_x1 = min(w, int(round(w * (gx + overlap) / 100.0)))
                right_x0 = max(0, int(round(w * (gx - overlap) / 100.0)))
                folios = vt.get("visible_folios_upright_ltr", [])
                f_left = folios[0] if len(folios) >= 1 else None
                f_right = folios[1] if len(folios) >= 2 else None
                with Image.open(p_l) as im_l:
                    sz_l = list(im_l.size)
                with Image.open(p_r) as im_r:
                    sz_r = list(im_r.size)
                return [
                    {
                        "page_id": f"{image_id}_L",
                        "source_image_id": image_id,
                        "spread_side": "L",
                        "crop_box_on_upright": [0, 0, left_x1, h],
                        "upright_full_size": [w, h],
                        "page_image_size": sz_l,
                        "page_webp": str(p_l.relative_to(REPO_ROOT)),
                        "full_scan_webp": str(full_path.relative_to(REPO_ROOT)),
                        "assigned_book": frame["assigned_book"],
                        "page_role": role,
                        "triage_folio_hint": f_left,
                        "pilot_stratum": frame.get("pilot_stratum"),
                        "content_tags": vt.get("content_tags", []),
                    },
                    {
                        "page_id": f"{image_id}_R",
                        "source_image_id": image_id,
                        "spread_side": "R",
                        "crop_box_on_upright": [right_x0, 0, w, h],
                        "upright_full_size": [w, h],
                        "page_image_size": sz_r,
                        "page_webp": str(p_r.relative_to(REPO_ROOT)),
                        "full_scan_webp": str(full_path.relative_to(REPO_ROOT)),
                        "assigned_book": frame["assigned_book"],
                        "page_role": role,
                        "triage_folio_hint": f_right,
                        "pilot_stratum": frame.get("pilot_stratum"),
                        "content_tags": vt.get("content_tags", []),
                    },
                ]
        else:
            p_s = PAGES_DIR / f"{image_id}_S.webp"
            if p_s.exists():
                w, h = _compute_upright_dims(frame, rot_cw)
                folios = vt.get("visible_folios_upright_ltr", [])
                with Image.open(p_s) as im_s:
                    sz_s = list(im_s.size)
                return [
                    {
                        "page_id": f"{image_id}_S",
                        "source_image_id": image_id,
                        "spread_side": "SINGLE",
                        "crop_box_on_upright": [0, 0, w, h],
                        "upright_full_size": [w, h],
                        "page_image_size": sz_s,
                        "page_webp": str(p_s.relative_to(REPO_ROOT)),
                        "full_scan_webp": str(full_path.relative_to(REPO_ROOT)),
                        "assigned_book": frame["assigned_book"],
                        "page_role": role,
                        "triage_folio_hint": folios[0] if folios else None,
                        "pilot_stratum": frame.get("pilot_stratum"),
                        "content_tags": vt.get("content_tags", []),
                    }
                ]

    im = ImageOps.exif_transpose(Image.open(RAW_DIR / frame["filename"]))
    tp = CW_TO_PIL_TRANSPOSE.get(rot_cw)
    if tp is not None:
        im = im.transpose(tp)

    w, h = im.size
    if not full_path.exists():
        full_im = im.copy()
        full_im.thumbnail((2400, 2400), Image.Resampling.BICUBIC)
        full_im.save(full_path, format="WEBP", quality=84, method=1)

    pages = []
    if is_split:
        gx = float(gutter_pct) if (gutter_pct is not None and 25 <= float(gutter_pct) <= 75) else 50.0
        overlap = 3.5  # 3.5% spine safety overlap so zero characters clip at the crease
        left_x1 = min(w, int(round(w * (gx + overlap) / 100.0)))
        right_x0 = max(0, int(round(w * (gx - overlap) / 100.0)))

        folios = vt.get("visible_folios_upright_ltr", [])
        f_left = folios[0] if len(folios) >= 1 else None
        f_right = folios[1] if len(folios) >= 2 else None

        for side, box, vis_folio in [
            ("L", (0, 0, left_x1, h), f_left),
            ("R", (right_x0, 0, w, h), f_right),
        ]:
            crop = im.crop(box)
            crop.thumbnail((2200, 2800), Image.Resampling.BICUBIC)
            page_id = f"{image_id}_{side}"
            p_out = PAGES_DIR / f"{page_id}.webp"
            if not p_out.exists():
                crop.save(p_out, format="WEBP", quality=85, method=1)
            pages.append({
                "page_id": page_id,
                "source_image_id": image_id,
                "spread_side": side,
                "crop_box_on_upright": list(box),
                "upright_full_size": [w, h],
                "page_image_size": list(crop.size),
                "page_webp": str(p_out.relative_to(REPO_ROOT)),
                "full_scan_webp": str(full_path.relative_to(REPO_ROOT)),
                "assigned_book": frame["assigned_book"],
                "page_role": role,
                "triage_folio_hint": vis_folio,
                "pilot_stratum": frame.get("pilot_stratum"),
                "content_tags": vt.get("content_tags", []),
            })
    else:
        single = im.copy()
        single.thumbnail((2200, 2800), Image.Resampling.BICUBIC)
        page_id = f"{image_id}_S"
        p_out = PAGES_DIR / f"{page_id}.webp"
        if not p_out.exists():
            single.save(p_out, format="WEBP", quality=85, method=1)
        folios = vt.get("visible_folios_upright_ltr", [])
        pages.append({
            "page_id": page_id,
            "source_image_id": image_id,
            "spread_side": "SINGLE",
            "crop_box_on_upright": [0, 0, w, h],
            "upright_full_size": [w, h],
            "page_image_size": list(single.size),
            "page_webp": str(p_out.relative_to(REPO_ROOT)),
            "full_scan_webp": str(full_path.relative_to(REPO_ROOT)),
            "assigned_book": frame["assigned_book"],
            "page_role": role,
            "triage_folio_hint": folios[0] if folios else None,
            "pilot_stratum": frame.get("pilot_stratum"),
            "content_tags": vt.get("content_tags", []),
        })
    return pages


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["pilot", "all"], default="pilot")
    args = ap.parse_args()

    PAGES_DIR.mkdir(parents=True, exist_ok=True)
    SPREADS_DIR.mkdir(parents=True, exist_ok=True)

    triage = json.loads((DATA_DIR / "triage_933.json").read_text())
    frames, anomalies = assign_canonical_books(triage["frames"], triage["orb_retake_pairs"])

    # Summarize book counts & quality warnings
    book_counts: dict[str, int] = {}
    quality_issues = []
    for f in frames:
        b = f["assigned_book"]
        book_counts[b] = book_counts.get(b, 0) + 1
        qflags = f["vision_triage"].get("quality_flags", [])
        if qflags or f["sharpness_laplacian"] < 45.0:
            quality_issues.append({
                "image_id": f["image_id"],
                "assigned_book": b,
                "is_primary_take": f["is_primary_take"],
                "alternate_takes": f["alternate_takes"],
                "quality_flags": qflags,
                "sharpness_laplacian": f["sharpness_laplacian"],
                "glare_pct": f["glare_pct"],
            })

    catalog_out = {
        "total_frames": len(frames),
        "book_frame_counts": book_counts,
        "missing_camera_numbers": triage["missing_camera_numbers"],
        "companion_non_heic_files": triage["companion_non_heic_files"],
        "anomalies_and_retakes": anomalies,
        "quality_and_reshoot_candidates": quality_issues,
        "frames": frames,
    }
    (DATA_DIR / "catalog_933.json").write_text(json.dumps(catalog_out, ensure_ascii=False, indent=2))
    print("Saved archive_data/catalog_933.json")
    print("Book frame counts:", json.dumps(book_counts, indent=2))
    print(f"Anomalies/retakes: {len(anomalies)} | Quality warning frames: {len(quality_issues)}")

    target_frames = (
        select_pilot_frames(frames)
        if args.mode == "pilot"
        else [f for f in frames if f.get("is_primary_take", True) and f["assigned_book"] != "outliers_non_book"]
    )
    print(f"Rendering upright single-page WebPs for {len(target_frames)} frames (mode={args.mode})...")

    with ProcessPoolExecutor(max_workers=max(2, os.cpu_count() or 2)) as ex:
        nested = list(ex.map(_render_frame_pages, target_frames))

    logical_pages = [p for sub in nested for p in sub]
    manifest_name = "pilot_pages.json" if args.mode == "pilot" else "all_pages.json"
    (DATA_DIR / manifest_name).write_text(json.dumps(logical_pages, ensure_ascii=False, indent=2))
    print(f"Rendered {len(logical_pages)} logical single pages -> archive_data/{manifest_name}")


if __name__ == "__main__":
    main()
