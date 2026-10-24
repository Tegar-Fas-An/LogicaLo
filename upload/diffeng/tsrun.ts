/** Harness mesin TS — jalankan sekuens, cetak 1 JSON per baris. */
import { readFileSync } from 'fs';
import { Circuit, ApiError } from '../../src/lib/lab/engine';

const RAND: number[] = JSON.parse(readFileSync('/home/z/my-project/upload/diffeng/randoms.json', 'utf8'));
let ri = 0;
Math.random = () => RAND[ri++];

const c = new Circuit('diff01');
const out: string[] = [];
for (const line of readFileSync('/home/z/my-project/upload/diffeng/seq.jsonl', 'utf8').split('\n')) {
  if (!line.trim()) continue;
  const step = JSON.parse(line);
  try {
    let res: Record<string, unknown>;
    if (step.op === 'tick') {
      const [ev, more] = c.tick();
      res = { events: ev, hasMore: more };
    } else {
      res = c.runCommand(step.cmd, step.args ?? {}, step.vlag ?? 0);
    }
    out.push(JSON.stringify(res));
  } catch (e) {
    if (e instanceof ApiError) out.push(JSON.stringify({ __error__: e.message }));
    else throw e;
  }
}
console.log(out.join('\n'));
