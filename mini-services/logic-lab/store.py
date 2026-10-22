"""LOGIKA/LAB — persistensi rangkaian ke SQLite (stdlib sqlite3).

Satu tabel `circuits`: id sesi peramban -> graph JSON lengkap
(node, kabel, nilai pin, posisi). Autosave dijalankan server setiap
kali ada perintah yang mengubah keadaan rangkaian.
"""

import json
import os
import sqlite3
import threading
import time


class Store:
    def __init__(self, path):
        d = os.path.dirname(path)
        if d:
            os.makedirs(d, exist_ok=True)
        self.lock = threading.Lock()
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.execute(
            'CREATE TABLE IF NOT EXISTS circuits ('
            ' id TEXT PRIMARY KEY,'
            ' name TEXT NOT NULL DEFAULT \'Rangkaian\','
            ' graph TEXT NOT NULL DEFAULT \'{}\','
            ' updated REAL NOT NULL DEFAULT 0)'
        )
        self.conn.commit()

    def save(self, cid, name, graph):
        payload = json.dumps(graph, separators=(',', ':'))
        with self.lock:
            self.conn.execute(
                'INSERT INTO circuits (id, name, graph, updated) VALUES (?, ?, ?, ?)'
                ' ON CONFLICT(id) DO UPDATE SET name=excluded.name,'
                ' graph=excluded.graph, updated=excluded.updated',
                (cid, name or 'Rangkaian', payload, time.time()),
            )
            self.conn.commit()

    def load(self, cid):
        with self.lock:
            row = self.conn.execute(
                'SELECT name, graph FROM circuits WHERE id = ?', (cid,)
            ).fetchone()
        if row is None:
            return None
        try:
            return {'name': row[0], 'graph': json.loads(row[1])}
        except (ValueError, TypeError):
            return None

    def list(self, limit=60):
        with self.lock:
            rows = self.conn.execute(
                'SELECT id, name, updated, length(graph) FROM circuits'
                ' ORDER BY updated DESC LIMIT ?',
                (int(limit),),
            ).fetchall()
        return [
            {'id': r[0], 'name': r[1], 'updated': r[2], 'bytes': r[3]}
            for r in rows
        ]

    def delete(self, cid):
        with self.lock:
            self.conn.execute('DELETE FROM circuits WHERE id = ?', (cid,))
            self.conn.commit()
