# Edward Yang Archival Digital Edition — Complete Engineering Handoff & Learnings

This document records every architectural decision, physical photography anomaly, empirical accuracy/cost measurement, backend optimization, and user-tested UX lesson from digitizing the `1.30 GB` (`933` `.HEIC` + `1` `.MOV`) Edward Yang (`楊德昌`) archival research collection photographed at the Taiwan Film and Audiovisual Institute (`TFAI`).

---

## 1. Physical Archive Forensics & Per-Volume Capture Quirks (`933` Frames → `1,005` Logical Pages)

Every camera frame in `Downloads/Oct 14, 2026/` was cataloged in [`archive_data/triage_933.json`](../archive_data/triage_933.json) and [`archive_data/catalog_933.json`](../archive_data/catalog_933.json) via [`pipeline/step1_local_prep.py`](../pipeline/step1_local_prep.py) and [`pipeline/step2_prepare_pages.py`](../pipeline/step2_prepare_pages.py). Key physical quirks already solved in `archive_data/` (do not regress these if re-aligning):

1. **Outliers & Strict Privacy Exclusions**:
   - **`IMG_1966.HEIC` + `IMG_1966.MOV`**: Non-book library desk/person iOS Live Photo capture — **strictly excluded** from all datasets, image folders, and UI views.
   - **`IMG_1734.HEIC`** (outdoor street photo), **`IMG_1746.HEIC`** (TFAI OPAC catalog monitor), **`IMG_2247.HEIC`** (blank dark surface before Book 4): isolated into `outliers_non_book` and excluded from book editions.
   - **`16` skipped camera file numbers** between `IMG_1734` and `IMG_2682`: deleted in-camera at TFAI, logged in `archive_data/raw_inventory.json`.
   - **`7` verified consecutive retake pairs** (`IMG_1742/1743`, `IMG_1891/1892`, `IMG_2194/2195`, `IMG_2218/2219`, `IMG_2421/2422`, `IMG_2599/2600`, `IMG_2645/2646`): clustered by ORB/RANSAC + sharpness score so duplicate takes are never double-stitched into essays.
2. **`tfai_brochure_or_sketch` (`IMG_1742–1745`, `3` logical pages, `pp. 12–15`)**:
   - TFAI *Special Exhibition* (`特展`) gallery brochure + sketchpad handout (`IMG_1742` & `IMG_1743` are duplicate shots of `p. 12`).
3. **`book1a_retrospective_2023` (`IMG_1747–1913` + `IMG_1973`, `163` logical pages, `pp. 3–322`)**:
   - *《一一重構：楊德昌》 A One & A Two: Edward Yang Retrospective* (TFAM & TFAI, 2023).
   - **Out-of-order front matter**: `IMG_1747–1748` (`pp. 52–53`) were photographed *before* the Front Cover (`IMG_1749`), and the half-title (`IMG_1973`) was photographed at the very end of Book 1B. [`pipeline/step3_align_and_translate.py`](../pipeline/step3_align_and_translate.py) hoists `IMG_1749` (Front Cover) and `IMG_1973` (Half-Title) ahead of `p. 52`.
   - Rich mixed media (`288` cropped plates): handwritten 1979 US diaries, `稿紙` gridded manuscripts, cartoons, newspaper/magazine facsimiles (`IMG_1758_S` 1980 UW *The Daily*, `IMG_1878_S` *Cahiers du Cinéma*, `IMG_1881_S–1882_S` Japanese press), and film stills.
4. **`book1b_selected_writings` (`IMG_1914–1972`, `58` logical pages, `pp. 6–59`, `0` missing folios)**:
   - *《楊德昌文稿選輯》 Selected Writings* — the dos-à-dos flip-side volume bound into *A One & A Two* (`vertical_rtl` Traditional Chinese).
   - **Reverse-spread capture trap**: The photographer flipped through spreads **back-to-front** (`p. 59 → p. 6 → TOC IMG_1971 → Cover IMG_1972`), **but photographed the two halves of each spread left-to-right** (`p. 8` then `p. 9`, followed by `p. 6` then `p. 7`)! Naive array reversal produces scrambled page pairs (`9, 8, 7, 6`). Joint folio + stream-continuity alignment in `step3_align_and_translate.py` reconstructed exact reading order (`Cover → TOC → pp. 6–59`) with **zero missing folios**.
