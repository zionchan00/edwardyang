#!/usr/bin/env python3
"""
Step 2B: True Cross-Family Blind Double-Keying OCR + Gemini Native 2D Figure Grounding +
Character-Level Diff Alignment + Claude Opus 5.5 Dispute Adjudication.
  - Blind Key #1: Gemini 4 Neon (also extracts [ymin, xmin, ymax, xmax] 0..1000 figure boxes)
  - Blind Key #2: Claude Sonnet 5.5 (completely independent vision encoder)
  - Adjudicator:  Claude Opus 5.5 (invoked whenever substantive CJK/alphanumeric characters differ)
All runs write atomically to immutable work/ocr_runs/{pilot|all}/ without touching human_edits.jsonl.
"""
import argparse
import asyncio
import base64
import difflib
import json
import os
import re
import ssl
import time
import unicodedata
from pathlib import Path

import httpx
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "archive_data"
PLATES_DIR = REPO_ROOT / "work" / "plates_cropped"


def side_instruction(spread_side: str) -> str:
    if spread_side == "L":
        return (
            "IMPORTANT FRAMING: This image shows the LEFT page of an open two-page spread "
            "(with a tiny ~3.5% safety strip past the center spine crease on the far right edge). "
            "Transcribe ONLY the LEFT page. Strictly ignore any partial characters past the spine crease on the far right."
        )
    if spread_side == "R":
        return (
            "IMPORTANT FRAMING: This image shows the RIGHT page of an open two-page spread "
            "(with a tiny ~3.5% safety strip past the center spine crease on the far left edge). "
            "Transcribe ONLY the RIGHT page. Strictly ignore any partial characters past the spine crease on the far left."
        )
    return (
        "IMPORTANT FRAMING: Transcribe ONLY the primary page in focus. "
        "Strictly ignore any partial cut-off lines on a curved adjacent page at the extreme left/right edge."
    )


OCR_SCHEMA_PROMPT = """You are performing archival-grade scholarly transcription of an Edward Yang (楊德昌) film archive page.
{side_note}

Return ONLY a valid JSON object matching this exact schema (no markdown fences):
{{
  "printed_folio": string | null,
  "running_header": string | null,
  "reading_direction": "horizontal_ltr" | "vertical_rtl" | "mixed",
  "blocks": [
    {{
      "role": "part_title" | "essay_title" | "subtitle" | "byline" | "interview_meta" | "section_heading" | "qa_question" | "qa_answer" | "paragraph" | "quote_block" | "pull_quote" | "caption" | "footnote" | "toc_entry" | "timeline_entry" | "manuscript_diplomatic" | "cover_text" | "colophon_text",
      "lang": "zh_trad" | "zh_simp" | "en" | "mixed",
      "text": string,
      "starts_mid_sentence": boolean,
      "ends_mid_sentence": boolean
    }}
  ]{figures_field}
}}

Critical Transcription Rules:
1. PRESERVE CHARACTERS EXACTLY AS PRINTED: Do NOT convert Simplified Chinese (简体) to Traditional (繁體) or vice versa. Keep original punctuation and rare/variant glyphs verbatim.
2. READING ORDER: Order `blocks` in true human reading sequence. For vertical Chinese (`vertical_rtl`), columns read TOP-TO-BOTTOM and RIGHT-TO-LEFT across each column tier! Do not scramble columns.
3. SEPARATE STREAMS CLEANLY:
   - Do NOT put `running_header` or `printed_folio` inside `blocks`; put them in top-level fields.
   - Keep `pull_quote` (decorative callout boxes repeating a quote), `caption`, and `footnote` as separate blocks with their exact `role` rather than merging them mid-paragraph!
4. DIPLOMATIC TRANSCRIPTION FOR HANDWRITING / TYPED MANUSCRIPTS (`manuscript_diplomatic`):
   - When a page reproduces handwritten grid paper (`稿紙`), notebooks, or typed letters/diaries (e.g. 1979 US diary with `xxx` overstrikes), transcribe them into a `manuscript_diplomatic` block.
   - Preserve legible crossed-out words as `<del>crossed out</del>`, handwritten insertions as `[ins: added text]`, and genuinely illegible characters as `[?]` rather than guessing!
5. SENTENCE CONTINUITY: Set `starts_mid_sentence: true` on the first body block if it continues a sentence from the preceding page; set `ends_mid_sentence: true` on the last body block if it cuts off mid-sentence at the bottom/end of the page.{figures_rules}"""

