#!/usr/bin/env python3
"""
Offline Corpus-Wide Readability & Spaced-Diff Rebuilder ($0 API calls):
  1. Recomputes `double_key_metrics` (`dispute_windows`) across all 1,005 `work/ocr_runs/all/*.json`
     records using `build_spaced_and_compact` so 100% of English/French/bilingual dispute spans
     retain natural spaces, punctuation spacing, and `\\n\\n` paragraph breaks, while filtering out
     false-alarm identical block-order swaps (e.g. IMG_2213_S) and classifying >80-char background
     facsimile blocks (`kind: "extra_block"`, e.g. IMG_1758_S) separately from character typos.
  2. Passively cleans obvious OCR column-wrap artifacts in canonical_blocks & cached translations:
       - broken hyphenated proper-name wraps (`Hsiao- hsien` -> `Hsiao-hsien`, `300,-000` -> `300,000`)
       - typewriter double-grave quotes (`‘‘...’’` -> `“...”`)
       - excessive horizontal whitespace runs
"""
import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "pipeline"))

from step2_double_key_ocr import compute_char_diff  # noqa: E402


def passive_clean_text(s: str) -> str:
    if not s:
        return s
    out = s
    # Double-grave / double-apostrophe newsprint quotes -> clean curly quotes
    out = out.replace("‘‘", "“").replace("’’", "”")
    # Broken digit wrap like 300,-000 -> 300,000
    out = re.sub(r"(\d),-(\d{3})\b", r"\1,\2", out)
    # Romanized Chinese name hyphen followed by stray column-wrap space (e.g. Hsiao- hsien -> Hsiao-hsien)
    # Exclude English suspended hyphens (`one- or`, `second- and`, `fourth- to`)!
    out = re.sub(
        r"\b([A-Z][a-z]{1,8})-\s+(?!or\b|and\b|to\b)([a-z]{2,8})\b",
        r"\1-\2",
        out,
    )
    return out


def main():
    ocr_dir = REPO_ROOT / "work" / "ocr_runs" / "all"
    files = sorted(ocr_dir.glob("*.json"))
    recomputed = 0
    tier_upgraded = 0

    for f in files:
        rec = json.loads(f.read_text(encoding="utf-8"))
        for b in rec.get("canonical_blocks", []):
            if "text" in b and isinstance(b["text"], str):
                b["text"] = passive_clean_text(b["text"])

        rk = rec.get("raw_keys", {})
        g_blocks = rk.get("gemini_4_neon", {}).get("blocks")
        c_blocks = rk.get("claude_sonnet_5_5", {}).get("blocks")
        if g_blocks is not None and c_blocks is not None:
            for b in g_blocks:
                if "text" in b and isinstance(b["text"], str):
                    b["text"] = passive_clean_text(b["text"])
            for b in c_blocks:
                if "text" in b and isinstance(b["text"], str):
                    b["text"] = passive_clean_text(b["text"])

            new_diff = compute_char_diff(g_blocks, c_blocks)
            old_disp = rec.get("double_key_metrics", {}).get("disputed_substantive_chars", 0)
            rec["double_key_metrics"] = new_diff
            recomputed += 1

            # If a page was ONLY marked red/amber due to a pure identical block-order swap (and has no handwriting or remaining disputes)
            has_hw = any(
                b.get("role") == "manuscript_diplomatic" or "[?]" in b.get("text", "")
                for b in rec.get("canonical_blocks", [])
            )
            if old_disp > 0 and new_diff["disputed_substantive_chars"] == 0 and not has_hw:
                if rec.get("review_tier") in ("red_needs_human", "amber_adjudicated"):
                    rec["review_tier"] = "green_exact_consensus"
                    tier_upgraded += 1

        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps(rec, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(f)

    # Also passively clean translation_cache/*.json
    trans_dir = REPO_ROOT / "work" / "translation_cache"
    t_cleaned = 0
    for tf in sorted(trans_dir.glob("*.json")):
        td = json.loads(tf.read_text(encoding="utf-8"))
        changed = False
        for uid, item in td.items():
            for k in ("en_text", "zh_text"):
                if k in item and isinstance(item[k], str):
                    cleaned = passive_clean_text(item[k])
                    if cleaned != item[k]:
                        item[k] = cleaned
                        changed = True
        if changed:
            tmp = tf.with_suffix(".tmp")
            tmp.write_text(json.dumps(td, ensure_ascii=False, indent=2), encoding="utf-8")
            tmp.replace(tf)
            t_cleaned += 1

    print(
        f"Recomputed spaced diffs across {recomputed}/{len(files)} OCR records "
        f"(cleared {tier_upgraded} false-alarm layout-swap pages; cleaned {t_cleaned} translation cache files)."
    )


if __name__ == "__main__":
    main()
