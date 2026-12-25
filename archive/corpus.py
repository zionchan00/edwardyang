"""Read the checked-in edition through the archive's existing per-work and per-page shards."""
import json
from pathlib import Path
import sys
from functools import lru_cache

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'archive_data'
STATIC = ROOT / 'work' / 'static_api'
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def load(path):
    return path.read_text(encoding='utf-8')


def read(path):
    return json.loads(load(path))


def ensure_index():
    # Image dimensions are optional. Only build text shards here, never run extraction or triage.
    target = STATIC / 'init.json'
    db = STATIC.parent / 'edward_yang_turbo.db'
    if not (target.exists() and db.exists()) or any(
        (DATA / name).stat().st_mtime > target.stat().st_mtime
        for name in ('all_ocr_double_keyed.json', 'all_digital_edition.json')
    ):
        from pipeline.build_turbo_index import build_shards_and_sqlite
        build_shards_and_sqlite({})


@lru_cache(maxsize=1)
def manifest():
    ensure_index()
    return read(STATIC / 'init.json')


@lru_cache(maxsize=1)
def contents():
    # Keep authoritative IDs, page alignment and multiple works per photographed page.
    info = {}
    for book in manifest()['books']:
        works = []
        for w in book['works']:
            full = read(STATIC / 'works' / (w['work_id']+'.json'))
            works.append(dict(w, pages=full['source_pages']))
        pages = [[s['page_id'], s.get('printed_folio')] for s in book['aligned_pages_summary']]
        info[book['book_id']] = dict(works=works, pages=pages)
    return info


def portable_shards(z, prefix):
    """Classic scripts load under file:// without fetch, a service worker or a local server."""
    def write(key, obj):
        js = 'archiveShard(' + json.dumps(key) + ',' + json.dumps(obj, ensure_ascii=False, separators=(',', ':')) + ');'
        z.writestr(prefix + 'edition/' + key + '.js', js)

    init = manifest()
    write('review_index', {'ocr_meta':init['ocr_meta'],
                           'aligned_by_book':{b['book_id']: b['aligned_pages_summary'] for b in init['books']}})
    search = []
    for book in contents().values():
        for w in book['works']:
            full = read(STATIC / 'works' / (w['work_id'] + '.json'))
            write('work/' + w['work_id'], full)
            for u in full['units']:
                if u['role']=='archive_hiatus':
                    continue
                p = u['provenance'][0]
                search.append([w['work_id'],u['unit_id'],p['page_id'],p.get('folio'),u['zh_text'],u['en_text']])
        for pid,_ in book['pages']:
            write('rapid_page/' + pid, read(STATIC / 'rapid_pages' / (pid + '.json')))
    write('search', search)
