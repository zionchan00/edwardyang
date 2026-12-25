#!/usr/bin/env python3
"""
Offline Flight Kit Streamer & Standalone Single-File HTML Reader Builder:
  1. iter_flight_tar_stream(tier='fast'|'full'):
     Streams a POSIX .tar archive on-the-fly (preserving 0755 executable permissions on macOS
     Start_Edward_Yang_Offline.command and start_offline.py) with zero temporary disk overhead.
  2. build_standalone_reader_html(edits_map):
     Generates a single self-contained ~11 MB HTML file containing all 7 volumes, 174 essays,
     and 5,377 bilingual units (with cabin Dark Mode, instant offline search, EN/ZH/Parallel
     modes, per-paragraph ✓ Approve EN saved to localStorage, and .jsonl sync export).
"""
import io
import json
import queue
import tarfile
import threading
import time
from pathlib import Path

if __package__:
    from . import archive_access as access
else:
    import archive_access as access

REPO_ROOT = Path(__file__).resolve().parent.parent

README_FLIGHT_TEXT = """======================================================================
EDWARD YANG ARCHIVAL DIGITAL EDITION — OFFLINE FLIGHT KIT
======================================================================
Works 100% offline in Airplane Mode (macOS, Windows, Linux).
Requires NO internet connection and NO `pip install` packages.

HOW TO START ON YOUR LAPTOP:
  • macOS:
      Open Terminal in this folder and run:
          python3 start_offline.py
      (Or right-click `Start_Edward_Yang_Offline.command` -> Open)

  • Windows:
      Double-click `Start_Edward_Yang_Offline.bat`
      (or run `python start_offline.py` in PowerShell / Command Prompt)

  • Browser:
      Automatically opens http://127.0.0.1:8420

SAVING & SYNCING YOUR FLIGHT REVIEWS AFTER LANDING:
  1. Every `✓ Approve English` checkmark and text edit you make during
     your flight is saved automatically to:
         archive_data/human_edits.jsonl
  2. You can also click `✈ Flight Kit` -> `⬇ Export My Edits (.jsonl)`
     in the top bar at any time.
  3. After landing, open the cloud/master app, click `✈ Flight Kit` ->
     `⬆ Import Flight Edits (.jsonl)`, and select that file to merge
     all of your flight approvals & edits in 1 click!
======================================================================
"""


class _QueueWriter:
    def __init__(self, q: "queue.Queue[bytes | None]"):
        self.q = q

    def write(self, data: bytes) -> int:
        if data:
            self.q.put(bytes(data))
        return len(data)

    def flush(self):
        pass


