import os, io, sys, cairosvg
from PIL import Image
root = sys.argv[1]; out = sys.argv[2]
os.makedirs(out, exist_ok=True)
sheet_rows = []
sets = sorted(os.listdir(root))
for s in sets:
    d = os.path.join(root, s)
    if not os.path.isdir(d): continue
    imgs = []
    for p in ['wP','wN','wB','wR','wQ','wK','bP','bN','bB','bR','bQ','bK']:
        try:
            png = cairosvg.svg2png(url=os.path.join(d, p + '.svg'), output_width=128, output_height=128)
            im = Image.open(io.BytesIO(png)).convert('RGBA')
        except Exception as e:
            print('fail', s, p, e); im = Image.new('RGBA', (128,128))
        os.makedirs(os.path.join(out, s), exist_ok=True)
        im.save(os.path.join(out, s, p + '.png'))
        imgs.append(im)
    sheet_rows.append((s, imgs))
# contact sheet: 12 cols x n rows at 40px on checker bg
W = 40
sheet = Image.new('RGB', (12*W + 140, len(sheet_rows)*W), (120,150,90))
from PIL import ImageDraw
dr = ImageDraw.Draw(sheet)
for r, (s, imgs) in enumerate(sheet_rows):
    dr.text((12*W+4, r*W+14), s, fill=(0,0,0))
    for c, im in enumerate(imgs):
        bg = (238,238,210) if (r+c)%2==0 else (118,150,86)
        tile = Image.new('RGBA', (W,W), bg+(255,))
        tile.alpha_composite(im.resize((W,W), Image.LANCZOS))
        sheet.paste(tile.convert('RGB'), (c*W, r*W))
sheet.save(os.path.join(out, '_sheet.png'))
