import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'LogicaLo - Simulator Gerbang Logika',
  description: 'Simulator gerbang logika berbasis web.\nRangkai saklar, gerbang, dan pembangkit pulsa.',
};

export default function Home() {
  return (
    <>
      <section className="sr-only">
        <h1>LogicaLo - Simulator Gerbang Logika</h1>
        <p>
          {`Simulator gerbang logika berbasis web.\nSusun saklar, gerbang AND, OR, NOT, XOR, XNOR, NAND, NOR, pembangkit pulsa (PULSE), dan lampu indikator (LAMP), lalu hubungkan dengan kabel untuk melihat sinyal mengalir secara real-time.`}
        </p>
      </section>
      <iframe
        src="/lab.html"
        title="LogicaLo - Simulator Gerbang Logika"
        className="fixed inset-0 h-full w-full border-none bg-[#EDF2E3]"
        allow="fullscreen"
      />
    </>
  );
}
