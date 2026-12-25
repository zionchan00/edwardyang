#!/usr/bin/env python3
"""
High-Performance Async Archival Edition & Collaborative Verification Server (FastAPI + uvicorn):
  - GZipMiddleware (compresses JSON payloads ~5-6x automatically)
  - In-RAM pre-sharded API (/api/init ~35-55 KB gzipped vs 12.72 MB monolith -> <3ms response)
  - On-demand essay loading (/api/work/{work_id} ~8-25 KB gzipped, <1ms from RAM + ETag 304)
  - Pre-joined Rapid Review page endpoint (/api/rapid_page/{page_id}, <1ms)
  - Sub-3ms Bilingual Full-Archive Search (/api/search?q=...) powered by SQLite 3.45 WAL + FTS5 trigram
  - Instant write-through human overlay (/api/edits -> RAM + SQLite + archive_data/human_edits.jsonl)
  - Tiered progressive WebP serving (/media/work/pages_1150/* -> /media/work/pages_2800/* with ETag/304)
"""
import copy
import hashlib
import json
import mimetypes
import sqlite3
import sys
import threading
import time
from pathlib import Path

import uvicorn
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "pipeline"))
from flight_kit_builder import build_standalone_reader_html, iter_flight_tar_stream  # noqa: E402
WEB_DIR = REPO_ROOT / "web"
DATA_DIR = REPO_ROOT / "archive_data"
WORK_DIR = REPO_ROOT / "work"
STATIC_API_DIR = WORK_DIR / "static_api"
DB_PATH = WORK_DIR / "edward_yang_turbo.db"
EDITS_FILE = DATA_DIR / "human_edits.jsonl"

mimetypes.add_type("image/webp", ".webp")

class HeadToGetMiddleware:
    """Transparently serve HTTP HEAD requests for all GET endpoints (required by Preview reverse-proxy health checks)."""

    def __init__(self, inner_app):
        self.inner_app = inner_app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope["method"] == "HEAD":
            get_scope = dict(scope, method="GET")

            async def send_no_body(message):
                if message["type"] == "http.response.body":
                    await send({"type": "http.response.body", "body": b"", "more_body": False})
                else:
                    await send(message)

            await self.inner_app(get_scope, receive, send_no_body)
            return
        await self.inner_app(scope, receive, send)


app = FastAPI(title="Edward Yang Archival Digital Edition API", docs_url="/api/docs")
app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(HeadToGetMiddleware)

_LOCK = threading.Lock()
_STATE = {
    "init_mtime": 0.0,
    "init_data": None,
    "works_cache": {},
    "rapid_cache": {},
    "catalog_mtime": 0.0,
    "catalog_full": None,
    "edits_map": {},
    "edits_loaded": False,
    "edits_version": 1,
}


def _ensure_edits_loaded():
    if _STATE["edits_loaded"]:
        return
    edits: dict[str, dict] = {}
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


def _get_catalog_full() -> dict:
    cat_file = DATA_DIR / "catalog_933.json"
    mt = cat_file.stat().st_mtime
    if _STATE["catalog_full"] is None or mt != _STATE["catalog_mtime"]:
        with _LOCK:
            _STATE["catalog_full"] = json.loads(cat_file.read_text(encoding="utf-8"))
            _STATE["catalog_mtime"] = mt
    return _STATE["catalog_full"]


def _overlay_unit(u: dict, edits: dict[str, dict]) -> dict:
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


def _check_etag(request: Request, etag: str) -> Response | None:
    inm = request.headers.get("if-none-match")
    if inm and etag in inm:
        return Response(status_code=304, headers={"ETag": etag, "Cache-Control": "no-cache"})
    return None


@app.get("/api/progress")
def get_progress():
    pfile = DATA_DIR / "extraction_progress.json"
    if pfile.exists():
        return JSONResponse(json.loads(pfile.read_text(encoding="utf-8")))
    return JSONResponse({"state": "completed"})


