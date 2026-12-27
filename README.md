# 楊德昌文獻數位典藏 · Edward Yang Archival Digital Edition

**[Open the Edward Yang Archive](https://zionchan00.github.io/edwardyang/)** · [Download the offline reader](https://github.com/zionchan00/edwardyang/archive/refs/heads/gh-pages.zip)

Explore seven cinema publications from Taiwan, Hong Kong and Singapore about **Edward Yang (楊德昌, 1947–2007)**. Compare Chinese and English against the photographed pages, follow a film through interviews and criticism, or search across 127 readings. The photographs were taken at the Taiwan Film and Audiovisual Institute (TFAI).

## Start reading

- **On the web** open the [bookshelf](https://zionchan00.github.io/edwardyang/#books). Start with [a selected passage](https://zionchan00.github.io/edwardyang/#read/yang-1) or [connections around *Yi Yi*](https://zionchan00.github.io/edwardyang/#connections/film/Yi%20Yi).
- **[Connections](https://zionchan00.github.io/edwardyang/#connections)** brings together 23 scene studies and six chronologies of Yang’s writing. Start with [the two dates in *Yi Yi*](https://zionchan00.github.io/edwardyang/#connections/study/yi-yi-two-dates?from=making), [two critics on the ending of *That Day, on the Beach*](https://zionchan00.github.io/edwardyang/#connections/study/beach-unidentified-body) or [Yang on acting](https://zionchan00.github.io/edwardyang/#connections/study/acting-together). Some studies discuss endings.
- **Compare** any two passages or scans, even across books. Select **Compare** on the first and **Compare with first** on the second. [How to follow the sources](archive/README.md#explore-connections).
- **Offline** use the download above (about 500 MB). Extract the full folder, open `edwardyang-gh-pages/index.html` and keep the adjacent folders in place. This edition needs no installer, Git or Python. GitHub generates the download from the `gh-pages` branch. The default `main` branch contains the development project.
- **Source versions** open [The Green Ray](https://zionchan00.github.io/edwardyang/#work/book1b_selected_writings_w05) to read the published essay straight through. Choose **Manuscript · p. 13** under the title to see the handwritten draft. In bilingual volumes, separate printings share a contents entry.
- **Reading settings** open **Aa** to change the type, size, spacing or background. Choose **Show transcription marks** to see original line endings, deletions and uncertain text.
- **Checking translations** use **Parallel** to read both languages. Select **Review** beside a passage to compare it with the scan. Edits stay in the current browser. Use **Review → History & export → Export review log** to back up or share them. Export suggestions on the selected readings separately. The website, downloaded copy and local workshop each keep their own data.

For a local Mac copy you can refresh with Git, run these commands once in Terminal. For later updates, run `git -C "Yang Archive" pull --ff-only` from the same parent folder, then reopen the reader.

```sh
git clone --branch gh-pages --single-branch --depth 1 https://github.com/zionchan00/edwardyang.git "Yang Archive"
open "Yang Archive/index.html"
```

> **Picking up UI / frontend work with Codex or another coding agent?**
> Start with **[`AGENTS.md`](AGENTS.md)** (complete API & JSON contracts, `$0.00` zero-API invariants, 1-command local image/DB bootstrap, and user-tested UX requirements) and **[`docs/PROJECT_HANDOFF_AND_LEARNINGS.md`](docs/PROJECT_HANDOFF_AND_LEARNINGS.md)**.

---

## Run the local workshop from main

Run `python3 start_offline.py` from the repository root with Python 3.10+ and SQLite FTS5. For HEIC decoding install either ImageMagick 7 with HEIC support or Pillow and pillow-heif. This builds the search index locally on first launch and renders images as needed. The reader opens at `http://127.0.0.1:8420/`. The original interface remains at `/classic` after the optional image bootstrap below.

| Open the workshop | macOS | Windows |
| --- | --- | --- |
| Work offline | `Start_Edward_Yang_Offline.command` | `Start_Edward_Yang_Offline.bat` |
| Check GitHub first | `Check and Open.command` | `Check and Open.bat` |

Double-click a launcher in the project folder. The update launcher (`python3 launcher.py` on Linux) checks a Git clone on `main`. Press **Y** to allow a fast-forward update or **Enter** to keep the current version. It skips updates when offline, when the incoming version changes the review log, or when your checkout has staged changes or other tracked edits. It never uploads local work. Keep the terminal open while reading and press **Ctrl+C** to stop the workshop.

**Books** opens full contents and scans. **Reader** switches between English, Chinese and parallel text. **Connections** links scenes, production records, interviews and interpretations to the books. **Review** supports separate language approvals and adjustable source crops. The index contains 5,313 text units and 64 possible gap markers. Machine transcriptions, credits, translations and highlights need verification against the photographs.

See [the integrated reader guide](archive/README.md) for building the double-click ZIP, reviewing changes and keeping backups.

## Corpus Summary (`1,005 / 1,005` Pages Complete)

| Volume ID | Title & Imprint | Pages | Works | Bilingual Units | Plates |
| :--- | :--- | ---: | ---: | ---: | ---: |
| `book5_cinedossier` | 《電影檔案 CINEDOSSIER：楊德昌》 (Golden Horse / CTFA) | 68 | 19 | 415 | 50 |
| `tfai_brochure_or_sketch` | TFAI Special Exhibition Brochure & Sketches (`特展`) | 3 | 1 | 21 | 8 |
| `book1b_selected_writings` | 《楊德昌文稿選輯》 *Selected Writings* (2023 dos-à-dos volume) | 58 | 23 | 330 | 16 |
| `book3_hkiff_one_and_only` | 《一一重現：楊德昌》 *The One and Only Edward Yang* (31st HKIFF, 2007) | 78 | 25 | 850 | 55 |
| `book1a_retrospective_2023` | 《一一重構：楊德昌》 *A One & A Two: Retrospective* (TFAM / TFAI, 2023) | 163 | 22 | 645 | 288 |
| `book2_singapore_yellow_2011` | 《杨德昌回顾影展》 *In His Time* (National Museum of Singapore, 2011) | 189 | 46 | 699 | 83 |
| `book4_revisited_red` | 《再見楊德昌》 *Edward Yang Revisited* (ed. Wang Yun-yen `王昀燕`) | 446 | 38 | 2,417 | 232 |
| **Total** | **7 Volumes (`933` raw `.HEIC` frames triaged)** | **1,005** | **174** | **5,377** | **732** |

---

## Optional image pipeline and FastAPI server

All OCR transcripts, block bounding boxes (`bbox_1000`), sequence alignments, and English translations are already committed in [`archive_data/`](archive_data/). To reconstruct the gitignored `work/` WebP pyramid (`pages_2800`, `pages_1150`, `spreads_2400`, `spreads_1200`, `plates_cropped`, `plates_900`), pre-sharded static API JSONs (`work/static_api/*`), and SQLite FTS5 search index (`work/edward_yang_turbo.db`) from the raw `.HEIC` files:

```bash
# 1. Install local Python dependencies (no API keys required)
pip install pillow pillow-heif opencv-python-headless numpy fastapi uvicorn

# 2. Build local WebP pyramid, static API shards, and SQLite FTS5 DB ($0.00 offline)
python3 pipeline/bootstrap_from_git.py

# 3. Launch the async FastAPI server on http://127.0.0.1:8420
python3 pipeline/serve_edition.py
```

### Zero-Dependency Airplane-Mode Laptop Server
Once `work/` is built, you can run the entire app anywhere offline with **zero third-party `pip` packages** (uses only Python 3's built-in standard library):

```bash
python3 start_offline.py
```
*(Or double-click `Start_Edward_Yang_Offline.command` on macOS / `Start_Edward_Yang_Offline.bat` on Windows.)*

---

## Repository Layout

- [`AGENTS.md`](AGENTS.md) — Primary Codex / agent handoff specification, API contracts, `human_edits.jsonl` schema, and mandatory UI/UX rules.
- [`docs/PROJECT_HANDOFF_AND_LEARNINGS.md`](docs/PROJECT_HANDOFF_AND_LEARNINGS.md) — Complete engineering learnings, per-book photography forensics, Gold-Set CER report (`0.000%` reconciled printed CER), readability fixes, and review UX postmortem.
- [`docs/ORIGINAL_IMPLEMENTATION_PLAN.md`](docs/ORIGINAL_IMPLEMENTATION_PLAN.md) — Original v3 Pilot-First architectural plan and milestone ledger.
- [`archive_data/`](archive_data/) — Committed canonical JSON datasets (`all_digital_edition.json`, `all_ocr_double_keyed.json`, `catalog_933.json`, `triage_933.json`, `glossary.json`, `gold_cer_report.json`) + append-only [`human_edits.jsonl`](archive_data/human_edits.jsonl).
- [`pipeline/`](pipeline/) — Offline bootstrapper (`bootstrap_from_git.py`), sharder & FTS5 indexer (`build_turbo_index.py`), OpenCV block localizer (`localize_block_excerpts.py`), spaced-diff cleaner (`fix_readability_and_diffs.py`), FastAPI server (`serve_edition.py`), and Postgres cloud schema (`schema_neon_postgres.sql`).
- [`archive/`](archive/) — Integrated reader, review tools, local server and static site builder. See [publishing instructions](archive/README.md#publish-the-static-reader).
- [`web/`](web/) — Original interface at `/classic`.
- `Downloads/Oct 14, 2026/` — Immutable raw TFAI `.HEIC` camera captures.
