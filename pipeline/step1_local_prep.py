#!/usr/bin/env python3
"""
Step 1A: Deterministic local inventory, EXIF extraction, sharpness/glare metrics,
1024px triage JPEG generation (after exif_transpose), and ORB+RANSAC consecutive retake detection.
Never modifies Downloads/Oct 14, 2026/.
"""
import hashlib
import json
import os
import re
import time
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from pathlib import Path

import cv2
import numpy as np
import pillow_heif
from PIL import Image, ImageOps

if __package__:
    from . import archive_access as access
else:
    import archive_access as access

REPO_ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = REPO_ROOT / "Downloads" / "Oct 14, 2026"
TRIAGE_DIR = REPO_ROOT / "work" / "triage_1024"
DATA_DIR = REPO_ROOT / "archive_data"


def _process_single_heic(fname: str) -> dict:
    pillow_heif.register_heif_opener()
    fpath = RAW_DIR / fname
    raw_bytes = fpath.read_bytes()
    sha256 = hashlib.sha256(raw_bytes).hexdigest()[:16]

    im_raw = Image.open(fpath)
    raw_w, raw_h = im_raw.size
    exif = im_raw.getexif()
    exif_dt = exif.get(306) or exif.get(36867) or ""
    exif_orient = int(exif.get(274, 1))

    im = ImageOps.exif_transpose(im_raw)
    up_w, up_h = im.size

    im_thumb = im.copy()
    im_thumb.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
    out_jpg = TRIAGE_DIR / f"{fname[:-5]}.jpg"
    if not access.excluded(fname) and not out_jpg.exists():
        im_thumb.save(out_jpg, format="JPEG", quality=82, optimize=True)

    # Sharpness & glare metrics on central 80% crop
    arr = np.array(im_thumb.convert("L"))
    h, w = arr.shape
    cy0, cy1 = int(h * 0.1), int(h * 0.9)
    cx0, cx1 = int(w * 0.1), int(w * 0.9)
    center = arr[cy0:cy1, cx0:cx1]
    lap_var = float(cv2.Laplacian(center, cv2.CV_64F).var())
    glare_pct = float((center >= 250).mean() * 100.0)
    mean_luma = float(center.mean())

    num_m = re.search(r"(\d+)", fname)
    img_num = int(num_m.group(1)) if num_m else -1

    return {
        "image_id": fname[:-5],
        "filename": fname,
        "img_num": img_num,
        "bytes": len(raw_bytes),
        "sha256_16": sha256,
        "exif_datetime": exif_dt,
        "exif_orientation": exif_orient,
        "raw_size": [raw_w, raw_h],
        "exif_transposed_size": [up_w, up_h],
        "sharpness_laplacian": round(lap_var, 1),
        "glare_pct": round(glare_pct, 2),
        "mean_luma": round(mean_luma, 1),
        "triage_jpg": str(out_jpg.relative_to(REPO_ROOT)),
    }


