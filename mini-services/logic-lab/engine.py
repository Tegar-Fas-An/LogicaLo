"""
LOGIKA/LAB v2.0 — Mesin simulasi gerbang logika (berjalan penuh di server).

Port dari mesin simulasi JavaScript LOGIKA/LAB v1.3.2:
  - gerbang dievaluasi dari nilai pin masukannya (kombinasional),
  - perubahan sinyal merambat melalui kabel dengan DELAY per gerbang,
  - event yang tertunda dijaga nomor urut per (node, pin): bila ada
    perubahan lebih baru, event lama dibuang (persis penjaga `seq`
    pada scheduleInput() versi JS),
  - server TIDAK tidur: ia menghitung garis waktu (timeline) event
    secara instan hingga horizon beberapa ratus milidetik, lalu
    mengirimkannya ke browser untuk diputar sebagai animasi.

Browser tidak lagi menghitung logika apa pun — hanya merender.
"""

import heapq
import itertools
import random
import re

# panjang satu batch garis waktu (ms) & batas event per batch
HORIZON_MS = 1500
MAX_EVENTS = 800
MIN_DELAY_MS = 16

NAMES = {
    'SWITCH': 'SAKLAR',
    'AND': 'AND', 'OR': 'OR', 'NOT': 'NOT', 'XOR': 'XOR',
    'XNOR': 'XNOR', 'NAND': 'NAND', 'NOR': 'NOR',
    'LAMP': 'LAMPU',
}

# jumlah pin masukan per tipe komponen
TYPES = {
    'SWITCH': 0, 'AND': 2, 'OR': 2, 'NOT': 1,
    'XOR': 2, 'XNOR': 2, 'NAND': 2, 'NOR': 2, 'LAMP': 1,
}


def _and(v):
    return 1 if (v[0] and v[1]) else 0


def _or(v):
    return 1 if (v[0] or v[1]) else 0


def _not(v):
    return 0 if v[0] else 1


def _xor(v):
    return 1 if (v[0] ^ v[1]) else 0


def _xnor(v):
    return 0 if (v[0] ^ v[1]) else 1


def _nand(v):
    return 0 if (v[0] and v[1]) else 1


def _nor(v):
    return 0 if (v[0] or v[1]) else 1


LOGIC = {
    'AND': _and, 'OR': _or, 'NOT': _not, 'XOR': _xor,
    'XNOR': _xnor, 'NAND': _nand, 'NOR': _nor,
}

INVERT_MAP = {'AND': 'NAND', 'NAND': 'AND', 'OR': 'NOR', 'NOR': 'OR',
              'XOR': 'XNOR', 'XNOR': 'XOR'}

EQ = {
    'AND': 'Q = A · B', 'OR': 'Q = A + B', 'NOT': 'Q = ¬A',
    'XOR': 'Q = A ⊕ B', 'XNOR': 'Q = ¬(A ⊕ B)',
    'NAND': 'Q = ¬(A · B)', 'NOR': 'Q = ¬(A + B)',
}


class ApiError(Exception):
    """Kesalahan permintaan dari klien."""


def node_out(n):
    return {
        'id': n['id'], 'type': n['type'], 'label': n['label'],
        'x': n['x'], 'y': n['y'], 'on': n['on'], 'out': n['out'],
        'inVals': list(n['inVals']), 'delay': round(n['delay'], 1),
    }


def wire_out(w):
    return {
        'id': w['id'], 'from': w['from'], 'to': w['to'],
        'toPin': w['toPin'], 'value': w['value'],
    }


