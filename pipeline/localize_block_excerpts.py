#!/usr/bin/env python3
"""
Offline OpenCV Layout & Text-Block Bounding-Box Localizer ($0.00 API cost):
  - Analyzes every page image in work/pages_1150/*.webp against canonical_blocks in work/ocr_runs/all/*.json.
  - Detects bright paper foreground (removing desk background, gutter shadows, and opposite-page bleed),
    masks non-text photographic figures, segments multi-column horizontal_ltr and multi-tier vertical_rtl
    text lines (handling tilted camera scans), and aligns each canonical_block[i] to its tight normalized
    bounding box bbox_1000 = [ymin, xmin, ymax, xmax] in [0..1000] page coordinates.
"""
import json
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np

REPO_ROOT = Path(__file__).resolve().parent.parent
OCR_DIR = REPO_ROOT / "work" / "ocr_runs" / "all"
PAGES_FAST_DIR = REPO_ROOT / "work" / "pages_1150"
PAGES_MASTER_DIR = REPO_ROOT / "work" / "pages_2800"


def get_paper_mask(gray: np.ndarray) -> np.ndarray:
    h, w = gray.shape
    blur = cv2.GaussianBlur(gray, (31, 31), 0)
    cy0, cy1 = int(h * 0.2), int(h * 0.8)
    cx0, cx1 = int(w * 0.2), int(w * 0.8)
    paper_med = float(np.median(blur[cy0:cy1, cx0:cx1]))
    thresh = max(65.0, paper_med * 0.58)
    mask = (blur >= thresh).astype(np.uint8) * 255

    num, labels, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
    if num > 1:
        center_lbl = labels[h // 2, w // 2]
        if center_lbl > 0 and stats[center_lbl, cv2.CC_STAT_AREA] > 0.15 * w * h:
            mask = (labels == center_lbl).astype(np.uint8) * 255
        else:
            best = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
            mask = (labels == best).astype(np.uint8) * 255

    er_x = max(8, int(w * 0.022))
    er_y = max(12, int(h * 0.028))
    mask = cv2.erode(mask, cv2.getStructuringElement(cv2.MORPH_RECT, (er_x, er_y)))
    bx, by = int(w * 0.018), int(h * 0.015)
    mask[:by, :] = 0
    mask[h - by :, :] = 0
    mask[:, :bx] = 0
    mask[:, w - bx :] = 0
    return mask


def _emit_band_slices(bw_col: np.ndarray, cx0: int, y0: int, y1: int, line_step: int) -> list[list[int]]:
    out: list[list[int]] = []
    n_sl = max(1, int(round((y1 - y0) / max(8, line_step))))
    for si in range(n_sl):
        sy0 = y0 + int(si * (y1 - y0) / n_sl)
        sy1 = y0 + int((si + 1) * (y1 - y0) / n_sl)
        if sy1 <= sy0:
            continue
        sub = bw_col[sy0:sy1, :]
        col_proj = np.count_nonzero(sub, axis=0)
        xs = np.where(col_proj > 0)[0]
        if len(xs) >= 2:
            out.append([cx0 + int(xs[0]), sy0, cx0 + int(xs[-1]) + 1, sy1, int(np.sum(col_proj))])
    return out


def split_lines_in_column(bw_col: np.ndarray, cx0: int, page_h: int = 1000, min_h: int = 5) -> list[list[int]]:
    h, cw = bw_col.shape
    if cw <= 4:
        return []
    line_step = max(12, int(page_h * 0.022))
    row_ink = np.count_nonzero(bw_col, axis=1)
    active = row_ink >= max(2, int(cw * 0.012))
    lines: list[list[int]] = []
    in_line = False
    y0 = 0
    gap = 0
    for y in range(h):
        if active[y]:
            if not in_line:
                y0 = y
                in_line = True
            gap = 0
        else:
            if in_line:
                gap += 1
                if gap >= 2:
                    y1 = y - gap + 1
                    if (y1 - y0) >= min_h:
                        lines.extend(_emit_band_slices(bw_col, cx0, y0, y1, line_step))
                    in_line = False
    if in_line and (h - y0) >= min_h:
        lines.extend(_emit_band_slices(bw_col, cx0, y0, h, line_step))
    return lines


def _emit_vcol_slices(bw_tier: np.ndarray, ty0: int, x0: int, x1: int, col_step: int) -> list[list[int]]:
    out: list[list[int]] = []
    n_sl = max(1, int(round((x1 - x0) / max(8, col_step))))
    for si in range(n_sl):
        sx0 = x0 + int(si * (x1 - x0) / n_sl)
        sx1 = x0 + int((si + 1) * (x1 - x0) / n_sl)
        if sx1 <= sx0:
            continue
        sub = bw_tier[:, sx0:sx1]
        row_proj = np.count_nonzero(sub, axis=1)
        ys = np.where(row_proj > 0)[0]
        if len(ys) >= 2:
            out.append([sx0, ty0 + int(ys[0]), sx1, ty0 + int(ys[-1]) + 1, int(np.sum(row_proj))])
    return out


def split_vcols_in_tier(bw_tier: np.ndarray, ty0: int, page_w: int = 900, min_w: int = 5) -> list[list[int]]:
    th, w = bw_tier.shape
    if th <= 4:
        return []
    col_step = max(12, int(page_w * 0.025))
    col_ink = np.count_nonzero(bw_tier, axis=0)
    active = col_ink >= max(2, int(th * 0.012))
    vcols: list[list[int]] = []
    in_col = False
    x0 = 0
    gap = 0
    for x in range(w):
        if active[x]:
            if not in_col:
                x0 = x
                in_col = True
            gap = 0
        else:
            if in_col:
                gap += 1
                if gap >= 3:
                    x1 = x - gap + 1
                    if (x1 - x0) >= min_w:
                        vcols.extend(_emit_vcol_slices(bw_tier, ty0, x0, x1, col_step))
                    in_col = False
    if in_col and (w - x0) >= min_w:
        vcols.extend(_emit_vcol_slices(bw_tier, ty0, x0, w, col_step))
    vcols.sort(key=lambda c: -c[2])
    return vcols


def detect_block_bboxes(img_bgr: np.ndarray, ocr_rec: dict) -> list[list[float]]:
    h, w = img_bgr.shape[:2]
    blocks = ocr_rec.get("canonical_blocks") or []
    if not blocks:
        return []
    direction = ocr_rec.get("reading_direction") or "horizontal_ltr"
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    paper = get_paper_mask(gray)

    k_bh = cv2.getStructuringElement(cv2.MORPH_RECT, (15, 15))
    bh = cv2.morphologyEx(gray, cv2.MORPH_BLACKHAT, k_bh)
    bh = cv2.bitwise_and(bh, bh, mask=paper)

    vals = bh[paper > 0]
    if len(vals) > 100:
        otsu_t, _ = cv2.threshold(vals, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        thr = max(16, int(otsu_t * 0.82))
    else:
        thr = 22
    bw = (bh >= thr).astype(np.uint8) * 255

    num_l, lbls, stats, _ = cv2.connectedComponentsWithStats(bw, 8)
    clean_bw = np.zeros_like(bw)
    for i in range(1, num_l):
        _, _, cw, ch, area = stats[i]
        if area < 6:
            continue
        if cw > w * 0.35 and ch < max(5, int(h * 0.008)):
            continue
        if ch > h * 0.35 and cw < max(5, int(w * 0.008)):
            continue
        if area > w * h * 0.08:
            continue
        clean_bw[lbls == i] = 255
    bw = clean_bw

    for fig in (ocr_rec.get("figures") or []):
        ftype = fig.get("figure_type") or ""
        box = fig.get("box_2d_1000")
        if not box or len(box) != 4:
            continue
        fy0, fx0, fy1, fx1 = [int(v) for v in box]
        area_frac = max(0, fy1 - fy0) * max(0, fx1 - fx0) / 1_000_000.0
        if ftype in ("photo", "film_still", "poster_or_cover", "illustration_or_comic") and area_frac < 0.65:
            y0, x0 = int(fy0 * h / 1000), int(fx0 * w / 1000)
            y1, x1 = int(fy1 * h / 1000), int(fx1 * w / 1000)
            bw[max(0, y0) : min(h, y1), max(0, x0) : min(w, x1)] = 0

    col_sum = np.count_nonzero(bw, axis=0)
    for cut_r in range(int(w * 0.84), int(w * 0.96)):
        gap_w = int(w * 0.035)
        if (
            cut_r - gap_w > 0
            and np.sum(col_sum[cut_r - gap_w : cut_r]) == 0
            and np.sum(col_sum[: cut_r - gap_w]) > np.sum(col_sum[cut_r:]) * 3
        ):
            bw[:, cut_r:] = 0
            break
    for cut_l in range(int(w * 0.16), int(w * 0.04), -1):
        gap_w = int(w * 0.035)
        if (
            cut_l + gap_w < w
            and np.sum(col_sum[cut_l : cut_l + gap_w]) == 0
            and np.sum(col_sum[cut_l + gap_w :]) > np.sum(col_sum[:cut_l]) * 3
        ):
            bw[:, :cut_l] = 0
            break

    ordered_atoms: list[list[int]] = []
    if direction == "vertical_rtl":
        row_sum = np.count_nonzero(bw, axis=1)
        tiers: list[tuple[int, int]] = []
        in_t = False
        t0 = 0
        min_gap = max(14, int(h * 0.022))
        z = 0
        for y in range(h):
            if row_sum[y] > 3:
                if not in_t:
                    t0 = y
                    in_t = True
                z = 0
            else:
                if in_t:
                    z += 1
                    if z >= min_gap:
                        if (y - z) - t0 >= 14:
                            tiers.append((t0, y - z + 1))
                        in_t = False
        if in_t and (h - t0) >= 14:
            tiers.append((t0, h))
        for ti, (ty0, ty1) in enumerate(tiers):
            for vc in split_vcols_in_tier(bw[ty0:ty1, :], ty0, page_w=w):
                ordered_atoms.append(vc + [ti])
    else:
        row_sum = np.count_nonzero(bw, axis=1)
        vbands: list[tuple[int, int]] = []
        in_b = False
        b0 = 0
        big_gap = max(20, int(h * 0.032))
        z = 0
        for y in range(h):
            if row_sum[y] > 3:
                if not in_b:
                    b0 = y
                    in_b = True
                z = 0
            else:
                if in_b:
                    z += 1
                    if z >= big_gap:
                        if (y - z) - b0 >= 8:
                            vbands.append((b0, y - z + 1))
                        in_b = False
        if in_b and (h - b0) >= 8:
            vbands.append((b0, h))

        col_counter = 0
        for by0, by1 in vbands:
            sub_bw = bw[by0:by1, :]
            bh_sub = by1 - by0
            x_proj = np.count_nonzero(sub_bw, axis=0)
            word_bridge = max(4, int(w * 0.010))
            x_active = cv2.morphologyEx(
                (x_proj > max(2, int(bh_sub * 0.025))).astype(np.uint8).reshape(1, -1),
                cv2.MORPH_CLOSE,
                np.ones((1, word_bridge), np.uint8),
            ).ravel()
            cols: list[tuple[int, int]] = []
            ic = False
            cx0 = 0
            for x in range(w):
                if x_active[x]:
                    if not ic:
                        cx0 = x
                        ic = True
                else:
                    if ic:
                        if (x - cx0) >= int(w * 0.07):
                            cols.append((cx0, x))
                        ic = False
            if ic and (w - cx0) >= int(w * 0.07):
                cols.append((cx0, w))
            if not cols:
                cols = [(0, w)]

            for cx0, cx1 in cols:
                lines = split_lines_in_column(sub_bw[:, cx0:cx1], cx0, page_h=h)
                for lx0, ly0, lx1, ly1, ink in lines:
                    ordered_atoms.append([lx0, by0 + ly0, lx1, by0 + ly1, ink, col_counter])
                col_counter += 1

    if not ordered_atoms:
        n = len(blocks)
        return [[round(i * 1000 / n, 1), 40.0, round((i + 1) * 1000 / n, 1), 960.0] for i in range(n)]

    m_cnt = len(ordered_atoms)
    n_cnt = len(blocks)
    b_weights = [max(6.0, float(len((b.get("text") or "").strip()))) for b in blocks]
    tot_bw = sum(b_weights)
    a_weights = [max(6.0, float(a[4])) for a in ordered_atoms]
    tot_aw = sum(a_weights)

    cum_b = np.cumsum([0.0] + [bw_i / tot_bw for bw_i in b_weights])
    cum_a = np.cumsum([0.0] + [aw_i / tot_aw for aw_i in a_weights])

    bboxes_1000: list[list[float]] = []
    pad_x = int(w * 0.020)
    pad_y = int(h * 0.015)
    for bi in range(n_cnt):
        f0, f1 = cum_b[bi], cum_b[bi + 1]
        ai0 = int(np.searchsorted(cum_a[1:], f0 + 1e-6))
        ai1 = int(np.searchsorted(cum_a[:-1], f1 - 1e-6)) - 1
        ai0 = max(0, min(m_cnt - 1, ai0))
        ai1 = max(ai0, min(m_cnt - 1, ai1))
        sub = ordered_atoms[ai0 : ai1 + 1]

        by_col: dict[int, list[list[int]]] = {}
        for a in sub:
            by_col.setdefault(a[5], []).append(a)
        if len(by_col) > 1:
            sub = max(by_col.items(), key=lambda kv: sum(x[4] for x in kv[1]))[1]

        x0 = max(0, min(a[0] for a in sub) - pad_x)
        y0 = max(0, min(a[1] for a in sub) - pad_y)
        x1 = min(w, max(a[2] for a in sub) + pad_x)
        y1 = min(h, max(a[3] for a in sub) + pad_y)

        if (y1 - y0) < int(h * 0.05):
            cy = (y0 + y1) // 2
            half = int(h * 0.026)
            y0, y1 = max(0, cy - half), min(h, cy + half)
        if (x1 - x0) < int(w * 0.14):
            cx = (x0 + x1) // 2
            half = int(w * 0.075)
            x0, x1 = max(0, cx - half), min(w, cx + half)

        bboxes_1000.append([
            round(y0 * 1000 / h, 1),
            round(x0 * 1000 / w, 1),
            round(y1 * 1000 / h, 1),
            round(x1 * 1000 / w, 1),
        ])
    return bboxes_1000


def process_one(json_path_str: str) -> tuple[str, int]:
    p = Path(json_path_str)
    rec = json.loads(p.read_text(encoding="utf-8"))
    blocks = rec.get("canonical_blocks") or []
    if not blocks:
        return (rec.get("page_id", p.stem), 0)
    pid = rec["page_id"]
    img_path = PAGES_FAST_DIR / f"{pid}.webp"
    if not img_path.exists():
        img_path = PAGES_MASTER_DIR / f"{pid}.webp"
    if not img_path.exists():
        return (pid, 0)
    im = cv2.imread(str(img_path))
    if im is None:
        return (pid, 0)
    boxes = detect_block_bboxes(im, rec)
    for bi, blk in enumerate(blocks):
        if bi < len(boxes):
            blk["bbox_1000"] = boxes[bi]
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(rec, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(p)
    return (pid, len(boxes))


def main():
    t0 = time.time()
    files = sorted(str(p) for p in OCR_DIR.glob("*.json"))
    total_blocks = 0
    with ProcessPoolExecutor(max_workers=2) as pool:
        for _, cnt in pool.map(process_one, files, chunksize=24):
            total_blocks += cnt
    dt = time.time() - t0
    print(f"Localized {total_blocks} block bounding boxes across {len(files)} pages in {dt:.1f}s ($0 API).")


if __name__ == "__main__":
    main()
