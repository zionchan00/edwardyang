"""Cross-check the catalogue against the source shards, without rendering any images."""
import json
import unittest

if __package__:
    from . import corpus, library, page_index
else:
    import corpus
    import library
    import page_index


class CatalogTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pages = page_index.build(library.BOOKS)
        cls.works = {
            w['work_id']: corpus.read(corpus.STATIC / 'works' / (w['work_id'] + '.json'))
            for book in library.BOOKS for w in book['works']
        }
        cls.materials = corpus.read(library.DATA / 'materials.json')
        cls.facets = corpus.read(library.DATA / 'facets.json')

    def test_all_pages_and_shared_boundaries(self):
        self.assertEqual(len(self.pages), 1005)
        self.assertEqual(self.pages.keys(), library.PAPER.keys())
        frames = {int(pid.split('_')[1]) for pid in self.pages}
        self.assertEqual(frames, set(library.SHELF))
        self.assertTrue(frames.isdisjoint(library.EXCLUDE))
        self.assertCountEqual(
            ((wid, pid) for pid, p in self.pages.items() for wid in p['parts']),
            ((wid, pid) for wid, w in self.works.items() for pid in w['source_pages']))

        # The heading and the first diary entry share a scan but have separate IDs.
        parts = self.pages['IMG_1970_S']['parts']
        self.assertEqual(parts['book1b_selected_writings_w03']['units'],
                         ['IMG_1970_S_b00', 'IMG_1970_S_b01'])
        self.assertEqual(parts['book1b_selected_writings_w04']['units'],
                         ['IMG_1970_S_b02', 'IMG_1970_S_b03'])

    def test_placement_of_units_continuations_and_plates(self):
        def indexed(field):
            return [(wid, pid, item) for pid, page in self.pages.items()
                    for wid, part in page['parts'].items() for item in part.get(field, [])]

        starts, continuations, plates = [], [], []
        for wid, work in self.works.items():
            for u in work['units']:
                first = u['provenance'][0]['page_id']
                starts.append((wid, first, u['unit_id']))
                for pid in {p['page_id'] for p in u['provenance']} - {first}:
                    continuations.append((wid, pid, u['unit_id']))
            for f in work['figures']:
                plates.append((wid, f['source_page_id'], f['plate_id']))
        self.assertEqual((len(starts), len(continuations), len(plates)), (5377, 184, 732))
        self.assertCountEqual(indexed('units'), starts)
        self.assertCountEqual(indexed('continues'), continuations)
        self.assertCountEqual(indexed('figures'), plates)

    def test_search_rows_and_portable_index_agree(self):
        rows = list(corpus.reading_index())
        expected = {}
        for wid, work in self.works.items():
            for unit in work['units']:
                if unit['role'] != 'archive_hiatus':
                    p = unit['provenance'][0]
                    expected[unit['unit_id']] = [wid, unit['unit_id'], p['page_id'],
                                                 p.get('folio'), unit['zh_text'], unit['en_text']]
        self.assertEqual(len(rows), 5313)
        self.assertCountEqual((r[1] for r in rows), expected.keys())
        for row in rows:
            self.assertEqual(row, expected[row[1]])

        portable = []

        def capture(path, script):
            if path == 'edition/search.js':
                arguments = script[script.index('(') + 1:script.rindex(')')]
                key, payload = json.loads('[' + arguments + ']')
                self.assertEqual(key, 'search')
                portable.extend(payload)

        corpus.portable_shards(capture)
        self.assertEqual(portable, rows)

    def test_page_tags_and_captions(self):
        for page in self.pages.values():
            self.assertTrue(set(page['types']) <= self.facets['types'].keys())
            self.assertEqual(len(page['captions']), len(set(page['captions'])))
            for caption in page['captions']:
                self.assertLessEqual(len(caption), 160)
                self.assertNotIn('[?]', caption)
        self.assertIn('letter', self.pages['IMG_1813_S']['types'])
        self.assertIn('poster', self.pages['IMG_1767_S']['types'])
        self.assertIn('location', self.pages['IMG_2640_L']['types'])
        self.assertIn('試拍', ' '.join(self.pages['IMG_1765_S']['captions']))

    def test_canonical_readings_and_facets(self):
        titles = corpus.read(library.DATA / 'titles.json')
        readings = {wid for wid, t in titles.items()
                    if not (t.get('headingFor') or t.get('divider') or t.get('alternateOf'))
                    and t.get('printing') != 'Chinese'}
        self.assertEqual(len(readings), 127)
        self.assertEqual(self.materials.keys(), readings)
        self.assertEqual(set(self.facets), {'types', 'subjects', 'films', 'voices'})
        for group, labels in self.facets.items():
            used = set()
            for wid, material in self.materials.items():
                tags = material[group]
                self.assertEqual(len(tags), len(set(tags)), (wid, group))
                used.update(tags)
            self.assertEqual(used, labels.keys(), group)
            for key, (label, aliases) in labels.items():
                self.assertTrue(label.strip() and aliases.strip(), (group, key))
                if group == 'films':
                    self.assertEqual(label, key)
                    self.assertRegex(aliases, r'[\u4e00-\u9fff]')

    def test_scan_and_passage_targets_belong_to_reading(self):
        volumes = set()
        for wid, material in self.materials.items():
            work = self.works[wid]
            pages = set(work['source_pages'])
            targets = pages | {u['unit_id'] for u in work['units']}
            for tag, target in material.get('targets', {}).items():
                self.assertIn(tag, material['types'], wid)
                self.assertIn(target, targets, wid)
            frames = {int(pid.split('_')[1]) for pid in pages}
            for scan in material.get('scans', []):
                volumes.add(work['book_id'])
                self.assertIn(scan['frame'], frames, wid)
                self.assertNotIn(scan['frame'], library.EXCLUDE)
                self.assertTrue(scan['title'].strip() and scan['types'], wid)
                self.assertTrue(set(scan['types']).issubset(material['types']), scan)
                if 'film' in scan:
                    self.assertIn(scan['film'], material['films'], scan)
        self.assertEqual(volumes, set(corpus.contents()))

    def test_footage_stills_and_reel_notebook(self):
        wid = 'book1a_retrospective_2023_w07'
        scans = {s['frame']: s for s in self.materials[wid]['scans']}
        for frame in (1765, 1766):
            self.assertTrue({'test', 'photographs'} <= set(scans[frame]['types']))
            self.assertEqual(scans[frame]['film'], 'A Brighter Summer Day')
            self.assertIn('still', scans[frame]['title'].lower())
        image_only = self.pages['IMG_1766_S']['parts'][wid]
        self.assertFalse(image_only['units'])
        self.assertEqual(len(image_only['figures']), 3)
        self.assertIn('Reel 18', scans[1769]['title'])
        self.assertIn('manuscript', scans[1769]['types'])
        for term in ('film reel', 'film rolls', '試拍', '试拍', '膠卷', '胶卷'):
            self.assertIn(term, self.facets['types']['test'][1])