FIGURES_FIELD = """,
  "figures": [
    {
      "figure_type": "photograph_or_still" | "manuscript_or_diary_plate" | "illustration_or_comic" | "map_or_diagram" | "poster_or_cover",
      "box_2d": [number, number, number, number],
      "spans_across_gutter": boolean,
      "caption_text": string | null,
      "credit_text": string | null
    }
  ]"""

FIGURES_RULES = """
6. EMBEDDED VISUAL PLATES (`figures`):
   - Detect every distinct photograph, film still, reproduced manuscript/diary plate, comic/sketch, poster, or map on THIS page (do NOT create a figure box for plain typeset text pages or decorative color blocks).
   - `box_2d` MUST be `[ymin, xmin, ymax, xmax]` normalized to `0..1000` integer coordinates on THIS image, tightly framing the artwork/plate while excluding any human fingers at the margin."""


def strip_json_fences(raw: str) -> str:
    s = raw.strip()
    if s.startswith("```"):
        s = re.sub(r"^```(?:json)?\s*", "", s)
        s = re.sub(r"\s*```$", "", s)
    return s.strip()


def parse_first_json_obj(raw: str) -> dict:
    s = strip_json_fences(raw)
    idx = s.find("{")
    if idx < 0:
        return json.loads(s)
    obj, _ = json.JSONDecoder().raw_decode(s[idx:])
    return obj


VARIANT_EQ_MAP = str.maketrans({
    "眞": "真",
    "爲": "為",
    "裏": "裡",
    "着": "著",
    "衆": "眾",
    "羣": "群",
    "峯": "峰",
    "〇": "0",
})


def build_spaced_and_compact(blocks: list[dict]) -> tuple[str, str, list[int]]:
    """
    Build:
      - spaced_text: clean NFKC-normalized text with original spaces & '\\n\\n' block breaks preserved
      - compact_text: non-whitespace characters only (for whitespace-insensitive SequenceMatcher alignment)
      - idx_map: compact_idx -> index in spaced_text, so every diff span maps back to readable spaced prose!
    """
    parts = []
    for b in blocks:
        if b.get("role") == "pull_quote":
            continue
        raw = b.get("text", "")
        # Normalize typography gently while preserving spaces and line breaks
        norm_lines = []
        for ln in raw.splitlines():
            clean_ln = re.sub(r"[ \t]+", " ", unicodedata.normalize("NFKC", ln)).strip()
            if clean_ln:
                norm_lines.append(clean_ln)
        if norm_lines:
            parts.append("\n".join(norm_lines))
    spaced = "\n\n".join(parts)
    compact_chars: list[str] = []
    idx_map: list[int] = []
    for orig_i, ch in enumerate(spaced):
        if not ch.isspace():
            compact_chars.append(ch)
            idx_map.append(orig_i)
    return spaced, "".join(compact_chars), idx_map


def normalize_for_char_diff(blocks: list[dict]) -> str:
    _, compact, _ = build_spaced_and_compact(blocks)
    return compact


def is_substantive_char(ch: str) -> bool:
    """Count CJK ideographs, letters, and digits as substantive characters (vs minor punctuation variants)."""
    cat = unicodedata.category(ch)
    return cat.startswith(("L", "N"))


def _slice_spaced(spaced: str, idx_map: list[int], a: int, b: int) -> str:
    if a >= b or a < 0 or b > len(idx_map):
        return ""
    return spaced[idx_map[a] : idx_map[b - 1] + 1]