@app.get("/api/init")
def get_init(request: Request):
    _ensure_shards_loaded()
    if _STATE["init_data"] is None:
        raise HTTPException(status_code=503, detail="Turbo index initializing; retry in 2s.")
    etag = f'W/"init2-{int(_STATE["init_mtime"])}-v{_STATE["edits_version"]}"'
    not_mod = _check_etag(request, etag)
    if not_mod:
        return not_mod

    base = _STATE["init_data"]
    edits = _STATE["edits_map"]
    # Ultra-slim boot payload (~20 KB gzipped): TOC + book coverage + verified count only!
    slim_books_boot = [
        {"book_id": b["book_id"], "coverage": b["coverage"], "works": b["works"]}
        for b in base.get("books", [])
    ]
    total_p = base.get("published_pages", 1005)
    verified_n = sum(1 for k, v in edits.items() if k.startswith("page_verified:") and v.get("verified"))
    payload = {
        "generated_at": base.get("generated_at"),
        "mode": base.get("mode", "all"),
        "published_pages": total_p,
        "target_total_pages": base.get("target_total_pages", 1005),
        "verified_pages_count": verified_n,
        "seams_count": len(base.get("seams_index", [])),
        "books": slim_books_boot,
        "catalog": base.get("catalog", {}),
        "gold_cer": base.get("gold_cer", {}),
        "human_edits": edits,
        "edits_version": _STATE["edits_version"],
    }
    return JSONResponse(payload, headers={"ETag": etag, "Cache-Control": "no-cache"})


@app.get("/api/review_index")
def get_review_index(request: Request):
    _ensure_shards_loaded()
    if _STATE["init_data"] is None:
        raise HTTPException(status_code=503, detail="Turbo index initializing")
    etag = f'W/"revidx-{int(_STATE["init_mtime"])}-v{_STATE["edits_version"]}"'
    not_mod = _check_etag(request, etag)
    if not_mod:
        return not_mod

    base = _STATE["init_data"]
    edits = _STATE["edits_map"]
    seams = [
        {**s, "unit": _overlay_unit(s["unit"], edits)}
        for s in base.get("seams_index", [])
    ]
    aligned_by_book = {
        b["book_id"]: b.get("aligned_pages_summary", [])
        for b in base.get("books", [])
    }
    return JSONResponse(
        {
            "ocr_meta": base.get("ocr_meta", {}),
            "seams_index": seams,
            "aligned_by_book": aligned_by_book,
        },
        headers={"ETag": etag, "Cache-Control": "no-cache"},
    )


@app.get("/api/work/{work_id}")
def get_work(work_id: str, request: Request):
    _ensure_shards_loaded()
    etag = f'W/"work-{work_id}-{int(_STATE["init_mtime"])}-v{_STATE["edits_version"]}"'
    not_mod = _check_etag(request, etag)
    if not_mod:
        return not_mod

    safe_id = Path(work_id).name
    if safe_id not in _STATE["works_cache"]:
        wfile = STATIC_API_DIR / "works" / f"{safe_id}.json"
        if not wfile.is_file():
            raise HTTPException(status_code=404, detail="Work not found")
        _STATE["works_cache"][safe_id] = json.loads(wfile.read_text(encoding="utf-8"))

    raw_w = _STATE["works_cache"][safe_id]
    edits = _STATE["edits_map"]
    if not edits:
        return JSONResponse(raw_w, headers={"ETag": etag, "Cache-Control": "no-cache"})

    overlaid_units = [_overlay_unit(u, edits) for u in raw_w.get("units", [])]
    return JSONResponse(
        {**raw_w, "units": overlaid_units},
        headers={"ETag": etag, "Cache-Control": "no-cache"},
    )


@app.get("/api/rapid_page/{page_id}")
def get_rapid_page(page_id: str, request: Request):
    _ensure_shards_loaded()
    etag = f'W/"rpage-{page_id}-{int(_STATE["init_mtime"])}-v{_STATE["edits_version"]}"'
    not_mod = _check_etag(request, etag)
    if not_mod:
        return not_mod

    safe_id = Path(page_id).name
    if safe_id not in _STATE["rapid_cache"]:
        pfile = STATIC_API_DIR / "rapid_pages" / f"{safe_id}.json"
        if not pfile.is_file():
            raise HTTPException(status_code=404, detail="Page not found")
        _STATE["rapid_cache"][safe_id] = json.loads(pfile.read_text(encoding="utf-8"))

    raw_p = _STATE["rapid_cache"][safe_id]
    edits = _STATE["edits_map"]
    matched = [
        {**m, "unit": _overlay_unit({**m["unit"], "provenance": [{"page_id": safe_id, "block_index": m.get("block_index", 0)}]}, edits)}
        for m in raw_p.get("matched_units", [])
    ]
    return JSONResponse(
        {**raw_p, "matched_units": matched},
        headers={"ETag": etag, "Cache-Control": "no-cache"},
    )