def iter_flight_tar_stream(tier: str = "fast"):
    """Yield chunks of an on-the-fly POSIX .tar bundle for `fast` (~230 MB) or `full` (~890 MB)."""
    q: "queue.Queue[bytes | None]" = queue.Queue(maxsize=32)
    prefix = "edward_yang_flight"

    def producer():
        writer = _QueueWriter(q)
        try:
            with tarfile.open(fileobj=writer, mode="w|") as tf:
                # 1. README_FLIGHT.txt
                readme_bytes = README_FLIGHT_TEXT.encode("utf-8")
                ti = tarfile.TarInfo(name=f"{prefix}/README_FLIGHT.txt")
                ti.size = len(readme_bytes)
                ti.mode = 0o644
                ti.mtime = int(time.time())
                tf.addfile(ti, io.BytesIO(readme_bytes))

                # 2. Zero-dependency launchers
                for fname, mode in [
                    ("start_offline.py", 0o755),
                    ("pipeline/archive_access.py", 0o644),
                    ("Start_Edward_Yang_Offline.command", 0o755),
                    ("Start_Edward_Yang_Offline.bat", 0o644),
                ]:
                    fpath = REPO_ROOT / fname
                    if fpath.is_file():
                        data = fpath.read_bytes()
                        info = tarfile.TarInfo(name=f"{prefix}/{fname}")
                        info.size = len(data)
                        info.mode = mode
                        info.mtime = int(fpath.stat().st_mtime)
                        tf.addfile(info, io.BytesIO(data))

                def add_disk_file(src: Path, arc_rel: str, mode: int = 0o644):
                    if not src.is_file() or access.excluded(src.name):
                        return
                    st = src.stat()
                    info = tarfile.TarInfo(name=f"{prefix}/{arc_rel}")
                    info.size = st.st_size
                    info.mode = mode
                    info.mtime = int(st.st_mtime)
                    # Filter legacy catalogs and shards in memory, never mutate
                    # the original edition or the append-only edits file.
                    if src.name in ("catalog_933.json", "init.json", "human_edits.jsonl"):
                        if src.name == "human_edits.jsonl":
                            data = access.edit_log_bytes(src)
                        else:
                            obj = json.loads(src.read_text(encoding="utf-8"))
                            if src.name == "catalog_933.json":
                                obj = access.public_catalog(obj)
                            else:
                                obj["catalog"] = access.public_catalog(obj.get("catalog", {}))
                            data = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
                        info.size = len(data)
                        tf.addfile(info, io.BytesIO(data))
                    else:
                        with open(src, "rb") as fp:
                            tf.addfile(info, fp)

                # 3. Web frontend
                for wf in sorted((REPO_ROOT / "web").rglob("*")):
                    if wf.is_file():
                        add_disk_file(wf, wf.relative_to(REPO_ROOT).as_posix())

                # 4. Essential archive_data files
                for af in ["human_edits.jsonl", "catalog_933.json", "gold_cer_report.json"]:
                    add_disk_file(REPO_ROOT / "archive_data" / af, f"archive_data/{af}")

                # 5. Pre-sharded static_api + SQLite FTS5 search DB
                add_disk_file(REPO_ROOT / "work" / "edward_yang_turbo.db", "work/edward_yang_turbo.db")
                for sf in sorted((REPO_ROOT / "work" / "static_api").rglob("*.json")):
                    if sf.is_file():
                        add_disk_file(sf, sf.relative_to(REPO_ROOT).as_posix())

                # 6. Progressive fast-tier scans and catalog thumbnails
                img_dirs = ["pages_1150", "spreads_1200", "plates_900", "triage_1024"]
                if tier == "full":
                    img_dirs.extend(["pages_2800", "spreads_2400", "plates_cropped"])

                for dname in img_dirs:
                    dpath = REPO_ROOT / "work" / dname
                    if dpath.is_dir():
                        for imgf in sorted(dpath.iterdir()):
                            if imgf.is_file():
                                add_disk_file(imgf, f"work/{dname}/{imgf.name}")
        finally:
            q.put(None)

    threading.Thread(target=producer, daemon=True).start()
    while True:
        chunk = q.get()
        if chunk is None:
            break
        yield chunk


def build_standalone_reader_html(edits_map: dict) -> bytes:
    """Build a zero-server, single-file offline HTML book reader (~11 MB) for all 7 volumes."""
    ed_path = REPO_ROOT / "archive_data" / "all_digital_edition.json"
    ed = json.loads(ed_path.read_text(encoding="utf-8"))

    slim_books = []
    for b in ed.get("books", []):
        works_out = []
        for w in b.get("works", []):
            units_out = []
            for u in w.get("units", []):
                uid = u["unit_id"]
                zh = u.get("zh_text") or u.get("text") or ""
                en = u.get("en_text") or ""
                t_ov = edits_map.get(f"trans:{uid}")
                if t_ov:
                    if t_ov.get("zh_text"):
                        zh = t_ov["zh_text"]
                    if t_ov.get("en_text"):
                        en = t_ov["en_text"]
                prov = (u.get("provenance") or [{}])[0]
                pid = prov.get("page_id") or ""
                en_ok = bool(
                    (edits_map.get(f"unit_en_verified:{uid}", {}).get("verified"))
                    or (pid and edits_map.get(f"page_en_verified:{pid}", {}).get("verified"))
                    or (pid and edits_map.get(f"page_verified:{pid}", {}).get("verified"))
                )
                units_out.append({
                    "id": uid,
                    "r": u.get("role", "paragraph"),
                    "f": prov.get("folio") or pid,
                    "p": pid,
                    "zh": zh,
                    "en": en,
                    "ok": 1 if en_ok else 0,
                })
            works_out.append({
                "id": w["work_id"],
                "t": w.get("title", ""),
                "by": w.get("byline") or "",
                "fs": w.get("folio_span") or [],
                "u": units_out,
            })
        slim_books.append({
            "id": b["book_id"],
            "cov": b.get("coverage", {}),
            "w": works_out,
        })

    embedded_json = json.dumps(slim_books, ensure_ascii=False).replace("</script>", "<\\/script>")

    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Edward Yang Archive — Standalone Offline Flight Reader (All 7 Volumes)</title>
