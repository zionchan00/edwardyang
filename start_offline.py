#!/usr/bin/env python3
"""
Edward Yang Archival Digital Edition — 100% Offline Airplane-Mode Laptop Server
  - ZERO external dependencies (uses only Python 3 built-in standard library: http.server, sqlite3, json, gzip).
  - Works on macOS, Windows, and Linux with zero Wi-Fi and zero `pip install`.
  - Automatically falls back from 2800px master scans to 1150px scans if running the Compact Flight Bundle.
  - Saves every checkmark approval & text edit locally to archive_data/human_edits.jsonl (+ SQLite FTS5).
  - Automatically opens http://127.0.0.1:8420 in your default browser.
"""
import copy
import gzip
import json
import mimetypes
import os
import sqlite3
import sys
import threading
import time
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent
WEB_DIR = REPO_ROOT / "web"
DATA_DIR = REPO_ROOT / "archive_data"
WORK_DIR = REPO_ROOT / "work"
STATIC_API_DIR = WORK_DIR / "static_api"
DB_PATH = WORK_DIR / "edward_yang_turbo.db"
EDITS_FILE = DATA_DIR / "human_edits.jsonl"

mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("application/javascript", ".js")

_LOCK = threading.Lock()
_STATE = {
    "init_mtime": 0.0,
    "init_data": None,
    "works_cache": {},
    "rapid_cache": {},
    "catalog_full": None,
    "edits_map": {},
    "edits_loaded": False,
    "edits_version": 1,
}


def _ensure_edits_loaded():
    if _STATE["edits_loaded"]:
        return
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    edits = {}
    if EDITS_FILE.exists():
        for line in EDITS_FILE.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
                if "target_key" in obj:
                    edits[obj["target_key"]] = obj
            except Exception:
                continue
    _STATE["edits_map"] = edits
    _STATE["edits_loaded"] = True


def _ensure_shards_loaded():
    _ensure_edits_loaded()
    init_file = STATIC_API_DIR / "init.json"
    if not init_file.exists():
        return
    mt = init_file.stat().st_mtime
    if _STATE["init_data"] is None or mt != _STATE["init_mtime"]:
        with _LOCK:
            if _STATE["init_data"] is None or mt != _STATE["init_mtime"]:
                _STATE["init_data"] = json.loads(init_file.read_text(encoding="utf-8"))
                _STATE["init_mtime"] = mt
                _STATE["works_cache"].clear()
                _STATE["rapid_cache"].clear()


def _overlay_unit(u: dict, edits: dict) -> dict:
    uid = u["unit_id"]
    changed = False
    out = u
    for pr in u.get("provenance", []):
        bkey = f"block:{pr.get('page_id')}:{pr.get('block_index')}"
        if bkey in edits and "edited_text" in edits[bkey]:
            if not changed:
                out = copy.copy(u)
                changed = True
            out["text"] = edits[bkey]["edited_text"]
            if out.get("lang") in ("zh_trad", "zh_simp", "mixed"):
                out["zh_text"] = edits[bkey]["edited_text"]
            out["review_tier"] = "human_verified"
    tkey = f"trans:{uid}"
    if tkey in edits:
        if not changed:
            out = copy.copy(u)
            changed = True
        te = edits[tkey]
        if te.get("zh_text"):
            out["zh_text"] = te["zh_text"]
            out["text"] = te["zh_text"]
        if "en_text" in te and te["en_text"] != "":
            out["en_text"] = te["en_text"]
        out["review_tier"] = "human_verified"
        out["translation_status"] = "human_verified"
    return out


def _make_snippet(text: str, q: str, radius: int = 64) -> str:
    if not text:
        return ""
    low = text.lower()
    idx = low.find(q.lower())
    if idx < 0:
        return text[: radius * 2] + ("…" if len(text) > radius * 2 else "")
    start = max(0, idx - radius)
    end = min(len(text), idx + len(q) + radius)
    return ("…" if start > 0 else "") + text[start:end] + ("…" if end < len(text) else "")