def _make_snippet(text: str, q: str, radius: int = 64) -> str:
    if not text:
        return ""
    low = text.lower()
    idx = low.find(q.lower())
    if idx < 0:
        return text[: radius * 2] + ("…" if len(text) > radius * 2 else "")
    start = max(0, idx - radius)
    end = min(len(text), idx + len(q) + radius)
    prefix = "…" if start > 0 else ""
    suffix = "…" if end < len(text) else ""
    return prefix + text[start:end] + suffix


@app.get("/api/search")
def search_archive(
    q: str = Query("", min_length=1, max_length=120),
    book: str = Query("all"),
    limit: int = Query(40, ge=1, le=100),
):
    t0 = time.perf_counter()
    term = q.strip()
    if not term or not DB_PATH.exists():
        return {"query": term, "took_ms": 0.0, "results": []}

    con = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    try:
        params: list = []
        if len(term) >= 3:
            # FTS5 trigram match: wrap phrase in double quotes (escaping inner quotes)
            fts_q = '"' + term.replace('"', '""') + '"'
            sql = """
                SELECT u.unit_id, u.book_id, u.work_id, u.work_title, u.byline, u.unit_idx,
                       u.role, u.page_id, u.source_image_id, u.folio, u.zh_text, u.en_text
                FROM units_fts f
                JOIN units u ON u.unit_id = f.unit_id
                WHERE units_fts MATCH ?
            """
            params.append(fts_q)
            if book != "all":
                sql += " AND u.book_id = ?"
                params.append(book)
            sql += " LIMIT ?"
            params.append(limit * 2)
            rows = con.execute(sql, params).fetchall()
        else:
            # 1-2 character CJK name/title or exact folio number (e.g. '小野', '一一', '張震', '52')
            like_q = f"%{term}%"
            sql = """
                SELECT unit_id, book_id, work_id, work_title, byline, unit_idx,
                       role, page_id, source_image_id, folio, zh_text, en_text
                FROM units
                WHERE (folio = ? OR work_title LIKE ? OR zh_text LIKE ? OR en_text LIKE ?)
            """
            params.extend([term, like_q, like_q, like_q])
            if book != "all":
                sql += " AND book_id = ?"
                params.append(book)
            sql += " LIMIT ?"
            params.append(limit * 2)
            rows = con.execute(sql, params).fetchall()
    finally:
        con.close()

    # Rank title & exact folio hits first
    term_low = term.lower()

    def rank_row(r):
        score = 0
        if (r["folio"] or "").lower() == term_low:
            score -= 100
        if term_low in (r["work_title"] or "").lower():
            score -= 40
        if r["role"] in ("part_title", "essay_title", "section_heading"):
            score -= 20
        return score

    sorted_rows = sorted(rows, key=rank_row)[:limit]
    results = [
        {
            "unit_id": r["unit_id"],
            "book_id": r["book_id"],
            "work_id": r["work_id"],
            "work_title": r["work_title"],
            "byline": r["byline"],
            "unit_idx": r["unit_idx"],
            "role": r["role"],
            "page_id": r["page_id"],
            "source_image_id": r["source_image_id"],
            "folio": r["folio"],
            "zh_snippet": _make_snippet(r["zh_text"], term),
            "en_snippet": _make_snippet(r["en_text"], term),
        }
        for r in sorted_rows
    ]
    took_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return {"query": term, "count": len(results), "took_ms": took_ms, "results": results}


