/**
 * LogicaLo — migrasi satu kali: SQLite lama (mini-services/logic-lab,
 * tabel `circuits`) → Prisma (model LabCircuit di db/custom.db).
 *
 * Jalankan: bun scripts/migrate-lab.ts
 * Aman diulang (upsert). DB lama TIDAK disentuh (dibaca readonly).
 */
import { Database } from 'bun:sqlite';
import { PrismaClient } from '@prisma/client';

const OLD_DB = '/home/z/my-project/db/logiclab.db';

const old = new Database(OLD_DB, { readonly: true });
const prisma = new PrismaClient();

type OldRow = { id: string; name: string; graph: string; updated: number };

let migrated = 0;
let skipped = 0;
const rows = old
  .query('SELECT id, name, graph, updated FROM circuits ORDER BY updated ASC')
  .all() as OldRow[];

for (const r of rows) {
  // validasi graph JSON (baris korup dilewati, sama seperti store.py)
  try {
    JSON.parse(r.graph);
  } catch {
    skipped++;
    continue;
  }
  await prisma.labCircuit.upsert({
    where: { id: r.id },
    create: {
      id: r.id,
      name: r.name || 'Rangkaian',
      graph: r.graph,
      updated: new Date((r.updated || 0) * 1000),
    },
    update: {
      name: r.name || 'Rangkaian',
      graph: r.graph,
      updated: new Date((r.updated || 0) * 1000),
    },
  });
  migrated++;
}

const total = await prisma.labCircuit.count();
const latest = await prisma.labCircuit.findFirst({
  orderBy: { updated: 'desc' },
  select: { id: true, updated: true, graph: true },
});

console.log(`migrated=${migrated} skipped=${skipped} totalDiPrisma=${total}`);
console.log(`terbaru: ${latest?.id} @ ${latest?.updated.toISOString()} (${latest?.graph.length} byte)`);

await prisma.$disconnect();
old.close();
