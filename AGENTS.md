# AGENTS.md — Codex & Agent Handoff Guide (Edward Yang Archival Digital Edition)

Welcome! If you are **Codex** (or another coding agent / engineer) picking up UI or full-stack work on this repository, **read this file first**. It captures the complete state of the 7-volume Edward Yang (`楊德昌`) archival digitization corpus, hard rules you must never violate, how to bootstrap all derived WebP images and SQLite search indexes locally in one `$0.00` offline command, every backend API & JSON contract, and all user-validated UX/readability lessons from prior iterations.

For deeper background, also read:
- [`docs/PROJECT_HANDOFF_AND_LEARNINGS.md`](docs/PROJECT_HANDOFF_AND_LEARNINGS.md) — Complete technical & UX learnings, per-book photography quirks across all 933 `.HEIC` frames, Gold-Set CER telemetry, and readability/review design postmortems.
- [`docs/ORIGINAL_IMPLEMENTATION_PLAN.md`](docs/ORIGINAL_IMPLEMENTATION_PLAN.md) — Original v3 Pilot-First digitization plan and milestone completion log.

---

## 1. Current Corpus & Project Status (100% Extracted & Translated)

All **`1,005 / 1,005` logical single pages** across all **7 archival publications** photographed at the Taiwan Film and Audiovisual Institute (`TFAI`) in `Downloads/Oct 14, 2026/` (`933` `.HEIC` frames + `1` `.MOV` clip) are **100% triaged, rotated, gutter-split, OCR'd, sequence-aligned, stitched into essays, localized with block bounding boxes, and translated into parallel English**:

| `book_id` | Publication | Logical Pages | Stitched Works | Bilingual Units | Cropped Plates | Printed Script & Layout |
| :--- | :--- | ---: | ---: | ---: | ---: | :--- |
| `book5_cinedossier` | 《電影檔案 CINEDOSSIER：楊德昌》 (Golden Horse / CTFA) | `68` (`pp. 3–66`) | `19` | `415` | `50` | Traditional Chinese (`繁體`), mixed horizontal & vertical |
| `tfai_brochure_or_sketch` | TFAI Special Exhibition Brochure & Sketches (`特展`) | `3` (`pp. 12–15`) | `1` | `21` | `8` | Traditional Chinese (`繁體`) |
| `book1b_selected_writings` | 《楊德昌文稿選輯》 *Selected Writings* (dos-à-dos flip half of Book 1) | `58` (`pp. 6–59`) | `23` | `330` | `16` | Traditional Chinese (`繁體`), vertical RTL (`直排`) + US manuscripts |
| `book3_hkiff_one_and_only` | 《一一重現：楊德昌》 *The One and Only Edward Yang* (31st HKIFF, 2007) | `78` (`pp. 2–75`) | `25` | `850` | `55` | Traditional Chinese + English (`繁體 / EN`), multi-column |
| `book1a_retrospective_2023` | 《一一重構：楊德昌》 *A One & A Two: Retrospective* (TFAM / TFAI, 2023) | `163` (`pp. 3–322`) | `22` | `645` | `288` | Traditional Chinese + English, diaries, `稿紙`, comics, plates |
| `book2_singapore_yellow_2011` | 《杨德昌回顾影展》 *In His Time* (National Museum of Singapore, 2011) | `189` (`pp. 27–221`) | `46` | `699` | `83` | **Simplified Chinese (`简体`) + English** (preserve verbatim!) |
| `book4_revisited_red` | 《再見楊德昌》 *Edward Yang Revisited* (ed. Wang Yun-yen `王昀燕`) | `446` (`pp. 14–368`) | `38` | `2,417` | `232` | Traditional Chinese (`繁體`), dense oral-history interviews |
| **Total** | **7 Volumes** | **`1,005`** | **`174`** | **`5,377`** | **`732`** | **`5,497` localized block `bbox_1000` boxes (`0` pending translations)** |

---

## 2. Hard Rules & Invariants (NEVER VIOLATE)

