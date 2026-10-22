"""LOGIKA/LAB — definisi rangkaian contoh (port dari PRESETS versi JS)."""

PRESETS = {
    'ha': {
        'name': 'Half Adder',
        'nodes': [
            ['SWITCH', 0, 30, 'A'], ['SWITCH', 0, 170, 'B'],
            ['XOR', 250, 40], ['AND', 250, 180],
            ['LAMP', 470, 45, 'JUMLAH'], ['LAMP', 470, 185, 'CARRY'],
        ],
        'wires': [[0, 2, 0], [1, 2, 1], [0, 3, 0], [1, 3, 1], [2, 4, 0], [3, 5, 0]],
    },
    'sr': {
        'name': 'SR Latch',
        'nodes': [
            ['SWITCH', 0, 20, 'S'], ['SWITCH', 0, 240, 'R'],
            ['NOR', 260, 190], ['NOR', 260, 40],
            ['LAMP', 480, 195, 'Q'], ['LAMP', 480, 45, "Q'"],
        ],
        'wires': [[1, 2, 0], [3, 2, 1], [0, 3, 0], [2, 3, 1], [2, 4, 0], [3, 5, 0]],
    },
    'mux': {
        'name': 'MUX 2→1',
        'nodes': [
            ['SWITCH', 0, 20, 'A'], ['SWITCH', 0, 150, 'B'], ['SWITCH', 0, 330, 'S'],
            ['NOT', 200, 340], ['AND', 370, 20], ['AND', 370, 160], ['OR', 530, 90],
            ['LAMP', 660, 95, 'KELUARAN'],
        ],
        'wires': [[0, 4, 0], [2, 4, 1], [1, 5, 0], [2, 3, 0], [3, 5, 1], [4, 6, 0], [5, 6, 1], [6, 7, 0]],
    },
    'osc': {
        'name': 'Osilator Denyut',
        'nodes': [
            ['NOT', 0, 60], ['NOT', 190, 60], ['NOT', 380, 60],
            ['LAMP', 540, 65, 'KELUARAN'],
        ],
        'wires': [[0, 1, 0], [1, 2, 0], [2, 0, 0], [2, 3, 0]],
    },
}
