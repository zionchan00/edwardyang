# Edward Yang Archive

This reader uses the repository’s seven-volume digital edition. It retains the original bilingual passages, photographs, source IDs and human edit history. The 174 imported records appear as 127 numbered readings and 10 expandable section dividers. This groups 19 separate title records, 15 pairs of English and Chinese printings and three alternate captures with their companion texts or dividers. The 920 primary photographs yield 1,005 logical pages. Of 5,377 units, 64 indicate possible gaps and 5,313 contain searchable text. The book and page counts describe the available material. Some printed pages are missing and folios can repeat.

## Read the books

Open [Edward Yang’s English diary](https://zionchan00.github.io/edwardyang/#work/book1b_selected_writings_w04) or choose a volume in **Books**. Choose **Aa** for serif or sans serif type, size, line spacing and light or dark paper. **Text only** hides the scan. On a phone the reader starts in this view until you choose **Show scan**. Tap a passage to reveal its review and scan links.

In [The Green Ray](https://zionchan00.github.io/edwardyang/#work/book1b_selected_writings_w05/IMG_1961_S_b05), the sentence that starts on page 12 continues directly on page 14. Select either half of the sentence to review the corresponding page. The version links below the title open the manuscript on page 13 or return to the published essay. Search can find phrases spanning these joins.

When a work has separate printings, open it from the contents in your preferred language or select a printing below its title. **English**, **中文** and **Parallel** change the display of the selected source. Some printings have different lengths or include extra material. Within a single printing, the reader uses paired passages in their printed languages where identified.

The reading view removes uncertainty marks and deleted text, incorporates insertions and reflows prose for the screen. Paragraphs and some word spacing are editorial. To see the source line endings, title variants and crossed-out text, enable **Aa → Show transcription marks**. Use **Review** to check the actual transcriptions against the photographed pages.

## Explore connections

[Connections](https://zionchan00.github.io/edwardyang/#connections) starts with 29 editorial studies. Many fit more than one category. Filter by film or subject, or search the study titles, notes, contributors, film names and subject terms. **Films, people & topics** opens the earlier index and editorial paths. **Search** and **Books** still search the entire text.

- **Scenes** finds a particular moment, such as [the flashlight in the billiard parlor](https://zionchan00.github.io/edwardyang/#connections/study/flashlight-in-the-billiard-parlor?from=scenes). Studies can include proposed scenes and unfinished work. They link to the books, with no movie playback or timecodes.
- **Ideas over time** follows a question through dated sources. Pick a date to jump to that passage, or compare the earliest and latest. Approximate dates retain their ranges. The dates on oral histories indicate when the interviews took place.
- **Perspectives** opens two accounts together. The menus above the sources let you change either one. On a small screen, use **A** and **B** to move between the stacked sources.
- **Creative process** follows the surviving stages. For example, [the city gate in *The Wind*](https://zionchan00.github.io/edwardyang/#connections/study/wind-at-the-city-gate?from=making) links drawings with accounts of an unfinished production. The order groups related decisions and recollections. It does not establish the dates of undocumented events.
- **Interpretations** puts different readings of the same evidence together. Use **All sources** to see who else discussed it. The short introductions and notes are editorial interpretations. **English**, **中文** and **Parallel** apply to the passages from the books. Select **Read in context** for the surrounding text, **Scan** for the original photograph or **Review** for the corresponding source block.

To make your own comparison, tap a passage in the full reader or open a scan, choose **Compare**, then **Compare with first** on another passage or scan. The first source stays in your browser until you complete or clear the comparison. **Copy link** preserves both source IDs and the language. The offline reader and workshop offer **Copy public link** for the GitHub Pages version. Personal corrections stay local. Recipients see the published texts with their own corrections.

## Find a source

[Books](https://zionchan00.github.io/edwardyang/#books) and **Search** (press `/`) offer the same filters. Combine a book, material, subject, film and voice with text in English or Chinese. **Readings** groups printings and matching passages. **Pages** shows the individual source pages, including plates without text. Filtered Books links can be copied from the address bar. They refer to the published edition and carry your search terms. Personal edits stay on your device.

- [Critics’ reviews](https://zionchan00.github.io/edwardyang/#books?type=review&voice=critics) combines **Reviews & criticism** with **Critics**. Change the voice to Edward Yang to find his writing on other filmmakers.
- [Yi Yi storyboards](https://zionchan00.github.io/edwardyang/#books?type=storyboard&film=Yi+Yi&view=pages) opens the illustrated pages. Choose a thumbnail to inspect the scan or the title to read in context.
- [Film rolls](https://zionchan00.github.io/edwardyang/#books/retro?q=film+rolls&view=pages) finds test frames on pages 102–103 and a notebook on page 108 of the retrospective. These are reproductions in the book. They do not establish whether original reels were exhibited.

The catalog describes what readers can explore in a reading. A page can inherit a film, subject or voice from its reading. A tag is a lead for research. Check the original page before attributing a view or identifying an object.

## Correct a grouping or share a connection

1. Open **Books → Pages → Organize page**. You can also open the organizer from a scan or the review screen. If two pieces share a page, choose the section that belongs elsewhere.
2. Choose an existing reading in this book or create a new one. Leave the range unchecked to move only the chosen section on this page. Check it to include the remaining pages in the same source section. A passage spanning pages stays with its first page. Moving it retains its other scan references.
3. Correct the page tags or add your own keywords. A keyword is searchable across books, so it can connect recurring places, objects, people or motifs. Add a source or the reason behind the suggestion. Tags and notes apply to the current page only.
4. Save. **Catalog changes** can undo the latest operation in this session. The organizer can restore one page to the published edition. On the website or in a file copy, changes stay in this browser. The local workshop uses the append-only review journal.
5. In **Catalog changes**, select the pages you want to share and choose **Export selected**. The JSON file includes notes. Check them before sharing. **Review a file** previews each proposed change. Applying a selected page replaces its grouping, tags and note in the recipient’s copy. Conflicting pages require individual selection. There is no automatic upload. Use the [public suggestion form](https://github.com/zionchan00/edwardyang/issues/new?template=archive.md) for feedback or a proposal.

## Read locally

Extract the full ZIP and open the top-level `index.html`. Keep the adjacent folders in place. On desktop, use **Books → Selected Writings → Contents** to read a text, **Scans** for the visual index, or **Selections** for translated excerpts with notes. Choose **Parallel** for both languages or **Text only** for uninterrupted reading. The 27 curated excerpts are independent drafts, each linked back to its place in the imported edition. Fifteen corresponding printings are paired at work level. Texts, boundaries, credits and crops can contain errors. Check the photographed pages before citing.

The optional workshop in the locally built `--portable` ZIP uses standard Python 3.10+ with SQLite FTS5. From the extracted `workshop` folder, run `python3 server.py` (Windows `py -3 server.py`) and open `http://127.0.0.1:3000/`. The first start builds the text index locally. Use `--port 3001` to choose another port. The HTML inside the archive source folder is a template.

## Run from the source checkout

From the repository root, run `python3 start_offline.py`. Use `--no-browser` to skip automatic launch. The local URL defaults to `http://127.0.0.1:8420/`. In addition to Python with SQLite FTS5, decoding HEIC requires ImageMagick 7 with HEIC support or Pillow and pillow-heif. The reader creates stripped JPEGs, thumbnails and WebP previews under `archive/.local/` on demand. The large, optional original WebP pipeline remains available for the prior interface at `/classic` after bootstrap. Neither workflow needs metered OCR or translation services.

## Publish the static reader

The [website](https://zionchan00.github.io/edwardyang/) and [reader download](https://github.com/zionchan00/edwardyang/archive/refs/heads/gh-pages.zip) use the root of the `gh-pages` branch. This edition works as a static website or as a folder opened locally. The Python workshop is only included in the separate local package built with `--portable`.

Build from a clean source checkout after reviewing the current corrections in `archive_data/human_edits.jsonl`. The site includes the corrected text, approval states, crops and rotations. It omits the edit log, reviewer metadata, local databases and raw camera files.

```sh
node --test archive/test_reading.cjs archive/test_organization.cjs
python3 -m unittest -v archive.test_archive archive.test_catalog archive.test_studies test_launcher
python3 archive/server.py --site ../yang-site
python3 -m http.server 3000 --bind 127.0.0.1 --directory ../yang-site
```

Use a new output directory each time. Check `http://127.0.0.1:3000/` for search, parallel text, review and scans. When ready, sync only the contents of the generated directory into a separate clean checkout of `gh-pages`, including `.nojekyll`. Review the diff for stale or unrelated files, commit and push that branch. GitHub Pages deploys on pushes to `gh-pages`. Changes on `main` require a new site build. Never serve the root of the development checkout or expose the unauthenticated workshop as the public site.

## Keep changes

- **Review** checks the imported text. Select English, Mandarin or both. Approve one language at a time, use **Show approved** to undo, and select **Adjust crop** to replace a misplaced highlight. **Fit** always offers the surrounding scan. Transcriptions preserve the printed scripts. Readability breaks are display-only.
- **Direct reader** keeps a local journal when available. Use **Review → History & export → Export review log** before moving files or closing a tab without storage. Import the JSONL into a running workshop through its local API with `curl --data-binary @yang-proofreading.jsonl http://127.0.0.1:3000/api/import_edits`. Import only your own trusted file. Import appends all entries, including approvals. Later changes to the same field take precedence.
- **Workshop** saves edits to `archive_data/human_edits.jsonl`. Back up this append-only file. Proof edits are independent of the 27 curated drafts. The workshop has no authentication. Keep it on loopback and check publication rights before sharing the books.
- **Selected readings** use **Suggest an edit** to submit wording with a reason. Export those suggestions separately with **Export suggestions**. In the workshop or repository root run `python3 archive/server.py --import-edits yang-translation-edits.json`. Use `python3 archive/server.py --accept 12` or `--decline 12` with the actual suggestion number. Back up `archive/.local/reviews.sqlite`. Stale proposals must be revised against the current text. Bookmarks and reading position are browser-local.

## Maintaining the catalog

`data/materials.json` contains one entry per numbered reading. Direct scan references use the photograph number. Targets use a page ID or passage ID. `data/facets.json` defines tag keys, labels and search terms. `page_index.py` indexes the existing page, text and figure records at build time without opening scans. The same index covers each side of a photographed spread separately. Search loads the text index on demand. Changing metadata or moving a section never requires OCR or translation.

To publish approved corrections, review a proposal in a clean copy of the reader. Apply only the selected pages and export those changes. Merge their `pages` entries into `data/catalog-edits.json` by `pid`, retaining other approved pages. Remove private notes before committing. The build reads only the approved assignments and tags from this file and excludes personal catalog entries from the public site. Keep the original page IDs and source work IDs. Check the resulting contents, affected readings, image links and searches before publishing.

## Maintaining connections

Each entry in [data/studies.json](data/studies.json) has a stable URL slug, a question, a short editorial introduction, a cover photograph, subjects and one or more views. The view keys are `scenes`, `time`, `voices`, `making` and `debates`. Use `film` for one film or `films` for several. The film and subject keys come from [data/facets.json](data/facets.json).

Keep the evidence in reading order. Identify each source with a `unit` ID or a `frame` number. Attribute each note, distinguish a recollection from a proposal or a critic’s reading, and give dates only where documented. The optional `compare` list holds the two preferred passage IDs for contrasting interpretations. For a long passage covering several subjects, `anchor` and `anchorZh` can each name a short phrase in the corresponding language. The reader uses them to find relevant sentences. Edited text, page ownership and reading order are resolved when the source opens. If an edit removes the phrase, the whole passage is shown.

Run `python3 -m unittest archive.test_studies` to verify references, tags, excerpt cues and chronology. Editing a study requires rebuilding the reader, with no OCR or translation run.

## Maintenance

- The offline font is Source Serif 4, Latin variable roman from `@fontsource-variable/source-serif-4` 6.0.0, under the [SIL Open Font License](fonts/OFL.txt). The reader embeds both the font and its license.
- `data/titles.json` lists alternate title records with `headingFor` and section openings with `divider`. The `printing` and `pair` fields group alternate languages, and `alternateOf` links repeat scans.
- `data/reading-order.json` uses stable source unit IDs. Each `joins` entry names two sentence fragments. Each `pairs` entry contains the English units followed by the Chinese units, using the first ID of any joined passage. The `variant` list selects a separate version. The `titles` and `repeats` lists hide redundant headings, retakes and repeated pull quotes while reading. Leave uncertain matches and possible gaps visible. `reading.js` formats display text without changing the source records.
- `archive_data/` holds the original edition. The sharder joins OCR bounding boxes and the source blocks. `data/titles.json` adds display titles and editorial credits. `data/crosswalk.json` maps each selection to the first relevant text unit. `data/highlights.json` corrects one photographed page using upright coordinates. The journal’s `crop:{page_id}:{block_index}` records override these coordinates, with a null box to restore the default. Frame rotations apply in the scan viewer.
- `python3 -m unittest -v archive.test_archive` checks the corpus, packaging, links and edits. From the source checkout, `python3 archive/server.py --portable ../Yang-Archive-Full.zip` creates a fresh full package including the current book proofing log. Use a new filename. No local suggestion database or private frames are included. The smaller `--standalone ../Selections.html` contains only the curated drafts and selected scans.