def _persist_edit_objects(new_objs: list[dict], ts: str):
    if not new_objs:
        return
    with _LOCK:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        with open(EDITS_FILE, "a", encoding="utf-8") as fp:
            for obj in new_objs:
                _STATE["edits_map"][obj["target_key"]] = obj
                fp.write(json.dumps(obj, ensure_ascii=False) + "\n")
        _STATE["edits_version"] += 1

        if DB_PATH.exists():
            try:
                con = sqlite3.connect(str(DB_PATH))
                for obj in new_objs:
                    tk = obj["target_key"]
                    con.execute(
                        "INSERT OR REPLACE INTO human_edits VALUES (?,?,?)",
                        (tk, json.dumps(obj, ensure_ascii=False), ts),
                    )
                    if tk.startswith("trans:"):
                        uid = tk.split("trans:", 1)[1]
                        row = con.execute(
                            "SELECT work_title, zh_text, en_text, folio, page_id, source_image_id FROM units WHERE unit_id = ?",
                            (uid,),
                        ).fetchone()
                        if row:
                            n_zh = obj.get("zh_text") or row[1]
                            n_en = obj.get("en_text") if obj.get("en_text", "") != "" else row[2]
                            con.execute("UPDATE units SET zh_text = ?, en_text = ? WHERE unit_id = ?", (n_zh, n_en, uid))
                            try:
                                con.execute("DELETE FROM units_fts WHERE unit_id = ?", (uid,))
                                con.execute("INSERT INTO units_fts VALUES (?,?,?,?,?)", (uid, row[0], n_zh, n_en, f"{row[3]} {row[4]} {row[5]}"))
                            except Exception:
                                pass
                con.commit()
                con.close()
            except Exception:
                pass


class OfflineArchiveHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def _send_bytes(self, body: bytes, content_type: str, status: int = 200, extra_headers: dict | None = None, head_only: bool = False):
        accept_enc = self.headers.get("Accept-Encoding", "")
        if len(body) > 1024 and "gzip" in accept_enc and ("json" in content_type or "html" in content_type or "javascript" in content_type or "css" in content_type):
            body = gzip.compress(body, compresslevel=5)
            is_gz = True
        else:
            is_gz = False

        self.send_response(status)
        self.send_header("Content-Type", content_type)
        if is_gz:
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(body)))
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        if not head_only:
            self.wfile.write(body)

    def _send_json(self, obj, status: int = 200, head_only: bool = False):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._send_bytes(raw, "application/json; charset=utf-8", status=status, extra_headers={"Cache-Control": "no-cache"}, head_only=head_only)

    def do_HEAD(self):
        self._handle_get(head_only=True)

    def do_GET(self):
        self._handle_get(head_only=False)

    def _handle_get(self, head_only: bool = False):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path)
        qs = urllib.parse.parse_qs(parsed.query)

        if path == "/api/init":
            _ensure_shards_loaded()
            base = _STATE["init_data"] or {}
            edits = _STATE["edits_map"]
            slim_books = [{"book_id": b["book_id"], "coverage": b["coverage"], "works": b["works"]} for b in base.get("books", [])]
            verified_n = sum(1 for k, v in edits.items() if k.startswith("page_verified:") and v.get("verified"))
            return self._send_json({
                "generated_at": base.get("generated_at"),
                "mode": base.get("mode", "all"),
                "offline_laptop_mode": True,
                "published_pages": base.get("published_pages", 1005),
                "target_total_pages": base.get("target_total_pages", 1005),
                "verified_pages_count": verified_n,
                "seams_count": len(base.get("seams_index", [])),
                "books": slim_books,
                "catalog": base.get("catalog", {}),
                "gold_cer": base.get("gold_cer", {}),
                "human_edits": edits,
                "edits_version": _STATE["edits_version"],
            }, head_only=head_only)

        if path == "/api/review_index":
            _ensure_shards_loaded()
            base = _STATE["init_data"] or {}
            edits = _STATE["edits_map"]
            seams = [{**s, "unit": _overlay_unit(s["unit"], edits)} for s in base.get("seams_index", [])]
            aligned_by_book = {b["book_id"]: b.get("aligned_pages_summary", []) for b in base.get("books", [])}
            return self._send_json({"ocr_meta": base.get("ocr_meta", {}), "seams_index": seams, "aligned_by_book": aligned_by_book}, head_only=head_only)

        if path.startswith("/api/work/"):
            _ensure_shards_loaded()
            wid = Path(path.split("/api/work/", 1)[1]).name
            if wid not in _STATE["works_cache"]:
                wf = STATIC_API_DIR / "works" / f"{wid}.json"
                if not wf.is_file():
                    return self._send_json({"error": "Work not found"}, status=404, head_only=head_only)
                _STATE["works_cache"][wid] = json.loads(wf.read_text(encoding="utf-8"))
            raw_w = _STATE["works_cache"][wid]
            edits = _STATE["edits_map"]
            units = [_overlay_unit(u, edits) for u in raw_w.get("units", [])] if edits else raw_w.get("units", [])
            return self._send_json({**raw_w, "units": units}, head_only=head_only)

        if path.startswith("/api/rapid_page/"):
            _ensure_shards_loaded()
            pid = Path(path.split("/api/rapid_page/", 1)[1]).name
            if pid not in _STATE["rapid_cache"]:
                pf = STATIC_API_DIR / "rapid_pages" / f"{pid}.json"
                if not pf.is_file():
                    return self._send_json({"error": "Page not found"}, status=404, head_only=head_only)
                _STATE["rapid_cache"][pid] = json.loads(pf.read_text(encoding="utf-8"))
            raw_p = _STATE["rapid_cache"][pid]
            edits = _STATE["edits_map"]
            matched = [
                {**m, "unit": _overlay_unit({**m["unit"], "provenance": [{"page_id": pid, "block_index": m.get("block_index", 0)}]}, edits)}
                for m in raw_p.get("matched_units", [])
            ]
            return self._send_json({**raw_p, "matched_units": matched}, head_only=head_only)

        if path == "/api/search":
            t0 = time.perf_counter()
            term = (qs.get("q", [""])[0]).strip()
            book = qs.get("book", ["all"])[0]
            limit = min(100, max(1, int(qs.get("limit", ["40"])[0])))
            if not term or not DB_PATH.exists():
                return self._send_json({"query": term, "took_ms": 0.0, "results": []}, head_only=head_only)
            con = sqlite3.connect(str(DB_PATH))
            con.row_factory = sqlite3.Row
            rows = []
            try:
                if len(term) >= 3:
                    try:
                        fts_q = '"' + term.replace('"', '""') + '"'
                        sql = """
                            SELECT u.unit_id, u.book_id, u.work_id, u.work_title, u.byline, u.unit_idx,
                                   u.role, u.page_id, u.source_image_id, u.folio, u.zh_text, u.en_text
                            FROM units_fts f JOIN units u ON u.unit_id = f.unit_id
                            WHERE units_fts MATCH ?
                        """
                        params = [fts_q]
                        if book != "all":
                            sql += " AND u.book_id = ?"
                            params.append(book)
                        sql += " LIMIT ?"
                        params.append(limit * 2)
                        rows = con.execute(sql, params).fetchall()
                    except Exception:
                        rows = []
                if not rows:
                    like_q = f"%{term}%"
                    sql = """
                        SELECT unit_id, book_id, work_id, work_title, byline, unit_idx,
                               role, page_id, source_image_id, folio, zh_text, en_text
                        FROM units WHERE (folio = ? OR work_title LIKE ? OR zh_text LIKE ? OR en_text LIKE ?)
                    """
                    params = [term, like_q, like_q, like_q]
                    if book != "all":
                        sql += " AND book_id = ?"
                        params.append(book)
                    sql += " LIMIT ?"
                    params.append(limit * 2)
                    rows = con.execute(sql, params).fetchall()
            finally:
                con.close()

            term_low = term.lower()
            sorted_rows = sorted(
                rows,
                key=lambda r: (
                    -100 if (r["folio"] or "").lower() == term_low else 0
                ) + (-40 if term_low in (r["work_title"] or "").lower() else 0) + (-20 if r["role"] in ("part_title", "essay_title", "section_heading") else 0),
            )[:limit]
            results = [{
                "unit_id": r["unit_id"], "book_id": r["book_id"], "work_id": r["work_id"],
                "work_title": r["work_title"], "byline": r["byline"], "unit_idx": r["unit_idx"],
                "role": r["role"], "page_id": r["page_id"], "source_image_id": r["source_image_id"],
                "folio": r["folio"], "zh_snippet": _make_snippet(r["zh_text"], term), "en_snippet": _make_snippet(r["en_text"], term),
            } for r in sorted_rows]
            return self._send_json({"query": term, "count": len(results), "took_ms": round((time.perf_counter() - t0) * 1000.0, 2), "results": results}, head_only=head_only)

        if path.startswith("/api/catalog_frames/"):
            _ensure_edits_loaded()
            bf = Path(path.split("/api/catalog_frames/", 1)[1]).name
            cat_file = DATA_DIR / "catalog_933.json"
            if not cat_file.is_file():
                return self._send_json({"book_id": bf, "count": 0, "frames": []}, head_only=head_only)
            if _STATE["catalog_full"] is None:
                _STATE["catalog_full"] = json.loads(cat_file.read_text(encoding="utf-8"))
            edits_map = _STATE["edits_map"]
            frames = _STATE["catalog_full"].get("frames", [])
            if bf != "all":
                frames = [f for f in frames if edits_map.get(f"frame:{f['image_id']}", {}).get("assigned_book", f["assigned_book"]) == bf]
            out_f = []
            for f in frames:
                ov = edits_map.get(f"frame:{f['image_id']}", {})
                vt = f.get("vision_triage", {})
                out_f.append({
                    "image_id": f["image_id"], "seq_index": f["seq_index"], "exif_datetime": f["exif_datetime"],
                    "assigned_book": ov.get("assigned_book", f["assigned_book"]),
                    "rotation_cw": ov.get("rotation_cw", vt.get("rotation_cw_to_upright", 0)),
                    "page_role": vt.get("page_role", "content"), "framing": vt.get("framing", "single_page"),
                    "visible_folios": vt.get("visible_folios_upright_ltr", []), "header_clue": vt.get("running_header_or_title", ""),
                    "quality_flags": vt.get("quality_flags", []), "is_primary_take": ov.get("is_primary_take", f.get("is_primary_take", True)),
                    "alternate_takes": f.get("alternate_takes", []), "triage_jpg": f["triage_jpg"],
                    "human_checked": f"frame:{f['image_id']}" in edits_map,
                })
            return self._send_json({"book_id": bf, "count": len(out_f), "frames": out_f}, head_only=head_only)

        if path == "/api/export_edits":
            _ensure_edits_loaded()
            raw_bytes = EDITS_FILE.read_bytes() if EDITS_FILE.is_file() else b""
            return self._send_bytes(
                raw_bytes,
                "application/x-ndjson; charset=utf-8",
                extra_headers={"Content-Disposition": 'attachment; filename="edward_yang_flight_edits.jsonl"'},
                head_only=head_only,
            )

        if path.startswith("/media/"):
            rel = path.split("/media/", 1)[1].lstrip("/")
            target = (REPO_ROOT / rel).resolve()
            # Graceful Compact Flight Bundle fallback: if 2800px master scan was omitted to save disk space, serve 1150px fast tier seamlessly!
            if not target.is_file():
                fallback_rel = (
                    rel.replace("pages_2800/", "pages_1150/")
                    .replace("spreads_2400/", "spreads_1200/")
                    .replace("plates_cropped/", "plates_900/")
                )
                target = (REPO_ROOT / fallback_rel).resolve()
            if not str(target).startswith(str(WORK_DIR.resolve())) or not target.is_file():
                return self._send_json({"error": "Media not found"}, status=404, head_only=head_only)
            mime = mimetypes.guess_type(str(target))[0] or "image/webp"
            return self._send_bytes(target.read_bytes(), mime, extra_headers={"Cache-Control": "public, max-age=86400"}, head_only=head_only)

        # Static web assets
        if path in ("/", "/index.html"):
            target = WEB_DIR / "index.html"
        else:
            target = (WEB_DIR / path.lstrip("/")).resolve()
        if not str(target).startswith(str(WEB_DIR.resolve())) or not target.is_file():
            return self._send_json({"error": "Not found"}, status=404, head_only=head_only)
        mime = mimetypes.guess_type(str(target))[0] or "text/plain"
        ctype = f"{mime}; charset=utf-8" if mime.startswith("text/") or "javascript" in mime else mime
        return self._send_bytes(target.read_bytes(), ctype, extra_headers={"Cache-Control": "no-cache"}, head_only=head_only)

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path)
        length = int(self.headers.get("Content-Length", "0"))
        raw_body = self.rfile.read(length) if length > 0 else b""

        if path == "/api/edits":
            _ensure_edits_loaded()
            body = json.loads(raw_body.decode("utf-8") or "{}")
            ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            new_objs = []
            entries = body.get("entries")
            if isinstance(entries, list):
                for ent in entries:
                    if isinstance(ent, dict) and "target_key" in ent:
                        new_objs.append({"timestamp": ts, **ent})
            else:
                if body.get("page_id") is not None and body.get("block_index") is not None and "edited_zh" in body:
                    new_objs.append({"timestamp": ts, "target_key": f"block:{body['page_id']}:{body['block_index']}", "edited_text": body["edited_zh"]})
                if body.get("unit_id") and ("edited_en" in body or "edited_zh" in body):
                    new_objs.append({"timestamp": ts, "target_key": f"trans:{body['unit_id']}", "zh_text": body.get("edited_zh", ""), "en_text": body.get("edited_en", "")})
                if body.get("verify_page_id"):
                    new_objs.append({"timestamp": ts, "target_key": f"page_verified:{body['verify_page_id']}", "verified": True})
            _persist_edit_objects(new_objs, ts)
            return self._send_json({"ok": True, "saved_entries": len(new_objs), "edits_version": _STATE["edits_version"]})

        if path == "/api/import_edits":
            _ensure_edits_loaded()
            ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            lines = raw_body.decode("utf-8", errors="replace").splitlines()
            imported = []
            for ln in lines:
                ln = ln.strip()
                if not ln:
                    continue
                try:
                    obj = json.loads(ln)
                    if isinstance(obj, dict) and "target_key" in obj:
                        imported.append(obj)
                except Exception:
                    continue
            _persist_edit_objects(imported, ts)
            return self._send_json({"ok": True, "imported_entries": len(imported), "edits_version": _STATE["edits_version"]})

        return self._send_json({"error": "Unknown POST endpoint"}, status=404)


def main():
    port = int(os.environ.get("PORT", "8420"))
    _ensure_shards_loaded()
    url = f"http://127.0.0.1:{port}"
    server = ThreadingHTTPServer(("127.0.0.1", port), OfflineArchiveHandler)
    print("===================================================================")
    print("  Edward Yang Archival Digital Edition — Offline Airplane Mode")
    print(f"  Open in browser: {url}")
    print(f"  Edits & checkmarks auto-save to: {EDITS_FILE}")
    print("  Press Ctrl+C to stop.")
    print("===================================================================", flush=True)
    if "--no-browser" not in sys.argv:
        threading.Timer(0.45, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped offline server. Safe travels!")


if __name__ == "__main__":
    main()