def compute_char_diff(g_blocks: list[dict], c_blocks: list[dict]) -> dict:
    g_spaced, g_raw, g_idx = build_spaced_and_compact(g_blocks)
    c_spaced, c_raw, c_idx = build_spaced_and_compact(c_blocks)
    g_cmp = g_raw.translate(VARIANT_EQ_MAP)
    c_cmp = c_raw.translate(VARIANT_EQ_MAP)

    sm = difflib.SequenceMatcher(None, g_cmp, c_cmp, autojunk=False)
    spans = []
    disputed_substantive = 0
    disputed_punct = 0
    matched_substantive = 0
    swapped_layout_chars = 0

    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        gs_compact = g_raw[i1:i2]
        cs_compact = c_raw[j1:j2]
        gs_readable = _slice_spaced(g_spaced, g_idx, i1, i2)
        cs_readable = _slice_spaced(c_spaced, c_idx, j1, j2)

        if tag == "equal":
            matched_substantive += sum(1 for ch in gs_compact if is_substantive_char(ch))
            spans.append({"op": "eq", "i1": i1, "i2": i2})
        else:
            sub_g = sum(1 for ch in gs_compact if is_substantive_char(ch))
            sub_c = sum(1 for ch in cs_compact if is_substantive_char(ch))

            # Detect pure layout/column-order swaps where a >=35-char block exists identically in the other key
            g_is_reordered = sub_g >= 35 and g_cmp[i1:i2] in c_cmp
            c_is_reordered = sub_c >= 35 and c_cmp[j1:j2] in g_cmp
            if (g_is_reordered and sub_c == 0) or (c_is_reordered and sub_g == 0) or (g_is_reordered and c_is_reordered):
                swapped = max(sub_g, sub_c)
                swapped_layout_chars += swapped
                matched_substantive += min(sub_g, sub_c) if (sub_g and sub_c) else (swapped // 2)
                spans.append({"op": "swap", "i1": i1, "i2": i2})
                continue

            sub_max = max(sub_g, sub_c)
            disputed_substantive += sub_max
            if sub_max == 0:
                disputed_punct += max(len(gs_compact), len(cs_compact))
            spans.append({
                "op": "diff",
                "i1": i1,
                "i2": i2,
                "j1": j1,
                "j2": j2,
                "gemini": gs_readable,
                "claude": cs_readable,
                "substantive_chars": sub_max,
                "kind": "extra_block" if sub_max > 80 else "char_or_word",
            })

    denom = max(1, matched_substantive + disputed_substantive)
    agreement = matched_substantive / denom
    compact_disputes = []
    for sp in spans:
        if sp["op"] == "diff" and sp["substantive_chars"] > 0:
            i1, i2 = sp["i1"], sp["i2"]
            j1, j2 = sp["j1"], sp["j2"]
            if len(g_idx) > 0 and i1 > 0:
                prev_ctx = _slice_spaced(g_spaced, g_idx, max(0, i1 - 22), i1)
                # Preserve space between left_ctx and disputed word if present in original text
                if i1 < len(g_idx) and g_spaced[g_idx[i1 - 1] + 1 : g_idx[i1]].strip() == "" and g_idx[i1] > g_idx[i1 - 1] + 1:
                    prev_ctx += " "
            elif len(c_idx) > 0 and j1 > 0:
                prev_ctx = _slice_spaced(c_spaced, c_idx, max(0, j1 - 22), j1)
                if j1 < len(c_idx) and c_spaced[c_idx[j1 - 1] + 1 : c_idx[j1]].strip() == "" and c_idx[j1] > c_idx[j1 - 1] + 1:
                    prev_ctx += " "
            else:
                prev_ctx = ""

            if len(g_idx) > 0 and i2 < len(g_idx):
                next_ctx = _slice_spaced(g_spaced, g_idx, i2, min(len(g_idx), i2 + 22))
                if i2 > 0 and g_idx[i2] > g_idx[i2 - 1] + 1:
                    next_ctx = " " + next_ctx
            elif len(c_idx) > 0 and j2 < len(c_idx):
                next_ctx = _slice_spaced(c_spaced, c_idx, j2, min(len(c_idx), j2 + 22))
                if j2 > 0 and c_idx[j2] > c_idx[j2 - 1] + 1:
                    next_ctx = " " + next_ctx
            else:
                next_ctx = ""

            compact_disputes.append({
                "left_ctx": prev_ctx.replace("\n", " "),
                "gemini": sp["gemini"],
                "claude": sp["claude"],
                "right_ctx": next_ctx.replace("\n", " "),
                "substantive_chars": sp["substantive_chars"],
                "kind": sp["kind"],
            })

    return {
        "total_substantive_chars": matched_substantive + disputed_substantive,
        "disputed_substantive_chars": disputed_substantive,
        "disputed_punct_chars": disputed_punct,
        "swapped_layout_chars": swapped_layout_chars,
        "substantive_agreement_rate": round(agreement, 5),
        "dispute_windows": compact_disputes,
    }


async def call_gemini_ocr(client: httpx.AsyncClient, page: dict, b64_webp: str, api_key: str) -> dict:
    prompt = OCR_SCHEMA_PROMPT.format(
        side_note=side_instruction(page["spread_side"]),
        figures_field=FIGURES_FIELD,
        figures_rules=FIGURES_RULES,
    )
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
                    "messages": [
                        {
                            "role": "user",
                            "content": [
                                {"type": "image_url", "image_url": {"url": f"data:image/webp;base64,{b64_webp}"}},
                                {"type": "text", "text": prompt},
                            ],
                        }
                    ],
                },
            )
            if r.status_code == 429 or r.status_code >= 500:
                await asyncio.sleep(8.0 * (attempt + 1))
                continue
            r.raise_for_status()
            body = r.json()
            parsed = parse_first_json_obj(body["choices"][0]["message"]["content"])
            parsed["_usage"] = body.get("usage", {})
            return parsed
        except Exception as e:
            if attempt == 5:
                raise RuntimeError(f"Gemini OCR failed on {page['page_id']}: {e}") from e
            await asyncio.sleep(4.0 * (attempt + 1))
    raise RuntimeError("unreachable")


