import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'LogicaLo — Simulator Gerbang Logika',
  description: 'Simulator gerbang logika: rangkai saklar, gerbang, dan pembangkit pulsa.',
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