5. **`book2_singapore_yellow_2011` (`IMG_1974–2165`, `189` logical pages, `pp. 27–221`)**:
   - *《杨德昌回顾影展》 In His Time: The Films of Edward Yang* (National Museum of Singapore, 2011).
   - Printed in **Simplified Chinese (`简体中文`) + English** with yellow margin bands. Scholarly fidelity rule: keep Simplified Chinese verbatim in source transcripts (never silently auto-convert `簡→繁` in stored JSON).
   - `IMG_2166` is a repeat shot of the front cover after Back Cover `IMG_2165` (flagged `is_stray_out_of_run: true`).
6. **`book3_hkiff_one_and_only` (`IMG_2167–2246`, `78` logical pages, `pp. 2–75`)**:
   - *《一一重現：楊德昌》 The One and Only Edward Yang* (31st Hong Kong International Film Festival, 2007).
   - Dense multi-column bilingual Traditional Chinese + English essays, interviews, and filmographies.
7. **`book4_revisited_red` (`IMG_2248–2647`, `446` logical pages, `pp. 14–368`)**:
   - *《再見楊德昌》 Edward Yang Revisited* (ed. Wang Yun-yen `王昀燕`), red hardcover oral-history collection (`2,417` units across `38` long-form collaborator interviews).
   - `IMG_2257` is an accidental repeat shot of Book 2's yellow back cover inside the Book 4 run (isolated & excluded). `IMG_2645–2647` are 3 dust-jacket `稿紙` manuscript shots captured after Back Cover `IMG_2644`.
8. **`book5_cinedossier` (`IMG_2648–2682`, `68` logical pages, `pp. 3–66`)**:
   - *《電影檔案 CINEDOSSIER：楊德昌》* (Chinese Taipei Film Archive / Golden Horse).
   - `35` camera frames (`IMG_2648` Front Cover → `IMG_2682` Back Cover). Interior two-page spreads (`IMG_2650–2681`) were `180°` upside-down even after EXIF transpose; rotated `180°` and split at the detected spine gutter (`+3.5%` overlap safety margin) into `68` crisp single pages.

---

## 2. Empirical Double-Keying Accuracy (Gold CER) & Zero-API-Cost Completion

### Measured Gold-Set Character Error Rate (`archive_data/gold_cer_report.json`)
Before scaling across all 7 books, we evaluated independent blind passes of **Key 1 (`Gemini 4 Neon`)** and **Key 2 (`Claude Sonnet 5.5`)** plus reconciled double-key consensus against a hand-proofread Gold Set ([`pipeline/eval_gold_set.py`](../pipeline/eval_gold_set.py)):
- **Printed Chinese & Multi-Column Pages (`2,629` substantive gold characters across `IMG_2650_R`, `IMG_2592_R`, `IMG_1967_S`, `IMG_2188_S`)**:
  - `Gemini 4 Neon` alone: **`0.038%` CER** (`1` char error: `作` → `乍` on `IMG_2592_R`)
  - `Claude Sonnet 5.5` alone: **`0.038%` CER** (`1` char error: `遁` → `進` on `IMG_1967_S`)
  - **Reconciled Double-Key Canonical**: **`0.000%` CER (`0` errors across `2,629` printed characters)**
- **Archival Facsimile with Cursive Handwritten Annotations (`IMG_1904_S`, `1,271` chars)**:
  - `Gemini 4 Neon`: **`0.000%` CER** (`0` errors) vs. `Claude Sonnet 5.5`: `1.101%` CER (`14` casing/annotation diffs).

### Token Economics Discovery & Strict `$0.00` Subscription Policy
- During bulk extraction, empirical token telemetry revealed that `Claude` tokenized dense Traditional Chinese output `2.85×` higher and `2800px` book scans `2.6×` higher than `Gemini`.
- More importantly, at page `802 / 1,005`, the project switched strictly away from metered credit-card API keys (`GEMINI_API_KEY` / `ANTHROPIC_API_KEY`) to **100% built-in subscription worker subagents (`$0.00` external API billing)** via [`pipeline/save_subagent_ocr.py`](../pipeline/save_subagent_ocr.py), [`pipeline/save_subagent_translations.py`](../pipeline/save_subagent_translations.py), and [`pipeline/publish_local_only.py`](../pipeline/publish_local_only.py), finishing all `1,005 / 1,005` OCR pages and all `5,377` translated units at `$0.00` additional API cost.
- **Going forward**: Never invoke paid external LLM HTTP APIs from repo scripts. All text data is complete in `archive_data/`.

---

## 3. Backend & Asset Performance Learnings (`1,017 ms` → `7.1 ms` Boot)

