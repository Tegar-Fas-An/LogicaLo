"""
LOGIKA/LAB v2.0 — Server aplikasi fullstack (Python stdlib, tanpa dependensi).

- Menyajikan UI statis (static/index.html) di "/" dan "/lab".
- REST API:
    POST /api/session  -> buat / pulihkan sesi rangkaian (+ metadata komponen)
    POST /api/command  -> jalankan perintah simulasi, kembalikan timeline event
    POST /api/tick     -> lanjutkan simulasi (osilator, dsb.)
    GET  /api/components, /api/presets, /api/saves, /api/health
    DELETE /api/saves/<id>
- Mesin simulasi: engine.Circuit (event-driven, delay per gerbang).
- Persistensi: store.Store (SQLite) — autosave tiap perubahan.

Jalankan: python3 index.py   (port 3001)
"""

import json
import os
import sys
import threading
import traceback
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from engine import ApiError, Circuit, HORIZON_MS, components_meta
from presets import PRESETS
from store import Store

HOST = '127.0.0.1'
PORT = 3001
ROOT = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(ROOT, 'static')
DB_PATH = os.environ.get('LOGICLAB_DB') or os.path.join(ROOT, '..', '..', 'db', 'logiclab.db')
MAX_INMEMORY = 80

store = Store(DB_PATH)
state_lock = threading.RLock()
circuits = {}      # id -> Circuit (memori)
lru = []           # urutan pemakaian untuk eviksi LRU
META = components_meta()
PRESET_LIST = {k: {'name': p['name']} for k, p in PRESETS.items()}


def _touch(cid):
    if cid in lru:
        lru.remove(cid)
    lru.append(cid)
    while len(lru) > MAX_INMEMORY:
        old = lru.pop(0)
        c = circuits.pop(old, None)
        if c is not None and c.dirty:
            store.save(c.id, c.name, c.graph())


def get_circuit(cid):
    with state_lock:
        c = circuits.get(cid)
        if c is not None:
            _touch(cid)
            return c
        row = store.load(cid)
        if row is not None:
            c = Circuit.from_graph(cid, row.get('name'), row.get('graph') or {})
            circuits[cid] = c
            _touch(cid)
            return c
        return None


def create_circuit():
    with state_lock:
        cid = uuid.uuid4().hex[:12]
        c = Circuit(cid)
        circuits[cid] = c
        _touch(cid)
        store.save(cid, c.name, c.graph())
        return c


def process_command(cid, cmd, args, vlag=0.0):
    with state_lock:
        c = get_circuit(cid) if cid else None
        if c is None:
            c = create_circuit()
        res = c.run_command(str(cmd or ''), args or {}, vlag)
    if c.dirty:
        store.save(c.id, c.name, c.graph())
        c.dirty = False
        res['saved'] = True
    res['ok'] = True
    res['horizon'] = HORIZON_MS
    if not cid or c.id != cid:
        res['circuitId'] = c.id
    return res


def process_tick(cid):
    with state_lock:
        c = get_circuit(cid) if cid else None
        if c is None:
            return {'ok': True, 'events': [], 'hasMore': False, 'horizon': HORIZON_MS}
        ev, more = c.tick()
    return {'ok': True, 'events': ev, 'hasMore': more, 'horizon': HORIZON_MS}


class Handler(BaseHTTPRequestHandler):
    server_version = 'LogikaLab/2.0'
    protocol_version = 'HTTP/1.1'

    # ------------------------------------------------ utilitas balasan
    def _send(self, code, body, ctype='application/json'):
        data = body if isinstance(body, bytes) else json.dumps(body).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', ctype + ('; charset=utf-8' if ctype.startswith('text/') else ''))
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _json_body(self):
        try:
            n = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            n = 0
        raw = self.rfile.read(n) if n > 0 else b'{}'
        if not raw:
            return {}
        try:
            obj = json.loads(raw)
        except ValueError:
            raise ApiError('Body JSON tidak valid')
        if not isinstance(obj, dict):
            raise ApiError('Body JSON harus berupa objek')
        return obj

    def log_message(self, fmt, *args):  # log ringkas satu baris
        sys.stdout.write('[logic-lab] %s\n' % (fmt % args))
        sys.stdout.flush()

    # ------------------------------------------------ GET
    def do_GET(self):
        path = self.path.split('?', 1)[0]
        try:
            if path in ('/', '/lab', '/index.html'):
                return self._serve_index()
            if path == '/favicon.ico':
                return self._send(204, b'', 'image/x-icon')
            if path == '/health':
                return self._send(200, {'ok': True, 'service': 'logika-lab',
                                        'engine': 'python', 'version': '2.0'})
            if path == '/api/components':
                return self._send(200, {'ok': True, 'meta': META})
            if path == '/api/presets':
                return self._send(200, {'ok': True, 'presets': PRESET_LIST})
            if path == '/api/saves':
                return self._send(200, {'ok': True, 'saves': store.list()})
            return self._send(404, {'ok': False, 'error': 'Tidak ditemukan'})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            traceback.print_exc()
            return self._send(500, {'ok': False, 'error': 'Kesalahan server internal'})

    # ------------------------------------------------ POST
    def do_POST(self):
        path = self.path.split('?', 1)[0]
        try:
            body = self._json_body()
            if path == '/api/session':
                return self._handle_session(body)
            if path == '/api/command':
                res = process_command(str(body.get('circuit') or ''),
                                      str(body.get('cmd') or ''),
                                      body.get('args') or {},
                                      body.get('vlag'))
                return self._send(200, res)
            if path == '/api/tick':
                return self._send(200, process_tick(str(body.get('circuit') or '')))
            return self._send(404, {'ok': False, 'error': 'Tidak ditemukan'})
        except ApiError as e:
            return self._send(400, {'ok': False, 'error': str(e)})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            traceback.print_exc()
            return self._send(500, {'ok': False, 'error': 'Kesalahan server internal'})

    # ------------------------------------------------ DELETE
    def do_DELETE(self):
        path = self.path.split('?', 1)[0]
        try:
            if path.startswith('/api/saves/'):
                sid = path.rsplit('/', 1)[-1]
                store.delete(sid)
                return self._send(200, {'ok': True})
            return self._send(404, {'ok': False, 'error': 'Tidak ditemukan'})
        except Exception:
            traceback.print_exc()
            return self._send(500, {'ok': False, 'error': 'Kesalahan server internal'})

    # ------------------------------------------------ handler khusus
    def _handle_session(self, body):
        cid = str(body.get('circuit') or '')
        c = get_circuit(cid) if cid else None
        if c is None:
            c = create_circuit()
        return self._send(200, {
            'ok': True,
            'circuitId': c.id,
            'name': c.name,
            'graph': c.graph(),
            'meta': META,
            'presets': PRESET_LIST,
        })

    def _serve_index(self):
        try:
            with open(os.path.join(STATIC, 'index.html'), 'rb') as f:
                data = f.read()
        except OSError:
            return self._send(500, {'ok': False, 'error': 'static/index.html tidak ada'})
        self._send(200, data, 'text/html')


def main():
    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    httpd.daemon_threads = True
    print(f'[logic-lab] LogicaLo v2.0 — mesin simulasi Python siap di http://{HOST}:{PORT}')
    print(f'[logic-lab] SQLite: {os.path.abspath(DB_PATH)}')
    sys.stdout.flush()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print('\n[logic-lab] dimatikan.')


if __name__ == '__main__':
    main()
