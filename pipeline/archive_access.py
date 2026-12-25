"""Shared access rules for the local index and both servers. Standard library only."""
import json
import logging
import re
import sqlite3
from contextlib import closing
from pathlib import Path

# Non-book captures (including the private Live Photo) and two stray covers.
_EXCLUDED = re.compile(r"IMG_(1734|1746|1966|2166|2247|2257)(?!\d)", re.I)


def excluded(value) -> bool:
    return _EXCLUDED.search(str(value)) is not None


def public_catalog(catalog: dict) -> dict:
    """Keep inventory totals, but omit excluded records even from older init shards."""
    result = dict(catalog)
    if "frames" in result:
        result["frames"] = [f for f in result["frames"] if not excluded(f["image_id"])]
    for key in ("anomalies_and_retakes", "quality_and_reshoot_candidates", "companion_non_heic_files"):
        if key in result:
            result[key] = [item for item in result[key] if not excluded(item)]
    return result


def is_public_media(target: Path, work_dir: Path) -> bool:
    return (
        target.is_relative_to(work_dir.resolve())
        and target.suffix.lower() in (".webp", ".jpg", ".jpeg", ".png")
        and not excluded(target.name)
        and target.is_file()
    )


def valid_entry(obj) -> bool:
    return isinstance(obj, dict) and isinstance(obj.get("target_key"), str) and not excluded(obj["target_key"])


def edit_log_bytes(path: Path) -> bytes:
    if not path.is_file():
        return b""
    return b"".join(line for line in path.read_bytes().splitlines(keepends=True) if not excluded(line))


def merge_edit(edits: dict, obj: dict):
    key = obj["target_key"]
    # Reviewing one language must preserve prior corrections to the other.
    if key.startswith("trans:"):
        obj = {**edits.get(key, {}), **{k: v for k, v in obj.items() if v != "" and v is not None}}
    edits[key] = obj


def read_edits(path: Path) -> dict:
    edits = {}
    for line in edit_log_bytes(path).splitlines():
        try:
            obj = json.loads(line)
        except (ValueError, UnicodeError):
            continue
        if valid_entry(obj):
            merge_edit(edits, obj)
    return edits


def overlay_unit(unit: dict, edits: dict) -> dict:
    out = unit
    for pr in unit.get("provenance", []):
        change = edits.get(f"block:{pr.get('page_id')}:{pr.get('block_index')}", {})
        if "edited_text" in change:
            out = {**out, "text": change["edited_text"], "review_tier": "human_verified"}
            if unit.get("lang") in ("zh", "zh_trad", "zh_simp", "mixed"):
                out["zh_text"] = change["edited_text"]
    change = edits.get(f"trans:{unit['unit_id']}")
    if change:
        out = {**out, "review_tier": "human_verified", "translation_status": "human_verified"}
        if change.get("zh_text"):
            out["zh_text"] = out["text"] = change["zh_text"]
        if change.get("en_text"):
            out["en_text"] = change["en_text"]
    return out


def append_edits(path: Path, db_path: Path, state: dict, entries: list[dict]):
    """Called under the server's lock. JSONL is authoritative if the index is unavailable."""
    if not entries:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    edits = state["edits_map"]
    with path.open("a", encoding="utf-8") as fp:
        for obj in entries:
            fp.write(json.dumps(obj, ensure_ascii=False) + "\n")
            merge_edit(edits, obj)
    state["edits_version"] += 1
    if not db_path.is_file():
        return
    try:
        with closing(sqlite3.connect(db_path)) as con, con:
            for key in dict.fromkeys(obj["target_key"] for obj in entries):
                obj = edits[key]
                con.execute("INSERT OR REPLACE INTO human_edits VALUES (?,?,?)",
                            (key, json.dumps(obj, ensure_ascii=False), obj.get("timestamp", "")))
                if not key.startswith("trans:"):
                    continue
                uid = key.partition(":")[2]
                row = con.execute(
                    "SELECT work_title, zh_text, en_text, folio, page_id, source_image_id "
                    "FROM units WHERE unit_id = ?", (uid,),
                ).fetchone()
                if row:
                    zh = obj.get("zh_text") or row[1]
                    en = obj.get("en_text") or row[2]
                    con.execute("UPDATE units SET zh_text = ?, en_text = ? WHERE unit_id = ?", (zh, en, uid))
                    con.execute("DELETE FROM units_fts WHERE unit_id = ?", (uid,))
                    con.execute("INSERT INTO units_fts VALUES (?,?,?,?,?)",
                                (uid, row[0], zh, en, f"{row[3]} {row[4]} {row[5]}"))
    except sqlite3.Error:
        logging.exception("Edits saved to JSONL. Rebuild the search index to restore search.")