1. **Problem — The `12.72 MB` Monolith Bottleneck**:
   - The initial Python `ThreadingHTTPServer` prototype served a single `/api/bundle` payload (`12.72 MB` JSON) plus full `2800px` (`~345 KB`) WebP images inside list views, causing `>1,000 ms` boot times and image decode jank.
2. **Solution — Sharded Static API + Progressive 2-Tier WebP Pyramid + SQLite FTS5**:
   - [`pipeline/build_turbo_index.py`](../pipeline/build_turbo_index.py) pre-builds:
     - **Fast WebP Tier**: `work/pages_1150/*.webp` (avg **`68 KB`**, `5×` smaller than `2800px` masters), `work/spreads_1200/*.webp`, and `work/plates_900/*.webp` (avg **`36 KB`**, stamped with intrinsic `width` and `height` so `Reading Room` has **zero Cumulative Layout Shift**).
     - **Sharded JSON Payloads**: `work/static_api/init.json`, `work/static_api/works/{work_id}.json` (`174` essay shards), and `work/static_api/rapid_pages/{page_id}.json` (`1,005` pre-joined page review shards).
     - **SQLite 3.45 WAL + FTS5 Trigram Search Index**: `work/edward_yang_turbo.db` indexing all `5,313+` substantive bilingual units.
   - [`pipeline/serve_edition.py`](../pipeline/serve_edition.py) serves `/api/init` as an ultra-slim **`11.8 KB` gzipped TOC boot payload in `7.1 ms`** (`>1,000×` smaller), `/api/work/{id}` in `<2 ms` from RAM with `ETag`/`304`, and `/api/search?q=...` in **`3.1–7.8 ms`**.
   - **Cloud Preview Health-Check Gotcha**: Cloud IDE reverse proxies send `HEAD /` before loading previews; FastAPI `@app.get("/")` returns `405 Method Not Allowed` on `HEAD` unless wrapped with `HeadToGetMiddleware` (implemented in `serve_edition.py`).
3. **Future Public Deployment Architecture**:
   - Because `work/static_api/*` and the 2-tier WebP pyramid are completely static files, public hosting can be near-zero-cost and globally instant:
     - **Images & Static Shards**: Cloudflare R2 / CDN (or Vercel / Netlify static assets).
     - **Search & Collaborative Edits**: Either client-side WASM SQLite / Cloudflare D1 + Workers, or Postgres using the ready-to-run schema in [`pipeline/schema_neon_postgres.sql`](../pipeline/schema_neon_postgres.sql).

---

## 4. Text Readability & Diff-Engine Postmortems

1. **Bug #1 — Space-Stripped `dispute_windows` (`TheDailyEurope’sbabyboom...`)**:
   - *Symptom*: On `IMG_1758_S` (and `128` dispute windows across the corpus), `Disputed Spans` displayed English diffs with zero spaces (`TheDailyEurope’sbabyboomexplodesinAnalysisbyJonStewart...`), even though `canonical_blocks` and `raw_keys` had 100% clean word spacing!
   - *Root Cause*: `normalize_for_char_diff()` in `step2_double_key_ocr.py` ran `re.sub(r"\s+", "", txt)` before `SequenceMatcher` and sliced UI diff previews out of the whitespace-stripped string (which also broke 1-click `[Use G]` / `[Use C]` string replacement whenever a diff crossed a space).
   - *Fix*: [`build_spaced_and_compact()`](../pipeline/step2_double_key_ocr.py) maps compact `SequenceMatcher` character offsets back to the original properly spaced & paragraph-broken text, verified across all `1,005` pages (`0` space-stripped runs remaining) via [`pipeline/fix_readability_and_diffs.py`](../pipeline/fix_readability_and_diffs.py).
