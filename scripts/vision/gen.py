"""Synthetic training squares: whole boards rendered like real screenshots, then cut into 64 jittered crops.

Usage: gen.py PIECES_PNG_DIR OUT.npz N_BOARDS SEED [--sets a,b,c] [--exclude a,b]
Crops are resized to 32x32 with PIL's BOX filter from a float box, the same area-average the
browser pipeline uses (frontend/src/lib/vision/sample.ts).
"""
import io, os, sys, math, random
import numpy as np
from multiprocessing import Pool
from PIL import Image, ImageDraw, ImageFilter, ImageFont

CLASSES = ['.', 'P', 'N', 'B', 'R', 'Q', 'K', 'p', 'n', 'b', 'r', 'q', 'k']
CODE = {'P': 'wP', 'N': 'wN', 'B': 'wB', 'R': 'wR', 'Q': 'wQ', 'K': 'wK',
        'p': 'bP', 'n': 'bN', 'b': 'bB', 'r': 'bR', 'q': 'bQ', 'k': 'bK'}
N = 32
SKIP = {'disguised', 'monarchy', 'mono', 'shapes', 'letter'}

THEMES = [  # (light, dark) — common site themes
    ((238, 238, 210), (118, 150, 86)),    # chess.com green
    ((240, 217, 181), (181, 136, 99)),    # lichess brown
    ((222, 227, 230), (140, 162, 173)),   # lichess blue
    ((237, 214, 176), (184, 135, 98)),    # chess.com brown
    ((234, 233, 210), (75, 115, 153)),    # chess.com blue
    ((255, 255, 221), (134, 166, 102)),   # lichess green
    ((220, 220, 220), (171, 171, 171)),   # grey
    ((240, 241, 240), (196, 216, 228)),   # light blue
    ((232, 235, 239), (125, 135, 150)),   # slate
    ((239, 239, 239), (136, 119, 183)),   # purple
    ((255, 255, 255), (200, 200, 200)),   # book
    ((241, 241, 241), (142, 142, 142)),
    ((247, 236, 218), (205, 170, 125)),
    ((230, 210, 160), (150, 110, 70)),    # wood-ish
    ((197, 213, 220), (122, 157, 178)),   # icy sea
    ((211, 211, 211), (100, 100, 100)),
    ((120, 120, 120), (80, 80, 80)),      # dark-mode boards
    ((160, 160, 170), (100, 100, 115)),
]

FONTS = [f for f in ['/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf',
                     '/System/Library/Fonts/Supplemental/Verdana Bold.ttf'] if os.path.exists(f)]

_pieces = {}


def load_sets(root, include=None, exclude=()):
    sets = {}
    for s in sorted(os.listdir(root)):
        d = os.path.join(root, s)
        if not os.path.isdir(d) or s in SKIP or s in exclude or (include and s not in include):
            continue
        sets[s] = {k: Image.open(os.path.join(d, v + '.png')).convert('RGBA') for k, v in CODE.items()}
    return sets


def rand_theme(rng):
    if rng.random() < 0.7:
        light, dark = rng.choice(THEMES)
    else:
        h = rng.random()
        import colorsys
        l1 = rng.uniform(0.72, 0.95); l2 = rng.uniform(0.3, l1 - 0.15)
        s = rng.uniform(0, 0.6)
        light = tuple(int(255 * v) for v in colorsys.hls_to_rgb(h, l1, s * 0.6))
        dark = tuple(int(255 * v) for v in colorsys.hls_to_rgb(h + rng.uniform(-0.05, 0.05), l2, s))
    j = lambda c: tuple(max(0, min(255, v + rng.randint(-8, 8))) for v in c)
    return j(light), j(dark)


