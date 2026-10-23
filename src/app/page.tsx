import type { Metadata } from 'next';

/**
 * LOGIKA/LAB v2.1 — fullstack di aplikasi Next.js.
 *
 * Simulator gerbang logika kini berjalan penuh di dalam aplikasi Next.js
 * ini (bukan lagi mini-service Python): mesin simulasi event-driven di
 * src/lib/lab/engine.ts (port TypeScript dari engine.py) via API routes
 * /api/session, /api/command, /api/tick; simpanan rangkaian ada di
 * browser masing-masing pengunjung (localStorage per perangkat).
 *
 * Route "/" menyajikan aplikasi lab (public/lab.html) dalam iframe
 * fullscreen — satu-satunya route yang terlihat pengguna, sekaligus
 * yang ikut ter-deploy saat publish.
 */
export const metadata: Metadata = {
  title: 'LogicaLo — Simulator Gerbang Logika',
  description:
    'Simulator gerbang logika: rangkai saklar, gerbang, dan pembangkit pulsa — mesin simulasi berjalan di server, rangkaian tersimpan otomatis di perangkatmu.',
};

export default function Home() {
  return (
    <iframe
      src="/lab.html"
      title="LogicaLo — Simulator Gerbang Logika"
      className="fixed inset-0 h-full w-full border-none bg-[#EDF2E3]"
      allow="fullscreen"
    />
  );
}
