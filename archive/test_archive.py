import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

if __package__:
    from . import library, server
else:
    import library
    import server


class ArchiveTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        context = patch.object(server, 'LOCAL', Path(directory.name))
        context.start()
        self.addCleanup(context.stop)
        self.item = dict(passage='yang-1', field='en', base=library.BY_ID['yang-1']['en'],
                         replacement='New text', reason='Compare the Chinese.', author='Reader')

    def test_inventory(self):
        ids = [i for b in library.BOOKS for i in b['images']]
        self.assertEqual(len(set(ids)), len(ids))
        self.assertTrue(library.EXCLUDE.isdisjoint(ids))
        self.assertEqual(len(ids),920)
        self.assertEqual(len(library.PAPER),1005)
        self.assertEqual(len(library.ROWS), len(library.BY_ID))
        for row in library.ROWS:
            for i, box in [('img','box'),('pubImg','pubBox')]:
                if i=='pubImg' and not row.get('published'):
                    continue
                self.assertEqual(library.SHELF[row[i]],row['volume'])
                x,y,w,h = row[box]
                self.assertTrue(0<=x<x+w<=100 and 0<=y<y+h<=100)
            self.assertTrue(row['en'] and row['zh'] and row['page'])
        for i in library.EXCLUDE:
            with self.assertRaises(KeyError):
                library.scan(i)

    def test_edit_isolation_and_concurrent_review(self):
        with server.db() as c:
            server.propose(c, self.item)
        with server.db() as c:
            server.propose(c, dict(self.item, replacement='Alternative'))
        with server.db() as c:
            self.assertEqual(server.current(c,'yang-1','en'),self.item['base'])
            server.moderate(c,1,True)
        with server.db() as c:
            self.assertEqual(server.current(c,'yang-1','en'),'New text')
            self.assertEqual(server.current(c,'yang-1','zh'),library.BY_ID['yang-1']['zh'])
            with self.assertRaises(ValueError):
                server.moderate(c,2,True)
        with server.db() as c:
            server.moderate(c,2,False)
            self.assertEqual(server.current(c,'yang-1','en'),'New text')
        with server.db() as c:
            with self.assertRaises(ValueError):
                server.propose(c, self.item)

    def test_invalid_edits(self):
        for change in [dict(field='en',reason='  '),dict(field='id'),dict(passage='unknown'),
                       dict(replacement=self.item['base']),dict(replacement='x'*6001)]:
            with self.subTest(change=change), server.db() as c, self.assertRaises(ValueError):
                server.propose(c,dict(self.item,**change))

    def test_import_is_idempotent_and_cannot_approve(self):
        data = [dict(self.item, status='pending'), dict(self.item, status='accepted')]
        with server.db() as c:
            self.assertEqual(server.import_reviews(c, data), 1)
        with server.db() as c:
            self.assertEqual(server.import_reviews(c, data), 0)
            self.assertEqual(server.current(c, 'yang-1', 'en'), self.item['base'])
            self.assertEqual(c.execute('SELECT status FROM proposals').fetchone()[0], 'pending')

    def test_offline(self):
        with patch.object(library, 'scan', return_value=Path(__file__)):
            page = library.build(True)
        config = json.loads(page.split('type="application/json">')[1].split('</script>')[0])
        self.assertTrue(config['offline'])
        self.assertTrue(all(str(row['img']) in config['pictures'] for row in config['rows']))
        self.assertTrue(all(b["images"] for b in config['books']))

    def test_landmarks(self):
        marked = set(map(int, library.INDEX['landmarks']))
        self.assertTrue(marked.issubset(library.SHELF))
        for kind in library.INDEX['links'].values():
            for ids in kind.values():
                self.assertTrue(set(ids).issubset(marked))

    def test_portable(self):
        from zipfile import ZipFile
        with tempfile.TemporaryDirectory() as tmp:
            image = Path(tmp) / 'sample.jpg'
            image.write_bytes(b'test')
            dest = Path(tmp) / 'archive.zip'
            with patch.object(library, 'scan', return_value=image), patch.object(library, 'thumbnail', return_value=image), patch.object(library, 'leaf', return_value=image):
                library.write_portable(dest)
            with ZipFile(dest) as z:
                page = z.read('Yang Archive/index.html').decode()
                config = json.loads(page.split('type="application/json">')[1].split('</script>')[0])
                self.assertTrue(config['portable'] and config['offline'])
                self.assertEqual(sum('edition/work/' in name for name in z.namelist()),174)
                self.assertEqual(sum('edition/rapid_page/' in name for name in z.namelist()),1005)
                self.assertEqual(sum('/quick/' in name for name in z.namelist()),1005)
                self.assertNotIn(b'IMG_1966',z.read('Yang Archive/workshop/archive_data/catalog_933.json'))
                self.assertFalse(any('IMG_1966' in name for name in z.namelist()))
                self.assertEqual(set(library.SHELF), set(json.loads(z.read('Yang Archive/workshop/archive/portable.json'))))
                self.assertEqual({str(i): f'pages/{i}.jpg' for i in library.SHELF}, config['pictures'])
                for directory in ('pages', 'thumbs'):
                    prefix = 'Yang Archive/' + directory + '/'
                    self.assertEqual({prefix+str(i)+'.jpg' for i in library.SHELF},
                                     {name for name in z.namelist() if name.startswith(prefix) and '/IMG_' not in name})
                self.assertFalse(any('.local' in name or '.sqlite' in name for name in z.namelist()))
                self.assertIn('function pageViewer(', page)
                self.assertNotIn('/*BOOKS*/', page)
                self.assertIn('data:font/woff2;base64,',page)
                self.assertNotIn('FONT_DATA',page)
                for name in ('reading.js','data/reading-order.json','fonts/source-serif-4.woff2','fonts/OFL.txt'):
                    self.assertIn('Yang Archive/workshop/archive/'+name, z.namelist())

    def test_public_site(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / 'sample.jpg'
            src.write_bytes(b'image')
            dest = Path(tmp) / 'site'
            edits = {'trans:unit': {'timestamp':'private', 'author':'reviewer', 'en_text':'Updated'}}
            with patch('pipeline.archive_access.read_edits', return_value=edits), \
                    patch.object(library, 'reader_images', return_value=[('pages/1943.jpg', src)]):
                library.write_site(dest)
            page = (dest/'index.html').read_text(encoding='utf-8')
            config = json.loads(page.split('type="application/json">')[1].split('</script>')[0])
            self.assertTrue(config['portable'] and config['offline'])
            self.assertEqual(config['corrections'], {'trans:unit': {'en_text':'Updated'}})
            self.assertEqual({p.name for p in dest.iterdir()}, {'.nojekyll','index.html','edition','pages'})
            self.assertEqual((dest/'pages/1943.jpg').read_bytes(), b'image')
            self.assertEqual(len(list((dest/'edition/work').glob('*.js'))), 174)
            self.assertEqual(len(list((dest/'edition/rapid_page').glob('*.js'))), 1005)
            with self.assertRaises(FileExistsError):
                library.write_site(dest)

    def test_corpus(self):
        corpus=library.corpus
        titles=corpus.read(library.DATA/'titles.json')
        crosswalk=corpus.read(library.DATA/'crosswalk.json')
        self.assertEqual(set(crosswalk), set(library.BY_ID))
        works={w['work_id']:corpus.read(corpus.STATIC/'works'/(w['work_id']+'.json'))
               for b in library.BOOKS for w in b['works']}
        self.assertEqual(set(works),set(titles))
        self.assertEqual(len(works),174)
        readings = [wid for wid,t in titles.items() if not t.get('headingFor') and not t.get('divider')]
        self.assertEqual(len(readings),144)
        numbered = [wid for wid in readings if 'alternateOf' not in titles[wid]
                    and titles[wid].get('printing') != 'Chinese']
        self.assertEqual(len(numbered),127)
        plan = corpus.read(library.DATA/'reading-order.json')
        expected = {(wid,uid) for wid,d in plan.items() for pair in d.get('joins',[]) for uid in pair}
        self.assertEqual({(r[0],r[1]) for r in corpus.continuation_rows(plan)},expected)
        diary = 'book1b_selected_writings_w04'
        self.assertEqual(titles['book1b_selected_writings_w03']['headingFor'],diary)
        self.assertEqual(works[diary]['units'][1]['unit_id'],'IMG_1970_S_b03')
        self.assertIn('<del>[?]</del>',works[diary]['units'][1]['en_text'])
        self.assertEqual(sum(len(w['figures']) for w in works.values()),732)
        self.assertEqual(sum(1 for w in works.values() for u in w['units'] if u['role']!='archive_hiatus'),5313)
        for wid,t in titles.items():
            if 'headingFor' in t:
                dest = t['headingFor']
                self.assertNotIn('headingFor',titles[dest])
                self.assertEqual(works[wid]['book_id'],works[dest]['book_id'])
                self.assertEqual(works[wid]['source_pages'][0],works[dest]['source_pages'][0])
                self.assertTrue(all(u['role'] in ('essay_title','part_title','subtitle')
                                    for u in works[wid]['units']))
                self.assertIn(works[dest]['units'][0]['role'],('essay_title','part_title'))
                self.assertTrue(titles[dest].get('divider') or len(works[dest]['units'])>1)
            if 'pair' in t:
                other = titles[t['pair']]
                self.assertEqual(other['pair'],wid)
                self.assertEqual({t['printing'],other['printing']},{'English','Chinese'})
                self.assertEqual(works[wid]['book_id'],works[t['pair']]['book_id'])
            if 'alternateOf' in t:
                dest = t['alternateOf']
                self.assertNotIn('alternateOf',titles[dest])
                self.assertEqual(bool(t.get('divider')),bool(titles[dest].get('divider')))
                self.assertEqual(works[wid]['book_id'],works[dest]['book_id'])
            for u in works[wid]['units']:
                self.assertTrue(all(p['page_id'] in library.PAPER for p in u['provenance']))
        for rid,(wid,uid) in crosswalk.items():
            u=next(unit for unit in works[wid]['units'] if unit['unit_id']==uid)
            self.assertIn('IMG_'+str(library.BY_ID[rid]['img']),[p['source_image_id'] for p in u['provenance']])
        for pid in library.PAPER:
            page=corpus.read(corpus.STATIC/'rapid_pages'/(pid+'.json'))
            self.assertTrue(all(m['unit']['role']!='archive_hiatus' for m in page['matched_units']))

    def test_overlay_independent_languages(self):
        from pipeline import archive_access
        with tempfile.TemporaryDirectory() as tmp:
            log=Path(tmp)/'edits.jsonl'
            state={'edits_map':{}, 'edits_version':1}
            rows=[{'target_key':'trans:example','zh_text':'電影'},
                  {'target_key':'trans:example','en_text':'cinema'},
                  {'target_key':'unit_en_verified:example','verified':True}]
            archive_access.append_edits(log,Path(tmp)/'missing.db',state,rows)
            self.assertEqual(len(log.read_text(encoding='utf8').splitlines()),3)
            edits=archive_access.read_edits(log)
            self.assertNotIn('unit_zh_verified:example',edits)
            self.assertEqual(edits['trans:example']['zh_text'],'電影')
            self.assertEqual(edits['trans:example']['en_text'],'cinema')