def compute_orb_retakes(records: list[dict]) -> list[dict]:
    """Rotation- and scale-invariant ORB + RANSAC homography check across (i-1, i) and (i-2, i)."""
    orb = cv2.ORB_create(nfeatures=600)
    bf = cv2.BFMatcher(cv2.NORM_HAMMING)
    des_cache: dict[int, tuple] = {}

    def get_kp_des(idx: int):
        if access.excluded(records[idx]["image_id"]):
            return [], None
        if idx not in des_cache:
            p = REPO_ROOT / records[idx]["triage_jpg"]
            gray = cv2.imread(str(p), cv2.IMREAD_GRAYSCALE)
            kp, des = orb.detectAndCompute(gray, None)
            des_cache[idx] = (kp, des)
            # Keep cache tiny
            if len(des_cache) > 6:
                oldest = min(des_cache.keys())
                del des_cache[oldest]
        return des_cache[idx]

    pairs = []
    for i in range(1, len(records)):
        kp2, des2 = get_kp_des(i)
        if des2 is None or len(des2) < 25:
            continue
        for prev in [i - 1, i - 2]:
            if prev < 0:
                continue
            kp1, des1 = get_kp_des(prev)
            if des1 is None or len(des1) < 25:
                continue
            matches = bf.knnMatch(des1, des2, k=2)
            good = [m for m_pair in matches if len(m_pair) == 2 for m, n in [m_pair] if m.distance < 0.75 * n.distance]
            if len(good) >= 25:
                pts1 = np.float32([kp1[m.queryIdx].pt for m in good]).reshape(-1, 1, 2)
                pts2 = np.float32([kp2[m.trainIdx].pt for m in good]).reshape(-1, 1, 2)
                _, mask = cv2.findHomography(pts1, pts2, cv2.RANSAC, 6.0)
                inliers = int(mask.ravel().sum()) if mask is not None else 0
                inlier_ratio = inliers / max(1, len(good))
                if inliers >= 35 and inlier_ratio >= 0.45:
                    pairs.append({
                        "a": records[prev]["image_id"],
                        "b": records[i]["image_id"],
                        "good_matches": len(good),
                        "ransac_inliers": inliers,
                        "inlier_ratio": round(inlier_ratio, 3),
                    })
    return pairs


def main():
    t0 = time.time()
    TRIAGE_DIR.mkdir(parents=True, exist_ok=True)
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    all_files = sorted(os.listdir(RAW_DIR))
    heics = [f for f in all_files if f.upper().endswith(".HEIC")]
    non_heics = [f for f in all_files if not f.upper().endswith(".HEIC")]
    print(f"Found {len(heics)} HEIC files and {len(non_heics)} non-HEIC files: {non_heics}")

    with ProcessPoolExecutor(max_workers=max(2, os.cpu_count() or 2)) as ex:
        records = list(ex.map(_process_single_heic, heics))

    records.sort(key=lambda r: r["img_num"])

    # Compute time deltas
    prev_dt = None
    for idx, r in enumerate(records):
        r["seq_index"] = idx
        dt = datetime.strptime(r["exif_datetime"], "%Y:%m:%d %H:%M:%S") if r["exif_datetime"] else None
        r["delta_sec_from_prev"] = (dt - prev_dt).total_seconds() if (dt and prev_dt) else None
        prev_dt = dt

    # Missing file numbers in [min..max]
    present_nums = {r["img_num"] for r in records}
    min_n, max_n = min(present_nums), max(present_nums)
    missing_nums = [f"IMG_{n:04d}" for n in range(min_n, max_n + 1) if n not in present_nums]

    # Non-HEIC companion inspection (e.g. IMG_1966.MOV)
    companion_files = []
    for nf in non_heics:
        np_path = RAW_DIR / nf
        stem = os.path.splitext(nf)[0]
        companion_files.append({
            "filename": nf,
            "bytes": np_path.stat().st_size,
            "paired_heic_exists": f"{stem}.HEIC" in heics,
            "note": "iOS Live Photo QuickTime companion clip" if nf.upper().endswith(".MOV") else "other",
        })

    print("Running ORB + RANSAC consecutive retake detection across 933 frames...")
    retake_pairs = compute_orb_retakes(records)
    print(f"Detected {len(retake_pairs)} high-confidence ORB/RANSAC retake pairs.")

    out_payload = {
        "generated_at": datetime.utcnow().isoformat() + "Z",
        "total_heic": len(records),
        "img_num_range": [min_n, max_n],
        "missing_camera_numbers": missing_nums,
        "companion_non_heic_files": companion_files,
        "orb_retake_pairs": retake_pairs,
        "frames": records,
    }
    out_file = DATA_DIR / "raw_inventory.json"
    out_file.write_text(json.dumps(out_payload, ensure_ascii=False, indent=2))
    print(f"Saved {out_file} in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