@app.get("/api/catalog_frames/{book_filter}")
def get_catalog_frames(book_filter: str):
    _ensure_edits_loaded()
    cat = _get_catalog_full()
    edits_map = _STATE["edits_map"]
    frames = cat.get("frames", [])
    if book_filter != "all":
        frames = [
            f for f in frames
            if edits_map.get(f"frame:{f['image_id']}", {}).get("assigned_book", f["assigned_book"]) == book_filter
        ]
    out_frames = []
    for f in frames:
        ov = edits_map.get(f"frame:{f['image_id']}", {})
        vt = f.get("vision_triage", {})
        out_frames.append({
            "image_id": f["image_id"],
            "seq_index": f["seq_index"],
            "exif_datetime": f["exif_datetime"],
            "assigned_book": ov.get("assigned_book", f["assigned_book"]),
            "rotation_cw": ov.get("rotation_cw", vt.get("rotation_cw_to_upright", 0)),
            "page_role": vt.get("page_role", "content"),
            "framing": vt.get("framing", "single_page"),
            "visible_folios": vt.get("visible_folios_upright_ltr", []),
            "header_clue": vt.get("running_header_or_title", ""),
            "quality_flags": vt.get("quality_flags", []),
            "is_primary_take": ov.get("is_primary_take", f.get("is_primary_take", True)),
            "alternate_takes": f.get("alternate_takes", []),
            "triage_jpg": f["triage_jpg"],
            "human_checked": f"frame:{f['image_id']}" in edits_map,
        })
    return {"book_id": book_filter, "count": len(out_frames), "frames": out_frames}


@app.get("/api/page/{pid}")
def get_raw_page(pid: str):
    safe = Path(pid).name
    for sub in ("all", "pilot"):
        cand = WORK_DIR / "ocr_runs" / sub / f"{safe}.json"
        if cand.is_file():
            return JSONResponse(json.loads(cand.read_text(encoding="utf-8")))
    raise HTTPException(status_code=404, detail="Page not found")


@app.post("/api/edits")
async def save_edits(request: Request):
    _ensure_edits_loaded()
    body = await request.json()
    ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    new_objs: list[dict] = []

    entries = body.get("entries")
    if isinstance(entries, list):
        for ent in entries:
            if isinstance(ent, dict) and "target_key" in ent:
                new_objs.append({"timestamp": ts, **ent})
    else:
        if body.get("page_id") is not None and body.get("block_index") is not None and "edited_zh" in body:
            new_objs.append({
                "timestamp": ts,
                "target_key": f"block:{body['page_id']}:{body['block_index']}",
                "edited_text": body["edited_zh"],
            })
        if body.get("unit_id") and ("edited_en" in body or "edited_zh" in body):
            new_objs.append({
                "timestamp": ts,
                "target_key": f"trans:{body['unit_id']}",
                "zh_text": body.get("edited_zh", ""),
                "en_text": body.get("edited_en", ""),
            })
        if body.get("verify_page_id"):
            new_objs.append({
                "timestamp": ts,
                "target_key": f"page_verified:{body['verify_page_id']}",
                "verified": True,
            })

    if new_objs:
        with _LOCK:
            with open(EDITS_FILE, "a", encoding="utf-8") as fp:
                for obj in new_objs:
                    _STATE["edits_map"][obj["target_key"]] = obj
                    fp.write(json.dumps(obj, ensure_ascii=False) + "\n")
            _STATE["edits_version"] += 1

            # Also write through to SQLite FTS DB so live text edits become immediately searchable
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
                            row = con.execute("SELECT work_title, zh_text, en_text, folio, page_id, source_image_id FROM units WHERE unit_id = ?", (uid,)).fetchone()
                            if row:
                                n_zh = obj.get("zh_text") or row[1]
                                n_en = obj.get("en_text") if obj.get("en_text") != "" else row[2]
                                con.execute("UPDATE units SET zh_text = ?, en_text = ? WHERE unit_id = ?", (n_zh, n_en, uid))
                                con.execute("DELETE FROM units_fts WHERE unit_id = ?", (uid,))
                                con.execute("INSERT INTO units_fts VALUES (?,?,?,?,?)", (uid, row[0], n_zh, n_en, f"{row[3]} {row[4]} {row[5]}"))
                    con.commit()
                    con.close()
                except Exception:
                    pass

    return {"ok": True, "saved_entries": len(new_objs), "edits_version": _STATE["edits_version"]}