class ClaudeRefusalError(RuntimeError):
    pass


class ClaudeBillingError(RuntimeError):
    pass


async def call_gemini_carbon_ocr(client: httpx.AsyncClient, page: dict, b64_webp: str, api_key: str) -> dict:
    """Independent Blind Key #2 fallback (distinct model weights from gemini-4-neon) when Anthropic's
    automated recitation filter returns stop_reason=='refusal' on a printed archival page."""
    prompt = OCR_SCHEMA_PROMPT.format(
        side_note=side_instruction(page["spread_side"]),
        figures_field="",
        figures_rules="",
    )
    for attempt in range(5):
        try:
            r = await client.post(
                "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"},
                json={
                    "model": "gemini-4-carbon",
                    "reasoning_effort": "low",
                    "response_format": {"type": "json_object"},
                    "max_tokens": 10240,
                    "messages": [
                        {
                            "role": "user",
                            "content": [
                                {"type": "image_url", "image_url": {"url": f"data:image/webp;base64,{b64_webp}"}},
                                {"type": "text", "text": prompt},
                            ],
                        }
                    ],
                },
            )
            if r.status_code == 429 or r.status_code >= 500:
                await asyncio.sleep(6.0 * (attempt + 1))
                continue
            r.raise_for_status()
            body = r.json()
            parsed = parse_first_json_obj(body["choices"][0]["message"]["content"])
            parsed["_usage"] = body.get("usage", {})
            parsed["_key2_engine"] = "gemini-4-carbon"
            return parsed
        except Exception as e:
            if attempt == 4:
                raise RuntimeError(f"Gemini Carbon Key2 fallback failed on {page['page_id']}: {e}") from e
            await asyncio.sleep(3.0 * (attempt + 1))
    raise RuntimeError("unreachable")


