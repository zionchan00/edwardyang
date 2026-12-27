"""Development archive, local-network workshop or offline reading copy."""
import argparse
import contextlib
import json
import sqlite3
from http.server import ThreadingHTTPServer
from urllib.parse import urlparse
from pathlib import Path
if __package__:
    from .library import LOCAL, BY_ID, DATA, corpus, build, scan, thumbnail, write_portable, write_site, leaf
else:
    from library import LOCAL, BY_ID, DATA, corpus, build, scan, thumbnail, write_portable, write_site, leaf
from start_offline import OfflineArchiveHandler


@contextlib.contextmanager
def db():
    LOCAL.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(LOCAL / 'reviews.sqlite')
    connection.row_factory = sqlite3.Row
    with contextlib.closing(connection) as c, c:
        c.execute("""CREATE TABLE IF NOT EXISTS proposals (
            id INTEGER PRIMARY KEY, passage TEXT NOT NULL, field TEXT NOT NULL,
            base TEXT NOT NULL, replacement TEXT NOT NULL, reason TEXT NOT NULL,
            author TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP,
            status TEXT DEFAULT 'pending', resolved TEXT)""")
        yield c


def current(c, passage, field):
    row = c.execute("""SELECT replacement FROM proposals
        WHERE passage=? AND field=? AND status='accepted' ORDER BY id DESC LIMIT 1""",
        (passage, field)).fetchone()
    return row[0] if row else BY_ID[passage][field]


def propose(c, data):
    for key, maximum in [('passage',100),('field',2),('base',6000),('replacement',6000),('reason',2500),('author',80)]:
        if not isinstance(data.get(key), str) or not data[key].strip() or len(data[key]) > maximum:
            raise ValueError('Check the field: ' + key)
    if data['passage'] not in BY_ID or data['field'] not in ('en','zh'):
        raise ValueError('Unknown passage or language.')
    data['replacement'] = data['replacement'].strip()
    if data['base'].strip()==data['replacement']:
        raise ValueError('Change the text before submitting.')
    if not c.in_transaction:
        c.execute('BEGIN IMMEDIATE')
    if current(c,data['passage'],data['field'])!=data['base']:
        raise ValueError('Text has changed. Copy your edit, refresh and compare the new text.')
    c.execute("""INSERT INTO proposals(passage,field,base,replacement,reason,author)
                 VALUES(:passage,:field,:base,:replacement,:reason,:author)""", data)


def import_reviews(c, items):
    """Only bring in pending suggestions. Never accept a decision from a file."""
    if not isinstance(items, list):
        raise ValueError('Expected a JSON array of edits.')
    c.execute('BEGIN IMMEDIATE')
    count = 0
    for item in items:
        if not isinstance(item, dict):
            raise ValueError('Expected an edit.')
        if item.get('status') != 'pending':
            continue
        fields = ('passage', 'field', 'base', 'replacement', 'reason', 'author')
        values = tuple(item.get(key) for key in fields)
        if not all(isinstance(value, str) for value in values):
            raise ValueError('Missing or invalid edit fields.')
        if c.execute("""SELECT 1 FROM proposals WHERE passage=? AND field=?
                    AND base=? AND replacement=? AND reason=? AND author=?""", values).fetchone():
            continue
        propose(c, item)
        count += 1
    return count


def moderate(c, number, accept):
    c.execute('BEGIN IMMEDIATE')
    r = c.execute("SELECT * FROM proposals WHERE id=? AND status='pending'",(number,)).fetchone()
    if not r:
        raise ValueError('No such pending edit.')
    if accept and current(c,r['passage'],r['field']) != r['base']:
        raise ValueError('The base has changed. Compare again and submit a revised proposal.')
    c.execute('UPDATE proposals SET status=?,resolved=CURRENT_TIMESTAMP WHERE id=?',
              ('accepted' if accept else 'declined',number))


