# Worklog

---
Task ID: 1
Agent: Z.ai Code (main)
Task: Konversi "Logic 2.html" (simulator gerbang logika LOGIKA/LAB v1.3.2, 100% client-side) menjadi aplikasi fullstack Python yang tetap diakses via web dengan HTML murni.

Work Log:
- Membaca & memahami upload/Logic 2.html (71KB): simulator gerbang logika SVG dengan palette 9 komponen, wire-drawing, inspektur + tabel kebenaran, preset (Half Adder/SR Latch/MUX/Osilator), pan/zoom/pinch, menu konteks, toast.
- Memilih Python (bukan C++) sebagai backend: portabel, tanpa kompilasi, stdlib-only (http.server + sqlite3) sehingga bisa dijalankan user di mana pun.
- Membuat mini-service `mini-services/logic-lab/` (port 3001):
  - `engine.py` — mesin simulasi event-driven port dari JS: evaluasi gerbang, propagasi pulsa dengan delay per gerbang (60–110ms), penjaga seq per (node,pin) seperti scheduleInput JS, generator timeline event (pin/out/wire/switch) per horizon 1500ms, tick untuk loop tak berujung (osilator), restore graph, invert, preset builder, components_meta (tabel kebenaran dihitung server).
  - `store.py` — SQLite (db/logiclab.db) autosave graph JSON tiap perubahan.
  - `presets.py` — data 4 preset (port dari PRESETS JS).
  - `index.py` — ThreadingHTTPServer: static HTML di `/` dan `/lab`, REST API: POST /api/session, /api/command, /api/tick; GET /api/components, /api/presets, /api/saves, /health; DELETE /api/saves/<id>. Manager sesi + LRU 80 circuit di memori.
- Konversi frontend: copy HTML asli → `static/index.html`, normalkan CRLF→LF, lalu 19 edit: hapus LOGIC/EQ/INVERT_MAP/PRESETS lokal & scheduleInput/applyInput/propagateFrom; tambah klien API (auto XTransformPort dari location.search), antrian perintah berbasis Promise (menjamin urutan), pemutar timeline event (skala tempo 0.5×/1×/2× di klien), toggle/connect/disconnect/rewire/invert/delete/clear/load_preset kini via server, add_node dengan id dari server, wire pakai client-id agar aman race, rebuildAll untuk restore/preset, autosave indicator di footer, session bootstrap dengan pulihkan rangkaian terakhir dari SQLite.
- Route Next.js `/` (src/app/page.tsx) → redirect('/lab?XTransformPort=3001') ke aplikasi Python via gateway Caddy.
- Testing curl end-to-end: 11 skenario API lulus (toggle menghasilkan timeline wire t=0/pin t≈70ms, osilator hasMore=true + tick 77 event, restore SQLite, invert XOR→XNOR, delete, clear).
- Verifikasi agent-browser via jalur Caddy (http://localhost:81/lab?XTransformPort=3001): render OK, preset Half Adder dimuat server, klik saklar A → lampu JUMLAH nyala; A+B → CARRY nyala/JUMLAH padam (logika benar); reload → restore dari SQLite konsisten; osilator berkedip; palette/context menu (INVERT/HAPUS)/move sync bekerja; viewport mobile 390px rapi; console tanpa error.
- Bug yang ditemukan & diperbaiki:
  1. Restore visual saklar tidak menambah class `on` → tambah guard di buildNodeEl.
  2. Osilator mati: clearTimeline() di callback loadPreset/rebuildAll menghapus tick timer yang baru dijadwalkan playTimeline (dalam send) → clearTimeline dihapus dari kedua fungsi tsb (playTimeline selalu membersihkan sendiri).

Stage Summary:
- Aplikasi kini FULLSTACK: mesin simulasi logika 100% di server Python (port 3001, stdlib-only), UI HTML murni disajikan server Python, persistensi SQLite otomatis + restore.
- Akses via preview: `/` (Next.js) me-redirect ke `/lab?XTransformPort=3001` (Python). Jalankan manual di luar sandbox: `cd mini-services/logic-lab && python3 index.py` lalu buka http://localhost:3001 — bekerja tanpa gateway sama sekali.
- Artefak: mini-services/logic-lab/{index.py, engine.py, store.py, presets.py, package.json, static/index.html}, db/logiclab.db, src/app/page.tsx (redirect).
- Semua fitur asli v1.3.2 dipertahankan; status bar kini menampilkan "SERVER PYTHON · DB ✓" (flash "TERSIMPAN ✓" saat autosave).