class Circuit:
    """Satu rangkaian: topologi + antrean event simulasi."""

    def __init__(self, cid, name='Rangkaian'):
        self.id = cid
        self.name = name
        self.nodes = {}          # id -> dict node
        self.wires = {}          # id -> dict kabel
        self._ctr = itertools.count(1)
        self.clock = 0           # kursor waktu simulasi absolut (ms)
        self.t0 = 0              # awal batch yang sedang diproses
        self.heap = []           # (due, seq, node_id, pin, value)
        self.seq = {}            # (node_id, pin) -> seq terbaru
        self.dirty = False       # perlu disimpan ke SQLite

    # ------------------------------------------------- utilitas
    def new_id(self, prefix):
        while True:
            nid = f'{prefix}{next(self._ctr)}'
            if nid not in self.nodes and nid not in self.wires:
                return nid

    def _node(self, nid):
        n = self.nodes.get(str(nid or ''))
        if n is None:
            raise ApiError('Komponen tidak ditemukan')
        return n

    def schedule(self, node, pin, value, t):
        key = (node['id'], pin)
        self.seq[key] = s = self.seq.get(key, 0) + 1
        heapq.heappush(self.heap, (t, s, node['id'], pin, value))

    def _delay_of(self, node):
        return max(MIN_DELAY_MS, node['delay'])

    # ------------------------------------------------- propagasi
    def advance(self, until):
        """Proses semua event sampai `until`; kembalikan (events, hasMore)."""
        events = []
        while self.heap and self.heap[0][0] <= until and len(events) < MAX_EVENTS:
            t, s, nid, pin, val = heapq.heappop(self.heap)
            node = self.nodes.get(nid)
            if node is None:
                continue
            if self.seq.get((nid, pin)) != s:
                continue                       # event usang (sudah digantikan)
            if node['inVals'][pin] == val:
                continue
            node['inVals'][pin] = val
            tr = round(max(0.0, t - self.t0), 1)
            events.append({'t': tr, 'kind': 'pin', 'node': nid, 'pin': pin, 'value': val})
            if node['type'] == 'LAMP':
                continue
            nv = LOGIC[node['type']](node['inVals'])
            if nv != node['out']:
                node['out'] = nv
                events.append({'t': tr, 'kind': 'out', 'node': nid, 'value': nv})
                for w in node['outWires']:
                    if w['value'] != nv:
                        w['value'] = nv
                        events.append({'t': tr, 'kind': 'wire', 'wire': w['id'], 'value': nv})
                        tgt = self.nodes.get(w['to'])
                        if tgt is not None:
                            self.schedule(tgt, w['toPin'], nv, t + self._delay_of(tgt))
        has_more = bool(self.heap)
        self.clock = max(self.clock, until)
        return events, has_more

    def _send_output(self, node, ev):
        """Sebarkan keluaran node saat ini ke semua kabelnya (t = 0)."""
        for w in node['outWires']:
            if w['value'] != node['out']:
                w['value'] = node['out']
                ev.append({'t': 0.0, 'kind': 'wire', 'wire': w['id'], 'value': node['out']})
                tgt = self.nodes.get(w['to'])
                if tgt is not None:
                    self.schedule(tgt, w['toPin'], node['out'], self.t0 + self._delay_of(tgt))

    # ------------------------------------------------- kabel
    def _remove_wire(self, w, ev):
        """Lepas kabel; jadwalkan reset pin tujuan ke 0 (persis disconnect JS)."""
        self.wires.pop(w['id'], None)
        src = self.nodes.get(w['from'])
        dst = self.nodes.get(w['to'])
        if src is not None and w in src['outWires']:
            src['outWires'].remove(w)
        if dst is not None and dst['inWires'][w['toPin']] is w:
            dst['inWires'][w['toPin']] = None
            self.schedule(dst, w['toPin'], 0, self.t0 + self._delay_of(dst))

    def _remove_wire_local(self, w):
        """Lepas kabel tanpa reset pin tujuan (dipakai saat menghapus node)."""
        self.wires.pop(w['id'], None)
        src = self.nodes.get(w['from'])
        if src is not None and w in src['outWires']:
            src['outWires'].remove(w)

    # ------------------------------------------------- pembuatan node
    def add_node(self, type_, x, y, label=None):
        if type_ not in TYPES:
            raise ApiError(f'Tipe komponen tidak dikenal: {type_}')
        n_in = TYPES[type_]
        zeros = [0] * n_in
        node = {
            'id': self.new_id('n'),
            'type': type_,
            'label': label or NAMES[type_],
            'x': int(round(x)), 'y': int(round(y)),
            'on': False,
            'out': LOGIC[type_](zeros) if type_ in LOGIC else 0,
            'inVals': zeros,
            'delay': 60 + random.random() * 50,
            'inWires': [None] * n_in,
            'outWires': [],
        }
        self.nodes[node['id']] = node
        return node

    def build_preset(self, key):
        from presets import PRESETS
        p = PRESETS.get(key)
        if p is None:
            raise ApiError('Preset tidak dikenal')
        self.nodes.clear()
        self.wires.clear()
        self.heap.clear()
        self.seq.clear()
        ids = []
        for item in p['nodes']:
            t, x, y = item[0], item[1], item[2]
            lab = item[3] if len(item) > 3 else None
            ids.append(self.add_node(t, x, y, lab)['id'])
        for a, b, pin in p['wires']:
            src = self.nodes[ids[a]]
            dst = self.nodes[ids[b]]
            if not (0 <= pin < len(dst['inVals'])):
                continue
            if dst['inWires'][pin] is not None:
                self._remove_wire(dst['inWires'][pin], [])
            w = {'id': self.new_id('w'), 'from': src['id'], 'to': dst['id'],
                 'toPin': pin, 'value': src['out']}
            self.wires[w['id']] = w
            src['outWires'].append(w)
            dst['inWires'][pin] = w
            self.schedule(dst, pin, src['out'], self.t0 + self._delay_of(dst))
        self.dirty = True
        return self.graph()

    # ------------------------------------------------- perintah
    def _apply_command(self, cmd, args):
        if cmd == 'add_node':
            nd = self.add_node(str(args.get('type', '')),
                               float(args.get('x', 0)), float(args.get('y', 0)),
                               args.get('label'))
            self.dirty = True
            return {'node': node_out(nd), 'events': []}

        if cmd == 'move_node':
            n = self._node(args.get('node'))
            n['x'] = int(round(float(args.get('x', n['x']))))
            n['y'] = int(round(float(args.get('y', n['y']))))
            self.dirty = True
            return {'events': []}

        if cmd == 'toggle':
            node = self._node(args.get('node'))
            if node['type'] != 'SWITCH':
                raise ApiError('Hanya saklar yang bisa dialihkan')
            node['on'] = not node['on']
            node['out'] = 1 if node['on'] else 0
            ev = [{'t': 0.0, 'kind': 'switch', 'node': node['id'], 'value': node['out']}]
            self._send_output(node, ev)
            self.dirty = True
            return {'events': ev}

        if cmd == 'connect':
            src = self._node(args.get('from'))
            dst = self._node(args.get('to'))
            pin = int(args.get('pin', 0))
            if src['id'] == dst['id']:
                raise ApiError('Tidak bisa menyambung komponen ke dirinya sendiri')
            if not (0 <= pin < len(dst['inVals'])):
                raise ApiError('Pin masukan tidak valid')
            ev = []
            if dst['inWires'][pin] is not None:
                self._remove_wire(dst['inWires'][pin], ev)
            wid = str(args.get('id') or '').strip()
            if not wid or wid in self.wires:
                wid = self.new_id('w')
            w = {'id': wid, 'from': src['id'], 'to': dst['id'],
                 'toPin': pin, 'value': src['out']}
            self.wires[wid] = w
            src['outWires'].append(w)
            dst['inWires'][pin] = w
            self.schedule(dst, pin, src['out'], self.t0 + self._delay_of(dst))
            self.dirty = True
            return {'wire': wire_out(w), 'events': ev}

        if cmd == 'disconnect':
            w = self.wires.get(str(args.get('wire', '')))
            if w is None:
                raise ApiError('Kabel tidak ditemukan')
            ev = []
            self._remove_wire(w, ev)
            self.dirty = True
            return {'events': ev}

        if cmd == 'rewire':
            w = self.wires.get(str(args.get('wire', '')))
            if w is None:
                raise ApiError('Kabel tidak ditemukan')
            nt = self._node(args.get('to'))
            pin = int(args.get('pin', 0))
            if not (0 <= pin < len(nt['inVals'])):
                raise ApiError('Pin masukan tidak valid')
            ev = []
            old_dst = self.nodes.get(w['to'])
            if old_dst is not None and old_dst['inWires'][w['toPin']] is w:
                old_dst['inWires'][w['toPin']] = None
                self.schedule(old_dst, w['toPin'], 0, self.t0 + self._delay_of(old_dst))
            if nt['inWires'][pin] is not None and nt['inWires'][pin] is not w:
                self._remove_wire(nt['inWires'][pin], ev)
            w['to'] = nt['id']
            w['toPin'] = pin
            nt['inWires'][pin] = w
            self.schedule(nt, pin, w['value'], self.t0 + self._delay_of(nt))
            self.dirty = True
            return {'events': ev}

        if cmd == 'delete_node':
            node = self._node(args.get('node'))
            ev = []
            for w in list(node['outWires']):
                self._remove_wire(w, ev)
            for wid in [x for x in node['inWires'] if x is not None]:
                w = self.wires.get(wid['id'] if isinstance(wid, dict) else wid)
                if w is not None:
                    self._remove_wire_local(w)
            node['outWires'] = []
            node['inWires'] = [None] * len(node['inWires'])
            self.nodes.pop(node['id'], None)
            self.dirty = True
            return {'events': ev}

        if cmd == 'invert':
            node = self._node(args.get('node'))
            if node['type'] == 'SWITCH':
                return self._apply_command('toggle', {'node': node['id']})
            nt = INVERT_MAP.get(node['type'])
            if not nt:
                raise ApiError('Komponen ini tidak bisa di-invert')
            old = node['type']
            node['type'] = nt
            if node['label'] == NAMES[old]:
                node['label'] = NAMES[nt]
            prev = node['out']
            node['out'] = LOGIC[nt](node['inVals'])
            ev = []
            if node['out'] != prev:
                ev.append({'t': 0.0, 'kind': 'out', 'node': node['id'], 'value': node['out']})
                self._send_output(node, ev)
            self.dirty = True
            return {'type': nt, 'label': node['label'], 'out': node['out'], 'events': ev}

        if cmd == 'clear':
            self.nodes.clear()
            self.wires.clear()
            self.heap.clear()
            self.seq.clear()
            self.dirty = True
            return {'events': []}

        if cmd == 'load_preset':
            g = self.build_preset(str(args.get('key', '')))
            return {'graph': g, 'events': []}

        if cmd == 'set_graph':
            # Ganti seluruh graph (dipakai UNDO/REDO klien). Parsing memakai
            # from_graph agar validasi identik dengan pemulihan SQLite; state
            # simulasi di-reset (heap/seq/kosong) karena topologi baru.
            g = args.get('graph') or {}
            c2 = Circuit.from_graph(self.id, self.name, g)
            self.nodes = c2.nodes
            self.wires = c2.wires
            self._ctr = c2._ctr
            self.heap = []
            self.seq = {}
            self.clock = 0
            self.t0 = 0
            self.dirty = True
            return {'events': []}

        raise ApiError(f'Perintah tidak dikenal: {cmd}')

    def run_command(self, cmd, args):
        """Jalankan perintah + majukan simulasi satu horizon."""
        self.t0 = self.clock
        res = self._apply_command(cmd, args)
        ev2, more = self.advance(self.t0 + HORIZON_MS)
        res['events'] = res.get('events', []) + ev2
        res['hasMore'] = more
        return res

    def tick(self):
        """Lanjutkan simulasi satu horizon berikutnya (osilator dsb.)."""
        self.t0 = self.clock
        ev, more = self.advance(self.t0 + HORIZON_MS)
        return ev, more

    # ------------------------------------------------- serialisasi
    def graph(self):
        return {
            'nodes': [node_out(n) for n in self.nodes.values()],
            'wires': [wire_out(w) for w in self.wires.values()],
        }

    # ------------------------------------------------- pemulihan
    @classmethod
    def from_graph(cls, cid, name, g):
        c = cls(cid, name or 'Rangkaian')
        mx = 0
        for nd in (g or {}).get('nodes', []):
            t = str(nd.get('type', ''))
            if t not in TYPES:
                continue
            n_in = TYPES[t]
            vals = nd.get('inVals') or [0] * n_in
            try:
                vals = [int(v) for v in list(vals)[:n_in]]
            except (TypeError, ValueError):
                vals = [0] * n_in
            while len(vals) < n_in:
                vals.append(0)
            nid = str(nd.get('id', ''))
            if not nid or nid in c.nodes:
                continue
            node = {
                'id': nid, 'type': t,
                'label': nd.get('label') or NAMES[t],
                'x': int(nd.get('x', 0) or 0), 'y': int(nd.get('y', 0) or 0),
                'on': bool(nd.get('on')), 'out': int(nd.get('out', 0) or 0),
                'inVals': vals, 'delay': float(nd.get('delay', 85) or 85),
                'inWires': [None] * n_in, 'outWires': [],
            }
            c.nodes[nid] = node
            m = re.fullmatch(r'n(\d+)', nid)
            if m:
                mx = max(mx, int(m.group(1)))
        for wd in (g or {}).get('wires', []):
            src = c.nodes.get(str(wd.get('from', '')))
            dst = c.nodes.get(str(wd.get('to', '')))
            if src is None or dst is None:
                continue
            try:
                pin = int(wd.get('toPin', 0))
            except (TypeError, ValueError):
                continue
            if not (0 <= pin < len(dst['inVals'])) or dst['inWires'][pin] is not None:
                continue
            wid = str(wd.get('id', ''))
            if not wid or wid in c.wires:
                continue
            w = {'id': wid, 'from': src['id'], 'to': dst['id'], 'toPin': pin,
                 'value': int(wd.get('value', src['out']) or 0)}
            c.wires[wid] = w
            src['outWires'].append(w)
            dst['inWires'][pin] = w
            m = re.fullmatch(r'w(\d+)', wid)
            if m:
                mx = max(mx, int(m.group(1)))
        c._ctr = itertools.count(mx + 1)
        return c


def components_meta():
    """Metadata komponen untuk inspektur: persamaan, invert, tabel kebenaran."""
    truth = {}
    for t, n_in in TYPES.items():
        if t in ('SWITCH', 'LAMP'):
            continue
        rows = []
        for i in range(1 << n_in):
            bits = [(i >> (n_in - 1 - k)) & 1 for k in range(n_in)]
            rows.append(bits + [LOGIC[t](bits)])
        truth[t] = rows
    return {
        'types': {t: {'name': NAMES[t], 'inputs': n} for t, n in TYPES.items()},
        'eq': EQ,
        'invert': INVERT_MAP,
        'truth': truth,
    }
