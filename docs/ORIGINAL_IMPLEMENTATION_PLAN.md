# Original v3 Implementation Plan & Milestone Completion Ledger

> **Execution Status (December 2026)**: **100% Completed (`1,005 / 1,005` logical single pages across all `7` volumes, `174` stitched works, `5,377` bilingual units, `732` cropped plates, `5,497` localized block `bbox_1000` boxes, `0` pending translations).**
> For post-execution learnings, data contracts, and UI handoff requirements, see [`../AGENTS.md`](../AGENTS.md) and [`PROJECT_HANDOFF_AND_LEARNINGS.md`](PROJECT_HANDOFF_AND_LEARNINGS.md).

## Milestone Completion Summary vs. Original Plan

| Plan Phase | Status | Delivered Implementation & Artifacts |
| :--- | :--- | :--- |
| **Step 1: All-933 Frame Classifier & Triage** | **Done** | [`pipeline/step1_local_prep.py`](../pipeline/step1_local_prep.py), [`pipeline/step1_vision_triage.py`](../pipeline/step1_vision_triage.py), [`archive_data/raw_inventory.json`](../archive_data/raw_inventory.json), [`archive_data/triage_933.json`](../archive_data/triage_933.json), [`archive_data/catalog_933.json`](../archive_data/catalog_933.json) |
| **Step 2: Pilot + Hand-Scored Gold CER** | **Done** | [`pipeline/step2_prepare_pages.py`](../pipeline/step2_prepare_pages.py), [`pipeline/eval_gold_set.py`](../pipeline/eval_gold_set.py), [`archive_data/gold_cer_report.json`](../archive_data/gold_cer_report.json) (`0.000%` reconciled printed CER across `2,629` gold chars) |
| **Step 3: Full-Corpus OCR, Spaced Diffs & Figure Cropping** | **Done** | [`pipeline/step2_double_key_ocr.py`](../pipeline/step2_double_key_ocr.py), [`pipeline/save_subagent_ocr.py`](../pipeline/save_subagent_ocr.py), [`pipeline/fix_readability_and_diffs.py`](../pipeline/fix_readability_and_diffs.py), [`pipeline/localize_block_excerpts.py`](../pipeline/localize_block_excerpts.py), [`archive_data/all_ocr_double_keyed.json`](../archive_data/all_ocr_double_keyed.json) (`1,005/1,005` pages, `732` plates, `5,497` block `bbox_1000` boxes; final `203` pages completed at `$0.00` via subscription workers) |
| **Step 4: Joint Folio/Continuity Alignment & Chunked Translation** | **Done** | [`pipeline/step3_align_and_translate.py`](../pipeline/step3_align_and_translate.py), [`pipeline/save_subagent_translations.py`](../pipeline/save_subagent_translations.py), [`pipeline/publish_local_only.py`](../pipeline/publish_local_only.py), [`archive_data/glossary.json`](../archive_data/glossary.json), [`archive_data/all_digital_edition.json`](../archive_data/all_digital_edition.json) (`174` works, `5,377` bilingual units, `0` missing Book 1B folios) |
| **Step 5: Turbo Sharded Backend, `⌘K` FTS5 Search, Excerpt Review & Offline Flight Kit** | **Done (UI Handoff to Codex)** | [`pipeline/build_turbo_index.py`](../pipeline/build_turbo_index.py), [`pipeline/serve_edition.py`](../pipeline/serve_edition.py) (`11.8 KB` gzipped `/api/init` in `7.1 ms`, `3–8 ms` SQLite FTS5 `/api/search`), [`start_offline.py`](../start_offline.py), [`pipeline/bootstrap_from_git.py`](../pipeline/bootstrap_from_git.py), [`web/`](../web/) |

---

## Original v3 Architecture & Pilot-First Plan (Preserved Verbatim)

### 1. Initial 131-Frame Hypothesis & Verification Across All 933 Frames

Our initial sampling (`64` every-15th frames + `67` boundary frames) identified **5 distinct publications + 1 TFAI gallery brochure** (plus `IMG_1734.HEIC` street photo, `IMG_1746.HEIC` library monitor, `IMG_1966.MOV` `2.62 MB` iOS Live Photo companion clip, and `16` skipped camera file numbers deleted in-camera):

