# Board recognition: training the square classifier

The app reads a position off a screenshot in the browser (`frontend/src/lib/vision`). Finding the
board needs no training. Reading each square uses a small CNN, `frontend/src/lib/vision/weights.json`:
- 37k parameters, int8, about 55 KB
- 3 × (conv 3×3 → ReLU → max-pool), then one dense layer, 13 classes
- input is a 32×32 RGB crop of one square

These scripts rebuild it. You only need them to retrain, for example to add piece sets.

## Data: synthetic boards

`gen.py` renders whole boards the way screenshots look, then cuts out the 64 squares with the same
resampling the browser uses. Each board varies:
- **piece set:** a random one of 39 Lichess sets (the joke sets disguised, monarchy, mono, shapes and
  letter are left out)
- **board:** chess.com, Lichess, book and dark-mode colours, random themes, wood grain, noise, book
  hatching on dark squares
- **overlays:** last-move and check highlights, legal-move dots, arrows over pieces, coordinates in
  chess.com and Lichess styles
- **pieces:** size, stretch, slight rotation, recolouring
- **image quality:** downscaling, blur, JPEG
- **crop:** each square is shifted and scaled by a few percent, as if the grid were detected slightly off

## Rebuild

Python 3.12 with `torch pillow numpy cairosvg` (cairosvg needs Cairo, e.g. `brew install cairo`). Data goes in `ml/data/vision`, which git ignores.

```bash
scripts/vision/fetch_pieces.sh ml/data/vision/pieces
python scripts/vision/render_pieces.py ml/data/vision/pieces ml/data/vision/pieces_png   # also writes _sheet.png to eyeball
python scripts/vision/gen.py ml/data/vision/pieces_png ml/data/vision/train.npz 12000 21
python scripts/vision/gen.py ml/data/vision/pieces_png ml/data/vision/val.npz 400 22
python scripts/vision/train.py ml/data/vision/model ml/data/vision/train.npz --val=ml/data/vision/val.npz --epochs=14 --width=16
cp ml/data/vision/model.json frontend/src/lib/vision/weights.json
cd frontend && npm test                                                                 # fixtures must still pass
```

Training takes about 7 minutes on an Apple-silicon GPU (MPS).

## Measuring generalisation

To estimate how well an unseen piece set is read (chess.com's own sets aren't in the training data):
1. Train with `gen.py … --exclude=alpha,pirouetti,fresca,riohacha`.
2. Run `python scripts/vision/perset.py ml/data/vision/model.pt 16 ml/data/vision/pieces_png alpha,pirouetti,fresca,riohacha`.

Last run, per square on synthetic boards:

| Held-out set | Accuracy | Most common confusion |
|---|---|---|
| alpha | 99.97% | — |
| fresca | 99.1% | k → K |
| riohacha | 90% | bishop → pawn |
| pirouetti | 77% | bishop → pawn, queen → rook |

Classic Staunton-style sets transfer almost perfectly. Stylised sets need the correction step, or need to be added to the training data.

## Fixtures

The fixtures live in `frontend/src/lib/vision/__fixtures__`.
- `fetch_fixtures.py` downloads the boards in `lichess_fixtures.tsv` from Lichess's board export.
- `appshots.mjs` screenshots this app through Chrome DevTools. It needs `npm run dev -- --port 3217` and a headless Chrome on `--remote-debugging-port=9333`.

The Lichess export only knows some board themes and draws its brown board for the rest (wood, grey,
maple, marble, olive, newspaper and metal all came back brown). `lichess_fixtures.tsv` therefore asks
for brown, and `fixtures.json` describes what was actually drawn.

## Licences

The piece sets belong to their authors, under the licences listed in Lichess's
[COPYING.md](https://github.com/lichess-org/lila/blob/master/COPYING.md):
- **Downloaded, not committed.** The sets are fetched for training only.
- **The model.** It stores learned weights, not images.
- **The fixtures.** The committed PNGs are Lichess renderings of a few of these sets, kept for testing.