1. **STRICT `$0.00` External Metered API Rule**:
   - **NEVER** run scripts that make paid external API calls using `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, or `OPENAI_API_KEY` (specifically: do **not** run the network entrypoints of `pipeline/step1_vision_triage.py`, `pipeline/step2_double_key_ocr.py`, `pipeline/step3_align_and_translate.py`, or `pipeline/run_all_books.py`).
   - All OCR and translation data is already committed in `archive_data/all_ocr_double_keyed.json` and `archive_data/all_digital_edition.json`. Use **only** offline local scripts (`pipeline/bootstrap_from_git.py`, `pipeline/publish_local_only.py`, `pipeline/build_turbo_index.py`, `pipeline/fix_readability_and_diffs.py`, `pipeline/localize_block_excerpts.py`).
2. **Raw Masters Are Immutable**:
   - Never modify, rename, or delete anything inside `Downloads/Oct 14, 2026/`.
3. **Strict Privacy & Outlier Exclusions**:
   - Keep **`IMG_1966.HEIC` + `IMG_1966.MOV`** (library desk/person Live Photo) strictly excluded from all web views, thumbnails, and exports.
   - Keep non-book captures (`IMG_1734` street, `IMG_1746` OPAC monitor, `IMG_2247` blank surface) and stray/duplicate covers (`IMG_2257` stray Book 2 back cover inside Book 4; `IMG_2166` repeat Book 2 front cover) excluded from book reading flows.
4. **Append-Only Human Edit Overlay (`archive_data/human_edits.jsonl`)**:
   - Never overwrite or discard `archive_data/human_edits.jsonl`. Every user text edit, rotation tweak, or checkmark approval appends to `archive_data/human_edits.jsonl` and overlays cleanly at read/index time.
5. **Scholarly Script Fidelity**:
   - Preserve printed Traditional Chinese (`繁體`) vs. Simplified Chinese (`简体` in `book2_singapore_yellow_2011`) verbatim in canonical source text, and preserve diplomatic markup (`<del>...</del>`, `[?]`) on handwritten manuscripts.

---

## 3. One-Command Local Setup & Server Startup

Because `work/` (`~890 MB` of derived WebP image pyramids, pre-sharded static JSONs, and SQLite FTS5 database) is gitignored, run the offline bootstrapper once after cloning:

```bash
# 1. Install local Python image & server packages (no API keys needed)
pip install pillow pillow-heif opencv-python-headless numpy fastapi uvicorn

# 2. Reconstruct work/ (WebP pyramid + static_api shards + SQLite FTS5 DB) 100% offline ($0.00)
python3 pipeline/bootstrap_from_git.py

# 3A. Run the high-performance async FastAPI + uvicorn server on http://127.0.0.1:8420
python3 pipeline/serve_edition.py

