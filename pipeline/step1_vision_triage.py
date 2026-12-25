#!/usr/bin/env python3
"""
Step 1B: Concurrent all-933 frame Vision Triage using Gemini 4 Carbon with colored
border grounding (EDGE_TOP / EDGE_BOTTOM / EDGE_LEFT / EDGE_RIGHT) for 100% unambiguous
upright rotation, book identification, role, two-page spread gutter, visible folios, and quality flags.
"""
import asyncio
import base64
import io
import json
import os
import ssl
import time
from pathlib import Path

import httpx
from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "archive_data"
CACHE_DIR = REPO_ROOT / "work" / "triage_vision_cache"

HEAD_BORDER_TO_CW_DEG = {
    "EDGE_TOP": 0,
    "EDGE_LEFT": 90,    # 9 o'clock -> 12 o'clock = 90 deg clockwise
    "EDGE_BOTTOM": 180, # 6 o'clock -> 12 o'clock = 180 deg
    "EDGE_RIGHT": 270,  # 3 o'clock -> 12 o'clock = 270 deg clockwise (90 CCW)
}

PROMPT = """You are cataloging photos of archival books about filmmaker Edward Yang (楊德昌).
Look at the 4 colored border strips added around the outside of this photo:
- GREEN strip at top = EDGE_TOP
- RED strip at bottom = EDGE_BOTTOM
- BLUE strip on left = EDGE_LEFT
- YELLOW strip on right = EDGE_RIGHT

Return ONLY a valid JSON object matching this exact schema:
{
  "is_book_material": boolean,
  "page_head_border": "EDGE_TOP" | "EDGE_BOTTOM" | "EDGE_LEFT" | "EDGE_RIGHT",
  "page_role": "front_cover" | "back_cover" | "flap_or_endpaper" | "title_page" | "toc" | "colophon" | "section_divider" | "content" | "jacket_foldout" | "brochure" | "non_book",
  "framing": "single_page" | "two_page_spread" | "closeup_fragment" | "other",
  "gutter_x_pct_once_upright": number | null,
  "visible_folios_upright_ltr": [string],
  "running_header_or_title": string,
  "book_signature": "book1a_retrospective_2023" | "book1b_selected_writings" | "book2_singapore_yellow_2011" | "book3_hkiff_one_and_only" | "book4_revisited_red" | "book5_cinedossier" | "tfai_brochure_or_sketch" | "non_book" | "uncertain",
  "content_tags": [string],
  "quality_flags": [string]
}

Rules:
1. page_head_border: When a human reads the primary page/cover right-side-up, which colored border sits at the TOP (head) of the page?
2. framing: "two_page_spread" ONLY if both the left page and right page are intentionally framed in full (not just a sliver of the adjacent page curving at the margin). If "two_page_spread", set gutter_x_pct_once_upright (30..70, typically ~50) to the spine crease % from left-to-right AFTER rotating upright; otherwise null.
3. visible_folios_upright_ltr: Exact printed page numbers visible on the primary page(s) in focus (ignore partial numbers on a curved neighboring edge), ordered left-to-right once upright (e.g. ["70", "71"] or ["12"] or []).
4. book_signature cues:
   - "book1a_retrospective_2023": Black cover《一一重構：楊德昌》A One & A Two (TFAM/TFAI 2023), glossy catalog spreads, childhood/youth diaries, comics, scripts, exhibition photos, red timeline bars.
   - "book1b_selected_writings": White/off-white《楊德昌文稿選輯》Selected Writings of Edward Yang (vertical/horizontal essays, 1979-1980 US typed English diary, black back cover w/ barcode 001183).
   - "book2_singapore_yellow_2011": Bright yellow margin/fore-edge band, Simplified Chinese + English《杨德昌回顾影展》In His Time: the Films of Edward Yang (National Museum of Singapore 2011).
   - "book3_hkiff_one_and_only":《一一重現：楊德昌》The One and Only Edward Yang (HKIFF 2007), running footer "The One and Only Edward Yang", cream paper bilingual essays/interviews.
   - "book4_revisited_red": Red cover《再見楊德昌》Edward Yang Revisited by 王昀燕, red bookmark ribbon, cream 2-column Traditional Chinese oral history interviews alternating with matte-black photo spreads w/ red square quote boxes.
   - "book5_cinedossier": Cream saddle-stitched booklet《電影檔案 CINEDOSSIER：楊德昌》(Chinese Taipei Film Archive / Golden Horse barcode 002900).
   - "tfai_brochure_or_sketch": Kraft tan paper《特展 Special Exhibition》or personal notebook sketches.
   - "non_book": Outdoor street scene, computer monitor screen, empty table, etc.
5. content_tags subset of: ["printed_zh_trad", "printed_zh_simp", "printed_en", "vertical_cjk", "handwritten_manuscript", "typed_facsimile", "photo_or_still", "illustration_or_map"].
6. quality_flags subset of: ["severe_blur", "glare_over_text", "finger_over_text", "text_cut_off_at_edge"] (only flag finger_over_text if finger actually covers printed words, NOT when holding blank margin!)."""