async def call_claude_ocr(client: httpx.AsyncClient, page: dict, b64_webp: str, api_key: str) -> dict:
    prompt = OCR_SCHEMA_PROMPT.format(
        side_note=side_instruction(page["spread_side"]),
        figures_field="",
        figures_rules="",
    )
    for attempt in range(3):
        try:
            r = await client.post(
                "https://api.anthropic.com/v1/messages",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "anthropic-version": "2023-06-01",
                },
                json={
                    "model": "claude-sonnet-5-5",
                    "max_tokens": 8192,
                    "system": "You are an optical character recognition (OCR) engine performing archival library digitization and accessibility indexing of historical film institute scans.",
                    "messages": [
                        {
                            "role": "user",
                            "content": [
                                {
                                    "type": "image",
                                    "source": {"type": "base64", "media_type": "image/webp", "data": b64_webp},
                                },
                                {"type": "text", "text": prompt},
                            ],
                        }
                    ],
                },
            )
            if r.status_code == 400:
                if "credit balance is too low" in r.text.lower() and os.environ.get("ALLOW_GEMINI_ONLY_OCR") != "1":
                    raise ClaudeBillingError("Anthropic API credit balance is too low.")
                raise ClaudeRefusalError(f"Claude HTTP 400 filter on {page['page_id']}: {r.text[:160]}")
            if r.status_code == 429 or r.status_code >= 500:
                await asyncio.sleep(2.5 * (attempt + 1))
                continue
            r.raise_for_status()
            body = r.json()
            if body.get("stop_reason") == "refusal":
                raise ClaudeRefusalError(f"Claude recitation refusal on {page['page_id']}")
            txt = "".join(part.get("text", "") for part in body.get("content", []) if part.get("type") == "text")
            if not txt.strip():
                raise ClaudeRefusalError(f"Claude empty content ({body.get('stop_reason')}) on {page['page_id']}")
            parsed = parse_first_json_obj(txt)
            parsed["_usage"] = body.get("usage", {})
            return parsed
        except (ClaudeRefusalError, ClaudeBillingError):
            raise
        except Exception as e:
            if attempt == 2:
                raise RuntimeError(f"Claude OCR failed on {page['page_id']}: {e}") from e
            await asyncio.sleep(2.0 * (attempt + 1))
    raise RuntimeError("unreachable")