# 3B. Or run the zero-dependency Python stdlib offline server (works in Airplane Mode without pip packages)
python3 start_offline.py
```

---

## 4. Backend API & Sharded Data Contracts (For UI Rebuilds)

When rebuilding the frontend (`web/` or a modern React / Next.js / Vite / SvelteKit UI), **do NOT fetch `archive_data/all_digital_edition.json` (`14 MB`) on initial boot**. That original monolith design caused `>1,000 ms` initial payload lag. Instead, consume the pre-sharded endpoints served by [`pipeline/serve_edition.py`](pipeline/serve_edition.py) (and [`start_offline.py`](start_offline.py)) backed by `work/static_api/*` and `work/edward_yang_turbo.db`:

### Endpoints
1. **`GET /api/init`** (`~12 KB` gzipped, `<7 ms`):
   - Fast boot payload: `books` (each with `book_id`, `coverage`, and lightweight `works` TOC array: `work_id`, `title`, `byline`, `folio_span`, `unit_count`, `figure_count`), `catalog` summary, `gold_cer` telemetry, `human_edits` map, `verified_pages_count`, and `seams_count`.
2. **`GET /api/work/{work_id}`** (`~8–25 KB` gzipped, `<2 ms`, with `ETag`/`304` + live `human_edits` overlay):
   - Full stitched essay/interview:
     - `figures[]`: `{ plate_id, source_page_id, source_image_id, figure_type, box_2d_1000: [ymin, xmin, ymax, xmax], caption_text, credit_text, plate_webp, fast_plate_webp, width, height }`
     - `units[]`: `{ unit_id, role, lang, text, zh_text, en_text, stitched_across_pages, review_tier, translation_status, provenance: [{ page_id, source_image_id, folio, block_index, bbox_1000: [ymin, xmin, ymax, xmax], page_webp, fast_page_webp, full_scan_webp, fast_spread_webp }] }`
3. **`GET /api/review_index`** (loaded lazily when entering Review / Proofing views):
   - `ocr_meta` (`1,005` compact page summaries including `page_id`, `assigned_book`, `printed_folio`, `review_tier`, `fast_page_webp`, `page_webp`, `fast_w`, `fast_h`, `total_chars`, `disputed_chars`, `agree_rate`, `sample_diffs`, and **`unit_ids[]`** for per-language progress & filtering), `seams_index` (`183` cross-page stitched units), and `aligned_by_book`.
4. **`GET /api/rapid_page/{page_id}`** (`<2 ms`, pre-joined page review shard):
   - Single-page metadata + `double_key_metrics.dispute_windows[]` + `matched_units[]` (each item containing `{ book_id, work_id, work_title, block_index, bbox_1000: [ymin, xmin, ymax, xmax], unit: {...} }`).
5. **`GET /api/search?q=...&book=all&limit=40`** (`3–8 ms`):
   - Bilingual Mandarin + English + title + folio search powered by `SQLite 3.45 WAL + FTS5 trigram` (with automatic `LIKE` / exact-folio fallback for 1–2 character CJK queries like `小野`, `一一`, `52`).
6. **`GET /api/catalog_frames/{book_filter}`**:
   - Visual 933-frame volume splitter / page-order filmstrip data.
7. **`POST /api/edits`** (write-through to RAM + `archive_data/human_edits.jsonl` + SQLite FTS5):
   - Accepts `{ "entries": [ { "target_key": "...", ... } ] }`.
   - **Canonical `target_key` conventions (preserve these in any new UI!)**:
     - `trans:{unit_id}` → `{ "target_key": "trans:IMG_1758_S_b03", "zh_text": "...", "en_text": "..." }`
     - `block:{page_id}:{block_index}` → `{ "target_key": "block:IMG_1758_S:3", "edited_text": "..." }`
     - `unit_en_verified:{unit_id}` → `{ "target_key": "unit_en_verified:IMG_1758_S_b03", "verified": true }` *(English-only approval!)*
     - `unit_zh_verified:{unit_id}` → `{ "target_key": "unit_zh_verified:IMG_1758_S_b03", "verified": true }` *(Mandarin-only approval!)*
     - `page_en_verified:{page_id}` / `page_zh_verified:{page_id}` / `page_verified:{page_id}` → `{ "verified": true }`
     - `frame:{image_id}` → `{ "rotation_cw": 180, "is_primary_take": true, "assigned_book": "..." }`
8. **`GET /media/work/...`**:
   - Serves progressive WebP tiers:
     - Fast preview tier (load first!): `work/pages_1150/*.webp` (`~68 KB`), `work/spreads_1200/*.webp`, `work/plates_900/*.webp` (`~36 KB`).
     - Master zoom tier (load only when zoomed `>115%`): `work/pages_2800/*.webp` (`~345 KB`), `work/spreads_2400/*.webp`, `work/plates_cropped/*.webp`.

---

## 5. User-Tested UX & Readability Requirements for the UI Rebuild

Every bullet below comes directly from hands-on user testing and critiques—**treat these as mandatory UX requirements** in the new UI:

1. **Side-by-Side Cropped Scan Excerpts (`bbox_1000`) + Pinned Auto-Zooming Full Scan**:
   - Users hate scrolling down a long list of text blocks while the original page image scrolls off-screen, and hate hunting through a dense multi-column scan to find which paragraph corresponds to which box.
   - **Do both**:
     - Lock the review view to viewport height (`100vh - header`) with **independent scrolling** on the right pane so the left full-page scan **never** scrolls off-screen (avoid `overflow-x: hidden` on ancestors, which breaks `position: sticky`; use `overflow-x: clip` or flex panes).
     - Render an **inline cropped image of `bbox_1000 = [ymin, xmin, ymax, xmax]`** (`0..1000` normalized page coordinates) directly **side-by-side** with each block's text card (e.g., via `<canvas>` `drawImage` from the cached page image, upgrading seamlessly from `pages_1150` to `pages_2800` once decoded—zero extra network requests).
     - Automatically pan & zoom the pinned left full-page scan to spotlight the active card's `bbox_1000` region whenever the user clicks, focuses, or advances to a card.
2. **Independent English-Only vs. Mandarin-Only Verification + 1-Click Dismissal**:
   - **The primary user reads English and does NOT read Mandarin.** Never force a reviewer to verify Mandarin and English together!
   - Provide a clear **Reviewer Language Mode** (`EN · I Read English` | `ZH · I Read Mandarin` | `Both · Bilingual`), defaulting to **English**.
   - In English mode:
     - Hide Mandarin editor clutter (optionally keep a subtle collapsed disclosure for reference; badge blocks where `unit.lang === 'en'` as *"Printed in English on Scan"*).
     - Order the book's unapproved pages in **natural `1 → N` reading order** (not sorted by Mandarin OCR character dispute count!).
     - Provide a 1-click **`✓ Approve English`** checkmark on every block card. Clicking it must mark **only** `unit_en_verified:{unit_id}` (`true`), **immediately dismiss/collapse that card out of the active stack** (with a `"Show N Approved / Undo"` toggle), and auto-advance the scan spotlight to the next excerpt.
3. **Zero Tiny Scroll-Trapped Textareas + Resizable Split Pane**:
   - Never put multi-sentence paragraphs inside fixed `90px` textareas with internal scrollbars. Auto-grow every editable block to its full content height (`overflow-y: hidden`) at comfortable editorial font size (`>= 1.05rem`), include `A− / A+` font controls, and provide a **draggable middle divider** between the left scan pane and right excerpt pane.
4. **Scope Review Queues to the Selected Volume by Default**:
   - If the user selects `Book 5 · Cinedossier` in the volume selector and switches to Review mode, show **`Book 5`'s** review queue—never silently dump them onto `Book 1A`'s `IMG_1758_S` from a global sort without scoping to the active book first.
5. **Spaced Micro Diffs vs. Collapsed Macro Facsimile Diffs**:
   - In `double_key_metrics.dispute_windows[]`, each item has `kind: "char_or_word"` (`<=80` chars) or `kind: "extra_block"` (`>80` chars, e.g., `IMG_1758_S`'s 1,277-word background 1980 UW *The Daily* newspaper article where one OCR key transcribed background newsprint and the other omitted it).
   - Preserve whitespace (`white-space: pre-wrap`) in micro diff chips, and **always render `kind === "extra_block"` (or `>100`-char) diffs inside a collapsed `<details>` card** with formatted multi-paragraph prose—never as giant inline red/blue spans.
6. **Readable Multi-Paragraph Prose Formatting in Reading Room**:
   - Across `all_digital_edition.json`, `93` oral-history interview answers in Books 2 & 4 are `1,600–5,282` English characters (`~900` words) with zero `\n`. Passively split ultra-long unbroken paragraphs (`>900` EN chars / `>460` CJK chars with no `\n`) at true sentence boundaries (skipping abbreviations like `Mr.`, `Mrs.`, `Dr.`, `St.`, `No.`, `p.`, `pp.`, `U.S.`) into readable 3–5 sentence `<p>` display blocks without mutating canonical text, while preserving single `\n` line breaks in timelines, letters, and screenplay dialogue.
7. **100% Offline / Airplane-Mode Compatibility**:
   - Do not use render-blocking CSS `@import url('https://fonts.googleapis.com/...')` (which stalls rendering when offline on a flight); load web fonts asynchronously (`media="print" onload="this.media='all'"`) with strong native macOS/Windows serif fallbacks (`Charter`, `Iowan Old Style`, `Georgia`, `Songti TC`, `PingFang TC`).
