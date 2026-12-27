"""Check study links against the same readings and scans available to a reader."""
import re
import unittest

if __package__:
    from . import corpus, library
else:
    import corpus
    import library


class StudiesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.studies = corpus.read(library.DATA / 'studies.json')
        cls.facets = corpus.read(library.DATA / 'facets.json')
        titles = corpus.read(library.DATA / 'titles.json')
        order = corpus.read(library.DATA / 'reading-order.json')
        cls.units = {}
        for book in library.BOOKS:
            for work in book['works']:
                wid = work['work_id']
                if titles[wid].get('headingFor') or titles[wid].get('divider'):
                    continue
                plan = order.get(wid, {})
                hidden = set(plan.get('titles', [])) | set(plan.get('repeats', []))
                source = corpus.read(corpus.STATIC / 'works' / (wid + '.json'))
                for unit in source['units']:
                    if unit['role'] in ('archive_hiatus', 'essay_title', 'part_title'):
                        continue
                    if unit['unit_id'] not in hidden:
                        cls.units[unit['unit_id']] = unit

    def check_text(self, value):
        self.assertIsInstance(value, str)
        self.assertTrue(value.strip())

    def check_tags(self, tags, allowed):
        self.assertIsInstance(tags, list)
        self.assertTrue(tags)
        self.assertEqual(len(tags), len(set(tags)), tags)
        for tag in tags:
            self.assertIn(tag, allowed)

    def check_frame(self, frame):
        self.assertIs(type(frame), int)
        self.assertNotIn(frame, library.EXCLUDE)
        self.assertIn(frame, library.SHELF)

    def test_studies_and_filters(self):
        self.assertTrue(self.studies)
        ids = [s['id'] for s in self.studies]
        self.assertEqual(len(ids), len(set(ids)))
        lenses = {'scenes', 'making', 'voices', 'debates', 'time'}
        self.assertEqual({lens for s in self.studies for lens in s['lenses']}, lenses)
        for study in self.studies:
            with self.subTest(study=study['id']):
                self.assertRegex(study['id'], r'^[a-z0-9]+(?:-[a-z0-9]+)*$')
                for field in ('title', 'question', 'intro'):
                    self.check_text(study[field])
                self.check_frame(study['cover'])
                self.check_tags(study['subjects'], self.facets['subjects'])
                self.check_tags(study['lenses'], lenses)
                if 'film' in study:
                    self.assertNotIn('films', study)
                    self.assertIn(study['film'], self.facets['films'])
                if 'films' in study:
                    self.check_tags(study['films'], self.facets['films'])
                self.assertIsInstance(study['evidence'], list)
                self.assertGreaterEqual(len(study['evidence']), 3)

    def test_evidence_and_sources(self):
        for study in self.studies:
            seen = set()
            for index, item in enumerate(study['evidence']):
                with self.subTest(study=study['id'], item=index):
                    for field in ('speaker', 'label', 'note'):
                        self.check_text(item[field])
                    for field in ('stage', 'date', 'anchor', 'anchorZh'):
                        if field in item:
                            self.check_text(item[field])
                    self.assertIn(item['role'], self.facets['voices'])
                    self.assertNotEqual('unit' in item, 'frame' in item,
                                        'Each item needs exactly one passage or frame')
                    target = item.get('unit', item.get('frame'))
                    self.assertNotIn(target, seen)
                    seen.add(target)
                    if 'frame' in item:
                        self.check_frame(target)
                        continue

                    self.assertTrue(target in self.units, f'Unavailable passage {target}')
                    unit = self.units[target]
                    self.assertTrue(unit['provenance'])
                    for p in unit['provenance']:
                        page = library.PAPER[p['page_id']]
                        self.assertEqual(p['source_image_id'], page['source_image_id'])
                        self.check_frame(int(p['source_image_id'][4:]))
                    for field in ('zh_text', 'en_text'):
                        self.check_text(unit[field])
                    for key, field in (('anchor', 'en_text'), ('anchorZh', 'zh_text')):
                        if key in item:
                            hint = item[key].casefold()
                            self.assertIn(hint, unit[field].casefold(),
                                          f'Excerpt hint {hint!r} missing in {target}')

            if 'compare' in study:
                with self.subTest(study=study['id']):
                    self.assertEqual(len(study['compare']), 2)
                    self.check_tags(study['compare'], seen)

    def test_ideas_over_time(self):
        for study in self.studies:
            if 'time' not in study['lenses']:
                continue
            with self.subTest(study=study['id']):
                years = []
                for item in study['evidence']:
                    # Use the first year for approximate dates and ranges.
                    year = re.search(r'\b(?:19|20)\d{2}\b', item['date'])
                    self.assertIsNotNone(year, item['date'])
                    years.append(int(year.group()))
                self.assertEqual(years, sorted(years))
                self.assertLess(years[0], years[-1])