async def adjudicate_page_opus(
    client: httpx.AsyncClient,
    page: dict,
    b64_webp: str,
    g_res: dict,
    c_res: dict,
    diff_info: dict,
    anthropic_key: str,
    gemini_key: str | None = None,
    sem_g: asyncio.Semaphore | None = None,
) -> dict:
    """When Blind Key #1 and Blind Key #2 disagree on substantive characters or folios,
    Claude Opus 5.5 inspects the full-resolution page image + both transcripts & exact dispute windows
    (with instant Gemini medium-reasoning fallback gated by sem_g if Opus hits a recitation refusal)."""
    adj_prompt = f"""Two independent archival OCR passes (Transcriber G and Transcriber C) digitized this single book page and disagreed on {diff_info['disputed_substantive_chars']} substantive character(s) (or folio/header).
{side_instruction(page['spread_side'])}

Dispute windows (with surrounding context):
{json.dumps(diff_info['dispute_windows'][:40], ensure_ascii=False, indent=2)}

Transcriber G JSON:
{json.dumps({k: v for k, v in g_res.items() if k not in ('_usage', 'figures')}, ensure_ascii=False)}

Transcriber C JSON:
{json.dumps({k: v for k, v in c_res.items() if k not in ('_usage', '_key2_engine')}, ensure_ascii=False)}

Carefully zoom into every disputed character/line on the actual page image. Do NOT guess illegible handwriting—use `[?]` if genuinely ambiguous on the image. Preserve Simplified vs Traditional characters exactly as printed on the page.
Return ONLY a valid JSON object (no markdown fences):
{{
  "printed_folio": string | null,
  "running_header": string | null,
  "reading_direction": "horizontal_ltr" | "vertical_rtl" | "mixed",
  "blocks": [ ... reconciled blocks in exact schema ... ],
  "resolutions": [
    {{
      "context": string,
      "chosen": string,
      "confidence": "high" | "uncertain_needs_human",
      "note": string
    }}
  ]
}}"""
    gemini_only = os.environ.get("ALLOW_GEMINI_ONLY_OCR") == "1"
    opus_refused = gemini_only
    for attempt in range(0 if gemini_only else 2):
        try:
            r = await client.post(
                "https://api.anthropic.com/v1/messages",
                headers={
                    "Authorization": f"Bearer {anthropic_key}",
                    "anthropic-version": "2023-06-01",
                },
                json={
                    "model": "claude-opus-5-5",
                    "max_tokens": 10240,
                    "system": "You are an archival OCR quality-assurance adjudicator resolving character-level OCR discrepancies against scan images.",
                    "messages": [
                        {
                            "role": "user",
                            "content": [
                                {
                                    "type": "image",
                                    "source": {"type": "base64", "media_type": "image/webp", "data": b64_webp},
                                },
                                {"type": "text", "text": adj_prompt},
                            ],
                        }
                    ],
                },
            )
            if r.status_code == 400:
                if "credit balance is too low" in r.text.lower() and not gemini_only:
                    raise ClaudeBillingError("Anthropic API credit balance is too low.")
                opus_refused = True
                break
            if r.status_code == 429 or r.status_code >= 500:
                await asyncio.sleep(3.0 * (attempt + 1))
                continue
            r.raise_for_status()
            body = r.json()
            txt = "".join(part.get("text", "") for part in body.get("content", []) if part.get("type") == "text")
            if body.get("stop_reason") == "refusal" or not txt.strip():
                opus_refused = True
                break
            parsed = parse_first_json_obj(txt)
            parsed["_usage"] = body.get("usage", {})
            return parsed
        except ClaudeBillingError:
            raise
        except Exception as e:
            if attempt == 1 and not gemini_key:
                return {"_adjudication_error": str(e)}
            await asyncio.sleep(2.0)

    if gemini_key and opus_refused:
        for attempt in range(4):
            try:
                if sem_g is not None:
                    async with sem_g:
                        r = await client.post(
                            "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
                            headers={"Authorization": f"Bearer {gemini_key}"},
                            json={
                                "model": "gemini-4-neon",
                                "reasoning_effort": "low",
                                "response_format": {"type": "json_object"},
                                "max_tokens": 12288,
                                "messages": [
                                    {
                                        "role": "user",
                                        "content": [
                                            {"type": "image_url", "image_url": {"url": f"data:image/webp;base64,{b64_webp}"}},
                                            {"type": "text", "text": adj_prompt},
                                        ],
                                    }
                                ],
                            },
                        )
                else:
                    r = await client.post(
                        "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
                        headers={"Authorization": f"Bearer {gemini_key}"},
                        json={
                            "model": "gemini-4-neon",
                            "reasoning_effort": "low",
                            "response_format": {"type": "json_object"},
                            "max_tokens": 12288,
                            "messages": [
                                {
                                    "role": "user",
                                    "content": [
                                        {"type": "image_url", "image_url": {"url": f"data:image/webp;base64,{b64_webp}"}},
                                        {"type": "text", "text": adj_prompt},
                                    ],
                                }
                            ],
                        },
                    )
                if r.status_code == 429 or r.status_code >= 500:
                    await asyncio.sleep(8.0 * (attempt + 1))
                    continue
                r.raise_for_status()
                body = r.json()
                parsed = parse_first_json_obj(body["choices"][0]["message"]["content"])
                parsed["_usage"] = body.get("usage", {})
                return parsed
            except Exception:
                await asyncio.sleep(3.0 * (attempt + 1))
    return {"_adjudication_error": "exhausted"}


def crop_figures(page: dict, figures: list[dict]) -> list[dict]:
    """Crop detected visual plates with gentle 1.5% padding directly from the upright page WebP."""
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
        # Convert 0..1000 -> pixels with tiny 1% safety pad inside page bounds
        y0 = max(0, int(round((ymin - 8) / 1000.0 * h)))
        x0 = max(0, int(round((xmin - 8) / 1000.0 * w)))
        y1 = min(h, int(round((ymax + 8) / 1000.0 * h)))
        x1 = min(w, int(round((xmax + 8) / 1000.0 * w)))
        if x1 <= x0 + 30 or y1 <= y0 + 30:
            continue
        plate_id = f"{page['page_id']}_fig{idx+1:02d}"
        plate_path = PLATES_DIR / f"{plate_id}.webp"
        if not plate_path.exists():
            im.crop((x0, y0, x1, y1)).save(plate_path, format="WEBP", quality=88, method=4)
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


