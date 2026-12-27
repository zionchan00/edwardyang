"""Resolve aligned primary scans and build browser and workshop editions."""
from pathlib import Path
from functools import lru_cache
import base64
import json
import subprocess
import shutil
import threading
import os
import zipfile
try:
    from . import corpus, page_index
except ImportError:
    import corpus, page_index

ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'data'
LOCAL = Path(os.getenv('YANG_LOCAL', ROOT / '.local'))
BOOKS = json.loads((DATA / 'books.json').read_text(encoding='utf-8'))
# Street, computer screen, personal Live Photo. Never include these in the archive.
EXCLUDE = {1734, 1746, 1966, 2247, 2166, 2257}
PAGES = ROOT.parent.parent / 'pages'
if (ROOT / 'portable.json').exists():
    inventory = json.loads((ROOT / 'portable.json').read_text(encoding='utf-8'))
    FILES = {i: PAGES / f'{i}.jpg' for i in inventory if i not in EXCLUDE}
else:
    FILES = {int(f.stem[4:]): f for f in (ROOT.parent / 'Downloads').glob('*/IMG_[0-9][0-9][0-9][0-9].HEIC')
             if int(f.stem[4:]) not in EXCLUDE}
if not FILES:
    raise SystemExit('No scans found. Extract the complete local ZIP or place archive beside Downloads in the repository.')
for b in BOOKS:
    aligned = corpus.contents()[b['corpus']]
    b.update(aligned)
    b['images'] = list(dict.fromkeys(int(pid[4:8]) for pid,_ in b['pages']))
    if any(i not in FILES for i in b['images']):
        raise RuntimeError('Missing a primary capture for '+b['name'])
SHELF = {i:b['id'] for b in BOOKS for i in b['images']}
ROWS = []
for name in ['yang','variants','roan','voices','dossier']:
    for row in json.loads((DATA / (name + '.json')).read_text(encoding='utf-8')):
        row['volume'] = SHELF[row['img']]
        ROWS.append(row)
BY_ID = {r['id']:r for r in ROWS}
ROTATE = {2167:90, 2248:90, 2644:-90, 1973:90, 1743:90}
ROTATE.update({i:90 for i in range(1914,1970) if i not in {1926,1927,1928,1965}})
INDEX = json.loads((DATA / 'navigation.json').read_text(encoding='utf-8'))
ROTATE.update({int(i):v for i,v in INDEX['rotations'].items()})
ROTATE.update({r['img']:r.get('rotate',0) for r in ROWS})
for row in ROWS:
    if row.get('pubImg'):
        ROTATE[row['pubImg']] = row.get('pubRotate',0)
gate = threading.BoundedSemaphore(2)

def render(src, dest, size, quality, angle=0, crop=None):
    """Use the repository's Python imaging dependencies or the previous ImageMagick workflow."""
    temp = dest.with_suffix(f'.{os.getpid()}.{threading.get_ident()}.tmp')
    webp = dest.suffix=='.webp'
    if shutil.which('magick'):
        args=['magick','-limit','thread','2',str(src),'-auto-orient']
        if angle:
            args+=['-rotate',str(angle)]
        if crop:
            x,y,r,bottom=crop
            args+=['-crop',f'{r-x}x{bottom-y}+{x}+{y}','+repage']
        if size:
            args+=['-thumbnail',f'{size}x{size}>']
        args+=['-strip','-define','webp:method=2','-quality',str(quality),'webp:-' if webp else 'jpeg:-']
        temp.write_bytes(subprocess.check_output(args,timeout=50))
    else:
        from PIL import Image, ImageOps
        if src.suffix.lower()=='.heic':
            import pillow_heif
            pillow_heif.register_heif_opener()
        with Image.open(src) as source:
            im=ImageOps.exif_transpose(source).convert('RGB')
            if angle:
                im=im.rotate(-angle,expand=True)
            if crop:
                im=im.crop(crop)
            if size:
                im.thumbnail((size,size))
            im.info.clear()
            im.save(temp,format='WEBP' if webp else 'JPEG',quality=quality,method=2)
    temp.replace(dest)


def scan(i):
    if i not in SHELF:
        raise KeyError(i)
    src = FILES[i]
    if src.suffix == '.jpg':
        return src
    dest = LOCAL / 'pages' / f'{i}_{ROTATE.get(i,0)}_{src.stat().st_mtime_ns}.jpg'
    if dest.exists():
        return dest
    with gate:
        dest.parent.mkdir(parents=True,exist_ok=True)
        render(src,dest,2100,84,angle=ROTATE.get(i,0))
    return dest

