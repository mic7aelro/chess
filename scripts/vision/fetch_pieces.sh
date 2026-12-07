#!/usr/bin/env bash
# Download Lichess's piece sets (SVG, from the lila repository) into $1 (default ml/data/vision/pieces).
set -euo pipefail
OUT=${1:-ml/data/vision/pieces}
mkdir -p "$OUT"
cd "$OUT"
SETS=$(gh api repos/lichess-org/lila/contents/public/piece --jq '.[].name')
for s in $SETS; do
  mkdir -p "$s"
  for p in wP wN wB wR wQ wK bP bN bB bR bQ bK; do
    echo "url = https://raw.githubusercontent.com/lichess-org/lila/master/public/piece/$s/$p.svg"
    echo "output = $s/$p.svg"
  done
done > list.cfg
curl -s --parallel --parallel-max 24 -K list.cfg
echo "$(find . -name '*.svg' | wc -l) SVGs in $OUT"
