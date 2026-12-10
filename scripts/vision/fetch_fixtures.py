"""Fetch the Lichess fixture boards (Lichess's own board renderer, lichess1.org/export/fen.gif) listed in
lichess_fixtures.tsv and write them as PNGs plus fixtures.json into frontend/src/lib/vision/__fixtures__.
App screenshots come from appshots.mjs; add them to fixtures.json by hand.

Usage: python fetch_fixtures.py
"""
import io, json, os, time, urllib.request
from PIL import Image

HERE = os.path.dirname(__file__)
OUT = os.path.join(HERE, '..', '..', 'frontend', 'src', 'lib', 'vision', '__fixtures__')
SIZES = [720, 480, 400, 360, 560, 320, 640, 440, 600, 380, 500, 420, 480, 360]

old = json.load(open(os.path.join(OUT, 'fixtures.json'))) if os.path.exists(os.path.join(OUT, 'fixtures.json')) else []
fixtures = [f for f in old if not f['file'].startswith('lichess-')]
for i, line in enumerate(open(os.path.join(HERE, 'lichess_fixtures.tsv'))):
    name, fen, theme, piece, color, last = line.rstrip('\n').split('\t')
    url = f'https://lichess1.org/export/fen.gif?fen={fen.split()[0]}&theme={theme}&piece={piece}&color={color}'
    if last != '-':
        url += f'&lastMove={last}'
    im = Image.open(io.BytesIO(urllib.request.urlopen(url).read())).convert('RGB')
    s = SIZES[i % len(SIZES)]
    if s != im.width:
        im = im.resize((s, s), Image.LANCZOS)
    im.save(os.path.join(OUT, f'lichess-{name}.png'), optimize=True)
    fixtures.insert(i, {'file': f'lichess-{name}.png', 'fen': fen.split()[0], 'blackAtBottom': color == 'black',
                        'source': 'Lichess board export', 'style': f'{theme} board, {piece} pieces' + (', last-move highlight' if last != '-' else '')})
    time.sleep(2)  # the export rate-limits bursts
json.dump(fixtures, open(os.path.join(OUT, 'fixtures.json'), 'w'), indent=1)
print(len(fixtures), 'fixtures')
