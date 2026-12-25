#!/usr/bin/env python3
"""
Zero-API Local Translation Saver for Subscription Subagents:
  - Strictly offline (NO network, NO API keys).
  - Accepts a batch JSON file mapping cache_file -> {unit_id: {"unit_id": ..., "en_text": ..., "zh_text": ...}}
    OR a list of {"cache_file": "work/translation_cache/...", "translations": [{"unit_id": ..., "en_text": ..., "zh_text": ...}]}.
  - Writes each work/translation_cache/*.json file atomically so publish_local_only.py picks them up.
"""
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent


def main():
    if len(sys.argv) < 2:
        print("Usage: python3 pipeline/save_subagent_translations.py <batch_json_path>", file=sys.stderr)
        sys.exit(1)

    p = Path(sys.argv[1])
    data = json.loads(p.read_text(encoding="utf-8"))
    entries = data if isinstance(data, list) else data.get("chunks", [])
    saved = 0

    for ent in entries:
        rel = ent["cache_file"]
        target = (REPO_ROOT / rel).resolve()
        if not str(target).startswith(str((REPO_ROOT / "work" / "translation_cache").resolve())):
            raise ValueError(f"Invalid cache_file path: {rel}")
        tr = ent.get("translations", {})
        if isinstance(tr, list):
            by_uid = {item["unit_id"]: item for item in tr if "unit_id" in item}
        else:
            by_uid = tr
        tmp = target.with_suffix(".tmp")
        tmp.write_text(json.dumps(by_uid, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(target)
        saved += 1

    total_cached = len(list((REPO_ROOT / "work" / "translation_cache").glob("*.json")))
    print(f"Saved {saved} translation chunk(s) ($0 API). Total cached chunks: {total_cached}")


if __name__ == "__main__":
    main()