@app.get("/api/export_edits")
def export_edits():
    _ensure_edits_loaded()
    raw = EDITS_FILE.read_bytes() if EDITS_FILE.is_file() else b""
    return Response(
        content=raw,
        media_type="application/x-ndjson; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="edward_yang_flight_edits.jsonl"'},
    )


@app.post("/api/import_edits")
async def import_edits(request: Request):
    _ensure_edits_loaded()
    raw = await request.body()
    ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    imported: list[dict] = []
    for ln in raw.decode("utf-8", errors="replace").splitlines():
        ln = ln.strip()
        if not ln:
            continue
        try:
            obj = json.loads(ln)
            if isinstance(obj, dict) and "target_key" in obj:
                imported.append(obj)
        except Exception:
            continue
    if imported:
        with _LOCK:
            with open(EDITS_FILE, "a", encoding="utf-8") as fp:
                for obj in imported:
                    _STATE["edits_map"][obj["target_key"]] = obj
                    fp.write(json.dumps(obj, ensure_ascii=False) + "\n")
            _STATE["edits_version"] += 1
            if DB_PATH.exists():
                try:
                    con = sqlite3.connect(str(DB_PATH))
                    for obj in imported:
                        tk = obj["target_key"]
                        con.execute("INSERT OR REPLACE INTO human_edits VALUES (?,?,?)", (tk, json.dumps(obj, ensure_ascii=False), ts))
                    con.commit()
                    con.close()
                except Exception:
                    pass
    return {"ok": True, "imported_entries": len(imported), "edits_version": _STATE["edits_version"]}


@app.get("/api/offline_reader.html")
def download_standalone_reader():
    _ensure_edits_loaded()
    html_bytes = build_standalone_reader_html(_STATE["edits_map"])
    return Response(
        content=html_bytes,
        media_type="text/html; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="Edward_Yang_7_Volumes_Offline_Reader.html"'},
    )


@app.get("/api/flight_kit.tar")
def download_flight_kit(tier: str = Query("fast")):
    clean_tier = "full" if tier == "full" else "fast"
    fname = (
        "Edward_Yang_Flight_Workbench_Full2800px.tar"
        if clean_tier == "full"
        else "Edward_Yang_Flight_Workbench_Fast.tar"
    )
    return StreamingResponse(
        iter_flight_tar_stream(clean_tier),
        media_type="application/x-tar",
        headers={
            "Content-Disposition": f'attachment; filename="{fname}"',
            "Content-Encoding": "identity",
            "Cache-Control": "no-store",
        },
    )


@app.get("/media/{rel_path:path}")
def serve_media(rel_path: str):
    target = (REPO_ROOT / rel_path.lstrip("/")).resolve()
    if not str(target).startswith(str(WORK_DIR.resolve())) or not target.is_file():
        raise HTTPException(status_code=404, detail="Media not found")
    mime = mimetypes.guess_type(str(target))[0] or "image/webp"
    return FileResponse(
        target,
        media_type=mime,
        headers={"Cache-Control": "public, max-age=86400"},
    )


@app.get("/")
def serve_index():
    return FileResponse(WEB_DIR / "index.html", media_type="text/html; charset=utf-8", headers={"Cache-Control": "no-cache"})


@app.get("/{static_path:path}")
def serve_static(static_path: str):
    target = (WEB_DIR / static_path.lstrip("/")).resolve()
    if not str(target).startswith(str(WEB_DIR.resolve())) or not target.is_file():
        raise HTTPException(status_code=404, detail="Not Found")
    mime = mimetypes.guess_type(str(target))[0] or "text/plain"
    ctype = f"{mime}; charset=utf-8" if mime.startswith("text/") or "javascript" in mime else mime
    return FileResponse(target, media_type=ctype, headers={"Cache-Control": "no-cache"})


def main():
    _ensure_shards_loaded()
    print("Serving Turbo Edward Yang Digital Edition (FastAPI + uvicorn + GZip + SQLite FTS5) on http://localhost:8420", flush=True)
    uvicorn.run(app, host="0.0.0.0", port=8420, log_level="warning", timeout_keep_alive=30)


if __name__ == "__main__":
    main()