def thumbnail(i):
    if i not in SHELF:
        raise KeyError(i)
    if FILES[i].suffix == '.jpg':
        return PAGES.parent / 'thumbs' / f'{i}.jpg'
    img = scan(i)
    dest = LOCAL / 'thumbs' / img.name
    if dest.exists():
        return dest
    with gate:
        dest.parent.mkdir(parents=True,exist_ok=True)
        render(img,dest,320,81)
    return dest


PAPER = {p['page_id']:p for p in corpus.read(corpus.DATA / 'all_pages.json') if int(p['source_image_id'][4:]) in SHELF}
# The original localization runs used the catalog orientation. Rotate boxes with corrected scans.
DELTAS = {f['img_num']:(ROTATE.get(f['img_num'],0)-f['vision_triage']['rotation_cw_to_upright'])%360
          for f in corpus.read(corpus.DATA/'catalog_933.json')['frames'] if f['img_num'] in SHELF}
DELTAS = {i:v//90 for i,v in DELTAS.items() if v}

def leaf(pid, fast=False):
    page = PAPER[pid]
    i = int(page['source_image_id'][4:])
    if pid.endswith('_S') and not fast:
        return scan(i)
    if FILES[i].suffix == '.jpg':
        return PAGES.parent/'quick'/(pid+'.webp') if fast else PAGES/(pid+'.jpg')
    img = scan(i)
    dest = LOCAL / ('fast' if fast else 'leaves') / (pid+'_'+img.name)
    if fast:
        dest=dest.with_suffix('.webp')
    if dest.exists():
        return dest
    with gate:
        dest.parent.mkdir(parents=True,exist_ok=True)
        crop=None
        if not pid.endswith('_S'):
            width, height = page['upright_full_size']
            factor = min(1,2100/max(width,height))
            x,y,r,bottom = page['crop_box_on_upright']
            if DELTAS.get(i)==2:
                x,y,r,bottom = width-r,height-bottom,width-x,height-y
            x,y,r,bottom = [round(n*factor) for n in [x,y,r,bottom]]
            crop=(x,y,r,bottom)
        render(img,dest,1150 if fast else None,69 if fast else 93,crop=crop)
    return dest


def reviewed_catalog():
    """Only include intentionally published assignments and tags. Never copy private notes."""
    data = corpus.read(DATA/'catalog-edits.json')
    if data['format'] != 'yang-catalog-v1':
        raise ValueError('Unsupported catalog edition')
    result = {}
    for item in data['pages']:
        pid, edit = item['pid'], item['edit']
        if pid not in indexed_pages() or pid in result:
            raise ValueError('Unknown or repeated catalog page')
        result[pid] = dict(moves=edit['moves'], tags=edit['tags'])
    return result


@lru_cache(maxsize=1)
def indexed_pages():
    # The workshop can serve many requests against one immutable edition.
    return page_index.build(BOOKS)


def build(standalone=False, *, portable=False, public=False):
    pictures = {}
    if portable:
        pictures = {i:f'pages/{i}.jpg' for i in SHELF}
    elif standalone:
        ids = {b['cover'] for b in BOOKS} | {r[k] for r in ROWS for k in ('img','pubImg') if k in r}
        ids.update([2135,2139,1849,2111,1975,1789])
        for i in ids:
            pictures[i] = 'data:image/jpeg;base64,' + base64.b64encode(scan(i).read_bytes()).decode()
    books = [dict(b,total=len(b['images']),images=[i for i in b['images'] if not standalone or i in pictures]) for b in BOOKS]
    if standalone:
        books = [dict(b,works=[],pages=[]) for b in books]
    titles = DATA / 'titles.json'
    from pipeline.archive_access import read_edits
    corrections = read_edits(corpus.DATA/'human_edits.jsonl') if portable else {}
    if public:
        # Include the current readings, never reviewer or history metadata.
        fields = {'zh_text','en_text','edited_text','verified','rotation_cw','bbox_1000'}
        corrections = {k: {f:v for f,v in entry.items() if f in fields}
                       for k,entry in corrections.items() if not k.startswith('catalog:')}
    config = dict(rows=ROWS, titles=corpus.read(titles) if titles.exists() else {},
                  materials={} if standalone else corpus.read(DATA/'materials.json'),
                  pageIndex={} if standalone else indexed_pages(), facets=corpus.read(DATA/'facets.json'),
                  studies=[] if standalone else corpus.read(DATA/'studies.json'),
                  publishedCatalog={} if standalone else reviewed_catalog(),
                  readingOrder=corpus.read(DATA/"reading-order.json"), corrections=corrections,
                  deltas=DELTAS, baseAngles={i:v%360 for i,v in ROTATE.items() if i in SHELF},
                  highlights=corpus.read(DATA/'highlights.json'), crosswalk=corpus.read(DATA/'crosswalk.json'),books=books,pictures=pictures,offline=standalone or portable,
                  portable=portable, landmarks=INDEX['landmarks'], links=INDEX['links'])
    data = json.dumps(config,ensure_ascii=False).replace('<',r'\u003c')
    def read(name):
        return (ROOT / name).read_text(encoding='utf-8')
    code = read('app.js').replace('/*BOOKS*/', read('books.js'))
    code = code.replace('/*EDITION*/', '\n;'.join(read(name) for name in ('reading.js','edition.js','organization.js','organize.js','suggestions.js','catalog.js','studies.js','proof.js')))
    css = '\n'.join(read(name) for name in ('style.css','books.css','edition.css','organize.css','suggestions.css','catalog.css','studies.css','proof.css'))
    # The same licensed face is available in the web, workshop and file editions.
    face = base64.b64encode((ROOT/'fonts/source-serif-4.woff2').read_bytes()).decode('ascii')
    css = css.replace('/*FONT_LICENSE*/','/*'+read('fonts/OFL.txt')+'*/').replace('FONT_DATA',face)
    return read('index.html').replace('/*STYLE*/',css).replace(
        '/*CONFIG*/',data).replace('/*CODE*/',code)


def reader_images():
    """Only return derivatives of primary book photographs."""
    for i in sorted(SHELF):
        yield f'pages/{i}.jpg', scan(i)
        yield f'thumbs/{i}.jpg', thumbnail(i)
    for pid in PAPER:
        yield f'quick/{pid}.webp', leaf(pid, True)
        if not pid.endswith('_S'):
            yield f'pages/{pid}.jpg', leaf(pid)


def write_site(destination):
    """Build a fresh static site with no workshop, local journal or raw captures."""
    from pipeline.archive_access import excluded
    destination = destination.resolve()
    destination.mkdir()

    def output(name):
        path = (destination / name).resolve()
        if not path.is_relative_to(destination) or excluded(name):
            raise ValueError(f'Unexpected output path {name}')
        path.parent.mkdir(parents=True, exist_ok=True)
        return path

    def write_text(name, text):
        if excluded(text):
            raise ValueError(f'Excluded capture referenced in {name}')
        output(name).write_text(text, encoding='utf-8')

    write_text('.nojekyll', '')
    write_text('index.html', build(portable=True, public=True))
    corpus.portable_shards(write_text)
    for name, source in reader_images():
        shutil.copyfile(source, output(name))


def write_portable(destination):
    """Supply both a double-click edition and the standard-library, append-only workshop."""
    from pipeline.archive_access import edit_log_bytes, public_catalog
    prefix = 'Yang Archive/'
    workshop = prefix + 'workshop/'
    with zipfile.ZipFile(destination, 'x', compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr(prefix+'index.html', build(portable=True))
        z.write(ROOT/'START.txt', prefix+'START.txt')
        corpus.portable_shards(lambda name, text: z.writestr(prefix + name, text))
        z.writestr(workshop+'archive/portable.json', json.dumps(sorted(SHELF)))
        z.writestr(workshop+'server.py', 'import runpy\nrunpy.run_module("archive.server", run_name="__main__")\n')
        for src in sorted(ROOT.iterdir()):
            if src.is_file() and src.suffix in {'.py','.js','.css','.txt','.html','.md'}:
                z.write(src, workshop+'archive/'+src.name)
        for src in DATA.glob('*.json'):
            z.write(src, workshop+'archive/data/'+src.name)
        for name in ('source-serif-4.woff2','OFL.txt'):
            z.write(ROOT/'fonts'/name, workshop+'archive/fonts/'+name)
        for name in ['start_offline.py','pipeline/build_turbo_index.py','pipeline/archive_access.py',
                     'archive_data/all_pages.json','archive_data/all_digital_edition.json','archive_data/all_ocr_double_keyed.json']:
            z.write(corpus.ROOT/name, workshop+name)
        catalog = public_catalog(corpus.read(corpus.DATA/'catalog_933.json'))
        z.writestr(workshop+'archive_data/catalog_933.json',json.dumps(catalog,ensure_ascii=False))
        z.writestr(workshop+'archive_data/human_edits.jsonl',edit_log_bytes(corpus.DATA/'human_edits.jsonl'))
        for name, source in reader_images():
            z.write(source, prefix+name, compress_type=zipfile.ZIP_STORED)