def texture(size, base, rng, kind):
    """Square-sized background: flat, wood grain, noise or book hatching."""
    w = h = size
    img = Image.new('RGB', (w, h), base)
    if kind == 'wood':
        arr = np.array(img).astype(np.float32)
        y = np.arange(h)[:, None] + np.zeros((1, w))
        x = np.arange(w)[None, :] + np.zeros((h, 1))
        freq = rng.uniform(0.15, 0.6); ang = rng.uniform(-0.3, 0.3)
        g = np.sin((y + x * ang) * freq + np.sin(x * 0.05 + rng.random() * 6) * 3) * rng.uniform(6, 18)
        arr += g[..., None]
        img = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
    elif kind == 'noise':
        arr = np.array(img).astype(np.float32) + np.random.default_rng(rng.randint(0, 1 << 30)).normal(0, rng.uniform(2, 8), (h, w, 1))
        img = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
    elif kind == 'hatch':
        d = ImageDraw.Draw(img)
        step = max(3, size // rng.randint(6, 12))
        for k in range(-h, w, step):
            d.line([(k, h), (k + h, 0)], fill=(rng.randint(0, 90),) * 3, width=max(1, size // 30))
    return img


def random_board(rng):
    density = rng.uniform(0.1, 0.75)
    return [[(rng.choice(CLASSES[1:]) if rng.random() < density else '.') for _ in range(8)] for _ in range(8)]


def render(args):
    seed, set_names, root = args
    rng = random.Random(seed)
    global _pieces
    if not _pieces:
        _pieces.update(load_sets(root, include=set_names))
    pieces = _pieces[rng.choice(sorted(_pieces))]
    S = rng.randint(18, 110)
    M = S  # margin of page around the board
    light, dark = rand_theme(rng)
    kind = rng.choices(['flat', 'wood', 'noise', 'hatch'], [0.65, 0.15, 0.12, 0.08])[0]
    page = tuple(rng.randint(0, 255) for _ in range(3)) if rng.random() < 0.5 else rng.choice([(49, 46, 43), (22, 21, 18), (255, 255, 255), (38, 36, 33)])
    W = 8 * S + 2 * M
    img = Image.new('RGBA', (W, W), page + (255,))
    for r in range(8):
        for c in range(8):
            is_light = (r + c) % 2 == 0
            base = light if is_light else dark
            k = kind if (kind != 'hatch' or not is_light) else 'flat'
            img.paste(texture(S, base, rng, k), (M + c * S, M + r * S))
    if rng.random() < 0.3:  # frame line around the board
        d = ImageDraw.Draw(img)
        t = rng.randint(1, max(1, S // 8))
        d.rectangle([M - t, M - t, M + 8 * S + t - 1, M + 8 * S + t - 1], outline=(0, 0, 0, 255), width=t)

    overlay = Image.new('RGBA', img.size, (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    sq = lambda r, c: (M + c * S, M + r * S, M + (c + 1) * S - 1, M + (r + 1) * S - 1)
    # last-move / selection highlights
    if rng.random() < 0.6:
        col = rng.choice([(255, 255, 51, 128), (155, 199, 0, 105), (20, 85, 30, 128), (90, 160, 255, 110), (235, 97, 80, 200), (255, 220, 0, 90)])
        for _ in range(rng.randint(1, 3)):
            od.rectangle(sq(rng.randrange(8), rng.randrange(8)), fill=col)
    img.alpha_composite(overlay)
    board = random_board(rng)
    # check glow under a king
    if rng.random() < 0.15:
        r, c = rng.randrange(8), rng.randrange(8)
        g = Image.new('RGBA', (S, S), (0, 0, 0, 0)); gd = ImageDraw.Draw(g)
        for i in range(S // 2, 0, -1):
            a = int(220 * (1 - i / (S / 2)))
            gd.ellipse([S / 2 - i, S / 2 - i, S / 2 + i, S / 2 + i], fill=(255, 0, 0, a))
        img.alpha_composite(g, (M + c * S, M + r * S))
        board[r][c] = rng.choice('Kk')
    scale = rng.uniform(0.78, 1.0)
    for r in range(8):
        for c in range(8):
            p = board[r][c]
            if p == '.':
                continue
            ps = max(4, int(S * scale * rng.uniform(0.97, 1.03)))
            pw = max(4, int(ps * rng.uniform(0.9, 1.08)))
            pim = pieces[p].resize((pw, ps), Image.LANCZOS)
            if rng.random() < 0.3:
                pim = pim.rotate(rng.uniform(-5, 5), resample=Image.BICUBIC)
            if rng.random() < 0.2:  # recoloured piece sets (ivory, brown, blue-grey ...)
                a = np.array(pim).astype(np.float32)
                tint = np.array([rng.uniform(0.6, 1.1) for _ in range(3)])
                a[..., :3] = np.clip(a[..., :3] * tint + rng.uniform(-30, 30), 0, 255)
                pim = Image.fromarray(a.astype(np.uint8))
            if rng.random() < 0.05:  # piece being dragged / faded
                a = np.array(pim); a[..., 3] = (a[..., 3] * 0.5).astype(np.uint8); pim = Image.fromarray(a)
            off = (S - ps) / 2
            ox = int(M + c * S + (S - pw) / 2 + rng.uniform(-0.03, 0.03) * S)
            oy = int(M + r * S + off + rng.uniform(-0.03, 0.03) * S)
            img.alpha_composite(pim, (ox, oy))
    # legal-move dots and capture rings
    if rng.random() < 0.2:
        ov = Image.new('RGBA', img.size, (0, 0, 0, 0)); d = ImageDraw.Draw(ov)
        for _ in range(rng.randint(1, 8)):
            r, c = rng.randrange(8), rng.randrange(8)
            cx, cy = M + c * S + S / 2, M + r * S + S / 2
            if board[r][c] == '.':
                rad = S * rng.uniform(0.12, 0.18)
                d.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], fill=(0, 0, 0, rng.randint(30, 60)))
            else:
                d.ellipse([cx - S / 2, cy - S / 2, cx + S / 2, cy + S / 2], outline=(0, 0, 0, 40), width=max(1, S // 10))
        img.alpha_composite(ov)
    # coordinates inside edge squares
    if FONTS and rng.random() < 0.7:
        d = ImageDraw.Draw(img)
        font = ImageFont.truetype(rng.choice(FONTS), max(6, int(S * rng.uniform(0.17, 0.27))))
        style = rng.choice(['chesscom', 'lichess'])
        files = 'abcdefgh' if rng.random() < 0.5 else 'hgfedcba'
        ranks = '87654321' if files[0] == 'a' else '12345678'
        pad = max(1, int(S * 0.05))
        for i in range(8):
            r_light = (i + (0 if style == 'chesscom' else 7)) % 2 == 0
            # ranks: chess.com top-left of the left column, lichess top-right of the right column
            c = 0 if style == 'chesscom' else 7
            fill = dark if (i + c) % 2 == 0 else light
            x = M + c * S + pad if style == 'chesscom' else M + (c + 1) * S - pad - font.getbbox(ranks[i])[2]
            d.text((x, M + i * S + pad), ranks[i], fill=fill, font=font)
            # files along the bottom row
            fill = dark if (7 + i) % 2 == 0 else light
            bb = font.getbbox(files[i])
            x = M + (i + 1) * S - pad - bb[2] if style == 'chesscom' else M + i * S + pad
            d.text((x, M + 8 * S - pad - bb[3]), files[i], fill=fill, font=font)
    # arrows
    if rng.random() < 0.2:
        ov = Image.new('RGBA', img.size, (0, 0, 0, 0)); d = ImageDraw.Draw(ov)
        col = rng.choice([(255, 170, 0, 204), (21, 120, 27, 200), (0, 48, 136, 200), (136, 32, 32, 200)])
        for _ in range(rng.randint(1, 2)):
            a = (M + rng.randrange(8) * S + S / 2, M + rng.randrange(8) * S + S / 2)
            b = (M + rng.randrange(8) * S + S / 2, M + rng.randrange(8) * S + S / 2)
            d.line([a, b], fill=col, width=max(2, int(S * rng.uniform(0.12, 0.22))))
        img.alpha_composite(ov)

    out = img.convert('RGB')
    # degrade: resampling, blur, JPEG
    if rng.random() < 0.4:
        f = rng.uniform(0.5, 0.95)
        out = out.resize((max(8, int(W * f)),) * 2, Image.BILINEAR).resize((W, W), Image.BILINEAR)
    if rng.random() < 0.15:
        out = out.filter(ImageFilter.GaussianBlur(rng.uniform(0.3, 1.0)))
    if rng.random() < 0.35:
        buf = io.BytesIO(); out.save(buf, 'JPEG', quality=rng.randint(30, 95)); out = Image.open(buf).convert('RGB')

    xs, ys = [], []
    # board-level misalignment (as from grid detection), plus per-square noise
    bx, by = rng.uniform(-0.06, 0.06) * S, rng.uniform(-0.06, 0.06) * S
    bs = S * rng.uniform(0.97, 1.03)
    for r in range(8):
        for c in range(8):
            x0 = M + bx + c * bs + rng.uniform(-0.03, 0.03) * S
            y0 = M + by + r * bs + rng.uniform(-0.03, 0.03) * S
            box = (x0, y0, x0 + bs, y0 + bs)
            crop = out.resize((N, N), Image.BOX, box=box)
            xs.append(np.asarray(crop, dtype=np.uint8))
            ys.append(CLASSES.index(board[r][c]))
    return np.stack(xs), np.array(ys, dtype=np.uint8)


def main():
    root, out, n, seed = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
    include = exclude = None
    for a in sys.argv[5:]:
        if a.startswith('--sets='): include = a[7:].split(',')
        if a.startswith('--exclude='): exclude = a[10:].split(',')
    sets = sorted(load_sets(root, include, exclude or ()).keys())
    print('sets', len(sets), sets)
    with Pool(os.cpu_count() - 2) as p:
        res = p.map(render, [(seed * 1000003 + i, sets, root) for i in range(n)], chunksize=16)
    X = np.concatenate([r[0] for r in res]); Y = np.concatenate([r[1] for r in res])
    # keep a third of the empty squares: they dominate and are easy
    keep = (Y != 0) | (np.random.default_rng(seed).random(len(Y)) < 0.35)
    X, Y = X[keep], Y[keep]
    np.savez(out, x=X, y=Y)
    print(out, X.shape, np.bincount(Y, minlength=13))


if __name__ == '__main__':
    main()
