"""Harness mesin PYTHON — jalankan sekuens, cetak 1 JSON per baris."""
import sys, json
sys.path.insert(0, '/home/z/my-project/mini-services/logic-lab')

import engine  # noqa: E402
from engine import Circuit, ApiError  # noqa: E402

RAND = json.load(open('/home/z/my-project/upload/diffeng/randoms.json'))
_ri = [0]


def patched_random():
    v = RAND[_ri[0]]
    _ri[0] += 1
    return v


engine.random.random = patched_random

c = Circuit('diff01')
out = []
for line in open('/home/z/my-project/upload/diffeng/seq.jsonl'):
    step = json.loads(line)
    try:
        if step['op'] == 'tick':
            ev, more = c.tick()
            res = {'events': ev, 'hasMore': more}
        else:
            res = c.run_command(step['cmd'], step.get('args') or {}, step.get('vlag', 0))
        out.append(json.dumps(res, separators=(',', ':')))
    except ApiError as e:
        out.append(json.dumps({'__error__': str(e)}, separators=(',', ':')))
print('\n'.join(out))
