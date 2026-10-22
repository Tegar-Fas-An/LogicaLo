import { redirect } from 'next/navigation';

/**
 * LOGIKA/LAB v2.0 — fullstack Python.
 *
 * Aplikasi simulator gerbang logika kini berjalan sebagai layanan Python
 * mandiri (mini-services/logic-lab, port 3001) yang menyajikan HTML murni
 * + REST API + mesin simulasi + SQLite. Gateway Caddy meneruskan setiap
 * request dengan query `XTransformPort=3001` ke layanan tersebut.
 *
 * Route "/" hanya bertugas mengarahkan pengguna ke aplikasi Python.
 */
export default function Home() {
  redirect('/lab?XTransformPort=3001');
}