| Seg | Working Range | Publication Title & Imprint | Confirmed Quirks & Checks |
| :--- | :--- | :--- | :--- |
| **0** | `IMG_1734` – `IMG_1746` | **Outliers & Handout**: `IMG_1734` street shot; `IMG_1742–1745` TFAI *Special Exhibition* (`特展`) brochure + sketchpad; `IMG_1746` library catalog monitor. | `IMG_1742` / `IMG_1743` duplicate takes of `p. 12`. |
| **1A** | `IMG_1747` – `IMG_1913` | **Book 1 (Main): 《一一重構：楊德昌》 (*A One & A Two: Retrospective*)** — TFAM & TFAI, 2023 (`001183`). | `IMG_1747–1748` (`p. 53`) snapped *before* Front Cover (`IMG_1749`). Mixes diaries, `稿紙`, comics, stills, chronology. |
| **1B** | `IMG_1914` – `IMG_1973` | **Book 1 (Flip Side): 《楊德昌文稿選輯》 (*Selected Writings*)** — Dos-à-dos half of *A One & A Two* (`001183`). | Spreads flipped back-to-front (`48 → 6` → TOC `IMG_1971` → Cover `IMG_1972`), **but individual spread halves were shot left-then-right (`p. 8` then `p. 9`, then `p. 6`)** — requires post-OCR folio alignment, *not* naive array reversal! |
| **2** | `IMG_1974` – `IMG_2166` | **Book 2: 《杨德昌回顾影展》 (*In His Time: the Films of Edward Yang*)** — National Museum of Singapore, 2011. | **Simplified Chinese (`简体中文`) + English**; yellow margin bands. Ends with Back Cover (`IMG_2165`) + repeat Front Cover (`IMG_2166`). |
| **3** | `IMG_2167` – `IMG_2246` | **Book 3: 《一一重現：楊德昌》 (*The One and Only Edward Yang*)** — 31st HKIFF, 2007. | Starts at Front Cover (`IMG_2167`) + stamped Title Page (`IMG_2168`). **No back-cover photo** before Book 4 (`IMG_2247`). |
| **4** | `IMG_2247` – `IMG_2647` | **Book 4: 《再見楊德昌》 (*Edward Yang Revisited*)** — by Wang Yun-yen (`王昀燕`), red hardcover oral histories. | Contains stray repeat of Book 2's back cover at `IMG_2257`, plus 3 dust-jacket `稿紙` shots (`IMG_2645–2647`) after Back Cover (`IMG_2644`). |
| **5** | `IMG_2648` – `IMG_2682` | **Book 5: 《電影檔案 CINEDOSSIER：楊德昌》** — Chinese Taipei Film Archive / Golden Horse (`002900`). | `35` frames (`IMG_2648` Front Cover → `IMG_2682` Back Cover). Interior spreads (`IMG_2650–2681`) remain `180°` upside-down even after `exif_transpose`. |

### 2. Core Architectural Principles

1. **Pilot & Measured Gold Set Before Bulk Scale-Out**: Take Book 5 (`35` photos) + `20` stratified hard pages across Books 1–4 into one real working Web Reader + Inline Proofing View, hand-correct a gold subset, and measure exact Character Error Rate (`CER`) by content stratum (`printed_cjk`, `printed_en`, `manuscript_diplomatic`).
2. **Full-Page Gutter Splits + Two-Family Blind Double-Keying**:
   - Two-page spreads split once at the spine gutter (with generous `3.5–4%` safety overlap) into full-res `Left` and `Right` single-page images (`~2000×2800px`).
   - Two independent model keys transcribe each single page blindly into identical block schemas; normalized character-level alignment pinpoints exact spans where `A ≠ B` (mapping back to spaced coordinates so human review chips retain natural word spacing).
3. **Separate Pre-OCR Physical Prep from Post-OCR Sequence Alignment**:
   - *Before OCR*: Fix `0°/90°/180°/270°` rotation, split two-page spreads, drop non-book outliers, and cluster retake shots (`ORB/RANSAC` + sharpness score).
   - *After OCR*: Solve canonical page order & essay stitching as a joint sequence-alignment problem combining `visible_printed_folio`, `parsed_toc_tree`, `running_header`, `syntactic/semantic seam continuity`, and `capture_timestamp`.
4. **Immutable Data Model + Append-Only Human Edit Overlay**:
   - Machine outputs live in `archive_data/all_ocr_double_keyed.json` and `archive_data/all_digital_edition.json`. Manual edits and per-language approvals write to append-only `archive_data/human_edits.jsonl` and never get overwritten by pipeline rebuilds.
5. **Scholarly Fidelity Defaults**:
   - Preserve Simplified Chinese in Book 2 and Traditional Chinese in Books 1A/1B/3/4/5 verbatim as printed.
   - Preserve diplomatic markup (`<del>strikethroughs</del>`, `[?]`) on handwritten manuscripts.
   - Carry explicit printed page provenance (`p. 142`) and localized block coordinates (`bbox_1000`) on every paragraph.
