#!/usr/bin/env python3
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
ARTIFACT_PATH = Path(sys.argv[1]) if len(sys.argv) > 1 else (REPO_ROOT / "work" / "Edward_Yang_Offline_Flight_Reader.html")

ed = json.loads((REPO_ROOT / "archive_data" / "all_digital_edition.json").read_text(encoding="utf-8"))
edits_file = REPO_ROOT / "archive_data" / "human_edits.jsonl"
edits_map = {}
if edits_file.is_file():
    for ln in edits_file.read_text(encoding="utf-8").splitlines():
        if ln.strip():
            try:
                o = json.loads(ln)
                if "target_key" in o:
                    edits_map[o["target_key"]] = o
            except Exception:
                pass

slim_books = []
total_units = 0
for b in ed.get("books", []):
    works_out = []
    for w in b.get("works", []):
        units_out = []
        for u in w.get("units", []):
            if u.get("role") == "archive_hiatus":
                units_out.append({"id": u["unit_id"], "r": "hiatus", "f": "", "p": "", "zh": u.get("text", ""), "en": u.get("text", ""), "ok": 1})
                continue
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
                "l": u.get("lang", ""),
                "f": prov.get("folio") or pid,
                "p": pid,
                "zh": zh,
                "en": en,
                "ok": 1 if en_ok else 0,
            })
            total_units += 1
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
<title>Edward Yang Archival Digital Edition — Complete 7-Volume Offline Flight Reader</title>
<style>
  body {{
    --ey-bg: #f5efe4;
    --ey-panel: #fbf8f2;
    --ey-recess: #ebe3d3;
    --ey-ink: #1d1916;
    --ey-muted: #6b6158;
    --ey-rule: rgba(34, 26, 20, 0.16);
    --ey-accent: #b33929;
    --ey-green: #246b49;
    --ey-green-bg: rgba(36, 107, 73, 0.10);
    --ey-font-size: 1.08rem;
    margin: 0;
    background: var(--ey-bg);
    color: var(--ey-ink);
    font-family: 'Charter', 'Iowan Old Style', Georgia, 'Songti TC', 'PMingLiU', serif;
    line-height: 1.76;
    -webkit-font-smoothing: antialiased;
  }}
  body.cabin-dark {{
    --ey-bg: #131211;
    --ey-panel: #1c1a18;
    --ey-recess: #262320;
    --ey-ink: #eae3d7;
    --ey-muted: #9e9488;
    --ey-rule: rgba(235, 228, 216, 0.15);
    --ey-accent: #e26655;
    --ey-green: #4cb07e;
    --ey-green-bg: rgba(76, 176, 126, 0.14);
  }}
  *, *::before, *::after {{ box-sizing: border-box; }}
  [hidden] {{ display: none !important; }}
  .topbar {{
    position: sticky; top: 0; z-index: 30;
    background: var(--ey-panel);
    border-bottom: 1px solid var(--ey-rule);
    padding: 0.5rem 0.9rem;
    display: flex; flex-wrap: wrap; gap: 0.45rem 0.7rem;
    align-items: center; justify-content: space-between;
  }}
  select, input[type="search"], button {{
    font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
    font-size: 0.74rem;
    padding: 0.32rem 0.58rem;
    border-radius: 4px;
    border: 1px solid var(--ey-rule);
    background: var(--ey-bg);
    color: var(--ey-ink);
    cursor: pointer;
  }}
  button:hover {{ border-color: var(--ey-accent); }}
  button.active {{ background: var(--ey-accent); color: #fff; border-color: var(--ey-accent); }}
  .layout {{ display: grid; grid-template-columns: 275px minmax(0, 1fr); min-height: calc(100vh - 52px); }}
  .layout.toc-closed {{ grid-template-columns: 1fr; }}
  .layout.toc-closed aside {{ display: none; }}
  aside {{
    border-right: 1px solid var(--ey-rule);
    background: var(--ey-panel);
    padding: 0.85rem 0.75rem 3rem;
    overflow-y: auto;
    height: calc(100vh - 52px);
    position: sticky; top: 52px;
  }}
  .toc-item {{
    display: block; width: 100%; text-align: left;
    border: 1px solid transparent; background: transparent;
    padding: 0.46rem 0.55rem; border-radius: 4px;
    font-family: inherit; font-size: 0.87rem; line-height: 1.4;
    color: var(--ey-ink); margin-bottom: 0.2rem;
  }}
  .toc-item:hover {{ background: var(--ey-recess); }}
  .toc-item.active {{ background: var(--ey-bg); border-color: var(--ey-rule); border-left: 3px solid var(--ey-accent); font-weight: 700; }}
  .toc-sub {{ display: block; font-family: ui-monospace, Menlo, monospace; font-size: 0.67rem; color: var(--ey-muted); margin-top: 0.12rem; font-weight: 400; }}
  main {{ padding: 2rem 2rem 5rem; max-width: 1060px; margin: 0 auto; width: 100%; }}
  .essay-head {{ border-bottom: 1.5px solid var(--ey-ink); padding-bottom: 1.1rem; margin-bottom: 1.6rem; }}
  .kicker {{ font-family: ui-monospace, Menlo, monospace; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--ey-accent); }}
  h1 {{ font-size: clamp(1.55rem, 2.5vw, 2.2rem); line-height: 1.25; margin: 0.35rem 0 0.45rem; }}
  .unit {{ padding: 0.75rem 0.85rem; border-bottom: 1px solid var(--ey-rule); border-radius: 4px; font-size: var(--ey-font-size); }}
  .unit.is-ok {{ background: var(--ey-green-bg); }}
  .unit-meta {{
    display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap;
    font-family: ui-monospace, Menlo, monospace; font-size: 0.69rem; color: var(--ey-muted); margin-bottom: 0.4rem;
  }}
  .parallel {{ display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.08fr); gap: 1.75rem; }}
  .prose p {{ margin: 0; white-space: pre-wrap; }}
  .prose p + p {{ margin-top: 0.86em; }}
  .role-section_heading .prose, .role-essay_title .prose {{ font-weight: 700; font-size: 1.15em; }}
  .role-qa_question .prose {{ font-weight: 600; color: var(--ey-accent); }}
  .hiatus {{ padding: 0.7rem; margin: 1rem 0; background: var(--ey-recess); border: 1px dashed var(--ey-muted); font-family: ui-monospace, Menlo, monospace; font-size: 0.76rem; text-align: center; }}
  .ok-btn {{ border-color: var(--ey-green); color: var(--ey-green); padding: 0.18rem 0.52rem; }}
  .ok-btn.done {{ background: var(--ey-green); color: #fff; }}
  .edit-ta {{ width: 100%; min-height: 90px; font-family: inherit; font-size: var(--ey-font-size); line-height: 1.7; padding: 0.55rem; border: 1px solid var(--ey-accent); border-radius: 4px; background: var(--ey-panel); color: var(--ey-ink); margin-top: 0.35rem; }}
  .chapter-nav {{ display: flex; justify-content: space-between; gap: 1rem; margin-top: 2.5rem; padding-top: 1.25rem; border-top: 1px solid var(--ey-rule); }}
  @media (max-width: 860px) {{
    .layout {{ grid-template-columns: 1fr; }}
    aside {{ position: static; height: auto; max-height: 250px; border-right: none; border-bottom: 1px solid var(--ey-rule); }}
    .parallel {{ grid-template-columns: 1fr; gap: 0.9rem; }}
    main {{ padding: 1.25rem 1rem 4rem; }}
  }}
</style>
</head>
<body>
<div class="topbar">
  <div style="display:flex; gap:0.4rem; align-items:center; flex-wrap:wrap;">
    <button id="btn-toc" title="Show/Hide Contents Sidebar">☰ Contents</button>
    <select id="book-sel" aria-label="Select Book"></select>
    <input id="search-box" type="search" placeholder="Search 5,377 paragraphs…" style="width:185px;" />
  </div>
  <div style="display:flex; gap:0.32rem; align-items:center; flex-wrap:wrap;">
    <button data-m="en" class="active">English</button>
    <button data-m="parallel">Parallel 對照</button>
    <button data-m="zh">原文 ZH</button>
    <button id="btn-dec" title="Smaller text">A−</button>
    <button id="btn-inc" title="Larger text">A+</button>
    <button id="btn-dark" title="Toggle Cabin Dark Mode">☾ Cabin Dark</button>
    <button id="btn-hide-ok" title="Dismiss approved paragraphs as you review">Dismiss ✓: ON</button>
    <button id="btn-copy-sync" title="Copy your flight approvals &amp; edits to clipboard (.jsonl)">📋 Copy Sync</button>
  </div>
</div>

<div class="layout" id="shell">
  <aside id="toc"></aside>
  <main id="stage"></main>
</div>

<script>
const BOOKS = {embedded_json};
const LABELS = {{
  book5_cinedossier: 'Book 5 · 《電影檔案 CINEDOSSIER：楊德昌》 (68p)',
  tfai_brochure_or_sketch: 'Brochure · TFAI Exhibition & Sketches (3p)',
  book1b_selected_writings: 'Book 1B · 《楊德昌文稿選輯》Selected Writings (58p)',
  book3_hkiff_one_and_only: 'Book 3 · 《一一重現：楊德昌》HKIFF 2007 (78p)',
  book1a_retrospective_2023: 'Book 1A · 《一一重構：楊德昌》Retrospective 2023 (163p)',
  book2_singapore_yellow_2011: 'Book 2 · 《杨德昌回顾影展》In His Time 2011 (189p)',
  book4_revisited_red: 'Book 4 · 《再見楊德昌》Edward Yang Revisited (446p)'
}};

const st = JSON.parse(localStorage.getItem('ey_flight_v1_state') || '{{}}');
let curBook = st.book || BOOKS[0].id;
let curWork = st.work || BOOKS[0].w[0].id;
let mode = st.mode || 'en';
let hideOk = st.hideOk !== undefined ? st.hideOk : true;
let fSize = st.fSize || 1.08;
let cabinDark = Boolean(st.dark);
const okMap = JSON.parse(localStorage.getItem('ey_flight_v1_ok') || '{{}}');
const editMap = JSON.parse(localStorage.getItem('ey_flight_v1_edits') || '{{}}');
let editingUid = null;

if (cabinDark) document.body.classList.add('cabin-dark');
document.documentElement.style.setProperty('--ey-font-size', fSize + 'rem');
document.body.style.setProperty('--ey-font-size', fSize + 'rem');
document.getElementById('btn-hide-ok').textContent = 'Dismiss ✓: ' + (hideOk ? 'ON' : 'OFF');
document.querySelectorAll('[data-m]').forEach(b => b.classList.toggle('active', b.dataset.m === mode));

function savePrefs() {{
  localStorage.setItem('ey_flight_v1_state', JSON.stringify({{ book: curBook, work: curWork, mode, hideOk, fSize, dark: cabinDark }}));
}}
function esc(s) {{ return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }}

const ABBR = /\\b(?:Mr|Mrs|Ms|Dr|Prof|St|No|Vol|Fig|Jr|Sr|vs|etc|Jan|Feb|Mar|Apr|Aug|Sept|Oct|Nov|Dec|p|pp|U\\.S|U\\.K|[A-Z])\\.$/;
function formatParas(raw, isEn) {{
  const clean = String(raw || '').replace(/\\r\\n/g, '\\n').trim();
  if (!clean) return '';
  const out = [];
  clean.split(/\\n{{2,}}/).forEach(p => {{
    if (!p.includes('\\n') && isEn && p.length > 900) {{
      let start = 0, re = /[.!?]["”’')\\]]*\\s+(?=[A-Z“"‘'0-9])/g, m;
      while ((m = re.exec(p)) !== null) {{
        const pe = m.index + m[0].trimEnd().length, ns = m.index + m[0].length;
        const pref = p.slice(Math.max(start, pe - 14), pe);
        if (ABBR.test(pref)) continue;
        if (pe - start >= 500 && p.length - ns >= 160) {{ out.push(p.slice(start, pe).trim()); start = ns; }}
      }}
      if (start < p.length) out.push(p.slice(start).trim());
    }} else if (!p.includes('\\n') && !isEn && p.length > 480) {{
      let start = 0;
      for (let i = 0; i < p.length; i++) {{
        if ('。！？'.includes(p[i])) {{
          let end = i + 1;
          while (end < p.length && '」』”’）)'.includes(p[end])) end++;
          if (end - start >= 280 && p.length - end >= 95) {{ out.push(p.slice(start, end).trim()); start = end; i = end - 1; }}
        }}
      }}
      if (start < p.length) out.push(p.slice(start).trim());
    }} else {{
      out.push(p);
    }}
  }});
  return out.map(x => `<p>${{esc(x)}}</p>`).join('');
}}

function isUnitOk(u) {{
  return okMap[u.id] !== undefined ? Boolean(okMap[u.id]) : Boolean(u.ok);
}}
function getEn(u) {{ return editMap[u.id] && editMap[u.id].en !== undefined ? editMap[u.id].en : (u.en || ''); }}
function getZh(u) {{ return editMap[u.id] && editMap[u.id].zh !== undefined ? editMap[u.id].zh : (u.zh || ''); }}

const bSel = document.getElementById('book-sel');
BOOKS.forEach(b => {{
  const o = document.createElement('option');
  o.value = b.id;
  o.textContent = LABELS[b.id] || b.id;
  bSel.appendChild(o);
}});
bSel.value = curBook;

bSel.onchange = () => {{
  curBook = bSel.value;
  const b = BOOKS.find(x => x.id === curBook) || BOOKS[0];
  curWork = b.w[0].id;
  savePrefs();
  render();
  window.scrollTo(0, 0);
}};

function stepWork(delta) {{
  const bIdx = BOOKS.findIndex(x => x.id === curBook);
  const b = BOOKS[bIdx] || BOOKS[0];
  const wIdx = b.w.findIndex(x => x.id === curWork);
  if (wIdx + delta >= 0 && wIdx + delta < b.w.length) {{
    curWork = b.w[wIdx + delta].id;
  }} else if (wIdx + delta >= b.w.length && bIdx + 1 < BOOKS.length) {{
    curBook = BOOKS[bIdx + 1].id;
    bSel.value = curBook;
    curWork = BOOKS[bIdx + 1].w[0].id;
  }} else if (wIdx + delta < 0 && bIdx - 1 >= 0) {{
    curBook = BOOKS[bIdx - 1].id;
    bSel.value = curBook;
    const prevW = BOOKS[bIdx - 1].w;
    curWork = prevW[prevW.length - 1].id;
  }}
  savePrefs();
  render();
  window.scrollTo(0, 0);
}}

function render(query) {{
  const b = BOOKS.find(x => x.id === curBook) || BOOKS[0];
  let bookTotal = 0, bookDone = 0;
  b.w.forEach(w => w.u.forEach(u => {{ if (u.r !== 'hiatus') {{ bookTotal++; if (isUnitOk(u)) bookDone++; }} }}));

  document.getElementById('toc').innerHTML = `
    <div style="font-family:ui-monospace,Menlo,monospace; font-size:0.71rem; color:var(--ey-muted); padding:0 0.4rem 0.65rem; border-bottom:1px solid var(--ey-rule); margin-bottom:0.55rem;">
      <div><strong>${{esc(LABELS[b.id])}}</strong></div>
      <div style="color:var(--ey-green); margin-top:0.2rem;">✓ ${{bookDone}} / ${{bookTotal}} paragraphs approved</div>
    </div>
  ` + b.w.map(w => {{
    const wOk = w.u.filter(u => u.r !== 'hiatus' && isUnitOk(u)).length;
    const wTot = w.u.filter(u => u.r !== 'hiatus').length;
    const span = w.fs.length ? `p.${{w.fs[0]}}${{w.fs.length > 1 ? '–' + w.fs[w.fs.length - 1] : ''}}` : `${{wTot}} blocks`;
    return `<button class="toc-item ${{w.id === curWork && !query ? 'active' : ''}}" data-wid="${{w.id}}">
      ${{esc(w.t)}}
      <span class="toc-sub">${{esc(span)}} · ✓ ${{wOk}}/${{wTot}}</span>
    </button>`;
  }}).join('');

  document.querySelectorAll('.toc-item').forEach(btn => {{
    btn.onclick = () => {{
      curWork = btn.dataset.wid;
      document.getElementById('search-box').value = '';
      savePrefs();
      render();
      window.scrollTo(0, 0);
    }};
  }});

  if (query && query.length >= 2) {{
    const ql = query.toLowerCase();
    const hits = [];
    BOOKS.forEach(bk => bk.w.forEach(wk => wk.u.forEach(u => {{
      if (u.r === 'hiatus') return;
      if (getEn(u).toLowerCase().includes(ql) || getZh(u).toLowerCase().includes(ql) || wk.t.toLowerCase().includes(ql) || String(u.f).toLowerCase() === ql) {{
        hits.push({{ bk, wk, u }});
      }}
    }})));
    document.getElementById('stage').innerHTML = `
      <div class="essay-head">
        <div class="kicker">Offline Full-Archive Search</div>
        <h1>"${{esc(query)}}" — ${{hits.length}} matches across 7 volumes</h1>
      </div>
    ` + hits.slice(0, 100).map(h => `
      <div class="unit" style="cursor:pointer;" data-jb="${{h.bk.id}}" data-jw="${{h.wk.id}}" data-ju="${{h.u.id}}">
        <div class="unit-meta"><span>${{esc(LABELS[h.bk.id])}} · ${{esc(h.wk.t)}} (p.${{esc(h.u.f)}})</span><span>Jump →</span></div>
        <div class="prose">${{formatParas(getEn(h.u) || getZh(h.u), true)}}</div>
      </div>
    `).join('');
    document.querySelectorAll('[data-jw]').forEach(el => {{
      el.onclick = () => {{
        curBook = el.dataset.jb;
        bSel.value = curBook;
        curWork = el.dataset.jw;
        const targetUid = el.dataset.ju;
        document.getElementById('search-box').value = '';
        savePrefs();
        render();
        const row = document.getElementById('u-' + targetUid);
        if (row) row.scrollIntoView({{ behavior: 'smooth', block: 'center' }});
      }};
    }});
    return;
  }}

  const w = b.w.find(x => x.id === curWork) || b.w[0];
  const realUnits = w.u.filter(u => u.r !== 'hiatus');
  const okCount = realUnits.filter(isUnitOk).length;
  const remCount = realUnits.length - okCount;
  const spanStr = w.fs.length ? `Printed Pages ${{w.fs[0]}}–${{w.fs[w.fs.length - 1]}}` : `${{realUnits.length}} paragraphs`;

  let html = `
    <div class="essay-head">
      <div class="kicker">${{esc(LABELS[b.id])}} · ${{esc(spanStr)}}</div>
      <h1>${{esc(w.t)}}</h1>
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; color:var(--ey-muted); font-size:0.9rem;">
        <span>${{esc(w.by || '')}}</span>
        <span style="font-family:ui-monospace,Menlo,monospace; font-size:0.75rem;">
          <strong>${{remCount}}</strong> remaining · <span style="color:var(--ey-green);">✓ ${{okCount}} Approved</span>
          ${{remCount > 0 ? `<button id="btn-approve-essay" class="ok-btn" style="margin-left:0.5rem;">✓ Approve All ${{remCount}} in Essay → Next</button>` : ''}}
        </span>
      </div>
    </div>
  `;

  if (remCount === 0 && hideOk && realUnits.length > 0) {{
    html += `
      <div style="padding:1.5rem; background:var(--ey-panel); border:1px solid var(--ey-rule); border-radius:5px; text-align:center;">
        <strong>✓ All ${{realUnits.length}} paragraphs in this essay are approved!</strong>
        <div style="margin-top:0.65rem; display:flex; gap:0.5rem; justify-content:center;">
          <button id="btn-peek-approved">Show All ${{realUnits.length}} Paragraphs</button>
          <button id="btn-next-essay-top" class="active">Next Essay →</button>
        </div>
      </div>
    `;
  }}

  w.u.forEach((u, idx) => {{
    if (u.r === 'hiatus') {{
      html += `<div class="hiatus">${{esc(u.en)}}</div>`;
      return;
    }}
    const ok = isUnitOk(u);
    if (hideOk && ok) return;

    const enTxt = getEn(u);
    const zhTxt = getZh(u);
    const isEditing = editingUid === u.id;

    let body = '';
    if (isEditing) {{
      body = `
        <div>
          ${{mode !== 'en' ? `<label style="font-family:ui-monospace,Menlo,monospace;font-size:0.68rem;color:var(--ey-muted);">Mandarin:</label><textarea class="edit-ta" id="ta-zh-${{u.id}}">${{esc(zhTxt)}}</textarea>` : ''}}
          <label style="font-family:ui-monospace,Menlo,monospace;font-size:0.68rem;color:var(--ey-muted);">English:</label>
          <textarea class="edit-ta" id="ta-en-${{u.id}}">${{esc(enTxt || zhTxt)}}</textarea>
          <div style="margin-top:0.4rem; display:flex; gap:0.4rem; justify-content:flex-end;">
            <button data-cancel-edit="1">Cancel</button>
            <button class="ok-btn done" data-save-edit="${{u.id}}">✓ Save &amp; Approve EN</button>
          </div>
        </div>
      `;
    }} else if (mode === 'en') {{
      body = `<div class="prose">${{formatParas(enTxt || zhTxt, true)}}</div>`;
    }} else if (mode === 'zh') {{
      body = `<div class="prose">${{formatParas(zhTxt, false)}}</div>`;
    }} else {{
      body = `<div class="parallel"><div class="prose">${{formatParas(zhTxt, false)}}</div><div class="prose">${{formatParas(enTxt, true)}}</div></div>`;
    }}

    html += `
      <div class="unit role-${{esc(u.r)}} ${{ok ? 'is-ok' : ''}}" id="u-${{u.id}}">
        <div class="unit-meta">
          <span>#${{idx + 1}} · p.${{esc(u.f)}} · ${{esc(u.r)}}${{u.l === 'en' ? ' · Printed in EN' : ''}}</span>
          <div style="display:flex; gap:0.35rem;">
            <button data-edit="${{u.id}}">✎ Edit</button>
            <button class="ok-btn ${{ok ? 'done' : ''}}" data-ok="${{u.id}}">${{ok ? '✓ EN Approved (Undo)' : '✓ Approve EN'}}</button>
          </div>
        </div>
        ${{body}}
      </div>
    `;
  }});

  html += `
    <div class="chapter-nav">
      <button id="btn-prev-ch">← Previous Essay</button>
      <button id="btn-next-ch" class="active">Next Essay →</button>
    </div>
  `;

  document.getElementById('stage').innerHTML = html;

  document.querySelectorAll('[data-ok]').forEach(btn => {{
    btn.onclick = () => {{
      const uid = btn.dataset.ok;
      const target = w.u.find(x => x.id === uid);
      okMap[uid] = !isUnitOk(target);
      localStorage.setItem('ey_flight_v1_ok', JSON.stringify(okMap));
      render();
    }};
  }});

  document.querySelectorAll('[data-edit]').forEach(btn => {{
    btn.onclick = () => {{ editingUid = btn.dataset.edit; render(); }};
  }});
  document.querySelectorAll('[data-cancel-edit]').forEach(btn => {{
    btn.onclick = () => {{ editingUid = null; render(); }};
  }});
  document.querySelectorAll('[data-save-edit]').forEach(btn => {{
    btn.onclick = () => {{
      const uid = btn.dataset.saveEdit;
      const enEl = document.getElementById('ta-en-' + uid);
      const zhEl = document.getElementById('ta-zh-' + uid);
      editMap[uid] = editMap[uid] || {{}};
      if (enEl) editMap[uid].en = enEl.value;
      if (zhEl) editMap[uid].zh = zhEl.value;
      okMap[uid] = true;
      localStorage.setItem('ey_flight_v1_edits', JSON.stringify(editMap));
      localStorage.setItem('ey_flight_v1_ok', JSON.stringify(okMap));
      editingUid = null;
      render();
    }};
  }});

  const appAll = document.getElementById('btn-approve-essay');
  if (appAll) {{
    appAll.onclick = () => {{
      realUnits.forEach(u => {{ okMap[u.id] = true; }});
      localStorage.setItem('ey_flight_v1_ok', JSON.stringify(okMap));
      stepWork(1);
    }};
  }}
  const peekBtn = document.getElementById('btn-peek-approved');
  if (peekBtn) {{
    peekBtn.onclick = () => {{
      hideOk = false;
      document.getElementById('btn-hide-ok').textContent = 'Dismiss ✓: OFF';
      savePrefs();
      render();
    }};
  }}
  const nextTop = document.getElementById('btn-next-essay-top');
  if (nextTop) nextTop.onclick = () => stepWork(1);
  document.getElementById('btn-prev-ch').onclick = () => stepWork(-1);
  document.getElementById('btn-next-ch').onclick = () => stepWork(1);
}}

document.getElementById('btn-toc').onclick = () => document.getElementById('shell').classList.toggle('toc-closed');
document.querySelectorAll('[data-m]').forEach(btn => {{
  btn.onclick = () => {{
    mode = btn.dataset.m;
    document.querySelectorAll('[data-m]').forEach(b => b.classList.toggle('active', b === btn));
    savePrefs();
    render(document.getElementById('search-box').value.trim());
  }};
}});
document.getElementById('btn-dec').onclick = () => {{
  fSize = Math.max(0.88, Math.round((fSize - 0.08) * 100) / 100);
  document.body.style.setProperty('--ey-font-size', fSize + 'rem');
  savePrefs();
}};
document.getElementById('btn-inc').onclick = () => {{
  fSize = Math.min(1.48, Math.round((fSize + 0.08) * 100) / 100);
  document.body.style.setProperty('--ey-font-size', fSize + 'rem');
  savePrefs();
}};
document.getElementById('btn-dark').onclick = () => {{
  cabinDark = !cabinDark;
  document.body.classList.toggle('cabin-dark', cabinDark);
  savePrefs();
}};
document.getElementById('btn-hide-ok').onclick = (e) => {{
  hideOk = !hideOk;
  e.target.textContent = 'Dismiss ✓: ' + (hideOk ? 'ON' : 'OFF');
  savePrefs();
  render();
}};
document.getElementById('search-box').oninput = (e) => render(e.target.value.trim());

document.getElementById('btn-copy-sync').onclick = async (e) => {{
  const ts = new Date().toISOString();
  const lines = [];
  Object.entries(editMap).forEach(([uid, v]) => {{
    lines.push(JSON.stringify({{ timestamp: ts, target_key: 'trans:' + uid, zh_text: v.zh || '', en_text: v.en || '' }}));
  }});
  Object.entries(okMap).forEach(([uid, v]) => {{
    lines.push(JSON.stringify({{ timestamp: ts, target_key: 'unit_en_verified:' + uid, verified: Boolean(v) }}));
  }});
  const payload = lines.join('\\n') + (lines.length ? '\\n' : '');
  try {{
    await navigator.clipboard.writeText(payload || '# No new edits yet');
    e.target.textContent = `✓ Copied (${{lines.length}} entries)!`;
    setTimeout(() => {{ e.target.textContent = '📋 Copy Sync'; }}, 2500);
  }} catch (_) {{
    const blob = new Blob([payload], {{ type: 'application/x-ndjson' }});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'edward_yang_flight_edits.jsonl';
    a.click();
  }}
}};

render();
</script>
</body>
</html>"""

ARTIFACT_PATH.parent.mkdir(parents=True, exist_ok=True)
ARTIFACT_PATH.write_text(html, encoding="utf-8")
print(f"Wrote {ARTIFACT_PATH} ({ARTIFACT_PATH.stat().st_size / 1024 / 1024:.2f} MB, {total_units} bilingual units)")
