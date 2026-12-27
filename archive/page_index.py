"""Index physical pages without copying passage text or changing the reading order."""
import re

try:
    from . import corpus
except ImportError:
    import corpus


_ROLES = {
    'qa_question': 'interview',
    'qa_answer': 'interview',
    'manuscript_diplomatic': 'manuscript',
    'timeline_entry': 'timeline',
    'toc_entry': 'reference',
    'library_label': 'reference',
}
_FIGURES = {
    'manuscript_or_diary_plate': 'manuscript',
    'photograph_or_still': 'photographs',
    'illustration_or_comic': 'art',
}


def _caption(text):
    # A numbered panel marker on its own is not a searchable caption.
    text = ' '.join((text or '').replace('[?]', '').split()).lstrip('▲▼→←↑↓ ')
    if not any(c.isalpha() for c in text) or text in ('上一頁／', '下一頁／'):
        return ''
    return text if len(text) <= 160 else text[:159].rstrip() + '…'


def _figure_types(kind, caption):
    if kind in _FIGURES:
        yield _FIGURES[kind]
    # The import groups character diagrams with maps and covers with posters.
    if kind == 'map_or_diagram' and re.search(r'地圖|地图|\bmap\b', caption, re.I):
        yield 'location'
    if kind == 'poster_or_cover':
        if re.search(r'海報|海报|\bposter\b', caption, re.I):
            yield 'poster'
        elif re.search(r'封面|\bcover\b', caption, re.I):
            yield 'reference'
    if kind in ('manuscript_or_diary_plate', 'poster_or_cover'):
        if re.search(r'日記|日记|\bdiary\b', caption, re.I):
            yield 'diary'
        if re.search(r'書信|通信|\b(?:letters?|correspondence)\b', caption, re.I):
            yield 'letter'
        if re.search(r'剪報|剪报|\bclippings?\b', caption, re.I):
            yield 'clipping'
        if re.search(r'劇本|剧本|對白本|\b(?:script|screenplay)\b', caption, re.I):
            yield 'script'
        if re.search(r'工作記事本|工作筆記本|拍攝計畫|道具說明|\bshooting plan\b', caption, re.I):
            yield 'production'
    if re.search(r'分鏡|分镜|\bstoryboards?\b', caption, re.I):
        yield 'art'
        yield 'production'


def build(books):
    """Return JSON-ready page metadata. Keep each printing and heading separate."""
    pages = {}
    for book in books:
        aligned = {pid: {'parts': {}, 'types': set(), 'captions': []}
                   for pid, _ in book['pages']}
        for summary in book['works']:
            wid = summary['work_id']
            work = corpus.read(corpus.STATIC / 'works' / (wid + '.json'))
            # Retain empty pages and the boundaries shared by adjacent works.
            for pid in work['source_pages']:
                aligned[pid]['parts'][wid] = {'units': [], 'figures': []}
            for unit in work['units']:
                # A stitched passage starts once even if it has multiple blocks.
                pids = dict.fromkeys(p['page_id'] for p in unit['provenance'])
                role = unit['role']
                for i, pid in enumerate(pids):
                    page = aligned[pid]
                    part = page['parts'][wid]
                    field = 'continues' if i else 'units'
                    part.setdefault(field, []).append(unit['unit_id'])
                    if role in _ROLES:
                        page['types'].add(_ROLES[role])
                    if role == 'cover_text' and work.get('kind') in ('front_matter', 'back_matter'):
                        page['types'].add('reference')
            for figure in work['figures']:
                page = aligned[figure['source_page_id']]
                ids = page['parts'][wid]['figures']
                if figure['plate_id'] not in ids:
                    ids.append(figure['plate_id'])
                caption = _caption(figure.get('caption_text'))
                if caption and caption not in page['captions']:
                    page['captions'].append(caption)
                page['types'].update(_figure_types(figure['figure_type'], caption))
        for page in aligned.values():
            page['types'] = sorted(page['types'])
        pages.update(aligned)
    return pages