2. **Bug #2 — `83` Multi-Paragraph Facsimile Diffs & Identical Column-Order Swaps**:
   - *Symptom*: Pages with background newsprint/magazine clippings (`IMG_1758_S` 1,277-word UW *The Daily* article behind Edward Yang's cartoon; `IMG_1878_S` French *Cahiers du Cinéma*; `IMG_1881_S–1882_S` Japanese press) produced multi-thousand-character diffs when one OCR pass transcribed background newsprint and the other omitted it. Separately, `3` multi-column Q&A pages (like `IMG_2213_S` in Book 3) showed fake 590-char disputes only because the two OCR passes ordered columns differently.
   - *Fix*: `compute_char_diff()` now detects and clears identical block-order swaps (`IMG_2213_S` → `0` disputes, `green_exact_consensus`) and tags `>80`-char diffs as `"kind": "extra_block"`. In the UI, `extra_block` diffs must render inside a **collapsed `<details>` card** (`Secondary / Background Facsimile Text`) with clean multi-paragraph formatting—never as giant inline badges.
3. **Bug #3 — `93` Unbroken Multi-Page Oral-History Walls of Text (`1,600–5,282` chars)**:
   - *Symptom*: In Books 2 and 4, `93` long oral-history interview answers (`qa_answer` / `paragraph`, up to `5,282` English chars / ~900 words and `1,392` Chinese chars) had zero `\n` paragraph breaks in print, rendering as exhausting solid bricks of text.
   - *Fix*: Passively split unbroken paragraphs (`>900` EN chars or `>460` CJK chars with zero `\n`) at real sentence endings (`。！？` for CJK every ~280 chars; `[.!?]` + uppercase/quote for English every ~520 chars, excluding abbreviations `Mr.`, `Mrs.`, `Ms.`, `Dr.`, `Prof.`, `St.`, `No.`, `Vol.`, `Fig.`, `p.`, `pp.`, `vs.`, `etc.`, `U.S.`, `U.K.`, and single-letter initials) into multiple `<p>` tags at display time without mutating canonical stored strings, while preserving single `\n` line breaks in timelines, screenplays, and letters.

---

## 5. User-Validated Review Workbench UX Principles (Must-Have for Codex's New UI)

The user explicitly critiqued an earlier stacked-textarea review layout (where `92px` fixed-height dual Mandarin/English textareas had tiny internal scrollbars, a fixed non-resizable 48%/52% middle divider, an un-scoped global `Needs Review` queue, and a left scan image that scrolled off-screen leaving blank space). Any new UI **must** embody these 6 improvements:

1. **Side-by-Side Image Excerpts (`bbox_1000`) Right Next to Each Text Block**:
   - [`pipeline/localize_block_excerpts.py`](../pipeline/localize_block_excerpts.py) used OpenCV bright-paper foreground masking + multi-column `horizontal_ltr` / multi-tier `vertical_rtl` line projection to localize **`bbox_1000: [ymin, xmin, ymax, xmax]`** (`0..1000` normalized page coordinates) for all **`5,497` blocks across all `1,005` pages**.
   - Every review card should display a **cropped image of that exact `bbox_1000` excerpt** right beside its editable text so the reviewer's eyes compare image-to-text effortlessly side by side.
2. **Viewport-Locked Pinned Full-Page Scan + Auto-Zoom Spotlight + Draggable Divider**:
   - Lock the review workbench to viewport height (`100vh - header`) with independent scrolling on the right stream so the full-page scan on the left **never** disappears off-screen when scrolling down to block #27.
   - Include a **draggable middle splitter** (`20%–75%` width, plus a button to collapse the left pane when using inline side-by-side crops).
   - Auto-zoom (`~120%–205%` on `pages_2800`) and auto-pan the left full-page scan to center and spotlight the active block's `bbox_1000` region whenever a card becomes active.
3. **Full-Height Auto-Growing Editors (`0` Tiny Scrollboxes) + `A− / A+` Typography**:
   - Auto-size editable text areas to full content height (`overflow-y: hidden`) at comfortable book-reading size (`>= 1.05rem`), with `A− / A+` font-size controls.
4. **Independent Per-Language Approval (`EN · I Read English` vs. `ZH · I Read Mandarin` vs. `Both`)**:
   - **Critical user context**: The user reads **English** and does **not** read Mandarin.
   - Default to **`EN · I Read English`**: show clean full-width English editors (tucking Mandarin into an optional collapsed reference disclosure, and badging blocks with `unit.lang === 'en'` as *"Printed in English on Scan"*), queue unapproved pages in **sequential `1 → N` book order**, and let a single **`✓ Approve English`** checkmark (`Enter` / `⌘+Enter`) mark **only** `unit_en_verified:{unit_id}` while leaving `unit_zh_verified:{unit_id}` open for a Mandarin-reading collaborator.
5. **Instant Card Dismissal on Approval (`✓`) + Undo**:
   - As soon as a reviewer clicks `✓` on a block card, **that card immediately disappears/collapses out of the active unreviewed list** (with a `"Show N Approved / Undo"` toggle bar at the top) and focus + scan spotlight glide automatically to the next unapproved card.
6. **Volume-Scoped Queues by Default**:
   - Selecting a book (e.g., `Book 5 · Cinedossier`) must scope the default review queue to **that book**, with a separate explicit toggle if the user wants an all-7-books global queue.