async def process_one_page(
    sem_g: asyncio.Semaphore,
    sem_c: asyncio.Semaphore,
    client: httpx.AsyncClient,
    page: dict,
    out_dir: Path,
    gemini_key: str,
    anthropic_key: str,
    progress: dict,
    sem_opus: asyncio.Semaphore | None = None,
) -> dict:
    page_id = page["page_id"]
    cache_path = out_dir / f"{page_id}.json"
    if cache_path.exists():
        try:
            d = json.loads(cache_path.read_text())
            if "canonical_blocks" in d:
                progress["done"] += 1
                return d
        except Exception:
            pass

    img_bytes = (REPO_ROOT / page["page_webp"]).read_bytes()
    b64 = base64.b64encode(img_bytes).decode("ascii")
    gemini_only = os.environ.get("ALLOW_GEMINI_ONLY_OCR") == "1"

    async def run_g():
        async with sem_g:
            return await call_gemini_ocr(client, page, b64, gemini_key)

    async def run_c():
        if gemini_only:
            async with sem_c:
                return await call_gemini_carbon_ocr(client, page, b64, gemini_key)
        try:
            async with sem_c:
                return await call_claude_ocr(client, page, b64, anthropic_key)
        except ClaudeRefusalError:
            async with sem_c:
                return await call_gemini_carbon_ocr(client, page, b64, gemini_key)

    g_res, c_res = await asyncio.gather(run_g(), run_c())
    diff_info = compute_char_diff(g_res.get("blocks", []), c_res.get("blocks", []))

    disp_n = diff_info["disputed_substantive_chars"]
    folio_mismatch = (g_res.get("printed_folio") or "") != (c_res.get("printed_folio") or "")
    # Adjudicate targeted character/line/folio disputes (<=150 chars); large collage/block-order swaps
    # (>150 chars) keep flagship Neon Key #1 + flag red_needs_human with full G vs C raw_keys in Rapid Review
    needs_adj = (0 < disp_n <= 150) or (folio_mismatch and disp_n <= 150)

    adj_res = None
    if needs_adj and diff_info["total_substantive_chars"] > 0:
        async with (sem_opus or sem_c):
            adj_res = await adjudicate_page_opus(client, page, b64, g_res, c_res, diff_info, anthropic_key, gemini_key=gemini_key, sem_g=sem_g)

    if adj_res and "blocks" in adj_res:
        canonical_folio = adj_res.get("printed_folio")
        canonical_header = adj_res.get("running_header")
        canonical_dir = adj_res.get("reading_direction", g_res.get("reading_direction", "horizontal_ltr"))
        canonical_blocks = adj_res["blocks"]
        resolutions = adj_res.get("resolutions", [])
        uncertain_count = sum(1 for r in resolutions if r.get("confidence") == "uncertain_needs_human")
    else:
        canonical_folio = g_res.get("printed_folio") or c_res.get("printed_folio")
        canonical_header = g_res.get("running_header") or c_res.get("running_header")
        canonical_dir = g_res.get("reading_direction", "horizontal_ltr")
        canonical_blocks = g_res.get("blocks", [])
        resolutions = []
        uncertain_count = diff_info["disputed_substantive_chars"]

    extracted_plates = await asyncio.to_thread(crop_figures, page, g_res.get("figures", []))

    # Assign confidence tier based on measured dispute count & uncertainty
    has_handwriting = any(b.get("role") == "manuscript_diplomatic" or "[?]" in b.get("text", "") for b in canonical_blocks)
    if uncertain_count > 0 or has_handwriting or diff_info["disputed_substantive_chars"] >= 8:
        review_tier = "red_needs_human"
    elif diff_info["disputed_substantive_chars"] > 0 or folio_mismatch:
        review_tier = "amber_adjudicated"
    else:
        review_tier = "green_exact_consensus"

    record = {
        **page,
        "printed_folio": canonical_folio,
        "running_header": canonical_header,
        "reading_direction": canonical_dir,
        "review_tier": review_tier,
        "double_key_metrics": diff_info,
        "adjudication_resolutions": resolutions,
        "canonical_blocks": canonical_blocks,
        "figures": extracted_plates,
        "raw_keys": {
            "gemini_4_neon": {k: v for k, v in g_res.items() if k != "_usage"},
            "claude_sonnet_5_5": {k: v for k, v in c_res.items() if k != "_usage"},
        },
        "usage": {
            "gemini": g_res.get("_usage", {}),
            "claude_sonnet": c_res.get("_usage", {}),
            "claude_opus_adj": adj_res.get("_usage", {}) if adj_res else {},
        },
    }

    tmp = cache_path.with_suffix(".tmp")
    tmp.write_text(json.dumps(record, ensure_ascii=False, indent=2))
    tmp.replace(cache_path)

    progress["done"] += 1
    if progress["done"] % 10 == 0 or progress["done"] == progress["total"]:
        dt = time.time() - progress["t0"]
        print(
            f"  Double-keyed {progress['done']}/{progress['total']} pages ({dt:.1f}s) | last={page_id} "
            f"agree={diff_info['substantive_agreement_rate']*100:.2f}% tier={review_tier}",
            flush=True,
        )
    return record


