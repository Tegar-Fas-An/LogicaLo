"""Uji diferensial port TS — jalankan urutan perintah identik, keluarkan JSON."""
import json, random, sys, os
sys.path.insert(0, '/home/z/my-project/mini-services/logic-lab')
import engine

random.random = lambda: 0.25  # delay seragam: 60 + 0.25*50 = 72.5

c = engine.Circuit('diff1')
out = []

def rec(tag, res):
    out.append({'tag': tag, 'res': res})

def run(tag, cmd, args, vlag=0):
    try:
        rec(tag, c.run_command(cmd, args, vlag))
    except engine.ApiError as e:
        rec(tag, {'__api_error__': str(e)})

def tick(tag):
    ev, more = c.tick()
    rec(tag, {'events': ev, 'more': more})

def ids(t):
    return [k for k, v in c.nodes.items() if v['type'] == t]

run('add_pulse', 'add_node', {'type': 'PULSE', 'x': 10, 'y': 10, 'freq': 2.0, 'duty': 50.0})
run('add_lamp', 'add_node', {'type': 'LAMP', 'x': 300, 'y': 10})
run('add_sw', 'add_node', {'type': 'SWITCH', 'x': 10, 'y': 200, 'label': 'S'})
run('add_not', 'add_node', {'type': 'NOT', 'x': 150, 'y': 200})
run('add_and', 'add_node', {'type': 'AND', 'x': 150, 'y': 300})
np_, nl, ns, nn, na = ids('PULSE')[0], ids('LAMP')[0], ids('SWITCH')[0], ids('NOT')[0], ids('AND')[0]

run('connect_pl', 'connect', {'from': np_, 'to': nl, 'pin': 0})
run('connect_sn', 'connect', {'from': ns, 'to': nn, 'pin': 0})
run('connect_dup', 'connect', {'from': ns, 'to': nn, 'pin': 0})  # ganti kabel lama
run('toggle_a', 'toggle', {'node': ns}, 300)
tick('tick1')
tick('tick2')
run('toggle_b', 'toggle', {'node': ns}, 900)
tick('tick3')
run('set_freq', 'set_freq', {'node': np_, 'freq': 2.5}, 500)
tick('tick4')
run('set_duty', 'set_duty', {'node': np_, 'duty': 25}, 0)
tick('tick5')
run('set_duty0', 'set_duty', {'node': np_, 'duty': 0}, 700)   # keadaan tunak rendah
tick('tick6')
run('set_duty100', 'set_duty', {'node': np_, 'duty': 100}, 0)  # keadaan tunak tinggi
tick('tick7')
run('set_duty50', 'set_duty', {'node': np_, 'duty': 50, 'freq': 2.0}, 1200)
tick('tick8')
run('rewire', 'rewire', {'wire': 'w3', 'to': na, 'pin': 0})   # kabel saklar->NOT dipindah ke AND
run('toggle_c', 'toggle', {'node': ns}, 0)
tick('tick9')
run('move', 'move_node', {'node': na, 'x': 222, 'y': 333})
run('disconnect', 'disconnect', {'wire': 'w1'})
tick('tick10')
run('invert_sw', 'invert', {'node': ns})          # SWITCH -> toggle
run('invert_and', 'invert', {'node': na})         # AND -> NAND
run('invert_lamp', 'invert', {'node': nl})        # error
run('del_not', 'delete_node', {'node': nn})
tick('tick11')
run('bad_node', 'toggle', {'node': 'n999'})
run('bad_pin', 'connect', {'from': ns, 'to': nl, 'pin': 9})
run('preset_ha', 'load_preset', {'key': 'ha'})
tick('tick12')
run('preset_bad', 'load_preset', {'key': 'xxx'})

# set_graph: graph kecil berisi PULSE + LAMP tersambung (uji tanam ulang heap)
g2 = {'nodes': [
        {'id': 'n1', 'type': 'SWITCH', 'label': 'A', 'x': 0, 'y': 0, 'on': True, 'out': 1, 'inVals': [], 'delay': 90},
        {'id': 'n2', 'type': 'PULSE', 'label': 'P', 'x': 50, 'y': 50, 'on': False, 'out': 0, 'inVals': [], 'delay': 80, 'freq': 2.0, 'duty': 50.0},
        {'id': 'n3', 'type': 'XOR', 'label': 'X', 'x': 100, 'y': 100, 'on': False, 'out': 0, 'inVals': [1, 0], 'delay': 70},
      ],
      'wires': [
        {'id': 'w1', 'from': 'n1', 'to': 'n3', 'toPin': 0, 'value': 1},
        {'id': 'w2', 'from': 'n2', 'to': 'n3', 'toPin': 1, 'value': 0},
      ]}
run('set_graph', 'set_graph', {'graph': g2})
tick('tick13')
tick('tick14')

# from_graph langsung (jalur pemulihan DB) + graph() + tick (NOT-ring beku)
old = json.load(open('/home/z/my-project/upload/diff-restore-graph.json'))
c2 = engine.Circuit.from_graph('restore1', 'Rangkaian', old)
rec('restore_graph', c2.graph())
ev, more = c2.tick()
rec('restore_tick', {'events': ev, 'more': more})

run('clear', 'clear', {})
tick('tick15')
run('add_pulse2', 'add_node', {'type': 'PULSE', 'x': 1, 'y': 1, 'freq': 20.0, 'duty': 50.0})
tick('tick16')  # denyut lebih rapat dari delay gerbang (penjaga seq)

def sk(o):
    if isinstance(o, dict):
        return {str(k): sk(v) for k, v in sorted(o.items(), key=lambda kv: str(kv[0]))}
    if isinstance(o, (list, tuple)):
        return [sk(x) for x in o]
    return o

print(json.dumps([sk(o) for o in out], sort_keys=True, separators=(',', ':')))