<style>
  :root {{
    --bg: #f5efe4; --panel: #fbf8f2; --ink: #1e1a17; --muted: #6e655d;
    --rule: rgba(36,28,22,0.16); --accent: #b33929; --green: #266d4b;
    --font-size: 1.08rem;
  }}
  body.dark {{
    --bg: #141312; --panel: #1d1b19; --ink: #ebe4d8; --muted: #9c9286;
    --rule: rgba(235,228,216,0.15); --accent: #e06352; --green: #48a878;
  }}
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; background: var(--bg); color: var(--ink); font-family: Georgia, 'Newsreader', 'Songti TC', 'Noto Serif TC', serif; line-height: 1.75; }}
  header {{ position: sticky; top: 0; z-index: 20; background: var(--panel); border-bottom: 1px solid var(--rule); padding: 0.55rem 1rem; display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; justify-content: space-between; }}
  select, input, button {{ font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.76rem; padding: 0.34rem 0.6rem; border-radius: 4px; border: 1px solid var(--rule); background: var(--bg); color: var(--ink); cursor: pointer; }}
  button.active {{ background: var(--accent); color: #fff; border-color: var(--accent); }}
  .shell {{ display: grid; grid-template-columns: 280px minmax(0, 1fr); min-height: calc(100vh - 54px); }}
  aside {{ border-right: 1px solid var(--rule); background: var(--panel); padding: 0.9rem; overflow-y: auto; height: calc(100vh - 54px); position: sticky; top: 54px; }}
  .toc-btn {{ display: block; width: 100%; text-align: left; border: none; background: transparent; padding: 0.45rem 0.55rem; border-radius: 4px; font-family: inherit; font-size: 0.88rem; color: var(--ink); margin-bottom: 0.2rem; }}
  .toc-btn.active {{ background: var(--bg); font-weight: 700; border-left: 3px solid var(--accent); }}
  main {{ padding: 2rem 2.2rem 5rem; max-width: 1080px; margin: 0 auto; width: 100%; }}
  .unit {{ padding: 0.65rem 0.8rem; border-bottom: 1px solid var(--rule); font-size: var(--font-size); }}
  .unit.approved {{ opacity: 0.72; }}
  .unit-bar {{ display: flex; justify-content: space-between; align-items: center; font-family: ui-monospace, Menlo, monospace; font-size: 0.7rem; color: var(--muted); margin-bottom: 0.35rem; }}
  .parallel {{ display: grid; grid-template-columns: 1fr 1.08fr; gap: 1.6rem; }}
  .prose p {{ margin: 0; white-space: pre-wrap; }}
  .prose p + p {{ margin-top: 0.85em; }}
  .ok-btn {{ border-color: var(--green); color: var(--green); padding: 0.16rem 0.5rem; }}
  .ok-btn.done {{ background: var(--green); color: #fff; }}
  @media (max-width: 860px) {{ .shell {{ grid-template-columns: 1fr; }} aside {{ position: static; height: auto; max-height: 240px; }} .parallel {{ grid-template-columns: 1fr; }} }}
</style>
</head>
<body>
<header>
  <div style="display:flex; gap:0.45rem; align-items:center; flex-wrap:wrap;">
    <strong style="font-size:0.95rem;">✈ Edward Yang Offline Reader</strong>
    <select id="book-sel"></select>
    <input id="search-box" type="search" placeholder="Search all 7 books…" style="width:185px;" />
  </div>
  <div style="display:flex; gap:0.35rem; align-items:center; flex-wrap:wrap;">
    <button data-m="en" class="active">English</button>
    <button data-m="parallel">Parallel 對照</button>
    <button data-m="zh">原文 ZH</button>
    <button id="btn-dec">A−</button>
    <button id="btn-inc">A+</button>
    <button id="btn-dark">☾ Cabin Dark</button>
    <button id="btn-hide-ok" title="Hide paragraphs you already checked off">Hide ✓: OFF</button>
    <button id="btn-export" style="border-color:var(--accent); color:var(--accent);">⬇ Export Edits (.jsonl)</button>
  </div>
</header>
<div class="shell">
  <aside id="toc"></aside>
  <main id="stage"></main>
</div>
<script>
const BOOKS = {embedded_json};
const LABELS = {{
  book5_cinedossier: 'Book 5 · Cinedossier 楊德昌',
  book1a_retrospective_2023: 'Book 1A · Retrospective 2023',
  book1b_selected_writings: 'Book 1B · Selected Writings',
  book2_singapore_yellow_2011: 'Book 2 · In His Time (2011)',
  book3_hkiff_one_and_only: 'Book 3 · HKIFF One and Only',
  book4_revisited_red: 'Book 4 · Edward Yang Revisited',
  tfai_brochure_or_sketch: 'Brochure · TFAI Exhibition'
}};
let curBook = BOOKS[0].id, curWork = BOOKS[0].w[0].id, mode = 'en', hideOk = false, fSize = 1.08;
const saved = JSON.parse(localStorage.getItem('ey_flight_reader_ok') || '{{}}');

function esc(s) {{ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }}
function paras(s, en) {{
  const t = String(s||'').trim();
  if (!t) return '';
  const out = [];
  t.split(/\\n{{2,}}/).forEach(p => {{
    if (!p.includes('\\n') && en && p.length > 900) {{
      let st = 0, re = /[.!?]["”’')]?\\s+(?=[A-Z“"])/g, m;
      while ((m = re.exec(p)) !== null) {{
        const pe = m.index + m[0].trimEnd().length, ns = m.index + m[0].length;
        if (pe - st >= 500 && p.length - ns >= 160) {{ out.push(p.slice(st, pe)); st = ns; }}
      }}
      if (st < p.length) out.push(p.slice(st));
    }} else out.push(p);
  }});
  return out.map(x => `<p>${{esc(x)}}</p>`).join('');
}}

const bSel = document.getElementById('book-sel');
BOOKS.forEach(b => {{ const o = document.createElement('option'); o.value = b.id; o.textContent = `${{LABELS[b.id]||b.id}} (${{b.w.length}} works)`; bSel.appendChild(o); }});
bSel.onchange = () => {{ curBook = bSel.value; const b = BOOKS.find(x=>x.id===curBook); curWork = b.w[0].id; render(); }};

function isOk(u) {{ return saved[u.id] !== undefined ? saved[u.id] : Boolean(u.ok); }}

function render(query) {{
  const b = BOOKS.find(x=>x.id===curBook) || BOOKS[0];
  document.getElementById('toc').innerHTML = b.w.map(w => `<button class="toc-btn ${{w.id===curWork&&!query?'active':''}}" data-w="${{w.id}}">${{esc(w.t)}}<div style="font-size:0.7rem;color:var(--muted);">${{w.fs.length?'p.'+w.fs[0]+'–'+w.fs[w.fs.length-1]:w.u.length+' blocks'}}</div></button>`).join('');
  document.querySelectorAll('.toc-btn').forEach(btn => btn.onclick = () => {{ curWork = btn.dataset.w; document.getElementById('search-box').value=''; render(); window.scrollTo(0,0); }});

  if (query && query.length >= 2) {{
    const ql = query.toLowerCase(), hits = [];
    BOOKS.forEach(bk => bk.w.forEach(wk => wk.u.forEach(u => {{
      if ((u.en||'').toLowerCase().includes(ql) || (u.zh||'').toLowerCase().includes(ql) || wk.t.toLowerCase().includes(ql)) hits.push({{bk, wk, u}});
    }})));
    document.getElementById('stage').innerHTML = `<h2>Search: "${{esc(query)}}" (${{hits.length}} matches)</h2>` + hits.slice(0, 80).map(h => `
      <div class="unit" style="cursor:pointer;" data-jb="${{h.bk.id}}" data-jw="${{h.wk.id}}">
        <div class="unit-bar"><span>${{esc(LABELS[h.bk.id])}} · ${{esc(h.wk.t)}} (p.${{esc(h.u.f)}})</span></div>
        <div class="prose">${{paras(h.u.en || h.u.zh, true)}}</div>
      </div>`).join('');
    document.querySelectorAll('[data-jw]').forEach(el => el.onclick = () => {{ curBook = el.dataset.jb; bSel.value = curBook; curWork = el.dataset.jw; document.getElementById('search-box').value=''; render(); window.scrollTo(0,0); }});
    return;
  }}

  const w = b.w.find(x=>x.id===curWork) || b.w[0];
  const okCnt = w.u.filter(isOk).length;
  let h = `<header style="position:static;padding:0 0 1rem;background:none;margin-bottom:1rem;"><div><div style="font-size:0.75rem;color:var(--accent);">${{esc(LABELS[b.id])}}</div><h1 style="margin:0.2rem 0;">${{esc(w.t)}}</h1><div style="color:var(--muted);">${{esc(w.by)}} · ✓ ${{okCnt}}/${{w.u.length}} Approved</div></div></header>`;
  w.u.forEach(u => {{
    const ok = isOk(u);
    if (hideOk && ok) return;
    let body = '';
    if (mode === 'en') body = `<div class="prose">${{paras(u.en || u.zh, true)}}</div>`;
    else if (mode === 'zh') body = `<div class="prose">${{paras(u.zh, false)}}</div>`;
    else body = `<div class="parallel"><div class="prose">${{paras(u.zh, false)}}</div><div class="prose">${{paras(u.en, true)}}</div></div>`;
    h += `<div class="unit ${{ok?'approved':''}}" data-uid="${{u.id}}">
      <div class="unit-bar"><span>p.${{esc(u.f)}} · ${{esc(u.r)}}</span><button class="ok-btn ${{ok?'done':''}}" data-tog="${{u.id}}">${{ok?'✓ EN Approved':'✓ Approve EN'}}</button></div>
      ${{body}}
    </div>`;
  }});
  document.getElementById('stage').innerHTML = h;
  document.querySelectorAll('[data-tog]').forEach(btn => btn.onclick = () => {{
    const id = btn.dataset.tog;
    saved[id] = !saved[id];
    localStorage.setItem('ey_flight_reader_ok', JSON.stringify(saved));
    render();
  }});
}}

document.querySelectorAll('[data-m]').forEach(btn => btn.onclick = () => {{
  mode = btn.dataset.m;
  document.querySelectorAll('[data-m]').forEach(b => b.classList.toggle('active', b===btn));
  render(document.getElementById('search-box').value.trim());
}});
document.getElementById('btn-dec').onclick = () => {{ fSize = Math.max(0.88, fSize - 0.08); document.documentElement.style.setProperty('--font-size', fSize+'rem'); }};
document.getElementById('btn-inc').onclick = () => {{ fSize = Math.min(1.45, fSize + 0.08); document.documentElement.style.setProperty('--font-size', fSize+'rem'); }};
document.getElementById('btn-dark').onclick = () => document.body.classList.toggle('dark');
document.getElementById('btn-hide-ok').onclick = (e) => {{ hideOk = !hideOk; e.target.textContent = 'Hide ✓: ' + (hideOk?'ON':'OFF'); render(); }};
document.getElementById('search-box').oninput = (e) => render(e.target.value.trim());
document.getElementById('btn-export').onclick = () => {{
  const ts = new Date().toISOString();
  const lines = Object.entries(saved).map(([uid, v]) => JSON.stringify({{timestamp: ts, target_key: 'unit_en_verified:' + uid, verified: Boolean(v)}}));
  const blob = new Blob([lines.join('\\n') + '\\n'], {{type: 'application/x-ndjson'}});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'edward_yang_flight_reader_edits.jsonl';
  a.click();
}};
render();
</script>
</body>
</html>"""
    return html.encode("utf-8")