class Handler(OfflineArchiveHandler):
    def do_HEAD(self):
        if self.path=='/':
            self.send_response(200)
            self.send_header('Content-Type','text/html; charset=utf-8')
            self.end_headers()
        else:
            super().do_HEAD()

    def reply(self, body, mime='application/json', status=200):
        self.send_response(status)
        self.send_header('Content-Type',mime)
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Cache-Control','private, max-age=3600' if mime.startswith('image/') else 'no-store')
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path=urlparse(self.path).path
        if path=='/':
            return self.reply(build().encode(),'text/html; charset=utf-8')
        if path=='/api/reading-index':
            self._send_json(list(corpus.reading_index()))
            return
        if path=='/api/continuations':
            rows = corpus.continuation_rows(corpus.read(DATA / 'reading-order.json'))
            self._send_json(list(rows))
            return
        if path.startswith(('/api/', '/media/')):
            return super().do_GET()
        if path in ('/classic', '/classic/'):
            self.path = '/index.html'
            return super().do_GET()
        if path.startswith(('/quick/','/leaf/')):
            try:
                fast=path.startswith('/quick/')
                return self.reply(leaf(path.split('/')[-1],fast).read_bytes(),'image/webp' if fast else 'image/jpeg')
            except (KeyError, FileNotFoundError):
                return self.send_error(404)
        if path=='/reviews':
            with db() as c:
                items=[dict(r) for r in c.execute('SELECT * FROM proposals ORDER BY id')]
            return self.reply(json.dumps(items).encode())
        _, _, number = path.rpartition('/')
        if path in ('/scan/'+number, '/thumb/'+number) and len(number)==4 and number.isdecimal():
            try:
                image = thumbnail if path.startswith('/thumb/') else scan
                return self.reply(image(int(number)).read_bytes(),'image/jpeg')
            except (KeyError, FileNotFoundError):
                pass
        return super().do_GET()

    def do_POST(self):
        if self.path in ('/api/edits','/api/import_edits'):
            if self.headers.get('Sec-Fetch-Site','same-origin') not in ('same-origin','none'):
                return self.send_error(403)
            return super().do_POST()
        if (self.path!='/reviews' or self.headers.get_content_type()!='application/json'
                or self.headers.get('X-Archive')!='edit'
                or self.headers.get('Sec-Fetch-Site','same-origin')!='same-origin'):
            return self.send_error(403)
        try:
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<=90000:
                raise ValueError('Invalid request length.')
            data=json.loads(self.rfile.read(size))
            if not isinstance(data,dict):
                raise ValueError('Expected a proposal.')
            with db() as c:
                propose(c,data)
        except ValueError as exc:
            return self.reply(json.dumps({'error':str(exc)}).encode(),status=400)
        self.reply(b'{"ok":true}',status=201)


def serve(host='127.0.0.1',port=3000,open_browser=False):
    with ThreadingHTTPServer((host,port),Handler) as server:
        url=f'http://{host}:{server.server_port}/'
        print(f'Open {url} in your browser. Press Ctrl+C to stop.',flush=True)
        if open_browser:
            import webbrowser
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--port',type=int,default=3000)
    parser.add_argument('--host',default='127.0.0.1')
    commands=parser.add_mutually_exclusive_group()
    commands.add_argument('--standalone',type=Path)
    commands.add_argument('--portable',type=Path,help='Create a new full offline ZIP with browser-ready scans')
    commands.add_argument('--site',type=Path,help='Build a static reader in a new directory without the workshop')
    commands.add_argument('--import-edits',type=Path)
    commands.add_argument('--accept',type=int)
    commands.add_argument('--decline',type=int)
    args=parser.parse_args()
    if args.site:
        write_site(args.site)
    elif args.portable:
        write_portable(args.portable)
    elif args.standalone:
        args.standalone.write_text(build(True), encoding='utf-8')
    elif args.import_edits:
        with db() as c:
            count = import_reviews(c, json.loads(args.import_edits.read_text(encoding='utf-8')))
        print(f'Imported {count} pending suggestions.')
    elif args.accept is not None or args.decline is not None:
        with db() as c:
            moderate(c,args.accept if args.accept is not None else args.decline,args.accept is not None)
    else:
        serve(args.host,args.port)