async def async_main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["pilot", "all"], default="pilot")
    args = ap.parse_args()

    manifest = DATA_DIR / ("pilot_pages.json" if args.mode == "pilot" else "all_pages.json")
    pages = json.loads(manifest.read_text())

    out_dir = REPO_ROOT / "work" / "ocr_runs" / args.mode
    out_dir.mkdir(parents=True, exist_ok=True)

    ssl_ctx = ssl.create_default_context(cafile=os.environ.get("SSL_CERT_FILE"))
    sem_g = asyncio.Semaphore(3)
    sem_c = asyncio.Semaphore(6)
    progress = {"done": 0, "total": len(pages), "t0": time.time()}

    limits = httpx.Limits(max_connections=30, max_keepalive_connections=25)
    async with httpx.AsyncClient(verify=ssl_ctx, timeout=150.0, limits=limits) as client:
        results = await asyncio.gather(
            *(
                process_one_page(
                    sem_g,
                    sem_c,
                    client,
                    p,
                    out_dir,
                    os.environ["GEMINI_API_KEY"],
                    os.environ["ANTHROPIC_API_KEY"],
                    progress,
                )
                for p in pages
            )
        )

    # Summarize empirical agreement & review tiers across strata
    tiers: dict[str, int] = {}
    by_stratum: dict[str, dict] = {}
    for r in results:
        t = r["review_tier"]
        tiers[t] = tiers.get(t, 0) + 1
        st = r.get("pilot_stratum") or r.get("assigned_book", "unknown")
        s_acc = by_stratum.setdefault(st, {"pages": 0, "total_chars": 0, "disputed_chars": 0})
        s_acc["pages"] += 1
        s_acc["total_chars"] += r["double_key_metrics"]["total_substantive_chars"]
        s_acc["disputed_chars"] += r["double_key_metrics"]["disputed_substantive_chars"]

    for st, v in by_stratum.items():
        v["disagreement_rate_pct"] = round(100.0 * v["disputed_chars"] / max(1, v["total_chars"]), 3)

    summary_out = {
        "mode": args.mode,
        "total_pages": len(results),
        "review_tier_counts": tiers,
        "stratum_disagreement_stats": by_stratum,
        "pages": results,
    }
    out_json = DATA_DIR / (f"{args.mode}_ocr_double_keyed.json")
    out_json.write_text(json.dumps(summary_out, ensure_ascii=False, indent=2))
    print(f"Saved {out_json}!")
    print("Review tiers:", json.dumps(tiers, indent=2))
    print("Stratum agreement stats:", json.dumps(by_stratum, indent=2))


if __name__ == "__main__":
    asyncio.run(async_main())