def build_bordered_b64(img_path: Path) -> str:
    im = Image.open(img_path).convert("RGB")
    pad = 30
    canvas = Image.new("RGB", (im.width + 2 * pad, im.height + 2 * pad), (20, 20, 20))
    canvas.paste(im, (pad, pad))
    d = ImageDraw.Draw(canvas)
    # Top = GREEN
    d.rectangle([pad, 0, pad + im.width, pad - 2], fill=(30, 145, 60))
    d.text((pad + im.width // 2 - 55, 8), "EDGE_TOP", fill=(255, 255, 255))
    # Bottom = RED
    d.rectangle([pad, pad + im.height + 2, pad + im.width, 2 * pad + im.height], fill=(185, 40, 40))
    d.text((pad + im.width // 2 - 65, pad + im.height + 9), "EDGE_BOTTOM", fill=(255, 255, 255))
    # Left = BLUE
    d.rectangle([0, pad, pad - 2, pad + im.height], fill=(40, 90, 205))
    for y in range(pad + 40, pad + im.height - 30, 170):
        d.text((3, y), "LEFT", fill=(255, 255, 255))
    # Right = YELLOW
    d.rectangle([pad + im.width + 2, pad, 2 * pad + im.width, pad + im.height], fill=(210, 165, 20))
    for y in range(pad + 40, pad + im.height - 30, 170):
        d.text((pad + im.width + 3, y), "RGHT", fill=(0, 0, 0))

    buf = io.BytesIO()
    canvas.save(buf, format="JPEG", quality=80)
    return base64.b64encode(buf.getvalue()).decode("ascii")


async def classify_one(
    sem: asyncio.Semaphore,
    client: httpx.AsyncClient,
    frame: dict,
    api_key: str,
    progress: dict,
) -> dict:
    image_id = frame["image_id"]
    cache_file = CACHE_DIR / f"{image_id}.json"
    if cache_file.exists():
        try:
            cached = json.loads(cache_file.read_text())
            if "page_head_border" in cached:
                progress["done"] += 1
                return cached
        except Exception:
            pass

    img_path = REPO_ROOT / frame["triage_jpg"]
    b64 = await asyncio.to_thread(build_bordered_b64, img_path)

    async with sem:
        for attempt in range(6):
            try:
                resp = await client.post(
                    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}"},
                    json={
                        "model": "gemini-4-carbon",
                        "reasoning_effort": "low",
                        "response_format": {"type": "json_object"},
                        "max_tokens": 2048,
                        "messages": [
                            {
                                "role": "user",
                                "content": [
                                    {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}},
                                    {"type": "text", "text": PROMPT},
                                ],
                            }
                        ],
                    },
                )
                if resp.status_code == 429 or resp.status_code >= 500:
                    await asyncio.sleep(5.0 * (attempt + 1))
                    continue
                resp.raise_for_status()
                body = resp.json()
                raw_txt = body["choices"][0]["message"]["content"]
                parsed = json.loads(raw_txt)
                border = parsed.get("page_head_border", "EDGE_TOP")
                parsed["image_id"] = image_id
                parsed["rotation_cw_to_upright"] = HEAD_BORDER_TO_CW_DEG.get(border, 0)
                parsed["usage"] = body.get("usage", {})

                tmp = cache_file.with_suffix(".tmp")
                tmp.write_text(json.dumps(parsed, ensure_ascii=False, indent=2))
                tmp.replace(cache_file)

                progress["done"] += 1
                if progress["done"] % 50 == 0 or progress["done"] == progress["total"]:
                    elapsed = time.time() - progress["t0"]
                    print(f"  Classified {progress['done']}/{progress['total']} ({elapsed:.1f}s)", flush=True)
                return parsed
            except Exception as e:
                if attempt == 5:
                    print(f"  ERROR on {image_id}: {e}", flush=True)
                    return {"image_id": image_id, "error": str(e)}
                await asyncio.sleep(3.0 * (attempt + 1))
    return {"image_id": image_id, "error": "exhausted"}


async def async_main():
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    inv = json.loads((DATA_DIR / "raw_inventory.json").read_text())
    frames = inv["frames"]
    api_key = os.environ["GEMINI_API_KEY"]

    ssl_ctx = ssl.create_default_context(cafile=os.environ.get("SSL_CERT_FILE"))
    sem = asyncio.Semaphore(3)
    progress = {"done": 0, "total": len(frames), "t0": time.time()}

    print(f"Starting Gemini 4 Carbon triage across {len(frames)} frames (concurrency=3)...", flush=True)
    limits = httpx.Limits(max_connections=35, max_keepalive_connections=30)
    async with httpx.AsyncClient(verify=ssl_ctx, timeout=60.0, limits=limits) as client:
        results = await asyncio.gather(*(classify_one(sem, client, f, api_key, progress) for f in frames))

    # Merge with raw_inventory into master_triage_933.json
    by_id = {r["image_id"]: r for r in results}
    merged = []
    errors = []
    total_prompt_tok = 0
    total_comp_tok = 0
    for f in frames:
        v = by_id.get(f["image_id"], {})
        if "error" in v:
            errors.append(v)
        u = v.get("usage", {})
        total_prompt_tok += u.get("prompt_tokens", 0)
        total_comp_tok += u.get("completion_tokens", 0)
        merged.append({**f, "vision_triage": {k: val for k, val in v.items() if k not in ("image_id", "usage")}})

    out = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "model": "gemini-4-carbon",
        "total_frames": len(merged),
        "error_count": len(errors),
        "token_usage": {"prompt_tokens": total_prompt_tok, "completion_tokens": total_comp_tok},
        "missing_camera_numbers": inv["missing_camera_numbers"],
        "companion_non_heic_files": inv["companion_non_heic_files"],
        "orb_retake_pairs": inv["orb_retake_pairs"],
        "frames": merged,
    }
    out_path = DATA_DIR / "triage_933.json"
    out_path.write_text(json.dumps(out, ensure_ascii=False, indent=2))
    print(f"Done! Saved {out_path} (errors={len(errors)}, prompt_tok={total_prompt_tok}, comp_tok={total_comp_tok})", flush=True)


if __name__ == "__main__":
    asyncio.run(async_main())
